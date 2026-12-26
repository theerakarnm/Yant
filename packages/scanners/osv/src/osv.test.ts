// The pinned osv-scanner against the invented database, through the real pipeline of core.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type CommandOutcome, type CommandSpec, runAudit } from "@yant/core";
import { buildOsvFixture, OSV_FIXTURE_PUBLISHED_AT } from "../../../../fixtures/osv-db/build.mts";
import { OSV_SCANNER_VERSION, osv } from "./index.ts";

/** Locally these tests may be skipped. In CI they run without the tool and fail, so a broken setup cannot pass. */
const skipOsv = Bun.which("osv-scanner") === null && !process.env.CI;
if (skipOsv) console.warn("SKIPPED: osv-scanner is not on PATH, so the tests with the real tool did not run.");
setDefaultTimeout(30_000); // Starting the tool can take seconds on a busy machine.

// The tool reports real paths, and on macOS the temp folder is behind a link.
const temp = realpathSync(mkdtempSync(join(tmpdir(), "yant-osv-test-")));
const dataRoot = join(temp, "data");
beforeAll(() => buildOsvFixture(dataRoot));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

test("the image pins the same osv-scanner version as the adapter", () => {
  const dockerfile = readFileSync(join(import.meta.dir, "../../../../images/scan/Dockerfile"), "utf8");
  expect(dockerfile).toContain(`/osv-scanner/releases/download/v${OSV_SCANNER_VERSION}/osv-scanner_linux_amd64 `);
});

describe("the command", () => {
  const context = { sourceDir: "source", sourceRoot: "/work/source", reportPath: "/reports/a.json", dataDir: "/data" };

  test("works offline, reads no config of the repo and names every npm lockfile format", () => {
    const { argv, env, reportPath } = osv.command(context);
    const flags = [
      ["--offline", "--no-ignore", "--config", "/dev/null", "--recursive", "--all-packages"],
      ["--x-no-default-plugins", "--x-plugins"],
      ["javascript/packagelockjson,javascript/pnpmlock,javascript/yarnlock,javascript/bunlock"],
      ["--format", "json", "--output-file", "/reports/a.json"],
    ].flat();
    expect(argv).toEqual(["osv-scanner", "scan", "source", ...flags, "./source"]);
    expect(env).toEqual({ OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: "/data" });
    expect(reportPath).toBe("/reports/a.json");
  });

  test("is not built without the database", () => {
    const { dataDir: _dataDir, ...withoutData } = context;
    expect(() => osv.command(withoutData)).toThrow("database");
  });

  test("gives a meaning to the known exit codes only", () => {
    expect(osv.command(context).exitCodes).toEqual({
      0: { read: true },
      1: { read: true },
      127: {
        read: false,
        retry: false,
        note: "The scanner could not read a lockfile or its database, or could not check a git package.",
      },
      128: {
        read: false,
        retry: false,
        note: "The scanner found no lockfile it can read, so no dependency was checked.",
      },
    });
  });
});

type Files = Record<string, string>;
interface Folder {
  toolDir: string;
  sourceRoot: string;
  reportDir: string;
}

/** Lays out what the sandbox would: the copy in "source" and an empty folder for reports beside it. */
function writeCopy(files: Files): Folder {
  const toolDir = mkdtempSync(join(temp, "work-"));
  const folder = { toolDir, sourceRoot: join(toolDir, "source"), reportDir: join(toolDir, "reports") };
  mkdirSync(folder.reportDir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder.sourceRoot, path)), { recursive: true });
    writeFileSync(join(folder.sourceRoot, path), content);
  }
  return folder;
}

function runTool({ argv, env, reportPath, timeoutMs }: CommandSpec, { toolDir }: Folder): Promise<CommandOutcome> {
  const home = mkdtempSync(join(temp, "home-"));
  const [command, ...args] = argv;
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: toolDir,
      env: { PATH: process.env.PATH, HOME: home, TMPDIR: home, LANG: "C.UTF-8", ...env },
      stdio: "ignore",
      timeout: timeoutMs,
    });
    child.on("error", () => resolve({ status: "not-found" }));
    child.on("close", (exitCode) => {
      const report = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : undefined;
      resolve({ status: "exited", exitCode: exitCode ?? -1, stdout: "", stderr: "", report });
    });
  });
}

/** Everything in a result is the same for the same findings, because the ids and the clock are fixed. */
async function audit(files: Files) {
  const folder = writeCopy(files);
  const exitCodes: number[] = [];
  const reports: (string | undefined)[] = [];
  let id = 0;
  const result = await runAudit({ jobId: "3f0c9c1e-6d1f-4c53-9a39-0f6d6f1f2a10", tier: "basic" }, [osv], {
    workspace: {
      ...folder,
      sourceDir: "source",
      contentHash: "0".repeat(64),
      files: Object.keys(files),
      omittedFiles: [],
      totalBytes: 1,
      readText: async (path) => readFileSync(join(folder.sourceRoot, path), "utf8"),
    },
    runCommand: async (spec) => {
      const outcome = await runTool(spec, folder);
      if (outcome.status === "exited") {
        exitCodes.push(outcome.exitCode);
        reports.push(outcome.report);
      }
      return outcome;
    },
    scannerData: async (dataId) => ({ dir: join(dataRoot, dataId), publishedAt: OSV_FIXTURE_PUBLISHED_AT }),
    now: () => 0,
    newId: () => `id-${++id}`,
    log: () => {},
  });
  const [stage] = result.stages;
  return { ...result, stage, exitCodes, reports };
}

/** The tool without some of our flags, to show that a hostile file has an effect that those flags remove. */
async function runWithout(flags: string[], files: Files) {
  const folder = writeCopy(files);
  const reportPath = join(folder.reportDir, "control.json");
  const context = {
    sourceDir: "source",
    sourceRoot: folder.sourceRoot,
    reportPath,
    dataDir: join(dataRoot, "osv-npm"),
  };
  const spec = osv.command(context);
  const [command, ...args] = spec.argv;
  const outcome = await runTool({ ...spec, argv: [command, ...args.filter((arg) => !flags.includes(arg))] }, folder);
  if (outcome.status !== "exited") throw new Error(outcome.status);
  return { exitCode: outcome.exitCode, vulnerable: outcome.report && vulnerableIn(outcome.report) };
}

interface RawReport {
  results: {
    source: { path: string };
    packages: { package: { name: string; version: string; ecosystem: string }; groups?: unknown[] }[];
  }[];
}
/** What the tool itself wrote, before the adapter reads it. */
const parseRaw = (report = "") => JSON.parse(report) as RawReport;

function vulnerableIn(report: string | undefined): string[] {
  return parseRaw(report)
    .results.flatMap(({ packages }) => packages)
    .filter(({ groups }) => groups !== undefined)
    .map((entry) => entry.package.name)
    .sort();
}

type Packages = Record<string, { version: string; dev?: boolean; devOptional?: boolean }>;
const packageLock = (packages: Packages) =>
  JSON.stringify({
    lockfileVersion: 3,
    packages: Object.fromEntries(Object.entries(packages).map(([name, entry]) => [`node_modules/${name}`, entry])),
  });
const manifest = (patch: Record<string, unknown> = {}) =>
  JSON.stringify({ dependencies: { "yant-fixture-cvss": "1.0.0" }, ...patch });

const CRITICAL = "yant-fixture-cvss";
const vulnerable = packageLock({ [CRITICAL]: { version: "1.0.0" } });
const patched = packageLock({ [CRITICAL]: { version: "1.2.0" } });
const CORRUPT = "{";
/** What npm writes for a project without dependencies. */
const NO_PACKAGES = JSON.stringify({ lockfileVersion: 3, packages: { "": { name: "yant-fixture-app" } } });

describe.skipIf(skipOsv)("the real tool", () => {
  test("is the pinned version", () => {
    const { stdout } = spawnSync("osv-scanner", ["--version"], { encoding: "utf8" });
    expect(stdout).toStartWith(`osv-scanner version: ${OSV_SCANNER_VERSION}\n`);
  });

  test("a vulnerable package is one finding with everything the report says about it", async () => {
    const lockfile = packageLock({ "yant-fixture-double": { version: "1.0.0" }, [CRITICAL]: { version: "1.2.0" } });
    const { stage, findings, evidence, score } = await audit({ "package-lock.json": lockfile });
    expect(stage).toEqual({
      stage: "B2.osv",
      status: "ok",
      toolVersion: "2.8.1",
      durationMs: 0,
      costUsd: 0,
      dataPublishedAt: OSV_FIXTURE_PUBLISHED_AT,
    });
    expect(findings).toMatchObject([
      {
        severity: "high",
        confidence: "high",
        titleTh: "แพ็กเกจ yant-fixture-double@1.0.0 มีช่องโหว่ที่รู้จัก 2 รายการ",
        location: { path: "package-lock.json" },
        package: {
          ecosystem: "npm",
          name: "yant-fixture-double",
          version: "1.0.0",
          fixedVersion: "1.3.0",
          developmentOnly: false,
        },
      },
    ]);
    expect(evidence.map(({ ruleId }) => ruleId)).toEqual(["GHSA-yant-0007-double", "GHSA-yant-0006-double"]);
    expect(score).toMatchObject({ complete: true, light: "amber" });
  });

  test("a name or version that a result cannot hold is left out and reported", async () => {
    const lockfile = packageLock({
      [CRITICAL]: { version: "1.0.0" },
      "yant-fixture-label": { version: "1.0.0+\u001b[31m" },
    });
    const { stage, findings } = await audit({ "package-lock.json": lockfile });
    expect(findings.map((finding) => finding.package?.name)).toEqual([CRITICAL]);
    expect(stage).toMatchObject({
      status: "failed",
      coverageNote: "Dependencies were not fully checked: 1 package(s) with an invalid name or version were left out.",
    });
  });

  // The adapter drops such text because the tool does not. Two of the packages are in no advisory, so this does not
  // depend on one.
  test("control characters in a name and in a version reach the report", async () => {
    const lockfile = packageLock({
      "yant-\u001b[31m\u0085": { version: "1.0.0" },
      "yant-fixture-label": { version: "1.0.0+\u001b[31m\u0085" },
      "yant-fixture-safe": { version: "1.0.0+\u001b[31m\u0085" },
    });
    const { reports } = await audit({ "package-lock.json": lockfile });
    const packages = parseRaw(reports[0]).results.flatMap((result) => result.packages);
    expect(packages.map((entry) => `${entry.package.name}@${entry.package.version}`).sort()).toEqual([
      "yant-\u001b[31m\u0085@1.0.0",
      "yant-fixture-label@1.0.0+\u001b[31m\u0085",
      "yant-fixture-safe@1.0.0+\u001b[31m\u0085",
    ]);
    expect(vulnerableIn(reports[0])).toEqual(["yant-fixture-label"]);
  });
});

describe.skipIf(skipOsv)("packages for development only", () => {
  test("a critical advisory is medium and leaves the light green", async () => {
    const lockfile = packageLock({ [CRITICAL]: { version: "1.0.0", dev: true } });
    const { stage, findings, score } = await audit({ "package-lock.json": lockfile });
    expect(stage?.status).toBe("ok");
    expect(findings).toMatchObject([
      {
        severity: "medium",
        titleTh: "แพ็กเกจ yant-fixture-cvss@1.0.0 มีช่องโหว่ที่รู้จัก 1 รายการ (ใช้เฉพาะตอนพัฒนา)",
        package: { developmentOnly: true },
      },
    ]);
    expect(score.light).toBe("green");
  });

  test("malware stays critical and makes the light red", async () => {
    const lockfile = packageLock({ "yant-fixture-malware": { version: "1.0.0", dev: true } });
    const { findings, score } = await audit({ "package-lock.json": lockfile });
    expect(findings).toMatchObject([
      {
        severity: "critical",
        titleTh: "แพ็กเกจ yant-fixture-malware@1.0.0 ถูกระบุว่าเป็นมัลแวร์ (ใช้เฉพาะตอนพัฒนา)",
        package: { developmentOnly: true },
      },
    ]);
    expect(score.light).toBe("red");
  });

  test.each<[string, string, string]>([
    [
      "package-lock.json with devOptional",
      "package-lock.json",
      packageLock({ [CRITICAL]: { version: "1.0.0", devOptional: true } }),
    ],
    ["yarn.lock", "yarn.lock", `# yarn lockfile v1\n\n${CRITICAL}@1.0.0:\n  version "1.0.0"\n`],
    [
      "bun.lock",
      "bun.lock",
      JSON.stringify({
        lockfileVersion: 1,
        workspaces: { "": { devDependencies: { [CRITICAL]: "1.0.0" } } },
        packages: { [CRITICAL]: [`${CRITICAL}@1.0.0`, "", {}, ""] },
      }),
    ],
    [
      "pnpm-lock.yaml 6",
      "pnpm-lock.yaml",
      `lockfileVersion: '6.0'\npackages:\n  /${CRITICAL}@1.0.0:\n    resolution: {integrity: sha512-AA==}\n    dev: true\n`,
    ],
    [
      "pnpm-lock.yaml 9",
      "pnpm-lock.yaml",
      `lockfileVersion: '9.0'
importers:
  .:
    devDependencies:
      ${CRITICAL}:
        specifier: 1.0.0
        version: 1.0.0
packages:
  ${CRITICAL}@1.0.0:
    resolution: {integrity: sha512-AA==}
snapshots:
  ${CRITICAL}@1.0.0: {}
`,
    ],
  ])("%s counts as production", async (_name, file, content) => {
    const { stage, findings, score } = await audit({ [file]: content });
    expect(stage?.status).toBe("ok");
    expect(findings).toMatchObject([
      {
        severity: "critical",
        titleTh: "แพ็กเกจ yant-fixture-cvss@1.0.0 มีช่องโหว่ที่รู้จัก 1 รายการ",
        location: { path: file },
        package: { developmentOnly: false },
      },
    ]);
    expect(score.light).toBe("red");
  });
});

describe.skipIf(skipOsv)("dependencies nobody checked", () => {
  test("members of a workspace are covered by the lockfile in its root", async () => {
    const { stage, score } = await audit({
      "package.json": manifest({ workspaces: ["packages/*"] }),
      "package-lock.json": patched,
      "packages/a/package.json": manifest(),
      "packages/b/package.json": manifest(),
    });
    expect(stage).toMatchObject({ status: "ok" });
    expect(score).toMatchObject({ complete: true, light: "green" });
  });

  test("a nested app outside a workspace and without a lockfile is a gap", async () => {
    const { stage, score } = await audit({
      "package.json": manifest(),
      "package-lock.json": patched,
      "app/package.json": manifest(),
    });
    expect(stage).toMatchObject({
      status: "failed",
      coverageNote: "Dependencies were not fully checked: 1 file(s) without a readable lockfile: app/package.json.",
    });
    expect(score).toMatchObject({ complete: false, light: null });
  });

  // The tool exits as after a complete scan, so only the missing path tells. Both orders, because it
  // must not matter which file it reads first.
  test.each([
    ["a", "b"],
    ["b", "a"],
  ])("a corrupt lockfile in %s is a gap, and the findings of the one in %s stay", async (bad, good) => {
    const files = { [`${bad}/package-lock.json`]: CORRUPT, [`${good}/package-lock.json`]: vulnerable };
    const { stage, findings, exitCodes, score } = await audit(files);
    expect(exitCodes).toEqual([1]);
    expect(stage).toMatchObject({
      status: "failed",
      coverageNote: `Dependencies were not fully checked: 1 file(s) without a readable lockfile: ${bad}/package-lock.json.`,
    });
    expect(findings.map(({ location }) => location)).toEqual([{ path: `${good}/package-lock.json` }]);
    expect(score).toMatchObject({ complete: false, light: "red" });
  });

  // The report leaves it out even with --all-packages, so it looks like one the tool could not read.
  test.each<[string, Files, string | undefined]>([
    ["without a manifest is a gap", {}, "1 file(s) without a readable lockfile: a/package-lock.json."],
    [
      "beside a manifest with dependencies is a gap",
      { "a/package.json": manifest() },
      "2 file(s) without a readable lockfile: a/package-lock.json, a/package.json.",
    ],
    ["beside a manifest that declares nothing is no gap", { "a/package.json": "{}" }, undefined],
  ])("a lockfile without packages %s", async (_name, beside, gap) => {
    const files = { "a/package-lock.json": NO_PACKAGES, "b/package-lock.json": patched, ...beside };
    const { stage, exitCodes, reports, score } = await audit(files);
    expect(exitCodes).toEqual([0]);
    expect(parseRaw(reports[0]).results).toMatchObject([
      { source: { path: expect.stringMatching(/\/source\/b\/package-lock\.json$/) } },
    ]);
    expect(stage?.status).toBe(gap === undefined ? "ok" : "failed");
    expect(stage?.coverageNote).toBe(gap && `Dependencies were not fully checked: ${gap}`);
    expect(score).toMatchObject({ complete: gap === undefined, light: gap === undefined ? "green" : null });
  });

  test.each<[string, Files, number, string]>([
    [
      "only a lockfile without packages",
      { "package-lock.json": NO_PACKAGES },
      128,
      "The scanner found no lockfile it can read, so no dependency was checked.",
    ],
    [
      "only a corrupt lockfile",
      { "package-lock.json": CORRUPT },
      128,
      "The scanner found no lockfile it can read, so no dependency was checked.",
    ],
    [
      "a corrupt lockfile next to one without findings",
      { "a/package-lock.json": CORRUPT, "b/package-lock.json": patched },
      127,
      "The scanner could not read a lockfile or its database, or could not check a git package.",
    ],
  ])("%s fails the stage without a second try", async (_name, files, exitCode, coverageNote) => {
    const { stage, exitCodes } = await audit(files);
    expect(exitCodes).toEqual([exitCode]);
    expect(stage).toMatchObject({ status: "failed", coverageNote });
  });
});

const COMMIT = "a".repeat(40);
const GIT_URL = `git+ssh://git@github.com/example/gitdep.git#${COMMIT}`;
const TARBALL = `https://codeload.github.com/example/gitdep/tar.gz/${COMMIT}`;

/** A lockfile with a git package, and next to it one version of a registry package or nothing. */
type GitLockfile = (version?: string) => string;
const npm3WithGit =
  (gitPackage: Record<string, string>): GitLockfile =>
  (version) =>
    JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "yant-fixture-app" },
        ...(version && { [`node_modules/${CRITICAL}`]: { version } }),
        "node_modules/gitdep": { ...gitPackage, resolved: GIT_URL },
      },
    });
const npm1WithGit: GitLockfile = (version) =>
  JSON.stringify({
    lockfileVersion: 1,
    dependencies: {
      ...(version && { [CRITICAL]: { version } }),
      gitdep: { version: GIT_URL, from: "github:example/gitdep" },
    },
  });
const pnpmWithGit: GitLockfile = (version) => `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      gitdep: {specifier: 'github:example/gitdep', version: '${TARBALL}'}
packages:
  gitdep@${TARBALL}:
    resolution: {tarball: '${TARBALL}'}
    version: 2.0.0
${version ? `  ${CRITICAL}@${version}:\n    resolution: {integrity: sha512-AA==}\n` : ""}`;
const yarnWithGit: GitLockfile = (version) => `# yarn lockfile v1

"gitdep@github:example/gitdep":
  version "2.0.0"
  resolved "${GIT_URL}"
${version ? `\n${CRITICAL}@${version}:\n  version "${version}"\n` : ""}`;
const berryEntry = (key: string, version: string, resolution: string) =>
  `"${key}":\n  version: ${version}\n  resolution: "${resolution}"\n  languageName: node\n  linkType: hard\n\n`;
const berryWithGit: GitLockfile = (version) =>
  [
    "__metadata:\n  version: 8\n\n",
    berryEntry(
      "gitdep@github:example/gitdep",
      "2.0.0",
      `gitdep@https://github.com/example/gitdep.git#commit=${COMMIT}`,
    ),
    version ? berryEntry(`${CRITICAL}@npm:${version}`, version, `${CRITICAL}@npm:${version}`) : "",
  ].join("");
const bunWithGit: GitLockfile = (version) =>
  JSON.stringify({
    lockfileVersion: 1,
    workspaces: { "": { name: "yant-fixture-app" } },
    packages: {
      ...(version && { [CRITICAL]: [`${CRITICAL}@${version}`, "", {}, ""] }),
      gitdep: [`gitdep@github:example/gitdep#${COMMIT.slice(0, 7)}`, {}, "example-gitdep"],
    },
  });

// The tool needs its git database only for a package with a version and a full commit, and fails without it.
describe.skipIf(skipOsv).each<[string, string, GitLockfile, 0 | 127]>([
  ["package-lock.json 3", "package-lock.json", npm3WithGit({ version: "2.0.0" }), 127],
  ["package-lock.json 3 without its version", "package-lock.json", npm3WithGit({}), 0],
  ["package-lock.json 1", "package-lock.json", npm1WithGit, 0],
  ["pnpm-lock.yaml", "pnpm-lock.yaml", pnpmWithGit, 127],
  ["yarn.lock classic", "yarn.lock", yarnWithGit, 127],
  ["yarn.lock berry", "yarn.lock", berryWithGit, 127],
  ["bun.lock", "bun.lock", bunWithGit, 0],
])("TEST-20 / AC-20: a git package in %s", (_name, file, lockfile, exitCodeWithoutFindings) => {
  const GIT_NOTE = "Dependencies were not fully checked: 1 git package(s) cannot be checked offline.";
  const noteWithoutFindings =
    exitCodeWithoutFindings === 0
      ? GIT_NOTE
      : "The scanner could not read a lockfile or its database, or could not check a git package.";
  const ecosystemsIn = (report: string | undefined) =>
    parseRaw(report)
      .results.flatMap(({ packages }) => packages)
      .map((entry) => entry.package.ecosystem)
      .sort();

  test.each<[string, string | undefined, string[]]>([
    ["next to safe packages only", "1.2.0", ["GIT", "npm"]],
    ["alone", undefined, ["GIT"]],
  ])("%s fails the stage without a second try", async (_case, version, ecosystems) => {
    const { stage, findings, exitCodes, reports, score } = await audit({ [file]: lockfile(version) });
    expect(exitCodes).toEqual([exitCodeWithoutFindings]);
    // Shows that the git package is what the tool could not check.
    expect(ecosystemsIn(reports[0])).toEqual(ecosystems);
    expect(stage).toMatchObject({ status: "failed", coverageNote: noteWithoutFindings });
    expect(findings).toEqual([]);
    expect(score).toMatchObject({ complete: false, light: null });
  });

  test("next to a vulnerable package fails the stage, keeps the finding and gets no second try", async () => {
    const { stage, findings, exitCodes, score } = await audit({ [file]: lockfile("1.0.0") });
    expect(exitCodes).toEqual([1]);
    expect(stage).toMatchObject({ status: "failed", coverageNote: GIT_NOTE });
    expect(findings).toMatchObject([{ severity: "critical", package: { name: CRITICAL }, location: { path: file } }]);
    expect(score).toMatchObject({ complete: false, light: "red" });
  });
});

describe.skipIf(skipOsv)("TEST-21 / AC-21: packages without a version in package-lock.json", () => {
  const NOTE = "Dependencies were not fully checked: 1 registry package(s) without a version cannot be checked.";
  const REGISTRY = {
    "node_modules/no-version": { resolved: "https://registry.npmjs.org/no-version/-/no-version.tgz" },
  };
  const LOCAL = {
    "packages/a": { name: "member-a" },
    "node_modules/member-a": { resolved: "packages/a", link: true },
    "packages/b": { name: "@yant-fixture/member-b", dependencies: { "member-a": "*" } },
    "node_modules/@yant-fixture/member-b": { resolved: "packages/b", link: true },
    "../linked": { name: "file-link" },
    "node_modules/file-link": { resolved: "../linked", link: true },
    "node_modules/file-tarball": { resolved: "file:vendor/file-tarball.tgz" },
  };
  const LOCAL_NAMES = ["@yant-fixture/member-b", "file-link", "file-tarball", "member-a"];
  const lockOf = (packages: Record<string, unknown>) =>
    JSON.stringify({
      lockfileVersion: 3,
      packages: { "": { name: "yant-fixture-app", workspaces: ["packages/*"] }, ...packages },
    });
  const monorepo = (packages: Record<string, unknown>): Files => ({
    "package.json": manifest({ workspaces: ["packages/*"] }),
    "package-lock.json": lockOf(packages),
    "packages/a/package.json": JSON.stringify({ name: "member-a" }),
    "packages/b/package.json": JSON.stringify({
      name: "@yant-fixture/member-b",
      dependencies: { "member-a": "*" },
    }),
  });
  const versionless = (report: string | undefined) =>
    parseRaw(report)
      .results.flatMap(({ packages }) => packages)
      .filter((entry) => entry.package.version === "")
      .map((entry) => entry.package.name)
      .sort();

  test.each<[string, string]>([
    ["3", lockOf(REGISTRY)],
    ["1", JSON.stringify({ lockfileVersion: 1, dependencies: { "no-version": {} } })],
  ])("a registry package in lockfileVersion %s fails the stage", async (_name, lockfile) => {
    const { stage, exitCodes, score } = await audit({ "package-lock.json": lockfile });
    expect(exitCodes).toEqual([0]);
    expect(stage).toMatchObject({ status: "failed", coverageNote: NOTE });
    expect(score).toMatchObject({ complete: false, light: null });
  });

  test("a registry package next to a vulnerable one keeps the finding", async () => {
    const lockfile = lockOf({ ...REGISTRY, [`node_modules/${CRITICAL}`]: { version: "1.0.0" } });
    const { stage, findings, exitCodes } = await audit({ "package-lock.json": lockfile });
    expect(exitCodes).toEqual([1]);
    expect(stage).toMatchObject({ status: "failed", coverageNote: NOTE });
    expect(findings).toMatchObject([{ package: { name: CRITICAL } }]);
  });

  test("workspace members and file: packages next to a registry package are not counted", async () => {
    const { stage, reports } = await audit(monorepo({ ...LOCAL, ...REGISTRY }));
    // Without this half the test could pass because the tool left them out of the report.
    expect(versionless(reports[0])).toEqual([...LOCAL_NAMES, "no-version"].sort());
    expect(stage).toMatchObject({ status: "failed", coverageNote: NOTE });
  });

  test("a monorepo with nothing but workspace members and file: packages stays ok", async () => {
    const { stage, reports, score } = await audit(monorepo(LOCAL));
    expect(versionless(reports[0])).toEqual(LOCAL_NAMES);
    expect(stage?.status).toBe("ok");
    expect(stage?.coverageNote).toBeUndefined();
    expect(score).toMatchObject({ complete: true, light: "green" });
  });

  test("a name cannot pass for the source of the package", async () => {
    const lockfile = lockOf({
      "node_modules/a?source=LOCAL": REGISTRY["node_modules/no-version"],
      "node_modules/b?source=PUBLIC_REGISTRY": { resolved: "file:vendor/b.tgz" },
      "node_modules/c#?source=PUBLIC_REGISTRY&source=PUBLIC_REGISTRY": { resolved: "file:vendor/c.tgz" },
    });
    const { stage, reports } = await audit({ "package-lock.json": lockfile });
    expect(versionless(reports[0])).toHaveLength(3);
    expect(stage).toMatchObject({ status: "failed", coverageNote: NOTE });
  });
});

const MALWARE = "yant-fixture-malware";
const REPO_FILES: Files = {
  "package.json": manifest({ workspaces: ["packages/*"] }),
  "packages/mal/package.json": JSON.stringify({ name: MALWARE, version: "1.0.0" }),
};
const bunLock = (...resolutions: string[]) =>
  JSON.stringify({
    lockfileVersion: 1,
    workspaces: { "": { name: "yant-fixture-app" }, "packages/mal": { name: MALWARE, version: "1.0.0" } },
    packages: Object.fromEntries(
      resolutions.map((resolution) => [resolution.slice(0, resolution.indexOf("@")), [resolution]]),
    ),
  });
const berryLock = (...entries: string[]) => ["__metadata:\n  version: 10\n  cacheKey: 10c0\n\n", ...entries].join("");
const BERRY_MEMBERS = `"yant-fixture-app@workspace:.":
  version: 0.0.0-use.local
  resolution: "yant-fixture-app@workspace:."
  dependencies:
    ${MALWARE}: "workspace:*"
  languageName: unknown
  linkType: soft

"${MALWARE}@workspace:*, ${MALWARE}@workspace:packages/mal":
  version: 0.0.0-use.local
  resolution: "${MALWARE}@workspace:packages/mal"
  languageName: unknown
  linkType: soft

`;

// The tool compares the name of a member with its database, although nothing is installed from the registry.
describe.skipIf(skipOsv)("TEST-22 / AC-22: a workspace member named like a malware package", () => {
  test.each<[string, string]>([
    ["bun.lock", bunLock(`${MALWARE}@workspace:packages/mal`)],
    ["yarn.lock", berryLock(BERRY_MEMBERS)],
  ])("alone in %s is no finding and no gap", async (file, lockfile) => {
    const { stage, findings, reports, score } = await audit({ ...REPO_FILES, [file]: lockfile });
    // Without this the test could pass because the tool did not match the member.
    expect(vulnerableIn(reports[0])).toEqual([MALWARE]);
    expect(findings).toEqual([]);
    expect(stage?.status).toBe("ok");
    expect(stage?.coverageNote).toBeUndefined();
    expect(score).toMatchObject({ complete: true, light: "green" });
  });

  test.each<[string, string]>([
    ["bun.lock", bunLock(`${MALWARE}@workspace:packages/mal`, `${CRITICAL}@1.0.0`)],
    ["yarn.lock", berryLock(BERRY_MEMBERS, berryEntry(`${CRITICAL}@npm:1.0.0`, "1.0.0", `${CRITICAL}@npm:1.0.0`))],
  ])("next to a vulnerable registry package in %s leaves only that finding", async (file, lockfile) => {
    const { stage, findings, reports } = await audit({ ...REPO_FILES, [file]: lockfile });
    expect(vulnerableIn(reports[0])).toEqual([CRITICAL, MALWARE]);
    expect(findings.map((finding) => finding.package?.name)).toEqual([CRITICAL]);
    expect(stage?.status).toBe("ok");
    expect(stage?.coverageNote).toBeUndefined();
  });

  // The tool reports no version for "workspace:" in a yarn.lock, so report.test.ts has that case.
  test.each<[string, string, string]>([
    ["workspace:packages/mal", "package-lock.json", packageLock({ [MALWARE]: { version: "workspace:packages/mal" } })],
    ["0.0.0-use.local", "package-lock.json", packageLock({ [MALWARE]: { version: "0.0.0-use.local" } })],
    ["0.0.0-use.local", "bun.lock", bunLock(`${MALWARE}@0.0.0-use.local`)],
  ])("the version %s in %s keeps the finding", async (version, file, lockfile) => {
    const { stage, findings } = await audit({ [file]: lockfile });
    expect(stage?.status).toBe("ok");
    expect(findings).toMatchObject([{ severity: "critical", package: { name: MALWARE, version } }]);
  });
});

describe.skipIf(skipOsv)("a repo cannot change its own scan", () => {
  const ignoreAll = "[[PackageOverrides]]\nignore = true\n";
  const injected = JSON.stringify({
    results: [{ packages: [{ package: { name: "yant-fixture-malware", version: "1.0.0", ecosystem: "npm" } }] }],
  });
  const CONFIG = ["--config", "/dev/null"];
  const PLUGINS = osv
    .command({ sourceDir: "source", sourceRoot: "/", reportPath: "", dataDir: "/" })
    .argv.filter((arg) => arg.startsWith("--x-") || arg.startsWith("javascript/"));

  test.each<[string, string, Files, string[], { exitCode: number; vulnerable: string[] | undefined }]>([
    [
      "an osv-scanner.toml in the root that ignores everything",
      "package-lock.json",
      { "osv-scanner.toml": ignoreAll },
      CONFIG,
      { exitCode: 0, vulnerable: [] },
    ],
    [
      "an osv-scanner.toml in a subfolder that ignores everything",
      "a/package-lock.json",
      { "a/osv-scanner.toml": ignoreAll },
      CONFIG,
      { exitCode: 0, vulnerable: [] },
    ],
    [
      "an invalid osv-scanner.toml",
      "package-lock.json",
      { "osv-scanner.toml": "[[" },
      CONFIG,
      { exitCode: 130, vulnerable: [CRITICAL] },
    ],
    [
      "a .gitignore that hides the lockfile",
      "package-lock.json",
      { ".gitignore": "package-lock.json" },
      ["--no-ignore"],
      { exitCode: 128, vulnerable: undefined },
    ],
    [
      "an osv-scanner-custom.json that adds a package",
      "package-lock.json",
      { "osv-scanner-custom.json": injected },
      PLUGINS,
      { exitCode: 1, vulnerable: [CRITICAL, "yant-fixture-malware"] },
    ],
  ])("%s", async (_name, lockfile, hostile, flags, effect) => {
    const files = { [lockfile]: vulnerable };
    const [control, plain, attacked] = await Promise.all([
      runWithout(flags, { ...files, ...hostile }),
      audit(files),
      audit({ ...files, ...hostile }),
    ]);
    // Without this half the test could pass because the file never had an effect.
    expect(control).toEqual(effect);
    expect(plain.findings).toHaveLength(1);
    expect(attacked.stage).toMatchObject({ status: "ok" });
    expect(attacked.findings).toEqual(plain.findings);
  });

  test.each(["a,b", "a:b", "a b", "โฟลเดอร์ ก", "a%20b", "a#b?c"])("a folder called %p", async (folder) => {
    const path = `${folder}/package-lock.json`;
    const { stage, findings } = await audit({ [path]: vulnerable });
    expect(stage).toMatchObject({ status: "ok" });
    expect(findings).toMatchObject([{ severity: "critical", location: { path } }]);
  });
});
