import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildRobots } from "../src/lib/robots";
import { distClient, ensureBuilt, TEST_SITE_URL } from "./helpers";

describe("robots.txt", () => {
  test("staging blocks everything", () => {
    expect(buildRobots("staging", TEST_SITE_URL)).toBe("User-agent: *\nDisallow: /\n");
    expect(buildRobots("development", TEST_SITE_URL)).toBe("User-agent: *\nDisallow: /\n");
  });

  test("production default is option 1 with the sitemap on SITE_URL", () => {
    const out = buildRobots("production", TEST_SITE_URL);
    expect(out).toContain("User-agent: *");
    expect(out).toContain("Allow: /");
    expect(out).not.toContain("Disallow");
    const sitemap = out.match(/^Sitemap: (.+)$/m)?.[1];
    expect(sitemap).toBeDefined();
    expect(new URL(sitemap!).host).toBe(new URL(TEST_SITE_URL).host);
    expect(sitemap).toBe(`${TEST_SITE_URL}/sitemap-index.xml`);
  });

  test("built output has robots, sitemap and a 404 page", async () => {
    await ensureBuilt();
    const robots = readFileSync(join(distClient, "robots.txt"), "utf8");
    expect(robots).toBe(buildRobots("production", TEST_SITE_URL));
    const index = readFileSync(join(distClient, "sitemap-0.xml"), "utf8");
    expect(index).toContain(`${TEST_SITE_URL}/`);
    expect(index).not.toContain("404");
    expect(readFileSync(join(distClient, "sitemap-index.xml"), "utf8")).toContain(`${TEST_SITE_URL}/sitemap-0.xml`);
    expect(readFileSync(join(distClient, "404.html"), "utf8")).toContain("noindex");
  });
});
