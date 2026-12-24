import type { Confidence, Severity } from "@yant/contracts";
import { comparePositions, type RawFinding } from "./sarif.ts";

const NEARBY_LINES = 3;
const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const CONFIDENCE_ORDER: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };

/** Raw findings that describe one problem. The first one is the most serious and names the problem. */
export type FindingGroup = [RawFinding, ...RawFinding[]];

/**
 * Merges reports of the same problem. Input must be sorted with `compareFindings`.
 *
 * Within one tool only overlapping regions merge: two different keys on neighbouring lines are two problems.
 * Across tools the same path, CWE and nearby lines are enough, because tools disagree on exact regions.
 */
export function groupFindings(sorted: readonly RawFinding[]): FindingGroup[] {
  return mergeAcrossTools(mergeOverlaps(sorted)).map(mostSeriousFirst);
}

function mergeOverlaps(sorted: readonly RawFinding[]): FindingGroup[] {
  const groups: FindingGroup[] = [];
  const open = new Map<string, { group: FindingGroup; path: string; end: RawFinding["end"] }>();
  for (const finding of sorted) {
    const last = open.get(finding.tool);
    if (last && last.path === finding.path && isSameRegion(last.group[0], last.end, finding)) {
      last.group.push(finding);
      if (comparePositions(finding.end, last.end) > 0) last.end = finding.end;
      continue;
    }
    const group: FindingGroup = [finding];
    groups.push(group);
    open.set(finding.tool, { group, path: finding.path, end: finding.end });
  }
  return groups;
}

function isSameRegion(first: RawFinding, end: RawFinding["end"], next: RawFinding): boolean {
  const isDuplicate = comparePositions(first.start, next.start) === 0;
  return isDuplicate || comparePositions(next.start, end) < 0;
}

function mergeAcrossTools(groups: readonly FindingGroup[]): FindingGroup[] {
  const merged: FindingGroup[] = [];
  const lastByProblem = new Map<string, FindingGroup>();
  for (const group of groups) {
    const cwe = group[0].meta.cwe;
    const key = JSON.stringify([group[0].path, cwe]);
    const last = cwe === undefined ? undefined : lastByProblem.get(key);
    if (last && !last.some((finding) => finding.tool === group[0].tool) && areNearby(last, group)) {
      last.push(...group);
      continue;
    }
    merged.push(group);
    if (cwe !== undefined) lastByProblem.set(key, group);
  }
  return merged;
}

function areNearby(earlier: FindingGroup, later: FindingGroup): boolean {
  return later[0].startLine - Math.max(...earlier.map((finding) => finding.endLine)) <= NEARBY_LINES;
}

function mostSeriousFirst(group: FindingGroup): FindingGroup {
  // sort() is stable, so ties keep their place in the file.
  return group.sort(
    (a, b) =>
      SEVERITY_ORDER[a.meta.severity] - SEVERITY_ORDER[b.meta.severity] ||
      CONFIDENCE_ORDER[a.meta.confidence] - CONFIDENCE_ORDER[b.meta.confidence],
  );
}
