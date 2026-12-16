import { expect, test } from "@playwright/test";
import { near, opacity, style, transform } from "./helpers";
import { scrollToProgress } from "./mode";

test.describe("act 3", () => {
  test("A3-1/A3-8 static layout", async ({ page }, testInfo) => {
    if (
      !testInfo.project.name.includes("reduced") &&
      testInfo.project.name !== "no-js" &&
      testInfo.project.name !== "phone-lite"
    )
      test.skip();
    await page.goto("/");
    expect(await page.locator("#act3 figure").count()).toBe(4);
    for (let i = 0; i < 4; i++) {
      await expect(page.locator("#act3 figure").nth(i)).toHaveAttribute("aria-describedby", "a3-source");
    }
    await expect(page.locator("#a3-source")).toContainText("[SOURCE FOR 63%]");
    await expect(page.locator("#act3 .y-sr")).toHaveText("5,600");
    await expect(page.locator("#act3 .a3-ringtxt")).toHaveText("[63%]");
    const cols = await style(page, ".y-a3-track", "grid-template-columns");
    if (testInfo.project.name.includes("phone")) expect(cols.trim().split(" ").length).toBe(1);
    else expect(cols.trim().split(" ").length).toBe(2);
    const fs = parseFloat(await style(page, ".y-odo", "font-size"));
    const m = await transform(page, ".y-odo");
    near(m.f, -15 * fs, 3);
    expect(await page.locator(".y-ringc").getAttribute("stroke-dasharray")).toBe("63 100");
    if (testInfo.project.name.includes("phone")) {
      expect(await style(page, ".a3-num", "font-size")).toBe("76px");
    }
  });

  test("A3-2/3/4/5/6/7 cine pin, track, counters", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.goto("/");
    await page.waitForTimeout(1000);
    expect(await style(page, ".y-pin3", "height")).toBe("3600px");
    expect(await style(page, ".y-pin3", "view-timeline-name")).toBe("--a3");

    // Track: holds and centres panels.
    const trackW = (await page.locator(".y-a3-track").boundingBox())!.width;
    for (const [p, ratio] of [
      [0.14, 0],
      [0.3, -0.25],
      [0.44, -0.25],
      [0.6, -0.5],
      [0.74, -0.5],
      [0.9, -0.75],
      [1, -0.75],
    ] as [number, number][]) {
      await scrollToProgress(page, ".y-a3-track", "yTrack", p);
      const m = await transform(page, ".y-a3-track");
      near(m.e / trackW, ratio, 0.03);
      const top = await page.evaluate(() => document.querySelector(".y-pin3 .y-st")!.getBoundingClientRect().top);
      near(top, 64, 2);
      const src = await page.evaluate(() => document.getElementById("a3-source")!.getBoundingClientRect());
      expect(src.top).toBeGreaterThan(60);
      expect(src.bottom).toBeLessThan(902);
    }

    // Odometer 0 -> 5,600.
    const fs = parseFloat(await style(page, ".y-odo", "font-size"));
    await scrollToProgress(page, ".y-odo", "yOdo", 0);
    near((await transform(page, ".y-odo")).f, 0, 2);
    await scrollToProgress(page, ".y-odo", "yOdo", 1);
    near((await transform(page, ".y-odo")).f, -15 * fs, 3);
    const wheels = await page.evaluate(() =>
      [...document.querySelectorAll(".y-odo")].map((el) => getComputedStyle(el).transform),
    );
    const fs2 = fs;
    [15, 16, 10, 10].forEach((d, i) => {
      const m = wheels[i].match(/matrix\(([^)]+)\)/);
      const parts = m?.[1].split(",").map(Number) ?? [];
      near(parts[5], -d * fs2, 4);
    });

    // Slam.
    await scrollToProgress(page, ".y-slam", "ySlam", 0);
    near((await transform(page, ".y-slam")).a, 1.9, 0.05);
    expect(await opacity(page, ".y-slam")).toBeCloseTo(0.15, 1);
    await scrollToProgress(page, ".y-slam", "ySlam", 1);
    near((await transform(page, ".y-slam")).a, 1, 0.02);
    expect(await opacity(page, ".y-slam")).toBeGreaterThan(0.99);

    // Pop.
    await scrollToProgress(page, ".y-popn", "yPopN", 0);
    near((await transform(page, ".y-popn")).a, 0.4, 0.05);
    expect(await opacity(page, ".y-popn")).toBeCloseTo(0.15, 1);
    await scrollToProgress(page, ".y-popn", "yPopN", 0.7);
    near((await transform(page, ".y-popn")).a, 1.08, 0.04);
    await scrollToProgress(page, ".y-popn", "yPopN", 1);
    near((await transform(page, ".y-popn")).a, 1, 0.02);

    // Ring.
    await scrollToProgress(page, ".y-ringc", "yRing", 0);
    near(parseFloat((await style(page, ".y-ringc", "stroke-dashoffset")).replace("px", "")), 63, 1);
    await scrollToProgress(page, ".y-ringc", "yRing", 1);
    near(parseFloat((await style(page, ".y-ringc", "stroke-dashoffset")).replace("px", "")), 0, 1);
  });

  test("A3-8 phone lite (no counter animations)", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "phone-lite") test.skip();
    await page.goto("/");
    expect(await style(page, ".y-a3-track", "grid-template-columns")).not.toContain(" ");
    const names = await page.evaluate(() =>
      [...document.querySelectorAll("#act3 .y-odo, #act3 .y-ringc")]
        .flatMap((el) => el.getAnimations().map((a: any) => a.animationName))
        .filter(Boolean),
    );
    expect(names).toEqual([]);
    await scrollToProgress(page, ".y-a3-p", "yRise", 1);
    expect(await opacity(page, ".y-a3-p")).toBeGreaterThan(0.99);
  });
});
