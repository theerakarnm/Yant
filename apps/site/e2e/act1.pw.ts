import { expect, test } from "@playwright/test";
import { near, opacity, scrollY, style, transform } from "./helpers";
import { scrollToProgress } from "./mode";

test.describe("act 1", () => {
  test("A1-1 static layout", async ({ page }, testInfo) => {
    if (!testInfo.project.name.includes("reduced") && testInfo.project.name !== "no-js") test.skip();
    await page.goto("/");
    await expect(page.locator("h1")).toHaveText("สร้างระบบด้วย AI เสร็จใน 3 วัน...");
    await expect(page.locator(".y-subl")).toContainText("...กดติดทุกปุ่ม");
    await expect(page.locator(".y-subl .a1-alert")).toHaveText("แต่พร้อมให้แฮกเกอร์เจาะตั้งแต่วันแรก");
    expect(await style(page, ".y-hero-st", "position")).not.toBe("sticky");
    const hm = await page.locator(".y-xm").boundingBox();
    const m = await transform(page, ".y-xm");
    near(m.f, -(hm?.height ?? 0) * 0.45, 2);
    expect(await page.locator(".y-pos .a1-badge").innerText()).toContain("Ready to Launch");
    expect(await page.locator(".y-pos .ck").count()).toBeGreaterThan(0);
    await expect(page.locator(".y-stock")).toBeVisible();
  });

  test("A1-2 time-driven word animation", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.goto("/");
    await page.waitForTimeout(100);
    const ops = await Promise.all([0, 1, 2, 3, 4, 5, 6, 7].map((i) => opacity(page, ".y-w", i)));
    expect(ops.some((o) => o < 1)).toBe(true);
    const delays = await page.evaluate(() =>
      [...document.querySelectorAll(".y-w")].map((el) => getComputedStyle(el).animationDelay),
    );
    near(parseFloat(delays[0]), 0.12, 0.02);
    near(parseFloat(delays[7]), 0.75, 0.02);
    await page.waitForTimeout(2400);
    const after = await Promise.all([0, 1, 2, 3, 4, 5, 6, 7].map((i) => opacity(page, ".y-w", i)));
    for (const o of after) expect(o).toBeCloseTo(1, 1);
    expect(await opacity(page, ".y-subA")).toBeCloseTo(1, 1);
  });

  test("A1-3/4/5 cine X-ray wipe and pin", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.goto("/");
    await page.waitForTimeout(1000);
    await scrollY(page, 0);
    const h = (await page.locator(".y-xm").boundingBox())!.height;
    near((await transform(page, ".y-xm")).f, -h, 3);
    near((await transform(page, ".y-xi")).f, h, 3);
    expect(await style(page, ".y-hero-st", "top")).toBe("64px");
    await scrollY(page, 295);
    near((await transform(page, ".y-xm")).f, -h / 2, 6);
    await scrollY(page, 560);
    near((await transform(page, ".y-xm")).f, 0, 3);
    const lw = await opacity(page, ".y-lw");
    expect(lw).toBeLessThan(1);
    await scrollY(page, 580);
    expect(await opacity(page, ".y-lw")).toBeLessThan(0.05);
    await scrollY(page, 10);
    near((await transform(page, ".y-xm")).f, -h, 3);
    await scrollY(page, 540);
    await page.waitForTimeout(40);
    let top = await page.evaluate(() => document.querySelector(".y-hero-st")!.getBoundingClientRect().top);
    near(top, 64, 2);
    await scrollY(page, 700);
    top = await page.evaluate(() => document.querySelector(".y-hero-st")!.getBoundingClientRect().top);
    expect(top).toBeLessThan(64);
  });

  test("A1-6 phone lite", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "phone-lite") test.skip();
    await page.goto("/");
    expect(await style(page, "h1", "font-size")).toBe("40px");
    expect(await style(page, ".y-subl", "font-size")).toBe("20px");
    expect(await style(page, ".y-hero-grid", "grid-template-columns")).not.toContain(" ");
    expect(await style(page, ".y-stock", "position")).toBe("relative");
    expect(await style(page, ".y-hero-st", "position")).not.toBe("sticky");
    await scrollY(page, 10);
    const h = (await page.locator(".y-xm").boundingBox())!.height;
    near((await transform(page, ".y-xm")).f, -h, 3);
    await scrollY(page, 420);
    near((await transform(page, ".y-xm")).f, 0, 3);
  });
});
