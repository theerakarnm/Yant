import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Every path with its content, to prove that nothing changed. Links are listed but not followed. */
export function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(files, { [path]: "folder" }, snapshot(path));
    else files[path] = entry.isFile() ? readFileSync(path).toString("base64") : "link";
  }
  return files;
}
