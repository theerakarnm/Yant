import { expect, test } from '@playwright/test';
import { MODES, modeOf } from './mode';

const mode = (project: string) => MODES[project];

test.describe('global acceptance', () => {
  test('G1 structure: lang, one h1, five h2 in order', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'th');
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('h1')).toHaveText('สร้างระบบด้วย AI เสร็จใน 3 วัน...');
    const h2 = await page.locator('h2').allTextContents();
    expect(h2.map((s) => s.trim())).toEqual([
      'ระเบิดเวลาหลังบ้าน',
      'ตัวเลขจริง',
      'ตรวจโค้ด 2 ขั้น ในระบบปิดที่ไม่มีอะไรหลุดออก',
      'ผลตรวจภาษาคน ไม่ใช่ภาษาต่างดาว',
      'เช็กฟรีใน 1 วัน',
    ]);
  });

  test('G2 static fallback: reduced motion and no-js', async ({ page }, testInfo) => {
    const project = testInfo.project.name;
    if (!project.includes('reduced') && project !== 'no-js') test.skip();
    await page.goto('/');
    expect(await modeOf(page)).toBe('');
    const scrollAnims = await page.evaluate(() => {
      if (typeof document.getAnimations !== 'function') return 0;
      return document.getAnimations().filter((a) => {
        const t = (a as any).timeline as any;
        return t && t.constructor && /Scroll|View/.test(t.constructor.name);
      }).length;
    });
    expect(scrollAnims).toBe(0);
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('#act6 h2')).toBeVisible();
  });

  test('G3 no horizontal scroll', async ({ page }, testInfo) => {
    await page.goto('/');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(['desktop-cine', 'desktop-reduced', 'no-js', 'phone-lite', 'phone-reduced']).toContain(testInfo.project.name);
  });

  test('G5 same-origin only, no console errors, no CSP violations', async ({ page }, testInfo) => {
    if (testInfo.project.name === 'no-js') test.skip();
    const errors: string[] = [];
    const external: string[] = [];
    const csp: string[] = [];
    await page.addInitScript(() => {
      (window as any).__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        (window as any).__cspViolations.push(`${(e as SecurityPolicyViolationEvent).violatedDirective} ${(e as SecurityPolicyViolationEvent).blockedURI}`);
      });
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (url.host !== '127.0.0.1:4321') {
        if (url.protocol !== 'data:' && url.protocol !== 'blob:') external.push(req.url());
      }
    });
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    csp.push(...((await page.evaluate(() => (window as any).__cspViolations ?? [])) as string[]));
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
    expect(csp).toEqual([]);
  });

  test('G7 mode class is set before DOMContentLoaded and does not change afterwards', async ({ page }, testInfo) => {
    if (testInfo.project.name === 'no-js') {
      await page.goto('/');
      expect(await modeOf(page)).toBe('');
      return;
    }
    await page.addInitScript(() => {
      (window as any).__classAtDcl = null;
      document.addEventListener('DOMContentLoaded', () => {
        (window as any).__classAtDcl = document.documentElement.className.trim();
      });
    });
    await page.goto('/');
    await page.waitForLoadState('load');
    const atDcl = await page.evaluate(() => (window as any).__classAtDcl);
    const atLoad = await modeOf(page);
    await page.waitForTimeout(200);
    const later = await modeOf(page);
    expect(atDcl).toBe(mode(testInfo.project.name));
    expect(atLoad).toBe(atDcl);
    expect(later).toBe(atDcl);
  });

  test('mode switches on resize and reduced-motion change', async ({ page }, testInfo) => {
    if (testInfo.project.name !== 'desktop-cine') test.skip();
    await page.goto('/');
    await expect
      .poll(async () => modeOf(page))
      .toBe('cine');
    await page.setViewportSize({ width: 700, height: 900 });
    await expect
      .poll(async () => modeOf(page))
      .toBe('lite');
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect
      .poll(async () => modeOf(page))
      .toBe('cine');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(async () => modeOf(page)).toBe('');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect
      .poll(async () => modeOf(page))
      .toBe('cine');
  });

  test('header link scrolls to act 6 below the sticky header', async ({ page }) => {
    await page.goto('/');
    await page.locator('header a', { hasText: 'สแกนฟรี' }).click();
    const top = await page.evaluate(() => document.getElementById('act6')!.getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual(63);
  });
});
