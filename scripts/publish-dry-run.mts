// Shows what npm would publish: bun scripts/publish-dry-run.mts <folder>
// It cannot publish: --dry-run is fixed here and wins over any setting, and npm gets no token and no settings.
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { npm } from "./npm.mts";
import { tarballsIn } from "./published-packages.mts";

export function publishDryRun(folder: string): void {
  const temp = mkdtempSync(join(tmpdir(), "yant-dry-run-"));
  try {
    // Without a manifest here, npm would look for a project in the folders above.
    writeFileSync(join(temp, "package.json"), "{}\n");
    for (const { name, path } of tarballsIn(folder)) {
      const file = basename(path);
      copyFileSync(path, join(temp, file));
      const { status, stdout, stderr } = npm(["publish", `./${file}`, "--dry-run", "--ignore-scripts"], temp);
      console.log(`${stderr}${stdout}`);
      if (status !== 0) throw new Error(`npm publish --dry-run failed for ${name}`);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [folder] = process.argv.slice(2);
  if (folder === undefined) throw new Error("usage: publish-dry-run.mts <folder>");
  publishDryRun(folder);
}
