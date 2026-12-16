import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildTokensCss, flattenTokens } from "../scripts/gen-tokens";
import { readRef, siteDir, walk } from "./helpers";

const styles = join(siteDir, "src", "styles");
const designTokens = readFileSync(join(siteDir, "..", "..", "yant-landing", "tokens.json"), "utf8");
const tokensJson = readFileSync(join(styles, "tokens.json"), "utf8");
const extra = JSON.parse(readFileSync(join(styles, "tokens.extra.json"), "utf8")) as Record<string, string>;
const tokensCss = readFileSync(join(styles, "tokens.css"), "utf8");

describe("design tokens", () => {
  test("tokens.json is a byte-identical copy of the design export", () => {
    expect(tokensJson === designTokens).toBe(true);
  });

  test("tokens.css is generated and covers every token", () => {
    expect(tokensCss === buildTokensCss()).toBe(true);
    const tokens = JSON.parse(tokensJson);
    for (const name of flattenTokens(tokens).keys()) {
      expect(tokensCss).toContain(`${name}:`);
    }
    for (const key of Object.keys(extra)) expect(tokensCss).toContain(`--${key}:`);
  });

  test("token naming rule maps expected CSS variables", () => {
    const expected: Record<string, string> = {
      "--color-navy": "#0B1B3A",
      "--color-alert-red-on-light": "#C2353A",
      "--color-on-navy-muted": "#C3CEE3",
      "--font-sans": "var(--astro-font-sans)",
      "--font-mono": "var(--astro-font-mono)",
      "--type-h1-size": "62px",
      "--type-h1-size-phone": "40px",
      "--type-sub-line-size": "26px",
      "--type-act-title-size": "44px",
      "--type-act-kicker-size": "13px",
      "--type-stat-size": "120px",
      "--type-stat-size-film": "clamp(88px, 12vw, 180px)",
      "--type-stat-size-phone": "76px",
      "--type-body-line-height": "1.6",
      "--radius-card-large": "24px",
      "--layout-content-max": "1200px",
      "--layout-header-height": "64px",
      "--layout-phone-breakpoint": "760px",
      "--ease-out": "cubic-bezier(.16,1,.3,1)",
      "--word-stagger": "90ms",
      "--word-duration": "0.8s",
      "--pin-a3": "3600px",
      "--pin-a4": "3200px",
      "--pin-a5": "2800px",
      "--hero-extra": "520px",
      "--glow-loop": "3.6s linear infinite",
    };
    for (const [name, value] of Object.entries(expected)) {
      expect(tokensCss).toContain(`${name}: ${value};`);
    }
    expect(tokensCss).not.toContain("googleFontsCss");
    expect(tokensCss).not.toContain("--motion-animated");
  });

  test("every reference hex is a token; no raw hex outside tokens files", () => {
    const refHexes = new Set([...readRef().matchAll(/#[0-9A-Fa-f]{6}\b/g)].map((m) => m[0].toUpperCase()));
    const allowed = new Set(Object.values(extra).map((v) => v.toUpperCase()));
    const tokenText = tokensJson.toUpperCase();
    for (const hex of refHexes) {
      expect(allowed.has(hex) || tokenText.includes(hex)).toBe(true);
    }
    expect(Object.keys(extra).length).toBe(42);
    const files = walk(join(siteDir, "src"), [".astro", ".css", ".ts", ".tsx", ".js"]).filter(
      (f) => !f.endsWith("tokens.css"),
    );
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const match = text.match(/#[0-9A-Fa-f]{6}\b/);
      expect(match, `${file} contains raw hex ${match?.[0]}`).toBeNull();
    }
  });

  test("760 phone breakpoint literals agree with the token", () => {
    const bp = JSON.parse(tokensJson).layout.phoneBreakpoint as string;
    expect(bp).toBe("760px");
    const files = walk(join(siteDir, "src"), [".astro", ".css", ".ts", ".tsx", ".js"]).filter(
      (f) => !f.endsWith("tokens.css"),
    );
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/760/g)) {
        const around = text.slice(Math.max(0, m.index - 14), m.index + 14);
        expect(around.includes("760px") || file.endsWith("mode-switch.js"), `${file}: ${around}`).toBe(true);
      }
    }
  });

  test("phone-size and pin-height token values match the stylesheet", () => {
    const tokens = JSON.parse(tokensJson);
    const pairs: [string, string][] = [
      ["--type-h1-size-phone", tokens.type.h1.sizePhone],
      ["--type-sub-line-size-phone", tokens.type.subLine.sizePhone],
      ["--type-act-title-size-phone", tokens.type.actTitle.sizePhone],
      ["--type-stat-size-phone", tokens.type.stat.sizePhone],
      ["--pin-a3", tokens.motion.pinHeights.act3],
      ["--pin-a4", tokens.motion.pinHeights.act4],
      ["--pin-a5", tokens.motion.pinHeights.act5],
      ["--hero-extra", tokens.motion.pinHeights.heroExtra],
    ];
    for (const [name, value] of pairs) expect(tokensCss).toContain(`${name}: ${value};`);
  });
});
