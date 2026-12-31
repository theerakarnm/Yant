// Packs the built packages into one folder. Every later check, the dry run and the release use exactly these files.
// Run "bun run build:engine" first. npm packs, because its tarballs do not depend on the time or on the machine.
import { mkdirSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { npm } from "./npm.mts";
import { publishedPackages } from "./published-packages.mts";

const root = fileURLToPath(new URL("..", import.meta.url));

export function packPackages(folder: string): void {
  mkdirSync(folder, { recursive: true });
  // A tarball of another version in the folder could be published by mistake.
  if (readdirSync(folder).length > 0) throw new Error("the folder for the tarballs is not empty");
  for (const { dir } of publishedPackages) {
    const { status, stderr } = npm(["pack", "--ignore-scripts", "--pack-destination", folder], `${root}/${dir}/dist`);
    if (status !== 0) throw new Error(`npm pack failed for ${dir}: ${stderr}`);
  }
}

if (import.meta.main) {
  const [folder] = process.argv.slice(2);
  if (folder === undefined) throw new Error("usage: pack-packages.mts <empty folder>");
  packPackages(folder);
}
