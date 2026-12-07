# v1.2.2 G마켓 추천 buybox 수정 — 검증 기록 (2026-12-07)

상태: **로컬 후보**. 원격 Push·태그·Release·스토어 게시 없음. 학교 PC 시험 미실시(별도 승인 대기).

## 1. 문제와 원인

- 증상: 학교 PC(다른 G마켓 계정, 큰 장바구니)에서 v1.2.1 G마켓 가져오기 → "장바구니 일부를 읽지 못해 적용하지 않았습니다.", 저장 0, 실패 기록 누적(가져오기 요청 5회 = 실패 기록 5건).
- 저장소 기록: `coverage.items` 79(선택·미선택 전체 판독 줄), `unread` 5(읽지 못한 위치 5곳).
- 읽기 전용 진단 gm-diag-5.3(Codex SAFE): 실제 `extract()` 의 unread 5건이 모두 '장바구니 제어가 든 buybox 영역이 있는 주문 항목', 화면의 추천 buybox 5곳(판매자 묶음 5 선택 상품, 25·30·39·52 미선택 상품)과 일치.
- 원인: 주문 항목(`li.order--idx`) 직속 추천 영역("같은 상품 중 배송비 포함 최저가!") 안의 상품 링크(`a[href*=goodscode]`)가 `RC_BUYBOX_CONTROLS` 에 걸려 그 주문 항목 전체 unread → 가져오기 전체 incomplete. 선택 상품 1개(45,310원)도 이 때문에 누락.

## 2. 수정 (b516574, `content/extractors/gmarket.js` +27/-1)

- `rcRecoBuybox(box, order, items)` — 아래를 모두 만족하는 직속 buybox 1개만 장바구니 제어 검사에서 뺀다(그 영역은 기존처럼 ignored, 상품·썸네일·경로 밖 판정에 쓰지 않음).
  - 위치: `box.parentElement === order`, `div.item` 정확히 1개, 그 뒤, 주문 항목의 `.box__buybox` 1개.
  - 구조: `div.section.box__buybox > [div.box__buybox-item > [span.text__title > [strong](‘같은 상품 중 배송비 포함’으로 시작), a.link__item-info(goodscode) > [div.box__item-image, div.box__price]], button.button__cart > [span.text]]`.
  - 버튼 문구 `옵션선택` | `장바구니 담기`, 링크 1·버튼 1, 금지 요소(`input·select·textarea·form·iframe·[role]·aria 상태·contenteditable·dl/dt/dd·ul/ol/li·div.item 계열·span.item_name·중첩 buybox`) 없음.
  - 익명 class(c*)·버튼 type 속성은 조건에 쓰지 않음(type 은 실측 미확인, 추출기는 클릭하지 않음).
- 그 밖 buybox 는 기존 규칙 4 그대로. `div.item` 판독(체크·수량·가격·옵션)·배송비·11번가 추출기·저장 형식·저장 키 변경 없음.
- Codex 독립 검증 PASS. Low(주문 항목 직속 자식 전체 정확 일치 미요구)는 사용자 결정으로 보류 — 실제 DOM 에 `[안내 div, div.item, 추천 buybox]` 가 있어 엄격화하면 정상 장바구니를 막음(RB-N 으로 고정).

## 3. 자동 시험 (`tests/unit/gmarket-reco-buybox.test.js`)

| 시험 | 내용 | 수정 전(v1.2.1 코드) | 수정 후 |
|---|---|---|---|
| RB-R1 | 선택 상품 + 추천(두 버튼·가격 strong 두 형태) → complete, 추천 제외 | 실패 | 통과 |
| RB-R2 | 미선택 상품 + 추천 → complete, selected:false | 실패 | 통과 |
| RB-R3 | 학교 PC 재현(묶음 52·줄 79·추천 5곳) → unread 0, 선택 5행 319,200 + 배송비 2행 6,000 = 325,200 | 실패(unread 5 — 실제와 같음) | 통과 |
| RB-R4 | R3 를 실제 팝업→조정자→편집기 Excel: 7행·325,200, 실패 기록 없음 | 실패(실제와 같은 팝업 문구) | 통과 |
| RB-C | 반례 24건(위치·제어·링크·버튼·구조) → incomplete, 사유 buybox | 통과 | 통과 |
| RB-C2 | 추천 링크 코드 = 실제 줄 코드 → 중복 없음 | 실패 | 통과 |
| RB-C3 | 기존 규칙 4(단순 링크·제어 buybox incomplete, 제어 없는 buybox 무시) 유지 | 통과 | 통과 |
| RB-N | 실제 `[안내, 상품, 추천]`·`[상품, 추천, 안내]` 정상, 안내 영역 버튼·상품 링크·수량 입력 → incomplete | (b516574 이후 추가, 회귀 고정) | 통과 |

- RED 기록: `C:\eduf-g0\release-evidence\reco-buybox-red.txt`(ffaefae 시점 5 실패).
- 전체 회귀(v1.2.2 버전 변경 후, `npm test`): **2342 중 2340 통과**, 실패 2 = D5·P2DE-Q3-EXCEL(v1.2.0·v1.2.1 과 같은 기존 실패, 이번 버전 미포함 기능). 신규 회귀 0. 기록 `C:\eduf-g0\release-evidence\v122-candidate-full.txt`.
  - v1.2.1(2334) 대비 +8: 추천 buybox 시험 8건(RB-R1~R4·C·C2·C3·N). 버전 시험은 1건 그대로(내용만 1.2.2).

## 4. 실제 Chrome 시험 — 개발 PC (b516574, 사용자 수행)

- 기록: `C:\eduf-g0\release-evidence\v1.2.2-reco-buybox-chrome-test.md`.
- 격리 프로필 `C:\eduf-g0\gm-profile-reco`, 압축해제 `C:\eduf-g0\reco-fixed\edu-fine-helper-reco-b516574`(26파일 SHA256SUMS 일치), Chrome 158.0.8127.90.
- 개발 계정 실제 장바구니: 상품 9행(수량 24), 추천 buybox 1곳(선택 상품, `옵션선택`), 유료 배송비 4건 13,300, 무료 2묶음.
- 결과 PASS: 판독 불가 0 → 가져오기 1회 → 편집기 13행 167,660원, 실패 기록 0 → Excel 14행(15,460÷3 → 5,153×2 + 5,154×1) 167,660원, 추천 상품 중복·혼입 없음.

## 5. 검증 범위 구분

| 구분 | 확인 | 미확인 |
|---|---|---|
| 자동 시험(합성) | 학교 PC 구성·버튼 2종·선택/미선택·반례 | 실제 브라우저 |
| 실제 Chrome(개발 계정, b516574) | `옵션선택` 유형·선택 상품·가져오기→편집기→Excel | `장바구니 담기` 유형, 미선택 상품 추천, 학교 계정 장바구니 |
| v1.2.2 후보 패키지 실제 확인 | (예정) | — |
| 학교 PC 재시험(v1.2.2 후보, 격리 프로필) | (예정, 별도 승인) | — |

## 6. v1.2.2 후보

- 버전 변경: `manifest.json`·`package.json`·`package-lock.json`(루트 2곳) 1.2.2, `README.md` 제목·G마켓 추천 영역 안내 1줄, `tests/unit/v120-integration.test.js` 버전 시험(1.2.2 > 1.2.1 > 1.2.0 > 1.1.2).
- 후보 커밋·전체 회귀·ZIP SHA-256: `C:\eduf-g0\release-artifacts\v1.2.2-candidate\` 의 기록 참고(태그 예정 커밋 = ZIP 생성 기준 커밋).
