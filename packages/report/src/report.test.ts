import { describe, expect, test } from "bun:test";
import { dirname } from "node:path";
import {
  type AuditResultV1,
  CATEGORIES,
  confidenceSchema,
  type Evidence,
  type Finding,
  type ReportModelV1,
  renderJsonSchemas,
  reportModelV1Schema,
  type StageRun,
  severitySchema,
} from "@yant/contracts";
import { buildReportModel, ReportInputError } from "./index.ts";

type Tier = ReportModelV1["tier"];
const TIERS: Tier[] = ["simple", "full"];
const STATUSES: Finding["status"][] = ["open", "false_positive", "needs_review", "fixed"];

// The package does not depend on zod, so the test borrows the copy that the contracts use.
interface ZodModule {
  z: { fromJSONSchema(schema: object): { safeParse(value: unknown): { success: boolean } } };
}
const contractsFolder = dirname(Bun.resolveSync("@yant/contracts", import.meta.dir));
const { z }: ZodModule = await import(Bun.resolveSync("zod", contractsFolder));
const reportFromJson = z.fromJSONSchema(JSON.parse(renderJsonSchemas()["report-model.v1.json"] ?? "{}"));

const jobId = "3f0c9c1e-6d1f-4c53-9a39-0f6d6f1f2a10";
const evidence = (id: string, patch: Partial<Evidence> = {}): Evidence => ({
  id,
  tool: "tool-a",
  ruleId: "rule-a",
  location: { path: "src/a.ts", startLine: 3, endLine: 4 },
  ...patch,
});
const finding = (fingerprint: string, patch: Partial<Finding> = {}): Finding => ({
  id: `id-${fingerprint}`,
  jobId,
  fingerprint,
  category: "security",
  severity: "high",
  confidence: "high",
  sources: [{ tool: "tool-a", ruleId: "rule-a" }],
  location: { path: "src/a.ts", startLine: 3, endLine: 4 },
  status: "open",
  triagedBy: "tool",
  titleTh: `หัวข้อ ${fingerprint}`,
  impactTh: `ผลกระทบ ${fingerprint}`,
  genericTitleTh: `ทั่วไป ${fingerprint}`,
  genericImpactTh: `ผลทั่วไป ${fingerprint}`,
  ...patch,
  evidenceIds: patch.evidenceIds ?? ["e1"],
  codeEvidence: patch.codeEvidence ?? { path: "src/a.ts", startLine: 3, endLine: 4, text: "x" },
});
const stage = (name: string): StageRun => ({
  stage: name,
  toolVersion: "1.0.0",
  status: "ok",
  durationMs: 1,
  costUsd: 0,
});
const result = (patch: Partial<AuditResultV1> = {}): AuditResultV1 => ({
  schemaVersion: 1,
  kind: "audit-result",
  jobId,
  tier: "basic",
  engineVersion: "0.0.0",
  fingerprintVersion: 1,
  scoringVersion: 1,
  contentHash: "0".repeat(64),
  stack: { languages: [], frameworks: [], databases: [], authProviders: [], deployTargets: [], hasDocker: false },
  stages: [stage("B2.tool-a")],
  evidence: [evidence("e1")],
  findings: [finding("a")],
  score: {
    categories: { security: 80, performance: null, quality: null, readiness: null },
    overall: 80,
    light: "amber",
    complete: true,
  },
  startedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: "2026-01-01T00:00:01.000Z",
  ...patch,
});
/** Every optional field of the full report, and one of each variant of a union. */
const rich = () =>
  result({
    projectLabel: "ร้านค้าตัวอย่าง",
    stages: [
      { ...stage("B2.tool-b"), status: "failed", coverageNote: "note b", dataPublishedAt: "2026-01-01T00:00:00Z" },
      { ...stage("B2.tool-a"), coverageNote: "note a" },
    ],
    evidence: [evidence("e1"), evidence("e2", { tool: "tool-b", location: { path: "bun.lock" } })],
    findings: [
      finding("b", { location: { path: "bun.lock" }, evidenceIds: [], status: "needs_review" }),
      finding("a", {
        evidenceIds: ["e2", "e1"],
        package: {
          ecosystem: "npm",
          name: "example-lib",
          version: "1.0.0",
          fixedVersion: "1.0.1",
          cves: ["CVE-2026-0002", "CVE-2026-0001"],
          developmentOnly: true,
        },
        cwe: "CWE-1",
        fix: { summaryTh: "วิธีแก้", stepsTh: ["ข", "ก"], effort: "M" },
      }),
    ],
  });

function buildSimple(input: AuditResultV1) {
  const report = buildReportModel(input, "simple");
  if (report.tier !== "simple") throw new Error("expected a simple report");
  return report;
}
function buildFull(input: AuditResultV1) {
  const report = buildReportModel(input, "full");
  if (report.tier !== "full") throw new Error("expected a full report");
  return report;
}

const seeds = Array.from({ length: 20 }, (_, index) => index + 1);
function shuffled<T>(items: readonly T[], seed: number): T[] {
  let state = seed;
  const keyed = items.map((item) => {
    state = (state * 48_271) % 2_147_483_647;
    return { item, key: state };
  });
  return keyed.sort((a, b) => a.key - b.key).map(({ item }) => item);
}

describe.each(TIERS)("the %s report", (tier) => {
  test.each([
    ["every optional field", rich()],
    ["no optional field", result()],
    ["nothing found and nothing scanned", result({ stages: [], evidence: [], findings: [] })],
  ])("AC-10: fits both schemas with %s", (_name, input) => {
    const report = buildReportModel(input, tier);
    // Parsing drops unknown keys, so an equal value also means there was none.
    expect(reportModelV1Schema.parse(report)).toStrictEqual(report);
    expect(reportFromJson.safeParse(JSON.parse(JSON.stringify(report))).success).toBe(true);
  });

  test("AC-24: equal input gives identical bytes, whatever the order of its keys", () => {
    const reverseKeys = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(reverseKeys);
      if (typeof value !== "object" || value === null) return value;
      return Object.fromEntries(
        Object.entries(value)
          .reverse()
          .map(([key, child]) => [key, reverseKeys(child)]),
      );
    };
    const first = JSON.stringify(buildReportModel(rich(), tier));
    expect(JSON.stringify(buildReportModel(rich(), tier))).toBe(first);
    const reversed = rich();
    Object.assign(reversed, reverseKeys(reversed));
    expect(JSON.stringify(reversed)).not.toBe(JSON.stringify(rich()));
    expect(JSON.stringify(buildReportModel(reversed, tier))).toBe(first);
  });

  test("AC-24: accepts a frozen input and shares no object with it", () => {
    const objectsIn = (value: unknown): object[] =>
      typeof value === "object" && value !== null ? [value, ...Object.values(value).flatMap(objectsIn)] : [];
    const input = rich();
    const inputObjects = new Set(objectsIn(input));
    for (const object of inputObjects) Object.freeze(object);
    const report = buildReportModel(input, tier);
    expect(objectsIn(report).filter((object) => inputObjects.has(object))).toEqual([]);
    expect(input).toStrictEqual(rich());
  });

  test("AC-13: counts every gap once", () => {
    const { score } = result();
    const input = result({
      stages: [
        { ...stage("B2.failed"), status: "failed", coverageNote: "note failed" },
        { ...stage("B2.timeout"), status: "timeout", coverageNote: "note timeout" },
        { ...stage("B2.skipped"), status: "skipped", coverageNote: "note skipped" },
        { ...stage("B2.partial"), coverageNote: "note partial" },
        stage("B2.whole"),
      ],
      score: { ...score, complete: false },
    });
    expect(buildReportModel(input, tier).scope).toMatchObject({
      method: "automated-static-scan",
      complete: false,
      gaps: { failed: 1, timeout: 1, skipped: 1, partial: 1 },
    });
  });

  test("AC-23: an unassessed category has no number, although an open finding is in it", () => {
    const { score } = result();
    const input = result({
      findings: [finding("a", { category: "quality", severity: "low" })],
      score: { ...score, categories: { security: 100, performance: 0, quality: null, readiness: null } },
    });
    const { summary } = buildReportModel(input, tier);
    const [security, performance, quality, readiness] = summary.categories;
    expect(security).toMatchObject({ assessed: true, openFindings: 0 });
    // A score of 0 is a result and not a missing one.
    expect(performance).toMatchObject({ assessed: true, openFindings: 0 });
    for (const category of [quality, readiness]) {
      const { category: name, assessed, ...numbers } = category;
      expect([name, assessed, ...new Set(Object.values(numbers))]).toEqual([name, false, null]);
    }
    expect(summary.bySeverity).toEqual({ critical: 0, high: 0, medium: 0, low: 1, info: 0 });
  });

  test("AC-23: a missing verdict and a missing score stay null", () => {
    const categories = { security: null, performance: null, quality: null, readiness: null };
    const report = buildReportModel(
      result({ score: { categories, overall: null, light: null, complete: false } }),
      tier,
    );
    expect(report.cover.light).toBeNull();
    expect(report.summary.score).toBeNull();
    expect(report.summary.categories.map(({ assessed }) => assessed)).toEqual([false, false, false, false]);
  });

  test("AC-23: the overall score is the lowest assessed one and is copied", () => {
    const score: AuditResultV1["score"] = {
      categories: { security: 90, performance: 41.5, quality: null, readiness: 70 },
      overall: 41.5,
      light: "green",
      complete: true,
    };
    expect(buildReportModel(result({ score }), tier).summary.score).toBe(41.5);
  });

  test("lists the categories in the order of the contract", () => {
    expect(buildReportModel(result(), tier).summary.categories.map(({ category }) => category)).toEqual([
      ...CATEGORIES,
    ]);
  });

  test("counts open findings only", () => {
    const severities = severitySchema.options;
    const findings = severities.flatMap((severity) =>
      STATUSES.map((status) => finding(`${severity}-${status}`, { severity, status })),
    );
    const { summary } = buildReportModel(result({ findings }), tier);
    expect(summary.bySeverity).toEqual({ critical: 1, high: 1, medium: 1, low: 1, info: 1 });
    expect(summary.categories[0].openFindings).toBe(5);
  });

  test("leaves out the key of a label that is absent or undefined", () => {
    for (const input of [result(), { ...result(), projectLabel: undefined }]) {
      expect(Object.keys(buildReportModel(input, tier).cover)).not.toContain("projectLabel");
    }
  });

  test.each(STATUSES)("rejects a %s finding whose evidence is missing, without text from the result", (status) => {
    const input = result({ findings: [finding("a"), finding("b", { status, evidenceIds: ["e1", "lost-id"] })] });
    expect(() => buildReportModel(input, tier)).toThrow(ReportInputError);
    expect(() => buildReportModel(input, tier)).toThrow(
      /^A finding names an evidence id that the result does not have\.$/,
    );
  });

  test.each(["__proto__", "constructor", ""])("looks up %j like any other evidence id", (id) => {
    const findings = [finding("a", { evidenceIds: [id] })];
    expect(() => buildReportModel(result({ findings }), tier)).toThrow(ReportInputError);
    expect(buildReportModel(result({ findings, evidence: [evidence(id)] }), tier).tier).toBe(tier);
  });
});

test.each(["basic", "Full", "", "__proto__", undefined, null])("rejects %j as a report tier", (tier) => {
  const build = () => Reflect.apply(buildReportModel, undefined, [result(), tier]);
  expect(build).toThrow(/^The report tier must be "simple" or "full"\.$/);
  expect(build).not.toThrow(ReportInputError);
});

describe("the order of findings", () => {
  test("severity and confidence are ranked as the contract lists them", () => {
    expect(severitySchema.options).toEqual(["critical", "high", "medium", "low", "info"]);
    expect(confidenceSchema.options).toEqual(["high", "medium", "low"]);
  });

  // Each neighbour differs in one rule, and the fingerprints alone would give the opposite order.
  const ordered = [
    finding("z", { severity: "critical", confidence: "low" }),
    finding("y", { severity: "high", confidence: "high" }),
    finding("x", { severity: "high", confidence: "medium" }),
    finding("w", { severity: "high", confidence: "low" }),
    finding("v", { severity: "medium" }),
    finding("u", { severity: "low" }),
    // By code unit: capitals before small letters, and a surrogate pair before U+FF5E.
    finding("B", { severity: "info" }),
    finding("a", { severity: "info" }),
    finding("a1", { severity: "info" }),
    finding("\u{1F600}", { severity: "info" }),
    finding("\uFF5E", { severity: "info" }),
  ];

  test.each(seeds)("the full report sorts by severity, confidence and fingerprint (shuffle %i)", (seed) => {
    const { findings } = buildFull(result({ findings: shuffled(ordered, seed) }));
    expect(findings.map(({ fingerprint }) => fingerprint)).toEqual(ordered.map(({ fingerprint }) => fingerprint));
  });

  const tied = [
    finding("fp", { severity: "critical", status: "false_positive" }),
    finding("c1", { severity: "critical", confidence: "medium" }),
    finding("h1", { confidence: "medium" }),
    finding("h2", { confidence: "medium" }),
    finding("h3", { confidence: "medium" }),
    finding("a0", { confidence: "low" }),
    finding("a1", { severity: "medium" }),
  ];

  test("AC-12: the shuffles are different orders", () => {
    const orders = seeds.map((seed) =>
      shuffled(tied, seed)
        .map(({ fingerprint }) => fingerprint)
        .join(),
    );
    expect(new Set(orders).size).toBeGreaterThan(15);
  });

  test.each(seeds)("AC-12: the top findings do not depend on the input order (shuffle %i)", (seed) => {
    const { topFindings, summary } = buildSimple(result({ findings: shuffled(tied, seed) }));
    expect(topFindings).toEqual([
      { titleTh: "ทั่วไป c1", impactTh: "ผลทั่วไป c1" },
      { titleTh: "ทั่วไป h1", impactTh: "ผลทั่วไป h1" },
      { titleTh: "ทั่วไป h2", impactTh: "ผลทั่วไป h2" },
    ]);
    expect(summary.bySeverity.critical).toBe(1);
  });

  test.each([
    [0, 0],
    [1, 1],
    [2, 2],
    [4, 3],
  ])("AC-12: %i open findings give %i top findings", (open, shown) => {
    const falsePositive = finding("fp", { severity: "critical", status: "false_positive" });
    const findings = [falsePositive, ...Array.from({ length: open }, (_, index) => finding(`open-${index}`))];
    const { topFindings, summary } = buildSimple(result({ findings }));
    expect(topFindings.map(({ titleTh }) => titleTh)).toEqual(
      Array.from({ length: shown }, (_, index) => `ทั่วไป open-${index}`),
    );
    expect(summary.bySeverity).toEqual({ critical: 0, high: open, medium: 0, low: 0, info: 0 });
    expect(summary.categories[0].openFindings).toBe(open);
  });
});

describe("the full report", () => {
  test("holds exactly the listed fields", () => {
    const location = { path: "src/a.ts", startLine: 3, endLine: 4 };
    expect(buildFull(rich())).toStrictEqual({
      schemaVersion: 1,
      kind: "report-model",
      tier: "full",
      cover: {
        projectLabel: "ร้านค้าตัวอย่าง",
        auditedAt: "2026-01-01T00:00:01.000Z",
        light: "amber",
        contentHash: "0".repeat(64),
      },
      summary: {
        score: 80,
        bySeverity: { critical: 0, high: 1, medium: 0, low: 0, info: 0 },
        categories: [
          { category: "security", assessed: true, openFindings: 1, score: 80 },
          { category: "performance", assessed: false, openFindings: null, score: null },
          { category: "quality", assessed: false, openFindings: null, score: null },
          { category: "readiness", assessed: false, openFindings: null, score: null },
        ],
      },
      findings: [
        {
          fingerprint: "a",
          category: "security",
          severity: "high",
          confidence: "high",
          status: "open",
          titleTh: "หัวข้อ a",
          impactTh: "ผลกระทบ a",
          location,
          evidence: [
            { tool: "tool-a", ruleId: "rule-a", location },
            { tool: "tool-b", ruleId: "rule-a", location: { path: "bun.lock" } },
          ],
          package: {
            ecosystem: "npm",
            name: "example-lib",
            version: "1.0.0",
            fixedVersion: "1.0.1",
            cves: ["CVE-2026-0002", "CVE-2026-0001"],
            developmentOnly: true,
          },
          cwe: "CWE-1",
          fix: { summaryTh: "วิธีแก้", stepsTh: ["ข", "ก"], effort: "M" },
        },
        {
          fingerprint: "b",
          category: "security",
          severity: "high",
          confidence: "high",
          status: "needs_review",
          titleTh: "หัวข้อ b",
          impactTh: "ผลกระทบ b",
          location: { path: "bun.lock" },
          evidence: [],
        },
      ],
      scope: {
        method: "automated-static-scan",
        complete: true,
        gaps: { failed: 1, timeout: 0, skipped: 0, partial: 1 },
        engineVersion: "0.0.0",
        fingerprintVersion: 1,
        scoringVersion: 1,
        tools: [
          { stage: "B2.tool-a", toolVersion: "1.0.0", status: "ok", coverageNote: "note a" },
          {
            stage: "B2.tool-b",
            toolVersion: "1.0.0",
            status: "failed",
            dataPublishedAt: "2026-01-01T00:00:00Z",
            coverageNote: "note b",
          },
        ],
      },
    });
  });

  test("AC-13: has every note, and the tools are sorted by stage", () => {
    const stages: StageRun[] = [
      { ...stage("B2.d"), status: "failed", coverageNote: "note failed" },
      { ...stage("B2.a"), status: "timeout", coverageNote: "note timeout" },
      { ...stage("B2.c"), status: "skipped", coverageNote: "note skipped" },
      { ...stage("B2.B"), coverageNote: "note partial" },
    ];
    expect(buildFull(result({ stages })).scope.tools.map((tool) => [tool.stage, tool.coverageNote])).toEqual([
      ["B2.B", "note partial"],
      ["B2.a", "note timeout"],
      ["B2.c", "note skipped"],
      ["B2.d", "note failed"],
    ]);
  });

  test("leaves out the key of every optional field that is undefined", () => {
    const pkg = { ecosystem: "npm", name: "example-lib", version: "1.0.0", cves: [], developmentOnly: false };
    const report = buildFull(
      result({
        stages: [{ ...stage("B2.tool-a"), status: "ok", dataPublishedAt: undefined, coverageNote: undefined }],
        evidence: [evidence("e1", { location: { path: "a", startLine: undefined, endLine: undefined } })],
        findings: [
          finding("a", { package: undefined, cwe: undefined, fix: undefined }),
          finding("b", { package: { ...pkg, fixedVersion: undefined } }),
        ],
      }),
    );
    const undefinedKeys = (value: unknown): string[] =>
      typeof value !== "object" || value === null
        ? []
        : Object.entries(value).flatMap(([key, child]) => (child === undefined ? [key] : undefinedKeys(child)));
    expect(undefinedKeys(report)).toEqual([]);
    expect(report.scope.gaps.partial).toBe(0);
    expect(report.findings.map((item) => item.package)).toStrictEqual([undefined, pkg]);
  });

  test.each(seeds)("sorts evidence by tool, rule, path and lines (shuffle %i)", (seed) => {
    const at = (path: string, startLine: number, endLine: number) => ({ location: { path, startLine, endLine } });
    const ordered = [
      evidence("1", { tool: "B", ruleId: "z" }),
      evidence("2", { tool: "a", ruleId: "R", ...at("z", 1, 1) }),
      evidence("3", { tool: "a", ruleId: "r", ...at("Z", 99, 99) }),
      evidence("4", { tool: "a", ruleId: "r", location: { path: "p" } }),
      evidence("5", { tool: "a", ruleId: "r", ...at("p", 1, 1) }),
      evidence("6", { tool: "a", ruleId: "r", ...at("p", 9, 9) }),
      evidence("7", { tool: "a", ruleId: "r", ...at("p", 9, 10) }),
      evidence("8", { tool: "a", ruleId: "r", ...at("p", 10, 10) }),
    ];
    const evidenceIds = shuffled(ordered, seed).map(({ id }) => id);
    const [only] = buildFull(result({ evidence: ordered, findings: [finding("a", { evidenceIds })] })).findings;
    expect(only?.evidence).toEqual(ordered.map(({ tool, ruleId, location }) => ({ tool, ruleId, location })));
  });

  test("sorts evidence by the original path and not by the escaped one", () => {
    const paths = ["a\u001B", "a!"];
    const input = result({
      evidence: paths.map((path) => evidence(path, { location: { path } })),
      findings: [finding("a", { evidenceIds: paths.toReversed() })],
    });
    expect(buildFull(input).findings[0]?.evidence.map(({ location }) => location.path)).toEqual(["a\\u{001B}", "a!"]);
  });
});

describe("control characters in a path", () => {
  const withPath = (path: string) =>
    result({
      evidence: [evidence("e1", { location: { path, startLine: 1, endLine: 2 } })],
      findings: [finding("a", { location: { path } })],
    });

  test.each([
    ["NUL", "\u0000", "\\u{0000}"],
    ["a newline", "\n", "\\u{000A}"],
    ["ESC", "\u001B", "\\u{001B}"],
    ["DEL", "\u007F", "\\u{007F}"],
    ["a C1 control", "\u0085", "\\u{0085}"],
    ["U+061C", "\u061C", "\\u{061C}"],
    ["U+200F", "\u200F", "\\u{200F}"],
    ["U+202E", "\u202E", "\\u{202E}"],
    ["U+2066", "\u2066", "\\u{2066}"],
  ])("%s is written as text, each time it occurs", (_name, character, written) => {
    const [only] = buildFull(withPath(`src/${character}a${character}.ts`)).findings;
    const path = `src/${written}a${written}.ts`;
    expect(only?.location).toStrictEqual({ path });
    expect(only?.evidence).toStrictEqual([
      { tool: "tool-a", ruleId: "rule-a", location: { path, startLine: 1, endLine: 2 } },
    ]);
  });

  test.each(["โฟลเดอร์/ไฟล์ 1.ts", "a/\u{1F600}.ts", "a\\u{000A}.ts", "a\\b.ts", "a/<b>&'\".ts"])(
    "keeps the visible path %s",
    (path) => {
      expect(buildFull(withPath(path)).findings[0]?.location.path).toBe(path);
    },
  );

  test("other fields keep theirs", () => {
    const text = "a\n\u202Eb";
    const [only] = buildFull(result({ findings: [finding("a", { titleTh: text, impactTh: text })] })).findings;
    expect([only?.titleTh, only?.impactTh]).toEqual([text, text]);
  });
});
