import { expect, test } from "@playwright/test";
import { near, opacity, style, transform } from "./helpers";
import { scrollToProgress } from "./mode";

const waitlistJson = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

test.describe("act 6", () => {
  test("waitlist island JS loads only after approaching act 6", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    const chunks: string[] = [];
    page.on("request", (r) => {
      if (/Waitlist\.[\w-]+\.js/.test(r.url())) chunks.push(r.url());
    });
    await page.goto("/");
    await page.waitForTimeout(600);
    expect(chunks).toEqual([]);
    await page.locator("#act6").scrollIntoViewIfNeeded();
    await expect.poll(() => chunks.length).toBeGreaterThan(0);
  });

  test("A6-1/A6-7 static layout shows the smoke waitlist form", async ({ page }, testInfo) => {
    if (
      !testInfo.project.name.includes("reduced") &&
      testInfo.project.name !== "no-js" &&
      testInfo.project.name !== "phone-lite"
    )
      test.skip();
    await page.goto("/");
    expect(await style(page, "#act6", "background-color")).toBe("rgb(255, 255, 255)");
    await expect(page.locator("#act6")).toHaveAttribute("data-site-mode", "smoke");
    await expect(page.locator("#act6 h2")).toHaveText("เช็กฟรีใน 1 วัน");
    await expect(page.locator("#yWait")).toBeVisible();
    await expect(page.locator("#yWlEmail")).toBeVisible();
    await expect(page.locator("label[for='yWlEmail']")).toHaveText("อีเมล");
    await expect(page.locator("#yWlEmail")).toHaveAttribute("placeholder", "you@example.com");
    await expect(page.locator("button.y-cta")).toHaveText("ลงชื่อรอใช้งาน");
    await expect(page.locator(".y-drop")).toHaveCount(0);
    const badges = await page.locator(".a6-badges li").allTextContents();
    expect(badges.map((b) => b.trim())).toEqual(["สแกนรอบแรกฟรี", "รองรับมาตรฐาน PDPA", "ลบโค้ดทิ้งทันที"]);
    expect(await style(page, ".a6-wait", "border-radius")).toBe("28px");
    await expect(page.locator(".y-glow-r")).toBeAttached();
    if (testInfo.project.name.includes("reduced")) {
      expect(await style(page, ".y-glow-r", "animation-name")).toBe("none");
      expect(await style(page, ".a2-blink", "animation-name")).toBe("none");
    }
  });

  test("A6-3 waitlist reveals source after email and submits", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine" && testInfo.project.name !== "phone-lite") test.skip();
    const bodies: unknown[] = [];
    await page.route("**/api/waitlist", async (route) => {
      bodies.push(route.request().postDataJSON());
      await route.fulfill(waitlistJson({ ok: true }));
    });
    await page.addInitScript(() => {
      (window as any).__csp = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        (window as any).__csp.push((e as SecurityPolicyViolationEvent).violatedDirective);
      });
    });
    await page.goto("/");
    await page.locator("#yWait").scrollIntoViewIfNeeded();
    await page.waitForFunction(() => {
      const el = document.querySelector("astro-island");
      return el && !el.hasAttribute("ssr");
    });
    await expect(page.locator("#yWlSourceField")).toHaveCount(0);
    await page.locator("#yWlEmail").fill("foo@example.com");
    await expect(page.locator("#yWlSourceField")).toBeVisible();
    await page.locator("#yWlSource").fill("เพื่อนแนะนำ");
    await page.locator("button.y-cta").click();
    await expect(page.locator("#yWait")).toHaveAttribute("data-state", "success");
    await expect(page.locator(".a6-wait-success")).toHaveText("บันทึกอีเมลแล้ว เราจะแจ้งให้ทราบเมื่อเปิดให้ใช้งาน");
    expect(bodies).toEqual([{ email: "foo@example.com", source: "เพื่อนแนะนำ", website: "" }]);
    await expect.poll(async () => page.evaluate(() => (window as any).__csp.length)).toBe(0);
  });

  test("A6-4 waitlist shows a rate-limit error", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.route("**/api/waitlist", (route) =>
      route.fulfill(waitlistJson({ ok: false, code: "RATE_LIMITED" }, 429)),
    );
    await page.goto("/");
    await page.locator("#yWait").scrollIntoViewIfNeeded();
    await page.waitForFunction(() => {
      const el = document.querySelector("astro-island");
      return el && !el.hasAttribute("ssr");
    });
    await page.locator("#yWlEmail").fill("foo@example.com");
    await page.locator("button.y-cta").click();
    await expect(page.locator("#yWait")).toHaveAttribute("data-state", "error");
    await expect(page.locator("#yWlStatus")).toHaveText("ลองใหม่อีกครั้งในอีกสักครู่");
  });

  test("A6-2 cine spring entrance and badge rise", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.goto("/");
    await page.waitForTimeout(1000);
    await scrollToProgress(page, ".a6-wait", "ySpring", 0);
    const m0 = await transform(page, ".a6-wait");
    near(m0.f, 90, 5);
    near(m0.a, 0.94, 0.03);
    expect(await opacity(page, ".a6-wait")).toBeCloseTo(0.2, 1);
    await scrollToProgress(page, ".a6-wait", "ySpring", 1);
    near((await transform(page, ".a6-wait")).a, 1, 0.02);
    expect(await opacity(page, ".a6-wait")).toBeGreaterThan(0.99);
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
    const card = await page.locator("#yWait").boundingBox();
    near(card!.width, 390 - 40, 2);
    expect(await style(page, ".y-cta", "font-size")).toBe("17px");
    expect(await style(page, ".y-cta", "padding")).toBe("16px 22px");
  });
});
