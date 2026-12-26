export type { DependencyFile } from "./dependency-files.ts";
export type { AuditPorts, CommandOutcome, ScannerData, Workspace } from "./ports.ts";
export { type AuditRequest, ENGINE_VERSION, runAudit } from "./run-audit.ts";
export {
  type CommandOutput,
  type CommandSpec,
  type Coverage,
  DEFAULT_TIMEOUT_MS,
  type Ecosystem,
  type ExitCodeMeaning,
  type RuleMeta,
  type ScanContext,
  type ScannerAdapter,
  type ScanResult,
  type ScanTarget,
} from "./scanner.ts";
export { SCORING } from "./scoring.ts";
