import { type Category, findingSchema, type StackProfile } from "@yant/contracts";
import type { z } from "zod";
import type { DependencyFile } from "./dependency-files.ts";

/** Default time limit for one run of one tool. */
export const DEFAULT_TIMEOUT_MS = 3 * 60 * 1000;

/** Package ecosystems core can name. */
export type Ecosystem = "npm" | "python" | "go" | "php" | "ruby" | "rust" | "java";

/** What core knows about the scanned copy before any tool runs. */
export interface ScanTarget {
  stack: StackProfile;
  dependencyFiles: readonly DependencyFile[];
  totalBytes: number;
}

export interface ScanContext {
  /**
   * The scanned copy, relative to the working directory every tool runs in. The working directory itself is an
   * engine-owned folder that holds nothing else, so a tool that looks for config files there never finds the repo's.
   */
  sourceDir: string;
  /** Absolute path of the same copy, to recognise it in the output of a tool that prints absolute paths. */
  sourceRoot: string;
  /** Absolute path the tool must write its report to. It is outside the scanned copy and new for every attempt. */
  reportPath: string;
  /** Absolute path of the folder with the data that `ScannerAdapter.dataId` asks for. Set whenever the adapter has one. */
  dataDir?: string;
}

/** What an exit code of a tool means. With `read: false` the report is never opened and `note` says what went wrong. */
export type ExitCodeMeaning = { read: true } | { read: false; note: string; retry: boolean };

/** A command for a sandbox to run. `argv` is never passed through a shell. */
export interface CommandSpec {
  argv: readonly [string, ...string[]];
  timeoutMs: number;
  reportPath: string;
  /** Variables for the tool, added to the few the sandbox sets. Replacing one of those fails the stage. */
  env?: Readonly<Record<string, string>>;
  /** A code that is not listed is a crash: it fails the attempt and is tried once more. */
  exitCodes: Readonly<Record<number, ExitCodeMeaning>>;
}

export interface CommandOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
  report: string;
}

/** One result of a report. `path` is relative to the scanned root. */
export interface ScanResult {
  ruleId: string;
  path: string;
  /** The SARIF property bag that `toSarif` left on the result. Empty when it left none. */
  properties: Record<string, unknown>;
}

const foundFields = findingSchema.options[0];

/**
 * What a result means. `cwe` is needed to merge the same problem reported by different tools.
 *
 * Core checks every value against this schema, because an adapter can build it from the report and so from scanned
 * content. It is strict: an adapter must not set a field that core owns, such as the fingerprint.
 */
export const ruleMetaSchema = foundFields
  .pick({
    category: true,
    severity: true,
    confidence: true,
    titleTh: true,
    impactTh: true,
    genericTitleTh: true,
    genericImpactTh: true,
    cwe: true,
  })
  // `.strict()` does not reach nested objects, and the package of a finding ignores unknown keys.
  .extend({ package: foundFields.shape.package.unwrap().strict().optional() })
  .strict();
export type RuleMeta = z.infer<typeof ruleMetaSchema>;

/** What a readable report did not cover. "failed" keeps the findings but makes the scan incomplete. */
export interface Coverage {
  status: "ok" | "failed";
  note: string;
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
  /**
   * Ecosystems whose dependencies the tool checks. Empty for a tool that does not look at dependencies. Core reports a
   * gap for every ecosystem of the repo that no scanner lists.
   */
  ecosystems: readonly Ecosystem[];
  /**
   * Names the installed data the tool compares against, such as a vulnerability database. Without that data the stage
   * fails and the tool never starts. Leave it out for a tool that needs none.
   */
  dataId?: string;
  appliesTo(target: ScanTarget): boolean;
  command(context: ScanContext): CommandSpec;
  /**
   * Returns SARIF. Every file path must start with `sourceDir`, as a tool prints it when it scans that folder.
   *
   * A result about a whole file has no `region`. A result about a named thing, such as a package, can say which one in
   * `partialFingerprints["yantIdentity/v1"]` (1 to 512 characters). Results of one file with the same identity become
   * one finding, results with different identities never do, and lines play no part in either.
   */
  toSarif(output: CommandOutput, context: ScanContext): unknown;
  describe(result: ScanResult): RuleMeta;
  /** What a run with a readable report still did not check, when the tool reveals it. */
  coverage?(output: CommandOutput, target: ScanTarget, context: ScanContext): Coverage | undefined;
}
