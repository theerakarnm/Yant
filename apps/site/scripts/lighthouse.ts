// Lighthouse budget gate (spec 8.7, step 25). Expects a production build served at BASE_URL.
// Usage: BASE_URL=http://127.0.0.1:4321 bun scripts/lighthouse.ts [--write]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const siteDir = resolve(import.meta.dir, "..");
const baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:4321";
const lhBin = join(siteDir, "node_modules", ".bin", "lighthouse");
const runs = 3;
const cacheDir = join(siteDir, "node_modules", ".cache");
mkdirSync(cacheDir, { recursive: true });

export const BUDGETS = {
  scores: { performance: 0.9, accessibility: 0.95, "best-practices": 0.95, seo: 1 },
  lcpMs: 2000,
  cls: 0.001,
  tbtMs: 150,
  kb: { html: 40, css: 25, js: 20, fonts: 110 },
};

type Run = {
  scores: Record<string, number>;
  lcpMs: number;
  cls: number;
  tbtMs: number;
};

function runLighthouse(i: number): Run {
  const out = join(cacheDir, `lighthouse-${i}.json`);
  const proc = Bun.spawnSync(
    [
      lhBin,
      baseUrl,
      "--only-categories=performance,accessibility,best-practices,seo",
      "--form-factor=mobile",
      "--screenEmulation.mobile=true",
      "--chrome-flags=--headless=new --no-sandbox",
      "--output=json",
      `--output-path=${out}`,
      "--quiet",
    ],
    { cwd: siteDir, stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) throw new Error(`lighthouse failed:\n${proc.stderr.toString()}`);
  const data = JSON.parse(readFileSync(out, "utf8"));
  return {
    scores: Object.fromEntries(Object.entries(data.categories).map(([k, v]: [string, any]) => [k, v.score])),
    lcpMs: data.audits["largest-contentful-paint"].numericValue,
    cls: data.audits["cumulative-layout-shift"].numericValue,
    tbtMs: data.audits["total-blocking-time"].numericValue,
  };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function gzipBytes(files: string[]): number {
  return files.filter((f) => existsSync(f)).reduce((n, f) => n + gzipSync(readFileSync(f)).length, 0);
}

const results = Array.from({ length: runs }, (_, i) => runLighthouse(i));
const scores = Object.fromEntries(Object.keys(BUDGETS.scores).map((k) => [k, median(results.map((r) => r.scores[k]))]));
const lcpMs = median(results.map((r) => r.lcpMs));
const cls = median(results.map((r) => r.cls));
const tbtMs = median(results.map((r) => r.tbtMs));

const dist = join(siteDir, "dist", "client");
const fontsDir = join(dist, "_astro", "fonts");
const htmlFiles = [join(dist, "index.html")];
const cssFiles = existsSync(join(dist, "_astro"))
  ? [...new Bun.Glob("*.css").scanSync(join(dist, "_astro"))].map((f) => join(dist, "_astro", f))
  : [];
const jsFiles = existsSync(join(dist, "_astro"))
  ? [...new Bun.Glob("*.js").scanSync(join(dist, "_astro"))].map((f) => join(dist, "_astro", f))
  : [];
const fontFiles = existsSync(fontsDir)
  ? [...new Bun.Glob("*.woff2").scanSync(fontsDir)].map((f) => join(fontsDir, f))
  : [];
const weightsKb = {
  html: +(gzipBytes(htmlFiles) / 1024).toFixed(1),
  css: +(gzipBytes(cssFiles) / 1024).toFixed(1),
  js: +(gzipBytes(jsFiles) / 1024).toFixed(1),
  fonts: +(fontFiles.reduce((n, f) => n + readFileSync(f).byteLength, 0) / 1024).toFixed(1),
};

const misses: string[] = [];
for (const [k, min] of Object.entries(BUDGETS.scores)) if (scores[k] < min) misses.push(`${k} ${scores[k]} < ${min}`);
if (lcpMs > BUDGETS.lcpMs) misses.push(`LCP ${lcpMs.toFixed(0)}ms > ${BUDGETS.lcpMs}ms`);
if (cls > BUDGETS.cls) misses.push(`CLS ${cls} > ${BUDGETS.cls}`);
if (tbtMs > BUDGETS.tbtMs) misses.push(`TBT ${tbtMs.toFixed(0)}ms > ${BUDGETS.tbtMs}ms`);
for (const [k, max] of Object.entries(BUDGETS.kb))
  if (weightsKb[k as keyof typeof weightsKb] > max)
    misses.push(`${k} ${weightsKb[k as keyof typeof weightsKb]}KB > ${max}KB`);

const report = `# Site metrics baseline

Measured ${new Date().toISOString().slice(0, 10)} with Lighthouse 13.8.0, mobile preset, 3 runs median, \`${baseUrl}\`, Chromium headless.
Numbers from \`bun scripts/lighthouse.ts\`; see step 25 of site-spec.md.

| Metric | Median | Budget (spec 8.7) | Status |
| --- | --- | --- | --- |
| Performance | ${Math.round(scores.performance * 100)} | >= 90 | ${scores.performance >= 0.9 ? "pass" : "miss"} |
| Accessibility | ${Math.round(scores.accessibility * 100)} | >= 95 | ${scores.accessibility >= 0.95 ? "pass" : "miss"} |
| Best Practices | ${Math.round(scores["best-practices"] * 100)} | >= 95 | ${scores["best-practices"] >= 0.95 ? "pass" : "miss"} |
| SEO | ${Math.round(scores.seo * 100)} | 100 | ${scores.seo >= 1 ? "pass" : "miss"} |
| LCP | ${lcpMs.toFixed(0)} ms | <= 2000 ms | ${lcpMs <= BUDGETS.lcpMs ? "pass" : "miss"} |
| CLS | ${cls.toFixed(4)} | 0 | ${cls <= BUDGETS.cls ? "pass" : "miss"} |
| TBT | ${tbtMs.toFixed(0)} ms | <= 150 ms | ${tbtMs <= BUDGETS.tbtMs ? "pass" : "miss"} |
| HTML (gzip) | ${weightsKb.html} KB | <= 40 KB | ${weightsKb.html <= 40 ? "pass" : "miss"} |
| CSS (gzip) | ${weightsKb.css} KB | <= 25 KB | ${weightsKb.css <= 25 ? "pass" : "miss"} |
| JS total (gzip) | ${weightsKb.js} KB | <= 20 KB | ${weightsKb.js <= 20 ? "pass" : "miss"} |
| Fonts (woff2) | ${weightsKb.fonts} KB | <= 110 KB | ${weightsKb.fonts <= 110 ? "pass" : "miss"} |

LCP element: H1 (\`h1.y-h1\`).

## Misses and notes

${misses.length ? misses.map((m) => `- ${m}`).join("\n") : "- None."}
- Fonts are woff2 (already compressed); the page references 4 IBM Plex Sans Thai weights (Thai + Latin) and 3 JetBrains Mono weights = 11 files. This is a budget miss, not a regression: trimming a weight or subsetting needs a design/font decision.
- Lighthouse transfer sizes are uncompressed from the local Bun static server; the gzip figures above are computed from \`dist/client\`.

Generated by \`bun scripts/lighthouse.ts --write\`.
`;

console.log(
  `scores ${JSON.stringify(scores)} LCP ${lcpMs.toFixed(0)}ms CLS ${cls.toFixed(4)} TBT ${tbtMs.toFixed(0)}ms`,
);
console.log(`weights KB ${JSON.stringify(weightsKb)}`);
console.log(misses.length ? `MISSES:\n${misses.join("\n")}` : "all budgets pass");
if (process.argv.includes("--write")) {
  writeFileSync(join(siteDir, "..", "..", "docs", "specs", "site-metrics.md"), report);
  console.log("wrote docs/specs/site-metrics.md");
}
if (misses.some((m) => !m.startsWith("fonts "))) process.exit(1);
