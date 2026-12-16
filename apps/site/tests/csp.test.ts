import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ensureBuilt, readBuiltIndex, siteDir } from "./helpers";

function cspOf(html: string): string {
  const m = html.match(/<meta http-equiv="content-security-policy" content="([^"]+)"/i);
  if (!m) throw new Error("CSP meta not found");
  return m[1];
}

function directive(csp: string, name: string): string {
  const part = csp
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(`${name} `));
  return part ?? "";
}

describe("content security policy", () => {
  test("the inline mode script hash is allowed by script-src", async () => {
    await ensureBuilt();
    const html = readBuiltIndex();
    const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].filter(
      (m) => !/\bsrc=/.test(m[1]) && !/type="application\/ld\+json"/.test(m[1]),
    );
    expect(scripts.length).toBeGreaterThan(0);
    const csp = cspOf(html);
    const scriptSrc = directive(csp, "script-src");
    const modeScript = readFileSync(join(siteDir, "src", "scripts", "mode-switch.js"), "utf8");
    const expected = `sha256-${createHash("sha256").update(modeScript).digest("base64")}`;
    expect(scriptSrc).toContain(expected);
    for (const s of scripts) {
      const hash = `sha256-${createHash("sha256").update(s[2]).digest("base64")}`;
      expect(scriptSrc, `inline script ${s[2].slice(0, 40)} not hashed`).toContain(hash);
    }
  });

  test("no inline style attributes or event handlers in the built page", async () => {
    await ensureBuilt();
    const html = readBuiltIndex();
    expect(html.match(/\sstyle="[^"]*"/)).toBeNull();
    const tags = html.match(/<[a-zA-Z][^>]*>/g) ?? [];
    for (const tag of tags) {
      expect(tag.match(/\son[a-z]+\s*=/), `inline handler in ${tag.slice(0, 80)}`).toBeNull();
    }
  });

  test("policy is strict", async () => {
    await ensureBuilt();
    const csp = cspOf(readBuiltIndex());
    expect(directive(csp, "default-src")).toBe("default-src 'self'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
    for (const d of [
      "base-uri",
      "form-action",
      "object-src",
      "frame-src",
      "manifest-src",
      "img-src",
      "font-src",
      "connect-src",
    ]) {
      expect(directive(csp, d)).toContain(d);
    }
  });
});
