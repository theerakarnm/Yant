import { expect, test } from "bun:test";
import { CATEGORIES, type Category, type Finding } from "@yant/contracts";
import { scoreFindings } from "./scoring.ts";

type Scored = Pick<Finding, "category" | "severity" | "confidence" | "status" | "sources">;
const from = (...tools: string[]): Scored["sources"] => tools.map((tool) => ({ tool, ruleId: "rule-a" }));
const finding = (patch: Partial<Scored> = {}): Scored => ({
  category: "security",
  severity: "high",
  confidence: "high",
  status: "open",
  sources: from("tool-a"),
  ...patch,
});
const criticals = (count: number, ...tools: string[]) =>
  Array.from({ length: count }, () => finding({ severity: "critical", sources: from(...tools) }));
const security: Category[] = ["security"];

test.each([
  ["nothing found", [], security, true, 100, "green"],
  ["one critical", [finding({ severity: "critical" })], security, true, 60, "red"],
  ["one high", [finding()], security, true, 80, "amber"],
  ["high with medium confidence", [finding({ confidence: "medium" })], security, true, 88, "amber"],
  ["medium with low confidence", [finding({ severity: "medium", confidence: "low" })], security, true, 97.6, "green"],
  ["info only", [finding({ severity: "info" })], security, true, 100, "green"],
  ["the limit of one tool", criticals(6, "tool-a"), security, true, 50, "red"],
  ["the floor", ["a", "b", "c"].flatMap((tool) => criticals(2, tool)), security, true, 0, "red"],
  ["50 critical packages", criticals(50, "packages"), security, true, 50, "red"],
  [
    "50 critical packages and 2 critical secrets",
    [...criticals(50, "packages"), ...criticals(2, "secrets")],
    security,
    true,
    0,
    "red",
  ],
  [
    "one tool at its limit and another below",
    [...criticals(3, "a"), finding({ sources: from("b") })],
    security,
    true,
    30,
    "red",
  ],
  [
    "findings that name the same tool first",
    [...criticals(1, "a", "b"), ...criticals(1, "a", "c")],
    security,
    true,
    50,
    "red",
  ],
  [
    "findings that name the same tool second",
    [...criticals(1, "a", "c"), ...criticals(1, "b", "c")],
    security,
    true,
    20,
    "red",
  ],
  [
    "one high finding hidden by the limit",
    [...Array(7).fill(finding({ severity: "medium" })), finding()],
    security,
    true,
    50,
    "amber",
  ],
  ["a false positive", [finding({ severity: "critical", status: "false_positive" })], security, true, 100, "green"],
  ["a failed scan", [], [], false, null, null],
  ["a partly failed scan", [], security, false, 100, null],
  ["a critical in a partly failed scan", [finding({ severity: "critical" })], security, false, 60, "red"],
  ["no scanner that applies", [], [], true, null, null],
] as const)("%s", (_name, findings, assessed, complete, score, light) => {
  const card = scoreFindings({ findings, assessed: new Set<Category>(assessed), complete });
  expect(card).toEqual({
    categories: { security: score, performance: null, quality: null, readiness: null },
    overall: score,
    light,
    complete,
  });
});

test("the limit of a tool counts for each category on its own", () => {
  const findings = (["security", "quality"] as const).flatMap((category) => Array(3).fill(finding({ category })));
  const assessed = new Set<Category>(["security", "quality"]);
  expect(scoreFindings({ findings, assessed, complete: true }).categories).toMatchObject({ security: 50, quality: 50 });
});

test.each([
  ["nothing was assessed", [], [], null],
  ["one category was assessed", ["quality"], [finding({ category: "quality" })], 80],
  [
    "the lowest one is last",
    [...CATEGORIES],
    [finding(), finding({ category: "readiness", severity: "critical" })],
    60,
  ],
  ["the others are null", ["security", "quality"], [finding({ category: "quality" })], 80],
  ["one category lost everything", [...CATEGORIES], ["a", "b"].flatMap((tool) => criticals(2, tool)), 0],
  ["nothing was found", [...CATEGORIES], [], 100],
] as [string, Category[], Scored[], number | null][])(
  "AC-23: the overall score is the lowest assessed one: %s",
  (_name, assessed, findings, overall) => {
    expect(scoreFindings({ findings, assessed: new Set(assessed), complete: true }).overall).toBe(overall);
  },
);
