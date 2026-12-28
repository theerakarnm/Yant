import {
  type AuditResultV1,
  auditResultV1Schema,
  type Category,
  type Evidence,
  type Finding,
  type Location,
  SCHEMA_VERSION,
  type StageRun,
  type Tier,
} from "@yant/contracts";
import { groupFindings } from "./dedup.ts";
import { findUncheckedEcosystems, listDependencyFiles, readNpmManifests } from "./dependency-files.ts";
import { createFingerprinter, FINGERPRINT_VERSION } from "./fingerprint.ts";
import type { AuditPorts, CommandOutcome, ScannerData } from "./ports.ts";
import { compareFindings, DescribeError, normalizeSarif, type RawFinding } from "./sarif.ts";
import type { CommandOutput, CommandSpec, Ecosystem, ScanContext, ScannerAdapter, ScanTarget } from "./scanner.ts";
import { SCORING_VERSION, scoreFindings } from "./scoring.ts";
import { detectStack } from "./stack.ts";

/** A test keeps this equal to the package version. */
export const ENGINE_VERSION = "0.0.0";

const ECOSYSTEM_LABELS: Record<Ecosystem, string> = {
  npm: "npm",
  python: "Python",
  go: "Go",
  php: "PHP",
  ruby: "Ruby",
  rust: "Rust",
  java: "Java",
};

export interface AuditRequest {
  jobId: string;
  tier: Tier;
  /** Copied into the result. */
  projectLabel?: string;
  /** Time budget for all tools together. Without it only each tool's own limit applies. */
  maxMinutes?: number;
}

/** What every stage of one audit shares. */
interface Audit {
  ports: AuditPorts;
  target: ScanTarget;
  files: ReadonlySet<string>;
  deadline: number;
}

interface Attempt {
  status: "ok" | "failed" | "timeout";
  findings: RawFinding[];
  note: string | undefined;
  canRetry: boolean;
}

interface StageResult {
  /** False for a scanner that has nothing to look at in this repo. */
  applies: boolean;
  stage: StageRun;
  findings: RawFinding[];
}

const failed = (note: string, canRetry: boolean): Attempt => ({ status: "failed", findings: [], note, canRetry });
const timedOut = (note: string): Attempt => ({ status: "timeout", findings: [], note, canRetry: false });

/** Runs every scanner that applies and returns a validated result. A scanner that fails never fails the audit. */
export async function runAudit(
  request: AuditRequest,
  adapters: readonly ScannerAdapter[],
  ports: AuditPorts,
): Promise<AuditResultV1> {
  const startedAt = ports.now();
  const manifests = await readNpmManifests(ports.workspace);
  const stack = detectStack(ports.workspace.files, manifests);
  const dependencyFiles = listDependencyFiles(ports.workspace, manifests);
  const unchecked = findUncheckedEcosystems(dependencyFiles, adapters);
  const audit: Audit = {
    ports,
    target: { stack, dependencyFiles, totalBytes: ports.workspace.totalBytes },
    files: new Set(ports.workspace.files),
    deadline: startedAt + (request.maxMinutes ?? Number.POSITIVE_INFINITY) * 60_000,
  };

  const runs = await Promise.all(adapters.map(async (adapter) => ({ adapter, ...(await runStage(adapter, audit)) })));
  const applicable = runs.filter((run) => run.applies);
  // Skipped like a scanner that does not apply, but this one means the repo has something nobody looked at.
  const complete = unchecked.length === 0 && applicable.every((run) => run.stage.status === "ok");
  const { findings, evidence } = await buildFindings(
    request.jobId,
    runs.flatMap((run) => run.findings),
    ports,
  );
  const assessed = new Set<Category>([
    ...applicable.filter((run) => run.stage.status === "ok").map((run) => run.adapter.category),
    ...findings.map((finding) => finding.category),
  ]);

  return auditResultV1Schema.parse({
    schemaVersion: SCHEMA_VERSION,
    kind: "audit-result",
    jobId: request.jobId,
    ...(request.projectLabel === undefined ? {} : { projectLabel: request.projectLabel }),
    tier: request.tier,
    engineVersion: ENGINE_VERSION,
    fingerprintVersion: FINGERPRINT_VERSION,
    scoringVersion: SCORING_VERSION,
    contentHash: ports.workspace.contentHash,
    stack,
    stages: [...runs.map((run) => run.stage), ...unchecked.map(uncheckedStage)],
    evidence,
    findings,
    score: scoreFindings({ findings, assessed, complete }),
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date(ports.now()).toISOString(),
  } satisfies AuditResultV1);
}

async function runStage(adapter: ScannerAdapter, audit: Audit): Promise<StageResult> {
  const { ports, target } = audit;
  const startedAt = ports.now();
  let data: ScannerData | undefined;
  let attempt: Attempt;
  try {
    if (!adapter.appliesTo(target)) {
      const stage = stageRun(adapter, "skipped", 0, "The scanner does not apply to this stack.");
      return { applies: false, stage, findings: [] };
    }
    ports.log(`${adapter.stage}: started`);
    if (adapter.dataId !== undefined) data = await ports.scannerData(adapter.dataId);
    attempt =
      adapter.dataId !== undefined && data === undefined
        ? failed("The data this scanner needs is not installed.", false)
        : await runAttempt(adapter, audit, 1, data?.dir);
    if (attempt.canRetry) {
      ports.log(`${adapter.stage}: failed, trying once more`);
      attempt = await runAttempt(adapter, audit, 2, data?.dir);
    }
  } catch {
    // The error text is left out, because it can quote scanned content.
    attempt = failed("The scanner could not be run because of an internal error.", false);
  }
  // A stage that is not ok must say why, or the result would be invalid. An adapter can return an empty note.
  const reason = attempt.note?.trim() || (attempt.status === "ok" ? undefined : "The scanner gave no reason.");
  const notes = [reason, ports.workspace.coverageNote].filter((note) => note !== undefined);
  const stage = stageRun(adapter, attempt.status, ports.now() - startedAt, notes.join(" "), data?.publishedAt);
  ports.log(`${adapter.stage}: ${attempt.status}`);
  return { applies: true, stage, findings: attempt.findings };
}

async function runAttempt(
  adapter: ScannerAdapter,
  audit: Audit,
  number: number,
  dataDir: string | undefined,
): Promise<Attempt> {
  const { ports, target, files, deadline } = audit;
  const { sourceDir, sourceRoot, reportDir } = ports.workspace;
  const context: ScanContext = {
    sourceDir,
    sourceRoot,
    reportPath: `${reportDir}/${adapter.id}-${number}.sarif`,
    ...(dataDir === undefined ? {} : { dataDir }),
  };
  const spec = adapter.command(context);
  const timeoutMs = Math.min(spec.timeoutMs, deadline - ports.now());
  if (timeoutMs <= 0) return timedOut("The time budget ran out before the scan.");

  const outcome = await ports.runCommand({ ...spec, timeoutMs });
  const output = readOutcome(outcome, spec.exitCodes, timeoutMs);
  if ("status" in output) return output;
  let findings: RawFinding[];
  try {
    findings = normalizeSarif(adapter.toSarif(output, context), adapter, sourceDir, files);
  } catch (error) {
    if (error instanceof DescribeError) throw error;
    // The error text is left out: it can quote the report, which comes from scanned content.
    return failed("The scanner wrote a report that could not be read.", true);
  }
  const coverage = adapter.coverage?.(output, target, context);
  // A second run would leave the same gap, and what was found is still true.
  return { status: coverage?.status ?? "ok", findings, note: coverage?.note, canRetry: false };
}

function readOutcome(
  outcome: CommandOutcome,
  exitCodes: CommandSpec["exitCodes"],
  timeoutMs: number,
): CommandOutput | Attempt {
  switch (outcome.status) {
    case "timeout":
      return timedOut(`The scanner was stopped after ${Math.round(timeoutMs / 1000)} seconds.`);
    case "not-found":
      return failed("The scanner is not installed.", false);
    case "failed":
      return failed(outcome.reason, true);
    case "exited": {
      const { exitCode, stdout, stderr, report } = outcome;
      const meaning = exitCodes[exitCode];
      if (meaning === undefined) return failed(`The scanner stopped with exit code ${exitCode}.`, true);
      if (!meaning.read) return failed(meaning.note, meaning.retry);
      if (report === undefined) return failed("The scanner wrote no report.", true);
      return { exitCode, stdout, stderr, report };
    }
  }
}

/** Belongs to the engine and not to a tool, so the engine version stands in for the tool version. */
function uncheckedStage(ecosystem: Ecosystem): StageRun {
  const source = { stage: `B2.dependencies.${ecosystem}`, toolVersion: ENGINE_VERSION };
  return stageRun(source, "skipped", 0, `พบ dependency ของ ${ECOSYSTEM_LABELS[ecosystem]} แต่เวอร์ชันนี้ยังไม่ตรวจ`);
}

function stageRun(
  { stage, toolVersion }: Pick<ScannerAdapter, "stage" | "toolVersion">,
  status: StageRun["status"],
  durationMs: number,
  note: string,
  dataPublishedAt?: string,
): StageRun {
  const base = {
    stage,
    toolVersion,
    durationMs,
    costUsd: 0,
    ...(dataPublishedAt === undefined ? {} : { dataPublishedAt }),
  };
  if (status === "ok") return note === "" ? { ...base, status } : { ...base, status, coverageNote: note };
  return { ...base, status, coverageNote: note };
}

async function buildFindings(
  jobId: string,
  raw: readonly RawFinding[],
  ports: AuditPorts,
): Promise<{ findings: Finding[]; evidence: Evidence[] }> {
  const fingerprint = createFingerprinter((path) => ports.workspace.readText(path));
  const groups = groupFindings([...raw].sort(compareFindings)).sort((a, b) => compareFindings(a[0], b[0]));
  const evidence: Evidence[] = [];
  const findings: Finding[] = [];
  for (const group of groups) {
    const evidenceIds: string[] = [];
    const sources = new Map<string, Finding["sources"][number]>();
    for (const finding of group) {
      const { tool, ruleId } = finding;
      const id = ports.newId();
      evidence.push({ id, tool, ruleId, location: locationOf(finding) });
      evidenceIds.push(id);
      sources.set(JSON.stringify([tool, ruleId]), { tool, ruleId });
    }
    const [main] = group;
    findings.push({
      id: ports.newId(),
      jobId,
      fingerprint: await fingerprint(main),
      ...main.meta,
      sources: [...sources.values()],
      location: locationOf(main),
      status: "open",
      triagedBy: "tool",
      // No codeEvidence: the lines around a secret can hold another one that no tool recognised.
      evidenceIds,
    });
  }
  return { findings, evidence };
}

function locationOf({ path, region }: RawFinding): Location {
  return region === undefined ? { path } : { path, startLine: region.startLine, endLine: region.endLine };
}
