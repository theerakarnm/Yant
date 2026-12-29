// What a release publishes, and where to.
// Only node: modules and local files here, because the publish job runs without an install.
import { readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export const REGISTRY = "https://npm.pkg.github.com";
export const SCOPE = "@theerakarnm";

export interface PublishedPackage {
  dir: string;
  /** The name in this workspace. It is never fetched from a registry. */
  source: string;
  name: string;
}

/** In publishing order, because the report depends on the contracts. */
export const publishedPackages: readonly [contracts: PublishedPackage, report: PublishedPackage] = [
  { dir: "packages/contracts", source: "@yant/contracts", name: `${SCOPE}/yant-contracts` },
  { dir: "packages/report", source: "@yant/report", name: `${SCOPE}/yant-report` },
];

export interface Tarball extends PublishedPackage {
  version: string;
  path: string;
}

/** The tarballs in a folder, contracts first. Anything else in the folder is an error, because it could be published. */
export function tarballsIn(folder: string): Tarball[] {
  const tarballs = publishedPackages.map((published) => {
    const manifest = new URL(`../${published.dir}/package.json`, import.meta.url);
    const { version } = JSON.parse(readFileSync(manifest, "utf8"));
    const file = `${published.name.replace("@", "").replace("/", "-")}-${version}.tgz`;
    return { ...published, version, path: join(resolve(folder), file) };
  });
  const expected = tarballs.map(({ path }) => basename(path)).join(", ");
  if (readdirSync(folder).sort().join(", ") !== expected) throw new Error(`the folder must hold exactly ${expected}`);
  return tarballs;
}
