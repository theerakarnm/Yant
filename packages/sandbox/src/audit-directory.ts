import { randomUUID } from "node:crypto";
import type { AuditResultV1 } from "@yant/contracts";
import { type AuditRequest, runAudit, type ScannerAdapter } from "@yant/core";
import { runCommand } from "./command.ts";
import { resolveLimits } from "./limits.ts";
import { readScannerData } from "./scanner-data.ts";
import { type PrepareOptions, prepareWorkspace } from "./workspace.ts";

export interface AuditDirectoryOptions extends AuditRequest, PrepareOptions {
  adapters: readonly ScannerAdapter[];
  /** Absolute path of the folder that holds installed scanner data, one folder per `ScannerAdapter.dataId`. */
  dataRoot: string;
  log(message: string): void;
}

/**
 * Runs `runAudit` on a temp copy of a directory or of the files in a zip file. The copy is removed afterwards, also on
 * Ctrl-C and SIGTERM.
 */
export async function auditDirectory(input: string, options: AuditDirectoryOptions): Promise<AuditResultV1> {
  const { adapters, dataRoot, log } = options;
  const workspace = await prepareWorkspace(input, { ...options, maxExtractSeconds: extractSeconds(options) });
  try {
    log(`copied ${workspace.files.length} files`);
    return await runAudit(options, adapters, {
      workspace,
      runCommand: (spec) => runCommand(spec, workspace.toolDir, workspace.root),
      scannerData: (id) => readScannerData(dataRoot, id),
      now: Date.now,
      newId: randomUUID,
      log,
    });
  } finally {
    workspace.cleanUp();
  }
}

/** The unpacking may not take longer than the whole job. Whole milliseconds, because the number is shown to people. */
function extractSeconds({ maxExtractSeconds, maxMinutes = Number.POSITIVE_INFINITY }: AuditDirectoryOptions): number {
  const budget = Math.max(1, Math.round(maxMinutes * 60_000)) / 1000;
  return Math.min(resolveLimits({ maxExtractSeconds }).maxExtractSeconds, budget);
}
