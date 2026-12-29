// Needs an image built with "bun run image:scan" and gitleaks on PATH. Not part of "bun run check".
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  comparable,
  dataRoot,
  fakeGithubToken,
  makeStore,
  osvStage,
  packageLock,
  readFailure,
  readResult,
  scan,
  setDependencies,
  snapshot,
} from "../../apps/cli/test/helpers.ts";
import { folderEntries, writeZip } from "../../apps/cli/test/zip-writer.ts";
import { OSV_FIXTURE_PUBLISHED_AT } from "../../fixtures/osv-db/build.mts";
import { container, osvScan, packagesByPath, setUpContainers } from "./helpers.mts";

setUpContainers();

/** Runs yant-runner as a host should. "container" adds --network none. */
const runImage = (store: string, ...flags: string[]) =>
  container(
    ...["--read-only", "--tmpfs", "/tmp", "--cap-drop", "ALL", "-v", `${store}:/store`, ...flags],
    ...["yant-scan", "/store/manifest.json", "--store", "/store"],
  );
/** The database of the image is real and changes every day, so a test that compares results brings the invented one. */
const INVENTED_DATABASE = ["-v", `${dataRoot}:/opt/yant/data:ro`];

test("without network the image finds the same as the CLI", async () => {
  const token = fakeGithubToken();
  const { store } = makeStore("leaky", token);
  const input = join(store, "input");
  const before = snapshot(input);
  const output = await runImage(store, ...INVENTED_DATABASE);
  expect(output.exitCode, output.stderr).toBe(0);
  const result = readResult(join(store, "result.json"));
  expect(result.findings).toHaveLength(1);
  expect(comparable(result)).toEqual(comparable((await scan(input)).result));
  expect(JSON.stringify(result) + output.stdout + output.stderr).not.toContain(token.slice(4, 16));
  expect(snapshot(input)).toEqual(before);
}, 120_000);

test("AC-2 / AC-10 / US-4: without network the image finds the same packages as the CLI, with the same date", async () => {
  const { store } = makeStore("leaky", fakeGithubToken());
  const input = join(store, "input");
  setDependencies(input, { "yant-fixture-cvss": "1.0.0", "yant-fixture-double": "1.0.0" });
  const { exitCode, stderr } = await runImage(store, ...INVENTED_DATABASE);
  expect(exitCode, stderr).toBe(0);
  const result = readResult(join(store, "result.json"));
  expect(result.findings.map((finding) => finding.package?.name)).toEqual([
    "yant-fixture-cvss",
    "yant-fixture-double",
    undefined,
  ]);
  expect(osvStage(result)).toMatchObject({ status: "ok", dataPublishedAt: OSV_FIXTURE_PUBLISHED_AT });
  expect(comparable(result)).toEqual(comparable((await scan(input)).result));
}, 120_000);

test("AC-29: without network and with a read-only root the image scans a zip like the directory", async () => {
  const token = fakeGithubToken();
  const { store, jobId } = makeStore("leaky", token, { inputKey: "input.zip" });
  const zip = writeZip(folderEntries(join(store, "input"), "shop-main/"));
  writeFileSync(join(store, "input.zip"), zip);
  const { exitCode, stdout, stderr } = await runImage(store, ...INVENTED_DATABASE);
  expect(exitCode, stderr).toBe(0);
  const result = readResult(join(store, "result.json"));
  expect(result.jobId).toBe(jobId);
  expect(result.findings).toHaveLength(1);
  expect(comparable(result)).toEqual(comparable((await scan(join(store, "input"))).result));
  expect(JSON.stringify(result) + stdout + stderr).not.toContain(token.slice(4, 16));
  expect(readFileSync(join(store, "input.zip")).equals(zip)).toBe(true);
}, 120_000);

test("AC-29: the image writes a failure for a zip that it rejects", async () => {
  const { store, jobId } = makeStore("clean", "", { inputKey: "input.zip" });
  writeFileSync(join(store, "input.zip"), writeZip([{ name: "../a.ts" }]));
  const { exitCode, stderr } = await runImage(store);
  expect(exitCode, stderr).toBe(3);
  expect(readFailure(join(store, "result.json"))).toMatchObject({ jobId, code: "zip_unsafe_path" });
}, 120_000);

// Bun must report its flags on Linux as well. Otherwise the variable would be ignored and the scan would exit with 0.
test("the image uses YANT_DATA_DIR and refuses a relative path", async () => {
  const { store } = makeStore("clean");
  const flags = ["-e", "YANT_DATA_DIR=relative", "-v", `${store}:/store`];
  const { exitCode, stderr } = await container(...flags, "yant-scan", "/store/manifest.json", "--store", "/store");
  expect(exitCode, stderr).toBe(2);
  expect(stderr).toContain("yant-runner: YANT_DATA_DIR must be an absolute path");
}, 120_000);

test("the image does not run as root and holds only what the runner needs", async () => {
  const script =
    "id -u; ls /yant /yant/apps /yant/node_modules/.bun; find /yant -name '*.test.ts' -not -path '*/node_modules/*'";
  const { stdout, exitCode } = await container("--entrypoint", "sh", "yant-scan", "-c", script);
  expect(exitCode).toBe(0);
  expect(stdout.split("\n")[0]).toBe("1000");
  expect(stdout).toContain("zod@");
  for (const unwanted of ["site", "scripts", "astro", "typescript", ".test.ts"]) expect(stdout).not.toContain(unwanted);
}, 120_000);

const DATABASE = "/opt/yant/data/osv-npm";
const inShell = (script: string) => container("--entrypoint", "sh", "yant-scan", "-c", script);

// Without --read-only, or every write would fail whoever owns the files. The same command first runs on a folder of
// the user, which proves that only the owner of the database stops it.
test.each([
  ["overwrite the metadata", "echo x >> osv-npm/data.json"],
  ["overwrite the archive", "echo x >> osv-npm/osv-scalibr/npm/all.zip"],
  ["delete a file", "rm -f osv-npm/data.json"],
  ["create a file", "touch osv-npm/new"],
  ["create a file in the data folder itself", "touch new"],
  ["rename a file", "mv osv-npm/data.json osv-npm/moved"],
  ["rename the data folder itself", 'mv "$PWD" "$PWD-moved"'],
])(
  "the runner cannot %s",
  async (_name, command) => {
    const files = "mkdir -p osv-npm/osv-scalibr/npm && touch osv-npm/data.json osv-npm/osv-scalibr/npm/all.zip";
    const control = `mkdir /tmp/data && cd /tmp/data && ${files} && ${command}`;
    const { exitCode, stdout, stderr } = await inShell(
      `id -u; ${control} && cd /opt/yant/data && echo ready && ${command}`,
    );
    expect(stdout, stderr).toBe("1000\nready\n");
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain("Permission denied");
  },
  120_000,
);

test("the metadata describes the database in the image", async () => {
  const zip = `${DATABASE}/osv-scalibr/npm/all.zip`;
  const { stdout, stderr } = await inShell(`cat ${DATABASE}/data.json && echo && sha256sum < ${zip} && wc -c < ${zip}`);
  const [metadata = "", checksum, bytes] = stdout.split("\n");
  expect(JSON.parse(metadata), stderr).toMatchObject({ sha256: checksum?.slice(0, 64), bytes: Number(bytes) });
}, 120_000);

test("the database is at most 7 days old", async () => {
  const { stdout } = await inShell(`cat ${DATABASE}/data.json`);
  const days = (Date.now() - Date.parse(JSON.parse(stdout).publishedAt)) / 86_400_000;
  expect(days, 'The database is too old. Run "bun run image:scan:fresh".').toBeLessThanOrEqual(7);
}, 120_000);

// The tool reads the whole database, which takes about 8 seconds, and 2 minutes when amd64 is emulated.
test("without network the database in the image knows a real vulnerability", async () => {
  const files = { "package-lock.json": packageLock(3, { lodash: { version: "4.17.15" } }) };
  const { exitCode, stderr, report } = await osvScan({ files });
  expect(exitCode, stderr).toBe(1);
  const [lodash] = packagesByPath(report)["/work/source/package-lock.json"] ?? [];
  expect(lodash?.groups?.flatMap((group) => group.ids)).toContain("GHSA-35jh-r3h4-6jhm");
}, 300_000);

// The test above starts the tool itself. This one shows that the runner finds and reads the installed database.
test("AC-13 / US-2: without network yant-runner knows a real vulnerability and the date of its database", async () => {
  const { store } = makeStore("clean");
  setDependencies(join(store, "input"), { lodash: "4.17.15" });
  const { exitCode, stderr } = await runImage(store);
  expect(exitCode, stderr).toBe(0);
  const result = readResult(join(store, "result.json"));
  const { publishedAt } = JSON.parse((await inShell(`cat ${DATABASE}/data.json`)).stdout);
  expect(osvStage(result)).toMatchObject({ status: "ok", dataPublishedAt: publishedAt });
  expect(result.findings).toMatchObject([{ package: { name: "lodash", version: "4.17.15" } }]);
  expect(result.evidence.map(({ ruleId }) => ruleId)).toContain("GHSA-35jh-r3h4-6jhm");
}, 300_000);
