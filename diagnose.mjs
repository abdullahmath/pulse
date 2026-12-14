// Evidence for a weak real-world signal: analyzes each skin box and channel separately and looks for
// camera auto-exposure / white-balance changes. Usage: node diagnose.mjs traces/trace-XXXX.json
import { readFile } from 'node:fs/promises';
import { analyzeTrace, bandpass, resample, HR_BAND } from './src/dsp.mjs';

const file = process.argv[2];
if (!file) { console.error('usage: node diagnose.mjs <trace.json>'); process.exit(1); }
const trace = JSON.parse(await readFile(file, 'utf8'));
const f = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(d));
const fs = 30, mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);

console.log(`${file}: ${trace.t.length} frames, ${f(trace.t.at(-1) - trace.t[0], 1)} s, ref HR ${trace.ref?.hr ?? '—'}, camera ${JSON.stringify(trace.camera ?? {})}`);

// 1. Per-box analysis: is one box (e.g. on hair or background) dragging the average down?
const boxes = { combined: { r: trace.r, g: trace.g, b: trace.b }, ...(trace.rois ?? {}) };
const perBox = {};
for (const [name, c] of Object.entries(boxes)) {
  const a = analyzeTrace({ t: trace.t, ...c });
  perBox[name] = { grade: a.grade, method: a.method, HR: f(a.hr, 1), 'SNR dB': f(a.snrDb, 1), 'spread bpm': f(a.spreadBpm, 1), 'pos HR': f(a.methods?.pos.hr, 1), 'green HR': f(a.methods?.green.hr, 1), 'mean RGB': [c.r, c.g, c.b].map((x) => f(mean(x), 0)).join('/') };
}
console.log('\nPer skin box');
console.table(perBox);

// 2. Pulse strength vs slow drift per channel (relative to channel mean, in %). Real rPPG pulse is ~0.1–1%.
const ch = {};
for (const k of ['r', 'g', 'b']) {
  const x = resample(trace.t, trace[k], fs), m = mean(x), rel = x.map((v) => v / m - 1);
  const band = bandpass(rel, ...HR_BAND, fs), slow = bandpass(rel, 0.02, 0.3, fs, 2);
  const steps = rel.slice(1).filter((v, i) => Math.abs(v - rel[i]) > 0.01).length; // >1% jump frame-to-frame
  ch[k] = { mean: f(m, 1), 'pulse-band RMS %': f(rms(band) * 100, 3), 'slow drift RMS %': f(rms(slow) * 100, 3), 'range %': f((Math.max(...rel) - Math.min(...rel)) * 100, 2), 'jumps >1%': steps };
}
console.log('\nChannels (combined boxes)');
console.table(ch);

// 3. Brightness over time in 5 s blocks: steady changes point to auto-exposure / white balance.
const blocks = [];
for (let s = 0; s < trace.t.at(-1); s += 5) {
  const idx = trace.t.map((t, i) => (t >= s && t < s + 5 ? i : -1)).filter((i) => i >= 0);
  if (idx.length) blocks.push(`${s}s:${f(mean(idx.map((i) => 0.299 * trace.r[i] + 0.587 * trace.g[i] + 0.114 * trace.b[i])), 1)}`);
}
console.log('\nBrightness per 5 s:', blocks.join('  '));

// 4. HR per 10 s window for the chosen method: steady but wrong vs jumping around.
const a = analyzeTrace(trace);
console.log(`\nChosen ${a.method}: windows (bpm) ${a.hrWindows?.map((h) => h.toFixed(0)).join(' ')}`);
console.log('Grade', a.grade, 'flags', a.flags.join(',') || 'none', '| stats', JSON.stringify(trace.stats ?? {}));
