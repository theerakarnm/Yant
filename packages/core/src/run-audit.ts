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
import { createFingerprinter } from "./fingerprint.ts";
import type { AuditPorts, CommandOutcome } from "./ports.ts";
import { compareFindings, normalizeSarif, type RawFinding } from "./sarif.ts";
import type { CommandOutput, CommandSpec, ScannerAdapter, ScanTarget } from "./scanner.ts";
import { scoreFindings } from "./scoring.ts";
import { detectStack } from "./stack.ts";

/** A test keeps this equal to the package version. */
export const ENGINE_VERSION = "0.0.0";

export interface AuditRequest {
  jobId: string;
  tier: Tier;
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

const failed = (note: string, canRetry: boolean): Attempt => ({ status: "failed", findings: [], note, canRetry });
const timedOut = (note: string): Attempt => ({ status: "timeout", findings: [], note, canRetry: false });

/** Runs every scanner that applies and returns a validated result. A scanner that fails never fails the audit. */
export async function runAudit(
  request: AuditRequest,
  adapters: readonly ScannerAdapter[],
  ports: AuditPorts,
): Promise<AuditResultV1> {
  const startedAt = ports.now();
  const stack = await detectStack(ports.workspace);
  const audit: Audit = {
    ports,
    target: { stack, totalBytes: ports.workspace.totalBytes },
    files: new Set(ports.workspace.files),
    deadline: startedAt + (request.maxMinutes ?? Number.POSITIVE_INFINITY) * 60_000,
  };

  const runs = await Promise.all(
    adapters.map(async (adapter) => {
      if (adapter.appliesTo(audit.target)) return { adapter, ...(await runStage(adapter, audit)) };
      const stage = stageRun(adapter, "skipped", 0, "The scanner does not apply to this stack.");
      return { adapter, stage, findings: [] };
    }),
  );
  const applicable = runs.filter((run) => run.stage.status !== "skipped");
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
    jobId: request.jobId,
    tier: request.tier,
    engineVersion: ENGINE_VERSION,
    contentHash: ports.workspace.contentHash,
    stack,
    stages: runs.map((run) => run.stage),
    evidence,
    findings,
    score: scoreFindings({ findings, assessed, complete: applicable.every((run) => run.stage.status === "ok") }),
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date(ports.now()).toISOString(),
  } satisfies AuditResultV1);
}

async function runStage(adapter: ScannerAdapter, audit: Audit): Promise<{ stage: StageRun; findings: RawFinding[] }> {
  const { ports } = audit;
  const startedAt = ports.now();
  ports.log(`${adapter.stage}: started`);
  let attempt = await runAttempt(adapter, audit, 1);
  if (attempt.canRetry) {
    ports.log(`${adapter.stage}: failed, trying once more`);
    attempt = await runAttempt(adapter, audit, 2);
  }
  // A stage that is not ok must say why, or the result would be invalid. An adapter can return an empty note.
  const reason = attempt.note?.trim() || (attempt.status === "ok" ? undefined : "The scanner gave no reason.");
  const notes = [reason, ports.workspace.coverageNote].filter((note) => note !== undefined);
  const stage = stageRun(adapter, attempt.status, ports.now() - startedAt, notes.join(" "));
  ports.log(`${adapter.stage}: ${attempt.status}`);
  return { stage, findings: attempt.findings };
}

async function runAttempt(adapter: ScannerAdapter, audit: Audit, number: number): Promise<Attempt> {
  const { ports, target, files, deadline } = audit;
  const { sourceDir, sourceRoot, reportDir } = ports.workspace;
  const context = { sourceDir, sourceRoot, reportPath: `${reportDir}/${adapter.id}-${number}.sarif` };
  const spec = adapter.command(context);
  const timeoutMs = Math.min(spec.timeoutMs, deadline - ports.now());
  if (timeoutMs <= 0) return timedOut("The time budget ran out before the scan.");

  const outcome = await ports.runCommand({ ...spec, timeoutMs });
  const output = readOutcome(outcome, spec.exitCodes, timeoutMs);
  if ("status" in output) return output;
  try {
    const findings = normalizeSarif(adapter.toSarif(output, context), adapter, sourceDir, files);
    const coverage = adapter.coverage?.(output, target, context);
    // A second run would leave the same gap, and what was found is still true.
    return { status: coverage?.status ?? "ok", findings, note: coverage?.note, canRetry: false };
  } catch {
    // The error text is left out: it can quote the report, which comes from scanned content.
    return failed("The scanner wrote a report that could not be read.", true);
  }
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

function stageRun(adapter: ScannerAdapter, status: StageRun["status"], durationMs: number, note: string): StageRun {
  const base = { stage: adapter.stage, toolVersion: adapter.toolVersion, durationMs, costUsd: 0 };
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
