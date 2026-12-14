// Trends in your own reliable readings (medium and high quality). Today runs from midnight and is compared with yesterday;
// 7 and 30 days are rolling windows compared with the same length just before. Nothing is filled in or smoothed.
const DAY = 86_400_000;
export const COMPARE_MIN = 3; // fewer readings than this and a middle value means little
const SAME_BPM = 5; // within this, the result screen also calls a reading "in line with your usual"

const reliable = (e) => e.grade === 'high' || e.grade === 'medium';
const median = (v) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function windows(period, now) {
  if (period === 'day') { // calendar days, so a daylight-saving change does not shift midnight
    const d = new Date(now); d.setHours(0, 0, 0, 0); const mid = d.getTime(); d.setDate(d.getDate() - 1);
    return [[mid, now], [d.getTime(), mid]];
  }
  const len = (period === 'week' ? 7 : 30) * DAY;
  return [[now - len, now], [now - 2 * len, now - len]];
}

function stats(list, [from, to]) {
  const points = list.filter((e) => reliable(e) && e.ts >= from && e.ts < to + 1).sort((a, b) => a.ts - b.ts).map(({ ts, hr }) => ({ ts, hr }));
  const hrs = points.map((p) => p.hr);
  return { n: points.length, median: hrs.length ? median(hrs) : null, lo: hrs.length ? Math.min(...hrs) : null, hi: hrs.length ? Math.max(...hrs) : null, points, from, to };
}

/** period: 'day' | 'week' | 'month'. compare is null unless both periods have COMPARE_MIN reliable readings. */
export function periodStats(list, period, now = Date.now()) {
  const [cur, prev] = windows(period, now);
  const current = stats(list, cur), previous = stats(list, [prev[0], prev[1] - 1]); // previous ends just before current starts
  const delta = Math.round(current.median) - Math.round(previous.median);
  return { current, previous, compare: current.n >= COMPARE_MIN && previous.n >= COMPARE_MIN ? { delta: Math.abs(delta) <= SAME_BPM ? 0 : delta } : null };
}
