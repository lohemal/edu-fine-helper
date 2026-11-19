# P2-2 B③ Codex 독립 재검증 보고서

- 검증일: 2026-11-19 (Asia/Seoul)
- 대상: `0a232311d7f9441d494df2b8e5fbbcbed194bcc3`
- 기준: `f01bd5a95cf8c40669bb0fb5bec7dfa497820d05`
- 범위: B③ 관측 시각 전달·순서 안전 실패·`oh:v1`
- 제한: 실제 브라우저·실제 쇼핑몰·에듀파인 미실행

## 1. Git 상태와 범위

시작 HEAD `f01bd5a`와 clean 상태를 확인한 뒤 `git merge --ff-only monmi0817-tech/feat-p2-2-identity`를 한 번 실행했다. 연결 Worktree의 `ORIG_HEAD.lock` 권한 오류로 첫 실행은 아무 변경 없이 실패했고, 승인된 동일 명령의 권한 상승 재실행으로 `0a23231`까지 직선 fast-forward했다. 대상 전체 해시는 위와 같다.

`git diff f01bd5a..0a23231` 변경은 다음 5개뿐이다.

- `popup/popup.js` 30줄
- `shared/utils.js` 65줄
- `shared/coordinator.js` 129줄
- `tests/unit/p2-2de-design.test.js` 758줄
- `docs/storage-design.md` 119줄

`editor/editor.js`, `shared/store.js`, manifest, content, background, package 파일은 바뀌지 않았다. journal·잠금·자동 삭제는 추가되지 않았다. 승인 저장 형식인 import의 `extractedAt`·`oh`·`ohv`, 품목 `provenance`, draft `clockMark`, B② S1 상세/포인터 재사용, 완료 결과의 `unchanged`·`observation` 외 추가 형식 변경을 찾지 못했다. `git diff --check`도 이상 없음이다.

## 2. 테스트 변경 검토

### 2.1 승인 보정 5곳과 R2 추가

명령:

```text
git show --stat 7e6c1d8
git diff 7e6c1d8^..7e6c1d8 -- tests/unit/p2-2de-design.test.js
git show --stat 02bd394
git diff 02bd394..0a23231 -- tests
git diff f01bd5a..0a23231 -- tests
```

판정은 **PASS**다.

1. 기존 `N3-OH-ORDER-INSENSITIVE`의 다른 realm 객체 비교를 `clone` 후 비교하도록 한 것뿐으로 기대 원소·순서·의미는 같다.
2. 신규 `HV2-COMPAT`와 `SAME-SNAPSHOT`도 같은 realm 정규화만 했다.
3. `TWO-POPUPS-REVERSE`는 요청 ID 정확히 2개, 원문 정확히 2개, 세 번째 요청 없음, phase1 표지 정확히 1개, 표지 추가 전후 원문 bytes 불변, 두 관측 시각 순서를 직접 단언한다. 완화가 아니라 강화다.
4. `OLDER-SAME-VALUE [TIE]` 입력을 `t-200`에서 `t-800`으로 바꿔 기존 관측 `t-500`보다 300ms 이른 값을 만들었다. `tieMs=1000` 계약에 맞는 대조이며 기대값은 유지됐다.
5. `02bd394`는 `P2DE-B3-POPUP-HOLD-GUIDANCE` 한 건만 추가했다. 이후 구현·기록 커밋의 tests diff는 비어 있다.

따라서 위 5곳 외 기존 기대 결과·단언의 무승인 변경은 없다.

### 2.2 R2 문구와 Q3 상태 구분

다음 명령에서 관련 83건 중 H4 Excel 단언 하나만 실패하고 R2 문구를 포함한 나머지 82건이 통과했다.

```text
node --test --test-name-pattern "P2DE-B3-|P2DE-H2-RECLICK|P2DE-M1-POPUP|P2DE-M1-RETRY|P2DE-M4-TIE|P2DE-M4-FUTURE|P2DE-N3-OH-|P2DE-N5-CLOCK-|P2DE-H4-OBSERVATION" tests/unit/p2-2de-design.test.js
# tests 83 / pass 82 / fail 1
```

`popup/popup.js:59-67`에서 관측 순서 보류는 `status applied|duplicate`이면서 `observation === 'out-of-order'`인 경우에만 정확한 R2 안내를 쓴다. `unchanged`, 일반 저장 성공, rejected/invalid/stale, 미확인 오류는 서로 다른 분기다. `P2DE-B3-POPUP-MESSAGES`와 `P2DE-B3-POPUP-HOLD-GUIDANCE`가 성공·변경 없음·해당 보류·다른 오류에서 문구의 존재와 부재를 모두 단언한다. **PASS**다.

## 3. 전체 테스트 3회와 실패 집합

명령은 각 회차 `npm.cmd test`이며 임시 로그에만 기록했다.

| 회차 | tests | pass | fail | duration_ms |
|---:|---:|---:|---:|---:|
| 1 | 1033 | 970 | 63 | 317123.7807 |
| 2 | 1033 | 970 | 63 | 322071.9707 |
| 3 | 1033 | 970 | 63 | 338850.7279 |

세 회차의 실패 표시를 테스트 ID 단위로 정규화한 집합은 동일했다. 공식 기준 98건(SHA-256 `764481120a6e65ae0fd6fbede01d3a4328f72d7957580b4b12a7162df4f9e5eb`) 대비 신규 실패는 0이고 빠진 것은 정확히 35건이다. 35건은 아래 실제 해결 16건과 의도 밖 PASS 19건으로만 구성된다. 따라서 **공식 기준을 63건으로 갱신하면 안 되며 98건 기준과 그 SHA를 유지**해야 한다.

### 3.1 B③ 소유 실제 해결 16건

다음은 코드 경로와 강화된 단언이 실제 구현을 통과했으므로 해결로 판정한다.

1. `P2DE-H2-RECLICK-SAME-STATE`
2. `P2DE-H2-RECLICK-COVERAGE-CHANGED`
3. `P2DE-M1-POPUP-EXTRACTEDAT`
4. `P2DE-M1-RETRY-FROZEN-EXTRACTEDAT`
5. `P2DE-M4-TIE`
6. `P2DE-M4-FUTURE`
7. `P2DE-N3-OH-ORDER-INSENSITIVE`
8. `P2DE-N3-OH-COVERAGE-SENSITIVE`
9. `P2DE-N3-OH-EVIDENCE-SENSITIVE`
10. `P2DE-N5-CLOCK-TIE-1000`
11. `P2DE-N5-CLOCK-AFTER-2001`
12. `P2DE-N5-CLOCK-BEFORE-600001`
13. `P2DE-N5-CLOCK-FUTURE-BEYOND`
14. `P2DE-N5-CLOCK-INVALID-ISO`
15. `P2DE-N5-CLOCK-SLEEP-RESUME`
16. `P2DE-N5-CLOCK-ROLLBACK-RESTART`

### 3.2 의도 밖 PASS 19건 전수 판정

각 이름을 전체 로그와 원 테스트에서 개별 대조했다. 다른 의도 밖 PASS는 찾지 못했다.

**동일 관측 `unchanged`로 통과한 7건**

1. `SPEC-R1 G마켓: 규격 BOX...`
2. `SPEC-R1 G마켓: 사용자가 규격을 비운 경우...`
3. `SPEC-R1 11번가...`
4. `SPEC-R1/DEDUP G마켓...`
5. `MISS-7 G마켓: 사용자가 품명만 고치고...`
6. `MISS-8 G마켓: 판매자 묶음 순서가 바뀌어...`
7. `R-H1 대조 11번가...`

이 일곱 시나리오는 같은 관측에서 값·근거가 같아 B③의 변경 없음 경로가 정상 작동한다. 그러나 원래 테스트의 §13 대응·reconcile을 검증하지 않으므로 P2-2d3 해결 증거로 세지 않는다.

**1초 동률 보류로 우회 통과한 12건**

1. `D4: 같은 배송 그룹을 다시 가져오면...`
2. `D4 반례: 판매자 A ... 판매자 B...`
3. `MISS-7 G마켓: 사용자와 장바구니가 수량을 같은 값(2)...`
4. `MISS-7/M2 G마켓: 사용자 수량 4·장바구니 수량 3...`
5. `MISS-8/NEW-M1 11번가: 기존 품목에는 줄 번호가 있고 새 추출에는 없을 때...`
6. `MISS-9/M1 G마켓: 사용자가 입력한 배송비 3,000원...`
7. `MISS-9/M1 G마켓: 무료배송 확인...`
8. `R-M2 11번가: basket_sequence 값이 바뀐...`
9. `R-M2 11번가: 판매자 키 값이 바뀐...`
10. `R-M2·Q4 11번가...`
11. `P2DE-R2H1`
12. `P2DE-R2H1-FAILURE`

이 열두 건은 89~305ms 간격 때문에 `tieMs=1000`의 S1 보류로 통과했을 뿐 원래 대응·배송비 보존·일반 S1 generation 경로를 실행하지 않았다. 모두 P2-2d3에서 1초 초과 관측으로 원 결함을 다시 검증해야 한다.

## 4. 정상 변경의 `unchanged` 오판 방지

`popup/popup.js:90-106`은 하나의 추출 결과에서 `extractedAt`, `items`, `coverage`, `oh`, `ohv`를 만든다. 비동기 digest가 끝나기 전에 더 늦은 클릭이 생기면 `clickGen`으로 앞 결과를 폐기한다. digest 실패는 요청 생성 전에 fail-closed된다.

`shared/coordinator.js:153-184`의 `sameObservation`은 다음을 모두 요구한다.

- `oh`가 `s256:`이고 `ohv === 1`
- 비교 대상 모든 현재 품목에 provenance 존재
- 모든 provenance의 `oh`·`ohv` 일치
- 선택 품목의 `observedProjection` 일치

상품은 origin·extracted, 배송 행은 status·amount·group을 비교하므로 정상 사용자 입력이나 장바구니 값 변경을 `unchanged`로 숨기지 않는다. 누락·잘못된 `oh`, 다른 `ohv`, 투영 실패는 unchanged가 아니라 hold/apply 판정으로 간다. 관련 대조·오류·비동기 역전·동일 스냅샷 테스트가 모두 통과했다. **B③ 범위 PASS**다.

단, 배송 행의 사용자 입력을 비교 대상에서 제외하지 않았기 때문에 1초 초과의 실제 변경은 P1 교체로 사용자 배송비를 잃을 수 있다. 이는 사용자 R3에서 명시적으로 불승인한 비교 우회가 아니라 P2-2d3 reconcile 미구현 결함이다(§11).

## 5. provenance 보존(X1)

`shared/coordinator.js:121-125, 188-205, 296-306`을 전수 대조했다. patch와 resolve incoming은 현재 품목 provenance를 보존하고, 편집기 신규 추가와 deleted-elsewhere 복원은 provenance를 위조하지 않는다. 이름·수량·금액·규격·배송 상태·다중 필드·반복 편집·편집 뒤 오래된 관측의 10개 경계 테스트가 통과했다. 사용자 편집값도 각 테스트에서 그대로 유지됐다. **PASS**다.

## 6. 요청×쇼핑몰 원자성과 격리

`observationPlan`은 요청×쇼핑몰 전체에 대해 apply/unchanged/hold 하나를 고른다. hold는 incoming 전체와 candidates 전체를 단일 S1 상세에 넣고 품목/rev를 바꾸지 않는다. 다른 쇼핑몰 행은 필터 밖이어서 provenance까지 불변이다. clockMark·S1 포인터·완료 결과는 효과 draft와 같은 set에 들어간다(`shared/coordinator.js:773-804, 946-949`).

`P2DE-B3-MULTIROW-ATOMIC`, `OTHER-MALL-ISOLATION`, `CLOCKMARK-ATOMIC` 두 경우가 모두 통과했다. **합성 저장소 범위 PASS**다. 다만 chrome.storage CAS 부재에서 복수 service worker 인스턴스가 동시에 쓸 때의 직렬화와 실제 MV3 중단 시점은 미검증이다.

## 7. R4-N4 evidence 범위

`shared/utils.js:545-578`은 productEvidence, sellerEvidence, lineEvidence, confidence 및 배송 group의 sellerEvidence·memberEvidence를 `oh:v1`에 넣는다. 다음 테스트가 각각 값은 같고 근거만 바뀐 경우 다른 `oh`와 새 op를 단언해 모두 통과했다.

- `P2DE-B3-OH-SELLER-EVIDENCE`
- `P2DE-B3-OH-LINE-EVIDENCE`
- `P2DE-B3-OH-SHIPPING-EVIDENCE [sellerEvidence]`
- `P2DE-B3-OH-SHIPPING-EVIDENCE [memberEvidence]`
- 동일 evidence 대조 및 배송 multiplicity 대조

R4-N4는 **해소 PASS**다. 추출기가 향후 새 evidence/coverage 필드를 추가하면 whitelist를 그대로 두지 말고 `oh:v2`로 올려야 한다.

## 8. H4 Excel 단언

`P2DE-H4-OBSERVATION-ORDER-POPUP`은 최신 관측 보존, 오래된 관측의 S1 생성, 사용자 값·provenance 비변경까지 통과하고 마지막 `S1이 있는데 Excel 생성 0회`에서만 `actual 1 / expected 0`으로 실패했다.

이는 정상 S1 Excel 차단이 아직 없는 **알려진 P2-2e2 완료 조건**이다. `docs/storage-design.md:1396, 2001, 2009, 2078`에 미완성·Release/배포 금지·B③ 해결로 세지 않음이 명시됐다. 전체 통합 상태를 PASS로 판정할 수 없다.

## 9. S1 누적과 후속 e1/e2 위험

`P2DE-B3-S1-NO-AUTO-CLOSE`는 새 관측 성공 뒤에도 기존 관측 순서 S1 포인터·상세가 남는다는 Q6를 고정한다. 1초 이내 반복 변경은 보류 S1을 계속 만들 수 있고, 정상 저장 후 자동 종료되지 않는다. P2-2e1은 사용자가 보류를 검토·해결하는 경로와 클릭 순서 같은 추가 근거를 설계해야 하며, P2-2e2는 남은 정상 S1을 Excel 직전 차단해야 한다. 현재 문서 `docs/storage-design.md:2076`은 이 위험과 클릭 순서가 후보일 뿐임을 정확히 기록한다. **기록 PASS, 기능 미완성**이다.

## 10. Q4·Q5·Q6·Q8 판정

- **Q4 PASS:** 현재 provenance의 시각과 새 시각 중 하나만 없거나 신뢰할 수 없으면 값이 다를 때 hold한다. 둘 다 시각 근거가 없는 P1 legacy는 기존 교체 규칙을 유지한다. 단, provenance가 전혀 없는 P1 품목은 호환 예외다.
- **Q5 PASS:** `clockMark.lastReceivedAt`은 고수위라 낮아지지 않는다. 0.6초씩 누적된 역행도 고수위 대비 1.2초에서 감지하고, rollbackSeq는 역행 처리마다 전진하며 회복 후 유지된다. clockMark만의 갱신은 품목·provenance를 바꾸지 않는다.
- **Q6 PASS:** 순서 오류 S1은 새 관측으로 자동 종료·삭제·덮어쓰기되지 않는다.
- **Q8 PASS:** 앞선 비동기 hash 결과는 나중 클릭 후 폐기되고 요청을 만들지 않는다. 나중 클릭 자체가 실패해도 앞 결과를 자동 제출하지 않는다.

## 11. 기존 hv:2, 저장 형식과 P1/B② 회귀

`OP_CONTENT_FIELDS`의 기존 24개 필드와 순서는 그대로이고 `oh`, `ohv`만 끝에 붙었다(`shared/utils.js:535`). 두 필드가 없는 기존 op의 `opContent`는 동일하므로 기존 hv:2가 바뀌지 않는다. `P2DE-B2-HASH-UNCHANGED-EXISTING-OPS`, `P2DE-B3-HV2-COMPAT`, `SAME-SNAPSHOT`이 고정 hash·같은 ID 변형 거부·동일 스냅샷을 검증해 통과했다.

단독 회귀 명령과 결과:

```text
node --test tests/unit/merge.test.js tests/unit/conflict.test.js tests/unit/concurrency.test.js tests/unit/idempotency.test.js tests/unit/integrity.test.js tests/unit/resolved-retention.test.js tests/unit/editor-ui.test.js
# 91/91/0

node --test --test-name-pattern "P2DE-B2-" tests/unit/p2-2de-design.test.js
# 89/89/0
```

P1 핵심 91/91, B②·B②-R 89/89로 회귀가 없다.

## 12. 독립 반례와 P2-2d3 이관

### B3-N1 — 혼합 provenance 행의 P1 교체 데이터 손실

- 심각도: **High 사용자 영향**, 담당: **P2-2d3**
- 재현: Worktree 밖 합성 저장소에서 같은 G마켓의 (a) provenance가 있는 기존 행과 (b) provenance 없는 사용자 직접 행을 함께 둔 뒤, (a)만 포함한 5초 더 새 import를 제출했다.
- 결과: `{"status":"applied","ids":["new-p1"],"reviews":[]}`. provenance 없는 `p2`가 S1 없이 삭제됐다.
- 근거: `shared/coordinator.js:166-184`는 refs가 하나라도 있으면 일부 품목의 provenance 누락을 순서 비교에서 별도 hold하지 않고, 더 새 관측이면 apply한다. 이어 `applyImport`의 기존 P1 교체(`shared/coordinator.js:89-117`)가 `baseSeq` 이하 같은 쇼핑몰 행을 제거한다.

이 현상은 B③가 새로 만든 자동 삭제 정책이 아니라 명시적으로 P2-2d3에 남긴 기존 대응/reconcile 결함이다. B③는 G0 전 삭제·제외 정책을 추가하지 않고 P1 결과를 유지하도록 승인됐으므로 **B③ 범위 FAIL로 재분류하지 않는다**. 그러나 Release/배포 전에 P2-2d3에서 다음을 필수 검증해야 한다.

1. 일부/전체 provenance 부재 조합에서 사용자 직접 행·편집 행 삭제 금지
2. 장바구니 실제 삭제, 체크 해제, 판독 실패, key 변경 구분
3. 1초 초과 관측에서 배송비 3,000원·무료 확인 보존
4. 위 의도 밖 PASS 19건을 실제 reconcile 경로와 1초 초과 간격으로 재검증
5. B② C09 실제 S1 producer와 같은 회차 생성·정리 종단 경쟁

### 그 밖의 남은 한계

- **High, P2-2d3:** 1초 초과 후 같은 장바구니 재가져오기에서 배송비 사용자 입력 3,000원/무료 확인이 P1 교체로 소실된다. 문서에 정확히 기록됨.
- **Medium, P2-2e1/e2:** S1이 누적되고 자동 해제되지 않으며, 현재 정상 S1은 Excel을 막지 못한다.
- **환경 미검증:** CAS 없는 chrome.storage에서 복수 worker 동시 실행, 실제 MV3 service worker 중단·재시작·`onChanged` 순서, 실제 브라우저의 Web Crypto/storage set 원자성.
- **G0:** 실제 DOM에서 행 multiplicity, 숨김/반응형 중복, product/seller/line/shipping evidence 안정성, coverage 완전성·변경 빈도는 수동 점검 필요.

## 13. Codex 반례 56건 + X1~X3 대응

`docs/storage-design.md:2041-2065`의 전수 대응표를 원 반례 목록과 대조했다.

- 실행 재현 17건: extractedAt 고정, 동일/변경 관측, tie/future/rollback, S1 기록 경로로 해소됐다.
- 코드 확정 12건: R4-N4 evidence, unselected row, legacy clock, 두 popup, 사용자 필드/provenance가 테스트와 구현으로 고정됐다.
- 이론 위험 19건: hash 실패·비동기 역전·whitelist·clock 경계·S1 중단/점유/원자성 대조가 추가됐다. 실제 MV3 원자성은 여전히 미검증이다.
- 대조 6건: multiplicity·정상 clock·다른 쇼핑몰 등 오탐 방지로 유지됐다.
- 환경 D06: CAS/복수 worker는 미검증으로 남았다.
- G0 D08: 자동 정책 미추가만 합성 확인했고 실제 DOM은 G0 필요다.
- X1: patch/resolve/repeat/edit-then-old 10경로 통과.
- X2: `oh`·`ohv`의 hash 포함과 동일 snapshot 통과.
- X3: H4는 P2-2e2 조건으로 남았고 전체 PASS로 세지 않았다.

분류와 담당 단계는 대체로 타당하다. 다만 혼합 provenance 데이터 손실은 위 B3-N1로 P2-2d3 체크리스트에 명시적으로 추가해야 한다.

## 14. 최종 판정

### B③ 범위 기능 검증 결과

**CONDITIONAL PASS**. 관측 snapshot/hash, provenance 보존, 순서 hold/unchanged/apply, clockMark, Q3 문구, 요청×쇼핑몰 원자성, R4-N4, P1/B② 회귀는 합성 환경에서 요구대로 동작했고 새 B③ 소유 High/Medium 결함은 발견되지 않았다. 다만 B③ 단계 전체를 PASS라 부를 수 없는 H4 Excel 미완성과, B③가 의도적으로 보존한 P2-2d3 High 데이터 손실 경로가 남아 있다.

### 전체 통합 테스트 결과

**미완성/FAIL 상태**다. 세 회차 모두 `1033/970/63`이며 63건이 여전히 실패한다. 특히 H4의 마지막 Excel 단언 실패가 남으므로 전체 PASS가 아니다. 공식 실패 기준은 98건/SHA를 유지하고, 감소 35건 중 19건은 해결로 세지 않는다.

### 알려진 H4 Excel 단언 실패

P2-2e2 담당. S1 생성 자체는 정상이나 정상 S1이 있는 상태에서도 Excel이 한 번 생성된다. Release·배포 금지 조건이다.

### CAS 및 실제 브라우저 저장 원자성

미검증. 합성 storage의 단일 set 원자성·단일 worker 직렬화만 검증했다. 실제 Edge/Chrome MV3에서 복수 실행, worker 중단, `onChanged` 순서와 저장 원자성은 보장하지 않는다.

### P2-2d3 이관

의도 밖 PASS 19건의 원 결함 경로, 1초 초과 배송비 사용자 입력 소실, 혼합 provenance 사용자 행 소실(B3-N1), B② C09 종단 경쟁을 P2-2d3에서 해소해야 한다.

### G0 수동 점검

실제 쇼핑몰의 행·중첩·숨김·반응형 중복, evidence 속성 안정성, shipping group 근거와 coverage 완전성은 합성 DOM만으로 확정할 수 없다.

### B④ 진행 판정

B④ 복원 증거·삭제 기록 작업은 B③의 새 High/Medium 결함 때문에 막히지 않는다. 위 High는 이미 분리된 P2-2d3 담당이고 H4는 P2-2e2 담당이다. 단, 이는 착수 승인 자체가 아니며 사용자가 별도로 승인해야 한다.

**B④ 자동 진행 가능: 예**
