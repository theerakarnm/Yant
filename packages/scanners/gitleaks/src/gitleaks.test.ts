import { expect, test } from "bun:test";
import { gitleaks } from "./index.ts";

test.each([
  ["private-key", "critical", "high"],
  ["aws-access-token", "critical", "high"],
  ["github-pat", "high", "high"],
  ["a-rule-nobody-wrote-text-for", "high", "high"],
  ["generic-api-key", "high", "medium"],
  ["gcp-api-key", "high", "medium"],
  ["jwt", "high", "medium"],
])("%s is %s with %s confidence", (ruleId, severity, confidence) => {
  const meta = gitleaks.describe({ ruleId, path: "a.ts", properties: {} });
  expect(meta).toMatchObject({ category: "security", severity, confidence });
  expect(meta.titleTh).toMatch(/[ก-๙]/);
  expect(meta.impactTh).toMatch(/[ก-๙]/);
});

const context = { sourceDir: "source", sourceRoot: "/work/source", reportPath: "/reports/a.sarif" };
const stack = {
  languages: [],
  frameworks: [],
  databases: [],
  authProviders: [],
  deployTargets: [],
  hasDocker: false,
};
const output = (stderr: string, report = "") => ({ exitCode: 0, stdout: "", stderr, report });

test.each([
  ["all bytes", "INF scanned ~100 bytes (100 bytes) in 1ms", undefined],
  ["a gap", "INF scanned ~60 bytes (60 bytes) in 1ms", "gitleaks skipped files with 40 of 100 bytes."],
  ["no count", "", "gitleaks did not say how much it scanned."],
])("coverage: %s", (_name, stderr, note) => {
  const coverage = gitleaks.coverage?.(output(stderr), { stack, dependencyFiles: [], totalBytes: 100 }, context);
  // A file gitleaks skips by its own rules never fails the stage.
  expect(coverage).toEqual(note === undefined ? undefined : { status: "ok", note });
});

test("an end column of 0 becomes unknown", () => {
  expect(gitleaks.toSarif(output("", '{"region":{"startLine":2,"endColumn":0}}'), context)).toEqual({
    region: { startLine: 2 },
  });
});
