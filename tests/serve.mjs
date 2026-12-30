// 시험용 정적 서버. 127.0.0.1에만 연다.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SITE = process.env.SITE_DIR ? path.resolve(process.env.SITE_DIR) : ROOT;
export const SITE_FILES = ['index.html', 'village.css', 'walk.js', 'stroll.js', 'village.js', 'icon.svg'];

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };

export async function serve(port = 0) {
  const server = http.createServer(async (req, res) => {
    const name = new URL(req.url, 'http://127.0.0.1').pathname.slice(1) || 'index.html';
    if (!SITE_FILES.includes(name)) { res.writeHead(404).end(); return; }
    try {
      const body = await readFile(path.join(SITE, name));
      res.writeHead(200, { 'content-type': TYPES[path.extname(name)], 'cache-control': 'no-store' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => { server.closeAllConnections(); return new Promise((ok) => server.close(ok)); } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { url } = await serve(Number(process.env.PORT) || 8108);
  console.log(`08 Village: ${url} (끄기: Ctrl+C)`);
}
