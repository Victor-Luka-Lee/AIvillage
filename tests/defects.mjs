// 시험이 정말 결함을 잡는지 본다: 전시 파일의 사본에 결함을 하나씩 넣고, 맡은 시험이 실패하는지 확인한다.
// 사용: node tests/defects.mjs [시작 번호] [끝 번호]  (전체가 길면 나누어 순서대로 돌린다)
import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, SITE_FILES } from './serve.mjs';

const NOTICE = '이 마을은 가상 연출 전시이며 실제 AI 활동이나 접속 상태를 표시하지 않습니다.';
// [결함, 파일, 바꿀 곳, 바꾼 값, 잡아야 하는 시험]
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
  ['용량 초과', 'village.css', '* { box-sizing', `/*${'x'.repeat(200000)}*/\n* { box-sizing`, '300KB'],
];

const [first = 1, last = DEFECTS.length] = process.argv.slice(2).map(Number);
const site = path.join(ROOT, '.tmp', 'defect');
let missed = 0, ran = 0;
for (const [name, file, from, to, watcher] of DEFECTS.slice(first - 1, last)) {
  await rm(site, { recursive: true, force: true });
  await mkdir(site, { recursive: true });
  for (const f of SITE_FILES) await cp(path.join(ROOT, f), path.join(site, f));
  const before = await readFile(path.join(site, file), 'utf8');
  const after = before.replace(from, () => to);
  if (after === before) { console.log(`?? 넣지 못함: ${name}`); missed++; continue; }
  await writeFile(path.join(site, file), after);
  const r = spawnSync(process.execPath, ['--test', '--test-timeout=150000', '--test-reporter=tap', `--test-name-pattern=${watcher}`, 'tests/village.test.mjs'], { cwd: ROOT, env: { ...process.env, SITE_DIR: site }, encoding: 'utf8' });
  const failed = [...r.stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1]).find((n) => new RegExp(watcher).test(n));
  const why = r.stdout.match(/^\s*error: (?:\|-\n\s*)?(.*)$/m)?.[1] ?? '';
  ran++;
  if (!failed) missed++;
  console.log(`${failed ? '잡음  ' : '놓침!!'} ${name} → ${failed ?? watcher}${failed ? ` | ${why.slice(0, 90)}` : ''}`);
}
await rm(site, { recursive: true, force: true });
console.log(`결함 ${ran}개 가운데 ${ran - missed}개를 잡음, 놓침 ${missed}개`);
process.exitCode = missed ? 1 : 0;
