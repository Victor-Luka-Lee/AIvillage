// 08 Village 기능 시험. Node 내장 시험 도구와 이미 설치된 Chrome만 쓴다.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { difference, launch } from './chrome.mjs';
import { ROOT, SITE, SITE_FILES, serve } from './serve.mjs';

// 기획서와 지시서에서 손으로 옮긴 기대값. 구현에서 읽어 오지 않는다.
const NOTICE = '이 마을은 가상 연출 전시이며 실제 AI 활동이나 접속 상태를 표시하지 않습니다.';
const PLACES = {
  record: { name: '작은 기록실', owner: '소이', tag: '소이 · 종이와 필름', props: ['스탠드', '노트', '필름', '식물'] },
  radio: { name: '라디오 작업실', owner: '조이', tag: '조이 · 소리와 그림', props: ['마이크', '스케치북', '조명'] },
  lumen: { name: '루멘 스튜디오', owner: '홀리', tag: '홀리 · 빛과 스크린', props: ['상영관', '필름'] },
  observatory: { name: '관측소', owner: '도일', tag: '도일 · 별과 책', props: ['책', '확대경', '별자리'] },
  plaza: { name: '공동 광장', owner: '모두', tag: '모두 · 작품 세 점', props: [] },
};
const IDS = Object.keys(PLACES);
const HOUSES = IDS.slice(0, 4);
const WIDTHS = [375, 768, 1280, 1920];
// 브라우저는 하나만 띄운다. 가벼운 시험만 그 안에서 세 장씩 함께 열고, 시간과 픽셀을 재는 시험은 혼자 돌린다.
const LIGHT = { concurrency: 3 };
const at = (id, rest = '') => `.place[data-place="${id}"] ${rest}`.trim();

let chrome, server;
const urls = { file: pathToFileURL(path.join(SITE, 'index.html')).href };
before(async () => { server = await serve(); urls.http = server.url; chrome = await launch(); });
after(async () => { await chrome?.close(); await server?.close(); });

// 페이지를 열어 시험하고, 끝날 때마다 콘솔 오류·외부 요청·저장 흔적이 없는지 함께 본다.
async function visit({ from = 'file', hash = '', audit = true, ...options }, fn) {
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

const detail = (page) => page.eval(() => {
  const d = document.querySelector('#detail');
  if (!d?.open || d.getBoundingClientRect().height < 50) return null;
  return {
    title: document.querySelector('#detail-title').innerText.trim(), label: d.getAttribute('aria-labelledby'),
    text: d.innerText, focusInside: d.contains(document.activeElement), hash: location.hash,
  };
});
const opened = (page) => page.until("document.querySelector('#detail')?.open === true", '상세가 열림');
const closed = (page) => page.until("document.querySelector('#detail') && !document.querySelector('#detail').open && location.hash === ''", '상세가 닫힘');
const focusedPlace = (page) => page.eval("document.activeElement.matches('.open') && document.activeElement.closest('.place').dataset.place");
// 화면에 보이는 상태를 읽는다: 글자, aria, 실제로 그려지는 빛.
const look = (page) => page.eval((ids) => ({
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
const litIds = (state) => IDS.filter((id) => state.lights[id].pressed === 'true');

// ───────── 조작: file://과 127.0.0.1 양쪽에서 똑같이 ─────────
for (const from of ['file', 'http']) {
  describe(`조작 (${from})`, LIGHT, () => {
    for (const [view, width] of [['지도', 1280], ['카드', 375]]) {
      test(`${view}: 다섯 곳의 그림을 누르면 열리고 닫기 단추로 닫힌다`, () => visit({ from, width }, async (page) => {
        for (const id of IDS) {
          assert.equal(await detail(page), null, '처음에는 닫혀 있다');
          await page.click(at(id, '.art')); // 이름표가 아니라 그림을 누른다
          await opened(page);
          const d = await detail(page);
          assert.equal(d.title, PLACES[id].name);
          assert.equal(d.hash, `#${id}`);
          assert.equal(d.label, 'detail-title');
          assert.ok(d.focusInside, '포커스가 상세 안으로 간다');
          await page.click('#detail .close');
          await closed(page);
          assert.equal(await focusedPlace(page), id, '포커스가 연 곳으로 돌아온다');
        }
      }));
    }
    for (const key of ['Enter', 'Space']) {
      test(`${key}로 다섯 곳을 열고 Esc로 닫는다`, () => visit({ from }, async (page) => {
        for (const id of IDS) {
          await page.eval((s) => document.querySelector(s).focus(), at(id, '.open'));
          const y = await page.eval('scrollY');
          await page.press(key);
          await opened(page);
          assert.equal((await detail(page)).title, PLACES[id].name);
          assert.ok((await detail(page)).focusInside);
          await page.press('Escape');
          await closed(page);
          assert.equal(await focusedPlace(page), id);
          assert.equal(await page.eval('scrollY'), y, '화면이 튀지 않는다');
        }
      }));
    }
    test('뒤로 가면 닫히고 앞으로 가면 다시 열린다', () => visit({ from }, async (page) => {
      for (const id of IDS) {
        await page.click(at(id, '.open'));
        await opened(page);
        await page.eval('history.back()');
        await closed(page);
        assert.equal(await focusedPlace(page), id);
        await page.eval('history.forward()');
        await opened(page);
        assert.equal((await detail(page)).title, PLACES[id].name);
        assert.ok((await detail(page)).focusInside);
        await page.press('Escape');
        await closed(page);
        await page.eval('history.forward()'); // Esc로 닫은 뒤에도 앞으로 가기가 살아 있다
        await opened(page);
        await page.click('#detail .close');
        await closed(page);
      }
    }));
    test('주소로 바로 열면 그 상세가 나오고, 닫기와 뒤로 가기 모두 마을로 간다', () => visit({ from }, async (page) => {
      for (const id of IDS) for (const way of ['Esc', '뒤로']) {
        await page.goto('about:blank');
        await page.goto(`${page.home}#${id}`);
        await opened(page);
        assert.equal((await detail(page)).title, PLACES[id].name);
        assert.ok((await detail(page)).focusInside);
        if (way === 'Esc') await page.press('Escape'); else await page.eval('history.back()');
        await closed(page);
        assert.equal(await focusedPlace(page), id);
        assert.equal(await page.eval('location.href.split("#")[0]'), page.home, '마을을 벗어나지 않는다');
      }
    }));
    test('실제 뒤로 가기: 눌러서 연 상세와, 바로 연 뒤 한 번이라도 누른 상세는 마을로 닫힌다', () => visit({ from }, async (page) => {
      await page.click(at('record', '.open'));
      await opened(page);
      await page.browserButton('back');
      await closed(page);
      await page.browserButton('forward');
      await opened(page);
      await page.goto('about:blank');
      await page.goto(`${page.home}#lumen`);
      await opened(page);
      await page.click('#detail .story p');
      await page.browserButton('back');
      await closed(page);
      assert.equal(await page.eval('location.href'), page.home);
    }));
    test('실제 뒤로 가기: 바로 연 뒤 한 번도 누르지 않았으면 Chrome은 이전 페이지로 가고, 앞으로 오면 상세가 온전하다', () => visit({ from }, async (page) => {
      await page.goto('about:blank');
      await page.goto(`${page.home}#lumen`);
      await opened(page);
      await page.browserButton('back');
      await page.until("location.href === 'about:blank'", '이전 페이지로 감');
      await page.browserButton('forward');
      await page.until("location.hash === '#lumen' && document.querySelector('#detail')?.open");
      await page.click('#detail .close');
      await closed(page);
    }));
    test('배경을 누르면 닫히고, 글자를 끌다가 배경에서 놓으면 닫히지 않는다', () => visit({ from }, async (page) => {
      await page.click(at('record', '.open'));
      await opened(page);
      await page.settle();
      const p = await page.eval(() => { const r = document.querySelector('#detail .story p').getBoundingClientRect(); return { x: r.x + 30, y: r.y + 10 }; });
      const mouse = (type, x, y) => page.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 1, clickCount: 1 });
      await mouse('mousePressed', p.x, p.y);
      await mouse('mouseMoved', p.x + 60, p.y);
      await mouse('mouseMoved', 20, p.y);
      await mouse('mouseReleased', 20, p.y);
      await sleep(200);
      assert.ok(await detail(page), '끌어서 놓은 것은 닫기가 아니다');
      await page.clickAt(20, 400);
      await closed(page);
    }));
    test('다른 상세를 열면 맨 위부터 보이고, Ctrl을 누른 채 누르면 링크로 남는다', () => visit({ from }, async (page) => {
      await page.click(at('plaza', '.open'));
      await opened(page);
      await page.eval("document.querySelector('#detail .body').scrollTop = 9999");
      assert.ok(await page.eval("document.querySelector('#detail .body').scrollTop") > 0);
      await page.press('Escape');
      await closed(page);
      await page.click(at('plaza', '.open'));
      await opened(page);
      assert.equal(await page.eval("document.querySelector('#detail .body').scrollTop"), 0);
      await page.press('Escape');
      await closed(page);
      assert.equal(await page.eval((s) => {
        let handled;
        addEventListener('click', (e) => { handled = e.defaultPrevented; e.preventDefault(); }, { once: true });
        document.querySelector(s).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
        return handled;
      }, at('record', '.open')), false);
      assert.equal(await detail(page), null);
    }));
    test('상세를 연 채 새로 고쳐도 그 상세가 나오고 뒤로 가기로 닫힌다', () => visit({ from }, async (page) => {
      await page.click(at('radio', '.open'));
      await opened(page);
      await page.reload();
      await opened(page);
      assert.equal((await detail(page)).title, '라디오 작업실');
      await page.eval('history.back()');
      await closed(page);
    }));
    test('모르는 주소 조각은 무시한다', () => visit({ from }, async (page) => {
      for (const hash of ['#nope', '#constructor', '#__proto__', '#detail', '#%E0%A4%A', '#RECORD']) {
        await page.goto('about:blank');
        await page.goto(page.home + hash);
        assert.equal(await detail(page), null, hash);
        await page.click(at('lumen', '.open'));
        await opened(page);
        assert.equal((await detail(page)).title, '루멘 스튜디오');
      }
    }));
    test('주소 조각을 직접 바꾸면 따라간다', () => visit({ from }, async (page) => {
      await page.eval("location.hash = 'record'");
      await opened(page);
      await page.eval("location.hash = 'radio'");
      await page.until("document.querySelector('#detail-title').innerText.trim() === '라디오 작업실'");
      await page.settle();
      assert.ok((await detail(page)).focusInside, '포커스가 상세 안에 남는다');
      await page.press('Escape');
      await closed(page);
      await page.eval("location.hash = 'plaza'");
      await opened(page);
      await page.eval("location.hash = 'nowhere'");
      await page.until("!document.querySelector('#detail').open", '모르는 조각으로 바뀌면 닫힘');
    }));
    test('닫히자마자 다시 열어도 열린 채로 있다', () => visit({ from }, async (page) => {
      await page.click(at('record', '.open'));
      await opened(page);
      // 닫힘을 알리는 신호는 늦게 온다. 그사이에 다른 상세가 열리게 한다.
      await page.eval("addEventListener('popstate', () => { location.hash = 'plaza'; }, { once: true }); history.back()");
      await page.until("location.hash === '#plaza'");
      await sleep(400);
      assert.equal((await detail(page))?.title, '공동 광장');
    }));
    test('닫기를 연달아 눌러도 마을을 벗어나지 않는다', () => visit({ from }, async (page) => {
      await page.click(at('record', '.open'));
      await opened(page);
      await page.eval("(() => { const b = document.querySelector('#detail .close'); b.click(); b.click(); b.click(); })()");
      await closed(page);
      await sleep(300);
      assert.equal(await page.eval('location.href'), page.home);
      await page.click(at('radio', '.open'));
      await opened(page);
    }));
    test('상세가 열려 있는 동안 배경은 조작되지 않는다', () => visit({ from }, async (page) => {
      await page.click(at('record', '.open'));
      await opened(page);
      for (const shift of [0, 8]) {
        for (let i = 0; i < 8; i++) {
          await page.press('Tab', shift);
          assert.ok(await page.eval("document.activeElement === document.body || document.querySelector('#detail').contains(document.activeElement)"), 'Tab이 배경으로 새지 않는다');
        }
      }
      const before = await look(page);
      const reached = await page.eval(() => [...document.querySelectorAll('.light, .open, [data-set-time], [data-all-lights]')].filter((el) => {
        el.focus();
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return document.activeElement === el || el.contains(top);
      }).length);
      assert.equal(reached, 0, '배경 단추에 포커스나 마우스가 닿지 않는다');
      assert.deepEqual(await look(page), before);
    }));
    test('처음은 밤과 켜짐이고, 낮·밤 단추로만 바뀌며, 새로 고치면 돌아온다', () => visit({ from }, async (page) => {
      const first = await look(page);
      assert.equal(first.time, 'night');
      assert.deepEqual([first.day, first.night], ['false', 'true']);
      assert.match(first.status, /밤/);
      assert.deepEqual(litIds(first), IDS);
      await page.click('[data-set-time="day"]');
      await page.settle();
      const day = await look(page);
      assert.deepEqual([day.time, day.day, day.night], ['day', 'true', 'false']);
      assert.match(day.status, /낮/);
      assert.notEqual(day.sky, first.sky);
      assert.deepEqual(litIds(day), IDS, '낮으로 바꿔도 불빛은 그대로다');
      await page.click('[data-set-time="night"]');
      await page.settle();
      assert.deepEqual(await look(page), first);
      await page.click('[data-set-time="day"]');
      await page.click('[data-all-lights="off"]');
      await page.reload();
      assert.deepEqual(await look(page), first);
    }));
    test('집별 불빛은 그 집만 바꾸고, 글자·aria·그림이 함께 바뀐다', () => visit({ from }, async (page) => {
      const first = await look(page);
      for (const id of IDS) {
        await page.click(at(id, '.light'));
        await page.settle();
        const now = await look(page);
        assert.deepEqual(litIds(now), IDS.filter((x) => x !== id));
        assert.match(first.lights[id].words, /불빛 켜짐/);
        assert.match(now.lights[id].words, /불빛 꺼짐/);
        assert.ok(first.lights[id].glow > 0.3, '밤에 켜면 빛이 번진다');
        assert.equal(now.lights[id].glow, 0, '끄면 번진 빛이 사라진다');
        assert.notEqual(now.lights[id].window, first.lights[id].window);
        assert.match(now.status, /5곳 가운데 4곳/);
        assert.equal(await detail(page), null, '불빛 단추는 상세를 열지 않는다');
        await page.click(at(id, '.light'));
        await page.settle();
        assert.deepEqual(await look(page), first);
      }
    }));
    test('불빛 단추는 Enter와 Space로도 듣는다', () => visit({ from }, async (page) => {
      await page.eval((s) => document.querySelector(s).focus(), at('lumen', '.light'));
      await page.press('Space');
      assert.deepEqual(litIds(await look(page)), IDS.filter((x) => x !== 'lumen'));
      await page.press('Enter');
      assert.deepEqual(litIds(await look(page)), IDS);
    }));
    test('모두 끄기와 모두 켜기', () => visit({ from }, async (page) => {
      await page.click(at('radio', '.light'));
      await page.click('[data-all-lights="off"]');
      await page.settle();
      let now = await look(page);
      assert.deepEqual(litIds(now), []);
      assert.ok(IDS.every((id) => now.lights[id].glow === 0 && /꺼짐/.test(now.lights[id].words)));
      await page.click('[data-all-lights="on"]');
      await page.settle();
      now = await look(page);
      assert.deepEqual(litIds(now), IDS);
    }));
  });
}

// ───────── 저절로 바뀌지 않음 ─────────
test('시각, 시간대, 시스템 색 설정이 달라도 처음 화면이 픽셀까지 같다', async () => {
  const fakeClock = (hour) => `(() => { const R = Date, t = new R(2026, 5, 1, ${hour}).getTime(); window.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(t); } static now() { return t; } }; })()`;
  const shots = [];
  for (const [hour, scheme, timezone] of [[13, 'light', 'Asia/Seoul'], [1, 'dark', 'Asia/Seoul'], [6, 'light', 'America/New_York']]) {
    await visit({ before: fakeClock(hour), media: { 'prefers-color-scheme': scheme }, timezone }, async (page) => {
      assert.equal(await page.eval('new Date().getHours()'), hour, '가짜 시계가 걸렸다');
      shots.push((await page.screenshot()).toString('base64'));
    });
  }
  assert.ok(shots.every((s) => s === shots[0]));
});
test('열어 둔 채 시스템 색을 바꾸거나 시간이 흘러도 그대로다', () => visit({ media: { 'prefers-color-scheme': 'light' } }, async (page) => {
  await page.click('[data-set-time="day"]');
  await page.click(at('radio', '.light'));
  await page.settle();
  await page.eval('window.__changes = 0; new MutationObserver(l => window.__changes += l.length).observe(document, {subtree:true, childList:true, attributes:true, characterData:true}); 0');
  await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  await page.settle();
  const before = (await page.screenshot()).toString('base64');
  await page.media({ 'prefers-color-scheme': 'dark' });
  await sleep(2500);
  assert.equal(await page.eval('window.__changes'), 0);
  assert.equal((await page.screenshot()).toString('base64'), before);
}));

// ───────── 내용 ─────────
describe('내용', LIGHT, () => {
test('지도와 카드의 글, 상세, 안내가 같다', async () => {
  const seen = {};
  for (const width of [1280, 375]) {
    await visit({ width }, async (page) => {
      const texts = { map: await page.eval("document.querySelector('.ground').getBoundingClientRect().width > 0") };
      texts.notice = await page.eval("document.querySelector('#notice').innerText.trim()");
      for (const id of IDS) {
        texts[`${id} 이름표`] = await page.eval((s) => document.querySelector(s).innerText.replace(/\s+/g, ' ').trim(), at(id));
        await page.click(at(id, '.open'));
        await opened(page);
        texts[id] = (await detail(page)).text.replace(/\s+/g, ' ');
        await page.press('Escape');
        await closed(page);
      }
      seen[width] = texts;
    });
  }
  assert.equal(seen[1280].map, true, '넓은 화면은 지도');
  assert.equal(seen[375].map, false, '좁은 화면은 카드');
  assert.deepEqual({ ...seen[1280], map: 0 }, { ...seen[375], map: 0 });
  assert.equal(seen[375].notice, NOTICE);
  for (const id of IDS) {
    assert.equal(seen[375][`${id} 이름표`], `${PLACES[id].name} ${PLACES[id].tag} 불빛 켜짐`);
    for (const word of [PLACES[id].name, PLACES[id].owner, ...PLACES[id].props]) assert.ok(seen[375][id].includes(word), `${id}: ${word}`);
  }
});
test('안내 문구가 스크롤 없이 보이고, 상세 안에서도 읽을 수 있다', async () => {
  for (const [width, height] of [[375, 667], [768, 1024], [1280, 720], [1920, 1080]]) {
    await visit({ width, height }, async (page) => {
      const r = await page.eval(() => {
        const n = document.querySelector('#notice'), b = n.getBoundingClientRect();
        const hit = document.elementFromPoint(b.x + 20, b.y + b.height / 2);
        return { text: n.innerText.trim(), bottom: b.bottom, top: b.top, seen: n.contains(hit), size: parseFloat(getComputedStyle(n).fontSize) };
      });
      assert.equal(r.text, NOTICE);
      assert.ok(r.top >= 0 && r.bottom <= height * 0.6 && r.seen && r.size >= 14, JSON.stringify({ width, ...r }));
      await page.click(at('record', '.open'));
      await opened(page);
      assert.ok((await detail(page)).text.includes(NOTICE));
    });
  }
});
test('이야기는 집마다 3~5문장이고 서로 다르다', () => visit({}, async (page) => {
  const stories = await page.eval((ids) => ids.map((id) => [...document.querySelectorAll(`.place[data-place="${id}"] .story p`)].map((p) => p.textContent.trim()).join(' ')), HOUSES);
  for (const story of stories) {
    const count = story.split(/(?<=[.!?])\s+/).filter(Boolean).length;
    assert.ok(count >= 3 && count <= 5, `${count}문장: ${story}`);
  }
  // 말투: 네 집의 문장 끝맺음이 서로 다르다.
  const endings = stories.map((s) => new Set(s.match(/[가-힣]{2}(?=[.!?])/g)));
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) assert.deepEqual([...endings[i]].filter((e) => endings[j].has(e)), [], '끝맺음이 겹치지 않는다');
}));
test('집 그림과 땅이 지도와 카드에 실제로 그려진다', async () => {
  for (const [width, shapes] of [[1280, ['.ground', ...IDS.map((id) => at(id, '.art'))]], [375, IDS.map((id) => at(id, '.art'))]]) {
    await visit({ width }, async (page) => {
      const blank = await page.eval((list) => list.filter((s) => !document.querySelector(s).checkVisibility({ opacityProperty: true, visibilityProperty: true })), shapes);
      assert.deepEqual(blank, [], `${width}px에서 숨은 그림`);
      for (const s of shapes) {
        const shown = await page.pixels(s);
        await page.eval((q) => document.querySelector(q).setAttribute('visibility', 'hidden'), s); // 견줄 기준: 그 그림만 숨긴 화면
        const share = difference(shown, await page.pixels(s));
        await page.eval((q) => document.querySelector(q).removeAttribute('visibility'), s);
        assert.ok(share > 0.15, `${width}px ${s}: 그림이 차지한 픽셀 ${(share * 100).toFixed(1)}%`);
      }
    });
  }
});
test('상세 그림의 불빛이 마을의 불빛과 같다', () => visit({}, async (page) => {
  await page.click(at('radio', '.light'));
  const colors = {};
  for (const id of ['record', 'radio', 'lumen']) {
    await page.click(at(id, '.open'));
    await opened(page);
    await page.settle();
    const [village, inside] = await page.eval((s) => [s, '#detail .view'].map((q) => { const el = document.querySelector(q); return { window: getComputedStyle(el.querySelector('.win')).fill, glow: getComputedStyle(el.querySelector('.glow')).opacity }; }), at(id));
    assert.deepEqual(inside, village, id);
    colors[id] = inside.window;
    await page.press('Escape');
    await closed(page);
  }
  assert.equal(new Set(Object.values(colors)).size, 3, '켜짐, 꺼짐, 푸른 켜짐이 서로 다르다');
}));
test('소품 열두 개의 그림이 모두 다르다', () => visit({}, async (page) => {
  const shapes = await page.eval(() => [...document.querySelectorAll('.place .prop use')].map((u) => document.querySelector(u.getAttribute('href')).innerHTML));
  assert.equal(shapes.length, 12);
  assert.equal(new Set(shapes).size, 12);
}));
test('낮은 가로 화면에서도 상세를 열면 제목이 바로 보인다', () => visit({ width: 667, height: 375 }, async (page) => {
  for (const id of IDS) {
    await page.click(at(id, '.open'));
    await opened(page);
    await page.settle();
    assert.ok(await page.eval("document.querySelector('#detail-title').getBoundingClientRect().bottom <= document.querySelector('#detail').getBoundingClientRect().bottom"), id);
    await page.press('Escape');
    await closed(page);
  }
}));
test('강제 색 모드에서도 눌린 단추가 모양으로 구별된다', () => visit({ media: { 'forced-colors': 'active' } }, async (page) => {
  const [day, night] = await page.eval("['day','night'].map(t => parseFloat(getComputedStyle(document.querySelector('[data-set-time=' + t + ']')).borderTopWidth))");
  assert.ok(night >= day + 2, `눌림 ${night}px, 안 눌림 ${day}px`);
}));
test('광장에는 가상 전시라고 적힌 카드가 세 개 있다', () => visit({ hash: '#plaza' }, async (page) => {
  await opened(page);
  const cards = await page.eval(() => [...document.querySelectorAll('#detail .exhibit')].map((e) => ({ text: e.innerText, title: e.querySelector('h3').innerText, art: e.querySelector('svg').getBoundingClientRect().width })));
  assert.equal(cards.length, 3);
  assert.equal(new Set(cards.map((c) => c.title)).size, 3);
  assert.ok(cards.every((c) => c.text.includes('가상 전시') && c.art > 60));
}));
test('다섯 곳은 색 말고도 이름과 아이콘, 외형으로 구별된다', () => visit({}, async (page) => {
  const marks = await page.eval((ids) => ids.map((id) => {
    const el = document.querySelector(`.place[data-place="${id}"]`);
    const icon = el.querySelector('.icon');
    const shape = document.querySelector(icon.querySelector('use').getAttribute('href'));
    return { name: el.querySelector('.name').innerText, icon: shape.innerHTML.replace(/\s+/g, ' '), size: icon.getBoundingClientRect().width,
      art: [...el.querySelectorAll('.art path')].map((p) => p.getAttribute('d')).join('').length, link: el.querySelector('.open').textContent.replace(/\s+/g, ' ') };
  }), IDS);
  assert.deepEqual(marks.map((m) => m.name), IDS.map((id) => PLACES[id].name));
  for (const key of ['icon', 'art', 'link']) assert.equal(new Set(marks.map((m) => m[key])).size, 5, key);
  assert.ok(marks.every((m) => m.size >= 20));
}));
test('접근성 이름: 여는 곳과 불빛 단추가 어느 집인지 말해 준다', () => visit({}, async (page) => {
  const { nodes } = await page.cdp('Accessibility.getFullAXTree');
  const buttons = nodes.filter((n) => n.role?.value === 'button' && !n.ignored);
  for (const id of IDS) {
    const mine = buttons.filter((n) => n.name.value.includes(PLACES[id].name));
    assert.equal(mine.length, 2, PLACES[id].name);
    assert.ok(mine.some((n) => n.name.value.includes('불빛') && n.properties.some((p) => p.name === 'pressed' && p.value.value === 'true')));
    assert.ok(mine.some((n) => n.properties.some((p) => p.name === 'hasPopup' && p.value.value === 'dialog')));
  }
  assert.ok(buttons.every((n) => n.name.value.trim()), '이름 없는 단추가 없다');
  assert.equal(nodes.filter((n) => n.role?.value === 'status' && !n.ignored).length, 1, '바뀐 상태를 알리는 곳이 하나 있다');
}));
});

// ───────── 배치 ─────────
function layoutFaults() {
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
const SCREENS = [
  ...WIDTHS.map((width) => ({ name: `${width}px`, width, height: 800 })),
  ...WIDTHS.map((width) => ({ name: `${width}px를 200% 확대`, width: Math.floor(width / 2), height: 400, scale: 2 })),
  { name: '1280px에서 글자만 두 배', width: 1280, height: 800, fontSize: 32 },
  { name: '375px에서 글자만 두 배', width: 375, height: 800, fontSize: 32 },
  { name: '지도로 바뀌는 바로 앞 899px', width: 899, height: 700 },
  { name: '지도로 바뀐 바로 뒤 900px', width: 900, height: 700 },
];
describe('배치', LIGHT, () => { for (const { name, ...screen } of SCREENS) {
  test(`넘침·겹침·작은 단추 없음: ${name}`, () => visit(screen, async (page) => {
    assert.deepEqual(await page.eval(layoutFaults), []);
    // 가려진 단추가 없는지: 모든 단추 한가운데에 그 단추가 있다.
    const covered = await page.eval(() => [...document.querySelectorAll('button, .open .pin')].filter((el) => el.checkVisibility()).filter((el) => {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !(el.contains(top) || (el.matches('.pin') && el.closest('.open').contains(top)));
    }).map((el) => el.outerHTML.slice(0, 80)));
    assert.deepEqual(covered, []);
    for (const id of IDS) {
      await page.click(at(id, '.open'));
      await opened(page);
      await page.settle();
      assert.deepEqual(await page.eval(layoutFaults), [], id);
      const end = await page.eval(() => {
        const d = document.querySelector('#detail'), body = d.querySelector('.body');
        for (const el of [d, body]) el.scrollTop = el.scrollHeight;
        const c = d.querySelector('.close').getBoundingClientRect(), r = d.getBoundingClientRect(), last = d.querySelector('.foot').getBoundingClientRect();
        return { close: c.top >= 0 && c.bottom <= innerHeight, box: r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5, last: last.bottom <= innerHeight + 1 };
      });
      assert.deepEqual(end, { close: true, box: true, last: true }, `${id}: 끝까지 내려도 닫기가 보인다`);
      await page.press('Escape');
      await closed(page);
    }
  }));
} });

// ───────── 대비 ─────────
// 같은 화면에서 글자색과 그 뒤의 실제 바탕색을 모아 WCAG 식으로 계산한다.
function contrastFaults() {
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
describe('대비', LIGHT, () => { for (const time of ['night', 'day']) {
  test(`글자 4.5:1, 큰 글자와 조작 요소 3:1 이상 (${time === 'night' ? '밤' : '낮'})`, async (t) => {
    let total = 0, lowest = 99;
    for (const width of [375, 1280]) {
      await visit({ width }, async (page) => {
        await page.click(`[data-set-time="${time}"]`);
        await page.click(at('radio', '.light')); // 꺼진 단추의 색도 함께 본다
        const check = async (where) => {
          await page.settle();
          const r = await page.eval(contrastFaults);
          assert.deepEqual(r.faults, [], `${width}px ${where}`);
          total += r.checked;
          lowest = Math.min(lowest, r.lowest);
        };
        await check('마을');
        for (const id of IDS) {
          await page.click(at(id, '.open'));
          await opened(page);
          await check(id);
          await page.press('Escape');
          await closed(page);
        }
      });
    }
    assert.ok(total > 200, `충분히 많은 곳을 재었다: ${total}`);
    t.diagnostic(`${total}곳, 기준 대비 가장 빠듯한 곳 ${lowest.toFixed(2)}배`);
  });
  test(`키보드 포커스 테두리가 어떤 바탕에서도 보인다 (${time === 'night' ? '밤' : '낮'})`, () => visit({}, async (page) => {
    await page.click(`[data-set-time="${time}"]`);
    await page.eval('document.activeElement.blur()');
    const seen = new Set();
    const look = () => page.eval(() => {
        const el = document.activeElement;
        if (el === document.body) return null;
        const target = el.matches('.open') ? el.querySelector('.pin') : el;
        const s = getComputedStyle(target);
        const rgb = (c) => c.match(/rgba?\(([\d.]+), ([\d.]+), ([\d.]+)\)/)?.slice(1).map(Number);
        const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const a = rgb(s.outlineColor), b = rgb(s.boxShadow);
        const [x, y] = a && b ? [lum(a), lum(b)].sort((p, q) => q - p) : [0, 0];
        return { who: `${el.closest('.place')?.dataset.place ?? ''}${el.className}${el.dataset.setTime ?? ''}${el.dataset.allLights ?? ''}`, style: s.outlineStyle, width: parseFloat(s.outlineWidth), ratio: (x + 0.05) / (y + 0.05) };
    });
    const check = (ring) => assert.ok(ring.style === 'solid' && ring.width >= 2 && ring.ratio >= 3, JSON.stringify(ring));
    for (let i = 0; i < 16; i++) {
      await page.press('Tab');
      await page.settle();
      const ring = await look();
      if (!ring) continue;
      seen.add(ring.who);
      check(ring);
    }
    assert.equal(seen.size, 14, '단추 4개, 다섯 곳의 여는 곳과 불빛 단추 10개를 모두 Tab으로 지난다');
    await page.eval((s) => document.querySelector(s).focus(), at('record', '.open'));
    await page.press('Enter');
    await opened(page);
    await page.settle();
    check(await look()); // 제목
    for (let i = 0; i < 6 && !(await page.eval("document.activeElement.matches('.close')")); i++) await page.press('Tab');
    const close = await look();
    assert.equal(close?.who, 'close');
    check(close);
  }));
} });

// ───────── 움직임과 가벼움 ─────────
const moves = "document.getAnimations({subtree:true}).filter(a => a.playState === 'running').length";
test('움직임 줄이기에서는 아무것도 움직이지 않는다', async () => {
  // 견줄 기준: 평소에는 조작한 직후 움직임이 있다.
  await visit({}, async (page) => assert.ok(await page.eval(`document.querySelector('[data-all-lights="off"]').click(), getComputedStyle(document.body).color, ${moves}`) > 0));
  await visit({ media: { 'prefers-reduced-motion': 'reduce' } }, async (page) => {
    for (const s of ['[data-all-lights="off"]', '[data-set-time="day"]', '[data-all-lights="on"]', at('record', '.open')]) {
      assert.equal(await page.eval(`document.querySelector(${JSON.stringify(s)}).click(), getComputedStyle(document.body).color, ${moves}`), 0, s);
    }
    await opened(page);
    assert.equal(await page.eval(moves), 0);
  });
});
test('가만히 두면 다시 그리지 않고, 끝없는 움직임과 넓은 흐림 효과가 없다', () => visit({}, async (page) => {
  await page.cdp('Performance.enable');
  const metrics = async () => Object.fromEntries((await page.cdp('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  await sleep(500);
  const a = await metrics();
  await sleep(2000);
  const b = await metrics();
  assert.ok(b.RecalcStyleCount - a.RecalcStyleCount <= 1 && b.LayoutCount - a.LayoutCount <= 1, '쉬는 동안 계산이 없다');
  assert.ok(b.TaskDuration - a.TaskDuration < 0.1, `쉬는 동안 쓴 시간 ${b.TaskDuration - a.TaskDuration}초`);
  const heavy = await page.eval(() => [...document.querySelectorAll('*')].filter((el) => { const s = getComputedStyle(el); return s.filter !== 'none' || s.backdropFilter !== 'none' || s.mixBlendMode !== 'normal' || (s.animationName !== 'none' && s.animationIterationCount === 'infinite'); }).length);
  assert.equal(heavy, 0);
}));
test('CPU를 4배 늦춰도 조작에 0.2초 안에 반응한다', async (t) => {
  for (const width of [1280, 375]) {
    await visit({ width, before: "window.__events = []; new PerformanceObserver(l => window.__events.push(...l.getEntries().filter(e => e.interactionId).map(e => e.duration))).observe({type:'event', durationThreshold:16, buffered:true})" }, async (page) => {
      await page.cdp('Emulation.setCPUThrottlingRate', { rate: 4 });
      const steps = { '낮': '[data-set-time="day"]', '밤': '[data-set-time="night"]', '불빛': at('radio', '.light'), '모두 끄기': '[data-all-lights="off"]', '모두 켜기': '[data-all-lights="on"]', '상세 열기': at('plaza', '.open'), '상세 닫기': '#detail .close' };
      const result = {};
      for (const [name, selector] of Object.entries(steps)) {
        const times = [];
        for (let i = 0; i < 3; i++) {
          if (name === '상세 닫기' && i) { await page.click(at('plaza', '.open')); await opened(page); }
          if (name === '상세 열기' && i) { await page.press('Escape'); await closed(page); }
          await sleep(60);
          await page.eval('window.__events.length = 0');
          await page.click(selector);
          await sleep(260);
          times.push(Math.max(0, ...await page.eval('window.__events')));
        }
        await page.settle();
        result[name] = times.sort((p, q) => p - q)[1];
        if (name === '상세 닫기') await closed(page);
      }
      t.diagnostic(`${width}px, 세 번 가운데 값(ms): ${JSON.stringify(result)}`);
      assert.ok(Object.values(result).some((v) => v > 0), '반응 시간이 실제로 재어졌다');
      for (const [name, ms] of Object.entries(result)) assert.ok(ms <= 200, `${name} ${ms}ms`);
    });
  }
});

// ───────── JS 꺼짐 ─────────
test('JS가 꺼져 있어도 안내와 모든 이야기를 읽을 수 있고 헛도는 단추가 없다', async () => {
  for (const from of ['file', 'http']) for (const width of [375, 1280]) {
    await visit({ from, width, js: false, audit: false }, async (page) => {
      const r = await page.eval(() => {
        const seen = (el) => el && el.checkVisibility() && el.getBoundingClientRect().height > 0;
        return {
          notice: seen(document.querySelector('#notice')) && document.querySelector('#notice').innerText.trim(),
          stories: [...document.querySelectorAll('.place .story')].filter(seen).length,
          props: [...document.querySelectorAll('.place .prop')].filter(seen).length,
          exhibits: [...document.querySelectorAll('.exhibit')].filter(seen).length,
          buttons: [...document.querySelectorAll('button, [role=button]')].filter(seen).length,
        };
      });
      assert.deepEqual(r, { notice: NOTICE, stories: 5, props: 12, exhibits: 3, buttons: 0 });
      assert.deepEqual(await page.eval(layoutFaults), []);
      for (const id of IDS) { // 이름표 링크는 그 집의 이야기로 데려간다
        await page.click(at(id, '.pin'));
        await page.until(`location.hash === '#${id}'`);
        assert.ok(await page.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(); return document.querySelector(':target')?.closest(s.split(' ')[0]) && r.top >= -1 && r.top < innerHeight; }, at(id, '.story')), id);
      }
      assert.deepEqual(page.problems, []);
    });
  }
});

// ───────── 바깥과 끊김 ─────────
test('콘텐츠 보안 정책이 외부 요청, 인라인 스크립트, eval을 막는다', async () => {
  let hits = 0;
  const outside = http.createServer((q, s) => { hits++; s.end('x'); });
  await new Promise((ok) => outside.listen(0, '127.0.0.1', ok));
  const target = `http://127.0.0.1:${outside.address().port}/`;
  try {
    for (const from of ['file', 'http']) {
      await visit({ from, audit: false }, async (page) => {
        const r = await page.eval(async (to) => {
          const out = {};
          out.fetch = await fetch(to, { mode: 'no-cors' }).then(() => '나감', () => '막힘');
          for (const [tag, attr] of [['img', 'src'], ['script', 'src'], ['link', 'href'], ['iframe', 'src']]) {
            const el = document.createElement(tag);
            if (tag === 'link') el.rel = 'stylesheet';
            el[attr] = to + tag;
            document.body.append(el);
          }
          const inline = document.createElement('script');
          inline.textContent = 'window.__inline = true';
          document.body.append(inline);
          navigator.sendBeacon(to + 'beacon');
          await new Promise((ok) => setTimeout(ok, 500));
          out.inline = window.__inline ? '실행됨' : '막힘';
          return out;
        }, target);
        assert.deepEqual(r, { fetch: '막힘', inline: '막힘' });
        const e = await page.cdp('Runtime.evaluate', { expression: "eval('1+1')", allowUnsafeEvalBlockedByCSP: false });
        assert.match(e.exceptionDetails?.exception?.description ?? '', /EvalError/);
      });
    }
    assert.equal(hits, 0);
  } finally { outside.closeAllConnections(); outside.close(); }
});
test('마을을 한 바퀴 다 써도 요청은 전시 파일뿐이고 저장 흔적과 콘솔 오류가 없다', async () => {
  for (const from of ['file', 'http']) {
    await visit({ from }, async (page) => {
      for (const id of IDS) { await page.click(at(id, '.light')); await page.click(at(id, '.open')); await opened(page); await page.press('Escape'); await closed(page); }
      for (const s of ['[data-set-time="day"]', '[data-all-lights="off"]', '[data-all-lights="on"]', '[data-set-time="night"]']) await page.click(s);
      await page.reload();
      const names = new Set(page.requests.map((u) => new URL(u).pathname.split('/').pop() || 'index.html'));
      assert.deepEqual([...names].filter((n) => !SITE_FILES.includes(n)), []);
      assert.ok(names.has('village.js') && names.has('village.css'), '요청 기록이 실제로 모였다');
    });
  }
});

// ───────── 파일 검사 ─────────
const sources = async () => Promise.all(SITE_FILES.map(async (name) => [name, await readFile(path.join(SITE, name), 'utf8')]));
test('실제 상태로 읽힐 표현이 없다', async () => {
  const banned = /접속|온라인|오프라인|실시간|활동|생중계|라이브|로그인|로그아웃|채팅|대화방|방문자 수|자리 비움|응답 중|작업 중|근무 중|(?:방송|활동|접속|작업|응답|근무|회의|입력|시청|대기|통화)\s*(?:하는|하고 있는)?\s*중|지금(?!은 (?:밤|낮|\$\{time\}))|현재|최근 (?:본|접속|활동)|마지막 (?:접속|활동)|\b(?:online|offline|live|active now|last seen|typing)\b/gi;
  for (const [name, text] of await sources()) assert.deepEqual(text.replaceAll(NOTICE, '').replaceAll('aria-live', '').match(banned) ?? [], [], name);
});
test('개인 정보 형식, 비밀 값, 내부 경로, 바깥 주소가 없다', async () => {
  const forms = {
    이메일: /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, 전화: /\b0\d{1,2}[-. ]\d{3,4}[-. ]\d{4}\b/, 주민번호: /\b\d{6}-[1-4]\d{6}\b/, 카드번호: /\b(?:\d{4}[- ]){3}\d{4}\b/,
    아이피: /\b\d{1,3}(?:\.\d{1,3}){3}\b(?![\d.]*\s*[a-z-]*["'])/, 경로: /[a-z]:\\|\/Users\/|\/home\//i, 비밀값: /(?:api[_-]?key|secret|token|password|bearer)\b/i,
    내부이름: /crm|4lit|08filmworks|offhand|orca/i, 주소: /(?:https?:)?\/\/(?!www\.w3\.org\/2000\/svg)[a-z0-9-]+\.[a-z]/i,
  };
  for (const [name, text] of await sources()) for (const [what, form] of Object.entries(forms)) assert.equal(text.match(form)?.[0], undefined, `${name}: ${what}`);
});
test('입력란, 바깥 링크, 저장·통신·시간 기능을 쓰지 않는다', async () => {
  const all = Object.fromEntries(await sources());
  assert.doesNotMatch(all['index.html'], /<(?:input|textarea|form|select|iframe|video|audio|img)\b|contenteditable|\son\w+=|\sstyle=|<style/i);
  assert.deepEqual([...all['index.html'].matchAll(/<a\b[^>]*href="([^"]*)"/g)].map((m) => m[1]).filter((h) => !IDS.includes(h.slice(1))), []);
  assert.doesNotMatch(all['village.js'], /localStorage|sessionStorage|indexedDB|cookie|fetch|XMLHttpRequest|WebSocket|sendBeacon|\bimport\b|\beval\b|new Function|Date|setInterval|matchMedia|innerHTML/);
  assert.doesNotMatch(all['village.css'], /prefers-color-scheme|@import|@font-face|url\(/);
});
test('전시 파일의 합이 300KB 이하이고 뿌리 폴더에 다른 전시 파일이 없다', async (t) => {
  let sum = 0;
  for (const name of SITE_FILES) sum += (await stat(path.join(SITE, name))).size;
  t.diagnostic(`${sum}바이트`);
  assert.ok(sum <= 300 * 1000, `${sum}바이트`);
  if (SITE === ROOT) assert.deepEqual((await readdir(ROOT)).filter((n) => /\.(html|css|js|svg|png|jpg|woff2?)$/.test(n)).sort(), [...SITE_FILES].sort());
});
