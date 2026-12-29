// Decides whether a tag may be released: bun scripts/verify-ref.mts <tag>
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ENGINE_VERSION } from "../packages/core/src/index.ts";
import { git, isShallow } from "./git.mts";
import { publishedPackages } from "./published-packages.mts";

const root = fileURLToPath(new URL("..", import.meta.url));

export interface Ref {
  tag: string;
  version: string;
  shallow: boolean;
  /** The tagged commit is the one that is checked out, so the one that gets built. */
  isHead: boolean;
  onMain: boolean;
}

export function refProblems({ tag, version, shallow, isHead, onMain }: Ref): string[] {
  if (shallow) return ["a shallow clone cannot show what is on main"];
  const problems: string[] = [];
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) problems.push("the tag is not vX.Y.Z");
  else if (tag !== `v${version}`) problems.push(`the tag is ${tag}, but the version is ${version}`);
  if (!isHead) problems.push("the tag is not on the commit that is checked out");
  if (!onMain) problems.push("the tagged commit is not on origin/main");
  return problems;
}

export function verifyRef(repository: string, tag: string, version: string): void {
  const ref = `refs/tags/${tag}`;
  if (git(repository, "for-each-ref", "--format=%(refname)", ref) !== ref) throw new Error("there is no such tag");
  const commit = git(repository, "rev-parse", "--verify", `${ref}^{commit}`);
  const problems = refProblems({
    tag,
    version,
    shallow: isShallow(repository),
    isHead: git(repository, "rev-parse", "HEAD") === commit,
    onMain: git(repository, "rev-list", "--count", commit, "--not", "refs/remotes/origin/main") === "0",
  });
  if (problems.length > 0) throw new Error(problems.join("; "));
}

/** The one version that all places have. */
export function releaseVersion(versions: Record<string, string>): string {
  const [version, ...others] = new Set(Object.values(versions));
  if (version === undefined || others.length > 0) {
    const found = Object.entries(versions).map(([place, value]) => `${place} is ${value}`);
    throw new Error(`the versions differ: ${found.join(", ")}`);
  }
  return version;
}

export function currentVersion(): string {
  const versions = publishedPackages.map(({ dir }) => {
    const manifest = JSON.parse(readFileSync(`${root}/${dir}/package.json`, "utf8"));
    return [dir, manifest.version];
  });
  return releaseVersion({ ...Object.fromEntries(versions), ENGINE_VERSION });
}

if (import.meta.main) {
  const [tag] = process.argv.slice(2);
  if (tag === undefined) throw new Error("usage: verify-ref.mts <tag>");
  verifyRef(root, tag, currentVersion());
  console.log(`AC-27: ${tag} is the version of both packages and the engine, and its commit is on main`);
}
