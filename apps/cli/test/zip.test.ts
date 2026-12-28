import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  comparable,
  fakeGithubToken,
  leftovers,
  runCli,
  sampleRepo,
  scan,
  setUpScans,
  skipGitleaks,
  skipOsv,
  snapshot,
  temp,
} from "./helpers.ts";
import { folderEntries, writeZip } from "./zip-writer.ts";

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

describe("a rejected input", () => {
  const noFiles = () => mkdtempSync(join(temp, "empty-"));
  const file = (content: string | Uint8Array) => {
    const path = join(mkdtempSync(join(temp, "file-")), "input");
    writeFileSync(path, content);
    return path;
  };
  test.each([
    ["a file that is not a zip", () => file("no zip"), "input_not_zip", "The file is not a zip file."],
    ["an unsafe zip", () => file(writeZip([{ name: "../a.ts" }])), "zip_unsafe_path", "unsafe file or folder name"],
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
