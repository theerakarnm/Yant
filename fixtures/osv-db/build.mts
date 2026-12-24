// Builds a small vulnerability database for tests, in the same layout as the real one. Every advisory next to this file
// is invented, and so is every package it names.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

export const OSV_FIXTURE_PUBLISHED_AT = "2026-01-02T03:04:05Z";

/** Writes the database into a data root, which the caller creates and removes. */
export function buildOsvFixture(dataRoot: string): void {
  const names = readdirSync(import.meta.dirname).filter((name) => name.endsWith(".json"));
  const zip = createZip(names.sort().map((name) => [name, readFileSync(join(import.meta.dirname, name))]));
  const dir = join(dataRoot, "osv-npm");
  mkdirSync(join(dir, "osv-scalibr/npm"), { recursive: true });
  writeFileSync(join(dir, "osv-scalibr/npm/all.zip"), zip);
  const sha256 = createHash("sha256").update(zip).digest("hex");
  const metadata = { publishedAt: OSV_FIXTURE_PUBLISHED_AT, sha256, bytes: zip.length };
  writeFileSync(join(dir, "data.json"), JSON.stringify(metadata));
}

/** Only what a small archive needs: no folders, no comments and no ZIP64. */
function createZip(files: readonly [name: string, content: Buffer][]): Buffer {
  const entries: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = deflateRawSync(content);
    // The local header and the directory entry both hold these fields: version 2.0, deflate, 1 January 1980.
    const shared = Buffer.concat([
      uint16(20, 0, 8, 0, 0x21),
      uint32(crc32(content), data.length, content.length),
      uint16(Buffer.byteLength(name), 0),
    ]);
    const entry = Buffer.concat([uint32(0x04034b50), shared, Buffer.from(name), data]);
    directory.push(uint32(0x02014b50), uint16(20), shared, uint16(0, 0, 0), uint32(0, offset), Buffer.from(name));
    entries.push(entry);
    offset += entry.length;
  }
  const index = Buffer.concat(directory);
  const end = [uint32(0x06054b50), uint16(0, 0, files.length, files.length), uint32(index.length, offset), uint16(0)];
  return Buffer.concat([...entries, index, ...end]);
}

function uint16(...values: number[]): Buffer {
  const bytes = Buffer.alloc(values.length * 2);
  for (const [index, value] of values.entries()) bytes.writeUInt16LE(value, index * 2);
  return bytes;
}

function uint32(...values: number[]): Buffer {
  const bytes = Buffer.alloc(values.length * 4);
  for (const [index, value] of values.entries()) bytes.writeUInt32LE(value, index * 4);
  return bytes;
}
