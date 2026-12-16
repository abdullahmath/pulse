// Measurement session shared by the website and the mobile app: camera → face tracking → skin sampling →
// readiness checks → 45 s recording → analysis. It renders nothing: callers pass hooks and draw their own UI,
// so every platform measures with exactly the same code.
import { analyzeTrace, bandpass, pos, resample, slidingHr, HR_BAND } from './dsp.mjs';
import { createFaceTracker, faceFrame, regionsBounds, sampleRegions, REGIONS } from './face.mjs';

export const MEASURE_S = 45;
const DETECT_EVERY_MS = 100, LOST_FACE_MS = 1500, READY_HOLD_MS = 1500, FS = 30;
// Failure codes callers can show. Any other camera error is reported as busy (NotReadableError).
const CODES = new Set(['unsupported', 'NotAllowedError', 'NotFoundError', 'OverconstrainedError', 'NotReadableError', 'model', 'lost-face', 'ended', 'rotated']);
// The page itself may not use the camera (embedding or policy): the person sees it as blocked, not busy.
const ALIAS = { SecurityError: 'NotAllowedError' };

/** Readiness checks for one frame: eye distance over frame width (iodFrac), skin luma 0–255, usable skin regions, motion. */
export function readiness({ faceOk, iodFrac, luma, skinCount, motion }) {
  const checks = {
    face: faceOk,
    distance: faceOk && iodFrac > 0.08 && iodFrac < 0.32,
    light: faceOk && luma > 55 && luma < 215,
    skin: skinCount >= 2,
    still: faceOk && motion < 0.06,
  };
  return { checks, dir: { distance: iodFrac <= 0.08 ? 'closer' : 'back', light: luma <= 55 ? 'dark' : 'bright' }, allOk: Object.values(checks).every(Boolean) };
}

let trackerPromise = null; // one face tracker per page, loaded on first use and reused

/** Starts loading face tracking (worker, WebAssembly, model) ahead of start(). A failure is reported by start(). */
export function preloadFaceTracker() {
  trackerPromise ??= createFaceTracker();
  trackerPromise.catch(() => {});
}

/**
 * hooks (all optional):
 *   state(name)            'starting' | 'positioning' | 'measuring' | 'analyzing'
 *   frame(info)            every frame: { checks, dir, allOk, ready, face, samples, width, height }. face is null when not tracked;
 *                          ready means all checks are green and the reading starts by itself after 1.5 s
 *   progress(elapsed, total)  seconds recorded so far, while measuring
 *   camera({ width, height, fps, low })   about once a second: the frame rate actually received
 *   quality(cls, snrDb)    about once a second after 10 s: 'good' | 'fair' | 'weak'
 *   trace(signal)          about 4 times a second after 3 s: the last 8 s of the live pulse signal
 *   done(entry, analysis)  the history record (grade 'rejected' means no number: callers must not save it)
 *   fail(code)             the camera is already off. Codes: see CODES
 */
export function createMeasurement(video, hooks = {}) {
  const work = document.createElement('canvas'), wctx = work.getContext('2d', { willReadFrequently: true });
  const emit = (name, ...args) => hooks[name]?.(...args);
  let s = null; // the running session; replaced on every start, so callbacks from an older one are ignored

  const setState = (state) => { s.state = state; emit('state', state); };

  // Turning a phone swaps the camera frame's width and height. Before recording, follow the new shape; during it,
  // stop: frames of two shapes would mix two different pixel layouts into one signal.
  video.addEventListener('resize', () => {
    if (!s?.cam || !video.videoWidth || (video.videoWidth === work.width && video.videoHeight === work.height)) return;
    if (s.state === 'measuring') return fail('rotated');
    work.width = video.videoWidth; work.height = video.videoHeight;
    Object.assign(s.cam, { width: work.width, height: work.height });
    Object.assign(s, { frame: null, prevMid: null, motion: 0, readySince: null });
  });

  function stop() {
    if (!s) return;
    s.stream?.getTracks().forEach((t) => t.stop());
    s = null;
    video.srcObject = null;
  }

  function fail(code) {
    stop();
    emit('fail', code);
  }

  async function start() {
    stop();
    // Browsers hide mediaDevices outside secure contexts, so this one check covers both cases.
    if (!navigator.mediaDevices?.getUserMedia) return emit('fail', 'unsupported');
    const token = {};
    s = { token, state: null, startedAt: performance.now() };
    setState('starting');
    trackerPromise ??= createFaceTracker();
    const media = navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } });
    let stream;
    try {
      [stream] = await Promise.all([media, trackerPromise.catch((e) => { trackerPromise = null; throw Object.assign(e, { name: 'model' }); })]);
    } catch (e) {
      media.then((st) => st.getTracks().forEach((t) => t.stop()), () => {}); // the camera may have started before the failure
      const code = ALIAS[e.name] ?? e.name;
      if (s?.token === token) fail(CODES.has(code) ? code : 'NotReadableError');
      return;
    }
    if (s?.token !== token) { stream.getTracks().forEach((t) => t.stop()); return; } // stopped meanwhile
    const tracker = await trackerPromise;
    tracker.onResult = (kp, ts) => onFace(token, kp, ts);
    const track = stream.getVideoTracks()[0], settings = track.getSettings?.() ?? {}, caps = track.getCapabilities?.() ?? {};
    track.addEventListener('ended', () => { if (s?.token === token) fail('ended'); }); // unplugged or taken by the OS
    s.stream = stream;
    video.srcObject = stream;
    try { await video.play(); } catch { /* autoplay of muted video is allowed; frames still arrive */ }
    if (s?.token !== token) return; // stopped while the video started
    work.width = video.videoWidth || 640;
    work.height = video.videoHeight || 480;
    Object.assign(s, {
      tracker, frame: null, lastDetect: -Infinity, lastSeen: -Infinity, prevMid: null, motion: 0, readySince: null,
      t0: null, t: [], r: [], g: [], b: [], rois: Object.fromEntries(Object.keys(REGIONS).map((k) => [k, { r: [], g: [], b: [] }])),
      lumaSum: 0, lastDraw: 0, lastQuality: 0, procMs: [], lastMediaTime: -1,
      // What the camera really does, not what was asked: the browser's setting is often 30 while frames arrive at 20.
      cam: { width: work.width, height: work.height, fpsSetting: settings.frameRate ?? null, capFps: caps.frameRate?.max ?? null }, timeSource: null,
      recent: [], frames: 0, missed: 0, lastPresented: null, moving: 0, lastCamStatus: 0, startMs: null,
    });
    setState('positioning');
    nextFrame(token);
  }

  function nextFrame(token) {
    if (s?.token !== token || !s.stream) return;
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback((now, meta) => onFrame(token, now, meta));
    else requestAnimationFrame((now) => onFrame(token, now, null));
  }

  function onFace(token, kp, ts) {
    if (s?.token !== token || !kp) return;
    const f = faceFrame(kp, work.width, work.height);
    if (s.prevMid) s.motion = 0.6 * s.motion + 0.4 * (Math.hypot(f.mid.x - s.prevMid.x, f.mid.y - s.prevMid.y) / f.iod);
    s.prevMid = f.mid; s.frame = smoothFrame(s.frame, f); s.lastSeen = ts;
  }

  function onFrame(token, now, meta) {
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
    s.startMs ??= Math.round(performance.now() - s.startedAt);
    s.recent.push(frameT); if (s.recent.length > 31) s.recent.shift();
    if (now - s.lastCamStatus > 1000 && s.recent.length > 10) {
      s.lastCamStatus = now;
      const fps = liveFps(s);
      emit('camera', { width: s.cam.width, height: s.cam.height, fps, low: fps < 27.5 });
    }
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
    const { checks, dir, allOk } = readiness({ faceOk, iodFrac: s.frame ? s.frame.iod / W : 0, luma, skinCount: skin.length, motion: s.motion });
    const positioning = s.state === 'positioning';
    if (positioning) s.readySince = allOk ? s.readySince ?? now : null;
    emit('frame', { checks, dir, allOk, ready: positioning && allOk, face: s.frame && faceOk ? s.frame : null, samples, width: W, height: H });
    if (s?.token !== token) return; // a hook stopped the session

    if (positioning) {
      if (allOk && now - s.readySince >= READY_HOLD_MS) startRecording();
    } else if (s.state === 'measuring') {
      if (now - s.lastSeen > LOST_FACE_MS) return fail('lost-face');
      if (!mean) s.rec.noSkin++; // left as a gap in the timestamps: the analysis measures it, never fills it silently
      if (mean) {
        s.t0 ??= frameT;
        s.moving += checks.still ? 0 : 1;
        s.t.push(frameT - s.t0); s.r.push(mean[0]); s.g.push(mean[1]); s.b.push(mean[2]); s.lumaSum += luma;
        for (const k of Object.keys(REGIONS)) { // a region briefly without skin carries its last value (or the face mean)
          const src = samples[k]?.mean ?? (s.rois[k].r.length ? [s.rois[k].r.at(-1), s.rois[k].g.at(-1), s.rois[k].b.at(-1)] : mean);
          s.rois[k].r.push(src[0]); s.rois[k].g.push(src[1]); s.rois[k].b.push(src[2]);
        }
      }
      const elapsed = s.t.length ? s.t.at(-1) : 0;
      emit('progress', elapsed, MEASURE_S);
      if (now - s.lastDraw > 250 && elapsed > 3) { s.lastDraw = now; emit('trace', pulseSignal(s, 8)); }
      if (now - s.lastQuality > 1000 && elapsed > 10) {
        s.lastQuality = now;
        const q = slidingHr(pulseSignal(s, 10), FS, 10).snrDb;
        emit('quality', q >= 3 ? 'good' : q >= 0 ? 'fair' : 'weak', q);
      }
      if (s?.token !== token) return;
      s.procMs.push(performance.now() - t0p);
      if (elapsed >= MEASURE_S) return finishRecording();
    }
    nextFrame(token);
  }

  function startRecording() {
    s.rec = { frames: s.frames, missed: s.missed, noSkin: 0 };
    setState('measuring');
    emit('progress', 0, MEASURE_S);
  }

  function finishRecording() {
    const cur = s;
    setState('analyzing');
    stop(); // camera off as soon as recording ends
    const proc = [...cur.procMs].sort((a, b) => a - b), p50Ms = proc[Math.floor(proc.length / 2)], p95Ms = proc[Math.floor(proc.length * 0.95)];
    const frames = cur.frames - cur.rec.frames, missed = cur.missed - cur.rec.missed;
    performance.mark('pulse-measurement', { detail: { frames: cur.t.length, fps: (cur.t.length - 1) / cur.t.at(-1), delivered: frames, missed, timeSource: cur.timeSource, p50Ms, p95Ms } });
    const stats = { luma: cur.lumaSum / cur.t.length, motionFrac: cur.moving / cur.t.length, droppedFrac: missed / (frames + missed || 1) };
    setTimeout(() => {
      const a = analyzeTrace({ t: cur.t, r: cur.r, g: cur.g, b: cur.b, rois: cur.rois, stats });
      // The stored waveform is the exact signal the number came from (chosen method, skin regions), cut to ≤150 points.
      const w = a.wave ?? { x: [], beats: [], fs: FS }, step = Math.max(1, Math.ceil(w.x.length / 150)), r1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
      emit('done', {
        id: crypto.randomUUID(), ts: Date.now(), hr: a.hr, grade: a.grade, snrDb: a.snrDb, spreadBpm: a.spreadBpm, rr: a.rr,
        rmssd: a.hrv?.rmssdMs ?? null, sdnn: a.hrv?.sdnnMs ?? null, fps: a.fps, durationS: a.durationS, flags: a.flags, method: a.method,
        trace: w.x.filter((_, i) => i % step === 0), traceS: w.x.length / w.fs, traceBeats: w.beats,
        camera: {
          ...cur.cam, timeSource: cur.timeSource, frames, missed, noSkin: cur.rec.noSkin, motionFrac: stats.motionFrac, version: a.version,
          jitterMs: r1(a.jitterMs), p50Ms: r1(p50Ms), p95Ms: r1(p95Ms), startMs: cur.startMs,
        },
      }, a);
    }, 30);
  }

  return { start, stop, get state() { return s?.state ?? null; }, get running() { return !!s?.stream; } };
}

function smoothFrame(prev, f) {
  if (!prev) return f;
  const a = 0.4, ang = Math.atan2(f.ux.y, f.ux.x), pAng = Math.atan2(prev.ux.y, prev.ux.x);
  const th = pAng + a * Math.atan2(Math.sin(ang - pAng), Math.cos(ang - pAng));
  return { mid: { x: prev.mid.x + a * (f.mid.x - prev.mid.x), y: prev.mid.y + a * (f.mid.y - prev.mid.y) }, iod: prev.iod + a * (f.iod - prev.iod),
    ux: { x: Math.cos(th), y: Math.sin(th) }, uy: { x: -Math.sin(th), y: Math.cos(th) } };
}

function pulseSignal(s, seconds) {
  const t = s.t, i0 = Math.max(0, t.findIndex((x) => x >= t.at(-1) - seconds));
  const tt = t.slice(i0), R = resample(tt, s.r.slice(i0), FS), G = resample(tt, s.g.slice(i0), FS), B = resample(tt, s.b.slice(i0), FS);
  return bandpass(pos(R, G, B, FS), ...HR_BAND, FS);
}

const liveFps = (s) => (s.recent.length > 1 ? (s.recent.length - 1) / (s.recent.at(-1) - s.recent[0]) : NaN);
