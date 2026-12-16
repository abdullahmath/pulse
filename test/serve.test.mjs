import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), PORT = 5197, base = `http://127.0.0.1:${PORT}`;
let server;
before(async () => {
  await mkdir(`${root}traces`, { recursive: true });
  await writeFile(`${root}traces/zz-serve-test.json`, '{"secret":true}');
  server = spawn(process.execPath, ['serve.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) } });
  await new Promise((r) => server.stdout.once('data', r));
});
after(async () => { server.kill(); await rm(`${root}traces/zz-serve-test.json`, { force: true }); });

const status = async (path) => (await fetch(base + path)).status;

test('serves app files and vendor files with security headers', async () => {
  const res = await fetch(`${base}/app.html`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  // HTTPS only after the first visit: the live site redirected http→https but did not send HSTS (checked 2026-12-15)
  assert.match(res.headers.get('strict-transport-security') ?? '', /^max-age=31536000$/);
  assert.equal(await status('/vendor/mediapipe/vision_bundle.cjs'), 200);
});

test('never serves traces (health data) or node_modules, including encoded traversal', async () => {
  for (const p of ['/traces/zz-serve-test.json', '/src%2F..%2Ftraces%2Fzz-serve-test.json', '/vendor/mediapipe/..%2F..%2F..%2Ftraces%2Fzz-serve-test.json',
    '/vendor/mediapipe/..%2F..%2F..%2Fpackage.json', '/node_modules/@mediapipe/tasks-vision/package.json', '/%2e%2e%2fpackage.json']) {
    assert.equal(await status(p), 404, p);
  }
});

test('trace upload requires this page as origin', async () => {
  const body = JSON.stringify({ t: [0, 1, 2], r: [1, 1, 1], g: [1, 1, 1], b: [1, 1, 1] });
  const res = await fetch(`${base}/api/traces`, { method: 'POST', body, headers: { origin: 'https://evil.example', 'content-type': 'text/plain' } });
  assert.equal(res.status, 403);
});
