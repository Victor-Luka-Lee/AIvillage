'use strict';
(() => {
  const root = document.documentElement;
  root.classList.add('js'); // 이 표시가 없으면 CSS가 모든 이야기를 펼쳐 둔다

  document.addEventListener('DOMContentLoaded', () => {
    const find = (selector, from = document) => from.querySelector(selector);
    const all = (selector) => [...document.querySelectorAll(selector)];
    const places = new Map(all('.place').map((el) => [el.dataset.place, el]));
    const dialog = find('#detail');
    const title = find('#detail-title');
    // 이야기 칸의 id는 JS가 꺼졌을 때 링크가 갈 곳이다. 남겨 두면 브라우저가 그 칸으로 옮겨 가며 상세의 포커스를 지운다.
    for (const place of places.values()) find('.about', place).removeAttribute('id');

    let shown = null;    // 상세로 보이는 집
    let leaving = false; // 뒤로 가기를 부른 뒤 도착을 기다리는 중

    // ── 낮·밤과 불빛: 단추를 누를 때만 바뀐다 ──
    function tell() {
      const lit = [...places.values()].filter((el) => el.dataset.lit === 'on').length;
      const time = root.dataset.time === 'night' ? '밤' : '낮';
      find('#status').textContent = `지금은 ${time}, 전시 불빛 ${places.size}곳 가운데 ${lit}곳 켜짐`;
    }
    function setTime(time) {
      root.dataset.time = time;
      for (const button of all('[data-set-time]')) button.setAttribute('aria-pressed', String(button.dataset.setTime === time));
      tell();
    }
    function setLight(place, on) {
      place.dataset.lit = on ? 'on' : 'off';
      find('.light', place).setAttribute('aria-pressed', String(on));
      find('.light .state', place).textContent = on ? '켜짐' : '꺼짐';
    }
    for (const button of all('[data-set-time]')) button.addEventListener('click', () => { root.classList.add('turned'); setTime(button.dataset.setTime); });
    for (const button of all('[data-all-lights]')) {
      button.addEventListener('click', () => {
        for (const place of places.values()) setLight(place, button.dataset.allLights === 'on');
        tell();
      });
    }

    // ── 상세: 주소의 # 조각이 기준이고, 화면은 그것을 따라간다 ──
    function show(place) {
      const about = find('.about', place).cloneNode(true);
      const art = find('.art', place).cloneNode(true);
      for (const part of art.querySelectorAll('[id]')) part.removeAttribute('id'); // 산책 공간이 가리키는 그림은 마을의 것 하나다
      const icon = find('.icon', place).cloneNode(true);
      title.textContent = find('.name', place).textContent;
      find('.who', dialog).textContent = find('.who', place).textContent;
      find('.badge', dialog).replaceChildren(icon);
      find('.view', dialog).replaceChildren(art);
      find('.words', dialog).replaceChildren(...about.childNodes);
      find('.foot', dialog).textContent = find('#notice').textContent;
      dialog.dataset.place = place.dataset.place;
      dialog.dataset.lit = place.dataset.lit;
      if (!dialog.open) dialog.showModal();
      find('.body', dialog).scrollTop = 0;
      title.focus({ preventScroll: true });
    }
    function follow() {
      leaving = false;
      const next = places.get(location.hash.slice(1)) ?? null;
      if (next === shown) return;
      const last = shown;
      shown = next;
      if (next) show(next);
      else {
        dialog.close();
        find('.open', last).focus();
      }
    }
    const home = () => location.href.split('#')[0];
    // village 표시는 바로 앞 기록이 마을이라는 뜻이다.
    const enter = (id) => history.pushState({ village: true }, '', `#${id}`);
    function leave() {
      if (!shown || leaving) return;
      if (history.state?.village) {
        leaving = true;
        history.back();
      } else {
        history.replaceState(null, '', home());
        follow();
      }
    }

    for (const [id, place] of places) {
      const link = find('.open', place);
      link.setAttribute('role', 'button');
      link.setAttribute('aria-haspopup', 'dialog');
      link.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return; // 새 탭으로 열기는 그대로 둔다
        event.preventDefault();
        if (shown || leaving) return;
        enter(id);
        follow();
      });
      link.addEventListener('keydown', (event) => {
        if (event.key !== ' ') return;
        event.preventDefault();
        if (!event.repeat) link.click();
      });
      find('.light', place).addEventListener('click', () => {
        setLight(place, place.dataset.lit !== 'on');
        tell();
      });
    }
    find('.close', dialog).addEventListener('click', leave);
    // 배경에서 누르기 시작해 배경에서 뗐을 때만 닫는다. 글자를 끌어 고르다 밖에서 놓아도 닫히지 않는다.
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (event) => { pressedOutside = event.target === dialog; });
    dialog.addEventListener('click', (event) => { if (event.target === dialog && pressedOutside) leave(); });
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); leave(); });
    dialog.addEventListener('close', () => { if (!dialog.open) leave(); }); // 브라우저가 스스로 닫은 때에도 주소를 맞춘다. 늦게 온 신호면 무시한다
    window.addEventListener('popstate', follow);
    window.addEventListener('hashchange', follow);

    // 주소로 바로 들어오면 마을을 한 칸 앞에 두어 뒤로 가기로 닫히게 한다.
    const first = location.hash.slice(1);
    if (places.has(first) && !history.state?.village) {
      history.replaceState(null, '', home());
      enter(first);
    }
    follow();
  });
})();
