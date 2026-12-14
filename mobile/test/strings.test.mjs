import { test } from 'node:test';
import assert from 'node:assert/strict';
import { en, ar } from '../www/app/strings.mjs';

// Same keys, same shapes, same function arity: a missing translation would show "undefined" on screen.
function shape(v) {
  if (typeof v === 'function') return `fn${v.length}`;
  if (Array.isArray(v)) return v.map(shape);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])]));
  return v === undefined ? 'undefined' : typeof v;
}

function texts(v, path, out = []) {
  if (typeof v === 'string') out.push([path, v]);
  else if (typeof v === 'function') out.push([`${path}()`, String(v(1, 2, 3))]);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) texts(x, `${path}.${k}`, out);
  return out;
}

test('English and Arabic define the same app strings', () => {
  const { locale: _a, ...e } = en, { locale: _b, ...r } = ar;
  assert.deepEqual(shape(r), shape(e));
});

test('no empty strings in either language', () => {
  for (const [path, s] of [...texts(en, 'en'), ...texts(ar, 'ar')]) assert.ok(s.trim(), `empty at ${path}`);
});

test('the camera value is never called HRV: it is pulse rate variability (PRV), a camera estimate', () => {
  for (const [path, s] of [...texts(en, 'en'), ...texts(ar, 'ar')]) assert.doesNotMatch(s, /\bHRV\b/, path);
  assert.match(en.metrics.hrv[0], /PRV/);
  assert.match(ar.metrics.hrv[0], /PRV/);
});

test('phone wording replaces browser wording in the shared engine texts', () => {
  for (const [path, s] of texts(en, 'en')) assert.doesNotMatch(s, /\b(browser|tab|tabs|address bar|reload the page)\b/i, path);
  for (const [path, s] of texts(ar, 'ar')) assert.doesNotMatch(s, /متصفح|تبويب|شريط العنوان|تحميل الصفحة/, path);
});
