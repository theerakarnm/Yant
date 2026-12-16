import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { siteDir } from "./helpers";

const raw = readFileSync(join(siteDir, "public", "_headers"), "utf8");

interface Rule {
  path: string;
  headers: [string, string][];
}

function parseHeaders(text: string): Rule[] {
  const rules: Rule[] = [];
  let current: Rule | null = null;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (!line.startsWith(" ")) {
      current = { path: line.trim(), headers: [] };
      rules.push(current);
    } else if (current) {
      const i = line.indexOf(":");
      current.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
  }
  return rules;
}

describe("_headers", () => {
  const rules = parseHeaders(raw);
  const all = (name: string) =>
    rules.flatMap((r) => r.headers.filter(([n]) => n.toLowerCase() === name.toLowerCase())).map(([, v]) => v);

  test("valid limits", () => {
    expect(rules.length).toBeLessThanOrEqual(100);
    for (const line of raw.split("\n")) expect(line.length).toBeLessThan(2000);
    for (const r of rules) {
      expect(r.path.startsWith("/")).toBe(true);
      for (const [n, v] of r.headers) {
        expect(n).toMatch(/^[A-Za-z0-9-]+$/);
        expect(v.length).toBeGreaterThan(0);
      }
    }
  });

  test("security headers in the global rule", () => {
    const root = rules.find((r) => r.path === "/*");
    expect(root).toBeDefined();
    const map = new Map(root?.headers ?? []);
    expect(map.get("X-Content-Type-Options")).toBe("nosniff");
    expect(map.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(map.get("X-Frame-Options")).toBe("DENY");
    expect(map.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    expect(map.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(map.get("Content-Security-Policy")).toBe("frame-ancestors 'none'");
  });

  test("content types and cache rules", () => {
    expect(rules.find((r) => r.path === "/robots.txt")?.headers).toContainEqual([
      "Content-Type",
      "text/plain; charset=utf-8",
    ]);
    expect(rules.find((r) => r.path === "/llms.txt")?.headers).toContainEqual([
      "Content-Type",
      "text/plain; charset=utf-8",
    ]);
    expect(rules.find((r) => r.path === "/llms-full.txt")?.headers).toContainEqual([
      "Content-Type",
      "text/plain; charset=utf-8",
    ]);
    for (const p of ["/og/*", "/brand/*", "/favicon.ico"]) {
      expect(
        rules.find((r) => r.path === p)?.headers.some(([n, v]) => n === "Cache-Control" && v.includes("max-age=86400")),
      ).toBe(true);
    }
    expect(all("Content-Security-Policy").length).toBeGreaterThan(0);
  });
});
