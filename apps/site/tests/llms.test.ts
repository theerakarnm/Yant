import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { copy } from "../src/content/copy";
import { buildLlmsFull, buildLlmsLines, buildLlmsTxt, LLMS_FACT_IDS } from "../src/lib/llms";
import { distClient, ensureBuilt, TEST_SITE_URL } from "./helpers";

const PLACEHOLDER = /\[63%\]|\[SOURCE FOR 63%\]|\[YOUR-EMAIL\]|\[ของผู้ใช้/;

describe("llms.txt", () => {
  test("staging has no llms content", () => {
    expect(buildLlmsTxt(TEST_SITE_URL, "staging")).toBe("");
    expect(buildLlmsFull(TEST_SITE_URL, "staging")).toBe("");
  });

  test("every line maps to a fact id F1-F10", () => {
    const lines = buildLlmsLines(TEST_SITE_URL);
    expect(lines[0].text).toBe("# YANT Project");
    for (const line of lines) {
      expect(line.facts.length).toBeGreaterThan(0);
      for (const fact of line.facts) expect(LLMS_FACT_IDS).toContain(fact);
    }
  });

  test("production text has no placeholder and no unverified statistics", () => {
    const text = buildLlmsTxt(TEST_SITE_URL, "production");
    expect(text.startsWith("# YANT Project\n")).toBe(true);
    expect(text).not.toMatch(PLACEHOLDER);
    expect(text).not.toContain("OPEN");
    for (const stat of ["5,600", "2,000+", "400+", "175"]) expect(text).not.toContain(stat);
    expect(text).toContain(`${TEST_SITE_URL}/`);
    expect(text).toContain(`${TEST_SITE_URL}/llms-full.txt`);
  });

  test("llms-full is in reading order and drops placeholders", () => {
    const full = buildLlmsFull(TEST_SITE_URL, "production");
    expect(full).not.toMatch(PLACEHOLDER);
    expect(full).not.toContain("OPEN");
    const order = ["ACT 02", "ACT 03", "ACT 04", "ACT 05", "ACT 06"].map((t) => full.indexOf(t));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(full).toContain("illustrative");
  });

  test("built llms files match the builders", async () => {
    await ensureBuilt();
    expect(readFileSync(join(distClient, "llms.txt"), "utf8")).toBe(buildLlmsTxt(TEST_SITE_URL, "production"));
    expect(readFileSync(join(distClient, "llms-full.txt"), "utf8")).toBe(buildLlmsFull(TEST_SITE_URL, "production"));
  });

  test("llms lines use existing copy or seo text", () => {
    const text = buildLlmsTxt(TEST_SITE_URL, "production");
    const strings = [
      ...new Set(
        Object.values(copy).flatMap(function flat(v: unknown): string[] {
          if (typeof v === "string") return [v];
          if (Array.isArray(v)) return v.flatMap(flat);
          if (v && typeof v === "object") return Object.values(v).flatMap(flat);
          return [];
        }),
      ),
    ];
    for (const line of text.split("\n")) {
      if (/[\u0E00-\u0E7F]/.test(line)) expect(strings.some((s) => s && line.includes(s))).toBe(true);
    }
  });
});
