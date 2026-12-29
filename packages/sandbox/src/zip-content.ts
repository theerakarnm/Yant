import { pipeline, Readable } from "node:stream";
import { crc32, createInflateRaw, inflateRawSync } from "node:zlib";
import type { ArchiveReader } from "./archive-reader.ts";
import { RejectedInputError } from "./input-error.ts";
import { BINARY_PROBE_BYTES, isBinary } from "./source-copy.ts";
import { type CheckedFile, type Checkpoint, STORED } from "./zip-directory.ts";

const CHUNK_BYTES = 64 * 1024;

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

async function* unpack(archive: ArchiveReader, file: CheckedFile): AsyncGenerator<Buffer> {
  const packed = readChunks(archive, file.dataStart, file.dataStart + file.compressedSize);
  if (file.method === STORED) {
    yield* packed;
    return;
  }
  if (file.compressedSize === 0) return; // Some tools write an empty file like this, and zlib calls it an error.
  const small = inflateSmall(archive, file);
  if (small !== undefined) {
    yield small;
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
}

/**
 * A stream passes every chunk to another thread, which takes most of the time when a project has thousands of small
 * files. Undefined when the file is larger or something is wrong with it: the stream then finds out what.
 */
function inflateSmall(archive: ArchiveReader, file: CheckedFile): Buffer | undefined {
  if (file.compressedSize > CHUNK_BYTES || file.size > CHUNK_BYTES) return undefined;
  const packed = archive.bytes(file.dataStart, file.dataStart + file.compressedSize);
  try {
    return inflateRawSync(packed, { maxOutputLength: Math.max(1, file.size) });
  } catch {
    return undefined;
  }
}

function* readChunks(archive: ArchiveReader, start: number, end: number): Generator<Buffer> {
  for (let at = start; at < end; at += CHUNK_BYTES) yield archive.bytes(at, Math.min(at + CHUNK_BYTES, end));
}
