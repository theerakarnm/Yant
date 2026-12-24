import { isAbsolute, join } from "node:path";
import { InputError } from "./workspace.ts";

export interface DataRootInput {
  env: Readonly<Record<string, string | undefined>>;
  /** The flags Bun itself was started with, from `process.execArgv`. */
  execArgv: readonly string[];
  /** From `os.homedir()`. */
  home: string;
}

/** Picks the folder for installed scanner data. The caller prints `warning` when there is one. */
export function resolveDataRoot({ env, execArgv, home }: DataRootInput): {
  dataRoot: string;
  warning: string | undefined;
} {
  const chosen = env.YANT_DATA_DIR;
  const standard = join(home, ".yant", "data");
  if (chosen === undefined || chosen === "") return { dataRoot: standard, warning: undefined };
  // People run a scan inside the scanned repo, and Bun loads the .env of the current folder into process.env. Its values
  // cannot be told apart from exported ones afterwards, so the variable only counts when no env file was loaded at all.
  const mayBeFromRepo =
    !execArgv.includes("--no-env-file") ||
    execArgv.some((flag) => flag === "--env-file" || flag.startsWith("--env-file="));
  if (mayBeFromRepo) {
    return {
      dataRoot: standard,
      warning:
        "YANT_DATA_DIR was ignored, because it can come from a .env file of the scanned repo. " +
        'To use it, run this program directly or with "bun --no-env-file", and without "--env-file".',
    };
  }
  if (!isAbsolute(chosen)) throw new InputError("YANT_DATA_DIR must be an absolute path");
  return { dataRoot: chosen, warning: undefined };
}
