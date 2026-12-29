// Runs npm without the settings and tokens of the caller. Only node: modules here, because the publish job runs
// without an install.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface NpmResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** What the publish job adds: where the packages are, and the token for it. Every other caller has neither. */
export interface NpmLogin {
  npmrc: string;
  token: string;
}

export function npm(args: readonly string[], cwd: string, login?: NpmLogin): NpmResult {
  const config = mkdtempSync(join(tmpdir(), "yant-npm-"));
  try {
    // Two files, because npm refuses to read one file as both.
    const [user, global] = [join(config, "user"), join(config, "global")];
    writeFileSync(user, login?.npmrc ?? "");
    writeFileSync(global, "");
    // "bun run" sets npm_config_* for its scripts, and npm would take those for settings.
    const inherited = Object.entries(process.env).filter(([name]) => !/^(npm_|node_auth_token$)/i.test(name));
    const { status, stdout, stderr, error } = spawnSync(
      "npm",
      [...args, "--userconfig", user, "--globalconfig", global],
      {
        cwd,
        encoding: "utf8",
        env: { ...Object.fromEntries(inherited), ...(login && { NODE_AUTH_TOKEN: login.token }) },
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    if (error) throw error;
    return { status, stdout, stderr };
  } finally {
    rmSync(config, { recursive: true, force: true });
  }
}
