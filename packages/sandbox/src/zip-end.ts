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

/** What the records at the end of an archive say about its central directory. */
export interface ArchiveEnd {
  entries: number;
  directoryStart: number;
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
  const commentLength = end.readUInt16LE(20);
  if (commentLength !== end.length - END_BYTES) throw new RejectedInputError("zip_corrupt");

  const fields = readZip64Fields(archive, endStart) ?? {
    disks: [end.readUInt16LE(4), end.readUInt16LE(6)],
    entries: BigInt(end.readUInt16LE(10)),
    directorySize: BigInt(end.readUInt32LE(12)),
    directoryStart: BigInt(end.readUInt32LE(16)),
  };
  if (fields.disks.some((disk) => disk !== 0)) throw new RejectedInputError("zip_corrupt"); // Part of a split archive.
  if (fields.entries > BigInt(limits.maxEntries)) {
    throw new RejectedInputError("zip_too_many_entries", { name: "maxEntries", max: limits.maxEntries });
  }
  if (fields.directoryStart + fields.directorySize > BigInt(endStart)) throw new RejectedInputError("zip_corrupt");
  return { entries: Number(fields.entries), directoryStart: Number(fields.directoryStart) };
}

interface EndFields {
  disks: number[];
  entries: bigint;
  directorySize: bigint;
  directoryStart: bigint;
}

/** Undefined for an archive without zip64. */
function readZip64Fields(archive: ArchiveReader, endStart: number): EndFields | undefined {
  const locatorStart = endStart - LOCATOR_BYTES;
  if (locatorStart < 0) return undefined;
  const locator = archive.bytes(locatorStart, endStart);
  if (locator.readUInt32LE(0) !== LOCATOR_SIGNATURE) return undefined;
  const start = Number(locator.readBigUInt64LE(8));
  const record = archive.bytes(start, start + ZIP64_END_BYTES);
  if (record.readUInt32LE(0) !== ZIP64_END_SIGNATURE) throw new RejectedInputError("zip_corrupt");
  return {
    disks: [locator.readUInt32LE(4), record.readUInt32LE(16), record.readUInt32LE(20)],
    entries: record.readBigUInt64LE(32),
    directorySize: record.readBigUInt64LE(40),
    directoryStart: record.readBigUInt64LE(48),
  };
}
