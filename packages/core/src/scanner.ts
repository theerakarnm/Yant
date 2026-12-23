import type { Category, Confidence, Severity, StackProfile } from "@yant/contracts";

/** Default time limit for one run of one tool. */
export const DEFAULT_TIMEOUT_MS = 3 * 60 * 1000;

export interface ScanContext {
  /**
   * The scanned copy, relative to the working directory every tool runs in. The working directory itself is an
   * engine-owned folder that holds nothing else, so a tool that looks for config files there never finds the repo's.
   */
  sourceDir: string;
  /** Absolute path the tool must write its report to. It is outside the scanned copy and new for every attempt. */
  reportPath: string;
}

/** A command for a sandbox to run. `argv` is never passed through a shell. */
export interface CommandSpec {
  argv: readonly [string, ...string[]];
  timeoutMs: number;
  reportPath: string;
  successExitCodes: readonly number[];
}

export interface CommandOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
  report: string;
}

export interface RuleMeta {
  category: Category;
  severity: Severity;
  confidence: Confidence;
  titleTh: string;
  impactTh: string;
  /** Needed to merge the same problem reported by different tools. */
  cwe?: string;
}

/** Describes how to run one tool and read its output. An adapter never performs any work itself. */
export interface ScannerAdapter {
  id: string;
  /** Pipeline step and tool, for example "B2.gitleaks". */
  stage: string;
  /** What the tool covers. A clean run reports no rule, so this is how a perfect score differs from "not checked". */
  category: Category;
  /** The pinned version, also recorded when the tool never started. */
  toolVersion: string;
  appliesTo(stack: StackProfile): boolean;
  command(context: ScanContext): CommandSpec;
  /** Returns SARIF. File paths stay as the tool printed them, relative to its working directory. */
  toSarif(output: CommandOutput): unknown;
  describe(ruleId: string): RuleMeta;
  /** What a successful run still did not check, when the tool reveals it. */
  coverageNote?(output: CommandOutput, scannedBytes: number): string | undefined;
}
