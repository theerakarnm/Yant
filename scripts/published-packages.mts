// What a release publishes, and where to.
// Only node: modules and local files here, because the publish job runs without an install.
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

/** The file name that npm gives the tarball. */
export function tarballName(name: string, version: string): string {
  return `${name.replace("@", "").replace("/", "-")}-${version}.tgz`;
}
