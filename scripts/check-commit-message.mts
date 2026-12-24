// The one definition of a valid commit message. .githooks/commit-msg checks one file, CI checks a range.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const conventional = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^()]+\))?!?: \S/;
const maxSubject = 72;
// git's own subjects for work that is rewritten later, so their length is not the author's choice.
const generated = /^(fixup! |squash! |amend! )/;
const tooLong = `subject is longer than ${maxSubject} characters`;
const workInProgress = /^wip(\([^()]+\))?:/;
// The comment character is configurable, so only the fixed part of the scissors line is matched.
const scissors = /^\S+ -{24} >8 -{24}$/;

// git removes these after the hook has run. A commit that already exists keeps every line it has.
function stripTemplate(message: string): string {
  const lines = message.split(/\r?\n/);
  const cut = lines.findIndex((line) => scissors.test(line));
  return (cut === -1 ? lines : lines.slice(0, cut)).filter((line) => !line.startsWith("#")).join("\n");
}

// Problems never quote the message: it may hold a secret, and this output ends up in CI logs.
function problems(message: string, mode: "local" | "range"): string[] {
  const lines = message.split(/\r?\n/);
  // What git calls the subject: the first paragraph, on one line.
  const paragraph: string[] = [];
  for (const line of lines) {
    if (line.trim() !== "") paragraph.push(line.trimEnd());
    else if (paragraph.length > 0) break;
  }
  const subject = paragraph.join(" ");
  if (subject === "") return ["the commit message is empty"];

  const found: string[] = [];
  // A range skips merge commits, so "Merge " there was typed by the author. The hook cannot tell them apart.
  const merge = mode === "local" && subject.startsWith("Merge ");
  if (merge || generated.test(subject) || workInProgress.test(subject)) {
    if (mode === "range") found.push("squash this wip, fixup!, squash! or amend! commit before the pull request");
    else if (!merge && !generated.test(subject) && [...subject].length > maxSubject) found.push(tooLong);
  } else if (subject.startsWith('Revert "')) {
    found.push('write a revert as "revert: ..." instead of the default git subject');
  } else {
    if (!conventional.test(subject)) found.push('subject is not Conventional Commits: "type(scope): description"');
    if ([...subject].length > maxSubject) found.push(tooLong);
  }
  if (lines.some((line) => /^co-authored-by:/i.test(line))) found.push("remove the Co-authored-by line");
  return found;
}

const usage = "usage: check-commit-message.mts <message-file> | --range <base> <head>";

function git(...args: string[]): string {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

// The full SHA, or undefined when the value does not name a commit. --end-of-options keeps "-x" from being an option.
function resolveCommit(revision: string): string | undefined {
  try {
    return git("rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`).trim();
  } catch {
    return undefined;
  }
}

function checkRange(base: string, head: string): number {
  const from = resolveCommit(base);
  const to = resolveCommit(head);
  if (from === undefined || to === undefined) {
    console.error(`unknown revision given as ${from === undefined ? "base" : "head"}`);
    return 1;
  }
  // -z puts a NUL after each commit and %x00 one after each SHA. A message cannot contain one.
  const log = git(
    "log",
    "--no-merges",
    "--no-show-signature",
    "--encoding=UTF-8",
    "-z",
    "--format=%h%x00%B",
    `${from}..${to}`,
  );
  const fields = log.split("\0");
  let status = 0;
  for (let index = 0; index + 1 < fields.length; index += 2) {
    for (const problem of problems(fields[index + 1] ?? "", "range")) {
      console.error(`${fields[index]}: ${problem}`);
      status = 1;
    }
  }
  return status;
}

function checkFile(file: string): number {
  let message: string;
  try {
    message = readFileSync(file, "utf8");
  } catch {
    console.error("cannot read the commit message file");
    return 1;
  }
  const found = problems(stripTemplate(message), "local");
  for (const problem of found) console.error(problem);
  return found.length === 0 ? 0 : 1;
}

function main(args: string[]): number {
  const [first, base, head] = args;
  if (args.length === 3 && first === "--range" && base !== undefined && head !== undefined)
    return checkRange(base, head);
  if (args.length === 1 && first !== undefined && !first.startsWith("-")) return checkFile(first);
  console.error(usage);
  return 2;
}

process.exitCode = main(process.argv.slice(2));
