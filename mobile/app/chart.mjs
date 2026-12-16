// Drawings of real data only: the live pulse signal, a reading's stored pulse trace, and readings over time.
// Coral (--signal) is reserved for pulse data. Time always runs left to right, also in Arabic.
import { regionPolygons } from '../src/face.mjs';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function fit(canvas) {
  const dpr = devicePixelRatio || 1, w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
  return dpr;
}

/** The last seconds of the live pulse signal, scaled to its own peak. */
export function drawLive(canvas, sig) {
  const dpr = fit(canvas), ctx = canvas.getContext('2d'), { width: W, height: H } = canvas;
  const peak = Math.max(...sig.map(Math.abs)) || 1;
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = css('--signal'); ctx.lineWidth = 2 * dpr; ctx.lineJoin = ctx.lineCap = 'round';
  ctx.beginPath();
  sig.forEach((v, i) => ctx[i ? 'lineTo' : 'moveTo']((i / (sig.length - 1)) * W, H / 2 - (v / peak) * H * 0.42));
  ctx.stroke();
}

/** Face guide until a face is tracked, then the skin areas being sampled (teal when they look like skin, amber when not). */
export function drawFace(canvas, info) {
  const ctx = canvas.getContext('2d');
  if (canvas.width !== info.width || canvas.height !== info.height) Object.assign(canvas, { width: info.width, height: info.height });
  const { width: W, height: H } = canvas;
  ctx.clearRect(0, 0, W, H);
  ctx.lineWidth = Math.max(2, W / 200);
  if (!info.face) {
    ctx.setLineDash([W / 60, W / 80]); ctx.strokeStyle = 'rgb(255 255 255 / .75)';
    ctx.beginPath(); ctx.ellipse(W / 2, H * 0.46, W * 0.2, H * 0.33, 0, 0, 2 * Math.PI); ctx.stroke(); ctx.setLineDash([]);
    return;
  }
  for (const [k, poly] of Object.entries(regionPolygons(info.face))) {
    ctx.strokeStyle = info.samples?.[k]?.skinFrac > 0.4 ? '#5cc2b4' : '#e8b45a';
    ctx.beginPath(); poly.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y)); ctx.closePath(); ctx.stroke();
  }
}

export const clear = (canvas) => canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);

/** A reading's stored pulse trace: the exact signal its number came from, with the detected beats marked above it. */
export function traceSvg(e, { label, compact = false } = {}) {
  const W = 320, H = compact ? 40 : 96, mid = compact ? 20 : 54, amp = compact ? 16 : 36;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: `trace${compact ? ' compact' : ''}` });
  if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); } else svg.setAttribute('aria-hidden', 'true');
  const x = Array.isArray(e?.trace) ? e.trace.map(Number).filter(Number.isFinite) : [];
  if (x.length < 2) return svg;
  const peak = Math.max(...x.map(Math.abs)) || 1;
  svg.append(svgEl('polyline', { points: x.map((v, i) => `${((i / (x.length - 1)) * W).toFixed(1)},${(mid - (v / peak) * amp).toFixed(1)}`).join(' '), 'vector-effect': 'non-scaling-stroke' }));
  if (!compact && Number.isFinite(e.traceS) && Array.isArray(e.traceBeats)) {
    for (const b of e.traceBeats.filter(Number.isFinite)) {
      const bx = ((b / e.traceS) * W).toFixed(1);
      svg.append(svgEl('line', { x1: bx, x2: bx, y1: 4, y2: 11, class: 'beat', 'vector-effect': 'non-scaling-stroke' }));
    }
  }
  return svg;
}

/** Reliable readings across a period: one dot per reading at its time, and a dashed line at the middle value. */
// Readings in the period as dots, the dashed line at their middle value; the lowest and highest readings label the
// vertical scale and the period's start and end label the time axis.
export function trendSvg(stats, { label, start, end }) {
  const W = 320, H = 150, L = 30, R = 8, T = 10, B = 24, { points, from, to, median } = stats;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'trend', role: 'img', 'aria-label': label });
  const hrs = points.map((p) => p.hr), min = Math.round(Math.min(...hrs)), max = Math.round(Math.max(...hrs)), lo = min - 3, hi = max + 3;
  const x = (ts) => L + ((ts - from) / (to - from || 1)) * (W - L - R), y = (v) => H - B - ((v - lo) / (hi - lo)) * (H - T - B);
  const text = (s, attrs) => { const n = svgEl('text', attrs); n.textContent = s; return n; };
  for (const v of new Set([min, max])) svg.append(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }), text(String(v), { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }));
  svg.append(svgEl('line', { x1: L, x2: W - R, y1: y(median), y2: y(median), class: 'median' }));
  for (const p of points) svg.append(svgEl('circle', { cx: x(p.ts).toFixed(1), cy: y(p.hr).toFixed(1), r: 4 }));
  svg.append(text(start, { x: L, y: H - 4 }), text(end, { x: W - R, y: H - 4, 'text-anchor': 'end' }));
  return svg;
}
