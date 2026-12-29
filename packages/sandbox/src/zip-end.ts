import type { ArchiveReader } from "./archive-reader.ts";
import { RejectedInputError } from "./input-error.ts";
import type { IntakeLimits } from "./limits.ts";

const END_BYTES = 22;
const MAX_COMMENT_BYTES = 0xffff;
const END_SIGNATURE = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const LOCATOR_BYTES = 20;
const LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_END_BYTES = 56;
const ZIP64_END_SIGNATURE = 0x06064b50;

const MARKER_16 = 0xffffn;
const MARKER_32 = 0xffffffffn;

/** What the records at the end of an archive say about its central directory. */
export interface ArchiveEnd {
  entries: number;
  directoryStart: number;
  /** Where the last entry has to end. */
  directoryEnd: number;
}

/**
 * Reads the end of the archive before yauzl does, because yauzl trusts the numbers in it. yauzl looks for the same
 * records in the same places, so both see the same directory.
 */
export function readArchiveEnd(archive: ArchiveReader, limits: IntakeLimits): ArchiveEnd {
  const tailStart = Math.max(0, archive.size - END_BYTES - MAX_COMMENT_BYTES);
  const tail = archive.bytes(tailStart, archive.size);
  const at = tail.length < END_BYTES ? -1 : tail.lastIndexOf(END_SIGNATURE, tail.length - END_BYTES);
  if (at === -1) throw new RejectedInputError("zip_truncated");
  const end = tail.subarray(at);
  const endStart = tailStart + at;
  if (end.readUInt16LE(20) !== end.length - END_BYTES) throw new RejectedInputError("zip_corrupt");

  const fields: EndFields = {
    disk: BigInt(end.readUInt16LE(4)),
    directoryDisk: BigInt(end.readUInt16LE(6)),
    entriesOnDisk: BigInt(end.readUInt16LE(8)),
    entries: BigInt(end.readUInt16LE(10)),
    directorySize: BigInt(end.readUInt32LE(12)),
    directoryStart: BigInt(end.readUInt32LE(16)),
  };
  const zip64 = readZip64End(archive, endStart);
  const { disk, directoryDisk, entriesOnDisk, entries, directorySize, directoryStart } = zip64?.fields ?? fields;
  if (disk !== 0n || directoryDisk !== 0n) throw new RejectedInputError("zip_corrupt"); // Part of a split archive.
  if (entries > BigInt(limits.maxEntries)) {
    throw new RejectedInputError("zip_too_many_entries", { name: "maxEntries", max: limits.maxEntries });
  }
  if (directoryStart + directorySize > BigInt(archive.size)) throw new RejectedInputError("zip_corrupt");

  // Another reader can go by another one of these values, and would then see files that the scan does not.
  const directoryEnd = zip64?.recordStart ?? endStart;
  const isConsistent =
    entriesOnDisk === entries &&
    directoryStart + directorySize === BigInt(directoryEnd) &&
    (zip64 === undefined || (zip64.endsAtLocator && repeats(fields, zip64.fields)));
  if (!isConsistent) throw new RejectedInputError("zip_inconsistent");
  return { entries: Number(entries), directoryStart: Number(directoryStart), directoryEnd };
}

interface EndFields {
  disk: bigint;
  directoryDisk: bigint;
  entriesOnDisk: bigint;
  entries: bigint;
  directorySize: bigint;
  directoryStart: bigint;
}

interface Zip64End {
  recordStart: number;
  endsAtLocator: boolean;
  fields: EndFields;
}

/** Undefined for an archive without zip64. */
function readZip64End(archive: ArchiveReader, endStart: number): Zip64End | undefined {
  const locatorStart = endStart - LOCATOR_BYTES;
  if (locatorStart < 0) return undefined;
  const locator = archive.bytes(locatorStart, endStart);
  if (locator.readUInt32LE(0) !== LOCATOR_SIGNATURE) return undefined;
  if (locator.readUInt32LE(4) !== 0) throw new RejectedInputError("zip_corrupt"); // The record is on another disk.
  const recordStart = Number(locator.readBigUInt64LE(8));
  const record = archive.bytes(recordStart, recordStart + ZIP64_END_BYTES);
  if (record.readUInt32LE(0) !== ZIP64_END_SIGNATURE) throw new RejectedInputError("zip_corrupt");
  return {
    recordStart,
    // The size of the record does not count its first 12 bytes.
    endsAtLocator: BigInt(recordStart) + 12n + record.readBigUInt64LE(4) === BigInt(locatorStart),
    fields: {
      disk: BigInt(record.readUInt32LE(16)),
      directoryDisk: BigInt(record.readUInt32LE(20)),
      entriesOnDisk: record.readBigUInt64LE(24),
      entries: record.readBigUInt64LE(32),
      directorySize: record.readBigUInt64LE(40),
      directoryStart: record.readBigUInt64LE(48),
    },
  };
}

/** Every field of the normal end record is a marker or has the same value as in zip64. */
function repeats(end: EndFields, zip64: EndFields): boolean {
  return (
    [MARKER_16, zip64.disk].includes(end.disk) &&
    [MARKER_16, zip64.directoryDisk].includes(end.directoryDisk) &&
    [MARKER_16, zip64.entriesOnDisk].includes(end.entriesOnDisk) &&
    [MARKER_16, zip64.entries].includes(end.entries) &&
    [MARKER_32, zip64.directorySize].includes(end.directorySize) &&
    [MARKER_32, zip64.directoryStart].includes(end.directoryStart)
  );
}
