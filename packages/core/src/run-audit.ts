import {
  type AuditResultV1,
  auditResultV1Schema,
  type Category,
  type Evidence,
  type Finding,
  SCHEMA_VERSION,
  type StageRun,
  type Tier,
} from "@yant/contracts";
import { groupFindings } from "./dedup.ts";
import { createFingerprinter } from "./fingerprint.ts";
import type { AuditPorts, CommandOutcome } from "./ports.ts";
import { compareFindings, normalizeSarif, type RawFinding } from "./sarif.ts";
import type { CommandOutput, ScannerAdapter } from "./scanner.ts";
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

type Attempt =
  | { status: "ok"; findings: RawFinding[]; note: string | undefined }
  | { status: "failed" | "timeout"; note: string; canRetry: boolean };

/** Runs every scanner that applies and returns a validated result. A scanner that fails never fails the audit. */
export async function runAudit(
  request: AuditRequest,
  adapters: readonly ScannerAdapter[],
  ports: AuditPorts,
): Promise<AuditResultV1> {
  const startedAt = ports.now();
  const deadline = startedAt + (request.maxMinutes ?? Number.POSITIVE_INFINITY) * 60_000;
  const stack = await detectStack(ports.workspace);

  const runs = await Promise.all(
    adapters.map(async (adapter) => {
      if (adapter.appliesTo(stack)) return { adapter, ...(await runStage(adapter, ports, deadline)) };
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

async function runStage(
  adapter: ScannerAdapter,
  ports: AuditPorts,
  deadline: number,
): Promise<{ stage: StageRun; findings: RawFinding[] }> {
  const startedAt = ports.now();
  ports.log(`${adapter.stage}: started`);
  let attempt = await runAttempt(adapter, ports, deadline, 1);
  if (attempt.status !== "ok" && attempt.canRetry) {
    ports.log(`${adapter.stage}: failed, trying once more`);
    attempt = await runAttempt(adapter, ports, deadline, 2);
  }
  const notes = [attempt.note, ports.workspace.coverageNote].filter((note) => note !== undefined);
  const stage = stageRun(adapter, attempt.status, ports.now() - startedAt, notes.join(" "));
  ports.log(`${adapter.stage}: ${attempt.status}`);
  return { stage, findings: attempt.status === "ok" ? attempt.findings : [] };
}

async function runAttempt(
  adapter: ScannerAdapter,
  ports: AuditPorts,
  deadline: number,
  number: number,
): Promise<Attempt> {
  const { sourceDir, reportDir, totalBytes } = ports.workspace;
  const spec = adapter.command({ sourceDir, reportPath: `${reportDir}/${adapter.id}-${number}.sarif` });
  const timeoutMs = Math.min(spec.timeoutMs, deadline - ports.now());
  if (timeoutMs <= 0) return { status: "timeout", note: "The time budget ran out before the scan.", canRetry: false };

  const outcome = await ports.runCommand({ ...spec, timeoutMs });
  const output = readOutcome(outcome, spec.successExitCodes, timeoutMs);
  if ("status" in output) return output;
  try {
    const findings = normalizeSarif(adapter.toSarif(output), adapter, sourceDir);
    return { status: "ok", findings, note: adapter.coverageNote?.(output, totalBytes) };
  } catch {
    // The error text is left out: it can quote the report, which comes from scanned content.
    return { status: "failed", note: "The scanner wrote a report that could not be read.", canRetry: true };
  }
}

function readOutcome(
  outcome: CommandOutcome,
  successExitCodes: readonly number[],
  timeoutMs: number,
): CommandOutput | Extract<Attempt, { canRetry: boolean }> {
  switch (outcome.status) {
    case "timeout":
      return {
        status: "timeout",
        note: `The scanner was stopped after ${Math.round(timeoutMs / 1000)} seconds.`,
        canRetry: false,
      };
    case "not-found":
      return { status: "failed", note: "The scanner is not installed.", canRetry: false };
    case "failed":
      return { status: "failed", note: outcome.reason, canRetry: true };
    case "exited": {
      const { exitCode, stdout, stderr, report } = outcome;
      if (!successExitCodes.includes(exitCode)) {
        return { status: "failed", note: `The scanner stopped with exit code ${exitCode}.`, canRetry: true };
      }
      if (report === undefined) return { status: "failed", note: "The scanner wrote no report.", canRetry: true };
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
    for (const { tool, ruleId, path, startLine, endLine } of group) {
      const id = ports.newId();
      evidence.push({ id, tool, ruleId, location: { path, startLine, endLine } });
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
      location: { path: main.path, startLine: main.startLine, endLine: main.endLine },
      status: "open",
      triagedBy: "tool",
      // No codeEvidence: the lines around a secret can hold another one that no tool recognised.
      evidenceIds,
    });
  }
  return { findings, evidence };
}
