import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fakeCamera, cameraReleased } from './fake-camera.mjs';

const shot = (page, name) => page.screenshot({ path: `e2e/screenshots/${test.info().project.name}-${name}.png`, fullPage: true });
const errors = [];
test.beforeEach(({ page, browserName }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    // axe injects its own <style>; only WebKit reports CSP blocking it (pages checked clean without axe). Chromium still guards inline styles.
    if (browserName === 'webkit' && m.text().startsWith('Refused to apply a stylesheet')) return;
    // MediaPipe's CPU face detector announces itself on stderr, which the console reports as an error. Not a failure.
    if (m.text() === 'INFO: Created TensorFlow Lite XNNPACK delegate for CPU.') return;
    if (m.type() === 'error') errors.push(m.text());
  });
});
test.afterEach(() => expect(errors, 'no console or page errors').toEqual([]));

async function axe(page) {
  const r = await new AxeBuilder({ page }).analyze();
  return r.violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.length}`);
}

test('landing page: content, working anchors, accessible, responsive', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your pulse, read from light.');
  for (const href of await page.locator('a[href^="#"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
    if (href.length > 1) await expect(page.locator(href), `anchor ${href}`).toHaveCount(1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal scroll').toBe(true);
  expect(await axe(page)).toEqual([]);
  await shot(page, 'landing');
  await page.getByRole('link', { name: 'Check your pulse' }).first().click();
  await expect(page).toHaveURL(/app\.html#\/measure/);
  await expect(page.getByRole('heading', { name: 'Get ready' })).toBeVisible();
});

test('readings page: empty state, accessible', async ({ page }) => {
  await page.goto('/app.html');
  await expect(page.getByText('No readings yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete all' })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await axe(page)).toEqual([]);
  await shot(page, 'readings-empty');
});

const noCameraApi = (page) => page.evaluate(() => !navigator.mediaDevices);

test('browser without a camera API gets a clear message instead of a crash', async ({ page }) => {
  await page.goto('/app.html#/measure');
  test.skip(!(await noCameraApi(page)), 'this browser has a camera API');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.getByRole('heading', { name: 'Camera not available here' })).toBeVisible();
});

test('blocked camera shows a recoverable error', async ({ page }) => {
  await fakeCamera(page, { deny: true });
  await page.goto('/app.html#/measure');
  test.skip(await noCameraApi(page), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.getByRole('heading', { name: 'Camera access is blocked' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Get ready' })).toBeVisible();
});

test('no face: waits with guidance, never starts, cancel releases the camera', async ({ page }) => {
  await fakeCamera(page, { face: false });
  await page.goto('/app.html#/measure');
  test.skip(await noCameraApi(page), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.getByRole('heading', { name: 'Line up your face' })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(3000);
  await expect(page.locator('[data-check="face"]')).toHaveAttribute('data-state', 'bad');
  await expect(page.getByRole('heading', { name: 'Measuring' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Check your pulse' })).toBeVisible();
  expect(await cameraReleased(page)).toBe(true);
});

test('camera unplugged or taken by another app: clear error, camera released', async ({ page }) => {
  await fakeCamera(page, { face: false });
  await page.goto('/app.html#/measure');
  test.skip(await noCameraApi(page), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.getByRole('heading', { name: 'Line up your face' })).toBeVisible({ timeout: 20_000 });
  // a track ends on its own when the device goes away; stop() alone never fires 'ended', so fire it as the browser would
  await page.evaluate(() => document.getElementById('video').srcObject.getVideoTracks()[0].dispatchEvent(new Event('ended')));
  await expect(page.getByRole('heading', { name: 'Camera disconnected' })).toBeVisible();
  expect(await cameraReleased(page)).toBe(true);
});

test('face tracking fails to load: clear error, camera released', async ({ page }) => {
  await fakeCamera(page);
  // The worker reports a load failure, as it does when the model or WebAssembly cannot load.
  await page.addInitScript(() => {
    window.Worker = class { constructor() { setTimeout(() => this.onmessage?.({ data: { type: 'error', message: 'test: model unavailable' } }), 50); } postMessage() {} terminate() {} };
  });
  await page.goto('/app.html#/measure');
  test.skip(await noCameraApi(page), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.getByRole('heading', { name: 'Face tracking could not load' })).toBeVisible();
  expect(await cameraReleased(page), 'camera turned off after the failure').toBe(true);
});

test('full reading on a synthetic 72 bpm face gives a graded result near 72 and saves it', async ({ page }) => {
  test.skip(test.info().project.name === 'mobile', 'long run: skipped on the mobile emulation (covered by desktop Chromium)');
  await fakeCamera(page, { hr: 72 });
  await page.goto('/app.html#/measure');
  test.skip(await noCameraApi(page), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.getByRole('heading', { name: 'Measuring' })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(15_000);
  // the frame rate shown is the one measured from frames received, not the one the browser reports
  await expect(page.locator('#camera-status')).toContainText(/Camera: \d+×\d+ at \d+ frames per second/);
  await shot(page, 'measuring');
  await expect(page).toHaveURL(/#\/result\//, { timeout: 70_000 });
  const hr = Number(await page.locator('#res-hr').textContent());
  expect(Math.abs(hr - 72), `measured ${hr}`).toBeLessThanOrEqual(3);
  await expect(page.locator('#res-grade')).toHaveText(/High quality|Medium quality/);
  // the synthetic face does not breathe: any breathing number would be invented
  await expect(page.locator('#res-metrics > div').first()).toContainText('Not available');
  // ...and the row says why instead of a bare 'Not available'
  await expect(page.locator('#res-metrics > div').first()).not.toContainText('Needs a strong signal.');
  await expect(page.locator('#res-metrics')).toContainText('Pulse rate variability (PRV)');
  // the waveform is the analysed signal, with the beats the engine found: about 12 in 10 s at 72 bpm
  const beats = await page.locator('#res-beats line').count();
  expect(beats, `beat marks ${beats}`).toBeGreaterThanOrEqual(9);
  expect(beats).toBeLessThanOrEqual(14);
  expect(await cameraReleased(page)).toBe(true);
  const perf = await page.evaluate(() => performance.getEntriesByName('pulse-measurement')[0]?.detail);
  console.log('frame processing', JSON.stringify(perf));
  // p95 swings with machine load (same build: 7 ms idle, 41 ms busy), so assert what the analysis needs:
  // cheap typical frames and at least 20 frames/s actually processed. p95 is logged above.
  expect(perf.p50Ms).toBeLessThan(16);
  expect(perf.fps).toBeGreaterThanOrEqual(20);
  expect(await axe(page)).toEqual([]);
  await shot(page, 'result');
  await page.getByRole('link', { name: 'Your readings' }).last().click();
  await expect(page.locator('#history-list li')).toHaveCount(1);
  await expect(page.locator('.latest-hr')).toContainText(String(hr));
  await shot(page, 'readings-one');
});

test('no pulse in the video: shows no number and saves nothing', async ({ page }) => {
  test.skip(test.info().project.name === 'mobile', 'long run: skipped on the mobile emulation (covered by desktop Chromium)');
  await fakeCamera(page, { pulse: false });
  await page.goto('/app.html#/measure');
  test.skip(await noCameraApi(page), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.getByRole('heading', { name: 'Measuring' })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/#\/result\/attempt/, { timeout: 70_000 });
  await expect(page.locator('#res-hr')).toHaveText('No reliable reading');
  await expect(page.locator('#res-grade')).toBeHidden();
  await shot(page, 'rejected');
  await page.goto('/app.html#/');
  await expect(page.getByText('No readings yet.')).toBeVisible();
});

test('skip link goes to the content without leaving the screen or stopping the camera', async ({ page }) => {
  // The router reads every hash as a screen, so '#main' must never reach it.
  await seedReadings(page);
  await fakeCamera(page, { face: false }); // before the first load: a hash change alone does not reload the page
  await page.goto('/app.html#/result/r1');
  await page.focus('a.skip');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/result\/r1$/);
  await expect(page.locator('#result-title')).toBeFocused();
  await page.goto('/app.html#/measure');
  expect(await page.evaluate(() => Array.isArray(window.__streams)), 'synthetic camera installed').toBe(true);
  test.skip(await noCameraApi(page), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.getByRole('heading', { name: 'Line up your face' })).toBeVisible({ timeout: 20_000 });
  await page.focus('a.skip');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/measure$/);
  await expect(page.locator('#measure-title')).toBeFocused();
  expect(await cameraReleased(page)).toBe(false);
});

test('tampered history is rendered as text, never as markup', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('pulse.history.v1', JSON.stringify([
    { id: '"><img src=x onerror="window.__xss=1">', ts: Date.now(), hr: 70, grade: 'high', trace: [0, 1, 0] },
  ])));
  await page.goto('/app.html');
  await page.locator('#history-list a').first().click();
  await expect(page.locator('#res-hr')).toHaveText('70');
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  await expect(page.locator('img')).toHaveCount(0);
});

const seedReadings = (page) => page.addInitScript(() => {
  const day = 864e5, now = Date.now();
  localStorage.setItem('pulse.history.v1', JSON.stringify([78, 68, 66, 64].map((hr, i) => (
    { id: `r${i}`, ts: now - i * day, hr, grade: 'high', rr: 14, rmssd: null, snrDb: 5, fps: 30, durationS: 45, trace: [0, 1, 0] }))));
});

test('your usual heart rate: trend line, comparison on the result, CSV download', async ({ page }) => {
  await seedReadings(page);
  await page.goto('/app.html');
  await expect(page.locator('.trend .base')).toHaveCount(1);
  await expect(page.locator('.trend-fig figcaption')).toContainText('dashed line: your usual 67 bpm');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download CSV' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^pulse-readings-\d{4}-\d\d-\d\d\.csv$/);
  const csv = (await (await download.createReadStream()).toArray()).join('').split('\r\n');
  expect(csv[0]).toBe('time_utc,heart_rate_bpm,quality,breathing_per_min,prv_rmssd_ms,signal_clarity_db,camera_fps,duration_s');
  expect(csv.slice(1, 5).map((l) => l.split(',')[1])).toEqual(['78', '68', '66', '64']);
  expect(await axe(page)).toEqual([]);
  await shot(page, 'readings-baseline');
  await page.locator('#latest a').click();
  await expect(page.locator('#res-baseline')).toHaveText(/^12 bpm above your usual 66 bpm \(the middle of your last 3 good readings\)/);
  expect(await axe(page)).toEqual([]);
  await shot(page, 'result-baseline');
  await page.goto('/app.html#/result/r3'); // oldest: nothing earlier to compare with
  await expect(page.locator('#res-baseline')).toHaveText(/^After 3 good readings/);
});

test('Arabic: comparison with your usual heart rate', async ({ page }) => {
  await seedReadings(page);
  await page.goto('/ar/app.html');
  await expect(page.getByRole('button', { name: 'تنزيل CSV' })).toBeVisible();
  await expect(page.locator('.trend-fig figcaption')).toContainText('معدلك المعتاد 67');
  await page.goto('/ar/app.html#/result/r0');
  await expect(page.locator('#res-baseline')).toContainText('أعلى من معدلك المعتاد 66');
  await shot(page, 'ar-result-baseline');
});

test('Arabic landing: right-to-left, Arabic copy, accessible, no horizontal scroll', async ({ page }) => {
  await page.goto('/ar/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('نبضك، يُقرأ من الضوء.');
  for (const href of await page.locator('a[href^="#"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
    if (href.length > 1) await expect(page.locator(href), `anchor ${href}`).toHaveCount(1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal scroll').toBe(true);
  expect(await axe(page)).toEqual([]);
  await shot(page, 'ar-landing');
  await page.getByRole('link', { name: 'English' }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your pulse, read from light.');
});

test('Arabic app: empty state and camera error in Arabic', async ({ page }) => {
  await fakeCamera(page, { deny: true });
  await page.goto('/ar/app.html');
  await expect(page.getByText('لا توجد قراءات بعد.')).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await shot(page, 'ar-readings-empty');
  await page.goto('/ar/app.html#/measure');
  test.skip(await noCameraApi(page), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'شغّل الكاميرا' }).click();
  await expect(page.getByRole('heading', { name: 'الوصول إلى الكاميرا محظور' })).toBeVisible();
});

test('Arabic full reading on a synthetic 72 bpm face', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'long run: Arabic copy is browser-independent, run once');
  await fakeCamera(page, { hr: 72 });
  await page.goto('/ar/app.html#/measure');
  test.skip(await noCameraApi(page), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'شغّل الكاميرا' }).click();
  await expect(page.getByRole('heading', { name: 'جارٍ القياس' })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/#\/result\//, { timeout: 70_000 });
  expect(Math.abs(Number(await page.locator('#res-hr').textContent()) - 72)).toBeLessThanOrEqual(3);
  await expect(page.locator('#res-grade')).toHaveText(/جودة عالية|جودة متوسطة/);
  await expect(page.locator('#res-metrics > div').first()).toContainText('غير متاح');
  expect(await axe(page)).toEqual([]);
  await shot(page, 'ar-result');
});
