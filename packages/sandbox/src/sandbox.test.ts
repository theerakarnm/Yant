import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ScannerAdapter } from "@yant/core";
import { writeZip } from "../../../apps/cli/test/zip-writer.ts";
import { auditDirectory } from "./audit-directory.ts";
import { runCommand } from "./command.ts";
import { resolveDataRoot } from "./data-root.ts";
import { InputError } from "./input-error.ts";
import { readScannerData } from "./scanner-data.ts";
import { writeNewFile } from "./source-copy.ts";
import { prepareWorkspace } from "./workspace.ts";

const hostTemp = process.env.TMPDIR;
let temp: string;
beforeAll(async () => {
  temp = await mkdtemp(join(tmpdir(), "yant-test-"));
  // The engine makes its copies here, so another scan on this machine cannot disturb the checks.
  process.env.TMPDIR = await mkdtemp(join(temp, "engine-"));
});
afterAll(async () => {
  if (hostTemp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = hostTemp;
  await rm(temp, { recursive: true, force: true });
});

async function makeRepo(files: Record<string, string | Uint8Array>): Promise<string> {
  const dir = await mkdtemp(join(temp, "repo-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

describe("prepareWorkspace", () => {
  test("copies regular files, leaves the rest out and says so", async () => {
    const repo = await makeRepo({
      "src/a.ts": "a",
      ".env": "A=1",
      "nul.js": "x /* \0 */",
      "text.png": "not a picture",
      "real.png": new Uint8Array([137, 80, 0, 1]),
      "big.txt": "x".repeat(2000),
      ".git/config": "",
      "node_modules/x/index.js": "",
      "web/.next/a.js": "",
      "dist/a.js": "",
    });
    await symlink("/etc/hosts", join(repo, "link"));
    await symlink("/etc", join(repo, "folder-link"));
    expect(Bun.spawnSync(["mkfifo", join(repo, "pipe")]).exitCode).toBe(0); // Reading it would hang.

    const workspace = await prepareWorkspace(repo, { maxFileBytes: 1024 });
    expect([...workspace.files].sort()).toEqual([".env", "nul.js", "src/a.ts", "text.png"]);
    expect([...workspace.omittedFiles].sort()).toEqual(["big.txt", "folder-link", "link", "pipe", "real.png"]);
    expect(workspace.coverageNote).toMatch(/1 binary/);
    expect(workspace.coverageNote).toMatch(/1 over/);
    expect(workspace.coverageNote).toMatch(/3 links/);
    expect(workspace.coverageNote).toMatch(/folders named \.next, dist, node_modules/);
    expect(readdirSync(workspace.toolDir)).toEqual(["source"]);
    expect(workspace.sourceRoot).toBe(join(workspace.toolDir, workspace.sourceDir));
    expect(readFileSync(join(workspace.sourceRoot, "src/a.ts"), "utf8")).toBe("a");
    await workspace.cleanUp();
    expect(existsSync(workspace.root)).toBe(false);
  });

  test("names every file it left out, at any depth", async () => {
    const repo = await makeRepo({
      "a.ts": "a",
      "web/yarn.lock": "x".repeat(2000),
      "web/locked/package.json": "{}",
      "web/ข้อมูล, a:b/pnpm-lock.yaml": "x".repeat(2000),
      "web/node_modules/x/package.json": "{}",
    });
    await chmod(join(repo, "web/locked/package.json"), 0o000);
    await symlink("missing", join(repo, "web/package-lock.json"));
    const workspace = await prepareWorkspace(repo, { maxFileBytes: 1024 });
    await workspace.cleanUp();
    expect([...workspace.files]).toEqual(["a.ts"]);
    expect([...workspace.omittedFiles].sort()).toEqual([
      "web/locked/package.json",
      "web/package-lock.json",
      "web/yarn.lock",
      "web/ข้อมูล, a:b/pnpm-lock.yaml",
    ]);
  });

  test("leaves the metadata of macOS out at any depth, without a note", async () => {
    const clean = await prepareWorkspace(await makeRepo({ "a.ts": "a", "web/b.ts": "b" }));
    clean.cleanUp();
    const files = { "a.ts": "a", ".DS_Store": "1", "web/b.ts": "b", "web/.DS_Store": "2" };
    const metadata = { "__MACOSX/._a.ts": "3", "web/__MACOSX/dist/x.ts": "4" };
    const workspace = await prepareWorkspace(await makeRepo({ ...files, ...metadata }));
    workspace.cleanUp();
    expect(workspace.files).toEqual(["a.ts", "web/b.ts"]);
    expect(workspace.omittedFiles).toEqual([]);
    expect(workspace.coverageNote).toBeUndefined();
    expect(workspace.contentHash).toBe(clean.contentHash);
  });

  test("lists files, files left out and reasons in a fixed order", async () => {
    const files = { "b.ts": "b", "a/z.ts": "z", "a-b.ts": "x", "B.ts-": "B", "a/a.ts": "a" };
    const left = { "z.png": "\0", "y.txt": "x".repeat(2000), "a/y.txt": "x".repeat(2000) };
    const repo = await makeRepo({ ...files, ...left });
    await symlink("missing", join(repo, "a.link"));
    const workspace = await prepareWorkspace(repo, { maxFileBytes: 1024 });
    workspace.cleanUp();
    expect(workspace.files).toEqual(["B.ts-", "a-b.ts", "a/a.ts", "a/z.ts", "b.ts"]);
    expect(workspace.omittedFiles).toEqual(["a.link", "a/y.txt", "y.txt", "z.png"]);
    expect(workspace.coverageNote).toBe("Not scanned: 1 binary; 2 over 1024 bytes; 1 links or special files.");
  });

  test("a copy with nothing left out names nothing", async () => {
    const workspace = await prepareWorkspace(await makeRepo({ "a.ts": "a", ".git/config": "", "dist/a.js": "" }));
    await workspace.cleanUp();
    expect(workspace.omittedFiles).toEqual([]);
  });

  test("the content hash depends on names and contents only", async () => {
    const hash = async (files: Record<string, string>) => {
      const workspace = await prepareWorkspace(await makeRepo(files));
      await workspace.cleanUp();
      return workspace.contentHash;
    };
    const base = await hash({ "a.ts": "1", "b/c.ts": "2" });
    expect(await hash({ "b/c.ts": "2", "a.ts": "1", "node_modules/x.js": "ignored" })).toBe(base);
    expect(await hash({ "a.ts": "2", "b/c.ts": "1" })).not.toBe(base);
    expect(await hash({ a: "bc" })).not.toBe(await hash({ ab: "c" }));
    expect(await hash({ "é.ts": "1" })).toBe(await hash({ "e\u0301.ts": "1" }));
  });

  test("rejects input that cannot be scanned and leaves no temp folder", async () => {
    const file = join(await makeRepo({ a: "1" }), "a");
    for (const input of [join(temp, "missing"), file, await makeRepo({}), await makeRepo({ "dist/a.js": "1" })]) {
      await expect(prepareWorkspace(input)).rejects.toBeInstanceOf(InputError);
    }
    expect(readdirSync(tmpdir())).toEqual([]);
  });
});

describe("prepareWorkspace limits and errors", () => {
  test.each([
    ["too many files", { maxFiles: 2 }, "input_too_many_files", { name: "maxFiles", max: 2 }],
    ["too many bytes", { maxTotalBytes: 5 }, "input_too_large", { name: "maxTotalBytes", max: 5 }],
  ])("a directory with %s is rejected with a code", async (_name, limits, code, limit) => {
    const repo = await makeRepo({ "a.ts": "aa", "b/b.ts": "bb", "c.ts": "cc", "node_modules/d.js": "dd" });
    await expect(prepareWorkspace(repo, limits)).rejects.toMatchObject({ name: "RejectedInputError", code, limit });
    expect(readdirSync(tmpdir())).toEqual([]);
    const highEnough = Object.fromEntries(Object.entries(limits).map(([name, max]) => [name, max + 1]));
    const { files, totalBytes, cleanUp } = await prepareWorkspace(repo, highEnough);
    cleanUp();
    expect({ files, totalBytes }).toEqual({ files: ["a.ts", "b/b.ts", "c.ts"], totalBytes: 6 });
  });

  test("files that are left out do not count against the total size", async () => {
    const repo = await makeRepo({ "a.ts": "aa", "big.txt": "x".repeat(50), "a.png": "\0".repeat(20) });
    const { totalBytes, cleanUp } = await prepareWorkspace(repo, { maxTotalBytes: 2, maxFileBytes: 20 });
    cleanUp();
    expect(totalBytes).toBe(2);
  });

  test.each([
    ["nothing", {}],
    ["only excluded folders", { "dist/a.js": "1", ".DS_Store": "1" }],
    ["only a binary file", { "a.png": "\0" }],
  ])("a directory with %s is rejected, because there is nothing to scan", async (_name, files) => {
    await expect(prepareWorkspace(await makeRepo(files))).rejects.toMatchObject({ code: "input_no_files" });
  });

  test("writes private files, and only those that are scanned", async () => {
    const written: string[] = [];
    const repo = await makeRepo({ "a/b.sh": "b", "a.png": "\0", "dist/a.js": "1" });
    await chmod(join(repo, "a/b.sh"), 0o777);
    const workspace = await prepareWorkspace(
      repo,
      {},
      {
        writeFile: (path, content) => {
          written.push(path);
          writeNewFile(path, content);
        },
      },
    );
    const mode = (path: string) => (statSync(join(workspace.sourceRoot, path)).mode & 0o7777).toString(8);
    expect([mode("a"), mode("a/b.sh")]).toEqual(["700", "600"]);
    expect(written).toEqual([join(workspace.sourceRoot, "a/b.sh")]);
    expect(readdirSync(workspace.sourceRoot)).toEqual(["a"]);
    workspace.cleanUp();
  });

  test.each([
    ["EEXIST", InputError, "names that this machine cannot keep apart"],
    ["ENOSPC", Error, "cannot write to the temp folder (ENOSPC)"],
  ])("a write that fails with %s does not name the file", async (code, type, message) => {
    const repo = await makeRepo({ "marker.ts": "a" });
    const writeFile = (path: string) => {
      throw Object.assign(new Error(`${code}: open '${path}'`), { code, path });
    };
    const error = await prepareWorkspace(repo, {}, { writeFile }).catch((reason) => reason);
    expect(error).toBeInstanceOf(type);
    expect(error.message).toContain(message);
    expect(Bun.inspect(error)).not.toContain("marker");
    expect(readdirSync(tmpdir())).toEqual([]);
  });
});

describe("runCommand", () => {
  const exitCodes = { 0: { read: true }, 3: { read: false, note: "Nothing to scan.", retry: false } } as const;
  const run = (script: string, timeoutMs = 5000) =>
    runCommand({ argv: ["/bin/sh", "-c", script], timeoutMs, reportPath: join(temp, "report"), exitCodes }, temp, temp);

  test("passes no host environment on", async () => {
    process.env.YANT_TEST_HOST_VALUE = "from-the-host";
    const outcome = await run("env");
    delete process.env.YANT_TEST_HOST_VALUE;
    if (outcome.status !== "exited") throw new Error(outcome.status);
    expect(outcome.stdout).not.toContain("from-the-host");
    const names = outcome.stdout.split("\n").map((line) => line.split("=")[0] ?? "");
    const shellOwn = ["PWD", "SHLVL", "_", "OLDPWD", ""];
    expect(names.filter((name) => !shellOwn.includes(name)).sort()).toEqual(["HOME", "LANG", "PATH", "TMPDIR"]);
  });

  test("adds the variables a command asks for", async () => {
    const spec = { argv: ["env"] as const, timeoutMs: 5000, reportPath: join(temp, "none"), exitCodes };
    const outcome = await runCommand({ ...spec, env: { DB_FOLDER: "/data/ข้อมูล a=b" } }, temp, temp);
    if (outcome.status !== "exited") throw new Error(outcome.status);
    expect(outcome.stdout).toContain("DB_FOLDER=/data/ข้อมูล a=b\n");
    expect(outcome.stdout).toContain(`HOME=${temp}\n`);
  });

  test.each(["PATH", "HOME", "TMPDIR", "LANG"])("does not start a command that sets %s", async (name) => {
    const marker = join(temp, `started-with-${name}`);
    const spec = { argv: ["/usr/bin/touch", marker] as const, timeoutMs: 5000, reportPath: marker, exitCodes };
    expect(await runCommand({ ...spec, env: { OTHER: "1", [name]: "/elsewhere" } }, temp, temp)).toEqual({
      status: "failed",
      reason: "The scanner tried to replace an environment variable that the engine sets.",
    });
    expect(existsSync(marker)).toBe(false);
  });

  test("does not expand arguments", async () => {
    const spec = { timeoutMs: 5000, reportPath: join(temp, "none"), exitCodes };
    const outcome = await runCommand({ ...spec, argv: ["echo", "$HOME; id"] }, temp, temp);
    expect(outcome).toMatchObject({ status: "exited", stdout: "$HOME; id\n", report: undefined });
  });

  test("a timeout kills grandchildren too", async () => {
    const pidFile = join(temp, "grandchild");
    const outcome = await run(`(sleep 60 & echo $! > "${pidFile}"; wait) & wait`, 500);
    expect(outcome.status).toBe("timeout");
    await Bun.sleep(100);
    const pid = readFileSync(pidFile, "utf8").trim();
    expect(pid).toMatch(/^\d+$/);
    // A killed process may stay as a zombie until init collects it.
    const state = Bun.spawnSync(["ps", "-o", "stat=", "-p", pid]).stdout.toString().trim();
    expect(state === "" || state.startsWith("Z")).toBe(true);
  });

  test("keeps the end of very long output", async () => {
    const outcome = await run("head -c 3000000 /dev/zero | tr '\\0' x; echo done");
    if (outcome.status !== "exited") throw new Error(outcome.status);
    expect(outcome.stdout.length).toBeLessThanOrEqual(1024 * 1024);
    expect(outcome.stdout.endsWith("done\n")).toBe(true);
  });

  test("reads the report, and refuses one that is too large", async () => {
    expect(await run(`echo '{}' > "${join(temp, "report")}"`)).toMatchObject({ status: "exited", report: "{}\n" });
    expect((await run(`head -c 21000000 /dev/zero > "${join(temp, "report")}"`)).status).toBe("failed");
  });

  test("an exit code that means failure leaves the report closed", async () => {
    const path = join(temp, "report");
    const outcomes = [
      await run(`echo '{}' > "${path}"; exit 3`),
      await run(`head -c 21000000 /dev/zero > "${path}"; exit 3`),
    ];
    for (const outcome of outcomes) expect(outcome).toMatchObject({ status: "exited", exitCode: 3, report: undefined });
  });

  test("a file that is not executable is a failure, not a crash", async () => {
    const tool = join(temp, "tool");
    await writeFile(tool, "");
    await chmod(tool, 0o600);
    const spec = { argv: [tool] as const, timeoutMs: 1000, reportPath: tool, exitCodes };
    expect((await runCommand(spec, temp, temp)).status).toBe("failed");
  });
});

describe("resolveDataRoot", () => {
  const resolve = (value: string | undefined, ...execArgv: string[]) =>
    resolveDataRoot({ env: { YANT_DATA_DIR: value, HOME: "/home/from-env" }, execArgv, home: "/home/a" });
  const standard = { dataRoot: "/home/a/.yant/data", warning: undefined };
  const safe = ["--config=/dev/null", "--no-env-file"];

  test.each([
    ["not set", undefined],
    ["empty", ""],
  ])("a variable that is %s gives the folder in the home folder, however the app starts", (_name, value) => {
    expect(resolve(value)).toEqual(standard);
    expect(resolve(value, ...safe)).toEqual(standard);
    expect(resolve(value, ...safe, "--env-file=.env")).toEqual(standard);
  });

  test("an absolute path counts when Bun was told to load no config and no env file", () => {
    const expected = { dataRoot: "/data/ข้อมูล a", warning: undefined };
    expect(resolve("/data/ข้อมูล a", ...safe)).toEqual(expected);
    expect(resolve("/data/ข้อมูล a", ...safe.toReversed())).toEqual(expected);
  });

  test.each([
    ["no flag", []],
    ["only the env file flag", ["--no-env-file"]],
    ["only the config flag", ["--config=/dev/null"]],
    ["another flag", ["--no-env-files", "--config=/dev/null"]],
    ["another config file", ["--config=bunfig.toml", "--no-env-file"]],
    ["a config flag without a name", ["--config=", "--no-env-file"]],
    // Bun does not read the next argument as the name here, and loads the bunfig.toml of the current folder.
    ["the config file as its own argument", ["--config", "/dev/null", "--no-env-file"]],
    ["a named env file", [...safe, "--env-file=.env"]],
    ["a named env file before the flags", ["--env-file=.env", ...safe]],
    ["a named env file as its own argument", [...safe, "--env-file", ".env"]],
    ["an env file without a name", [...safe, "--env-file="]],
  ])("any path is ignored with %s, and the warning does not repeat it", (_name, execArgv) => {
    for (const value of ["/data/chosen", "chosen", "../chosen"]) {
      const { dataRoot, warning } = resolve(value, ...execArgv);
      expect(dataRoot).toBe(standard.dataRoot);
      expect(warning).toStartWith("YANT_DATA_DIR was ignored");
      expect(warning).not.toContain("chosen");
    }
  });

  test.each(["data", "./data", "../data", "~/data", " /data"])("the relative path %j is an input error", (value) => {
    expect(() => resolve(value, ...safe)).toThrow(new InputError("YANT_DATA_DIR must be an absolute path"));
  });
});

describe("readScannerData", () => {
  const valid = { publishedAt: "2026-01-02T03:04:05Z", sha256: "0".repeat(64), bytes: 1 };
  /** A new data root whose "db" folder holds this data.json. */
  const rootWith = (content: string | Uint8Array) => makeRepo({ "db/data.json": content });

  test("returns the folder and the date, and ignores fields it does not know", async () => {
    const root = await rootWith(JSON.stringify({ ...valid, source: "elsewhere" }));
    expect(await readScannerData(root, "db")).toEqual({ dir: join(root, "db"), publishedAt: valid.publishedAt });
  });

  test("follows a link, because people may keep large data on another disk", async () => {
    const root = await makeRepo({});
    await symlink(join(await rootWith(JSON.stringify(valid)), "db"), join(root, "db"));
    expect(await readScannerData(root, "db")).toMatchObject({ publishedAt: valid.publishedAt });
  });

  test.each([
    ["is empty", ""],
    ["is cut off", JSON.stringify(valid).slice(0, -5)],
    ["is null", "null"],
    ["is a list", JSON.stringify([valid])],
    ["is in UTF-16", Buffer.from(JSON.stringify(valid), "utf16le")],
    ["is far too large", JSON.stringify({ ...valid, filler: "x".repeat(70_000) })],
    ...Object.entries({
      "has no date": { publishedAt: undefined },
      "has a date that is a number": { publishedAt: 1_767_323_045 },
      "has a date without a time": { publishedAt: "2026-01-02" },
      "has an HTTP date": { publishedAt: "Fri, 02 Jan 2026 03:04:05 GMT" },
      "has a date with an offset": { publishedAt: "2026-01-02T03:04:05+07:00" },
      "has a day that does not exist": { publishedAt: "2026-02-30T03:04:05Z" },
      "has text after the date": { publishedAt: `${valid.publishedAt}\nmore` },
      "has no checksum": { sha256: undefined },
      "has a short checksum": { sha256: "0".repeat(63) },
      "has a checksum that is not hexadecimal": { sha256: "g".repeat(64) },
      "has no size": { bytes: undefined },
      "has a size of 0": { bytes: 0 },
      "has a negative size": { bytes: -1 },
      "has half a byte": { bytes: 1.5 },
      "has a size that is text": { bytes: "1" },
    }).map(([name, patch]) => [name, JSON.stringify({ ...valid, ...patch })]),
  ] as [string, string | Uint8Array][])("finds nothing when data.json %s", async (_name, content) => {
    expect(await readScannerData(await rootWith(content), "db")).toBeUndefined();
  });

  test("finds nothing without a root, a folder or a regular file, and does not wait for a pipe", async () => {
    const root = await makeRepo({ "folder/data.json/a": "", "empty/a": "", "pipe/a": "" });
    expect(Bun.spawnSync(["mkfifo", join(root, "pipe/data.json")]).exitCode).toBe(0);
    for (const id of ["folder", "empty", "missing", "pipe"]) {
      expect(await readScannerData(root, id)).toBeUndefined();
    }
    expect(await readScannerData(join(root, "missing"), "db")).toBeUndefined();
  });
});

describe("auditDirectory", () => {
  /** Reports one finding, but only when it can read the file that belongs to its data. */
  const tool = (env: Record<string, string> = {}): ScannerAdapter => ({
    id: "tool-a",
    stage: "B2.tool-a",
    category: "security",
    toolVersion: "1.2.3",
    ecosystems: [],
    dataId: "db",
    appliesTo: () => true,
    command: ({ reportPath, dataDir }) => ({
      argv: ["/bin/sh", "-c", 'cat "$DB_FOLDER/advisories" > "$1"', "sh", reportPath],
      timeoutMs: 60_000,
      reportPath,
      env: { DB_FOLDER: String(dataDir), ...env },
      exitCodes: { 0: { read: true } },
    }),
    toSarif: (output) => JSON.parse(output.report),
    describe: () => ({
      category: "security",
      severity: "low",
      confidence: "high",
      titleTh: "ก",
      impactTh: "ข",
      genericTitleTh: "ก",
      genericImpactTh: "ข",
    }),
  });
  const audit = async (dataRoot: string, adapter = tool()) =>
    auditDirectory(await makeRepo({ "a.ts": "a" }), {
      jobId: crypto.randomUUID(),
      tier: "basic",
      adapters: [adapter],
      dataRoot,
      log: () => {},
    });
  const makeData = () => {
    const physicalLocation = { artifactLocation: { uri: "source/a.ts" } };
    const advisories = { runs: [{ results: [{ ruleId: "rule-a", locations: [{ physicalLocation }] }] }] };
    return makeRepo({
      "db/advisories": JSON.stringify(advisories),
      "db/data.json": JSON.stringify({ publishedAt: "2026-01-02T03:04:05Z", sha256: "0".repeat(64), bytes: 1 }),
    });
  };

  test("gives a tool the data from the data root", async () => {
    const { stages, findings } = await audit(await makeData());
    expect(stages[0]).toMatchObject({ status: "ok", dataPublishedAt: "2026-01-02T03:04:05Z" });
    expect(findings).toHaveLength(1);
  });

  test.each([
    ["the budget of the job", { maxMinutes: 1 / 60_000_000 }],
    ["its own limit", { maxMinutes: 5, maxExtractSeconds: 0.001 }],
  ])("AC-4: unpacking stops at %s when that is shorter", async (_name, limits) => {
    const zip = join(temp, "slow.zip");
    await writeFile(zip, writeZip(Array.from({ length: 5000 }, (_, index) => ({ name: `${index}.ts` }))));
    const options = { jobId: crypto.randomUUID(), tier: "basic", adapters: [], dataRoot: temp, log: () => {} } as const;
    await expect(auditDirectory(zip, { ...options, ...limits })).rejects.toMatchObject({
      code: "input_timeout",
      message: "The files could not be unpacked within 0.001 seconds.",
      limit: { name: "maxExtractSeconds", max: 0.001 },
    });
    expect(readdirSync(tmpdir())).toEqual([]);
  });

  test("a data root that does not exist fails the stage and not the audit", async () => {
    const { stages } = await audit(join(temp, "no-data"));
    expect(stages[0]).toMatchObject({
      status: "failed",
      coverageNote: "The data this scanner needs is not installed.",
    });
  });

  test("a tool that replaces an engine variable gets a failed stage", async () => {
    const { stages, findings } = await audit(await makeData(), tool({ HOME: "/elsewhere" }));
    expect(stages[0]).toMatchObject({
      status: "failed",
      coverageNote: expect.stringContaining("environment variable"),
    });
    expect(findings).toEqual([]);
  });
});
