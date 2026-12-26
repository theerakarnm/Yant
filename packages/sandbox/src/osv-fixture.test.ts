import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { buildOsvFixture, OSV_FIXTURE_PUBLISHED_AT } from "../../../fixtures/osv-db/build.mts";
import { readScannerData } from "./scanner-data.ts";

const SOURCES = join(import.meta.dir, "../../../fixtures/osv-db");
const ZIP = "osv-npm/osv-scalibr/npm/all.zip";

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "yant-test-"));
  buildOsvFixture(root);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** Goes through the directory at the end of the archive, as real readers do. */
function readZip(zip: Buffer): Map<string, string> {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const files = new Map<string, string>();
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const [checksum, packed, size] = [16, 20, 24].map((field) => zip.readUInt32LE(at + field)) as [
      number,
      number,
      number,
    ];
    const nameEnd = at + 46 + zip.readUInt16LE(at + 28);
    const name = zip.toString("utf8", at + 46, nameEnd);
    const entry = zip.readUInt32LE(at + 42);
    expect(zip.readUInt32LE(entry)).toBe(0x04034b50);
    // Everything after the version is the same in both places.
    expect(zip.subarray(entry + 4, entry + 30)).toEqual(zip.subarray(at + 6, at + 32));
    const start = entry + 30 + zip.readUInt16LE(entry + 26);
    const content = inflateRawSync(zip.subarray(start, start + packed));
    expect([content.length, crc32(content)]).toEqual([size, checksum]);
    files.set(name, content.toString("utf8"));
    at = nameEnd;
  }
  expect(at).toBe(end);
  return files;
}

test("the sandbox accepts the metadata, which describes the archive", async () => {
  const dir = join(root, "osv-npm");
  expect(await readScannerData(root, "osv-npm")).toEqual({ dir, publishedAt: OSV_FIXTURE_PUBLISHED_AT });
  const zip = readFileSync(join(root, ZIP));
  const { sha256, bytes } = JSON.parse(readFileSync(join(dir, "data.json"), "utf8"));
  expect({ sha256, bytes }).toEqual({ sha256: createHash("sha256").update(zip).digest("hex"), bytes: zip.length });
});

test("the archive holds every advisory, unchanged and under its ID", () => {
  const files = readZip(readFileSync(join(root, ZIP)));
  const sources = readdirSync(SOURCES).filter((name) => name.endsWith(".json"));
  expect([...files.keys()]).toEqual(sources.sort());
  for (const [name, text] of files) {
    expect(text).toBe(readFileSync(join(SOURCES, name), "utf8"));
    expect(`${JSON.parse(text).id}.json`).toBe(name);
  }
});

test("the advisories cover every kind, and name only invented packages", () => {
  const kinds = [...readZip(readFileSync(join(root, ZIP))).values()].map((text) => {
    const { id, severity, affected, database_specific } = JSON.parse(text);
    expect(affected).toHaveLength(1);
    const [{ package: subject, ranges }] = affected;
    expect(subject.ecosystem).toBe("npm");
    const fixed = ranges[0].events.find((event: { fixed?: string }) => event.fixed !== undefined)?.fixed;
    return [subject.name, id.split("-")[0], severity !== undefined, database_specific?.severity, fixed];
  });
  expect(kinds).toEqual([
    ["yant-fixture-cvss", "GHSA", true, undefined, "1.2.0"],
    ["yant-fixture-label", "GHSA", false, "HIGH", "2.0.1"],
    ["yant-fixture-unrated", "GHSA", false, undefined, "1.0.1"],
    ["yant-fixture-unfixed", "GHSA", false, "MODERATE", undefined],
    ["yant-fixture-double", "GHSA", false, "LOW", "1.1.0"],
    ["yant-fixture-double", "GHSA", true, undefined, "1.3.0"],
    ["yant-fixture-malware", "MAL", false, undefined, undefined],
  ]);
});
