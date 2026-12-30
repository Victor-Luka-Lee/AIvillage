// 산책 모델 시험. 화면 없이 Node에서만 돈다. 기대값은 설계와 지도 그림에서 옮긴 것이고 모델에서 읽어 오지 않는다.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { SITE } from './serve.mjs';

const VillageWalk = createRequire(import.meta.url)(path.join(SITE, 'walk.js'));
const WHO = ['record', 'radio', 'lumen', 'observatory'];
const PAIRS = WHO.flatMap((a, i) => WHO.slice(i + 1).map((b) => [a, b]));
const TALKS = PAIRS.flatMap(([a, b]) => [1, 2].map((n) => ({ id: `${a}-${b}-${n}`, pair: [a, b], turns: (n === 1 ? [a, b, a, b] : [b, a, b]).map((who) => ({ who, ms: 4000 })) })));
const SEEDS = Array.from({ length: 24 }, (_, i) => i * 7919 + 1);
const make = (options = {}) => VillageWalk.create({ seed: 1, time: 'day', talks: TALKS, ...options });
const copy = (walk) => structuredClone({ people: walk.people, talk: walk.talk });
const gap = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const still = (p) => p.mode === 'rest' || p.mode === 'talk';

// 지도 그림에서 길을 읽는다: 길 곡선 넷과, 길보다 조금 안쪽을 도는 광장 가장자리 타원.
const html = await readFile(path.join(SITE, 'index.html'), 'utf8');
const drawn = html.match(/stroke-width="42" d="(M800 520C[^"]+)"/)[1].split('M').filter(Boolean).map((d) => d.match(/[\d.]+/g).map(Number));
const onRoads = [];
for (const [x0, y0, x1, y1, x2, y2, x3, y3] of drawn) for (let t = 0; t <= 1; t += 0.004) {
  const u = 1 - t, mix = (a, b, c, d) => u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * d;
  onRoads.push([mix(x0, x1, x2, x3), mix(y0, y1, y2, y3)]);
}
// 광장 바닥은 중심 (800, 502), 반지름 154×77이다. 그 둘레에 놓인 돌길의 폭은 바닥 가장자리에서 안쪽으로 20쯤이다.
const onPlaza = ({ x, y }) => { const r = Math.hypot((x - 800) / 154, (y - 502) / 77); return r <= 1.06 && r >= 0.86; };
// 길에서 떨어진 거리. 길의 점들을 20칸 격자에 나눠 담아 두고 둘레 아홉 칸만 본다. 그 안에 없으면 20 넘게 떨어진 것이다.
const cells = new Map();
const cell = (x, y) => Math.floor(x / 20) * 1000 + Math.floor(y / 20);
for (const at of onRoads) for (const dx of [-20, 0, 20]) for (const dy of [-20, 0, 20]) { const key = cell(at[0] + dx, at[1] + dy); cells.has(key) ? cells.get(key).push(at) : cells.set(key, [at]); }
const offRoad = (p) => {
  if (onPlaza(p)) return 0;
  let best = 20;
  for (const [x, y] of cells.get(cell(p.x, p.y)) ?? []) best = Math.min(best, Math.hypot(p.x - x, p.y - y));
  return best;
};
const inPlaza = (p) => Math.hypot((p.x - 800) / 154, (p.y - 502) / 77) <= 1.06;

// 가상 시간을 흘리며 매 걸음을 본다. 걸음 폭은 씨앗에서 만들어 8~100ms로 들쭉날쭉하게 한다.
function run(walk, seconds, watch = () => {}, seed = 1) {
  let clock = 0, r = seed;
  while (clock < seconds * 1000) {
    r = (r * 48271) % 2147483647;
    const ms = 8 + (r % 93);
    walk.step(ms);
    clock += ms;
    watch(walk, clock, ms);
  }
}
// 대화가 시작되고 끝난 때를 모은다.
function talkLog(walk) {
  const log = [];
  let last = null;
  return { log, watch: (w, clock) => {
    if (w.talk && w.talk.id !== last?.id) log.push(last = { id: w.talk.id, pair: [...w.talk.pair].sort().join('+'), start: clock, turns: [] });
    if (w.talk && last.turns.at(-1) !== `${w.talk.turn}:${w.talk.who}`) last.turns.push(`${w.talk.turn}:${w.talk.who}`);
    if (!w.talk && last) { last.end = clock; last = null; }
  } };
}

describe('오래 돌려도 지켜지는 것 (씨앗 24개 × 가상 40분, 낮·밤을 섞어)', { concurrency: 1 }, () => {
  for (const [name, timeAt] of [['낮', () => 'day'], ['밤', () => 'night'], ['37초마다 바꿈', (ms) => (Math.floor(ms / 37000) % 2 ? 'night' : 'day')]]) {
    test(name, (t) => {
      let talks = 0;
      for (const seed of SEEDS) {
        const walk = make({ seed, time: timeAt(0) });
        let before = copy(walk).people;
        const { log, watch } = talkLog(walk);
        const since = Object.fromEntries(WHO.map((id) => [id, 0])); // 마지막으로 걷거나 말한 때
        const left = { ...since }; // 가는 곳으로 떠난 때
        let time = timeAt(0), quiet = 0;
        run(walk, 2400, (w, clock, ms) => {
          if (timeAt(clock) !== time) { walk.setTime(time = timeAt(clock)); for (const id of WHO) since[id] = clock; }
          const check = (ok, what) => { if (!ok) assert.fail(`씨앗 ${seed}, ${(clock / 1000).toFixed(1)}초: ${what()}`); }; // 글은 틀렸을 때만 만든다
          w.people.forEach((p, i) => {
            const q = before[i];
            check(still(p) && !(q.mode === 'walk' || q.mode === 'home') ? q.x === p.x && q.y === p.y : offRoad(p) <= 8, () => `${p.id}이(가) 길 밖 (${p.x}, ${p.y})`);
            check(gap(p, q) <= 0.063 * ms + 0.01, () => `${p.id}이(가) 뛰거나 순간 이동 ${gap(p, q).toFixed(1)}`);
            if (q.path !== p.path) check(q.path === 'plaza' || p.path === 'plaza', () => `광장을 거치지 않고 ${q.path} → ${p.path}`);
            if (still(p) || p.spot !== q.spot) left[p.id] = clock;
            check(clock - left[p.id] < 35000, () => `${p.id}이(가) ${p.spot}에 이르지 못하고 헤맴`);
            if (!still(p) || p.mode === 'talk') since[p.id] = clock;
            if (time === 'day') check(clock - since[p.id] < 26000, () => `${p.id}이(가) 오래 갇힘`);
          });
          const standing = w.people.filter(still);
          standing.forEach((p, i) => { for (const q of standing.slice(i + 1)) check(Math.abs(p.x - q.x) >= 40 || Math.abs(p.y - q.y) >= 74, () => `${p.id}와(과) ${q.id}이(가) 겹쳐 섬`); });
          const talking = w.people.filter((p) => p.mode === 'talk').map((p) => p.id).sort().join();
          check(talking === (w.talk ? [...w.talk.pair].sort().join() : ''), () => `말하는 사람은 한 쌍뿐: ${talking}`);
          if (w.talk) {
            const [a, b] = w.talk.pair.map((id) => w.people.find((p) => p.id === id));
            check(gap(a, b) <= 135, () => `멀리서 대화 ${gap(a, b)}`);
            check(a.face === Math.sign(b.x - a.x) && b.face === -a.face, () => '서로 마주 보지 않음');
            check(w.talk.pair.includes(w.talk.who), () => '끼어든 사람');
          } else quiet += ms;
          before = w.people.map((p) => ({ x: p.x, y: p.y, path: p.path, spot: p.spot, mode: p.mode }));
          watch(w, clock);
        }, seed);
        const seen = {}, said = {};
        for (const { id, pair, start, end = start } of log) {
          if (seen[pair] !== undefined) assert.ok(start - seen[pair] >= 60000, `씨앗 ${seed}: ${pair}가 ${(start - seen[pair]) / 1000}초 만에 다시`);
          if (said[id] !== undefined) assert.ok(start - said[id] >= 150000, `씨앗 ${seed}: 같은 대사 ${id}를 ${(start - said[id]) / 1000}초 만에 다시`);
          seen[pair] = said[id] = end;
        }
        assert.equal(Object.keys(seen).length, 6, `씨앗 ${seed}: 여섯 쌍이 모두 만난다`);
        assert.ok(quiet > 2400000 * (name === '밤' ? 0.35 : 0.2), `씨앗 ${seed}: 말이 끊이지 않음 (조용한 때 ${(quiet / 24000).toFixed(0)}%)`);
        talks += log.length;
      }
      t.diagnostic(`대화 ${talks}번, 한 시간에 ${(talks / SEEDS.length * 1.5).toFixed(0)}번꼴`);
    });
  }
});

test('같은 씨앗과 같은 입력이면 끝까지 같고, 씨앗이 다르면 달라진다', () => {
  const trace = (seed) => { const walk = make({ seed }), out = []; run(walk, 600, (w, c) => { if (c % 7 === 0) out.push(JSON.stringify(copy(w))); if (c > 200000) w.setTime('night'); }); return out.join(); };
  assert.equal(trace(5), trace(5));
  assert.notEqual(trace(5), trace(6));
});
test('네 사람이 저마다 다른 곳에서 시작하고, 밤에는 모두 광장에 있다', () => {
  const night = make({ time: 'night' }), day = make({ time: 'day' });
  assert.deepEqual(night.people.map((p) => p.id).sort(), [...WHO].sort());
  assert.ok(night.people.every((p) => inPlaza(p) && p.mode === 'rest') && night.talk === null);
  assert.ok(day.people.some((p) => !inPlaza(p)));
});

describe('시간', () => {
  test('0, 음수, 숫자가 아닌 값은 아무것도 바꾸지 않는다', () => {
    const walk = make();
    run(walk, 20);
    const before = copy(walk);
    for (const ms of [0, -1, -3600000, NaN, undefined, null, '50', Infinity, -Infinity]) { walk.step(ms); assert.deepEqual(copy(walk), before, String(ms)); }
  });
  test('한 시간을 건너뛰어도 0.1초만 흐른다', () => {
    const a = make(), b = make();
    run(a, 12); run(b, 12);
    a.step(3600000); b.step(100);
    assert.deepEqual(copy(a), copy(b));
    const c = make();
    run(c, 12); c.step(50);
    assert.notDeepEqual(copy(c), copy(a), '견줄 기준: 50ms와는 다르다');
  });
});

describe('대화', () => {
  test('낮에는 15초 안에 첫 만남이 있고, 대사 순서대로 한 사람씩 정해진 만큼 말한다', () => {
    for (const seed of SEEDS) {
      const walk = make({ seed }), { log, watch } = talkLog(walk);
      let spoke = 0;
      run(walk, 60, (w, c, ms) => { watch(w, c); if (log.length === 1 && w.talk) spoke += ms; }, seed);
      assert.ok(log[0].start <= 15000, `씨앗 ${seed}: 첫 대화 ${log[0].start}ms`);
      const script = TALKS.find((s) => s.id === log[0].id);
      assert.deepEqual(log[0].turns, script.turns.map((s, i) => `${i}:${s.who}`));
      assert.ok(Math.abs(spoke - script.turns.length * 4000) < 500, `씨앗 ${seed}: ${spoke}ms`);
    }
  });
  test('낮에는 대화가 끝나면 두 사람이 5초 안에 서로 다른 곳으로 떠난다', () => {
    for (const seed of SEEDS) {
      const walk = make({ seed });
      let ended = null, pair = null;
      const left = {};
      run(walk, 300, (w, clock) => {
        if (w.talk && !ended) pair = [...w.talk.pair];
        if (pair && !w.talk && ended === null) ended = clock;
        if (ended !== null) for (const p of w.people) if (pair.includes(p.id) && !still(p)) left[p.id] ??= { at: clock, to: p.spot };
      }, seed);
      const [a, b] = pair.map((id) => left[id]);
      assert.ok(a.at - ended <= 5000 && b.at - ended <= 5000, `씨앗 ${seed}: ${a.at - ended}, ${b.at - ended}ms`);
      assert.notEqual(a.to, b.to);
    }
  });
  test('밤에는 가끔만 이야기한다: 10분에 네 번 이상, 스무 번 이하', () => {
    for (const seed of SEEDS) {
      const walk = make({ seed, time: 'night' }), { log, watch } = talkLog(walk);
      run(walk, 600, watch, seed);
      assert.ok(log.length >= 4 && log.length <= 20, `씨앗 ${seed}: ${log.length}번`);
    }
  });
});

describe('붐빔', () => {
  test('두 사람이 같은 순간에 도착해도 서로 다른 자리에 서고 한 번만 대화를 시작한다', () => {
    let together = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const walk = make({ seed });
      let modes = walk.people.map((p) => p.mode);
      run(walk, 120, (w) => {
        const landed = w.people.filter((p, i) => still(p) && !['rest', 'talk'].includes(modes[i]));
        if (landed.length > 1) { together++; assert.equal(new Set(landed.map((p) => p.spot)).size, landed.length, `씨앗 ${seed}`); assert.ok(landed.filter((p) => p.mode === 'talk').length <= 2); }
        modes = w.people.map((p) => p.mode);
      }, seed);
    }
    assert.ok(together >= 5, `동시 도착을 실제로 보았다: ${together}번`);
  });
  test('세 명, 네 명이 이웃해 서도 한 쌍만 말하고, 나머지는 끝까지 서 있거나 지나간다', () => {
    const crowds = [
      { record: 'plaza-1', radio: 'plaza-2', lumen: 'plaza-3', observatory: 'observatory-1' },
      { record: 'plaza-1', radio: 'plaza-2', lumen: 'plaza-3', observatory: 'plaza-4' },
      { record: 'plaza-6', radio: 'plaza-5', lumen: 'plaza-4', observatory: 'plaza-3' },
    ];
    for (const time of ['day', 'night']) for (const start of crowds) for (const seed of SEEDS) {
      const walk = make({ seed, time, start }), { log, watch } = talkLog(walk);
      assert.deepEqual(Object.fromEntries(walk.people.map((p) => [p.id, p.spot])), start);
      const moved = new Set();
      run(walk, 90, (w, c) => { watch(w, c); assert.ok(w.people.filter((p) => p.mode === 'talk').length <= 2); for (const p of w.people) if (!still(p)) moved.add(p.id); }, seed);
      assert.ok(log.length >= 1);
      if (time === 'day') assert.equal(moved.size, 4, `씨앗 ${seed}: 모두 다시 걷는다 (${[...moved]}) ${JSON.stringify(walk)}`);
    }
  });
});

describe('낮과 밤', () => {
  test('걷는 중에 밤이 되면 그 자리에서 길을 따라 40초 안에 광장으로 모이고, 낮이 되면 흩어진다', () => {
    for (const seed of SEEDS) {
      const walk = make({ seed });
      run(walk, 10 + (seed % 23), undefined, seed);
      while (!walk.people.some((p) => !still(p))) walk.step(50);
      const before = copy(walk);
      walk.setTime('night');
      assert.deepEqual(copy(walk).people.map((p) => [p.x, p.y]), before.people.map((p) => [p.x, p.y]), '누른 순간 자리가 튀지 않는다');
      let gathered = null;
      run(walk, 40, (w, c) => { if (w.people.every((p) => inPlaza(p) && p.spot.startsWith('plaza'))) gathered ??= c; }, seed);
      assert.ok(gathered !== null, `씨앗 ${seed}: ${JSON.stringify(walk.people)}`);
      run(walk, 120, (w) => assert.ok(w.people.every(inPlaza), '밤에는 광장을 벗어나지 않는다'), seed);
      walk.setTime('day');
      let away = 0;
      run(walk, 60, (w) => { away = Math.max(away, w.people.filter((p) => !inPlaza(p)).length); }, seed);
      assert.ok(away >= 2, `씨앗 ${seed}: 낮에는 흩어진다 (${away}명)`);
    }
  });
  test('집 앞에서 대화 중에 밤이 되면 하던 말만 마치고 광장으로 간다', () => {
    const walk = make({ start: { record: 'record-1', radio: 'record-2', lumen: 'lumen-1', observatory: 'observatory-1' } });
    while (!walk.talk) walk.step(50);
    assert.deepEqual([...walk.talk.pair].sort(), ['radio', 'record']);
    run(walk, 1);
    walk.setTime('night');
    assert.ok(walk.talk, '말이 중간에 끊기지 않는다');
    const turn = walk.talk.turn;
    run(walk, 4.2, (w) => assert.ok(!w.talk || w.talk.turn === turn, '다음 말로 넘어가지 않는다'));
    assert.equal(walk.talk, null);
    run(walk, 40);
    assert.ok(walk.people.every(inPlaza));
  });
  test('광장에서 대화 중이면 낮·밤을 바꿔도 끝까지 이야기한다', () => {
    const walk = make({ time: 'night' }), { log, watch } = talkLog(walk);
    while (!walk.talk) walk.step(50);
    const id = walk.talk.id;
    walk.setTime('day'); walk.step(50); walk.setTime('night');
    run(walk, 20, watch);
    assert.equal(log[0].turns.length, TALKS.find((t) => t.id === id).turns.length);
  });
  test('같은 때를 다시 눌러도 달라지지 않고, 모르는 값은 무시한다', () => {
    const a = make(), b = make();
    run(a, 15); run(b, 15);
    a.setTime('day'); a.setTime('noon');
    run(a, 30); run(b, 30);
    assert.deepEqual(copy(a), copy(b));
  });
  test('연달아 백 번 바꿔도 걷는 사람이 길을 벗어나거나 자리가 겹치지 않는다', () => {
    const walk = make();
    run(walk, 8);
    for (let i = 0; i < 100; i++) {
      walk.setTime(i % 2 ? 'day' : 'night');
      walk.step(40);
      assert.equal(new Set(walk.people.map((p) => p.spot)).size, 4);
      for (const p of walk.people) assert.ok(offRoad(p) <= 8);
    }
  });
});

test('걸음은 걸은 거리만큼만 늘고, 멈춰 서면 늘지 않는다', () => {
  const walk = make();
  let before = structuredClone(walk.people);
  run(walk, 200, (w) => {
    w.people.forEach((p, i) => {
      const step = p.walked - before[i].walked, moved = gap(p, before[i]);
      assert.ok(step >= 0 && Math.abs(step - moved) < 1.6, `${p.id}: 걸음 ${step}, 움직임 ${moved}`);
      if (!still(p) && moved > 1.5 && Math.abs(p.x - before[i].x) > 1.2) assert.equal(p.face, Math.sign(p.x - before[i].x), '가는 쪽을 본다');
    });
    before = structuredClone(w.people);
  });
  assert.ok(walk.people.every((p) => p.walked > 200));
});

describe('말풍선 자리', () => {
  const bounds = { left: 0, top: 0, right: 400, bottom: 300 };
  const size = { width: 160, height: 50 };
  const box = (p) => ({ left: p.x, top: p.y, right: p.x + size.width, bottom: p.y + size.height });
  const hits = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  test('빈 곳에서는 말하는 사람 머리 바로 위에 놓인다', () => {
    const p = box(VillageWalk.placeBubble({ size, tip: { x: 200, y: 200 }, bounds, hard: [], soft: [] }));
    assert.ok(p.bottom <= 200 && p.bottom >= 180 && p.left < 190 && p.right > 210, JSON.stringify(p));
  });
  test('어느 구석에서 말해도 화면 안에 있고, 꼬리가 말하는 사람을 향한다', () => {
    for (let x = 12; x <= 388; x += 8) for (let y = 70; y <= 300; y += 10) {
      const placed = VillageWalk.placeBubble({ size, tip: { x, y }, bounds, hard: [], soft: [] }), p = box(placed);
      assert.ok(p.left >= 0 && p.top >= 0 && p.right <= 400 && p.bottom <= y, JSON.stringify({ x, y, p }));
      assert.ok(placed.tail >= 10 && placed.tail <= 150 && Math.abs(p.left + placed.tail - x) <= 10, '꼬리');
    }
  });
  test('이름표와 단추는 반드시 피하고, 선 사람은 피할 수 있으면 피한다', () => {
    const pin = { left: 60, top: 100, right: 210, bottom: 150 }, other = { left: 250, top: 100, right: 290, bottom: 200 };
    for (let x = 60; x <= 330; x += 5) {
      const p = box(VillageWalk.placeBubble({ size, tip: { x, y: 190 }, bounds, hard: [pin], soft: [] }));
      assert.ok(!hits(p, pin), `이름표를 가림 ${x}: ${JSON.stringify(p)}`);
      const q = box(VillageWalk.placeBubble({ size, tip: { x, y: 190 }, bounds, hard: [], soft: [other] }));
      assert.ok(!hits(q, other), `선 사람을 가림 ${x}: ${JSON.stringify(q)}`);
    }
  });
  test('피할 곳이 없으면 선 사람보다 이름표와 화면 가장자리를 지킨다', () => {
    const pin = { left: 0, top: 0, right: 400, bottom: 60 }, crowd = { left: 0, top: 60, right: 400, bottom: 190 };
    const p = box(VillageWalk.placeBubble({ size, tip: { x: 200, y: 200 }, bounds, hard: [pin], soft: [crowd] }));
    assert.ok(!hits(p, pin) && p.left >= 0 && p.right <= 400 && p.bottom <= 200, JSON.stringify(p));
  });
});
