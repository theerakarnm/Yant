export type SiteMode = "smoke" | "live";

export interface SiteModeEnv {
  PUBLIC_SITE_MODE?: string;
  PUBLIC_APP_URL?: string;
}

export type ResolvedSiteMode = { mode: "smoke" } | { mode: "live"; appUrl: string };

export function resolveSiteMode(env: SiteModeEnv): ResolvedSiteMode {
  const requested = (env.PUBLIC_SITE_MODE ?? "smoke").trim();
  if (requested !== "smoke" && requested !== "live") {
    throw new Error(`PUBLIC_SITE_MODE must be live or smoke (got ${requested})`);
  }
  if (requested === "smoke") return { mode: "smoke" };

  const appUrl = (env.PUBLIC_APP_URL ?? "").trim();
  if (!appUrl) throw new Error("PUBLIC_APP_URL is required when PUBLIC_SITE_MODE=live");
  let parsed: URL;
  try {
    parsed = new URL(appUrl);
  } catch {
    throw new Error("PUBLIC_APP_URL must be a valid URL");
  }
  const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && local)) {
    throw new Error("PUBLIC_APP_URL must use https");
  }
  return { mode: "live", appUrl: parsed.toString() };
}
