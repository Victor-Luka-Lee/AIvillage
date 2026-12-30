// 시험이 정말 결함을 잡는지 본다: 전시 파일의 사본에 결함을 하나씩 넣고, 맡은 시험이 실패하는지 확인한다.
// 사용: node tests/defects.mjs [시작 번호] [끝 번호]  (전체가 길면 나누어 순서대로 돌린다)
import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, SITE_FILES } from './serve.mjs';

const NOTICE = '이 마을은 가상 연출 전시이며 실제 AI 활동이나 접속 상태를 표시하지 않습니다.';
// [결함, 파일, 바꿀 곳, 바꾼 값, 잡아야 하는 시험, 시험 파일(없으면 village)]
const DEFECTS = [
  ['뒤로 가기에 반응하지 않음', 'village.js', /window\.addEventListener\('(popstate|hashchange)', follow\);/g, '', '뒤로 가면 닫히고'],
  ['Space가 듣지 않음', 'village.js', "if (event.key !== ' ') return;", 'return;', 'Space로 다섯 곳'],
  ['닫은 뒤 포커스가 엉뚱한 곳으로 감', 'village.js', "find('.open', last).focus();", "find('.close', dialog).blur(); document.activeElement.blur(); find('[data-set-time]').focus();", 'Enter로 다섯 곳'],
  ['배경이 조작됨', 'village.js', 'dialog.showModal()', 'dialog.show()', '배경은 조작되지'],
  ['늦은 닫힘 신호가 새 상세를 닫음', 'village.js', 'if (!dialog.open) leave();', 'leave();', '닫히자마자'],
  ['집 그림이 눌리지 않음', 'village.css', '.js .place > .row { grid-area', '.js .place > .row { position: relative; grid-area', '지도: 다섯 곳'],
  ['시각에 따라 낮으로 시작함', 'village.js', '    follow();\n  });', "    follow();\n    if (new Date().getHours() > 8) setTime('day');\n  });", '시각, 시간대'],
  ['시스템 색 설정을 따라감', 'village.css', '* { box-sizing', '@media (prefers-color-scheme: light) { :root[data-time="night"] { --page: #333; } }\n* { box-sizing', '시각, 시간대'],
  ['불빛 상태를 그림으로만 알림', 'village.js', "find('.light .state', place).textContent = on ? '켜짐' : '꺼짐';", '', '집별 불빛은'],
  ['불빛 aria가 바뀌지 않음', 'village.js', "find('.light', place).setAttribute('aria-pressed', String(on));", '', '집별 불빛은'],
  ['모두 끄기가 광장을 빠뜨림', 'village.js', "for (const place of places.values()) setLight(place, button.dataset.allLights === 'on');", "for (const [id, place] of places) if (id !== 'plaza') setLight(place, button.dataset.allLights === 'on');", '모두 끄기와'],
  ['안내 문구 한 글자가 다름', 'index.html', NOTICE, NOTICE.replace('가상 연출', '연출'), '안내 문구가'],
  ['카드에서만 이름표 일부가 숨음', 'village.css', '/* ── 카드 (기본) ── */', '@media (max-width: 40em) { .pin .who { display: none; } }', '지도와 카드의 글'],
  ['두 집의 아이콘이 같음', 'index.html', 'href="#i-lumen"', 'href="#i-record"', '아이콘, 외형으로'],
  ['좁은 화면에서 넘침', 'village.css', '.place > .row {', '.place > .row { min-width: 380px;', '작은 단추 없음: 375px$'],
  ['누르는 곳이 작음', 'village.css', '.light { position: relative;', '.light { min-height: 30px; max-height: 30px; align-self: center; position: relative;', '작은 단추 없음: 1280px$'],
  ['밤의 흐린 글자', 'village.css', '--soft: #c9bea9;', '--soft: #6f6a60;', '이상 .밤.'],
  ['낮의 흐린 글자', 'village.css', '--soft: #554b3d;', '--soft: #94886f;', '이상 .낮.'],
  ['포커스 테두리가 없음', 'village.css', 'outline: 3px solid var(--ring);', 'outline: none;', '포커스 테두리가 .*밤'],
  ['움직임 줄이기를 무시함', 'village.css', '@media (prefers-reduced-motion: reduce)', '@media (prefers-reduced-motion: none)', '움직임 줄이기에서는'],
  ['끝없는 움직임', 'village.css', '.house { transition', '@keyframes sway { to { transform: translateY(2px); } }\n.house { animation: sway 2s infinite alternate; transition', '가만히 두면'],
  ['조작이 0.4초 막힘', 'village.js', 'function setLight(place, on) {', 'function setLight(place, on) {\n      for (const end = performance.now() + 100; performance.now() < end;);', 'CPU를 4배'],
  ['JS가 꺼지면 이야기가 숨음', 'village.css', '.js .about { display: none; }', '.about { display: none !important; }', 'JS가 꺼져'],
  ['보안 정책이 빠짐', 'index.html', /<meta http-equiv="Content-Security-Policy"[^>]*>/, '', '보안 정책이'],
  ['바깥 그림을 부름', 'index.html', '</main>', '<img src="http://127.0.0.1:9/x.png" alt=""></main>', '한 바퀴 다 써도'],
  ['저장소에 상태를 남김', 'village.js', 'root.dataset.time = time;', "root.dataset.time = time; localStorage.setItem('t', time);", '한 바퀴 다 써도'],
  ['콘솔 오류', 'village.js', 'function setTime(time) {', "function setTime(time) {\n      console.error('x');", '한 바퀴 다 써도'],
  ['상태로 읽힐 표현', 'index.html', '소이 · 종이와 필름', '소이 · 온라인', '실제 상태로 읽힐'],
  ['개인 정보 형식', 'index.html', '쪽마다 네 번째 줄이', '문의 010-0000-0000. 쪽마다 네 번째 줄이', '개인 정보 형식'],
  ['카드의 집 그림이 사라짐', 'village.css', '/* ── 카드 (기본) ── */', '@media (max-width: 56.24em) { .js .place > .art { visibility: hidden; } }', '실제로 그려진다'],
  ['지도의 땅이 사라짐', 'village.css', '/* ── 카드 (기본) ── */', '.js .ground { opacity: 0; }', '실제로 그려진다'],
  ['지도의 땅이 바탕과 같은 색', 'village.css', '.ground .stars *', '.ground * { fill: none !important; stroke: none !important; }\n.ground .stars *', '실제로 그려진다'],
  ['상세 그림만 불이 꺼져 있음', 'village.js', 'dialog.dataset.lit = place.dataset.lit;', '', '상세 그림의 불빛'],
  ['이름표가 실제 상태처럼 읽힘', 'index.html', '조이 · 소리와 그림', '조이 · 지금 방송하는 중', '실제 상태로 읽힐'],
  ['상태 글이 낭독기에 알려지지 않음', 'index.html', ' role="status"', '', '접근성 이름'],
  ['닫기 단추의 포커스 테두리가 없음', 'village.css', '/* ── 상세 ── */', '#detail .close:focus-visible { outline: none; box-shadow: none; }', '포커스 테두리가 .*밤'],
  ['소품 그림이 서로 바뀜', 'index.html', '#p-lamp"/></svg>', '#p-mic"/></svg>', '소품 열두 개'],
  ['배경을 눌러도 닫히지 않음', 'village.js', 'if (event.target === dialog && pressedOutside) leave();', '', '배경을 누르면'],
  ['끌어서 놓으면 닫힘', 'village.js', ' && pressedOutside', '', '배경을 누르면'],
  ['상세가 중간부터 보임', 'village.js', "find('.body', dialog).scrollTop = 0;", '', '맨 위부터'],
  ['Ctrl 누르기를 가로챔', 'village.js', 'if (event.ctrlKey || event.metaKey || event.shiftKey) return;', '', '맨 위부터'],
  ['JS가 꺼지면 링크가 헛돎', 'index.html', '<div class="about" id="radio">', '<div class="about">', 'JS가 꺼져'],
  ['바로 열면 포커스가 상세 밖에 있음', 'village.js', "for (const place of places.values()) find('.about', place).removeAttribute('id');", '', '주소로 바로 열면'],
  ['강제 색에서 눌림이 안 보임', 'village.css', '(forced-colors: active)', '(forced-colors: none)', '강제 색'],
  ['낮은 화면에서 제목이 밀림', 'village.css', 'min(15rem, 30vh)', '15rem', '낮은 가로'],
  ['용량 초과', 'village.css', '* { box-sizing', `/*${'x'.repeat(200000)}*/\n* { box-sizing`, '300KB'],
  // v1.1 산책 모델: 브라우저 없이 본다
  ['광장 둘레의 이음매에서 튐', 'walk.js', '(s % length + length) % length', 's', '^낮$', 'walk'],
  ['밀린 시간을 한꺼번에 따라잡음', 'walk.js', 'ms = Math.min(ms, MAX_STEP);', '', '한 시간을 건너뛰어도', 'walk'],
  ['시간이 거꾸로 흐름', 'walk.js', ' || ms <= 0', '', '0, 음수', 'walk'],
  ['같은 쌍이 금세 또 이야기함', 'walk.js', 'PAIR_GAP = 60000', 'PAIR_GAP = 20000', '^(낮|밤)$', 'walk'],
  ['같은 대사가 금세 또 나옴', 'walk.js', 'TALK_GAP = 150000', 'TALK_GAP = 61000', '^(낮|밤)$', 'walk'],
  ['한 자리에 둘이 섬', 'walk.js', 'people.every((p) => p.spot !== id)', 'true', '^(낮|밤)$', 'walk'],
  ['기다리다 갇힘', 'walk.js', '!(p.keptBy && p.stood < PATIENCE)', '!p.keptBy && random() < 0.002', '^낮$', 'walk'],
  ['길 밖으로 걸음', 'walk.js', 'LANE = 6;', 'LANE = 30;', '^낮$', 'walk'],
  ['집에서 집으로 곧장 감', 'walk.js', "legs.push({ path, from: s, to: 0 }); s = gates[path]; path = 'plaza';", "s = gates[path]; path = 'plaza';", '^낮$', 'walk'],
  ['같은 씨앗인데 결과가 다름', 'walk.js', 'return ((t ^ (t >>> 14)) >>> 0) / 4294967296;', 'return Math.random();', '같은 씨앗', 'walk'],
  ['밤을 누르면 순간 이동함', 'walk.js', "else if (p.mode !== 'talk') gather(p);", "else if (p.mode !== 'talk') { gather(p); p.x = spots[p.spot].x; p.y = spots[p.spot].y; }", '걷는 중에 밤이', 'walk'],
  ['등을 돌리고 이야기함', 'walk.js', 'b.face = -a.face;', 'b.face = a.face;', '^(낮|밤)$', 'walk'],
  ['대화한 뒤 떠나지 않음', 'walk.js', '700 + i * between(500, 2200)', '20000', '5초 안에', 'walk'],
  ['말풍선 계산이 이름표를 무시함', 'walk.js', 'covered(l, t, hard) * 1000 + ', '', '이름표와 단추는', 'walk'],
  // v1.1 화면
  ['산책이 멈추지 않음', 'stroll.js', '!paused && ', '', '지도: 산책 멈추기는', 'stroll'],
  ['상세를 열어도 산책이 돎', 'stroll.js', '!dialog.open && ', '', '상세를 열면 멈추고', 'stroll'],
  ['가려진 탭에서도 산책이 돎', 'stroll.js', '!document.hidden && ', '', '탭이 가려지면', 'stroll'],
  ['안 보여도 산책이 돎', 'stroll.js', ' && onScreen', '', '스크롤되면 멈추고', 'stroll'],
  ['낮·밤을 누르면 멈춤이 풀림', 'stroll.js', 'else walk.setTime(root.dataset.time);', 'else { walk.setTime(root.dataset.time); paused = false; settle(); }', '사용자가 멈춘 상태는', 'stroll'],
  ['단추 글자가 바뀌지 않음', 'stroll.js', "toggle.textContent = paused ? '산책 다시 시작' : '산책 멈추기';", '', '44px 이상이고', 'stroll'],
  ['움직임 줄이기에서도 걸음', 'stroll.js', '!calm.matches && ', '', '지도: 자리에 선 채', 'stroll'],
  ['고정된 대화가 다른 사람의 것', 'stroll.js', 'said.get(STILL[root.dataset.time])', 'said.get(STILL.night)', '지도: 자리에 선 채', 'stroll'],
  ['멈춘 이유가 보이지 않음', 'village.css', '.js #stroll-still { display: block; }', '', '이유를 글로', 'stroll'],
  ['사라진 단추의 포커스를 잃음', 'stroll.js', "if (calm.matches && !toggle.checkVisibility()) reason.focus", "if (false) reason.focus", '단추 대신', 'stroll'],
  ['산책이 낮·밤을 바꿈', 'stroll.js', '    walk.step(ms);', "    walk.step(ms);\n    if (walk.talk) root.dataset.time = 'night';", '산책 말고는', 'stroll'],
  ['말풍선이 포커스를 가져감', 'stroll.js', 'bubble.hidden = false;', 'bubble.hidden = false; bubble.tabIndex = -1; bubble.focus();', '산책 말고는', 'stroll'],
  ['캐릭터가 누르기를 막음', 'village.css', 'overflow: hidden; pointer-events: none;', 'overflow: hidden;', '지도: 캐릭터는 누를 수', 'stroll'],
  ['등불 뒤의 사람이 앞에 그려짐', 'stroll.js', '(p.y < 502 ? 1 : 6)', '6', '등불 기둥 뒤로', 'stroll'],
  ['겹쳐 그린 등불이 꺼지지 않음', 'village.css', '[data-lit="off"]) :is(.fore,', '[data-lit="none"]) :is(.fore,', '겹쳐 그린 곳도', 'stroll'],
  ['캐릭터 그림이 사라짐', 'village.css', '.walker svg { display: block;', '.walker svg { opacity: 0;', '지도: 캐릭터마다', 'stroll'],
  ['두 캐릭터의 윤곽이 같음', 'stroll.js', '  measure();\n  draw(0);\n  settle();', "  find('[data-who=lumen] .torso').replaceChildren(...find('[data-who=record] .torso').cloneNode(true).childNodes);\n  measure();\n  draw(0);\n  settle();", '지도: 캐릭터마다', 'stroll'],
  ['산책 공간이 첫 카드를 밀어냄', 'village.css', 'clamp(12.5rem, 34svh, 16.5rem)', '32rem', '첫 카드가', 'stroll'],
  ['가상 연출 안내가 없음', 'index.html', '<p id="stroll-note">캐릭터 이동·대화는 가상 연출입니다</p>', '<p id="stroll-note"></p>', '44px 이상이고', 'stroll'],
  ['말이 너무 빨리 사라짐', 'stroll.js', 'Math.max(3200, 1400 + text.length * 125)', '1500', '읽을 시간이', 'stroll'],
  ['말풍선이 원본과 다름', 'stroll.js', "find('.said', bubble).textContent = text;", "find('.said', bubble).textContent = text.slice(0, 9);", '읽을 시간이', 'stroll'],
  ['대사가 마크업으로 들어감', 'stroll.js', "find('.said', bubble).textContent = text;", "find('.said', bubble).innerHTML = text;", '원본 글 하나', 'stroll'],
  ['움직이는 글이 낭독됨', 'index.html', '<div class="stroll" aria-hidden="true">', '<div class="stroll">', '화면 낭독기에는', 'stroll'],
  ['말풍선이 알림으로 울림', 'index.html', '<p class="bubble" hidden>', '<p class="bubble" aria-live="polite" hidden>', '화면 낭독기에는', 'stroll'],
  ['JS가 꺼져도 빈 산책 공간이 보임', 'village.css', 'html:not(.js) .stroll { display: none; }', '', 'JS가 꺼져', 'stroll'],
  ['말풍선이 화면 밖으로 나감', 'walk.js', 'Math.min(Math.max(wish, bounds.left), Math.max(bounds.left, bounds.right - width))', 'wish', '가리지 않는다: 320px$', 'stroll'],
  ['말풍선이 집 이름표를 가림', 'stroll.js', 'if (!small) {', 'if (false) {', '가리지 않는다: 900px$', 'stroll'],
  ['말풍선이 말하는 사람을 가림', 'walk.js', 'tip.y - gap - height', 'tip.y - height + 14', '가리지 않는다: 1280px$', 'stroll'],
  ['캐릭터 이름표가 흐림', 'village.css', 'white-space: nowrap; font: 700 .6875rem/1.35 var(--sans); color: var(--ink);', 'white-space: nowrap; font: 700 .6875rem/1.35 var(--sans); color: var(--edge);', '글자가 뚜렷하다 .밤.', 'stroll'],
  ['새로 고칠 때마다 산책이 다름', 'stroll.js', 'seed: 8', 'seed: Math.random() * 1e9', '산책 스크립트도', 'stroll'],
  // 별도 세션 검토가 시험을 통과시킨 결함 열 개와, 검토로 고친 두 가지
  ['뒤로 걸음', 'stroll.js', 'scaleX(${p.face})', 'scaleX(${-p.face})', '지도: 낮이 되면 걷고', 'stroll'],
  ['두 다리가 같은 쪽으로 흔들림', 'stroll.js', 'rotate(${(swing * 24).toFixed(1)}deg)', 'rotate(${(swing * -24).toFixed(1)}deg)', '지도: 낮이 되면 걷고', 'stroll'],
  ['앞사람이 뒷사람 뒤에 그려짐', 'stroll.js', 'q.y < p.y || (q.y === p.y && q.id < p.id)', 'q.y > p.y || (q.y === p.y && q.id < p.id)', '지도: 낮이 되면 걷고', 'stroll'],
  ['폭을 바꾸면 말풍선이 옛 자리에 남음', 'stroll.js', "for (const bubble of bubbles) bubble.dataset.key = '';", '', '말하는 중에 멈추고', 'stroll'],
  ['멈춘 채 폭을 바꾸면 캐릭터가 옛 자리에 남음', 'stroll.js', 'measure(); draw(0); }).observe(layer)', 'measure(); if (frame) draw(0); }).observe(layer)', '말하는 중에 멈추고', 'stroll'],
  ['산책 공간에서 루멘 스튜디오가 사라짐', 'village.css', '.strip .lumen { transform: translate(937px, 470px) scale(.37); }', '.strip .lumen { transform: translate(1400px, 470px) scale(.37); }', '집 네 곳이 보이고', 'stroll'],
  ['불을 꺼도 산책 공간의 집은 켜져 있음', 'village.css', '.stage:has([data-place="record"][data-lit="off"]) .strip .record', '.stage:has([data-place="record"][data-lit="none"]) .strip .record', '집 네 곳이 보이고', 'stroll'],
  ['걷는 속도가 1.7배', 'walk.js', 'record: 40, radio: 46, lumen: 37, observatory: 42', 'record: 70, radio: 74, lumen: 68, observatory: 72', '오래 돌려도', 'walk'],
  ['상세를 열면 같은 id가 둘', 'village.js', "for (const part of art.querySelectorAll('[id]')) part.removeAttribute('id');", '', '같은 id가', 'stroll'],
  ['광장에 마우스를 올려도 등불은 떠오르지 않음', 'village.css', '.stage:has([data-place="plaza"] .open:is(:hover, :focus-visible)) .fore { --lift: -5px; }', '', '겹쳐 그린 등불도', 'stroll'],
  ['낮은 화면에서 첫 카드가 밀려남', 'village.css', '@media (max-height: 32em) and (min-width: 23em)', '@media (max-height: 1em) and (min-width: 23em)', '첫 화면에 첫 카드', 'stroll'],
  ['움직임 줄이기를 끄면 포커스를 잃음', 'stroll.js', "if (!calm.matches && !reason.checkVisibility()) toggle.focus", "if (false) toggle.focus", '단추 대신', 'stroll'],
];

const [first = 1, last = DEFECTS.length] = process.argv.slice(2).map(Number);
const site = path.join(ROOT, '.tmp', `defect-${first}`); // 나눠서 함께 돌려도 섞이지 않는다
let missed = 0, ran = 0;
for (const [name, file, from, to, watcher, suite = 'village'] of DEFECTS.slice(first - 1, last)) {
  await rm(site, { recursive: true, force: true });
  await mkdir(site, { recursive: true });
  for (const f of SITE_FILES) await cp(path.join(ROOT, f), path.join(site, f));
  const before = await readFile(path.join(site, file), 'utf8');
  const after = before.replace(from, () => to);
  if (after === before) { console.log(`?? 넣지 못함: ${name}`); missed++; continue; }
  await writeFile(path.join(site, file), after);
  const r = spawnSync(process.execPath, ['--test', '--test-timeout=150000', '--test-reporter=tap', `--test-name-pattern=${watcher}`, `tests/${suite}.test.mjs`], { cwd: ROOT, env: { ...process.env, SITE_DIR: site }, encoding: 'utf8' });
  const failed = [...r.stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1]).find((n) => new RegExp(watcher).test(n));
  const why = r.stdout.match(/^\s*error: (?:\|-\n\s*)?(.*)$/m)?.[1] ?? '';
  ran++;
  if (!failed) missed++;
  console.log(`${failed ? '잡음  ' : '놓침!!'} ${name} → ${failed ?? watcher}${failed ? ` | ${why.slice(0, 90)}` : ''}`);
}
await rm(site, { recursive: true, force: true });
console.log(`결함 ${ran}개 가운데 ${ran - missed}개를 잡음, 놓침 ${missed}개`);
process.exitCode = missed ? 1 : 0;
