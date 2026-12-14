import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodStats } from '../www/app/insights-data.mjs';

const H = 3_600_000, D = 24 * H;
const now = new Date(2026, 5, 15, 18, 0).getTime(); // 15 June 2026, 18:00 local
let n = 0;
const r = (ts, hr, grade = 'high') => ({ id: String(n++), ts, hr, grade });

test('only medium and high quality readings count', () => {
  const s = periodStats([r(now - H, 60), r(now - 2 * H, 64, 'medium'), r(now - 3 * H, 90, 'low')], 'day', now);
  assert.equal(s.current.n, 2);
  assert.equal(s.current.median, 62);
  assert.deepEqual([s.current.lo, s.current.hi], [60, 64]);
});

test('today means since midnight, compared with yesterday', () => {
  const list = [r(now - 17 * H, 70), r(now - 19 * H, 99)]; // 01:00 today, and 23:00 yesterday
  const s = periodStats(list, 'day', now);
  assert.equal(s.current.n, 1);
  assert.equal(s.previous.n, 1);
});

test('7 and 30 days are rolling windows, compared with the same length just before', () => {
  const list = [r(now - 6 * D, 60), r(now - 8 * D, 70), r(now - 29 * D, 80), r(now - 31 * D, 90)];
  assert.deepEqual([periodStats(list, 'week', now).current.n, periodStats(list, 'week', now).previous.n], [1, 1]);
  assert.deepEqual([periodStats(list, 'month', now).current.n, periodStats(list, 'month', now).previous.n], [3, 1]);
});

test('comparing needs at least 3 reliable readings in both periods', () => {
  const cur = [1, 2, 3].map((d) => r(now - d * D, 60)), prev = [8, 9].map((d) => r(now - d * D, 70));
  assert.equal(periodStats([...cur, ...prev], 'week', now).compare, null);
  assert.deepEqual(periodStats([...cur, ...prev, r(now - 10 * D, 70)], 'week', now).compare, { delta: -10 });
});

test('a difference of 5 bpm or less is reported as about the same', () => {
  const cur = [1, 2, 3].map((d) => r(now - d * D, 65)), prev = [8, 9, 10].map((d) => r(now - d * D, 70));
  assert.deepEqual(periodStats([...cur, ...prev], 'week', now).compare, { delta: 0 });
});

test('the median of an even count is the mean of the middle two; points come oldest first', () => {
  const s = periodStats([r(now - 1 * D, 70), r(now - 2 * D, 60), r(now - 3 * D, 64), r(now - 4 * D, 66)], 'week', now);
  assert.equal(s.current.median, 65);
  assert.deepEqual(s.current.points.map((p) => p.hr), [66, 64, 60, 70]);
});

test('no readings: empty period, nothing invented', () => {
  const s = periodStats([], 'month', now);
  assert.deepEqual(s.current, { n: 0, median: null, lo: null, hi: null, points: [], from: now - 30 * D, to: now });
  assert.equal(s.compare, null);
});
