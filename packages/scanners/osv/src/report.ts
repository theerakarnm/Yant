import type { CommandOutput, ScanContext } from "@yant/core";
import { z } from "zod";

/** The labels GitHub gives an advisory, the most serious first. */
export const severityLabelSchema = z.enum(["CRITICAL", "HIGH", "MODERATE", "LOW"]);

const printableText = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .regex(/^\P{Cc}*$/u);
// The limits of a package in the result. The contract does not export them, and one package that breaks them would cost
// the findings of all others.
export const packageNameSchema = printableText(214);
export const packageVersionSchema = printableText(256);

// Strict where a finding depends on it. What only improves a finding falls back to "unknown", because the advisories
// come from many sources and one odd record must not drop the findings of all others.
const affectedSchema = z.object({
  package: z.object({ name: z.string(), ecosystem: z.string() }),
  ranges: z.array(z.object({ type: z.string(), events: z.array(z.object({ fixed: z.string().optional() })) })),
});
const advisorySchema = z.object({
  id: z.string().min(1),
  affected: z.array(affectedSchema.optional().catch(undefined)).catch([]),
  database_specific: z.object({ severity: severityLabelSchema }).optional().catch(undefined),
});
/** Ids of one and the same problem. */
const aliasGroupSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
  aliases: z.array(z.string()).catch([]),
  max_severity: z.string().catch(""),
});
const reportedPackageSchema = z
  .object({
    package: z.object({
      name: z.string(),
      version: z.string(),
      // Any other ecosystem could be one that nobody checked, so it must not pass as an npm package.
      ecosystem: z.enum(["npm", "GIT"]),
      purl: z.string().catch(""),
    }),
    dependency_groups: z.array(z.string()).catch([]),
    // The tool leaves out both for a package without a known problem.
    groups: z.array(aliasGroupSchema).default([]),
    vulnerabilities: z.array(advisorySchema).default([]),
  })
  // Findings are made from groups, so an advisory without one would be lost while the stage says ok.
  .refine(({ groups, vulnerabilities }) => {
    const grouped = new Set(groups.flatMap((group) => group.ids));
    return vulnerabilities.every(({ id }) => grouped.has(id));
  });
const reportSchema = z.object({
  results: z.array(z.object({ source: z.object({ path: z.string() }), packages: z.array(reportedPackageSchema) })),
});

export type Advisory = z.infer<typeof advisorySchema>;
export type AliasGroup = z.infer<typeof aliasGroupSchema>;

/** One version of a package in one lockfile, with everything the report says about it. */
export interface VulnerablePackage {
  /** Relative to the scanned root. */
  lockfile: string;
  name: string;
  version: string;
  developmentOnly: boolean;
  groups: readonly AliasGroup[];
  advisories: ReadonlyMap<string, Advisory>;
}

interface MergedPackage extends VulnerablePackage {
  isGit: boolean;
  lacksVersion: boolean;
}

/** Why a package was not checked, or not shown. */
type PackageGap = "git" | "invalid" | "versionless";

export interface Report {
  /** Every lockfile the tool could read, relative to the scanned root. */
  lockfiles: ReadonlySet<string>;
  vulnerable: readonly VulnerablePackage[];
  /** How many packages have each gap. A package counts for one gap only. */
  packageGaps: Record<PackageGap, number>;
}

/** Throws when the report could hide a vulnerable package or names a file outside the copy. */
export function readReport({ report }: CommandOutput, { sourceRoot }: ScanContext): Report {
  const lockfiles = new Set<string>();
  const merged = new Map<string, MergedPackage>();
  for (const { source, packages } of reportSchema.parse(JSON.parse(report)).results) {
    const lockfile = toRelativePath(source.path, sourceRoot);
    lockfiles.add(lockfile);
    for (const entry of packages) {
      const { name, version, ecosystem, purl } = entry.package;
      if (isOwnPackage(lockfile, version)) continue;
      const key = JSON.stringify([lockfile, name, version]);
      const earlier = merged.get(key);
      const advisories = new Map(earlier?.advisories);
      for (const advisory of entry.vulnerabilities) advisories.set(advisory.id, advisory);
      merged.set(key, {
        lockfile,
        name,
        version,
        developmentOnly: (earlier?.developmentOnly ?? true) && isDevelopmentOnly(lockfile, entry.dependency_groups),
        groups: withoutRepeats([...(earlier?.groups ?? []), ...entry.groups]),
        advisories,
        isGit: (earlier?.isGit ?? false) || ecosystem === "GIT",
        lacksVersion: (earlier?.lacksVersion ?? false) || (version === "" && mayBeFromRegistry(purl)),
      });
    }
  }
  const packages = [...merged.values()];
  const gaps = packages.map(findPackageGap);
  const count = (wanted: PackageGap) => gaps.filter((gap) => gap === wanted).length;
  return {
    lockfiles,
    vulnerable: packages.filter((found) => found.groups.length > 0 && fitsResult(found)),
    packageGaps: { git: count("git"), invalid: count("invalid"), versionless: count("versionless") },
  };
}

/**
 * The tool matches the repo's own packages by name, although nothing of them comes from the registry. Only the version
 * text tells them apart, so this is true for a lockfile that nobody has edited: a registry package with the same text is
 * skipped too. Yarn also writes that text for "portal:" and "link:" folders.
 */
function isOwnPackage(lockfile: string, version: string): boolean {
  const fileName = fileNameOf(lockfile);
  return (
    (fileName === "bun.lock" && version.startsWith("workspace:")) ||
    (fileName === "yarn.lock" && version === "0.0.0-use.local")
  );
}

const fileNameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function findPackageGap(found: MergedPackage): PackageGap | undefined {
  if (found.isGit) return "git";
  if (found.groups.length > 0 && !fitsResult(found)) return "invalid";
  return found.lacksVersion ? "versionless" : undefined;
}

const fitsResult = ({ name, version }: VulnerablePackage) =>
  packageNameSchema.safeParse(name).success && packageVersionSchema.safeParse(version).success;

// The tool encodes "?" and "#" in a name, so a purl with more of them than the syntax needs is not from the tool.
const NPM_PURL = /^pkg:npm\/[^?#]+(?:\?([^?#]+))?(?:#[^?#]*)?$/;

/** True for a purl that cannot be read too, because its package would pass as a local one otherwise. */
function mayBeFromRegistry(purl: string): boolean {
  const [match, qualifiers] = NPM_PURL.exec(purl) ?? [];
  if (match === undefined) return true;
  return [...new URLSearchParams(qualifiers)].some(
    ([key, value]) => key.toLowerCase() === "source" && value === "PUBLIC_REGISTRY",
  );
}

function toRelativePath(path: string, sourceRoot: string): string {
  const prefix = `${sourceRoot}/`;
  if (!path.startsWith(prefix)) throw new Error("the report names a file outside the scanned copy");
  return path.slice(prefix.length);
}

/**
 * npm marks a package that production can also install as "dev" and "optional", so only "dev" alone counts.
 * The tool can call a package of a pnpm-lock.yaml "dev" although production uses it too, so nothing there counts.
 */
function isDevelopmentOnly(lockfile: string, groups: readonly string[]): boolean {
  const isPnpm = fileNameOf(lockfile) === "pnpm-lock.yaml";
  return !isPnpm && groups.length === 1 && groups[0] === "dev";
}

function withoutRepeats(groups: readonly AliasGroup[]): AliasGroup[] {
  return [...new Map(groups.map((group) => [JSON.stringify([...group.ids].sort()), group])).values()];
}
