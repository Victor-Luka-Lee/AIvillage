'use strict';
// 산책 모델(walk.js)을 화면에 옮긴다. 낮·밤과 상세는 지켜보기만 하고 건드리지 않는다.
document.addEventListener('DOMContentLoaded', () => {
  const find = (selector, from = document) => from.querySelector(selector);
  const all = (selector, from = document) => [...from.querySelectorAll(selector)];
  const root = document.documentElement;
  const layer = find('.stroll'), strip = find('.strip'), dialog = find('#detail'), toggle = find('#stroll-toggle');
  const bubbles = all('.bubble');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const actors = new Map(all('.walker').map((el) => [el.dataset.who, {
    el, turn: find('.turn', el), torso: find('.torso', el), front: find('.front', el), back: find('.back', el), nick: find('.nick', el), gait: 0, drawn: {},
  }]));

  // ── 대사: 페이지에 글로 쓰인 것이 유일한 원본이다 ──
  const said = new Map();
  const talks = all('[data-talk]').map((el) => {
    const lines = all('[data-who]', el).map((p) => ({ who: p.dataset.who, text: find('span', p).textContent }));
    said.set(el.dataset.talk, lines);
    return { id: el.dataset.talk, pair: [...new Set(lines.map((line) => line.who))], turns: lines.map(({ who, text }) => ({ who, ms: Math.max(3200, 1400 + text.length * 125) })) };
  });
  // 움직임 줄이기에서 고정해 보일, 한마디씩 주고받는 대화
  const STILL = { night: 'radio-lumen-3', day: 'record-observatory-3' };

  const create = () => VillageWalk.create({ seed: 8, time: root.dataset.time, talks });
  let walk = create();
  let paused = false, onScreen = true, frame = 0, last = null;
  let view = { unit: 1, left: 0, top: 0, width: 0, height: 0, hard: [] };

  // ── 자리: 모델의 좌표를 지도나 좁은 산책 공간의 픽셀로 옮긴다 ──
  function measure() {
    const box = layer.getBoundingClientRect(), small = strip.checkVisibility();
    const { x, y, width, height } = small ? strip.viewBox.baseVal : { x: 0, y: 0, width: 1600, height: 900 };
    const unit = Math.min(box.width / width, box.height / height);
    view = { unit, left: x - (box.width / unit - width) / 2, top: y - (box.height / unit - height) * (small ? 1 : 0.5), width: box.width, height: box.height, hard: [] };
    if (!small) {
      view.hard = all('.place .row').map((row) => { const r = row.getBoundingClientRect(); return { left: r.left - box.left - 6, top: r.top - box.top - 6, right: r.right - box.left + 6, bottom: r.bottom - box.top + 6 }; });
    }
    layer.style.setProperty('--unit', `${unit}px`);
    layer.style.setProperty('--left', view.left);
    layer.style.setProperty('--top', view.top);
    for (const actor of actors.values()) {
      actor.drawn = {};
      actor.tag = { width: actor.nick.offsetWidth, top: actor.nick.offsetTop + parseFloat(getComputedStyle(actor.el).marginTop) };
    }
    for (const bubble of bubbles) bubble.dataset.key = '';
  }
  const spot = (p) => ({ x: (p.x - view.left) * view.unit, y: (p.y - view.top) * view.unit });

  // ── 그리기: 바뀐 것만 쓴다 ──
  function put(actor, key, el, value) {
    if (actor.drawn[key] === value) return;
    actor.drawn[key] = value;
    el.style.transform = value;
  }
  function draw(ms) {
    for (const p of walk.people) {
      const actor = actors.get(p.id), { x, y } = spot(p), going = p.mode === 'walk' || p.mode === 'home';
      actor.gait = Math.min(1, Math.max(0, actor.gait + (going ? ms : -ms) / 160));
      const swing = Math.sin(p.walked / 19 * Math.PI) * actor.gait;
      put(actor, 'at', actor.el, `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`);
      put(actor, 'turn', actor.turn, `scaleX(${p.face})`);
      put(actor, 'front', actor.front, `rotate(${(swing * -24).toFixed(1)}deg)`);
      put(actor, 'back', actor.back, `rotate(${(swing * 24).toFixed(1)}deg)`);
      put(actor, 'torso', actor.torso, `translateY(${(-1.6 * (1 - Math.abs(swing)) * actor.gait).toFixed(1)}px)`);
      // 앞에 있는 사람이 위에 온다. 광장 가운데보다 뒤에 있으면 등불과 이젤(5) 뒤로 간다
      const ahead = walk.people.filter((q) => q.y < p.y || (q.y === p.y && q.id < p.id)).length;
      const depth = String((p.y < 502 ? 1 : 6) + ahead);
      if (actor.drawn.depth !== depth) actor.el.style.zIndex = actor.drawn.depth = depth;
    }
    const { talk } = walk;
    if (calm.matches) said.get(STILL[root.dataset.time]).forEach((line, i) => say(bubbles[i], line, `${root.dataset.time}${i}`, i));
    else {
      if (talk) say(bubbles[0], said.get(talk.id)[talk.turn], `${talk.id}:${talk.turn}`);
      else hush(bubbles[0]);
      hush(bubbles[1]);
    }
  }
  function hush(bubble) {
    if (!bubble.hidden) bubble.hidden = true;
    bubble.dataset.key = '';
  }
  // 말풍선은 말이 바뀔 때 한 번만 자리를 잡는다. 지나가는 사람 때문에 들썩이지 않는다.
  // 둘이 함께 떠 있을 때(side)는 왼쪽 사람의 말을 왼쪽 반에, 오른쪽 사람의 말을 오른쪽 반에 둔다. 너무 좁으면 위아래로 쌓는다.
  function say(bubble, { who, text }, key, side) {
    if (bubble.dataset.key === key) return;
    bubble.dataset.key = key;
    bubble.dataset.who = who;
    find('.said', bubble).textContent = text;
    bubble.hidden = false;
    const heads = walk.people.filter((p) => p.mode !== 'walk' && p.mode !== 'home').map((p) => {
      const { x, y } = spot(p), { tag } = actors.get(p.id);
      return { id: p.id, x, left: x - tag.width / 2 - 3, right: x + tag.width / 2 + 3, top: y + tag.top - 2, bottom: y - 30 * view.unit };
    });
    const me = heads.find((h) => h.id === who);
    const soft = heads.filter((h) => h !== me);
    const half = view.width / 2, wide = half >= 120;
    const bounds = { left: wide && side === 1 ? half + 3 : 6, top: 2, right: wide && side === 0 ? half - 3 : view.width - 6, bottom: view.height };
    const hard = side === 1 && !wide ? [...view.hard, bubbles[0].place] : view.hard;
    bubble.style.width = '';
    bubble.style.maxWidth = side === undefined ? '' : `min(13.5rem, ${Math.floor(bounds.right - bounds.left)}px)`;
    bubble.style.width = `${Math.ceil(find('.said', bubble).getBoundingClientRect().width + bubble.offsetWidth - bubble.clientWidth + parseFloat(getComputedStyle(bubble).paddingLeft) * 2) + 1}px`;
    const size = { width: bubble.offsetWidth, height: bubble.offsetHeight };
    const { x, y, tail } = VillageWalk.placeBubble({ size, tip: { x: me.x, y: me.top }, bounds, hard, soft });
    bubble.place = { left: x, top: y - 3, right: x + size.width, bottom: y + size.height + 3 };
    bubble.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    const stem = find('.tail', bubble);
    stem.style.transform = `translateX(${Math.round(x + tail) - Math.round(x)}px) scaleY(${((me.top - y - size.height) / 10).toFixed(2)})`;
  }

  // ── 시간: 보이고, 멈추지 않았고, 상세가 닫혀 있을 때만 흐른다 ──
  function tick(now) {
    const ms = last === null ? 0 : now - last;
    last = now;
    walk.step(ms);
    draw(Math.min(ms, 100));
    frame = requestAnimationFrame(tick);
  }
  function settle() {
    const going = !paused && !calm.matches && !dialog.open && !document.hidden && onScreen;
    if (going === Boolean(frame)) return;
    if (going) { last = null; frame = requestAnimationFrame(tick); }
    else { cancelAnimationFrame(frame); frame = 0; }
  }
  toggle.addEventListener('click', () => {
    paused = !paused;
    toggle.textContent = paused ? '산책 다시 시작' : '산책 멈추기';
    settle();
  });
  // 움직임 줄이기를 켜면 단추가 사라지고 이유를 적은 글이 나온다. 사라지는 쪽의 포커스를 나오는 쪽으로 넘긴다
  const reason = find('#stroll-still');
  toggle.addEventListener('blur', () => { if (calm.matches && !toggle.checkVisibility()) reason.focus({ preventScroll: true }); });
  reason.addEventListener('blur', () => { if (!calm.matches && !reason.checkVisibility()) toggle.focus({ preventScroll: true }); });
  document.addEventListener('visibilitychange', settle);
  new MutationObserver(settle).observe(dialog, { attributeFilter: ['open'] });
  new MutationObserver(() => {
    if (calm.matches) { walk = create(); draw(1000); } else walk.setTime(root.dataset.time);
  }).observe(root, { attributeFilter: ['data-time'] });
  new IntersectionObserver((entries) => { onScreen = entries.at(-1).isIntersecting; settle(); }).observe(layer);
  new ResizeObserver(() => { measure(); draw(0); }).observe(layer);
  calm.addEventListener('change', () => {
    if (calm.matches) walk = create();
    draw(1000);
    settle();
  });
  measure();
  draw(0);
  settle();
});
