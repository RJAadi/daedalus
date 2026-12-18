/**
 * The draw.io embed spike's static server: /host.html (the embedding page)
 * and /drawio/ (the pinned draw.io web app from server/vendor/). Nothing else.
 *
 * Usage: node e2e/drawio-spike/server.mjs [port]
 * With no port it takes a free one. It prints "listening <origin>" once ready.
 */

import { createReadStream, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const appRoot = resolve(here, '../..');
const { version } = JSON.parse(readFileSync(join(appRoot, 'scripts', 'drawio.json'), 'utf8'));
const drawioRoot = join(appRoot, 'server', 'vendor', 'drawio', version);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

/** Maps a request path to a file, or null when it is outside the two roots. */
function fileFor(pathname) {
  if (pathname === '/host.html') return join(here, 'host.html');
  if (!pathname.startsWith('/drawio/')) return null;
  const rest = pathname.slice('/drawio/'.length) || 'index.html';
  const file = resolve(drawioRoot, rest);
  return file.startsWith(drawioRoot + sep) ? file : null;
}

function notFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found\n');
}

const server = createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://spike').pathname);
  } catch {
    notFound(res);
    return;
  }
  const file = fileFor(pathname);
  const info = file && (await stat(file).catch(() => null));
  if (!file || !info?.isFile()) {
    notFound(res);
    return;
  }
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    // As the app will serve /drawio/: only its own origin may frame it
    'Content-Security-Policy': "frame-ancestors 'self'",
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
});

server.listen(Number(process.argv[2] ?? 0), '127.0.0.1', () => {
  const { port } = server.address();
  console.log(`listening http://127.0.0.1:${port}`);
});
