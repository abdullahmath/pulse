import { analyzeTrace, DSP_VERSION, isSkinColor } from './src/dsp.mjs';

const $ = (id) => document.getElementById(id);
const video = $('video'), overlay = $('overlay'), work = document.createElement('canvas');
// ROI boxes [x, y, w, h] as fractions of the (unmirrored) frame, placed inside the face guide.
// shortcut: fixed ROIs require the face to stay in the oval; Phase 1 replaces this with MediaPipe landmark ROIs + skin masks.
const ROIS = { forehead: [0.42, 0.2, 0.16, 0.08], leftCheek: [0.35, 0.47, 0.09, 0.09], rightCheek: [0.56, 0.47, 0.09, 0.09] };
let stream = null, wctx = null, rec = null, lastTrace = null, lastMediaTime = -1;
const recent = []; // frame timestamps (s) in the last second, for live fps

function status(msg, kind = '') { $('status').textContent = msg; $('status').className = kind; }

async function startCamera() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    status('Camera unavailable: open this page from http://localhost (run "npm run serve").', 'error'); return;
  }
  status('Waiting for camera permission…');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } });
  } catch (e) {
    const msg = { NotAllowedError: 'Camera permission denied. Allow it from the address bar, then press Start again.', NotFoundError: 'No camera found.', NotReadableError: 'The camera is in use by another app.' }[e.name];
    status(msg ?? `Camera error: ${e.message}`, 'error'); return;
  }
  video.srcObject = stream;
  await video.play();
  work.width = overlay.width = video.videoWidth;
  work.height = overlay.height = video.videoHeight;
  wctx = work.getContext('2d', { willReadFrequently: true });
  $('placeholder').hidden = true;
  $('btn-start').disabled = true; $('btn-record').disabled = false;
  status('Camera on. Align your face with the oval, then press Record.', 'ok');
  nextFrame();
}

function stopCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null; video.srcObject = null;
  $('placeholder').hidden = false;
  $('btn-start').disabled = false; $('btn-record').disabled = true; $('btn-stop').disabled = true;
}

function nextFrame() {
  if (!stream) return;
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onFrame);
  else requestAnimationFrame((now) => onFrame(now, null));
}

function onFrame(now, meta) {
  if (!stream) return;
  if (!meta) { // rAF fallback fires faster than the camera: skip repeated frames
    if (video.currentTime === lastMediaTime) return nextFrame();
    lastMediaTime = video.currentTime;
  }
  const ts = (meta?.captureTime ?? now) / 1000, W = work.width, H = work.height;
  wctx.drawImage(video, 0, 0, W, H);
  let sr = 0, sg = 0, sb = 0, cnt = 0, sat = 0;
  const roi = {};
  for (const [name, [x, y, w, h]] of Object.entries(ROIS)) {
    const px = wctx.getImageData(Math.round(x * W), Math.round(y * H), Math.round(w * W), Math.round(h * H)).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < px.length; i += 4) {
      r += px[i]; g += px[i + 1]; b += px[i + 2];
      if (px[i] >= 250 || px[i + 1] >= 250 || px[i + 2] >= 250) sat++;
    }
    const n = px.length / 4;
    roi[name] = [r / n, g / n, b / n];
    sr += r; sg += g; sb += b; cnt += n;
  }
  const m = [sr / cnt, sg / cnt, sb / cnt], luma = 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2], satFrac = sat / cnt;

  recent.push(ts);
  while (recent.length && ts - recent[0] > 1) recent.shift();
  const fps = recent.length - 1;
  const warn = [];
  setChip('chip-fps', `fps ${fps}`, fps < 20 && warn.push('low frame rate'));
  setChip('chip-luma', `brightness ${luma.toFixed(0)}`, (luma < 60 && warn.push('too dark')) || (luma > 220 && warn.push('too bright')));
  setChip('chip-sat', `glare ${(satFrac * 100).toFixed(1)}%`, satFrac > 0.05 && warn.push('glare on skin'));
  const offSkin = Object.keys(roi).filter((k) => !isSkinColor(roi[k]));
  if (offSkin.length) warn.push(`box not on skin (${offSkin.join(', ')}): move so the dashed boxes sit on forehead and cheeks`);
  drawGuide(warn.length > 0, offSkin);
  if (!rec && warn.length) status(`Adjust: ${warn.join('; ')}`);
  else if (!rec) status('Camera on. Boxes are on skin: press Record and hold still.', 'ok');

  if (rec) {
    if (rec.t0 == null) rec.t0 = ts;
    rec.t.push(+(ts - rec.t0).toFixed(4));
    rec.r.push(+m[0].toFixed(3)); rec.g.push(+m[1].toFixed(3)); rec.b.push(+m[2].toFixed(3));
    for (const k in roi) roi[k].forEach((v, i) => rec.rois[k]['rgb'[i]].push(+v.toFixed(3)));
    rec.lumaSum += luma; rec.satSum += satFrac;
    const done = (ts - rec.t0) / rec.durationS;
    $('progress').value = Math.min(1, done);
    status(warn.length ? `Recording… ${warn.join(', ')}` : `Recording… ${Math.ceil(rec.durationS - (ts - rec.t0))} s left. Hold still.`);
    if (done >= 1) return finish(false);
  }
  nextFrame();
}

function setChip(id, text, isWarn) { const el = $(id); el.textContent = text; el.classList.toggle('warn', !!isWarn); }

function drawGuide(warn, offSkin = []) {
  const c = overlay.getContext('2d'), W = overlay.width, H = overlay.height;
  c.clearRect(0, 0, W, H);
  c.lineWidth = 3;
  c.strokeStyle = warn ? '#e0a63a' : '#3fb8ae';
  c.beginPath(); c.ellipse(0.5 * W, 0.45 * H, 0.17 * W, 0.3 * H, 0, 0, 2 * Math.PI); c.stroke();
  c.lineWidth = 2; c.setLineDash([4, 4]);
  for (const [name, [x, y, w, h]] of Object.entries(ROIS)) {
    c.strokeStyle = offSkin.includes(name) ? '#e5484d' : '#3fb8ae';
    c.strokeRect(x * W, y * H, w * W, h * H);
  }
  c.setLineDash([]);
}

function startRecording() {
  const empty = () => ({ r: [], g: [], b: [] });
  rec = { durationS: Number($('duration').value), t0: null, t: [], r: [], g: [], b: [], rois: { forehead: empty(), leftCheek: empty(), rightCheek: empty() }, lumaSum: 0, satSum: 0 };
  $('btn-record').disabled = true; $('btn-stop').disabled = false; $('progress').value = 0;
}

function finish(aborted) {
  const n = rec.t.length, settings = stream?.getVideoTracks()[0]?.getSettings() ?? {};
  lastTrace = {
    format: 'rppg-trace/1', createdAt: new Date().toISOString(), dspVersion: DSP_VERSION, aborted,
    camera: { width: settings.width, height: settings.height, frameRateRequested: 30, frameRateReported: settings.frameRate },
    roiLayout: ROIS, t: rec.t, r: rec.r, g: rec.g, b: rec.b, rois: rec.rois,
    stats: { luma: n ? rec.lumaSum / n : null, satFrac: n ? rec.satSum / n : null },
  };
  rec = null;
  stopCamera();
  $('btn-download').disabled = false;
  status(aborted ? 'Stopped early. You can still analyze or download what was recorded.' : 'Done. Camera turned off.', 'ok');
  render(lastTrace);
  if (n > 2) saveToProject(withReference(lastTrace));
}

async function saveToProject(trace) {
  try {
    const res = await fetch('/api/traces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(trace) });
    if (!res.ok) throw new Error(await res.text());
    status(`${$('status').textContent} Saved to ${(await res.json()).file}.`, 'ok');
  } catch (e) {
    status(`${$('status').textContent} Auto-save failed (${e.message}); use Download trace.`, 'error');
  }
}

function withReference(trace) {
  const num = (id) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : null; };
  return { ...trace, ref: { hr: num('ref-hr'), rr: num('ref-rr'), device: $('ref-device').value.trim() || null }, conditions: { lighting: $('lighting').value, notes: $('notes').value.trim() || null } };
}

function download() {
  const trace = withReference(lastTrace), stamp = trace.createdAt.replace(/[-:]/g, '').slice(0, 15);
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(trace)], { type: 'application/json' })), download: `trace-${stamp}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const fmt = (v, d = 1) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(d));

function render(trace) {
  const a = analyzeTrace(trace), ref = trace.ref ?? withReference(trace).ref, rows = [];
  const err = (est, truth) => (est != null && truth != null ? ` (error ${fmt(est - truth)})` : '');
  rows.push(`<p><span class="grade ${a.grade}">${a.grade}</span> <span class="muted">signal quality</span></p>`);
  if (a.grade !== 'rejected') {
    rows.push(`<p><span class="big">${fmt(a.hr)}</span> bpm <span class="muted">via ${a.method}${err(a.hr, ref.hr)}</span></p>`);
  } else {
    rows.push('<p>No reliable reading. Check light, stillness and framing, then record again.</p>');
  }
  rows.push('<table><tbody>');
  rows.push(`<tr><th>Breathing rate</th><td>${fmt(a.rr)} /min${a.rrSource ? ` <span class="muted">(${a.rrSource})</span>` : ''}${err(a.rr, ref.rr)}</td></tr>`);
  rows.push(`<tr><th>RMSSD / SDNN</th><td>${a.hrv ? `${fmt(a.hrv.rmssdMs, 0)} / ${fmt(a.hrv.sdnnMs, 0)} ms` : '— (withheld unless quality is high)'}</td></tr>`);
  rows.push(`<tr><th>SNR / window spread</th><td>${fmt(a.snrDb)} dB / ${fmt(a.spreadBpm)} bpm</td></tr>`);
  // box names come from the loaded file: escape before they reach innerHTML
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  rows.push(`<tr><th>Skin boxes used</th><td>${a.roisUsed ? a.roisUsed.map(esc).join(', ') : 'all (none looked like skin)'}</td></tr>`);
  rows.push(`<tr><th>Duration / fps / jitter</th><td>${fmt(a.durationS)} s / ${fmt(a.fps)} / ${fmt(a.jitterMs)} ms</td></tr>`);
  rows.push(`<tr><th>Flags</th><td>${a.flags?.length ? a.flags.join(', ') : 'none'}</td></tr>`);
  rows.push('</tbody></table>');
  if (a.methods) {
    rows.push('<h2 style="margin-top:16px">By method</h2><table><thead><tr><th>Method</th><th>HR</th><th>SNR (dB)</th><th>Spread</th></tr></thead><tbody>');
    for (const [k, v] of Object.entries(a.methods)) rows.push(`<tr><td>${k}${k === 'green' ? ' <span class="muted">(baseline)</span>' : ''}</td><td>${fmt(v.hr)}</td><td>${fmt(v.snrDb)}</td><td>${fmt(v.spreadBpm)}</td></tr>`);
    rows.push('</tbody></table>');
  }
  $('results-body').innerHTML = rows.join('');
  $('results').hidden = false;
}

async function loadFile(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const trace = JSON.parse(await file.text());
    const n = trace?.t?.length;
    if (!n || n < 3 || ['r', 'g', 'b'].some((k) => !Array.isArray(trace[k]) || trace[k].length !== n) || !trace.t.every(Number.isFinite)) throw new Error('missing or mismatched t/r/g/b arrays');
    lastTrace = trace;
    render(trace);
    status(`Analyzed ${file.name}.`, 'ok');
  } catch (err) {
    status(`Could not read that trace: ${err.message}`, 'error');
  }
}

$('btn-start').addEventListener('click', startCamera);
$('btn-record').addEventListener('click', startRecording);
$('btn-stop').addEventListener('click', () => (rec ? finish(true) : stopCamera()));
$('btn-download').addEventListener('click', download);
$('file').addEventListener('change', loadFile);
document.addEventListener('visibilitychange', () => { if (document.hidden && rec) { status('Tab hidden: recording stopped (browsers throttle hidden tabs).', 'error'); finish(true); } });
