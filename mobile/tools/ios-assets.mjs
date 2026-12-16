// Renders the iOS app icon and launch mark from the website's pulse mark (favicon.svg geometry) with the Playwright
// Chromium the end-to-end tests already use, so no image tool is needed. Run: node mobile/tools/ios-assets.mjs
// Android needs none of this: its icon, notification icon and launch mark are vector drawables.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const assets = fileURLToPath(new URL('../ios/App/App/Assets.xcassets/', import.meta.url));
const LINE = 'M4 17h6l3-7 5 14 3.5-10 2 4H28';
// scale < 1 pulls the line in from the edges: the app icon gets iOS's corner mask, the launch mark keeps the favicon's proportions.
const mark = (rx, scale = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="${rx}" fill="#0e5e57"/><path transform="translate(16 17) scale(${scale}) translate(-16 -17)" d="${LINE}" fill="none" stroke="#fff" stroke-width="${(2.6 / Math.sqrt(scale)).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const json = (o) => `${JSON.stringify(o, null, 2)}\n`;

const browser = await chromium.launch();
const page = await browser.newPage();
async function png(svg, px, transparent) {
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${px}px;height:${px}px}</style>${svg}`);
  return page.locator('svg').screenshot({ omitBackground: transparent });
}

// App icon: one 1024 px square, full bleed and opaque; iOS applies its own corner mask.
await writeFile(`${assets}AppIcon.appiconset/AppIcon-1024.png`, await png(mark(0, 0.74), 1024, false));
await writeFile(`${assets}AppIcon.appiconset/Contents.json`, json({
  images: [{ filename: 'AppIcon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
  info: { author: 'xcode', version: 1 },
}));

// Launch mark: 88 pt rounded square, centred on the launch screen at its natural size.
const sizes = { '1x': 88, '2x': 176, '3x': 264 };
for (const [scale, px] of Object.entries(sizes)) await writeFile(`${assets}Splash.imageset/splash@${scale}.png`, await png(mark(8), px, true));
await writeFile(`${assets}Splash.imageset/Contents.json`, json({
  images: Object.keys(sizes).map((scale) => ({ filename: `splash@${scale}.png`, idiom: 'universal', scale })),
  info: { author: 'xcode', version: 1 },
}));

// Launch background: the app's page colour in light and dark, so the first frame follows without a flash.
const rgb = (hex) => Object.fromEntries(['red', 'green', 'blue'].map((k, i) => [k, `0x${hex.slice(1 + 2 * i, 3 + 2 * i).toUpperCase()}`]));
const color = (hex) => ({ 'color-space': 'srgb', components: { alpha: '1.000', ...rgb(hex) } });
await mkdir(`${assets}LaunchBackground.colorset`, { recursive: true });
await writeFile(`${assets}LaunchBackground.colorset/Contents.json`, json({
  colors: [
    { idiom: 'universal', color: color('#f5f7f6') },
    { idiom: 'universal', appearances: [{ appearance: 'luminosity', value: 'dark' }], color: color('#0d1514') },
  ],
  info: { author: 'xcode', version: 1 },
}));
await browser.close();
console.log('Wrote AppIcon, Splash and LaunchBackground to', assets);
