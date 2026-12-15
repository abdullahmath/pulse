import { test } from 'node:test';
import assert from 'node:assert/strict';
import { en, ar } from '../src/strings.mjs';

// Same keys, same shapes, same function arity: a missing translation would show "undefined" on screen.
function shape(v) {
  if (typeof v === 'function') return `fn${v.length}`;
  if (Array.isArray(v)) return v.map(shape);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])]));
  return v === undefined ? 'undefined' : typeof v;
}

test('English and Arabic define the same strings', () => {
  const { locale: _a, ...e } = en, { locale: _b, ...r } = ar;
  assert.deepEqual(shape(r), shape(e));
});

test('no empty strings in either language', () => {
  const walk = (v, path) => {
    if (typeof v === 'string') assert.ok(v.trim(), `empty at ${path}`);
    else if (typeof v === 'function') assert.ok(String(v(1, 2, 3)).trim(), `empty at ${path}()`);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(en, 'en'); walk(ar, 'ar');
});

test('the camera value is pulse rate variability (PRV): "heart rate variability" only appears when contrasting with an ECG', async () => {
  const { readFile } = await import('node:fs/promises');
  const texts = [];
  const walk = (v, path) => {
    if (typeof v === 'string') texts.push([path, v]);
    else if (typeof v === 'function') texts.push([`${path}()`, String(v(1, 2, 3))]);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(en, 'en'); walk(ar, 'ar');
  for (const [path, s] of texts) if (/heart rate variability|تباين معدل ضربات القلب/i.test(s)) assert.match(s, /ECG/, path);
  for (const page of ['index.html', 'app.html', 'ar/index.html', 'ar/app.html']) {
    const html = await readFile(new URL(`../${page}`, import.meta.url), 'utf8');
    assert.doesNotMatch(html, /<(dt|summary)>[^<]*(heart rate variability|تباين معدل ضربات القلب)/i, page);
  }
});
