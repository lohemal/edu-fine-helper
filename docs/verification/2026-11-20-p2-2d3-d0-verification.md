# P2-2d3 d3-0 Codex 독립 사전 검증

- 검증일: 2026-11-20
- 대상: `40cc52b04c35991ad6baa4ebea37259bc1ea0040`
- 기준: `191f694`
- 범위: 계약 `a3a32d1`, 테스트 고정 `40cc52b`의 정적 검토와 합성 테스트 실행
- 제품 코드·고정 테스트 변경: 없음
- 종합 판정: **CONDITIONAL PASS**

## 1. Git 상태와 범위

`git merge --ff-only monmi0817-tech/feat-p2-2-identity`로 대상에 fast-forward했다. 대상의 제품 코드 차분은 0이며 변경 파일은 `docs/storage-design.md`와 테스트뿐이다.

```text
git rev-parse HEAD
40cc52b04c35991ad6baa4ebea37259bc1ea0040

git diff --name-only 191f694..40cc52b -- shared popup editor content background.js manifest.json package.json
(출력 없음)
```

테스트 차분은 E1~E4 보강 5개 기존 파일, 신규 `p2-2d3-design.test.js`, 신규 `p2-2d3-reconcile-model.test.js`뿐이다. E5~E9 테스트 본문은 변경되지 않았다.

## 2. 실행 결과

### 2.1 전체와 P1 기준

| 실행 | 결과 | 판정 |
|---|---:|---|
| `npm.cmd test` (`node --test --test-reporter=tap "tests/unit/**/*.test.js"`) | **1180 / 1096 / 84** | 개발 보고 재현 |
| 기준 `191f694` P1 핵심 7파일 | **91/91 PASS** | 원본 기준 |
| 대상 `40cc52b` P1 핵심 7파일 | **88/91 PASS**, E1~E3만 실패 | 개정 기준, 의도대로 구현 전 실패 |
| 신규 d3-0 13건 | **4 PASS / 9 FAIL** | 4 대조 통과, 9 재현 실패 |
| 참조 모델 | 생성 719,363, 실행 0, 자체검사 PASS | `reconcilePlan` 미구현을 명시적으로 FAIL 처리 |

84건은 기존 53건에 신규 31건이 더해진 집합이다. 신규 31건은 E1~E3 3건, E4 19건, 신규 재현 9건으로 정확히 분해되며 기존 실패의 누락은 없었다.

재현 명령:

```powershell
node --test tests/unit/merge.test.js tests/unit/conflict.test.js tests/unit/concurrency.test.js tests/unit/idempotency.test.js tests/unit/integrity.test.js tests/unit/resolved-retention.test.js tests/unit/editor-ui.test.js
node --test tests/unit/p2-2d3-design.test.js tests/unit/p2-2d3-reconcile-model.test.js
node --test tests/unit/p2-2-identity.test.js tests/unit/p2-2-identity-r.test.js tests/unit/p2-2-identity-r2.test.js tests/unit/p2-2de-design.test.js
node --test --test-reporter=tap "tests/unit/**/*.test.js"
```

기준 P1은 `git archive 191f694`로 `%TEMP%`에 추출해 같은 7파일을 실행했다. 임시 추출물은 검증 후 삭제했다.

## 3. A — E1~E3 P1 핵심 변경

**판정: CONDITIONAL PASS**

### E1

`conflict.test.js:46-66`은 테스트 ID와 편집기 미저장/팝업 가져오기 경합을 유지한다. 기존의 조용한 legacy 교체 기대를 다음 fail-closed 기대값으로 바꿨다.

- legacy `p1` 전체 값과 `rev` 불변
- `legacy-unmatched` S1 후보로 보존
- 새 관측 품목은 목록에 자동 추가하지 않고 같은 S1에 보존
- 편집기 수정 저장, 일반 충돌 없음, 편집기 화면과 저장 목록 일치

이는 검증 목적을 약화한 변경이 아니라 사용자 데이터·rev 보존을 강화한다. 다만 새 관측 품목의 S1 단언은 현재 **품명 포함 여부만** 본다(`conflict.test.js:61`). 향후 해결 화면이 품목을 되살리는 데 필요한 `origin`, 수량, 금액, 옵션, 추출 시각까지 S1 `incoming`에 원문대로 남는지는 고정하지 않는다. d3-3 또는 P2-2e1 전에 전체 정규 품목 원문과 후보 묶음의 round-trip 단언을 추가해야 한다.

### E2

`conflict.test.js:116-135`는 실제 팝업 요청 기록 지연과 편집기 선행 커밋을 유지한다. 수정된 legacy 품목을 그대로 보존하고, 새 관측 품목을 S1에 보존하며, 잘못된 `import-replace` 충돌을 만들지 않는 기대는 확정 Q4와 일치한다.

그러나 E1과 동일하게 S1 새 품목은 품명 존재만 검사하며, `rev`와 `seq`의 허용 변화 범위를 직접 고정하지 않는다. 품목/기존 충돌 불변과 S1 원문 완전성 단언을 추가할 필요가 있다. 이는 d3-1의 op 생성 계약을 막지는 않지만 d3-3 착수 전 조건이다.

### E3

`concurrency.test.js:52-70`은 `a.startImport(); b.startImport(); Promise.all(...)`, 인위적 저장 지연 `80, 0`, `maxDraftActive === 1`로 실제 겹침과 단일 작성자를 검증한다.

- 동일 origin은 1개
- 각 요청 전용 품목은 각 1개
- 이름만 같고 origin이 다르면 2개
- 관측에서 빠진 기존 품목은 삭제하지 않고 `removal-unconfirmed`
- 다른 쇼핑몰 품목 보존

원래 동시성·dedup 목적을 유지하고 legacy 교체 목적은 E1/E2가 대체한다. 두 requestId의 `done/opResults/phase1`과 각 관측 원문을 직접 단언하지 않는 Low 공백이 있으나 결과·단일 작성자 검증으로 d3-1 착수 차단은 아니다.

### 기준 구분

- 원본 P1 기준: 91/91 PASS
- 개정 P1 기준: 88/91, E1~E3 구현 전 FAIL이 정상
- 구현 완료 판정에서 91/91이라는 숫자만 재사용하면 안 되며, 개정된 동일 ID 3건의 새 의미를 충족해야 한다.

## 4. B — E2 이름과 의미

**판정: CONDITIONAL PASS**

테스트 이름은 “충돌로 보존한다”지만 실제 보존 수단은 일반 충돌(S2/draftConflict)이 아니라 S1 `legacy-unmatched`이다. 이름만 보면 실패를 잘못 분류할 가능성이 있다.

다만 `conflict.test.js:128-134` 주석과 `storage-design.md:2571`의 E2 대응표가 “이름 유지 — 보존 수단은 S1”을 명시하므로 검증 결과를 해석할 수 있다. ID/이름 유지가 승인 조건인 현재는 주석·§14 설명으로 수용 가능하다. 향후 보고서는 이 테스트를 “데이터 보존 PASS, 일반 충돌 생성 기대 없음”으로 표기해야 한다.

## 5. C — E3 동시 가져오기

**판정: PASS (Low 보강 권고)**

두 팝업 요청은 실제로 동시에 제출되고 저장 지연 순서도 다르다. 동일 origin, 다른 origin, 한쪽 전용 품목, 기존 누락 품목, 타 쇼핑몰 품목을 한 번에 검증한다. 같은 이름·다른 출처가 합쳐지지 않는 단언도 있다.

Low 보강 권고: 두 requestId가 서로 다르고 각각 종결되며, 두 `draftOp` 원문/관측이 보존됐음을 명시적으로 단언한다. 현재 공백은 d3-1 차단 조건인 “동시성 검증 공백”에는 해당하지 않는다.

## 6. D — E4 의도 밖 PASS 19건

**판정: PASS**

`E4_GAP_MS=1200` 뒤 첫 관측 시각 + 1,250ms까지 조건 대기하므로 `CLOCK_CONFIG.tieMs=1000`의 동률 범위를 벗어난다. `e4Applied`는 새 import 완료 기록이 정확히 1개이고 `applied`, `unchanged` 아님, 관측 보류 아님을 강제한다. 따라서 변경 없음·S1 보류로 통과할 수 없다.

19건은 다음과 같다.

- `p2-2-identity`: SPEC-R1 G마켓, 빈 규격, 11번가, DEDUP (4)
- `p2-2-identity-r`: MISS-7 품명, 같은 값, M2, MISS-8 판매자 순서, NEW-M1, MISS-9 3,000원, 무료 확인 (7)
- `p2-2-identity-r2`: R-H1 11번가, R-M2 line/seller/Q4, D4 같은 그룹/반례 (6)
- `p2-2de-design`: R2H1, R2H1-FAILURE (2)

unchanged형 7건은 가격을 3,100원으로 실제 변경하고 반영까지 단언한다. 나머지는 id/사용자 입력, `key-changed`·배송 그룹·S1 generation 결과를 단언한다. 구현 전 실행에서 이 19건은 원래 P1 교체/삭제 경로 때문에 실패했으며 해결 수치로 계산되지 않았다.

## 7. E — 신규 테스트와 참조 모델

**판정: CONDITIONAL PASS**

### 신규 9 실패·4 대조

`p2-2d3-design.test.js:63-221` 직접 실행 결과는 9 FAIL/4 PASS였다.

- 의도된 실패: seen 없음, complete 근거 없음, 대응 시 id/사용자 규격 손실, S1 단일 묶음 없음, C09 실제 연결 없음, 손상 importStatus 2종 fail-closed 없음, 같은 장바구니 id 교체, `reconcilePlan` 미구현
- 대조 통과: 타 쇼핑몰/직접 추가 격리, 기존 hv:2 큐 호환, 혼합 provenance 보류, 참조 모델 자체검사

실패 메시지는 각각 목표 결함을 직접 지목하며 잘못된 기대 결과는 발견하지 못했다. C09는 실제 `planIdentityGeneration` 호출 연결이 없음을 선기록 부재로 검출한다.

### 참조 모델

`p2-2d3-reconcile-model.test.js:13-110`의 `refPlan`은 제품 구현을 import하지 않고 독립 함수로 1·2·3차 대응과 4분류를 계산한다. 제품 쪽은 `HelperUtils.reconcilePlan` 하나만 호출한다(`:113-138`). 구현이 없으면 생성 719,363, 실행 0을 로그로 남기고 반드시 실패하므로 공허 통과가 아니다.

생성 범위는 다음 산식과 일치한다.

- 가족 A: 36개 기존 도메인의 길이 0~2(1,333) × 18개 incoming 도메인의 길이 0~2(343) = 457,219
- 가족 B: 기존 16³ × incoming 4³ = 262,144
- 합계 719,363

모델은 origin 기반 1·2·3차, 1:N/N:1, 중복, 순서, 사용자 입력/열린 상태를 넓게 덮는다. 반면 legacy, 제외 품목, 배송 행, origin 없는 새 품목, variant 차이, 실제 DOM은 의도적으로 범위 밖이며 로그와 계약에 명시돼 있다(`:5`, `:135`). 이 범위는 실제 경로 테스트로 별도 보완해야 하며 모델 전수 통과를 전체 d3 전수 검증이라고 부르면 안 된다.

## 8. F — E5~E9 변경 후보

**판정: CONDITIONAL PASS / 개별 사전 승인 필요**

독립 `rg` 검색과 `storage-design.md:2581-2585` 대조에서 빠진 기존 ID는 발견하지 못했다. 현재 후보는 다음 18개 테스트와 도우미 1곳이다.

- E5: `P2DE-B4-TOMBSTONE-IMPORT-REMOVE`
- E6: `P2DE-B4-PATH2-IMPORT-CAUSE-NO-TRANSFER`
- E7: `P2DE-B3R-N1-CONTROL-ALL-NO-PROVENANCE`, `...ALL-PROVENANCE`, `...MIXED-NEWER-MISSING`
- E8: `P2DE-B3-CLOCKMARK-ATOMIC [SET-FAIL]`; `P2DE-B3-CONTROL-PROVENANCE`의 AFTER-2000/BEFORE-600000/FUTURE-WITHIN/TIE-1001; `P2DE-B3-LEGACY-NO-PROVENANCE-P1`; `P2DE-B3-LEGACY-NO-TIME [CUR_UNKNOWN_INC_NOTIME_DIFF]`; `P2DE-B3-S1-NO-AUTO-CLOSE`; `P2DE-N5-CLOCK-AFTER-2000`, `...BEFORE-600000`, `...FUTURE-WITHIN`, `...TIE-1001`; `P2DE-B3-G0-NO-POLICY`
- E9: `p2-2de-design`의 `b3Op` 도우미

E5/E6는 가져오기 자동 제거가 사라지면 실제 경로 전제가 없어지므로 v1/v2 `import-replace` tombstone fixture로 기존 whitelist/Y1 의미를 유지해야 한다. E7/E8은 관측 순서 판정 단언을 유지하고 최종 결과만 “교체”에서 “대응”으로 바꿔야 한다. E9는 기본값으로 기존 호출을 보충하지 말고 명시 인자를 받은 경우에만 seen/complete를 추가해야 hv:2 기존 fixture가 변하지 않는다.

이들은 이번 커밋에서 변경되지 않았고, 변경 전 각각 사용자 승인이 필요하다. 테스트 삭제·skip·단언 제거는 허용할 수 없다.

## 9. G — D3-Q1 사유 코드

**판정: 계약 수정 필요 (d3-2 전)**

현재 허용 S1 사유 목록(`storage-design.md:447`)에는 `origin-product-missing`이 없다. 계약은 origin.product 없는 새 품목을 기존 목록에 적용하지 않고 기존 `legacy-unmatched` 형식에 보존하는 안전 기본값을 제시하지만(`:2448-2450`), 이 사유는 “기존 legacy 품목 미대응”과 “새 관측 품목의 핵심 식별 증거 부재”를 구분하지 못한다.

안전 동작 자체는 기존 `legacy-unmatched`로 표현 가능하다. 그러나 해결 UI와 후속 원인별 처리에서 두 경우의 증거 요구가 다르므로 d3-2 전에 별도 `origin-product-missing`(또는 일반 `evidence-insufficient`)을 계약의 허용 목록·UI 안내·테스트에 추가할지 사용자 결정을 받아야 한다. 결정 전 기본값은 기존 데이터 불변 + S1 보류이며 자동 대응은 금지한다.

## 10. H — 테스트 고정과 변경 범위

**판정: PASS**

- `40cc52b` 제품 코드 diff 0
- E1~E4와 신규 두 파일 외 기존 테스트 무단 변경 없음
- E5~E9 테스트 본문 변경 없음
- 고정 이후 구현 없음
- 실제 서비스·브라우저 실행 없음

## 11. d3-1 착수 차단 조건 점검

| 차단 조건 | 결과 | 근거 |
|---|---|---|
| P1 핵심 검증 목적 소실 | 없음 | E1/E2는 무손실 목적 강화, E3는 동시성·dedup 유지 |
| E3 동시성 검증 공백 | 없음 | 실제 겹친 submit, 지연 역전, 단일 작성자 단언 |
| E4 원래 결함 경로 미실행 | 없음 | 1.25초 + applied/non-unchanged/non-hold 강제 |
| 신규 테스트의 잘못된 기대 | 없음 | 9 실패가 각 목표 결함과 일치, 4 대조 통과 |
| 참조 모델과 구현 논리 공유 | 없음 | 독립 `refPlan`, 제품은 공개 함수 호출만 |
| 기존 테스트 무단 변경 | 없음 | diff 전수 확인 |

남은 조건은 단계별로 분리한다.

1. **d3-1 전/구현과 함께**: seen/complete 동일 스냅샷, 근거 없는 complete=false, 기존 hv:2 요청 불변을 신규 테스트 그대로 통과시킬 것.
2. **d3-2 전**: D3-Q1 사유 코드 결정과 계약 반영.
3. **d3-3 또는 P2-2e1 전**: E1/E2 S1 incoming 전체 원문·후속 복구 가능성 단언 추가.
4. **관련 단계 전**: E5~E9를 각각 사전 승인받고 기존 검증 목적을 보존한 채 수정.
5. G0 전에는 complete, 행 경계, 체크 해제/실제 삭제를 추정하지 않고 fail-closed를 유지.

## 12. 최종 판정

**종합: CONDITIONAL PASS.** d3-0 테스트 고정은 d3-1 착수 게이트를 충족한다. 조건은 d3-1 안전 계약을 바꾸지 않는 후속 단계별 보강 사항이며, 현재 d3-1을 막는 High/Medium 결함은 발견하지 못했다. 다만 E1/E2의 S1 전체 원문 보존을 현재 테스트가 증명한다고 주장하거나, 제한된 참조 모델을 전체 대응 엔진 검증이라고 주장해서는 안 된다.

d3-1 착수 가능: 예
