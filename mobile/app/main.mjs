// App shell: storage, settings, language and theme, a screen stack with bottom tabs, and native events.
import { createHistory } from '../src/history.mjs';
import { exitApp, Filesystem, hideSplash, isNative, onNative, setBars } from './native.mjs';
import { openStore } from './store.mjs';
import { ar, en } from './strings.mjs';
import { el, icon } from './ui.mjs';
import * as screens from './screens.mjs';

const store = await openStore(Filesystem);
const readings = createHistory(store); // named so it never shadows window.history
const SETTINGS_KEY = 'pulse.settings.v1', DIAG_KEY = 'pulse.diag.v1', DIAG_MAX = 30;
const DEFAULTS = { lang: 'system', theme: 'system', reminder: { on: false, hour: 9, minute: 0 }, onboarded: false };
const readJson = (k, fallback) => { try { return JSON.parse(store.getItem(k)) ?? fallback; } catch { return fallback; } };
const saved = readJson(SETTINGS_KEY, {});
// Stored values are checked, never trusted: a bad file must not break the app.
const settings = {
  lang: ['system', 'en', 'ar'].includes(saved.lang) ? saved.lang : DEFAULTS.lang,
  theme: ['system', 'light', 'dark'].includes(saved.theme) ? saved.theme : DEFAULTS.theme,
  reminder: { on: saved.reminder?.on === true, hour: Number.isInteger(saved.reminder?.hour) ? saved.reminder.hour : 9, minute: Number.isInteger(saved.reminder?.minute) ? saved.reminder.minute : 0 },
  onboarded: saved.onboarded === true,
};

const app = {
  t: en, history: readings, settings, isNative, launchedAt: Date.now(),
  saveSettings(patch) { Object.assign(settings, patch); store.setItem(SETTINGS_KEY, JSON.stringify(settings)); applyPrefs(); },
  flush: () => store.flush?.() ?? Promise.resolve(true),
  diag: {
    list: () => { const v = readJson(DIAG_KEY, []); return Array.isArray(v) ? v.filter((r) => r && Number.isFinite(r.ts)) : []; },
    add(rec) { store.setItem(DIAG_KEY, JSON.stringify([rec, ...app.diag.list()].slice(0, DIAG_MAX))); },
    clear() { store.setItem(DIAG_KEY, '[]'); },
  },
  go, back, replace, render: () => show(stack.at(-1)),
};

// ---- Language and theme ----
function applyPrefs() {
  const lang = settings.lang === 'system' ? (navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en') : settings.lang;
  // English follows the phone's regional formats when the phone is in English; otherwise plain English formats.
  app.t = lang === 'ar' ? ar : { ...en, locale: navigator.language?.toLowerCase().startsWith('en') ? navigator.language : 'en' };
  Object.assign(document.documentElement, { lang, dir: lang === 'ar' ? 'rtl' : 'ltr' });
  document.documentElement.dataset.theme = settings.theme;
  paintBars();
}
const dark = matchMedia('(prefers-color-scheme: dark)');
// The status and navigation bar icons follow the page behind them: light icons on dark pages, dark icons on light pages.
function paintBars() {
  const page = document.documentElement.dataset.mode === 'instrument' || settings.theme === 'dark' || (settings.theme === 'system' && dark.matches) ? 'dark' : 'light';
  setBars(page);
}
dark.addEventListener('change', paintBars);
app.paintBars = paintBars;

// ---- Screens ----
// A route is [name, param]. Tab roots sit at the bottom of the stack; detail screens are pushed on top.
const TABS = ['home', 'history', 'insights', 'settings'];
let stack = [], current = null;

function parse(hash) {
  const [name, param] = hash.replace(/^#\/?/, '').split('/');
  return screens.ROUTES.includes(name) ? [name, param ? decodeURIComponent(param) : undefined] : ['home'];
}
function go(name, param) { stack.push([name, param]); show(stack.at(-1)); }
function replace(name, param) { stack[stack.length - 1] = [name, param]; show(stack.at(-1)); }
function back() {
  if (current?.onBack?.() === true) return; // the screen handled it (for example, a reading in progress)
  if (stack.length > 1) { stack.pop(); return show(stack.at(-1)); }
  if (stack[0][0] !== 'home') { stack = [['home']]; return show(stack[0]); }
  exitApp();
}
function openTab(name) { stack = [[name]]; show(stack[0]); }

const screenEl = document.getElementById('screen'), tabsEl = document.getElementById('tabs');
function show([name, param]) {
  current?.onLeave?.();
  const tab = TABS.includes(name) ? name : null;
  current = screens[name](app, param);
  document.title = current.title ? `${current.title} – Pulse` : 'Pulse';
  window.history.replaceState(null, '', `#/${name}${param ? `/${encodeURIComponent(param)}` : ''}`);
  screenEl.replaceChildren(current.node);
  screenEl.scrollTop = 0;
  document.documentElement.dataset.mode = current.mode ?? 'app';
  paintBars();
  tabsEl.hidden = !tab && !current.tab;
  renderTabs(tab ?? current.tab);
  (screenEl.querySelector('h1') ?? screenEl).focus({ preventScroll: true });
}

function renderTabs(active) {
  const t = app.t.tabs, icons = { home: 'home', history: 'history', insights: 'trends', settings: 'settings' };
  tabsEl.setAttribute('aria-label', t.label);
  tabsEl.replaceChildren(...TABS.map((name) => el('button', {
    class: 'tab', type: 'button', 'aria-current': name === active ? 'page' : null, onclick: () => (name === active && stack.length === 1 ? null : openTab(name)),
  }, icon(icons[name]), el('span', {}, t[name]))));
}

// ---- Native events ----
const ROUTES_FROM_OUTSIDE = new Set(['home', 'measure', 'history', 'insights', 'settings']); // deep links can only open these
onNative({
  back,
  pause: () => current?.onPause?.(),
  resume: () => current?.onResume?.(),
  open: (name) => { if (settings.onboarded && ROUTES_FROM_OUTSIDE.has(name)) { stack = name === 'home' || TABS.includes(name) ? [[name]] : [['home'], [name]]; show(stack.at(-1)); } },
});
document.addEventListener('visibilitychange', () => (document.hidden ? current?.onPause?.() : current?.onResume?.()));

applyPrefs();
const parsed = parse(location.hash), start = parsed[0] === 'onboarding' ? ['home'] : parsed; // onboarding is shown once
stack = !settings.onboarded ? [['onboarding']] : TABS.includes(start[0]) ? [start] : [['home'], start];
show(stack.at(-1));
hideSplash();
