import { describe, expect, test } from "bun:test";
import { copy } from "../src/content/copy";
import { seo } from "../src/content/seo";
import { buildJsonLd } from "../src/lib/jsonld";
import { ensureBuilt, readBuiltIndex, TEST_SITE_URL } from "./helpers";

describe("structured data", () => {
  let graph: { "@context": string; "@graph": Record<string, any>[] };

  test("built page has one valid JSON-LD graph", async () => {
    await ensureBuilt();
    const html = readBuiltIndex();
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    expect(blocks.length).toBe(1);
    graph = JSON.parse(blocks[0][1]);
    expect(graph["@context"]).toBe("https://schema.org");
    expect(graph["@graph"].map((n) => n["@type"])).toEqual(["Organization", "WebSite", "Service"]);
  });

  test("forbidden types and statistics are absent", async () => {
    const raw = JSON.stringify(buildJsonLd(TEST_SITE_URL));
    for (const forbidden of ["FAQPage", "Offer", "AggregateRating", "Review"]) expect(raw).not.toContain(forbidden);
    for (const stat of ["5,600", "2,000+", "400+", "175"]) expect(raw).not.toContain(stat);
  });

  test("required fields come from copy/seo", () => {
    const built = buildJsonLd(TEST_SITE_URL);
    const [org, site, service] = built["@graph"] as any[];
    expect(org.name).toBe(copy.header.logoAlt);
    expect(org.url).toBe(`${TEST_SITE_URL}/`);
    expect(org.logo.url).toBe(`${TEST_SITE_URL}/brand/yant-mark.png`);
    expect(org.logo.width).toBe(496);
    expect(org.logo.height).toBe(512);
    expect(site.inLanguage).toBe("th");
    expect(site.name).toBe(copy.header.logoAlt);
    expect(site.publisher["@id"]).toBe(org["@id"]);
    expect(service.name).toBe(seo.serviceName);
    expect(service.description).toBe(seo.serviceDescription);
    expect(service.provider["@id"]).toBe(org["@id"]);
  });

  test("every string value is structural, a URL, or from copy.ts/seo.ts", () => {
    const allowed = new Set<string>([
      ...Object.values(copy).flatMap(function flat(v: unknown): string[] {
        if (typeof v === "string") return [v];
        if (Array.isArray(v)) return v.flatMap(flat);
        if (v && typeof v === "object") return Object.values(v).flatMap(flat);
        return [];
      }),
      ...Object.values(seo),
      "https://schema.org",
      "Organization",
      "WebSite",
      "Service",
      "ImageObject",
      "th",
    ]);
    const walk = (v: unknown): string[] => {
      if (typeof v === "string") return [v];
      if (Array.isArray(v)) return v.flatMap(walk);
      if (v && typeof v === "object") return Object.values(v).flatMap(walk);
      return [];
    };
    for (const s of walk(buildJsonLd(TEST_SITE_URL)).flat()) {
      if (
        /^https?:\/\//.test(s) ||
        s.startsWith("#") ||
        s.endsWith("#org") ||
        s.endsWith("#website") ||
        s.endsWith("#service")
      )
        continue;
      expect(allowed.has(s), `unexpected JSON-LD string: ${s}`).toBe(true);
    }
  });
});
