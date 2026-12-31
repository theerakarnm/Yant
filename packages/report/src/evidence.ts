import type { AuditResultV1, Evidence, Finding } from "@yant/contracts";

/** The result contradicts itself. The message holds no text from it, so a host can log the message. */
export class ReportInputError extends Error {
  override name = "ReportInputError";
}

export interface LinkedFinding {
  finding: Finding;
  evidence: Evidence[];
}

export function linkEvidence({ findings, evidence }: AuditResultV1): LinkedFinding[] {
  const byId = new Map(evidence.map((item) => [item.id, item]));
  const find = (id: string): Evidence => {
    const item = byId.get(id);
    if (!item) throw new ReportInputError("A finding names an evidence id that the result does not have.");
    return item;
  };
  return findings.map((finding) => ({ finding, evidence: finding.evidenceIds.map(find) }));
}
