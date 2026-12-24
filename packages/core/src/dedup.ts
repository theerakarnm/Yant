import type { Confidence, Severity } from "@yant/contracts";
import { comparePositions, compareText, type RawFinding, type Region } from "./sarif.ts";

const NEARBY_LINES = 3;
const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const CONFIDENCE_ORDER: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };

/** Raw findings that describe one problem. The first one is the most serious and names the problem. */
export type FindingGroup = [RawFinding, ...RawFinding[]];

/** A finding that is recognised by its place in a file. */
type PlacedFinding = RawFinding & { region: Region };
type PlacedGroup = [PlacedFinding, ...PlacedFinding[]];

const isPlaced = (finding: RawFinding): finding is PlacedFinding =>
  finding.region !== undefined && finding.identity === undefined;

/**
 * Merges reports of the same problem. Input must be sorted with `compareFindings`.
 *
 * Within one tool only overlapping regions merge: two different keys on neighbouring lines are two problems.
 * Across tools the same path, CWE and nearby lines are enough, because tools disagree on exact regions.
 * Without a place to compare, only the same subject of the same tool in the same file merges.
 */
export function groupFindings(sorted: readonly RawFinding[]): FindingGroup[] {
  const placed = mergeAcrossTools(mergeOverlaps(sorted.filter(isPlaced)));
  const unplaced = mergeSameSubject(sorted.filter((finding) => !isPlaced(finding)));
  return [...placed, ...unplaced].map(mostSeriousFirst);
}

/** The subject is the identity, or the rule when there is none. */
function mergeSameSubject(findings: readonly RawFinding[]): FindingGroup[] {
  const groups = new Map<string, FindingGroup>();
  for (const finding of findings) {
    const { tool, path, ruleId, identity } = finding;
    const subject = identity === undefined ? { ruleId } : { identity };
    const key = JSON.stringify([tool, path, subject]);
    const group = groups.get(key);
    if (group) group.push(finding);
    else groups.set(key, [finding]);
  }
  return [...groups.values()];
}

function mergeOverlaps(sorted: readonly PlacedFinding[]): PlacedGroup[] {
  const groups: PlacedGroup[] = [];
  const open = new Map<string, { group: PlacedGroup; path: string; end: Region["end"] }>();
  for (const finding of sorted) {
    const { start, end } = finding.region;
    const last = open.get(finding.tool);
    if (last && last.path === finding.path && isSameRegion(last.group[0].region.start, last.end, start)) {
      last.group.push(finding);
      if (comparePositions(end, last.end) > 0) last.end = end;
      continue;
    }
    const group: PlacedGroup = [finding];
    groups.push(group);
    open.set(finding.tool, { group, path: finding.path, end });
  }
  return groups;
}

function isSameRegion(first: Region["start"], end: Region["end"], next: Region["start"]): boolean {
  const isDuplicate = comparePositions(first, next) === 0;
  return isDuplicate || comparePositions(next, end) < 0;
}

function mergeAcrossTools(groups: readonly PlacedGroup[]): PlacedGroup[] {
  const merged: PlacedGroup[] = [];
  const lastByProblem = new Map<string, PlacedGroup>();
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

function areNearby(earlier: PlacedGroup, later: PlacedGroup): boolean {
  return later[0].region.startLine - Math.max(...earlier.map((finding) => finding.region.endLine)) <= NEARBY_LINES;
}

function mostSeriousFirst(group: FindingGroup): FindingGroup {
  // sort() is stable, so ties of placed findings keep their place in the file. The first rule is part of their
  // fingerprint, so any other order would turn known findings into new ones.
  return group.sort(
    (a, b) =>
      SEVERITY_ORDER[a.meta.severity] - SEVERITY_ORDER[b.meta.severity] ||
      CONFIDENCE_ORDER[a.meta.confidence] - CONFIDENCE_ORDER[b.meta.confidence] ||
      (a.identity === undefined ? 0 : compareText(a.ruleId, b.ruleId)),
  );
}
