import { lstat, mkdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { relativePathSchema } from "@yant/contracts";
import { InputError } from "@yant/sandbox";

export interface StorePaths {
  input: string;
  output: string;
}

/** Turns manifest keys into real paths. A key must stay inside the store, also when a folder on the way is a link. */
export async function resolveKeys(store: string, inputKey: string, outputKey: string): Promise<StorePaths> {
  const root = await realpath(store).catch(() => {
    throw new InputError(`the store directory does not exist: ${store}`);
  });
  const input = await realpath(join(root, checkKey("inputKey", inputKey))).catch(() => {
    throw new InputError("inputKey does not exist in the store");
  });
  if (!isInside(root, input)) throw new InputError("inputKey points outside the store");

  const wanted = join(root, checkKey("outputKey", outputKey));
  const folder = await realExistingFolder(dirname(wanted));
  if (!isInside(root, folder.real) && folder.real !== root) throw new InputError("outputKey points outside the store");
  const output = join(folder.real, relative(folder.path, wanted));
  // Undefined when there is no file yet, which is the normal case. A link is not followed, because it gets replaced.
  const existing = await lstat(output).catch(() => undefined);
  const source = await lstat(input);
  // The names of one file can differ in case, and the result would then replace the input.
  const isInput = existing?.dev === source.dev && existing.ino === source.ino;
  if (output === root || isInput || isInside(input, output)) {
    throw new InputError("outputKey must be a file outside the input");
  }
  if (existing?.isDirectory()) throw new InputError("outputKey is a directory");
  return { input, output };
}

/** A reader never sees half a document: the file appears under its final name when it is complete. */
export async function writeOutput(output: string, text: string): Promise<void> {
  await mkdir(dirname(output), { recursive: true });
  const partial = `${output}.${process.pid}.partial`;
  try {
    await writeFile(partial, text, { flag: "wx" });
    await rename(partial, output);
  } finally {
    await rm(partial, { force: true });
  }
}

function checkKey(name: string, key: string): string {
  if (!relativePathSchema.safeParse(key).success || key.includes("\0")) {
    throw new InputError(`${name} must be a relative path without ".."`);
  }
  return key;
}

const isInside = (folder: string, path: string) => path.startsWith(folder + sep);

/** The output folder may not exist yet, so this resolves the closest parent that does. */
async function realExistingFolder(path: string): Promise<{ path: string; real: string }> {
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined) return realExistingFolder(dirname(path));
  const real = await realpath(path).catch(() => {
    throw new InputError("outputKey goes through a broken link");
  });
  return { path, real };
}
