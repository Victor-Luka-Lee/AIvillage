// evidence/v11/에 v1.1 화면 사진과 짧은 GIF를 남긴다. 사용: node tests/shots-v11.mjs [이름 일부]
// 시계를 손으로 넘겨 원하는 순간을 찍는다. 보이는 것은 모두 전시가 실제로 그린 화면이다.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './chrome.mjs';
import { CLOCK } from './clock.mjs';
import { ROOT, SITE } from './serve.mjs';

const desk = { width: 1280, height: 860 }, phone = { width: 390, height: 844 }, calm = { media: { 'prefers-reduced-motion': 'reduce' } };
const walking = "window.__walk.people.filter((p) => p.mode === 'walk' || p.mode === 'home').length";
const SHOTS = [
  { name: 'map-day-walking-1280', ...desk, time: 'day', until: `!window.__walk.talk && ${walking} >= 3`, more: 900 },
  { name: 'map-day-talk-1280', ...desk, time: 'day', until: `window.__walk.talk && window.__walk.talk.turn === 1 && ${walking} >= 1`, more: 600 },
  { name: 'map-day-house-talk-1280', ...desk, time: 'day', until: "window.__walk.talk && window.__walk.people.some((p) => p.mode === 'talk' && !p.spot.startsWith('plaza'))", more: 600 },
  { name: 'map-day-behind-lamp-1280', ...desk, time: 'day', until: "window.__walk.people.some((p) => p.mode !== 'rest' && p.path === 'plaza' && p.y < 440 && Math.abs(p.x - 800) < 60)", more: 0 },
  { name: 'map-night-gather-1280', ...desk, time: 'night', until: 'true', more: 0 },
  { name: 'map-night-talk-1280', ...desk, time: 'night', until: 'window.__walk.talk', more: 600 },
  { name: 'map-night-talk-1920', width: 1920, height: 1080, time: 'night', until: 'window.__walk.talk', more: 600 },
  { name: 'map-paused-900', width: 900, height: 700, time: 'day', until: 'window.__walk.talk', more: 5000, pause: true },
  { name: 'mobile-day-390', ...phone, time: 'day', until: `window.__walk.talk && ${walking} >= 1`, more: 600 },
  { name: 'mobile-night-390', ...phone, time: 'night', until: 'window.__walk.talk', more: 600 },
  { name: 'tablet-night-800', width: 800, height: 900, time: 'night', until: 'window.__walk.talk', more: 600 },
  { name: 'zoom200-1280', width: 640, height: 430, scale: 2, time: 'day', until: 'window.__walk.talk', more: 600, center: true },
  { name: 'landscape-day-844', width: 844, height: 390, time: 'day', until: 'window.__walk.talk', more: 600 },
  { name: 'reduced-night-1280', ...desk, ...calm, time: 'night' },
  { name: 'reduced-day-1280', ...desk, ...calm, time: 'day' },
  { name: 'reduced-day-390', ...phone, ...calm, time: 'day' },
  { name: 'script-day-1280', ...desk, time: 'day', script: true },
];

const out = path.join(ROOT, 'evidence', 'v11'), only = process.argv[2] ?? '';
await mkdir(out, { recursive: true });
const chrome = await launch();
async function open({ time, until, more, ...options }) {
  const page = await chrome.page({ before: CLOCK, ...options });
  await page.goto(pathToFileURL(path.join(SITE, 'index.html')).href);
  await page.click(`[data-set-time="${time}"]`);
  await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  if (until) {
    const found = await page.eval(`(() => { for (let i = 0; i < 6000; i++) { if (${until}) { window.__tick(${more}); return true; } window.__tick(50); } return false; })()`);
    if (!found) throw new Error(`순간을 찾지 못함: ${until}`);
  }
  await page.settle();
  return page;
}
try {
  for (const { name, pause, center, script, ...shot } of SHOTS.filter((s) => s.name.includes(only))) {
    const page = await open(shot);
    if (pause) await page.click('#stroll-toggle');
    if (center) await page.eval("document.querySelector('.stroll').scrollIntoView({ block: 'center', behavior: 'instant' })");
    if (script) await page.eval("document.querySelector('#script').scrollIntoView({ behavior: 'instant' })");
    await page.settle();
    await writeFile(path.join(out, `${name}.png`), await page.screenshot());
    console.log(`evidence/v11/${name}.png`);
    await page.close();
  }
  if ('stroll.gif'.includes(only)) {
    // 낮에 걷고 만나는 10초를 0.125초마다 찍는다
    const page = await open({ width: 1000, height: 720, time: 'day', until: 'window.__walk.talk', more: 0 });
    const frames = [];
    for (let i = 0; i < 80; i++) { await page.eval('window.__tick(125, 25)'); frames.push(await page.pixels('.stage')); }
    const gif = encode(frames, 12.5);
    await writeFile(path.join(out, 'stroll.gif'), gif);
    console.log(`evidence/v11/stroll.gif ${frames[0].width}×${frames[0].height}, ${frames.length}장, ${gif.length}바이트`);
    await page.close();
  }
} finally { await chrome.close(); }

// 작은 GIF 만들기: 많이 쓰인 색 255개와 투명 하나, 앞 장과 달라진 네모만 담는다. delay는 1/100초.
function encode(frames, delay) {
  const { width, height, step } = frames[0], count = new Map();
  const key = (d, i) => ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
  for (const f of [frames[0], frames[frames.length >> 1], frames.at(-1)]) for (let i = 0; i < f.data.length; i += step) { const k = key(f.data, i); count.set(k, (count.get(k) ?? 0) + 1); }
  const wide = (v) => (v << 3) | (v >> 2), rgb = (k) => [wide(k >> 10), wide((k >> 5) & 31), wide(k & 31)];
  // 많이 쓰인 색부터 고르되 이미 고른 색과 너무 가까우면 건너뛴다
  const palette = [], sorted = [...count].sort((a, b) => b[1] - a[1]).map(([k]) => rgb(k));
  for (const near of [300, 120, 0]) for (const c of sorted) if (palette.length < 255 && palette.every((p) => (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2 > near)) palette.push(c);
  const cache = new Map();
  const index = (k) => {
    if (!cache.has(k)) { const [r, g, b] = rgb(k); let best = 0, far = Infinity; palette.forEach((p, i) => { const d = (p[0] - r) ** 2 * 2 + (p[1] - g) ** 2 * 4 + (p[2] - b) ** 2; if (d < far) { far = d; best = i; } }); cache.set(k, best); }
    return cache.get(k);
  };
  const u16 = (n) => [n & 255, n >> 8], parts = [Buffer.from('GIF89a'), Buffer.from([...u16(width), ...u16(height), 0xf7, 0, 0, ...palette.flat(), ...Array((256 - palette.length) * 3).fill(0), 0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0])];
  let last = null;
  frames.forEach(({ data }, n) => {
    const now = new Uint8Array(width * height);
    for (let i = 0; i < now.length; i++) now[i] = index(key(data, i * step));
    let [l, t, r, b] = last ? [width, height, -1, -1] : [0, 0, width - 1, height - 1];
    if (last) for (let i = 0; i < now.length; i++) if (now[i] !== last[i]) { const x = i % width, y = (i / width) | 0; l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
    if (r < 0) [l, t, r, b] = [0, 0, 0, 0];
    const pixels = [];
    for (let y = t; y <= b; y++) for (let x = l; x <= r; x++) { const i = y * width + x; pixels.push(last && now[i] === last[i] ? 255 : now[i]); }
    parts.push(Buffer.from([0x21, 0xf9, 4, 5, ...u16(n % 2 ? Math.floor(delay) : Math.ceil(delay)), 255, 0, 0x2c, ...u16(l), ...u16(t), ...u16(r - l + 1), ...u16(b - t + 1), 0, 8]), squeeze(pixels), Buffer.from([0]));
    last = now;
  });
  return Buffer.concat([...parts, Buffer.from([0x3b])]);
}
function squeeze(pixels) { // GIF의 LZW
  const bytes = [];
  let bits = 0, held = 0, size = 9, next = 258, table = new Map(), code = pixels[0];
  const emit = (c) => { held |= c << bits; bits += size; while (bits >= 8) { bytes.push(held & 255); held >>>= 8; bits -= 8; } };
  emit(256);
  for (let i = 1; i < pixels.length; i++) {
    const k = code * 256 + pixels[i], found = table.get(k);
    if (found !== undefined) { code = found; continue; }
    emit(code);
    if (next < 4096) { table.set(k, next); if (next++ === 1 << size && size < 12) size++; }
    else { emit(256); table = new Map(); next = 258; size = 9; }
    code = pixels[i];
  }
  emit(code); emit(257);
  if (bits) bytes.push(held & 255);
  const blocks = [];
  for (let i = 0; i < bytes.length; i += 255) { const b = bytes.slice(i, i + 255); blocks.push(b.length, ...b); }
  return Buffer.from(blocks);
}
