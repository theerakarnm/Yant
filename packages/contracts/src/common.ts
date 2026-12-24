import { z } from "zod";

export const SCHEMA_VERSION = 1;

export const tierSchema = z.enum(["basic", "full"]);
export type Tier = z.infer<typeof tierSchema>;

/**
 * A path relative to the scanned root, with "/" separators.
 * Rejects absolute paths and ".." segments only: every other name that can exist on disk must stay valid,
 * otherwise a scanned repo could break its own audit with an odd file name.
 */
export const relativePathSchema = z.string().regex(/^(?!\/)(?![\s\S]*(?:^|\/)\.\.(?:\/|$))[\s\S]+$/);

/**
 * 1-based, inclusive lines, or no lines at all when a problem belongs to a whole file. A made-up line would point the
 * reader at innocent code. The line order is checked by Zod only; JSON Schema cannot express it.
 */
export const locationSchema = z.union([
  z.strictObject({ path: relativePathSchema }),
  z
    .strictObject({
      path: relativePathSchema,
      startLine: z.int().min(1),
      endLine: z.int().min(1),
    })
    .refine((location) => location.endLine >= location.startLine, "endLine must not be before startLine"),
]);
export type Location = z.infer<typeof locationSchema>;
