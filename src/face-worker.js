// Face detection off the main thread. Classic worker: MediaPipe's loader needs importScripts, which module workers lack.
/* global importScripts */
var module = { exports: {} }, exports = module.exports; // lets the CommonJS bundle export into this worker
importScripts('../vendor/mediapipe/vision_bundle.cjs');
const { FaceDetector, FilesetResolver } = module.exports;
let detector = null;

onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const vision = await FilesetResolver.forVisionTasks(data.wasm);
      // CPU only: on some phones the GPU delegate starts, then silently stops finding faces (test/face.test.mjs).
      detector = await FaceDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: data.model, delegate: 'CPU' }, runningMode: 'VIDEO', minDetectionConfidence: 0.6,
      });
      postMessage({ type: 'ready' });
    } catch (e) {
      postMessage({ type: 'error', message: String(e?.message ?? e) });
    }
    return;
  }
  if (data.type === 'detect') {
    let kp = null;
    try {
      const d = detector.detectForVideo(data.bitmap, data.ts).detections;
      const best = d.reduce((p, c) => (!p || c.categories[0].score > p.categories[0].score ? c : p), null);
      if (best?.keypoints?.length >= 4) kp = best.keypoints.map(({ x, y }) => ({ x, y }));
    } finally {
      data.bitmap.close();
    }
    postMessage({ type: 'result', kp, ts: data.ts });
  }
};
