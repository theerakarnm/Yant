import { describe, expect, test } from "bun:test";
import { type AuditResultV1, auditResultV1Schema, type ReportModelV1, renderJsonSchemas } from "@yant/contracts";
import { buildReportModel } from "./index.ts";

const jobId = "3f0c9c1e-6d1f-4c53-9a39-0f6d6f1f2a10";
const stageCost = { durationMs: 12, costUsd: 0.5 };

/**
 * Every field of the contract at least once, optional ones included.
 * No two open findings share severity and confidence: a fingerprint decides ties, and then a marker in it would
 * rightly change which finding comes first.
 */
const sample: AuditResultV1 = {
  schemaVersion: 1,
  kind: "audit-result",
  jobId,
  projectLabel: "ร้านค้าตัวอย่าง",
  tier: "basic",
  engineVersion: "1.2.3",
  fingerprintVersion: 4,
  scoringVersion: 5,
  contentHash: "0".repeat(64),
  stack: {
    languages: ["language-a"],
    frameworks: ["framework-a"],
    databases: ["database-a"],
    authProviders: ["auth-a"],
    deployTargets: ["target-a"],
    hasDocker: true,
  },
  stages: [
    { stage: "B2.tool-a", toolVersion: "1.0.0", status: "ok", ...stageCost },
    {
      stage: "B2.tool-b",
      toolVersion: "2.0.0",
      status: "ok",
      ...stageCost,
      dataPublishedAt: "2026-01-01T00:00:00Z",
      coverageNote: "note b",
    },
    { stage: "B2.tool-c", toolVersion: "3.0.0", status: "failed", ...stageCost, coverageNote: "note c" },
    { stage: "B2.tool-d", toolVersion: "4.0.0", status: "skipped", ...stageCost, coverageNote: "note d" },
    { stage: "B2.tool-e", toolVersion: "5.0.0", status: "skipped", ...stageCost, coverageNote: "note e" },
    { stage: "B2.tool-f", toolVersion: "6.0.0", status: "timeout", ...stageCost, coverageNote: "note f" },
  ],
  evidence: [
    { id: "e1", tool: "tool-a", ruleId: "rule-a", location: { path: "src/a.ts", startLine: 3, endLine: 9 } },
    { id: "e2", tool: "tool-b", ruleId: "rule-b", location: { path: "bun.lock" } },
  ],
  findings: [
    {
      id: "f1",
      jobId,
      fingerprint: "fp-1",
      category: "security",
      severity: "high",
      confidence: "high",
      sources: [{ tool: "tool-a", ruleId: "rule-a" }],
      location: { path: "src/a.ts", startLine: 3, endLine: 9 },
      package: {
        ecosystem: "npm",
        name: "example-lib",
        version: "1.0.0",
        fixedVersion: "1.0.1",
        cves: ["CVE-2026-0001"],
        developmentOnly: false,
      },
      cwe: "CWE-1",
      asvs: ["V1.1.1"],
      status: "open",
      triagedBy: "tool",
      titleTh: "หัวข้อ 1",
      impactTh: "ผลกระทบ 1",
      genericTitleTh: "หัวข้อทั่วไป 1",
      genericImpactTh: "ผลกระทบทั่วไป 1",
      fix: { summaryTh: "วิธีแก้ 1", stepsTh: ["ขั้นตอน 1", "ขั้นตอน 2"], effort: "S" },
      evidenceIds: ["e1", "e2"],
      codeEvidence: { path: "src/a.ts", startLine: 3, endLine: 9, text: "code 1" },
    },
    {
      id: "f2",
      jobId,
      fingerprint: "fp-2",
      category: "performance",
      severity: "critical",
      confidence: "low",
      sources: [{ tool: "tool-b", ruleId: "rule-b" }],
      location: { path: "src/b.ts" },
      status: "open",
      triagedBy: "ai",
      titleTh: "หัวข้อ 2",
      impactTh: "ผลกระทบ 2",
      genericTitleTh: "หัวข้อทั่วไป 2",
      genericImpactTh: "ผลกระทบทั่วไป 2",
      evidenceIds: [],
      codeEvidence: { path: "src/b.ts", startLine: 1, endLine: 2, text: "code 2" },
    },
    {
      id: "f3",
      jobId,
      fingerprint: "fp-3",
      category: "security",
      severity: "critical",
      confidence: "high",
      sources: [{ tool: "tool-a", ruleId: "rule-a" }],
      location: { path: "src/c.ts" },
      status: "false_positive",
      triagedBy: "human",
      titleTh: "หัวข้อ 3",
      impactTh: "ผลกระทบ 3",
      genericTitleTh: "หัวข้อทั่วไป 3",
      genericImpactTh: "ผลกระทบทั่วไป 3",
      evidenceIds: ["e1"],
    },
    {
      id: "f4",
      jobId,
      fingerprint: "fp-4",
      category: "quality",
      severity: "high",
      confidence: "low",
      sources: [{ tool: "tool-a", ruleId: "rule-a" }],
      location: { path: "src/d.ts" },
      status: "open",
      triagedBy: "tool",
      titleTh: "หัวข้อ 4",
      impactTh: "ผลกระทบ 4",
      genericTitleTh: "หัวข้อทั่วไป 4",
      genericImpactTh: "ผลกระทบทั่วไป 4",
      evidenceIds: ["e1"],
    },
    {
      id: "f5",
      jobId,
      fingerprint: "fp-5",
      category: "security",
      severity: "medium",
      confidence: "high",
      sources: [{ tool: "tool-a", ruleId: "rule-a" }],
      location: { path: "src/e.ts" },
      status: "open",
      triagedBy: "tool",
      titleTh: "หัวข้อ 5",
      impactTh: "ผลกระทบ 5",
      genericTitleTh: "หัวข้อทั่วไป 5",
      genericImpactTh: "ผลกระทบทั่วไป 5",
      evidenceIds: ["e1"],
    },
  ],
  score: {
    categories: { security: 72.5, performance: 41, quality: null, readiness: 93 },
    overall: 41,
    light: "red",
    complete: false,
  },
  startedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: "2026-01-01T00:00:01.000Z",
};

const expectedSimple: ReportModelV1 = {
  schemaVersion: 1,
  kind: "report-model",
  tier: "simple",
  cover: { projectLabel: "ร้านค้าตัวอย่าง", auditedAt: "2026-01-01T00:00:01.000Z", light: "red" },
  summary: {
    score: 41,
    bySeverity: { critical: 1, high: 2, medium: 1, low: 0, info: 0 },
    categories: [
      { category: "security", assessed: true, openFindings: 2 },
      { category: "performance", assessed: true, openFindings: 1 },
      { category: "quality", assessed: false, openFindings: null },
      { category: "readiness", assessed: true, openFindings: 0 },
    ],
  },
  topFindings: [
    { titleTh: "หัวข้อทั่วไป 2", impactTh: "ผลกระทบทั่วไป 2" },
    { titleTh: "หัวข้อทั่วไป 1", impactTh: "ผลกระทบทั่วไป 1" },
    { titleTh: "หัวข้อทั่วไป 4", impactTh: "ผลกระทบทั่วไป 4" },
  ],
  scope: {
    method: "automated-static-scan",
    complete: false,
    gaps: { failed: 1, timeout: 1, skipped: 2, partial: 1 },
  },
};

/** What the simple report copies, so it must follow the input. */
const LISTED = [
  "projectLabel",
  "finishedAt",
  "score.overall",
  "score.light",
  "score.complete",
  "findings[].genericTitleTh",
  "findings[].genericImpactTh",
];
/** What it counts, sorts or filters by. A null score says "not assessed"; only the scores that are numbers are free. */
const DERIVED = [
  "findings[].category",
  "findings[].severity",
  "findings[].confidence",
  "findings[].status",
  "stages[].status",
  "score.categories.quality",
];
/** An id and the references to it change together, as the markers do. Changing one alone breaks the result. */
const REFERENCES = ["evidence[].id", "findings[].evidenceIds[]"];
/** The contract allows one value only. */
const CONSTANTS = ["schemaVersion", "kind"];

/** Everything the full report copies as text. */
const LISTED_IN_FULL = [
  "contentHash",
  "engineVersion",
  "evidence[].location.path",
  "evidence[].ruleId",
  "evidence[].tool",
  "findings[].cwe",
  "findings[].fingerprint",
  "findings[].fix.stepsTh[]",
  "findings[].fix.summaryTh",
  "findings[].impactTh",
  "findings[].location.path",
  "findings[].package.cves[]",
  "findings[].package.ecosystem",
  "findings[].package.fixedVersion",
  "findings[].package.name",
  "findings[].package.version",
  "findings[].titleTh",
  "stages[].coverageNote",
  "stages[].dataPublishedAt",
  "stages[].stage",
  "stages[].toolVersion",
];

interface SchemaNode {
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
  enum?: unknown[];
  const?: unknown;
  format?: string;
  pattern?: string;
  maximum?: number;
}

const inner = (at: string, key: string) => (at === "" ? key : `${at}.${key}`);

/** Every path the contract allows, with each schema that describes it. */
function schemaPaths(node: SchemaNode, at = "", found = new Map<string, SchemaNode[]>()): Map<string, SchemaNode[]> {
  // A keyword that nests schemas in another way would hide fields from this test.
  for (const keyword of ["$ref", "allOf", "prefixItems", "additionalProperties", "patternProperties"]) {
    if (keyword in node) throw new Error(`This test does not read ${keyword} at "${at}" yet.`);
  }
  if (at !== "") found.set(at, [...(found.get(at) ?? []), node]);
  for (const variant of [...(node.anyOf ?? []), ...(node.oneOf ?? [])]) schemaPaths(variant, at, found);
  for (const [key, child] of Object.entries(node.properties ?? {})) schemaPaths(child, inner(at, key), found);
  if (node.items) schemaPaths(node.items, `${at}[]`, found);
  return found;
}

const contract: SchemaNode = JSON.parse(renderJsonSchemas()["audit-result.v1.json"] ?? "{}");
const contractPaths = schemaPaths(contract);
const schemasAt = (path: string) => contractPaths.get(path) ?? [];
const closedValues = (path: string) =>
  schemasAt(path).flatMap((node) => [...(node.enum ?? []), ...("const" in node ? [node.const] : [])]);

/** A copy in which `change` replaces every value that holds no other value. */
function mapLeaves(value: unknown, change: (leaf: unknown, path: string) => unknown, at = ""): unknown {
  if (Array.isArray(value)) return value.map((item) => mapLeaves(item, change, `${at}[]`));
  if (typeof value !== "object" || value === null) return change(value, at);
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, mapLeaves(child, change, inner(at, key))]),
  );
}

function valuePaths(value: unknown, at = ""): string[] {
  const own = at === "" ? [] : [at];
  if (typeof value !== "object" || value === null) return own;
  const children = Array.isArray(value)
    ? value.flatMap((item) => valuePaths(item, `${at}[]`))
    : Object.entries(value).flatMap(([key, child]) => valuePaths(child, inner(at, key)));
  return [...own, ...children];
}

/** A text that is valid at this path and occurs nowhere else. */
function markerFor(path: string, number: number): string {
  const [schema] = schemasAt(path);
  if (schema?.format === "uuid") return `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  if (schema?.format === "date-time") return `2031-01-01T00:00:00.${String(number).padStart(6, "0")}Z`;
  if (schema?.pattern === "^[0-9a-f]{64}$") return String(number).padStart(64, "a");
  if (schema?.pattern === "^CWE-\\d+$") return `CWE-${900_000 + number}`;
  return `marker-${number}-end`;
}

const isResult = (value: unknown): value is AuditResultV1 => auditResultV1Schema.safeParse(value).success;
/** Checks without parsing, because parsing would drop the unknown keys. */
function asResult(value: unknown): AuditResultV1 {
  if (!isResult(value)) throw new Error(`Not a valid result: ${auditResultV1Schema.safeParse(value).error?.message}`);
  return value;
}

interface Marker {
  path: string;
  text: string;
}

function markResult(result: AuditResultV1): { marked: AuditResultV1; markers: Marker[] } {
  const markers: Marker[] = [];
  const idMarkers = new Map<unknown, string>();
  const mark = (path: string) => {
    const text = markerFor(path, markers.length + 1);
    markers.push({ path, text });
    return text;
  };
  const markId = (id: unknown, path: string) => {
    const text = idMarkers.get(id) ?? mark(path);
    idMarkers.set(id, text);
    return text;
  };
  const withMarkers = mapLeaves(result, (leaf, path) => {
    if (typeof leaf !== "string" || LISTED.includes(path) || closedValues(path).length > 0) return leaf;
    return REFERENCES.includes(path) ? markId(leaf, path) : mark(path);
  });
  const addUnknownKeys = (value: unknown, at: string): unknown => {
    if (Array.isArray(value)) return value.map((item) => addUnknownKeys(item, `${at}[]`));
    if (typeof value !== "object" || value === null) return value;
    const entries = Object.entries(value).map(([key, child]) => [key, addUnknownKeys(child, inner(at, key))]);
    return { ...Object.fromEntries(entries), unknownKey: mark(inner(at, "unknownKey")) };
  };
  return { marked: asResult(addUnknownKeys(withMarkers, "")), markers };
}

/** Another valid value, or the same one when the contract or the meaning of the field allows no other. */
function anotherValue(leaf: unknown, path: string): unknown {
  if ([...LISTED, ...DERIVED, ...REFERENCES].includes(path)) return leaf;
  const closed = closedValues(path);
  if (closed.length > 0) return closed.find((value) => value !== leaf) ?? leaf;
  if (typeof leaf === "string") return markerFor(path, 999);
  if (typeof leaf === "number") return leaf + 1;
  return typeof leaf === "boolean" ? !leaf : leaf;
}

describe("AC-11: the simple report shows nothing it does not list", () => {
  const { marked, markers } = markResult(sample);

  test("AC-11: the sample has every field of the contract", () => {
    expect([...new Set(valuePaths(sample))].sort()).toEqual([...contractPaths.keys()].sort());
  });

  test("AC-11: no marker is in it, and it is exactly the expected report", () => {
    const simple = buildReportModel(marked, "simple");
    const text = JSON.stringify(simple);
    expect(markers.filter((marker) => text.includes(marker.text))).toEqual([]);
    expect(simple).toStrictEqual(expectedSimple);
  });

  test("AC-11: the full report has the markers of the fields it lists and no other", () => {
    const text = JSON.stringify(buildReportModel(marked, "full"));
    const missing = markers.filter(({ path, text: marker }) => LISTED_IN_FULL.includes(path) && !text.includes(marker));
    const present = markers.filter((marker) => text.includes(marker.text)).map((marker) => marker.path);
    expect(missing).toEqual([]);
    expect([...new Set(present)].sort()).toEqual(LISTED_IN_FULL);
  });

  test("AC-11: another value in any field it does not list changes nothing", () => {
    const before = JSON.stringify(buildReportModel(sample, "simple"));
    const paths: string[] = [];
    mapLeaves(sample, (_leaf, path) => paths.push(path));
    const kept = new Set<string>();
    const leaking = paths.filter((path, target) => {
      let index = 0;
      let isChanged = false;
      const changed = mapLeaves(sample, (leaf, at) => {
        if (index++ !== target) return leaf;
        const value = anotherValue(leaf, at);
        isChanged = value !== leaf;
        return value;
      });
      if (!isChanged) kept.add(path);
      return JSON.stringify(buildReportModel(asResult(changed), "simple")) !== before;
    });
    expect(leaking).toEqual([]);
    // Every other field was really changed, one added to the contract later included.
    expect([...kept].sort()).toEqual([...LISTED, ...DERIVED, ...REFERENCES, ...CONSTANTS].sort());
  });
});
