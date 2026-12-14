# Phase 0 Report: rPPG Signal-Processing Spike

Date: 2026-12-01 · DSP version 0.1.0 · Related: `../reverse-engineering/welltra/IMPLEMENTATION_BLUEPRINT.md` §11 (Phase 0)

## Goal
Prove that an independent, dependency-free signal-processing core can turn per-frame skin colour averages into heart rate (HR), breathing rate (RR) and HRV. It must also refuse to show a number when the signal is not good enough. Then measure it.

## What was built
| File | What it does |
|---|---|
| `src/dsp.mjs` | Core. Resampling, zero-phase Butterworth filters, FFT/Welch spectrum, POS, CHROM and GREEN pulse extraction, sliding-window HR, sub-frame beat timing, IBI cleaning, RMSSD/SDNN, RR (from pulse timing and amplitude), quality grade and flags. ~330 lines, no dependencies, same code in browser and Node |
| `src/synth.mjs` | Synthetic traces with known truth: HR, breathing-linked HR variation, noise, illumination drift, head-motion bumps, periodic motion, low fps, timestamp jitter |
| `test/dsp.test.mjs` | 14 tests (`npm test`) |
| `bench.mjs` | 10 synthetic scenarios + any recorded traces in `traces/` (`npm run bench`) |
| `index.html`, `recorder.mjs` | Browser recorder. Camera → 3 fixed skin boxes → mean colour per frame → result, plus a downloadable trace JSON. No images are stored or uploaded |
| `serve.mjs` | Local static server (`npm run serve` → http://localhost:5173) |

## Results

### Tests: 14/14 pass
They cover:
- Filter and spectrum correctness.
- HR accuracy within ±1.5 bpm from 48 to 180 bpm (3 seeds each).
- Motion robustness and 15 fps / 24 fps with jitter.
- RR within ±1.5/min from 8 to 24/min.
- RMSSD within ±15 ms.
- Rejection of noise-only and too-short traces.
- Withholding RR and HRV on weak signals.
- Determinism.

### Benchmark (synthetic, seed 11)
| Scenario | Grade | HR true → est | RR true → est | RMSSD true → est (ms) | Flags |
|---|---|---|---|---|---|
| Rest 72 bpm | high | 72.0 → 72.0 | 15 → 15.0 | 37 → 38 | — |
| Bradycardia 50 | high | 49.9 → 50.0 | 15 → 15.0 | 94 → 118 | — |
| Exercise 130 | high | 130.0 → 130.0 | 22 → 22.0 | 10 → 10 | — |
| Weak pulse + noise | high | 70.0 → 70.1 | 15 → withheld | 40 → withheld | rr-unreliable, hrv-unreliable |
| Periodic motion 1.6 Hz | high | 70.0 → 70.0 | 15 → 15.0 | 40 → 43 | rr-uncertain |
| Head-motion bumps | high | 70.0 → 70.0 | 15 → 15.0 | 40 → 40 | — |
| 15 fps phone | medium | 70.0 → 70.0 | 15 → 15.0 | withheld | low-fps |
| 24 fps + 10 ms jitter | medium | 70.0 → 70.0 | 15 → 15.0 | withheld | hrv-unreliable |
| Short 25 s | high | 70.0 → 70.0 | 15 → 14.7 | 41 → 41 | — |
| No pulse (noise only) | **rejected** | — | — | — | — |

Analysis of a 60 s trace takes ~30–50 ms in Node, so compute is not a constraint.

## What the spike found (and what changed because of it)
1. **GREEN is unsafe as a chooser.** Under periodic motion it reported 96 bpm instead of 70, with the *highest* SNR of all methods. The result is now picked from POS/CHROM only. GREEN stays as a reported baseline.
2. **RMSSD is biased upward by timing noise.** The first version was +6 ms at rest and +10 ms at 150 bpm. Two fixes cut most of that:
   - sub-frame peak timing with a cubic fit;
   - an HR-adaptive narrow filter (f0 ± 0.6 Hz) for beat timing only.

   A residual bias remains, largest at low HR (94 → 118 ms at 50 bpm). **HRV stays an "estimate" tier.** It is shown only when the grade is high, SNR ≥ 8 dB, fps ≥ 28, and ≤ 20% of beats are rejected.
3. **Weak signals can produce wrong RR estimates that agree with each other** (9.3 vs a true 15). Agreement alone is not a safety check. RR now also requires SNR ≥ 6 dB.
4. **Noise alone can look like a plausible heart rate** (69 bpm graded "low"). Traces whose 10 s windows disagree by more than 15 bpm (interquartile range) are now rejected.
5. Motion that only changes overall brightness is removed by POS/CHROM, as theory predicts.

## Verification status
| Item | Status |
|---|---|
| DSP correctness on synthetic data | ✅ 14 tests |
| Recorder page loads, no console errors, dark theme | ✅ Built-in browser |
| Recorder flow (start → record → stop camera → analyze → render) | ✅ With an injected synthetic video stream instead of a camera |
| Low-frame-rate rejection in a real browser loop | ✅ The preview pane throttles to ~1 fps; that trace was rejected with `low-fps` |
| Saved-trace analysis in browser + bad-file refusal | ✅ 84 bpm synthetic → 84.0 bpm, RR 14.1 |
| **Live 30 fps capture from a real camera** | ⬜ **Not verified.** Needs you (see below) |
| **Accuracy on real faces** | ⬜ **Not verified.** Synthetic data cannot establish this |

## First real recording (2026-12-02, trace-20261202T061943, no reference HR)
| Evidence | Value |
|---|---|
| Frame rate | **19.8 fps** (camera reports 30; intervals cluster at 50 ms, so the camera itself is delivering 20 fps) |
| Forehead box mean RGB | 98/97/98: grey, **not skin** (hair or background) |
| Left cheek box | 192/185/183: washed out, **not skin-like** |
| Right cheek box | 188/166/158: skin. **Steady 53 bpm** from 5 to 42 s (window spread 1.4 bpm) |
| After 42 s | Brightness jumped 140 → 158 and windows jumped to 107–140 bpm (movement or a light change) |
| Result before fix | Rejected (SNR 0.9 dB, spread 23 bpm) |

**Root cause:** the fixed boxes were mostly off skin, so non-skin pixels diluted the pulse. The movement at the end then pushed the spread past the rejection limit.

**Fix (test-first, 16/16 pass):**
- `isSkinColor()` keeps only skin-coloured boxes in the analysis.
- The recorder shows non-skin boxes in red, with a live "Adjust" message.

**After the fix:** the same trace gives 53.6 bpm, graded **medium**, using the right cheek only. RR and HRV are withheld because of the low SNR and 20 fps.

**Still unverified:** whether 53.6 bpm is *correct*. That needs a reference reading.

## Limits of this spike
- Synthetic motion only changes brightness. Real motion also shifts the skin under the boxes, adds glare and triggers camera auto-exposure. **The thresholds in `GRADE` are provisional.**
- The recorder uses fixed boxes, so the face must stay in the oval. There are no face landmarks, no skin mask (beard and hair contaminate the cheek boxes), and no exposure/white-balance lock.
- No skin-tone variation in the synthetic data.

## Your part: record 10 real traces (exit criterion for Phase 0)
Run `npm run serve`, open http://localhost:5173 in Chrome or Edge, wear a **finger pulse oximeter**, and type its reading into "Reference heart rate" before downloading. Save each file into `traces/`.

| # | Condition |
|---|---|
| 1–3 | Rest, even front light, 3 different people (ideally different skin tones) |
| 4 | Dim room |
| 5 | Window behind you (backlit) |
| 6 | Talking during the recording |
| 7 | Small head movements |
| 8 | Right after climbing stairs (high HR) |
| 9 | With glasses |
| 10 | Phone browser (same Wi-Fi: needs HTTPS or a localhost tunnel; skip if awkward) |

Then run `npm run bench`.

**Go/no-go:** on accepted traces, HR mean absolute error ≤ 3 bpm. Bad conditions (4, 5, 6) should be rejected or graded lower, not shown as confident wrong numbers.

## Next (Phase 1, after the go)
- MediaPipe landmark-based skin areas plus a skin mask.
- Live quality coaching overlay.
- Exposure lock where the browser supports it.
- Port the core to TypeScript as `@pulse/dsp`.
- Re-tune `GRADE` thresholds from the 10 traces.
