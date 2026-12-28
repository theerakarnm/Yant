import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { snapshot } from "../../../apps/cli/test/snapshot.ts";
import { extraField, writeZip, type ZipEntry, type ZipOptions } from "../../../apps/cli/test/zip-writer.ts";
import { RejectedInputError } from "./input-error.ts";
import { INTAKE_LIMITS } from "./limits.ts";
import { type PrepareOptions, type PreparePorts, prepareWorkspace } from "./workspace.ts";

const hostTemp = process.env.TMPDIR;
let temp: string;
beforeAll(() => {
  temp = mkdtempSync(join(tmpdir(), "yant-test-"));
  // The engine works in here, so everything it leaves behind or puts next to its own folder is visible.
  process.env.TMPDIR = mkdtempSync(join(temp, "engine-"));
});
afterAll(() => {
  if (hostTemp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = hostTemp;
  rmSync(temp, { recursive: true, force: true });
});

function save(bytes: Uint8Array): string {
  const path = join(mkdtempSync(join(temp, "zip-")), "input.bin"); // The name must not matter.
  writeFileSync(path, bytes);
  return path;
}
const zipOf = (entries: readonly ZipEntry[], options?: ZipOptions) => save(writeZip(entries, options));

/** Prepares an archive that has to be rejected, and checks that nothing around the workspace changed. */
async function reject(path: string, options?: PrepareOptions, ports?: Partial<PreparePorts>) {
  const before = snapshot(temp);
  const error = await prepareWorkspace(path, options, ports).then(
    (workspace) => {
      workspace.cleanUp();
      throw new Error("the archive was accepted");
    },
    (reason) => reason,
  );
  if (!(error instanceof RejectedInputError)) throw error;
  expect(snapshot(temp)).toEqual(before);
  expect(readdirSync(tmpdir())).toEqual([]);
  return error;
}

type Code = RejectedInputError["code"];
const ok: ZipEntry = { name: "ok.ts", content: "ok" };
const LINK = 0o120777;

describe("names in a zip", () => {
  const unsafe: [string, string | Uint8Array][] = [
    ["a parent folder", "../x"],
    ["a parent folder further in", "a/../../x"],
    ["a parent folder that stays inside", "a/../x"],
    ["a parent folder at the end", "a/.."],
    ["an absolute path", "/x"],
    ["a drive", "C:/x"],
    ["a drive without a slash", "c:x"],
    ["a parent folder with a backslash", "..\\x"],
    ["a backslash", "a\\b"],
    ["a NUL", "a\0b"],
    ["nothing", ""],
    ["a parent folder and bytes that are not UTF-8", Buffer.from([0x2e, 0x2e, 0x2f, 0xff])],
  ];
  test.each(unsafe)("AC-2: %s is rejected", async (_form, name) => {
    expect((await reject(zipOf([ok, { name, content: "x" }]))).code).toBe("zip_unsafe_path");
  });

  test.each(["node_modules/../../x", "__MACOSX/a\\b", ".git/a\0b", "dist/../"])(
    "AC-2: %j is rejected although the folder is excluded",
    async (name) => {
      expect((await reject(zipOf([ok, { name }]))).code).toBe("zip_unsafe_path");
    },
  );

  test("AC-5: the same file twice is rejected, also through another spelling of the path", async () => {
    for (const name of ["a/b.ts", "a//b.ts", "./a/./b.ts"]) {
      expect((await reject(zipOf([ok, { name: "a/b.ts", content: "1" }, { name, content: "2" }]))).code).toBe(
        "zip_duplicate_name",
      );
    }
  });

  test("AC-5: names that are equal in NFC are rejected on every system", async () => {
    const zip = zipOf([ok, { name: "caf\u00e9.ts" }, { name: "cafe\u0301.ts" }]);
    for (const answer of [true, false]) {
      expect((await reject(zip, {}, { isCaseSensitive: () => answer })).code).toBe("zip_duplicate_name");
    }
  });

  test.each<[string, ZipEntry[]]>([
    ["a file, then a file below it", [{ name: "a" }, { name: "a/b" }]],
    ["a file below another one, then that file", [{ name: "a/b/c" }, { name: "a/b" }]],
    ["a link, then a file below it", [{ name: "etc", content: "/etc", mode: LINK }, { name: "etc/passwd" }]],
    ["a file, then a link in its place", [{ name: "a" }, { name: "a", content: "/etc", mode: LINK }]],
    ["a file that is too large, then a file below it", [{ name: "a", content: "x".repeat(200) }, { name: "a/b" }]],
  ])("AC-5: %s is rejected", async (_name, entries) => {
    expect((await reject(zipOf([ok, ...entries]), { maxFileBytes: 100 })).code).toBe("zip_duplicate_name");
  });

  test.each([
    ["two files", "a.ts", "A.ts"],
    ["two folders", "Src/a.ts", "src/b.ts"],
    ["a file and a folder", "src", "SRC/a.ts"],
    ["folders in NFC and NFD", "caf\u00e9/a.ts", "cafe\u0301/b.ts"],
    ["sharp s and ss", "stra\u00dfe", "STRASSE"],
    ["both sharp s", "\u1e9e", "\u00df"],
    ["a long s", "\u017f", "s"],
    ["a final sigma", "\u03c2", "\u03c3"],
    ["the fi ligature", "\ufb01", "fi"],
    ["the Kelvin sign", "\u212a", "k"],
  ])("AC-5: %s that differ in case are rejected where the disk ignores case", async (_name, first, second) => {
    const zip = zipOf([ok, { name: first }, { name: second }]);
    expect((await reject(zip, {}, { isCaseSensitive: () => false })).code).toBe("zip_case_collision");
  });
});

describe("an archive that cannot be read", () => {
  const whole = writeZip([ok, { name: "b.ts", content: "b" }]);

  test.each<[string, Uint8Array, Code]>([
    ["0 bytes", Buffer.alloc(0), "zip_empty"],
    ["no entry", writeZip([]), "zip_empty"],
    ["only folder entries", writeZip([{ name: "a/" }, { name: "./" }, { name: "b", mode: 0o040755 }]), "zip_empty"],
    ["one byte", Buffer.from("P"), "input_not_zip"],
    ["three bytes of a zip", whole.subarray(0, 3), "input_not_zip"],
    ["another kind of file", Buffer.from('{"a": 1}'), "input_not_zip"],
    ["bytes in front of a zip", Buffer.concat([Buffer.from("#!/bin/sh\n"), whole]), "input_not_zip"],
    ["only the first bytes of a zip", whole.subarray(0, 4), "zip_truncated"],
    ["a missing end", whole.subarray(0, -30), "zip_truncated"],
    ["one missing byte", whole.subarray(0, -1), "zip_truncated"],
    ["a cut comment", writeZip([ok], { comment: "comment" }).subarray(0, -1), "zip_corrupt"],
    ["bytes after the end", Buffer.concat([whole, Buffer.from("x")]), "zip_corrupt"],
    ["an end that is too far away", Buffer.concat([whole, Buffer.alloc(65_536)]), "zip_truncated"],
    ["a password", writeZip([{ ...ok, flags: 0x1 }]), "zip_encrypted"],
    ["AES encryption", writeZip([{ ...ok, flags: 0x1, method: 99 }]), "zip_encrypted"],
    ["strong encryption", writeZip([ok, { name: "b.ts", flags: 0x41 }]), "zip_encrypted"],
    ["bzip2", writeZip([{ ...ok, method: 12 }]), "zip_unsupported_method"],
    ["deflate64", writeZip([{ ...ok, method: 9 }]), "zip_unsupported_method"],
  ])("AC-6: %s", async (_name, bytes, code) => {
    expect((await reject(save(bytes))).code).toBe(code);
  });

  test("AC-6: a password on files that are not scanned does not matter for the other files", async () => {
    const hidden = { content: "x", flags: 0x1, method: 99 };
    const zip = zipOf([ok, { name: "node_modules/a.js", ...hidden }, { name: "link", ...hidden, mode: LINK }, ok]);
    expect((await reject(zip)).code).toBe("zip_duplicate_name"); // So the reader went past them.
  });

  const far = 2n ** 60n;
  test.each<[string, Uint8Array]>([
    ["a directory at 2^60", writeZip([ok], { zip64: { directoryStart: far } })],
    ["a directory of 2^60 bytes", writeZip([ok], { zip64: { directorySize: far } })],
    ["a zip64 record at 2^60", writeZip([ok], { zip64: { recordOffset: far } })],
    ["a zip64 record at 2^64 - 1", writeZip([ok], { zip64: { recordOffset: 2n ** 64n - 1n } })],
    ["a zip64 record that is something else", writeZip([ok], { zip64: { recordOffset: 0 } })],
    ["a directory behind the end of the file", writeZip([ok], { end: { directoryStart: 0xfffffff0 } })],
    ["a second disk", writeZip([ok], { end: { disk: 1 } })],
    ["a directory on another disk", writeZip([ok], { end: { directoryDisk: 1 } })],
    ["a zip64 record on another disk", writeZip([ok], { zip64: { locatorDisk: 1 } })],
    ["a second zip64 disk", writeZip([ok], { zip64: { disk: 1 } })],
    ["a zip64 directory on another disk", writeZip([ok], { zip64: { directoryDisk: 1 } })],
    ["a local header at 2^60", writeZip([{ ...ok, zip64: true, central: { offset: far } }])],
    ["a local header behind the end of the file", writeZip([{ ...ok, central: { offset: 0xfffffff0 } }])],
    ["a local header that is something else", writeZip([ok, { name: "b.ts", central: { offset: 1 } }])],
    ["packed data of 4 GB", writeZip([{ ...ok, central: { compressedSize: 0xfffffff0 } }])],
    ["a broken extra field", writeZip([{ ...ok, central: { extra: Buffer.from([1, 0, 99, 0, 1]) } }])],
    ["a zip64 field without values", writeZip([{ ...ok, central: { size: 0xffffffff, extra: extraField(1) } }])],
  ])("AC-6: %s is damage and not a crash", async (_name, bytes) => {
    expect((await reject(save(bytes))).code).toBe("zip_corrupt");
  });
});

describe("limits of a zip", () => {
  const nested = (depth: number) => [...Array(depth - 1).fill("d"), "a.ts"].join("/");

  test.each<[string, ZipEntry[], PrepareOptions, Code, string, number]>([
    ["archive size", [ok], { maxArchiveBytes: 100 }, "zip_too_large", "maxArchiveBytes", 100],
    ["entries", [ok, { name: "a/" }, { name: "b/" }], { maxEntries: 2 }, "zip_too_many_entries", "maxEntries", 2],
    ["folders without an entry", [ok, { name: "a/b/c" }], { maxEntries: 3 }, "zip_too_many_entries", "maxEntries", 3],
    ["files", [ok, { name: "a.ts" }, { name: "b.ts" }], { maxFiles: 2 }, "input_too_many_files", "maxFiles", 2],
    ["path length", [ok, { name: "d/a.ts" }], { maxPathBytes: 5 }, "zip_path_too_long", "maxPathBytes", 5],
    ["path length in UTF-8", [ok, { name: "ก.ts" }], { maxPathBytes: 5 }, "zip_path_too_long", "maxPathBytes", 5],
    ["folder path length", [ok, { name: "folder/" }], { maxPathBytes: 5 }, "zip_path_too_long", "maxPathBytes", 5],
    ["depth", [ok, { name: nested(4) }], { maxPathDepth: 3 }, "zip_path_too_long", "maxPathDepth", 3],
    ["default depth", [ok, { name: nested(65) }], {}, "zip_path_too_long", "maxPathDepth", 64],
    ["name length", [ok, { name: "x".repeat(256) }], {}, "zip_path_too_long", "maxSegmentBytes", 255],
    ["name length in UTF-8", [ok, { name: "ก".repeat(86) }], {}, "zip_path_too_long", "maxSegmentBytes", 255],
    ["a link's name", [ok, { name: "x".repeat(256), mode: LINK }], {}, "zip_path_too_long", "maxSegmentBytes", 255],
  ])("a zip over the limit for %s is rejected", async (_name, entries, options, code, name, max) => {
    const error = await reject(zipOf(entries), options);
    expect({ code: error.code, limit: error.limit }).toMatchObject({ code, limit: { name, max } });
  });

  test("AC-4: too many entries are rejected from their number alone", async () => {
    const zip = zipOf([ok], { zip64: { entries: INTAKE_LIMITS.maxEntries + 1 } });
    expect(await reject(zip)).toMatchObject({ code: "zip_too_many_entries", limit: { max: 250_000 } });
    expect((await reject(zipOf([ok], { zip64: { entries: 2n ** 64n - 1n } }))).code).toBe("zip_too_many_entries");
  });

  test.each([
    ["while it looks for a wrapper folder", 3, 6],
    ["while it checks the entries", 13, 15],
    ["while it compares the local headers", 23, 25],
  ])("AC-4: a slow archive runs out of time %s", async (_name, maxExtractSeconds, expectedCalls) => {
    let calls = 0;
    const now = () => ++calls * 1000;
    const entries = Array.from({ length: 10 }, (_, index) => ({ name: `d/${index}.ts` }));
    const error = await reject(zipOf(entries), { maxExtractSeconds }, { now });
    expect(error).toMatchObject({
      code: "input_timeout",
      limit: { name: "maxExtractSeconds", max: maxExtractSeconds },
    });
    expect(calls).toBe(expectedCalls);
  });
});

/** Two files whose headers are right, but the second one lies inside the data of the first. */
const nested: ZipEntry[] = [
  { name: "a.ts", content: writeZip([{ name: "b.ts", content: "b" }]), method: 0 },
  { name: "b.ts", content: "b", central: { offset: 34 } },
];

describe("an archive that contradicts itself", () => {
  const b: ZipEntry = { name: "b.ts", content: "b".repeat(50) };
  test.each<[string, ZipEntry[]]>([
    ["another name in the local header", [{ ...b, local: { name: "c.ts" } }]],
    ["a longer name in the local header", [{ ...b, local: { name: "b.tsx" } }]],
    ["another method in the local header", [{ ...b, local: { method: 0 } }]],
    ["a password in the local header only", [{ ...b, local: { flags: 0x1 } }]],
    ["strong encryption in the local header only", [{ ...b, local: { flags: 0x40 } }]],
    ["another size in the local header", [{ ...b, local: { size: 49 } }]],
    ["another packed size in the local header", [{ ...b, local: { compressedSize: 1 } }]],
    ["another CRC in the local header", [{ ...b, local: { crc: 1 } }]],
    ["a zip64 marker as the CRC", [{ ...b, local: { crc: 0xffffffff } }]],
    ["two files on the same data", [b, { ...b, name: "c.ts", central: { offset: 0 } }]],
    ["a file inside the data of another one", nested],
    ["data that runs into the directory", [{ ...b, descriptor: true, central: { compressedSize: 80 } }]],
  ])("AC-21: %s", async (_name, entries) => {
    expect((await reject(zipOf(entries))).code).toBe("zip_inconsistent");
  });
});

describe("an archive with several problems", () => {
  const unsafe: ZipEntry = { name: "../x" };
  const locked: ZipEntry = { name: "locked.ts", flags: 0x1 };
  const method: ZipEntry = { name: "method.ts", method: 12 };
  const strong: ZipEntry = { name: "strong.ts", flags: 0x40 };
  const long: ZipEntry = { name: "x".repeat(300) };
  const broken: ZipEntry = { name: "broken.ts", central: { extra: Buffer.from([1, 0, 99, 0, 1]) } };
  test.each<[Code, ZipEntry[]]>([
    ["zip_unsafe_path", [unsafe, locked, method, ok, ok, long, broken]],
    ["zip_encrypted", [locked, unsafe, method, broken]],
    ["zip_unsupported_method", [method, ok, ok, locked, unsafe]],
    ["zip_encrypted", [strong, unsafe]],
    ["zip_path_too_long", [long, ok, ok, unsafe]],
    ["zip_duplicate_name", [ok, ok, long, unsafe]],
    ["zip_corrupt", [broken, unsafe]],
  ])("%s: the first entry decides", async (code, entries) => {
    expect((await reject(zipOf(entries))).code).toBe(code);
  });

  test("inside one entry the order of the rules decides", async () => {
    const all = { flags: 0x1, method: 12 };
    const code = async (entry: ZipEntry) => (await reject(zipOf([{ name: "a" }, entry]))).code;
    expect(await code({ name: `../${"x".repeat(300)}`, ...all })).toBe("zip_unsafe_path");
    expect(await code({ name: "a", ...all })).toBe("zip_encrypted");
    expect(await code({ name: "a", method: 12 })).toBe("zip_unsupported_method");
    expect(await code({ name: `a/${"x".repeat(300)}` })).toBe("zip_duplicate_name");
  });

  test("a problem in the directory comes before one in a local header, and headers keep the order", async () => {
    const damaged: ZipEntry = { name: "damaged.ts", central: { offset: 1 } };
    const changed: ZipEntry = { name: "changed.ts", local: { method: 0 } };
    expect((await reject(zipOf([damaged, changed, locked]))).code).toBe("zip_encrypted");
    expect((await reject(zipOf([damaged, changed]))).code).toBe("zip_corrupt");
    expect((await reject(zipOf([changed, damaged]))).code).toBe("zip_inconsistent");
    expect((await reject(zipOf([...nested, damaged]))).code).toBe("zip_inconsistent");
  });
});

test("AC-20: no rejection repeats a name from the archive", async () => {
  const marker = `marker${crypto.randomUUID()}`;
  const file = (patch: Partial<ZipEntry> = {}): ZipEntry => ({ name: `${marker}/${crypto.randomUUID()}`, ...patch });
  const archives: [Code, ZipEntry[]][] = [
    ["zip_corrupt", [file({ central: { extra: Buffer.from([1, 0, 99, 0, 1]) } })]],
    ["zip_encrypted", [file({ flags: 0x40 })]],
    ["zip_unsupported_method", [file({ method: 12 })]],
    ["zip_unsafe_path", [file(), { name: `../${marker}` }]],
    ["zip_path_too_long", [file(), { name: marker.repeat(20) }]],
    ["zip_inconsistent", [file({ local: { name: `other-${marker}` } })]],
    ["zip_duplicate_name", [ok, { name: marker }, { name: marker }]],
    ["zip_case_collision", [ok, { name: marker }, { name: marker.toUpperCase() }]],
    ["zip_empty", [{ name: `${marker}/` }]],
  ];
  for (const [code, entries] of archives) {
    const error = await reject(zipOf(entries, { comment: marker }), {}, { isCaseSensitive: () => false });
    expect(error.code).toBe(code);
    expect(Bun.inspect(error, { depth: 10 }) + JSON.stringify(error)).not.toContain(marker);
  }
});
