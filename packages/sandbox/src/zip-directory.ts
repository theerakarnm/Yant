import { Entry, fromRandomAccessReaderPromise, type LocalFileHeader, parseExtraFields, type ZipFile } from "yauzl";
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
} from "./zip-names.ts";
import { findLocalPathProblem, readEntryPath } from "./zip-unicode-path.ts";

const RECORD_BYTES = 46;
const RECORD_SIGNATURE = 0x02014b50;
const ENCRYPTED = 0x1;
const STRONGLY_ENCRYPTED = 0x40;
const ENCRYPTION_BITS = ENCRYPTED | STRONGLY_ENCRYPTED;
const HAS_DESCRIPTOR = 0x8;
/** In a size field it says that the real size is in a zip64 field. */
const ZIP64_MARKER = 0xffffffff;
const ZIP64_FIELD = 0x1;

export const STORED = 0;
export const DEFLATED = 8;
/** Traditional encryption puts these in front of the data. AES has a method of its own. */
const ENCRYPTION_HEADER_BYTES = 12;

const LOCAL_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const DESCRIPTOR_SIGNATURE = 0x08074b50;
/** A CRC and two sizes, because the signature of a data descriptor is optional. */
const MIN_DESCRIPTOR_BYTES = 12;
/** The most that is read from the archive at once. */
export const CHUNK_BYTES = 64 * 1024;

/** Throws when time is up, and lets signal handlers run now and then. Every loop over entries or chunks calls it. */
export type Checkpoint = () => Promise<void>;

/**
 * What stays in memory of an entry in the central directory. The entry of yauzl can hold almost 200 KB of extra data.
 * One object per entry keeps memory low, so `checkLocalHeaders` fills in the last three values instead of copying it.
 */
export interface ListedEntry {
  /** Only a file to unpack has one, because an archive can have many more entries that are left out. */
  path: string | undefined;
  method: number;
  encryption: number;
  crc32: number;
  compressedSize: number;
  size: number;
  headerStart: number;
  /** Where the central directory has the name, which the local header has to repeat byte by byte. */
  nameStart: number;
  nameEnd: number;
  /** Where the extra field behind the name ends, which can hold another name. */
  extraEnd: number;
  dataStart: number;
  /** Where the next entry may start at the earliest, because no two entries may share bytes. */
  minNextStart: number;
  /** Where the search of unused bytes starts: a data descriptor that is not recognized is searched too. */
  searchStart: number;
}

export interface CheckedFile extends ListedEntry {
  path: string;
}

interface DirectoryEntry {
  entry: Entry;
  recordStart: number;
}

/**
 * Goes through the central directory and returns every entry, also the ones that are left out. The first entry with a
 * problem decides, and inside one entry the order of the checks below. Nothing is unpacked here.
 */
export async function listEntries(
  archive: ArchiveReader,
  end: ArchiveEnd,
  limits: IntakeLimits,
  isCaseSensitive: boolean,
  copy: SourceCopy,
  checkpoint: Checkpoint,
): Promise<ListedEntry[]> {
  const wrapper = await findWrapper(archive, end, checkpoint);
  const names = new NameRegister(limits, isCaseSensitive);
  const listed: ListedEntry[] = [];
  let hasContent = false;
  let fileCount = 0;
  for await (const { entry, recordStart } of readDirectory(archive, end)) {
    await checkpoint();
    const segments = readEntryPath(entry);
    if (typeof segments === "string") throw new RejectedInputError(segments);
    const kind = readKind(entry);
    // A folder "." adds nothing, but a file or link with such a name would be left out without a note.
    if (segments.length === 0 && kind !== "folder") throw new RejectedInputError("zip_unsafe_path");
    const nameStart = recordStart + RECORD_BYTES;
    const nameEnd = nameStart + entry.fileNameLength;
    const item: ListedEntry = {
      path: undefined,
      method: entry.compressionMethod,
      encryption: entry.generalPurposeBitFlag & ENCRYPTION_BITS,
      crc32: entry.crc32,
      compressedSize: entry.compressedSize,
      size: entry.uncompressedSize,
      headerStart: entry.relativeOffsetOfLocalHeader,
      nameStart,
      nameEnd,
      extraEnd: nameEnd + entry.extraFieldLength,
      dataStart: 0,
      minNextStart: 0,
      searchStart: 0,
    };
    listed.push(item);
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
    else item.path = path;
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
      const segments = readEntryPath(entry);
      if (typeof segments === "string") continue; // The second pass rejects it.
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

/**
 * Compares every entry with its local header, and makes sure that no two entries share bytes and that no local header is
 * outside of them. Nothing is unpacked here.
 */
export async function checkLocalHeaders(
  archive: ArchiveReader,
  end: ArchiveEnd,
  entries: readonly ListedEntry[],
  checkpoint: Checkpoint,
): Promise<void> {
  const zip = await openZip(archive);
  let checkedCount = 0;
  let coveredBytes = 0;
  let failure: RejectedInputError | undefined;
  for (const entry of entries) {
    await checkpoint();
    const header = await readLocalHeader(zip, entry);
    if (header === undefined) {
      failure = new RejectedInputError("zip_corrupt");
      break;
    }
    const central = readCentralName(archive, entry);
    const pathProblem = findLocalPathProblem(header, central);
    if (pathProblem !== undefined) throw new RejectedInputError(pathProblem);
    const isSame =
      header.fileName.equals(central.fileName) &&
      header.compressionMethod === entry.method &&
      (header.generalPurposeBitFlag & ENCRYPTION_BITS) === entry.encryption &&
      hasSameSizes(header, entry) &&
      hasStoredSize(entry);
    const dataEnd = header.fileDataStart + entry.compressedSize;
    // More bytes than there are: some are shared. Seen here, because many entries can point at one large header.
    coveredBytes += dataEnd - entry.headerStart;
    if (!isSame || dataEnd > end.directoryStart || coveredBytes > end.directoryStart) {
      throw new RejectedInputError("zip_inconsistent");
    }
    const hasDescriptor = (header.generalPurposeBitFlag & HAS_DESCRIPTOR) !== 0;
    const descriptorEnd = hasDescriptor
      ? findDescriptorEnd(archive, header, entry, dataEnd, end.directoryStart)
      : undefined;
    entry.dataStart = header.fileDataStart;
    entry.minNextStart = descriptorEnd ?? dataEnd + (hasDescriptor ? MIN_DESCRIPTOR_BYTES : 0);
    entry.searchStart = descriptorEnd ?? dataEnd;
    checkedCount++;
  }
  // Only the entries in front of a damaged header, because the first entry with a problem decides.
  const byStart = entries.slice(0, checkedCount).sort((a, b) => a.headerStart - b.headerStart);
  let minStart = 0;
  for (const entry of byStart) {
    if (entry.headerStart < minStart) throw new RejectedInputError("zip_inconsistent");
    minStart = entry.minNextStart;
  }
  if (failure !== undefined) throw failure;

  let gapStart = 0;
  for (const entry of byStart) {
    await checkGap(archive, gapStart, entry.headerStart, checkpoint);
    gapStart = entry.searchStart;
  }
  await checkGap(archive, gapStart, end.directoryStart, checkpoint);
}

export const isFileToUnpack = (entry: ListedEntry): entry is CheckedFile => entry.path !== undefined;

/** Bytes that belong to no entry are allowed, but a local header in them is a file that another reader could see. */
async function checkGap(archive: ArchiveReader, start: number, end: number, checkpoint: Checkpoint): Promise<void> {
  if (await hasLocalSignature(archive, start, end, checkpoint)) throw new RejectedInputError("zip_inconsistent");
}

async function hasLocalSignature(
  archive: ArchiveReader,
  start: number,
  end: number,
  checkpoint: Checkpoint,
): Promise<boolean> {
  // The chunks overlap, or a signature on the border of two would be missed.
  for (let at = start; end - at >= LOCAL_SIGNATURE.length; at += CHUNK_BYTES - LOCAL_SIGNATURE.length + 1) {
    await checkpoint();
    if (archive.bytes(at, Math.min(at + CHUNK_BYTES, end)).includes(LOCAL_SIGNATURE)) return true;
  }
  return false;
}

/** Whether a local header starts in the packed data. It can end behind it, where the archive always has more bytes. */
export const hasSignatureInData = (archive: ArchiveReader, entry: ListedEntry, checkpoint: Checkpoint) =>
  hasLocalSignature(
    archive,
    entry.dataStart,
    entry.dataStart + entry.compressedSize + LOCAL_SIGNATURE.length - 1,
    checkpoint,
  );

/** Read again, because keeping it for every entry would take too much memory. */
function readCentralName(archive: ArchiveReader, { nameStart, nameEnd, extraEnd }: ListedEntry) {
  const bytes = archive.bytes(nameStart, extraEnd);
  const nameLength = nameEnd - nameStart;
  return { fileName: bytes.subarray(0, nameLength), extraField: bytes.subarray(nameLength) };
}

async function readLocalHeader(zip: ZipFile, entry: ListedEntry): Promise<LocalFileHeader | undefined> {
  // yauzl reads only these two fields of the entry.
  const position = { relativeOffsetOfLocalHeader: entry.headerStart, compressedSize: entry.compressedSize };
  try {
    return await zip.readLocalFileHeaderPromise(Object.assign(new Entry(), position));
  } catch {
    return undefined;
  }
}

/**
 * The CRC and sizes of the local header have to be the ones of the central directory. A size that is a zip64 marker is
 * read from the zip64 field.
 */
function hasSameSizes(header: LocalFileHeader, entry: ListedEntry): boolean {
  const hasDescriptor = (header.generalPurposeBitFlag & HAS_DESCRIPTOR) !== 0;
  // With a data descriptor the values follow the data, so a 0 in front of it says nothing.
  const isSame = (local: number, central: number) => local === central || (hasDescriptor && local === 0);
  if (!isSame(header.crc32, entry.crc32)) return false;

  const inZip64: number[] = []; // What a zip64 field has to hold, in its fixed order: the size, then the packed size.
  if (header.uncompressedSize === ZIP64_MARKER) inZip64.push(entry.size);
  else if (!isSame(header.uncompressedSize, entry.size)) return false;
  if (header.compressedSize === ZIP64_MARKER) inZip64.push(entry.compressedSize);
  else if (!isSame(header.compressedSize, entry.compressedSize)) return false;
  if (inZip64.length === 0) return true;

  const fields = readZip64Fields(header);
  if (fields === undefined) return false;
  if (fields.length === 0) return hasDescriptor;
  // Readers differ in which of several fields they use, so each one has to be right.
  return fields.every(
    (field) =>
      field.length >= inZip64.length * 8 &&
      inZip64.every((central, index) => isSame(Number(field.readBigUInt64LE(index * 8)), central)),
  );
}

/** Stored data is as long as the file, so more of it would be bytes that no reader of the file sees. */
function hasStoredSize({ method, encryption, compressedSize, size }: ListedEntry): boolean {
  return method !== STORED || compressedSize === size + (encryption === 0 ? 0 : ENCRYPTION_HEADER_BYTES);
}

/** Undefined when the extra field is broken, because nobody can say then which fields it has. */
function readZip64Fields(header: LocalFileHeader): Buffer[] | undefined {
  try {
    return parseExtraFields(header.extraField).flatMap(({ id, data }) => (id === ZIP64_FIELD ? [data] : []));
  } catch {
    return undefined;
  }
}

/**
 * A CRC and sizes can look like the signature of a local header, so a data descriptor must not be searched. It has to
 * be one that a reader would take for it: with its own signature, and with the values of the central directory.
 */
function findDescriptorEnd(
  archive: ArchiveReader,
  header: LocalFileHeader,
  entry: ListedEntry,
  dataEnd: number,
  directoryStart: number,
): number | undefined {
  const fields = readZip64Fields(header);
  if (fields === undefined) return undefined; // Nobody can say how long the sizes are.
  const isZip64 = fields.length > 0;
  const descriptorEnd = dataEnd + (isZip64 ? 24 : 16);
  if (descriptorEnd > directoryStart) return undefined;
  const bytes = archive.bytes(dataEnd, descriptorEnd);
  const [compressedSize, size] = isZip64
    ? [Number(bytes.readBigUInt64LE(8)), Number(bytes.readBigUInt64LE(16))]
    : [bytes.readUInt32LE(8), bytes.readUInt32LE(12)];
  const isDescriptor =
    bytes.readUInt32LE(0) === DESCRIPTOR_SIGNATURE &&
    bytes.readUInt32LE(4) === entry.crc32 &&
    compressedSize === entry.compressedSize &&
    size === entry.size;
  return isDescriptor ? descriptorEnd : undefined;
}
