// Phase 0 benchmark: 10 synthetic scenarios with ground truth, plus any recorded traces.
// Usage: node bench.mjs [trace.json ...]   (with no args, also reads ./traces/*.json if present)
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { analyzeTrace } from './src/dsp.mjs';
import { synthTrace } from './src/synth.mjs';

const scenarios = {
  'rest 72 bpm': { hr: 72 },
  'bradycardia 50': { hr: 50 },
  'exercise 130': { hr: 130, rr: 22 },
  'weak pulse + noise': { pulseAmp: 0.0015, noise: 0.15 },
  'periodic motion 1.6 Hz': { motionHz: 1.6, motionAmp: 0.02 },
  'head-motion bumps': { bumps: 3 },
  '15 fps phone': { fps: 15 },
  '24 fps + 10 ms jitter': { fps: 24, jitterMs: 10 },
  'short 25 s': { durationS: 25 },
  'no pulse (noise only)': { pulse: false },
};

const f = (v, d = 1) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(d));
const row = (name, a, ref) => ({
  case: name, grade: a.grade, method: a.method ?? '—',
  'HR ref': f(ref.hr), 'HR est': f(a.hr), 'HR err': ref.hr != null && a.grade !== 'rejected' ? f(a.hr - ref.hr) : '—',
  'RR ref': f(ref.rr), 'RR est': f(a.rr), 'RMSSD ref': f(ref.rmssdMs, 0), 'RMSSD est': f(a.hrv?.rmssdMs, 0),
  'SNR dB': f(a.snrDb), flags: a.flags.join(' '),
});

console.log('\nSynthetic scenarios (ground truth known)');
console.table(Object.entries(scenarios).map(([name, o]) => {
  const { trace, truth } = synthTrace({ seed: 11, ...o });
  return row(name, analyzeTrace(trace), truth);
}));

let files = process.argv.slice(2);
if (!files.length) files = await readdir('traces').then((l) => l.filter((x) => x.endsWith('.json')).map((x) => join('traces', x)), () => []);
if (files.length) {
  const rows = [], errs = [];
  for (const file of files) {
    const trace = JSON.parse(await readFile(file, 'utf8')), a = analyzeTrace(trace), ref = trace.ref ?? {};
    rows.push(row(file, a, ref));
    if (ref.hr != null && a.grade !== 'rejected') errs.push(Math.abs(a.hr - ref.hr));
  }
  console.log('\nRecorded traces');
  console.table(rows);
  const accepted = rows.filter((r) => r.grade !== 'rejected').length;
  console.log(`Accepted ${accepted}/${rows.length}. HR MAE on accepted traces with a reference: ${errs.length ? f(errs.reduce((s, x) => s + x, 0) / errs.length) : '—'} bpm (n=${errs.length}).`);
} else {
  console.log('\nNo recorded traces yet. Record some with "npm run serve" and save them into ./traces/.');
}
