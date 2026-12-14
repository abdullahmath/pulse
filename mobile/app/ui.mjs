// Small UI toolkit: element builder, the icon set, toast, confirmation sheet and number/date formatting.

/** el('button', { class: 'x', onclick }, 'text', child) — attributes starting with "on" become listeners. */
export function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...children.flat().filter((c) => c != null && c !== false));
  return n;
}

// 24 px line icons, 1.75 stroke. Directional ones carry class "dir" and are mirrored in right-to-left layouts.
const PATHS = {
  home: 'M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z',
  history: 'M12 7.5V12l3 2M3.6 9.5A9 9 0 1 1 3 12M3 5v4.5h4.5',
  trends: 'M4 20h16M5 15.5l4.5-5 4 3.5L19 7',
  settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 5v4M9 15v4',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'M15 5l-7 7 7 7',
  chevron: 'M9.5 5.5 16 12l-6.5 6.5',
  share: 'M12 3.5v11M8 7.5l4-4 4 4M5.5 12v6.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V12',
  trash: 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.1a1 1 0 0 0 1 .9h7.2a1 1 0 0 0 1-.9L17.5 7',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  dot: 'M12 12h.01',
  shield: 'M12 3.5 19 6v5.5c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6z',
  bell: 'M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14zM10 20.5a2 2 0 0 0 4 0',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3.5 12h17M12 3c2.4 2.5 3.5 5.4 3.5 9s-1.1 6.5-3.5 9c-2.4-2.5-3.5-5.4-3.5-9s1.1-6.5 3.5-9z',
  contrast: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 3v18',
  export: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14',
  gauge: 'M4.5 16a7.5 7.5 0 1 1 15 0M12 16l3.5-4.5',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5.5M12 7.8h.01',
  external: 'M14 4h6v6M20 4l-8.5 8.5M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  pulse: 'M3 13h4.5l2.2-5.2 3.8 10.4 2.6-7.4 1.5 2.2H21',
};
const DIRECTIONAL = new Set(['back', 'chevron']);

export function icon(name, { label } = {}) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon${DIRECTIONAL.has(name) ? ' dir' : ''}`);
  if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); } else svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', PATHS[name]);
  svg.append(p);
  return svg;
}

let toastTimer;
export function toast(text) {
  const t = document.getElementById('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

/** Bottom sheet asking to confirm a destructive action. Resolves true only when the user confirms. */
export function confirmSheet({ text, confirm, cancel }) {
  return new Promise((resolve) => {
    const d = el('dialog', { class: 'sheet' },
      el('p', { class: 'sheet-text' }, text),
      el('div', { class: 'sheet-actions' },
        el('button', { class: 'btn danger', value: 'yes', onclick: () => d.close('yes') }, confirm),
        el('button', { class: 'btn quiet', value: 'no', onclick: () => d.close('no') }, cancel)));
    d.addEventListener('close', () => { d.remove(); resolve(d.returnValue === 'yes'); });
    d.addEventListener('click', (e) => { if (e.target === d) d.close('no'); }); // tap outside the sheet
    document.body.append(d);
    d.showModal();
  });
}

const DAY = 86_400_000;
export const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "Today", "Yesterday" or a date, in the current language. */
export function dayLabel(ts, t, now = Date.now()) {
  const days = Math.round((startOfDay(now) - startOfDay(ts)) / DAY);
  if (days === 0) return t.today;
  if (days === 1) return t.yesterday;
  return new Intl.DateTimeFormat(t.locale, { weekday: 'short', day: 'numeric', month: 'short', year: new Date(ts).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' }).format(ts);
}
export const timeLabel = (ts, t) => new Intl.DateTimeFormat(t.locale, { hour: 'numeric', minute: '2-digit' }).format(ts);
export const fmtNum = (n, t, digits = 0) => new Intl.NumberFormat(t.locale, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n);
