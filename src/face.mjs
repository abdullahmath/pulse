// Face-anchored skin regions for rPPG. Geometry and sampling are pure functions (tested in Node);
// createFaceTracker wraps MediaPipe's face detector (browser only, loaded from this app's own files).
import { isSkinColor } from './dsp.mjs';

// Regions in face units: origin between the eyes, u along the eye line (1 = eye distance), v toward the mouth.
// Names follow the image side (as shown mirrored to the user they swap), matching the research recorder.
export const REGIONS = {
  forehead: { cu: 0, cv: -0.7, w: 0.7, h: 0.3 },
  leftCheek: { cu: -0.45, cv: 0.55, w: 0.3, h: 0.3 },
  rightCheek: { cu: 0.45, cv: 0.55, w: 0.3, h: 0.3 },
};

/** Face frame from 6 normalized keypoints [eye, eye, nose, mouth, ear, ear] in a W×H image. */
export function faceFrame(kp, W, H) {
  const a = { x: kp[0].x * W, y: kp[0].y * H }, b = { x: kp[1].x * W, y: kp[1].y * H }, m = { x: kp[3].x * W, y: kp[3].y * H };
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dx = b.x - a.x, dy = b.y - a.y, iod = Math.hypot(dx, dy);
  let ux = { x: dx / iod, y: dy / iod }, uy = { x: -ux.y, y: ux.x };
  if ((m.x - mid.x) * uy.x + (m.y - mid.y) * uy.y < 0) { uy = { x: -uy.x, y: -uy.y }; ux = { x: -ux.x, y: -ux.y }; }
  return { mid, ux, uy, iod };
}

const toImage = (f, u, v) => [f.mid.x + (u * f.ux.x + v * f.uy.x) * f.iod, f.mid.y + (u * f.ux.y + v * f.uy.y) * f.iod];

/** Corner points (image pixels) of each region, for drawing the guide. */
export function regionPolygons(f) {
  const out = {};
  for (const [k, { cu, cv, w, h }] of Object.entries(REGIONS)) {
    out[k] = [[cu - w / 2, cv - h / 2], [cu + w / 2, cv - h / 2], [cu + w / 2, cv + h / 2], [cu - w / 2, cv + h / 2]].map(([u, v]) => toImage(f, u, v));
  }
  return out;
}

/** Pixel rectangle covering all regions, clamped to the image. */
export function regionsBounds(f, W, H) {
  const pts = Object.values(regionPolygons(f)).flat();
  const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])))), y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1]))));
  const x1 = Math.min(W, Math.ceil(Math.max(...pts.map((p) => p[0])))), y1 = Math.min(H, Math.ceil(Math.max(...pts.map((p) => p[1]))));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/**
 * Mean RGB of skin-coloured, unsaturated pixels inside each region.
 * img is ImageData-like {data, width, height} whose top-left sits at (ox, oy) in the full frame.
 */
export function sampleRegions(img, ox, oy, f) {
  const acc = {};
  for (const k of Object.keys(REGIONS)) acc[k] = { r: 0, g: 0, b: 0, n: 0, total: 0 };
  const { data, width, height } = img, ents = Object.entries(REGIONS);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // pixel -> face units (ux, uy are orthonormal)
      const px = ox + x - f.mid.x, py = oy + y - f.mid.y;
      const u = (px * f.ux.x + py * f.ux.y) / f.iod, v = (px * f.uy.x + py * f.uy.y) / f.iod;
      for (const [k, R] of ents) {
        if (Math.abs(u - R.cu) > R.w / 2 || Math.abs(v - R.cv) > R.h / 2) continue;
        const i = (y * width + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2], a = acc[k];
        a.total++;
        if (r < 250 && g < 250 && b < 250 && isSkinColor([r, g, b])) { a.r += r; a.g += g; a.b += b; a.n++; }
        break;
      }
    }
  }
  const out = {};
  for (const [k, a] of Object.entries(acc)) out[k] = { mean: a.n ? [a.r / a.n, a.g / a.n, a.b / a.n] : null, n: a.n, skinFrac: a.total ? a.n / a.total : 0 };
  return out;
}

/**
 * MediaPipe face detector (short-range BlazeFace, ~230 KB model) running in a Web Worker, so detection never
 * blocks frame sampling (measured: ~60 ms per detection on CPU-only machines).
 * request() sends a frame snapshot when the worker is free; onResult(kp|null, tsMs) receives normalized keypoints.
 */
export function createFaceTracker() {
  const base = new URL('../', import.meta.url);
  const worker = new Worker(new URL('src/face-worker.js', base));
  const tracker = { busy: false, onResult: null };
  let lastTs = 0;
  tracker.request = async (video, tsMs) => {
    if (tracker.busy) return;
    tracker.busy = true;
    try {
      const bitmap = await createImageBitmap(video);
      const ts = Math.max(tsMs, lastTs + 1); // VIDEO mode requires strictly increasing timestamps
      lastTs = ts;
      worker.postMessage({ type: 'detect', bitmap, ts }, [bitmap]);
    } catch { tracker.busy = false; } // frame not ready yet: try again next time
  };
  tracker.close = () => worker.terminate();
  return new Promise((resolve, reject) => {
    worker.onerror = (e) => reject(new Error(e.message || 'face worker failed to load'));
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') resolve(tracker);
      else if (data.type === 'error') reject(new Error(data.message));
      else if (data.type === 'result') { tracker.busy = false; tracker.onResult?.(data.kp, data.ts); }
    };
    worker.postMessage({ type: 'init', wasm: new URL('vendor/mediapipe/wasm', base).href, model: new URL('models/blaze_face_short_range.tflite', base).href });
  });
}
