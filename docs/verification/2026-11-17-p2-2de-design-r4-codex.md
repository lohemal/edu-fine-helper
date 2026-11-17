# P2-2d/e 설계-R4 Codex 독립 검증 보고서

- 검증일: 2026-11-17 (Asia/Seoul)
- 검증 대상: `e2ad15b3a80d01ea2c3ea38471a01dfae9751868`
- 기준: `24cc63c92cd7a73a56995ec005c766d0437ebd89`
- 최종 판정: **설계-R4 CONDITIONAL PASS / 재현 테스트 CONDITIONAL PASS**
- 구현 게이트: **구현 차단 항목 모두 해소 — 예. B①은 아래 기술 조건을 선반영하는 조건으로 착수 가능**
- 실제 서비스·운영 DOM: 접속하지 않았으며 **미검증(G0)**

## 1. Git 상태

| 항목 | 확인 결과 |
|---|---|
| Worktree | `C:\Users\monmi\orca\workspaces\edu-fine-helper\verify-p2-2ab` |
| 브랜치 | `monmi0817-tech/verify-p2-2ab` |
| 시작 HEAD | `24cc63c92cd7a73a56995ec005c766d0437ebd89` |
| 시작 상태 | clean |
| fast-forward | 최초 일반 실행은 원 저장소 worktree의 `ORIG_HEAD.lock` 권한 오류로 실패. 사용자 사전 허용 범위에서 같은 명령을 권한 상승으로 1회 재실행하여 성공 |
| 대상 HEAD | `e2ad15b3a80d01ea2c3ea38471a01dfae9751868` |
| 대상 이력 | `cbb5f92` 설계-R4 → `e2ad15b` 재현 테스트, 직선 이력 |
| 보고서 작성 전 상태 | clean |

## 2. 범위 확인

`git diff --stat 24cc63c..e2ad15b`은 다음 두 파일, 311 additions / 77 deletions뿐이다.

| 파일 | 내용 | 판정 |
|---|---|---|
| `docs/storage-design.md` | §14 설계-R4 보완 | 허용 |
| `tests/unit/p2-2de-design.test.js` | 설계 재현 테스트 76→83건 | 허용 |

제품 코드, 다른 테스트, fixture, README, 점검표, 기존 보고서는 변경되지 않았다. `git diff --check`도 이상 없음이다. 따라서 이번 전체 테스트의 기존 기능 결과 변화는 코드 변화가 아니라 테스트 기대 집합의 변화다.

## 3. 테스트 결과

### 3.1 전체 1회

명령: `npm.cmd test`

| tests | pass | fail | cancelled | skipped | todo | 종료 |
|---:|---:|---:|---:|---:|---:|---|
| **606** | **478** | **128** | 0 | 0 | 0 | non-zero(의도된 재현 실패) |

개발자 보고 수치와 정확히 일치한다. 제품 코드의 예상 밖 실패는 0건이다.

기준 R3(599/477/122)과 이름 단위 비교는 다음과 같다.

- 유지 실패 119건.
- 제거 3건: 구 export-ticket 2건, 구 `P2DE-N4-VARIANT-STRESS` 1건.
- 교체 이름으로 추가된 실패 6건: Excel C2·W1·상한·Q3 4건, 강화된 variant stress, 강화된 직접 추가 증거.
- 순수 신규 실패 3건: `N4-VARIANT-CAPPED`, `N3-CANON-DOMAIN-REJECT`, `N3-OH-EVIDENCE-SENSITIVE`.
- 신규 대조 통과 2건: canonical 동치, NFC/NFD 구분. 이전 직접 추가 대조 1건은 강화되며 실패로 바뀌어 전체 통과는 +1이다.
- 결과적으로 `122 - 3 + 6 + 3 = 128`; 기대값 완화나 예상 밖 실패는 찾지 못했다.

### 3.2 요구 파일 단독 실행

| 파일 | tests/pass/fail | 판정 |
|---|---:|---|
| `p2-2de-design.test.js` | **83/15/68** | 의도된 미구현 재현 68 |
| `p2-2-identity.test.js` | 32/21/11 | 기존 P2-2d/e 재현 |
| `p2-2-identity-r.test.js` | 30/7/23 | 기존 P2-2d/e 재현 |
| `p2-2-identity-r2.test.js` | 26/0/26 | 기존 P2-2d/e 재현 |
| `p2-2c-r.test.js` | 48/48/0 | PASS |
| `p2-2c-r2.test.js` | 25/25/0 | PASS |
| `p2-2c-r3.test.js` | 9/9/0 | PASS |
| `merge.test.js` | 5/5/0 | PASS |
| `conflict.test.js` | 13/13/0 | PASS |
| `concurrency.test.js` | 18/18/0 | PASS |
| `idempotency.test.js` | 19/19/0 | PASS |
| `integrity.test.js` | 12/12/0 | PASS |
| `resolved-retention.test.js` | 15/15/0 | PASS |
| `editor-ui.test.js` | 9/9/0 | PASS |
| `autosave.test.js` | 8/8/0 | PASS |

단독 실패와 전체 실패는 같은 재현군이다. P1 충돌·동시성·멱등·무결성·장기 해결증거·UI·autosave는 모두 통과했다.

## 4. R3-N1~N6 판정

| 항목 | 판정 | 독립 검토 |
|---|---|---|
| R3-N1 / R2-N3 `oh` 근거 강도 | **해소** | 행 레코드에 product/seller/line evidence, confidence와 배송 그룹 evidence를 명시하고, 정렬·중복수·coverage 고정 목록을 정의했다(`storage-design.md:1222-1233`). 값이 같아도 근거가 바뀌면 다른 `oh`다. 구현 전 계약은 충분하다. 다만 신규 테스트는 productEvidence+confidence만 바꿔 seller/line/shipping evidence를 직접 고정하지 않아 WEAK이다. |
| R3-N2 / R2-N4 A→B→A | **해소** | `x` 8개 원문, `xs` 64개 digest, 이후 `capped`의 3단 구조와 판정 순서를 정의했다(`:1023-1030`). cap 전 A→B→A는 다른 변형 2, 수신 3으로 유지되고, cap 뒤 새 변형은 적용된 적 없는 거부 요청만 구별을 포기하므로 사용자 데이터 중복 적용은 없다. |
| R3-N3 canonical 입력 도메인 | **해소** | 단일 함수, 키 정렬, 수·문자·undefined/null·희소 배열·비지원 객체·순환·깊이·오류 코드까지 결정했다(`:1177-1206`). 모든 producer와 migration 사용 계약도 있다. 신규 테스트의 “배열 빈 칸”은 진짜 hole이 아니라 명시적 `undefined`라 WEAK이다. |
| R3-N4 export 고아 snapshot | **해소** | 저장소 export 키를 없애고 approval/workbook을 편집기 메모리에만 둔다(`:1156`). 실패·종료 시 GC 대상이므로 orphan pointer/본문 복구 계약이 필요 없다. 다운로드가 시작된 뒤 파일은 W2 잔여 위험이지 저장소 고아가 아니다. |
| R3-N5 Excel 사용자 정책 | **해소(원자 한계 명시)** | 사용자 결정 ②를 승인 seq+digest, C1, C2, C3, 재확인으로 반영했다(`:1137-1170`). W1은 절대 차단 불가능한 프로세스 간 수 ms 창으로 정직하게 제한했다. “원자적으로 보장할 수 없는 구간 보고” 조건을 충족한다. C3 읽기 실패 처리는 누락되어 후속 기술 조건이 필요하다. |
| R3-N6 직접 추가 E-M 대조 | **해소** | 강화된 테스트가 `provenance.creation`, 완료 기록, tombstone 복사, `hadMeta:false`, 복원까지 검사한다(`p2-2de-design.test.js:1192-1213`). |

## 5. Excel 결정 ② 정책 준수

### 5.1 승인·재확인

- 승인 시 `seq`, `digest`, `s3Gens`, attempt를 메모리에 보존한다. digest는 5열 행뿐 아니라 S1/S2/legacy/S3 차단 근거를 포함한다.
- C1은 생성 직전 저장소를 직접 읽고, C2는 제공 직전 직접 읽는다. `draftOp:*` 대기도 포함하며 C2와 `writeFile` 사이에는 await를 두지 않는다.
- C1/C2의 digest 변화는 승인 폐기·재확인이고, 새 S1/S2는 Q1 전체 차단이다. Q3 승인도 재사용하지 않는다.
- 재확인 기본 3회 뒤 파일 없이 중단한다.

### 5.2 W1~W7

| 구간 | 판정 |
|---|---|
| W1 C2 읽기~`writeFile` | 다른 프로세스 커밋을 잠글 수 없어 낡은 파일이 제공될 수 있다. C3 경고와 filename seq로 한계를 줄인다. 사용자 문구의 절대 목표는 기술적으로 100% 달성되지 않지만, 사용자가 요구한 “원자 보장 불가 구간 명시”에는 부합한다. |
| W2 writeFile 이후 | 다운로드 취소·회수 불가. C3·seq 표기가 타당하다. |
| W3 background 적용 지연 | `draftOp:*` 대기와 timeout 중단으로 다룬다. |
| W4 onChanged 지연 | 판정은 직접 read이므로 영향 없음. |
| W5 오래 열린 승인 | C1이 잡는다. |
| W6 자기 autosave | 시작 전 dirty/inflight 동기화로 다룬다. |
| W7 C1/C2 read 실패 | fail-closed로 파일 미제공. 타당하다. |

누락: **C3 read 실패**가 W7에 포함되지 않았다. 파일은 이미 제공됐으므로 회수할 수 없지만, 최소한 “사후 확인 실패 — 현재 파일의 최신성을 확인할 수 없음”을 표시하고 다음 생성 시 재승인해야 한다. 이는 Excel 구현(P2-2e2) 전 기술 조건이며 B① 자체의 차단 사유는 아니다.

### 5.3 재시도와 고아

상한 3회 뒤 파일 없이 끝나는 정책은 무한 루프를 막는다. 다만 테스트는 `rechecks >= 1 && <= 3`만 검사해 1회 즉시 중단 구현도 통과할 수 있다(`p2-2de-design.test.js:932-942`). 정확히 설계한 횟수 또는 상태 전이 순서를 검사하도록 보강해야 한다. 영속 export 키가 없으므로 R3-N4의 고아 상세/포인터·quota 위험은 제거됐다.

## 6. A→B 재분류와 구현 게이트

### 결론

> **구현 차단 항목 모두 해소: 예.**

R3 보고서의 A 항목은 모두 구현 가능한 계약으로 내려왔다.

| 이전 A | 현재 | 근거 |
|---|---|---|
| R2-N1 canonical/SHA/hv 공존 | **B** | 입력 도메인·단일 함수·SHA-256·hv 없음/1/2 비교가 고정됨 |
| R2-N2 export | **B(P2-2e2)** | 사용자 결정 ②, C1~C3, 잔여 원자 창, 실패 시 무영속 정책 고정 |
| R2-N3 `oh:v1` | **B③** | 행·근거·multiplicity·coverage 정규형 고정 |
| R2-N4 변형 초과 멱등 | **B①** | 3단 증거와 cap 이후 의미 고정 |
| 기술 조건 1 | **B①/B③/e2** | canonical 단일 계약 고정 |
| 기술 조건 2의 A 부분 | **B①** | variant 초과 계약 고정; quota는 구현 중 검증 |
| 기술 조건 3 | **B(P2-2e2)** | export 정책 사용자 결정 및 실패 모델 고정 |

따라서 제품 코드 착수 전에 더 받아야 할 계약 결정은 없다. 다만 아래 R4-N2(테스트 배정 충돌)는 B①의 완료 게이트를 명확히 고친 뒤 코드를 작성하거나, B① 범위에 최소 무메타 복원 거부를 명시적으로 포함해야 한다.

## 7. B①~④ 계획과 단위별 PASS 기준

### B① 충돌 세대·상태 이관 — 조건부 착수 가능

수정 파일/함수와 canon·SHA-256 hv:2, gen, 상태, migration, 변형 3단 책임은 충분하다(`storage-design.md:1372`). 단, 테스트 목록의 `P2DE-UPG-*`는 B④ 소유인 `P2DE-UPG-V1-NOMETA-REFUSED`까지 포함한다. B①만으로 이 wildcard를 모두 통과시키려면 B④ 정책을 조기 구현해야 하므로 단위 경계가 모순된다.

PASS 기준:

1. `P2DE-H1-*`, `IDEMP-*`, `N1-*`, `N3-CANON-*`, `N4-*`, `HASH-COVERAGE`, `H2-SAME-ID-*`, `POLICY2`, `DEC4`, legacy 격리/세대 migration만 통과.
2. `UPG-V1-NOMETA-REFUSED`는 B④로 명시적으로 제외하거나 그 최소 거부 로직을 B① 범위로 이동.
3. 진짜 희소 배열, symbol key, function, depth 65의 producer 거부 대조 추가.
4. conflict/idempotency/integrity/resolved-retention 포함 P1 전체 PASS, 전체 suite에 새 예상 밖 실패 0.

### B② 원자 기록·복구

PASS 기준: `R2H1*`, `FAIL-*`, resolve retry, orphan S1 generation, restore-backup meta-conflict/retry, phase2·mixed done 대조, stale를 통과하고 concurrency/resolved-retention의 결과와 키 수가 불변이어야 한다. 각 실패 단계에서 미커밋 상세 비노출·결정적 키·효과 1회를 확인한다.

### B③ 관측 시각·순서 안전 실패

PASS 기준: `M1-*`, `H2-RECLICK-*`, `H4-*`, `M4-*`, clock 경계, `N3-OH-*` 통과. sellerEvidence, lineEvidence, shipping.group seller/memberEvidence 각각의 단독 변화 테스트를 추가한다. G0 전에는 provenance와 S1 기록까지만 허용하며 삭제·제외·배송그룹 자동 승계를 구현하지 않는다.

### B④ 복원 증거·삭제 기록

PASS 기준: `POLICY1-*`, `POLICY4`, `C4B-DEL*`, `POL3-*`, `UPG-V1-NOMETA-REFUSED`, `REBASE`와 merge/conflict 전부 통과. tombstone 자동 삭제 없음, 세대 불일치·증거 부재 fail-closed, 최신 metadata 보존을 검사한다.

### 별도 P2-2e2 Excel

`EXPORT-*`, `Q3-*`, `Q1-*` 통과 외에 C1/C2/C3 각 read 실패, queue timeout, 정확한 재확인 상한, seq 파일명, C3 실패 경고를 추가해야 PASS다.

## 8. 재현 테스트 83건 판정

### 8.1 개별 판정 요약

현재 파일 순서 기준 다음과 같이 83건을 모두 판정했다.

- **#1~#52: VALID.** C4B-DEL부터 `P2DE-N1-CANON-KEY-ORDER`까지. 각각 삭제 복원, legacy 격리, 결과 상태/세대/hash, 배송비 S2, S1 원자성, 관측 순서, upgrade, Q1/Q3, 실패 주입, SHA 충돌·키 순서를 실제 저장/편집기/popup 경로로 검사한다.
- **#53 `P2DE-EXPORT-RECHECK-C2-DETECT`: VALID.** C1과 C2 사이 다른 창 커밋을 실제 storage read hook으로 주입한다.
- **#54 `P2DE-EXPORT-RESIDUAL-AFTER-C2-WARN`: VALID.** W1의 제공+사후경고 잔여 한계를 고정한다.
- **#55 `P2DE-EXPORT-RECHECK-LIMIT`: WEAK.** 파일 없음·중단 안내는 의미 있으나 `1 <= rechecks <= 3`이라 설계 기본 3회를 강제하지 않는다.
- **#56 `P2DE-Q3-EXPORT-CHANGE-REAPPROVE`: VALID.** 첫 승인 뒤 실제 draft 변경과 두 번째 승인을 검사한다.
- **#57~#59: VALID.** oh 순서 무관·multiplicity·coverage 변화를 각각 대조한다.
- **#60 `P2DE-N4-VARIANT-STRESS`: VALID.** 원문 cap 뒤 A→B→A 동일성·수신수와 격리 중복 부재를 검사한다.
- **#61 `P2DE-N4-VARIANT-CAPPED`: VALID.** 8+64 경계, 새 변형 capped, 기존 digest 재인식, rn을 검사한다.
- **#62~#79: VALID.** orphan/backup, phase2, done 1001, clock 모든 경계, 직접 추가 생성 증거와 source 비증거를 검사한다.
- **#80 `P2DE-N3-CANON-DOMAIN-REJECT`: WEAK.** 여러 비지원 값을 직접 producer 경로로 넣는 점은 좋지만 “배열 빈 칸” 케이스는 `push(undefined)`라 실제 sparse hole이 아니다. symbol key·function·depth도 미검사다.
- **#81 `P2DE-N3-CANON-EQUIV`, #82 `P2DE-N3-CANON-NFC-DISTINCT`: VALID.** 동치와 의도적 비동치를 분리한다.
- **#83 `P2DE-N3-OH-EVIDENCE-SENSITIVE`: WEAK.** productEvidence/confidence는 잡지만 설계가 열거한 seller/line/shipping evidence는 검사하지 않는다.

번호 혼동을 피한 최종 집계는 테스트 이름 기준 **VALID 80 / WEAK 3 / INVALID 0**이다. WEAK 3건은 정확히 `EXPORT-RECHECK-LIMIT`, `N3-CANON-DOMAIN-REJECT`, `N3-OH-EVIDENCE-SENSITIVE`다. 나머지 80건은 VALID다. 미결정 사용자 선택을 몰래 확정하거나 현재 구현에 맞춰 기대값을 완화한 테스트는 없다.

### 8.2 교체 테스트

구 export-ticket 2건을 사용자 결정 ②에 맞는 C1/C2/C3 4건으로 교체한 것은 강화다. 구 50-variant 테스트를 A→B→A와 capped 경계로 나눈 것도 강화다. 직접 추가 대조가 단순 복원에서 생성·완료·tombstone 증거까지 요구하도록 바뀐 것도 강화다.

## 9. P1 호환

- 제품 코드가 바뀌지 않았고 P1 핵심 단독 테스트가 모두 통과했다.
- 설계는 hv 없는 완료 기록을 기존 32-bit 방식으로 재검증하고, hv:2 신규 기록만 canonical SHA-256으로 처리한다. 기존 requestId 의미를 소급 재해석하지 않는다.
- `gen0=gen`인 갱신 이력 없는 이관 충돌은 구 resolve를 허용하고, 갱신 이력이 있거나 증명 불가한 기록은 stale/격리한다.
- export는 영속 schema를 추가하지 않아 구 데이터 migration 부담이 없다.
- variant cap은 거부 증거에만 적용하며 사용자 목록, tombstone, 기존 quarantine을 지우지 않는다.
- 위험: hv 없는 과거 32-bit 충돌 가능성은 호환을 위해 유지된다. 설계가 이를 명시하고 신규 기록에는 확산시키지 않으므로 허용 가능한 잔여 위험이다.

## 10. 숨은 사용자 결정

추가 사용자 결정은 발견하지 못했다. 남은 결정은 기존에 공개된 삭제 기록의 측정 후 정리 수치·방식 1건뿐이며, 측정 전 자동 삭제 금지로 안전하다. 다음은 사용자 선택이 아닌 구현 상수/기술 검증 항목이다.

- variant 8/64, quarantine budget, 재확인 3회, queue wait 2초는 named configuration으로 계측 가능해야 한다.
- C3 read 실패와 B① 테스트 배정은 구현 전 기술 조건이다.
- G0의 실제 행/삭제/배송 그룹 안정성은 여전히 C 분류이며, 확인 전 안전 실패 규칙을 유지한다.

## 11. 새로 발견한 문제

| ID | 심각도 | 문제·재현 | 근거 |
|---|---|---|---|
| R4-N1 | **Medium** | C3 read가 실패하면 이미 받은 파일이 stale인지 확인할 수 없는데 W7은 C1/C2만 규정한다. 실패를 조용히 무시하면 사용자는 최신 파일로 오인한다. C3 실패 전용 경고와 다음 생성 재승인이 필요하다. | `docs/storage-design.md:1152,1167` |
| R4-N2 | **Medium** | B① PASS 목록의 `P2DE-UPG-*`가 B④ 소유 `UPG-V1-NOMETA-REFUSED`를 포함한다. 범위대로 B①만 구현하면 완료할 수 없고, wildcard대로 하면 승인 단위를 넘는다. 테스트 배정을 명시적으로 분리해야 한다. | `docs/storage-design.md:1372,1375` |
| R4-N3 | **Low** | “배열 빈 칸” 테스트가 진짜 sparse hole이 아니라 explicit undefined만 만든다. `new Array(1)` 또는 `delete arr[0]` 반례가 빠졌다. | `tests/unit/p2-2de-design.test.js:1226-1237` |
| R4-N4 | **Low** | oh evidence 테스트가 productEvidence/confidence만 바꾸며 sellerEvidence, lineEvidence, shipping group evidence 변화는 미검사다. | `tests/unit/p2-2de-design.test.js:1269-1276`; `docs/storage-design.md:1226-1227` |
| R4-N5 | **Low** | 재확인 상한 테스트가 1~3회 모두 허용해 “3회” 계약을 강제하지 않는다. | `tests/unit/p2-2de-design.test.js:932-942` |

이 중 A급 설계 차단 결함은 없다. R4-N1은 P2-2e2 전, R4-N2·N3은 B① 완료 전, R4-N4는 B③ 완료 전 고치면 된다.

## 12. A/B/C 최종 분류표

| 항목 | 분류 | 근거 |
|---|---|---|
| canonical 입력 도메인·SHA-256·hv 공존 | **B①** | 계약 확정, 구현·회귀 검증 남음 |
| 충돌 gen/상태/migration/변형 3단 | **B①** | 계약 확정 |
| 원자 선기록·복구·S1 generation | **B②** | 구현·실패주입 남음 |
| extractedAt·clock·`oh:v1` | **B③** | 계약 확정, 실제 코드 및 evidence 전체 테스트 남음 |
| tombstone·복원 증거·직접 추가 E-M | **B④** | 계약 확정, 구현 남음 |
| Excel C1/C2/C3·Q1/Q3 | **B(P2-2e2)** | 사용자 결정 확정, C3 실패 규칙 보완 필요 |
| 삭제 기록 보관 수치·방식 | **B(계측 후 결정)** | 측정 전 자동 삭제 금지, B① 착수와 무관 |
| 실제 삭제 근거·행 경계·배송 그룹 안정성 | **C(G0)** | 운영 DOM 미검증. 전에는 S1·보존·Excel 차단 |
| 현재 남은 A | **없음** | 문서 수준 구현 계약과 사용자 결정 완료 |

## 13. 최종 판정

1. **P2-2d/e 설계-R4: CONDITIONAL PASS.** R3의 A 차단 계약은 모두 구현 가능한 수준으로 확정됐다. Excel W1/W2 원자 한계도 숨기지 않았다. 다만 C3 read 실패 규칙과 B①/B④ 테스트 배정을 구현 전에 보완해야 한다.
2. **재현 테스트: CONDITIONAL PASS.** 83건 중 VALID 80 / WEAK 3 / INVALID 0. 전체 606/478/128과 설계 단독 83/15/68은 보고와 일치하며 예상 밖 실패 0이다.
3. **구현 차단 항목 모두 해소: 예.** B① 제품 코드 구현은 착수 가능하다. 단, 첫 변경 전에 R4-N2의 wildcard 배정을 명시적으로 분리하고, B① 완료 전 R4-N3 sparse-hole 대조를 추가해야 한다.
4. **B① 이후 순서:** B① PASS → B② PASS → B③ PASS → B④ PASS. 각 단위에서 위 §7의 테스트와 P1 전체를 통과시키고 새 예상 밖 실패가 0이어야 다음 단위로 간다.
5. **G0 전 금지:** 단순 상품 부재 자동 삭제·제외, 불확실 배송 그룹 자동 승계, `complete:true`만으로 제거하는 구현은 금지한다. 불확실 부재는 S1 `removal-unconfirmed` + Excel 차단을 유지한다.

