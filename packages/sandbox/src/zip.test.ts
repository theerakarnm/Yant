import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { constants, crc32, deflateRawSync } from "node:zlib";
import { snapshot } from "../../../apps/cli/test/snapshot.ts";
import {
  extraField,
  thai874,
  u32,
  unicodePath,
  writeZip,
  type ZipEntry,
  type ZipOptions,
} from "../../../apps/cli/test/zip-writer.ts";
import { type ExceededLimit, InputError, RejectedInputError } from "./input-error.ts";
import { INTAKE_LIMITS } from "./limits.ts";
import { writeNewFile } from "./source-copy.ts";
import { type PrepareOptions, type PreparePorts, prepareWorkspace } from "./workspace.ts";
import { isCaseSensitive } from "./zip.ts";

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

/** They go after each test, because `reject` reads everything in `temp` twice. */
const savedFolders: string[] = [];
afterEach(() => {
  for (const folder of savedFolders.splice(0)) rmSync(folder, { recursive: true });
});

function save(bytes: Uint8Array): string {
  const folder = mkdtempSync(join(temp, "zip-"));
  savedFolders.push(folder);
  const path = join(folder, "input.bin"); // The name must not matter.
  writeFileSync(path, bytes);
  return path;
}
const zipOf = (entries: readonly (ZipEntry | Uint8Array)[], options?: ZipOptions) => save(writeZip(entries, options));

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
const FOLDER = 0o040755;
const token = ["gh", "p_"].join("") + crypto.randomUUID().replaceAll("-", "").padEnd(36, "0");

/** Prepares an archive that has to be accepted, and says what is in the workspace. */
async function accept(path: string, options?: PrepareOptions, ports?: Partial<PreparePorts>) {
  const workspace = await prepareWorkspace(path, options, ports);
  try {
    const disk = Object.entries(snapshot(workspace.sourceRoot)).map(([name, content]) => {
      const { mode } = lstatSync(name);
      return [relative(workspace.sourceRoot, name), { content, mode: mode.toString(8) }] as const;
    });
    const { files, omittedFiles, coverageNote, contentHash, totalBytes } = workspace;
    return { files, omittedFiles, coverageNote, contentHash, totalBytes, disk: Object.fromEntries(disk) };
  } finally {
    workspace.cleanUp();
  }
}

/** The default port, which also keeps what it wrote. */
function recordWrites() {
  const written: { path: string; bytes: number }[] = [];
  const writeFile: PreparePorts["writeFile"] = (path, content) => {
    written.push({ path, bytes: content.length });
    writeNewFile(path, content);
  };
  return { written, writeFile };
}

const text = (content: string) => Buffer.from(content).toString("base64");

/** Deflate that keeps the first part readable, so a zip in it still has its signatures. */
const storedThenDeflated = (first: Buffer, rest: Buffer) =>
  Buffer.concat([deflateRawSync(first, { level: 0, finishFlush: constants.Z_SYNC_FLUSH }), deflateRawSync(rest)]);

describe("a zip and a directory with the same files", () => {
  const big = "x".repeat(2000);
  const files: Record<string, string> = {
    "a.ts": "a",
    "web/b.ts": "b",
    "web/ข้อมูล/ค.ts": "c",
    "text.png": "not a picture",
    "real.png": "\x89PNG\0",
    "inner.zip": "PK\x03\x04\0",
    "big.txt": big,
    "web/yarn.lock": big,
    ".git/config": "1",
    "web/.git": "gitdir: elsewhere",
    "node_modules/x/dist/index.js": "1",
    "web/.next/a.js": "1",
    "dist/real.png": "\0",
    ".DS_Store": "1",
    "web/.DS_Store": "2",
    "__MACOSX/web/._b.ts": "3",
  };
  const link = { name: "web/link", content: "../a.ts", mode: LINK };
  const entries = [...Object.entries(files).map(([name, content]) => ({ name, content })), link];
  const wrap = (folder: string) =>
    entries.map((entry) =>
      /^(__MACOSX|\.DS_Store)/.test(entry.name) ? entry : { ...entry, name: folder + entry.name },
    );

  function makeDirectory(): string {
    const dir = mkdtempSync(join(temp, "repo-"));
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    symlinkSync("../a.ts", join(dir, "web/link"));
    return dir;
  }

  test.each<[string, Buffer]>([
    ["as it is", writeZip(entries)],
    ["in another order", writeZip(entries.toReversed())],
    ["not compressed", writeZip(entries.map((entry) => ({ ...entry, method: 0 })))],
    ["in a wrapper folder", writeZip(wrap("project-1.0/"))],
    ["in a wrapper folder with an entry of its own", writeZip([{ name: "p/" }, ...wrap("p/"), { name: "other/" }])],
    [
      "with a comment and folder entries",
      writeZip([{ name: "web/" }, ...entries, { name: "web/" }], { comment: "abc" }),
    ],
  ])("give the same workspace: %s", async (_name, zip) => {
    const options = { maxFileBytes: 1024 };
    const expected = await accept(makeDirectory(), options);
    expect(expected.files).toEqual(["a.ts", "text.png", "web/b.ts", "web/ข้อมูล/ค.ts"]);
    expect(expected.omittedFiles).toEqual(["big.txt", "inner.zip", "real.png", "web/link", "web/yarn.lock"]);
    expect(expected.coverageNote).toBe(
      "Not scanned: 2 binary; 2 over 1024 bytes; 1 links or special files; folders named .next, dist, node_modules.",
    );
    expect(await accept(save(zip), options)).toEqual(expected);
  });

  test("AC-7: nothing that is left out is ever written", async () => {
    for (const input of [makeDirectory(), save(writeZip(entries)), save(writeZip(wrap("p/")))]) {
      const { written, writeFile } = recordWrites();
      const { disk, files: kept } = await accept(input, { maxFileBytes: 1024 }, { writeFile });
      const paths = written.map(({ path }) => path.slice(path.indexOf("/scan/source/") + "/scan/source/".length));
      expect(paths.sort()).toEqual([...kept]);
      expect(Object.keys(disk).sort()).toEqual([...kept, "web", "web/ข้อมูล"].sort());
    }
  });

  test("only one wrapper folder is removed, and never one that is not scanned", async () => {
    const list = async (...names: string[]) => (await accept(zipOf(names.map((name) => ({ name }))))).files;
    expect(await list("a/b/c.ts", "a/b/d.ts")).toEqual(["b/c.ts", "b/d.ts"]);
    expect(await list("a/b.ts", "c/d.ts")).toEqual(["a/b.ts", "c/d.ts"]);
    expect(await list("a/b.ts", "c.ts")).toEqual(["a/b.ts", "c.ts"]);
    expect(await list("a/b.ts", "a/dist/c.ts")).toEqual(["b.ts"]);
    expect((await reject(zipOf([{ name: "dist/a.ts" }, { name: "dist/b.ts" }]))).code).toBe("input_no_files");
  });

  test("a link at the top keeps the folder beside it", async () => {
    const zip = zipOf([{ name: "a/b.ts" }, { name: "link", mode: LINK }]);
    expect((await accept(zip)).files).toEqual(["a/b.ts"]);
  });
});

describe("a valid zip", () => {
  test.each<[string, ZipEntry, string]>([
    ["with a data descriptor", { ...ok, descriptor: true }, "ok.ts"],
    ["with a stored file and a data descriptor", { ...ok, descriptor: true, method: 0 }, "ok.ts"],
    ["with zip64 sizes", { ...ok, zip64: true }, "ok.ts"],
    ["with a Thai name without the UTF-8 flag", { ...ok, name: "ข้อมูล.ts" }, "ข้อมูล.ts"],
    ["with a Thai name and the UTF-8 flag", { ...ok, name: "ข้อมูล.ts", flags: 0x800 }, "ข้อมูล.ts"],
    [
      "with a CP437 name, also with the UTF-8 flag",
      { ...ok, name: Buffer.from("caf\x82.ts", "latin1"), flags: 0x800 },
      "café.ts",
    ],
    ["with a BOM in a name", { ...ok, name: "\ufeffok.ts" }, "\ufeffok.ts"],
    ["with characters that look like dots and slashes", { ...ok, name: "\u2024\u2024\u2215x" }, "\u2024\u2024\u2215x"],
    ["with control characters in a name", { ...ok, name: "a\n\x1b[31m\u202e.ts" }, "a\n\x1b[31m\u202e.ts"],
    ["with dots and slashes to spare", { ...ok, name: "././/ok.ts" }, "ok.ts"],
    ["with a name that has dots", { ...ok, name: "..ok...ts" }, "..ok...ts"],
    ["with DOS attributes", { ...ok, mode: 0, madeBy: 0 }, "ok.ts"],
  ])("%s is unpacked", async (_name, entry, path) => {
    const { files, disk } = await accept(zipOf([entry]));
    expect(files).toEqual([path]);
    expect(Object.values(disk)).toEqual([{ content: text("ok"), mode: "100600" }]);
  });

  test.each<[string, ZipOptions]>([
    ["a comment", { comment: "0123456789abcdef0123456789abcdef01234567" }],
    ["the longest comment", { comment: "x".repeat(65_535) }],
    ["zip64 records", { zip64: true }],
    [
      "zip64 records, a comment and real values in both places",
      { zip64: true, comment: "x", end: { entries: 2, entriesOnDisk: 2 } },
    ],
  ])("AC-6: %s at the end is no problem", async (_name, options) => {
    const { files } = await accept(zipOf([ok, { name: "b.ts", zip64: true }], options));
    expect(files).toEqual(["b.ts", "ok.ts"]);
  });

  test("with empty files and folders is unpacked, but the folders are not created", async () => {
    const empty: ZipEntry = { name: "empty.ts", data: Buffer.alloc(0) };
    const zip = zipOf([ok, empty, { name: "b.ts" }, { name: "stored.ts", method: 0 }, { name: "folder/" }]);
    expect(Object.keys((await accept(zip)).disk).sort()).toEqual(["b.ts", "empty.ts", "ok.ts", "stored.ts"]);
  });

  test("at the limits is unpacked", async () => {
    const depth = [...Array(63).fill("d"), "a.ts"].join("/");
    const long = `${"x".repeat(255)}/${"y".repeat(255)}/${"z".repeat(255)}/${"w".repeat(32)}`;
    expect((await accept(zipOf([ok, { name: depth }, { name: long }]))).files).toEqual([depth, "ok.ts", long]);
    const limits = { maxFiles: 2, maxTotalBytes: 4, maxFileBytes: 2, maxEntries: 3, maxPathBytes: 5, maxPathDepth: 1 };
    const zip = writeZip([ok, { name: "b.ts", content: "bb" }, { name: "c/" }]);
    expect((await accept(save(zip), { ...limits, maxArchiveBytes: zip.length })).totalBytes).toBe(4);
  });

  test("may have long names in folders that are not scanned, and in the wrapper folder", async () => {
    const long = "x".repeat(300);
    const deep = `node_modules/${"d/".repeat(100)}a.js`;
    expect((await accept(zipOf([ok, { name: `dist/${long}` }, { name: deep }]))).files).toEqual(["ok.ts"]);
    expect((await accept(zipOf([{ name: `${long}/a.ts` }]), { maxPathBytes: 5 })).files).toEqual(["a.ts"]);
  });
});

test("AC-3: only regular private files are written, and links and special files are named", async () => {
  const special = { link: LINK, "a/char": 0o020644, "a/block": 0o060644, "a/pipe": 0o010644, "a/socket": 0o140755 };
  const entries: ZipEntry[] = [
    ...Object.entries(special).map(([name, mode]) => ({ name, mode, content: "/etc/passwd" })),
    { name: "a/dos-link", mode: LINK, content: "/etc/passwd", madeBy: 0 },
    { name: "a/setuid", mode: 0o104755, content: "s" },
    {
      name: "a/all",
      mode: 0o107777,
      content: "s",
      central: { extra: extraField(0x000d, Buffer.alloc(12), Buffer.from("/etc/passwd")) },
    },
    { name: "a/folder/", mode: 0o040777 },
  ];
  const { files, omittedFiles, coverageNote, disk } = await accept(zipOf([ok, ...entries]));
  expect(files).toEqual(["a/all", "a/setuid", "ok.ts"]);
  expect(omittedFiles).toEqual(["a/block", "a/char", "a/dos-link", "a/pipe", "a/socket", "link"]);
  expect(coverageNote).toBe("Not scanned: 6 links or special files.");
  expect(disk).toEqual({
    a: { content: "folder", mode: "40700" },
    "a/all": { content: text("s"), mode: "100600" },
    "a/setuid": { content: text("s"), mode: "100600" },
    "ok.ts": { content: text("ok"), mode: "100600" },
  });
});

describe("a zip bomb", () => {
  const zeros = Buffer.alloc(1024 * 1024);

  test("AC-4: a large file that says so is skipped", async () => {
    const { files, omittedFiles, coverageNote } = await accept(zipOf([ok, { name: "bomb.txt", content: zeros }]), {
      maxFileBytes: 1024,
    });
    expect({ files, omittedFiles }).toEqual({ files: ["ok.ts"], omittedFiles: ["bomb.txt"] });
    expect(coverageNote).toBe("Not scanned: 1 over 1024 bytes.");
  });

  test("AC-4: many files stop at the total size", async () => {
    const { written, writeFile } = recordWrites();
    const entries = Array.from({ length: 10 }, (_, index) => ({ name: `${index}.txt`, content: zeros }));
    const error = await reject(zipOf(entries), { maxTotalBytes: 3.5 * zeros.length }, { writeFile });
    expect(error).toMatchObject({ code: "input_too_large", limit: { name: "maxTotalBytes" } });
    expect(written.map(({ bytes }) => bytes)).toEqual([zeros.length, zeros.length, zeros.length]);
  });

  test("AC-4: a large file that claims to be small is stopped, and nothing of it is written", async () => {
    const { written, writeFile } = recordWrites();
    let calls = 0;
    const now = () => ++calls;
    const lie = { size: 10 };
    const zip = zipOf([{ name: "a.txt", content: zeros, local: lie, central: lie }]);
    expect((await reject(zip, {}, { writeFile, now })).code).toBe("zip_inconsistent");
    expect(written).toEqual([]);
    expect(calls).toBe(6); // The clock is read once for each chunk, and this is the first one.
  });

  test("AC-4: files that share data are rejected before anything is unpacked", async () => {
    const { written, writeFile } = recordWrites();
    expect((await reject(zipOf(nested), {}, { writeFile })).code).toBe("zip_inconsistent");
    expect(written).toEqual([]);
  });

  test("AC-4: an archive in the archive is skipped and never opened", async () => {
    const inner = writeZip([{ name: "../../x", content: zeros }]);
    const { files, coverageNote } = await accept(zipOf([ok, { name: "inner.zip", content: inner }]));
    expect(files).toEqual(["ok.ts"]);
    expect(coverageNote).toBe("Not scanned: 1 binary.");
  });

  test.each([
    ["before a file", Buffer.alloc(0), 3, 5],
    ["in the middle of a file", zeros, 6, 8],
  ])("AC-4: a slow archive runs out of time %s", async (_name, content, maxExtractSeconds, expectedCalls) => {
    const { written, writeFile } = recordWrites();
    let calls = 0;
    const now = () => ++calls * 1000;
    const zip = zipOf([{ name: "a.txt", content, method: 0 }]);
    const error = await reject(zip, { maxExtractSeconds }, { now, writeFile });
    expect(error).toMatchObject({
      code: "input_timeout",
      limit: { name: "maxExtractSeconds", max: maxExtractSeconds },
    });
    expect(calls).toBe(expectedCalls);
    expect(written).toEqual([]);
  });

  test("AC-4, AC-35: memory does not grow with the size of a bomb", async () => {
    const script = join(temp, "prepare.ts");
    writeFileSync(
      script,
      `import { prepareWorkspace } from ${JSON.stringify(join(import.meta.dir, "workspace.ts"))};
       const limits = { maxTotalBytes: 200 * 1024 * 1024 };
       const outcome = await prepareWorkspace(process.argv[2], limits).then((it) => (it.cleanUp(), "ok"), (error) => error.code);
       console.log(outcome);`,
    );
    const measure = async (path: string) => {
      const child = Bun.spawn([process.execPath, script, path], { stdout: "pipe", stderr: "inherit" });
      const outcome = (await new Response(child.stdout).text()).trim();
      await child.exited;
      return { outcome, bytes: child.resourceUsage()?.maxRSS ?? Number.NaN };
    };
    const small = { size: 10 };
    const large = Buffer.alloc(200 * 1024 * 1024);
    const full = Buffer.alloc(5 * 1024 * 1024);
    const bombs: [string, string][] = [
      ["zip_inconsistent", zipOf([{ name: "a.txt", content: large, local: small, central: small }])],
      ["input_no_files", zipOf([{ name: "a.txt", content: large }])],
      // The signature in its packed data makes the engine look for the end of this one.
      ["input_no_files", zipOf([{ name: "a.txt", content: large, data: storedThenDeflated(writeZip([ok]), large) }])],
      ["input_too_large", zipOf(Array.from({ length: 41 }, (_, index) => ({ name: `${index}.txt`, content: full })))],
    ];
    const clean = await measure(zipOf([ok]));
    expect(clean.outcome).toBe("ok");
    for (const [code, path] of bombs) {
      const { outcome, bytes } = await measure(path);
      expect(outcome).toBe(code);
      expect(bytes - clean.bytes, code).toBeLessThan(150 * 1024 * 1024);
    }
  }, 60_000);
});

describe("content that does not fit its headers", () => {
  const long = "ok".repeat(500);
  const both = (header: ZipEntry["local"]) => ({ local: header, central: header });

  // A file is unpacked in one step only when it is at most this large, packed and unpacked. Any other is a stream.
  const STEP = 64 * 1024;
  const hashes = Array.from({ length: STEP / 32 + 1 }, (_, index) => createHash("sha256").update(`${index}`).digest());
  const noise = Buffer.concat(hashes); // Does not get smaller, so the packed size follows the length.
  const sized: [string, Buffer][] = [
    ["just under 64 KB", noise.subarray(0, STEP - 100)],
    ["just over 64 KB", noise.subarray(0, STEP + 2)],
    ["just over 64 KB only when unpacked", Buffer.alloc(STEP + 2, "ok")],
    ["just over 64 KB only when packed", noise.subarray(0, STEP - 1)],
  ];
  const atEachSize = (name: string, change: (content: Buffer) => Partial<ZipEntry>) =>
    sized.map(([size, content]): [string, ZipEntry] => [`${size}: ${name}`, { ...ok, content, ...change(content) }]);
  // Every byte of the content is there, and only the deflate block behind it is wrong.
  const damagedEnd = (content: Buffer) =>
    Buffer.concat([deflateRawSync(content, { finishFlush: constants.Z_SYNC_FLUSH }), Buffer.from([0xff])]);
  const damaged = [
    ...atEachSize("a wrong CRC", () => both({ crc: 1 })),
    ...atEachSize("deflate that stops too early", (content) => ({ data: deflateRawSync(content).subarray(0, -3) })),
    ...atEachSize("deflate with a damaged end", (content) => ({ data: damagedEnd(content) })),
  ];
  const inconsistent = [
    ...atEachSize("one byte too many", ({ length }) => both({ size: length - 1 })),
    ...atEachSize("one byte too few", ({ length }) => both({ size: length + 1 })),
  ];
  const valid = atEachSize("a file", () => ({}));

  test("the sizes around 64 KB are on the side that their name says", () => {
    const nameOf = (isOver: boolean, isPackedOver: boolean) => {
      if (isOver) return isPackedOver ? "just over 64 KB:" : "just over 64 KB only when unpacked:";
      return isPackedOver ? "just over 64 KB only when packed:" : "just under 64 KB:";
    };
    const rows = [...damaged, ...inconsistent, ...valid];
    for (const [name, { content = "", data = deflateRawSync(content), central }] of rows) {
      expect(name).toStartWith(nameOf((central?.size ?? content.length) > STEP, data.length > STEP));
    }
  });

  test.each(valid)("%s is unpacked whole", async (_name, entry) => {
    const { files, disk } = await accept(zipOf([entry]));
    expect(files).toEqual(["ok.ts"]);
    expect(disk["ok.ts"]?.content).toBe(Buffer.from(entry.content ?? "").toString("base64"));
  });

  test.each<[string, ZipEntry]>([
    ...damaged,
    ["a wrong CRC", { ...ok, ...both({ crc: 1 }) }],
    ["a wrong CRC behind a data descriptor", { ...ok, descriptor: true, central: { crc: 1 } }],
    ["data that is not deflate", { ...ok, data: Buffer.from([0xff, 0xff, 0xff]) }],
    ["deflate that stops too early", { ...ok, content: long, data: deflateRawSync(long).subarray(0, -3) }],
  ])("AC-6: %s is damage", async (_name, entry) => {
    expect((await reject(zipOf([entry]))).code).toBe("zip_corrupt");
  });

  test.each<[string, ZipEntry]>([
    ...inconsistent,
    ["one byte too many", { ...ok, ...both({ size: 1 }) }],
    ["one byte too few", { ...ok, ...both({ size: 3 }) }],
    ["a stored file with one byte too many", { ...ok, method: 0, ...both({ size: 1 }) }],
    ["a stored file with one byte too few", { ...ok, method: 0, ...both({ size: 3 }) }],
    ["a file that claims to be empty", { ...ok, ...both({ size: 0 }) }],
    ["a file without data that claims to have some", { ...ok, data: Buffer.alloc(0) }],
    ["a byte too many in front of a NUL", { name: "a.png", content: "ab\0", ...both({ size: 1 }) }],
  ])("AC-21: %s", async (_name, entry) => {
    expect((await reject(zipOf([entry]))).code).toBe("zip_inconsistent");
  });

  test("a binary file is recognised by a NUL in its first 8000 bytes and not read any further", async () => {
    const png = (at: number, patch: Partial<ZipEntry> = {}) => {
      const content = Buffer.alloc(100_000, "x");
      content[at] = 0;
      return { name: `${at}.png`, content, ...patch };
    };
    const { files, omittedFiles } = await accept(zipOf([ok, png(0), png(7999, both({ crc: 1 })), png(8000)]));
    expect({ files, omittedFiles }).toEqual({ files: ["8000.png", "ok.ts"], omittedFiles: ["0.png", "7999.png"] });
  });
});

describe("a disk that cannot hold every name", () => {
  const spellings = [
    [{ name: "A.ts" }, { name: "a.ts" }],
    [{ name: "Src/a.ts" }, { name: "src/b.ts" }, { name: "x" }],
  ];

  test("AC-5: names that differ in case are both kept, or rejected, like the disk does it", async () => {
    for (const entries of spellings) {
      const zip = zipOf(entries);
      if (isCaseSensitive(temp)) expect((await accept(zip)).files).toEqual(entries.map(({ name }) => name));
      else expect((await reject(zip)).code).toBe("zip_case_collision");
    }
  });

  test("AC-5: a disk that keeps case gets both files", async () => {
    const written: string[] = [];
    const ports = { isCaseSensitive: () => true, writeFile: (path: string) => void written.push(path.slice(-4)) };
    const workspace = await prepareWorkspace(zipOf(spellings[0] ?? []), {}, ports);
    workspace.cleanUp();
    expect(workspace.files).toEqual(["A.ts", "a.ts"]);
    expect(written).toEqual(["A.ts", "a.ts"]);
  });

  test("AC-5: a wrong answer about the disk still never replaces a file", async () => {
    for (const entries of spellings) {
      const outcome = await prepareWorkspace(zipOf(entries), {}, { isCaseSensitive: () => true }).then(
        (workspace) => {
          workspace.cleanUp();
          return "both kept";
        },
        (error) => error.code,
      );
      expect(outcome).toBe(isCaseSensitive(temp) ? "both kept" : "zip_case_collision");
    }
  });

  test.each<[string, Code, ExceededLimit | undefined]>([
    ["EEXIST", "zip_case_collision", undefined],
    ["ENAMETOOLONG", "zip_path_too_long", { name: "maxPathBytes", max: 800 }],
  ])("AC-20: a write that fails with %s is a rejection without the name", async (code, expected, limit) => {
    const writeFile = (path: string) => {
      throw Object.assign(new Error(`${code}: open '${path}'`), { code, path });
    };
    const error = await reject(zipOf([{ name: "marker.ts" }]), {}, { writeFile });
    expect({ code: error.code, limit: error.limit }).toEqual({ code: expected, limit });
    expect(Bun.inspect(error)).not.toContain("marker");
  });

  test("the probe leaves nothing behind", () => {
    const folder = mkdtempSync(join(temp, "probe-"));
    expect(isCaseSensitive(folder)).toBe(!existsSync(folder.toUpperCase()));
    expect(readdirSync(folder)).toEqual([]);
  });
});

test("the archive is only read, also through a link, and other kinds of input are not", async () => {
  const path = zipOf([ok]);
  chmodSync(path, 0o400);
  const link = join(temp, "link.zip");
  symlinkSync(path, link);
  const before = snapshot(temp);
  expect((await accept(link)).files).toEqual(["ok.ts"]);
  expect(snapshot(temp)).toEqual(before);

  const pipe = join(temp, "pipe");
  expect(Bun.spawnSync(["mkfifo", pipe]).exitCode).toBe(0); // Opening it would hang.
  chmodSync(path, 0o000);
  for (const input of [pipe, path, join(temp, "missing")]) {
    const error = await prepareWorkspace(input).catch((reason) => reason);
    expect(error).toBeInstanceOf(InputError);
    expect(error).not.toBeInstanceOf(RejectedInputError);
  }
  chmodSync(path, 0o600);
  rmSync(pipe);
});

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

  test.each<[string, ZipEntry]>([
    ["a plain file named dot", { name: ".", content: "x" }],
    ["a file named dot slash dot", { name: "./.", content: "x" }],
    ["a file named dot without type bits", { name: ".", content: "x", mode: 0, madeBy: 0 }],
    ["a link named dot", { name: ".", content: "ok.ts", mode: LINK }],
    ["a link named dot slash dot", { name: "./.", content: "ok.ts", mode: LINK }],
  ])("AC-34: %s is rejected", async (_name, entry) => {
    for (const entries of [[ok, entry], [entry], [entry, { name: "repo/a.ts" }]]) {
      expect((await reject(zipOf(entries))).code).toBe("zip_unsafe_path");
    }
  });

  test("AC-34: a folder named dot is ignored, with and without a wrapper folder", async () => {
    for (const name of ["./", "././", ".//"]) {
      expect((await accept(zipOf([{ name, mode: FOLDER }, ok]))).files).toEqual(["ok.ts"]);
      expect((await accept(zipOf([{ name, mode: FOLDER }, { name: "repo/ok.ts" }]))).files).toEqual(["ok.ts"]);
    }
  });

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
    const { written, writeFile } = recordWrites();
    expect((await reject(zip, {}, { isCaseSensitive: () => false, writeFile })).code).toBe("zip_case_collision");
    expect(written).toEqual([]);
  });
});

describe("an archive that cannot be read", () => {
  const whole = writeZip([ok, { name: "b.ts", content: "b" }]);

  test.each<[string, Uint8Array, Code]>([
    ["0 bytes", Buffer.alloc(0), "zip_empty"],
    ["no entry", writeZip([]), "zip_empty"],
    ["only folder entries", writeZip([{ name: "a/" }, { name: "./" }, { name: "b/", mode: 0o040755 }]), "zip_empty"],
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

/** One entry of each kind that is left out when `maxFileBytes` is 100. */
const leftOut: [string, ZipEntry][] = [
  ["a file in an excluded folder", { name: "node_modules/a.js", content: "a" }],
  ["a file in an excluded folder without a note", { name: ".git/config", content: "a" }],
  ["an excluded file", { name: ".DS_Store", content: "a" }],
  ["a link", { name: "link", content: "ok.ts", mode: LINK }],
  ["a file that is too large", { name: "big.txt", content: "x".repeat(101) }],
  ["a folder", { name: "src/", mode: FOLDER }],
  ["the wrapper folder", { name: "repo/", mode: FOLDER }],
  ["a dot folder", { name: "./", mode: FOLDER }],
];

describe("AC-32: an entry that is left out", () => {
  const options = { maxFileBytes: 100 };
  const MARKER = 0xffffffff;
  const BROKEN = Buffer.from([1, 0, 99, 0, 1]);
  /** A zip64 field with these values. */
  const zip64Field = (...values: number[]) => extraField(1, ...values.map((value) => u32(value, 0)));
  const sizeDifferences: [string, Partial<ZipEntry>][] = [
    ["another size in zip64", { local: { size: MARKER, extra: zip64Field(9) } }],
    ["another packed size in zip64", { local: { compressedSize: MARKER, extra: zip64Field(9) } }],
    ["a size marker and no zip64 field", { local: { size: MARKER } }],
    ["a packed size marker and no zip64 field", { local: { compressedSize: MARKER } }],
    ["a size marker and an empty zip64 field", { local: { size: MARKER, extra: zip64Field() } }],
    ["a size marker and a broken extra field", { local: { size: MARKER, extra: BROKEN } }],
    ["another CRC beside a data descriptor", { descriptor: true, local: { crc: 9 } }],
    ["another size beside a data descriptor", { descriptor: true, local: { size: 9 } }],
    ["another packed size beside a data descriptor", { descriptor: true, local: { compressedSize: 9 } }],
    [
      "another size in zip64 beside a data descriptor",
      { descriptor: true, local: { size: MARKER, extra: zip64Field(9) } },
    ],
    [
      "another packed size in zip64 beside a data descriptor",
      { descriptor: true, local: { compressedSize: MARKER, extra: zip64Field(9) } },
    ],
    [
      "an empty zip64 field beside a data descriptor",
      { descriptor: true, local: { size: MARKER, extra: zip64Field() } },
    ],
    [
      "a size marker and a broken extra field beside a data descriptor",
      { descriptor: true, local: { size: MARKER, extra: BROKEN } },
    ],
  ];
  const differences: [string, Partial<ZipEntry>][] = [
    ...sizeDifferences,
    ["another name", { local: { name: "other" } }],
    ["another method", { local: { method: 0 } }],
    ["another size", { local: { size: 9 } }],
    ["another packed size", { local: { compressedSize: 9 } }],
    ["another CRC", { local: { crc: 9 } }],
    ["a password in the local header only", { local: { flags: 0x1 } }],
    ["strong encryption in the local header only", { local: { flags: 0x40 } }],
    ["another method, with a data descriptor", { descriptor: true, local: { method: 0 } }],
  ];
  // The ten bytes after its local header are the start of the next one.
  const intoTheNext = { data: Buffer.alloc(0), local: { compressedSize: 10 }, central: { compressedSize: 10 } };
  const beside = [{ name: "repo/ok.ts", content: "ok" }];
  const unused = Buffer.alloc(100); // Leaves room, so the entries together are not larger than the archive.

  test.each(
    leftOut.flatMap(([kind, entry]) =>
      [...differences, ["shared bytes", intoTheNext] as const].map(([name, change]): [string, string, ZipEntry] => [
        kind,
        name,
        { ...entry, ...change },
      ]),
    ),
  )("AC-32: %s with %s is rejected", async (_kind, _name, entry) => {
    const { written, writeFile } = recordWrites();
    const zip = zipOf([entry, ...beside, unused]);
    expect((await reject(zip, options, { writeFile })).code).toBe("zip_inconsistent");
    expect(written).toEqual([]);
  });

  test.each(sizeDifferences)("AC-32: a file to unpack with %s is rejected", async (_name, change) => {
    const { written, writeFile } = recordWrites();
    const zip = zipOf([...beside, { name: "repo/a.ts", content: "a", ...change }]);
    expect((await reject(zip, options, { writeFile })).code).toBe("zip_inconsistent");
    expect(written).toEqual([]);
  });

  // The content "a" has 1 byte and 3 packed bytes, so the order of the two values matters.
  const both = { size: MARKER, compressedSize: MARKER };
  const right = zip64Field(1, 3);
  const joined = (...fields: Uint8Array[]) => Buffer.concat(fields);
  const names: [string, string][] = [
    ["a file to unpack", "repo/a.ts"],
    ["a file that is left out", "repo/node_modules/a.js"],
  ];
  const forBoth = (rows: [string, Partial<ZipEntry>][]) =>
    names.flatMap(([kind, name]) =>
      rows.map(([what, change]): [string, string, ZipEntry] => [kind, what, { name, content: "a", ...change }]),
    );

  test.each(
    forBoth([
      ["its zip64 values in the wrong order", { local: { ...both, extra: zip64Field(3, 1) } }],
      ["one zip64 value for two markers", { local: { ...both, extra: zip64Field(1) } }],
      ["only a packed size marker and both sizes in zip64", { local: { compressedSize: MARKER, extra: right } }],
      ["half a zip64 value", { local: { size: MARKER, extra: extraField(1, u32(1)) } }],
      ["a zip64 size that is 4 GB too large", { local: { size: MARKER, extra: extraField(1, u32(1, 1)) } }],
      ["a zero in zip64 and no data descriptor", { local: { ...both, extra: zip64Field(0, 3) } }],
      ["two zip64 fields and only the first one right", { local: { ...both, extra: joined(right, zip64Field(1, 9)) } }],
      ["two zip64 fields and only the last one right", { local: { ...both, extra: joined(zip64Field(9, 3), right) } }],
      ["two zip64 fields and one of them empty", { local: { ...both, extra: joined(right, zip64Field()) } }],
      [
        "two zip64 fields and only one right beside a data descriptor",
        { descriptor: true, local: { ...both, extra: joined(right, zip64Field(9, 3)) } },
      ],
      [
        "a zero and a wrong value in zip64 beside a data descriptor",
        { descriptor: true, local: { ...both, extra: zip64Field(0, 9) } },
      ],
      ["a size marker in both headers and no zip64 field", { local: { size: MARKER }, central: { size: MARKER } }],
    ]),
  )("AC-32: %s with %s is rejected", async (_kind, _what, entry) => {
    expect((await reject(zipOf([entry, ...beside]))).code).toBe("zip_inconsistent");
  });

  test.each(
    forBoth([
      ["both sizes in zip64", { local: { ...both, extra: right } }],
      ["only its size in zip64", { local: { size: MARKER, extra: zip64Field(1) } }],
      ["only its packed size in zip64", { local: { compressedSize: MARKER, extra: zip64Field(3) } }],
      ["two zip64 fields that are right", { local: { ...both, extra: joined(right, right) } }],
      ["another extra field in front of zip64", { local: { ...both, extra: joined(extraField(9, u32(9)), right) } }],
      ["more in its zip64 field than the sizes", { local: { ...both, extra: zip64Field(1, 3, 9) } }],
      ["no marker and other sizes in zip64", { local: { extra: zip64Field(9, 9) } }],
      [
        "only a size marker and another packed size behind the size in zip64",
        { local: { size: MARKER, extra: zip64Field(1, 9) } },
      ],
      ["a broken extra field and no marker", { local: { extra: BROKEN } }],
      ["zeros beside a data descriptor", { descriptor: true }],
      ["only its size beside a data descriptor", { descriptor: true, local: { size: 1 } }],
      [
        "every value beside a data descriptor",
        { descriptor: true, local: { crc: crc32("a"), size: 1, compressedSize: 3 } },
      ],
      ["markers and no zip64 field beside a data descriptor", { descriptor: true, local: both }],
      ["both sizes in zip64 beside a data descriptor", { descriptor: true, local: { ...both, extra: right } }],
      ["zeros in zip64 beside a data descriptor", { descriptor: true, local: { ...both, extra: zip64Field(0, 0) } }],
      [
        "only its size in zip64 beside a data descriptor",
        { descriptor: true, local: { ...both, extra: zip64Field(1, 0) } },
      ],
    ]),
  )("AC-32: %s with %s does not stop the scan", async (_kind, _what, entry) => {
    const { files } = await accept(zipOf([entry, ...beside]));
    expect(files).toEqual(entry.name === "repo/a.ts" ? ["a.ts", "ok.ts"] : ["ok.ts"]);
  });

  test.each(leftOut)("AC-32: %s with a password in the central directory only is rejected", async (_kind, entry) => {
    const zip = zipOf([{ ...entry, flags: 0x1, local: { flags: 0 } }, ...beside]);
    // A password on a file that is only too large is a rejection of its own, also when both headers have it.
    expect((await reject(zip, options)).code).toBe(entry.name === "big.txt" ? "zip_encrypted" : "zip_inconsistent");
  });

  test.each(leftOut)("AC-32: %s with data that runs into the directory is rejected", async (_kind, entry) => {
    const zip = zipOf([...beside, unused, { ...entry, ...intoTheNext }]);
    expect((await reject(zip, options)).code).toBe("zip_inconsistent");
  });

  test.each(leftOut)("AC-32: %s with a local header that is something else is damage", async (_kind, entry) => {
    const zip = zipOf([...beside, { ...entry, central: { offset: 1 } }]);
    expect((await reject(zip, options)).code).toBe("zip_corrupt");
  });

  const wrong = { crc: 7, size: 7 };
  const accepted: [string, Partial<ZipEntry>][] = [
    ["nothing special", {}],
    ["a data descriptor", { descriptor: true }],
    ["zip64 sizes", { zip64: true }],
    ["a password", { flags: 0x1 }],
    ["an unknown method", { method: 99 }],
    ["a password, an unknown method and a data descriptor", { flags: 0x1, method: 99, descriptor: true }],
    ["a CRC and a size that do not fit the data", { local: wrong, central: wrong }],
  ];
  test.each(accepted)("AC-32: %s in both headers does not stop the scan", async (_name, change) => {
    const entry = { name: "repo/node_modules/a.js", content: "a", ...change };
    const { files, coverageNote } = await accept(zipOf([entry, ...beside]));
    expect({ files, coverageNote }).toEqual({
      files: ["ok.ts"],
      coverageNote: "Not scanned: folders named node_modules.",
    });
  });

  test("AC-32: a problem in the directory comes first, and then the first entry in its order", async () => {
    const excluded = { name: "node_modules/a.js", content: "a" };
    const changed: ZipEntry = { ...excluded, local: { method: 0 } };
    const damaged: ZipEntry = { ...excluded, central: { offset: 1 } };
    expect((await reject(zipOf([changed, damaged, { name: "../x" }]))).code).toBe("zip_unsafe_path");
    expect((await reject(zipOf([damaged, changed, ok]))).code).toBe("zip_corrupt");
    expect((await reject(zipOf([changed, damaged, ok]))).code).toBe("zip_inconsistent");
    expect((await reject(zipOf([{ ...excluded, ...intoTheNext }, ok, damaged]))).code).toBe("zip_inconsistent");
  });

  test("AC-32: many entries on one local header are rejected and not read until time is up", async () => {
    const entries = 100;
    const name = "node_modules/a.js";
    const big = Buffer.alloc(100_000, "x");
    const same = { offset: 0, crc: crc32(big), compressedSize: big.length, size: big.length };
    const copies = Array.from({ length: entries - 1 }, () => ({ name, method: 0, central: same }));
    let calls = 0;
    const now = () => ++calls * 1000;
    // Enough for the central directory, but not for every local header after it.
    const zip = zipOf([{ name, content: big, method: 0 }, ...copies]);
    const error = await reject(zip, { maxExtractSeconds: entries + 10 }, { now });
    expect(error.code).toBe("zip_inconsistent");
  });
});

describe("AC-33: bytes that belong to no entry", () => {
  const CHUNK = 64 * 1024;
  const SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  const b: ZipEntry = { name: "b.ts", content: "b" };
  const excluded: ZipEntry = { name: "node_modules/a.js", content: "a" };
  const single = writeZip([{ name: "src/key.ts", content: `export const key = "${token}";`, method: 0 }]);
  /** A local header with its data, which no central directory lists. */
  const file = single.subarray(0, single.readUInt32LE(single.length - 6));
  /** Its data ends where a CRC without a signature of its own would follow. */
  const beforeCrc: ZipEntry = {
    ...excluded,
    flags: 0x8,
    local: { crc: 0, compressedSize: 0, size: 0 },
    central: { crc: SIGNATURE.readUInt32LE() },
  };

  test.each<[string, (ZipEntry | Uint8Array)[]]>([
    ["at the start", [file, ok]],
    ["between two entries", [ok, file, b]],
    ["right before the central directory", [ok, file]],
    ["behind other unused bytes", [ok, Buffer.alloc(100_000), file, b]],
    ["with one byte in the first chunk", [ok, Buffer.alloc(CHUNK - 1), file]],
    ["with two bytes in the first chunk", [ok, Buffer.alloc(CHUNK - 2), file]],
    ["with three bytes in the first chunk", [ok, Buffer.alloc(CHUNK - 3), file]],
    ["with one byte in the second chunk", [ok, Buffer.alloc(2 * CHUNK - 4), file]],
    ["behind a data descriptor", [{ ...excluded, descriptor: true }, file, ok]],
    ["in place of a data descriptor", [beforeCrc, file, ok]],
    ["in an archive without a file to keep", [excluded, file]],
    ["with nothing but the signature", [ok, SIGNATURE]],
  ])("AC-33: a file %s is rejected", async (_name, entries) => {
    const { written, writeFile } = recordWrites();
    const error = await reject(zipOf(entries), {}, { writeFile });
    expect(error.code).toBe("zip_inconsistent");
    expect(written).toEqual([]);
    expect(Bun.inspect(error, { depth: 10 })).not.toContain(token);
  });

  test.each<[string, (ZipEntry | Uint8Array)[]]>([
    ["one byte", [ok, Buffer.from("P"), b]],
    ["a part of the signature", [ok, SIGNATURE.subarray(0, 3), b, SIGNATURE.subarray(0, 3)]],
    ["other signatures", [Buffer.from("PK\x05\x06"), ok, Buffer.from("PK\x07\x08PK\x01\x02"), b]],
    ["more than a chunk of zeros", [ok, Buffer.alloc(100_000), b, Buffer.alloc(100_000)]],
    ["the signature in a stored zip", [ok, { name: "inner.zip", content: single, method: 0 }, b]],
    ["the signature in a stored zip that is left out", [ok, { name: ".git/x", content: single, method: 0 }, b]],
  ])("AC-33: %s does not stop the scan", async (_name, entries) => {
    expect((await accept(zipOf(entries))).files).toEqual(entries.includes(b) ? ["b.ts", "ok.ts"] : ["ok.ts"]);
  });

  const DESCRIPTOR = 0x08074b50;
  const CRC = SIGNATURE.readUInt32LE();
  /** 3 packed bytes that say they are 1 byte. It is left out, so its CRC can be anything. */
  const streamed: ZipEntry = { ...beforeCrc, data: Buffer.alloc(3) };
  const withExtra = (extra: Uint8Array): ZipEntry => ({ ...streamed, local: { ...streamed.local, extra } });
  const streamed64 = withExtra(extraField(1, Buffer.alloc(16)));
  const endsLikeTheSignature: ZipEntry = { ...streamed, data: Buffer.alloc(1027), central: { crc: 0x4b500000 } };

  test.each<[string, (ZipEntry | Uint8Array)[]]>([
    ["in its CRC and packed size", [endsLikeTheSignature, u32(DESCRIPTOR, 0x4b500000, 1027, 1), ok]],
    ["as its CRC", [streamed, u32(DESCRIPTOR, CRC, 3, 1), ok]],
    ["as its CRC, right before the central directory", [ok, streamed, u32(DESCRIPTOR, CRC, 3, 1)]],
    ["as its CRC, with zip64 sizes", [streamed64, u32(DESCRIPTOR, CRC, 3, 0, 1, 0), ok]],
  ])("AC-33: a data descriptor with the signature %s does not stop the scan", async (_name, entries) => {
    expect((await accept(zipOf(entries))).files).toEqual(["ok.ts"]);
  });

  // The directory starts with the same bytes as the size that is cut off.
  const cutOff: ZipEntry = { ...streamed, central: { crc: CRC, size: 0x02014b50 } };
  test.each<[string, (ZipEntry | Uint8Array)[]]>([
    [
      "without the flag in the local header",
      [{ ...streamed, local: { flags: 0, crc: CRC } }, u32(DESCRIPTOR, CRC, 3, 1), ok],
    ],
    ["without its own signature", [streamed, u32(CRC, 3, 1), ok]],
    ["in place of its own", [streamed, u32(CRC, CRC, 3, 1), ok]],
    ["with another CRC", [{ ...streamed, central: { crc: 7 } }, u32(DESCRIPTOR, CRC, 3, 1), ok]],
    ["with another packed size", [streamed, u32(DESCRIPTOR, CRC, 4, 1), ok]],
    ["with another size", [streamed, u32(DESCRIPTOR, CRC, 3, 2), ok]],
    ["with another packed size in zip64", [streamed64, u32(DESCRIPTOR, CRC, 3, 1, 1, 0), ok]],
    ["with another size in zip64", [streamed64, u32(DESCRIPTOR, CRC, 3, 0, 1, 1), ok]],
    ["with zip64 sizes and no zip64 field", [streamed, u32(DESCRIPTOR, CRC, 3, 0, 1, 0), ok]],
    ["with short sizes and a zip64 field", [streamed64, u32(DESCRIPTOR, CRC, 3, 1), ok]],
    ["with a broken extra field", [withExtra(Buffer.from([1, 0, 99, 0, 1])), u32(DESCRIPTOR, CRC, 3, 1), ok]],
    ["that the central directory cuts off", [ok, cutOff, u32(DESCRIPTOR, CRC, 3)]],
  ])("AC-33: the signature in a data descriptor %s is rejected", async (_name, entries) => {
    expect((await reject(zipOf(entries))).code).toBe("zip_inconsistent");
  });

  const sizeLikeTheSignature: ZipEntry = { ...streamed, central: { crc: 7, size: SIGNATURE.readUInt32LE() } };
  test.each<[string, (ZipEntry | Uint8Array)[]]>([
    ["inside the data descriptor of the entry before it", [sizeLikeTheSignature, u32(DESCRIPTOR, 7, 3), ok]],
    ["where the data descriptor of the entry before it has to be", [streamed, ok]],
  ])("AC-33: a listed entry that starts %s is rejected", async (_name, entries) => {
    expect((await reject(zipOf(entries))).code).toBe("zip_inconsistent");
  });

  test("AC-33: a file behind a data descriptor with zip64 sizes is rejected", async () => {
    const zip = zipOf([streamed64, u32(DESCRIPTOR, CRC, 3, 0, 1, 0), file, ok]);
    expect((await reject(zip)).code).toBe("zip_inconsistent");
  });

  test("AC-33: a broken extra field in a local header does not stop the scan", async () => {
    const entry: ZipEntry = { ...ok, descriptor: true, local: { extra: Buffer.from([1, 0, 99, 0, 1]) } };
    expect((await accept(zipOf([entry]))).files).toEqual(["ok.ts"]);
  });

  test("AC-33: the order of the central directory does not matter", async () => {
    const swapRecords = (zip: Buffer) => {
      const start = zip.readUInt32LE(zip.length - 6);
      const middle = zip.indexOf("PK\x01\x02", start + 1);
      const end = zip.length - 22;
      return Buffer.concat([
        zip.subarray(0, start),
        zip.subarray(middle, end),
        zip.subarray(start, middle),
        zip.subarray(end),
      ]);
    };
    expect((await accept(save(swapRecords(writeZip([ok, Buffer.from("unused"), b]))))).files).toEqual([
      "b.ts",
      "ok.ts",
    ]);
    expect((await reject(save(swapRecords(writeZip([ok, file, b]))))).code).toBe("zip_inconsistent");
  });

  test("AC-33: a long search runs out of time", async () => {
    let calls = 0;
    const now = () => ++calls * 1000;
    const zip = zipOf([ok, Buffer.alloc(20 * CHUNK), file]);
    const error = await reject(zip, { maxExtractSeconds: 10 }, { now });
    expect(error).toMatchObject({ code: "input_timeout", limit: { name: "maxExtractSeconds", max: 10 } });
    expect(calls).toBe(12); // The clock is read once for each chunk, and four times before the first one.
  });

  test("AC-33: nothing is searched behind a local header that cannot be read", async () => {
    const damaged: ZipEntry = { name: "damaged.ts", central: { offset: 1 } };
    expect((await reject(zipOf([ok, file, damaged]))).code).toBe("zip_corrupt");
  });
});

describe("AC-35: bytes behind the packed data of an entry", () => {
  const CHUNK = 64 * 1024;
  const options = { maxFileBytes: 200_000 };
  const single = writeZip([{ name: "src/key.ts", content: `export const key = "${token}";`, method: 0 }]);
  /** A local header with its data, which no central directory lists. */
  const file = single.subarray(0, single.readUInt32LE(single.length - 6));
  const SIGNATURE = file.subarray(0, 4);
  /** Does not get smaller, so the packed size follows the length. */
  const noise = Buffer.concat(
    Array.from({ length: 5000 }, (_, index) => createHash("sha256").update(`${index}`).digest()),
  );
  const png = (length: number) => Buffer.concat([Buffer.from("\0"), noise.subarray(0, length)]);
  const read: [string, ZipEntry][] = [
    ["a file", { name: "a.ts", content: "a" }],
    ["an empty file", { name: "a.ts" }],
    ["a file over 64 KB", { name: "a.ts", content: noise.subarray(0, CHUNK + 1) }],
    ["a file over 64 KB only when unpacked", { name: "a.ts", content: Buffer.alloc(CHUNK + 1, "ok") }],
  ];
  const binary: [string, ZipEntry][] = [
    ["a binary file", { name: "a.png", content: "\0" }],
    ["a binary file over 64 KB", { name: "a.png", content: png(150_000) }],
  ];
  const skipped: [string, ZipEntry][] = leftOut.map(([kind, entry]) =>
    entry.name === "big.txt" ? [kind, { ...entry, content: Buffer.alloc(200_001, "x") }] : [kind, entry],
  );
  const unread = [...binary, ...skipped];
  const deflate = ({ content = "" }: ZipEntry, ...behind: Uint8Array[]) =>
    Buffer.concat([deflateRawSync(content), ...behind]);
  const withDescriptor = [false, true];
  /** The entry comes first, so nothing may be written before its problem is found. */
  async function rejectFirst(entries: (ZipEntry | Uint8Array)[], code: Code) {
    const { written, writeFile } = recordWrites();
    const error = await reject(zipOf([...entries, { name: "repo/ok.ts" }]), options, { writeFile });
    expect(error.code).toBe(code);
    expect(written).toEqual([]);
    expect(Bun.inspect(error, { depth: 10 })).not.toContain(token);
  }
  const list = async (...entries: (ZipEntry | Uint8Array)[]) => (await accept(zipOf([...entries, ok]), options)).files;

  test.each(
    [...read, ...unread].flatMap(([kind, entry]) =>
      withDescriptor.map((descriptor): [string, string, ZipEntry] => [
        kind,
        descriptor ? "with a data descriptor" : "without a data descriptor",
        { ...entry, descriptor, data: deflate(entry, file) },
      ]),
    ),
  )("AC-35: a local file in the packed size of %s %s is rejected", async (_kind, _descriptor, entry) => {
    await rejectFirst([entry], "zip_inconsistent");
  });

  test.each(read)("AC-35: one more byte in the packed size of %s is rejected", async (_kind, entry) => {
    await rejectFirst([{ ...entry, data: deflate(entry, Buffer.from("x")) }], "zip_inconsistent");
  });

  test("AC-35: surplus that starts with a new chunk of the archive is rejected", async () => {
    // Deflate without compression adds 5 bytes for each of its blocks.
    const lengths = Array.from({ length: 60 }, (_, index) => CHUNK - index);
    const stream = (length: number) => deflateRawSync(noise.subarray(0, length), { level: 0 });
    const length = lengths.find((length) => stream(length).length === CHUNK) ?? Number.NaN;
    const entry = { name: "a.ts", content: noise.subarray(0, length), data: stream(length) };
    expect(entry.data).toHaveLength(CHUNK);
    expect(await list(entry)).toEqual(["a.ts", "ok.ts"]);
    for (const surplus of [1, 3 * CHUNK]) {
      await rejectFirst([{ ...entry, data: Buffer.concat([entry.data, Buffer.alloc(surplus)]) }], "zip_inconsistent");
    }
  });

  test("AC-35: surplus comes before a wrong CRC", async () => {
    for (const [, entry] of read) {
      const data = deflate(entry, Buffer.from("x"));
      await rejectFirst([{ ...entry, data, local: { crc: 1 }, central: { crc: 1 } }], "zip_inconsistent");
    }
  });

  test.each(unread)("AC-35: surplus without a signature in %s does not stop the scan", async (_kind, entry) => {
    for (const surplus of [Buffer.from("x"), SIGNATURE.subarray(0, 3), Buffer.alloc(2 * CHUNK)]) {
      expect(await list({ ...entry, data: deflate(entry, surplus) })).toEqual(["ok.ts"]);
    }
  });

  test.each([1, 2, 3])(
    "AC-35: a signature that starts %d bytes before the end of the packed data counts",
    async (inside) => {
      const [start, rest] = [SIGNATURE.subarray(0, inside), SIGNATURE.subarray(inside)];
      for (const [, entry] of unread) {
        await rejectFirst([{ ...entry, data: deflate(entry, start) }, rest], "zip_inconsistent");
        expect(await list({ ...entry, data: deflate(entry, start) }, Buffer.from("x"), rest)).toEqual(["ok.ts"]);
      }
      // The same bytes, but here they are the end of the stream.
      const content = Buffer.concat([noise.subarray(0, 10), start]);
      const data = deflateRawSync(content, { level: 0 });
      expect(data.subarray(-inside).equals(start)).toBe(true);
      expect(await list({ name: "node_modules/a.js", content, data }, rest)).toEqual(["ok.ts"]);
    },
  );

  test.each([1, 2, 3])("AC-35: a signature with %d bytes in the first chunk is found", async (inFirst) => {
    for (const [, entry] of [...binary.slice(0, 1), ...skipped]) {
      const start = deflate(entry);
      const filler = Buffer.alloc(CHUNK - start.length - inFirst);
      await rejectFirst([{ ...entry, data: Buffer.concat([start, filler, file]) }], "zip_inconsistent");
    }
  });

  const cut = deflateRawSync(single, { level: 0 }).subarray(0, -1);
  const broken = Buffer.concat([Buffer.from([0xff]), file]);
  // The NUL comes out of the inflater before the damage does.
  const damaged = storedThenDeflated(png(150_000), Buffer.alloc(0)).subarray(0, -2);
  test.each<[string, string, ZipEntry]>([
    ...skipped.flatMap(([kind, entry]): [string, string, ZipEntry][] => [
      [kind, "stops too early", { ...entry, data: cut }],
      [kind, "is not deflate", { ...entry, data: broken }],
    ]),
    [
      "a binary file over 64 KB",
      "is not deflate to its end",
      { name: "a.png", content: png(150_000), data: Buffer.concat([damaged, Buffer.from([0xff]), file]) },
    ],
  ])("AC-35: a signature in the data of %s that %s is rejected", async (_kind, _problem, entry) => {
    await rejectFirst([entry], "zip_inconsistent");
  });

  test.each<[string, Partial<ZipEntry>, Code]>([
    ["a password", { flags: 0x1 }, "zip_encrypted"],
    ["AES encryption", { flags: 0x1, method: 99 }, "zip_encrypted"],
    ["an unknown method", { method: 12 }, "zip_unsupported_method"],
  ])("AC-35: a signature in left out data with %s cannot be checked", async (_name, change, code) => {
    // A file that is only too large has to be readable anyway.
    for (const [, entry] of skipped.filter(([, { name }]) => name !== "big.txt")) {
      const content = Buffer.from(entry.content ?? "");
      await rejectFirst([{ ...entry, ...change, data: Buffer.concat([content, file]) }], code);
      expect(await list({ ...entry, ...change, data: Buffer.concat([content, Buffer.from("x")]) })).toEqual(["ok.ts"]);
    }
  });

  const inner = writeZip([{ name: "x.ts", content: noise.subarray(0, 1000) }]);
  const large = Buffer.concat([inner, noise.subarray(0, 100_000)]);
  const plain = (content: Buffer) => deflateRawSync(content, { level: 0 });
  const packings: [string, Partial<ZipEntry>][] = [
    ["stored", { content: inner, method: 0 }],
    ["stored, with a data descriptor", { content: inner, method: 0, descriptor: true }],
    ["deflated", { content: inner, data: plain(inner) }],
    ["deflated, with a data descriptor", { content: inner, data: plain(inner), descriptor: true }],
    ["deflated and over 64 KB", { content: large, data: plain(large) }],
    [
      "deflated and over 64 KB only when unpacked",
      {
        content: Buffer.concat([inner, Buffer.alloc(150_000)]),
        data: storedThenDeflated(inner, Buffer.alloc(150_000)),
      },
    ],
  ];
  test.each(packings)("AC-35: a zip in the zip that is %s does not stop the scan", async (_name, packing) => {
    expect(Buffer.from(packing.data ?? packing.content ?? "").includes(SIGNATURE)).toBe(true);
    expect(await list({ ...packing, name: "inner.docx" })).toEqual(["inner.docx", "ok.ts"]);
    for (const name of ["inner.zip", "node_modules/a.tgz", ".git/x", ".DS_Store"]) {
      expect(await list({ ...packing, name })).toEqual(["ok.ts"]);
    }
    expect(await list({ ...packing, name: "link", mode: LINK })).toEqual(["ok.ts"]);
    const small = await accept(zipOf([{ ...packing, name: "inner.docx" }, ok]), { maxFileBytes: 100 });
    expect(small.omittedFiles).toEqual(["inner.docx"]);
  });

  test("AC-35: only the end of left out data counts, not its size or CRC", async () => {
    const lie = { crc: 7, size: 7 };
    for (const [, packing] of packings.slice(2)) {
      expect(await list({ ...packing, name: "node_modules/a.js", local: lie, central: lie })).toEqual(["ok.ts"]);
    }
  });

  const stored: [string, ZipEntry][] = [
    ...read,
    ...skipped.filter(([, { name = "" }]) => !Buffer.from(name).toString().endsWith("/")),
  ].map(([kind, entry]) => [kind, { ...entry, method: 0 }]);
  test.each(stored)("AC-35: %s that is stored with two different sizes is rejected", async (_kind, entry) => {
    const size = Buffer.byteLength(entry.content ?? "");
    for (const descriptor of withDescriptor) {
      for (const packed of [size + 1, size + 12, size + file.length]) {
        const data = Buffer.concat([Buffer.from(entry.content ?? ""), Buffer.alloc(packed - size)]);
        await rejectFirst([{ ...entry, descriptor, data }], "zip_inconsistent");
      }
    }
  });

  test("AC-35: a stored folder with packed data is rejected", async () => {
    for (const name of ["src/", "node_modules/", "./"]) {
      await rejectFirst([{ name, mode: FOLDER, method: 0, data: file }], "zip_inconsistent");
    }
  });

  test("AC-35: stored sizes are compared before anything is unpacked", async () => {
    const corrupt: ZipEntry = { name: "repo/a.ts", local: { crc: 1 }, central: { crc: 1 } };
    await rejectFirst([corrupt, { name: "node_modules/a.js", method: 0, data: file }], "zip_inconsistent");
  });

  const locked = skipped.filter(([, { name }]) =>
    ["node_modules/a.js", ".git/config", ".DS_Store", "link"].includes(`${name}`),
  );
  test.each(locked)("AC-35: %s that is stored with a password has 12 bytes more", async (_kind, entry) => {
    const content = Buffer.from(entry.content ?? "");
    const lockedEntry = (more: number): ZipEntry => ({
      ...entry,
      method: 0,
      flags: 0x1,
      data: Buffer.concat([Buffer.alloc(more), content]),
    });
    for (const descriptor of withDescriptor) {
      expect(await list({ ...lockedEntry(12), descriptor })).toEqual(["ok.ts"]);
      for (const more of [0, 11, 13, 12 + file.length]) {
        await rejectFirst([{ ...lockedEntry(more), descriptor }], "zip_inconsistent");
      }
    }
  });

  test("AC-35: the first entry in the order of the central directory decides", async () => {
    const surplus: ZipEntry = {
      name: "repo/node_modules/a.js",
      content: "a",
      data: deflate({ name: "", content: "a" }, file),
    };
    const corrupt: ZipEntry = { name: "repo/a.ts", local: { crc: 1 }, central: { crc: 1 } };
    await rejectFirst([surplus, corrupt], "zip_inconsistent");
    await rejectFirst([corrupt, surplus], "zip_corrupt");
    // The local headers come before the data of any entry.
    await rejectFirst([surplus, { name: "repo/b.ts", central: { offset: 1 } }], "zip_corrupt");
  });

  test.each<[string, Partial<ZipEntry>, number]>([
    ["the search of left out data", { content: Buffer.alloc(20 * CHUNK), data: Buffer.alloc(20 * CHUNK) }, 12],
    ["the search for its end", { content: inner, data: storedThenDeflated(inner, Buffer.alloc(20 * CHUNK)) }, 12],
  ])("AC-35: %s runs out of time", async (_name, change, expectedCalls) => {
    let calls = 0;
    const now = () => ++calls * 1000;
    const zip = zipOf([{ name: "node_modules/a.js", ...change }, ok]);
    const error = await reject(zip, { maxExtractSeconds: 10 }, { now });
    expect(error).toMatchObject({ code: "input_timeout", limit: { name: "maxExtractSeconds", max: 10 } });
    expect(calls).toBe(expectedCalls);
  });
});

describe("AC-36: the Unicode path field of an entry", () => {
  type Bytes = string | Uint8Array;
  const options = { maxFileBytes: 100 };
  const content = "export {};\n";
  const places = ["central", "local", "both"] as const;
  type Place = (typeof places)[number];
  const withExtra = (entry: ZipEntry, extra: Uint8Array, place: Place): ZipEntry => ({
    ...entry,
    ...(place === "local" ? {} : { central: { extra } }),
    ...(place === "central" ? {} : { local: { extra } }),
  });
  const named = (name: Bytes, path: Bytes, place: Place = "both", entry: Partial<ZipEntry> = {}): ZipEntry =>
    withExtra({ content, ...entry, name }, unicodePath(name, path), place);
  const joined = (...fields: Uint8Array[]) => Buffer.concat(fields);
  const inEachPlace = <Rest extends unknown[]>(rows: [string, ...Rest][]) =>
    rows.flatMap(([what, ...rest]) => places.map((place): [string, Place, ...Rest] => [what, place, ...rest]));
  async function code(...entries: ZipEntry[]) {
    const { written, writeFile } = recordWrites();
    const error = await reject(zipOf([...entries, { name: "repo/ok.ts" }]), options, { writeFile });
    expect(written).toEqual([]);
    return error.code;
  }

  const contradictions: [string, Bytes, string][] = [
    ["moves a file out of an excluded folder", "node_modules/x.ts", "src/x.ts"],
    ["moves a file out of an excluded folder into a Thai one", "node_modules/x.ts", "ข้อมูล/x.ts"],
    ["moves a file into an excluded folder", "src/x.ts", "node_modules/x.ts"],
    ["gives a macOS folder a Thai name", "__MACOSX/x.ts", "ข้อมูล/x.ts"],
    ["gives an excluded file a Thai name", ".DS_Store", "ข้อมูล"],
    ["gives an excluded file a Thai name that is all extension", ".DS_Store", ".ข้อมูล"],
    ["gives an ASCII name without a replacement character a Thai one", "a.ts", "ก.ts"],
    ["turns a Thai folder into an ASCII one", "ข้อมูล/x.ts", "src/x.ts"],
    ["turns a Thai folder into an excluded one", "ข้อมูล/x.ts", "node_modules/x.ts"],
    ["turns a name in code page 874 into an ASCII one", thai874("ข้อมูล/x.ts"), "src/x.ts"],
    ["turns a replacement character into ASCII", "a_b.ts", "a-b.ts"],
    ["changes a control character beside a name in code page 874", joined(Buffer.from("\x01/"), thai874("ก")), "ก/ก"],
    ["adds a folder", "ข้อมูล/x.ts", "ข้อมูล/ข/x.ts"],
    ["drops a folder", "a/ก.ts", "ก.ts"],
    ["drops an empty segment", "a//ก.ts", "a/ก.ts"],
    ["replaces a dot segment", "./ก.ts", "ก/ก.ts"],
    ["turns a file into a folder", "ก", "ก/"],
    ["changes only the extension", "ก.png", "ก.ts"],
    ["changes the name and the extension", "ก.png", "ข.ts"],
    ["changes the extension in front of a dot segment", "ก.png/.", "ข.ts/."],
    ["changes the extension of a replaced name", "_.png", "ก.ts"],
    ["makes an ASCII extension Thai", "_.png", "ก.ก"],
    ["drops the extension", "ก.ts", "ก"],
    ["adds an extension", "ก", "ก.ts"],
    ["adds an extension to a replaced name", "?ts", "ก.ts"],
  ];
  test.each(inEachPlace(contradictions))(
    "AC-36: a field that %s is rejected (%s)",
    async (_what, place, name, path) => {
      expect(await code(named(name, path, place))).toBe("zip_inconsistent");
    },
  );

  const kinds: [string, ZipEntry, string][] = [
    ...leftOut.map(([kind, entry]): [string, ZipEntry, string] => [kind, entry, `other/${entry.name}`]),
    ["an ASCII folder", { name: "src/", mode: FOLDER }, "lib/"],
    ["a binary file", { name: "a.png", content: "\0" }, "b.png"],
    ["a link by its extension", { name: "ก.png", content: "ok.ts", mode: LINK }, "ข.ts"],
    ["a file that is too large by its extension", { name: "ก.png", content: "x".repeat(101) }, "ข.ts"],
    ["a file in an excluded folder by its extension", { name: "dist/ก.png" }, "dist/ข.ts"],
    ["a file in an excluded folder by that folder", { name: "node_modules/a.js" }, "src/a.js"],
  ];
  test.each(inEachPlace(kinds))(
    "AC-36: a field that contradicts %s is rejected (%s)",
    async (_kind, place, entry, path) => {
      expect(await code(named(entry.name, path, place, { content: "", ...entry }))).toBe("zip_inconsistent");
    },
  );

  test("AC-36: two fields that count and differ are rejected", async () => {
    for (const name of ["ก.ts", "node_modules/ก.ts"]) {
      const folder = name.slice(0, -"ก.ts".length);
      const first = unicodePath(name, `${folder}ข.ts`);
      const second = unicodePath(name, `${folder}ค.ts`);
      const same = unicodePath(name, name);
      for (const place of places) {
        expect(await code(withExtra({ name }, joined(first, second), place))).toBe("zip_inconsistent");
        expect(await code(withExtra({ name }, joined(same, first), place))).toBe("zip_inconsistent");
        expect((await accept(zipOf([ok, withExtra({ name }, joined(first, first), place)]))).files).toContain("ok.ts");
      }
      expect(await code({ name, central: { extra: first }, local: { extra: second } })).toBe("zip_inconsistent");
      expect(await code({ name, central: { extra: same }, local: { extra: second } })).toBe("zip_inconsistent");
    }
  });

  const unsafe: [string, string][] = [
    ["a parent folder", "../x"],
    ["a parent folder further in", "a/../x"],
    ["an absolute path", "/x"],
    ["a drive", "C:x"],
    ["a backslash", "a\\b"],
    ["a NUL", "a\0b"],
    ["nothing", ""],
    ["only a dot", "."],
  ];
  test.each(inEachPlace(unsafe))("AC-36: a field with %s is an unsafe path (%s)", async (_what, place, path) => {
    for (const name of ["ok.ts", "_", "node_modules/a.js"]) {
      expect(await code(named(name, path, place))).toBe("zip_unsafe_path");
    }
    expect(await code(withExtra({ name: "a" }, joined(unicodePath("a", "b"), unicodePath("a", path)), place))).toBe(
      "zip_unsafe_path",
    );
  });

  test.each(
    inEachPlace<[number, string, Code]>([
      ["version 0 that contradicts the name", 0, "b.ts", "zip_inconsistent"],
      ["version 0 with an unsafe path", 0, "../x", "zip_unsafe_path"],
      ["version 2 that contradicts the name", 2, "b.ts", "zip_inconsistent"],
      ["version 2 with an unsafe path", 2, "../x", "zip_unsafe_path"],
    ]),
  )("AC-36: a field of %s is rejected like version 1 (%s)", async (_what, place, version, path, expected) => {
    const field = unicodePath("a.ts", path, version);
    expect(await code(withExtra({ name: "a.ts" }, field, place))).toBe(expected);
    const both = joined(unicodePath("a.ts", "a.ts"), field);
    expect(await code(withExtra({ name: "a.ts" }, both, place))).toBe(expected);
  });

  test.each([0, 2])("AC-36: a field of version %d gives the path like version 1", async (version) => {
    for (const place of ["central", "both"] as const) {
      const entry = withExtra({ name: "_.ts" }, unicodePath("_.ts", "ก.ts", version), place);
      expect((await accept(zipOf([ok, entry]))).files).toEqual(["ok.ts", "ก.ts"]);
    }
  });

  test("AC-36: the path of a field comes before the other rules of its entry", async () => {
    const other = { method: 12, flags: 0x1 };
    expect(await code(named("a.ts", "../x", "central", other))).toBe("zip_unsafe_path");
    expect(await code(named("a.ts", "b.ts", "central", other))).toBe("zip_inconsistent");
    const local = { extra: unicodePath("a.ts", "../x"), method: 0 };
    expect(await code({ name: "a.ts", local })).toBe("zip_unsafe_path");
    // The central directory comes before the local headers.
    expect(await code(named("a.ts", "b.ts", "local"), { name: "../x" })).toBe("zip_unsafe_path");
  });

  const CUT = Buffer.from([0x75, 0x70, 99, 0, 1]);
  test.each(
    inEachPlace<[Uint8Array]>([
      ["the CRC of another name", unicodePath("other", "../x")],
      ["a path that is not UTF-8", unicodePath("a.ts", Buffer.from([0x2e, 0x2e, 0x2f, 0xff]))],
      ["no room for a CRC", extraField(0x7075, Buffer.from([1, 0, 0, 0]))],
      ["no data", extraField(0x7075)],
      ["another id", extraField(0x6375, unicodePath("a.ts", "../x").subarray(4))],
    ]),
  )("AC-36: a field with %s is ignored (%s)", async (_what, place, extra) => {
    expect((await accept(zipOf([withExtra({ name: "a.ts" }, extra, place), ok]))).files).toEqual(["a.ts", "ok.ts"]);
    const both = joined(extra, unicodePath("a.ts", "b.ts"));
    expect(await code(withExtra({ name: "a.ts" }, both, place))).toBe("zip_inconsistent");
  });

  test("AC-36: a local extra field that is cut off is no reason to reject, but what is in front of it counts", async () => {
    const good = unicodePath("a.ts", "a.ts");
    for (const extra of [CUT, Buffer.alloc(3), joined(good, CUT), joined(good, Buffer.alloc(2))]) {
      expect((await accept(zipOf([{ name: "a.ts", local: { extra } }]))).files).toEqual(["a.ts"]);
    }
    expect(await code({ name: "a.ts", local: { extra: joined(unicodePath("a.ts", "b.ts"), CUT) } })).toBe(
      "zip_inconsistent",
    );
  });

  /** What a tool writes that takes the UTF-8 bytes of a name for Latin-1. */
  const garble = (path: string) => Buffer.from(path).toString("latin1");
  const marks = (mark: string) => (path: string) => path.replace(/[^\x20-\x7e]/g, mark);
  const spellings: [string, (path: string) => ZipEntry][] = [
    ["code page 874 and the right field", (path) => named(thai874(path), path)],
    [
      "code page 874 and the right field in the central directory only",
      (path) => named(thai874(path), path, "central"),
    ],
    ["question marks and the right field", (path) => named(marks("?")(path), path)],
    ["underscores and the right field", (path) => named(marks("_")(path), path)],
    ["escapes with a number sign and the right field", (path) => named(marks("#U0e01")(path), path)],
    ["UTF-8 and the same field", (path) => named(path, path)],
    ["UTF-8 and a garbled field", (path) => named(path, garble(path))],
    ["UTF-8 and a garbled field in the central directory only", (path) => named(path, garble(path), "central")],
    ["UTF-8 and a garbled field in the local header only", (path) => named(path, garble(path), "local")],
  ];
  const paths = ["ร้านค้า/ข้อมูล.ts", "ร้านค้า/สินค้า/รายการ.lock", "ร้านค้า/a.ts", "index.ts"];
  test.each(spellings)("AC-36: names in %s give the workspace of the directory", async (_name, spell) => {
    const directory = mkdtempSync(join(temp, "repo-"));
    for (const path of paths) {
      mkdirSync(dirname(join(directory, path)), { recursive: true });
      writeFileSync(join(directory, path), content);
    }
    const expected = await accept(directory);
    expect(expected.files).toEqual(paths.toSorted());
    const folder = { content: "", mode: FOLDER };
    expect(await accept(zipOf([{ ...spell("ร้านค้า/"), ...folder }, ...paths.map(spell)]))).toEqual(expected);
    expect(await accept(zipOf(paths.map((path) => spell(`คลัง/${path}`))))).toEqual(expected);
  });

  test("AC-36: the field gives the path when the raw name needs it for only one segment", async () => {
    const files = async (...entries: ZipEntry[]) => (await accept(zipOf([ok, ...entries]))).files;
    expect(await files(named("ก/_.ts", "ข/ค.ts"))).toEqual(["ok.ts", "ข/ค.ts"]);
    expect(await files(named("ก/x.ts", "ข/x.ts"))).toEqual(["ok.ts", "ก/x.ts"]);
    expect(await files(named(thai874("ก/x.ts"), "ข/x.ts"))).toEqual(["ok.ts", "ข/x.ts"]);
    // A folder has no extension, whatever follows its last dot.
    const folder = { content: "", mode: FOLDER };
    expect(await files(named("ก.old/", "ข.new/", "both", folder), named("ก.old/x.ts", "ข.new/x.ts"))).toEqual([
      "ok.ts",
      "ก.old/x.ts",
    ]);
    // Only the central directory gives a path, so this raw name stays.
    expect(await files(named("_.ts", "ก.ts", "local"))).toEqual(["_.ts", "ok.ts"]);
    // An extension can be replaced too.
    expect(await files(named("_._", "ก.ข"))).toEqual(["ok.ts", "ก.ข"]);
  });

  test("AC-36: the path of the field is the one that every later rule sees", async () => {
    const files = async (...entries: ZipEntry[]) => (await accept(zipOf(entries))).files;
    expect(await files(named("?.ts", "ก.ts"), named("?.ts", "ข.ts"))).toEqual(["ก.ts", "ข.ts"]);
    expect(await code(named("?.ts", "ก.ts"), { name: "ก.ts" })).toBe("zip_duplicate_name");
    expect(await code(named("_.ts", `${"ก".repeat(85)}.ts`))).toBe("zip_path_too_long");
    // Two folders and no wrapper, although the raw names look like one.
    expect(await files(named("??/a.ts", "กก/a.ts"), named("??/b.ts", "ขข/b.ts"))).toEqual(["กก/a.ts", "ขข/b.ts"]);
    const { omittedFiles } = await accept(zipOf([ok, named("?", "ก", "both", { mode: LINK })]));
    expect(omittedFiles).toEqual(["ก"]);
  });
});

describe("AC-30: a folder entry that contradicts itself", () => {
  const content = `export const key = "${token}";`;
  const saysEmpty = { local: { size: 0 }, central: { size: 0 } };

  test.each<[string, ZipEntry[]]>([
    ["folder bits on a file name", [ok, { name: "src/key.ts", mode: FOLDER, content }]],
    [
      "folder bits on a file name that claims to be empty",
      [ok, { name: "src/key.ts", mode: FOLDER, content, ...saysEmpty }],
    ],
    ["folder bits on a file name, made by DOS", [ok, { name: "src/key.ts", mode: FOLDER, content, madeBy: 0 }]],
    ["folder bits on an empty file name", [ok, { name: "src/key.ts", mode: FOLDER }]],
    ["a folder name with data", [ok, { name: "src/x/", mode: FOLDER, content }]],
    ["a folder name with stored data", [ok, { name: "src/x/", mode: FOLDER, content, method: 0 }]],
    ["a folder name with data and a zip64 size", [ok, { name: "src/x/", mode: FOLDER, content, zip64: true }]],
    ["a folder name with data and file bits", [ok, { name: "src/x/", content }]],
    ["a folder name with data and link bits", [ok, { name: "src/x/", content, mode: LINK }]],
    ["a dot with folder bits", [ok, { name: ".", mode: FOLDER, content }]],
    ["a dot folder with data", [ok, { name: "./", mode: FOLDER, content }]],
    ["folder bits on the name of the wrapper", [{ name: "repo", mode: FOLDER, content }, { name: "repo/a.ts" }]],
    ["a wrapper folder with data", [{ name: "repo/", mode: FOLDER, content }, { name: "repo/a.ts" }]],
    ["folder bits on the name of an excluded folder", [ok, { name: "dist", mode: FOLDER, content }]],
  ])("AC-30: %s is rejected", async (_name, entries) => {
    const { written, writeFile } = recordWrites();
    const error = await reject(zipOf(entries), {}, { writeFile });
    expect(error.code).toBe("zip_inconsistent");
    expect(written).toEqual([]);
    expect(Bun.inspect(error, { depth: 10 })).not.toContain(token);
  });

  test.each<[string, ZipEntry]>([
    ["a stored folder entry", { name: "src/", mode: FOLDER, method: 0 }],
    ["a folder entry of deflated empty data", { name: "src/", mode: FOLDER, method: 8 }],
    ["a folder entry without type bits", { name: "src/", mode: 0, madeBy: 0 }],
    ["an empty dot folder", { name: "./", mode: FOLDER }],
  ])("AC-30: %s does not stop the scan", async (_name, entry) => {
    const { files, coverageNote } = await accept(zipOf([entry, ok]));
    expect({ files, coverageNote }).toEqual({ files: ["ok.ts"], coverageNote: undefined });
  });

  test.each<[string, ZipEntry, string]>([
    ["folder bits on a file name", { name: "node_modules/key.ts", mode: FOLDER, content }, "node_modules"],
    [
      "folder bits on a file name that claims to be empty",
      { name: "node_modules/key.ts", mode: FOLDER, content, ...saysEmpty },
      "node_modules",
    ],
    ["a folder name with data", { name: "node_modules/x/", mode: FOLDER, content }, "node_modules"],
    ["the excluded folder itself with data", { name: "node_modules/", mode: FOLDER, content }, "node_modules"],
    ["folder bits in another excluded folder", { name: "dist/x", mode: FOLDER, content }, "dist"],
  ])("AC-30: %s is ignored in an excluded folder", async (_name, entry, folder) => {
    for (const prefix of ["", "repo/"]) {
      const zip = zipOf([
        { ...entry, name: prefix + entry.name },
        { ...ok, name: `${prefix}ok.ts` },
      ]);
      const { files, coverageNote } = await accept(zip);
      expect({ files, coverageNote }).toEqual({
        files: ["ok.ts"],
        coverageNote: `Not scanned: folders named ${folder}.`,
      });
    }
  });

  test("AC-30: the check comes after the unsafe path and before every other rule", async () => {
    const code = async (name: string) =>
      (await reject(zipOf([ok, { name, mode: FOLDER, content, flags: 0x1, method: 12 }]))).code;
    expect(await code("../x/")).toBe("zip_unsafe_path");
    expect(await code(`${"x".repeat(300)}/`)).toBe("zip_inconsistent");
    expect(await code("ok.ts")).toBe("zip_inconsistent");
  });
});

describe("an end record that does not fit the central directory", () => {
  const hidden: ZipEntry = { name: "hidden.ts", content: "hidden" };
  const one = { entries: 1, entriesOnDisk: 1 };
  /** What an end record would look like to a reader that stops after the counted entries. */
  const fakeEnd = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]);
  const recordBytes = 46 + "ok.ts".length;

  test.each<[string, Uint8Array]>([
    ["fewer entries than there are", writeZip([ok, hidden], { end: one })],
    [
      "fewer entries, and a size that fits them",
      writeZip([ok, hidden], { end: { ...one, directorySize: recordBytes } }),
    ],
    ["fewer entries, with a fake end behind them", writeZip([{ ...ok, afterRecord: fakeEnd }, hidden], { end: one })],
    [
      "fewer entries, with a fake end and a size that fits them",
      writeZip([{ ...ok, afterRecord: fakeEnd }, hidden], { end: { ...one, directorySize: recordBytes } }),
    ],
    ["no entries although there are some", writeZip([ok], { end: { entries: 0, entriesOnDisk: 0 } })],
    ["fewer entries on the disk than in total", writeZip([ok, hidden], { end: { entriesOnDisk: 1 } })],
    ["bytes between the directory and the end", writeZip([{ ...ok, afterRecord: Buffer.from("x") }])],
    ["a directory size that is too small", writeZip([ok], { end: { directorySize: recordBytes - 1 } })],
    ["a directory that starts too early", writeZip([ok], { end: { directoryStart: 0 } })],
    ["fewer entries in zip64", writeZip([ok, hidden], { zip64: one })],
    ["fewer entries in zip64, with a fake end", writeZip([{ ...ok, afterRecord: fakeEnd }, hidden], { zip64: one })],
    ["fewer entries on the disk in zip64", writeZip([ok, hidden], { zip64: { entriesOnDisk: 1 } })],
    ["another number of entries outside zip64", writeZip([ok, hidden], { zip64: true, end: { entries: 1 } })],
    ["another number on the disk outside zip64", writeZip([ok, hidden], { zip64: true, end: { entriesOnDisk: 1 } })],
    ["another directory size outside zip64", writeZip([ok], { zip64: true, end: { directorySize: 1 } })],
    ["another directory start outside zip64", writeZip([ok], { zip64: true, end: { directoryStart: 1 } })],
    ["another disk outside zip64", writeZip([ok], { zip64: true, end: { disk: 1 } })],
    ["another directory disk outside zip64", writeZip([ok], { zip64: true, end: { directoryDisk: 1 } })],
    ["bytes between the zip64 record and its locator", writeZip([ok], { zip64: { gap: Buffer.from("gap") } })],
    ["a zip64 record that claims to be longer", writeZip([ok], { zip64: { recordSize: 45 } })],
    ["a zip64 record of 2^63 bytes", writeZip([ok], { zip64: { recordSize: 2n ** 63n } })],
  ])("AC-21: %s", async (_name, bytes) => {
    const { written, writeFile } = recordWrites();
    expect((await reject(save(bytes), {}, { writeFile })).code).toBe("zip_inconsistent");
    expect(written).toEqual([]);
  });

  test("more entries than there are is damage", async () => {
    expect((await reject(zipOf([ok], { end: { entries: 2, entriesOnDisk: 2 } }))).code).toBe("zip_corrupt");
  });

  test("a zip64 record with extra data that it declares is valid", async () => {
    const zip = zipOf([ok], { zip64: { gap: Buffer.from("extra"), recordSize: 49 } });
    expect((await accept(zip)).files).toEqual(["ok.ts"]);
  });

  test("a problem in an entry comes before the entries that are not counted", async () => {
    const zip = zipOf([{ name: "../x" }, ok, hidden], {
      end: { entries: 2, entriesOnDisk: 2 },
    });
    expect((await reject(zip)).code).toBe("zip_unsafe_path");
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

describe("AC-34: the zip that a normal tool makes of a folder", () => {
  const files: Record<string, string> = {
    "a.ts": "export const a = 1;\n",
    "empty.ts": "",
    "big.txt": "x".repeat(2000),
    "logo.png": "\0",
    "web/ร้าน.ts": "export {};\n",
    "node_modules/left-pad/index.js": "module.exports = 1;\n",
    "node_modules/left-pad/dist/big.js": "x".repeat(2000),
    ".git/config": "[core]\n",
  };

  const filesWithContent = Object.keys(files).filter((path) => files[path] !== "");

  function makeFolder(hasLink: boolean): string {
    const folder = mkdtempSync(join(temp, "tool-"));
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), content);
    }
    mkdirSync(join(folder, "web/empty"));
    if (hasLink) symlinkSync("a.ts", join(folder, "link.ts"));
    return folder;
  }

  /** The files whose local header says that the CRC and the sizes follow the data. */
  function listDescriptors(zip: Buffer): string[] {
    const names: string[] = [];
    for (let at = zip.readUInt32LE(zip.length - 6); zip.readUInt32LE(at) === 0x02014b50; ) {
      const nameEnd = at + 46 + zip.readUInt16LE(at + 28);
      const flags = zip.readUInt16LE(zip.readUInt32LE(at + 42) + 6);
      if (flags & 0x8) names.push(zip.toString("utf8", at + 46, nameEnd));
      at = nameEnd + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    }
    return names;
  }

  // Python can only go back and fill in the header when its output is a file and not a pipe.
  const python = `
import os, sys, zipfile
with zipfile.ZipFile(sys.argv[1] if len(sys.argv) > 1 else sys.stdout.buffer, "w", zipfile.ZIP_DEFLATED) as archive:
    for folder, _, files in os.walk("."):
        for name in ["", *files]:
            archive.write(os.path.join(folder, name))
`;
  interface Tool {
    name: string;
    /** Writes the archive to `out`, or to stdout when it does not use the path. */
    command: (out: string) => [tool: string, ...args: string[]];
    hasDescriptors: boolean;
    /** Info-ZIP cannot write a link with a descriptor, and Python and 7-Zip follow it. */
    hasLink: boolean;
    /** Whether the archive has to hold a Unicode path field for a Thai name. */
    hasUnicodePath?: boolean;
  }
  const sevenZip = (tool: string): Tool => ({
    name: `${tool} with a Unicode path field`,
    command: (out) => [tool, "a", "-tzip", "-bso0", "-mcu=off", "-mcl=on", out, "."],
    hasDescriptors: false,
    hasLink: false,
    hasUnicodePath: true,
  });
  const tools: Tool[] = [
    { name: "zip", command: (out) => ["zip", "-qry", out, "."], hasDescriptors: false, hasLink: true },
    { name: "zip to a pipe", command: () => ["zip", "-qr", "-", "."], hasDescriptors: true, hasLink: false },
    { name: "zip -fd", command: (out) => ["zip", "-qr", "-fd", out, "."], hasDescriptors: true, hasLink: false },
    {
      name: "ditto",
      command: (out) => ["ditto", "-c", "-k", "--norsrc", ".", out],
      hasDescriptors: true,
      hasLink: true,
    },
    {
      name: "ditto like the Finder",
      command: (out) => ["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", ".", out],
      hasDescriptors: true,
      hasLink: true,
    },
    {
      name: "bsdtar",
      command: (out) => ["bsdtar", "-cf", out, "--format", "zip", "."],
      hasDescriptors: true,
      hasLink: true,
    },
    { name: "Python", command: (out) => ["python3", "-c", python, out], hasDescriptors: false, hasLink: false },
    { name: "Python to a pipe", command: () => ["python3", "-c", python], hasDescriptors: true, hasLink: false },
    sevenZip("7zz"),
    sevenZip("7z"),
  ];

  for (const { name, command, hasDescriptors, hasLink, hasUnicodePath = false } of tools) {
    const criterion = hasUnicodePath ? "AC-36" : "AC-34";
    test.skipIf(Bun.which(command("")[0]) === null)(`${criterion}: ${name} gives the same workspace`, async () => {
      const folder = makeFolder(hasLink);
      const out = join(mkdtempSync(join(temp, "archive-")), "out.zip");
      const { exitCode, stdout, stderr } = Bun.spawnSync(command(out), {
        cwd: folder,
        env: { ...process.env, LC_ALL: "C.UTF-8" },
      });
      expect(exitCode, stderr.toString()).toBe(0);
      if (stdout.length > 0) writeFileSync(out, stdout);

      const thai = "web/ร้าน.ts";
      if (hasUnicodePath) expect(readFileSync(out).includes(unicodePath(thai, thai))).toBe(true);
      const descriptors = listDescriptors(readFileSync(out));
      if (!hasDescriptors) expect(descriptors).toEqual([]);
      for (const path of hasDescriptors ? filesWithContent : []) {
        // Some tools put "." or a folder in front.
        expect(descriptors.filter((entry) => `/${entry}`.endsWith(`/${path}`))).toHaveLength(1);
      }
      const options = { maxFileBytes: 1024 };
      const expected = await accept(folder, options);
      expect(expected.files).toEqual(["a.ts", "empty.ts", "web/ร้าน.ts"]);
      expect(await accept(out, options)).toEqual(expected);
    });
  }

  // Stored, so the packed size is 1027. With the last bytes of the CRC in front it reads like a local header.
  const content = "export const n = 911445;\n".padEnd(1027, "\n");
  const streamZip64 = `
import sys, zipfile
with zipfile.ZipFile(sys.stdout.buffer, "w") as archive:
    with archive.open("a.ts", "w", force_zip64=True) as file:
        file.write(open("a.ts", "rb").read())
`;
  const streams: [name: string, sizes: Buffer, tool: string, ...args: string[]][] = [
    ["zip", u32(1027, 1027), "zip", "-q0", "-", "a.ts"],
    ["Python with zip64 sizes", u32(1027, 0, 1027, 0), "python3", "-c", streamZip64],
  ];
  for (const [name, sizes, tool, ...args] of streams) {
    test.skipIf(Bun.which(tool) === null)(`AC-34: ${name} can write the signature into a data descriptor`, async () => {
      const folder = mkdtempSync(join(temp, "tool-"));
      writeFileSync(join(folder, "a.ts"), content);
      const { stdout } = Bun.spawnSync([tool, ...args], { cwd: folder });
      const descriptor = Buffer.concat([u32(0x08074b50, crc32(content)), sizes]);
      expect(descriptor.includes("PK\x03\x04")).toBe(true);
      expect(stdout.includes(Buffer.concat([Buffer.from(content), descriptor]))).toBe(true);
      expect((await accept(save(stdout))).files).toEqual(["a.ts"]);
    });
  }
});
