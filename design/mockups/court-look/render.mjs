// Renders the 3D court (scene.html): the mockup's pictures to img/, the app's (app-maple) to app/assets/court/.
// From the project folder: node design/mockups/court-look/render.mjs [part of a name, e.g. app]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
const here = import.meta.dirname, three = path.resolve(here, '../../../node_modules/three/build');
const DESK = { fov: 38.5, pos: [0, 11.3, 15.6], at: [0, 0, 4.45] }, PHONE = { fov: 50, pos: [0, 14.5, 16.4], at: [0, 0, 6.5] };
// The app's court: only the half court, on a transparent background. The token rows in main.css (.spot-*) are set to this camera; change both together.
const APP = { fov: 46, pos: [0, 14.6, 17.6], at: [0, 0, 7] };
const SHOTS = {
  'app-maple': { look: 'maple', w: 1360, h: 1000, view: APP, cut: true },
  'flat-desktop': { look: 'maple', w: 1800, h: 1040, view: { top: true, fov: 20, pos: [0, 28, 4.6], at: [0, 0, 4.6], exposure: 0.95 } },
  'flat-phone': { look: 'maple', w: 1080, h: 1320, view: { top: true, fov: 34, pos: [0, 28, 7.4], at: [0, 0, 7.4], exposure: 0.95 } },
  'maple-desktop': { look: 'maple', w: 1800, h: 1040, view: DESK }, 'maple-phone': { look: 'maple', w: 1080, h: 1320, view: PHONE },
  'night-desktop': { look: 'night', w: 1800, h: 1040, view: DESK }, 'night-phone': { look: 'night', w: 1080, h: 1320, view: PHONE },
};
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
page.on('console', (m) => m.type() === 'error' && console.log(m.text())); page.on('pageerror', (e) => console.log(String(e)));
await page.route('http://court.local/**', (r) => { const p = new URL(r.request().url()).pathname; return r.fulfill({ path: p.startsWith('/three/') ? path.join(three, path.basename(p)) : path.join(here, 'scene.html') }); });
await page.goto('http://court.local/'); await page.waitForFunction('window.ready');
for (const [name, shot] of Object.entries(SHOTS)) {
  if (process.argv[2] && !name.includes(process.argv[2])) continue;
  const t = Date.now(), url = await page.evaluate((s) => window.shoot(s), shot), buf = Buffer.from(url.split(',')[1], 'base64');
  fs.writeFileSync(name.startsWith('app-') ? path.resolve(here, '../../../app/assets/court', `${name.slice(4)}.webp`) : path.join(here, 'img', `${name}.webp`), buf); console.log(name, Math.round(buf.length / 1024), 'KB', Date.now() - t, 'ms');
}
await browser.close();
