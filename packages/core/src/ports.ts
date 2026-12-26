import type { CommandSpec } from "./scanner.ts";

export type CommandOutcome =
  | { status: "exited"; exitCode: number; stdout: string; stderr: string; report: string | undefined }
  | { status: "timeout" }
  | { status: "not-found" }
  | { status: "failed"; reason: string };

export interface Workspace {
  /** See `ScanContext.sourceDir`. */
  sourceDir: string;
  /** See `ScanContext.sourceRoot`. */
  sourceRoot: string;
  /** Absolute path of an empty folder outside the scanned copy. */
  reportDir: string;
  contentHash: string;
  /** Paths of the copied files, relative to the scanned root. */
  files: readonly string[];
  /**
   * Paths of everything that was left out because of its size or type, links included. Without them a lockfile that is
   * too large would look like no lockfile. Excluded folders are not listed.
   */
  omittedFiles: readonly string[];
  totalBytes: number;
  /** Which files were left out of the copy, when any were. */
  coverageNote?: string;
  readText(path: string): Promise<string>;
}

/** Data a scanner compares against. It is installed next to the engine and is never part of the scanned repo. */
export interface ScannerData {
  /** Absolute path of the folder that holds it. */
  dir: string;
  /** ISO datetime in UTC. */
  publishedAt: string;
}

/** Everything `runAudit` needs from the outside world. */
export interface AuditPorts {
  workspace: Workspace;
  runCommand(spec: CommandSpec): Promise<CommandOutcome>;
  /** Finds installed data by `ScannerAdapter.dataId`. Undefined when it is missing or its description is not valid. */
  scannerData(id: string): Promise<ScannerData | undefined>;
  now(): number;
  newId(): string;
  /** Receives short progress lines. They never contain scanned content. */
  log(message: string): void;
}
