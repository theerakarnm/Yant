// Policy per spec section 9.4. Default until Q25: option 1 (open) on production, staging blocked.
export function buildRobots(deployEnv: string, siteUrl: string): string {
  if (deployEnv !== "production") return "User-agent: *\nDisallow: /\n";
  const sitemap = new URL("/sitemap-index.xml", siteUrl).toString();
  return `User-agent: *\nAllow: /\n\nSitemap: ${sitemap}\n`;
}
