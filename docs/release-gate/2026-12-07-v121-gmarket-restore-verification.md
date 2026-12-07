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
| manifest 버전 | 검증 시점 `1.2.0` → 배포 후보 커밋 `be4e806` 에서 `1.2.1`(8절) |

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

시험 표식 `[G2검증]`: 제품·시험 트리, `8808344` 까지의 이력, 시험 설치본, v1.2.1 후보 ZIP 에 없음(이 검증 문서의 설명 문구 제외). 전용 시험 프로필의 개발 확장 저장소에만 있다. 실제 품의 데이터는 수정하지 않았다.

## 5. 독립 검증

| 검증 | 결과 |
|---|---|
| Codex P0-2~P0-5 | 최종 PASS(bbbae0d) |
| Codex G1 수정(6730605) | FAIL(Medium 무료 구조, Low 라벨 공백) → 보완 |
| Codex G1 보완(8808344) | PASS — Critical·High·Medium 0 |
| Codex 배포 전 최종(이 문서) | PASS — 7절 |

## 6. 잔여 위험

- aria-busy(갱신 중) 표시 검사가 실제 판독 경로 배송비에 없다(Codex Low·PLAUSIBLE, 실제 사용 여부 미확인). 실제 관측 시 Medium 으로 올려 그 묶음 배송비만 unknown 처리하는 보완을 권고받음.
- 판독 규칙은 현재 G마켓 구조·문구에 정확히 맞춘 것이다. G마켓이 구조·문구를 바꾸면 저장하지 않거나 배송비가 '확인 필요'가 된다(잘못 저장하는 쪽이 아니라 막는 쪽).
- 실제 업무 검증은 장바구니 1개(상품 8행·5묶음) 기준이다.
- vendored SheetJS 0.18.5 는 자동 취약점 탐지 밖(수동 추적, v1.2.0 과 같음).

## 7. 배포 전 최종 독립 검증 (Codex, 2026-12-07)

**PASS** — 제품 코드 `8808344`·문서 `0f0d208` 범위, Critical 0 / High 0 / Medium 0.

- 변경 범위: 제품 변경은 gmarket.js·popup·editor 문구/C-1 안내·utils.js(C-1 `inspect`·`exportRows`)·manifest description 에 한정. 11번가 판독, 저장 키·요청 처리·마이그레이션, `normalizeItem`, 권한·호스트·key/update_url 부재 불변.
- 기능: 상품·옵션, 유료·무료 배송비, 썸네일 예외, fail-closed(불완전 판독은 품목 적용 0 — 저장소 진단 기록은 남을 수 있음), 재가져오기 3회 불변, 사용자 수정 보존, C-1 이 시험과 코드로 고정됨.
- 업데이트: onInstalled 는 저장소를 초기화하지 않음. 같은 확장 ID(같은 폴더 교체·다시 로드)라면 저장소 호환. **이전에 저장된 G마켓 비배송 품목도 C-1 이 적용되어 새 Excel 행 수가 달라질 수 있음**(저장 값·합계 불변) → 출시 노트에 명시.
- D5·P2DE-Q3-EXCEL: Codex 가 v1.2.0 태그 트리에서 독립 재현(668/666/2). 출시 제외 기존 항목.
- v1.2.0 ZIP 재생성 SHA-256 일치 확인.
- Low(문서): ① `[G2검증]` 문구 범위 → 4절 정정, ② `v120-integration` D 절 주석 '차단 유지' → `be4e806` 에서 정정, ③ 이 절 기록 → 이 커밋.
- 배포 조건: 버전 네 곳 1.2.1 일치·버전 시험 갱신, 출시 노트(G마켓 재개·fail-closed·C-1 기존 행 영향·검증 범위·aria-busy), ZIP 파일 목록·LICENSE.md 정책 확정, 최종 커밋에서 archive 재생성·SHA256SUMS → 8절.

## 8. v1.2.1 배포 후보 (로컬, 예비 — 9절 최종 패키지로 대체)

> 아래 25파일 ZIP(`be4e806` 기준)은 예비 후보다. 사용자 결정(2026-12-07)으로 `SECURITY.md` 를 포함한 26파일 ZIP 을 태그 예정 커밋에서 다시 만든다(9절). Codex 패키지 확인 Low L-PKG-DOC-1(README 의 `SECURITY.md` 상대 링크가 ZIP 에서 끊김)은 이것으로 해소한다.

| 항목 | 값 |
|---|---|
| 버전 커밋 | `be4e806`(전체 회귀 2334 중 2332 통과, 실패 D5·P2DE-Q3-EXCEL 2건만 — 8808344 와 같음) — manifest·package.json·package-lock 루트·README 제목 1.2.1, 버전 시험(1.2.1 > 1.2.0 > 1.1.2), README 배송비 문구(aria-busy 문장 삭제 — 현재 제품 경로에 없음, G마켓 묶음 하단 배송비 형식·갱신 직후 주의, C-1 참조). 제품 JS 무변경 |
| 출시 노트 초안 | `docs/release-notes/v1.2.1-draft.md` |
| 후보 ZIP | `C:\eduf-g0\release-artifacts\v1.2.1-candidate\edu-fine-helper-v1.2.1.zip` — SHA-256 `b09c661b295b8fe5226ebb6150adc2c3081ed1d3ef53041b4affe16e6b2c0b2b`, `SHA256SUMS` 같은 폴더 |
| 생성 명령 | `git archive --format=zip --prefix=edu-fine-helper/ -o edu-fine-helper-v1.2.1.zip be4e806 LICENSE.md README.md THIRD_PARTY_NOTICES.md background.js content editor icons manifest.json popup shared vendor` (v1.2.0 과 같은 방식 + LICENSE.md). 재실행 시 같은 SHA-256 |
| 파일 | 25개 = v1.2.0 의 24개 + `LICENSE.md`(이용 조건, `dcaf03e`). `SECURITY.md`·`.github`·`tests`·`docs`·`package*.json` 제외 |
| 내용 확인 | 25/25 가 `be4e806` 원본과 같음(줄바꿈 제외). 시험 코드·진단 스크립트·`[G2검증]`·개인정보 없음(진단 이름은 코드 주석 출처 표기뿐). JS 문법 확인, manifest 3·1.2.1·권한/호스트 v1.2.0 과 같음 |
| 실제 검증 설치본과 차이 | G1~G4 의 `edu-fine-helper-gm-8808344` 대비 `manifest.json`(버전)·`README.md`(문구)만 다르고 `SECURITY.md` 가 없음. 실행 코드 동일 |
| 호환 | 새 chrome.* API 없음(추가 사용: BigInt·getComputedStyle — Chrome/Edge 현행 지원). MV3·권한 불변 → Chrome·Edge 개발자 모드 압축 해제 설치 방식 그대로 |
| v1.2.0 공식 산출물 | `C:\eduf-g0\release-artifacts\v1.2.0\` SHA256SUMS 대조 OK — 변경 없음 |

## 9. 최종 배포 패키지 절차 (R1, 사용자 결정 2026-12-07)

| 항목 | 값 |
|---|---|
| 기준 커밋 | **이 절을 담은 커밋** = v1.2.1 태그 예정 커밋 = ZIP 생성 기준. 문서가 자기 커밋 SHA 를 담을 수 없으므로 실제 SHA 는 배포 SHA256SUMS·Release 기록·Codex 최종 검증 기록에 적는다 |
| 배포 브랜치 | `release/1.2` (fast-forward 예정, 별도 승인) |
| 파일 | **26개** = v1.2.0 의 24개 + `LICENSE.md` + `SECURITY.md`. README 의 상대 링크(`SECURITY.md`·`LICENSE.md`·`THIRD_PARTY_NOTICES.md`)와 SECURITY.md 의 `LICENSE.md` 링크가 ZIP 안에서 모두 열린다. `.github`·`tests`·`docs`·`package*.json` 제외 |
| 생성 명령 | `git archive --format=zip --prefix=edu-fine-helper/ -o edu-fine-helper-v1.2.1.zip <기준 커밋> LICENSE.md README.md SECURITY.md THIRD_PARTY_NOTICES.md background.js content editor icons manifest.json popup shared vendor` |
| 재현성 | git archive ZIP 은 기준 커밋의 커밋 시각을 담으므로 **같은 커밋**에서만 SHA-256 이 재현된다. 태그는 반드시 이 기준 커밋에 단다 |
| 체크섬 | 같은 폴더의 `SHA256SUMS`(`<sha256>  edu-fine-helper-v1.2.1.zip`) |
| 실행 코드 | `8808344`(실제 G1~G4 검증)와 `content`·`editor`·`popup`·`shared`·`background.js`·`vendor`·`icons` 동일. `manifest.json` 은 버전만 다름 |
| 스토어 | Chrome·Edge 스토어 게시는 이번 배포에서 제외(ZIP 배포만) |
