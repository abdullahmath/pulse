// Readings history kept only in this browser (localStorage). Never trusts stored data: it can be edited by hand.
export const MAX_ENTRIES = 100;
const KEY = 'pulse.history.v1';

const valid = (e) => e && typeof e === 'object' && typeof e.id === 'string' && Number.isFinite(e.ts) && Number.isFinite(e.hr)
  && ['high', 'medium', 'low'].includes(e.grade);

// Your usual heart rate: median of up to 10 high/medium readings taken before `beforeTs`. Needs 3; one-off numbers mean little.
export const BASELINE_MIN = 3, BASELINE_MAX = 10;
export function baseline(list, beforeTs = Infinity) {
  const hrs = list.filter((e) => e.ts < beforeTs && (e.grade === 'high' || e.grade === 'medium'))
    .sort((a, b) => b.ts - a.ts).slice(0, BASELINE_MAX).map((e) => e.hr).sort((a, b) => a - b);
  if (hrs.length < BASELINE_MIN) return null;
  const m = hrs.length >> 1;
  return { bpm: hrs.length % 2 ? hrs[m] : (hrs[m - 1] + hrs[m]) / 2, n: hrs.length };
}

// CSV for sharing with a clinician. Only finite numbers and fixed words are written, so a hand-edited
// localStorage value can never become a spreadsheet formula.
export function toCsv(list) {
  const num = (v, d) => (Number.isFinite(v) ? v.toFixed(d) : '');
  const rows = list.map((e) => [new Date(e.ts).toISOString(), num(e.hr, 0), e.grade, num(e.rr, 0), num(e.rmssd, 0), num(e.snrDb, 1), num(e.fps, 0), num(e.durationS, 0)].join(','));
  return ['time_utc,heart_rate_bpm,quality,breathing_per_min,prv_rmssd_ms,signal_clarity_db,camera_fps,duration_s', ...rows].join('\r\n') + '\r\n';
}

export function createHistory(storage = globalThis.localStorage) {
  const read = () => {
    try { const v = JSON.parse(storage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter(valid) : []; } catch { return []; }
  };
  const write = (list) => { try { storage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; } };
  return {
    list: read,
    get: (id) => read().find((e) => e.id === id) ?? null,
    add: (e) => write([e, ...read().filter((x) => x.id !== e.id)].slice(0, MAX_ENTRIES)),
    remove: (id) => write(read().filter((e) => e.id !== id)),
    clear: () => { try { storage.removeItem(KEY); return true; } catch { return false; } },
  };
}
