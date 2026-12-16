import type { Page } from "@playwright/test";

export const MODES: Record<string, "" | "cine" | "lite"> = {
  "desktop-cine": "cine",
  "phone-lite": "lite",
  "desktop-reduced": "",
  "phone-reduced": "",
  "no-js": "",
};

export async function modeOf(page: Page): Promise<string> {
  return page.evaluate(() => document.documentElement.className.trim());
}

export async function waitForMode(page: Page, mode: string) {
  await page.waitForFunction((m) => document.documentElement.classList.contains(m), mode, { timeout: 5000 });
}

/** Scroll so that the named CSS animation on the element reports progress p (0..1). */
export async function scrollToProgress(
  page: Page,
  selector: string,
  animationName: string,
  p: number,
): Promise<number> {
  const max = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  const read = (y: number) =>
    page.evaluate(
      ({ selector, animationName, y }) => {
        window.scrollTo(0, y);
        return new Promise<number>((resolve) => {
          requestAnimationFrame(() => {
            const els = [...document.querySelectorAll(selector)];
            for (const el of els) {
              for (const a of el.getAnimations()) {
                if ((a as CSSAnimation).animationName === animationName) {
                  const t = a.effect?.getComputedTiming();
                  const prog = typeof t?.progress === "number" ? t.progress : null;
                  if (prog !== null) {
                    resolve(prog);
                    return;
                  }
                }
              }
            }
            resolve(Number.NaN);
          });
        });
      },
      { selector, animationName, y },
    );

  let lo = 0;
  let hi = max;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const cur = await read(mid);
    if (Number.isNaN(cur)) return mid;
    if (cur < p) lo = mid;
    else hi = mid;
    if (hi - lo < 1) break;
  }
  const y = (lo + hi) / 2;
  await read(y);
  return y;
}
