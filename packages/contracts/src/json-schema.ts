import { z } from "zod";
import { auditFailureV1Schema } from "./audit-failure.ts";
import { auditResultV1Schema } from "./audit-result.ts";
import { jobManifestV1Schema } from "./job-manifest.ts";
import { jobOutputV1Schema } from "./job-output.ts";
import { reportModelV1Schema } from "./report-model.ts";

/** JSON Schema for every top-level payload, keyed by the file name it is written to. */
export function renderJsonSchemas(): Record<string, string> {
  // The default mode describes parsed data and forbids unknown keys even where the schema ignores them.
  const render = (schema: z.ZodType) => `${JSON.stringify(z.toJSONSchema(schema, { io: "input" }), null, 2)}\n`;
  return {
    "audit-failure.v1.json": render(auditFailureV1Schema),
    "audit-result.v1.json": render(auditResultV1Schema),
    "job-manifest.v1.json": render(jobManifestV1Schema),
    "job-output.v1.json": render(jobOutputV1Schema),
    "report-model.v1.json": render(reportModelV1Schema),
  };
}
