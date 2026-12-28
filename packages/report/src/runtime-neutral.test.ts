import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoFile = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

test("AC-14: the package compiles without Bun and Node types, and a node import does not", () => {
  // The real path, because tsc prints paths relative to it.
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "yant-report-")));
  try {
    writeFileSync(
      join(folder, "probe.mts"),
      'import { readFileSync } from "node:fs";\nexport const read = readFileSync;\n',
    );
    const config = {
      extends: repoFile("tsconfig.neutral.json"),
      include: [],
      files: [repoFile("packages/report/src/index.ts"), "probe.mts"],
    };
    writeFileSync(join(folder, "tsconfig.json"), JSON.stringify(config));

    const { exitCode, stdout } = Bun.spawnSync(
      [process.execPath, repoFile("node_modules/typescript/bin/tsc"), "-p", folder, "--pretty", "false"],
      { cwd: folder },
    );

    const diagnostics = stdout
      .toString()
      .split("\n")
      .filter((line) => /error TS\d+:/.test(line));
    expect(exitCode).not.toBe(0);
    // One diagnostic in total, so the package itself has none.
    expect(diagnostics).toEqual([expect.stringMatching(/^probe\.mts\(1,\d+\): error TS\d+: .*'node:fs'/)]);
  } finally {
    rmSync(folder, { recursive: true });
  }
}, 30_000);
