import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("accessibility", () => {
  test("no axe violations", async ({ page }, testInfo) => {
    if (testInfo.project.name === "no-js") test.skip();
    await page.goto("/");
    await page.waitForTimeout(1800);
    // Bring scroll-driven scenes to their final (fully opaque) state before scanning.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(600);
    // .y-back is decorative faint text (aria-hidden, spec section 10 exempts it).
    const results = await new AxeBuilder({ page }).exclude(".y-back").analyze();
    const summary = results.violations.map((v) => `${v.id}: ${v.nodes.length} nodes: ${v.nodes[0]?.target?.join(" ")}`);
    expect(summary).toEqual([]);
  });

  test("focus ring is visible on links, input and CTA", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.goto("/");
    await page.locator(".y-pill").focus();
    const outline = await page.evaluate(() => {
      const el = document.querySelector(".y-pill")!;
      const cs = getComputedStyle(el);
      return `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`;
    });
    expect(outline).toContain("solid");
    expect(outline).toContain("2px");
    expect(outline).toContain("rgb(59, 130, 246)");
    await page.locator("#yWlEmail").scrollIntoViewIfNeeded();
    await page.locator("#yWlEmail").focus();
    const ring = await page.evaluate(() => {
      const cs = getComputedStyle(document.getElementById("yWlEmail")!);
      return `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`;
    });
    expect(ring).toContain("solid");
    expect(ring).toContain("2px");
    expect(ring).toContain("rgb(59, 130, 246)");
  });
});
