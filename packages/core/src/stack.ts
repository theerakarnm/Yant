import type { StackProfile } from "@yant/contracts";
import type { Workspace } from "./ports.ts";

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Reads package.json files as data. JavaScript, TypeScript, Next.js and Docker are the only things detected so far. */
export async function detectStack(workspace: Pick<Workspace, "files" | "readText">): Promise<StackProfile> {
  const manifests = workspace.files.filter((path) => baseName(path) === "package.json");
  const dependencies = new Set<string>();
  for (const path of manifests) {
    for (const name of dependencyNames(await workspace.readText(path))) dependencies.add(name);
  }
  const languages = manifests.length > 0 ? ["javascript"] : [];
  if (dependencies.has("typescript")) languages.push("typescript");
  return {
    languages,
    frameworks: dependencies.has("next") ? ["nextjs"] : [],
    databases: [],
    authProviders: [],
    deployTargets: [],
    hasDocker: workspace.files.some((path) => /^Dockerfile(\..+)?$/.test(baseName(path))),
  };
}

function dependencyNames(manifestText: string): string[] {
  let manifest: unknown;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    return []; // A broken manifest is the scanned repo's problem and must not stop the audit.
  }
  if (!isRecord(manifest)) return [];
  return [manifest.dependencies, manifest.devDependencies].flatMap((group) =>
    isRecord(group) ? Object.keys(group) : [],
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
