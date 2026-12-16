import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { distClient, ensureBuilt, readRef, siteDir, walk } from "./helpers";

function builtCss(): string {
  const files = walk(distClient, [".css"]);
  return files.map((f) => readFileSync(f, "utf8")).join("\n");
}

function ranges(css: string): string[] {
  return [...new Set([...css.matchAll(/animation-range:([^;}]+)/g)].map((m) => m[1].trim()))];
}

describe("motion rules ported from the reference", () => {
  test("all 35 reference keyframes exist in the built CSS", async () => {
    await ensureBuilt();
    const refNames = [...new Set([...readRef().matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]))];
    expect(refNames.length).toBe(35);
    const css = builtCss();
    const builtNames = new Set([...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]));
    const missing = refNames.filter((n) => !builtNames.has(n));
    expect(missing).toEqual([]);
  });

  test("every animation-range and timeline literal from spec 5.2 is present", async () => {
    await ensureBuilt();
    const css = builtCss();
    const actualRanges = new Set(ranges(css));
    // Canonical range -> how the CSS minifier writes it.
    const expected: Record<string, string> = {
      "30px 560px": "30px 560px",
      "10px 420px": "10px 420px",
      "30px 580px": "30px 580px",
      "cover 0% cover 100%": "cover",
      "entry 0% cover 45%": "entry cover 45%",
      "entry 0% entry 80%": "entry entry 80%",
      "contain 0% contain 100%": "contain",
      "contain 0% contain 12%": "contain contain 12%",
      "contain 18% contain 30%": "contain 18% contain 30%",
      "contain 48% contain 60%": "contain 48% contain 60%",
      "contain 78% contain 94%": "contain 78% contain 94%",
      "contain 30% contain 38%": "contain 30% contain 38%",
      "contain 33% contain 41%": "contain 33% contain 41%",
      "contain 36% contain 44%": "contain 36% contain 44%",
      "contain 60% contain 68%": "contain 60% contain 68%",
      "contain 34% contain 40%": "contain 34% contain 40%",
      "contain 58% contain 64%": "contain 58% contain 64%",
      "contain 70% contain 82%": "contain 70% contain 82%",
      "contain 84% contain 96%": "contain 84% contain 96%",
      "contain 84% contain 100%": "contain 84%",
      "contain 84% contain 94%": "contain 84% contain 94%",
      "entry 30% contain 28%": "entry 30% contain 28%",
      "contain 32% contain 84%": "contain 32% contain 84%",
      "contain 80% contain 92%": "contain 80% contain 92%",
      "entry 0% entry 100%": "entry",
      "cover 0% cover 18%": "cover cover 18%",
      "cover 6% cover 24%": "cover 6% cover 24%",
      "cover 12% cover 30%": "cover 12% cover 30%",
      "entry 0% entry 70%": "entry entry 70%",
    };
    for (const [canonical, minified] of Object.entries(expected)) {
      expect(actualRanges.has(minified), `missing range ${canonical} (minified: ${minified})`).toBe(true);
    }
    const timelines = new Set([...css.matchAll(/animation-timeline:([^;}]+)/g)].map((m) => m[1].trim()));
    for (const t of ["scroll(root)", "view()", "--a3", "--a4", "--a5"])
      expect(timelines.has(t), `missing timeline ${t}`).toBe(true);
    for (const name of ["--a3", "--a4", "--a5"]) expect(css).toContain(`view-timeline-name:${name}`);
  });

  test("tokens are used for pin heights and phone sizes", async () => {
    await ensureBuilt();
    const src = walk(join(siteDir, "src", "components"), [".astro"])
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    for (const token of [
      "--pin-a3",
      "--pin-a4",
      "--pin-a5",
      "--type-h1-size-phone",
      "--type-stat-size-phone",
      "--type-act-title-size-phone",
    ]) {
      expect(src).toContain(`var(${token})`);
    }
    const css = builtCss();
    expect(css).toContain("height:var(--pin-a3)");
    expect(css).toContain("height:var(--pin-a4)");
    expect(css).toContain("height:var(--pin-a5)");
  });
});
