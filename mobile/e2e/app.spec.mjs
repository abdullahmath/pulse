// The app's screens and its measurement flow in a phone-sized browser, with the website's synthetic camera.
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fakeCamera, cameraReleased } from '../../e2e/fake-camera.mjs';
import { en, ar } from '../www/app/strings.js';

const errors = [], requests = [];
test.beforeEach(({ page, browserName }) => {
  errors.length = requests.length = 0;
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (browserName === 'webkit' && m.text().startsWith('Refused to apply a stylesheet')) return; // axe's own <style>, see ../e2e
    if (m.text() === 'INFO: Created TensorFlow Lite XNNPACK delegate for CPU.') return; // MediaPipe's CPU detector on stderr, see ../e2e
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('request', (r) => requests.push(r.url()));
});
test.afterEach(({ baseURL }) => {
  expect(errors, 'no console or page errors').toEqual([]);
  // The app makes no network requests: everything it loads comes with it.
  expect(requests.filter((u) => !u.startsWith(baseURL) && !/^(data|blob):/.test(u)), 'requests to other hosts').toEqual([]);
});

async function axe(page) {
  const r = await new AxeBuilder({ page }).analyze();
  return r.violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.length}`);
}
const noScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const noCameraApi = (page) => page.evaluate(() => !navigator.mediaDevices?.getUserMedia);

// Stored readings for the screens that show history. Shape matches what src/session.mjs saves.
async function seed(page, { lang = 'en', theme = 'system', readings = true } = {}) {
  await page.addInitScript(({ lang, theme, readings }) => {
    if (sessionStorage.getItem('seeded')) return; // once per test, so changes made by the test survive reloads
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('pulse.settings.v1', JSON.stringify({ lang, theme, onboarded: true }));
    if (!readings) return;
    const now = Date.now(), D = 864e5, H = 36e5;
    const mk = (id, ago, hr, grade) => ({
      id, ts: now - ago, hr, grade, snrDb: grade === 'high' ? 6 : 2, rr: null, rmssd: null, fps: 30, durationS: 45, flags: [], method: 'pos',
      trace: Array.from({ length: 150 }, (_, i) => Math.sin((2 * Math.PI * hr * i) / 900)), traceS: 10, traceBeats: [],
      camera: { width: 640, height: 480, timeSource: 'capture', frames: 1350, missed: 2, jitterMs: 1.5, p95Ms: 9, startMs: 1400, version: '0.2.0' },
    });
    localStorage.setItem('pulse.history.v1', JSON.stringify([mk('r1', 2 * H, 68, 'high'), mk('r2', D + H, 72, 'medium'), mk('r3', 2 * D, 66, 'high'), mk('r4', 3 * D, 70, 'high'), mk('r5', 10 * D, 75, 'high')]));
  }, { lang, theme, readings });
}

test('first launch: onboarding, then home; the camera is not asked for until the user starts a reading', async ({ page }) => {
  await fakeCamera(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.onboarding.title);
  await expect(page.locator('#tabs')).toBeHidden();
  expect(await noScroll(page)).toBe(true);
  expect(await axe(page)).toEqual([]);
  await page.getByRole('button', { name: en.onboarding.start }).click();
  await expect(page.getByRole('heading', { name: en.home.emptyTitle })).toBeVisible();
  await expect(page.getByRole('navigation', { name: en.tabs.label })).toBeVisible();
  await page.getByRole('button', { name: en.home.measure }).click();
  await expect(page.getByRole('button', { name: en.measure.begin })).toBeVisible();
  expect(await page.evaluate(() => window.__streams?.length ?? 0), 'no camera request before "Turn on camera"').toBe(0);
  expect(await axe(page)).toEqual([]);
  // Onboarding is shown once.
  await page.reload();
  await expect(page.getByRole('button', { name: en.measure.begin })).toBeVisible();
  await page.goto('/#/onboarding');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(en.onboarding.title);
});

test('full reading on a synthetic 72 bpm face: result near 72, saved to history, camera off', async ({ page }) => {
  test.skip(await page.goto('/').then(() => noCameraApi(page)), 'no camera API in this browser build');
  await seed(page, { readings: false });
  await fakeCamera(page, { hr: 72 });
  await page.goto('/#/measure');
  await page.reload();
  await page.getByRole('button', { name: en.measure.begin }).click();
  await expect(page.getByRole('heading', { name: en.measuring[0] })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.secs')).toHaveText(/seconds left/);
  await expect(page.locator('.fps')).toHaveText(/\d+ fps/);
  await expect(page).toHaveURL(/#\/result\/[^/]+$/, { timeout: 90_000 });
  expect(page.url()).not.toMatch(/attempt/);
  const hr = Number((await page.locator('.result-hr').textContent()).match(/\d+/)[0]);
  expect(Math.abs(hr - 72), `measured ${hr}`).toBeLessThanOrEqual(3);
  await expect(page.locator('.result-head .badge')).toHaveText(/High quality|Medium quality/);
  await expect(page.locator('.result-trace svg polyline')).toHaveCount(1);
  expect(await cameraReleased(page), 'camera released').toBe(true);
  expect(await axe(page)).toEqual([]);
  // Saved: listed in history and shown on home; its camera numbers feed the diagnostics screen.
  await page.goto('/#/history');
  await page.reload();
  await expect(page.locator('.reading')).toHaveCount(1);
  await page.goto('/#/diagnostics');
  await page.reload();
  await expect(page.locator('.gates [data-status="pass"]').first()).toBeVisible();
});

test('blocked camera: clear error and a way to try again', async ({ page }) => {
  test.skip(await page.goto('/').then(() => noCameraApi(page)), 'no camera API in this browser build');
  await seed(page, { readings: false });
  await fakeCamera(page, { deny: true });
  await page.goto('/#/measure');
  await page.reload();
  await page.getByRole('button', { name: en.measure.begin }).click();
  await expect(page.getByRole('heading', { name: en.errors.NotAllowedError[0] })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: en.measure.retry })).toBeVisible();
});

test('leaving the app before a reading starts stops the camera and goes back to the start', async ({ page }) => {
  test.skip(await page.goto('/').then(() => noCameraApi(page)), 'no camera API in this browser build');
  await seed(page, { readings: false });
  await fakeCamera(page, { face: false });
  await page.goto('/#/measure');
  await page.reload();
  const leave = () => page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.getByRole('button', { name: en.measure.begin }).click();
  await expect(page.getByRole('heading', { name: en.positioning[0] })).toBeVisible({ timeout: 20_000 });
  await leave();
  await expect(page.getByRole('button', { name: en.measure.begin })).toBeVisible();
  expect(await cameraReleased(page)).toBe(true);
});

test('leaving the app during a reading ends it with an explanation and saves nothing', async ({ page }) => {
  test.skip(await page.goto('/').then(() => noCameraApi(page)), 'no camera API in this browser build');
  await seed(page, { readings: false });
  await fakeCamera(page);
  await page.goto('/#/measure');
  await page.reload();
  await page.getByRole('button', { name: en.measure.begin }).click();
  await expect(page.getByRole('heading', { name: en.measuring[0] })).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('heading', { name: en.errors.hidden[0] })).toBeVisible();
  expect(await cameraReleased(page)).toBe(true);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pulse.history.v1') ?? '[]').length)).toBe(0);
});

test('history, result details and deleting a reading', async ({ page }) => {
  await seed(page);
  await page.goto('/#/history');
  await expect(page.locator('.reading')).toHaveCount(5);
  expect(await axe(page)).toEqual([]);
  await page.getByRole('radio', { name: en.history.periods.week }).check({ force: true });
  await expect(page.locator('.reading')).toHaveCount(4);
  await page.locator('.reading').first().click();
  await expect(page).toHaveURL(/#\/result\/r1$/);
  await expect(page.locator('.result-hr')).toHaveText(`68 ${en.bpm}`);
  await page.getByText(en.result.details).click();
  await expect(page.getByText('640×480 at 30 frames per second')).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.getByRole('button', { name: en.result.remove }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText(en.result.removeConfirm);
  await sheet.getByRole('button', { name: en.result.remove }).click();
  await expect(page.locator('#toast')).toHaveText(en.result.removed);
  await expect(page).toHaveURL(/#\/history$/);
  await expect(page.locator('.reading')).toHaveCount(3); // the 7-day filter is kept
});

test('deleting all readings also deletes the camera records kept for diagnostics', async ({ page }) => {
  await seed(page);
  await page.goto('/#/settings');
  await page.evaluate(() => localStorage.setItem('pulse.diag.v1', JSON.stringify([{ ts: Date.now() - 3_600_000, fps: 30, timeSource: 'capture', jitterMs: 2, frames: 1300, missed: 3, p95Ms: 9, startMs: 1500, cold: true, grade: 'high' }])));
  await page.goto('/#/diagnostics');
  await page.reload();
  await expect(page.getByText(en.diagnostics.sessions(1))).toBeVisible();
  await page.goto('/#/settings');
  await page.reload();
  await page.getByRole('button', { name: en.settings.removeAll }).click();
  await page.getByRole('dialog').getByRole('button', { name: en.settings.removeAll }).click();
  await expect(page.locator('#toast')).toHaveText(en.settings.removedAll);
  await page.goto('/#/diagnostics');
  await page.reload();
  await expect(page.getByText(en.diagnostics.empty)).toBeVisible();
});

// Readings that give no number are not saved, but their camera records are: on a real phone two rejected readings left
// records that 'Delete all readings' skipped because no readings existed.
test('deleting all also deletes camera records when no reading was saved', async ({ page }) => {
  await seed(page, { readings: false });
  await page.goto('/#/settings');
  await page.evaluate(() => localStorage.setItem('pulse.diag.v1', JSON.stringify([{ ts: Date.now() - 3_600_000, fps: 30, timeSource: 'capture', jitterMs: 2, frames: 1300, missed: 3, p95Ms: 9, startMs: 1500, cold: false, grade: 'rejected' }])));
  await page.reload();
  await page.getByRole('button', { name: en.settings.removeAll }).click();
  await page.getByRole('dialog').getByRole('button', { name: en.settings.removeAll }).click();
  await expect(page.locator('#toast')).toHaveText(en.settings.removedAll);
  await page.goto('/#/diagnostics');
  await page.reload();
  await expect(page.getByText(en.diagnostics.empty)).toBeVisible();
});

test('trends: middle value, range and comparison from stored readings only', async ({ page }) => {
  await seed(page);
  await page.goto('/#/insights');
  await expect(page.locator('.insight .big')).toHaveText(`69 ${en.bpm}`);
  await expect(page.locator('.trend circle')).toHaveCount(4);
  await expect(page.locator('.compare')).toHaveText(en.insights.cannotCompare); // fewer than 3 readings the week before
  await page.getByRole('radio', { name: en.insights.periods.month }).check({ force: true });
  await expect(page.locator('.trend circle')).toHaveCount(5);
  expect(await axe(page)).toEqual([]);
});

test('settings: theme and language apply at once; Arabic is right to left', async ({ page }) => {
  await seed(page);
  await page.goto('/#/settings');
  expect(await axe(page)).toEqual([]);
  await page.getByRole('radio', { name: en.settings.themes.dark }).check({ force: true });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await axe(page)).toEqual([]);
  await page.getByRole('radio', { name: 'العربية' }).check({ force: true });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(ar.settings.title);
  await expect(page.getByRole('navigation', { name: ar.tabs.label })).toContainText(ar.tabs.history);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  for (const route of ['home', 'history', 'insights', 'result/r1']) {
    await page.goto(`/#/${route}`);
    await page.reload();
    expect(await noScroll(page), `${route}: no horizontal scroll`).toBe(true);
    expect(await axe(page), route).toEqual([]);
  }
});
