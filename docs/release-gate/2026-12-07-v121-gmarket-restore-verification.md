# 배포 검증 — v1.2.1 후보: G마켓 가져오기 복구 (2026-12-07)

이 문서는 v1.2.1 배포 게이트 문서다. 공식 v1.2.0 이후 변경 범위, 자동 시험, 실제 업무 검증(G1~G4), 독립 검증, 잔여 위험을 기록한다.
실제 상품명·판매자명·URL·상품 코드·주문번호·개인정보는 적지 않는다(금액·개수만).

## 1. 기준

| 항목 | 값 |
|---|---|
| 공식 배포 | v1.2.0 — 태그 `v1.2.0` = `a45525f`, Release ZIP `edu-fine-helper-v1.2.0.zip` SHA-256 `30c693c7…c141`(24 파일). 변경하지 않는다 |
| 개발 브랜치 | `feat/gmarket-restore` — `dcaf03e`(= `release/1.2`, v1.2.0 태그 뒤 문서 커밋) 기준 |
| 검증한 제품 코드 | **`8808344`** (88083449315e20caa9f5df438f6cab067f2f60f5) — 자동 시험·Codex 검증·실제 G1~G4 모두 이 코드 |
| 실제 시험 설치본 | `C:\eduf-g0\gm-fixed\edu-fine-helper-gm-8808344` (`git archive 8808344` 확장 파일 26개, 체크섬 `C:\eduf-g0\gm-fixed\SHA256SUMS-8808344.txt` 26/26 일치), 전용 프로필 `C:\eduf-g0\gm-profile` |
| manifest 버전 | 검증 시점 `1.2.0`(버전 변경은 배포 후보 단계에서 별도 커밋) |

## 2. 변경 범위 (v1.2.0 태그 → 8808344)

`git diff --stat v1.2.0..8808344`: 20 파일. 문서 커밋 `dcaf03e`(LICENSE.md·SECURITY.md·README 이용 조건·Issue 양식, 제품 코드 무변경)와 G마켓 복구 커밋 21개다.

| 파일 | 변경 | 비고 |
|---|---|---|
| `content/extractors/gmarket.js` | 실제 장바구니 구조 판독 `extractReal`, 과거 휴리스틱은 `extractLegacyForTests`(시험 전용) | 가격 표시 판정, 옵션 줄 별도, 묶음 배송비(footer), 썸네일 보조 링크 예외, 라벨·무료 정확 일치 |
| `popup/popup.js` · `popup/popup.html` | G마켓 정책 `blocked` → `enabled`, 안내 문구 | 차단 분기 코드는 유지 |
| `editor/editor.js` | G마켓 안내 문구(일시 중단 제거), Excel C-1 분할 안내 | 표시 조건·저장 데이터 불변 |
| `shared/utils.js` | Excel C-1: G마켓 상품의 총금액이 수량으로 나누어떨어지지 않으면 Excel 2행 분할 | `normalizeItem`·저장 형식·5열 형식 불변. 11번가·직접 추가·배송비 행은 그대로 |
| `manifest.json` | description 문구만 | 권한·호스트·버전 불변 |
| `README.md` | G마켓 안내·이용 조건 절 | |
| `LICENSE.md` · `SECURITY.md` · `.github/ISSUE_TEMPLATE/*` | `dcaf03e` 문서 | 제품 코드 아님 |
| `tests/unit/*` | G마켓 시험 추가·차단 단언 갱신 | |

변경 없음(확인): `content/extractors/elevenst.js`, `content/extractors/base.js`, `content/content.js`, `shared/store.js`, `shared/coordinator.js`, `background.js`, `vendor/*`, `icons/*`, `editor/editor.html`·`editor.css`, `popup/popup.css`.
→ 11번가 판독·공통 저장 처리·저장 형식은 v1.2.0 과 같다.

## 3. 자동 시험 (8808344)

| 시험 | 결과 |
|---|---|
| G마켓·11번가 대상 묶음(gmarket-*, p2-safety-gmarket-block, hotfix-v112, v120-integration, srv1-internal-error, elevenst-*, p2-2c-extract, editor-ui, release-fix-v112-shipping) | 467/467 통과 |
| 전체 회귀 `node --test "tests/unit/**/*.test.js"` | 2334건 중 2332 통과, 실패 2 |
| 실패 2건 | `p2-2-identity-r2` D5, `p2-2de-design` P2DE-Q3-EXCEL — v1.2.0 태그 트리에서도 같은 2건이 실패(두 파일 668건 중 666 통과)하는 출시 제외 기존 항목. 새 실패 없음 |

검증 항목별 시험:

| 항목 | 시험 |
|---|---|
| 상품·옵션 판독 | GMR-1, GMR-10(실제 구조: 상품 8·유료 배송비 4행 13,300원·총 122,350원) |
| 유료·무료 배송비 | GMR-2, GMR-3, GMR-3b, GMR-11, GMR-11b |
| 썸네일 링크 예외 | GMR-10b(반례 13종) |
| 확인 불가 시 저장 안 함(fail-closed) | GMR-3, GMR-4, GMR-7~7g, GMR-8, GMR-E3, GMR-E5 |
| 재가져오기 중복 방지 | GMR-E1(3회) |
| 사용자 수정값 보존 | GMR-E2, GMR-E4 |
| Excel C-1 분할 | GMR-9 |
| 11번가·공통 저장 | elevenst-*, hotfix-v112, v120-integration, release-fix-v112-shipping |

## 4. 실제 업무 검증 (사용자 수행, 8808344, 전용 프로필)

| 단계 | 결과 | 내용 |
|---|---|---|
| G1 | PASS | 실제 G마켓 장바구니 첫 가져오기 성공(상품·옵션 8행, 유료 배송비 4행 13,300원, 무료배송 1묶음은 배송비 행 없음, 총 122,350원) |
| G2 | PASS | 같은 장바구니 3회 가져오기 — 중복 없음. 사용자가 고친 품명·규격 보존 |
| G3 | PASS | Excel 13행, 총액 122,350원 일치. 15,460원 상품(수량으로 나누어떨어지지 않음)이 2행으로 나뉘고 금액 보존 |
| G4 | PASS | 실제 에듀파인 업로드 성공, 13개 항목·122,350원 모두 일치 |

이력: bbbae0d 의 첫 G1 은 안전 차단(판독 불완전 → 저장 0건)으로 FAIL. 개인정보 없는 읽기 전용 진단(gm-diag-3.2·4.1)으로 원인 3개(썸네일 링크, 라벨 '묶음배송비 적용 중', 무료 문구 '무료배송')를 찾아 6730605·8808344 에서 고쳤다(Codex PASS).

시험 표식 `[G2검증]`: 저장소 추적 파일 전체·검증 이력 커밋·시험 설치본에 없음. 전용 시험 프로필의 개발 확장 저장소에만 있다. 실제 품의 데이터는 수정하지 않았다.

## 5. 독립 검증

| 검증 | 결과 |
|---|---|
| Codex P0-2~P0-5 | 최종 PASS(bbbae0d) |
| Codex G1 수정(6730605) | FAIL(Medium 무료 구조, Low 라벨 공백) → 보완 |
| Codex G1 보완(8808344) | PASS — Critical·High·Medium 0 |
| Codex 배포 전 최종(이 문서) | 7절 |

## 6. 잔여 위험

- aria-busy(갱신 중) 표시 검사가 실제 판독 경로 배송비에 없다(Codex Low·PLAUSIBLE, 실제 사용 여부 미확인). 실제 관측 시 Medium 으로 올려 그 묶음 배송비만 unknown 처리하는 보완을 권고받음.
- 판독 규칙은 현재 G마켓 구조·문구에 정확히 맞춘 것이다. G마켓이 구조·문구를 바꾸면 저장하지 않거나 배송비가 '확인 필요'가 된다(잘못 저장하는 쪽이 아니라 막는 쪽).
- 실제 업무 검증은 장바구니 1개(상품 8행·5묶음) 기준이다.
- vendored SheetJS 0.18.5 는 자동 취약점 탐지 밖(수동 추적, v1.2.0 과 같음).

## 7. 배포 전 최종 독립 검증

(Codex 결과 기록 예정)
