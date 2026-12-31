import { describe, expect, test } from "bun:test";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { auditResultV1Schema } from "@yant/contracts";
import {
  comparable,
  fakeGithubToken,
  leftovers,
  run,
  runCli,
  sampleRepo,
  scan,
  setUpScans,
  skipGitleaks,
  skipOsv,
  snapshot,
  temp,
} from "./helpers.ts";
import { folderEntries, thai874, unicodePath, writeZip, type ZipEntry } from "./zip-writer.ts";

setUpScans();

test.skipIf(skipGitleaks || skipOsv)("AC-1: a directory and every normal zip of it give the same result", async () => {
  const token = fakeGithubToken();
  const repo = sampleRepo("leaky", token);
  symlinkSync("src/config.ts", join(repo, "link.ts"));
  writeFileSync(join(repo, "logo.png"), "\0");
  writeFileSync(join(repo, "ร้านค้า.ts"), "export {};\n");
  mkdirSync(join(repo, "node_modules/left-pad"), { recursive: true });
  writeFileSync(join(repo, "node_modules/left-pad/index.js"), "module.exports = 1;\n");

  const folder = mkdtempSync(join(temp, "zips-"));
  const macMetadata = [{ name: "__MACOSX/._package.json", content: "\0" }, { name: ".DS_Store" }];
  const zips = {
    "plain.zip": writeZip(folderEntries(repo)),
    "wrapped.zip": writeZip([{ name: "shop-main/", mode: 0o040755 }, ...folderEntries(repo, "shop-main/")]),
    "mac.zip": writeZip([...folderEntries(repo), ...macMetadata], { comment: "0123456789abcdef" }),
  };
  for (const [name, zip] of Object.entries(zips)) writeFileSync(join(folder, name), zip);
  const before = snapshot(folder);

  const expected = (await scan(repo)).result;
  expect(expected.findings).toMatchObject([{ location: { path: "src/config.ts", startLine: 3 } }]);
  expect(expected.stages[0]?.coverageNote).toContain(
    "Not scanned: 1 binary; 1 links or special files; folders named node_modules.",
  );
  await Promise.all(
    Object.keys(zips).map(async (name) => {
      const { result, stdout, stderr } = await scan(join(folder, name));
      expect(comparable(result), name).toEqual(comparable(expected));
      expect(stdout + stderr, name).not.toContain(token.slice(4, 16));
    }),
  );
  expect(snapshot(folder)).toEqual(before);
  expect(leftovers()).toEqual([]);
});

test.skipIf(skipGitleaks || skipOsv || Bun.which("zip") === null)(
  "AC-34: a directory and the zips that Info-ZIP makes of it give the same result",
  async () => {
    const token = fakeGithubToken();
    const repo = sampleRepo("leaky", token);
    mkdirSync(join(repo, "node_modules/left-pad"), { recursive: true });
    writeFileSync(join(repo, "node_modules/left-pad/index.js"), "module.exports = 1;\n");
    const folder = mkdtempSync(join(temp, "zips-"));
    const file = join(folder, "file.zip");
    const pipe = join(folder, "pipe.zip");
    expect((await run(["zip", "-qr", file, "package.json", "."], { cwd: repo })).exitCode).toBe(0);
    const piped = Bun.spawnSync(["zip", "-qr", "-", "package.json", "."], { cwd: repo });
    writeFileSync(pipe, piped.stdout);
    // Into a pipe it cannot go back to the header, so the CRC and the sizes follow the data of the first file.
    const flags = [file, pipe].map((path) => readFileSync(path).readUInt16LE(6) & 0x8);
    expect(flags).toEqual([0, 8]);

    const expected = (await scan(repo)).result;
    expect(expected.findings).toMatchObject([{ location: { path: "src/config.ts", startLine: 3 } }]);
    for (const zip of [file, pipe]) {
      const { result, stdout, stderr } = await scan(zip);
      expect(comparable(result), zip).toEqual(comparable(expected));
      expect(stdout + stderr, zip).not.toContain(token.slice(4, 16));
    }
    expect(leftovers()).toEqual([]);
  },
);

test.skipIf(skipGitleaks || skipOsv)(
  "AC-35, AC-36: names with a Unicode path field, zips in the zip and locked files that are left out give the same result",
  async () => {
    const token = fakeGithubToken();
    const repo = sampleRepo("leaky", token);
    mkdirSync(join(repo, "ร้านค้า"));
    writeFileSync(join(repo, "ร้านค้า/ข้อมูล.ts"), `export const key = "${token}";\n`);
    const inner = writeZip([{ name: "a.ts", content: "a" }]);
    writeFileSync(join(repo, "inner.docx"), inner);
    mkdirSync(join(repo, "node_modules"));
    const locked: ZipEntry = { name: "node_modules/a.js", method: 0, flags: 0x1, content: "a", data: Buffer.alloc(13) };

    const spellings: Record<string, (path: string) => string | Uint8Array> = {
      "code page 874": thai874,
      "question marks": (path) => path.replace(/[^\x20-\x7e]/g, "?"),
    };
    const folder = mkdtempSync(join(temp, "zips-"));
    const zips = Object.entries(spellings).map(([name, spell]) => {
      const entries = folderEntries(repo).map((entry): ZipEntry => {
        const path = `${entry.name}`;
        const extra = unicodePath(spell(path), path);
        return { ...entry, name: spell(path), local: { extra }, central: { extra } };
      });
      const zip = join(folder, name);
      writeFileSync(zip, writeZip([...entries, locked]));
      return zip;
    });
    const sevenZip = Bun.which("7zz") ?? Bun.which("7z");
    if (sevenZip !== null) {
      const zip = join(folder, "7-Zip.zip");
      const { exitCode } = await run([sevenZip, "a", "-tzip", "-mcu=off", "-mcl=on", zip, "."], { cwd: repo });
      expect(exitCode).toBe(0);
      zips.push(zip);
    }

    const expected = (await scan(repo)).result;
    expect(expected.findings.map(({ location }) => location?.path).sort()).toEqual(["src/config.ts", "ร้านค้า/ข้อมูล.ts"]);
    for (const zip of zips) {
      const { result, stdout, stderr } = await scan(zip);
      expect(comparable(result), zip).toEqual(comparable(expected));
      expect(stdout + stderr, zip).not.toContain(token.slice(4, 16));
    }
    expect(leftovers()).toEqual([]);
  },
);

describe("a rejected input", () => {
  const noFiles = () => mkdtempSync(join(temp, "empty-"));
  const file = (content: string | Uint8Array) => {
    const path = join(mkdtempSync(join(temp, "file-")), "input");
    writeFileSync(path, content);
    return path;
  };
  /** A local header with its data: a zip up to its central directory. */
  const unlisted = () => {
    const zip = writeZip([{ name: "key.ts", content: fakeGithubToken(), method: 0 }]);
    return zip.subarray(0, zip.readUInt32LE(zip.length - 6));
  };
  test.each([
    ["a file that is not a zip", () => file("no zip"), "input_not_zip", "The file is not a zip file."],
    ["an unsafe zip", () => file(writeZip([{ name: "../a.ts" }])), "zip_unsafe_path", "unsafe file or folder name"],
    [
      "AC-32: a zip with another name in the local header of a file that is left out",
      () => file(writeZip([{ name: "a.ts" }, { name: "node_modules/a.js", local: { name: "node_modules/b.js" } }])),
      "zip_inconsistent",
      "The zip file contradicts itself",
    ],
    [
      "AC-33: a zip with a file that its central directory does not list",
      () => file(writeZip([{ name: "a.ts" }, unlisted(), { name: "b.ts" }])),
      "zip_inconsistent",
      "The zip file contradicts itself",
    ],
    [
      "AC-34: a zip with a file named dot",
      () => file(writeZip([{ name: "a.ts" }, { name: ".", content: "x" }])),
      "zip_unsafe_path",
      "unsafe file or folder name",
    ],
    [
      "AC-35: a zip with a file behind the packed data of a file that is left out",
      () => {
        const data = Buffer.concat([deflateRawSync("a"), unlisted()]);
        return file(writeZip([{ name: "a.ts" }, { name: "node_modules/a.js", content: "a", data }]));
      },
      "zip_inconsistent",
      "The zip file contradicts itself",
    ],
    [
      "AC-36: a zip with a Unicode path that contradicts the name of a file",
      () => {
        const name = "node_modules/a.ts";
        return file(writeZip([{ name: "a.ts" }, { name, central: { extra: unicodePath(name, "src/a.ts") } }]));
      },
      "zip_inconsistent",
      "The zip file contradicts itself",
    ],
    [
      "AC-36: a zip with an unsafe Unicode path",
      () => file(writeZip([{ name: "a.ts", local: { extra: unicodePath("a.ts", "../a.ts") } }])),
      "zip_unsafe_path",
      "unsafe file or folder name",
    ],
    ["a directory without files", noFiles, "input_no_files", "There are no files to scan."],
  ])("%s ends with exit code 3, its code and nothing on stdout or in --out", async (_name, input, code, message) => {
    const folder = mkdtempSync(join(temp, "out-"));
    const older = join(folder, "older.json");
    writeFileSync(older, "older");
    const path = input();
    const runs = [["scan", path], ...[older, join(folder, "new.json")].map((out) => ["scan", path, "--out", out])];
    for (const { exitCode, stdout, stderr } of await Promise.all(runs.map((args) => runCli(args)))) {
      expect({ exitCode, stdout }, stderr).toEqual({ exitCode: 3, stdout: "" });
      expect(stderr).toStartWith(`yant: input rejected (${code}): `);
      expect(stderr).toContain(message);
      expect(stderr.trimEnd()).not.toContain("\n");
    }
    expect(snapshot(folder)).toEqual({ [older]: Buffer.from("older").toString("base64") });
    expect(leftovers()).toEqual([]);
  });
});

describe("--out with a zip", () => {
  /** A folder with a zip, a symlink to it and a hardlink of it. */
  function zipWithLinks(): string {
    const folder = mkdtempSync(join(temp, "same-"));
    const zip = join(folder, "input.zip");
    writeFileSync(zip, writeZip(folderEntries(sampleRepo("clean"))));
    symlinkSync("input.zip", join(folder, "symlink.zip"));
    linkSync(zip, join(folder, "hardlink.zip"));
    return folder;
  }

  test.each([
    ["the same path", "input.zip", "input.zip"],
    ["another spelling of the path", "input.zip", "../input.zip"],
    ["a symlink to it", "input.zip", "symlink.zip"],
    ["the target of a symlink", "symlink.zip", "input.zip"],
    ["a hardlink of it", "input.zip", "hardlink.zip"],
  ])("that is the input, as %s, is exit code 2 and changes nothing", async (_name, input, out) => {
    const folder = zipWithLinks();
    mkdirSync(join(folder, "sub"));
    const before = snapshot(folder);
    const args = [
      "scan",
      join(folder, input),
      "--out",
      out.startsWith("..") ? `${folder}/sub/${out}` : join(folder, out),
    ];
    const { exitCode, stdout, stderr } = await runCli(args);
    expect({ exitCode, stdout, stderr }).toEqual({
      exitCode: 2,
      stdout: "",
      stderr: "yant: --out must not be the input itself\n",
    });
    expect(snapshot(folder)).toEqual(before);
  });

  test("that is another file beside it holds the result", async () => {
    const folder = zipWithLinks();
    const before = readFileSync(join(folder, "input.zip"));
    const out = join(folder, "result.json");
    writeFileSync(out, "older");
    const { exitCode, stdout, stderr } = await runCli(["scan", join(folder, "input.zip"), "--out", out]);
    expect({ exitCode, stdout }, stderr).toEqual({ exitCode: 0, stdout: "" });
    expect(auditResultV1Schema.safeParse(JSON.parse(readFileSync(out, "utf8"))).success).toBe(true);
    expect(readFileSync(join(folder, "input.zip")).equals(before)).toBe(true);
  });
});
