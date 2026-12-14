import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGates } from '../www/app/gates.mjs';

// One diagnostics record per reading: the measured camera numbers the session stores in entry.camera, plus fps and time.
const rec = (o = {}) => ({ ts: 0, fps: 30, timeSource: 'capture', jitterMs: 2, frames: 1350, missed: 0, p95Ms: 8, startMs: 1200, cold: false, ...o });

test('no readings: every gate is "not enough data"', () => {
  for (const g of Object.values(evaluateGates([]))) assert.equal(g.status, 'na');
});

test('a phone that meets every target passes every gate', () => {
  const min = 60_000;
  const g = evaluateGates([rec({ ts: 2 * min }), rec({ ts: 1 * min }), rec({ ts: 0, cold: true, startMs: 2300 })]);
  for (const [k, v] of Object.entries(g)) assert.equal(v.status, 'pass', k);
});

test('G1 frame rate uses the middle value, so one dark reading does not fail the phone', () => {
  assert.equal(evaluateGates([rec({ fps: 29.6 }), rec({ fps: 21 }), rec({ fps: 29.9 })]).fps.status, 'pass');
  assert.equal(evaluateGates([rec({ fps: 27.9 }), rec({ fps: 21 }), rec({ fps: 29.9 })]).fps.status, 'fail');
  assert.equal(evaluateGates([rec({ fps: 27.9 }), rec({ fps: 21 }), rec({ fps: 29.9 })]).fps.value, 27.9);
});

test('G2 timestamps: a single display-clock reading fails, because it adds the display delay as fake jitter', () => {
  assert.equal(evaluateGates([rec(), rec({ timeSource: 'media' })]).clock.status, 'pass');
  const g = evaluateGates([rec(), rec({ timeSource: 'display' })]).clock;
  assert.equal(g.status, 'fail');
  assert.equal(g.value, 'display');
});

test('G3 jitter ≤ 5 ms and G5 processing p95 ≤ 20 ms, on the middle value', () => {
  assert.equal(evaluateGates([rec({ jitterMs: 5 })]).jitter.status, 'pass');
  assert.equal(evaluateGates([rec({ jitterMs: 5.1 })]).jitter.status, 'fail');
  assert.equal(evaluateGates([rec({ p95Ms: 20 })]).proc.status, 'pass');
  assert.equal(evaluateGates([rec({ p95Ms: 20.1 })]).proc.status, 'fail');
});

test('G4 missed frames are pooled over all readings: ≤ 2% of what the camera sent', () => {
  assert.equal(evaluateGates([rec({ frames: 980, missed: 20 })]).missed.status, 'pass'); // exactly 2%
  const g = evaluateGates([rec({ frames: 970, missed: 30 }), rec({ frames: 1000, missed: 0 })]);
  assert.equal(g.missed.status, 'pass');
  assert.equal(g.missed.value, 1.5);
  assert.equal(evaluateGates([rec({ frames: 900, missed: 100 })]).missed.status, 'fail');
});

test('G6 camera start is judged on the latest cold start (first reading after the app opens)', () => {
  assert.equal(evaluateGates([rec({ startMs: 900 })]).start.status, 'na'); // warm starts only
  assert.equal(evaluateGates([rec({ startMs: 900 }), rec({ cold: true, startMs: 2600 })]).start.status, 'fail');
  assert.equal(evaluateGates([rec({ cold: true, startMs: 2400 }), rec({ cold: true, startMs: 9000 })]).start.status, 'pass'); // newest first
});

test('G6 stability: frame rate across 3 back-to-back readings may drop by at most 10%', () => {
  const min = 60_000;
  const run = (a, b, c) => [rec({ ts: 20 * min, fps: c }), rec({ ts: 10 * min, fps: b }), rec({ ts: 0, fps: a })]; // newest first
  assert.equal(evaluateGates(run(30, 28.5, 27.1)).stable.status, 'pass'); // -9.7%
  assert.equal(evaluateGates(run(30, 28, 26.9)).stable.status, 'fail'); // -10.3%
  const apart = [rec({ ts: 3 * 60 * min }), rec({ ts: 60 * min }), rec({ ts: 0 })]; // an hour apart: not back to back
  assert.equal(evaluateGates(apart).stable.status, 'na');
});
