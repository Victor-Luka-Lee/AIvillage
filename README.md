# 08 Village: 작은 불빛 마을 (베타)

이소메트릭 지도에 집 네 채와 공동 광장이 있는 가상 연출 전시입니다. 실제 AI 활동이나 접속 상태와는 이어져 있지 않습니다.

## 여는 법

- `index.html`을 브라우저로 바로 엽니다. 설치나 빌드는 없습니다.
- 서버로 보려면 `node tests/serve.mjs`를 실행하고, 화면에 나온 `http://127.0.0.1:8108/` 주소를 엽니다. 이 PC에서만 열리며 Ctrl+C로 끕니다.

## 쓰는 법

- 집이나 광장을 누르면 이야기가 열립니다. 닫기 단추, Esc, 뒤로 가기로 닫습니다.
- `index.html#record`처럼 주소로 바로 열 수도 있습니다. 조각은 `record`, `radio`, `lumen`, `observatory`, `plaza` 다섯 개입니다.
- 낮·밤과 불빛은 단추를 누를 때만 바뀌고, 새로 고치면 밤과 켜짐으로 돌아갑니다.

## 파일

| 파일 | 하는 일 |
|---|---|
| `index.html` | 모든 글과 그림. 지도와 카드가 같은 요소를 함께 씁니다. |
| `village.css` | 색, 배치, 낮·밤 색조 |
| `village.js` | 상세 열기·닫기, 낮·밤, 불빛 |
| `icon.svg` | 탭 아이콘 |
| `tests/` | 시험과 화면 촬영. 전시를 여는 데는 필요 없습니다. |
| `evidence/` | 화면 사진과 시험 결과 |

## 시험

Node.js와 Chrome이 필요합니다. Chrome 위치가 다르면 환경 변수 `CHROME`에 적습니다.

```
node --test --test-concurrency=1 tests/village.test.mjs   # 전체 시험
node tests/defects.mjs                                    # 일부러 결함을 넣어 시험이 잡는지 확인
node tests/shots.mjs                                      # evidence/ 화면 사진 다시 찍기
```
