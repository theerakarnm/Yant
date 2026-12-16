// Generates src/styles/tokens.css from tokens.json (design export) and tokens.extra.json.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const stylesDir = join(import.meta.dir, "..", "src", "styles");

export function kebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

const DROP = new Set([
  "font.googleFontsCss",
  "layout.phoneBreakpoint",
  "motion.xrayScrollRange",
  "motion.animatedProperties",
]);

export function flattenTokens(tokens: Record<string, unknown>): Map<string, string> {
  const vars = new Map<string, string>();
  const walk = (path: string[], value: unknown) => {
    const key = path.join(".");
    if (DROP.has(key)) return;
    if (typeof value === "string" || typeof value === "number") {
      if ((path[0] === "motion" && path[1] === "pinHeights") || (path[0] === "layout" && path[1] === "phoneBreakpoint"))
        return;
      let name: string;
      if (path[0] === "font") name = path[1] === "sans" ? "--font-sans" : "--font-mono";
      else if (path[0] === "motion" && path[1] === "easeOut") name = "--ease-out";
      else if (path[0] === "motion" && path[1] === "wordStagger") name = "--word-stagger";
      else if (path[0] === "motion" && path[1] === "wordDuration") name = "--word-duration";
      else if (path[0] === "motion" && path[1] === "glowLoop") name = "--glow-loop";
      else name = `--${path.map(kebab).join("-")}`;
      let css = String(value);
      if (key === "font.sans") css = "var(--astro-font-sans)";
      if (key === "font.mono") css = "var(--astro-font-mono)";
      vars.set(name, css);
      return;
    }
    if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        if (path[0] === "motion" && path[1] === "pinHeights") {
          const suffix =
            k === "act3" ? "a3" : k === "act4" ? "a4" : k === "act5" ? "a5" : k === "heroExtra" ? "hero-extra" : k;
          vars.set(`--pin-${suffix}`.replace("--pin-hero-extra", "--hero-extra"), String(v));
        } else if (path[0] === "layout" && k === "phoneBreakpoint") {
          vars.set("--layout-phone-breakpoint", String(v));
        } else {
          walk([...path, k], v);
        }
      }
    }
  };
  walk([], tokens);
  return vars;
}

export function buildTokensCss(): string {
  const tokens = JSON.parse(readFileSync(join(stylesDir, "tokens.json"), "utf8"));
  const extra = JSON.parse(readFileSync(join(stylesDir, "tokens.extra.json"), "utf8"));
  const lines: string[] = [];
  for (const [name, value] of flattenTokens(tokens)) lines.push(`  ${name}: ${value};`);
  for (const [name, value] of Object.entries(extra)) lines.push(`  --${name}: ${value};`);
  return `:root {\n${lines.join("\n")}\n}\n`;
}

if (import.meta.main) {
  writeFileSync(join(stylesDir, "tokens.css"), buildTokensCss());
  console.log("wrote src/styles/tokens.css");
}
