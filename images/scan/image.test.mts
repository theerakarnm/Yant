// Needs an image built with "bun run image:scan" and gitleaks on PATH. Not part of "bun run check".
import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import {
  comparable,
  fakeGithubToken,
  makeStore,
  readResult,
  run,
  scan,
  setUpScans,
  snapshot,
} from "../../apps/cli/test/helpers.ts";

const engine = process.env.CONTAINER_ENGINE ?? "docker";
const names: string[] = [];
function container(...args: string[]) {
  const name = `yant-image-test-${process.pid}-${names.length}`;
  names.push(name);
  const flags = ["--rm", "--name", name, "--platform", "linux/amd64", "--network", "none", "--ulimit", "core=0"];
  return run([engine, "run", ...flags, ...args]);
}
// A container outlives a test that times out.
afterAll(() => run([engine, "rm", "--force", ...names], { cwd: import.meta.dir }));
setUpScans();

test("without network the image finds the same as the CLI", async () => {
  const token = fakeGithubToken();
  const { store } = makeStore("leaky", token);
  const input = join(store, "input");
  const before = snapshot(input);
  const mount = ["--read-only", "--tmpfs", "/tmp", "--cap-drop", "ALL", "-v", `${store}:/store`];
  const output = await container(...mount, "yant-scan", "/store/manifest.json", "--store", "/store");
  expect(output.exitCode, output.stderr).toBe(0);
  const result = readResult(join(store, "result.json"));
  expect(result.findings).toHaveLength(1);
  expect(comparable(result)).toEqual(comparable((await scan(input)).result));
  expect(JSON.stringify(result) + output.stdout + output.stderr).not.toContain(token.slice(4, 16));
  expect(snapshot(input)).toEqual(before);
}, 120_000);

test("the image does not run as root and holds only what the runner needs", async () => {
  const script =
    "id -u; ls /yant /yant/apps /yant/node_modules/.bun; find /yant -name '*.test.ts' -not -path '*/node_modules/*'";
  const { stdout, exitCode } = await container("--entrypoint", "sh", "yant-scan", "-c", script);
  expect(exitCode).toBe(0);
  expect(stdout.split("\n")[0]).toBe("1000");
  expect(stdout).toContain("zod@");
  for (const unwanted of ["site", "astro", "typescript", ".test.ts"]) expect(stdout).not.toContain(unwanted);
}, 120_000);
