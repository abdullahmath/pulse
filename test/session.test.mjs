import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readiness } from '../src/session.mjs';

// A face at arm's length, evenly lit, still, with all three skin regions usable.
const ok = { faceOk: true, iodFrac: 0.15, luma: 120, skinCount: 3, motion: 0.01 };

test('a well-placed, lit, still face passes every check', () => {
  const r = readiness(ok);
  assert.deepEqual(r.checks, { face: true, distance: true, light: true, skin: true, still: true });
  assert.equal(r.allOk, true);
});

test('distance: open window (0.08, 0.32) of eye distance over frame width, and which way to move', () => {
  assert.equal(readiness({ ...ok, iodFrac: 0.08 }).checks.distance, false);
  assert.equal(readiness({ ...ok, iodFrac: 0.08 }).dir.distance, 'closer');
  assert.equal(readiness({ ...ok, iodFrac: 0.081 }).checks.distance, true);
  assert.equal(readiness({ ...ok, iodFrac: 0.319 }).checks.distance, true);
  assert.equal(readiness({ ...ok, iodFrac: 0.32 }).checks.distance, false);
  assert.equal(readiness({ ...ok, iodFrac: 0.32 }).dir.distance, 'back');
});

test('light: open window (55, 215) of skin luma, and whether it is too dark or too bright', () => {
  assert.equal(readiness({ ...ok, luma: 55 }).checks.light, false);
  assert.equal(readiness({ ...ok, luma: 55 }).dir.light, 'dark');
  assert.equal(readiness({ ...ok, luma: 56 }).checks.light, true);
  assert.equal(readiness({ ...ok, luma: 215 }).checks.light, false);
  assert.equal(readiness({ ...ok, luma: 215 }).dir.light, 'bright');
});

test('skin needs at least two usable regions', () => {
  assert.equal(readiness({ ...ok, skinCount: 1 }).checks.skin, false);
  assert.equal(readiness({ ...ok, skinCount: 2 }).checks.skin, true);
});

test('holding still: motion below 0.06 eye distances per detection', () => {
  assert.equal(readiness({ ...ok, motion: 0.06 }).checks.still, false);
  assert.equal(readiness({ ...ok, motion: 0.059 }).checks.still, true);
});

test('without a face, every face-based check fails and the reading cannot start', () => {
  const r = readiness({ ...ok, faceOk: false, skinCount: 0 });
  assert.deepEqual(r.checks, { face: false, distance: false, light: false, skin: false, still: false });
  assert.equal(r.allOk, false);
});
