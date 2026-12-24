import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runCommand } from "./command.ts";
import { InputError, prepareWorkspace } from "./workspace.ts";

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
