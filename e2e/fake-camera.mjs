// Test-only camera: replaces getUserMedia with a canvas stream of a drawn face whose skin colour pulses at a known rate.
// Lets the end-to-end tests check a real measurement against a known answer.
// width/height: a phone held upright delivers a portrait stream (e.g. 480×640); the face stays centred.
export async function fakeCamera(page, { face = true, pulse = true, hr = 72, deny = false, width = 640, height = 480 } = {}) {
  await page.addInitScript(({ face, pulse, hr, deny, width, height }) => {
    window.__streams = [];
    if (!navigator.mediaDevices) return; // browser without a camera API: let the app show its unsupported state
    navigator.mediaDevices.getUserMedia = async () => {
      if (deny) throw new DOMException('denied', 'NotAllowedError');
      const c = document.createElement('canvas'); c.width = width; c.height = height;
      window.__cameraCanvas = c; // lets a test turn the phone (swap the frame size) mid-session
      const x = c.getContext('2d'), t0 = performance.now(), u = [0.43, 1, 0.69];
      const rand = () => (Math.random() + Math.random() + Math.random() - 1.5) * 0.8; // ~gaussian
      const tint = ([r, g, b], k) => `rgb(${r * k[0]},${g * k[1]},${b * k[2]})`;
      let n = 0;
      const draw = () => {
        requestAnimationFrame(draw);
        if (n++ % 2) return; // every 2nd display refresh = 30 fps on the same clock the app uses for timestamps
        // Colour for the moment the frame is handed over, as a camera frame shows the moment it is stamped with. The rAF
        // time can be ~10 ms earlier on a busy machine, and that varying lag gave the breathless face a breathing rhythm.
        const t = (performance.now() - t0) / 1000, ph = 2 * Math.PI * (hr / 60) * t;
        const w = pulse ? 0.012 * (Math.cos(ph) + 0.35 * Math.cos(2 * ph - 0.8)) : 0;
        const k = u.map((ui) => (1 - w * ui) * (pulse ? 1 : 1 + 0.004 * rand()));
        x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#6d7f86'; x.fillRect(0, 0, c.width, c.height);
        x.setTransform(1, 0, 0, 1, (c.width - 640) / 2, (c.height - 480) / 2); // face drawn for 640×480, centred in any frame
        if (!face) return stream.getVideoTracks()[0].requestFrame();
        x.fillStyle = '#3b2a20'; x.beginPath(); x.ellipse(320, 175, 118, 110, 0, Math.PI, 2 * Math.PI); x.fill();
        const g = x.createRadialGradient(300, 230, 20, 320, 250, 150);
        g.addColorStop(0, tint([226, 181, 151], k)); g.addColorStop(1, tint([185, 131, 106], k));
        x.fillStyle = g; x.beginPath(); x.ellipse(320, 250, 105, 140, 0, 0, 2 * Math.PI); x.fill();
        for (const ex of [278, 362]) {
          x.fillStyle = '#4a3326'; x.fillRect(ex - 26, 200, 52, 8);
          x.fillStyle = '#f4f1ee'; x.beginPath(); x.ellipse(ex, 232, 20, 10, 0, 0, 7); x.fill();
          x.fillStyle = '#5b3a24'; x.beginPath(); x.arc(ex, 232, 8, 0, 7); x.fill();
          x.fillStyle = '#111'; x.beginPath(); x.arc(ex, 232, 3.5, 0, 7); x.fill();
        }
        x.strokeStyle = '#9a6a55'; x.lineWidth = 4; x.beginPath(); x.moveTo(320, 240); x.lineTo(308, 300); x.lineTo(330, 304); x.stroke();
        x.fillStyle = '#a5554f'; x.beginPath(); x.ellipse(320, 340, 32, 10, 0, 0, 7); x.fill();
        stream.getVideoTracks()[0].requestFrame();
      };
      // One captured frame per drawing, drawn on display refreshes: a timer-driven canvas (30.3 Hz) lands on the
      // 60 Hz presentation grid with a timing error that repeats at 0.3 Hz, a fake 18/min "breathing" rhythm.
      const stream = c.captureStream(0);
      requestAnimationFrame(draw);
      window.__streams.push(stream);
      return stream;
    };
  }, { face, pulse, hr, deny, width, height });
}

/** True when every track of every stream handed to the app has been stopped (camera light off). */
export const cameraReleased = (page) => page.evaluate(() => window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended')));
