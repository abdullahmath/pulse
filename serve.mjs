// Local server for the app and the research recorder. Camera access needs a secure context; http://localhost qualifies.
// POST /api/traces saves a recorded research trace into ./traces/ (local research use only, not part of a deployment).
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_HEADERS } from './headers.mjs';

// ROOT=dist serves a production build (to check it before deploying); otherwise the source tree.
const root = process.env.ROOT ? resolve(process.env.ROOT) + sep : fileURLToPath(new URL('.', import.meta.url));
// In the source tree, third-party files come from node_modules under stable /vendor/ paths (build.mjs copies them to dist/vendor/).
export const VENDOR = process.env.ROOT ? {} : {
  '/vendor/mediapipe/': 'node_modules/@mediapipe/tasks-vision/',
  '/vendor/plex/': 'node_modules/@fontsource/ibm-plex-sans/files/',
  '/vendor/plex-arabic/': 'node_modules/@fontsource/ibm-plex-sans-arabic/files/',
};
const types = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.tflite': 'application/octet-stream', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};
const port = Number(process.env.PORT) || 5173;
const allowedOrigins = new Set([`http://localhost:${port}`, `http://127.0.0.1:${port}`]);
const MAX_BYTES = 8e6;

async function saveTrace(req, res) {
  // Only this page may write: blocks other websites from posting to localhost.
  if (!allowedOrigins.has(req.headers.origin)) return res.writeHead(403).end('Forbidden origin');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BYTES) return res.writeHead(413).end('Too large');
    chunks.push(c);
  }
  let trace;
  try { trace = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return res.writeHead(400).end('Invalid JSON'); }
  const n = trace?.t?.length;
  if (!n || ['t', 'r', 'g', 'b'].some((k) => !Array.isArray(trace[k]) || trace[k].length !== n || !trace[k].every(Number.isFinite))) {
    return res.writeHead(400).end('Expected equal-length numeric t/r/g/b arrays');
  }
  const name = `trace-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '')}.json`; // server picks the name
  await mkdir(join(root, 'traces'), { recursive: true });
  await writeFile(join(root, 'traces', name), JSON.stringify(trace));
  console.log(`saved traces/${name} (${n} frames)`);
  res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ file: `traces/${name}` }));
}

// Checks run on the final resolved path: checking the raw URL let encoded "..%2F" reach traces/ (health data).
const PRIVATE = ['node_modules', 'traces', 'e2e', 'test'].map((d) => join(root, d) + sep);
function resolvePath(path) {
  for (const [prefix, dir] of Object.entries(VENDOR)) {
    if (!path.startsWith(prefix)) continue;
    const base = join(root, dir), file = normalize(join(base, path.slice(prefix.length)));
    return file.startsWith(base) ? file : null; // vendor requests stay inside their own package folder
  }
  const file = normalize(join(root, path.endsWith('/') ? path + 'index.html' : path));
  return file.startsWith(root) && !PRIVATE.some((d) => file.startsWith(d)) ? file : null;
}

createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (req.method === 'POST' && path === '/api/traces') return await saveTrace(req, res);
    const file = resolvePath(path);
    if (req.method !== 'GET' || !file || !file.startsWith(root) || !types[extname(file)]) throw new Error('not served');
    // the dev-only research recorder uses inline styles; the app pages do not
    const csp = file.endsWith('recorder.html') ? SECURITY_HEADERS['content-security-policy'].replace("style-src 'self'", "style-src 'self' 'unsafe-inline'") : SECURITY_HEADERS['content-security-policy'];
    res.writeHead(200, { 'content-type': types[extname(file)], 'cache-control': 'no-store', ...SECURITY_HEADERS, 'content-security-policy': csp }).end(await readFile(file));
  } catch {
    if (!res.headersSent) res.writeHead(404, { 'content-type': 'text/plain', ...SECURITY_HEADERS }).end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`App running at http://localhost:${port}/`));
