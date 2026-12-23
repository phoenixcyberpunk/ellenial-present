/*
 * A tiny local web server for Present.
 *
 * It serves the app's folder and sends the same security headers as the live site (it reads them
 * from vercel.json), so a change that the live site's Content-Security-Policy would block is
 * blocked here too.
 *
 * Run it by hand:   node dev/server.mjs        then open http://localhost:4173
 * The smoke test starts its own copy on a free port.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_FOLDER = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_PORT = 4173;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/** Reads the headers that vercel.json sends for every address ("/(.*)"). */
async function readSiteHeaders() {
  const config = JSON.parse(await readFile(join(APP_FOLDER, 'vercel.json'), 'utf8'));
  const rule = config.headers.find((entry) => entry.source === '/(.*)');
  return Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));
}

/** Turns a request address into a file path inside the app folder, or null if it points outside. */
function filePathFor(requestUrl) {
  const { pathname } = new URL(requestUrl, 'http://localhost');
  const relativePath = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
  const filePath = normalize(join(APP_FOLDER, decodeURIComponent(relativePath)));
  const isInsideApp = filePath.startsWith(APP_FOLDER + sep);
  return isInsideApp ? filePath : null;
}

/** Starts the server. Port 0 means "any free port". Returns the server and its address. */
export async function startServer(port = DEFAULT_PORT) {
  const siteHeaders = await readSiteHeaders();

  const server = createServer(async (request, response) => {
    const filePath = filePathFor(request.url);
    try {
      if (!filePath) throw new Error('outside the app folder');
      const body = await readFile(filePath);
      const contentType = CONTENT_TYPES[extname(filePath)] || 'application/octet-stream';
      response.writeHead(200, { ...siteHeaders, 'Content-Type': contentType });
      response.end(body);
    } catch {
      response.writeHead(404, siteHeaders);
      response.end('Not found');
    }
  });

  await new Promise((done) => server.listen(port, '127.0.0.1', done));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

const wasRunDirectly = process.argv[1] === fileURLToPath(import.meta.url);
if (wasRunDirectly) {
  const { origin } = await startServer();
  console.log(`Present is running at ${origin}  (Ctrl+C to stop)`);
}
