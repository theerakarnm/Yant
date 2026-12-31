import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { killRunningCommands } from "./command.ts";

export interface TempFolder {
  path: string;
  remove(): void;
}

/** Creates the folder for everything the engine writes. It is also removed on Ctrl-C and SIGTERM. */
export function createTempFolder(): TempFolder {
  let path: string | undefined;
  const removeFiles = () => {
    if (path === undefined) return;
    try {
      rmSync(path, { recursive: true, force: true });
    } catch {
      // The original error can name a file of the input.
      throw new Error(`cannot remove the temp folder ${path}`);
    }
  };
  // A signal skips "finally", which would leave a copy of the scanned source on disk.
  const stop = (exitCode: number) => () => {
    killRunningCommands();
    removeFiles();
    process.exit(exitCode);
  };
  const onInterrupt = stop(130);
  const onTerminate = stop(143);
  const stopListening = () => process.off("SIGINT", onInterrupt).off("SIGTERM", onTerminate);

  // Before the folder exists, so there is no moment in which a signal could leave it behind.
  process.on("SIGINT", onInterrupt).on("SIGTERM", onTerminate);
  try {
    path = mkdtempSync(join(realpathSync(tmpdir()), "yant-"));
  } catch (error) {
    stopListening();
    throw error;
  }
  return {
    path,
    remove: () => {
      try {
        removeFiles();
      } finally {
        stopListening(); // Last, because a signal during the removal has to finish it.
      }
    },
  };
}
