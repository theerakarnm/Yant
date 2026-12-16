import cloudflare from '@astrojs/cloudflare';
import preact from '@astrojs/preact';
import { defineConfig } from 'astro/config';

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
});
