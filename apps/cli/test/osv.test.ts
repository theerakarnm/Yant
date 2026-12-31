// osv-scanner through the real CLI, against the invented database in fixtures/osv-db.
import { describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AuditResultV1 } from "@yant/contracts";
import { OSV_SCANNER_VERSION } from "@yant/scanner-osv";
import { OSV_FIXTURE_PUBLISHED_AT } from "../../../fixtures/osv-db/build.mts";
import {
  comparable,
  dataRoot,
  fakeGithubToken,
  osvStage,
  packageLock,
  pathWithoutOsv,
  sampleRepo,
  scan,
  setDependencies,
  setUpScans,
  skipGitleaks,
  skipOsv,
  snapshot,
  temp,
} from "./helpers.ts";

setUpScans();

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const ADVISORIES = join(REPO_ROOT, "fixtures/osv-db");
const CRITICAL = "yant-fixture-cvss";
const VULNERABLE = { [CRITICAL]: "1.0.0" };
const PATCHED = { [CRITICAL]: "1.2.0" };
const VULNERABLE_LOCK = packageLock(3, { [CRITICAL]: { version: "1.0.0" } });
const PATCHED_LOCK = packageLock(3, { [CRITICAL]: { version: "1.2.0" } });

const NO_LOCKFILE = "The scanner found no lockfile it can read, so no dependency was checked.";
const UNREADABLE = "The scanner could not read a lockfile or its database, or could not check a git package.";
const NO_DATA = "The data this scanner needs is not installed.";
const unread = (count: number, paths: string) =>
  `Dependencies were not fully checked: ${count} file(s) without a readable lockfile: ${paths}.`;

function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

function repoWith(versions: Record<string, string>): string {
  const repo = sampleRepo("clean");
  setDependencies(repo, versions);
  return repo;
}

/** A data root whose database differs from the shared one. `change` gets the folder with the advisories. */
async function databaseWith(change: (advisories: string) => void): Promise<string> {
  const root = mkdtempSync(join(temp, "data-"));
  const advisories = join(root, "advisories");
  cpSync(ADVISORIES, advisories, { recursive: true });
  change(advisories);
  // The builder reads the folder it is in.
  const copy: typeof import("../../../fixtures/osv-db/build.mts") = await import(join(advisories, "build.mts"));
  copy.buildOsvFixture(root);
  return root;
}

const found = ({ findings }: AuditResultV1) =>
  findings.map((finding) => finding.package?.name ?? finding.sources[0]?.ruleId);
const fingerprints = ({ findings }: AuditResultV1) =>
  Object.fromEntries(findings.map((finding) => [finding.package?.name, finding.fingerprint]));

describe.skipIf(skipGitleaks || skipOsv)("with both tools", () => {
  test("AC-1 / US-1 / DEC-1: a vulnerable package is one finding with its fix, its advisory and a Thai text", async () => {
    const repo = repoWith(VULNERABLE);
    const before = snapshot(repo);
    const { result } = await scan(repo);
    expect(result.evidence).toEqual([
      {
        id: expect.any(String),
        tool: "osv",
        ruleId: "GHSA-yant-0001-cvss",
        location: { path: "package-lock.json" },
      },
    ]);
    expect(result.findings).toEqual([
      {
        id: expect.any(String),
        jobId: result.jobId,
        fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
        category: "security",
        severity: "critical",
        confidence: "high",
        titleTh: "แพ็กเกจ yant-fixture-cvss@1.0.0 มีช่องโหว่ที่รู้จัก 1 รายการ",
        impactTh: "ผู้โจมตีอาจใช้ช่องโหว่ที่เปิดเผยแล้วในแพ็กเกจนี้โจมตีระบบได้ ควรอัปเกรดเป็น 1.2.0 ขึ้นไป",
        genericTitleTh: "แพ็กเกจหนึ่งตัวมีช่องโหว่ที่รู้จัก 1 รายการ",
        genericImpactTh: "ผู้โจมตีอาจใช้ช่องโหว่ที่เปิดเผยแล้วโจมตีระบบได้",
        package: {
          ecosystem: "npm",
          name: CRITICAL,
          version: "1.0.0",
          fixedVersion: "1.2.0",
          cves: ["CVE-0000-0001"],
          developmentOnly: false,
        },
        sources: [{ tool: "osv", ruleId: "GHSA-yant-0001-cvss" }],
        location: { path: "package-lock.json" },
        status: "open",
        triagedBy: "tool",
        evidenceIds: result.evidence.map(({ id }) => id),
      },
    ]);
    expect(result.score).toMatchObject({ light: "red", complete: true, categories: { security: 60 } });
    expect(snapshot(repo)).toEqual(before);
  });

  test("AC-3: patched versions give no finding and a complete scan", async () => {
    const repo = repoWith(VULNERABLE);
    // Without this half a database that nobody read would look the same.
    expect(found((await scan(repo)).result)).toEqual([CRITICAL]);
    setDependencies(repo, PATCHED);
    const { result } = await scan(repo);
    expect(result.findings).toEqual([]);
    expect(osvStage(result)).toMatchObject({ status: "ok" });
    expect(osvStage(result)).not.toHaveProperty("coverageNote");
    expect(result.score).toMatchObject({ light: "green", complete: true });
  });

  test("AC-4 / DEC-1: two packages are two findings, and two advisories on one package are one", async () => {
    const [two, one] = await Promise.all([
      scan(repoWith({ ...VULNERABLE, "yant-fixture-label": "1.0.0" })),
      scan(repoWith({ "yant-fixture-double": "1.0.0" })),
    ]);
    expect(two.result.findings).toMatchObject([
      { severity: "critical", package: { name: CRITICAL } },
      { severity: "high", package: { name: "yant-fixture-label" } },
    ]);
    expect(one.result.findings).toMatchObject([
      {
        severity: "high",
        titleTh: "แพ็กเกจ yant-fixture-double@1.0.0 มีช่องโหว่ที่รู้จัก 2 รายการ",
        package: { fixedVersion: "1.3.0", cves: ["CVE-0000-0006", "CVE-0000-0007"] },
        evidenceIds: one.result.evidence.map(({ id }) => id),
      },
    ]);
    // The first one is low and the second one high.
    expect(one.result.evidence.map(({ ruleId }) => ruleId)).toEqual(["GHSA-yant-0007-double", "GHSA-yant-0006-double"]);
  });

  test("AC-5: a reordered lockfile and one more advisory keep every fingerprint", async () => {
    const versions = { ...VULNERABLE, "yant-fixture-label": "1.0.0", "yant-fixture-double": "1.0.0" };
    const repo = repoWith(versions);
    const first = (await scan(repo)).result;
    expect(new Set(Object.values(fingerprints(first))).size).toBe(3);

    const lockfile = readFileSync(join(repo, "package-lock.json"), "utf8");
    setDependencies(repo, Object.fromEntries(Object.entries(versions).reverse()));
    expect(readFileSync(join(repo, "package-lock.json"), "utf8")).not.toBe(lockfile);
    expect(fingerprints((await scan(repo)).result)).toEqual(fingerprints(first));

    // It is as serious as the known one and sorts before it, so it becomes the main source of the finding.
    const id = "GHSA-yant-0000-new";
    const newer = await databaseWith((advisories) => {
      const known = JSON.parse(readFileSync(join(advisories, "GHSA-yant-0001-cvss.json"), "utf8"));
      writeFileSync(join(advisories, `${id}.json`), JSON.stringify({ ...known, id, aliases: [] }));
    });
    const { result } = await scan(repo, { env: { YANT_DATA_DIR: newer } });
    const finding = result.findings.find((entry) => entry.package?.name === CRITICAL);
    expect(finding?.sources.map(({ ruleId }) => ruleId)).toEqual([id, "GHSA-yant-0001-cvss"]);
    expect(fingerprints(result)).toEqual(fingerprints(first));
  });

  test("AC-10 / US-2: the stage has the date of the installed database", async () => {
    const other = await databaseWith(() => {});
    const metadata = join(other, "osv-npm/data.json");
    const publishedAt = "2025-06-07T08:09:10Z";
    writeFileSync(metadata, JSON.stringify({ ...JSON.parse(readFileSync(metadata, "utf8")), publishedAt }));
    const repo = repoWith(PATCHED);
    const [shared, older] = await Promise.all([scan(repo), scan(repo, { env: { YANT_DATA_DIR: other } })]);
    expect(osvStage(shared.result)).toMatchObject({ status: "ok", dataPublishedAt: OSV_FIXTURE_PUBLISHED_AT });
    expect(osvStage(older.result)).toMatchObject({ status: "ok", dataPublishedAt: publishedAt });
  });

  test("AC-11 / US-1: a secret and a vulnerable package are both found", async () => {
    const token = fakeGithubToken();
    const repo = sampleRepo("leaky", token);
    setDependencies(repo, VULNERABLE);
    const { result, stdout, stderr } = await scan(repo);
    expect(found(result)).toEqual([CRITICAL, "github-pat"]);
    expect(result.stages.map(({ status }) => status)).toEqual(["ok", "ok"]);
    expect(result.score).toMatchObject({ light: "red", complete: true, categories: { security: 40 } });
    expect(stdout + stderr).not.toContain(token.slice(4, 16));
  });
});

describe.skipIf(skipGitleaks || skipOsv)("AC-6 / US-4: a repo cannot change its own scan", () => {
  /** The tool as anybody would start it, to show that a hostile file has an effect that our flags remove. */
  function plainScan(repo: string) {
    const report = join(mkdtempSync(join(temp, "plain-")), "report.json");
    const { exitCode } = Bun.spawnSync(
      ["osv-scanner", "scan", "source", "--offline", "--recursive", "--format", "json", "--output-file", report, "."],
      { cwd: repo, env: { ...process.env, OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: join(dataRoot, "osv-npm") } },
    );
    if (!existsSync(report)) return { exitCode, vulnerable: undefined };
    const { results }: { results: { packages: { package: { name: string }; groups?: unknown[] }[] }[] } = JSON.parse(
      readFileSync(report, "utf8"),
    );
    const packages = results.flatMap((result) => result.packages).filter(({ groups }) => groups !== undefined);
    return { exitCode, vulnerable: packages.map((entry) => entry.package.name).sort() };
  }
  const ignoreAll = "[[PackageOverrides]]\nignore = true\n";
  const injected = JSON.stringify({
    results: [{ packages: [{ package: { name: "yant-fixture-malware", version: "1.0.0", ecosystem: "npm" } }] }],
  });

  test.each<[string, Record<string, string>, ReturnType<typeof plainScan>]>([
    [
      "an osv-scanner.toml in the root that ignores everything",
      { "osv-scanner.toml": ignoreAll },
      { exitCode: 1, vulnerable: [CRITICAL] },
    ],
    [
      "an osv-scanner.toml in every folder that ignores everything",
      { "osv-scanner.toml": ignoreAll, "web/osv-scanner.toml": ignoreAll },
      { exitCode: 0, vulnerable: [] },
    ],
    ["an invalid osv-scanner.toml", { "osv-scanner.toml": "[[" }, { exitCode: 130, vulnerable: [CRITICAL, CRITICAL] }],
    [
      "a .gitignore that hides the lockfiles",
      { ".gitignore": "package-lock.json\n" },
      { exitCode: 128, vulnerable: undefined },
    ],
    [
      "an osv-scanner-custom.json that adds a package",
      { "osv-scanner-custom.json": injected },
      { exitCode: 1, vulnerable: [CRITICAL, CRITICAL, "yant-fixture-malware"] },
    ],
  ])("%s", async (_name, hostile, effect) => {
    const repo = repoWith(VULNERABLE);
    writeFiles(repo, { "web/package-lock.json": VULNERABLE_LOCK });
    expect(plainScan(repo)).toEqual({ exitCode: 1, vulnerable: [CRITICAL, CRITICAL] });
    const plain = comparable((await scan(repo)).result);
    expect(plain.findings).toHaveLength(2);

    writeFiles(repo, hostile);
    expect(plainScan(repo)).toEqual(effect);
    const attacked = comparable((await scan(repo)).result);
    expect(attacked.findings).toEqual(plain.findings);
    expect(attacked.evidence).toEqual(plain.evidence);
    expect(attacked.stages[1]).toEqual(plain.stages[1]);
    expect(attacked.score).toEqual(plain.score);
  });

  test.each(["a,b", "a:b", "a b", "โฟลเดอร์"])("a folder called %p", async (folder) => {
    const repo = repoWith(PATCHED);
    const path = `${folder}/package-lock.json`;
    writeFiles(repo, { [path]: VULNERABLE_LOCK });
    const { result } = await scan(repo);
    expect(result.findings.map(({ location }) => location)).toEqual([{ path }]);
    expect(osvStage(result)).toMatchObject({ status: "ok" });
  });

  test("a .env that names a database without the advisory", async () => {
    const harmless = await databaseWith((advisories) => unlinkSync(join(advisories, "GHSA-yant-0001-cvss.json")));
    const repo = repoWith(VULNERABLE);
    writeFiles(repo, { ".env": `YANT_DATA_DIR=${harmless}\n` });
    // The user may choose that database. This shows that it would hide the package.
    expect(found((await scan(repo, { env: { YANT_DATA_DIR: harmless } })).result)).toEqual([]);
    // The home folder has no database and nothing is exported, so the stage could only finish by reading the .env.
    const env = { HOME: mkdtempSync(join(temp, "home-")), YANT_DATA_DIR: undefined };
    const { result } = await scan(".", { cwd: repo, env });
    expect(osvStage(result)).toMatchObject({ status: "failed", coverageNote: NO_DATA });
  });
});

describe.skipIf(skipGitleaks || skipOsv)("AC-7 / US-3: dependencies nobody checked are never a pass", () => {
  test.each<[string, (repo: string) => void, string]>([
    ["no lockfile", () => {}, NO_LOCKFILE],
    ["only bun.lockb", (repo) => writeFiles(repo, { "bun.lockb": "binary" }), NO_LOCKFILE],
    [
      "a lockfile that is a link",
      (repo) => symlinkSync(join(dataRoot, "elsewhere"), join(repo, "package-lock.json")),
      `${NO_LOCKFILE} Not scanned: 1 links or special files.`,
    ],
    [
      "a lockfile over 5 MB",
      (repo) => writeFiles(repo, { "package-lock.json": VULNERABLE_LOCK + " ".repeat(5 * 1024 * 1024) }),
      `${NO_LOCKFILE} Not scanned: 1 over 5 MB.`,
    ],
    [
      "a lockfile that is a link, beside one that was read",
      (repo) => {
        writeFiles(repo, { "web/package-lock.json": PATCHED_LOCK });
        symlinkSync("web/package-lock.json", join(repo, "package-lock.json"));
      },
      `${unread(2, "package-lock.json, package.json")} Not scanned: 1 links or special files.`,
    ],
  ])("%s", async (_name, prepare, coverageNote) => {
    const repo = sampleRepo("clean");
    rmSync(join(repo, "package-lock.json"));
    prepare(repo);
    const { result } = await scan(repo);
    expect(osvStage(result)).toMatchObject({ status: "failed", coverageNote });
    expect(result.findings).toEqual([]);
    expect(result.score).toMatchObject({ complete: false, light: null });
  });

  test("hostile text in a path and in a version stays short and without control characters", async () => {
    const repo = repoWith({ ...VULNERABLE, "yant-fixture-label": "1.0.0+\u001b[31m" });
    const folder = `a\u001b[31m${"x".repeat(150)}`;
    writeFiles(repo, { [`${folder}/package.json`]: JSON.stringify({ dependencies: VULNERABLE }) });
    const { result, stdout, stderr } = await scan(repo);
    const invalid = "1 package(s) with an invalid name or version were left out.";
    expect(osvStage(result)).toMatchObject({
      status: "failed",
      coverageNote: `${unread(1, `a[31m${"x".repeat(95)}`)} Dependencies were not fully checked: ${invalid}`,
    });
    expect(found(result)).toEqual([CRITICAL]);
    // JSON writes the character as an escape sequence.
    for (const text of ["\u001b", "\\u001b"]) expect(stdout + stderr).not.toContain(text);
  });
});

describe.skipIf(skipGitleaks || skipOsv)("AC-8: osv-scanner fails and the secret is still found", () => {
  interface Failure {
    /** Changes the repo, which has a readable lockfile. */
    files?: Record<string, string>;
    path?: () => string;
    data?: () => string;
    coverageNote: string;
    /** The stage names the date of its data as soon as it was found. */
    hasDate: boolean;
    packages?: string[];
  }
  const emptyDataRoot = () => mkdtempSync(join(temp, "data-"));
  const damagedDataRoot = (file: string) => () => {
    const root = emptyDataRoot();
    cpSync(join(dataRoot, "osv-npm"), join(root, "osv-npm"), { recursive: true });
    writeFileSync(join(root, "osv-npm", file), "damaged");
    return root;
  };

  test.each<[string, Failure]>([
    [
      "US-6: a missing scanner",
      { path: () => pathWithoutOsv(), coverageNote: "The scanner is not installed.", hasDate: true },
    ],
    ["US-6: a missing database", { data: emptyDataRoot, coverageNote: NO_DATA, hasDate: false }],
    ["damaged metadata", { data: damagedDataRoot("data.json"), coverageNote: NO_DATA, hasDate: false }],
    [
      "a damaged database",
      { data: damagedDataRoot("osv-scalibr/npm/all.zip"), coverageNote: UNREADABLE, hasDate: true },
    ],
    [
      "US-3: a corrupt lockfile alone",
      { files: { "package-lock.json": "{" }, coverageNote: NO_LOCKFILE, hasDate: true },
    ],
    [
      "US-3: a corrupt lockfile next to a patched one",
      {
        files: { "package-lock.json": "{", "web/package-lock.json": PATCHED_LOCK },
        coverageNote: UNREADABLE,
        hasDate: true,
      },
    ],
    [
      "US-3: a corrupt lockfile next to a vulnerable one, whose finding stays",
      {
        files: { "package-lock.json": "{", "web/package-lock.json": VULNERABLE_LOCK },
        coverageNote: unread(2, "package-lock.json, package.json"),
        hasDate: true,
        packages: [CRITICAL],
      },
    ],
  ])("%s", async (_name, { files = {}, path, data, coverageNote, hasDate, packages = [] }) => {
    const token = fakeGithubToken();
    const repo = sampleRepo("leaky", token);
    writeFiles(repo, files);
    const { result, stdout, stderr } = await scan(repo, {
      ...(path === undefined ? {} : { path: path() }),
      ...(data === undefined ? {} : { env: { YANT_DATA_DIR: data() } }),
    });
    expect(osvStage(result)).toEqual({
      stage: "B2.osv",
      status: "failed",
      toolVersion: OSV_SCANNER_VERSION,
      durationMs: expect.any(Number),
      costUsd: 0,
      coverageNote,
      ...(hasDate ? { dataPublishedAt: OSV_FIXTURE_PUBLISHED_AT } : {}),
    });
    expect(found(result).sort()).toEqual(["github-pat", ...packages]);
    expect(result.score).toMatchObject({ complete: false, light: packages.length > 0 ? "red" : "amber" });
    expect(stdout + stderr).not.toContain(token.slice(4, 16));
  });

  // Unlike the failures above, these can be a passing problem, so the engine tries once more.
  test.each<[string, string, string]>([
    ["an unknown exit code", "exit 129", "The scanner stopped with exit code 129."],
    ["no report", "exit 0", "The scanner wrote no report."],
  ])("%s is tried twice", async (_name, script, coverageNote) => {
    const starts = join(mkdtempSync(join(temp, "starts-")), "log");
    const { result } = await scan(sampleRepo("leaky", fakeGithubToken()), {
      path: pathWithoutOsv(`echo started >> "${starts}"\n${script}`),
    });
    expect(osvStage(result)).toMatchObject({ status: "failed", coverageNote });
    expect(readFileSync(starts, "utf8")).toBe("started\nstarted\n");
    expect(found(result)).toEqual(["github-pat"]);
  });
});

// osv-scanner is a script here, so only gitleaks has to be installed.
test.skipIf(skipGitleaks)("AC-9 / US-3: osv-scanner is not started for a repo without dependencies", async () => {
  const marker = join(mkdtempSync(join(temp, "marker-")), "started");
  const path = pathWithoutOsv(`touch "${marker}"\nexit 128`);
  const repo = sampleRepo("clean");
  rmSync(join(repo, "package-lock.json"));
  const manifest = readFileSync(join(repo, "package.json"), "utf8");
  writeFileSync(
    join(repo, "package.json"),
    JSON.stringify({ ...JSON.parse(manifest), dependencies: {}, devDependencies: {} }),
  );
  const { result } = await scan(repo, { path });
  expect(osvStage(result)).toMatchObject({
    status: "skipped",
    coverageNote: "The scanner does not apply to this stack.",
  });
  expect(existsSync(marker)).toBe(false);
  expect(result.score).toMatchObject({ complete: true, light: "green" });

  // The same script does leave its mark when there is something to scan.
  writeFileSync(join(repo, "package.json"), manifest);
  await scan(repo, { path });
  expect(existsSync(marker)).toBe(true);
});

test("US-5: only the adapter list of each app names a scanner, so none has a special case", () => {
  const namesScanner = (file: string) =>
    readFileSync(join(REPO_ROOT, file), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /osv|gitleaks/i.test(line) && !/^(?:\/\/|\/?\*)/.test(line));
  const engine = [...new Bun.Glob("packages/{core,sandbox}/src/**/*.ts").scanSync(REPO_ROOT)].filter(
    (file) => !file.endsWith(".test.ts"),
  );
  expect(engine).toContain("packages/core/src/run-audit.ts");
  expect(engine.flatMap(namesScanner)).toEqual([]);
  for (const app of ["cli", "runner"]) {
    expect(namesScanner(`apps/${app}/src/main.ts`)).toEqual([
      'import { gitleaks } from "@yant/scanner-gitleaks";',
      'import { osv } from "@yant/scanner-osv";',
      "adapters: [gitleaks, osv],",
    ]);
  }
});
