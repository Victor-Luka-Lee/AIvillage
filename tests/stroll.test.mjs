// v1.1 화면 시험: 네 친구의 산책, 만남, 말풍선, 일시정지. 시계는 손으로 넘긴다.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { difference } from './chrome.mjs';
import { CLOCK, film, stroll, tick } from './clock.mjs';
import { HOUSES, IDS, LIGHT, at, closed, contrastFaults, layoutFaults, look, opened, visit } from './page.mjs';
import { SITE } from './serve.mjs';

const NAMES = { record: '소이', radio: '조이', lumen: '홀리', observatory: '도일' };
const MOCK = '캐릭터 이동·대화는 가상 연출입니다';
const TOGGLE = '#stroll-toggle';
const VIEWS = [['지도', { width: 1280, height: 800 }], ['카드', { width: 390, height: 844 }]];
const walk = (options, fn) => visit({ before: CLOCK, ...options }, fn);
const words = (page, selector) => page.eval((s) => document.querySelector(s).innerText.trim(), selector);
const waiting = (page) => page.eval('window.__tick(0)'); // 다음 그림을 기다리는 함수의 수. 0이면 산책이 정말 쉰다
const day = (page) => page.click('[data-set-time="day"]');
const moved = (a, b) => HOUSES.filter((id) => Math.hypot(a.people[id].x - b.people[id].x, a.people[id].y - b.people[id].y) > 2);
// 산책 말고 바뀐 것이 있는지 지켜본다
const watchOthers = (page) => page.eval(() => { window.__others = []; new MutationObserver((l) => window.__others.push(...l.filter((m) => !m.target.parentElement?.closest('.stroll') && !m.target.closest?.('.stroll')).map((m) => `${m.target.nodeName}.${m.target.className?.baseVal ?? m.target.className} ${m.attributeName ?? m.type}`))).observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); });

describe('산책', LIGHT, () => {
  for (const [view, screen] of VIEWS) {
    test(`${view}: 처음은 밤이고 네 친구가 이름표를 달고 광장에 서 있다`, () => walk(screen, async (page) => {
      const { people, bubbles } = await stroll(page);
      assert.deepEqual(Object.fromEntries(Object.entries(people).map(([id, p]) => [id, p.name])), NAMES);
      assert.deepEqual(bubbles, []);
      const plaza = await page.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(), b = document.querySelector('.stroll').getBoundingClientRect(); return { left: r.left - b.left, right: r.right - b.left, bottom: r.bottom - b.top }; }, view === '지도' ? at('plaza', '.art') : '.stroll');
      for (const p of Object.values(people)) assert.ok(p.x > plaza.left && p.x < plaza.right && p.y < plaza.bottom && p.height > 30, JSON.stringify(p));
    }));
    test(`${view}: 캐릭터마다 색을 빼도 윤곽이 다르고, 실제로 그려진다`, () => walk(screen, async (page) => {
      const cut = {};
      await page.eval(() => { const s = new CSSStyleSheet(); s.replaceSync('.stage * { visibility: hidden; } .walker.test, .walker.test svg, .walker.test svg * { visibility: visible; } .walker.test { transform: translate(120px, 150px) !important; } .walker.test .turn { transform: none !important; } .walker.test .shadow, .walker.test .nick { visibility: hidden; } .walker.test svg * { fill: #000 !important; stroke: #000; } .stage, .stroll { background: #fff !important; }'); document.adoptedStyleSheets = [s]; });
      for (const id of HOUSES) {
        await page.eval((who) => { for (const el of document.querySelectorAll('.walker')) el.classList.toggle('test', el.dataset.who === who); }, id);
        cut[id] = await page.pixels('.walker.test');
      }
      const area = {};
      for (const id of HOUSES) { let n = 0; const { data, step } = cut[id]; for (let i = 0; i < data.length; i += step) if (data[i] < 128) n++; area[id] = n * step / data.length; assert.ok(area[id] > 0.15, `${id}: 그려진 넓이 ${area[id]}`); }
      HOUSES.forEach((a, i) => { for (const b of HOUSES.slice(i + 1)) { const d = difference(cut[a], cut[b]); assert.ok(d > 0.15, `${a}/${b} 윤곽 차이 ${(d * 100).toFixed(1)}%`); } });
    }));
    test(`${view}: 낮이 되면 걷고, 다리가 움직이고, 한 걸음도 튀지 않는다`, () => walk(screen, async (page) => {
      await day(page);
      const first = await stroll(page);
      let before = first, farthest = 0, turns = 0, strides = 0, passes = 0;
      const walkers = new Set(), last = {};
      for (const now of await film(page, 100, 200)) {
        for (const id of HOUSES) {
          const d = Math.hypot(now.people[id].x - before.people[id].x, now.people[id].y - before.people[id].y);
          farthest = Math.max(farthest, d);
          if (d > 2) { walkers.add(id); assert.notEqual(now.people[id].pose, before.people[id].pose, '걸으면 다리가 움직인다'); }
          // 앞뒤로 계속 같은 쪽으로 걸었으면 그 사이에는 그쪽을 본다. 도착해 돌아서는 순간은 뺀다 (그림은 오른쪽을 보게 그렸다)
          const p = now.people[id], dx = p.x - before.people[id].x, way = Math.abs(dx) > 2 ? Math.sign(dx) : 0;
          if (way && way === last[id]) { turns++; assert.equal(Math.sign(before.people[id].face), way, `${id}: 뒤로 걷는다`); }
          last[id] = way;
          if (Math.abs(p.legs[0]) > 0.05) { strides++; assert.ok(p.legs[0] * p.legs[1] < 0, `${id}: 두 다리가 서로 반대로 나간다`); }
          for (const q of Object.values(now.people)) if (p.y - q.y > 0.5) { passes++; assert.ok(p.depth > q.depth, `${id}: 앞에 있는 사람이 위에 그려진다`); }
        }
        before = now;
      }
      assert.ok(turns > 20 && strides > 20 && passes > 100, `견준 순간 ${turns}, ${strides}, ${passes}`);
      assert.ok(walkers.size >= 3, `걸은 사람 ${[...walkers]}`);
      assert.ok(farthest < 14, `0.2초에 ${farthest.toFixed(1)}px`);
    }));
    test(`${view}: 산책 멈추기는 위치와 자세와 말풍선을 그대로 두고, 다시 시작하면 거기서 이어진다`, () => walk(screen, async (page) => {
      await day(page);
      for (const until of ["window.__walk.people.some(p => p.mode === 'walk')", 'window.__walk.talk']) {
        for (let i = 0; i < 400 && !(await page.eval(until)); i++) await tick(page, 100);
        await tick(page, 300);
        assert.equal(await words(page, TOGGLE), '산책 멈추기');
        await page.click(TOGGLE);
        assert.equal(await words(page, TOGGLE), '산책 다시 시작');
        const held = await stroll(page);
        assert.equal(await tick(page, 20000), 0, '멈춘 동안 다시 그리기를 기다리지 않는다');
        assert.deepEqual(await stroll(page), held);
        await page.click(TOGGLE);
        await tick(page, 100);
        const next = await stroll(page);
        for (const id of HOUSES) assert.ok(Math.hypot(next.people[id].x - held.people[id].x, next.people[id].y - held.people[id].y) < 8, '이어진다');
        await tick(page, 25000);
        assert.ok(moved(held, await stroll(page)).length > 0, '다시 걷는다');
      }
    }));
    test(`${view}: 캐릭터는 누를 수 없고 어디에 서도 단추와 집을 막지 않는다`, () => walk(screen, async (page) => {
      const blocked = await page.eval(() => {
        const out = [];
        for (const [i, spot] of Object.values(VillageWalk.spots).entries()) {
          const p = window.__walk.people[i % 4];
          Object.assign(p, { x: spot.x, y: spot.y });
          window.__tick(50);
          for (const el of document.querySelectorAll('.walker')) {
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
            const r = el.getBoundingClientRect();
            if (document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.stroll .walker')) out.push(el.dataset.who);
          }
        }
        return out;
      });
      assert.deepEqual(blocked, []);
      await day(page);
      for (const id of [...IDS, ...IDS]) { // 저마다 다른 순간에 누른다
        await tick(page, 7000);
        await page.click(at(id, '.art')); await opened(page); await page.press('Escape'); await closed(page);
      }
    }));
  }

  test('지도와 카드는 같은 순간에 같은 자리와 같은 대사를 보인다', async () => {
    const seen = [];
    for (const [, screen] of VIEWS) await walk(screen, async (page) => {
      const moments = [];
      await day(page);
      for (const { people, bubbles, model } of await film(page, 40, 1500)) {
        // 화면 자리가 모델 자리를 한 가지 비율로 옮긴 것인지
        const [a, b] = model, scale = (people[a[0]].y - people[b[0]].y) / (a[2] - b[2]);
        if (Math.abs(a[2] - b[2]) > 30) for (const [id, x, y] of model) {
          assert.ok(Math.abs((people[id].x - people[a[0]].x) - (x - a[1]) * scale) < 3 && Math.abs((people[id].y - people[a[0]].y) - (y - a[2]) * scale) < 3, id);
        }
        moments.push({ model, said: bubbles.map((s) => [s.who, s.text]) });
      }
      seen.push(moments);
    });
    assert.deepEqual(seen[0], seen[1]);
    assert.ok(seen[0].some((m) => m.said.length), '말하는 순간도 견주었다');
  });
  test('낮·밤을 바꾸면 자리가 튀지 않고 길을 따라 모이고 흩어진다. 멈춘 채 바꾸면 다시 시작할 때 걷는다', () => walk({}, async (page) => {
    await day(page);
    await tick(page, 30000);
    await page.click(TOGGLE);
    const held = await stroll(page);
    await page.click('[data-set-time="night"]');
    await tick(page, 5000);
    assert.deepEqual((await stroll(page)).people, held.people, '멈춘 채 밤으로 바꾸어도 그대로 서 있다');
    assert.equal((await look(page)).time, 'night');
    assert.equal(await words(page, TOGGLE), '산책 다시 시작', '사용자가 고른 멈춤이 유지된다');
    await page.click(TOGGLE);
    await tick(page, 50);
    assert.deepEqual(moved(held, await stroll(page)), [], '순간 이동하지 않는다');
    await tick(page, 45000);
    const plaza = await page.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(), b = document.querySelector('.stroll').getBoundingClientRect(); return [r.left - b.left, r.right - b.left]; }, at('plaza', '.art'));
    for (const p of Object.values((await stroll(page)).people)) assert.ok(p.x > plaza[0] && p.x < plaza[1], '밤에는 광장에 모인다');
  }));
  test('상세를 열면 멈추고 닫으면 이어진다', () => walk({}, async (page) => {
    await day(page);
    await tick(page, 9000);
    await page.click(at('record', '.open'));
    await opened(page);
    const held = await stroll(page);
    await tick(page, 20000);
    assert.equal(await waiting(page), 0);
    assert.deepEqual(await stroll(page), held);
    assert.equal(await page.eval("document.querySelector('#stroll-toggle').innerText.trim()"), '산책 멈추기', '사용자가 고른 상태는 그대로다');
    await page.press('Escape');
    await closed(page);
    await tick(page, 100);
    const next = await stroll(page);
    for (const id of HOUSES) assert.ok(Math.hypot(next.people[id].x - held.people[id].x, next.people[id].y - held.people[id].y) < 8, '열린 동안의 시간을 따라잡지 않는다');
    await tick(page, 15000);
    assert.ok(moved(held, await stroll(page)).length > 0, '닫으면 이어진다');
  }));
  const hide = (page, hidden) => page.eval((h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  test('탭이 가려지면 멈추고, 한 시간 뒤 돌아와도 밀린 시간을 따라잡지 않는다', () => walk({}, async (page) => {
    await day(page);
    for (let i = 0; i < 400 && !(await page.eval("window.__walk.people.some(p => p.mode === 'walk')")); i++) await tick(page, 100);
    await tick(page, 500);
    const held = await stroll(page);
    await hide(page, true);
    await tick(page, 5000);
    assert.equal(await waiting(page), 0, '가려진 동안 그리지 않는다');
    assert.deepEqual(await stroll(page), held);
    await hide(page, false);
    await page.eval('window.__tick(3600000, 3600000)'); // 다음 그림이 한 시간 뒤에 온다
    await page.eval('window.__tick(3600000, 3600000)');
    const back = await stroll(page);
    for (const id of HOUSES) assert.ok(Math.hypot(back.people[id].x - held.people[id].x, back.people[id].y - held.people[id].y) < 10, `${id}: 폭주`);
    await tick(page, 20000);
    assert.ok(moved(held, await stroll(page)).length > 0);
  }));
  test('사용자가 멈춘 상태는 상세와 탭 전환과 낮·밤 뒤에도 유지된다', () => walk({}, async (page) => {
    await day(page);
    await tick(page, 9000);
    await page.click(TOGGLE);
    const held = await stroll(page);
    await page.click(at('lumen', '.open')); await opened(page); await page.press('Escape'); await closed(page);
    await hide(page, true); await hide(page, false);
    await page.click('[data-set-time="night"]');
    await tick(page, 20000);
    assert.equal(await words(page, TOGGLE), '산책 다시 시작');
    assert.equal(await waiting(page), 0);
    assert.deepEqual(await stroll(page), held);
  }));
  test('새로 고치면 멈춤이 풀리고 처음 자리에서 다시 시작한다', () => walk({}, async (page) => {
    const first = await stroll(page);
    await day(page);
    await tick(page, 25000);
    await page.click(TOGGLE);
    await page.reload();
    assert.deepEqual(await stroll(page), first);
    assert.equal(await words(page, TOGGLE), '산책 멈추기');
    await day(page);
    await tick(page, 25000);
    assert.ok(moved(first, await stroll(page)).length > 0);
  }));
  test('산책 공간이 화면 밖으로 스크롤되면 멈추고, 돌아오면 이어진다', () => walk({ width: 390, height: 700 }, async (page) => {
    await day(page);
    await tick(page, 9000);
    await page.eval('scrollTo(0, document.documentElement.scrollHeight)');
    await page.until('window.__tick(0) === 0', '안 보이면 멈춤');
    const held = await stroll(page);
    await tick(page, 15000);
    assert.deepEqual((await stroll(page)).people, held.people);
    await page.eval('scrollTo(0, 0)');
    await page.until('window.__tick(0) > 0', '보이면 다시');
    await tick(page, 15000);
    assert.ok(moved(held, await stroll(page)).length > 0);
  }));
  test('폭을 바꿔 지도와 카드를 오가도 같은 순간이 이어진다', () => walk({}, async (page) => {
    await day(page);
    await tick(page, 12000);
    const before = await page.eval('JSON.stringify(window.__walk)');
    await page.resize(390, 844);
    await page.settle(); await page.settle();
    const { people } = await stroll(page);
    for (const p of Object.values(people)) assert.ok(p.x > 0 && p.x < 390 && p.y > 0, JSON.stringify(p));
    assert.equal(await page.eval('JSON.stringify(window.__walk)'), before);
    assert.ok(await waiting(page) > 0);
  }));
  test('말하는 중에 멈추고 폭을 바꿔도 캐릭터와 말풍선이 새 자리로 옮겨 가고, 돌아오면 그대로다', () => walk({}, async (page) => {
    await day(page);
    for (let i = 0; i < 400 && !(await page.eval('window.__walk.talk')); i++) await tick(page, 100);
    await tick(page, 300);
    await page.click(TOGGLE);
    const held = await stroll(page), model = await page.eval('window.__walk.people.map((p) => [p.id, p.x, p.y])');
    assert.equal(held.bubbles.length, 1);
    for (const [width, height] of [[390, 844], [800, 900], [667, 375]]) {
      await page.resize(width, height);
      await page.settle(); await page.settle();
      const { people } = await stroll(page), [a, b] = [model[0], model.find((m) => Math.abs(m[1] - model[0][1]) > 30)];
      const scale = (people[a[0]].x - people[b[0]].x) / (a[1] - b[1]);
      assert.ok(scale > 0.2 && scale < 0.7, `${width}px: 비율 ${scale}`);
      for (const [id, x, y] of model) assert.ok(Math.hypot(people[id].x - people[a[0]].x - (x - a[1]) * scale, people[id].y - people[a[0]].y - (y - a[2]) * scale) < 3 && people[id].y > 0, `${width}px: ${id}이(가) 옛 자리에 남음`);
      const { faults, checked } = await page.eval(bubbleFaults, true);
      assert.deepEqual([faults, checked], [[], 1], `${width}px`);
    }
    await page.resize(1280, 800);
    await page.settle(); await page.settle();
    assert.deepEqual(await stroll(page), held);
  }));
  test('좁은 화면의 산책 공간에도 집 네 곳이 보이고, 그 집의 불을 끄면 함께 꺼진다', async () => {
    for (const [width, height] of [[390, 844], [844, 390], [800, 900]]) await walk({ width, height }, async (page) => {
      const crop = async (id) => { // 산책 공간에서 그 집이 있는 네모. 캐릭터는 빼고 본다
        const box = await page.eval((who) => { const r = document.querySelector(`.strip .${who}`).getBoundingClientRect(), b = document.querySelector('.stroll').getBoundingClientRect(); return [r.left - b.left, r.top - b.top, r.right - b.left, r.bottom - b.top, b.width, b.height]; }, id);
        const shot = await page.pixels('.stroll'), k = shot.width / box[4], [l, t, r, b] = [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(box[4], box[2]), Math.min(box[5], box[3])].map((v) => Math.round(v * k)), out = [];
        for (let y = t; y < b; y++) for (let x = l; x < r; x++) out.push(...shot.data.subarray((y * shot.width + x) * shot.step, (y * shot.width + x) * shot.step + 3));
        return { data: out, step: 3, width: Math.max(0, r - l), height: Math.max(0, b - t) };
      };
      await page.eval(() => { const s = new CSSStyleSheet(); s.replaceSync('.walker, .bubble { visibility: hidden; } .strip .gone { visibility: hidden; }'); document.adoptedStyleSheets = [s]; });
      for (const id of HOUSES) {
        await page.eval('scrollTo(0, 0)');
        const on = await crop(id);
        assert.ok(on.width > 40 && on.height > 30, `${width}px ${id}: 산책 공간에 ${on.width}×${on.height}px만 보임`);
        await page.click(at(id, '.light'));
        await page.eval('scrollTo(0, 0)');
        await page.settle();
        const off = await crop(id);
        assert.ok(difference(on, off) > 0.01, `${width}px ${id}: 불을 꺼도 그대로다 ${difference(on, off)}`);
        await page.eval((who) => document.querySelector(`.strip .${who}`).classList.add('gone'), id);
        assert.ok(difference(on, await crop(id)) > 0.2, `${width}px ${id}: 집이 그려지지 않음`);
      }
    });
  });
  test('상세를 열어도 같은 id가 둘 생기지 않는다', () => walk({}, async (page) => {
    for (const id of IDS) {
      await page.click(at(id, '.open')); await opened(page);
      assert.deepEqual(await page.eval(() => { const ids = [...document.querySelectorAll('[id]')].map((el) => el.id); return ids.filter((x, i) => ids.indexOf(x) !== i); }), []);
      await page.press('Escape'); await closed(page);
    }
  }));
  test('광장에 마우스를 올리면 겹쳐 그린 등불도 다른 집처럼 5px 떠오른다', () => walk({}, async (page) => {
    const column = async () => { // 등불 머리의 가운데를 위아래로 지르는 한 줄
      const shot = await page.pixels(at('plaza', '.art')), k = shot.width / 440, x = Math.round(212 * k), out = [];
      for (let y = Math.round(60 * k); y < Math.round(150 * k); y++) out.push(shot.data[(y * shot.width + x) * shot.step]);
      return out;
    };
    const apart = (a, b, by) => a.slice(by).reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / (a.length - by);
    const rest = await column();
    const [x, y] = await page.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, at('plaza', '.pin'));
    await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await page.settle();
    const lifted = await column();
    assert.ok(apart(rest, lifted, 5) < apart(rest, lifted, 0) * 0.8, `5px 옮겨 견준 차이 ${apart(rest, lifted, 5)}, 그대로 견준 차이 ${apart(rest, lifted, 0)}`);
  }));
  test('광장 뒤로 걸으면 등불 기둥 뒤로, 앞으로 걸으면 이젤 앞으로 지나간다', () => walk({}, async (page) => {
    await page.eval("document.querySelector('[data-set-time=\"day\"]').click()");
    await page.settle();
    // 등불 기둥(광장 그림 220,160. 뒤에 선 사람의 몸통 높이)과 앞 이젤의 그림(220,262)이 있는 곳의 색을 본다
    const color = async () => {
      const [w, h, points] = await page.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(), k = r.width / 440, b = document.querySelector('.stage').getBoundingClientRect(); return [b.width, b.height, [[220, 160], [220, 262]].map(([x, y]) => [r.x - b.x + x * k, r.y - b.y + y * k])]; }, at('plaza', '.art'));
      const shot = await page.pixels('.stage');
      return points.map(([x, y]) => { const i = (Math.round(y * shot.height / h) * shot.width + Math.round(x * shot.width / w)) * shot.step; return [...shot.data.subarray(i, i + 3)].join(); });
    };
    const put = (x, y) => page.eval((a, b) => { window.__walk.people.forEach((p, i) => Object.assign(p, i ? { x: 200 + i * 40, y: 700 } : { x: a, y: b })); window.__tick(50); }, x, y);
    await put(400, 700);
    const [post, easel] = await color();
    await put(800, 430);
    assert.equal((await color())[0], post, '기둥은 뒤에 있는 사람에게 가려지지 않는다');
    await put(800, 576);
    assert.notEqual((await color())[1], easel, '앞에 선 사람은 이젤에 가려지지 않는다');
  }));
  test('광장 불빛을 끄면 등불을 겹쳐 그린 곳도 함께 꺼진다', () => walk({}, async (page) => {
    const lamp = async () => { const shot = await page.pixels(at('plaza', '.art')), k = shot.width / 440, i = (Math.round(130 * k) * shot.width + Math.round(212 * k)) * shot.step; return [...shot.data.subarray(i, i + 3)]; };
    const on = await lamp();
    await page.click(at('plaza', '.light'));
    await page.settle();
    const off = await lamp();
    assert.ok(on[0] - off[0] > 60, `켜짐 ${on}, 꺼짐 ${off}`);
  }));
  test('일 분 동안 돌아다녀도 산책 말고는 아무것도 바뀌지 않고 포커스도 그대로다', () => walk({}, async (page) => {
    await day(page);
    await page.click(at('radio', '.light'));
    await page.settle();
    const before = await look(page);
    for (const s of [TOGGLE, at('lumen', '.open')]) {
      await page.eval((q) => document.querySelector(q).focus(), s);
      await watchOthers(page);
      await tick(page, 60000);
      assert.ok(await page.eval((q) => document.activeElement === document.querySelector(q), s), '포커스가 옮겨 가지 않는다');
      assert.deepEqual(await page.eval('window.__others'), []);
      assert.deepEqual(await look(page), before, '낮·밤과 불빛은 저절로 바뀌지 않는다');
    }
  }));
  test('좁은 화면의 첫 화면에 첫 카드가 보인다', async () => {
    for (const [width, height, least] of [[390, 844, 120], [375, 667, 60], [320, 640, 40], [320, 568, 24], // 아래는 눕힌 휴대전화와 200% 확대처럼 낮은 화면
      [667, 375, 60], [844, 390, 60], [640, 400, 60], [400, 450, 60]]) {
      await walk({ width, height }, async (page) => {
        const [card, space] = await page.eval(() => ['.place', '.stroll'].map((s) => { const { left, top, right, bottom } = document.querySelector(s).getBoundingClientRect(); return { left, top, right, bottom }; }));
        assert.ok(height - card.top >= least, `${width}×${height}: 첫 카드가 ${(height - card.top).toFixed()}px 보임`);
        if (height > 512) assert.ok(space.bottom <= card.top, '산책 공간은 카드 위에 있다');
        else assert.ok(space.right <= card.left && space.top === card.top && space.right - space.left > 150, '낮은 화면에서는 산책 공간과 첫 카드가 나란하다');
      });
    }
  });
});

describe('멈춤 단추와 안내', LIGHT, () => {
  test('단추는 44px 이상이고 Enter와 Space로 듣고, 가상 연출 안내가 가까이 있다', async () => {
    for (const [, screen] of VIEWS) await walk(screen, async (page) => {
      const r = await page.eval((note) => {
        const b = document.querySelector('#stroll-toggle').getBoundingClientRect();
        const el = [...document.querySelectorAll('p')].find((p) => p.innerText.trim() === note), n = el?.getBoundingClientRect();
        return { width: b.width, height: b.height, far: n && Math.max(n.top - b.bottom, b.top - n.bottom, n.left - b.right, b.left - n.right), bottom: Math.max(b.bottom, n?.bottom ?? 9999) };
      }, MOCK);
      assert.ok(r.width >= 44 && r.height >= 44, JSON.stringify(r));
      assert.ok(r.far !== undefined && r.far <= 24, `안내가 단추에서 ${r.far}px 떨어짐`);
      assert.ok(r.bottom < screen.height, '스크롤 없이 보인다');
      await page.eval((s) => document.querySelector(s).focus(), TOGGLE);
      await page.press('Space');
      assert.equal(await words(page, TOGGLE), '산책 다시 시작');
      await page.press('Enter');
      assert.equal(await words(page, TOGGLE), '산책 멈추기');
    });
  });
});

describe('움직임 줄이기', LIGHT, () => {
  const reduce = { media: { 'prefers-reduced-motion': 'reduce' } };
  for (const [view, screen] of VIEWS) {
    test(`${view}: 자리에 선 채 대화 한 편이 고정되어 보이고 30초 동안 픽셀 하나 바뀌지 않는다`, () => walk({ ...screen, ...reduce }, async (page) => {
      const seen = [];
      for (const time of ['night', 'day']) {
        await page.click(`[data-set-time="${time}"]`);
        await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
        await page.settle();
        const before = await stroll(page), shot = (await page.screenshot()).toString('base64');
        assert.equal(before.bubbles.length, 2, '두 사람이 한마디씩');
        const talk = (await script(page)).find((x) => x.turns[0].text === before.bubbles[0].text);
        assert.deepEqual(before.bubbles.map((b) => [b.who, b.text]), talk.turns.map((s) => [s.who, s.text]), '한 편이 통째로 보인다');
        const [a, b] = before.bubbles.map((x) => before.people[x.who]);
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < a.width * 2.6, '말하는 두 사람이 가까이 서 있다');
        assert.equal(await tick(page, 30000), 0);
        assert.deepEqual(await stroll(page), before);
        assert.equal((await page.screenshot()).toString('base64'), shot);
        seen.push(JSON.stringify(before));
      }
      assert.notEqual(seen[0], seen[1], '낮과 밤의 자리가 다르다');
    }));
  }
  test('단추 대신 멈춰 있는 이유를 글로 보이고, 보는 중에 설정이 바뀌면 따른다', () => walk({}, async (page) => {
    const shown = () => page.eval(() => ['#stroll-toggle', '#stroll-still'].map((s) => document.querySelector(s).checkVisibility()));
    assert.deepEqual(await shown(), [true, false]);
    await day(page);
    await tick(page, 14000);
    await page.eval((s) => document.querySelector(s).focus(), TOGGLE);
    await page.media({ 'prefers-reduced-motion': 'reduce' });
    await page.until("!document.querySelector('#stroll-toggle').checkVisibility()");
    assert.deepEqual(await shown(), [false, true]);
    assert.match(await words(page, '#stroll-still'), /움직임 줄이기/);
    assert.ok(await page.eval("document.activeElement !== document.body"), '사라진 단추의 포커스를 잃지 않는다');
    await page.settle();
    const still = await stroll(page);
    assert.equal(still.bubbles.length, 2);
    assert.equal(await tick(page, 20000), 0);
    assert.deepEqual(await stroll(page), still);
    await page.media({ 'prefers-reduced-motion': 'no-preference' });
    await page.until('window.__tick(0) > 0', '다시 걷기 시작');
    assert.deepEqual(await shown(), [true, false]);
    assert.ok(await page.eval((s) => document.activeElement === document.querySelector(s), TOGGLE), '이유 글에 있던 포커스를 단추로 돌려준다');
    await tick(page, 50);
    assert.deepEqual(moved(still, await stroll(page)), [], '서 있던 자리에서 걷기 시작한다');
    await tick(page, 40000);
    assert.ok(moved(still, await stroll(page)).length > 0);
  }));
  test('사용자가 멈춰 둔 산책은 움직임 줄이기를 켰다 꺼도 멈춰 있다', () => walk({}, async (page) => {
    await page.click(TOGGLE);
    await page.media({ 'prefers-reduced-motion': 'reduce' });
    await page.until("!document.querySelector('#stroll-toggle').checkVisibility()");
    await page.media({ 'prefers-reduced-motion': 'no-preference' });
    await page.until("document.querySelector('#stroll-toggle').checkVisibility()");
    assert.equal(await tick(page, 5000), 0);
    assert.equal(await words(page, TOGGLE), '산책 다시 시작');
  }));
});

// ───────── 대사와 말풍선 ─────────
// 페이지의 글에서 읽은 대사: 전시에서 유일한 원본
const script = (page) => page.eval(() => [...document.querySelectorAll('#script [data-talk]')].map((el) => ({ id: el.dataset.talk, turns: [...el.querySelectorAll('[data-who]')].map((p) => ({ who: p.dataset.who, name: p.querySelector('b').textContent.trim(), text: p.querySelector('span').textContent.trim(), seen: p.checkVisibility() })) })));
describe('대사', LIGHT, () => {
  test('쌍마다 두 편 이상이고, 두 사람이 번갈아 한 번에 한두 문장씩 말하며, 같은 대사가 없다', () => walk({}, async (page) => {
    const talks = await script(page), pairs = {};
    for (const { id, turns } of talks) {
      const who = [...new Set(turns.map((s) => s.who))].sort();
      assert.equal(who.length, 2, id);
      (pairs[who.join('+')] ??= []).push(id);
      turns.forEach((s, i) => {
        assert.equal(s.name, NAMES[s.who]);
        assert.ok(s.seen);
        if (i) assert.notEqual(s.who, turns[i - 1].who, `${id}: 번갈아 말한다`);
        const sentences = s.text.split(/(?<=[.!?])\s+/).filter(Boolean);
        assert.ok(sentences.length <= 2 && /[.!?]$/.test(s.text) && s.text.length >= 6 && s.text.length <= 44, `${id}: "${s.text}"`);
      });
    }
    assert.equal(Object.keys(pairs).length, 6);
    for (const [pair, ids] of Object.entries(pairs)) assert.ok(ids.length >= 2, pair);
    const all = talks.flatMap((x) => x.turns.map((s) => s.text));
    assert.equal(new Set(all).size, all.length);
    // 말투: 네 사람의 끝맺음이 서로 다르다
    const ends = HOUSES.map((id) => new Set(talks.flatMap((x) => x.turns).filter((s) => s.who === id).flatMap((s) => s.text.match(/[가-힣]{2}(?=[.!?])/g))));
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) assert.deepEqual([...ends[i]].filter((e) => ends[j].has(e)), [], '끝맺음이 겹치지 않는다');
  }));
  test('말풍선은 글로 쓰인 대사를 순서대로 그대로 보이고, 대사마다 읽을 시간이 있다', () => walk({}, async (page) => {
    const talks = await script(page);
    await day(page);
    const shown = [], moments = await page.eval(() => Array.from({ length: 2400 }, () => { window.__tick(100); const b = [...document.querySelectorAll('.bubble')].filter((x) => x.checkVisibility()); return [b.map((x) => [x.dataset.who, x.querySelector('.said').textContent]), window.__walk.talk && window.__walk.talk.id]; }));
    for (const [bubble, talk] of moments) {
      assert.ok(bubble.length <= 1, '한 번에 한 사람만 말한다');
      assert.equal(bubble.length === 1, talk !== null);
      if (!bubble.length) continue;
      const last = shown.at(-1);
      if (last?.talk === talk && last.text === bubble[0][1]) last.ms += 100; else shown.push({ talk, who: bubble[0][0], text: bubble[0][1], ms: 100 });
    }
    const said = Object.groupBy(shown, (s) => s.talk);
    assert.ok(Object.keys(said).length >= 5, `대화 ${Object.keys(said).length}편`);
    for (const [id, turns] of Object.entries(said).slice(0, -1)) assert.deepEqual(turns.map((s) => [s.who, s.text]), talks.find((x) => x.id === id).turns.map((s) => [s.who, s.text]));
    for (const s of shown.slice(0, -1)) assert.ok(s.ms >= 3000 && s.ms >= s.text.length * 110 && s.ms <= 9000, `"${s.text}" ${s.ms}ms`);
  }));
  test('대사는 원본 글 하나에서만 온다: 글을 바꾸면 말풍선이 따라 바뀌고, 꺾쇠도 글자 그대로 보인다', () => walk({ before: `${CLOCK}; document.addEventListener('DOMContentLoaded', () => { for (const s of document.querySelectorAll('#script [data-who] span')) s.textContent = '<b>바꾼 말</b>.'; });` }, async (page) => {
    await tick(page, 9000);
    const { bubbles } = await stroll(page);
    assert.deepEqual(bubbles.map((b) => b.text), ['<b>바꾼 말</b>.']);
  }));
  test('화면 낭독기에는 캐릭터와 말풍선이 없고, 대사는 보통 글로 한 번씩만 있다', () => walk({}, async (page) => {
    await tick(page, 9000);
    const [bubble] = (await stroll(page)).bubbles;
    assert.ok(bubble, '말풍선이 떠 있다');
    const { nodes } = await page.cdp('Accessibility.getFullAXTree');
    const texts = nodes.filter((n) => !n.ignored && n.role?.value === 'StaticText').map((n) => n.name.value.trim());
    for (const { turns } of await script(page)) for (const s of turns) assert.equal(texts.filter((x) => x === s.text).length, 1, s.text);
    assert.equal(await page.eval("document.querySelectorAll('[aria-live]:not([aria-live=off]), [role=log], [role=alert], [role=marquee], [role=timer]').length"), 0);
    assert.equal(nodes.filter((n) => n.role?.value === 'status' && !n.ignored).length, 1, '알림은 낮·밤과 불빛 하나뿐이다');
    assert.ok(await page.eval("!document.querySelector('.stroll').closest('[role=status]') && document.querySelector('.stroll').getAttribute('aria-hidden') === 'true' && !document.querySelector('.stroll').querySelector('a, button, [tabindex]')"));
  }));
  test('JS가 꺼져 있어도 대사를 모두 읽을 수 있고, 움직이지 않는 산책 공간과 단추는 없다', async () => {
    for (const width of [390, 1280]) await visit({ width, js: false, audit: false }, async (page) => {
      const talks = await script(page);
      assert.ok(talks.length >= 12 && talks.every((x) => x.turns.every((s) => s.seen)));
      assert.deepEqual(await page.eval(() => ['.stroll', '#stroll-toggle', '#stroll-still'].map((s) => document.querySelector(s).checkVisibility())), [false, false, false]);
      assert.deepEqual(await page.eval(layoutFaults), []);
    });
  });
});

// ───────── 말풍선 자리: 모든 자리 × 모든 대사 ─────────
// 이웃한 두 자리의 모든 짝에서 양쪽이 모든 대사를 말하게 하고, 나머지 둘은 자리를 바꿔 가며 세운다.
function bubbleFaults(still) {
  const faults = [], walk = window.__walk, stage = document.querySelector('.stroll').getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const lines = [...document.querySelectorAll('#script [data-talk]')].flatMap((el) => [...el.querySelectorAll('[data-who]')].map((p, turn) => ({ talk: el.dataset.talk, turn, who: p.dataset.who, text: p.querySelector('span').textContent.trim() })));
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
  const hit = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5;
  // 캐릭터보다 위에 있는 것들. 말풍선이 떠도 이 자리는 비어 있어야 한다
  const fixed = [...document.querySelectorAll('.pin, .light, .top button, .top p, h1')].filter((el) => el.checkVisibility()).map((el) => [el.id || el.className || el.textContent.trim(), box(el)]);
  const spots = Object.entries(VillageWalk.spots), names = spots.map(([id]) => id);
  const pairs = spots.flatMap(([a, p]) => p.near.map((b) => [a, b]));
  let checked = 0, covered = 0;
  const look = (where) => {
    for (const bubble of document.querySelectorAll('.bubble')) {
      if (!bubble.checkVisibility()) continue;
      checked++;
      const b = box(bubble), who = bubble.dataset.who;
      if (b.l < -0.5 || b.r > vw + 0.5 || b.t < stage.top - 0.5 || b.b > stage.bottom + 0.5) faults.push(`밖으로 나감 ${where}`);
      if (bubble.scrollWidth > bubble.clientWidth + 1 || b.r - b.l < 40) faults.push(`글이 넘침 ${where}`);
      for (const [name, f] of fixed) if (hit(b, f)) faults.push(`${name}을(를) 가림 ${where}`);
      for (const w of document.querySelectorAll('.walker')) {
        const nick = box(w.querySelector('.nick'));
        if (w.dataset.who === who) {
          if (hit(b, nick)) faults.push(`말하는 사람의 이름표를 가림 ${where}`);
          const tail = box(bubble.querySelector('.tail')), x = (nick.l + nick.r) / 2;
          if (Math.abs((tail.l + tail.r) / 2 - x) > 14 || tail.b > nick.t + 1 || nick.t - tail.b > 14) faults.push(`꼬리가 말하는 사람에게 닿지 않음 ${where}`);
        } else if (hit(b, nick)) covered++;
      }
    }
  };
  if (still) { look('고정'); return { faults, checked, covered }; }
  pairs.forEach(([mine, other], n) => {
    const rest = names.filter((id) => id !== mine && id !== other);
    lines.forEach((line, i) => {
      const talk = walk.talks.find((t) => t.id === line.talk), partner = talk.pair.find((id) => id !== line.who);
      const others = walk.people.filter((p) => p.id !== line.who && p.id !== partner);
      const put = (p, id, mode) => Object.assign(p, { spot: id, x: VillageWalk.spots[id].x, y: VillageWalk.spots[id].y, mode, route: [], lane: 0, wait: 1e9 });
      put(walk.people.find((p) => p.id === line.who), mine, 'talk');
      put(walk.people.find((p) => p.id === partner), other, 'talk');
      others.forEach((p, k) => put(p, rest[(i + n + k * 5) % rest.length], 'rest'));
      walk.talk = { id: line.talk, pair: talk.pair, turn: line.turn, who: line.who, left: 1e9, turns: talk.turns };
      window.__tick(20, 20);
      const shown = [...document.querySelectorAll('.bubble')].filter((b) => b.checkVisibility());
      if (shown.length !== 1 || shown[0].querySelector('.said').textContent !== line.text) faults.push(`다른 말 ${line.talk}:${line.turn}`);
      look(`${mine}←${other} ${line.talk}:${line.turn}`);
    });
  });
  return { faults: faults.slice(0, 12), count: faults.length, checked, covered };
}
const PLACES_TO_LOOK = [[320, 640], [390, 844], [667, 375], [844, 390], [800, 900], [899, 700], [900, 700], [1280, 800], [1920, 1080]].map(([width, height]) => ({ name: height < 400 ? `${width}×${height}px` : `${width}px`, width, height }))
  .concat([[320, 700], [390, 844], [800, 900], [1280, 800], [1920, 1080]].map(([w, h]) => ({ name: `${w}px를 200% 확대`, width: w / 2, height: h / 2, scale: 2 })));
describe('말풍선 자리', LIGHT, () => {
  for (const { name, ...screen } of PLACES_TO_LOOK) {
    test(`모든 자리와 모든 대사에서 화면 안에 있고 아무것도 가리지 않는다: ${name}`, async (t) => {
      await walk(screen, async (page) => {
        assert.deepEqual(await page.eval(layoutFaults), []);
        await page.eval("document.querySelector('.stroll').scrollIntoView({ block: 'center', behavior: 'instant' })"); // 안 보이면 산책이 쉰다
        await page.until('window.__tick(0) > 0');
        const { checked, covered, ...r } = await page.eval(bubbleFaults, false);
        assert.deepEqual(r, { faults: [], count: 0 });
        assert.ok(checked > 700, `본 말풍선 ${checked}개`);
        assert.ok(covered / checked < 0.1, `다른 사람의 이름표를 ${covered}/${checked}번 가림`);
        t.diagnostic(`말풍선 ${checked}개, 다른 사람의 이름표에 걸친 것 ${covered}개`);
      });
      await walk({ ...screen, media: { 'prefers-reduced-motion': 'reduce' } }, async (page) => {
        for (const time of ['night', 'day']) {
          await page.click(`[data-set-time="${time}"]`);
          await page.settle();
          assert.deepEqual(await page.eval(layoutFaults), []);
          assert.deepEqual(await page.eval(bubbleFaults, true), { faults: [], checked: 2, covered: 0 }, `움직임 줄이기 ${time}`);
          assert.ok(await page.eval(() => { const [a, b] = [...document.querySelectorAll('.bubble')].map((x) => x.getBoundingClientRect()); return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top; }), '두 말풍선이 겹치지 않는다');
        }
      });
    });
  }
});

describe('대비 (산책)', LIGHT, () => { for (const time of ['night', 'day']) {
  test(`이름표, 말풍선, 산책 단추, 안내, 대사의 글자가 뚜렷하다 (${time === 'night' ? '밤' : '낮'})`, async () => {
    for (const media of [{}, { 'prefers-reduced-motion': 'reduce' }]) for (const width of [390, 1280]) await walk({ width, media }, async (page) => {
      await page.click(`[data-set-time="${time}"]`);
      if (!Object.keys(media).length) for (let i = 0; i < 300 && !(await stroll(page)).bubbles.length; i++) await tick(page, 100);
      await page.settle();
      const missing = await page.eval(() => ['.bubble .said', '.nick', '#stroll-note', '#script span'].filter((s) => !document.querySelector(s)?.checkVisibility()));
      assert.deepEqual(missing, []);
      assert.deepEqual((await page.eval(contrastFaults)).faults, []);
      if (!Object.keys(media).length) { await page.click(TOGGLE); assert.deepEqual((await page.eval(contrastFaults)).faults, [], '멈춘 뒤의 단추'); }
    });
  });
} });

// ───────── 지킬 것 ─────────
test('산책 스크립트도 저장·통신·시각·마크업 넣기를 쓰지 않고, 대사를 따로 갖고 있지 않다', async () => {
  for (const name of ['walk.js', 'stroll.js']) {
    const text = await readFile(path.join(SITE, name), 'utf8');
    assert.doesNotMatch(text, /localStorage|sessionStorage|indexedDB|cookie|fetch|XMLHttpRequest|WebSocket|sendBeacon|\bimport\b|\beval\b|new Function|\bDate\b|setInterval|setTimeout|Math\.random|innerHTML|outerHTML|insertAdjacentHTML|document\.write/, name);
    assert.deepEqual([...text.matchAll(/matchMedia\(([^)]*\)?)'/g)].map((m) => m[1]).filter((q) => q !== "'(prefers-reduced-motion: reduce)"), [], '움직임 줄이기 말고는 시스템 설정을 보지 않는다');
  }
  assert.doesNotMatch(await readFile(path.join(SITE, 'walk.js'), 'utf8'), /document|window|requestAnimationFrame|performance/, '모델은 화면을 모른다');
});
test('새 글에 실제 상태, 일정, 회사, 성별로 읽힐 말이 없다', () => walk({}, async (page) => {
  const text = await page.eval("document.querySelector('#script').textContent + document.querySelector('.controls').textContent");
  assert.deepEqual(text.match(/방송|접속|온라인|오늘|내일|어제|이번 주|다음 주|\d+시|회의|마감|회사|고객|직원|팀장|업무|출근|퇴근|그녀|언니|오빠|누나|아저씨|아가씨|소년|소녀|https?|@/g) ?? [], []);
}));
test('실제 시계로도 스스로 걷고, CPU를 4배 늦춰도 조작에 반응하며 프레임이 이어진다', async (t) => {
  for (const [view, screen] of VIEWS) await visit({ ...screen, before: "window.__events = []; new PerformanceObserver(l => window.__events.push(...l.getEntries().filter(e => e.interactionId).map(e => e.duration))).observe({type:'event', durationThreshold:16, buffered:true})" }, async (page) => {
    await page.cdp('Emulation.setCPUThrottlingRate', { rate: 4 });
    await day(page);
    await page.until("(window.__from ??= document.querySelector('.stroll').innerHTML.length && [...document.querySelectorAll('.walker')].map(e => e.style.transform).join()) !== [...document.querySelectorAll('.walker')].map(e => e.style.transform).join()", '스스로 걷기 시작');
    const gaps = await page.eval(() => new Promise((done) => { const out = []; let last; const f = (t) => { if (last) out.push(t - last); last = t; out.length < 90 ? requestAnimationFrame(f) : done(out); }; requestAnimationFrame(f); }));
    gaps.sort((a, b) => a - b);
    const middle = gaps[45], slow = gaps[85];
    t.diagnostic(`${view}: 프레임 가운데 값 ${middle.toFixed(1)}ms, 느린 5% ${slow.toFixed(1)}ms`);
    assert.ok(middle <= 34 && slow <= 100, `${view}: ${middle}, ${slow}`);
    const times = [];
    for (let i = 0; i < 4; i++) { await page.eval('window.__events.length = 0'); await page.click(TOGGLE); await sleep(260); times.push(Math.max(0, ...await page.eval('window.__events'))); }
    times.sort((a, b) => a - b);
    t.diagnostic(`${view}: 멈추기·다시 시작 반응 ${times.join(', ')}ms`);
    assert.ok(times[2] <= 200, `반응 ${times}`);
  });
});
