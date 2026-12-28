import { randomUUID } from "node:crypto";
import type { AuditResultV1 } from "@yant/contracts";
import { type AuditRequest, runAudit, type ScannerAdapter } from "@yant/core";
import { runCommand } from "./command.ts";
import { readScannerData } from "./scanner-data.ts";
import { type PrepareOptions, prepareWorkspace } from "./workspace.ts";

export interface AuditDirectoryOptions extends AuditRequest, PrepareOptions {
  adapters: readonly ScannerAdapter[];
  /** Absolute path of the folder that holds installed scanner data, one folder per `ScannerAdapter.dataId`. */
  dataRoot: string;
  log(message: string): void;
}

/** Runs `runAudit` on a temp copy of a directory. The copy is removed afterwards, also on Ctrl-C and SIGTERM. */
export async function auditDirectory(directory: string, options: AuditDirectoryOptions): Promise<AuditResultV1> {
  const { adapters, dataRoot, log, ignoreFile, maxFileBytes, ...request } = options;
  const workspace = await prepareWorkspace(directory, {
    ...(ignoreFile === undefined ? {} : { ignoreFile }),
    ...(maxFileBytes === undefined ? {} : { maxFileBytes }),
  });
  try {
    log(`copied ${workspace.files.length} files`);
    return await runAudit(request, adapters, {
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
