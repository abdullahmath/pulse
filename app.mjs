// Pulse app: readings list, guided measurement, results. All processing stays in this tab.
import { analyzeTrace, bandpass, pos, resample, slidingHr, HR_BAND } from './src/dsp.mjs';
import { createFaceTracker, faceFrame, regionPolygons, regionsBounds, sampleRegions, REGIONS } from './src/face.mjs';
import { baseline, createHistory, toCsv } from './src/history.mjs';
import { ar, en } from './src/strings.mjs';

const MEASURE_S = 45, DETECT_EVERY_MS = 100, LOST_FACE_MS = 1500, READY_HOLD_MS = 1500, FS = 30;
const $ = (id) => document.getElementById(id);
const history = createHistory();
const views = { home: $('view-home'), measure: $('view-measure'), result: $('view-result') };
const S = document.documentElement.lang === 'ar' ? ar : en;
const fmtTime = new Intl.DateTimeFormat(S.locale, { dateStyle: 'medium', timeStyle: 'short' });
let session = null, attempt = null, trackerPromise = null;

// ---------------- Router ----------------
function route() {
  const h = location.hash || '#/';
  if (!h.startsWith('#/measure')) stopSession();
  const name = h.startsWith('#/measure') ? 'measure' : h.startsWith('#/result/') ? 'result' : 'home';
  for (const [k, el] of Object.entries(views)) el.hidden = k !== name;
  document.title = S.titles[name];
  document.querySelectorAll('[data-nav]').forEach((a) => a.toggleAttribute('aria-current', a.dataset.nav === name));
  if (name === 'home') renderHome();
  if (name === 'measure') initMeasure();
  if (name === 'result') renderResult(decodeURIComponent(h.slice('#/result/'.length)));
  views[name].querySelector('h1')?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
window.addEventListener('pagehide', stopSession);

// ---------------- Home ----------------
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k === 'class' ? (e.className = v) : e.setAttribute(k, v);
  e.append(...children.filter((c) => c != null));
  return e;
}
const badge = (grade) => el('span', { class: `badge q-${grade}` }, S.grade[grade]);
// A low-quality number is shown as an estimate (≈) everywhere, never in the same form as a reliable one.
const hrText = (e) => (e.grade === 'low' ? S.estimate(Math.round(e.hr)) : String(Math.round(e.hr)));

function renderHome() {
  const list = history.list(), latest = list[0];
  $('latest').replaceChildren(latest
    ? el('a', { class: 'latest-card', href: `#/result/${encodeURIComponent(latest.id)}` },
      el('span', { class: 'latest-hr num' }, hrText(latest), el('small', {}, ` ${S.bpm}`)),
      badge(latest.grade), el('span', { class: 'small muted' }, fmtTime.format(latest.ts)))
    : el('p', { class: 'empty muted' }, S.emptyHistory));
  $('history-list').replaceChildren(...list.map((e) => el('li', {}, el('a', { href: `#/result/${encodeURIComponent(e.id)}` },
    el('span', { class: 'muted' }, fmtTime.format(e.ts)), el('span', { class: 'num strong' }, `${hrText(e)} ${S.bpm}`), badge(e.grade)))));
  $('clear-history').hidden = $('export-csv').hidden = list.length === 0;
  $('clear-history').textContent = S.deleteAll;
  delete $('clear-history').dataset.confirm;
  $('trend').replaceChildren(list.length >= 2 ? trendChart(list.slice(0, 20).reverse(), baseline(list)) : '');
}

function trendChart(entries, base) {
  const hrs = entries.map((e) => e.hr).concat(base ? [base.bpm] : []), W = 600, H = 120;
  const lo = Math.floor(Math.min(...hrs) - 3), hi = Math.ceil(Math.max(...hrs) + 3);
  const x = (i) => (entries.length === 1 ? W / 2 : (i / (entries.length - 1)) * (W - 20) + 10), y = (v) => H - 10 - ((v - lo) / (hi - lo)) * (H - 20);
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'trend'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', S.trendAria(entries.length, Math.round(hrs[0]), Math.round(hrs.at(-1))));
  const line = document.createElementNS(ns, 'polyline');
  line.setAttribute('points', entries.map((e, i) => `${x(i)},${y(e.hr)}`).join(' '));
  if (base) { const b = document.createElementNS(ns, 'line'); b.setAttribute('class', 'base'); b.setAttribute('x1', 0); b.setAttribute('x2', W); b.setAttribute('y1', y(base.bpm)); b.setAttribute('y2', y(base.bpm)); svg.append(b); }
  svg.append(line);
  entries.forEach((e, i) => { const c = document.createElementNS(ns, 'circle'); c.setAttribute('cx', x(i)); c.setAttribute('cy', y(e.hr)); c.setAttribute('r', 4); c.setAttribute('class', `dot q-${e.grade}`); svg.append(c); });
  const cap = S.trendCaption(entries.length, lo, hi) + (base ? ` · ${S.trendBaseline(Math.round(base.bpm))}` : '');
  return el('figure', { class: 'trend-fig' }, svg, el('figcaption', { class: 'small muted' }, cap));
}

$('export-csv').addEventListener('click', () => {
  const a = el('a', { href: URL.createObjectURL(new Blob([toCsv(history.list())], { type: 'text/csv' })), download: `pulse-readings-${new Date().toISOString().slice(0, 10)}.csv` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
});

$('clear-history').addEventListener('click', (ev) => {
  const b = ev.currentTarget;
  if (!b.dataset.confirm) { b.dataset.confirm = '1'; b.textContent = S.deleteAllConfirm; return; }
  history.clear();
  renderHome();
});

// ---------------- Measurement ----------------
const video = $('video'), overlay = $('overlay'), work = document.createElement('canvas');
const RES_CAP = $('res-cap').textContent;
const wctx = work.getContext('2d', { willReadFrequently: true });


function setState(state, title, hint, { stageMsg = null } = {}) {
  views.measure.dataset.state = state;
  $('measure-title').textContent = title;
  $('measure-hint').textContent = hint;
  $('begin').hidden = state !== 'primer';
  $('retry').hidden = state !== 'error';
  $('checks').hidden = !['positioning', 'measuring'].includes(state);
  $('progress').hidden = state !== 'measuring';
  $('quality').hidden = state !== 'measuring';
  $('cancel').textContent = state === 'error' ? S.backToReadings : S.cancel;
  $('stage-msg').replaceChildren(...(stageMsg ? [el('p', {}, stageMsg)] : []));
  $('stage-msg').hidden = !stageMsg;
}

function initMeasure() {
  stopSession();
  $('trace-label').textContent = S.traceIdle;
  clearCanvas($('trace'));
  setState('primer', S.primer[0], S.primer[1], { stageMsg: S.primer[2] });
}

async function beginMeasure() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return fail('unsupported');
  setState('starting', S.starting[0], S.starting[1], { stageMsg: S.starting[2] });
  const token = {};
  session = { token };
  let stream;
  try {
    trackerPromise ??= createFaceTracker();
    [stream] = await Promise.all([
      navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } }),
      trackerPromise.catch((e) => { trackerPromise = null; throw Object.assign(e, { name: 'model' }); }),
    ]);
  } catch (e) {
    stream?.getTracks().forEach((t) => t.stop());
    if (session?.token === token) fail(S.errors[e.name] ? e.name : 'NotReadableError');
    return;
  }
  if (session?.token !== token) { stream.getTracks().forEach((t) => t.stop()); return; } // user left meanwhile
  const tracker = await trackerPromise;
  tracker.onResult = (kp, ts) => onFace(token, kp, ts);
  const track = stream.getVideoTracks()[0], settings = track.getSettings?.() ?? {};
  track.addEventListener('ended', () => { if (session?.token === token) fail('ended'); }); // unplugged or taken by the OS
  video.srcObject = stream;
  try { await video.play(); } catch { /* autoplay of muted video is allowed; frames still arrive */ }
  work.width = overlay.width = video.videoWidth || 640;
  work.height = overlay.height = video.videoHeight || 480;
  Object.assign(session, {
    stream, tracker, frame: null, lastDetect: -Infinity, lastSeen: -Infinity, prevMid: null, motion: 0, readySince: null,
    t0: null, t: [], r: [], g: [], b: [], rois: Object.fromEntries(Object.keys(REGIONS).map((k) => [k, { r: [], g: [], b: [] }])),
    lumaSum: 0, lastDraw: 0, lastQuality: 0, procMs: [], lastMediaTime: -1,
    // What the camera really does, not what was asked: the browser's setting is often 30 while frames arrive at 20.
    cam: { width: work.width, height: work.height, fpsSetting: settings.frameRate ?? null }, timeSource: null,
    recent: [], frames: 0, missed: 0, lastPresented: null, moving: 0, lastCamStatus: 0,
  });
  setState('positioning', ...S.positioning);
  nextFrame(token);
}

function nextFrame(token) {
  if (session?.token !== token || !session.stream) return;
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback((now, meta) => onFrame(token, now, meta));
  else requestAnimationFrame((now) => onFrame(token, now, null));
}

function smoothFrame(prev, f) {
  if (!prev) return f;
  const a = 0.4, ang = Math.atan2(f.ux.y, f.ux.x), pAng = Math.atan2(prev.ux.y, prev.ux.x);
  const th = pAng + a * Math.atan2(Math.sin(ang - pAng), Math.cos(ang - pAng));
  return { mid: { x: prev.mid.x + a * (f.mid.x - prev.mid.x), y: prev.mid.y + a * (f.mid.y - prev.mid.y) }, iod: prev.iod + a * (f.iod - prev.iod),
    ux: { x: Math.cos(th), y: Math.sin(th) }, uy: { x: -Math.sin(th), y: Math.cos(th) } };
}

function onFace(token, kp, ts) {
  const s = session;
  if (s?.token !== token || !kp) return;
  const f = faceFrame(kp, work.width, work.height);
  if (s.prevMid) s.motion = 0.6 * s.motion + 0.4 * (Math.hypot(f.mid.x - s.prevMid.x, f.mid.y - s.prevMid.y) / f.iod);
  s.prevMid = f.mid; s.frame = smoothFrame(s.frame, f); s.lastSeen = ts;
}

function onFrame(token, now, meta) {
  const s = session;
  if (s?.token !== token || !s.stream) return;
  if (!meta) { if (video.currentTime === s.lastMediaTime) return nextFrame(token); s.lastMediaTime = video.currentTime; }
  // One clock for the whole reading: camera capture time when the browser gives it, else the frame's media time,
  // else display time (rAF fallback). Mixing them would add the capture-to-display delay as fake jitter.
  s.timeSource ??= meta?.captureTime != null ? 'capture' : meta?.mediaTime != null ? 'media' : 'display';
  const frameT = s.timeSource === 'capture' ? meta?.captureTime / 1000 : s.timeSource === 'media' ? meta?.mediaTime : now / 1000;
  if (!Number.isFinite(frameT)) return nextFrame(token);
  if (meta?.presentedFrames != null) { // frames the camera delivered that this loop never saw
    if (s.lastPresented != null) s.missed += Math.max(0, meta.presentedFrames - s.lastPresented - 1);
    s.lastPresented = meta.presentedFrames;
  }
  s.frames++;
  s.recent.push(frameT); if (s.recent.length > 31) s.recent.shift();
  if (now - s.lastCamStatus > 1000 && s.recent.length > 10) { s.lastCamStatus = now; showCameraStatus(s); }
  const t0p = performance.now(), W = work.width, H = work.height;

  // Face detection is the expensive step: it runs in a worker, at most every 100 ms; skin sampling uses the latest face.
  if (now - s.lastDetect >= DETECT_EVERY_MS && !s.tracker.busy) { s.lastDetect = now; s.tracker.request(video, now); }
  const faceOk = now - s.lastSeen < 500;
  let samples = null;
  if (s.frame && faceOk) {
    const bb = regionsBounds(s.frame, W, H);
    if (bb.w > 0 && bb.h > 0) { wctx.drawImage(video, 0, 0, W, H); samples = sampleRegions(wctx.getImageData(bb.x, bb.y, bb.w, bb.h), bb.x, bb.y, s.frame); }
  }
  const skin = samples ? Object.values(samples).filter((x) => x.mean && x.skinFrac > 0.4) : [];
  const n = skin.reduce((a, x) => a + x.n, 0);
  const mean = n ? [0, 1, 2].map((c) => skin.reduce((a, x) => a + x.mean[c] * x.n, 0) / n) : null;
  const luma = mean ? 0.299 * mean[0] + 0.587 * mean[1] + 0.114 * mean[2] : 0;
  const iodFrac = s.frame ? s.frame.iod / W : 0;
  const checks = {
    face: faceOk,
    distance: faceOk && iodFrac > 0.08 && iodFrac < 0.32,
    light: faceOk && luma > 55 && luma < 215,
    skin: skin.length >= 2,
    still: faceOk && s.motion < 0.06,
  };
  const hints = {
    distance: iodFrac <= 0.08 ? S.hints.closer : S.hints.back,
    light: luma <= 55 ? S.hints.dark : S.hints.bright,
  };
  for (const li of $('checks').children) li.dataset.state = checks[li.dataset.check] ? 'ok' : 'bad';
  drawOverlay(s.frame && faceOk ? s.frame : null, samples);
  const allOk = Object.values(checks).every(Boolean);

  if (views.measure.dataset.state === 'positioning') {
    if (allOk) {
      s.readySince ??= now;
      $('measure-hint').textContent = S.startingNow;
      if (now - s.readySince >= READY_HOLD_MS) startRecording();
    } else {
      s.readySince = null;
      const first = Object.keys(checks).find((k) => !checks[k]);
      $('measure-hint').textContent = hints[first] ?? S.positioning[1];
    }
  } else if (views.measure.dataset.state === 'measuring') {
    if (now - s.lastSeen > LOST_FACE_MS) return fail('lost-face');
    if (!mean) s.rec.noSkin++; // left as a gap in the timestamps: the analysis measures it, never fills it silently
    if (mean) {
      const ts = frameT;
      s.t0 ??= ts;
      s.moving += checks.still ? 0 : 1;
      s.t.push(ts - s.t0); s.r.push(mean[0]); s.g.push(mean[1]); s.b.push(mean[2]); s.lumaSum += luma;
      for (const k of Object.keys(REGIONS)) { // a region briefly without skin carries its last value (or the face mean)
        const src = samples[k]?.mean ?? (s.rois[k].r.length ? [s.rois[k].r.at(-1), s.rois[k].g.at(-1), s.rois[k].b.at(-1)] : mean);
        s.rois[k].r.push(src[0]); s.rois[k].g.push(src[1]); s.rois[k].b.push(src[2]);
      }
    }
    const elapsed = s.t.length ? s.t.at(-1) : 0;
    updateProgress(elapsed);
    $('measure-hint').textContent = !checks.still ? S.hints.still : !checks.light ? hints.light : S.measuring[1];
    if (now - s.lastDraw > 250 && elapsed > 3) { s.lastDraw = now; drawLiveTrace(s); }
    if (now - s.lastQuality > 1000 && elapsed > 10) { s.lastQuality = now; showLiveQuality(s); }
    s.procMs.push(performance.now() - t0p);
    if (elapsed >= MEASURE_S) return finishRecording();
  }
  nextFrame(token);
}

function startRecording() {
  session.rec = { frames: session.frames, missed: session.missed, noSkin: 0 };
  setState('measuring', ...S.measuring);
  $('trace-label').textContent = S.traceLive;
  updateProgress(0);
}

const RING = 2 * Math.PI * 52;
function updateProgress(elapsed) {
  const done = Math.min(1, elapsed / MEASURE_S);
  $('ring').style.strokeDasharray = `${RING}`;
  $('ring').style.strokeDashoffset = `${RING * (1 - done)}`;
  $('secs').textContent = String(Math.max(0, Math.ceil(MEASURE_S - elapsed)));
}

function pulseSignal(s, seconds) {
  const t = s.t, i0 = Math.max(0, t.findIndex((x) => x >= t.at(-1) - seconds));
  const tt = t.slice(i0), R = resample(tt, s.r.slice(i0), FS), G = resample(tt, s.g.slice(i0), FS), B = resample(tt, s.b.slice(i0), FS);
  return bandpass(pos(R, G, B, FS), ...HR_BAND, FS);
}

function drawLiveTrace(s) {
  const c = $('trace'), sig = pulseSignal(s, 8), ctx = c.getContext('2d'), dpr = devicePixelRatio || 1;
  c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr;
  const m = Math.max(...sig.map(Math.abs)) || 1;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--signal');
  ctx.lineWidth = 2 * dpr; ctx.lineJoin = 'round';
  ctx.beginPath();
  sig.forEach((v, i) => ctx[i ? 'lineTo' : 'moveTo']((i / (sig.length - 1)) * c.width, c.height / 2 - (v / m) * c.height * 0.42));
  ctx.stroke();
}

const liveFps = (s) => (s.recent.length > 1 ? (s.recent.length - 1) / (s.recent.at(-1) - s.recent[0]) : NaN);
function showCameraStatus(s) {
  const fps = liveFps(s);
  $('camera-status').textContent = S.cameraStatus(s.cam.width, s.cam.height, Math.round(fps), fps < 27.5);
  $('camera-status').hidden = false;
}

function showLiveQuality(s) {
  const q = slidingHr(pulseSignal(s, 10), FS, 10).snrDb;
  const [cls, text] = q >= 3 ? ['good', S.quality.good] : q >= 0 ? ['fair', S.quality.fair] : ['weak', S.quality.weak];
  $('quality').className = `quality q-${cls}`;
  $('quality').textContent = text;
}

function drawOverlay(frame, samples) {
  const ctx = overlay.getContext('2d'), W = overlay.width, H = overlay.height;
  ctx.clearRect(0, 0, W, H);
  ctx.lineWidth = 3;
  if (!frame) { // guide oval until a face is found
    ctx.setLineDash([10, 8]); ctx.strokeStyle = 'rgba(255,255,255,.7)';
    ctx.beginPath(); ctx.ellipse(W / 2, H * 0.46, W * 0.17, H * 0.31, 0, 0, 2 * Math.PI); ctx.stroke(); ctx.setLineDash([]);
    return;
  }
  for (const [k, poly] of Object.entries(regionPolygons(frame))) {
    ctx.strokeStyle = samples?.[k]?.skinFrac > 0.4 ? '#5cc2b4' : '#e8b45a';
    ctx.beginPath(); poly.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y)); ctx.closePath(); ctx.stroke();
  }
}

function clearCanvas(c) { c.getContext('2d').clearRect(0, 0, c.width, c.height); }

function stopSession() {
  if (!session) return;
  session.stream?.getTracks().forEach((t) => t.stop());
  session = null;
  video.srcObject = null;
  clearCanvas(overlay);
}

function fail(code) {
  stopSession();
  const [title, hint] = S.errors[code] ?? S.errors.NotReadableError;
  setState('error', title, hint, { stageMsg: title });
}

function finishRecording() {
  const s = session;
  setState('analyzing', S.analyzing[0], S.analyzing[1], { stageMsg: S.analyzing[2] });
  stopSession(); // camera off as soon as recording ends
  const proc = [...s.procMs].sort((a, b) => a - b);
  performance.mark('pulse-measurement', { detail: { frames: s.t.length, fps: (s.t.length - 1) / s.t.at(-1), delivered: s.frames - s.rec.frames, missed: s.missed - s.rec.missed, timeSource: s.timeSource, p50Ms: proc[Math.floor(proc.length / 2)], p95Ms: proc[Math.floor(proc.length * 0.95)] } });
  const frames = s.frames - s.rec.frames, missed = s.missed - s.rec.missed;
  const stats = { luma: s.lumaSum / s.t.length, motionFrac: s.moving / s.t.length, droppedFrac: missed / (frames + missed || 1) };
  setTimeout(() => {
    const a = analyzeTrace({ t: s.t, r: s.r, g: s.g, b: s.b, rois: s.rois, stats });
    // The stored waveform is the exact signal the number came from (chosen method, skin regions), cut to ≤150 points.
    const w = a.wave ?? { x: [], beats: [], fs: FS }, step = Math.max(1, Math.ceil(w.x.length / 150));
    const entry = {
      id: crypto.randomUUID(), ts: Date.now(), hr: a.hr, grade: a.grade, snrDb: a.snrDb, spreadBpm: a.spreadBpm, rr: a.rr,
      rmssd: a.hrv?.rmssdMs ?? null, sdnn: a.hrv?.sdnnMs ?? null, fps: a.fps, durationS: a.durationS, flags: a.flags, method: a.method,
      trace: w.x.filter((_, i) => i % step === 0), traceS: w.x.length / w.fs, traceBeats: w.beats,
      camera: { ...s.cam, timeSource: s.timeSource, frames, missed, noSkin: s.rec.noSkin, motionFrac: stats.motionFrac, version: a.version },
    };
    if (a.grade === 'rejected') { attempt = entry; location.hash = '#/result/attempt'; return; }
    history.add(entry);
    location.hash = `#/result/${encodeURIComponent(entry.id)}`;
  }, 30);
}

$('begin').addEventListener('click', beginMeasure);
$('retry').addEventListener('click', initMeasure);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && session?.stream) views.measure.dataset.state === 'measuring' ? fail('hidden') : initMeasure();
});

// ---------------- Result ----------------
function renderResult(id) {
  const e = id === 'attempt' ? attempt : history.get(id);
  const ok = e && e.grade !== 'rejected';
  $('res-time').textContent = e ? S.resultTime(fmtTime.format(e.ts), Math.round(e.durationS ?? 0)) : '';
  $('res-hr').textContent = ok ? hrText(e) : e ? S.noReading : S.notFound;
  $('res-unit').hidden = !ok;
  $('res-grade').hidden = !ok;
  if (ok) { $('res-grade').className = `badge q-${e.grade}`; $('res-grade').textContent = S.grade[e.grade]; }
  $('res-summary').textContent = !e ? S.summary.notFound : !ok ? S.summary.rejected : S.summary[e.grade];
  const base = ok ? baseline(history.list(), e.ts) : null, delta = base ? Math.round(e.hr) - Math.round(base.bpm) : 0;
  $('res-baseline').textContent = !ok ? '' : !base ? S.baseline.none
    : Math.abs(delta) <= 5 ? S.baseline.same(Math.round(base.bpm), base.n)
    : S.baseline[delta > 0 ? 'above' : 'below'](Math.abs(delta), Math.round(base.bpm), base.n);
  $('res-baseline').hidden = !ok;
  $('res-context').textContent = !ok ? '' : e.hr < 50 || e.hr > 110 ? S.context.outside : S.context.typical;
  $('res-figure').hidden = !e?.trace?.length;
  if (e?.trace?.length) $('res-line').setAttribute('points', e.trace.map((v, i) => `${(i / (e.trace.length - 1)) * 600},${60 - (Number(v) || 0) * 50}`).join(' '));
  const beats = Number.isFinite(e?.traceS) && Array.isArray(e.traceBeats) ? e.traceBeats.filter(Number.isFinite) : [];
  $('res-beats').replaceChildren(...beats.map((b) => { const l = document.createElementNS('http://www.w3.org/2000/svg', 'line'), x = (b / e.traceS) * 600; l.setAttribute('x1', x); l.setAttribute('x2', x); l.setAttribute('y1', 4); l.setAttribute('y2', 14); return l; }));
  $('res-cap').textContent = e?.traceS ? S.waveCaption : RES_CAP; // older readings stored a different signal

  const fixed = (v, d) => (Number.isFinite(v) ? v.toFixed(d) : null);
  const M = S.metrics, val = (v, d, f) => (fixed(v, d) ? f(fixed(v, d)) : null);
  // A withheld metric says why, in its own row; those reasons are then left out of the notes below.
  const known = (Array.isArray(e?.flags) ? e.flags : []).filter((f) => Object.hasOwn(S.flags, f));
  const why = (re) => known.find((f) => re.test(f));
  const rrWhy = why(/^rr-(?!uncertain)/), prvWhy = why(/^(prv-|hrv-unreliable)/);
  const rrVal = ok && val(e.rr, 0, M.breathing[1]), prvVal = ok && val(e.rmssd, 0, M.hrv[1]);
  const rows = !e ? [] : [
    [M.breathing[0], rrVal || S.notAvailable, !rrVal && rrWhy ? S.flags[rrWhy] : M.breathing[2]],
    [M.hrv[0], prvVal || S.notAvailable, !prvVal && prvWhy ? S.flags[prvWhy] : M.hrv[2]],
    [M.clarity[0], val(e.snrDb, 1, M.clarity[1]) ?? '—', M.clarity[2]],
    [M.camera[0], val(e.fps, 0, M.camera[1]) ?? '—', M.camera[2]],
  ];
  $('res-metrics').replaceChildren(...rows.map(([k, v, help]) => el('div', {}, el('dt', {}, k), el('dd', {}, el('span', { class: 'num' }, v), el('span', { class: 'small muted' }, help)))));
  const flags = known.filter((f) => f !== rrWhy && f !== prvWhy);
  const tips = !ok && e ? S.tips : [];
  $('res-notes').replaceChildren(...[...flags.map((f) => S.flags[f]), ...tips].map((t) => el('li', {}, t)));
  $('res-delete').hidden = !ok || id === 'attempt';
  $('res-delete').onclick = () => { history.remove(id); location.hash = '#/'; };
}

route();
