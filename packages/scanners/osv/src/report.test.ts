// Reports written by hand, for everything the invented database cannot make the real tool say. See osv.test.ts for that.
import { describe, expect, test } from "bun:test";
import type { RuleMeta } from "@yant/core";
import { osv } from "./index.ts";

const context = { sourceDir: "source", sourceRoot: "/work/source", reportPath: "/reports/a.json", dataDir: "/data" };
const output = (report: unknown) => ({ exitCode: 1, stdout: "", stderr: "", report: JSON.stringify(report) });

const NAME = "yant-fixture-a";
const LOCK = "package-lock.json";

interface Entry {
  package: { name: unknown; version: unknown; ecosystem?: unknown };
  dependency_groups?: unknown;
  groups?: unknown;
  vulnerabilities?: unknown;
}
const entry = (patch: Omit<Entry, "package"> = {}, version: unknown = "1.0.0", name: unknown = NAME): Entry => ({
  package: { name, version, ecosystem: "npm" },
  ...patch,
});
const group = (ids: unknown, maxSeverity: unknown = "9.8", aliases: unknown = ids) => ({
  ids,
  aliases,
  max_severity: maxSeverity,
});
const ranges = (...fixed: string[]) => [
  { type: "SEMVER", events: fixed.flatMap((version) => [{ introduced: "0" }, { fixed: version }]) },
];
const affected = (...fixed: string[]) => [{ package: { ecosystem: "npm", name: NAME }, ranges: ranges(...fixed) }];
const advisory = (id: string, patch: Record<string, unknown> = {}) => ({ id, affected: affected("2.0.0"), ...patch });
/** One package with one advisory, the shape most cases start from. */
const vulnerable = (patch: Omit<Entry, "package"> = {}, version?: unknown, name?: unknown) =>
  entry({ groups: [group(["GHSA-1"])], vulnerabilities: [advisory("GHSA-1")], ...patch }, version, name);
const inFile = (path: string, ...packages: Entry[]) => ({
  source: { path: `/work/source/${path}`, type: "lockfile" },
  packages,
});
const reportOf = (...packages: Entry[]) => ({ results: [inFile(LOCK, ...packages)] });

interface SarifResult {
  ruleId: string;
  locations: { physicalLocation: { artifactLocation: { uri: string }; region?: unknown } }[];
  partialFingerprints: Record<string, string>;
  properties: Record<string, unknown>;
}
const sarifResults = (report: unknown) =>
  (osv.toSarif(output(report), context) as { runs: [{ results: SarifResult[] }] }).runs[0].results;
/** What core makes of a report before it merges anything. */
const read = (report: unknown): (RuleMeta & { ruleId: string })[] =>
  sarifResults(report).map(({ ruleId, properties }) => ({
    ruleId,
    ...osv.describe({ ruleId, path: LOCK, properties }),
  }));

describe("results", () => {
  test("each alias group is one result, and all results of a package describe the whole package", () => {
    const report = reportOf(
      vulnerable({
        groups: [group(["GHSA-1"], "9.8", ["GHSA-1", "CVE-2020-0002"]), group(["GHSA-2"], "3.1")],
        vulnerabilities: [advisory("GHSA-1"), advisory("GHSA-2", { affected: affected("3.0.0") })],
      }),
      entry({}, "1.0.0", "yant-fixture-safe"),
    );
    const shared: Omit<RuleMeta, "severity"> = {
      category: "security",
      confidence: "high",
      titleTh: "แพ็กเกจ yant-fixture-a@1.0.0 มีช่องโหว่ที่รู้จัก 2 รายการ",
      impactTh: "ผู้โจมตีอาจใช้ช่องโหว่ที่เปิดเผยแล้วในแพ็กเกจนี้โจมตีระบบได้ ควรอัปเกรดเป็น 3.0.0 ขึ้นไป",
      genericTitleTh: "แพ็กเกจหนึ่งตัวมีช่องโหว่ที่รู้จัก 2 รายการ",
      genericImpactTh: "ผู้โจมตีอาจใช้ช่องโหว่ที่เปิดเผยแล้วโจมตีระบบได้",
      package: {
        ecosystem: "npm",
        name: NAME,
        version: "1.0.0",
        fixedVersion: "3.0.0",
        cves: ["CVE-2020-0002"],
        developmentOnly: false,
      },
    };
    expect(read(report)).toEqual([
      { ruleId: "GHSA-1", severity: "critical", ...shared },
      { ruleId: "GHSA-2", severity: "low", ...shared },
    ]);
    for (const { locations, partialFingerprints } of sarifResults(report)) {
      expect(locations).toEqual([{ physicalLocation: { artifactLocation: { uri: "source/package-lock.json" } } }]);
      expect(partialFingerprints).toEqual({ "yantIdentity/v1": "npm:yant-fixture-a@1.0.0" });
    }
  });

  test("the same package in two lockfiles is one result per file", () => {
    const report = { results: [inFile(LOCK, vulnerable()), inFile(`b/${LOCK}`, vulnerable())] };
    expect(sarifResults(report).map((result) => result.locations[0]?.physicalLocation.artifactLocation.uri)).toEqual([
      `source/${LOCK}`,
      `source/b/${LOCK}`,
    ]);
  });

  test("a path is passed on as it is, because core compares it with the file names", () => {
    const path = `a%20b, c:d/ก #?\n/${LOCK}`;
    const [result] = sarifResults({ results: [inFile(path, vulnerable())] });
    expect(result?.locations[0]?.physicalLocation.artifactLocation.uri).toBe(`source/${path}`);
  });

  test.each(["/work/source-2/package-lock.json", "/work/package-lock.json", "/work/source", "package-lock.json"])(
    "a report about %s is refused",
    (path) => {
      expect(() => sarifResults({ results: [{ source: { path }, packages: [] }] })).toThrow("outside");
    },
  );

  test("evidence is named after a GHSA id, then a MAL id, then any other", () => {
    const name = (...ids: string[]) =>
      read(reportOf(vulnerable({ groups: [group(ids)], vulnerabilities: ids.map((id) => advisory(id)) })))[0]?.ruleId;
    expect(name("CVE-2020-0001", "MAL-1", "GHSA-b", "GHSA-a")).toBe("GHSA-a");
    expect(name("CVE-2020-0001", "MAL-2", "MAL-1")).toBe("MAL-1");
    expect(name("PYSEC-1", "CVE-2020-0001")).toBe("CVE-2020-0001");
  });

  test("CVE ids come from ids and aliases, once each and sorted", () => {
    const report = reportOf(
      vulnerable({
        groups: [
          group(["CVE-2021-10000", "GHSA-1"], "9.8", ["CVE-2021-10000", "CVE-2020-0002", "GHSA-1", "XCVE-2020-0003"]),
          group(["GHSA-2"], "9.8", ["CVE-2020-0002", "CVE-2019-0001", "CVE-20-1", "CVE-2020-123", "CVE-2020-0004\n"]),
        ],
        vulnerabilities: ["CVE-2021-10000", "GHSA-1", "GHSA-2"].map((id) => advisory(id)),
      }),
    );
    const cves = ["CVE-2019-0001", "CVE-2020-0002", "CVE-2021-10000"];
    expect(read(report)).toMatchObject([{ package: { cves } }, { package: { cves } }]);
  });
});

describe("AC-22: packages of the repo itself", () => {
  const namesIn = (path: string, version: string) =>
    read({ results: [inFile(path, vulnerable({}, version), vulnerable({}, "1.0.0", "yant-fixture-b"))] }).map(
      (finding) => finding.package?.name,
    );

  test.each([
    ["bun.lock", "workspace:packages/a"],
    ["a/b/bun.lock", "workspace:packages/a"],
    ["bun.lock", "workspace:"],
    ["yarn.lock", "0.0.0-use.local"],
    ["a/b/yarn.lock", "0.0.0-use.local"],
  ])("in %s the version %p is no result, and the package next to it stays", (path, version) => {
    expect(namesIn(path, version)).toEqual(["yant-fixture-b"]);
  });

  test.each([
    ["x-bun.lock", "workspace:packages/a"],
    ["bun.lock/package-lock.json", "workspace:packages/a"],
    ["package-lock.json", "workspace:packages/a"],
    ["pnpm-lock.yaml", "workspace:packages/a"],
    ["yarn.lock", "workspace:packages/a"],
    ["bun.lock", "workspace"],
    ["bun.lock", "npm:workspace:packages/a"],
    ["x-yarn.lock", "0.0.0-use.local"],
    ["yarn.lock/package-lock.json", "0.0.0-use.local"],
    ["package-lock.json", "0.0.0-use.local"],
    ["pnpm-lock.yaml", "0.0.0-use.local"],
    ["bun.lock", "0.0.0-use.local"],
    ["yarn.lock", "0.0.0-use.local.1"],
    ["yarn.lock", "10.0.0-use.local"],
  ])("in %s the version %p keeps its result", (path, version) => {
    expect(namesIn(path, version)).toEqual([NAME, "yant-fixture-b"]);
  });
});

describe("severity", () => {
  test.each([
    ["10.0", "critical"],
    ["9.0", "critical"],
    ["8.9", "high"],
    ["7.0", "high"],
    ["6.9", "medium"],
    ["4.0", "medium"],
    ["3.9", "low"],
    ["0.1", "low"],
    ["0.0", "info"],
  ])("a score of %s is %s, whatever the label says", (score, severity) => {
    const vulnerabilities = [advisory("GHSA-1", { database_specific: { severity: "MODERATE" } })];
    expect(read(reportOf(vulnerable({ groups: [group(["GHSA-1"], score)], vulnerabilities })))).toMatchObject([
      { severity, confidence: "high" },
    ]);
  });

  test.each(["", " ", "unknown", "NaN", "-1", "11", "1e1", null, undefined, 9.8])(
    "a score of %p is missing, so the label counts",
    (score) => {
      const vulnerabilities = [advisory("GHSA-1", { database_specific: { severity: "HIGH" } })];
      const groups = [{ ...group(["GHSA-1"]), max_severity: score }];
      expect(read(reportOf(vulnerable({ groups, vulnerabilities })))).toMatchObject([
        { severity: "high", confidence: "high" },
      ]);
    },
  );

  test.each([
    [["CRITICAL"], "critical", "high"],
    [["LOW", "MODERATE"], "medium", "high"],
    [["LOW"], "low", "high"],
    [[undefined, "HIGH"], "high", "high"],
    [["severe"], "medium", "medium"],
    [[7], "medium", "medium"],
    [[undefined], "medium", "medium"],
  ])("without a score the labels %p give %s with %s confidence", (labels, severity, confidence) => {
    const ids = labels.map((_label, index) => `GHSA-${index}`);
    const vulnerabilities = labels.map((label, index) =>
      advisory(`GHSA-${index}`, label === undefined ? {} : { database_specific: { severity: label } }),
    );
    const report = reportOf(vulnerable({ groups: [group(ids, "")], vulnerabilities }));
    expect(read(report)).toMatchObject([{ severity, confidence }]);
  });

  test.each([
    ["an id", ["MAL-1"], ["MAL-1"]],
    ["an alias", ["GHSA-1"], ["GHSA-1", "MAL-1"]],
  ])("malware known by %s is critical for the group and names the package", (_name, ids, aliases) => {
    const report = reportOf(
      vulnerable({
        dependency_groups: ["dev"],
        groups: [group(ids, "0.0", aliases), group(["GHSA-2"], "9.8")],
        vulnerabilities: [...ids, "GHSA-2"].map((id) => advisory(id)),
      }),
    );
    const text = {
      titleTh: "แพ็กเกจ yant-fixture-a@1.0.0 ถูกระบุว่าเป็นมัลแวร์ (ใช้เฉพาะตอนพัฒนา)",
      impactTh: "แพ็กเกจนี้อาจรันโค้ดอันตรายตอนติดตั้งหรือใช้งาน ควรถอนออกทันที",
    };
    // The limit for development packages leaves malware alone, but still holds for the advisory next to it.
    expect(read(report)).toMatchObject([
      { severity: "critical", confidence: "high", ...text },
      { severity: "medium", confidence: "high", ...text },
    ]);
  });
});

// Readers of a report that hides which package is affected see these texts.
describe("the generic texts", () => {
  /** Two advisories for one package. The marks differ in every place the report can put text. */
  const describeMarked = (mark: number, ids: string[], groups: string[] = []) => {
    const name = `name-mark-${mark}`;
    const fixes = [{ package: { ecosystem: "npm", name }, ranges: ranges(`${mark}.9.9-fix-mark`) }];
    const found = vulnerable(
      {
        dependency_groups: groups,
        groups: ids.map((id) => group([id], "9.8", [id, `CVE-2020-000${mark}`])),
        vulnerabilities: ids.map((id) => advisory(id, { affected: fixes })),
      },
      `${mark}.0.0-version-mark`,
      name,
    );
    const [first] = sarifResults({ results: [inFile(`path-mark-${mark}/${LOCK}`, found)] });
    const path = `path-mark-${mark}/${LOCK}`;
    return osv.describe({ ruleId: `rule-mark-${mark}`, path, properties: first?.properties ?? {} });
  };
  const generic = ({ genericTitleTh, genericImpactTh }: RuleMeta) => ({ genericTitleTh, genericImpactTh });

  test("AC-22: two packages with the same number of advisories have equal texts that name neither", () => {
    const one = describeMarked(1, ["GHSA-mark-1", "GHSA-mark-2"]);
    const other = describeMarked(3, ["GHSA-mark-3", "GHSA-mark-4"], ["dev"]);
    // The marks do reach the other texts, so their absence below means something.
    expect(one.titleTh).toContain("name-mark-1@1.0.0-version-mark");
    expect(one.impactTh).toContain("1.9.9-fix-mark");
    expect(other.titleTh).toContain("พัฒนา");
    const expected = {
      genericTitleTh: "แพ็กเกจหนึ่งตัวมีช่องโหว่ที่รู้จัก 2 รายการ",
      genericImpactTh: "ผู้โจมตีอาจใช้ช่องโหว่ที่เปิดเผยแล้วโจมตีระบบได้",
    };
    expect(generic(one)).toEqual(expected);
    expect(generic(other)).toEqual(expected);
  });

  test("malware has its own texts, whatever the number of advisories and the use", () => {
    const expected = {
      genericTitleTh: "พบแพ็กเกจที่ถูกระบุว่าเป็นมัลแวร์",
      genericImpactTh: "แพ็กเกจนี้อาจรันโค้ดอันตรายตอนติดตั้งหรือใช้งาน ควรถอนออกทันที",
    };
    expect(generic(describeMarked(1, ["MAL-mark-1"]))).toEqual(expected);
    expect(generic(describeMarked(3, ["MAL-mark-3", "GHSA-mark-4"], ["dev"]))).toEqual(expected);
  });
});

describe("packages for development only", () => {
  test.each([
    ["critical", "9.8", "medium"],
    ["high", "7.5", "medium"],
    ["medium", "5.0", "medium"],
    ["low", "2.0", "low"],
    ["info", "0.0", "info"],
  ])("a %s advisory is at most medium", (_name, score, severity) => {
    const [finding] = read(reportOf(vulnerable({ dependency_groups: ["dev"], groups: [group(["GHSA-1"], score)] })));
    expect(finding).toMatchObject({
      severity,
      titleTh: "แพ็กเกจ yant-fixture-a@1.0.0 มีช่องโหว่ที่รู้จัก 1 รายการ (ใช้เฉพาะตอนพัฒนา)",
      package: { developmentOnly: true },
    });
  });

  test.each([[["dev", "optional"]], [["optional"]], [["dev", "dev"]], [[]], [null], [undefined], ["dev"], [["DEV"]]])(
    "the groups %p count as production",
    (groups) => {
      const [finding] = read(reportOf(vulnerable({ dependency_groups: groups })));
      expect(finding).toMatchObject({ severity: "critical", package: { developmentOnly: false } });
      expect(finding?.titleTh).not.toContain("พัฒนา");
    },
  );

  test("every package of a pnpm-lock.yaml counts as production", () => {
    const report = { results: [inFile("a/pnpm-lock.yaml", vulnerable({ dependency_groups: ["dev"] }))] };
    expect(read(report)).toMatchObject([{ severity: "critical", package: { developmentOnly: false } }]);
  });

  test("a package listed twice is one package, and one production entry is enough", () => {
    const development = vulnerable({ dependency_groups: ["dev"] });
    const other = vulnerable({ groups: [group(["GHSA-2"], "5.0")], vulnerabilities: [advisory("GHSA-2")] });
    const both = read(reportOf(development, vulnerable()));
    expect(both).toHaveLength(1);
    expect(both[0]).toMatchObject({ severity: "critical", package: { developmentOnly: false } });
    expect(both[0]?.titleTh).toBe("แพ็กเกจ yant-fixture-a@1.0.0 มีช่องโหว่ที่รู้จัก 1 รายการ");

    expect(read(reportOf(vulnerable(), development))).toMatchObject([{ package: { developmentOnly: false } }]);
    expect(read(reportOf(development, development))).toMatchObject([{ package: { developmentOnly: true } }]);
    // An entry without advisories says something about the use of the package too.
    expect(read(reportOf(development, entry()))).toMatchObject([{ package: { developmentOnly: false } }]);
    // The other half of the advisories must not get lost.
    expect(read(reportOf(development, other)).map(({ ruleId, titleTh }) => [ruleId, titleTh])).toEqual([
      ["GHSA-1", "แพ็กเกจ yant-fixture-a@1.0.0 มีช่องโหว่ที่รู้จัก 2 รายการ"],
      ["GHSA-2", "แพ็กเกจ yant-fixture-a@1.0.0 มีช่องโหว่ที่รู้จัก 2 รายการ"],
    ]);
  });
});

describe("the fixed version", () => {
  const fixOf = (version: string, ...records: unknown[]) => {
    const ids = records.map((_record, index) => `GHSA-${index}`);
    const vulnerabilities = records.map((record, index) => advisory(`GHSA-${index}`, { affected: record }));
    const groups = ids.map((id) => group([id]));
    return read(reportOf(vulnerable({ groups, vulnerabilities }, version)))[0];
  };
  const npm = { ecosystem: "npm", name: NAME };

  test.each<[string, string, unknown[], string | undefined]>([
    ["is the lowest one above the installed version", "2.1.0", [affected("1.5.0", "3.1.0", "2.4.0")], "2.4.0"],
    ["is the highest over all advisories", "1.0.0", [affected("1.10.0"), affected("1.9.0", "4.0.0")], "1.10.0"],
    ["is missing when one advisory has none", "1.0.0", [affected("2.0.0"), affected()], undefined],
    ["is missing when every fix is older", "3.0.0", [affected("1.0.0", "3.0.0")], undefined],
    ["can be the release after a prerelease", "2.0.0-rc.1", [affected("2.0.0")], "2.0.0"],
    ["can be a prerelease", "2.0.0-rc.1", [affected("2.0.0-rc.2", "2.0.0")], "2.0.0-rc.2"],
    ["is missing when the installed version is no semver", "1.0", [affected("2.0.0")], undefined],
    ["skips a fix that is no semver", "1.0.0", [affected("next", "2.0.0")], "2.0.0"],
    ["is missing when it is too long for a result", "1.0.0", [affected(`2.0.0-${"a".repeat(251)}`)], undefined],
    [
      "comes from the entries of this npm package only",
      "1.0.0",
      [
        [
          { package: { ...npm, name: `${NAME}-b` }, ranges: ranges("1.1.0") },
          { package: { ...npm, ecosystem: "PyPI" }, ranges: ranges("1.2.0") },
          { ranges: ranges("1.3.0") },
          { package: npm, ranges: [{ ...ranges("1.4.0")[0], type: "GIT" }] },
          { package: npm, ranges: ranges("1.5.0") },
          { package: npm, versions: ["1.0.0"] },
        ],
      ],
      "1.5.0",
    ],
  ])("%s", (_name, version, records, fixedVersion) => {
    const finding = fixOf(version, ...records);
    expect(finding?.package?.fixedVersion).toBe(fixedVersion);
    expect(finding?.impactTh).toBe(
      fixedVersion === undefined
        ? "ผู้โจมตีอาจใช้ช่องโหว่ที่เปิดเผยแล้วในแพ็กเกจนี้โจมตีระบบได้ ยังไม่มีเวอร์ชันที่แก้ครบทุกรายการ"
        : `ผู้โจมตีอาจใช้ช่องโหว่ที่เปิดเผยแล้วในแพ็กเกจนี้โจมตีระบบได้ ควรอัปเกรดเป็น ${fixedVersion} ขึ้นไป`,
    );
  });

  test("is missing when one record of an alias group has none", () => {
    const groups = [group(["GHSA-1", "GHSA-2"])];
    const vulnerabilities = [advisory("GHSA-1"), advisory("GHSA-2", { affected: affected() })];
    const [finding] = read(reportOf(vulnerable({ groups, vulnerabilities })));
    expect(finding?.package).toMatchObject({ name: NAME });
    expect(finding?.package?.fixedVersion).toBeUndefined();
  });
});

describe("a report that is not as expected", () => {
  test.each<[string, unknown]>([
    ["no results", {}],
    ["results of the wrong type", { results: {} }],
    ["no source", { results: [{ packages: [] }] }],
    ["a source path of the wrong type", { results: [{ source: { path: 1 }, packages: [] }] }],
    ["no packages", { results: [{ source: { path: `/work/source/${LOCK}` } }] }],
    ["a name of the wrong type", reportOf(entry({}, "1.0.0", 5))],
    ["a version of the wrong type", reportOf(entry({}, null))],
    // Such a package could be from git, which nobody checked.
    ["no ecosystem", reportOf({ package: { name: NAME, version: "1.0.0" } })],
    ["an ecosystem of the wrong type", reportOf({ package: { name: NAME, version: "1.0.0", ecosystem: null } })],
    ["an unknown ecosystem", reportOf({ package: { name: NAME, version: "1.0.0", ecosystem: "git" } })],
    ["a group without ids", reportOf(vulnerable({ groups: [group([])] }))],
    ["a group id of the wrong type", reportOf(vulnerable({ groups: [group([1])] }))],
    // Each of these would otherwise be a vulnerable package without a finding in a stage that says ok.
    ["an advisory and no groups", reportOf(vulnerable({ groups: undefined }))],
    ["an advisory in no group", reportOf(vulnerable({ groups: [group(["GHSA-2"])] }))],
  ])("%s fails the whole report", (_name, report) => {
    expect(() => read(report)).toThrow();
  });

  test("text that is not JSON fails the whole report", () => {
    expect(() => osv.toSarif({ ...output({}), report: "" }, context)).toThrow();
    expect(() => osv.toSarif({ ...output({}), report: '{"results":[' }, context)).toThrow();
  });

  test.each<[string, Record<string, unknown>]>([
    ["no affected packages", { affected: undefined }],
    ["affected packages of the wrong type", { affected: "all" }],
    ["an odd entry in it", { affected: [null, 7, { package: "a", ranges: {} }, { ranges: [{ events: [1] }] }] }],
    ["an odd database_specific", { database_specific: "none" }],
  ])("an advisory with %s keeps its finding", (_name, patch) => {
    const vulnerabilities = [advisory("GHSA-1", patch)];
    const report = reportOf(vulnerable({ groups: [group(["GHSA-1"], "")], vulnerabilities }));
    expect(read(report)).toMatchObject([{ ruleId: "GHSA-1", severity: "medium", confidence: "medium" }]);
  });

  test("an odd entry does not hide the fix in the entry next to it", () => {
    const vulnerabilities = [advisory("GHSA-1", { affected: [null, { package: 1 }, ...affected("2.0.0")] })];
    expect(read(reportOf(vulnerable({ vulnerabilities })))[0]?.package?.fixedVersion).toBe("2.0.0");
  });

  test("aliases that are missing or null leave the ids", () => {
    const groups = [{ ids: ["GHSA-1"], aliases: null, max_severity: "9.8" }];
    expect(read(reportOf(vulnerable({ groups })))).toMatchObject([{ ruleId: "GHSA-1", package: { cves: [] } }]);
  });

  test.each<[string, string, string]>([
    ["no name", "", "1.0.0"],
    ["a name that is too long", "a".repeat(215), "1.0.0"],
    ["a control character in the name", "a\u001b[31m", "1.0.0"],
    ["no version", NAME, ""],
    ["a version that is too long", NAME, `1.0.0-${"a".repeat(251)}`],
    ["a control character in the version", NAME, "1.0.0+\u0085"],
  ])("a package with %s is left out, and the others stay", (_name, name, version) => {
    const found = read(reportOf(vulnerable({}, version, name), vulnerable({}, "1.0.0", "yant-fixture-b")));
    expect(found.map((finding) => finding.package?.name)).toEqual(["yant-fixture-b"]);
  });

  test("the longest package the contract accepts keeps its finding", () => {
    const version = `1.0.0-${"a".repeat(250)}`;
    expect(read(reportOf(vulnerable({}, version, "a".repeat(214))))).toHaveLength(1);
  });

  test("describe refuses properties it did not write", () => {
    expect(() => osv.describe({ ruleId: "GHSA-1", path: LOCK, properties: {} })).toThrow();
  });
});
