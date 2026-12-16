// Release gate (spec steps 26, 12, 13.5). Fails a production deploy while placeholders,
// null copy keys, a simulated upload marker, a missing SITE_URL or a secret-like token remain.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { copy } from "../src/content/copy";

export interface ReleaseCheckOptions {
  siteDir?: string;
  distDir?: string;
  deployEnv?: string;
  siteUrl?: string | undefined;
  copyObject?: unknown;
  siteMode?: string;
  appUrl?: string | undefined;
}

export interface ReleaseResult {
  issues: string[];
  ok: boolean;
}

const PLACEHOLDERS = [/\[63%\]/, /\[SOURCE FOR 63%\]/, /\[YOUR-EMAIL\]/, /\[ของผู้ใช้/];
const SECRET_PATTERNS = [
  /sk_(?:live|test)_[A-Za-z0-9]{16,}/,
  /ghp_[A-Za-z0-9]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/,
  /(?:CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID|ANTHROPIC_API_KEY|OPENAI_API_KEY)\s*=\s*\S+/,
];
const SIMULATED_MARKER = "YANT_SIMULATED_CLIENT";

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === "wrangler.json" || name.endsWith(".map")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walkFiles(p));
    else out.push(p);
  }
  return out;
}

function nullKeys(obj: unknown, prefix = ""): string[] {
  if (obj === null) return [prefix];
  if (Array.isArray(obj)) return obj.flatMap((v, i) => nullKeys(v, `${prefix}[${i}]`));
  if (obj && typeof obj === "object") {
    return Object.entries(obj).flatMap(([k, v]) => nullKeys(v, prefix ? `${prefix}.${k}` : k));
  }
  return [];
}

export function runReleaseCheck(options: ReleaseCheckOptions = {}): ReleaseResult {
  const siteDir = options.siteDir ?? resolve(import.meta.dir, "..");
  const distDir = options.distDir ?? join(siteDir, "dist", "client");
  const deployEnv = options.deployEnv ?? process.env.DEPLOY_ENV ?? "development";
  const siteUrl = "siteUrl" in options ? options.siteUrl : process.env.SITE_URL;
  const copyObject = options.copyObject ?? copy;
  const issues: string[] = [];

  if (deployEnv === "production" && !siteUrl) issues.push("SITE_URL is required for a production build");

  const siteMode = options.siteMode ?? process.env.PUBLIC_SITE_MODE ?? "smoke";
  if (siteMode !== "live" && siteMode !== "smoke")
    issues.push(`PUBLIC_SITE_MODE must be live or smoke (got ${siteMode})`);
  const appUrl = options.appUrl ?? process.env.PUBLIC_APP_URL;
  if (siteMode === "live" && !appUrl) issues.push("PUBLIC_APP_URL is required when PUBLIC_SITE_MODE=live");
  if (siteMode === "live" && appUrl) {
    try {
      const parsed = new URL(appUrl);
      if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
        issues.push("PUBLIC_APP_URL must use https");
      }
    } catch {
      issues.push("PUBLIC_APP_URL must be a valid URL");
    }
  }

  for (const key of nullKeys(copyObject)) issues.push(`null copy key: ${key} (OPEN in site-spec.md section 17)`);

  if (existsSync(distDir)) {
    for (const file of walkFiles(distDir)) {
      if (!/\.(html|js|css|txt|json|xml)$/.test(file)) continue;
      const text = readFileSync(file, "utf8");
      const rel = file.slice(distDir.length + 1);
      for (const re of PLACEHOLDERS) {
        const m = text.match(re);
        if (m) issues.push(`placeholder ${m[0]} in ${rel}`);
      }
      if (deployEnv === "production" && text.includes(SIMULATED_MARKER)) {
        issues.push(`simulated upload client reachable in production build (${rel})`);
      }
      if (deployEnv === "production" && /uploadMode(?:&quot;|")\s*:\s*\[0,\s*(?:&quot;|")simulated/.test(text)) {
        issues.push(`uploadMode "simulated" baked into production bundle (${rel})`);
      }
      for (const re of SECRET_PATTERNS) {
        const m = text.match(re);
        if (m) issues.push(`secret-like token in ${rel}: ${m[0].slice(0, 12)}...`);
      }
    }
  } else if (deployEnv === "production") {
    issues.push(`dist directory missing: ${distDir} (run the build first)`);
  }

  return { issues: [...new Set(issues)], ok: issues.length === 0 };
}

if (import.meta.main) {
  const result = runReleaseCheck();
  if (!result.ok) {
    console.error("release-check FAILED:");
    for (const issue of result.issues) console.error(`  - ${issue}`);
    process.exit(1);
  }
  console.log("release-check ok");
}
