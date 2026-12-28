import { spawnSync } from "node:child_process";

export function git(root: string, ...args: string[]): string {
  // In a hook or "git rebase --exec", GIT_DIR and its like name the repository of the caller and win over cwd.
  const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"));
  const { status, stdout, stderr, error } = spawnSync("git", args, {
    cwd: root,
    env: Object.fromEntries(inherited),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (error) throw error;
  if (status !== 0) throw new Error(`git ${args[0]} exited with ${status}: ${stderr.trim()}`);
  return stdout.trimEnd();
}

/** A shallow clone has no history, and git answers questions about it as if there were none. */
export const isShallow = (root: string): boolean => git(root, "rev-parse", "--is-shallow-repository") === "true";
