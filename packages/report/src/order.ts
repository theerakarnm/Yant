import { confidenceSchema, type Evidence, type Finding, severitySchema } from "@yant/contracts";

// Not localeCompare: the order must be the same on every machine.
export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The most serious first. Fingerprints are unique within a result, so no two findings are equal. */
export function compareFindings(a: Finding, b: Finding): number {
  // The contract lists both from the most to the least serious.
  const severities = severitySchema.options;
  const confidences = confidenceSchema.options;
  return (
    severities.indexOf(a.severity) - severities.indexOf(b.severity) ||
    confidences.indexOf(a.confidence) - confidences.indexOf(b.confidence) ||
    compareText(a.fingerprint, b.fingerprint)
  );
}

export function compareEvidence(a: Evidence, b: Evidence): number {
  return (
    compareText(a.tool, b.tool) ||
    compareText(a.ruleId, b.ruleId) ||
    compareText(a.location.path, b.location.path) ||
    // Lines start at 1, so 0 puts a location without lines first.
    (a.location.startLine ?? 0) - (b.location.startLine ?? 0) ||
    (a.location.endLine ?? 0) - (b.location.endLine ?? 0)
  );
}
