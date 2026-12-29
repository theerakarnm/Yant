import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { constants, crc32, deflateRawSync } from "node:zlib";
import { snapshot } from "../../../apps/cli/test/snapshot.ts";
import { extraField, u32, writeZip, type ZipEntry, type ZipOptions } from "../../../apps/cli/test/zip-writer.ts";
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
const FOLDER = 0o040755;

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
  const unicodePath = (name: string, other: string) =>
    extraField(0x7075, Buffer.from([1]), u32(crc32(name)), Buffer.from(other));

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
    [
      "with a Unicode path field that says something else",
      { ...ok, central: { extra: unicodePath("ok.ts", "../x") } },
      "ok.ts",
    ],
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

  test("AC-4: memory does not grow with the size of a bomb", async () => {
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

describe("AC-30: a folder entry that contradicts itself", () => {
  const token = ["gh", "p_"].join("") + crypto.randomUUID().replaceAll("-", "").padEnd(36, "0");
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
