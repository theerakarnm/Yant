import { Entry, fromRandomAccessReaderPromise, type LocalFileHeader, type ZipFile } from "yauzl";
import type { ArchiveReader } from "./archive-reader.ts";
import { RejectedInputError } from "./input-error.ts";
import type { IntakeLimits } from "./limits.ts";
import type { SourceCopy } from "./source-copy.ts";
import type { ArchiveEnd } from "./zip-end.ts";
import {
  checkPathLimits,
  type EntryKind,
  findExcludedFolder,
  isContradictoryFolder,
  isExcludedFile,
  NameRegister,
  readKind,
  readSegments,
} from "./zip-names.ts";

const RECORD_BYTES = 46;
const RECORD_SIGNATURE = 0x02014b50;
const ENCRYPTED = 0x1;
const STRONGLY_ENCRYPTED = 0x40;
const HAS_DESCRIPTOR = 0x8;
/** In a size field it says that the real size is in a zip64 field. */
const ZIP64_MARKER = 0xffffffff;

export const STORED = 0;
const DEFLATED = 8;

/** Throws when time is up, and lets signal handlers run now and then. Every loop over entries or chunks calls it. */
export type Checkpoint = () => Promise<void>;

/** What stays in memory of a file in the central directory. The entry of yauzl can hold almost 200 KB of extra data. */
interface ListedFile {
  path: string;
  method: number;
  crc32: number;
  compressedSize: number;
  size: number;
  headerStart: number;
  /** Where the central directory has the name, which the local header has to repeat byte by byte. */
  nameStart: number;
  nameEnd: number;
}

export interface CheckedFile extends ListedFile {
  dataStart: number;
}

interface DirectoryEntry {
  entry: Entry;
  recordStart: number;
}

/**
 * Goes through the central directory and returns the files to unpack. The first entry with a problem decides, and
 * inside one entry the order of the checks below. Nothing is unpacked here.
 */
export async function listFiles(
  archive: ArchiveReader,
  end: ArchiveEnd,
  limits: IntakeLimits,
  isCaseSensitive: boolean,
  copy: SourceCopy,
  checkpoint: Checkpoint,
): Promise<ListedFile[]> {
  const wrapper = await findWrapper(archive, end, checkpoint);
  const names = new NameRegister(limits, isCaseSensitive);
  const listed: ListedFile[] = [];
  let hasContent = false;
  let fileCount = 0;
  for await (const { entry, recordStart } of readDirectory(archive, end)) {
    await checkpoint();
    const segments = readSegments(entry.fileNameRaw);
    if (segments === undefined) throw new RejectedInputError("zip_unsafe_path");
    const kind = readKind(entry);
    // A folder "." adds nothing, but a file or link with such a name would be left out without a note.
    if (segments.length === 0 && kind !== "folder") throw new RejectedInputError("zip_unsafe_path");
    // Must run before the two lines below, because they would hide such an entry named "." or like the wrapper.
    if (isContradictoryFolder(entry, segments)) throw new RejectedInputError("zip_inconsistent");
    if (wrapper !== undefined && segments[0] === wrapper) segments.shift();
    if (segments.length === 0) continue;
    if (kind !== "folder") hasContent = true;

    const excludedFolder = findExcludedFolder(segments, kind);
    if (excludedFolder !== undefined) copy.excludeFolder(excludedFolder);
    if (excludedFolder !== undefined || isExcludedFile(segments, kind)) continue;
    if (kind === "folder") {
      checkPathLimits(segments, limits);
      continue;
    }
    if (kind === "file") {
      fileCount++;
      if (fileCount > limits.maxFiles) {
        throw new RejectedInputError("input_too_many_files", { name: "maxFiles", max: limits.maxFiles });
      }
      if (entry.generalPurposeBitFlag & ENCRYPTED) throw new RejectedInputError("zip_encrypted");
      if (entry.compressionMethod !== STORED && entry.compressionMethod !== DEFLATED) {
        throw new RejectedInputError("zip_unsupported_method");
      }
    }
    names.add(segments);

    const path = segments.join("/");
    if (kind === "link") copy.skip("link", path);
    else if (entry.uncompressedSize > limits.maxFileBytes) copy.skip("too-large", path);
    else {
      const nameStart = recordStart + RECORD_BYTES;
      listed.push({
        path,
        method: entry.compressionMethod,
        crc32: entry.crc32,
        compressedSize: entry.compressedSize,
        size: entry.uncompressedSize,
        headerStart: entry.relativeOffsetOfLocalHeader,
        nameStart,
        nameEnd: nameStart + entry.fileNameLength,
      });
    }
  }
  if (!hasContent) throw new RejectedInputError("zip_empty");
  return listed;
}

/** The one top-level folder that holds every file, as in an archive from GitHub. */
async function findWrapper(
  archive: ArchiveReader,
  end: ArchiveEnd,
  checkpoint: Checkpoint,
): Promise<string | undefined> {
  let wrapper: string | undefined;
  try {
    for await (const { entry } of readDirectory(archive, end)) {
      await checkpoint();
      const segments = readSegments(entry.fileNameRaw) ?? [];
      const kind = readKind(entry);
      if (segments.length === 0 || kind === "folder" || isMacMetadata(segments, kind)) continue;
      const [top = ""] = segments;
      const canWrap = segments.length > 1 && findExcludedFolder([top], "folder") === undefined;
      if (!canWrap || (wrapper !== undefined && wrapper !== top)) return undefined;
      wrapper = top;
    }
  } catch (error) {
    // The second pass meets the same problem, but only after the entries in front of it.
    if (!(error instanceof RejectedInputError)) throw error;
  }
  return wrapper;
}

const isMacMetadata = (segments: readonly string[], kind: EntryKind) =>
  segments.slice(0, -1).includes("__MACOSX") || (kind === "file" && segments.at(-1) === ".DS_Store");

async function* readDirectory(archive: ArchiveReader, end: ArchiveEnd): AsyncGenerator<DirectoryEntry> {
  const zip = await openZip(archive);
  let settle: (entry: Entry | undefined) => void = () => {};
  // After an error yauzl emits nothing more, so the loop below must not ask again.
  zip
    .on("entry", (entry: Entry) => settle(entry))
    .on("error", () => settle(undefined))
    .on("end", () => settle(undefined));
  for (let left = end.entries; left > 0; left--) {
    const recordStart = Number(zip.readEntryCursor); // A number, although the types say boolean.
    const entry = await new Promise<Entry | undefined>((resolve) => {
      settle = resolve;
      zip.readEntry();
    });
    if (entry === undefined) {
      throw new RejectedInputError(isStronglyEncrypted(archive, recordStart) ? "zip_encrypted" : "zip_corrupt");
    }
    yield { entry, recordStart };
  }
  // More entries than the end record counts are files that another reader would see.
  if (Number(zip.readEntryCursor) !== end.directoryEnd) throw new RejectedInputError("zip_inconsistent");
}

/** Nothing has to be closed: the caller owns the file, and `ArchiveReader` holds nothing else. */
async function openZip(archive: ArchiveReader): Promise<ZipFile> {
  try {
    return await fromRandomAccessReaderPromise(archive, archive.size, {
      autoClose: false,
      lazyEntries: true,
      decodeStrings: false,
      validateEntrySizes: false,
    });
  } catch {
    throw new RejectedInputError("zip_corrupt"); // The original text can hold bytes of the archive.
  }
}

/** yauzl stops at such an entry, with an error that only differs in its text. */
function isStronglyEncrypted(archive: ArchiveReader, recordStart: number): boolean {
  const record = archive.bytes(recordStart, recordStart + RECORD_BYTES);
  return record.readUInt32LE(0) === RECORD_SIGNATURE && (record.readUInt16LE(8) & STRONGLY_ENCRYPTED) !== 0;
}

/** Compares every file with its local header, and makes sure that no two files share bytes. */
export async function checkLocalHeaders(
  archive: ArchiveReader,
  end: ArchiveEnd,
  files: readonly ListedFile[],
  checkpoint: Checkpoint,
): Promise<CheckedFile[]> {
  const zip = await openZip(archive);
  const checked: CheckedFile[] = [];
  let failure: RejectedInputError | undefined;
  for (const file of files) {
    await checkpoint();
    const header = await readLocalHeader(zip, file);
    if (header === undefined) {
      failure = new RejectedInputError("zip_corrupt");
      break;
    }
    const isSame =
      header.fileName.equals(archive.bytes(file.nameStart, file.nameEnd)) &&
      header.compressionMethod === file.method &&
      (header.generalPurposeBitFlag & (ENCRYPTED | STRONGLY_ENCRYPTED)) === 0 &&
      hasSameSizes(header, file);
    if (!isSame || header.fileDataStart + file.compressedSize > end.directoryStart) {
      throw new RejectedInputError("zip_inconsistent");
    }
    checked.push({ ...file, dataStart: header.fileDataStart });
  }
  // Only the files in front of a damaged header, because the first entry with a problem decides.
  const ordered = checked.toSorted((a, b) => a.headerStart - b.headerStart);
  let previousEnd = 0;
  for (const { headerStart, dataStart, compressedSize } of ordered) {
    if (headerStart < previousEnd) throw new RejectedInputError("zip_inconsistent");
    previousEnd = dataStart + compressedSize;
  }
  if (failure !== undefined) throw failure;
  return checked;
}

async function readLocalHeader(zip: ZipFile, file: ListedFile): Promise<LocalFileHeader | undefined> {
  // yauzl reads only these two fields of the entry.
  const position = { relativeOffsetOfLocalHeader: file.headerStart, compressedSize: file.compressedSize };
  try {
    return await zip.readLocalFileHeaderPromise(Object.assign(new Entry(), position));
  } catch {
    return undefined;
  }
}

/** With a data descriptor the values follow the data, and the header may hold zeros. */
function hasSameSizes(header: LocalFileHeader, file: ListedFile): boolean {
  if (header.generalPurposeBitFlag & HAS_DESCRIPTOR) return true;
  const isSameSize = (local: number, central: number) => local === central || local === ZIP64_MARKER;
  return (
    header.crc32 === file.crc32 &&
    isSameSize(header.compressedSize, file.compressedSize) &&
    isSameSize(header.uncompressedSize, file.size)
  );
}
