// 화면 시험이 함께 쓰는 것: 기대값, 브라우저 하나, 페이지 열기와 뒤처리, 배치와 대비 검사.
import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './chrome.mjs';
import { SITE, serve } from './serve.mjs';

// 기획서와 지시서에서 손으로 옮긴 기대값. 구현에서 읽어 오지 않는다.
export const NOTICE = '이 마을은 가상 연출 전시이며 실제 AI 활동이나 접속 상태를 표시하지 않습니다.';
export const PLACES = {
  record: { name: '작은 기록실', owner: '소이', tag: '소이 · 종이와 필름', props: ['스탠드', '노트', '필름', '식물'] },
  radio: { name: '라디오 작업실', owner: '조이', tag: '조이 · 소리와 그림', props: ['마이크', '스케치북', '조명'] },
  lumen: { name: '루멘 스튜디오', owner: '홀리', tag: '홀리 · 빛과 스크린', props: ['상영관', '필름'] },
  observatory: { name: '관측소', owner: '도일', tag: '도일 · 별과 책', props: ['책', '확대경', '별자리'] },
  plaza: { name: '공동 광장', owner: '모두', tag: '모두 · 작품 세 점', props: [] },
};
export const IDS = Object.keys(PLACES);
export const HOUSES = IDS.slice(0, 4);
export const WIDTHS = [375, 768, 1280, 1920];
// 브라우저는 하나만 띄운다. 가벼운 시험만 그 안에서 세 장씩 함께 열고, 시간과 픽셀을 재는 시험은 혼자 돌린다.
export const LIGHT = { concurrency: 3 };
export const at = (id, rest = '') => `.place[data-place="${id}"] ${rest}`.trim();

export let chrome;
let server;
export const urls = { file: pathToFileURL(path.join(SITE, 'index.html')).href };
before(async () => { server = await serve(); urls.http = server.url; chrome = await launch(); });
after(async () => { await chrome?.close(); await server?.close(); });

// 페이지를 열어 시험하고, 끝날 때마다 콘솔 오류·외부 요청·저장 흔적이 없는지 함께 본다.
export async function visit({ from = 'file', hash = '', audit = true, ...options }, fn) {
  const page = await chrome.page(options);
  try {
    page.home = urls[from];
    await page.goto(urls[from] + hash);
    await fn(page);
    if (audit) await auditPage(page, from);
  } finally { await page.close(); }
}
async function auditPage(page, from) {
  assert.deepEqual(page.problems, [], '콘솔 오류');
  const base = from === 'file' ? new URL('.', urls.file).href : urls.http;
  assert.deepEqual(page.requests.filter((u) => u !== 'about:blank' && !u.startsWith(base)), [], '외부 요청');
  const kept = await page.eval(async () => ({
    cookie: document.cookie, local: localStorage.length, session: sessionStorage.length,
    databases: (await indexedDB.databases()).length,
    workers: location.protocol === 'file:' ? 0 : (await navigator.serviceWorker.getRegistrations()).length + (await caches.keys()).length,
  }));
  assert.deepEqual(kept, { cookie: '', local: 0, session: 0, databases: 0, workers: 0 }, '저장 흔적');
  assert.deepEqual((await page.cdp('Network.getCookies')).cookies, [], '쿠키');
}

export const detail = (page) => page.eval(() => {
  const d = document.querySelector('#detail');
  if (!d?.open || d.getBoundingClientRect().height < 50) return null;
  return {
    title: document.querySelector('#detail-title').innerText.trim(), label: d.getAttribute('aria-labelledby'),
    text: d.innerText, focusInside: d.contains(document.activeElement), hash: location.hash,
  };
});
export const opened = (page) => page.until("document.querySelector('#detail')?.open === true", '상세가 열림');
export const closed = (page) => page.until("document.querySelector('#detail') && !document.querySelector('#detail').open && location.hash === ''", '상세가 닫힘');
export const focusedPlace = (page) => page.eval("document.activeElement.matches('.open') && document.activeElement.closest('.place').dataset.place");
// 화면에 보이는 상태를 읽는다: 글자, aria, 실제로 그려지는 빛.
export const look = (page) => page.eval((ids) => ({
  time: document.documentElement.dataset.time,
  day: document.querySelector('[data-set-time="day"]').getAttribute('aria-pressed'),
  night: document.querySelector('[data-set-time="night"]').getAttribute('aria-pressed'),
  status: document.querySelector('#status').innerText.trim(),
  sky: getComputedStyle(document.body).backgroundColor,
  lights: Object.fromEntries(ids.map((id) => {
    const el = document.querySelector(`.place[data-place="${id}"]`);
    const button = el.querySelector('.light');
    return [id, {
      pressed: button.getAttribute('aria-pressed'), words: button.innerText.replace(/\s+/g, ' ').trim(),
      glow: Number(getComputedStyle(el.querySelector('.glow')).opacity), window: getComputedStyle(el.querySelector('.win')).fill,
    }];
  })),
}), IDS);
export const litIds = (state) => IDS.filter((id) => state.lights[id].pressed === 'true');

export function layoutFaults() {
  const faults = [];
  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw) faults.push(`가로 넘침 ${document.documentElement.scrollWidth} > ${vw}`);
  const dialog = document.querySelector('#detail');
  const scope = dialog?.open ? dialog : document.body;
  const shown = (el) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 1;
  const label = (el) => `${el.closest('.place')?.dataset.place ?? ''} ${el.id || el.className || el.tagName} "${el.innerText?.trim().slice(0, 14)}"`;
  const texts = [...scope.querySelectorAll('*')].filter((el) => !el.closest('svg') && shown(el) && [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()));
  for (const el of texts) {
    const range = document.createRange();
    range.selectNodeContents(el);
    for (const r of range.getClientRects()) if (r.left < -0.5 || r.right > vw + 0.5) { faults.push(`화면 밖 글자: ${label(el)}`); break; }
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') faults.push(`칸을 넘친 글자: ${label(el)}`);
  }
  const blocks = [...scope.querySelectorAll('h1, h2, h3, p, .pin, .prop, button, .exhibit')].filter(shown);
  blocks.forEach((a, i) => blocks.slice(i + 1).forEach((b) => {
    if (a.contains(b) || b.contains(a)) return;
    if (dialog?.open && (a.closest('.bar') || b.closest('.bar'))) return; // 붙박이 머리줄 아래로는 글이 지나간다
    const p = a.getBoundingClientRect(), q = b.getBoundingClientRect();
    if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) faults.push(`겹침: ${label(a)} / ${label(b)}`);
  }));
  for (const el of scope.querySelectorAll('button, a')) {
    if (!shown(el)) continue;
    const target = el.matches('.open') ? el.querySelector('.pin') ?? el : el;
    const r = target.getBoundingClientRect();
    if (r.width < 43.9 || r.height < 43.9) faults.push(`작은 누르는 곳 ${r.width.toFixed()}x${r.height.toFixed()}: ${label(el)}`);
    if (r.left < 0 || r.right > vw) faults.push(`화면 밖 단추: ${label(el)}`);
  }
  return faults;
}

// 같은 화면에서 글자색과 그 뒤의 실제 바탕색을 모아 WCAG 식으로 계산한다.
export function contrastFaults() {
  const parse = (c) => {
    const m = c.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/);
    if (!m) throw new Error(`계산할 수 없는 색: ${c}`);
    return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const behind = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.opacity !== '1') throw new Error(`반투명 조상: ${n.className}`);
      const c = parse(s.backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] === 1) return layers.reverse().reduce((under, top) => over(top, under));
      if (s.backgroundImage !== 'none') throw new Error(`단색 바탕 없이 무늬 위에 놓인 글자: ${el.className || el.tagName}`);
      if (n.matches('.stage')) throw new Error(`그림 위에 바탕 없이 놓인 글자: ${el.className || el.tagName}`);
    }
    throw new Error('바탕을 찾지 못함');
  };
  const dialog = document.querySelector('#detail');
  const scope = dialog.open ? dialog : document.body;
  const faults = [];
  let checked = 0, lowest = 99;
  const need = (what, a, b, min) => { const r = ratio(a, b); checked++; lowest = Math.min(lowest, r / min); if (r < min) faults.push(`${what}: ${r.toFixed(2)} < ${min}`); };
  for (const el of scope.querySelectorAll('*')) {
    if (el.closest('svg') || !el.checkVisibility()) continue;
    const s = getComputedStyle(el);
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
    const size = parseFloat(s.fontSize), large = size >= 24 || (size >= 18.66 && +s.fontWeight >= 700);
    const bg = behind(el);
    need(`글자 "${el.textContent.trim().slice(0, 12)}"`, over(parse(s.color), bg), bg, large ? 3 : 4.5);
  }
  for (const icon of scope.querySelectorAll('.icon')) {
    if (!icon.checkVisibility()) continue;
    const bg = behind(icon.parentElement);
    need(`아이콘 ${icon.querySelector('use').getAttribute('href')}`, over(parse(getComputedStyle(icon).color), bg), bg, 3);
  }
  for (const b of scope.querySelectorAll('button')) {
    if (!b.checkVisibility()) continue;
    const s = getComputedStyle(b), bg = behind(b);
    need(`단추 테두리 "${b.innerText.trim().slice(0, 8)}"`, over(parse(s.borderTopColor), bg), bg, 3);
  }
  return { faults, checked, lowest };
}
