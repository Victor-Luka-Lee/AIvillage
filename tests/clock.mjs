// 화면 시험용 시계. 페이지가 열리기 전에 requestAnimationFrame을 손으로 넘기는 것으로 바꿔 끼운다.
// 전시 파일에는 시험용 손잡이가 없다. 모델도 전시가 스스로 만든 것을 엿볼 뿐이다.
export const CLOCK = `(() => {
  const real = requestAnimationFrame.bind(window), queue = new Map();
  let id = 0, now = 1000;
  window.__realFrame = real;
  window.requestAnimationFrame = (f) => { queue.set(++id, f); return id; };
  window.cancelAnimationFrame = (n) => { queue.delete(n); };
  window.__tick = (ms, by = 50) => {
    for (let t = 0; t < ms; t += by) { now += by; const due = [...queue.values()]; queue.clear(); for (const f of due) f(now); }
    return queue.size;
  };
  document.addEventListener('DOMContentLoaded', () => {
    if (typeof VillageWalk === 'undefined') return;
    const make = VillageWalk.create;
    VillageWalk.create = (options) => (window.__walk = make(options));
  });
})()`;
export const tick = (page, ms, by = 50) => page.eval((m, b) => window.__tick(m, b), ms, by);
// 화면에서 읽은 산책: 발이 닿은 곳(그려진 크기로 나눈 지도 단위가 아니라 산책 공간의 픽셀), 이름, 말풍선
const read = () => {
  const box = document.querySelector('.stroll').getBoundingClientRect();
  return {
    people: Object.fromEntries([...document.querySelectorAll('.walker')].map((el) => {
      const r = el.getBoundingClientRect();
      return [el.dataset.who, { x: r.x + r.width / 2 - box.x, y: r.bottom - box.y, width: r.width, height: r.height, name: el.querySelector('.nick').textContent, depth: Number(getComputedStyle(el).zIndex), face: new DOMMatrix(getComputedStyle(el.querySelector('.turn')).transform).a, legs: ['.front', '.back'].map((s) => new DOMMatrix(getComputedStyle(el.querySelector(s)).transform).b), pose: [...el.querySelectorAll('*')].map((n) => getComputedStyle(n).transform).join('|') }];
    })),
    bubbles: [...document.querySelectorAll('.bubble')].filter((b) => b.checkVisibility()).map((b) => { const r = b.getBoundingClientRect(); return { text: b.querySelector('.said').textContent, who: b.dataset.who, x: r.x - box.x, y: r.y - box.y }; }),
  };
};
export const stroll = (page) => page.eval(read);
// ms마다 한 번씩 count번 읽은 산책. 왕복을 한 번으로 줄인다
export const film = (page, count, ms) => page.eval(`(() => { const read = ${read}; return Array.from({ length: ${count} }, () => { window.__tick(${ms}); return { ...read(), model: window.__walk.people.map((p) => [p.id, p.x, p.y]) }; }); })()`);
