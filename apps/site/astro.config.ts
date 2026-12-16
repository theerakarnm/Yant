import cloudflare from '@astrojs/cloudflare';
import preact from '@astrojs/preact';
import { defineConfig, fontProviders } from 'astro/config';

const deployEnv = process.env.DEPLOY_ENV ?? 'development';
const siteUrl = process.env.SITE_URL ?? (deployEnv === 'production' ? undefined : 'http://localhost:4321');
if (!siteUrl) throw new Error('SITE_URL is required when DEPLOY_ENV=production');

export default defineConfig({
  site: siteUrl,
  output: 'static',
  adapter: cloudflare({ imageService: 'compile' }),
  integrations: [preact()],
  session: false,
  scopedStyleStrategy: 'where',
  build: { inlineStylesheets: 'never' },
  vite: { build: { assetsInlineLimit: 0 } },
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
