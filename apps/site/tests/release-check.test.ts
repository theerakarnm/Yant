import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runReleaseCheck } from "../scripts/release-check";
import { copy } from "../src/content/copy";

function fixtureDist(html = "<html><body>YANT Project</body></html>", js = 'console.log("ok")'): string {
  const dir = mkdtempSync(join(tmpdir(), "yant-release-"));
  mkdirSync(join(dir, "_astro"), { recursive: true });
  writeFileSync(join(dir, "index.html"), html);
  writeFileSync(join(dir, "_astro", "app.js"), js);
  return dir;
}

function cleanCopy() {
  const clean = JSON.parse(JSON.stringify(copy));
  clean.act3.stat4.value = "63%";
  clean.act3.stat4.caption = "ผู้ใช้ Vibe Coding ไม่ใช่นักพัฒนา จึงมองไม่เห็นภัยเงียบเหล่านี้";
  clean.shared.sourceLine = "ที่มา: Escape.tech, The State of Security of Vibe Coded Apps · source";
  clean.footer.contact.href = "mailto:hello@example.com";
  clean.notFound.title = "ไม่พบหน้า";
  return clean;
}

const okOptions = () => ({
  deployEnv: "production",
  siteUrl: "https://yant.example",
  copyObject: cleanCopy(),
  siteMode: "smoke",
});

describe("release gate", () => {
  test("passes a clean fixture (including the reference fake mockup strings)", () => {
    const dir = fixtureDist(
      '<html><body><code>const KEY = "sk_live_…"</code><code>eyJhbGciOi...service_role</code></body></html>',
    );
    const result = runReleaseCheck({ ...okOptions(), distDir: dir });
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test("fails on each bracket placeholder", () => {
    for (const placeholder of ["[63%]", "[SOURCE FOR 63%]", "[YOUR-EMAIL]", "[ของผู้ใช้ Vibe Coding]"]) {
      const dir = fixtureDist(`<html><body>${placeholder}</body></html>`);
      const result = runReleaseCheck({ ...okOptions(), distDir: dir });
      expect(result.ok).toBe(false);
      expect(result.issues.some((i) => i.startsWith("placeholder"))).toBe(true);
    }
  });

  test("fails on null copy keys (current copy.ts fails until section 17 is answered)", () => {
    const dir = fixtureDist();
    const result = runReleaseCheck({ ...okOptions(), distDir: dir, copyObject: copy });
    expect(result.ok).toBe(false);
    for (const key of ["notFound.title"]) {
      expect(result.issues).toContain(`null copy key: ${key} (OPEN in site-spec.md section 17)`);
    }
  });

  test("fails when the simulated client is reachable in production", () => {
    const dir = fixtureDist("<html></html>", 'const marker = "YANT_SIMULATED_CLIENT";');
    const result = runReleaseCheck({ ...okOptions(), distDir: dir });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.includes("simulated upload client"))).toBe(true);
  });

  test("fails when simulated upload mode is baked into a production bundle", () => {
    const dir = fixtureDist("<html></html>", 'props={"uploadMode":[0,"simulated"]}');
    const result = runReleaseCheck({ ...okOptions(), distDir: dir });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.includes("uploadMode"))).toBe(true);
  });

  test("fails on invalid site mode and missing or insecure live app URL", () => {
    const dir = fixtureDist();
    let result = runReleaseCheck({ ...okOptions(), distDir: dir, siteMode: "simulated" });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.includes("PUBLIC_SITE_MODE"))).toBe(true);
    result = runReleaseCheck({ ...okOptions(), distDir: dir, siteMode: "live", appUrl: undefined });
    expect(result.issues).toContain("PUBLIC_APP_URL is required when PUBLIC_SITE_MODE=live");
    result = runReleaseCheck({ ...okOptions(), distDir: dir, siteMode: "live", appUrl: "http://app.example" });
    expect(result.issues).toContain("PUBLIC_APP_URL must use https");
    result = runReleaseCheck({ ...okOptions(), distDir: dir, siteMode: "live", appUrl: "https://app.example/scan" });
    expect(result.ok).toBe(true);
  });

  test("fails when SITE_URL is missing in production", () => {
    const dir = fixtureDist();
    const result = runReleaseCheck({ ...okOptions(), distDir: dir, siteUrl: undefined });
    expect(result.issues).toContain("SITE_URL is required for a production build");
  });

  test("fails on secret-like tokens", () => {
    for (const secret of [
      "sk_live_51H7abc1234567890xyz",
      "AKIAIOSFODNN7EXAMPLE",
      "-----BEGIN PRIVATE KEY-----",
      "ANTHROPIC_API_KEY=abc123",
    ]) {
      const dir = fixtureDist(`<html><body>${secret}</body></html>`);
      const result = runReleaseCheck({ ...okOptions(), distDir: dir });
      expect(result.ok).toBe(false);
      expect(result.issues.some((i) => i.startsWith("secret-like token"))).toBe(true);
    }
  });
});
