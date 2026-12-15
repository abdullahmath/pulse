import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { faceFrame, regionPolygons, sampleRegions, REGIONS } from '../src/face.mjs';

// Eyes 100 px apart, level, mouth below: the face frame is axis-aligned with 1 unit = 100 px.
const kp = (rot = 0) => {
  const c = Math.cos(rot), s = Math.sin(rot), at = (u, v) => ({ x: (320 + (u * c - v * s) * 100) / 640, y: (240 + (u * s + v * c) * 100) / 480 });
  return [at(-0.5, 0), at(0.5, 0), at(0, 0.6), at(0, 1), at(-1, 0.2), at(1, 0.2)];
};

test('faceFrame: origin between the eyes, scale = eye distance, down points to the mouth', () => {
  const f = faceFrame(kp(), 640, 480);
  assert.ok(Math.abs(f.mid.x - 320) < 1e-6 && Math.abs(f.mid.y - 240) < 1e-6);
  assert.ok(Math.abs(f.iod - 100) < 1e-6);
  assert.ok(f.uy.y > 0.99, 'down axis points to the mouth');
});

test('faceFrame follows head tilt and mirrored keypoint order', () => {
  const f = faceFrame(kp(0.3), 640, 480);
  assert.ok(Math.abs(Math.atan2(f.ux.y, f.ux.x) - 0.3) < 1e-6);
  const swapped = kp(); [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  assert.ok(faceFrame(swapped, 640, 480).uy.y > 0.99, 'still points to the mouth when eye order flips');
});

test('regionPolygons: forehead above the eyes, cheeks below and either side', () => {
  const p = regionPolygons(faceFrame(kp(), 640, 480)), cy = (q) => q.reduce((s, [, y]) => s + y, 0) / 4, cx = (q) => q.reduce((s, [x]) => s + x, 0) / 4;
  assert.ok(cy(p.forehead) < 240 - 50);
  assert.ok(cy(p.leftCheek) > 240 + 30 && cx(p.leftCheek) < 320);
  assert.ok(cy(p.rightCheek) > 240 + 30 && cx(p.rightCheek) > 320);
});

test('sampleRegions averages only skin pixels inside each region', () => {
  const W = 640, H = 480, data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const x = i % W, grey = x % 3 === 0; // every third column is grey "hair": must be ignored
    data.set(grey ? [90, 90, 90, 255] : [180, 130, 110, 255], i * 4);
  }
  const s = sampleRegions({ data, width: W, height: H }, 0, 0, faceFrame(kp(), W, H));
  for (const name of Object.keys(REGIONS)) {
    assert.deepEqual(s[name].mean.map(Math.round), [180, 130, 110], name);
    assert.ok(s[name].skinFrac > 0.6 && s[name].skinFrac < 0.7, `${name} skinFrac ${s[name].skinFrac}`);
  }
});

test('sampleRegions reports zero skin when the region is not skin', () => {
  const W = 640, H = 480, data = new Uint8ClampedArray(W * H * 4).fill(128);
  const s = sampleRegions({ data, width: W, height: H }, 0, 0, faceFrame(kp(), W, H));
  assert.equal(s.forehead.n, 0);
  assert.equal(s.forehead.mean, null);
});

// On a Snapdragon 8 Elite phone (Adreno GPU, Android WebView 159) the GPU delegate starts, then stops finding faces after a
// few frames, without an error: a face in 7 of 32 live frames against 31 of 31 on the CPU. Nothing re-checks a detector
// that started, so the reading never began. Detection runs at most 10 times a second in a worker: the CPU is fast enough.
test('face detection runs on the CPU delegate only', () => {
  const src = readFileSync(new URL('../src/face-worker.js', import.meta.url), 'utf8');
  assert.match(src, /delegate: 'CPU'/);
  assert.doesNotMatch(src, /'GPU'/);
});
