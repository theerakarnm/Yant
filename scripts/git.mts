import { spawnSync } from "node:child_process";

export function git(root: string, ...args: string[]): string {
  const { status, stdout, stderr, error } = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (error) throw error;
  if (status !== 0) throw new Error(`git ${args[0]} exited with ${status}: ${stderr.trim()}`);
  return stdout.trimEnd();
}

/** A shallow clone has no history, and git answers questions about it as if there were none. */
export const isShallow = (root: string): boolean => git(root, "rev-parse", "--is-shallow-repository") === "true";
