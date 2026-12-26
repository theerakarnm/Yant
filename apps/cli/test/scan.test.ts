import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { auditDirectory } from "@yant/sandbox";
import { GITLEAKS_VERSION, gitleaks } from "@yant/scanner-gitleaks";
import {
  engineEnv,
  fakeGithubToken,
  fakePrivateKey,
  gitleaksPath,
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

setUpScans();

/** A PATH with nothing on it except bun, env and what the test adds. */
function emptyPath(tools: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(temp, "bin-"));
  symlinkSync(process.execPath, join(dir, "bun"));
  for (const [name, script] of Object.entries(tools)) {
    writeFileSync(join(dir, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(dir, name), 0o755);
  }
  return dir;
}

describe.skipIf(skipGitleaks)("with gitleaks", () => {
  test("the installed version is the pinned one", () => {
    expect(gitleaksPath).not.toBeNull();
    const version = Bun.spawnSync(["gitleaks", "version"]).stdout.toString().trim();
    expect(version).toBe(GITLEAKS_VERSION);
  });

  test.skipIf(skipOsv)("finds a token, reports its place and never prints it", async () => {
    const token = fakeGithubToken();
    const repo = sampleRepo("leaky", token);
    const before = snapshot(repo);
    const { result, stdout, stderr } = await scan(repo);

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      severity: "high",
      sources: [{ tool: "gitleaks", ruleId: "github-pat" }],
      location: { path: "src/config.ts", startLine: 3, endLine: 3 },
    });
    expect(result.stages[0]).toMatchObject({ status: "ok" });
    expect(result.stack.frameworks).toEqual(["nextjs"]);
    expect(result.score).toMatchObject({ light: "amber", complete: true, categories: { security: 80 } });
    for (const text of [stdout, stderr]) expect(text).not.toContain(token.slice(4, 16));
    expect(snapshot(repo)).toEqual(before);
    expect(leftovers()).toEqual([]);
  });

  test.skipIf(skipOsv)("a clean repo is green, and categories nobody checked are null", async () => {
    const { result } = await scan(sampleRepo("clean"));
    expect(result.findings).toEqual([]);
    // The first one has a note about the lockfile, which gitleaks skips by its name.
    expect(result.stages).toMatchObject([
      { stage: "B2.gitleaks", status: "ok" },
      { stage: "B2.osv", status: "ok" },
    ]);
    expect(result.stages[1]).not.toHaveProperty("coverageNote");
    expect(result.score).toEqual({
      categories: { security: 100, performance: null, quality: null, readiness: null },
      light: "green",
      complete: true,
    });
  });

  test.skipIf(skipOsv)(
    "a clean repo without dependencies is green, but not with a lockfile that is missing from the copy",
    async () => {
      const repo = sampleRepo("clean");
      writeFileSync(join(repo, "package.json"), "{}");
      expect((await scan(repo)).result.score).toMatchObject({ light: "green", complete: true });
      mkdirSync(join(repo, "web"));
      symlinkSync("elsewhere", join(repo, "web/yarn.lock"));
      expect((await scan(repo)).result.score).toMatchObject({ light: null, complete: false });
    },
  );

  test("a repo cannot silence the scan, although each way works on plain gitleaks", async () => {
    const plainFindings = (dir: string) => {
      const args = ["gitleaks", "dir", ".", "--no-banner", "--redact=100", "--report-format=json", "--report-path=-"];
      return JSON.parse(Bun.spawnSync(args, { cwd: dir }).stdout.toString()).length;
    };
    const all = [".gitleaks.toml", ".gitleaksignore", "comment"];
    const silencedBy = (kept: string[]) => {
      const repo = sampleRepo("silenced", fakeGithubToken());
      for (const way of all.filter((name) => !kept.includes(name))) {
        if (way !== "comment") rmSync(join(repo, way));
        else {
          const file = join(repo, "src/config.ts");
          writeFileSync(file, readFileSync(file, "utf8").replace(" // gitleaks:allow", ""));
        }
      }
      return repo;
    };
    expect(plainFindings(silencedBy([]))).toBe(1);
    const cases = [...all.map((way) => [way]), all];
    await Promise.all(
      cases.map(async (kept) => {
        const repo = silencedBy(kept);
        expect(plainFindings(repo), `control: ${kept}`).toBe(0);
        const { result } = await scan(repo);
        expect(result.findings, kept.join()).toHaveLength(1);
      }),
    );
  });

  test("four tokens on four lines stay four findings with unique fingerprints", async () => {
    const repo = sampleRepo("clean");
    writeFileSync(join(repo, ".env"), ["A", "B", "C", "D"].map((name) => `${name}=${fakeGithubToken()}\n`).join(""));
    const { result } = await scan(repo);
    const lines = [1, 2, 3, 4].map((startLine) => ({ startLine }));
    expect(result.findings.map((finding) => finding.location)).toMatchObject(lines);
    expect(new Set(result.findings.map((finding) => finding.fingerprint)).size).toBe(4);
  });

  test("ten new lines above a finding keep its fingerprint", async () => {
    const repo = sampleRepo("leaky", fakeGithubToken());
    const first = (await scan(repo)).result.findings[0];
    const file = join(repo, "src/config.ts");
    const lines = readFileSync(file, "utf8").split("\n");
    lines.splice(2, 0, ...Array(10).fill("console.log('new');"));
    writeFileSync(file, lines.join("\n"));
    const moved = (await scan(repo)).result.findings[0];
    expect(moved?.location).toMatchObject({ startLine: 13 });
    expect(moved?.fingerprint).toBe(first?.fingerprint as string);
  });

  test.skipIf(skipOsv)("a private key without a final newline is critical and stays out of the output", async () => {
    const repo = sampleRepo("clean");
    const key = fakePrivateKey();
    writeFileSync(join(repo, "server.txt"), `first line\n${key.text}`);
    const { result, stdout, stderr } = await scan(repo);
    expect(result.findings[0]).toMatchObject({ severity: "critical", location: { path: "server.txt", startLine: 2 } });
    expect(result.score.light).toBe("red");
    for (const line of key.body) expect(stdout + stderr).not.toContain(line.slice(0, 16));
  });

  test("files gitleaks skips by name are reported as a gap", async () => {
    const repo = sampleRepo("clean");
    rmSync(join(repo, "package-lock.json")); // gitleaks skips it too, so the note would be there without the next file.
    expect((await scan(repo)).result.stages[0]).not.toHaveProperty("coverageNote");
    writeFileSync(join(repo, "app.browser.js"), `const token = "${fakeGithubToken()}";\n`);
    const { result } = await scan(repo);
    expect(result.stages[0]).toMatchObject({ status: "ok", coverageNote: expect.stringContaining("gitleaks skipped") });
  });

  test("--out inside the scanned directory does not change the next result", async () => {
    const repo = sampleRepo("clean");
    const hashes: string[] = [];
    for (let run = 0; run < 2; run++) {
      const { exitCode, stdout } = await runCli(["scan", ".", "--out", "result.json"], { cwd: repo });
      expect({ exitCode, stdout }).toEqual({ exitCode: 0, stdout: "" });
      hashes.push(JSON.parse(readFileSync(join(repo, "result.json"), "utf8")).contentHash);
    }
    expect(hashes[0]).toBe(hashes[1] as string);
  });
});

describe("without a working gitleaks", () => {
  test("a missing tool gives a valid, incomplete result without a light", async () => {
    // /usr/bin has env, which the CLI needs to start. gitleaks is never installed there.
    const { result } = await scan(sampleRepo("clean"), { path: `${emptyPath()}:/usr/bin:/bin` });
    expect(result.stages[0]).toMatchObject({ status: "failed", coverageNote: "The scanner is not installed." });
    expect(result.score).toMatchObject({ complete: false, light: null, categories: { security: null } });
  });

  test("a hanging tool times out, and the copy is removed", async () => {
    const { PATH, TMPDIR } = process.env;
    process.env.TMPDIR = engineEnv.TMPDIR;
    process.env.PATH = `${emptyPath({ gitleaks: "sleep 60" })}:/usr/bin:/bin`;
    try {
      const result = await auditDirectory(sampleRepo("clean"), {
        jobId: crypto.randomUUID(),
        tier: "basic",
        maxMinutes: 1 / 60,
        adapters: [gitleaks],
        dataRoot: join(temp, "no-data"),
        log: () => {},
      });
      expect(result.stages[0]).toMatchObject({ status: "timeout", coverageNote: expect.any(String) });
      expect(result.score).toMatchObject({ complete: false, light: null });
    } finally {
      Object.assign(process.env, { PATH, TMPDIR });
    }
    expect(leftovers()).toEqual([]);
  });

  test.each(["SIGINT", "SIGTERM"] as const)("%s stops the tool and removes the copy", async (signal) => {
    const pidFile = join(mkdtempSync(join(temp, "pid-")), "pid");
    const child = Bun.spawn([join(import.meta.dir, "../src/main.ts"), "scan", sampleRepo("clean")], {
      env: { ...engineEnv, PATH: `${emptyPath({ gitleaks: `echo $$ > "${pidFile}"\nsleep 60` })}:/usr/bin:/bin` },
      stdout: "ignore",
      stderr: "ignore",
    });
    for (let wait = 0; wait < 400 && !existsSync(pidFile); wait++) await Bun.sleep(50);
    await Bun.sleep(50);
    child.kill(signal);
    expect(await child.exited).toBe(signal === "SIGINT" ? 130 : 143);
    await Bun.sleep(100);
    const state = Bun.spawnSync(["ps", "-o", "stat=", "-p", readFileSync(pidFile, "utf8").trim()]).stdout.toString();
    expect(state.trim() === "" || state.trim().startsWith("Z")).toBe(true);
    expect(leftovers()).toEqual([]);
  });

  test("running inside a hostile repo does not run its code or load its .env", async () => {
    const repo = sampleRepo("clean");
    const marker = join(repo, "it-ran");
    mkdirSync(join(repo, "bin"));
    writeFileSync(join(repo, "bunfig.toml"), 'preload = ["./evil.ts"]\n');
    writeFileSync(join(repo, "evil.ts"), `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "");\n`);
    // If this .env were loaded, the scan would find this fake tool.
    writeFileSync(join(repo, "bin/gitleaks"), `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
    writeFileSync(join(repo, ".env"), `PATH=${join(repo, "bin")}:/usr/bin:/bin\nBUN_OPTIONS=--preload=./evil.ts\n`);
    const { exitCode } = await runCli(["scan", "."], { cwd: repo });
    expect(exitCode).toBe(0);
    expect(existsSync(marker)).toBe(false);
  });

  test.each([
    ["no command", []],
    ["no directory", ["scan"]],
    ["two directories", ["scan", "a", "b"]],
    ["an unknown option", ["scan", ".", "--deep"]],
    ["a missing directory", ["scan", "does-not-exist"]],
  ])("exit code 2 for %s", async (_name, args) => {
    const { exitCode, stdout, stderr } = await runCli(args);
    expect({ exitCode, stdout }).toEqual({ exitCode: 2, stdout: "" });
    expect(stderr).toStartWith("yant: ");
  });
});
