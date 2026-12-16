// Camera gates G1–G6 from docs/mobile/ARCHITECTURE_DECISION.md, measured on the phone itself. They decide whether the
// web view's camera path is good enough or a native capture module is needed. Records are newest first, one per reading.
const BACK_TO_BACK_MS = 15 * 60_000; // readings at most 15 minutes apart count as back to back
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = (v) => Math.round(v * 10) / 10;

export function evaluateGates(records) {
  const med = (k) => { const v = records.map((r) => r[k]).filter(Number.isFinite); return v.length ? r1(median(v)) : null; };
  const gate = (value, pass) => (value == null ? { status: 'na', value: null } : { status: pass(value) ? 'pass' : 'fail', value });
  const sent = records.reduce((a, r) => a + (r.frames ?? 0) + (r.missed ?? 0), 0), missed = records.reduce((a, r) => a + (r.missed ?? 0), 0);
  const clocks = new Set(records.map((r) => r.timeSource).filter(Boolean));
  const worstClock = ['display', 'media', 'capture'].find((c) => clocks.has(c)) ?? null;
  const cold = records.find((r) => r.cold && Number.isFinite(r.startMs)); // latest first reading after the app opened
  const run = backToBack(records);
  return {
    fps: gate(med('fps'), (v) => v >= 28), // G1
    clock: gate(worstClock, (v) => v !== 'display'), // G2: display time adds the display delay as fake jitter
    jitter: gate(med('jitterMs'), (v) => v <= 5), // G3
    missed: gate(sent ? r1((100 * missed) / sent) : null, (v) => v <= 2), // G4, pooled over all readings
    proc: gate(med('p95Ms'), (v) => v <= 20), // G5
    start: gate(cold ? cold.startMs : null, (v) => v <= 2500), // G6, cold start
    stable: gate(run ? r1((100 * (run[0].fps - run[2].fps)) / run[0].fps) : null, (v) => v <= 10), // G6, % frame-rate drop
  };
}

/** The newest three back-to-back readings, oldest first, or null. */
function backToBack(records) {
  for (let i = 0; i + 2 < records.length; i++) {
    const [c, b, a] = records.slice(i, i + 3);
    if (c.ts - b.ts <= BACK_TO_BACK_MS && b.ts - a.ts <= BACK_TO_BACK_MS && [a, b, c].every((r) => Number.isFinite(r.fps))) return [a, b, c];
  }
  return null;
}
