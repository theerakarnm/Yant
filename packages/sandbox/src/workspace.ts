import { createHash } from "node:crypto";
import { constants, mkdirSync, writeFileSync } from "node:fs";
import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, extname, join, relative, resolve } from "node:path";
import type { Workspace } from "@yant/core";
import { InputError } from "./input-error.ts";
import { describeSize } from "./limits.ts";
import { createTempFolder } from "./temp-folder.ts";

const MB = 1024 * 1024;
export const DEFAULT_MAX_FILE_BYTES = 5 * MB;
/** Limits for the whole copy, so scanning a home folder by mistake cannot fill the disk. */
const MAX_TOTAL_BYTES = 500 * MB;
const MAX_FILES = 100_000;

/** Left out without a note, because no code of the project is in them. */
const SILENT_FOLDERS = new Set([".git", "__MACOSX"]);
const EXCLUDED_FOLDERS = new Set([...SILENT_FOLDERS, "node_modules", ".next", "dist"]);
/** In a git worktree or submodule .git is a file. */
const EXCLUDED_FILES = new Set([".git", ".DS_Store"]);
const BINARY_EXTENSIONS = new Set(
  (
    ".png .jpg .jpeg .gif .webp .avif .ico .bmp .tiff .psd .woff .woff2 .ttf .otf .eot .mp3 .mp4 .mov .avi .webm .wav " +
    ".ogg .flac .pdf .zip .gz .tgz .tar .bz2 .xz .7z .rar .jar .wasm .exe .dll .so .dylib .o .a .class .pyc .node"
  ).split(" "),
);

export interface PrepareOptions {
  maxFileBytes?: number;
  /** A file to leave out, used for an output file that sits inside the scanned directory. */
  ignoreFile?: string;
}

export interface PreparedWorkspace extends Workspace {
  /** Temp folder that holds everything below. */
  root: string;
  /** Working directory for tools. It contains only the copy, in `sourceDir`. */
  toolDir: string;
  /** Must run when the audit ends. Until then a signal removes the folder too. */
  cleanUp(): void;
}

type SkipReason = "binary" | "too-large" | "link" | "unreadable";
type Skip = (reason: SkipReason, file?: string) => void;

/** Copies a directory to a temp folder. The original is only read, and nothing in it is executed or followed. */
export async function prepareWorkspace(directory: string, options: PrepareOptions = {}): Promise<PreparedWorkspace> {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const input = await resolveDirectory(directory);
  const ignoreFile = options.ignoreFile === undefined ? undefined : await resolveOutput(options.ignoreFile);
  const { path: root, remove: cleanUp } = createTempFolder();
  try {
    const toolDir = join(root, "scan");
    // A fixed, neutral name: gitleaks skips folders called node_modules or env by itself.
    const sourceDir = "source";
    const copyDir = join(toolDir, sourceDir);
    const reportDir = join(root, "reports");
    mkdirSync(copyDir, { recursive: true });
    mkdirSync(reportDir);

    const skipped = new Map<SkipReason, number>();
    const omittedFiles: string[] = [];
    const skip: Skip = (reason, file) => {
      skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
      if (file !== undefined) omittedFiles.push(file);
    };
    const excluded = new Set<string>();
    const hashes: [path: string, sha256: string][] = [];
    let totalBytes = 0;

    // The list is complete before the first copy, so a temp folder inside the input is never copied into itself.
    // Sorted, because the order of a folder differs between file systems.
    for (const path of (await listFiles(input, skip, excluded)).sort()) {
      const source = join(input, path);
      if (source === ignoreFile) continue;
      const content = await readRegularFile(source, maxFileBytes);
      if (typeof content === "string") {
        skip(content, path);
        continue;
      }
      if (isBinary(path, content)) {
        skip("binary", path);
        continue;
      }
      totalBytes += content.length;
      if (totalBytes > MAX_TOTAL_BYTES)
        throw new InputError(`the directory holds more than ${MAX_TOTAL_BYTES / MB} MB`);
      // Synchronous, so no write can still be on its way when a signal removes the folder.
      mkdirSync(dirname(join(copyDir, path)), { recursive: true });
      writeFileSync(join(copyDir, path), content, { mode: 0o600 });
      hashes.push([path, createHash("sha256").update(content).digest("hex")]);
    }
    if (hashes.length === 0) throw new InputError("the directory has no files to scan");

    const coverageNote = describeGaps(skipped, excluded, maxFileBytes);
    return {
      root,
      toolDir,
      sourceDir,
      sourceRoot: copyDir,
      reportDir,
      contentHash: hashContent(hashes),
      files: hashes.map(([path]) => path),
      omittedFiles: omittedFiles.sort(),
      totalBytes,
      ...(coverageNote === undefined ? {} : { coverageNote }),
      readText: (path) => readFile(join(copyDir, path), "utf8"),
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

async function listFiles(root: string, skip: Skip, excluded: Set<string>): Promise<string[]> {
  const files: string[] = [];
  const folders = [""];
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    let entries: Awaited<ReturnType<typeof readFolder>>;
    try {
      entries = await readFolder(join(root, folder));
    } catch {
      if (folder === "") throw new InputError("the directory cannot be read");
      skip("unreadable"); // Nobody knows what the folder holds, so there is no file to name.
      continue;
    }
    for (const entry of entries) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        if (EXCLUDED_FOLDERS.has(entry.name)) excluded.add(entry.name);
        else folders.push(path);
      } else if (entry.isFile()) {
        if (!EXCLUDED_FILES.has(entry.name)) files.push(path);
      } else {
        skip("link", path); // Also sockets and named pipes: reading a pipe would hang.
      }
    }
    if (files.length > MAX_FILES) throw new InputError(`the directory holds more than ${MAX_FILES} files`);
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

/**
 * Needs both a binary extension and a NUL byte. A NUL byte alone would let one odd comment hide a source file,
 * and an extension alone would hide any text file that is renamed to .png.
 */
function isBinary(path: string, content: Buffer): boolean {
  return BINARY_EXTENSIONS.has(extname(path).toLowerCase()) && content.subarray(0, 8000).includes(0);
}

/** Same files, same hash: names are NFC because macOS and Linux may store them differently, and sorting ignores locale. */
function hashContent(files: readonly [path: string, sha256: string][]): string {
  const lines = files.map(([path, sha256]) => `${path.normalize("NFC")}\0${sha256}\0`).sort();
  return createHash("sha256").update(lines.join("")).digest("hex");
}

function describeGaps(skipped: Map<SkipReason, number>, excluded: Set<string>, maxFileBytes: number) {
  const labels: [SkipReason, string][] = [
    ["binary", "binary"],
    ["too-large", `over ${describeSize(maxFileBytes)}`],
    ["link", "links or special files"],
    ["unreadable", "unreadable"],
  ];
  const parts = labels
    .filter(([reason]) => skipped.has(reason))
    .map(([reason, label]) => `${skipped.get(reason)} ${label}`);
  const folders = [...excluded].filter((name) => !SILENT_FOLDERS.has(name)).sort();
  if (folders.length > 0) parts.push(`folders named ${folders.join(", ")}`);
  return parts.length === 0 ? undefined : `Not scanned: ${parts.join("; ")}.`;
}
