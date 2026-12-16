import { expect, test } from "@playwright/test";
import { near, opacity, style, transform } from "./helpers";
import { scrollToProgress } from "./mode";

test.describe("act 2", () => {
  test("A2-1 static layout", async ({ page }, testInfo) => {
    if (!testInfo.project.name.includes("reduced") && testInfo.project.name !== "no-js") test.skip();
    await page.goto("/");
    expect(await style(page, "#act2", "background-color")).toBe("rgb(20, 22, 27)");
    await expect(page.locator(".y-back")).toHaveText("กดแล้วใช้งานได้ ≠ ปลอดภัย");
    await expect(page.locator("#act2 h2")).toHaveText("ระเบิดเวลาหลังบ้าน");
    expect(await page.locator("#act2 .a2-code").count()).toBe(2);
    expect(await page.locator("#act2 .y-jump").count()).toBe(3);
    for (let i = 0; i < 3; i++) expect(await opacity(page, "#act2 .y-jump", i)).toBeCloseTo(1, 2);
    if (testInfo.project.name.includes("reduced")) {
      expect(await style(page, "#act2 .y-blink", "animation-name")).toBe("none");
    }
  });

  test("A2-2/3/4/5 cine parallax layers", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.goto("/");
    await page.waitForTimeout(1000);

    await scrollToProgress(page, ".y-back", "yBack", 0.5);
    const backW = (await page.locator(".y-back").boundingBox())!.width;
    near((await transform(page, ".y-back")).e / backW, -0.17, 0.03);

    await scrollToProgress(page, ".y-zoom", "yZoom", 0);
    expect((await transform(page, ".y-zoom")).a).toBeCloseTo(1.25, 2);
    expect(await opacity(page, ".y-zoom")).toBeCloseTo(0.3, 2);
    await scrollToProgress(page, ".y-zoom", "yZoom", 1);
    expect((await transform(page, ".y-zoom")).a).toBeCloseTo(1, 2);
    expect(await opacity(page, ".y-zoom")).toBeCloseTo(1, 2);

    await scrollToProgress(page, ".y-front", "yFront", 0);
    near((await transform(page, ".y-front")).f, 200, 3);
    await scrollToProgress(page, ".y-front", "yFront", 1);
    near((await transform(page, ".y-front")).f, -200, 3);

    await scrollToProgress(page, ".y-mid", "yMid", 0);
    near((await transform(page, ".y-mid")).f, 80, 3);
    await scrollToProgress(page, ".y-mid", "yMid", 1);
    near((await transform(page, ".y-mid")).f, -80, 3);

    await scrollToProgress(page, ".y-jump", "yJmp", 0.7);
    expect(await opacity(page, ".y-jump")).toBeGreaterThan(0.98);
    near((await transform(page, ".y-jump")).a, 1.01, 0.02);
    near((await transform(page, ".y-jump")).f, -8, 3);

    const bottom = await page.evaluate(
      () => document.getElementById("act2")!.getBoundingClientRect().bottom + window.scrollY,
    );
    await page.evaluate((y) => window.scrollTo(0, y), bottom - 400);
    await page.waitForTimeout(100);
    for (let i = 0; i < 3; i++) expect(await opacity(page, ".y-jump", i)).toBeGreaterThan(0.99);
  });

  test("A2-2 yBack endpoints", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.goto("/");
    await page.waitForTimeout(1000);
    const w = (await page.locator(".y-back").boundingBox())!.width;
    await scrollToProgress(page, ".y-back", "yBack", 0);
    near((await transform(page, ".y-back")).e / w, 0.06, 0.02);
    await scrollToProgress(page, ".y-back", "yBack", 1);
    near((await transform(page, ".y-back")).e / w, -0.4, 0.02);
  });

  test("A2-6 phone lite", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "phone-lite") test.skip();
    await page.goto("/");
    expect(await style(page, ".y-back", "font-size")).toBe("88px");
    expect(await style(page, ".y-a2-grid", "grid-template-columns")).not.toContain(" ");
    await scrollToProgress(page, ".y-jump", "yRise", 1);
    expect(await opacity(page, ".y-jump")).toBeGreaterThan(0.99);
    await scrollToProgress(page, ".a2-code", "yRise", 1);
    expect(await opacity(page, ".a2-code")).toBeGreaterThan(0.99);
    expect(await style(page, ".a2-codebody", "overflow-x")).toBe("auto");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
