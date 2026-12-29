// Everything that a release does, except for the upload: bun run release:dry
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "./git.mts";
import { packPackages } from "./pack-packages.mts";
import { publishDryRun } from "./publish-dry-run.mts";
import { currentVersion, verifyRef } from "./verify-ref.mts";

const root = fileURLToPath(new URL("..", import.meta.url));

function bunRun(...args: string[]): void {
  console.log(`\n== bun run ${args[0]}`);
  const { status, error } = spawnSync(process.execPath, ["run", ...args], { cwd: root, stdio: "inherit" });
  if (error) throw error;
  if (status !== 0) throw new Error(`bun run ${args[0]} exited with ${status}`);
}

const version = currentVersion();
console.log(`version ${version}`);
const tags = git(root, "tag", "--points-at", "HEAD", "--list", "v*").split("\n").filter(Boolean);
for (const tag of tags) {
  verifyRef(root, tag, version);
  console.log(`the tag ${tag} may be released`);
}
if (tags.length === 0) console.log("SKIPPED: no v* tag is on this commit, so the tag and main were not checked.");

const folder = mkdtempSync(join(tmpdir(), "yant-release-"));
try {
  bunRun("check");
  bunRun("build:engine");
  packPackages(folder);
  bunRun("test:packed", folder);
  bunRun("changelog", "--check");
  console.log("\n== npm publish --dry-run");
  publishDryRun(folder);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log("The dry run is done. Nothing was published.");
