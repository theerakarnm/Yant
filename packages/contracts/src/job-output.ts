import { z } from "zod";
import { auditFailureV1Schema } from "./audit-failure.ts";
import { auditResultV1Schema } from "./audit-result.ts";

/** What a host finds at `outputKey`. `kind` tells the two apart. */
export const jobOutputV1Schema = z.discriminatedUnion("kind", [auditResultV1Schema, auditFailureV1Schema]);
export type JobOutputV1 = z.infer<typeof jobOutputV1Schema>;
