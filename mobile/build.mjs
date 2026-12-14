// Builds www/ for Capacitor: the phone UI plus the website's own engine, model and vendor files, taken from the
// website's production build so the app always measures with exactly the files the website ships.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url)), root = fileURLToPath(new URL('..', import.meta.url)), www = `${here}www`;

execFileSync(process.execPath, ['build.mjs'], { cwd: root, stdio: 'inherit' });
await rm(www, { recursive: true, force: true });
await mkdir(www);
for (const d of ['src', 'models', 'vendor']) await cp(`${root}dist/${d}`, `${www}/${d}`, { recursive: true });
for (const f of ['index.html', 'app']) await cp(`${here}${f}`, `${www}/${f}`, { recursive: true });
// Capacitor's JS runtime (registerPlugin), loaded as a classic script: no bundler, as on the website.
await cp(`${here}node_modules/@capacitor/core/dist/capacitor.js`, `${www}/vendor/capacitor/capacitor.js`);
console.log('Built mobile/www/');
