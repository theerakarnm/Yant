import { isAbsolute, join } from "node:path";
import { InputError } from "./input-error.ts";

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
  // People run a scan inside the scanned repo, and Bun loads the .env and the bunfig.toml of the current folder. Values
  // from there cannot be told apart from exported ones afterwards, so the variable only counts with the flags that turn
  // both off. This is for a user who forgets them. It cannot stop a preload script of the repo, which runs first and can
  // change process.execArgv as well: only the start command prevents that.
  const mayBeFromRepo =
    !execArgv.includes("--config=/dev/null") ||
    !execArgv.includes("--no-env-file") ||
    execArgv.some((flag) => flag === "--env-file" || flag.startsWith("--env-file="));
  if (mayBeFromRepo) {
    return {
      dataRoot: standard,
      warning:
        "YANT_DATA_DIR was ignored, because it can come from a .env file or a bunfig.toml of the scanned repo. " +
        'To use it, run this program directly or with "bun --config=/dev/null --no-env-file", and without "--env-file".',
    };
  }
  if (!isAbsolute(chosen)) throw new InputError("YANT_DATA_DIR must be an absolute path");
  return { dataRoot: chosen, warning: undefined };
}
