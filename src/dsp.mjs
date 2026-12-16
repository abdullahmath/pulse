// rPPG signal-processing core (Phase 0 spike). Pure functions, no dependencies; runs in browser and Node.
// Methods: GREEN (Verkruysse 2008), CHROM (de Haan & Jeanne 2013), POS (Wang et al. 2017).

export const DSP_VERSION = '0.3.0';
export const HR_BAND = [0.7, 3.5]; // Hz = 42–210 bpm
export const RR_BAND = [0.1, 0.5]; // Hz = 6–30 breaths/min

// Provisional grading thresholds. Set from synthetic data only; must be re-tuned on real recorded traces.
// Evidence for each one is in docs/rppg/SIGNAL_PROCESSING_REPORT.md. None of them depends on a frame-rate target:
// synthetic tests show HR error ≤ 0.15 bpm from 15 to 30 fps, so sampling is judged by gaps and the 15 fps floor instead.
export const GRADE = {
  highSnr: 3, medSnr: 0, lowSnr: -3, highSpread: 5, medSpread: 10, rejectSpread: 15,
  minFps: 14, // a 15 fps camera measures 14.9–15.1 with timestamp jitter; HR accuracy is verified down to 15 fps only
  hrAgreeBpm: 5, // spectral HR vs autocorrelation HR must agree (a consistency check: both come from the same signal)
  // A low reading needs this many of its 4 non-overlapping quarters to find the same HR (±hrAgreeBpm). Noise can win one
  // spectral peak over the whole reading; it rarely repeats in independent quarters. 20,000 held-out noise traces: shown
  // 1.25% → 0.19%; weakest true pulses kept 88%, none wrong (docs/production-readiness/RPPG_VALIDATION.md).
  lowQuarters: 3,
  gapFrac: 0.05, gapReject: 0.2, motionFrac: 0.25, // share of the reading lost to gaps / spent moving
  rrSnr: 6, rrAgree: 3, rrProminence: 0.09, rrCycles: 3,
  // PRV: beat-timing noise (measured from independent skin regions) must stay below half the RMSSD it would inflate.
  // RMSSD_measured² ≈ RMSSD_true² + noise², so a ratio ≤ 0.4 bounds the upward bias near 8%. 0.5 let through 3/65 synthetic
  // values off by 17–28% (the floor estimate reads slightly low near the limit), so the margin is deliberate.
  prvNoiseRatio: 0.4, prvMaxRejectedPct: 20, prvMinPairs: 20,
  // Kept from v0.1, not lowered: synthetic data says beat timing is noise-limited, not rate-limited, but it does not model
  // exposure smear at low frame rates or capture-time errors shared by all regions (invisible to the timing check above).
  // Revisit only with paired camera + ECG/chest-strap recordings below 28 fps.
  prvMinFps: 28,
};
// GREEN is computed as a baseline only: it has no defence against common-mode motion/illumination,
// so it can lock onto motion with a high SNR (seen in synthetic periodic-motion tests).
export const SELECTABLE = ['pos', 'chrom'];

const mean = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / a.length; };
const std = (a, m = mean(a)) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2; return Math.sqrt(s / a.length); };
export const median = (a) => {
  const s = Float64Array.from(a).sort(), n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN;
};
const quantile = (a, q) => { const s = Float64Array.from(a).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };

/** Linear interpolation of samples (t seconds, ascending) onto a uniform grid at fs Hz. */
export function resample(t, x, fs) {
  const t0 = t[0], n = Math.floor((t[t.length - 1] - t0) * fs) + 1, y = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const ti = t0 + i / fs;
    while (j < t.length - 2 && t[j + 1] < ti) j++;
    const dt = t[j + 1] - t[j], w = dt > 0 ? Math.min(Math.max((ti - t[j]) / dt, 0), 1) : 0;
    y[i] = x[j] + (x[j + 1] - x[j]) * w;
  }
  return y;
}

function movingMean(x, l) {
  const n = x.length, c = new Float64Array(n + 1), y = new Float64Array(n), h = Math.floor(l / 2);
  for (let i = 0; i < n; i++) c[i + 1] = c[i] + x[i];
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - h), b = Math.min(n, i + h + 1); y[i] = (c[b] - c[a]) / (b - a); }
  return y;
}

// --- Butterworth filters as cascaded biquads (RBJ bilinear design), applied forward-backward (zero phase).
function biquad(type, fc, fs, Q) {
  const w0 = 2 * Math.PI * fc / fs, c = Math.cos(w0), al = Math.sin(w0) / (2 * Q), a0 = 1 + al;
  const b = type === 'low' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : [(1 + c) / 2, -(1 + c), (1 + c) / 2];
  return { b0: b[0] / a0, b1: b[1] / a0, b2: b[2] / a0, a1: -2 * c / a0, a2: (1 - al) / a0 };
}
function butterSections(type, fc, fs, order) {
  const s = [];
  for (let k = 0; k < order / 2; k++) s.push(biquad(type, fc, fs, 1 / (2 * Math.sin((2 * k + 1) * Math.PI / (2 * order)))));
  return s;
}
function runSections(x, secs) {
  const y = Float64Array.from(x);
  for (const s of secs) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < y.length; i++) {
      const x0 = y[i], v = s.b0 * x0 + s.b1 * x1 + s.b2 * x2 - s.a1 * y1 - s.a2 * y2;
      x2 = x1; x1 = x0; y2 = y1; y1 = v; y[i] = v;
    }
  }
  return y;
}
/** Zero-phase Butterworth bandpass (order per direction, must be even). Odd-reflection padding limits edge transients. */
export function bandpass(x, lo, hi, fs, order = 4) {
  const secs = [...butterSections('high', lo, fs, order), ...butterSections('low', hi, fs, order)];
  const n = x.length, pad = Math.min(n - 1, Math.round(3 * fs / lo)), ext = new Float64Array(n + 2 * pad);
  for (let i = 0; i < pad; i++) { ext[i] = 2 * x[0] - x[pad - i]; ext[n + pad + i] = 2 * x[n - 1] - x[n - 2 - i]; }
  ext.set(x, pad);
  let y = runSections(ext, secs).reverse();
  y = runSections(y, secs).reverse();
  return y.slice(pad, pad + n);
}

// --- Spectrum
function fftMagSq(input) { // input length must be a power of 2; returns |X|^2 for bins 0..N/2
  const n = input.length, re = Float64Array.from(input), im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const tmp = re[i]; re[i] = re[j]; re[j] = tmp; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
  const out = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) out[k] = re[k] * re[k] + im[k] * im[k];
  return out;
}

/** Hann-windowed periodogram (segSec null) or Welch average (50% overlap), zero-padded to >= nfft. */
export function psd(x, fs, { nfft = 4096, segSec = null } = {}) {
  const n = x.length, seg = segSec ? Math.min(n, Math.round(segSec * fs)) : n, hop = Math.max(1, Math.floor(seg / 2));
  let N = 1; while (N < Math.max(nfft, seg)) N <<= 1;
  const w = new Float64Array(seg);
  for (let i = 0; i < seg; i++) w[i] = seg > 1 ? 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (seg - 1)) : 1;
  const p = new Float64Array(N / 2 + 1);
  let count = 0;
  for (let s = 0; s + seg <= n; s += hop) {
    const buf = new Float64Array(N), m = mean(x.subarray(s, s + seg));
    for (let i = 0; i < seg; i++) buf[i] = (x[s + i] - m) * w[i];
    const P = fftMagSq(buf);
    for (let k = 0; k < p.length; k++) p[k] += P[k];
    count++;
    if (seg === n) break;
  }
  for (let k = 0; k < p.length; k++) p[k] /= count;
  const f = new Float64Array(p.length);
  for (let k = 0; k < f.length; k++) f[k] = k * fs / N;
  return { f, p };
}

/** Highest spectral peak in [lo, hi] Hz, refined by parabolic interpolation. */
export function peakInBand({ f, p }, lo, hi) {
  let k0 = -1, best = -Infinity;
  for (let k = 1; k < f.length - 1; k++) if (f[k] >= lo && f[k] <= hi && p[k] > best) { best = p[k]; k0 = k; }
  if (k0 < 0) return { freq: NaN, power: 0, prominence: 0 };
  const a = p[k0 - 1], b = p[k0], c = p[k0 + 1], d = a - 2 * b + c;
  const off = d !== 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / d)) : 0;
  let total = 0;
  for (let k = 0; k < f.length; k++) if (f[k] >= lo && f[k] <= hi) total += p[k];
  return { freq: f[k0] + off * (f[1] - f[0]), power: b, prominence: total > 0 ? b / total : 0 };
}

/** SNR (dB) in the style of de Haan 2013: power near f0 and 2*f0 vs the rest of 0.6–4 Hz. */
export function snrDb({ f, p }, f0, halfWidth = 0.15) {
  let s = 0, nz = 0;
  for (let k = 0; k < f.length; k++) {
    if (f[k] < 0.6 || f[k] > 4) continue;
    if (Math.abs(f[k] - f0) <= halfWidth || Math.abs(f[k] - 2 * f0) <= 2 * halfWidth) s += p[k]; else nz += p[k];
  }
  return nz > 0 && s > 0 ? 10 * Math.log10(s / nz) : -Infinity;
}

// --- Pulse extraction. Inputs are uniformly sampled raw channel means; outputs are unfiltered pulse signals.
export function green(r, g, b) {
  const m = mean(g), y = new Float64Array(g.length);
  for (let i = 0; i < g.length; i++) y[i] = -(g[i] / m - 1); // blood absorbs green: intensity falls as volume rises
  return y;
}

export function pos(r, g, b, fs, winSec = 1.6) {
  const n = r.length, l = Math.max(2, Math.round(winSec * fs)), H = new Float64Array(n);
  const s1 = new Float64Array(l), s2 = new Float64Array(l);
  for (let m = 0; m + l <= n; m++) {
    const mr = mean(r.subarray(m, m + l)), mg = mean(g.subarray(m, m + l)), mb = mean(b.subarray(m, m + l));
    for (let i = 0; i < l; i++) {
      const R = r[m + i] / mr, G = g[m + i] / mg, B = b[m + i] / mb;
      s1[i] = G - B; s2[i] = -2 * R + G + B;
    }
    const sd2 = std(s2), alpha = sd2 > 0 ? std(s1) / sd2 : 0;
    let hm = 0;
    for (let i = 0; i < l; i++) hm += s1[i] + alpha * s2[i];
    hm /= l;
    for (let i = 0; i < l; i++) H[m + i] += s1[i] + alpha * s2[i] - hm;
  }
  return H;
}

export function chrom(r, g, b, fs, winSec = 1.6) {
  const n = r.length, l = Math.max(2, Math.round(winSec * fs));
  const mr = movingMean(r, l), mg = movingMean(g, l), mb = movingMean(b, l);
  const X = new Float64Array(n), Y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const R = r[i] / mr[i], G = g[i] / mg[i], B = b[i] / mb[i];
    X[i] = 3 * R - 2 * G; Y[i] = 1.5 * R + G - 1.5 * B;
  }
  const Xf = bandpass(X, ...HR_BAND, fs), Yf = bandpass(Y, ...HR_BAND, fs), S = new Float64Array(n);
  const hop = Math.max(1, Math.floor(l / 2));
  for (let m = 0; m + l <= n; m += hop) {
    const xs = Xf.subarray(m, m + l), ys = Yf.subarray(m, m + l), sy = std(ys), alpha = sy > 0 ? std(xs) / sy : 0;
    for (let i = 0; i < l; i++) S[m + i] += (xs[i] - alpha * ys[i]) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (l - 1)));
  }
  return S;
}

export const METHODS = { pos, chrom, green };

/**
 * Skin-colour check on a box's mean RGB: skin is red-dominant with real chroma; hair, walls and washed-out
 * (over-exposed) patches are near grey. No absolute brightness floor, so darker skin tones are not excluded.
 * shortcut: heuristic tuned on one real recording + literature colour rules; replace with a learned skin mask in Phase 1.
 */
export function isSkinColor([r, g, b]) {
  return r > 40 && r > g && r > b && r - g > 0.08 * r && Math.max(r, g, b) - Math.min(r, g, b) > 15;
}

const channelMeans = (c) => [mean(c.r), mean(c.g), mean(c.b)];
const averageOf = (arrs) => arrs[0].map((_, i) => arrs.reduce((s, a) => s + a[i], 0) / arrs.length);

/** HR per sliding window (median is robust to a few corrupted windows). */
export function slidingHr(bvp, fs, winSec = 10, hopSec = 1) {
  const l = Math.round(winSec * fs), h = Math.max(1, Math.round(hopSec * fs)), hrs = [], snrs = [];
  const one = (seg) => { const sp = psd(seg, fs), pk = peakInBand(sp, ...HR_BAND); hrs.push(pk.freq * 60); snrs.push(snrDb(sp, pk.freq)); };
  for (let s = 0; s + l <= bvp.length; s += h) one(bvp.subarray(s, s + l));
  if (!hrs.length) one(bvp);
  return { hr: median(hrs), snrDb: median(snrs), spreadBpm: quantile(hrs, 0.75) - quantile(hrs, 0.25), hrWindows: hrs };
}

/** Beat peaks on a bandpassed BVP. Greedy tallest-first with a minimum spacing of half the expected period. */
export function detectBeats(bvp, fs, hrBpm) {
  const n = bvp.length, minDist = Math.max(1, Math.floor(0.5 * fs * 60 / hrBpm)), cand = [];
  for (let i = 1; i < n - 1; i++) if (bvp[i] > 0 && bvp[i] > bvp[i - 1] && bvp[i] >= bvp[i + 1]) cand.push(i);
  cand.sort((a, b) => bvp[b] - bvp[a]);
  const blocked = new Uint8Array(n), peaks = [];
  for (const i of cand) {
    if (blocked[i]) continue;
    peaks.push(i);
    for (let j = Math.max(0, i - minDist); j <= Math.min(n - 1, i + minDist); j++) blocked[j] = 1;
  }
  peaks.sort((a, b) => a - b);
  return peaks.map((i) => refinePeak(bvp, i, fs));
}

// Sub-frame peak timing: maximise a Catmull-Rom cubic through neighbouring samples (1/50-frame steps).
// At 30 fps a frame is 33 ms, far too coarse for HRV; parabolic fits are biased by pulse-shape asymmetry.
function refinePeak(x, i, fs) {
  const at = (k) => x[Math.min(x.length - 1, Math.max(0, k))];
  const cr = (k, u) => {
    const p0 = at(k - 1), p1 = at(k), p2 = at(k + 1), p3 = at(k + 2);
    return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
  };
  let bestPos = i, bestVal = x[i];
  for (let s = -50; s < 50; s++) {
    const pos = i + s / 50, k = Math.floor(pos), v = cr(k, pos - k);
    if (v > bestVal) { bestVal = v; bestPos = pos; }
  }
  return { t: bestPos / fs, amp: bestVal };
}

/** Inter-beat intervals (s) with a local-median outlier flag (±20% of the 5-beat median). */
export function cleanIbis(beats) {
  const ibi = [];
  for (let i = 1; i < beats.length; i++) ibi.push(beats[i].t - beats[i - 1].t);
  const ok = ibi.map((v, i) => { const lm = median(ibi.slice(Math.max(0, i - 2), i + 3)); return Math.abs(v - lm) <= 0.2 * lm; });
  return { ibi, ok };
}

export function hrvStats(ibi, ok) {
  const valid = ibi.filter((_, i) => ok[i]), d = [];
  for (let i = 1; i < ibi.length; i++) if (ok[i] && ok[i - 1]) d.push(ibi[i] - ibi[i - 1]);
  if (valid.length < 10 || d.length < 8) return null;
  return {
    rmssdMs: Math.sqrt(mean(d.map((x) => x * x))) * 1000,
    sdnnMs: std(valid) * 1000,
    meanHr: 60 / mean(valid),
    beats: ibi.length + 1,
    rejectedPct: 100 * (1 - valid.length / ibi.length),
  };
}

/** Respiration rate from respiratory-induced frequency (RIFV) and amplitude (RIAV) variation of the pulse. */
export function respiration(beats, ibiInfo) {
  if (beats.length < 12) return null;
  const tb = [], fv = [], av = [];
  for (let i = 1; i < beats.length; i++) if (ibiInfo.ok[i - 1]) { tb.push(beats[i].t); fv.push(ibiInfo.ibi[i - 1]); av.push(beats[i].amp); }
  if (tb.length < 10 || tb[tb.length - 1] - tb[0] < 15) return null;
  const est = (series) => {
    const y = bandpass(resample(tb, series, 4), ...RR_BAND, 4, 2);
    const pk = peakInBand(psd(y, 4, { nfft: 1024 }), ...RR_BAND);
    return { rr: pk.freq * 60, prominence: pk.prominence };
  };
  const parts = { rifv: est(fv), riav: est(av) };
  const best = parts.rifv.prominence >= parts.riav.prominence ? 'rifv' : 'riav';
  // A clean pulse with no breathing rhythm still has a highest peak; require it to stand out
  // (synthetic: no breathing ≤ 0.08, real breathing ≥ 0.10).
  if (parts[best].prominence < GRADE.rrProminence) return { rr: null, source: null, parts, noRhythm: true };
  return { rr: parts[best].rr, source: best, parts };
}

const RANK = ['rejected', 'low', 'medium', 'high'];
const capAt = (grade, max) => RANK[Math.min(RANK.indexOf(grade), RANK.indexOf(max))];

function gradeOf({ snr, spread, fps, flags }) {
  if (flags.includes('too-short') || flags.includes('gaps-severe') || fps < GRADE.minFps || !Number.isFinite(snr) || spread > GRADE.rejectSpread) return 'rejected';
  let g = 'rejected';
  if (snr >= GRADE.highSnr && spread <= GRADE.highSpread) g = 'high';
  else if (snr >= GRADE.medSnr && spread <= GRADE.medSpread) g = 'medium';
  else if (snr >= GRADE.lowSnr) g = 'low';
  // Independent evidence can only lower the grade, never raise it.
  for (const f of ['hr-disagree', 'gaps', 'motion']) if (flags.includes(f)) g = capAt(g, 'low');
  return g;
}

/** How many of the signal's 4 non-overlapping quarters find the same HR (within GRADE.hrAgreeBpm) as the whole. */
function quarterAgreement(bvp, fs, hr) {
  const n = bvp.length, len = Math.floor(n / 4);
  let agree = 0;
  for (let q = 0; q < 4; q++) {
    const s = Math.floor(q * n / 4);
    if (Math.abs(slidingHr(bvp.subarray(s, s + len), fs).hr - hr) <= GRADE.hrAgreeBpm) agree++;
  }
  return agree;
}

/** HR from the strongest autocorrelation peak within the HR band: a second estimate, found differently from the spectral peak. */
export function acfHr(x, fs) {
  const n = x.length, lo = Math.floor(fs * 60 / 210), hi = Math.min(n - 2, Math.ceil(fs * 60 / 42));
  let e = 0; for (let i = 0; i < n; i++) e += x[i] * x[i];
  if (!(e > 0) || hi <= lo + 1) return { hr: NaN, periodicity: 0 };
  const ac = new Float64Array(hi + 2);
  for (let L = lo - 1; L <= hi + 1; L++) { let s = 0; for (let i = 0; i + L < n; i++) s += x[i] * x[i + L]; ac[L] = s / e; }
  let best = lo;
  for (let L = lo; L <= hi; L++) if (ac[L] > ac[best] && ac[L] >= ac[L - 1] && ac[L] >= ac[L + 1]) best = L;
  const a = ac[best - 1], b = ac[best], c = ac[best + 1], d = a - 2 * b + c, off = d !== 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / d)) : 0;
  return { hr: 60 * fs / (best + off), periodicity: b };
}

/** Gaps in the timestamps (face briefly lost, frames dropped): interpolation fills them with straight lines. */
function samplingGaps(dts) {
  const md = median(dts), limit = Math.max(0.25, 3 * md);
  let lost = 0, maxGap = 0;
  for (const d of dts) if (d > limit) { lost += d - md; maxGap = Math.max(maxGap, d); }
  return { lost, maxGap };
}

/**
 * Sudden frame-to-frame jumps in colour (specular flashes, quick head turns, exposure steps): times (s from start).
 * A jump counts when it exceeds 8 robust standard deviations of all frame-to-frame changes, which sensor noise and the
 * pulse itself never reach. Same jump in every region, so the cross-region timing check cannot see these.
 */
export function colourJumps(t, src) {
  const n = t.length, jump = new Float64Array(n - 1);
  const means = ['r', 'g', 'b'].map((k) => mean(src[k]));
  for (let i = 1; i < n; i++) {
    let m = 0;
    for (let c = 0; c < 3; c++) { const k = 'rgb'[c]; m = Math.max(m, Math.abs(src[k][i] - src[k][i - 1]) / means[c]); }
    jump[i - 1] = m;
  }
  const med = median(jump), sigma = median(Array.from(jump, (v) => Math.abs(v - med))) * 1.4826, out = [];
  for (let i = 0; i < jump.length; i++) if (jump[i] > med + 8 * sigma && jump[i] > 0.002) out.push(t[i + 1] - t[0]);
  return out;
}

/** Narrow-band beat detection around the HR fundamental (timing noise scales with noise bandwidth). */
function beatsOf(raw, fs, hr) {
  const f0 = hr / 60, narrow = bandpass(raw, Math.max(0.5, f0 - 0.6), Math.min(fs / 2 - 0.5, f0 + 0.6), fs);
  return detectBeats(narrow, fs, hr);
}

/**
 * Beat-timing noise of the averaged signal, measured instead of assumed: each skin region is processed alone, matching
 * beats are paired across regions, and the spread of their time differences (minus the constant transit offset)
 * estimates each region's timing noise. Averaging k regions divides the noise variance by k.
 * Returns the RMSSD noise floor (ms): white timing noise σ adds 6σ² to the variance of successive IBI differences.
 * shortcut: assumes noise independent between regions; common-mode motion is not seen here (it is graded separately).
 */
export function prvNoiseFloorMs(regionRaws, fs, hr) {
  const beatSets = regionRaws.map((raw) => beatsOf(raw, fs, hr).map((b) => b.t)), tol = 0.3 * 60 / hr, vars = [];
  let pairs = 0;
  for (let a = 0; a < beatSets.length; a++) for (let b = a + 1; b < beatSets.length; b++) {
    const B = beatSets[b], diffs = [];
    let j = 0;
    for (const ta of beatSets[a]) {
      while (j < B.length - 1 && Math.abs(B[j + 1] - ta) <= Math.abs(B[j] - ta)) j++;
      if (B.length && Math.abs(B[j] - ta) <= tol) diffs.push(B[j] - ta);
    }
    if (diffs.length < GRADE.prvMinPairs) continue;
    const m = median(diffs), mad = median(diffs.map((d) => Math.abs(d - m))) * 1.4826; // robust to a few mismatched beats
    vars.push((mad * mad) / 2); // var(tA − tB) = σA² + σB²
    pairs += diffs.length;
  }
  if (!vars.length) return null;
  const sigmaRegion2 = mean(vars), sigmaAvg2 = sigmaRegion2 / beatSets.length;
  return { floorMs: Math.sqrt(6 * sigmaAvg2) * 1000, timingNoiseMs: Math.sqrt(sigmaAvg2) * 1000, pairs };
}

/** Normalised last `seconds` of a signal plus the beat times inside it, for drawing the real waveform. */
function waveTail(x, fs, beats, seconds = 10) {
  const i0 = Math.max(0, x.length - Math.round(seconds * fs)), seg = x.subarray(i0);
  let m = 0; for (const v of seg) m = Math.max(m, Math.abs(v));
  const t0 = i0 / fs;
  return { fs, x: Array.from(seg, (v) => (m ? Math.round((v / m) * 1000) / 1000 : 0)),
    beats: (beats ?? []).filter((b) => b.t >= t0).map((b) => Math.round((b.t - t0) * 1000) / 1000) };
}

/**
 * Full analysis of a trace {t: seconds[], r: [], g: [], b: []} of per-frame ROI mean colors.
 * Optional trace.rois (per-region channels) and trace.stats {luma, satFrac, motionFrac, droppedFrac}.
 * Returns HR for every method, the chosen method (best median window SNR), grade with the reasons behind it, RR and
 * PRV only when their own conditions hold (each with a reason code when withheld), and the analysed waveform.
 */
export function analyzeTrace(trace, { fs = 30 } = {}) {
  const t = Float64Array.from(trace.t), n = t.length, flags = [];
  if (n < 3) return { version: DSP_VERSION, grade: 'rejected', flags: ['too-short'], rrReason: 'too-short', prvReason: 'too-short' };
  const durationS = t[n - 1] - t[0], dts = new Float64Array(n - 1);
  for (let i = 1; i < n; i++) dts[i - 1] = t[i] - t[i - 1];
  const fps = (n - 1) / durationS, jitterMs = std(dts) * 1000, gaps = samplingGaps(dts), gapFrac = gaps.lost / durationS;
  if (durationS < 20) flags.push('too-short');
  if (fps < 20) flags.push('low-fps'); // informational: HR accuracy holds to 15 fps; more light often raises the rate
  if (gapFrac > GRADE.gapReject) flags.push('gaps-severe');
  else if (gapFrac > GRADE.gapFrac || gaps.maxGap > 1) flags.push('gaps');
  if (trace.stats?.motionFrac > GRADE.motionFrac) flags.push('motion');
  if (trace.stats?.satFrac > 0.05) flags.push('saturated');
  if (trace.stats?.luma != null && trace.stats.luma < 60) flags.push('low-light');

  // Non-skin boxes (hair, background, glare) carry no pulse and dilute the average: use skin boxes only.
  let src = trace, roisUsed = null, skin = [];
  if (trace.rois) {
    skin = Object.entries(trace.rois).filter(([, c]) => isSkinColor(channelMeans(c)));
    if (skin.length) {
      roisUsed = skin.map(([k]) => k);
      src = { r: averageOf(skin.map(([, c]) => c.r)), g: averageOf(skin.map(([, c]) => c.g)), b: averageOf(skin.map(([, c]) => c.b)) };
    } else flags.push('no-skin-roi');
  }
  // Uniform grid for filtering. Linear interpolation, not new information: the camera's own rate is reported as `fps`.
  const R = resample(t, src.r, fs), G = resample(t, src.g, fs), B = resample(t, src.b, fs);
  const methods = {};
  let method = null;
  for (const [name, fn] of Object.entries(METHODS)) {
    const raw = fn(R, G, B, fs), bvp = bandpass(raw, ...HR_BAND, fs);
    methods[name] = { raw, bvp, ...slidingHr(bvp, fs) };
    if (SELECTABLE.includes(name) && (!method || methods[name].snrDb > methods[method].snrDb)) method = name;
  }
  const best = methods[method];
  const acf = acfHr(best.bvp, fs), hrAgreeBpm = Math.abs(acf.hr - best.hr);
  if (!(hrAgreeBpm <= GRADE.hrAgreeBpm)) flags.push('hr-disagree');
  let grade = gradeOf({ snr: best.snrDb, spread: best.spreadBpm, fps, flags });
  if (grade === 'low' && quarterAgreement(best.bvp, fs, best.hr) < GRADE.lowQuarters) { flags.push('hr-inconsistent'); grade = 'rejected'; }

  let rr = null, hrv = null, beats = null, noise = null, rrReason = null, prvReason = null;
  if (grade === 'high' || grade === 'medium') {
    beats = beatsOf(best.raw, fs, best.hr);
    const ibiInfo = cleanIbis(beats);
    // Intervals within 1 s of a colour jump are distorted by the filter's response to it: not used for PRV.
    const jumps = colourJumps(t, src);
    if (jumps.length) {
      flags.push('artifacts');
      ibiInfo.ok = ibiInfo.ok.map((ok, i) => ok && !jumps.some((j) => j > beats[i].t - 1 && j < beats[i + 1].t + 1));
    }
    rr = respiration(beats, ibiInfo);
    // Weak pulses can give two wrong but agreeing RR estimates, so RR also needs a clean pulse.
    if (!rr) rrReason = 'too-short';
    else if (rr.noRhythm) { rrReason = 'no-rhythm'; rr = null; }
    else if (best.snrDb < GRADE.rrSnr) { rrReason = 'weak'; rr = null; }
    else if (rr.rr * (beats.at(-1).t - beats[0].t) / 60 < GRADE.rrCycles) { rrReason = 'too-short'; rr = null; } // < 3 breaths seen
    if (rr && Math.abs(rr.parts.rifv.rr - rr.parts.riav.rr) > GRADE.rrAgree) flags.push('rr-uncertain');

    hrv = hrvStats(ibiInfo.ibi, ibiInfo.ok);
    if (skin.length >= 2) {
      const raws = skin.map(([, c]) => METHODS[method](resample(t, c.r, fs), resample(t, c.g, fs), resample(t, c.b, fs), fs));
      noise = prvNoiseFloorMs(raws, fs, best.hr);
    }
    if (grade !== 'high') prvReason = 'quality';
    else if (fps < GRADE.prvMinFps) prvReason = 'low-fps';
    else if (!hrv) prvReason = 'too-few-beats';
    else if (hrv.rejectedPct > GRADE.prvMaxRejectedPct) prvReason = 'irregular';
    else if (!noise) prvReason = 'no-check';
    else if (noise.floorMs > GRADE.prvNoiseRatio * hrv.rmssdMs) prvReason = 'timing-noise';
    if (prvReason) hrv = null;
  } else {
    rrReason = prvReason = grade === 'rejected' ? 'rejected' : 'quality';
  }
  for (const [code, reason] of [['rr', rrReason], ['prv', prvReason]]) if (reason && reason !== 'rejected') flags.push(`${code}-${reason}`);

  const summary = {};
  for (const [k, v] of Object.entries(methods)) summary[k] = { hr: v.hr, snrDb: v.snrDb, spreadBpm: v.spreadBpm };
  return {
    version: DSP_VERSION, durationS, fps, jitterMs, roisUsed, method, hr: best.hr, snrDb: best.snrDb, spreadBpm: best.spreadBpm,
    hrWindows: best.hrWindows, methods: summary, rr: rr?.rr ?? null, rrSource: rr?.source ?? null, rrParts: rr?.parts ?? null,
    hrv, rrReason, prvReason, grade, flags,
    quality: {
      snrDb: best.snrDb, spreadBpm: best.spreadBpm, acfHr: acf.hr, hrAgreeBpm, periodicity: acf.periodicity, fps, jitterMs,
      gapFrac, maxGapS: gaps.maxGap, motionFrac: trace.stats?.motionFrac ?? null, droppedFrac: trace.stats?.droppedFrac ?? null,
      prvNoiseFloorMs: noise?.floorMs ?? null, prvTimingNoiseMs: noise?.timingNoiseMs ?? null,
    },
    wave: waveTail(best.bvp, fs, beats),
  };
}
