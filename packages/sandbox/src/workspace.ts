import { constants, mkdirSync } from "node:fs";
import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import type { Workspace } from "@yant/core";
import { InputError, RejectedInputError } from "./input-error.ts";
import { type IntakeLimits, resolveLimits } from "./limits.ts";
import { EXCLUDED_FILES, EXCLUDED_FOLDERS, type SkipReason, SourceCopy, type WriteFile } from "./source-copy.ts";
import { createTempFolder } from "./temp-folder.ts";

export interface PrepareOptions extends Partial<IntakeLimits> {
  /** A file to leave out, used for an output file that sits inside the scanned directory. */
  ignoreFile?: string;
}

/** What tests replace. */
export interface PreparePorts {
  writeFile: WriteFile;
}

export interface PreparedWorkspace extends Workspace {
  /** Temp folder that holds everything below. */
  root: string;
  /** Working directory for tools. It contains only the copy, in `sourceDir`. */
  toolDir: string;
  /** Must run when the audit ends. Until then a signal removes the folder too. */
  cleanUp(): void;
}

/** Copies a directory to a temp folder. The original is only read, and nothing in it is executed or followed. */
export async function prepareWorkspace(
  directory: string,
  options: PrepareOptions = {},
  ports: Partial<PreparePorts> = {},
): Promise<PreparedWorkspace> {
  const limits = resolveLimits(options);
  const input = await resolveDirectory(directory);
  const ignoreFile = options.ignoreFile === undefined ? undefined : await resolveOutput(options.ignoreFile);
  const { path: root, remove: cleanUp } = createTempFolder();
  try {
    const toolDir = join(root, "scan");
    // A fixed, neutral name: gitleaks skips folders called node_modules or env by itself.
    const sourceDir = "source";
    const sourceRoot = join(toolDir, sourceDir);
    const reportDir = join(root, "reports");
    mkdirSync(sourceRoot, { recursive: true });
    mkdirSync(reportDir);

    const copy = new SourceCopy(sourceRoot, limits, ports.writeFile);
    await copyDirectory(input, ignoreFile, limits, copy);
    return {
      root,
      toolDir,
      sourceDir,
      sourceRoot,
      reportDir,
      ...copy.finish(),
      readText: (path) => readFile(join(sourceRoot, path), "utf8"),
      cleanUp,
    };
  } catch (error) {
    cleanUp();
    throw error;
  }
}

async function resolveDirectory(directory: string): Promise<string> {
  try {
    const path = await realpath(directory);
    if ((await stat(path)).isDirectory()) return path;
  } catch {
    // Reported below together with "exists but is not a directory".
  }
  throw new InputError(`not a readable directory: ${directory}`);
}

/** The file itself may not exist yet, so only its folder is resolved. */
async function resolveOutput(file: string): Promise<string> {
  const path = resolve(file);
  const folder = await realpath(dirname(path)).catch(() => dirname(path));
  return join(folder, relative(dirname(path), path));
}

async function copyDirectory(
  root: string,
  ignoreFile: string | undefined,
  limits: IntakeLimits,
  copy: SourceCopy,
): Promise<void> {
  // The list is complete before the first copy, so a temp folder inside the input is never copied into itself.
  const files = await listFiles(root, limits.maxFiles, copy);
  // Sorted, because the order of a folder differs between file systems.
  for (const path of files.sort()) {
    const source = join(root, path);
    if (source === ignoreFile) continue;
    const content = await readRegularFile(source, limits.maxFileBytes);
    if (typeof content === "string") copy.skip(content, path);
    else copy.add(path, content);
  }
}

async function listFiles(root: string, maxFiles: number, copy: SourceCopy): Promise<string[]> {
  const files: string[] = [];
  const folders = [""];
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    let entries: Awaited<ReturnType<typeof readFolder>>;
    try {
      entries = await readFolder(join(root, folder));
    } catch {
      if (folder === "") throw new InputError("the directory cannot be read");
      copy.skip("unreadable"); // Nobody knows what the folder holds, so there is no file to name.
      continue;
    }
    for (const entry of entries) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        if (EXCLUDED_FOLDERS.has(entry.name)) copy.excludeFolder(entry.name);
        else folders.push(path);
      } else if (entry.isFile()) {
        if (!EXCLUDED_FILES.has(entry.name)) files.push(path);
      } else {
        copy.skip("link", path); // Also sockets and named pipes: reading a pipe would hang.
      }
    }
    if (files.length > maxFiles)
      throw new RejectedInputError("input_too_many_files", { name: "maxFiles", max: maxFiles });
  }
  return files;
}

const readFolder = (path: string) => readdir(path, { withFileTypes: true });

async function readRegularFile(path: string, maxBytes: number): Promise<Buffer | SkipReason> {
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    // The flags cover a file that is swapped for a link or a pipe after it was listed.
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await file.stat();
    if (!info.isFile()) return "link";
    if (info.size > maxBytes) return "too-large";
    return await file.readFile();
  } catch {
    return "unreadable";
  } finally {
    await file?.close();
  }
}
