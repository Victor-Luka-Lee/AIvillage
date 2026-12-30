'use strict';
// 산책 모델: 길, 네 사람의 움직임, 대화, 말풍선 자리. 순수한 계산만 하고 화면도 시계도 모른다.
// 좌표는 지도 그림(1600×900)의 단위, 시간은 밀리초다.
const VillageWalk = (() => {
  const MAX_STEP = 100;       // 한 번에 넘기는 시간의 상한. 밀린 시간을 따라잡지 않는다
  const PAIR_GAP = 60000;     // 같은 두 사람이 다시 이야기하기까지
  const TALK_GAP = 150000;    // 같은 대사가 다시 나오기까지
  const PATIENCE = 25000;     // 다가오는 사람을 기다려 주느라 서 있는 시간의 상한
  const LANE = 6;             // 오른쪽으로 걸으면 길 앞쪽, 왼쪽으로 걸으면 뒤쪽으로 비켜 걷는 폭
  const PEOPLE = { record: 40, radio: 46, lumen: 37, observatory: 42 }; // 1초에 걷는 거리

  // ── 길: 지도에 그려진 곡선과 광장 둘레 ──
  const PLAZA = { x: 800, y: 502, rx: 148, ry: 74 };
  const ROADS = {
    record: [800, 520, 660, 500, 560, 440, 420, 392],
    observatory: [800, 520, 940, 500, 1040, 440, 1190, 372],
    radio: [800, 520, 690, 590, 560, 640, 420, 700],
    lumen: [800, 520, 910, 590, 1050, 640, 1180, 700],
  };
  const GRAIN = 2;
  function track(points) { // 고르게 GRAIN마다 찍은 길
    const out = [points[0]];
    let need = GRAIN, total = 0;
    for (let i = 1; i < points.length; i++) {
      let [x, y] = points[i - 1];
      const [X, Y] = points[i];
      let left = Math.hypot(X - x, Y - y);
      total += left;
      while (left >= need) {
        x += (X - x) * need / left; y += (Y - y) * need / left;
        out.push([x, y]);
        left -= need; need = GRAIN;
      }
      need -= left;
    }
    return { points: out, length: (out.length - 1) * GRAIN };
  }
  const outside = ([x, y]) => ((x - PLAZA.x) / PLAZA.rx) ** 2 + ((y - PLAZA.y) / PLAZA.ry) ** 2 >= 1;
  const around = (degree) => { const a = degree * Math.PI / 180; return [PLAZA.x + PLAZA.rx * Math.cos(a), PLAZA.y + PLAZA.ry * Math.sin(a)]; };
  const paths = { plaza: track(Array.from({ length: 1441 }, (_, i) => around(i / 4))) };
  paths.plaza.points.push(paths.plaza.points[0]); // 둘레를 이어 붙인다
  paths.plaza.length += GRAIN;
  const gates = {}; // 길마다 광장 둘레와 만나는 곳
  const nearest = ([x, y]) => paths.plaza.points.reduce((best, [px, py], i, all) => (Math.hypot(px - x, py - y) < Math.hypot(all[best][0] - x, all[best][1] - y) ? i : best), 0) * GRAIN;
  for (const [home, [x0, y0, x1, y1, x2, y2, x3, y3]] of Object.entries(ROADS)) {
    const curve = Array.from({ length: 401 }, (_, i) => {
      const t = i / 400, u = 1 - t, mix = (a, b, c, d) => u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * d;
      return [mix(x0, x1, x2, x3), mix(y0, y1, y2, y3)];
    }).filter(outside);
    gates[home] = nearest(curve[0]);
    curve[0] = paths.plaza.points[gates[home] / GRAIN];
    paths[home] = track(curve); // 0이 광장 쪽 끝이다
  }
  function place(path, s) {
    const { points, length } = paths[path];
    if (path === 'plaza') s = (s % length + length) % length;
    const at = Math.min(Math.max(s / GRAIN, 0), points.length - 1), i = Math.min(Math.floor(at), points.length - 2), f = at - i;
    return [points[i][0] + (points[i + 1][0] - points[i][0]) * f, points[i][1] + (points[i + 1][1] - points[i][1]) * f];
  }

  // ── 설 수 있는 자리 ──
  const spots = {};
  [180, 112, 68, 0, 296, 244].forEach((degree, i, all) => {
    spots[`plaza-${i + 1}`] = { path: 'plaza', s: nearest(around(degree)), near: [`plaza-${(i + 1) % all.length + 1}`, `plaza-${(i + all.length - 1) % all.length + 1}`] };
  });
  // 집 앞: 1은 주인, 2는 손님 자리. 숫자는 광장에서 떨어진 거리다.
  for (const [home, own, guest] of [['record', 126, 52], ['observatory', 126, 52], ['radio', 186, 118], ['lumen', 186, 118]]) {
    spots[`${home}-1`] = { path: home, s: own, near: [`${home}-2`], owner: home };
    spots[`${home}-2`] = { path: home, s: guest, near: [`${home}-1`] };
  }
  for (const spot of Object.values(spots)) [spot.x, spot.y] = place(spot.path, spot.s);
  const START = {
    night: { record: 'plaza-1', radio: 'plaza-2', lumen: 'plaza-3', observatory: 'plaza-4' },
    day: { record: 'plaza-2', radio: 'radio-1', lumen: 'lumen-1', observatory: 'plaza-3' },
  };

  function routeTo(from, to) { // 지나갈 길 조각들. 집에서 집으로는 늘 광장 둘레를 지난다
    const legs = [];
    let { path, s } = from;
    if (path === to.path && path !== 'plaza') return [{ path, from: s, to: to.s }];
    if (path !== 'plaza') { legs.push({ path, from: s, to: 0 }); s = gates[path]; path = 'plaza'; }
    const end = to.path === 'plaza' ? to.s : gates[to.path], round = paths.plaza.length;
    const ahead = ((end - s) % round + round) % round;
    legs.push({ path, from: s, to: s + (ahead <= round / 2 ? ahead : ahead - round) });
    if (to.path !== 'plaza') legs.push({ path: to.path, from: 0, to: to.s });
    return legs;
  }
  const lengthOf = (legs) => legs.reduce((sum, leg) => sum + Math.abs(leg.to - leg.from), 0);
  const pairKey = (a, b) => [a, b].sort().join('+');

  function create({ seed, time, talks, start = START[time] }) {
    let r = seed >>> 0;
    const random = () => { // mulberry32
      r = (r + 0x6d2b79f5) >>> 0;
      let t = Math.imul(r ^ (r >>> 15), 1 | r);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const between = (low, high) => low + (high - low) * random();
    const pick = (list) => list[Math.floor(random() * list.length)];

    let clock = 0, talkAfter = 2500;
    const pairSeen = {}, talkSeen = {};
    const people = Object.keys(PEOPLE).map((id) => {
      const { path, s, x, y } = spots[start[id]];
      return { id, mode: 'rest', spot: start[id], path, s, x, y, lane: 0, face: x < PLAZA.x ? 1 : -1, walked: 0, route: [], wait: 0, stood: 0, keptBy: null, spoken: false, scatter: false, trips: 0 };
    });
    const walk = { people, talks, talk: null, step, setTime, get time() { return time; } };
    for (const p of people) p.wait = time === 'day' ? between(4000, 9000) : between(9000, 26000);

    const person = (id) => people.find((p) => p.id === id);
    const inPlaza = (p) => p.spot.startsWith('plaza');
    const free = (id) => people.every((p) => p.spot !== id);
    const rested = (last, gap) => last === undefined || clock - last >= gap;
    const longest = (list, seen) => { // 가장 오래된 것들 가운데 하나
      const oldest = Math.min(...list.map((o) => seen(o) ?? -1));
      return pick(list.filter((o) => (seen(o) ?? -1) === oldest));
    };
    const choices = (a, b) => talks.filter((t) => t.pair.includes(a) && t.pair.includes(b) && rested(talkSeen[t.id], TALK_GAP));
    const canTalk = (a, b) => rested(pairSeen[pairKey(a, b)], PAIR_GAP) && choices(a, b).length > 0;

    function go(p, spot) {
      p.spot = spot;
      p.keptBy = null;
      p.route = routeTo(p, spots[spot]);
      p.mode = spots[spot].owner === p.id ? 'home' : 'walk';
      p.spoken = false;
      p.trips = p.mode === 'home' ? 0 : p.trips + 1;
    }
    // 이야기할 수 있는 사람 곁의 빈자리. 그 사람은 다가오는 동안 조금 더 기다려 준다.
    function approach(p) {
      const options = people.filter((q) => q !== p && q.mode === 'rest' && !q.keptBy && (time === 'night' || (!q.spoken && q.stood < PATIENCE / 2)) && (time === 'day' || inPlaza(q)) && canTalk(p.id, q.id))
        .flatMap((q) => spots[q.spot].near.filter((id) => free(id) && !spots[id].owner).map((id) => ({ q, id })));
      if (!options.length) return false;
      const { q, id } = longest(options, (o) => pairSeen[pairKey(p.id, o.q.id)]);
      q.keptBy = p.id;
      go(p, id);
      return true;
    }
    function gather(p) {
      const empty = Object.keys(spots).filter((id) => id.startsWith('plaza') && free(id));
      empty.sort((a, b) => lengthOf(routeTo(p, spots[a])) - lengthOf(routeTo(p, spots[b])));
      go(p, empty[random() < 0.7 ? 0 : 1]);
    }
    function depart(p) {
      if (time === 'night') {
        if (!inPlaza(p)) gather(p);
        else if (!approach(p)) p.wait = between(5000, 12000);
        return;
      }
      const home = `${p.id}-1`, scatter = p.scatter; // 날이 막 밝았으면 먼저 광장을 나선다
      p.scatter = false;
      if (!scatter && random() < 0.6 && approach(p)) return;
      if (p.spot !== home && (p.trips >= 3 || random() < (scatter ? 0.5 : 0.2))) { go(p, home); return; }
      go(p, pick(Object.keys(spots).filter((id) => free(id) && !spots[id].owner && !(scatter && id.startsWith('plaza')))));
    }
    function setTime(next) {
      if (next === time || !(next in START)) return;
      time = next;
      for (const p of people) {
        p.keptBy = null;
        p.scatter = time === 'day' && inPlaza(p);
        if (time === 'day') { if (p.mode === 'rest') p.wait = between(400, 6000); }
        else if (!inPlaza(p)) {
          if (p.mode === 'rest') p.wait = between(200, 2500);
          else if (p.mode !== 'talk') gather(p);
        } else if (p.mode === 'rest') p.wait = between(9000, 20000);
      }
    }

    function move(p, ms) {
      const ahead = lengthOf(p.route) - (p.route.length ? Math.abs(p.s - p.route[0].from) : 0);
      const [x, y] = [p.x, p.y];
      let far = PEOPLE[p.id] * ms / 1000;
      while (far > 0 && p.route.length) {
        const leg = p.route[0], left = Math.abs(leg.to - p.s);
        if (left > far) { p.s += Math.sign(leg.to - p.s) * far; far = 0; }
        else {
          far -= left;
          p.route.shift();
          if (p.route.length) { p.path = p.route[0].path; p.s = p.route[0].from; } else p.s = leg.to;
        }
      }
      return { x, y, ahead };
    }
    function advance(p, ms) {
      const { x, y, ahead } = move(p, ms);
      const [px, py] = place(p.path, p.s);
      if (Math.abs(px - x) > 0.12 * ms / 16) p.face = Math.sign(px - x);
      const lane = ahead < 30 ? 0 : p.face * LANE, turn = 0.016 * ms;
      p.lane += Math.min(Math.max(lane - p.lane, -turn), turn);
      if (!p.route.length && !p.lane) { // 도착
        p.mode = 'rest';
        p.stood = 0;
        p.wait = time === 'day' ? between(2000, 6000) : between(9000, 26000);
        for (const q of people) if (q.keptBy === p.id) { q.keptBy = null; q.wait = Math.max(q.wait, 1500); }
        if (p.x < PLAZA.x !== (p.face > 0)) p.face = -p.face; // 광장 쪽을 보고 선다
      }
      p.x = px;
      p.y = py + p.lane;
      p.walked += Math.hypot(p.x - x, p.y - y);
    }

    function converse(ms) {
      const { talk } = walk;
      if (talk) {
        talk.left -= ms;
        if (talk.left > 0) return;
        const turns = talk.turns;
        if (talk.turn + 1 < turns.length && !(time === 'night' && !talk.pair.every((id) => inPlaza(person(id))))) {
          talk.turn++;
          talk.who = turns[talk.turn].who;
          talk.left += turns[talk.turn].ms;
          return;
        }
        pairSeen[pairKey(...talk.pair)] = talkSeen[talk.id] = clock;
        talkAfter = clock + (time === 'day' ? between(2500, 5000) : between(14000, 30000));
        talk.pair.forEach((id, i) => { Object.assign(person(id), { mode: 'rest', spoken: true, wait: time === 'day' ? 700 + i * between(500, 2200) : between(8000, 20000) }); });
        walk.talk = null;
        return;
      }
      if (clock < talkAfter) return;
      const ready = (p) => p.mode === 'rest' && p.stood >= 500 && (time === 'night' ? inPlaza(p) : !p.spoken);
      const pairs = people.filter(ready).flatMap((p, i, all) => all.slice(i + 1).filter((q) => spots[p.spot].near.includes(q.spot) && canTalk(p.id, q.id)).map((q) => [p, q]));
      if (!pairs.length) return;
      const pair = longest(pairs, ([p, q]) => pairSeen[pairKey(p.id, q.id)]);
      const { id, turns } = longest(choices(pair[0].id, pair[1].id), (t) => talkSeen[t.id]);
      const [a, b] = pair;
      walk.talk = { id, pair: [a.id, b.id], turn: 0, who: turns[0].who, left: turns[0].ms };
      Object.defineProperty(walk.talk, 'turns', { value: turns });
      a.mode = b.mode = 'talk';
      a.keptBy = b.keptBy = null;
      a.face = b.x > a.x ? 1 : -1;
      b.face = -a.face;
    }

    function step(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return;
      ms = Math.min(ms, MAX_STEP);
      clock += ms;
      for (const p of people) {
        if (p.mode === 'walk' || p.mode === 'home') advance(p, ms);
        else if (p.mode === 'rest') {
          p.stood += ms;
          p.wait -= ms;
        }
      }
      converse(ms);
      for (const p of people) if (p.mode === 'rest' && p.wait <= 0 && !(p.keptBy && p.stood < PATIENCE)) depart(p);
    }
    return walk;
  }

  // ── 말풍선 자리 ──
  // tip은 말하는 사람 머리 위의 한 점이다. hard(이름표, 단추)는 반드시, soft(서 있는 사람)는 되도록 피한다.
  function placeBubble({ size, tip, bounds, hard, soft }) {
    const { width, height } = size, gap = 8, inset = Math.min(16, width / 2);
    const covered = (l, t, list) => list.reduce((sum, b) => sum + Math.max(0, Math.min(l + width, b.right) - Math.max(l, b.left)) * Math.max(0, Math.min(t + height, b.bottom) - Math.max(t, b.top)), 0);
    const low = Math.max(bounds.top, tip.y - gap - height);
    let best = null;
    for (let t = low; ; t -= 6) {
      t = Math.max(t, bounds.top);
      for (let i = 0; i <= 12; i++) {
        const wish = tip.x - inset - (width - inset * 2) * i / 12;
        const l = Math.min(Math.max(wish, bounds.left), Math.max(bounds.left, bounds.right - width));
        const cost = covered(l, t, hard) * 1000 + covered(l, t, soft) * 10 + (low - t) * 4 + Math.abs(l + width / 2 - tip.x);
        if (!best || cost < best.cost) best = { x: l, y: t, cost };
      }
      if (t <= bounds.top) break;
    }
    return { x: best.x, y: best.y, tail: Math.min(Math.max(tip.x - best.x, 10), width - 10) };
  }

  return { create, placeBubble, spots };
})();
if (typeof module === 'object') module.exports = VillageWalk;
