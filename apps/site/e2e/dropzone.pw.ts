import { expect, test } from "@playwright/test";

const zip = (name = "app.zip", bytes = 2048) => ({
  name,
  mimeType: "application/zip",
  buffer: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(bytes - 4)]),
});

async function openAct6(page: any) {
  await page.addInitScript(() => {
    (window as any).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as any).__csp.push((e as SecurityPolicyViolationEvent).violatedDirective);
    });
  });
  await page.goto("/");
  await page.locator("#act6").scrollIntoViewIfNeeded();
  await expect(page.locator("#yDrop")).toHaveAttribute("data-state", "empty");
  // wait for the island chunk (hydration)
  await page.waitForFunction(() => {
    const input = document.getElementById("yFile") as HTMLInputElement | null;
    return input && !input.getAttribute("onchange");
  });
}

test.describe("dropzone island", () => {
  test("island JS loads only after approaching act 6", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    const chunks: string[] = [];
    page.on("request", (r) => {
      if (/Dropzone\.[\w-]+\.js/.test(r.url())) chunks.push(r.url());
    });
    await page.goto("/");
    await page.waitForTimeout(600);
    expect(chunks).toEqual([]);
    await page.locator("#act6").scrollIntoViewIfNeeded();
    await expect.poll(() => chunks.length).toBeGreaterThan(0);
  });

  test("A6-3 empty -> selected -> uploading, double press ignored", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine" && testInfo.project.name !== "phone-lite") test.skip();
    await openAct6(page);
    const before = await page.locator("#yDrop").boundingBox();
    await page.setInputFiles("#yFile", zip("app.zip", 2048));
    await expect(page.locator("#yDrop")).toHaveAttribute("data-state", "selected");
    await expect(page.locator(".a6-zipchip")).toHaveText("ZIP");
    await expect(page.locator(".a6-fname")).toHaveText("app.zip");
    await expect(page.locator(".a6-fsize")).toHaveText("2 KB");
    await expect(page.locator(".a6-hint")).toHaveText("เลือกไฟล์แล้ว คลิกเพื่อเปลี่ยนไฟล์");
    const after = await page.locator("#yDrop").boundingBox();
    expect(after!.height).toBeGreaterThan(200);

    // Two synchronous presses: the second must be ignored once uploading starts.
    await page.evaluate(() => {
      const btn = document.querySelector(".y-cta") as HTMLButtonElement;
      btn.click();
      btn.click();
    });
    await expect(page.locator("#yDrop")).toHaveAttribute("data-state", "uploading");
    await expect(page.locator(".a6-fname")).toHaveCount(0);
    await expect(page.locator(".a6-uname")).toHaveText("app.zip");
    await expect(page.locator(".a6-uptxt")).toContainText("กำลังอัปโหลด");
    await expect(page.locator(".a6-uptxt")).toContainText("%");
    await expect(page.locator("#yFile")).toBeDisabled();
    await expect(page.locator(".y-cta")).toHaveAttribute("aria-disabled", "true");
    await expect
      .poll(async () => Number((await page.locator(".a6-uptxt").innerText()).match(/(\d+)%/)?.[1] ?? 0))
      .toBeGreaterThan(0);
    await expect.poll(async () => page.evaluate(() => (window as any).__csp.length)).toBe(0);
    expect(before).not.toBeNull();
  });

  test("A6-4 CTA with no file opens picker, drag over styles, wrong type rejected", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await openAct6(page);
    const chooserPromise = page.waitForEvent("filechooser");
    await page.locator(".y-cta").click();
    const chooser = await chooserPromise;
    expect(chooser).toBeDefined();

    await page
      .locator("#yDrop")
      .dispatchEvent("dragover", { dataTransfer: await page.evaluateHandle(() => new DataTransfer()) });
    await expect(page.locator("#yDrop")).toHaveAttribute("data-over", "true");
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#yDrop")!).borderColor)).toBe(
      "rgb(59, 130, 246)",
    );
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#yDrop")!).backgroundColor)).toBe(
      "rgb(238, 244, 255)",
    );
    await page.locator("#yDrop").dispatchEvent("dragleave");
    await expect(page.locator("#yDrop")).toHaveAttribute("data-over", "false");

    await page.setInputFiles("#yFile", { name: "photo.png", mimeType: "image/png", buffer: Buffer.from("not a zip") });
    await expect(page.locator("#yDrop")).toHaveAttribute("data-state", "error");
    await expect(page.locator("#yDrop")).not.toHaveAttribute("data-state", "selected");
  });

  test("keyboard path reaches the file input and CTA", async ({ page }, testInfo) => {
    if (testInfo.project.name !== "desktop-cine") test.skip();
    await page.goto("/");
    await page.locator("#yFile").focus();
    await expect(page.locator("#yFile")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator(".y-cta")).toBeFocused();
  });
});
