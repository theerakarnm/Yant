import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeZip } from "../../../apps/cli/test/zip-writer.ts";
import { createTempFolder } from "./temp-folder.ts";

let temp: string;
beforeAll(() => {
  temp = mkdtempSync(join(tmpdir(), "yant-test-"));
});
afterAll(() => rmSync(temp, { recursive: true, force: true }));

/** Starts an audit in its own process and sends the signal as soon as the engine has a temp folder. */
async function interrupt(input: string, signal: NodeJS.Signals) {
  const engineTemp = mkdtempSync(join(temp, "engine-"));
  const script = join(temp, "audit.ts");
  writeFileSync(
    script,
    `import { auditDirectory } from ${JSON.stringify(join(import.meta.dir, "audit-directory.ts"))};
     const options = { jobId: crypto.randomUUID(), tier: "basic", adapters: [], dataRoot: "/", log: () => {} };
     await auditDirectory(process.argv[2], options);`,
  );
  const child = Bun.spawn([process.execPath, script, input], {
    env: { ...process.env, TMPDIR: engineTemp },
    stdout: "ignore",
    stderr: "pipe",
  });
  while (child.exitCode === null && readdirSync(engineTemp).length === 0) await Bun.sleep(1);
  child.kill(signal);
  const exitCode = await child.exited;
  return { exitCode, stderr: await new Response(child.stderr).text(), left: readdirSync(engineTemp) };
}

test.each([
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const)("%s during the copy of a directory leaves no temp folder", async (signal, exitCode) => {
  const repo = join(temp, `repo-${signal}`);
  mkdirSync(repo);
  for (let file = 0; file < 3000; file++) writeFileSync(join(repo, `${file}.ts`), "x");
  expect(await interrupt(repo, signal)).toEqual({ exitCode, stderr: "", left: [] });
});

test.each([
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const)("AC-8: %s while a zip is unpacked leaves no temp folder and an unchanged zip", async (signal, exitCode) => {
  const entries = Array.from({ length: 3000 }, (_, file) => ({ name: `${file}.ts`, content: "x" }));
  const path = join(temp, `${signal}.zip`);
  const zip = writeZip(entries);
  writeFileSync(path, zip);
  expect(await interrupt(path, signal)).toEqual({ exitCode, stderr: "", left: [] });
  expect(readFileSync(path).equals(zip)).toBe(true);
});

test("stops listening for signals after the removal, and when there is no folder to create", () => {
  const listeners = () => [process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")];
  const before = listeners();
  const folder = createTempFolder();
  expect(existsSync(folder.path)).toBe(true);
  expect(listeners()).toEqual(before.map((count) => count + 1));
  folder.remove();
  expect(existsSync(folder.path)).toBe(false);
  expect(listeners()).toEqual(before);

  const hostTemp = process.env.TMPDIR;
  process.env.TMPDIR = join(temp, "missing");
  try {
    expect(() => createTempFolder()).toThrow();
  } finally {
    if (hostTemp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = hostTemp;
  }
  expect(listeners()).toEqual(before);
});
