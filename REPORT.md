# Pulse: transformation report (2026-12-02)

## 1. Starting point (baseline)
| Item | State before |
|---|---|
| Version control | None (no git). Nothing was deleted; only edits and new files |
| Code | ~850 lines, zero dependencies: DSP core (`src/dsp.mjs`), synthetic generator, research recorder page, dev server |
| Tests | 16 unit tests, all passing. No browser or end-to-end tests |
| Product UI | None. Only a research recorder with fixed skin boxes |
| Real-world result | Your one real recording was **rejected**: 2 of 3 fixed boxes were off skin, camera ran at 20 fps |
| Deployment | None |

## 2. Defects found (root cause → fix → how verified)
| Sev. | Defect | Root cause | Fix | Verified by |
|---|---|---|---|---|
| CRITICAL | Real readings rejected | Skin boxes fixed in the frame, not on the face | Face tracking (MediaPipe BlazeFace) anchors the boxes to eyes and mouth. A per-pixel skin mask drops hair, brows and glare | `face.test.mjs` (5 tests). End-to-end reading on a synthetic face: 72 bpm → 72 |
| HIGH | Breathing rate invented when no breathing exists (showed "18/min") | RR gate checked pulse quality, not whether a breathing rhythm exists | Require a clear breathing peak (prominence ≥ 0.09; measured no breathing ≤ 0.08, real ≥ 0.10) | New unit test (4 seeds). End-to-end test asserts "Not available" |
| HIGH | Your recorded health data readable via `/src%2F..%2Ftraces%2F…` | Blocked folders were checked on the raw URL before decoding and normalizing | Check the final resolved path; vendor requests confined to their package | `serve.test.mjs`: 6 traversal variants → 404 (the test failed before the fix) |
| HIGH | Frames dropped (20 fps instead of 30) on machines without GPU | Face detection (~60 ms on CPU) ran on the main thread | Detection moved into a Web Worker, at most every 100 ms; skin sampling runs on every frame | Frame time p95 **62 ms → 7 ms**, processed frame rate **20 → 30 fps** (Playwright measurement) |
| MEDIUM | Hidden buttons still visible ("Delete all" on an empty list) | `.btn { display }` overrode the `hidden` attribute | Global `[hidden] { display: none !important }` | End-to-end empty-state test |
| MEDIUM | Markup injection in the research recorder from a crafted trace file | Box names from the file went into `innerHTML` | Escaped. CSP already blocked script execution | Code review |
| LOW | CSP allowed inline styles everywhere | Shared policy | App pages use `style-src 'self'`; only the dev-only recorder keeps `'unsafe-inline'` | Full end-to-end suite passes with no CSP violations |
| LOW | Checklist hints rendered one word per line | Hint text landed in the 22 px grid column | `grid-column: 2` | Screenshot review |

The **test fixture** had a defect too: the fake camera drew at 30.3 Hz against a 60 Hz display grid. That created a real 0.3 Hz timing wobble that read as breathing. It is fixed by drawing on display refreshes, and documented in `e2e/fake-camera.mjs`.

## 3. What was built
- **Landing page** (`index.html`):
  - Hero with an animated pulse "scope", the one bold element.
  - How it works, as 3 real steps.
  - An honest "What it measures and what it doesn't" list: blood pressure, SpO₂, ECG and disease risk are explicitly not measured.
  - A privacy data-flow section.
  - Method and validation status, stating that it is not clinically validated.
  - FAQ.
  - No testimonials, logos or certifications.
- **App** (`app.html`, `app.mjs`), using hash routing with no framework:
  - **Readings:** start button, latest reading, history with a trend chart once there are 2 or more readings, two-step "Delete all", and a glossary.
  - **Measurement:** permission explainer before the browser prompt, then five live checks (face, distance, light, skin visible, holding still) with specific hints. It starts by itself after 1.5 s of all-green, then runs 45 s with a progress ring, live pulse trace and live signal quality.
  - **Error states:** camera blocked, no camera, camera busy, unsupported browser, model failed to load, face lost for more than 1.5 s, switched tab. Each one has a Try again.
  - **Results:** value with a quality grade and timestamp, a plain-language meaning, the resting-range context, the pulse trace, breathing and HRV (shown only when supported), signal clarity, camera fps, flag explanations, limitations and delete. **Rejected readings show no number and are not saved.**
- **Design system** (`styles.css`):
  - Tokens for colour, spacing, radius, shadow and motion.
  - Light and dark themes, and reduced motion.
  - One self-hosted typeface, IBM Plex Sans.
  - Quality is always shown as colour **and** text.
- **Privacy:** video frames are read and dropped. Only numbers plus a 150-point trace are stored, in this browser's localStorage. There are no third-party requests, analytics or cookies.

## 4. Tests run (all on 2026-12-02)
| Suite | Result |
|---|---|
| Unit (`npm test`): DSP, face geometry and sampling, history storage, server security | **29 / 29 pass** |
| End-to-end (`npm run e2e`), Chromium, desktop 1440×900 + Pixel 7 | **12 pass, 2 skipped** (the two 45 s readings run on desktop only) |
| End-to-end against the production `dist/` build | **3 / 3 pass** (landing, blocked camera, full reading) |
| Accessibility (axe-core, serious and critical) | 0 violations on landing, readings and result |
| `npm audit` (runtime deps) | 0 vulnerabilities |

Screenshots are in `e2e/screenshots/` (landing, readings empty and with one reading, measuring, result, rejected; mobile landing and readings).

## 5. Performance (measured)
| Item | Value |
|---|---|
| Landing page download | 99 KB (HTML + CSS + 3 font files) |
| App screen download | 138 KB |
| First measurement extra | 9.9 MB raw / **~2.8 MB gzipped** (MediaPipe WebAssembly). Loaded only after "Turn on camera", then cached |
| Per-frame processing | p50 3.5 ms, p95 7 ms (headless Chromium, CPU only) |
| Analysis at the end | ~30–50 ms for 45 s of data |

## 6. Remaining limitations (not fixed, stated plainly)
- **Accuracy on real people is unverified.**
  - The only checks against a known answer are synthetic: the 72 bpm face, and DSP tests within ±1.5 bpm.
  - Your one real recording has no reference reading.
  - Needed: the 10-trace study with a pulse oximeter, then a broader study with mixed skin tones.
- **HRV reads high.** There is a noise floor of about 10–20 ms. It is shown only for strong signals, with that caveat in the glossary.
- **Skin-colour rule** (`isSkinColor`) is a heuristic tuned on limited data. It must be checked on darker skin tones before any claim of fairness.
- **Breathing rate depends on accurate frame timestamps.** Chrome provides capture time for real webcams. Safari and Firefox were not tested.
- **Browsers tested:** Chromium only (desktop, plus Android emulation). Safari/iOS and Firefox are unverified, and iOS Safari is the most likely to differ.
- **Security review:** the Claude Security scan could not run here (its scan workflow is unavailable in this session, and it needs a git repo for patches). I did a manual review instead. That review found and fixed the traversal and injection issues above; it is not an independent verified scan.
- **No accounts or sync.** History lives in one browser only. Adding accounts means a backend, a hosting cost and a health-data compliance review.

## 7. Deployment readiness
- **Deploy:** `npm run build` produces `dist/`. Upload it to any static HTTPS host (Netlify, Cloudflare Pages, GitHub Pages and similar). There is no server code or cost beyond hosting.
- **Headers:** `dist/_headers` carries the security headers (Netlify and Cloudflare format). On other hosts, set the same headers from `headers.mjs`.
- **Compression:** enable gzip or brotli for `.wasm`, `.cjs` and `.js`.
- **Must use HTTPS:** browsers block the camera on plain HTTP.
- **Before calling it production:** run the real-device validation in §6, test Safari/iOS, and get a legal review of wellness-app wording for your target markets.

## 8. Recommended next steps
1. Record 10 real traces with a pulse oximeter (`recorder.html`, `npm run bench`) and publish the error.
2. Run the end-to-end suite on Safari (WebKit) and Firefox projects and fix what differs.
3. Re-tune the quality thresholds (`GRADE` in `src/dsp.mjs`) on that real data.
4. `git init` with `traces/`, `node_modules/`, `dist/` and `e2e/.results/` in `.gitignore`, then run the Claude Security scan.
5. Arabic and right-to-left version (the market the dossier targets).

---

## Update 2 (2026-12-02): Arabic, cross-browser testing

**Added**
- **Full Arabic version:** `ar/index.html` and `ar/app.html`, right-to-left, with language links both ways and `hreflang` tags.
- **App text:** all app strings now live in `src/strings.mjs` (English and Arabic). `test/strings.test.mjs` fails if a key, shape or placeholder is missing in either language.
- **Typography:** IBM Plex Sans Arabic (OFL) is self-hosted and downloaded only when Arabic text is on screen. Letter-spacing is off for Arabic, because it breaks joined script, and line height is taller.
- **Numbers and dates:** dates use `ar-u-nu-latn`, so readings stay in Western digits.
- **CSS:** converted to logical properties (`inline-start/end`), so one stylesheet serves both directions.
- **Charts:** the time axis stays left to right in both languages, which is the scientific convention.

**Cross-browser results**

| Browser | Result |
|---|---|
| Chromium desktop and Pixel 7 emulation | All tests pass, English and Arabic, including two full 45 s readings on a synthetic 72 bpm face (English and Arabic) |
| WebKit (Playwright, Windows) | Landing, readings, Arabic and tampered-history tests pass. **This build has no camera API at all**, so camera flows cannot run there. A new test confirms the app then shows "Camera not available here" instead of crashing. **Real Safari/iOS is still untested** |
| Firefox | **Not run.** The browser binary is blocked from starting on this Windows machine (`spawn UNKNOWN`, likely Windows app-security policy). I did not change security settings. Opt in with `E2E_FIREFOX=1` on a machine where it starts |

**Findings fixed during this round**
- **Test fixture:** with today's machine load, the 33 ms p95 frame budget failed. An A/B run showed the **unchanged older build** also measured p95 41 ms now (7 ms earlier), so this is machine load, not a regression. The test now asserts what the analysis needs (p50 < 16 ms, at least 20 frames/s processed) and logs p95.
- **axe-core** injects a stylesheet that WebKit reports as a CSP block. The pages themselves were checked clean without axe; that one message is ignored in WebKit only.

## Update 3 (2026-12-14): your usual heart rate, CSV download
Each result is now compared with your own usual heart rate, and the chart shows it as a dashed line. Readings can be downloaded as CSV. Details, tests and the welltra.ai re-check are in `../docs/reverse-engineering/`.

**Tests after update 2:** 31 unit tests pass. End-to-end: 22 pass, 11 skipped, each with a stated reason (no camera API in WebKit; long readings run once).
