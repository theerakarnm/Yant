import type { Workspace } from "./ports.ts";
import type { Ecosystem, ScannerAdapter } from "./scanner.ts";

/** A manifest or lockfile of the scanned repo. It is found by name, so the file itself can be missing from the copy. */
export interface DependencyFile {
  path: string;
  ecosystem: Ecosystem;
  kind: "manifest" | "lockfile";
  /**
   * Whether the manifest lists any dependency. Only npm manifests have it, because core reads no others. It is also
   * true for one that is broken or missing from the copy: a needless warning is better than a gap nobody sees.
   */
  declares?: boolean;
  /** True for an npm manifest whose lockfile also covers the packages in the folders below it. */
  workspaceRoot: boolean;
}

/** What core takes from one package.json. */
export interface NpmManifest {
  /** Names from `dependencies` and `devDependencies`. */
  names: string[];
  declares: boolean;
  hasWorkspaces: boolean;
}

/** Every package.json of the copy by path. A broken one has no content. */
export type NpmManifests = ReadonlyMap<string, NpmManifest | undefined>;

const NPM_MANIFEST = "package.json";
const PNPM_WORKSPACE = "pnpm-workspace.yaml";

// A Map and not an object, because a scanned file can be called "constructor".
const KNOWN_FILES = new Map<string, Pick<DependencyFile, "ecosystem" | "kind">>([
  [NPM_MANIFEST, { ecosystem: "npm", kind: "manifest" }],
  ["package-lock.json", { ecosystem: "npm", kind: "lockfile" }],
  ["npm-shrinkwrap.json", { ecosystem: "npm", kind: "lockfile" }],
  ["pnpm-lock.yaml", { ecosystem: "npm", kind: "lockfile" }],
  ["yarn.lock", { ecosystem: "npm", kind: "lockfile" }],
  ["bun.lock", { ecosystem: "npm", kind: "lockfile" }],
  ["bun.lockb", { ecosystem: "npm", kind: "lockfile" }],
  ["pyproject.toml", { ecosystem: "python", kind: "manifest" }],
  ["setup.py", { ecosystem: "python", kind: "manifest" }],
  ["Pipfile", { ecosystem: "python", kind: "manifest" }],
  ["Pipfile.lock", { ecosystem: "python", kind: "lockfile" }],
  ["poetry.lock", { ecosystem: "python", kind: "lockfile" }],
  ["uv.lock", { ecosystem: "python", kind: "lockfile" }],
  ["go.mod", { ecosystem: "go", kind: "manifest" }],
  ["composer.json", { ecosystem: "php", kind: "manifest" }],
  ["composer.lock", { ecosystem: "php", kind: "lockfile" }],
  ["Gemfile", { ecosystem: "ruby", kind: "manifest" }],
  ["Gemfile.lock", { ecosystem: "ruby", kind: "lockfile" }],
  ["Cargo.toml", { ecosystem: "rust", kind: "manifest" }],
  ["Cargo.lock", { ecosystem: "rust", kind: "lockfile" }],
  ["pom.xml", { ecosystem: "java", kind: "manifest" }],
  ["build.gradle", { ecosystem: "java", kind: "manifest" }],
  ["build.gradle.kts", { ecosystem: "java", kind: "manifest" }],
]);

/** Python has no fixed name here: "requirements*.txt" and any "requirements/*.txt" are both common. */
const PYTHON_REQUIREMENTS = /(?:^|\/)requirements(?:\/[^/]*|[^/]*)\.txt$/;

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** With the final slash, and empty for the scanned root. */
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

function identify(path: string) {
  const isRequirements = PYTHON_REQUIREMENTS.test(path);
  return isRequirements ? ({ ecosystem: "python", kind: "manifest" } as const) : KNOWN_FILES.get(baseName(path));
}

/** Reads every package.json as data. A broken one is the scanned repo's problem and must not stop the audit. */
export async function readNpmManifests(workspace: Pick<Workspace, "files" | "readText">): Promise<NpmManifests> {
  const manifests = new Map<string, NpmManifest | undefined>();
  for (const path of workspace.files.filter((file) => baseName(file) === NPM_MANIFEST)) {
    let content: unknown;
    try {
      content = JSON.parse(await workspace.readText(path));
    } catch {
      content = undefined;
    }
    manifests.set(path, isRecord(content) ? parseNpmManifest(content) : undefined);
  }
  return manifests;
}

function parseNpmManifest(content: Record<string, unknown>): NpmManifest {
  const { dependencies, devDependencies, optionalDependencies, peerDependencies, workspaces } = content;
  const patterns = isRecord(workspaces) ? workspaces.packages : workspaces;
  return {
    names: [dependencies, devDependencies].flatMap((group) => (isRecord(group) ? Object.keys(group) : [])),
    declares: [dependencies, devDependencies, optionalDependencies, peerDependencies].some(
      (group) => group !== undefined && !(isRecord(group) && Object.keys(group).length === 0),
    ),
    hasWorkspaces: Array.isArray(patterns) && patterns.some((pattern) => typeof pattern === "string"),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Lists the dependency files of the repo, including those that were left out of the copy. */
export function listDependencyFiles(
  { files, omittedFiles }: Pick<Workspace, "files" | "omittedFiles">,
  manifests: NpmManifests,
): DependencyFile[] {
  const paths = [...files, ...omittedFiles];
  const pnpmRoots = new Set(paths.filter((path) => baseName(path) === PNPM_WORKSPACE).map(folderOf));
  return paths.flatMap((path): DependencyFile[] => {
    const known = identify(path);
    if (known === undefined) return [];
    if (baseName(path) !== NPM_MANIFEST) return [{ path, ...known, workspaceRoot: false }];
    const manifest = manifests.get(path);
    const workspaceRoot = manifest?.hasWorkspaces === true || pnpmRoots.has(folderOf(path));
    return [{ path, ...known, declares: manifest?.declares ?? true, workspaceRoot }];
  });
}

/** Ecosystems the repo has dependencies in, but no scanner knows. Sorted, so the result is the same on every machine. */
export function findUncheckedEcosystems(
  files: readonly DependencyFile[],
  adapters: readonly Pick<ScannerAdapter, "ecosystems">[],
): Ecosystem[] {
  const checked = new Set(adapters.flatMap((adapter) => adapter.ecosystems));
  const manifestFolders = new Set(
    files.filter((file) => baseName(file.path) === NPM_MANIFEST).map((file) => folderOf(file.path)),
  );
  const hasDependencies = ({ path, ecosystem, kind, declares }: DependencyFile) => {
    // A manifest of another language is not read, so its name has to be enough.
    if (ecosystem !== "npm") return true;
    // The manifest beside a lockfile knows better: a project that dropped its last dependency can keep an old lockfile.
    return kind === "manifest" ? declares === true : !manifestFolders.has(folderOf(path));
  };
  const found = new Set(files.filter(hasDependencies).map((file) => file.ecosystem));
  return [...found].filter((ecosystem) => !checked.has(ecosystem)).sort();
}
