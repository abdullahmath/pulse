// Synthetic rPPG traces with known ground truth, for testing the DSP core.
// Model (after Wang 2017): C_c(t) = I(t) * skin_c * (1 - a * u_c * am(t) * w(phase(t))) + noise_c
//   I(t): common-mode illumination (drift, random head-motion bumps, optional periodic motion)
//   u: relative pulsatile strength per channel (green strongest), am: respiratory amplitude modulation
//   phase: integral of instantaneous HR, which carries respiratory sinus arrhythmia (RSA).
// shortcut: motion is purely multiplicative intensity change; real motion also shifts ROI and specular light. Real traces needed.

export function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gaussian = (rand) => Math.sqrt(-2 * Math.log(rand() || 1e-12)) * Math.cos(2 * Math.PI * rand());

export function synthTrace({
  hr = 70, rr = 15, rsaBpm = 4, fps = 30, durationS = 60, jitterMs = 2, pulseAmp = 0.004, noise = 0.05,
  ampMod = 0.15, drift = 0.03, bumps = 0, motionHz = 0, motionAmp = 0, skin = [180, 130, 110], seed = 1, pulse = true, rois = 0,
} = {}) {
  const rand = mulberry32(seed), u = [0.33 / 0.77, 1, 0.53 / 0.77], fr = rr / 60;
  const phase = (t) => 2 * Math.PI * (hr * t / 60 + (rsaBpm / 60) * (1 - Math.cos(2 * Math.PI * fr * t)) / (2 * Math.PI * fr));
  const wave = (ph) => Math.cos(ph) + 0.35 * Math.cos(2 * ph - 0.8);
  const events = Array.from({ length: Math.round(bumps * durationS / 10) }, () => ({
    at: rand() * durationS, width: 0.3 + rand() * 0.9, amp: (rand() < 0.5 ? -1 : 1) * (0.02 + rand() * 0.04),
  }));
  const n = Math.round(durationS * fps), t = [], r = [], g = [], b = [];
  // rois > 0: that many skin regions share light and pulse but each has its own sensor noise (separate generator,
  // so traces without rois are unchanged). The combined channels are then the regions' average, as in the app.
  const roiRand = Array.from({ length: rois }, (_, k) => mulberry32(seed * 7919 + k + 1)), roiCh = roiRand.map(() => ({ r: [], g: [], b: [] }));
  for (let k = 0; k < n; k++) {
    const tk = Math.max(0, k / fps + (jitterMs / 1000) * gaussian(rand));
    let I = 1 + drift * Math.sin(2 * Math.PI * 0.03 * tk) + motionAmp * Math.sin(2 * Math.PI * motionHz * tk);
    for (const e of events) I += e.amp * Math.exp(-0.5 * ((tk - e.at) / e.width) ** 2);
    const p = pulse ? pulseAmp * (1 + ampMod * Math.sin(2 * Math.PI * fr * tk)) * wave(phase(tk)) : 0;
    t.push(tk);
    const clean = [0, 1, 2].map((c) => I * skin[c] * (1 - p * u[c]));
    if (!rois) { r.push(clean[0] + noise * gaussian(rand)); g.push(clean[1] + noise * gaussian(rand)); b.push(clean[2] + noise * gaussian(rand)); continue; }
    roiCh.forEach((ch, k) => { ch.r.push(clean[0] + noise * gaussian(roiRand[k])); ch.g.push(clean[1] + noise * gaussian(roiRand[k])); ch.b.push(clean[2] + noise * gaussian(roiRand[k])); });
    for (const [c, arr] of [['r', r], ['g', g], ['b', b]]) arr.push(roiCh.reduce((s, ch) => s + ch[c][k], 0) / rois);
  }
  // jitter can reorder neighbours; keep samples paired with their timestamps
  const idx = t.map((_, i) => i).sort((a, c) => t[a] - t[c]);
  const trace = { t: idx.map((i) => t[i]), r: idx.map((i) => r[i]), g: idx.map((i) => g[i]), b: idx.map((i) => b[i]) };
  if (rois) trace.rois = Object.fromEntries(roiCh.map((ch, k) => [`roi${k}`, { r: idx.map((i) => ch.r[i]), g: idx.map((i) => ch.g[i]), b: idx.map((i) => ch.b[i]) }]));

  // ground-truth beats: times where phase crosses a multiple of 2π (1 ms search grid)
  const beats = [];
  let prev = 0;
  for (let ms = 1; ms <= durationS * 1000; ms++) {
    const c = Math.floor(phase(ms / 1000) / (2 * Math.PI));
    if (c > prev) { beats.push(ms / 1000); prev = c; }
  }
  const ibi = beats.slice(1).map((x, i) => x - beats[i]), d = ibi.slice(1).map((x, i) => x - ibi[i]);
  const mIbi = ibi.reduce((s, x) => s + x, 0) / ibi.length;
  const truth = {
    hr: pulse ? 60 / mIbi : null, rr: pulse ? rr : null,
    rmssdMs: pulse ? Math.sqrt(d.reduce((s, x) => s + x * x, 0) / d.length) * 1000 : null,
    sdnnMs: pulse ? Math.sqrt(ibi.reduce((s, x) => s + (x - mIbi) ** 2, 0) / ibi.length) * 1000 : null,
  };
  return { trace, truth };
}
