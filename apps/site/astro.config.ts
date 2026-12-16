import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import cloudflare from '@astrojs/cloudflare';
import preact from '@astrojs/preact';
import sitemap from '@astrojs/sitemap';
import { defineConfig, fontProviders } from 'astro/config';

const deployEnv = process.env.DEPLOY_ENV ?? 'development';
const siteUrl = process.env.SITE_URL ?? (deployEnv === 'production' ? undefined : 'http://localhost:4321');
if (!siteUrl) throw new Error('SITE_URL is required when DEPLOY_ENV=production');

// The head mode script is is:inline, so Astro does not hash it automatically (astro issue #18915).
const modeSwitch = readFileSync(new URL('./src/scripts/mode-switch.js', import.meta.url), 'utf8');
const modeSwitchHash = `sha256-${createHash('sha256').update(modeSwitch).digest('base64')}` as `sha256-${string}`;

export default defineConfig({
  site: siteUrl,
  output: 'static',
  adapter: cloudflare({ imageService: 'compile' }),
  integrations: [preact(), sitemap()],
  session: false,
  scopedStyleStrategy: 'where',
  build: { inlineStylesheets: 'never' },
  markdown: { syntaxHighlight: false },
  vite: { build: { assetsInlineLimit: 0 }, define: { __DEPLOY_ENV__: JSON.stringify(deployEnv) } },
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        "img-src 'self'",
        "font-src 'self'",
        "connect-src 'self'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
        "frame-src 'none'",
        "manifest-src 'self'",
      ],
      scriptDirective: { hashes: [modeSwitchHash] },
    },
  },
  fonts: [
    {
      provider: fontProviders.fontsource(),
      name: 'IBM Plex Sans Thai',
      cssVariable: '--astro-font-sans',
      weights: [400, 500, 600, 700],
      styles: ['normal'],
      subsets: ['thai', 'latin'],
      fallbacks: ['system-ui', 'sans-serif'],
    },
    {
      provider: fontProviders.fontsource(),
      name: 'JetBrains Mono',
      cssVariable: '--astro-font-mono',
      weights: [400, 500, 700],
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: ['ui-monospace', 'monospace'],
    },
  ],
});
