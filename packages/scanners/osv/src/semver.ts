/** A version and the parts that decide its order. Numbers stay text, because a lockfile can hold one of any length. */
export interface Version {
  text: string;
  release: readonly string[];
  prerelease: readonly string[];
}

const NUMBER = /^(?:0|[1-9]\d*)$/;
const IDENTIFIER = /^(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*)$/;
const VERSION = /^(\d+\.\d+\.\d+)(?:-([\dA-Za-z.-]+))?(?:\+[\dA-Za-z-]+(?:\.[\dA-Za-z-]+)*)?$/;

/** Undefined for everything that is not strict semver, such as a URL or "1.0". */
export function parseVersion(text: string): Version | undefined {
  const [, core, suffix] = VERSION.exec(text) ?? [];
  if (core === undefined) return undefined;
  const release = core.split(".");
  const prerelease = suffix?.split(".") ?? [];
  const isValid = release.every((part) => NUMBER.test(part)) && prerelease.every((part) => IDENTIFIER.test(part));
  return isValid ? { text, release, prerelease } : undefined;
}

/** Semver precedence: negative when `a` is older. Build metadata plays no part in it. */
export function compareVersions(a: Version, b: Version): number {
  return compareParts(a.release, b.release) || comparePrereleases(a.prerelease, b.prerelease);
}

function comparePrereleases(a: readonly string[], b: readonly string[]): number {
  // A version without a prerelease is the finished one, so it is newer.
  if (a.length === 0 || b.length === 0) return b.length - a.length;
  return compareParts(a, b);
}

function compareParts(a: readonly string[], b: readonly string[]): number {
  for (const [index, left] of a.entries()) {
    const right = b[index];
    if (right === undefined) return 1;
    const order = compareIdentifiers(left, right);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

function compareIdentifiers(a: string, b: string): number {
  const [isNumberA, isNumberB] = [NUMBER.test(a), NUMBER.test(b)];
  if (isNumberA !== isNumberB) return isNumberA ? -1 : 1;
  // Without leading zeros the longer number is the larger one, and equal lengths compare like text.
  if (isNumberA && a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}
