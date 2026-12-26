import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLI, makeStore, RUNNER, run, setUpScans, temp } from "./helpers.ts";

setUpScans();

const PRELOAD_RAN = "the preload of the repo ran";

// Both apps read the variable themselves. Without the flags of the first line of main.ts, Bun fills process.env from the
// .env of the current folder and runs the preload of its bunfig.toml, which can set the variable too.
// The value is relative, so an app that uses it exits with 2.
describe.each([
  ["yant", CLI],
  ["yant-runner", RUNNER],
])("a scanned repo that sets YANT_DATA_DIR for %s", (name, main) => {
  const start = (command: string[], exported?: string) => {
    const { store, manifestPath } = makeStore("clean");
    const repo = join(store, "input");
    writeFileSync(join(repo, ".env"), "YANT_DATA_DIR=folder-from-the-repo\n");
    writeFileSync(join(repo, "bunfig.toml"), 'preload = ["./p.ts"]\n');
    const preload = `console.error("${PRELOAD_RAN}");\nprocess.env.YANT_DATA_DIR = "folder-from-the-repo";\n`;
    writeFileSync(join(repo, "p.ts"), preload);
    const args = main === CLI ? ["scan", "."] : [manifestPath, "--store", store];
    const env = { HOME: mkdtempSync(join(temp, "home-")), YANT_DATA_DIR: exported };
    return run([...command, ...args], { cwd: repo, env });
  };

  test.each([
    ["bun <file>", [process.execPath, main]],
    ["bun run <file>", [process.execPath, "run", main]],
    ["bun --no-env-file <file>", [process.execPath, "--no-env-file", main]],
    ["bun with an env file", [process.execPath, "--config=/dev/null", "--no-env-file", "--env-file=.env", main]],
  ])("is ignored with a warning when started as %s", async (_name, command) => {
    const { exitCode, stdout, stderr } = await start(command);
    expect(exitCode, stderr).toBe(0);
    const warnings = stderr.split("\n").filter((line) => line.includes("YANT_DATA_DIR"));
    expect(warnings).toEqual([expect.stringMatching(new RegExp(`^${name}: YANT_DATA_DIR was ignored.*--no-env-file`))]);
    expect(stdout + stderr).not.toContain("folder-from-the-repo");
  });

  test("cannot run its preload when started with the command from the warning", async () => {
    const ignored = await start([process.execPath, main]);
    expect(ignored.stderr).toContain(PRELOAD_RAN);
    const [, command = ""] = ignored.stderr.match(/"(bun [^"]+)"/) ?? [];
    const { exitCode, stderr } = await start([...command.split(" "), main], temp);
    expect(stderr).not.toContain(PRELOAD_RAN);
    expect(stderr).not.toContain("YANT_DATA_DIR");
    expect(exitCode, stderr).toBe(0);
  });

  test("is not even seen when started directly", async () => {
    const { exitCode, stderr } = await start([main]);
    expect(exitCode, stderr).toBe(0);
    expect(stderr).not.toContain("YANT_DATA_DIR");
  });

  test("does not hide a mistake of the user, who gets exit code 2 for a relative path", async () => {
    const { exitCode, stdout, stderr } = await start([main], "folder-of-the-user");
    expect({ exitCode, stdout }).toEqual({ exitCode: 2, stdout: "" });
    expect(stderr).toBe(`${name}: YANT_DATA_DIR must be an absolute path\n`);
  });
});
