import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTrace, bandpass, isSkinColor, psd, peakInBand, resample, SELECTABLE } from '../src/dsp.mjs';
import { mulberry32, synthTrace } from '../src/synth.mjs';

const sine = (f, fs, sec, a = 1) => Float64Array.from({ length: Math.round(fs * sec) }, (_, i) => a * Math.sin(2 * Math.PI * f * i / fs));
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const middle = (x) => x.subarray(Math.floor(x.length / 4), Math.floor(3 * x.length / 4));
const run = (o) => { const { trace, truth } = synthTrace(o); return { a: analyzeTrace(trace), truth }; };

test('psd peak finds a known frequency', () => {
  assert.ok(Math.abs(peakInBand(psd(sine(1.5, 30, 20), 30), 0.5, 4).freq - 1.5) < 0.01);
});

test('bandpass passes the HR band and rejects outside it (>20 dB)', () => {
  const pass = rms(middle(bandpass(sine(1.5, 30, 60), 0.7, 3.5, 30))) / rms(sine(1.5, 30, 60));
  assert.ok(pass > 0.9 && pass < 1.1, `passband gain ${pass}`);
  for (const f of [0.1, 8]) {
    const g = rms(middle(bandpass(sine(f, 30, 60), 0.7, 3.5, 30))) / rms(sine(f, 30, 60));
    assert.ok(g < 0.1, `gain at ${f} Hz = ${g}`);
  }
});

test('resample is exact on a linear ramp with irregular timestamps', () => {
  const t = [0, 0.03, 0.07, 0.1, 0.16, 0.2], y = resample(t, t.map((v) => 2 * v + 1), 50);
  y.forEach((v, i) => assert.ok(Math.abs(v - (2 * i / 50 + 1)) < 1e-9));
});

test('HR within ±1.5 bpm from 48 to 180 bpm (clean, 30 fps)', () => {
  for (const hr of [48, 60, 75, 90, 120, 150, 180]) for (const seed of [1, 2, 3]) {
    const { a, truth } = run({ hr, rr: hr > 120 ? 22 : 15, seed });
    assert.ok(Math.abs(a.hr - truth.hr) <= 1.5, `hr ${hr} seed ${seed}: got ${a.hr}`);
    assert.equal(a.grade, 'high');
  }
});

test('periodic common-mode motion does not capture HR (selection excludes GREEN)', () => {
  for (const seed of [1, 2, 3]) {
    const { a, truth } = run({ motionHz: 1.6, motionAmp: 0.02, seed });
    assert.ok(SELECTABLE.includes(a.method));
    assert.ok(Math.abs(a.hr - truth.hr) <= 1.5, `seed ${seed}: got ${a.hr}`);
  }
});

test('random head-motion bumps: HR within ±2 bpm', () => {
  for (const seed of [1, 2, 3]) {
    const { a, truth } = run({ bumps: 3, seed });
    assert.ok(Math.abs(a.hr - truth.hr) <= 2, `seed ${seed}: got ${a.hr}`);
  }
});

test('15 fps camera: HR still correct and graded on the signal, not rejected for its frame rate', () => {
  for (const seed of [1, 2, 3]) {
    const { a, truth } = run({ fps: 15, seed });
    assert.ok(Math.abs(a.hr - truth.hr) <= 1.5);
    assert.notEqual(a.grade, 'rejected', `seed ${seed}`);
    assert.ok(a.flags.includes('low-fps'));
  }
});

test('reported fps is the rate of the timestamps actually received, not a requested rate', () => {
  const { trace } = synthTrace({ fps: 20, durationS: 30 });
  const a = analyzeTrace(trace);
  assert.ok(Math.abs(a.fps - 20) < 0.2, `fps ${a.fps}`);
});

test('24 fps with 10 ms timestamp jitter: HR within ±1.5 bpm', () => {
  const { a, truth } = run({ fps: 24, jitterMs: 10 });
  assert.ok(Math.abs(a.hr - truth.hr) <= 1.5);
});

test('RR within ±1.5 breaths/min from 8 to 24 (clean, 60 s)', () => {
  for (const rr of [8, 12, 18, 24]) for (const seed of [1, 2]) {
    const { a } = run({ rr, seed });
    assert.ok(Math.abs(a.rr - rr) <= 1.5, `rr ${rr} seed ${seed}: got ${a.rr}`);
  }
});

test('PRV (RMSSD) on a clean signal, 3 skin regions at 30 fps: mostly shown, always within 15% when shown; 20 fps withheld', () => {
  let shown = 0;
  for (const fps of [20, 30]) for (const hr of [55, 72, 90]) for (const seed of [1, 2]) {
    const { a, truth } = run({ hr, rr: 15, fps, seed, rois: 3, noise: 0.05 });
    // Low true variability (20 ms at 90 bpm) sits near the noise floor: withholding it is the correct outcome.
    if (fps === 20) { assert.equal(a.hrv, null); assert.equal(a.prvReason, 'low-fps'); continue; }
    if (hr <= 72) assert.ok(a.hrv, `fps 30 hr ${hr} seed ${seed}: withheld (${a.prvReason})`);
    if (!a.hrv) { assert.equal(a.prvReason, 'timing-noise'); continue; }
    shown++;
    assert.ok(Math.abs(a.hrv.rmssdMs - truth.rmssdMs) <= 0.15 * truth.rmssdMs, `fps ${fps} hr ${hr} seed ${seed}: ${a.hrv.rmssdMs} vs ${truth.rmssdMs}`);
  }
  assert.ok(shown >= 4, `shown ${shown}/6 at 30 fps`);
});

test('PRV is never shown more than 15% off, across noise, variability and frame rate (gate sweep)', () => {
  let shown = 0;
  for (const rsaBpm of [2, 4, 8]) for (const fps of [15, 20, 30]) for (const noise of [0.05, 0.12, 0.25]) {
    const { a, truth } = run({ rsaBpm, fps, noise, seed: 40 + fps, rois: 3, durationS: 45 });
    if (!a.hrv) { assert.ok(a.prvReason, 'a withheld PRV always has a reason'); continue; }
    shown++;
    const err = Math.abs(a.hrv.rmssdMs - truth.rmssdMs) / truth.rmssdMs;
    assert.ok(err <= 0.15, `rsa ${rsaBpm} fps ${fps} noise ${noise}: ${a.hrv.rmssdMs.toFixed(1)} vs ${truth.rmssdMs.toFixed(1)}`);
  }
  assert.ok(shown >= 2, `gate too strict to be useful: shown ${shown}/27`);
});

test('noisy beat timing: PRV withheld with the timing-noise reason, HR still given', () => {
  const { a, truth } = run({ noise: 0.25, rois: 3, seed: 3 });
  assert.ok(Math.abs(a.hr - truth.hr) <= 1.5);
  assert.equal(a.hrv, null);
  assert.equal(a.prvReason, 'timing-noise');
});

test('a single skin region cannot check beat timing, so PRV is withheld (no-check)', () => {
  const { a } = run({ noise: 0.03 });
  assert.equal(a.hrv, null);
  assert.equal(a.prvReason, 'no-check');
});

test('no breathing rhythm in the pulse: RR withheld instead of a made-up number', () => {
  for (const seed of [1, 2, 3, 4]) {
    const { a } = run({ rsaBpm: 0, ampMod: 0, seed });
    assert.equal(a.grade, 'high');
    assert.equal(a.rr, null, `seed ${seed}: got RR ${a.rr}`);
  }
});

test('noise without a pulse is rejected', () => {
  for (const seed of [1, 2, 3, 4, 5]) assert.equal(run({ pulse: false, seed }).a.grade, 'rejected', `seed ${seed}`);
});

test('noise with a chance spectral peak is not shown as a heart rate: the reading\'s quarters must agree', () => {
  // Pure noise that v0.2.0 showed as a "low" reading (found in seeds 1–400 per frame rate). 20 fps seed 324 has a
  // spread of only 4 bpm: overlapping windows agree with each other, independent quarters do not.
  for (const [fps, seed] of [[15, 76], [16, 117], [20, 324], [30, 227]]) {
    const { a } = run({ pulse: false, fps, durationS: 45, rois: 3, seed });
    assert.equal(a.grade, 'rejected', `${fps} fps seed ${seed}`);
    assert.ok(a.flags.includes('hr-inconsistent'), a.flags.join());
  }
});

test('a 12 s trace is rejected as too short', () => {
  const { a } = run({ durationS: 12 });
  assert.equal(a.grade, 'rejected');
  assert.ok(a.flags.includes('too-short'));
});

test('weak signal: HR still within ±2 bpm but HRV and RR withheld', () => {
  for (const seed of [1, 11]) {
    const { a, truth } = run({ pulseAmp: 0.0015, noise: 0.15, seed });
    assert.ok(Math.abs(a.hr - truth.hr) <= 2);
    assert.equal(a.hrv, null);
    assert.equal(a.rr, null, `seed ${seed}: RR ${a.rr} should be withheld`);
  }
});

test('isSkinColor separates skin from grey/washed-out boxes (values from a real recording)', () => {
  assert.equal(isSkinColor([188, 166, 158]), true); // right cheek, had the pulse
  assert.equal(isSkinColor([90, 60, 45]), true); // darker skin tone must not be excluded
  assert.equal(isSkinColor([98, 97, 98]), false); // forehead box on hair/background
  assert.equal(isSkinColor([192, 185, 183]), false); // washed-out box
});

test('non-skin boxes are excluded instead of diluting the pulse', () => {
  const skin = synthTrace({ hr: 64, seed: 4 }), grey = synthTrace({ pulse: false, skin: [98, 97, 98], noise: 0.6, seed: 5 });
  const avg = (k) => skin.trace[k].map((v, i) => (v + grey.trace[k][i]) / 2);
  const box = (tr) => ({ r: tr.r, g: tr.g, b: tr.b });
  const a = analyzeTrace({ t: skin.trace.t, r: avg('r'), g: avg('g'), b: avg('b'), rois: { cheek: box(skin.trace), forehead: box(grey.trace) } });
  assert.deepEqual(a.roisUsed, ['cheek']);
  assert.ok(Math.abs(a.hr - skin.truth.hr) <= 1.5);
  assert.equal(a.grade, 'high');
});

test('deterministic for the same input', () => {
  assert.deepEqual(run({ seed: 9 }).a, run({ seed: 9 }).a);
});

// ---------- Scenario tests: the engine must refuse or downgrade when the data cannot support a confident value ----------
const keep = (trace, pred) => { // drop samples (frame drops, face loss) from every channel and region
  const idx = trace.t.map((t, i) => i).filter((i) => pred(trace.t[i], i));
  const pick = (c) => ({ r: idx.map((i) => c.r[i]), g: idx.map((i) => c.g[i]), b: idx.map((i) => c.b[i]) });
  return { ...pick(trace), t: idx.map((i) => trace.t[i]), ...(trace.rois ? { rois: Object.fromEntries(Object.entries(trace.rois).map(([k, c]) => [k, pick(c)])) } : {}) };
};

test('changing pulse (66 then 78 bpm): not reported as one confident value', () => {
  const a1 = synthTrace({ hr: 66, durationS: 22, seed: 5 }).trace, a2 = synthTrace({ hr: 78, durationS: 23, seed: 6 }).trace;
  const off = a1.t.at(-1) + 1 / 30, cat = (k) => [...a1[k], ...a2[k]];
  const a = analyzeTrace({ t: [...a1.t, ...a2.t.map((x) => x + off)], r: cat('r'), g: cat('g'), b: cat('b') });
  assert.notEqual(a.grade, 'high');
  if (a.grade !== 'rejected') assert.ok(a.hr >= 64 && a.hr <= 80, `hr ${a.hr}`);
});

test('head moving for 40% of the reading: grade capped at low, RR and PRV withheld for quality', () => {
  const { trace, truth } = synthTrace({ rois: 3, noise: 0.05, seed: 2 });
  const a = analyzeTrace({ ...trace, stats: { motionFrac: 0.4 } });
  assert.equal(a.grade, 'low');
  assert.ok(a.flags.includes('motion'));
  assert.ok(Math.abs(a.hr - truth.hr) <= 1.5, 'the estimate itself is still computed, for display as an estimate only');
  assert.equal(a.rr, null); assert.equal(a.rrReason, 'quality');
  assert.equal(a.hrv, null); assert.equal(a.prvReason, 'quality');
});

test('sudden lighting change (+8% at 20 s): HR within ±2 bpm', () => {
  for (const seed of [1, 2]) {
    const { trace, truth } = synthTrace({ seed });
    const step = (k) => trace[k].map((v, i) => (trace.t[i] > 20 ? v * 1.08 : v));
    const a = analyzeTrace({ t: trace.t, r: step('r'), g: step('g'), b: step('b') });
    assert.ok(Math.abs(a.hr - truth.hr) <= 2, `seed ${seed}: ${a.hr}`);
  }
});

test('20% of frames dropped at random: HR within ±1.5 bpm, short drops are not gaps', () => {
  const { trace, truth } = synthTrace({ seed: 7 }), rand = mulberry32(99);
  const a = analyzeTrace(keep(trace, () => rand() > 0.2));
  assert.ok(Math.abs(a.hr - truth.hr) <= 1.5);
  assert.ok(!a.flags.includes('gaps'));
});

test('face lost twice for 1.2 s: gaps flagged and grade capped at low', () => {
  const { trace } = synthTrace({ seed: 8, durationS: 45 });
  const a = analyzeTrace(keep(trace, (t) => !(t > 10 && t < 11.2) && !(t > 30 && t < 31.2)));
  assert.ok(a.flags.includes('gaps'), a.flags.join());
  assert.ok(['low', 'rejected'].includes(a.grade));
});

test('face missing for a quarter of the reading: rejected', () => {
  const { trace } = synthTrace({ seed: 8, durationS: 45 });
  const a = analyzeTrace(keep(trace, (t) => Math.floor(t / 3) % 4 !== 1)); // 3 s out of every 12 s
  assert.equal(a.grade, 'rejected');
  assert.ok(a.flags.includes('gaps-severe'));
});

test('over-exposed skin is reported (saturated flag)', () => {
  const { trace } = synthTrace({ seed: 1 });
  assert.ok(analyzeTrace({ ...trace, stats: { satFrac: 0.2 } }).flags.includes('saturated'));
});

test('missing beats (3 s with no pulse) and false peaks (spikes): PRV is withheld or still within 15%', () => {
  for (const seed of [1, 2, 3]) {
    const { trace, truth } = synthTrace({ seed, rois: 3, noise: 0.04 });
    const flat = (c) => ({ r: c.r.map((v, i) => (trace.t[i] > 20 && trace.t[i] < 23 ? c.r[i - (i % 2)] : v)), g: c.g, b: c.b }); // pulse frozen
    const spikes = (c) => ({ ...c, g: c.g.map((v, i) => (i % 211 === 50 ? v * 1.03 : v)) }); // sharp single-frame green spikes
    for (const f of [flat, spikes]) {
      const rois = Object.fromEntries(Object.entries(trace.rois).map(([k, c]) => [k, f(c)]));
      const avg = (ch) => trace.t.map((_, i) => Object.values(rois).reduce((s, c) => s + c[ch][i], 0) / 3);
      const a = analyzeTrace({ t: trace.t, r: avg('r'), g: avg('g'), b: avg('b'), rois });
      if (a.hrv) assert.ok(Math.abs(a.hrv.rmssdMs - truth.rmssdMs) <= 0.15 * truth.rmssdMs, `${f.name} seed ${seed}: ${a.hrv.rmssdMs} vs ${truth.rmssdMs}`);
      else assert.ok(a.prvReason);
    }
  }
});

test('breathing needs at least 3 breaths in the reading: 6/min over 25 s is withheld with a reason', () => {
  const { a } = run({ rr: 6, durationS: 25, seed: 2 });
  assert.equal(a.rr, null);
  assert.ok(['too-short', 'no-rhythm'].includes(a.rrReason), a.rrReason);
});

test('every withheld RR or PRV carries a reason; the waveform is the analysed signal', () => {
  for (const o of [{}, { pulse: false }, { durationS: 12 }, { noise: 0.3, rois: 3 }]) {
    const { a } = run({ seed: 4, ...o });
    if (a.rr == null) assert.ok(a.rrReason, JSON.stringify(o));
    if (a.hrv == null) assert.ok(a.prvReason, JSON.stringify(o));
  }
  const { a } = run({ seed: 4 });
  assert.ok(a.wave.x.length >= 290 && a.wave.x.length <= 301, `10 s at 30 Hz, got ${a.wave.x.length}`);
  assert.ok(Math.max(...a.wave.x.map(Math.abs)) === 1);
});
