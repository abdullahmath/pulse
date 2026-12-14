// Builds www/ for Capacitor: the phone UI plus the website's own engine, model and vendor files, taken from the
// website's production build so the app always measures with exactly the files the website ships.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url)), root = fileURLToPath(new URL('..', import.meta.url)), www = `${here}www`;

execFileSync(process.execPath, ['build.mjs'], { cwd: root, stdio: 'inherit' });
await rm(www, { recursive: true, force: true });
await mkdir(www);
for (const d of ['src', 'models', 'vendor']) await cp(`${root}dist/${d}`, `${www}/${d}`, { recursive: true });
for (const f of ['index.html', 'outdated.html', 'app']) await cp(`${here}${f}`, `${www}/${f}`, { recursive: true });
// Capacitor's JS runtime (registerPlugin), loaded as a classic script: no bundler, as on the website.
await cp(`${here}node_modules/@capacitor/core/dist/capacitor.js`, `${www}/vendor/capacitor/capacitor.js`);
// The app's local web server types files by extension and knows .js but not .mjs/.cjs on every platform: Capacitor's
// Android server sends no type for .cjs and its iOS one falls back to application/octet-stream, and WebViews refuse to
// run scripts of those types. So the app's copy uses .js throughout: files renamed, their import paths rewritten.
for (const dir of ['src', 'app']) {
  for (const f of await readdir(`${www}/${dir}`)) {
    if (!/\.m?js$/.test(f)) continue;
    const text = await readFile(`${www}/${dir}/${f}`, 'utf8');
    await writeFile(`${www}/${dir}/${f}`, text.replace(/\.mjs(?=['"`])/g, '.js').replaceAll('vision_bundle.cjs', 'vision_bundle.js'));
    if (f.endsWith('.mjs')) await rename(`${www}/${dir}/${f}`, `${www}/${dir}/${f.slice(0, -4)}.js`);
  }
}
await rename(`${www}/vendor/mediapipe/vision_bundle.cjs`, `${www}/vendor/mediapipe/vision_bundle.js`);
const index = await readFile(`${www}/index.html`, 'utf8');
await writeFile(`${www}/index.html`, index.replace('/app/main.mjs', '/app/main.js'));
console.log('Built mobile/www/');
