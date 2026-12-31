import type { Finding, ReportModelV1, Severity, StageRun } from "@yant/contracts";

export function countBySeverity(findings: readonly Finding[]): ReportModelV1["summary"]["bySeverity"] {
  const count = (severity: Severity) => findings.filter((finding) => finding.severity === severity).length;
  return {
    critical: count("critical"),
    high: count("high"),
    medium: count("medium"),
    low: count("low"),
    info: count("info"),
  };
}

export function countGaps(stages: readonly StageRun[]): ReportModelV1["scope"]["gaps"] {
  const count = (status: StageRun["status"]) => stages.filter((stage) => stage.status === status).length;
  return {
    failed: count("failed"),
    timeout: count("timeout"),
    skipped: count("skipped"),
    partial: stages.filter((stage) => stage.status === "ok" && stage.coverageNote !== undefined).length,
  };
}
