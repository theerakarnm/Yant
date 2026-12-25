// What the pinned osv-scanner really does, because the adapter depends on it. When one of these fails after an upgrade,
// change the adapter too. Needs an image built with "bun run image:scan". Not part of "bun run check".
import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temp } from "../../apps/cli/test/helpers.ts";
import { buildOsvFixture } from "../../fixtures/osv-db/build.mts";
import {
  NO_REPO_CONFIG,
  NPM_PLUGINS,
  OSV_COMMAND,
  type OsvPackage,
  osvScan,
  packageLock,
  packagesByPath,
  setUpContainers,
} from "./helpers.mts";

setUpContainers();
setDefaultTimeout(120_000);

let invented: string;
function dataFolder(name: string): string {
  const dir = mkdtempSync(join(temp, `${name}-`));
  chmodSync(dir, 0o755); // mkdtemp made it private to the current user.
  return dir;
}
beforeAll(() => {
  invented = dataFolder("invented");
  buildOsvFixture(invented);
});

const LOCK = "package-lock.json";
const NAME = "yant-fixture-cvss";
const vulnerable = packageLock(3, { [NAME]: { version: "1.0.0" } });
const patched = packageLock(3, { [NAME]: { version: "1.2.0" } });
const FOUND = [`${NAME}@1.0.0 GHSA-yant-0001-cvss`];
const PATCHED = [`${NAME}@1.2.0`];
const without = (flags: string[]) => OSV_COMMAND.filter((arg) => !flags.includes(arg));

const ids = ({ groups = [] }: OsvPackage) => groups.flatMap((group) => group.ids);
const label = (entry: OsvPackage) => [`${entry.package.name}@${entry.package.version}`, ...ids(entry)].join(" ");
function labels(report: Parameters<typeof packagesByPath>[0]) {
  return Object.fromEntries(Object.entries(packagesByPath(report)).map(([path, list]) => [path, list.map(label)]));
}

const ignoreAll = "[[PackageOverrides]]\nignore = true\n";
const custom = JSON.stringify({
  results: [{ packages: [{ package: { name: "yant-fixture-malware", version: "1.0.0", ecosystem: "npm" } }] }],
});
const missingConfig = OSV_COMMAND.map((arg) => (arg === "/dev/null" ? "/work/missing.toml" : arg));

type Files = Record<string, string>;
/** The last value is every package in the report by lockfile, or undefined when there is no report. */
type Case = [name: string, args: string[], Files, exitCode: number, packages: Record<string, string[]> | undefined];
test.each<Case>([
  ["0: nothing is vulnerable", OSV_COMMAND, { [LOCK]: patched }, 0, { [LOCK]: PATCHED }],
  ["1: a package is vulnerable", OSV_COMMAND, { [LOCK]: vulnerable }, 1, { [LOCK]: FOUND }],
  ["128: no lockfile", OSV_COMMAND, { "a.txt": "" }, 128, undefined],
  ["128: only bun.lockb, which it cannot read", OSV_COMMAND, { "bun.lockb": "" }, 128, undefined],
  ["128: only a corrupt lockfile", OSV_COMMAND, { [LOCK]: "{" }, 128, undefined],
  ["127: no config file", missingConfig, { [LOCK]: vulnerable }, 127, undefined],
  // The corrupt file is missing from both reports, and only the first exit code tells that something went wrong.
  [
    "127: a corrupt lockfile next to a patched one",
    OSV_COMMAND,
    { [LOCK]: "{", [`b/${LOCK}`]: patched },
    127,
    { [`b/${LOCK}`]: PATCHED },
  ],
  [
    "1: a corrupt lockfile next to a vulnerable one",
    OSV_COMMAND,
    { [LOCK]: "{", [`b/${LOCK}`]: vulnerable },
    1,
    { [`b/${LOCK}`]: FOUND },
  ],
  [".gitignore hides a lockfile", without(["--no-ignore"]), { [LOCK]: vulnerable, ".gitignore": LOCK }, 128, undefined],
  ["--no-ignore finds it", OSV_COMMAND, { [LOCK]: vulnerable, ".gitignore": LOCK }, 1, { [LOCK]: FOUND }],
  [
    "osv-scanner.toml in the root hides a package",
    without(NO_REPO_CONFIG),
    { [LOCK]: vulnerable, "osv-scanner.toml": ignoreAll },
    0,
    {},
  ],
  [
    "osv-scanner.toml in a subfolder hides a package",
    without(NO_REPO_CONFIG),
    { [`b/${LOCK}`]: vulnerable, "b/osv-scanner.toml": ignoreAll },
    0,
    {},
  ],
  [
    "an invalid osv-scanner.toml changes the exit code",
    without(NO_REPO_CONFIG),
    { [LOCK]: vulnerable, "osv-scanner.toml": "[[" },
    130,
    { [LOCK]: FOUND },
  ],
  [
    "--config /dev/null defeats all three",
    OSV_COMMAND,
    {
      ...{ [LOCK]: vulnerable, "osv-scanner.toml": ignoreAll },
      ...{ [`b/${LOCK}`]: vulnerable, "b/osv-scanner.toml": ignoreAll },
      ...{ [`c/${LOCK}`]: vulnerable, "c/osv-scanner.toml": "[[" },
    },
    1,
    { [LOCK]: FOUND, [`b/${LOCK}`]: FOUND, [`c/${LOCK}`]: FOUND },
  ],
  [
    "the default plugins let osv-scanner-custom.json add a package",
    without(NPM_PLUGINS),
    { [LOCK]: patched, "osv-scanner-custom.json": custom },
    1,
    { [LOCK]: PATCHED, "osv-scanner-custom.json": ["yant-fixture-malware@1.0.0 MAL-0000-0005"] },
  ],
  [
    "the default plugins fail on requirements.txt, because there is no PyPI database",
    without(NPM_PLUGINS),
    { [LOCK]: patched, "requirements.txt": "yant-fixture==1.0" },
    127,
    { [LOCK]: PATCHED, "requirements.txt": ["yant-fixture@1.0"] },
  ],
  [
    "the npm plugins ignore both files",
    OSV_COMMAND,
    { [LOCK]: patched, "osv-scanner-custom.json": custom, "requirements.txt": "yant-fixture==1.0" },
    0,
    { [LOCK]: PATCHED },
  ],
  [
    "a comma, a colon, a space and Thai in a path",
    OSV_COMMAND,
    { [`a,b:c d/ก/${LOCK}`]: vulnerable },
    1,
    { [`a,b:c d/ก/${LOCK}`]: FOUND },
  ],
])("%s", async (_name, args, files, exitCode, packages) => {
  const result = await osvScan({ files, args, dataRoot: invented });
  expect(result.exitCode, result.stderr).toBe(exitCode);
  // The tool was started with "./source" and still reports absolute paths.
  const absolute = Object.entries(packages ?? {}).map(([path, list]) => [`/work/source/${path}`, list]);
  expect(result.report && labels(result.report)).toEqual(packages && Object.fromEntries(absolute));
});

// The report looks like a clean scan, so one that comes with exit code 127 must not be read.
test.each(["missing", "broken"])("127: a %s database", async (state) => {
  const dataRoot = dataFolder(state);
  if (state === "broken") {
    mkdirSync(join(dataRoot, "osv-npm/osv-scalibr/npm"), { recursive: true });
    writeFileSync(join(dataRoot, "osv-npm/osv-scalibr/npm/all.zip"), "not a zip");
  }
  const { exitCode, report } = await osvScan({ files: { [LOCK]: vulnerable }, dataRoot });
  expect(exitCode).toBe(127);
  expect(labels(report)).toEqual({ [`/work/source/${LOCK}`]: [`${NAME}@1.0.0`] });
});

test("a withdrawn advisory is not reported", async () => {
  const dataRoot = dataFolder("withdrawn");
  const sources = join(dataRoot, "sources");
  cpSync(join(import.meta.dir, "../../fixtures/osv-db"), sources, { recursive: true });
  const advisory = JSON.parse(readFileSync(join(sources, "GHSA-yant-0001-cvss.json"), "utf8"));
  // The two differ in nothing else, so only the date can be the reason.
  for (const change of [
    { id: "GHSA-yant-0008-active", aliases: [] },
    { id: "GHSA-yant-0009-withdrawn", aliases: [], withdrawn: "2026-01-01T00:00:00Z" },
  ]) {
    writeFileSync(join(sources, `${change.id}.json`), JSON.stringify({ ...advisory, ...change }));
  }
  const copy: typeof import("../../fixtures/osv-db/build.mts") = await import(join(sources, "build.mts"));
  copy.buildOsvFixture(dataRoot);
  const { report } = await osvScan({ files: { [LOCK]: vulnerable }, dataRoot });
  expect(labels(report)).toEqual({
    [`/work/source/${LOCK}`]: [`${NAME}@1.0.0 GHSA-yant-0001-cvss GHSA-yant-0008-active`],
  });
});

test("only JSON has the package, its dependency groups and a CVSS score", async () => {
  const development = packageLock(3, {
    [NAME]: { version: "1.0.0", dev: true },
    "yant-fixture-label": { version: "1.0.0" },
  });
  const scan = { files: { [LOCK]: development }, dataRoot: invented };
  const sarifCommand = OSV_COMMAND.map((arg) => (arg === "json" ? "sarif" : arg));
  const [json, sarif] = await Promise.all([osvScan(scan), osvScan({ ...scan, args: sarifCommand })]);
  expect(packagesByPath(json.report)[`/work/source/${LOCK}`]).toMatchObject([
    {
      package: { name: NAME, version: "1.0.0" },
      dependency_groups: ["dev"],
      groups: [{ ids: ["GHSA-yant-0001-cvss"], max_severity: "9.8" }],
    },
    { package: { name: "yant-fixture-label" }, groups: [{ ids: ["GHSA-yant-0002-label"], max_severity: "" }] },
  ]);
  const [result] = sarif.report.runs[0].results;
  expect(result.message.text).toContain(`${NAME}@1.0.0`);
  expect(result.properties).toBeUndefined();
  expect(Object.keys(result.locations[0].physicalLocation)).toEqual(["artifactLocation"]);
  expect(JSON.stringify(sarif.report)).not.toContain('"dev"');
});

describe("dependency_groups of a development package", () => {
  const DEV = NAME;
  const PROD = "yant-fixture-label";
  const npm = { [DEV]: { version: "1.0.0", dev: true }, [PROD]: { version: "1.0.0" } };
  const pnpm9 = (importers: string) => `lockfileVersion: '9.0'
importers:
${importers}
packages:
  ${DEV}@1.0.0:
    resolution: {integrity: sha512-AA==}
  ${PROD}@1.0.0:
    resolution: {integrity: sha512-AA==}
snapshots:
  ${DEV}@1.0.0: {}
  ${PROD}@1.0.0: {}
`;
  const pnpmUses = (group: string, name: string) => `    ${group}:
      ${name}:
        specifier: 1.0.0
        version: 1.0.0`;

  // Each lockfile gets its own folder, so one scan answers for all of them.
  const cases: [name: string, file: string, content: string, groups: string[] | undefined][] = [
    ["package-lock v1", LOCK, packageLock(1, npm), ["dev"]],
    ["package-lock v2", LOCK, packageLock(2, npm), ["dev"]],
    ["package-lock v3", LOCK, packageLock(3, npm), ["dev"]],
    ["npm-shrinkwrap", "npm-shrinkwrap.json", packageLock(3, npm), ["dev"]],
    [
      "pnpm 6",
      "pnpm-lock.yaml",
      `lockfileVersion: '6.0'
packages:
  /${DEV}@1.0.0:
    resolution: {integrity: sha512-AA==}
    dev: true
  /${PROD}@1.0.0:
    resolution: {integrity: sha512-AA==}
    dev: false
`,
      ["dev"],
    ],
    [
      "pnpm 9",
      "pnpm-lock.yaml",
      pnpm9(`  .:\n${pnpmUses("dependencies", PROD)}\n${pnpmUses("devDependencies", DEV)}`),
      ["dev"],
    ],
    [
      "yarn 1",
      "yarn.lock",
      `# yarn lockfile v1\n\n${DEV}@1.0.0:\n  version "1.0.0"\n\n${PROD}@^1.0.0:\n  version "1.0.0"\n`,
      undefined,
    ],
    [
      "yarn 2 and later",
      "yarn.lock",
      `__metadata:\n  version: 8\n${[DEV, PROD]
        .map(
          (name) => `\n"${name}@npm:^1.0.0":\n  version: 1.0.0\n  resolution: "${name}@npm:1.0.0"\n  linkType: hard\n`,
        )
        .join("")}`,
      undefined,
    ],
    [
      "bun.lock",
      "bun.lock",
      `{
  "lockfileVersion": 1,
  "workspaces": { "": { "dependencies": { "${PROD}": "1.0.0" }, "devDependencies": { "${DEV}": "1.0.0" }, }, },
  "packages": { "${DEV}": ["${DEV}@1.0.0", "", {}, ""], "${PROD}": ["${PROD}@1.0.0", "", {}, ""], },
}`,
      undefined,
    ],
    [
      "npm, also used in production",
      LOCK,
      packageLock(3, { ...npm, [`a/node_modules/${DEV}`]: { version: "1.0.0" } }),
      undefined,
    ],
    [
      "pnpm, also used in production",
      "pnpm-lock.yaml",
      pnpm9(
        `  .:\n${pnpmUses("dependencies", PROD)}\n${pnpmUses("devDependencies", DEV)}\n  b:\n${pnpmUses("dependencies", DEV)}`,
      ),
      undefined,
    ],
    [
      "npm devOptional",
      LOCK,
      packageLock(3, { ...npm, [DEV]: { version: "1.0.0", devOptional: true } }),
      ["dev", "optional"],
    ],
  ];

  let found: Record<string, OsvPackage[]>;
  beforeAll(async () => {
    const files = Object.fromEntries(cases.map(([, file, content], index) => [`${index}/${file}`, content]));
    found = packagesByPath((await osvScan({ files, dataRoot: invented })).report);
  });
  test.each(cases.map(([name, file, , groups], index) => [name, `/work/source/${index}/${file}`, groups] as const))(
    "%s",
    (_name, path, groups) => {
      // Both packages are found in every format, and only the one for development can have a group.
      expect(found[path]?.map((entry) => [label(entry), entry.dependency_groups])).toEqual([
        [`${DEV}@1.0.0 GHSA-yant-0001-cvss`, groups],
        [`${PROD}@1.0.0 GHSA-yant-0002-label`, undefined],
      ]);
    },
  );
});
