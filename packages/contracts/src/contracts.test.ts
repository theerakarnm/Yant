import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { auditResultV1Schema, findingSchema, jobManifestV1Schema, renderJsonSchemas } from "./index.ts";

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
  evidenceIds: ["e1"],
};
const okStage = { stage: "B2.gitleaks", toolVersion: "1", status: "ok", durationMs: 1, costUsd: 0 };
const result = {
  schemaVersion: 1,
  jobId,
  tier: "basic",
  engineVersion: "0.0.0",
  contentHash: "0".repeat(64),
  stack: { languages: [], frameworks: [], databases: [], authProviders: [], deployTargets: [], hasDocker: false },
  stages: [okStage],
  evidence: [{ id: "e1", tool: "gitleaks", ruleId: "github-pat", location }],
  findings: [finding],
  score: {
    categories: { security: 80, performance: null, quality: null, readiness: null },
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

// Every payload runs through Zod and through the exported JSON Schema, so the two cannot drift apart.
const exported = renderJsonSchemas();
const fromFile = (name: string) => z.fromJSONSchema(JSON.parse(exported[name] ?? "{}"));
const resultFromJson = fromFile("audit-result.v1.json");
const manifestFromJson = fromFile("job-manifest.v1.json");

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
  ])("accepts %s", (_name, payload) => {
    expect(auditResultV1Schema.safeParse(payload).error).toBeUndefined();
    expect(resultFromJson.safeParse(payload).success).toBe(true);
  });

  test.each([
    ["a string schemaVersion", { ...result, schemaVersion: "1" }],
    ["an unknown key", { ...result, extra: true }],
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
    ["an unknown key in a location without a line", withFinding({ location: { path, column: 1 } })],
    ["a data date that is not a datetime", withStage({ dataPublishedAt: "2026-01-01" })],
    ["a data date that is a number", withStage({ dataPublishedAt: 1767225600 })],
    ["an unknown key in a package", withPackage({ license: "MIT" })],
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
});

describe("JobManifestV1", () => {
  test("accepts the sample", () => {
    expect(jobManifestV1Schema.safeParse(manifest).success).toBe(true);
    expect(manifestFromJson.safeParse(manifest).success).toBe(true);
  });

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

test("the committed JSON Schema files match the contracts", () => {
  for (const [name, text] of Object.entries(exported)) {
    expect(readFileSync(new URL(`../schemas/${name}`, import.meta.url), "utf8"), `run "bun run schema"`).toBe(text);
  }
});
