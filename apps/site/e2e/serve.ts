// Foreground static server for Playwright (dist/client). Keeps the webServer process alive.
import { existsSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..', 'dist', 'client');
const port = Number(process.env.PORT ?? 4321);

Bun.serve({
  port,
  hostname: '127.0.0.1',
  async fetch(req) {
    const url = new URL(req.url);
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (path.endsWith('/')) path += 'index.html';
    const filePath = join(root, path);
    if (filePath.startsWith(root) && existsSync(filePath) && !filePath.endsWith('wrangler.json')) {
      return new Response(Bun.file(filePath));
    }
    const notFound = join(root, '404.html');
    return new Response(existsSync(notFound) ? Bun.file(notFound) : 'Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  },
});

console.log(`static server on http://127.0.0.1:${port}`);
