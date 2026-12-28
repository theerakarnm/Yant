import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { changelogOf, renderChangelog } from "./write-changelog.mts";

setDefaultTimeout(60_000); // The cases with a repository start many processes.

const scripts = fileURLToPath(new URL(".", import.meta.url));

describe("the text", () => {
  const render = (...messages: string[]) => renderChangelog([{ title: "0.1.0", messages }]);

  test("the first line says that nobody edits the file by hand", () => {
    const [first] = render().split("\n");
    expect(first).toStartWith("<!--");
    expect(first).toEndWith("-->");
    expect(first).toContain("scripts/write-changelog.mts");
    expect(first).toContain("Do not edit");
  });

  test("groups the commits and leaves the other types out", () => {
    const text = render(
      "fix(core): b",
      "feat: a new thing",
      "docs: not listed",
      "chore(deps): not listed",
      "perf(sandbox): faster",
      "revert: feat: the old thing",
      "feat(core)!: another shape",
      "Merge branch 'x'",
      "feature: not a type",
    );
    expect(text.slice(text.indexOf("## "))).toBe(`## 0.1.0

### Breaking changes

- **core:** another shape

### Features

- a new thing

### Fixes

- **core:** b

### Performance

- **sandbox:** faster

### Reverts

- feat: the old thing
`);
  });

  test.each([
    ["a mark on a type that is not listed", "chore!: drop Node 20"],
    ["a footer", "chore: drop Node 20\n\nBREAKING CHANGE: Node 22 is needed."],
    ["a footer with a hyphen", "chore: drop Node 20\n\nA body.\n\nBREAKING-CHANGE: Node 22 is needed."],
  ])("a breaking change is listed for %s", (_name, message) => {
    expect(render(message)).toContain("### Breaking changes\n\n- drop Node 20\n");
  });

  test("the words in the middle of a body are not a footer", () => {
    expect(render("chore: a\n\nThis is no BREAKING CHANGE: nothing breaks.")).not.toContain("Breaking");
  });

  test("the order of the commits does not matter, and neither does a commit that came twice", () => {
    const messages = ["feat(b): two", "feat(a): one", "feat: Zero", "feat: zero", "feat(b): one", "fix: x"];
    const text = render(...messages);
    expect(render(...messages.toReversed(), "feat(a): one")).toBe(text);
    expect(text.match(/^- .*$/gm)).toEqual(["- **a:** one", "- **b:** one", "- **b:** two", "- Zero", "- zero", "- x"]);
  });

  test("a version without a listed commit says so", () => {
    expect(render("docs: a")).toEndWith("## 0.1.0\n\nNo changes to the behavior.\n");
  });
});

describe("a repository", () => {
  const temp = mkdtempSync(join(tmpdir(), "yant-changelog-"));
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
  let count = 0;
  /** A commit that changes the given files. */
  function commit(repository: string, message: string, ...files: string[]): void {
    for (const file of files.length > 0 ? files : ["packages/a.ts"]) {
      mkdirSync(dirname(join(repository, file)), { recursive: true });
      writeFileSync(join(repository, file), String(count++));
    }
    git(repository, "add", ".");
    git(repository, "commit", "--quiet", "-m", message);
  }
  function setVersion(repository: string, version: string): void {
    mkdirSync(join(repository, "packages/contracts"), { recursive: true });
    writeFileSync(join(repository, "packages/contracts/package.json"), JSON.stringify({ version }));
    commit(repository, `chore: version ${version}`);
  }
  function newRepository(version = "0.1.0"): string {
    const repository = mkdtempSync(join(temp, "repository-"));
    git(repository, "init", "--quiet", "--initial-branch=main");
    setVersion(repository, version);
    return repository;
  }
  const headings = (repository: string) => changelogOf(repository).match(/^## .*$/gm);

  test("is the same before and after the tag of its version", () => {
    const repository = newRepository();
    commit(repository, "feat: one");
    commit(repository, "fix: two");
    const before = changelogOf(repository);
    expect(before).toContain("## 0.1.0\n\n### Features\n\n- one\n\n### Fixes\n\n- two\n");
    git(repository, "tag", "v0.1.0");
    expect(changelogOf(repository)).toBe(before);
    git(repository, "tag", "--delete", "v0.1.0");
    git(repository, "tag", "--annotate", "--message", "release", "v0.1.0");
    expect(changelogOf(repository)).toBe(before);
  });

  test("is the same before and after the tag when nothing is listed", () => {
    const repository = newRepository();
    const before = changelogOf(repository);
    git(repository, "tag", "v0.1.0");
    expect(changelogOf(repository)).toBe(before);
  });

  test("commits after the tag are unreleased until the version changes", () => {
    const repository = newRepository();
    commit(repository, "feat: one");
    git(repository, "tag", "v0.1.0");
    commit(repository, "docs: not listed");
    expect(headings(repository)).toEqual(["## 0.1.0"]);
    commit(repository, "feat: two");
    expect(headings(repository)).toEqual(["## Unreleased", "## 0.1.0"]);
    setVersion(repository, "0.2.0");
    expect(headings(repository)).toEqual(["## 0.2.0", "## 0.1.0"]);
    expect(changelogOf(repository)).toEndWith(
      "## 0.2.0\n\n### Features\n\n- two\n\n## 0.1.0\n\n### Features\n\n- one\n",
    );
  });

  test("versions are sorted as numbers, and only strict tags count", () => {
    const repository = newRepository("0.11.0");
    for (const version of ["0.2.0", "0.9.0", "0.10.0"]) {
      commit(repository, `feat: thing of ${version}`);
      git(repository, "tag", `v${version}`);
      git(repository, "tag", `v${version}-rc.1`);
      git(repository, "tag", `other-${version}`);
    }
    expect(headings(repository)).toEqual(["## 0.11.0", "## 0.10.0", "## 0.9.0", "## 0.2.0"]);
  });

  test("leaves out commits that touch only the site, and merge commits", () => {
    const repository = newRepository();
    commit(repository, "feat: only the site", "apps/site/a.ts");
    commit(repository, "feat: the site and more", "apps/site/a.ts", "package.json");
    commit(repository, "feat: beside the site", "apps/site-tools/a.ts");
    git(repository, "switch", "--quiet", "--create", "side");
    commit(repository, "feat: on a branch", "packages/b.ts");
    git(repository, "switch", "--quiet", "main");
    commit(repository, "feat: on main", "packages/c.ts");
    git(repository, "merge", "--quiet", "--no-ff", "-m", "feat: a merge", "side");
    expect(changelogOf(repository).match(/^- .*$/gm)).toEqual([
      "- beside the site",
      "- on a branch",
      "- on main",
      "- the site and more",
    ]);
  });

  test("keeps a commit of a branch that main already had with the same content", () => {
    const repository = newRepository();
    git(repository, "switch", "--quiet", "--create", "side");
    writeFileSync(join(repository, "packages/same.ts"), "same");
    git(repository, "add", ".");
    git(repository, "commit", "--quiet", "-m", "feat: from the branch");
    git(repository, "switch", "--quiet", "main");
    writeFileSync(join(repository, "packages/same.ts"), "same");
    git(repository, "add", ".");
    git(repository, "commit", "--quiet", "-m", "feat: from main");
    git(repository, "merge", "--quiet", "--no-ff", "-m", "merge", "side");
    expect(changelogOf(repository).match(/^- .*$/gm)).toEqual(["- from main", "- from the branch"]);
  });

  test("has no date and no commit id, so a rebase does not change it", () => {
    const repository = newRepository();
    commit(repository, "feat: one");
    const before = changelogOf(repository);
    git(repository, "commit", "--quiet", "--amend", "--no-edit", "--date", "2001-02-03T04:05:06Z");
    expect(changelogOf(repository)).toBe(before);
  });

  test("a shallow clone fails", () => {
    const repository = newRepository();
    commit(repository, "feat: one");
    const copy = mkdtempSync(join(temp, "clone-"));
    git(copy, "clone", "--quiet", "--depth=1", `file://${repository}`, ".");
    expect(() => changelogOf(copy)).toThrow("shallow");
  });

  test("the script writes the file, and its check fails when the file is stale or missing", () => {
    const repository = newRepository();
    cpSync(scripts, join(repository, "scripts"), { recursive: true });
    commit(repository, "feat: one");
    const run = (...args: string[]) => {
      const { status, stderr } = spawnSync(process.execPath, ["scripts/write-changelog.mts", ...args], {
        cwd: repository,
        env,
        encoding: "utf8",
      });
      return { status, stderr };
    };
    const file = join(repository, "CHANGELOG.md");

    expect(run("--check").status).toBe(1);
    expect(run()).toEqual({ status: 0, stderr: "" });
    expect(readFileSync(file, "utf8")).toBe(changelogOf(repository));
    expect(run("--check")).toEqual({ status: 0, stderr: "" });

    // The commit of the file itself does not make it stale.
    commit(repository, "docs: write the changelog", "CHANGELOG.md.txt");
    expect(run("--check").status).toBe(0);
    commit(repository, "fix: two");
    const stale = run("--check");
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain("bun run changelog");
    expect(run("--other").status).toBe(1);
  });
});
