import type { Page } from "@playwright/test";

export type Matrix = { a: number; b: number; c: number; d: number; e: number; f: number };

export function parseTransform(value: string): Matrix {
  if (!value || value === "none") return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const m = value.match(/matrix\(([^)]+)\)/);
  if (m) {
    const [a, b, c, d, e, f] = m[1].split(",").map(Number);
    return { a, b, c, d, e, f };
  }
  const m3 = value.match(/matrix3d\(([^)]+)\)/);
  if (m3) {
    const v = m3[1].split(",").map(Number);
    return { a: v[0], b: v[1], c: v[4], d: v[5], e: v[12], f: v[13] };
  }
  return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
}

export async function style(page: Page, selector: string, prop: string, nth = 0): Promise<string> {
  return page
    .locator(selector)
    .nth(nth)
    .evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
}

export async function transform(page: Page, selector: string, nth = 0): Promise<Matrix> {
  return parseTransform(await style(page, selector, "transform", nth));
}

export async function opacity(page: Page, selector: string, nth = 0): Promise<number> {
  return Number(await style(page, selector, "opacity", nth));
}

export async function scrollY(page: Page, y: number) {
  await page.evaluate((v) => window.scrollTo(0, v), y);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

export function near(actual: number, expected: number, tol = 2) {
  if (Math.abs(actual - expected) > tol) {
    throw new Error(`expected ${expected} +/- ${tol}, got ${actual}`);
  }
}
