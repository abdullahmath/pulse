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
