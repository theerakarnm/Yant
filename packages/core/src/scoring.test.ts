import { expect, test } from "bun:test";
import type { Category, Finding } from "@yant/contracts";
import { scoreFindings } from "./scoring.ts";

type Scored = Pick<Finding, "category" | "severity" | "confidence" | "status">;
const finding = (patch: Partial<Scored> = {}): Scored => ({
  category: "security",
  severity: "high",
  confidence: "high",
  status: "open",
  ...patch,
});
const security: Category[] = ["security"];

test.each([
  ["nothing found", [], security, true, 100, "green"],
  ["one critical", [finding({ severity: "critical" })], security, true, 60, "red"],
  ["one high", [finding()], security, true, 80, "amber"],
  ["high with medium confidence", [finding({ confidence: "medium" })], security, true, 88, "amber"],
  ["medium with low confidence", [finding({ severity: "medium", confidence: "low" })], security, true, 97.6, "green"],
  ["info only", [finding({ severity: "info" })], security, true, 100, "green"],
  ["the floor", Array(6).fill(finding({ severity: "critical" })), security, true, 0, "red"],
  ["a false positive", [finding({ severity: "critical", status: "false_positive" })], security, true, 100, "green"],
  ["a failed scan", [], [], false, null, null],
  ["a partly failed scan", [], security, false, 100, null],
  ["a critical in a partly failed scan", [finding({ severity: "critical" })], security, false, 60, "red"],
  ["no scanner that applies", [], [], true, null, null],
] as const)("%s", (_name, findings, assessed, complete, score, light) => {
  const card = scoreFindings({ findings, assessed: new Set<Category>(assessed), complete });
  expect(card).toEqual({
    categories: { security: score, performance: null, quality: null, readiness: null },
    light,
    complete,
  });
});
