import type { AuditResultV1, ReportModelV1 } from "@yant/contracts";
import { linkEvidence } from "./evidence.ts";
import { buildFullReport } from "./full-report.ts";
import { buildSimpleReport } from "./simple-report.ts";

/**
 * Turns a valid result into the data a host renders. Equal input gives an equal report, down to the order of the keys.
 * `tier` names the report and not the checks that ran, which is `tier` of the result.
 *
 * Throws `ReportInputError` when a finding names evidence that the result does not have.
 */
export function buildReportModel(result: AuditResultV1, tier: "simple" | "full"): ReportModelV1 {
  // Before the choice of a tier, so a broken result never gives one report and fails for the other.
  const findings = linkEvidence(result);
  switch (tier) {
    case "simple":
      return buildSimpleReport(result);
    case "full":
      return buildFullReport(result, findings);
    default:
      // A caller without types must not get the full report by mistake.
      throw new Error('The report tier must be "simple" or "full".');
  }
}
