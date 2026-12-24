import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Every case starts processes, and a loaded machine can take many seconds for each.
setDefaultTimeout(120_000);

const checker = fileURLToPath(new URL("./check-commit-message.mts", import.meta.url));
const hooks = fileURLToPath(new URL("../.githooks", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "yant-commit-message-"));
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

function run(cwd: string, command: string, args: string[]) {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, env, encoding: "utf8" });
  return { status, stdout: stdout.trim(), stderr: stderr.trim() };
}

function git(cwd: string, ...args: string[]): string {
  const result = run(cwd, "git", args);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

function messageFile(message: string): string {
  const file = join(mkdtempSync(join(temp, "message-")), "COMMIT_EDITMSG");
  writeFileSync(file, message);
  return file;
}

function checkFile(message: string) {
  return run(temp, process.execPath, [checker, messageFile(message)]);
}

const coAuthor = "Co-Authored-By: Someone <someone@example.invalid>";
const scissors = "------------------------ >8 ------------------------";

describe("message file", () => {
  test.each([
    "feat: add a thing",
    "fix(core)!: drop the old field\n\nA body.\n",
    "chore!: remove node 20",
    "revert: feat: add a thing",
    // 72 characters, counted as characters and not as bytes.
    `docs: ${"ก".repeat(66)}`,
    "docs: explain the trailer rule\n\nA commit must not carry a co-authored-by: line.\n",
  ])("accepts %j", (message) => {
    expect(checkFile(message)).toEqual({ status: 0, stdout: "", stderr: "" });
  });

  test.each([
    ["no type", "add a thing", "Conventional Commits"],
    ["unknown type", "feature: add a thing", "Conventional Commits"],
    ["empty scope", "feat(): add a thing", "Conventional Commits"],
    ["no description", "feat: ", "Conventional Commits"],
    ["upper case type", "Feat: add a thing", "Conventional Commits"],
    ["73 characters", `docs: ${"a".repeat(67)}`, "longer than 72"],
    ["a subject over two lines", `docs: ${"a".repeat(40)}\n${"b".repeat(40)}\n`, "longer than 72"],
    ["a co-author", `feat: add a thing\n\n${coAuthor}\n`, "Co-authored-by"],
    ["a co-author in any case, with CRLF", `feat: a\r\n\r\nCO-AUTHORED-BY: x\r\n`, "Co-authored-by"],
    ["git's revert subject", 'Revert "feat: add a thing"\n', "revert: ..."],
    ["nothing", "", "empty"],
    ["only blank lines", " \n\n", "empty"],
  ])("rejects %s", (_name, message, problem) => {
    const result = checkFile(message);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(problem);
    expect(result.stderr.split("\n")).toHaveLength(1);
  });

  test("reports each problem on its own line", () => {
    const result = checkFile(`add ${"a".repeat(80)}\n\n${coAuthor}\n`);
    expect(result.stderr.split("\n")).toHaveLength(3);
  });

  test("exits non-zero when the file does not exist", () => {
    const result = run(temp, process.execPath, [checker, join(temp, "missing")]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("cannot read");
  });

  test.each([[[]], [["one", "two"]], [["--range"]], [["--range", "HEAD"]]])("rejects the arguments %j", (args) => {
    const result = run(temp, process.execPath, [checker, ...args]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage:");
  });
});

describe("message file from a local commit", () => {
  test.each([
    ["comment lines", "# Please enter the message.\nfeat: add a thing\n# On branch x\n"],
    ["a verbose diff", `feat: a\n\n# ${scissors}\n# Do not modify.\ndiff --git a/x b/x\n${coAuthor}\n`],
    ["a verbose diff with another comment character", `feat: a\n\n; ${scissors}\n${coAuthor}\n`],
    ["wip", "wip: half done"],
    ["wip with a scope", "wip(core): half done"],
    ["fixup!", `fixup! feat: ${"a".repeat(80)}`],
    ["squash!", `squash! feat: ${"a".repeat(80)}`],
    ["amend!", `amend! feat: ${"a".repeat(80)}`],
    ["a merge", `Merge branch '${"a".repeat(80)}' into develop`],
  ])("lets through %s", (_name, message) => {
    expect(checkFile(message)).toEqual({ status: 0, stdout: "", stderr: "" });
  });

  test.each([
    ["a long wip subject", `wip: ${"a".repeat(68)}`, "longer than 72"],
    ["a co-author on wip", `wip: a\n\n${coAuthor}`, "Co-authored-by"],
    ["a co-author on fixup!", `fixup! feat: a\n\n${coAuthor}`, "Co-authored-by"],
    ["a co-author on a merge", `Merge branch 'x'\n\n${coAuthor}`, "Co-authored-by"],
    ["a template with no message", "\n# Please enter the message.\n", "empty"],
  ])("rejects %s", (_name, message, problem) => {
    const result = checkFile(message);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(problem);
    expect(result.stderr.split("\n")).toHaveLength(1);
  });
});

function repository(): string {
  const dir = mkdtempSync(join(temp, "repository-"));
  git(dir, "init", "--quiet", "--initial-branch=main");
  return dir;
}

// verbatim keeps the message as written, like a commit made without any hook.
function commit(dir: string, message: string): string {
  git(
    dir,
    "commit",
    "--quiet",
    "--allow-empty",
    "--allow-empty-message",
    "--cleanup=verbatim",
    "-F",
    messageFile(message),
  );
  return git(dir, "rev-parse", "HEAD");
}

function checkRange(dir: string, ...revisions: string[]) {
  return run(dir, process.execPath, [checker, "--range", ...revisions]);
}

describe("range", () => {
  test("passes when every commit is valid", () => {
    const dir = repository();
    const base = commit(dir, "chore: start");
    commit(dir, "feat: one");
    const head = commit(dir, "fix: two\n\nA body.\n");
    expect(checkRange(dir, base, head)).toEqual({ status: 0, stdout: "", stderr: "" });
  });

  test("leaves the base commit out", () => {
    const dir = repository();
    const base = commit(dir, "not conventional");
    expect(checkRange(dir, base, commit(dir, "feat: one")).status).toBe(0);
  });

  test("names every bad commit by its short SHA", () => {
    const dir = repository();
    const base = commit(dir, "chore: start");
    const first = git(dir, "rev-parse", "--short", commit(dir, "bad one"));
    commit(dir, "feat: fine");
    const second = git(dir, "rev-parse", "--short", commit(dir, `feat: two\n\n${coAuthor}\n`));
    const result = checkRange(dir, base, "HEAD");
    expect(result.status).toBe(1);
    expect(result.stderr.split("\n")).toEqual([
      `${second}: remove the Co-authored-by line`,
      `${first}: subject is not Conventional Commits: "type(scope): description"`,
    ]);
  });

  test.each(["wip: a", "wip(core): a", "fixup! feat: a", "squash! feat: a", "amend! feat: a"])(
    "rejects %j and says to squash it",
    (message) => {
      const dir = repository();
      const base = commit(dir, "chore: start");
      const result = checkRange(dir, base, commit(dir, message));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("squash this");
    },
  );

  test.each([
    ["a # line, which is real content here", "#12 fix the thing", "Conventional Commits"],
    ["a co-author below a scissors line", `feat: a\n\n# ${scissors}\n${coAuthor}\n`, "Co-authored-by"],
    ["an empty message", "", "empty"],
  ])("rejects %s", (_name, message, problem) => {
    const dir = repository();
    const base = commit(dir, "chore: start");
    const result = checkRange(dir, base, commit(dir, message));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(problem);
  });

  test("holds a non-merge commit that starts with Merge to the normal rules", () => {
    const dir = repository();
    const base = commit(dir, "chore: start");
    const sha = git(dir, "rev-parse", "--short", commit(dir, `Merge ${"a".repeat(80)}`));
    expect(checkRange(dir, base, "HEAD").stderr.split("\n")).toEqual([
      `${sha}: subject is not Conventional Commits: "type(scope): description"`,
      `${sha}: subject is longer than 72 characters`,
    ]);
  });

  test("skips a merge commit and checks the commits it brings in", () => {
    const dir = repository();
    const base = commit(dir, "chore: start");
    git(dir, "switch", "--quiet", "--create", "side");
    const side = git(dir, "rev-parse", "--short", commit(dir, "side work"));
    git(dir, "switch", "--quiet", "main");
    commit(dir, "feat: main work");
    git(dir, "merge", "--quiet", "--no-ff", "-m", "not a conventional merge", "side");
    const result = checkRange(dir, base, "HEAD");
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(`${side}: subject is not Conventional Commits: "type(scope): description"`);
  });

  test.each([
    ["a missing head", ["HEAD"]],
    ["an extra argument", ["HEAD", "HEAD", "HEAD"]],
  ])("rejects %s", (_name, revisions) => {
    const dir = repository();
    commit(dir, "chore: start");
    expect(checkRange(dir, ...revisions).status).toBe(2);
  });

  test.each([
    ["an empty base", "", "HEAD"],
    ["an empty head", "HEAD", ""],
    ["an unknown base", "0".repeat(40), "HEAD"],
    ["an unknown head", "HEAD", "no-such-branch"],
    ["a range as a revision", "HEAD..HEAD", "HEAD"],
    ["a tree instead of a commit", "HEAD^{tree}", "HEAD"],
    ["an option as base", "--all", "HEAD"],
    ["an option as head", "HEAD", "--output=written"],
    ["shell syntax", "HEAD", "$(touch written)"],
  ])("exits non-zero for %s", (_name, base, head) => {
    const dir = repository();
    commit(dir, "chore: start");
    const result = checkRange(dir, base, head);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("unknown revision");
    expect(existsSync(join(dir, "written"))).toBe(false);
  });
});

describe("commit-msg hook", () => {
  // Git runs hooks at the top of the work tree, so the checker has to be there.
  function hookedRepository(): string {
    const dir = repository();
    mkdirSync(join(dir, "scripts"));
    copyFileSync(checker, join(dir, "scripts", "check-commit-message.mts"));
    git(dir, "config", "core.hooksPath", hooks);
    return dir;
  }

  const gitCommit = (dir: string, message: string) =>
    run(dir, "git", ["commit", "--quiet", "--allow-empty", "-m", message]);

  test("stops git commit for a bad message", () => {
    const dir = hookedRepository();
    const result = gitCommit(dir, "add a thing");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Conventional Commits");
    expect(run(dir, "git", ["rev-parse", "--verify", "--quiet", "HEAD"]).status).not.toBe(0);
  });

  test("lets git commit a good message", () => {
    const dir = hookedRepository();
    expect(gitCommit(dir, "feat: add a thing").status).toBe(0);
    expect(git(dir, "log", "--format=%s")).toBe("feat: add a thing");
  });
});
