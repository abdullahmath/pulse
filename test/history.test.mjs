import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseline, createHistory, MAX_ENTRIES, toCsv } from '../src/history.mjs';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const entry = (i) => ({ id: `id${i}`, ts: 1_700_000_000_000 + i, hr: 60 + i, grade: 'high' });

test('adds newest first, finds, removes and clears', () => {
  const h = createHistory(memoryStorage());
  h.add(entry(1)); h.add(entry(2));
  assert.deepEqual(h.list().map((e) => e.id), ['id2', 'id1']);
  assert.equal(h.get('id1').hr, 61);
  h.remove('id2');
  assert.deepEqual(h.list().map((e) => e.id), ['id1']);
  h.clear();
  assert.deepEqual(h.list(), []);
});

test('ignores corrupted or tampered storage instead of crashing', () => {
  const s = memoryStorage();
  s.setItem('pulse.history.v1', '{not json');
  assert.deepEqual(createHistory(s).list(), []);
  s.setItem('pulse.history.v1', JSON.stringify([entry(1), { id: 'x', hr: '<img onerror=alert(1)>' }, null, 5]));
  assert.deepEqual(createHistory(s).list().map((e) => e.id), ['id1']);
});

test(`keeps at most ${MAX_ENTRIES} readings`, () => {
  const h = createHistory(memoryStorage());
  for (let i = 0; i < MAX_ENTRIES + 5; i++) h.add(entry(i));
  assert.equal(h.list().length, MAX_ENTRIES);
  assert.equal(h.list()[0].id, `id${MAX_ENTRIES + 4}`);
});

test('works when storage is unavailable (private mode)', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  const h = createHistory(broken);
  assert.equal(h.add(entry(1)), false);
  assert.deepEqual(h.list(), []);
});

test('baseline: median of earlier high/medium readings, needs 3, ignores low and later ones', () => {
  const r = (ts, hr, grade = 'high') => ({ id: `r${ts}`, ts, hr, grade });
  assert.equal(baseline([r(1, 60), r(2, 70)]), null);
  assert.deepEqual(baseline([r(1, 60), r(2, 70), r(3, 64)]), { bpm: 64, n: 3 });
  assert.deepEqual(baseline([r(1, 60), r(2, 70), r(3, 64), r(4, 66)]), { bpm: 65, n: 4 });
  assert.equal(baseline([r(1, 60), r(2, 70), r(3, 99, 'low'), r(4, 64)], 4), null, 'low grade and the reading itself do not count');
  const many = Array.from({ length: 15 }, (_, i) => r(i, i < 5 ? 200 : 70));
  assert.deepEqual(baseline(many), { bpm: 70, n: 10 }, 'only the 10 most recent count');
});

test('CSV: one row per reading, numbers only, tampered text cannot become a formula', () => {
  const csv = toCsv([
    { id: 'a', ts: Date.UTC(2026, 0, 2, 3, 4), hr: 71.6, grade: 'high', rr: 14.2, rmssd: null, snrDb: 5.04, fps: 29.8, durationS: 45 },
    { id: 'b', ts: 0, hr: 60, grade: 'low', rr: '=HYPERLINK("http://x")', fps: '+1' },
  ]);
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[1], '2026-01-02T03:04:00.000Z,72,high,14,,5.0,30,45');
  assert.equal(lines[2], '1970-01-01T00:00:00.000Z,60,low,,,,,');
  assert.ok(!/[=+@]/.test(csv.split('\r\n').slice(1).join('')));
});
