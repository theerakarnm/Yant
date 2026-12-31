// Writes zip files for tests, also ones that no normal tool would write. No archive is ever committed.
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

/** The fields that a local header and a central directory record share. */
interface Header {
  name: string | Uint8Array;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  extra: Uint8Array;
}

export interface ZipEntry {
  name: string | Uint8Array;
  content?: string | Uint8Array;
  /** 8 (deflate) by default. Any other method stores the content as it is. */
  method?: number;
  flags?: number;
  /** Unix mode with the type bits, such as 0o120777 for a link. */
  mode?: number;
  /** The upper byte of "version made by": 3 is Unix, 0 is DOS. */
  madeBy?: number;
  /** Replaces the bytes between the headers. */
  data?: Uint8Array;
  /** Puts the CRC and the sizes behind the data and zeros into the local header. */
  descriptor?: boolean;
  /** Puts the sizes and the offset into zip64 fields. */
  zip64?: boolean;
  /** What only one of the two headers says. */
  local?: Partial<Header>;
  central?: Partial<Header> & { offset?: number | bigint };
  /** Bytes behind the record in the central directory. */
  afterRecord?: Uint8Array;
}

interface EndFields {
  disk: number;
  directoryDisk: number;
  entriesOnDisk: number;
  entries: number;
  directorySize: number;
  directoryStart: number;
}

export interface ZipOptions {
  comment?: string | Uint8Array;
  end?: Partial<EndFields>;
  /** Adds the zip64 end record. The normal one then holds only markers, unless `end` says something else. */
  zip64?: boolean | (Partial<Record<keyof EndFields, number | bigint>> & Zip64Extra);
}
interface Zip64Extra {
  recordSize?: number | bigint;
  recordOffset?: number | bigint;
  locatorDisk?: number;
  /** Bytes between the zip64 record and its locator. */
  gap?: Uint8Array;
}

const MARKER_16 = 0xffff;
const MARKER_32 = 0xffffffff;

/** Bytes between the entries are written as they are, and the central directory does not list them. */
export function writeZip(entries: readonly (ZipEntry | Uint8Array)[], options: ZipOptions = {}): Buffer {
  const body: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let position = 0;
  let count = 0;
  for (const entry of entries) {
    if (entry instanceof Uint8Array) {
      body.push(entry);
      position += entry.length;
      continue;
    }
    count++;
    const content = Buffer.from(entry.content ?? "");
    const method = entry.method ?? 8;
    const data = entry.data ?? (method === 8 ? deflateRawSync(content) : content);
    const flags = (entry.flags ?? 0) | (entry.descriptor ? 0x8 : 0);
    const header: Header = {
      name: entry.name,
      flags,
      method,
      crc: crc32(content),
      compressedSize: data.length,
      size: content.length,
      extra: Buffer.alloc(0),
    };
    const zip64 = { compressedSize: MARKER_32, size: MARKER_32 };
    const sizes = [u64(header.size), u64(header.compressedSize)];
    const local = {
      ...header,
      ...(entry.zip64 ? { ...zip64, extra: extraField(1, ...sizes) } : {}),
      ...(entry.descriptor ? { crc: 0, compressedSize: 0, size: 0 } : {}),
      ...entry.local,
    };
    const { offset = position, ...central } = {
      ...header,
      ...(entry.zip64 ? { ...zip64, extra: extraField(1, ...sizes, u64(entry.central?.offset ?? position)) } : {}),
      ...entry.central,
    };
    const descriptor = [u32(0x08074b50), u32(header.crc), u32(header.compressedSize), u32(header.size)];
    const written = Buffer.concat([
      u32(0x04034b50),
      u16(20),
      ...headerFields(local),
      Buffer.from(local.name),
      local.extra,
      data,
      ...(entry.descriptor ? descriptor : []),
    ]);
    directory.push(
      u32(0x02014b50),
      u16(20 | ((entry.madeBy ?? 3) << 8), 20),
      ...headerFields(central),
      u16(0, 0, 0),
      u32(((entry.mode ?? 0o100644) << 16) >>> 0),
      u32(entry.zip64 ? MARKER_32 : Number(offset)),
      Buffer.from(central.name),
      central.extra,
      entry.afterRecord ?? Buffer.alloc(0),
    );
    body.push(written);
    position += written.length;
  }
  const index = Buffer.concat(directory);
  return Buffer.concat([...body, index, ...writeEnd(count, index.length, position, options)]);
}

/** What a normal tool puts into an archive of a folder. A wrapper folder is a `prefix` that ends in "/". */
export function folderEntries(folder: string, prefix = ""): ZipEntry[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((item): ZipEntry[] => {
    const path = join(folder, item.name);
    const name = prefix + item.name;
    if (item.isDirectory()) return [{ name: `${name}/`, mode: 0o040755 }, ...folderEntries(path, `${name}/`)];
    if (item.isSymbolicLink()) return [{ name, mode: 0o120777, content: readlinkSync(path) }];
    return [{ name, content: readFileSync(path) }];
  });
}

function writeEnd(count: number, directorySize: number, directoryStart: number, options: ZipOptions): Uint8Array[] {
  const real: EndFields = {
    disk: 0,
    directoryDisk: 0,
    entriesOnDisk: count,
    entries: count,
    directorySize,
    directoryStart,
  };
  const comment = Buffer.from(options.comment ?? "");
  const markers = {
    entriesOnDisk: MARKER_16,
    entries: MARKER_16,
    directorySize: MARKER_32,
    directoryStart: MARKER_32,
  };
  const end = { ...real, ...(options.zip64 ? markers : {}), ...options.end };
  const parts = [
    u32(0x06054b50),
    u16(end.disk, end.directoryDisk, end.entriesOnDisk, end.entries),
    u32(end.directorySize, end.directoryStart),
    u16(comment.length),
    comment,
  ];
  if (!options.zip64) return parts;
  const {
    recordSize = 44,
    recordOffset,
    locatorDisk = 0,
    gap,
    ...fields
  } = options.zip64 === true ? {} : options.zip64;
  const large = { ...real, ...fields };
  return [
    u32(0x06064b50),
    u64(recordSize),
    u16(45, 45),
    u32(Number(large.disk), Number(large.directoryDisk)),
    u64(large.entriesOnDisk),
    u64(large.entries),
    u64(large.directorySize),
    u64(large.directoryStart),
    gap ?? Buffer.alloc(0),
    u32(0x07064b50, locatorDisk),
    u64(recordOffset ?? directoryStart + directorySize),
    u32(1),
    ...parts,
  ];
}

const headerFields = ({ name, flags, method, crc, compressedSize, size, extra }: Header) => [
  u16(flags, method, 0, 0x21), // 1 January 1980
  u32(crc, compressedSize, size),
  u16(Buffer.byteLength(name), extra.length),
];

/** A field for `extra`, with its id and length in front. */
export function extraField(id: number, ...data: Uint8Array[]): Buffer {
  const content = Buffer.concat(data);
  return Buffer.concat([u16(id, content.length), content]);
}

/** A Unicode path field for a header with this name. The CRC in it says which name it belongs to. */
export const unicodePath = (name: string | Uint8Array, path: string | Uint8Array, version = 1) =>
  extraField(0x7075, Buffer.from([version]), u32(crc32(name)), Buffer.from(path));

/** Thai text in code page 874, which old Windows tools write as the name of an entry. */
export const thai874 = (text: string) =>
  Buffer.from(Array.from(text, (char) => (char < "\x80" ? char.charCodeAt(0) : char.charCodeAt(0) - 0xe00 + 0xa0)));

function u16(...values: number[]): Buffer {
  const bytes = Buffer.alloc(values.length * 2);
  for (const [index, value] of values.entries()) bytes.writeUInt16LE(value, index * 2);
  return bytes;
}

export function u32(...values: number[]): Buffer {
  const bytes = Buffer.alloc(values.length * 4);
  for (const [index, value] of values.entries()) bytes.writeUInt32LE(value, index * 4);
  return bytes;
}

function u64(value: number | bigint): Buffer {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
}
