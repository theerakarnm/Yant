import { afterAll, expect, setDefaultTimeout } from "bun:test";
import { randomInt } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type AuditResultV1, auditResultV1Schema } from "@yant/contracts";

const CLI = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const FIXTURES = fileURLToPath(new URL("../../../fixtures/repos/", import.meta.url));

export const temp = mkdtempSync(join(tmpdir(), "yant-test-"));
// Every scan starts two processes, which can take seconds on a busy machine.
setDefaultTimeout(30_000);
/** The engine makes its copies here, so a scan by somebody else on this machine cannot disturb the checks. */
const engineTemp = join(temp, "engine");
mkdirSync(engineTemp);
export const engineEnv = { TMPDIR: engineTemp };
afterAll(() => rmSync(temp, { recursive: true, force: true }));

export const gitleaksPath = Bun.which("gitleaks");
/** Locally these tests may be skipped. In CI they run without the tool and fail, so a broken setup cannot pass. */
export const skipGitleaks = gitleaksPath === null && !process.env.CI;
if (skipGitleaks) console.warn("SKIPPED: gitleaks is not on PATH, so the end-to-end scan tests did not run.");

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

export interface CliRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export async function runCli(args: string[], options: { cwd?: string; path?: string } = {}): Promise<CliRun> {
  const child = Bun.spawn([CLI, ...args], {
    cwd: options.cwd ?? temp,
    env: { ...process.env, ...engineEnv, ...(options.path === undefined ? {} : { PATH: options.path }) },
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

export async function scan(dir: string, options: { path?: string } = {}): Promise<CliRun & { result: AuditResultV1 }> {
  const run = await runCli(["scan", dir], options);
  expect(run.exitCode, run.stderr).toBe(0);
  return { ...run, result: auditResultV1Schema.parse(JSON.parse(run.stdout)) };
}

/** Every path with its content, to prove that nothing changed. */
export function snapshot(dir: string): Record<string, string> {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return Object.fromEntries(
    files.map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return [path, readFileSync(path).toString("base64")];
    }),
  );
}

/** Copies the engine left behind. Must be empty after every scan. */
export const leftovers = () => readdirSync(engineTemp).filter((name) => name.startsWith("yant-"));
