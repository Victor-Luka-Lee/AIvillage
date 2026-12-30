// 이미 설치된 Chrome을 화면 없이 띄우고 원격 디버깅으로 조작하는 최소 도구.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { setTimeout as sleep } from 'node:timers/promises';
import { ROOT } from './serve.mjs';

const CHROME = process.env.CHROME || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
].find(existsSync);

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
};

export async function launch() {
  const profile = path.join(ROOT, '.tmp', `chrome-${process.pid}`);
  await mkdir(profile, { recursive: true });
  const child = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-background-networking', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    '--disable-component-update', '--disable-gpu', '--mute-audio',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', // 브라우저 자체의 바깥 통신도 막는다
    'about:blank',
  ], { stdio: 'ignore' });

  let endpoint;
  for (let i = 0; i < 150 && !endpoint; i++) {
    await sleep(100);
    try {
      const [port, route] = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n');
      if (route) endpoint = `ws://127.0.0.1:${port}${route.trim()}`;
    } catch { /* 아직 준비 전 */ }
  }
  if (!endpoint) { child.kill(); throw new Error('Chrome이 원격 디버깅 주소를 알려 주지 않았습니다.'); }

  const ws = new WebSocket(endpoint);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let seq = 0;
  const waiting = new Map();
  const sessions = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id) {
      const { ok, fail, method } = waiting.get(msg.id);
      waiting.delete(msg.id);
      msg.error ? fail(new Error(`${method}: ${msg.error.message}`)) : ok(msg.result);
    } else sessions.get(msg.sessionId)?.(msg.method, msg.params);
  };
  let lost = false; // 연결이 끊기면 기다리던 명령을 모두 실패로 끝낸다
  ws.onclose = () => { lost = true; for (const { fail, method } of waiting.values()) fail(new Error(`${method}: Chrome과 연결이 끊김`)); waiting.clear(); };
  const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
    if (lost) { fail(new Error(`${method}: Chrome과 연결이 끊김`)); return; }
    const id = ++seq;
    waiting.set(id, { ok, fail, method });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  return {
    async page(options) { return openPage(send, sessions, options); },
    async close() {
      const gone = new Promise((ok) => child.once('exit', ok));
      await send('Browser.close').catch(() => {});
      await Promise.race([gone, sleep(5000).then(() => child.kill())]);
      await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
    },
  };
}

// Chrome이 만드는 8비트 PNG만 푼다.
function decode(png) {
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20), step = png[25] === 6 ? 4 : 3, row = width * step;
  const parts = [];
  for (let at = 8; at < png.length;) { const size = png.readUInt32BE(at); if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + size)); at += size + 12; }
  const raw = zlib.inflateSync(Buffer.concat(parts)), out = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const kind = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const a = x >= step ? out[y * row + x - step] : 0, b = y ? out[(y - 1) * row + x] : 0, c = x >= step && y ? out[(y - 1) * row + x - step] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const guess = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][kind];
      out[y * row + x] = raw[y * (row + 1) + 1 + x] + guess;
    }
  }
  return { width, height, step, data: out };
}
// 두 그림에서 눈에 띄게 다른 픽셀의 비율
export function difference(a, b) {
  let n = 0;
  for (let i = 0; i < a.data.length; i += a.step) if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 24) n++;
  return n / (a.width * a.height);
}

async function openPage(send, sessions, { width = 1280, height = 800, scale = 1, js = true, media = {}, before, timezone, fontSize } = {}) {
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const cdp = (method, params) => send(method, params, sessionId);
  const problems = [];
  const requests = [];
  sessions.set(sessionId, (method, p) => {
    if (method === 'Runtime.exceptionThrown') problems.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(p.type)) problems.push(p.args.map((a) => a.value ?? a.description).join(' '));
    if (method === 'Log.entryAdded' && ['error', 'warning'].includes(p.entry.level)) problems.push(p.entry.text);
    if (method === 'Network.requestWillBeSent') requests.push(p.request.url);
  });
  await Promise.all(['Page.enable', 'Runtime.enable', 'Log.enable', 'Network.enable'].map((m) => cdp(m)));

  const page = {
    cdp, problems, requests,
    async resize(w, h = height, s = scale) { await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: s, mobile: false }); },
    async media(features) { await cdp('Emulation.setEmulatedMedia', { features: Object.entries(features).map(([name, value]) => ({ name, value })) }); },
    async goto(url) {
      await cdp('Page.navigate', { url });
      await page.until(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`, `${url} 열기`);
      await page.settle();
    },
    async reload() {
      await page.eval('window.__old = true');
      await cdp('Page.reload');
      await page.until("!window.__old && document.readyState === 'complete'", '새로 고침');
      await page.settle();
    },
    // 식 또는 함수를 페이지에서 실행한다. 함수의 인자는 JSON으로 넘긴다.
    async eval(code, ...args) {
      const expression = typeof code === 'function' ? `(${code})(...${JSON.stringify(args)})` : code;
      const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async until(code, what = code, limit = 15000 /* 바쁜 PC에서도 버티게 넉넉히 */) {
      const end = Date.now() + limit;
      for (;;) {
        const ok = await page.eval(code).catch(() => false);
        if (ok) return;
        if (Date.now() > end) throw new Error(`기다렸지만 이루어지지 않음: ${what}`);
        await sleep(30);
      }
    },
    // 끝이 있는 움직임이 모두 멈출 때까지 기다린다.
    async settle() {
      await page.until("document.getAnimations({subtree:true}).every(a => a.playState !== 'running')", '움직임이 멈춤');
      // 시계를 손으로 넘기는 시험에서도 실제 화면이 그려지기를 기다린다
      if (js) await page.eval('new Promise(r => { const f = window.__realFrame ?? requestAnimationFrame; f(() => f(() => r(true))); })');
    },
    // 실제 마우스 입력. 요소 한가운데를 누른다. 다른 것이 가리고 있으면 그것이 눌린다.
    async click(selector) {
      const at = await page.eval((s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }, selector);
      if (!at) throw new Error(`누를 요소가 없음: ${selector}`);
      await page.clickAt(at.x, at.y);
    },
    async clickAt(x, y) {
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    },
    async press(name, modifiers = 0) {
      const k = KEYS[name];
      await cdp('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', modifiers, ...k });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, ...k, text: undefined });
    },
    // 마우스의 뒤로·앞으로 단추. history.back()과 달리 Chrome이 실제 뒤로 가기로 다룬다.
    // 누름은 보내지 않는다. 보내면 페이지를 만진 것으로 쳐서 '아직 만지지 않은' 경우를 볼 수 없다.
    async browserButton(button) { await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 5, y: 5, button, clickCount: 1 }); },
    // 요소가 놓인 자리의 실제 픽셀
    async pixels(selector) {
      const clip = await page.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height, scale: 1 }; }, selector);
      const { data } = await cdp('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true });
      return decode(Buffer.from(data, 'base64'));
    },
    async screenshot(full = false) {
      const { data } = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full });
      return Buffer.from(data, 'base64');
    },
    async close() { sessions.delete(sessionId); await send('Target.disposeBrowserContext', { browserContextId }); },
  };
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true }); // 여러 장을 함께 열어도 저마다 포커스를 갖는다
  await page.resize(width, height, scale);
  if (Object.keys(media).length) await page.media(media);
  if (timezone) await cdp('Emulation.setTimezoneOverride', { timezoneId: timezone });
  if (fontSize) await cdp('Page.setFontSizes', { fontSizes: { standard: fontSize } });
  if (before) await cdp('Page.addScriptToEvaluateOnNewDocument', { source: before });
  if (!js) await cdp('Emulation.setScriptExecutionDisabled', { value: true });
  return page;
}
