import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

const siteDir = process.cwd();
const refDir = join(siteDir, "..", "..", "yant-landing", "screenshots");

function diffPct(aBuf: Buffer, bBuf: Buffer, threshold = 0.1): { pct: number; width: number; height: number } {
  const a = PNG.sync.read(aBuf);
  const b = PNG.sync.read(bBuf);
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  const ca = new PNG({ width, height });
  const cb = new PNG({ width, height });
  PNG.bitblt(a, ca, 0, 0, width, height, 0, 0);
  PNG.bitblt(b, cb, 0, 0, width, height, 0, 0);
  const diff = pixelmatch(ca.data, cb.data, null as any, width, height, { threshold });
  return { pct: (diff / (width * height)) * 100, width: a.width, height: a.height };
}

test.describe("visual baselines", () => {
  async function diffBeforeAct6(page: any, refName: string) {
    const cut = await page.evaluate(() => {
      const el = document.getElementById("act6")!;
      return Math.floor(el.getBoundingClientRect().top + window.scrollY) - 16;
    });
    const ours = PNG.sync.read(await page.screenshot({ fullPage: true, type: "png" }));
    const ref = PNG.sync.read(readFileSync(join(refDir, refName)));
    const height = Math.min(cut, ours.height, ref.height);
    expect(height).toBeGreaterThan(1000);
    const ca = new PNG({ width: ours.width, height });
    const cb = new PNG({ width: ref.width, height });
    PNG.bitblt(ours, ca, 0, 0, ours.width, height, 0, 0);
    PNG.bitblt(ref, cb, 0, 0, ref.width, height, 0, 0);
    const diff = pixelmatch(ca.data, cb.data, null as any, ours.width, height, { threshold: 0.1 });
    return (diff / (ours.width * height)) * 100;
  }

  test("acts 1-5 static layout matches reference (desktop)", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-reduced") test.skip();
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(800);
    expect(await diffBeforeAct6(page, "desktop-1440-static.png")).toBeLessThanOrEqual(0.5);
  });

  test("acts 1-5 static layout matches reference (phone)", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "phone-reduced") test.skip();
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(800);
    expect(await diffBeforeAct6(page, "phone-390-static.png")).toBeLessThanOrEqual(0.5);
  });

  test("desktop film frames match at mapped scroll offsets", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    const baseline = JSON.parse(readFileSync(join(siteDir, "e2e", "baseline", "film-frames.json"), "utf8")) as {
      frames: Record<string, number>;
      thresholdsPct?: Record<string, number>;
    };
    const map = baseline.frames;
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1500);
    const act6Top = await page.evaluate(
      () => document.getElementById("act6")!.getBoundingClientRect().top + window.scrollY,
    );
    for (const [frame, y] of Object.entries(map)) {
      // Act 6 intentionally differs from the reference (smoke waitlist instead of dropzone).
      if (y + 900 > act6Top) continue;
      await page.evaluate((v) => window.scrollTo(0, v), y);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.waitForTimeout(40);
      const ours = await page.screenshot({ type: "png" });
      const ref = readFileSync(join(refDir, `desktop-film-frame-${frame}.png`));
      const r = diffPct(ours, ref);
      expect(r.pct, `frame ${frame} at y=${y}`).toBeLessThanOrEqual(baseline.thresholdsPct?.[frame] ?? 1.5);
    }
  });
});
