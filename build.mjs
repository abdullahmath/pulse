// Production build: copies only the files the app needs into dist/ (static hosting, no server code).
// The research recorder is excluded: it saves through a dev-only endpoint.
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { SECURITY_HEADERS } from './headers.mjs';

const out = 'dist';
const files = ['index.html', 'app.html', 'ar/index.html', 'ar/app.html', 'app.mjs', 'src/strings.mjs', 'styles.css', 'favicon.svg', 'src/dsp.mjs', 'src/session.mjs', 'src/face.mjs', 'src/face-worker.js', 'src/history.mjs', 'src/nav.mjs', 'models/blaze_face_short_range.tflite',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png'];
const vendor = {
  'node_modules/@mediapipe/tasks-vision/vision_bundle.cjs': 'vendor/mediapipe/vision_bundle.cjs',
  'node_modules/@mediapipe/tasks-vision/wasm': 'vendor/mediapipe/wasm',
  ...Object.fromEntries([400, 500, 600].map((w) => [`node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-${w}-normal.woff2`, `vendor/plex/ibm-plex-sans-latin-${w}-normal.woff2`])),
  ...Object.fromEntries([400, 500, 600].map((w) => [`node_modules/@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-${w}-normal.woff2`, `vendor/plex-arabic/ibm-plex-sans-arabic-arabic-${w}-normal.woff2`])),
};

await rm(out, { recursive: true, force: true });
await mkdir(out);
for (const f of files) await cp(f, `${out}/${f}`);
for (const [from, to] of Object.entries(vendor)) await cp(from, `${out}/${to}`, { recursive: true });
await writeFile(`${out}/_headers`, `/*\n${Object.entries(SECURITY_HEADERS).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`);
// Same headers for the nginx image (Dockerfile, e.g. on Coolify). Kept outside dist/ so it is not served.
await writeFile('nginx-headers.conf', Object.entries(SECURITY_HEADERS).map(([k, v]) => `add_header ${k} "${v}" always;`).join('\n') + '\n');
console.log(`Built ${out}/ (${files.length} app files + vendor). Deploy the folder to any static host over HTTPS.`);
