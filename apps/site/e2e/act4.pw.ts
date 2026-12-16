import { expect, test } from "@playwright/test";
import { near, opacity, style, transform } from "./helpers";
import { scrollToProgress } from "./mode";

test.describe("act 4", () => {
  test("A4-1/A4-8 static layout", async ({ page }, testInfo) => {
    if (
      !testInfo.project.name.includes("reduced") &&
      testInfo.project.name !== "no-js" &&
      testInfo.project.name !== "phone-lite"
    )
      test.skip();
    await page.goto("/");
    expect(await style(page, "#act4", "background-color")).toBe("rgb(11, 27, 58)");
    await expect(page.locator("#act4 h2")).toHaveText("ตรวจโค้ด 2 ขั้น ในระบบปิดที่ไม่มีอะไรหลุดออก");
    await expect(page.locator(".a4-lock")).toContainText("Isolated Sandbox - ตัดเน็ตขาออก 100%");
    await expect(page.locator("#act4")).toContainText("ลบโค้ดลูกค้าทิ้งทันทีหลังจบงาน");
    expect(await page.locator("#act4 .y-chip").count()).toBe(4);
    expect(await opacity(page, ".y-pt", 0)).toBe(0);
    if (testInfo.project.name.includes("phone")) {
      expect(await style(page, ".y-track", "display")).toBe("none");
      expect(await style(page, ".y-steps", "grid-template-columns")).not.toContain(" ");
      await expect(page.locator(".y-pdfm")).toBeAttached();
    } else {
      expect(await style(page, ".y-beamw", "transform")).not.toBe("none");
      await expect(page.locator(".y-pdfm")).toBeVisible();
    }
  });

  test("A4-2..7 cine sandbox scene", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.goto("/");
    await page.waitForTimeout(1000);
    expect(await style(page, ".y-pin4", "height")).toBe("3200px");
    expect(await style(page, ".y-pin4", "view-timeline-name")).toBe("--a4");

    // Zip drop.
    await scrollToProgress(page, ".y-zipm", "yDrop", 0);
    expect(await opacity(page, ".y-zipm")).toBeLessThan(0.05);
    await scrollToProgress(page, ".y-zipm", "yDrop", 1);
    expect(await opacity(page, ".y-zipm")).toBeCloseTo(1, 2);
    near((await transform(page, ".y-zipm")).a, 1, 0.02);

    // Beam and fill.
    const beamW = await page.evaluate(() => document.querySelector<HTMLElement>(".y-beamw")!.offsetWidth);
    for (const [p, ratio] of [
      [0, 0.166],
      [0.12, 0.166],
      [0.4, 0.5],
      [0.64, 0.833],
      [0.8, 1],
      [1, 1],
    ] as [number, number][]) {
      await scrollToProgress(page, ".y-beamw", "yBeam", p);
      near((await transform(page, ".y-beamw")).e / beamW, ratio, 0.02);
      const a = (await transform(page, ".y-fill")).a;
      near(a, ratio, 0.02);
    }

    // Chips.
    await scrollToProgress(page, ".y-chip", "yChip", 0);
    expect(await opacity(page, ".y-chip", 0)).toBeLessThan(0.05);
    for (const [sel, anim] of [
      [".y-chip", "yChip"],
      [".y-c2", "yChip"],
      [".y-c3", "yChip"],
      [".y-c4", "yChip"],
    ] as [string, string][]) {
      await scrollToProgress(page, sel, anim, 1);
      expect(await opacity(page, sel)).toBeGreaterThan(0.98);
      near((await transform(page, sel)).a, 1, 0.03);
    }

    // Glows.
    await scrollToProgress(page, ".y-g1", "yOn", 0);
    expect(await opacity(page, ".y-g1")).toBeLessThan(0.05);
    await scrollToProgress(page, ".y-g1", "yOn", 1);
    expect(await opacity(page, ".y-g1")).toBeCloseTo(1, 1);
    await scrollToProgress(page, ".y-g2", "yOn", 1);
    expect(await opacity(page, ".y-g2")).toBeCloseTo(1, 1);

    // PDF.
    await scrollToProgress(page, ".y-pdfm", "yPdf", 0);
    expect(await opacity(page, ".y-pdfm")).toBeLessThan(0.05);
    await scrollToProgress(page, ".y-pdfm", "yPdf", 1);
    expect(await opacity(page, ".y-pdfm")).toBeCloseTo(1, 2);
    near((await transform(page, ".y-pdfm")).a, 1, 0.02);

    // Dissolve and particles.
    await scrollToProgress(page, ".y-gone", "yGone", 1);
    expect(await opacity(page, ".y-gone")).toBeLessThan(0.05);
    near((await transform(page, ".y-gone")).a, 0.7, 0.03);
    await scrollToProgress(page, ".y-frame", "yFrame", 1);
    expect(await opacity(page, ".y-frame")).toBeLessThan(0.05);
    near((await transform(page, ".y-frame")).a, 1.04, 0.02);
    await scrollToProgress(page, ".y-pt", "yPt", 0.2);
    expect(await opacity(page, ".y-pt", 0)).toBeGreaterThan(0.9);
    await scrollToProgress(page, ".y-pt", "yPt", 1);
    expect(await opacity(page, ".y-pt", 0)).toBeLessThan(0.05);
    await scrollToProgress(page, ".y-delm", "yDel", 1);
    expect(await opacity(page, ".y-delm")).toBeCloseTo(1, 2);
  });

  test("A4-8 phone lite", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "phone-lite") test.skip();
    await page.goto("/");
    expect(await style(page, ".y-track", "display")).toBe("none");
    await scrollToProgress(page, ".y-pdfm", "yRise", 1);
    expect(await opacity(page, ".y-pdfm")).toBeGreaterThan(0.99);
    expect(await opacity(page, ".y-pt", 0)).toBe(0);
  });
});
