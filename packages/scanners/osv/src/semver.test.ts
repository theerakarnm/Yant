import { expect, test } from "bun:test";
import { compareVersions, parseVersion } from "./semver.ts";

function compare(a: string, b: string): number {
  const [left, right] = [parseVersion(a), parseVersion(b)];
  if (left === undefined || right === undefined) throw new Error(`not a version: ${a} or ${b}`);
  return Math.sign(compareVersions(left, right));
}

test.each([
  ["1.2.3", "1.2.4"],
  ["1.2.9", "1.2.10"],
  ["1.9.0", "1.10.0"],
  ["9.0.0", "10.0.0"],
  // A prerelease comes before its release, and the order inside prereleases is the example of semver.org.
  ["1.0.0-alpha", "1.0.0-alpha.1"],
  ["1.0.0-alpha.1", "1.0.0-alpha.beta"],
  ["1.0.0-alpha.beta", "1.0.0-beta"],
  ["1.0.0-beta.2", "1.0.0-beta.11"],
  ["1.0.0-beta.11", "1.0.0-rc.1"],
  ["1.0.0-rc.1", "1.0.0"],
  // Both sides are the same double, so numbers would call them equal.
  ["9007199254740992.0.0", "9007199254740993.0.0"],
  ["1.0.0-9007199254740992", "1.0.0-9007199254740993"],
])("%s is older than %s", (older, newer) => {
  expect(compare(older, newer)).toBe(-1);
  expect(compare(newer, older)).toBe(1);
});

test("build metadata does not change the order", () => {
  expect(compare("1.0.0+a", "1.0.0+b.7")).toBe(0);
});

test.each([
  "",
  "1",
  "1.0",
  "v1.0.0",
  " 1.0.0",
  "1.0.0\n",
  "01.0.0",
  "1.0.0-01",
  "1.0.0-",
  "1.0.0-a..b",
  "1.0.0+",
  "file:../a",
])("%j is not a version", (text) => {
  expect(parseVersion(text)).toBeUndefined();
});
