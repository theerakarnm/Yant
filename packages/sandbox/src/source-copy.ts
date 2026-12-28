import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { InputError, RejectedInputError } from "./input-error.ts";
import { describeSize, type IntakeLimits } from "./limits.ts";

/** Left out without a note, because no code of the project is in them. */
const SILENT_FOLDERS = new Set([".git", "__MACOSX"]);
export const EXCLUDED_FOLDERS: ReadonlySet<string> = new Set([...SILENT_FOLDERS, "node_modules", ".next", "dist"]);
/** In a git worktree or submodule .git is a file. */
export const EXCLUDED_FILES: ReadonlySet<string> = new Set([".git", ".DS_Store"]);
const BINARY_EXTENSIONS = new Set(
  (
    ".png .jpg .jpeg .gif .webp .avif .ico .bmp .tiff .psd .woff .woff2 .ttf .otf .eot .mp3 .mp4 .mov .avi .webm .wav " +
    ".ogg .flac .pdf .zip .gz .tgz .tar .bz2 .xz .7z .rar .jar .wasm .exe .dll .so .dylib .o .a .class .pyc .node"
  ).split(" "),
);

/** A NUL byte this close to the start makes a file with a binary extension a binary file. */
export const BINARY_PROBE_BYTES = 8000;

export type SkipReason = "binary" | "too-large" | "link" | "unreadable";
/** In the order of the coverage note. */
const SKIP_REASONS: readonly SkipReason[] = ["binary", "too-large", "link", "unreadable"];

/** Creates a file that must not exist yet. Tests replace it to see every path that is written. */
export type WriteFile = (path: string, content: Buffer) => void;
export const writeNewFile: WriteFile = (path, content) => writeFileSync(path, content, { mode: 0o600, flag: "wx" });

export interface CopiedSource {
  contentHash: string;
  files: readonly string[];
  omittedFiles: readonly string[];
  totalBytes: number;
  coverageNote?: string;
}

/**
 * Collects the files of one input in a new folder, with the same rules and the same result for every kind of input.
 * Everything here is synchronous, so no write can still be on its way when a signal removes the folder.
 */
export class SourceCopy {
  readonly #folder: string;
  readonly #input: "directory" | "zip";
  readonly #limits: IntakeLimits;
  readonly #writeFile: WriteFile;
  readonly #createdFolders = new Set(["."]);
  readonly #skipped = new Map<SkipReason, number>();
  readonly #excluded = new Set<string>();
  readonly #omittedFiles: string[] = [];
  readonly #hashes: [path: string, sha256: string][] = [];
  #totalBytes = 0;

  constructor(folder: string, input: "directory" | "zip", limits: IntakeLimits, writeFile: WriteFile = writeNewFile) {
    this.#folder = folder;
    this.#input = input;
    this.#limits = limits;
    this.#writeFile = writeFile;
  }

  /** Counts something that is left out. An unreadable folder has no file to name. */
  skip(reason: SkipReason, file?: string): void {
    this.#skipped.set(reason, (this.#skipped.get(reason) ?? 0) + 1);
    if (file !== undefined) this.#omittedFiles.push(file);
  }

  excludeFolder(name: string): void {
    this.#excluded.add(name);
  }

  /** Keeps no reference to `content`, so the caller may reuse its memory. */
  add(path: string, content: Buffer): void {
    if (isBinary(path, content)) {
      this.skip("binary", path);
      return;
    }
    this.#totalBytes += content.length;
    if (this.#totalBytes > this.#limits.maxTotalBytes) {
      throw new RejectedInputError("input_too_large", { name: "maxTotalBytes", max: this.#limits.maxTotalBytes });
    }
    try {
      this.#createFolder(dirname(path));
      this.#writeFile(join(this.#folder, path), content);
    } catch (error) {
      throw this.#describeWriteError(error);
    }
    this.#hashes.push([path, createHash("sha256").update(content).digest("hex")]);
  }

  finish(): CopiedSource {
    if (this.#hashes.length === 0) throw new RejectedInputError("input_no_files");
    const coverageNote = this.#describeGaps();
    return {
      contentHash: hashContent(this.#hashes),
      files: this.#hashes.map(([path]) => path).sort(),
      omittedFiles: this.#omittedFiles.sort(),
      totalBytes: this.#totalBytes,
      ...(coverageNote === undefined ? {} : { coverageNote }),
    };
  }

  /** Not recursive: a folder that exists under another spelling has to be an error, or two files become one. */
  #createFolder(path: string): void {
    if (this.#createdFolders.has(path)) return;
    this.#createFolder(dirname(path));
    mkdirSync(join(this.#folder, path), { mode: 0o700 });
    this.#createdFolders.add(path);
  }

  /** The original error names a file of the input, so only its code goes on. */
  #describeWriteError(error: unknown): Error {
    const code = error instanceof Error && "code" in error ? String(error.code) : "unknown error";
    if (code === "EEXIST") {
      return this.#input === "zip"
        ? new RejectedInputError("zip_case_collision")
        : new InputError("the directory has names that this machine cannot keep apart");
    }
    if (code === "ENAMETOOLONG" && this.#input === "zip") {
      return new RejectedInputError("zip_path_too_long", { name: "maxPathBytes", max: this.#limits.maxPathBytes });
    }
    return new Error(`cannot write to the temp folder (${code})`);
  }

  #describeGaps(): string | undefined {
    const labels: Record<SkipReason, string> = {
      binary: "binary",
      "too-large": `over ${describeSize(this.#limits.maxFileBytes)}`,
      link: "links or special files",
      unreadable: "unreadable",
    };
    const parts = SKIP_REASONS.filter((reason) => this.#skipped.has(reason)).map(
      (reason) => `${this.#skipped.get(reason)} ${labels[reason]}`,
    );
    const folders = [...this.#excluded].filter((name) => !SILENT_FOLDERS.has(name)).sort();
    if (folders.length > 0) parts.push(`folders named ${folders.join(", ")}`);
    return parts.length === 0 ? undefined : `Not scanned: ${parts.join("; ")}.`;
  }
}

/**
 * Needs both a binary extension and a NUL byte. A NUL byte alone would let one odd comment hide a source file,
 * and an extension alone would hide any text file that is renamed to .png.
 */
export function isBinary(path: string, content: Buffer): boolean {
  return BINARY_EXTENSIONS.has(extname(path).toLowerCase()) && content.subarray(0, BINARY_PROBE_BYTES).includes(0);
}

/** Same files, same hash: names are NFC because macOS and Linux may store them differently, and sorting ignores locale. */
function hashContent(files: readonly [path: string, sha256: string][]): string {
  const lines = files.map(([path, sha256]) => `${path.normalize("NFC")}\0${sha256}\0`).sort();
  return createHash("sha256").update(lines.join("")).digest("hex");
}
