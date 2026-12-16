import { defineConfig, devices } from '@playwright/test';

const BASE_URL = 'http://127.0.0.1:4321';
const viewport = { viewport: { width: 1440, height: 900 } };
const phone = { viewport: { width: 390, height: 844 } };

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.pw.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: { baseURL: BASE_URL, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop-cine', use: { ...devices['Desktop Chrome'], ...viewport } },
    { name: 'phone-lite', use: { ...devices['Desktop Chrome'], ...phone } },
    { name: 'desktop-reduced', use: { ...devices['Desktop Chrome'], ...viewport, reducedMotion: 'reduce' } },
    { name: 'phone-reduced', use: { ...devices['Desktop Chrome'], ...phone, reducedMotion: 'reduce' } },
    { name: 'no-js', use: { ...devices['Desktop Chrome'], ...viewport, javaScriptEnabled: false } },
  ],
  webServer: {
    command: 'DEPLOY_ENV=production SITE_URL=http://127.0.0.1:4321 bun run build && bun e2e/serve.ts',
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
