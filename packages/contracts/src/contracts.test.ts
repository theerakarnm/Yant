import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import {
  AUDIT_FAILURE_CODES,
  type AuditResultV1,
  auditFailureV1Schema,
  auditResultV1Schema,
  findingSchema,
  type JobManifestV1,
  jobManifestV1Schema,
  jobOutputV1Schema,
  locationSchema,
  renderJsonSchemas,
  reportModelV1Schema,
} from "./index.ts";

const jobId = "3f0c9c1e-6d1f-4c53-9a39-0f6d6f1f2a10";
const manifest = {
  schemaVersion: 1,
  jobId,
  tier: "basic",
  stage: "scan",
  inputKey: "in/app",
  outputKey: "out/result.json",
  budget: { maxMinutes: 10 },
};
const location = { path: "src/a.ts", startLine: 3, endLine: 3 };
const finding = {
  id: "f1",
  jobId,
  fingerprint: "abc",
  category: "security",
  severity: "high",
  confidence: "high",
  sources: [{ tool: "gitleaks", ruleId: "github-pat" }],
  location,
  status: "open",
  triagedBy: "tool",
  titleTh: "หัวข้อ",
  impactTh: "ผลกระทบ",
  genericTitleTh: "หัวข้อทั่วไป",
  genericImpactTh: "ผลกระทบทั่วไป",
  evidenceIds: ["e1"],
};
const okStage = { stage: "B2.gitleaks", toolVersion: "1", status: "ok", durationMs: 1, costUsd: 0 };
const result = {
  schemaVersion: 1,
  kind: "audit-result",
  jobId,
  tier: "basic",
  engineVersion: "0.0.0",
  fingerprintVersion: 1,
  scoringVersion: 1,
  contentHash: "0".repeat(64),
  stack: { languages: [], frameworks: [], databases: [], authProviders: [], deployTargets: [], hasDocker: false },
  stages: [okStage],
  evidence: [{ id: "e1", tool: "gitleaks", ruleId: "github-pat", location }],
  findings: [finding],
  score: {
    categories: { security: 80, performance: null, quality: null, readiness: null },
    overall: 80,
    light: "amber",
    complete: true,
  },
  startedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: "2026-01-01T00:00:01.000Z",
};
const withFinding = (patch: object) => ({ ...result, findings: [{ ...finding, ...patch }] });
const withPath = (path: string) => withFinding({ location: { ...location, path } });
const pkg = { ecosystem: "npm", name: "@scope/a", version: "1.0.0", cves: ["CVE-2026-0001"], developmentOnly: false };
const withPackage = (patch: object) => withFinding({ package: { ...pkg, ...patch } });
const withStage = (patch: object) => ({ ...result, stages: [{ ...okStage, ...patch }] });
const { path } = location;
const pathOnly = { path };

const codeEvidence = { ...location, text: "x" };
const fix = { summaryTh: "สรุป", stepsTh: ["ขั้นตอน"], effort: "S" };
/** Every optional field and every variant of a union at least once. */
const fullResult = {
  ...result,
  projectLabel: "ร้านค้า",
  stages: [
    { ...okStage, dataPublishedAt: "2026-01-01T00:00:00Z", coverageNote: "x" },
    { ...okStage, status: "failed", coverageNote: "x" },
  ],
  evidence: [...result.evidence, { id: "e2", tool: "osv", ruleId: "GHSA-1", location: pathOnly }],
  findings: [
    { ...finding, cwe: "CWE-798", asvs: ["V2.1.1"], fix, codeEvidence },
    { ...finding, location: pathOnly, package: { ...pkg, fixedVersion: "1.0.1" } },
    { ...finding, evidenceIds: [], codeEvidence },
  ],
};
const limits = {
  maxArchiveBytes: 1,
  maxEntries: 2,
  maxFiles: 3,
  maxTotalBytes: 4,
  maxFileBytes: 5,
  maxPathBytes: 6,
  maxPathDepth: 7,
  maxExtractSeconds: 8,
};
const fullManifest = {
  ...manifest,
  model: "vendor/model",
  budget: { maxMinutes: 0.5, maxUsd: 0 },
  limits,
  projectLabel: "ร้านค้า",
};

/** One copy of the payload for each object inside it, in which that object has a key no schema declares. */
function withUnknownKeys(payload: object): [string, object][] {
  const objectPaths = (value: unknown, at: string[]): string[][] => {
    if (typeof value !== "object" || value === null) return [];
    const inner = Object.entries(value).flatMap(([key, child]) => objectPaths(child, [...at, key]));
    return Array.isArray(value) ? inner : [at, ...inner];
  };
  return objectPaths(payload, []).map((at) => {
    const copy = structuredClone(payload);
    const target = at.reduce<object>((parent, key) => Reflect.get(parent, key), copy);
    Object.assign(target, { unknownKey: { nested: true } });
    return [at.join(".") || "the root", copy];
  });
}

// Every payload runs through Zod and through the exported JSON Schema, so the two cannot drift apart.
const exported = renderJsonSchemas();
const fromFile = (name: string) => z.fromJSONSchema(JSON.parse(exported[name] ?? "{}"));
const resultFromJson = fromFile("audit-result.v1.json");
const manifestFromJson = fromFile("job-manifest.v1.json");
const failureFromJson = fromFile("audit-failure.v1.json");
const outputFromJson = fromFile("job-output.v1.json");
const reportFromJson = fromFile("report-model.v1.json");

describe("AuditResultV1", () => {
  test.each([
    ["the sample", result],
    ["a null light", { ...result, score: { ...result.score, light: null, complete: false } }],
    ["a failed stage with a note", { ...result, stages: [{ ...okStage, status: "failed", coverageNote: "x" }] }],
    ["an ok stage with a note", { ...result, stages: [{ ...okStage, coverageNote: "2 files skipped" }] }],
    ["codeEvidence without evidenceIds", withFinding({ evidenceIds: [], codeEvidence: { ...location, text: "x" } })],
    ["a location without a line", withFinding({ location: { path } })],
    ["evidence without a line", { ...result, evidence: [{ id: "e1", tool: "t", ruleId: "r", location: { path } }] }],
    ["a data date on an ok stage", withStage({ dataPublishedAt: "2026-01-01T00:00:00Z" })],
    [
      "a data date on a failed stage",
      withStage({ status: "failed", coverageNote: "x", dataPublishedAt: "2026-01-01T00:00:00Z" }),
    ],
    ["a package without a fixed version", withPackage({})],
    ["a package with a fixed version and no CVE", withPackage({ fixedVersion: "1.0.1", cves: [] })],
    [
      "a package on a finding with only codeEvidence",
      {
        ...result,
        findings: [{ ...finding, package: pkg, evidenceIds: [], codeEvidence: { ...location, text: "x" } }],
      },
    ],
    ["an ecosystem nobody listed", withPackage({ ecosystem: "new-one" })],
    [
      "package text at its limits",
      withPackage({
        ecosystem: "e".repeat(32),
        name: "n".repeat(214),
        version: "1".repeat(256),
        fixedVersion: "2".repeat(256),
      }),
    ],
    ["a package name outside ASCII", withPackage({ name: "แพ็กเกจ" })],
    ["dots inside a file name", withPath("a..b/c")],
    ["a backslash and a newline in a file name", withPath("back\\slash\nname.ts")],
    ["an unknown key", { ...result, extra: true }],
    ["an unknown key in a package", withPackage({ license: "MIT" })],
    ["an unknown key in a location without a line", withFinding({ location: { path, column: 1 } })],
    ["every optional field", fullResult],
  ])("accepts %s", (_name, payload) => {
    expect(auditResultV1Schema.safeParse(payload).error).toBeUndefined();
    expect(resultFromJson.safeParse(payload).success).toBe(true);
  });

  test.each([
    ["a string schemaVersion", { ...result, schemaVersion: "1" }],
    ["a failed stage without a note", { ...result, stages: [{ ...okStage, status: "failed" }] }],
    ["a finding without any evidence", withFinding({ evidenceIds: [] })],
    ["an absolute path", withPath("/etc/passwd")],
    ["a leading ..", withPath("../a")],
    ["a nested ..", withPath("a/../../b")],
    ["a trailing ..", withPath("a/..")],
    ["a .. after a newline", withPath("a\n/../b")],
    ["line 0", withFinding({ location: { ...location, startLine: 0 } })],
    ["a startLine without an endLine", withFinding({ location: { path, startLine: 3 } })],
    ["an endLine without a startLine", withFinding({ location: { path, endLine: 3 } })],
    ["a data date that is not a datetime", withStage({ dataPublishedAt: "2026-01-01" })],
    ["a data date that is a number", withStage({ dataPublishedAt: 1767225600 })],
    ["a package without developmentOnly", withPackage({ developmentOnly: undefined })],
    ["developmentOnly as text", withPackage({ developmentOnly: "false" })],
    ["a package without cves", withPackage({ cves: undefined })],
    ["a cve that is not text", withPackage({ cves: [1] })],
    ["an empty ecosystem", withPackage({ ecosystem: "" })],
    ["an ecosystem over 32 characters", withPackage({ ecosystem: "e".repeat(33) })],
    ["an empty package name", withPackage({ name: "" })],
    ["a package name over 214 characters", withPackage({ name: "n".repeat(215) })],
    ["a newline in a package name", withPackage({ name: "a\n" })],
    ["an escape character in a version", withPackage({ version: "1\u001b[2J" })],
    ["a version over 256 characters", withPackage({ version: "1".repeat(257) })],
    ["a C1 control character in a fixed version", withPackage({ fixedVersion: "1\u0085" })],
    ["an empty fixed version", withPackage({ fixedVersion: "" })],
    ["an unknown severity", withFinding({ severity: "urgent" })],
    ["a score above 100", { ...result, score: { ...result.score, categories: { security: 101 } } }],
  ])("rejects %s", (_name, payload) => {
    expect(auditResultV1Schema.safeParse(payload).success).toBe(false);
    expect(resultFromJson.safeParse(payload).success).toBe(false);
  });

  test("rejects reversed lines (Zod only)", () => {
    expect(findingSchema.safeParse({ ...finding, location: { ...location, endLine: 2 } }).success).toBe(false);
  });

  // A refinement has no JSON Schema equivalent, so a reader without Zod does not notice reversed lines.
  test("the exported JSON Schema accepts reversed lines", () => {
    expect(resultFromJson.safeParse(withFinding({ location: { ...location, endLine: 2 } })).success).toBe(true);
  });

  test("the sample with every field has an object at every level", () => {
    expect(withUnknownKeys(fullResult).map(([at]) => at)).toEqual([
      "the root",
      "stack",
      "stages.0",
      "stages.1",
      "evidence.0",
      "evidence.0.location",
      "evidence.1",
      "evidence.1.location",
      "findings.0",
      "findings.0.sources.0",
      "findings.0.location",
      "findings.0.fix",
      "findings.0.codeEvidence",
      "findings.1",
      "findings.1.sources.0",
      "findings.1.location",
      "findings.1.package",
      "findings.2",
      "findings.2.sources.0",
      "findings.2.location",
      "findings.2.codeEvidence",
      "score",
      "score.categories",
    ]);
  });

  test.each(withUnknownKeys(fullResult))("AC-25: ignores an unknown key in %s and keeps the rest", (_at, payload) => {
    expect(auditResultV1Schema.parse(payload)).toStrictEqual(fullResult as AuditResultV1);
    expect(resultFromJson.safeParse(payload).success).toBe(true);
  });
});

describe.each([
  ["AuditResultV1", auditResultV1Schema, resultFromJson, result],
  ["JobManifestV1", jobManifestV1Schema, manifestFromJson, manifest],
] as const)("the label in %s", (_schema, schema, fromJson, payload) => {
  test.each([
    ["one character", "a"],
    ["120 characters", "ก".repeat(120)],
  ])("accepts %s", (_name, projectLabel) => {
    expect(schema.parse({ ...payload, projectLabel }).projectLabel).toBe(projectLabel);
    expect(fromJson.safeParse({ ...payload, projectLabel }).success).toBe(true);
  });

  test.each([
    ["an empty text", ""],
    ["121 characters", "ก".repeat(121)],
    ["a newline", "a\nb"],
    ["an escape character", "a\u001b[2J"],
    ["a C1 control character", "a\u0085"],
    ["a number", 1],
    ["null", null],
  ])("rejects %s", (_name, projectLabel) => {
    const { error } = schema.safeParse({ ...payload, projectLabel });
    expect(error?.issues.map((issue) => issue.path)).toEqual([["projectLabel"]]);
    expect(fromJson.safeParse({ ...payload, projectLabel }).success).toBe(false);
  });
});

describe("the fields every result has", () => {
  const change = (at: string[], value: unknown) => {
    const copy = structuredClone(result);
    const parent = at.slice(0, -1).reduce<object>((object, key) => Reflect.get(object, key), copy);
    Reflect.set(parent, at.at(-1) as string, value);
    return copy;
  };
  const both = (payload: unknown) => ({
    issues: auditResultV1Schema.safeParse(payload).error?.issues.map((issue) => issue.path.map(String)),
    json: resultFromJson.safeParse(JSON.parse(JSON.stringify(payload))).success,
  });
  const versions = [["fingerprintVersion"], ["scoringVersion"]];

  test.each([
    ...versions.map((at) => [at, 2] as const),
    ...[null, 0, 100, 99.9].map((value) => [["score", "overall"], value] as const),
  ])("accepts %j as %j", (at, value) => {
    const payload = change([...at], value);
    expect(auditResultV1Schema.parse(payload)).toStrictEqual(payload as AuditResultV1);
    expect(both(payload)).toEqual({ issues: undefined, json: true });
  });

  test.each([
    ...[undefined, null, "audit-failure", "report-model", "Audit-Result"].map((value) => [["kind"], value] as const),
    ...versions.flatMap((at) => [undefined, null, 0, -1, 1.5, "1"].map((value) => [at, value] as const)),
    ...[undefined, -1, 100.1, "80"].map((value) => [["score", "overall"], value] as const),
  ])("rejects %j as %j", (at, value) => {
    expect(both(change([...at], value))).toEqual({ issues: [[...at]], json: false });
  });

  test.each(
    ["genericTitleTh", "genericImpactTh"].flatMap((name) => [undefined, null, "", 1].map((value) => [name, value])),
  )("rejects %s as %j", (name, value) => {
    // The union reports the finding, so the field is read from one of its variants.
    const { error } = findingSchema.options[0].safeParse({ ...finding, [String(name)]: value });
    expect(error?.issues.map((issue) => issue.path)).toEqual([[String(name)]]);
    expect(both(withFinding({ [String(name)]: value }))).toMatchObject({ issues: expect.any(Array), json: false });
  });
});

describe("a location", () => {
  const both = (value: unknown) => [
    locationSchema.safeParse(value).data,
    resultFromJson.safeParse(withFinding({ location: value })).success,
  ];

  test.each([
    ["only a path", pathOnly],
    ["a path and both lines", location],
  ])("keeps %s", (_name, value) => {
    expect(both(value)).toStrictEqual([value, true]);
    // The lines must survive a field that a newer engine added. The variant without lines would drop them.
    expect(both({ ...value, column: 1 })).toStrictEqual([value, true]);
  });

  test.each([
    ["only a startLine", { path, startLine: 3 }],
    ["only an endLine", { path, endLine: 3 }],
    ["a startLine that is null", { path, startLine: null, endLine: 3 }],
    ["lines that are null", { path, startLine: null, endLine: null }],
    ["a line that is text", { path, startLine: "3", endLine: 3 }],
    ["no path", { startLine: 3, endLine: 3 }],
  ])("rejects %s", (_name, value) => {
    expect(both(value)).toEqual([undefined, false]);
    expect(both({ ...value, column: 1 })).toEqual([undefined, false]);
  });
});

// A reader that ignores unknown keys could take the broken half of a payload for the simpler variant.
describe("a broken variant is not read as the simpler one", () => {
  test.each([
    ["codeEvidence without text", withFinding({ codeEvidence: location })],
    ["codeEvidence that is null", withFinding({ codeEvidence: null })],
    ["evidenceIds with an empty id", withFinding({ evidenceIds: [""], codeEvidence })],
    ["an ok stage with an empty note", withStage({ coverageNote: "" })],
    ["a skipped stage with a note that is null", withStage({ status: "skipped", coverageNote: null })],
    ["a stage without a status", withStage({ status: undefined, coverageNote: "x" })],
  ])("%s", (_name, payload) => {
    expect(auditResultV1Schema.safeParse(payload).success).toBe(false);
    expect(resultFromJson.safeParse(payload).success).toBe(false);
  });
});

describe("JobManifestV1", () => {
  test("accepts the sample", () => {
    expect(jobManifestV1Schema.safeParse(manifest).success).toBe(true);
    expect(manifestFromJson.safeParse(manifest).success).toBe(true);
  });

  test.each([
    ["every optional field", fullManifest],
    ["limits without any key", { ...manifest, limits: {} }],
    ["one limit", { ...manifest, limits: { maxFiles: 10 } }],
  ])("accepts %s", (_name, payload) => {
    expect(jobManifestV1Schema.parse(payload)).toStrictEqual(payload as JobManifestV1);
    expect(manifestFromJson.safeParse(payload).success).toBe(true);
  });

  test.each(withUnknownKeys(fullManifest))("AC-25: rejects an unknown key in %s", (_at, payload) => {
    expect(jobManifestV1Schema.safeParse(payload).success).toBe(false);
    expect(manifestFromJson.safeParse(payload).success).toBe(false);
  });

  test.each([[null], [[]], ["1"]])("rejects %j as limits", (limits) => {
    const { error } = jobManifestV1Schema.safeParse({ ...manifest, limits });
    expect(error?.issues.map((issue) => issue.path)).toEqual([["limits"]]);
    expect(manifestFromJson.safeParse({ ...manifest, limits }).success).toBe(false);
  });

  const badLimits = [0, -1, 1.5, "10", null, 2 ** 53];
  test.each(Object.keys(limits).flatMap((name) => badLimits.map((value) => [name, value] as const)))(
    "rejects the limit %s of %j",
    (name, value) => {
      const payload = { ...manifest, limits: { [name]: value } };
      const result = jobManifestV1Schema.safeParse(payload);
      expect(result.error?.issues.map((issue) => issue.path)).toEqual([["limits", name]]);
      expect(manifestFromJson.safeParse(payload).success).toBe(false);
    },
  );

  test.each([
    ["a credential field", { ...manifest, apiKey: "x" }],
    ["a job id that is not a uuid", { ...manifest, jobId: "job-1" }],
    ["an unknown stage", { ...manifest, stage: "build" }],
    ["a zero budget", { ...manifest, budget: { maxMinutes: 0 } }],
    ["a missing outputKey", { ...manifest, outputKey: undefined }],
  ])("rejects %s", (_name, payload) => {
    expect(jobManifestV1Schema.safeParse(payload).success).toBe(false);
    expect(manifestFromJson.safeParse(JSON.parse(JSON.stringify(payload))).success).toBe(false);
  });
});

const failure = {
  schemaVersion: 1,
  kind: "audit-failure",
  jobId,
  engineVersion: "0.0.0",
  code: "zip_too_large",
  message: "The zip file is too large.",
  messageTh: "ไฟล์ zip ใหญ่เกินไป",
  failedAt: "2026-01-01T00:00:01.000Z",
};
const fullFailure = { ...failure, limit: { name: "maxArchiveBytes", max: 100 } };

describe("AuditFailureV1", () => {
  test.each([
    ["the sample", failure],
    ["a limit", fullFailure],
    ["a limit that is not whole", { ...failure, limit: { name: "maxMinutes", max: 0.5 } }],
    ["a code of a newer engine", { ...failure, code: "a_code_2" }],
  ])("accepts %s", (_name, payload) => {
    expect(auditFailureV1Schema.parse(payload) as unknown).toStrictEqual(payload);
    expect(failureFromJson.safeParse(payload).success).toBe(true);
  });

  test.each(withUnknownKeys(fullFailure))("ignores an unknown key in %s", (_at, payload) => {
    expect(auditFailureV1Schema.parse(payload) as unknown).toStrictEqual(fullFailure);
    expect(failureFromJson.safeParse(payload).success).toBe(true);
  });

  test.each([
    ...Object.keys(failure).map((key) => [[key], undefined] as const),
    [["schemaVersion"], 2],
    [["kind"], "audit-result"],
    [["jobId"], "job-1"],
    ...["", "Zip", "1a", "zip-empty", "zip empty", "zip_empty\n", null].map((code) => [["code"], code] as const),
    [["message"], ""],
    [["messageTh"], ""],
    ...["2026-01-01", "2026-01-01T07:00:00+07:00", 1767225600].map((at) => [["failedAt"], at] as const),
    [["limit"], null],
    [["limit", "name"], ""],
    ...[0, -1, "1", null, undefined].map((max) => [["limit", "max"], max] as const),
  ] as [string[], unknown][])("rejects %j as %j", (at, value) => {
    const [key = "", inner] = at;
    const payload = { ...failure, [key]: inner ? { ...fullFailure.limit, [inner]: value } : value };
    expect(auditFailureV1Schema.safeParse(payload).error?.issues.map((issue) => issue.path)).toEqual([at]);
    expect(failureFromJson.safeParse(JSON.parse(JSON.stringify(payload))).success).toBe(false);
  });

  test("every known code is listed once and is valid", () => {
    expect([...AUDIT_FAILURE_CODES] as string[]).toEqual([
      "input_not_zip",
      "zip_empty",
      "zip_too_large",
      "zip_truncated",
      "zip_corrupt",
      "zip_encrypted",
      "zip_unsupported_method",
      "zip_unsafe_path",
      "zip_path_too_long",
      "zip_too_many_entries",
      "zip_inconsistent",
      "zip_duplicate_name",
      "zip_case_collision",
      "input_too_many_files",
      "input_too_large",
      "input_no_files",
      "input_timeout",
    ]);
    for (const code of AUDIT_FAILURE_CODES) {
      expect(auditFailureV1Schema.safeParse({ ...failure, code }).success, code).toBe(true);
    }
  });
});

describe("JobOutputV1", () => {
  test.each([
    ["a result", fullResult],
    ["a failure", fullFailure],
  ])("reads %s", (_name, payload) => {
    expect(jobOutputV1Schema.parse(payload) as unknown).toStrictEqual(payload);
    expect(outputFromJson.safeParse(payload).success).toBe(true);
  });

  test("kind decides, and the fields of the other payload are dropped", () => {
    const { kind, ...rest } = fullFailure;
    expect(jobOutputV1Schema.parse({ ...rest, ...fullResult }) as unknown).toStrictEqual(fullResult);
    expect(jobOutputV1Schema.parse({ ...fullResult, ...rest, kind }) as unknown).toStrictEqual(fullFailure);
  });

  test.each([
    ["a result without findings", { ...fullFailure, ...result, findings: undefined }],
    ["a result with a broken finding", { ...fullFailure, ...withFinding({ severity: "urgent" }) }],
    ["a failure without a code", { ...result, ...fullFailure, code: undefined }],
    ["a failure called a result", { ...failure, kind: "audit-result" }],
    ["a result called a failure", { ...result, kind: "audit-failure" }],
    ["no kind", { ...fullFailure, ...result, kind: undefined }],
    ["a report", { ...result, kind: "report-model" }],
    ["an empty object", {}],
    ["null", null],
    ["a list", [result]],
  ])("rejects %s", (_name, payload) => {
    expect(jobOutputV1Schema.safeParse(payload).success).toBe(false);
    expect(outputFromJson.safeParse(JSON.parse(JSON.stringify(payload))).success).toBe(false);
  });
});

const bySeverity = { critical: 0, high: 1, medium: 0, low: 0, info: 2 };
const gaps = { failed: 1, timeout: 0, skipped: 2, partial: 0 };
const unchecked = (category: string) => ({ category, assessed: false, openFindings: null });
const topFinding = { titleTh: "หัวข้อ", impactTh: "ผลกระทบ" };
const simpleReport = {
  schemaVersion: 1,
  kind: "report-model",
  tier: "simple",
  cover: { projectLabel: "ร้านค้า", auditedAt: "2026-01-01T00:00:01.000Z", light: "amber" },
  summary: {
    score: 80,
    bySeverity,
    categories: [
      { category: "security", assessed: true, openFindings: 3 },
      unchecked("performance"),
      unchecked("quality"),
      unchecked("readiness"),
    ],
  },
  topFindings: [topFinding],
  scope: { method: "automated-static-scan", complete: false, gaps },
};
const reportFinding = {
  fingerprint: "abc",
  category: "security",
  severity: "high",
  confidence: "high",
  status: "false_positive",
  titleTh: "หัวข้อ",
  impactTh: "ผลกระทบ",
  location,
  evidence: [
    { tool: "gitleaks", ruleId: "github-pat", location },
    { tool: "osv", ruleId: "GHSA-1", location: pathOnly },
  ],
  package: { ...pkg, fixedVersion: "1.0.1" },
  cwe: "CWE-798",
  fix,
};
const fullReport = {
  schemaVersion: 1,
  kind: "report-model",
  tier: "full",
  cover: { ...simpleReport.cover, contentHash: "0".repeat(64) },
  summary: {
    score: 80,
    bySeverity,
    categories: [
      { category: "security", assessed: true, openFindings: 3, score: 80 },
      { ...unchecked("performance"), score: null },
      { ...unchecked("quality"), score: null },
      { ...unchecked("readiness"), score: null },
    ],
  },
  findings: [reportFinding],
  scope: {
    ...simpleReport.scope,
    engineVersion: "0.0.0",
    fingerprintVersion: 1,
    scoringVersion: 1,
    tools: [
      { stage: "B2.gitleaks", toolVersion: "1", status: "ok" },
      {
        stage: "B2.osv",
        toolVersion: "1",
        status: "failed",
        dataPublishedAt: "2026-01-01T00:00:00Z",
        coverageNote: "x",
      },
    ],
  },
};

describe("ReportModelV1", () => {
  const { projectLabel: _label, ...unlabeled } = simpleReport.cover;
  const { package: _package, cwe: _cwe, fix: _fix, ...plainFinding } = reportFinding;
  const both = (payload: unknown) => [
    reportModelV1Schema.safeParse(payload).data as unknown,
    reportFromJson.safeParse(JSON.parse(JSON.stringify(payload))).success,
  ];

  test.each([
    ["a simple report", simpleReport],
    ["a full report", fullReport],
    ["a simple report without a label", { ...simpleReport, cover: unlabeled }],
    ["no verdict and no score", { ...simpleReport, cover: { ...unlabeled, light: null } }],
    ["no top finding", { ...simpleReport, topFindings: [] }],
    ["three top findings", { ...simpleReport, topFindings: [topFinding, topFinding, topFinding] }],
    ["a full report without findings", { ...fullReport, findings: [] }],
    ["a finding without its optional fields", { ...fullReport, findings: [{ ...plainFinding, location: pathOnly }] }],
  ])("accepts %s", (_name, payload) => {
    expect(both(payload)).toStrictEqual([payload, true]);
  });

  test.each(withUnknownKeys(simpleReport))("a simple report ignores an unknown key in %s", (_at, payload) => {
    expect(both(payload)).toStrictEqual([simpleReport, true]);
  });

  test.each(withUnknownKeys(fullReport))("a full report ignores an unknown key in %s", (_at, payload) => {
    expect(both(payload)).toStrictEqual([fullReport, true]);
  });

  test("paid fields in a simple report are gone after parsing", () => {
    const mixed = {
      ...fullReport,
      ...simpleReport,
      cover: { ...fullReport.cover, ...simpleReport.cover },
      summary: { ...fullReport.summary, categories: fullReport.summary.categories },
      topFindings: [{ ...reportFinding, ...topFinding }],
      scope: { ...fullReport.scope, ...simpleReport.scope },
    };
    expect(both(mixed)).toStrictEqual([simpleReport, true]);
  });

  test("a simple report has these fields and no other, optional ones included", () => {
    const keysOf = (schema: z.core.JSONSchema.BaseSchema, at: string): string[] => {
      const variants = [...(schema.oneOf ?? []), ...(schema.anyOf ?? []), ...(schema.prefixItems ?? [])];
      const items =
        schema.items && typeof schema.items === "object" && !Array.isArray(schema.items) ? [schema.items] : [];
      const inner = [...variants, ...items].flatMap((part) => (typeof part === "object" ? keysOf(part, at) : []));
      const own = Object.entries(schema.properties ?? {}).flatMap(([key, value]) => {
        const path = at === "" ? key : `${at}.${key}`;
        return typeof value === "object" ? [path, ...keysOf(value, path)] : [path];
      });
      return [...own, ...inner];
    };
    const [simple] = reportModelV1Schema.options;
    expect([...new Set(keysOf(z.toJSONSchema(simple, { io: "input" }), ""))].sort()).toEqual([
      "cover",
      "cover.auditedAt",
      "cover.light",
      "cover.projectLabel",
      "kind",
      "schemaVersion",
      "scope",
      "scope.complete",
      "scope.gaps",
      "scope.gaps.failed",
      "scope.gaps.partial",
      "scope.gaps.skipped",
      "scope.gaps.timeout",
      "scope.method",
      "summary",
      "summary.bySeverity",
      "summary.bySeverity.critical",
      "summary.bySeverity.high",
      "summary.bySeverity.info",
      "summary.bySeverity.low",
      "summary.bySeverity.medium",
      "summary.categories",
      "summary.categories.assessed",
      "summary.categories.category",
      "summary.categories.openFindings",
      "summary.score",
      "tier",
      "topFindings",
      "topFindings.impactTh",
      "topFindings.titleTh",
    ]);
  });

  const withSummary = (patch: object) => ({ ...simpleReport, summary: { ...simpleReport.summary, ...patch } });
  const withFullSummary = (patch: object) => ({ ...fullReport, summary: { ...fullReport.summary, ...patch } });
  const withCover = (patch: object) => ({ ...simpleReport, cover: { ...simpleReport.cover, ...patch } });
  const withScope = (patch: object) => ({ ...simpleReport, scope: { ...simpleReport.scope, ...patch } });
  const withFullScope = (patch: object) => ({ ...fullReport, scope: { ...fullReport.scope, ...patch } });
  const withReportFinding = (patch: object) => ({ ...fullReport, findings: [{ ...reportFinding, ...patch }] });
  const [first, ...others] = simpleReport.summary.categories;
  const [firstFull, secondFull, ...otherFull] = fullReport.summary.categories;

  test.each([
    ["a simple report called full", { ...simpleReport, tier: "full" }],
    ["a full report called simple", { ...fullReport, tier: "simple" }],
    ["a full report with broken findings", { ...fullReport, ...{ topFindings: [], findings: null } }],
    ["an audit tier", { ...fullReport, ...simpleReport, tier: "basic" }],
    ["no tier", { ...fullReport, ...simpleReport, tier: undefined }],
    ["another kind", { ...simpleReport, kind: "audit-result" }],
    ["a newer schemaVersion", { ...simpleReport, schemaVersion: 2 }],
    ["four top findings", { ...simpleReport, topFindings: Array(4).fill(topFinding) }],
    ["a top finding without a text", { ...simpleReport, topFindings: [{ ...topFinding, titleTh: "" }] }],
    ["a missing light", withCover({ light: undefined })],
    ["an unknown light", withCover({ light: "blue" })],
    ["a date with an offset", withCover({ auditedAt: "2026-01-01T07:00:00+07:00" })],
    ["an empty label", withCover({ projectLabel: "" })],
    ["a label that is null", withCover({ projectLabel: null })],
    ["a missing score", withSummary({ score: undefined })],
    ["a score above 100", withSummary({ score: 101 })],
    ["a severity without a count", withSummary({ bySeverity: { ...bySeverity, info: undefined } })],
    ["a negative count", withSummary({ bySeverity: { ...bySeverity, high: -1 } })],
    ["a count that is not whole", withSummary({ bySeverity: { ...bySeverity, high: 0.5 } })],
    ["three categories", withSummary({ categories: others })],
    ["five categories", withSummary({ categories: [first, ...others, first] })],
    ["categories in another order", withSummary({ categories: [...others, first] })],
    ["one category twice", withSummary({ categories: [first, first, ...others.slice(1)] })],
    ["an unchecked category with a count", withSummary({ categories: [{ ...first, assessed: false }, ...others] })],
    ["a checked category without a count", withSummary({ categories: [{ ...first, openFindings: null }, ...others] })],
    [
      "an unchecked category with a score",
      withFullSummary({ categories: [firstFull, { ...secondFull, score: 100 }, ...otherFull] }),
    ],
    [
      "a checked category without a score",
      withFullSummary({ categories: [{ ...firstFull, score: null }, secondFull, ...otherFull] }),
    ],
    ["another method", withScope({ method: "manual" })],
    ["gaps without a count", withScope({ gaps: { ...gaps, partial: undefined } })],
    ["gaps as notes", withScope({ gaps: { ...gaps, failed: ["x"] } })],
    ["a full report without a content hash", { ...fullReport, cover: simpleReport.cover }],
    ["a full report without versions", withFullScope({ fingerprintVersion: undefined })],
    ["a failed tool without a note", withFullScope({ tools: [{ stage: "B2.a", toolVersion: "1", status: "failed" }] })],
    ["a finding with half a location", withReportFinding({ location: { path, startLine: 1 } })],
    ["a finding without evidence", withReportFinding({ evidence: undefined })],
    ["evidence with half a location", withReportFinding({ evidence: [{ tool: "t", ruleId: "r", location: {} }] })],
    ["a finding with a broken package", withReportFinding({ package: { name: "a" } })],
  ])("rejects %s", (_name, payload) => {
    expect(both(payload)).toEqual([undefined, false]);
  });
});

describe.each<[string, z.ZodType, z.ZodType, (projectLabel: string) => object, string[]]>([
  [
    "the manifest",
    jobManifestV1Schema,
    manifestFromJson,
    (projectLabel) => ({ ...manifest, projectLabel }),
    ["projectLabel"],
  ],
  [
    "the result",
    auditResultV1Schema,
    resultFromJson,
    (projectLabel) => ({ ...result, projectLabel }),
    ["projectLabel"],
  ],
  ...[simpleReport, fullReport].map(
    (report): [string, z.ZodType, z.ZodType, (projectLabel: string) => object, string[]] => [
      `the ${report.tier} report`,
      reportModelV1Schema,
      reportFromJson,
      (projectLabel) => ({ ...report, cover: { ...report.cover, projectLabel } }),
      ["cover", "projectLabel"],
    ],
  ),
])("AC-31: the label in %s", (_payload, schema, fromJson, withLabel, at) => {
  const both = (label: string) => ({
    issues: schema.safeParse(withLabel(label)).error?.issues.map((issue) => issue.path),
    json: fromJson.safeParse(withLabel(label)).success,
  });

  test.each([
    ["C0 control characters", 0x00, 0x1f],
    ["DEL and C1 control characters", 0x7f, 0x9f],
    ["the Arabic letter mark", 0x061c, 0x061c],
    ["the left-to-right and right-to-left marks", 0x200e, 0x200f],
    ["bidirectional embeddings and overrides", 0x202a, 0x202e],
    ["bidirectional isolates", 0x2066, 0x2069],
    ["the line and paragraph separators", 0x2028, 0x2029],
  ])("AC-31: rejects %s anywhere in the text", (_name, first, last) => {
    for (let code = first; code <= last; code++) {
      const character = String.fromCharCode(code);
      for (const label of [`a${character}b`, `${character}a`, `a${character}`, character]) {
        expect(both(label), `U+${code.toString(16)}`).toEqual({ issues: [at], json: false });
      }
    }
  });

  test.each([
    ["a space", " "],
    ["120 spaces", " ".repeat(120)],
    ["a no-break space and an ideographic space", "\u00a0\u3000"],
  ])("AC-31: rejects a label of only %s", (_name, label) => {
    expect(both(label)).toEqual({ issues: [at], json: false });
  });

  test.each([
    ["Thai text", "ร้านค้า น้ำใจ"],
    ["an emoji with U+200D", "\u{1f469}\u200d\u{1f4bb}"],
    ["U+200C inside text", "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645"],
    ["Hebrew and Arabic text", "\u05e9\u05dc\u05d5\u05dd \u0633\u0644\u0627\u0645"],
    ["white space around text", " a "],
    ["the neighbours of every rejected range", "~\u00a0\u061b\u061d\u200b\u2010\u2027\u202f\u2065\u206a"],
  ])("AC-31: accepts %s", (_name, label) => {
    expect(both(label)).toEqual({ issues: undefined, json: true });
  });
});

test("the committed JSON Schema files match the contracts", () => {
  const files = readdirSync(new URL("../schemas/", import.meta.url)).sort();
  expect(files).toEqual([
    "audit-failure.v1.json",
    "audit-result.v1.json",
    "job-manifest.v1.json",
    "job-output.v1.json",
    "report-model.v1.json",
  ]);
  expect(Object.keys(exported).sort()).toEqual(files);
  for (const [name, text] of Object.entries(exported)) {
    expect(readFileSync(new URL(`../schemas/${name}`, import.meta.url), "utf8"), `run "bun run schema"`).toBe(text);
  }
});
