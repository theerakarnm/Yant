import { describe, expect, test } from "bun:test";
import type { DependencyFile } from "@yant/core";
import { osv } from "./index.ts";

const context = { sourceDir: "source", sourceRoot: "/work/source", reportPath: "/reports/a.json", dataDir: "/data" };
const stack = {
  languages: [],
  frameworks: [],
  databases: [],
  authProviders: [],
  deployTargets: [],
  hasDocker: false,
};
const targetOf = (dependencyFiles: DependencyFile[]) => ({ stack, dependencyFiles, totalBytes: 1 });

const npm = { ecosystem: "npm", workspaceRoot: false } as const;
const manifest = (path: string, declares = true): DependencyFile => ({ ...npm, path, kind: "manifest", declares });
const workspace = (path: string): DependencyFile => ({ ...manifest(path), workspaceRoot: true });
const lock = (path: string): DependencyFile => ({ ...npm, path, kind: "lockfile" });
const python: DependencyFile = { path: "setup.py", ecosystem: "python", kind: "manifest", workspaceRoot: false };

describe("appliesTo", () => {
  test.each<[string, DependencyFile[], boolean]>([
    ["nothing", [], false],
    ["a manifest that declares nothing", [manifest("package.json", false)], false],
    ["a manifest with dependencies", [manifest("a/package.json", false), manifest("b/package.json")], true],
    ["a lockfile without a manifest", [lock("yarn.lock")], true],
    ["a lockfile with the manifest in another folder", [manifest("package.json", false), lock("a/yarn.lock")], true],
    ["an old lockfile beside an empty manifest", [manifest("a/package.json", false), lock("a/yarn.lock")], false],
    ["another language", [python], false],
  ])("%s", (_name, files, applies) => {
    expect(osv.appliesTo(targetOf(files))).toBe(applies);
  });
});

interface ReportedPackage {
  name: string;
  version: string;
  isVulnerable: boolean;
}
/** The coverage of a run whose report lists these lockfiles. */
function coverageOf(files: DependencyFile[], read: string[], packages: ReportedPackage[] = [], exitCode = 0) {
  const entries = packages.map(({ name, version, isVulnerable }) => ({
    package: { name, version },
    ...(isVulnerable ? { groups: [{ ids: ["GHSA-1"] }], vulnerabilities: [{ id: "GHSA-1" }] } : {}),
  }));
  const results = read.map((path) => ({ source: { path: `/work/source/${path}` }, packages: entries }));
  const output = { exitCode, stdout: "", stderr: "", report: JSON.stringify({ results }) };
  return osv.coverage?.(output, targetOf(files), context);
}
const unread = (count: number, paths: string) => ({
  status: "failed" as const,
  note: `Dependencies were not fully checked: ${count} file(s) without a readable lockfile: ${paths}.`,
});

describe("coverage", () => {
  test.each<[string, DependencyFile[], string[]]>([
    ["a lockfile beside the manifest", [manifest("a/package.json"), lock("a/yarn.lock")], ["a/yarn.lock"]],
    ["a lockfile without a manifest", [lock("yarn.lock")], ["yarn.lock"]],
    [
      "members of the workspace in the root",
      [workspace("package.json"), manifest("a/package.json"), manifest("a/b/c/package.json"), lock("yarn.lock")],
      ["yarn.lock"],
    ],
    [
      "members of a workspace in a subfolder",
      [workspace("app/package.json"), manifest("app/a/package.json"), lock("app/yarn.lock")],
      ["app/yarn.lock"],
    ],
    ["a manifest that declares nothing", [manifest("package.json", false), lock("a/yarn.lock")], ["a/yarn.lock"]],
    ["an old lockfile beside such a manifest", [manifest("package.json", false), lock("yarn.lock")], []],
    [
      "bun.lockb beside a bun.lock that was read",
      [manifest("package.json"), lock("bun.lock"), lock("bun.lockb")],
      ["bun.lock"],
    ],
    ["another language", [python], []],
  ])("no gap: %s", (_name, files, read) => {
    expect(coverageOf(files, read)).toBeUndefined();
  });

  test.each<[string, DependencyFile[], string[], number, string]>([
    ["a manifest without a lockfile", [manifest("package.json")], [], 1, "package.json"],
    [
      "a lockfile that was not read, beside its manifest",
      [manifest("a/package.json"), lock("a/yarn.lock"), manifest("b/package.json"), lock("b/yarn.lock")],
      ["b/yarn.lock"],
      2,
      "a/package.json, a/yarn.lock",
    ],
    ["a lockfile that was not read, without a manifest", [lock("a/yarn.lock")], [], 1, "a/yarn.lock"],
    [
      "a nested app below a root that is no workspace",
      [manifest("package.json"), manifest("app/package.json"), lock("yarn.lock")],
      ["yarn.lock"],
      1,
      "app/package.json",
    ],
    [
      "an app beside a workspace whose name starts the same",
      [workspace("app/package.json"), manifest("app2/package.json"), lock("app/yarn.lock")],
      ["app/yarn.lock"],
      1,
      "app2/package.json",
    ],
    [
      "a workspace root whose own lockfile was not read",
      [workspace("package.json"), manifest("a/package.json"), lock("yarn.lock"), lock("b/yarn.lock")],
      ["b/yarn.lock"],
      3,
      "a/package.json, package.json, yarn.lock",
    ],
    ["only bun.lockb", [manifest("package.json"), lock("bun.lockb")], [], 2, "bun.lockb, package.json"],
    [
      "bun.lockb beside a bun.lock that was not read",
      [workspace("package.json"), lock("bun.lock"), lock("bun.lockb"), lock("yarn.lock")],
      ["yarn.lock"],
      2,
      "bun.lock, bun.lockb",
    ],
    [
      "bun.lockb with a bun.lock in another folder",
      [lock("a/bun.lockb"), lock("bun.lock")],
      ["bun.lock"],
      1,
      "a/bun.lockb",
    ],
    [
      "package-lock.json beside npm-shrinkwrap.json, which npm prefers",
      [manifest("package.json"), lock("npm-shrinkwrap.json"), lock("package-lock.json")],
      ["npm-shrinkwrap.json"],
      1,
      "package-lock.json",
    ],
  ])("gap: %s", (_name, files, read, count, paths) => {
    expect(coverageOf(files, read)).toEqual(unread(count, paths));
    // Exit code 1 also comes with a lockfile that was not read, so it must make no difference.
    expect(coverageOf(files, read, [], 1)).toEqual(unread(count, paths));
  });

  test("the note names three files at most, sorted, short and without control characters", () => {
    const long = `d/${"ก".repeat(200)}`;
    const files = ["z", "b\u001b[31m\n", long, "a"].map((folder) => manifest(`${folder}/package.json`));
    expect(coverageOf(files, [])).toEqual(unread(4, `a/package.json, b[31m/package.json, d/${"ก".repeat(98)}`));
  });

  test("a cut never leaves half a character", () => {
    const note = coverageOf([manifest(`${"a".repeat(99)}😀/package.json`)], [])?.note;
    expect(note).toEndWith(`${"a".repeat(99)}😀.`);
  });

  test("a vulnerable package that a result cannot hold is a gap, and one without a problem is not", () => {
    const files = [manifest("package.json"), lock("yarn.lock")];
    const safe = { name: "a", version: "", isVulnerable: false };
    const bad = { name: "b\u0007", version: "1.0.0", isVulnerable: true };
    const good = { name: "c", version: "1.0.0", isVulnerable: true };
    const note = "Dependencies were not fully checked: 2 package(s) with an invalid name or version were left out.";
    expect(coverageOf(files, ["yarn.lock"], [safe, good])).toBeUndefined();
    expect(coverageOf(files, ["yarn.lock"], [safe, bad, { ...bad, version: "" }, good])).toEqual({
      status: "failed",
      note,
    });
    expect(coverageOf([...files, manifest("a/package.json")], ["yarn.lock"], [bad, { ...bad, version: "" }])).toEqual({
      status: "failed",
      note: `${unread(1, "a/package.json").note} ${note}`,
    });
  });
});
