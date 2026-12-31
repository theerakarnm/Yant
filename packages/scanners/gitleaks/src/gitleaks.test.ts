import { expect, test } from "bun:test";
import { gitleaks } from "./index.ts";
import { TEXTS } from "./rules.ts";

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

test.each([...Object.keys(TEXTS), "rule-mark"])("the generic texts of %s are the fixed ones", (ruleId) => {
  const properties = { mark: "property-mark" };
  const meta = gitleaks.describe({ ruleId, path: "path-mark/a.ts", properties });
  const plain = gitleaks.describe({ ruleId, path: "b.ts", properties: {} });
  expect(meta.genericTitleTh).toBe(plain.titleTh);
  expect(meta.genericImpactTh).toBe(plain.impactTh);
  expect(`${meta.genericTitleTh} ${meta.genericImpactTh}`).not.toMatch(/mark|gitleaks/i);
});

test("the generic texts of a rule with its own text and of the fallback", () => {
  const generic = (ruleId: string) => {
    const { genericTitleTh, genericImpactTh } = gitleaks.describe({ ruleId, path: "a.ts", properties: {} });
    return [genericTitleTh, genericImpactTh];
  };
  expect(generic("github-pat")).toEqual([
    "พบโทเคน GitHub ในโค้ด",
    "ผู้อื่นอาจอ่านหรือแก้ไขโค้ดใน GitHub ของคุณได้ ควรยกเลิกโทเคนทันที",
  ]);
  expect(generic("a-rule-nobody-wrote-text-for")).toEqual([
    "พบรหัสลับฝังอยู่ในโค้ด",
    "ใครที่เห็นโค้ดนี้อาจนำรหัสไปใช้แทนคุณได้ ควรยกเลิกรหัสเดิม ออกรหัสใหม่ และย้ายไปเก็บนอกโค้ด",
  ]);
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
