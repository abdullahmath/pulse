// Every screen of the app. A screen function returns { node, title, mode?, onLeave?, onPause?, onResume? }.
// Numbers shown are always from stored readings or the live session; nothing is invented or filled in.
import { DSP_VERSION } from '../src/dsp.mjs';
import { baseline, toCsv } from '../src/history.mjs';
import { createMeasurement, MEASURE_S } from '../src/session.mjs';
import { clear, drawFace, drawLive, traceSvg, trendSvg } from './chart.mjs';
import { evaluateGates } from './gates.mjs';
import { periodStats } from './insights-data.mjs';
import { appInfo, forgetShared, haptic, keepAwake, setReminder, share } from './native.mjs';
import { confirmSheet, dayLabel, el, fmtNum, icon, startOfDay, timeLabel, toast } from './ui.mjs';

export const ROUTES = ['onboarding', 'home', 'history', 'insights', 'settings', 'measure', 'result', 'privacy', 'about', 'diagnostics'];
const SOURCE_URL = 'https://github.com/abdullahmath/pulse';
const DAY = 86_400_000, EXPORT_FILE = 'pulse-readings.csv', DIAG_FILE = 'pulse-diagnostics.json';
// Copies left in the app's cache by earlier shares: deleting readings removes them too.
const forgetExports = () => Promise.all([forgetShared(EXPORT_FILE), forgetShared(DIAG_FILE)]);
// 1×1 transparent GIF: without a poster, Android's WebView draws a grey play-button placeholder until the camera starts.
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

// ---------- shared pieces ----------
function bar(app, title, { back = false, close = false, action = null } = {}) {
  return el('header', { class: 'bar' },
    back && el('button', { class: 'icon-btn', type: 'button', 'aria-label': app.t.back, onclick: app.back }, icon('back')),
    close && el('button', { class: 'icon-btn', type: 'button', 'aria-label': app.t.close, onclick: app.back }, icon('close')),
    el('h1', { tabindex: '-1' }, title), action);
}
const screen = (cls, ...children) => el('section', { class: `screen ${cls}` }, ...children);
const reliable = (e) => e.grade === 'high' || e.grade === 'medium';
// A low-quality number is always shown as an estimate (≈), never in the same form as a reliable one.
const hrText = (e, t) => (e.grade === 'low' ? t.estimate(Math.round(e.hr)) : String(Math.round(e.hr)));
const badge = (grade, t) => el('span', { class: `badge q-${grade}` }, t.grade[grade]);
const fullTime = (ts, t) => new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(ts);

function segmented(name, label, options, value, onChange) {
  return el('fieldset', { class: 'seg' }, el('legend', { class: 'sr' }, label),
    ...options.map(([v, text]) => el('label', {},
      el('input', { type: 'radio', name, value: v, checked: v === value, onchange: () => onChange(v) }), el('span', {}, text))));
}

function row({ label, value, help, onclick, href, iconName, chevron = !!onclick, external = false }) {
  const body = [iconName && icon(iconName), el('span', { class: 'row-text' }, el('span', { class: 'row-label' }, label), help && el('span', { class: 'row-help' }, help)),
    value != null && el('span', { class: 'row-value' }, value), external ? icon('external') : chevron && icon('chevron')];
  if (href) return el('a', { class: 'row', href, target: '_blank', rel: 'noopener' }, ...body);
  return onclick ? el('button', { class: 'row', type: 'button', onclick }, ...body) : el('div', { class: 'row' }, ...body);
}

function readingRow(app, e) {
  const t = app.t;
  return el('button', { class: 'reading', type: 'button', onclick: () => app.go('result', e.id) },
    el('span', { class: 'reading-time' }, timeLabel(e.ts, t)),
    el('span', { class: 'reading-hr num' }, hrText(e, t), el('small', {}, ` ${t.bpm}`)),
    badge(e.grade, t), icon('chevron'));
}

// ---------- onboarding ----------
export function onboarding(app) {
  const t = app.t, O = t.onboarding;
  const node = screen('onboarding',
    el('div', { class: 'ob-mark' }, icon('pulse')),
    el('h1', { tabindex: '-1' }, O.title),
    el('ol', { class: 'ob-points' }, ...O.points.map(([h, p], i) => el('li', {}, icon(['pulse', 'shield', 'info'][i]), el('div', {}, el('h2', {}, h), el('p', {}, p))))),
    segmented('ob-lang', O.language, [['en', 'English'], ['ar', 'العربية']], document.documentElement.lang, (lang) => { app.saveSettings({ lang }); app.render(); }),
    el('button', { class: 'btn primary wide', type: 'button', onclick: () => { app.saveSettings({ onboarded: true }); app.replace('home'); } }, O.start));
  return { node, title: O.title };
}

// ---------- home ----------
export function home(app) {
  const t = app.t, H = t.home, list = app.history.list(), latest = list[0];
  const week = list.filter((e) => reliable(e) && e.ts > Date.now() - 7 * DAY), weekStats = periodStats(list, 'week');
  const hero = latest
    ? el('button', { class: 'latest', type: 'button', onclick: () => app.go('result', latest.id) },
      el('span', { class: 'latest-when' }, `${dayLabel(latest.ts, t)}, ${timeLabel(latest.ts, t)}`),
      el('span', { class: 'latest-hr num' }, hrText(latest, t), el('small', {}, ` ${t.bpm}`)),
      badge(latest.grade, t), traceSvg(latest, { compact: true }))
    : el('div', { class: 'empty' }, el('h2', {}, H.emptyTitle), el('p', {}, H.emptyBody));
  const node = screen('home',
    el('header', { class: 'bar brand' }, icon('pulse'), el('h1', { tabindex: '-1' }, 'Pulse')),
    hero,
    el('div', { class: 'cta' },
      el('button', { class: 'btn primary wide', type: 'button', onclick: () => app.go('measure') }, icon('pulse'), H.measure),
      el('p', { class: 'note' }, H.measureNote)),
    list.length > 0 && el('section', { class: 'group' },
      el('h2', {}, H.week),
      el('p', {}, week.length ? H.weekSummary(week.length, fmtNum(Math.round(weekStats.current.median), t)) : H.weekNone),
      row({ label: H.allReadings, value: t.history.count(list.length), onclick: () => app.go('history') })));
  return { node, title: t.tabs.home };
}

// ---------- measure ----------
export function measure(app) {
  const t = app.t, M = t.measure, CHECKS = ['face', 'distance', 'light', 'skin', 'still'];
  const video = el('video', { playsinline: true, muted: true, 'aria-hidden': 'true', poster: BLANK });
  video.muted = true;
  const overlay = el('canvas', { class: 'overlay', 'aria-hidden': 'true' }), live = el('canvas', { class: 'live', 'aria-hidden': 'true' });
  const stageMsg = el('p', { class: 'stage-msg' }), title = el('h2', { class: 'm-title' }), hint = el('p', { class: 'm-hint', 'aria-live': 'polite' });
  const checkEls = Object.fromEntries(CHECKS.map((k) => [k, el('li', { 'data-ok': 'false' }, el('span', { class: 'dot', 'aria-hidden': 'true' }), el('span', {}, M.checks[k]), el('span', { class: 'sr' }, M.checkState.bad))]));
  const fill = el('span'), secs = el('span', { class: 'secs num' }), quality = el('span', { class: 'quality' }), fps = el('span', { class: 'fps num' });
  const button = el('button', { class: 'btn primary wide', type: 'button' });
  const panel = el('div', { class: 'panel' }, title, hint,
    el('ul', { class: 'checks' }, ...Object.values(checkEls)),
    el('div', { class: 'progress' }, el('div', { class: 'track', 'aria-hidden': 'true' }, fill), secs),
    live, el('p', { class: 'meta' }, quality, fps), button);
  const node = screen('measure', bar(app, M.title, { close: true }),
    el('div', { class: 'stage' }, video, overlay, stageMsg), panel);

  let state = 'idle', lastHint = '';
  const say = (text) => { if (text !== lastHint) { lastHint = text; hint.textContent = text; } };
  function setState(s, { head, body, msg = '', action = null } = {}) {
    state = s;
    node.dataset.state = s;
    title.textContent = head ?? '';
    say(body ?? '');
    stageMsg.textContent = msg;
    button.hidden = !action;
    if (action) { button.textContent = action[0]; button.onclick = action[1]; }
  }
  const idle = () => setState('idle', { head: t.primer[0], body: t.primer[1], msg: t.primer[2], action: [M.begin, begin] });
  function begin() { keepAwake(true); m.start(); }
  function stop() { m.stop(); keepAwake(false); clear(overlay); }
  function showError(code) {
    stop();
    const [head, body] = t.errors[code] ?? t.errors.NotReadableError;
    setState('error', { head, body, msg: head, action: [M.retry, begin] });
  }

  const m = createMeasurement(video, {
    state(s) {
      if (s === 'starting') setState('starting', { head: t.starting[0], body: t.starting[1], msg: t.starting[2] });
      if (s === 'positioning') setState('positioning', { head: t.positioning[0], body: t.positioning[1] });
      if (s === 'measuring') { setState('measuring', { head: t.measuring[0], body: t.measuring[1] }); quality.textContent = ''; }
      if (s === 'analyzing') { clear(overlay); setState('analyzing', { head: t.analyzing[0], body: t.analyzing[1], msg: t.analyzing[2] }); }
    },
    frame(info) {
      drawFace(overlay, info);
      for (const k of CHECKS) {
        const ok = info.checks[k];
        if (checkEls[k].dataset.ok !== String(ok)) { checkEls[k].dataset.ok = String(ok); checkEls[k].lastChild.textContent = ok ? M.checkState.ok : M.checkState.bad; }
      }
      const { checks, dir } = info, first = CHECKS.find((k) => !checks[k]);
      if (state === 'positioning') say(info.ready ? t.startingNow : first === 'still' ? t.hints.still : first in dir ? t.hints[dir[first]] : t.positioning[1]);
      if (state === 'measuring') say(!checks.still ? t.hints.still : !checks.light ? t.hints[dir.light] : t.measuring[1]);
    },
    progress(elapsed, total) {
      fill.style.inlineSize = `${Math.min(100, (100 * elapsed) / total)}%`;
      secs.textContent = M.left(Math.max(0, Math.ceil(total - elapsed)));
    },
    camera({ fps: f }) { fps.textContent = M.fps(Math.round(f)); },
    quality(cls) { quality.textContent = t.quality[cls]; quality.dataset.q = cls; },
    trace: (sig) => drawLive(live, sig),
    async done(entry) {
      keepAwake(false);
      haptic(entry.grade === 'rejected' ? 'error' : 'done');
      const c = entry.camera ?? {}, before = app.diag.list().length;
      // The first reading after the app opens measures a cold camera start; the very first one ever also includes the
      // time spent on the permission prompt, so it is not counted as a cold start.
      app.diag.add({ ts: entry.ts, fps: entry.fps, timeSource: c.timeSource, jitterMs: c.jitterMs, frames: c.frames, missed: c.missed, p95Ms: c.p95Ms, startMs: c.startMs, cold: !app.measured && before > 0, grade: entry.grade });
      app.measured = true;
      if (entry.grade === 'rejected') { app.attempt = entry; return app.replace('result', 'attempt'); }
      app.history.add(entry);
      if (!(await app.flush())) toast(t.saveFailed);
      app.replace('result', entry.id);
    },
    fail(code) { haptic('error'); showError(code); },
  });
  idle();
  return {
    node, title: M.title, mode: 'instrument',
    onLeave: stop,
    // Leaving the app stops the camera. A reading in progress cannot continue unseen, so it ends with an explanation.
    onPause() { if (!m.running) return; if (state === 'measuring') showError('hidden'); else { stop(); idle(); } },
  };
}

// ---------- result ----------
export function result(app, id) {
  const t = app.t, R = t.result, e = id === 'attempt' ? app.attempt : app.history.get(id), ok = e && e.grade !== 'rejected';
  if (!e) return { node: screen('result', bar(app, R.title, { back: true }), el('div', { class: 'empty' }, el('h2', {}, t.notFound), el('p', {}, t.summary.notFound))), title: R.title };
  const M = t.metrics, fixed = (v, d) => (Number.isFinite(v) ? v.toFixed(d) : null), val = (v, d, f) => (fixed(v, d) ? f(fixed(v, d)) : null);
  // A withheld metric says why in its own row; those reasons are then left out of the notes.
  const known = (Array.isArray(e.flags) ? e.flags : []).filter((f) => Object.hasOwn(t.flags, f)), why = (re) => known.find((f) => re.test(f));
  const rrWhy = why(/^rr-(?!uncertain)/), prvWhy = why(/^(prv-|hrv-unreliable)/);
  const rrVal = ok && val(e.rr, 0, M.breathing[1]), prvVal = ok && val(e.rmssd, 0, M.hrv[1]);
  const metrics = [
    [M.breathing[0], rrVal || t.notAvailable, !rrVal && rrWhy ? t.flags[rrWhy] : M.breathing[2]],
    [M.hrv[0], prvVal || t.notAvailable, !prvVal && prvWhy ? t.flags[prvWhy] : M.hrv[2]],
    [M.clarity[0], val(e.snrDb, 1, M.clarity[1]) ?? '—', M.clarity[2]],
    [M.camera[0], val(e.fps, 0, M.camera[1]) ?? '—', M.camera[2]],
  ];
  const notes = [...known.filter((f) => f !== rrWhy && f !== prvWhy).map((f) => t.flags[f]), ...(ok ? [] : t.tips)];
  const base = ok ? baseline(app.history.list(), e.ts) : null, delta = base ? Math.round(e.hr) - Math.round(base.bpm) : 0;
  const c = e.camera ?? {};
  const details = [
    [R.rows.time, fullTime(e.ts, t)],
    [R.rows.duration, R.durationValue(Math.round(e.durationS ?? 0))],
    Number.isFinite(c.width) && [R.rows.camera, R.cameraValue(c.width, c.height, Math.round(e.fps ?? 0))],
    Number.isFinite(c.jitterMs) && [R.rows.timing, R.timingValue(c.jitterMs)],
    [R.rows.engine, c.version ?? '—'],
  ].filter(Boolean);
  const saved = ok && id !== 'attempt';
  const node = screen('result', bar(app, R.title, { back: true }),
    el('div', { class: 'result-head' },
      el('p', { class: 'result-hr num' }, ok ? hrText(e, t) : t.noReading, ok && el('small', {}, ` ${t.bpm}`)),
      ok && badge(e.grade, t),
      el('p', { class: 'result-when' }, `${dayLabel(e.ts, t)}, ${timeLabel(e.ts, t)}`)),
    e.trace?.length > 1 && el('figure', { class: 'result-trace' }, traceSvg(e, { label: t.waveCaption }), el('figcaption', {}, t.waveCaption)),
    el('p', { class: 'summary' }, ok ? t.summary[e.grade] : t.summary.rejected),
    ok && el('p', {}, !base ? t.baseline.none : Math.abs(delta) <= 5 ? t.baseline.same(Math.round(base.bpm), base.n) : t.baseline[delta > 0 ? 'above' : 'below'](Math.abs(delta), Math.round(base.bpm), base.n)),
    ok && el('p', { class: 'context' }, e.hr < 50 || e.hr > 110 ? t.context.outside : t.context.typical),
    !saved && id === 'attempt' && el('p', { class: 'note' }, R.attempt),
    ok && el('dl', { class: 'metrics' }, ...metrics.map(([k, v, help]) => el('div', {}, el('dt', {}, k), el('dd', {}, el('span', { class: 'num' }, v), el('span', { class: 'help' }, help))))),
    notes.length > 0 && el('ul', { class: 'notes' }, ...notes.map((n) => el('li', {}, n))),
    el('details', { class: 'details' }, el('summary', {}, R.details), el('dl', {}, ...details.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))))),
    el('div', { class: 'actions' },
      el('button', { class: 'btn primary wide', type: 'button', onclick: () => app.replace('measure') }, ok ? R.again : t.measure.retry),
      saved && el('button', { class: 'btn quiet', type: 'button', onclick: async () => {
        if (!(await share({ title: 'Pulse', text: R.shareText(hrText(e, t), t.grade[e.grade], fullTime(e.ts, t)) }))) toast(t.shareFailed);
      } }, icon('share'), R.share),
      saved && el('button', { class: 'btn quiet danger-text', type: 'button', onclick: async () => {
        if (!(await confirmSheet({ text: R.removeConfirm, confirm: R.remove, cancel: t.cancel }))) return;
        app.history.remove(e.id); await app.flush(); await forgetExports(); toast(R.removed); app.back();
      } }, icon('trash'), R.remove)));
  return { node, title: R.title };
}

// ---------- history ----------
export function history(app) {
  const t = app.t, Hs = t.history, all = app.history.list();
  const view = { filter: app.historyFilter ?? 'all', period: app.historyPeriod ?? 'all' };
  const listEl = el('div', { class: 'days' }), countEl = el('p', { class: 'count' });
  function draw() {
    const since = view.period === 'week' ? Date.now() - 7 * DAY : view.period === 'month' ? Date.now() - 30 * DAY : -Infinity;
    const shown = all.filter((e) => e.ts >= since && (view.filter === 'all' || reliable(e)));
    countEl.textContent = all.length ? Hs.count(shown.length) : '';
    const days = new Map();
    for (const e of shown) { const d = startOfDay(e.ts); if (!days.has(d)) days.set(d, []); days.get(d).push(e); }
    listEl.replaceChildren(...(shown.length ? [...days].map(([d, es]) => el('section', { class: 'day' }, el('h2', {}, dayLabel(d, t)), ...es.map((e) => readingRow(app, e))))
      : [el('p', { class: 'empty-line' }, all.length ? Hs.emptyFiltered : Hs.empty)]));
  }
  const set = (k) => (v) => { view[k] = v; app[`history${k[0].toUpperCase()}${k.slice(1)}`] = v; draw(); };
  const node = screen('history', bar(app, Hs.title),
    all.length > 0 && el('div', { class: 'filters' },
      segmented('h-filter', Hs.title, Object.entries(Hs.filters), view.filter, set('filter')),
      segmented('h-period', Hs.title, Object.entries(Hs.periods), view.period, set('period'))),
    countEl, listEl, all.length > 0 && el('p', { class: 'note' }, Hs.reliableNote));
  draw();
  return { node, title: Hs.title };
}

// ---------- trends ----------
export function insights(app) {
  const t = app.t, I = t.insights, list = app.history.list();
  let period = app.insightsPeriod ?? 'week';
  const body = el('div', { class: 'insight' });
  function draw() {
    const s = periodStats(list, period), cur = s.current, prevName = I.previous[period];
    if (!cur.n) return body.replaceChildren(el('p', { class: 'empty-line' }, I.empty));
    const cmp = !s.compare ? I.cannotCompare : s.compare.delta === 0 ? I.same(prevName) : I[s.compare.delta < 0 ? 'lower' : 'higher'](fmtNum(Math.abs(s.compare.delta), t), prevName);
    body.replaceChildren(
      el('div', { class: 'insight-head' }, el('p', { class: 'label' }, I.median), el('p', { class: 'big num' }, fmtNum(Math.round(cur.median), t), el('small', {}, ` ${t.bpm}`)), el('p', { class: 'compare' }, cmp)),
      trendSvg(cur, { label: I.chartLabel(cur.n, fmtNum(cur.lo, t), fmtNum(cur.hi, t)), start: period === 'day' ? timeLabel(cur.from, t) : dayLabel(cur.from, t), end: t.today }),
      el('dl', { class: 'facts' },
        el('div', {}, el('dt', {}, I.range), el('dd', { class: 'num' }, I.rangeValue(fmtNum(cur.lo, t), fmtNum(cur.hi, t)))),
        el('div', {}, el('dt', {}, I.readings), el('dd', { class: 'num' }, fmtNum(cur.n, t)))));
  }
  const node = screen('insights', bar(app, I.title),
    segmented('i-period', I.title, Object.entries(I.periods), period, (v) => { period = app.insightsPeriod = v; draw(); }),
    body, el('p', { class: 'note' }, I.note));
  draw();
  return { node, title: I.title };
}

// ---------- settings ----------
export function settings(app) {
  const t = app.t, St = t.settings, s = app.settings;
  const two = (n) => String(n).padStart(2, '0');
  const reminderText = () => (s.reminder.on ? St.reminderOn(timeLabel(new Date(2000, 0, 1, s.reminder.hour, s.reminder.minute).getTime(), t)) : St.reminderOff);
  const status = el('span', { class: 'row-help' }, reminderText());
  const time = el('input', { type: 'time', value: `${two(s.reminder.hour)}:${two(s.reminder.minute)}`, 'aria-label': St.reminderTime, hidden: !s.reminder.on });
  const toggle = el('input', { type: 'checkbox', role: 'switch', checked: s.reminder.on, 'aria-label': St.reminder });
  async function schedule(on, hour = s.reminder.hour, minute = s.reminder.minute) {
    const res = await setReminder(on, { hour, minute, title: St.notification.title, body: St.notification.body });
    if (res === 'denied') toast(St.reminderDenied);
    if (res === 'unavailable') toast(St.reminderUnavailable);
    app.saveSettings({ reminder: { on: res === 'on', hour, minute } });
    toggle.checked = res === 'on'; time.hidden = res !== 'on'; status.textContent = reminderText();
  }
  toggle.onchange = () => schedule(toggle.checked);
  time.onchange = () => { const [h, m] = time.value.split(':').map(Number); if (Number.isInteger(h) && Number.isInteger(m)) schedule(true, h, m); };

  const node = screen('settings', bar(app, St.title),
    el('section', { class: 'group' }, el('h2', {}, St.groups.prefs),
      el('div', { class: 'row stack' }, el('span', { class: 'row-label' }, St.language),
        segmented('s-lang', St.language, Object.entries(St.languages), s.lang, (lang) => {
          app.saveSettings({ lang }); app.render();
          if (s.reminder.on) setReminder(true, { ...s.reminder, title: app.t.settings.notification.title, body: app.t.settings.notification.body }); // reminder text follows the language
        })),
      el('div', { class: 'row stack' }, el('span', { class: 'row-label' }, St.theme),
        segmented('s-theme', St.theme, Object.entries(St.themes), s.theme, (theme) => app.saveSettings({ theme }))),
      el('label', { class: 'row' }, icon('bell'), el('span', { class: 'row-text' }, el('span', { class: 'row-label' }, St.reminder), status), toggle),
      time),
    el('section', { class: 'group' }, el('h2', {}, St.groups.data),
      row({ iconName: 'export', label: St.export, help: St.exportNote, onclick: async () => {
        const list = app.history.list();
        if (!list.length) return toast(St.exportEmpty);
        if (!(await share({ title: St.export, file: { name: EXPORT_FILE, data: toCsv(list), type: 'text/csv' } }))) toast(t.shareFailed);
      } }),
      row({ iconName: 'trash', label: St.removeAll, onclick: async () => {
        if (!app.history.list().length && !app.diag.list().length) { await forgetExports(); return toast(St.exportEmpty); }
        if (!(await confirmSheet({ text: St.removeAllConfirm, confirm: St.removeAll, cancel: t.cancel }))) return;
        app.history.clear(); app.diag.clear(); await app.flush(); await forgetExports(); toast(St.removedAll);
      } })),
    el('section', { class: 'group' }, el('h2', {}, St.groups.info),
      row({ iconName: 'shield', label: St.privacy, onclick: () => app.go('privacy') }),
      row({ iconName: 'gauge', label: St.diagnostics, onclick: () => app.go('diagnostics') }),
      row({ iconName: 'info', label: St.about, onclick: () => app.go('about') }),
      row({ iconName: 'globe', label: St.support, href: `${SOURCE_URL}/issues`, external: true })));
  return { node, title: St.title };
}

// ---------- privacy, about, diagnostics ----------
export function privacy(app) {
  const P = app.t.privacy;
  return { node: screen('text', bar(app, P.title, { back: true }), ...P.sections.map(([h, p]) => el('section', {}, el('h2', {}, h), el('p', {}, p)))), title: P.title };
}

export function about(app) {
  const t = app.t, A = t.about, version = el('span', { class: 'row-value num' }, '1.0.0');
  appInfo().then((info) => { if (info) version.textContent = `${info.version} (${info.build})`; });
  const node = screen('text', bar(app, A.title, { back: true }),
    el('dl', { class: 'facts' },
      el('div', {}, el('dt', {}, A.version), el('dd', {}, version)),
      el('div', {}, el('dt', {}, A.engine), el('dd', { class: 'num' }, DSP_VERSION))),
    el('section', { class: 'medical' }, el('h2', {}, A.medicalTitle), el('p', {}, A.medical)),
    row({ iconName: 'globe', label: A.source, href: SOURCE_URL, external: true }),
    el('section', {}, el('h2', {}, A.licences), el('ul', { class: 'licences' }, ...A.licenceList.map(([name, lic]) => el('li', {}, el('span', {}, name), el('span', { class: 'help' }, lic))))));
  return { node, title: A.title };
}

export function diagnostics(app) {
  const t = app.t, D = t.diagnostics, recs = app.diag.list(), g = evaluateGates(recs);
  const show = (k, v) => (v == null ? '—' : k === 'clock' ? D.clockValue[v] ?? v : k === 'fps' ? t.measure.fps(v) : k === 'missed' || k === 'stable' ? `${fmtNum(v, t, 1)}%` : k === 'start' ? D.sec(fmtNum(v / 1000, t, 1)) : D.ms(fmtNum(v, t, 1)));
  const node = screen('text diagnostics', bar(app, D.title, { back: true }),
    el('p', {}, D.intro),
    recs.length ? el('p', { class: 'note' }, D.sessions(recs.length)) : el('p', { class: 'empty-line' }, D.empty),
    el('ul', { class: 'gates' }, ...Object.entries(D.gates).map(([k, [name, help]]) => el('li', { 'data-status': g[k].status },
      el('div', {}, el('h2', {}, name), el('p', { class: 'help' }, help)),
      el('div', { class: 'gate-value' }, el('span', { class: 'num' }, show(k, g[k].value)), el('span', { class: 'gate-status' }, D.status[g[k].status]))))),
    recs.length > 0 && el('button', { class: 'btn quiet', type: 'button', onclick: async () => {
      if (!(await share({ title: D.export, file: { name: DIAG_FILE, data: JSON.stringify({ gates: g, records: recs }, null, 2), type: 'application/json' } }))) toast(t.shareFailed);
    } }, icon('export'), D.export));
  return { node, title: D.title };
}
