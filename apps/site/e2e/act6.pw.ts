import { expect, test } from "@playwright/test";
import { near, opacity, style, transform } from "./helpers";
import { scrollToProgress } from "./mode";

test.describe("act 6", () => {
  test("A6-1/A6-7 static layout", async ({ page }, testInfo) => {
    if (
      !testInfo.project.name.includes("reduced") &&
      testInfo.project.name !== "no-js" &&
      testInfo.project.name !== "phone-lite"
    )
      test.skip();
    await page.goto("/");
    expect(await style(page, "#act6", "background-color")).toBe("rgb(255, 255, 255)");
    await expect(page.locator("#act6 h2")).toHaveText("เช็กฟรีใน 1 วัน");
    await expect(page.locator(".a6-droptitle")).toHaveText("ลากไฟล์ .zip มาวางที่นี่");
    await expect(page.locator(".a6-dropsub")).toHaveText("หรือคลิกเพื่อเลือกไฟล์จากเครื่อง");
    await expect(page.locator(".y-cta")).toHaveText("สแกนโค้ดฟรีตอนนี้ (รับ Simple Report ใน 24 ชม.)");
    const badges = await page.locator(".a6-badges li").allTextContents();
    expect(badges.map((b) => b.trim())).toEqual(["สแกนรอบแรกฟรี", "รองรับมาตรฐาน PDPA", "ลบโค้ดทิ้งทันที"]);
    expect(await style(page, ".y-drop", "border-radius")).toBe("28px");
    expect(await style(page, ".y-drop", "min-height")).toBe("240px");
    expect(await style(page, ".y-drop", "border-style")).toBe("dashed");
    await expect(page.locator(".y-glow-r")).toBeAttached();
    if (testInfo.project.name.includes("reduced")) {
      expect(await style(page, ".y-glow-r", "animation-name")).toBe("none");
      expect(await style(page, ".a2-blink", "animation-name")).toBe("none");
    }
  });

  test("A6-2 cine spring entrance and badge rise", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.goto("/");
    await page.waitForTimeout(1000);
    await scrollToProgress(page, ".a6-cta-wrap", "ySpring", 0);
    const m0 = await transform(page, ".a6-cta-wrap");
    near(m0.f, 90, 5);
    near(m0.a, 0.94, 0.03);
    expect(await opacity(page, ".a6-cta-wrap")).toBeCloseTo(0.2, 1);
    await scrollToProgress(page, ".a6-cta-wrap", "ySpring", 1);
    near((await transform(page, ".a6-cta-wrap")).a, 1, 0.02);
    expect(await opacity(page, ".a6-cta-wrap")).toBeGreaterThan(0.99);
    const end = await page.evaluate(() => document.body.scrollHeight);
    await page.evaluate((y) => window.scrollTo(0, y), end);
    await page.waitForTimeout(150);
    for (let i = 0; i < 3; i++) expect(await opacity(page, ".y-badge", i)).toBeGreaterThan(0.98);
    expect(await style(page, ".y-glow-r", "animation-name")).toBe("ySpin");
    expect(await style(page, ".y-glow-r", "animation-duration")).toBe("3.6s");
  });

  test("A6-6 phone layout", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "phone-lite") test.skip();
    await page.goto("/");
    const drop = await page.locator(".y-drop").boundingBox();
    near(drop!.width, 390 - 40, 2);
    expect(await style(page, ".y-cta", "font-size")).toBe("17px");
    expect(await style(page, ".y-cta", "padding")).toBe("16px 22px");
  });
});
