import { pipeline, Readable } from "node:stream";
import { crc32, createInflateRaw, inflateRawSync } from "node:zlib";
import type { ArchiveReader } from "./archive-reader.ts";
import { RejectedInputError } from "./input-error.ts";
import { BINARY_PROBE_BYTES, isBinary } from "./source-copy.ts";
import {
  CHUNK_BYTES,
  type CheckedFile,
  type Checkpoint,
  DEFLATED,
  hasSignatureInData,
  type ListedEntry,
  STORED,
} from "./zip-directory.ts";

/** What zlib returns with `info`, which the types of Node leave out. */
interface Inflated {
  buffer: Buffer;
  engine: { bytesWritten: number };
}
const isInflated = (result: object): result is Inflated => "engine" in result;

/**
 * Unpacks one file into `buffer`, which has room for the largest file allowed, and returns the part that it fills. One
 * buffer for all files keeps the memory flat. It stops at the first byte more than the archive declares. Undefined for a
 * binary file, which is not read any further.
 */
export async function readContent(
  archive: ArchiveReader,
  file: CheckedFile,
  buffer: Buffer,
  checkpoint: Checkpoint,
): Promise<Buffer | undefined> {
  const content = buffer.subarray(0, file.size);
  let length = 0;
  for await (const chunk of unpack(archive, file)) {
    await checkpoint();
    const isStart = length < BINARY_PROBE_BYTES;
    chunk.copy(content, length); // Copies no more than fits.
    length += chunk.length;
    // First, because a NUL inside the declared part makes it a binary file, whatever follows.
    if (isStart && isBinary(file.path, content.subarray(0, length))) return undefined;
    if (length > file.size) throw new RejectedInputError("zip_inconsistent");
  }
  if (length !== file.size) throw new RejectedInputError("zip_inconsistent");
  if (crc32(content) !== file.crc32) throw new RejectedInputError("zip_corrupt");
  return content;
}

/**
 * Looks for a local header in the packed data of an entry that is not read to its end: another reader could see a file
 * there. A zip in the zip has some too, so only data behind the end of the deflate stream is a contradiction.
 */
export async function checkUnreadData(
  archive: ArchiveReader,
  entry: ListedEntry,
  checkpoint: Checkpoint,
): Promise<void> {
  if (entry.method === STORED) return; // `checkLocalHeaders` compared its two sizes.
  if (!(await hasSignatureInData(archive, entry, checkpoint))) return;
  if (entry.encryption !== 0) throw new RejectedInputError("zip_encrypted");
  if (entry.method !== DEFLATED) throw new RejectedInputError("zip_unsupported_method");
  try {
    for await (const _chunk of unpack(archive, entry)) await checkpoint();
  } catch (error) {
    const isDamaged = error instanceof RejectedInputError && error.code === "zip_corrupt";
    // Nobody can say where such a stream ends.
    throw isDamaged ? new RejectedInputError("zip_inconsistent") : error;
  }
}

/** Throws behind the last chunk when the packed data goes on after the end of the deflate stream. */
async function* unpack(archive: ArchiveReader, entry: ListedEntry): AsyncGenerator<Buffer> {
  const packed = readChunks(archive, entry.dataStart, entry.dataStart + entry.compressedSize);
  if (entry.method === STORED) {
    yield* packed;
    return;
  }
  if (entry.compressedSize === 0) return; // Some tools write an empty file like this, and zlib calls it an error.
  const small = inflateSmall(archive, entry);
  if (small !== undefined) {
    yield small.content;
    checkStreamEnd(small.usedBytes, entry);
    return;
  }
  const source = Readable.from(packed);
  const inflater = createInflateRaw();
  pipeline(source, inflater, () => {}); // The loop below gets the same error.
  try {
    yield* inflater;
  } catch {
    throw new RejectedInputError("zip_corrupt");
  } finally {
    // The caller can stop early, and nothing may read the archive after it is closed.
    source.destroy();
    inflater.destroy();
  }
  checkStreamEnd(inflater.bytesWritten, entry);
}

/** zlib leaves bytes behind the end of the stream unread, without an error. */
function checkStreamEnd(usedBytes: number, entry: ListedEntry): void {
  if (usedBytes !== entry.compressedSize) throw new RejectedInputError("zip_inconsistent");
}

/**
 * A stream passes every chunk to another thread, which takes most of the time when a project has thousands of small
 * files. Undefined when the file is larger or something is wrong with it: the stream then finds out what.
 */
function inflateSmall(archive: ArchiveReader, entry: ListedEntry): { content: Buffer; usedBytes: number } | undefined {
  if (entry.compressedSize > CHUNK_BYTES || entry.size > CHUNK_BYTES) return undefined;
  const packed = archive.bytes(entry.dataStart, entry.dataStart + entry.compressedSize);
  try {
    // Not the declared size, because it can be wrong for an entry that is left out.
    const result: object = inflateRawSync(packed, { info: true, maxOutputLength: CHUNK_BYTES });
    return isInflated(result) ? { content: result.buffer, usedBytes: result.engine.bytesWritten } : undefined;
  } catch {
    return undefined;
  }
}

function* readChunks(archive: ArchiveReader, start: number, end: number): Generator<Buffer> {
  for (let at = start; at < end; at += CHUNK_BYTES) yield archive.bytes(at, Math.min(at + CHUNK_BYTES, end));
}
