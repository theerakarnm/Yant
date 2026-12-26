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
  isVulnerable?: boolean;
  ecosystem?: string;
  purl?: unknown;
}
/** The coverage of a run whose report lists these lockfiles. */
function coverageOf(files: DependencyFile[], read: string[], packages: ReportedPackage[] = [], exitCode = 0) {
  const entries = packages.map(({ isVulnerable, ...found }) => ({
    package: { ecosystem: "npm", ...found },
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
    const safe = { name: "a", version: "", purl: "pkg:npm/a", isVulnerable: false };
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

const LOCKFILE = "package-lock.json";
const locked = [manifest("package.json"), lock(LOCKFILE)];
const gapsOf = (...packages: ReportedPackage[]) => coverageOf(locked, [LOCKFILE], packages)?.note;
const invalidNote = (count: number) =>
  `Dependencies were not fully checked: ${count} package(s) with an invalid name or version were left out.`;
const gitNote = (count: number) =>
  `Dependencies were not fully checked: ${count} git package(s) cannot be checked offline.`;

const versionNote = (count: number) =>
  `Dependencies were not fully checked: ${count} registry package(s) without a version cannot be checked.`;

describe("AC-20: git packages in the report", () => {
  const git = { name: "https://github.com/example/gitdep", version: "2.0.0", ecosystem: "GIT" };
  const safe = { name: "a", version: "1.0.0" };

  test("fail the stage whatever the exit code", () => {
    const coverage = { status: "failed" as const, note: gitNote(1) };
    expect(coverageOf(locked, [LOCKFILE], [safe, git], 0)).toEqual(coverage);
    expect(coverageOf(locked, [LOCKFILE], [safe, git], 1)).toEqual(coverage);
  });

  test("count once per lockfile, name and version", () => {
    expect(gapsOf(git, safe, git)).toBe(gitNote(1));
    expect(gapsOf(git, { ...git, version: "" }, { ...git, name: `${git.name}-b` })).toBe(gitNote(3));
    expect(coverageOf([lock("a/yarn.lock"), lock("b/yarn.lock")], ["a/yarn.lock", "b/yarn.lock"], [git])?.note).toBe(
      gitNote(2),
    );
  });

  test("count when any of the entries of a package is from git", () => {
    const registry = { ...git, ecosystem: "npm" };
    expect(gapsOf(git, registry)).toBe(gitNote(1));
    expect(gapsOf(registry, git)).toBe(gitNote(1));
  });

  test("are not counted as invalid too", () => {
    const vulnerable = { ...git, version: "", isVulnerable: true };
    expect(gapsOf(vulnerable)).toBe(gitNote(1));
    expect(gapsOf({ ...vulnerable, ecosystem: "npm" }, { ...git, version: "" })).toBe(gitNote(1));
    expect(gapsOf(vulnerable, { name: "b", version: "", isVulnerable: true })).toBe(`${invalidNote(1)} ${gitNote(1)}`);
  });
});

describe("AC-21: registry packages without a version in the report", () => {
  const registry = { name: "a", version: "", purl: "pkg:npm/a?source=PUBLIC_REGISTRY" };
  const local = { ...registry, purl: "pkg:npm/a?source=LOCAL" };

  test("fail the stage whatever the exit code", () => {
    const coverage = { status: "failed" as const, note: versionNote(1) };
    expect(coverageOf(locked, [LOCKFILE], [registry], 0)).toEqual(coverage);
    expect(coverageOf(locked, [LOCKFILE], [registry], 1)).toEqual(coverage);
  });

  test("count once per lockfile and name", () => {
    expect(gapsOf(registry, registry)).toBe(versionNote(1));
    expect(gapsOf(registry, { ...registry, name: "b", purl: "pkg:npm/b?source=PUBLIC_REGISTRY" })).toBe(versionNote(2));
    expect(
      coverageOf([lock("a/yarn.lock"), lock("b/yarn.lock")], ["a/yarn.lock", "b/yarn.lock"], [registry])?.note,
    ).toBe(versionNote(2));
  });

  test("count when any of the entries of a package is from the registry", () => {
    expect(gapsOf(registry, local)).toBe(versionNote(1));
    expect(gapsOf(local, registry)).toBe(versionNote(1));
    expect(gapsOf(local, local)).toBeUndefined();
  });

  test.each<[string, unknown]>([
    ["other qualifiers around it", "pkg:npm/a?arch=x&source=PUBLIC_REGISTRY&z=1"],
    ["a subpath", "pkg:npm/%40scope/a?source=PUBLIC_REGISTRY#lib/a"],
    ["an encoded value", "pkg:npm/a?source=PUBLIC%5FREGISTRY"],
    ["a key in capitals", "pkg:npm/a?SOURCE=PUBLIC_REGISTRY"],
    ["the qualifier twice", "pkg:npm/a?source=LOCAL&source=PUBLIC_REGISTRY"],
    ["a name that says LOCAL", "pkg:npm/a%3Fsource%3DLOCAL?source=PUBLIC_REGISTRY"],
    // Nobody can tell where such a package is from, so it must not pass as a local one.
    ["no purl", undefined],
    ["a purl of the wrong type", null],
    ["an empty purl", ""],
    ["a purl that is no purl", "source=LOCAL"],
    ["a purl of another type", "pkg:git/a?source=LOCAL"],
    ["a purl without a name", "pkg:npm/?source=LOCAL"],
    ["a purl with an unencoded name", "pkg:npm/a?source=LOCAL?source=PUBLIC_REGISTRY"],
    ["a purl with an unencoded # in the name", "pkg:npm/a#?source=PUBLIC_REGISTRY"],
  ])("count with %s", (_name, purl) => {
    expect(gapsOf({ ...registry, purl })).toBe(versionNote(1));
  });

  test.each<[string, string]>([
    ["LOCAL", "pkg:npm/a?source=LOCAL"],
    ["OTHER", "pkg:npm/a?source=OTHER"],
    ["LOCAL and a name that says otherwise", "pkg:npm/a%3Fsource%3DPUBLIC_REGISTRY?source=LOCAL"],
    ["LOCAL and a subpath that says otherwise", "pkg:npm/a?source=LOCAL#source=PUBLIC_REGISTRY"],
    ["LOCAL and another qualifier that says otherwise", "pkg:npm/a?source=LOCAL&x=source=PUBLIC_REGISTRY"],
    ["LOCAL and an encoded & in another qualifier", "pkg:npm/a?x=1%26source=PUBLIC_REGISTRY&source=LOCAL"],
    ["LOCAL and a key that ends the same", "pkg:npm/a?resource=PUBLIC_REGISTRY&source=LOCAL"],
    // What the tool writes for every lockfile except package-lock.json.
    ["missing", "pkg:npm/a"],
  ])("do not count when the source is %s", (_name, purl) => {
    expect(gapsOf({ ...registry, purl })).toBeUndefined();
  });

  test("do not count with a version, whatever the purl", () => {
    expect(gapsOf({ ...registry, version: "1.0.0" }, { name: "b", version: "1.0.0" })).toBeUndefined();
  });

  test("count in one group only: git, then invalid, then no version", () => {
    expect(gapsOf(registry, { ...registry, ecosystem: "GIT" })).toBe(gitNote(1));
    expect(gapsOf({ ...registry, isVulnerable: true })).toBe(invalidNote(1));
    expect(gapsOf(registry, { ...local, isVulnerable: true })).toBe(invalidNote(1));
    expect(gapsOf(registry, { ...local, isVulnerable: true }, { ...local, ecosystem: "GIT" })).toBe(gitNote(1));
  });

  test("have the last of the notes: files, invalid, git, no version", () => {
    const packages = [
      registry,
      { name: "b", version: "", ecosystem: "GIT" },
      { name: "c", version: "", isVulnerable: true },
      { name: "d", version: "1.0.0" },
    ];
    expect(coverageOf([...locked, manifest("app/package.json")], [LOCKFILE], packages)).toEqual({
      status: "failed",
      note: [unread(1, "app/package.json").note, invalidNote(1), gitNote(1), versionNote(1)].join(" "),
    });
  });
});

describe("AC-22: packages of the repo itself in the report", () => {
  const files = [manifest("package.json"), lock("bun.lock"), lock("yarn.lock")];
  const read = ["bun.lock", "yarn.lock"];
  const bunMember = { name: "a", version: "workspace:packages/a" };
  const yarnMember = { name: "a", version: "0.0.0-use.local" };

  test.each<[string, string, ReportedPackage]>([
    ["from git", "bun.lock", { ...bunMember, ecosystem: "GIT" }],
    ["from git", "yarn.lock", { ...yarnMember, ecosystem: "GIT" }],
    ["with an invalid name", "bun.lock", { ...bunMember, name: "a\u0007", isVulnerable: true }],
    ["with an invalid name", "yarn.lock", { ...yarnMember, name: "", isVulnerable: true }],
    [
      "with a path that is too long",
      "bun.lock",
      { name: "a", version: `workspace:${"a".repeat(250)}`, isVulnerable: true },
    ],
  ])("one %s is no gap, and %s still counts as read", (_name, path, member) => {
    expect(coverageOf([manifest("package.json"), lock(path)], [path], [member])).toBeUndefined();
  });

  test("the same version in the other lockfile is still a gap", () => {
    for (const member of [bunMember, yarnMember]) {
      expect(coverageOf(files, read, [{ ...member, ecosystem: "GIT" }])?.note).toBe(gitNote(1));
      expect(coverageOf(files, read, [{ ...member, name: "", isVulnerable: true }])?.note).toBe(invalidNote(1));
    }
  });

  test("a git package next to one is still a gap", () => {
    const git = { name: "b", version: "2.0.0", ecosystem: "GIT" };
    expect(coverageOf([lock("bun.lock")], ["bun.lock"], [{ ...bunMember, ecosystem: "GIT" }, git])?.note).toBe(
      gitNote(1),
    );
  });
});
