import type { Coverage, DependencyFile, ScanTarget } from "@yant/core";
import type { Report } from "./report.ts";

type Dependencies = Pick<ScanTarget, "dependencyFiles">;

const MAX_NAMED_PATHS = 3;
const MAX_PATH_CHARS = 100;

/** With the final slash, so "app/" is no parent of "app2/". Empty for the scanned root. */
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

function splitNpmFiles({ dependencyFiles }: Dependencies) {
  const files = dependencyFiles.filter(({ ecosystem }) => ecosystem === "npm");
  return {
    manifests: files.filter(({ kind }) => kind === "manifest"),
    lockfiles: files.filter(({ kind }) => kind === "lockfile"),
  };
}

/** A project that dropped its last dependency can keep an old lockfile, so the manifest beside a lockfile decides. */
export function hasNpmDependencies(target: Dependencies): boolean {
  const { manifests, lockfiles } = splitNpmFiles(target);
  const manifestFolders = new Set(manifests.map(({ path }) => folderOf(path)));
  return (
    manifests.some(({ declares }) => declares === true) ||
    lockfiles.some(({ path }) => !manifestFolders.has(folderOf(path)))
  );
}

/**
 * Compares the repo with the lockfiles in the report, because the exit code does not tell. The tool skips a lockfile it
 * cannot read, and still exits like after a complete scan when it finds a vulnerable package in another one.
 */
export function findGaps(target: Dependencies, { lockfiles, packageGaps }: Report): Coverage | undefined {
  const paths = findUncoveredFiles(target, lockfiles);
  const notes = [
    { count: paths.length, gap: `file(s) without a readable lockfile: ${namePaths(paths)}.` },
    { count: packageGaps.invalid, gap: "package(s) with an invalid name or version were left out." },
    { count: packageGaps.git, gap: "git package(s) cannot be checked offline." },
    { count: packageGaps.versionless, gap: "registry package(s) without a version cannot be checked." },
  ]
    .filter(({ count }) => count > 0)
    .map(({ count, gap }) => `Dependencies were not fully checked: ${count} ${gap}`);
  return notes.length === 0 ? undefined : { status: "failed", note: notes.join(" ") };
}

function findUncoveredFiles(target: Dependencies, read: Report["lockfiles"]): string[] {
  const { manifests, lockfiles } = splitNpmFiles(target);
  const readFolders = new Set([...read].map(folderOf));
  const foldersOf = (files: readonly DependencyFile[]) => new Set(files.map(({ path }) => folderOf(path)));
  const coveredRoots = foldersOf(
    manifests.filter(({ path, workspaceRoot }) => workspaceRoot && readFolders.has(folderOf(path))),
  );
  const emptyFolders = foldersOf(manifests.filter(({ declares }) => declares === false));

  const isCovered = ({ path }: DependencyFile) =>
    readFolders.has(folderOf(path)) || parentsOf(path).some((folder) => coveredRoots.has(folder));
  // Bun itself ignores bun.lockb when there is a bun.lock, so nothing in it is installed.
  const isUnused = (path: string) => path.endsWith("bun.lockb") && read.has(`${folderOf(path)}bun.lock`);
  return [
    ...manifests.filter((file) => file.declares === true && !isCovered(file)),
    ...lockfiles.filter(({ path }) => !read.has(path) && !emptyFolders.has(folderOf(path)) && !isUnused(path)),
  ].map(({ path }) => path);
}

/** Every folder above a file, in the form of `folderOf`: "a/b/c" gives "", "a/" and "a/b/". */
const parentsOf = (path: string) => ["", ...[...path.matchAll(/\//g)].map(({ index }) => path.slice(0, index + 1))];

/** Paths come from the repo, so they are kept short and cannot steer a terminal. */
function namePaths(paths: readonly string[]): string {
  const shorten = (path: string) => [...path.replace(/\p{Cc}/gu, "")].slice(0, MAX_PATH_CHARS).join("");
  return [...paths].sort().slice(0, MAX_NAMED_PATHS).map(shorten).join(", ");
}
