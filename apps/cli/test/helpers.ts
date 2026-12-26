import { afterAll, beforeAll, expect, setDefaultTimeout } from "bun:test";
import { randomInt } from "node:crypto";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type AuditResultV1, auditResultV1Schema, type StageRun } from "@yant/contracts";
import { buildOsvFixture } from "../../../fixtures/osv-db/build.mts";

export const RUNNER = fileURLToPath(new URL("../../runner/src/main.ts", import.meta.url));
export const CLI = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const FIXTURES = fileURLToPath(new URL("../../../fixtures/repos/", import.meta.url));

export const temp = mkdtempSync(join(tmpdir(), "yant-test-"));
/** The engine makes its copies here, so a scan by somebody else on this machine cannot disturb the checks. */
const engineTemp = join(temp, "engine");
/** Holds the invented vulnerability database. The real one changes every day and is not on every machine. */
export const dataRoot = join(temp, "data");
export const engineEnv = { TMPDIR: engineTemp, YANT_DATA_DIR: dataRoot };

/** Every test file that scans calls this once. The files share this module, so each one creates and removes the folders. */
export function setUpScans(): void {
  setDefaultTimeout(30_000); // A scan starts two processes, which can take seconds on a busy machine.
  beforeAll(() => {
    mkdirSync(engineTemp, { recursive: true });
    buildOsvFixture(dataRoot);
    chmodSync(dataRoot, 0o755); // The image reads it as another user.
  });
  afterAll(() => rmSync(temp, { recursive: true, force: true }));
}

export const gitleaksPath = Bun.which("gitleaks");
/** Locally these tests may be skipped. In CI they run without the tool and fail, so a broken setup cannot pass. */
export const skipGitleaks = gitleaksPath === null && !process.env.CI;
if (skipGitleaks) console.warn("SKIPPED: gitleaks is not on PATH, so the end-to-end scan tests did not run.");
/** For every test that needs a complete scan. The same rule as for gitleaks. */
export const skipOsv = Bun.which("osv-scanner") === null && !process.env.CI;
if (skipOsv) console.warn("SKIPPED: osv-scanner is not on PATH, so the tests of complete scans did not run.");

const pick = (alphabet: string, length: number) =>
  Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join("");
const LETTERS = "ABCDEFGHIJKMNOPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Joined at runtime, so no file in this repo contains anything that looks like a token. */
export const fakeGithubToken = () => ["gh", "p_"].join("") + pick(`${LETTERS}0123456789`, 36);
export const fakePrivateKey = () => {
  const line = (edge: string) => ["-----", edge, " PRIVATE", " KEY-----"].join("");
  const body = Array.from({ length: 6 }, () => pick(`${LETTERS}0123456789`, 64));
  return { text: [line("BEGIN"), ...body, line("END")].join("\n"), body };
};

/** Copies a sample repo and puts `secret` where the placeholder is. */
export function sampleRepo(name: string, secret = ""): string {
  const dir = mkdtempSync(join(temp, `${name}-`));
  cpSync(join(FIXTURES, name), dir, { recursive: true });
  const config = join(dir, "src/config.ts");
  writeFileSync(config, readFileSync(config, "utf8").replace("__FAKE_GITHUB_TOKEN__", secret));
  return dir;
}

/** A package-lock.json. Before version 3 npm wrote "dependencies", and since version 2 it writes "packages". */
export function packageLock(lockfileVersion: 1 | 2 | 3, packages: Record<string, Record<string, unknown>>): string {
  const installed = Object.entries(packages).map(([name, entry]) => [`node_modules/${name}`, entry]);
  return JSON.stringify({
    lockfileVersion,
    ...(lockfileVersion < 3 ? { dependencies: packages } : {}),
    ...(lockfileVersion > 1 ? { packages: { "": { name: "app" }, ...Object.fromEntries(installed) } } : {}),
  });
}

/** Replaces the dependencies of a repo: the package.json declares these versions and the lockfile holds them. */
export function setDependencies(repo: string, versions: Record<string, string>): void {
  const locked = Object.fromEntries(Object.entries(versions).map(([name, version]) => [name, { version }]));
  writeFileSync(join(repo, "package.json"), JSON.stringify({ dependencies: versions }));
  writeFileSync(join(repo, "package-lock.json"), packageLock(3, locked));
}

/** A folder for PATH with nothing in it except bun and what the test adds. */
export function emptyPath(tools: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(temp, "bin-"));
  symlinkSync(process.execPath, join(dir, "bun"));
  for (const [name, script] of Object.entries(tools)) {
    writeFileSync(join(dir, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(dir, name), 0o755);
  }
  return dir;
}

/**
 * A PATH with the real gitleaks, and with a script or nothing in place of osv-scanner. CI installs both tools in one
 * folder, so that folder cannot be on it.
 */
export function pathWithoutOsv(script?: string): string {
  if (gitleaksPath === null) throw new Error("gitleaks is not on PATH");
  const dir = emptyPath(script === undefined ? {} : { "osv-scanner": script });
  symlinkSync(gitleaksPath, join(dir, "gitleaks"));
  return `${dir}:/usr/bin:/bin`; // /usr/bin has env, which the apps need to start.
}

export interface AppRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}
interface RunOptions {
  cwd?: string;
  path?: string;
  env?: Record<string, string | undefined>;
}

export async function run(argv: string[], options: RunOptions = {}): Promise<AppRun> {
  const child = Bun.spawn(argv, {
    cwd: options.cwd ?? temp,
    env: {
      ...process.env,
      ...engineEnv,
      ...(options.path === undefined ? {} : { PATH: options.path }),
      ...options.env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
}
export const runCli = (args: string[], options?: RunOptions) => run([CLI, ...args], options);
export const runRunner = (args: string[], options?: RunOptions) => run([RUNNER, ...args], options);

/** A store with one sample repo in "input" and a manifest for it. The image runs as another user, so all may write. */
export function makeStore(sample: string, secret = "", manifest: Record<string, unknown> = {}) {
  const store = mkdtempSync(join(temp, "store-"));
  chmodSync(store, 0o777);
  cpSync(sampleRepo(sample, secret), join(store, "input"), { recursive: true });
  chmodSync(join(store, "input"), 0o755); // mkdtemp made it private to the current user.
  const job = {
    schemaVersion: 1,
    jobId: crypto.randomUUID(),
    tier: "basic",
    stage: "scan",
    inputKey: "input",
    outputKey: "result.json",
    budget: { maxMinutes: 5 },
    ...manifest,
  };
  writeFileSync(join(store, "manifest.json"), JSON.stringify(job));
  return { store, manifestPath: join(store, "manifest.json"), jobId: job.jobId };
}
export const readResult = (path: string) => auditResultV1Schema.parse(JSON.parse(readFileSync(path, "utf8")));
export const osvStage = ({ stages }: AuditResultV1): StageRun | undefined =>
  stages.find(({ stage }) => stage === "B2.osv");

/** The parts of a result that must not depend on where or when the engine ran. */
export function comparable({ contentHash, stack, evidence, findings, score, stages }: AuditResultV1) {
  return {
    contentHash,
    stack,
    score,
    stages: stages.map(({ durationMs: _durationMs, ...stage }) => stage),
    evidence: evidence.map(({ id: _id, ...item }) => item),
    findings: findings.map(({ id: _id, jobId: _jobId, evidenceIds: _evidenceIds, ...finding }) => finding),
  };
}

export async function scan(dir: string, options: RunOptions = {}): Promise<AppRun & { result: AuditResultV1 }> {
  const output = await runCli(["scan", dir], options);
  expect(output.exitCode, output.stderr).toBe(0);
  return { ...output, result: auditResultV1Schema.parse(JSON.parse(output.stdout)) };
}

/** Every path with its content, to prove that nothing changed. Links are listed but not followed. */
export function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(files, { [path]: "folder" }, snapshot(path));
    else files[path] = entry.isFile() ? readFileSync(path).toString("base64") : "link";
  }
  return files;
}

/** Copies the engine left behind. Must be empty after every scan. */
export const leftovers = () => readdirSync(engineTemp).filter((name) => name.startsWith("yant-"));
