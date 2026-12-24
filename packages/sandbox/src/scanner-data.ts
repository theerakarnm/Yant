import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ScannerData } from "@yant/core";
import { z } from "zod";

/** The real file is three short values. */
const MAX_METADATA_BYTES = 64 * 1024;

const metadataSchema = z.object({
  publishedAt: z.iso.datetime(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.int().positive(),
});

/**
 * Looks for installed scanner data in `<root>/<id>` and reads its `data.json`. Anything wrong with that file means the
 * data is not there: a result that names a false date would be worse than a stage that says it did not run.
 *
 * The checksum and size are checked for their form only. What they describe can be hundreds of megabytes, and reading
 * that again would slow every scan down.
 */
export async function readScannerData(root: string, id: string): Promise<ScannerData | undefined> {
  const dir = join(root, id);
  const file = join(dir, "data.json");
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_METADATA_BYTES) return undefined; // Reading a pipe would hang.
    const { publishedAt } = metadataSchema.parse(JSON.parse(await readFile(file, "utf8")));
    return { dir, publishedAt };
  } catch {
    return undefined;
  }
}
