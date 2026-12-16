import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export const siteDir = resolve(import.meta.dir, "..");
export const repoDir = resolve(siteDir, "..", "..");
export const refDir = join(repoDir, "yant-landing");
export const distClient = join(siteDir, "dist", "client");

export const TEST_SITE_URL = "https://yant.example";

export function readRef(name = "index.html"): string {
  return readFileSync(join(refDir, name), "utf8");
}

export function walk(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((e) => name.endsWith(e))) out.push(p);
  }
  return out;
}

export function readBuiltIndex(): string {
  const p = join(distClient, "index.html");
  if (!existsSync(p)) throw new Error("dist/client/index.html missing; run the build first");
  return readFileSync(p, "utf8");
}

let buildPromise: Promise<void> | null = null;

/** Build the site once for tests if dist is missing or older than src. */
export async function ensureBuilt(): Promise<void> {
  if (buildPromise) return buildPromise;
  buildPromise = (async () => {
    const marker = join(distClient, "index.html");
    const newestSource = (): number => {
      let newest = 0;
      for (const f of [
        ...walk(join(siteDir, "src"), [".astro", ".ts", ".tsx", ".css", ".js", ".json"]),
        join(siteDir, "astro.config.ts"),
        join(refDir, "index.html"),
        join(refDir, "tokens.json"),
      ]) {
        try {
          newest = Math.max(newest, statSync(f).mtimeMs);
        } catch {}
      }
      return newest;
    };
    const builtForTestSite = existsSync(marker) && readFileSync(marker, "utf8").includes(`${TEST_SITE_URL}/`);
    if (existsSync(marker) && builtForTestSite && statSync(marker).mtimeMs >= newestSource()) return;
    const proc = Bun.spawnSync([join(siteDir, "node_modules", ".bin", "astro"), "build"], {
      cwd: siteDir,
      env: { ...process.env, DEPLOY_ENV: "production", SITE_URL: TEST_SITE_URL },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(`astro build failed:\n${proc.stdout.toString()}\n${proc.stderr.toString()}`);
    }
  })();
  return buildPromise;
}
