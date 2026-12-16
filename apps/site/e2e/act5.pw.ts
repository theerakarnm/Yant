import { expect, test } from "@playwright/test";
import { near, opacity, style, transform } from "./helpers";
import { scrollToProgress } from "./mode";

const ROT = (deg: number) => (deg * Math.PI) / 180;

test.describe("act 5", () => {
  test("A5-1/A5-5 static layout", async ({ page }, testInfo) => {
    if (
      !testInfo.project.name.includes("reduced") &&
      testInfo.project.name !== "no-js" &&
      testInfo.project.name !== "phone-lite"
    )
      test.skip();
    await page.goto("/");
    expect(await style(page, "#act5", "background-color")).toBe("rgb(238, 242, 248)");
    await expect(page.locator("#act5 h2")).toHaveText("ผลตรวจภาษาคน ไม่ใช่ภาษาต่างดาว");
    await expect(page.locator(".a5-legend")).toContainText("38/100");
    await expect(page.locator(".a5-legend")).toContainText("65/100");
    await expect(page.locator(".a5-legend")).toContainText("94/100");
    await expect(page.locator(".a5-sample")).toHaveText("ตัวอย่างรายงาน");
    await expect(page.locator(".a5-reptitle")).toHaveText("สรุปผลตรวจ ระบบ POS ร้านตัวอย่าง");
    await expect(page.locator(".a5-cap")).toContainText("มีทีม Software Engineer คนไทยพร้อมเข้าไปแก้ให้จนจบ");
    // Static gauge: red visible, amber/green hidden, needle at -21.6deg.
    expect(await opacity(page, ".y-gr", 0)).toBeCloseTo(1, 1);
    expect(await opacity(page, ".y-ga", 0)).toBeCloseTo(0, 1);
    expect(await opacity(page, ".y-gg", 0)).toBeCloseTo(0, 1);
    near((await transform(page, ".y-needle")).b, Math.sin(ROT(-21.6)), 0.02);
    if (testInfo.project.name.includes("phone")) {
      expect(await style(page, ".y-a5-grid", "grid-template-columns")).not.toContain(" ");
      expect(await style(page, ".y-rep", "padding")).toBe("24px");
    }
  });

  test("A5-2/3/4 cine tilt, gauge, caption", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.goto("/");
    await page.waitForTimeout(1000);
    expect(await style(page, ".y-pin5", "height")).toBe("2800px");
    expect(await style(page, ".y-pin5", "view-timeline-name")).toBe("--a5");

    await scrollToProgress(page, ".y-tilt", "yTilt", 0);
    const tm = await transform(page, ".y-tilt");
    near(tm.a, 0.74, 0.02);
    near(tm.d, 0.74 * Math.cos(ROT(58)), 0.03);
    await scrollToProgress(page, ".y-tilt", "yTilt", 1);
    near((await transform(page, ".y-tilt")).a, 1, 0.02);
    near((await transform(page, ".y-tilt")).d, 1, 0.02);

    await scrollToProgress(page, ".y-gr", "yGR", 0);
    expect(await opacity(page, ".y-gr", 0)).toBeCloseTo(1, 1);
    expect(await opacity(page, ".y-ga", 0)).toBeCloseTo(0, 1);
    expect(await opacity(page, ".y-gg", 0)).toBeCloseTo(0, 1);
    near((await transform(page, ".y-needle")).b, Math.sin(ROT(-21.6)), 0.02);

    await scrollToProgress(page, ".y-gr", "yGR", 0.5);
    expect(await opacity(page, ".y-gr", 0)).toBeLessThan(0.1);
    expect(await opacity(page, ".y-ga", 0)).toBeGreaterThan(0.9);
    expect(await opacity(page, ".y-gg", 0)).toBeLessThan(0.1);
    near((await transform(page, ".y-needle")).b, Math.sin(ROT(27)), 0.03);

    await scrollToProgress(page, ".y-gr", "yGR", 0.9);
    expect(await opacity(page, ".y-ga", 0)).toBeLessThan(0.1);
    expect(await opacity(page, ".y-gg", 0)).toBeGreaterThan(0.9);
    near((await transform(page, ".y-needle")).b, Math.sin(ROT(79.2)), 0.03);

    await scrollToProgress(page, ".y-capm", "yCap", 0);
    expect(await opacity(page, ".y-capm")).toBeLessThan(0.05);
    await scrollToProgress(page, ".y-capm", "yCap", 1);
    expect(await opacity(page, ".y-capm")).toBeCloseTo(1, 2);
  });

  test("A5-5 phone lite", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "phone-lite") test.skip();
    await page.goto("/");
    await scrollToProgress(page, ".y-tilt", "yRise", 1);
    expect(await opacity(page, ".y-tilt")).toBeGreaterThan(0.99);
    await scrollToProgress(page, ".y-capm", "yRise", 1);
    expect(await opacity(page, ".y-capm")).toBeGreaterThan(0.99);
    expect(await opacity(page, ".y-gr", 0)).toBeCloseTo(1, 1);
    expect(await opacity(page, ".y-ga", 0)).toBeCloseTo(0, 1);
  });
});
