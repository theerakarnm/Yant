import { z } from "zod";
import { type RuleMeta, ruleMetaSchema, type ScannerAdapter, type ScanResult } from "./scanner.ts";

/** Room for the longest package the contract accepts, as "ecosystem:name@version". */
const MAX_IDENTITY_CHARS = 512;

// Only the fields the engine reads. Tools add many more, so unknown keys are ignored here.
const regionSchema = z.object({
  startLine: z.int().min(0),
  startColumn: z.int().min(0).optional(),
  endLine: z.int().min(0).optional(),
  endColumn: z.int().min(0).optional(),
});
const sarifSchema = z.object({
  runs: z.array(
    z.object({
      results: z.array(
        z.object({
          ruleId: z.string().min(1),
          locations: z
            .array(
              z.object({
                physicalLocation: z.object({
                  artifactLocation: z.object({ uri: z.string() }),
                  region: regionSchema.optional(),
                }),
              }),
            )
            .min(1),
          partialFingerprints: z
            .object({ "yantIdentity/v1": z.string().min(1).max(MAX_IDENTITY_CHARS).optional() })
            .optional(),
          properties: z.record(z.string(), z.unknown()).default({}),
        }),
      ),
    }),
  ),
});

interface Position {
  line: number;
  column: number;
}

/** `start` and the exclusive `end` are only used to compare regions, never to cut text. */
export interface Region {
  startLine: number;
  endLine: number;
  start: Position;
  end: Position;
}

/** One tool result. */
export interface RawFinding {
  tool: string;
  ruleId: string;
  meta: RuleMeta;
  path: string;
  /** Absent when the problem belongs to the whole file. */
  region: Region | undefined;
  /** What the adapter says the problem is about. See `ScannerAdapter.toSarif`. */
  identity: string | undefined;
}

/** Thrown when `describe` itself throws. That is a fault in the adapter, so another run of the tool cannot help. */
export class DescribeError extends Error {}

// The last 0 replaces NaN, the difference of two open ends.
export const comparePositions = (a: Position, b: Position) => a.line - b.line || a.column - b.column || 0;

/**
 * Validates tool output and turns it into findings sorted by place, because tools may report in random order.
 * Throws on anything the final result could not hold, so bad output costs one stage and not the whole audit.
 */
export function normalizeSarif(
  sarif: unknown,
  adapter: ScannerAdapter,
  sourceDir: string,
  files: ReadonlySet<string>,
): RawFinding[] {
  const findings = sarifSchema
    .parse(sarif)
    .runs.flatMap((run) => run.results)
    .map(({ ruleId, locations, properties, partialFingerprints }): RawFinding => {
      // The schema guarantees one location.
      const { artifactLocation, region } = (locations[0] as (typeof locations)[number]).physicalLocation;
      const path = toScannedPath(artifactLocation.uri, sourceDir, files);
      return {
        tool: adapter.id,
        ruleId,
        meta: ruleMetaSchema.parse(describeResult(adapter, { ruleId, path, properties })),
        path,
        region: region && toRegion(region),
        identity: partialFingerprints?.["yantIdentity/v1"],
      };
    });
  return findings.sort(compareFindings);
}

function describeResult(adapter: ScannerAdapter, result: ScanResult): RuleMeta {
  try {
    return adapter.describe(result);
  } catch {
    throw new DescribeError();
  }
}

function toRegion(region: z.infer<typeof regionSchema>): Region {
  const startLine = Math.max(region.startLine, 1); // Some rules match a whole file and report line 0.
  const start = { line: startLine, column: region.startColumn ?? 1 };
  const lastLine = Math.max(region.endLine ?? startLine, startLine);
  const end = { line: lastLine, column: region.endColumn ?? Number.POSITIVE_INFINITY };
  // SARIF end columns are exclusive: column 1 means the region stops at the end of the line before.
  const endLine = end.column === 1 && lastLine > startLine ? lastLine - 1 : lastLine;
  return { startLine, endLine, start, end };
}

export function compareFindings(a: RawFinding, b: RawFinding): number {
  return (
    compareText(a.path, b.path) ||
    compareRegions(a.region, b.region) ||
    compareText(a.tool, b.tool) ||
    compareText(a.ruleId, b.ruleId) ||
    compareText(a.identity ?? "", b.identity ?? "")
  );
}

/**
 * A missing region comes last. Fingerprints of equal lines are counted in this order, so a result without a line
 * cannot shift the fingerprint of one that has a line.
 */
function compareRegions(a: Region | undefined, b: Region | undefined): number {
  if (a === undefined || b === undefined) return Number(a === undefined) - Number(b === undefined);
  return comparePositions(a.start, b.start) || comparePositions(a.end, b.end);
}

// Not localeCompare: the order must be the same on every machine.
export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function toScannedPath(uri: string, sourceDir: string, files: ReadonlySet<string>): string {
  const prefix = `${sourceDir}/`;
  const path = uri.slice(prefix.length);
  if (!uri.startsWith(prefix) || !files.has(path)) throw new Error("the report names a file outside the scanned copy");
  return path;
}
