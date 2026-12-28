import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Ref, refProblems, releaseVersion, verifyRef } from "./verify-ref.mts";

setDefaultTimeout(60_000); // The cases with a repository start many processes.

const good: Ref = { tag: "v0.1.0", version: "0.1.0", shallow: false, isHead: true, onMain: true };

describe("the decision about a tag", () => {
  test("a tag that equals the version, on main, is fine", () => {
    expect(refProblems(good)).toEqual([]);
  });

  test.each(["v0.1.0-rc.1", "v0.1.0+build", "0.1.0", "v0.1", "v0.1.0.0", "V0.1.0", "v0.1.0\n", " v0.1.0", "v", ""])(
    "AC-27: %j is not a release tag",
    (tag) => {
      expect(refProblems({ ...good, tag })).toContain("the tag is not vX.Y.Z");
    },
  );

  test.each(["v0.1.1", "v1.1.0", "v00.1.0"])("AC-27: %s is not the version 0.1.0", (tag) => {
    expect(refProblems({ ...good, tag })).toEqual([`the tag is ${tag}, but the version is 0.1.0`]);
  });

  test("AC-27: a commit that is not on main fails", () => {
    expect(refProblems({ ...good, onMain: false })).toEqual(["the tagged commit is not on origin/main"]);
  });

  test("a tag on another commit than the one that is built fails", () => {
    expect(refProblems({ ...good, isHead: false })).toEqual(["the tag is not on the commit that is checked out"]);
  });

  test("a shallow clone fails, whatever the rest says", () => {
    expect(refProblems({ ...good, shallow: true })).toEqual(["a shallow clone cannot show what is on main"]);
  });
});

describe("the version of a release", () => {
  test("is the one that all places have", () => {
    expect(releaseVersion({ a: "0.1.0", b: "0.1.0" })).toBe("0.1.0");
  });

  test("AC-27: places that differ are an error that names them", () => {
    expect(() => releaseVersion({ a: "0.1.0", ENGINE_VERSION: "0.0.0" })).toThrow(
      "a is 0.1.0, ENGINE_VERSION is 0.0.0",
    );
  });
});

describe("a repository", () => {
  const temp = mkdtempSync(join(tmpdir(), "yant-verify-ref-"));
  afterAll(() => rmSync(temp, { recursive: true, force: true }));

  // No GIT_* variable and no config of the host may reach the temporary repositories.
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
  };
  function git(cwd: string, ...args: string[]): void {
    const { status, stderr } = spawnSync("git", args, { cwd, env, encoding: "utf8" });
    if (status !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`);
  }
  /** main has two commits, and the branch "side" one more. The clone has all of them. */
  function clone(prepare: (origin: string) => void, ...options: string[]): string {
    const origin = mkdtempSync(join(temp, "origin-"));
    git(origin, "init", "--quiet", "--initial-branch=main");
    git(origin, "commit", "--quiet", "--allow-empty", "-m", "feat: one");
    git(origin, "commit", "--quiet", "--allow-empty", "-m", "feat: two");
    prepare(origin);
    const copy = mkdtempSync(join(temp, "clone-"));
    git(copy, "clone", "--quiet", ...options, `file://${origin}`, ".");
    return copy;
  }
  const tagMain = (origin: string) => git(origin, "tag", "v0.1.0");

  test("passes for a tag on main", () => {
    expect(() => verifyRef(clone(tagMain), "v0.1.0", "0.1.0")).not.toThrow();
  });

  test("passes for an annotated tag on an older commit of main", () => {
    const copy = clone((origin) => {
      git(origin, "tag", "--annotate", "--message", "release", "v0.1.0");
      git(origin, "commit", "--quiet", "--allow-empty", "-m", "feat: three");
    });
    git(copy, "checkout", "--quiet", "v0.1.0");
    expect(() => verifyRef(copy, "v0.1.0", "0.1.0")).not.toThrow();
  });

  test("AC-27: fails for a tag on a commit that is only on another branch", () => {
    const copy = clone((origin) => {
      git(origin, "switch", "--quiet", "--create", "side");
      git(origin, "commit", "--quiet", "--allow-empty", "-m", "feat: side");
      tagMain(origin);
    });
    expect(() => verifyRef(copy, "v0.1.0", "0.1.0")).toThrow("not on origin/main");
  });

  test("fails when another commit is checked out", () => {
    const copy = clone(tagMain);
    git(copy, "checkout", "--quiet", "HEAD~1");
    expect(() => verifyRef(copy, "v0.1.0", "0.1.0")).toThrow("not on the commit that is checked out");
  });

  test("fails in a shallow clone", () => {
    expect(() => verifyRef(clone(tagMain, "--depth=1"), "v0.1.0", "0.1.0")).toThrow("shallow");
  });

  test.each(["v0.1.0", "--all", "main"])("fails for %j when no such tag exists", (tag) => {
    expect(() =>
      verifyRef(
        clone(() => {}),
        tag,
        "0.1.0",
      ),
    ).toThrow("no such tag");
  });

  // git sets GIT_DIR for a hook and for "git rebase --exec".
  test("reads the given repository when GIT_DIR of the caller names another one", () => {
    const copy = clone(tagMain);
    const other = clone(() => {});
    const before = process.env.GIT_DIR;
    process.env.GIT_DIR = join(other, ".git");
    try {
      expect(() => verifyRef(copy, "v0.1.0", "0.1.0")).not.toThrow();
    } finally {
      if (before === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = before;
    }
  });

  test("fails when the clone has no origin/main", () => {
    const copy = clone(tagMain);
    git(copy, "update-ref", "-d", "refs/remotes/origin/main");
    expect(() => verifyRef(copy, "v0.1.0", "0.1.0")).toThrow("git rev-list exited with 128");
  });
});
