// evidence/에 화면 사진을 남긴다. 사용: node tests/shots.mjs [이름 일부]
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './chrome.mjs';
import { ROOT, SITE } from './serve.mjs';

const SHOTS = [
  { name: 'map-night-1280', width: 1280, height: 860 },
  { name: 'map-day-1280', width: 1280, height: 860, day: true },
  { name: 'map-night-1920', width: 1920, height: 1080 },
  { name: 'map-day-lights-off-1280', width: 1280, height: 860, day: true, off: true },
  { name: 'map-night-lights-off-1280', width: 1280, height: 860, off: true },
  { name: 'mobile-night-375', width: 375, height: 812, full: true },
  { name: 'mobile-day-375', width: 375, height: 812, day: true, full: true },
  { name: 'cards-night-768', width: 768, height: 1024, full: true },
  { name: 'zoom200-1280', width: 640, height: 430, scale: 2 },
  { name: 'detail-record-night-1280', width: 1280, height: 860, open: 'record' },
  { name: 'detail-radio-day-1280', width: 1280, height: 860, open: 'radio', day: true },
  { name: 'detail-lumen-night-1280', width: 1280, height: 860, open: 'lumen' },
  { name: 'detail-observatory-day-1280', width: 1280, height: 860, open: 'observatory', day: true },
  { name: 'detail-plaza-night-1280', width: 1280, height: 860, open: 'plaza' },
  { name: 'detail-record-night-375', width: 375, height: 812, open: 'record' },
  { name: 'detail-plaza-day-375', width: 375, height: 812, open: 'plaza', day: true },
  { name: 'nojs-375', width: 375, height: 812, js: false, full: true },
  { name: 'nojs-1280', width: 1280, height: 860, js: false, full: true },
];

const out = path.join(ROOT, 'evidence');
await mkdir(out, { recursive: true });
const chrome = await launch();
try {
  for (const { name, day, off, open, full, ...options } of SHOTS.filter((s) => s.name.includes(process.argv[2] ?? ''))) {
    const page = await chrome.page(options);
    await page.goto(pathToFileURL(path.join(SITE, 'index.html')).href);
    if (day) await page.click('[data-set-time="day"]');
    if (off) await page.click('[data-all-lights="off"]');
    if (open) { await page.click(`.place[data-place="${open}"] .open`); await page.until("document.querySelector('#detail').open"); }
    await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await page.settle();
    await writeFile(path.join(out, `${name}.png`), await page.screenshot(full));
    console.log(`evidence/${name}.png`);
    await page.close();
  }
} finally { await chrome.close(); }
