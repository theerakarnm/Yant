import { z } from "zod";
import { type RuleMeta, ruleMetaSchema, type ScannerAdapter } from "./scanner.ts";

// Only the fields the engine reads. Tools add many more, so unknown keys are ignored here.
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
                  region: z.object({
                    startLine: z.int().min(0),
                    startColumn: z.int().min(0).optional(),
                    endLine: z.int().min(0).optional(),
                    endColumn: z.int().min(0).optional(),
                  }),
                }),
              }),
            )
            .min(1),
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

/** One tool result. `start` and the exclusive `end` are only used to compare regions, never to cut text. */
export interface RawFinding {
  tool: string;
  ruleId: string;
  meta: RuleMeta;
  path: string;
  startLine: number;
  endLine: number;
  start: Position;
  end: Position;
}

export const comparePositions = (a: Position, b: Position) => a.line - b.line || a.column - b.column;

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
    .map(({ ruleId, locations, properties }): RawFinding => {
      // The schema guarantees one location.
      const { artifactLocation, region } = (locations[0] as (typeof locations)[number]).physicalLocation;
      const startLine = Math.max(region.startLine, 1); // Some rules match a whole file and report line 0.
      const start = { line: startLine, column: region.startColumn ?? 1 };
      const lastLine = Math.max(region.endLine ?? startLine, startLine);
      const end = { line: lastLine, column: region.endColumn ?? Number.POSITIVE_INFINITY };
      // SARIF end columns are exclusive: column 1 means the region stops at the end of the line before.
      const endLine = end.column === 1 && lastLine > startLine ? lastLine - 1 : lastLine;
      const path = toScannedPath(artifactLocation.uri, sourceDir, files);
      return {
        tool: adapter.id,
        ruleId,
        meta: ruleMetaSchema.parse(adapter.describe({ ruleId, path, properties })),
        path,
        startLine,
        endLine,
        start,
        end,
      };
    });
  return findings.sort(compareFindings);
}

export function compareFindings(a: RawFinding, b: RawFinding): number {
  return (
    compareText(a.path, b.path) ||
    comparePositions(a.start, b.start) ||
    comparePositions(a.end, b.end) ||
    compareText(a.tool, b.tool) ||
    compareText(a.ruleId, b.ruleId)
  );
}

// Not localeCompare: the order must be the same on every machine.
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function toScannedPath(uri: string, sourceDir: string, files: ReadonlySet<string>): string {
  const prefix = `${sourceDir}/`;
  const path = uri.slice(prefix.length);
  if (!uri.startsWith(prefix) || !files.has(path)) throw new Error("the report names a file outside the scanned copy");
  return path;
}
