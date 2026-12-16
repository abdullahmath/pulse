// Phone-width layout audit: every page, both languages, the common phone widths plus a tablet.
// Layout only: browser emulation proves nothing about a real phone's camera (see docs/mobile/CAMERA_COMPATIBILITY.md).
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fakeCamera } from './fake-camera.mjs';

// width → a typical visible height in that class of phone browser (address bar shown)
const SIZES = [[320, 460], [360, 640], [375, 553], [390, 664], [414, 715], [430, 740], [480, 800], [768, 1024]];
const SHOTS = process.env.SHOTS ?? 'e2e/screenshots/mobile';
const seed = (page) => page.addInitScript(() => {
  const day = 864e5, now = Date.now();
  localStorage.setItem('pulse.history.v1', JSON.stringify([78, 68, 66, 64].map((hr, i) => (
    { id: `r${i}`, ts: now - i * day, hr, grade: i === 1 ? 'low' : 'high', rr: 14, rmssd: 41, snrDb: 5, fps: 30, durationS: 45, trace: [0, 1, 0, -1, 0, 1, 0] }))));
});
// name, url, seeded, the element that must be on screen without scrolling
const PAGES = [
  ['landing', '/', false, '.hero-actions .btn-primary'],
  ['ar-landing', '/ar/', false, '.hero-actions .btn-primary'],
  ['readings-empty', '/app.html', false, '.home-start .btn-primary'],
  ['readings', '/app.html', true, '.home-start .btn-primary'],
  ['ar-readings', '/ar/app.html', true, '.home-start .btn-primary'],
  ['measure', '/app.html#/measure', false, '#begin'],
  ['ar-measure', '/ar/app.html#/measure', false, '#begin'],
  ['result', '/app.html#/result/r0', true, '#res-grade'],
  ['ar-result', '/ar/app.html#/result/r1', true, '#res-grade'],
];

test.skip(({ isMobile }) => !isMobile, 'phone projects only');
// Each test saves its measurements as JSON beside the screenshots (tests run in parallel workers, so one file each).
const save = (info, name, data) => { mkdirSync(`${SHOTS}/audit`, { recursive: true }); writeFileSync(`${SHOTS}/audit/${info.project.name}-${name}.json`, JSON.stringify(data, null, 1)); };

/** Horizontal overflow, elements past the screen edge, touch targets under 24 px (WCAG 2.2 target size, inline links exempt). */
const audit = (page, cta) => page.evaluate((cta) => {
  const W = innerWidth, shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className ? `.${e.className.trim().split(/\s+/).join('.')}` : ''} "${(e.textContent ?? '').trim().slice(0, 24)}"`;
  const offscreen = [...document.querySelectorAll('body *')].filter((e) => shown(e) && !e.closest('.skip, .sr-only, svg') && (e.getBoundingClientRect().right > W + 1 || e.getBoundingClientRect().left < -1)).map(name);
  const small = [...document.querySelectorAll('a, button, summary, input, select')].filter((e) => shown(e) && !e.matches('.skip') && !e.closest('p'))
    .map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width < 24 || r.height < 24).map(([e, r]) => `${name(e)} ${Math.round(r.width)}×${Math.round(r.height)}`);
  const c = document.querySelector(cta)?.getBoundingClientRect();
  return { overflowPx: document.documentElement.scrollWidth - W, offscreen, small, ctaBottom: c ? Math.round(c.bottom) : null, viewport: [W, innerHeight],
    header: Math.round(document.querySelector('.site-header').getBoundingClientRect().height) };
}, cta);

for (const [name, url, seeded, cta] of PAGES) {
  test(`layout: ${name} at phone and tablet widths`, async ({ page }, info) => {
    if (seeded) await seed(page);
    const report = {};
    for (const [w, h] of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(url);
      await page.evaluate(() => document.fonts.ready);
      const r = await audit(page, cta);
      report[w] = r;
      expect.soft(r.overflowPx, `${name} @${w}: horizontal scroll`).toBeLessThanOrEqual(0);
      expect.soft(r.offscreen, `${name} @${w}: past the screen edge`).toEqual([]);
      expect.soft(r.small, `${name} @${w}: touch targets under 24 px`).toEqual([]);
      expect.soft(r.ctaBottom, `${name} @${w}: main action visible without scrolling`).toBeLessThanOrEqual(h);
      if ([320, 390].includes(w)) await page.screenshot({ path: `${SHOTS}/${info.project.name}-${name}-${w}.jpg`, type: 'jpeg', quality: 70, fullPage: true });
    }
    save(info, name, report);
  });
}

test('measure: portrait camera fills the preview uncropped, face and guidance on one screen', async ({ page }, info) => {
  await fakeCamera(page, { face: true, width: 480, height: 640 });
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto('/app.html#/measure');
  test.skip(await page.evaluate(() => !navigator.mediaDevices), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.getByRole('heading', { name: /Line up your face|Measuring/ })).toBeVisible({ timeout: 20_000 });
  // the preview takes the camera's shape on its first frame
  await expect.poll(() => page.evaluate(() => { const s = document.querySelector('.stage').getBoundingClientRect(); return Math.round((s.width / s.height) * 100); })).toBe(75);
  const g = await page.evaluate(() => {
    const v = document.getElementById('video'), s = document.querySelector('.stage').getBoundingClientRect();
    const hint = document.getElementById('measure-hint').getBoundingClientRect();
    return { video: [v.videoWidth, v.videoHeight], stage: [s.width, s.height], stageBottom: s.bottom, hintTop: hint.top, vh: innerHeight };
  });
  save(info, 'measure-live', g);
  expect(g.video).toEqual([480, 640]);
  expect(Math.abs(g.stage[0] / g.stage[1] - 480 / 640), 'preview has the camera aspect ratio: nothing cropped').toBeLessThan(0.02);
  expect(g.stageBottom, 'whole preview on screen').toBeLessThanOrEqual(g.vh);
  expect(g.hintTop, 'guidance on screen').toBeLessThanOrEqual(g.vh);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-measure-live-390.jpg`, type: 'jpeg', quality: 70 });
});

test('phone menu: opens, closes on a link, Escape or a tap outside; right-to-left in Arabic', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  for (const [url, label, link] of [['/', 'Menu', 'How it works'], ['/ar/app.html', 'القائمة', 'كيف يعمل']]) {
    await page.goto(url);
    const toggle = page.getByRole('button', { name: label });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const menuLink = page.locator('#nav-menu').getByRole('link', { name: link });
    await expect(menuLink).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const box = await menuLink.boundingBox();
    expect(box.height, 'menu rows are finger-sized').toBeGreaterThanOrEqual(44);
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await toggle.click();
    await page.mouse.click(180, 500); // outside the menu
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    if (url.startsWith('/ar')) {
      const dir = await page.evaluate(() => getComputedStyle(document.querySelector('.nav-menu')).direction);
      expect(dir).toBe('rtl');
      await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-ar-menu-360.jpg`, type: 'jpeg', quality: 70 });
    } else await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-menu-360.jpg`, type: 'jpeg', quality: 70 });
    await menuLink.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  }
});

test('dark mode at phone width: accessible on every screen', async ({ page }) => {
  const AxeBuilder = (await import('@axe-core/playwright')).default;
  await seed(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 664 });
  for (const url of ['/', '/app.html', '/app.html#/measure', '/app.html#/result/r0', '/ar/app.html#/result/r1']) {
    await page.goto(url);
    const r = await new AxeBuilder({ page }).analyze();
    expect(r.violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${url} ${v.id}`)).toEqual([]);
  }
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-dark-ar-result-390.jpg`, type: 'jpeg', quality: 70, fullPage: true });
});

// Camera lifecycle on a phone: turning it, leaving the tab, coming back from the back/forward cache.
const cameraOn = async (page, opts = {}) => {
  await fakeCamera(page, { width: 480, height: 640, ...opts });
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto('/app.html#/measure');
  test.skip(await page.evaluate(() => !navigator.mediaDevices), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.getByRole('heading', { name: /Line up your face|Measuring/ })).toBeVisible({ timeout: 20_000 });
};
const turnPhone = (page) => page.evaluate(() => { const c = window.__cameraCanvas; [c.width, c.height] = [c.height, c.width]; });
const released = (page) => page.evaluate(() => window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended')));
const hideTab = (page) => page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });

test('turning the phone before the reading: preview follows the new shape and the reading still starts', async ({ page }) => {
  await cameraOn(page);
  await turnPhone(page);
  await expect.poll(() => page.evaluate(() => { const v = document.getElementById('video'); return `${v.videoWidth}x${v.videoHeight}`; })).toBe('640x480');
  await expect.poll(() => page.evaluate(() => { const s = document.querySelector('.stage').getBoundingClientRect(); return Math.round((s.width / s.height) * 100); })).toBe(133);
  await expect(page.getByRole('heading', { name: 'Measuring' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Check your pulse' })).toBeVisible();
  expect(await released(page)).toBe(true);
});

test('turning the phone during the reading stops it with a clear reason and releases the camera', async ({ page }) => {
  await cameraOn(page);
  await expect(page.getByRole('heading', { name: 'Measuring' })).toBeVisible({ timeout: 20_000 });
  await turnPhone(page);
  await expect(page.getByRole('heading', { name: 'Screen turned' })).toBeVisible({ timeout: 5_000 });
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  expect(await released(page)).toBe(true);
});

test('leaving the tab during the reading stops it and releases the camera', async ({ page }) => {
  await cameraOn(page);
  await expect(page.getByRole('heading', { name: 'Measuring' })).toBeVisible({ timeout: 20_000 });
  await hideTab(page);
  await expect(page.getByRole('heading', { name: 'Reading stopped' })).toBeVisible();
  expect(await released(page)).toBe(true);
});

test('leaving the tab before the reading quietly resets; back/forward cache return shows a fresh screen', async ({ page }) => {
  await cameraOn(page, { face: false });
  await hideTab(page);
  await expect(page.getByRole('heading', { name: 'Get ready' })).toBeVisible();
  expect(await released(page)).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.getByRole('button', { name: 'Turn on camera' })).toBeVisible();
});

test('camera refused by the page policy (SecurityError) is shown as blocked, not busy', async ({ page }) => {
  await page.addInitScript(() => { if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('policy', 'SecurityError'); }; });
  await page.goto('/app.html#/measure');
  test.skip(await page.evaluate(() => !navigator.mediaDevices), 'this browser build has no camera API (Playwright WebKit on Windows)');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.getByRole('heading', { name: 'Camera access is blocked' })).toBeVisible();
});
