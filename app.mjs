// Pulse app: readings list, guided measurement, results. All processing stays in this tab.
import { regionPolygons } from './src/face.mjs';
import { baseline, createHistory, toCsv } from './src/history.mjs';
import './src/nav.mjs';
import { createMeasurement, MEASURE_S, preloadFaceTracker } from './src/session.mjs';
import { ar, en } from './src/strings.mjs';

const $ = (id) => document.getElementById(id);
const history = createHistory();
const views = { home: $('view-home'), measure: $('view-measure'), result: $('view-result') };
const S = document.documentElement.lang === 'ar' ? ar : en;
const fmtTime = new Intl.DateTimeFormat(S.locale, { dateStyle: 'medium', timeStyle: 'short' });
let attempt = null;

// ---------------- Router ----------------
function route() {
  const h = location.hash || '#/';
  if (!h.startsWith('#/measure')) stopMeasure();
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
// '#main' would reach the router, which reads every hash as a screen: move focus to this screen's heading instead.
document.querySelector('a.skip').addEventListener('click', (e) => { e.preventDefault(); Object.values(views).find((v) => !v.hidden)?.querySelector('h1')?.focus(); });
window.addEventListener('pagehide', stopMeasure);
// Back/forward cache restores the page as it was left, camera already off: redraw the screen from scratch.
window.addEventListener('pageshow', (e) => { if (e.persisted) route(); });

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
// The loop itself lives in src/session.mjs (shared with the mobile app); this section only renders it.
const video = $('video'), overlay = $('overlay');
const RES_CAP = $('res-cap').textContent;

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

const m = createMeasurement(video, {
  state(name) {
    if (name === 'starting') setState('starting', S.starting[0], S.starting[1], { stageMsg: S.starting[2] });
    if (name === 'positioning') setState('positioning', ...S.positioning);
    if (name === 'measuring') { setState('measuring', ...S.measuring); $('trace-label').textContent = S.traceLive; }
    if (name === 'analyzing') { clearCanvas(overlay); setState('analyzing', S.analyzing[0], S.analyzing[1], { stageMsg: S.analyzing[2] }); }
  },
  frame({ checks, dir, ready, face, samples, width, height }) {
    if (overlay.width !== width || overlay.height !== height) { overlay.width = width; overlay.height = height; overlay.parentElement.style.setProperty('--ar', width / height); }
    for (const li of $('checks').children) li.dataset.state = checks[li.dataset.check] ? 'ok' : 'bad';
    drawOverlay(face, samples);
    const first = Object.keys(checks).find((k) => !checks[k]);
    if (m.state === 'positioning') $('measure-hint').textContent = ready ? S.startingNow : first in dir ? S.hints[dir[first]] : S.positioning[1];
    else if (m.state === 'measuring') $('measure-hint').textContent = !checks.still ? S.hints.still : !checks.light ? S.hints[dir.light] : S.measuring[1];
  },
  progress: updateProgress,
  camera({ width, height, fps, low }) {
    $('camera-status').textContent = S.cameraStatus(width, height, Math.round(fps), low);
    $('camera-status').hidden = false;
  },
  quality(cls) { $('quality').className = `quality q-${cls}`; $('quality').textContent = S.quality[cls]; },
  trace: drawLiveTrace,
  done(entry) {
    if (entry.grade === 'rejected') { attempt = entry; location.hash = '#/result/attempt'; return; }
    history.add(entry);
    location.hash = `#/result/${encodeURIComponent(entry.id)}`;
  },
  fail,
});

function initMeasure() {
  stopMeasure();
  $('trace-label').textContent = S.traceIdle;
  clearCanvas($('trace'));
  setState('primer', S.primer[0], S.primer[1], { stageMsg: S.primer[2] });
  preloadFaceTracker(); // someone on this screen is about to measure: face tracking is ready sooner after the tap
}

const RING = 2 * Math.PI * 52;
function updateProgress(elapsed) {
  const done = Math.min(1, elapsed / MEASURE_S);
  $('ring').style.strokeDasharray = `${RING}`;
  $('ring').style.strokeDashoffset = `${RING * (1 - done)}`;
  $('secs').textContent = String(Math.max(0, Math.ceil(MEASURE_S - elapsed)));
}

function drawLiveTrace(sig) {
  const c = $('trace'), ctx = c.getContext('2d'), dpr = devicePixelRatio || 1;
  c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr;
  const peak = Math.max(...sig.map(Math.abs)) || 1;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--signal');
  ctx.lineWidth = 2 * dpr; ctx.lineJoin = 'round';
  ctx.beginPath();
  sig.forEach((v, i) => ctx[i ? 'lineTo' : 'moveTo']((i / (sig.length - 1)) * c.width, c.height / 2 - (v / peak) * c.height * 0.42));
  ctx.stroke();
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

function stopMeasure() {
  m.stop();
  clearCanvas(overlay);
}

function fail(code) {
  stopMeasure();
  const [title, hint] = S.errors[code] ?? S.errors.NotReadableError;
  setState('error', title, hint, { stageMsg: title });
}

$('begin').addEventListener('click', () => m.start());
$('retry').addEventListener('click', initMeasure);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && m.running) m.state === 'measuring' ? fail('hidden') : initMeasure();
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
