# P2-2 B② Codex 독립 재검증 보고서

- 검증일: 2026-11-19 (Asia/Seoul)
- 대상: `dd17e2b5d714558ab3b0f2d54d4c866d19f23326`
- 기준: `fe727d1`
- 경로/브랜치: `C:/Users/monmi/orca/workspaces/edu-fine-helper/verify-p2-2ab`, `monmi0817-tech/verify-p2-2ab`
- 제약: 실제 브라우저·서비스 미실행, 제품 코드·테스트 무수정

## 1. Git 상태와 범위

시작 HEAD는 `121cff9b83515f8b2871bb8a839518bce4f95837`이고 clean이었다. 일반 권한의 `git merge --ff-only monmi0817-tech/feat-p2-2-identity`는 연결 Worktree의 `ORIG_HEAD.lock` 권한 오류로 아무 변경 없이 실패했고, 승인된 같은 명령을 권한 상승으로 1회 재실행해 대상까지 직선 fast-forward했다. 범위는 `183d72d → 9d05081 → c9bc913 → f782c9a → 2fa225a → dd17e2b`이다.

`fe727d1..dd17e2b` 변경은 다음 6개 파일뿐이다.

- `docs/storage-design.md`
- `shared/coordinator.js`
- `shared/store.js`
- `shared/utils.js`
- `tests/unit/p2-2de-design.test.js`
- `tests/unit/resolved-retention.test.js`

manifest, content/, popup/, background.js, package*, editor/와 기존 검증 보고서는 무변경이다. 코드의 영속 형식 변경은 승인된 결정적 백업 키, `done[r].b`, S1 상세/포인터·`creator`·`createdSeq`, `restore-backup`, `openIdentityReviews` D-2 확대와 기존 `phase1` 재사용에 한정된다. journal·TTL·자동 삭제는 없다.

## 2. 승인된 테스트 변경 검토

### 2.1 E1·E2

- **E1 PASS:** `resolved-retention.test.js`의 `withHistory`, `rediscover`, `assertSettled`만 결정적 키로 바뀌었다. 테스트 이름·기대 결과·백업 보존 단언은 유지됐고, `assert.ok` 전제 확인이 추가되어 조회 실패가 공허 통과하지 않는다. 새 키 반복 해결은 이 파일, 옛 키와 새 키의 공존·옛 키 읽기는 `P2DE-B2-BACKUP-LEGACY-KEY-COEXIST`가 별도로 검증한다.
- **E2 PASS:** 기존 restore 2건의 요청 fixture에만 `baseRevs`와 `backupDigest`가 추가됐다. 결과·보존 단언은 그대로다.

### 2.2 사후 승인 4곳

`git diff 9d05081..dd17e2b -- tests`는 `p2-2de-design.test.js`의 15행 추가/3행 삭제뿐이며 B07, C01, C09, `s1Context` 네 곳과 정확히 일치한다.

- **B07 PASS:** `restoreSeed`의 `backup ?? 기본값` 때문에 `null`이 정상 백업으로 바뀌던 fixture 결함을 실제 `null` 저장으로 고쳤다.
- **C01 PASS:** 포인터 draft 쓰기를 실제로 계속 실패시키고 미커밋 상세 보존·Q1 무변화를 단언한다.
- **s1Context PASS:** 순수 계획 함수 호출 전에 모의 worker만 정지한다. 제품 자동 처리는 바꾸지 않았다.
- **C09 WEAK/승인 조건 준수:** 현재 단언은 대기 중 creator 상세 보존만 본다. 같은 회차 실제 S1 생성·정리 경쟁은 검증하지 않으며 §14-7-16에 P2-2d3 종단 테스트 필수로 정확히 이월됐다.

승인 전 커밋이라는 절차 위반은 사실이다. §14-7-16의 재발 방지(고정 커밋 뒤 모든 tests diff를 커밋 전 ask, 커밋 직전 범위 점검, 실패 원인 계측 후 승인)가 적절하지만, 사후 승인은 이미 발생한 절차 위반을 소급해 없애지는 않는다. 이번 diff 자체에는 사후 승인 범위 밖 변경이 없어 INVALID 사유로 보지는 않았다.

## 3. 테스트 결과

### 3.1 전체 3회

| 회차 | tests | pass | fail | duration_ms |
|---:|---:|---:|---:|---:|
| 1 | 938 | 840 | 98 | 352526.7116 |
| 2 | 938 | 840 | 98 | 354215.0452 |
| 3 | 938 | 840 | 98 | 339239.9738 |

3회 모두 숫자가 같고 3회차 정규화 실패 이름 98개의 SHA-256은 `764481120a6e65ae0fd6fbede01d3a4328f72d7957580b4b12a7162df4f9e5eb`이다. 신규 실패·PASS→FAIL·예상 밖 실패는 0이다.

### 3.2 B② 신규 55건과 수정 전 재현

- 대상: `node --test --test-name-pattern "P2DE-B2-" tests/unit/p2-2de-design.test.js` → **55/55/0**.
- 수정 전(사후 승인 보정까지 포함한 `f782c9a` archive): 같은 명령 → **55/18/37**. 37건은 B② 기능 부재로 실패했고 18건은 보존·대조였다.
- 판정: **VALID 53 / WEAK 2 / INVALID 0**. WEAK은 실제 MV3 다중 키 set 원자성을 모의 저장소로만 확인하는 A12와 실제 S1 생성 경로가 없어 대기 creator 보존만 보는 C09이다.

다만 아래 B2-N1 반례가 기존 55건의 손상 백업 행렬 누락을 증명하므로 “55/55”만으로 구현 안전성을 증명하지 못한다.

### 3.3 P1 핵심

직접 단독 실행 결과는 `merge 5/5`, `conflict 13/13`, `concurrency 18/18`, `idempotency 19/19`, `integrity 12/12`, `resolved-retention 15/15`, `editor-ui 9/9`, 합계 **91/91**이다.

### 3.4 106→98 감소 8건

다음 7건은 표적 실행에서 모두 PASS했고 코드 경로와 단언을 대조해 실제 해결로 판정했다.

1. `P2DE-M2-RESOLVE-RETRY-NODUP`
2. `P2DE-FAIL-PHASE1-WRITE`
3. `P2DE-FAIL-PHASE1-QUOTA`
4. `P2DE-FAIL-RESTART-BETWEEN`
5. `P2DE-N5-ORPHAN-S1-CLEANUP`
6. `P2DE-N5-RESTORE-BACKUP-META-CONFLICT`
7. `P2DE-N5-RESTORE-BACKUP-RETRY`

여덟 번째 `P2DE-Q1-EXCLUDED-S1`은 **의도하지 않은 PASS**다. fixture의 상세가 B② 정상 상세 형식(`gen/creator/createdSeq`)을 충족하지 않아 손상 상세 fail-closed로 막힌 것이며, 정상 S1 차단 증거가 아니다. 이 밖 감소·신규 55건에 fixture 오류나 공허 통과로 새로 PASS한 항목은 찾지 못했다.

## 4. 공식 기준 실패 목록 확정안

공식 기준은 아래 **98건**으로 제안한다. 정확한 집합은 다음 네 파일의 실패 이름 전체이며, 다른 파일 실패는 없다.

### `p2-2de-design.test.js` — 39건

`P2DE-C4B-DEL`, `P2DE-EDITOR-REASON`, `P2DE-REBASE`, `P2DE-R2M1`, `P2DE-R2M1 금액 X→Y`, `P2DE-Q3-EXCEL`, `P2DE-R2H1`, `P2DE-R2H1-FAILURE`, `P2DE-H4-OBSERVATION-ORDER-POPUP`, `P2DE-POLICY1-NO-PROOF`, `P2DE-POLICY1-GENERATION-MISMATCH`, `P2DE-C4B-DEL-SHIPPING`, `P2DE-POLICY4-NO-EVICTION`, `P2DE-DER-H1-LEGACY-NOMETA-ISOLATE`, `P2DE-H2-RECLICK-SAME-STATE`, `P2DE-H2-RECLICK-COVERAGE-CHANGED`, `P2DE-M1-POPUP-EXTRACTEDAT`, `P2DE-M1-RETRY-FROZEN-EXTRACTEDAT`, `P2DE-UPG-V1-NOMETA-REFUSED`, `P2DE-M4-TIE`, `P2DE-M4-FUTURE`, `P2DE-DEC3-REMOVAL-UNCONFIRMED-EXCEL`, `P2DE-Q3-SNAPSHOT-RACE`, `P2DE-EXPORT-RECHECK-C2-DETECT`, `P2DE-EXPORT-RESIDUAL-AFTER-C2-WARN`, `P2DE-EXPORT-RECHECK-LIMIT`, `P2DE-Q3-EXPORT-CHANGE-REAPPROVE`, `P2DE-N3-OH-ORDER-INSENSITIVE`, `P2DE-N3-OH-COVERAGE-SENSITIVE`, `P2DE-N5-CLOCK-TIE-1000`, `P2DE-N5-CLOCK-AFTER-2001`, `P2DE-N5-CLOCK-BEFORE-600001`, `P2DE-N5-CLOCK-FUTURE-BEYOND`, `P2DE-N5-CLOCK-INVALID-ISO`, `P2DE-N5-CLOCK-SLEEP-RESUME`, `P2DE-N5-CLOCK-ROLLBACK-RESTART`, `P2DE-POL3-MANUAL-CREATION-PROOF`, `P2DE-POL3-SOURCE-FIELD-NOT-PROOF`, `P2DE-N3-OH-EVIDENCE-SENSITIVE`.

### `p2-2-identity.test.js` — 11건

`SPEC-R1 G마켓 BOX`, `SPEC-R1 G마켓 빈 규격`, `SPEC-R1 11번가`, `SPEC-R1/DEDUP G마켓`, `DEDUP G마켓→11번가`, `DEDUP 11번가→G마켓`, `DEDUP G마켓 판매자 A/B`, `DEDUP 11번가 판매자 s1/s2`, `DEDUP G마켓 판매자 키 없음`, `DEDUP 11번가 판매자 키 없음`, `P2-2 회귀(결정 ③ B·Q4)`.

### `p2-2-identity-r.test.js` — 22건

`MISS-1/NEW-H4`, `MISS-1/M1`, `NEW-L1/NEW-H1/R-L2 G마켓`, `NEW-L1 11번가`, `MISS-3/NEW-H3`, `MISS-4/NEW-H2`, `MISS-4/NEW-H2·R-H1`, `MISS-4/S1 2→1`, `MISS-4/S1 Excel`, `MISS-4/M3/S3`, `MISS-4/M11·M13·Q4`, `MISS-4/M11 신규 상품`, `MISS-7/M11`, `MISS-7 품명`, `MISS-7 수량 수렴`, `MISS-7/M2`, `MISS-8 G마켓`, `MISS-8/NEW-M1 11번가 유일`, `MISS-8/NEW-M1 11번가 비추이`, `MISS-9/M1 배송비`, `MISS-9/M1 무료배송`, `회귀#4-R/M6·M11`.

### `p2-2-identity-r2.test.js` — 26건

`R-H1 G마켓`, `R-H1 대조 11번가`, `R-H1/M11`, `R-M1 SI4`, `R-M1 SI6`, `R-M1 SI2`, `R-M2 11번가 line`, `R-M2 11번가 seller`, `R-M2·Q4`, `D1 legacy 미대응`, `D1 legacy 승격`, `D2 수량 충돌`, `D2 current 해결`, `D2 incoming 해결`, `D3 체크 해제`, `D3 재선택`, `D3 명시 삭제`, `D4 동일 배송 그룹`, `D4 판매자 A/B`, `D4 구성 변경`, `D5 기본 차단`, `D5 제한 적용`, `D5/SI9`, `M11`, `M13`, `S-STATE`.

긴 한글 설명의 원문은 각 테스트 파일의 동일 이름이며, 위 축약은 접두와 식별 문구를 보존한다. 공식 자동 비교에는 축약 문자열이 아니라 3회차 정규화 전체 이름 집합과 위 SHA-256을 사용해야 한다.

## 5. 저장·백업·복구 계약 검토

### 5.1 결정적 백업과 phase1

**PASS.** `applyResolve`는 요청 생성 시각을 `resolvedAt`으로 써 재처리 bytes를 결정적으로 만들고, `draftBackup:<conflictId>:<resolveRequestId>`와 대기 원문의 `phase1`을 한 `storage.set`으로 선기록한다. 존재 확인은 own-property이며 정상 형식·원문 hv:2·canonical bytes가 모두 같을 때만 재사용한다. draft·done·opResults·`done[r].b`는 다음 단일 draft set이고, 실패·재시작·응답 유실에서 효과 1회를 테스트한다. 옛 백업 값은 자동 변경하지 않는다.

### 5.2 restore-backup stale·부분 적용·메타데이터

**FAIL — B2-N1 제외 경로는 PASS.** `baseRevs`와 `backupDigest`는 hv:2 입력이며, digest/현재 rev/식별 메타가 다르면 전체 거부한다. 대상 품목이 하나라도 없으면 부분 적용하지 않고, 현재 없는 품목은 추가하지 않는다. 정상 백업에서는 승인된 사용자 필드만 복구하고 현재 `origin`, `extracted`, `shipping.group`을 유지한다. 그러나 “정상 백업” 판별이 해결 전 품목 본문과 중복 ID를 충분히 검증하지 않아 아래 High 반례가 이 계약을 깨뜨린다.

### 5.3 S1 상세·orphan·Excel 경계

**부분 PASS.** 계획 함수는 상세+phase1을 한 set으로 제시하고 포인터를 2단계 draft set으로 분리한다. 결정적 gen, 점유 거부, 대기/격리 원문 보존, 완료 증거가 불확실할 때 보존, 손상 컨테이너 D-2와 포인터→상세 누락/손상 fail-closed가 구현됐다. 정상 S1 차단은 의도대로 아직 없으며 P2-2e2 전 Release·배포 금지가 문서화됐다. 실제 S1 producer와 같은 회차 생성·정리 경쟁은 C09/P2-2d3 종단 테스트 전 **미검증**이다.

### 5.4 resolvedAt 영향과 기존 hash

제품 코드에서 백업 `resolvedAt` 읽기는 0곳이고 `draft.resolved[id].at` 정리와 별개다. 기존 데이터는 마이그레이션하지 않는다. 독립 비교에서 `fe727d1`과 대상의 import/patch/resolve/legacy-ack 4개 hv:2가 모두 바이트 동일했다. `OP_CONTENT_FIELDS`는 20→24개지만 새 필드가 없는 기존 op의 canonical 입력은 같다.

## 6. 반례 44건·R7-I1~I18 대응

§14-7-16 대응표의 산식은 44건과 일치한다: 재현 8, 기능 부재 18, 위험 가드 2, 대조 14, P2-2d3 이월 1(C09), 저장 계층 한계 1(D03). A01~A12, B01~B10, C01~C10, D01~D12를 테스트/코드와 대조했다.

- R7-I1~I7, I9~I17: 승인 범위에서 구현·대조가 일치한다.
- R7-I8: **B2-N1 때문에 미해소.** 손상 백업을 정상으로 받아 사용자 필드를 임의 복구/삭제할 수 있다.
- R7-I18: 단일 service worker 조정자 큐 안에서만 직렬화를 보장한다. 실제 MV3 다중 키 set 원자성, 외부 저장 변경, 동시 service worker는 미검증/비보장으로 정확히 문서화됐다.
- C09: 해결로 과장하지 않고 P2-2d3 이월로 표시됐다.

## 7. 새로 발견한 문제

### B2-N1 — High — 손상 백업이 정상으로 통과해 사용자 입력을 삭제하거나 중복 품목 중 첫 값을 임의 선택

- 근거: `shared/utils.js:478-485`의 `isRegularBackup`은 각 conflict entry의 `current`/`incoming`을 단지 `undefined|null|plain object`로만 확인하고, 해결 전 품목의 필수 필드·정규화 가능성·동일 `itemId` 중복을 검증하지 않는다. `shared/coordinator.js:588-599`는 `find`로 첫 중복 항목을 고른 뒤 `restoredItem`에서 백업에 없는 사용자 필드를 삭제한다.
- 독립 합성 명령: `node -e`로 `tests/unit/helpers/editor-page`의 합성 저장소/팝업 하네스를 사용해 `restore-backup`을 직접 제출했다(실제 브라우저·서비스 없음).
- 반례 1: 메타데이터 없는 P1 현재 품목 `{name:'원본', option:'BOX', quantity:3, totalPrice:9000}`와 백업 entry `current:{}`. 결과는 `status:'applied'`, `seq:7`, 품목은 `{id:'a', source:'직접 추가', url:''}`만 남았다. 품명·규격·수량·금액이 조용히 삭제됐다.
- 반례 2: 같은 `itemId:'a'`의 정상 모양 entry 두 개에 `option:'FIRST'`와 `option:'SECOND'`. 결과는 `status:'applied'`이고 첫 `FIRST`가 임의 선택됐다.
- 영향: “불확실하면 전체 거부”, 사용자 입력 보존, 부분/임의 선택 금지, R7-I8을 위반한다. 저장소 손상이나 수동 복구 데이터에서 실제 사용자 데이터 손실을 만들 수 있으므로 High다.
- 필수 수정/담당: **B②-R**, `isRegularBackup`에서 conflict entry의 유일한 `itemId`, 현재/복구 대상 품목의 정상 사용자 필드 도메인과 shipping 구조를 검증하고 하나라도 불명확하면 `backup-invalid`로 전체 거부한다. `RESTORE-CORRUPT-BACKUP-MATRIX`에 `EMPTY_CURRENT`, 필수 필드 누락/형식 오류, `DUPLICATE_ITEMID_DIFFERENT`를 추가해 품목·rev·seq·백업 bytes 불변을 단언해야 한다.

## 8. 결론

- **최종 판정: FAIL**
- 전체 3회, P1 91건, 신규 B② 55건은 기대대로였고 승인된 테스트 변경·형식 범위도 준수했다. 그러나 B2-N1은 restore-backup이 손상 백업에서 사용자 입력을 조용히 삭제하거나 임의 선택하는 High 데이터 보존 결함이다.
- 공식 기준 실패 집합은 위 98건으로 제안하지만, B2-N1 재현 테스트를 추가하면 수정 전에는 새 예상 실패가 생겨야 한다. B②-R에서 그 테스트와 제품 수정이 함께 독립 검증되기 전에는 이 구현을 완료로 볼 수 없다.
- C09는 P2-2d3 실제 producer 종단 테스트, 정상 S1 Excel 차단은 P2-2e2가 담당한다. 실제 MV3 원자성은 실제 브라우저 실행 금지로 미검증이다.

**B③ 자동 진행 가능: 아니오(B2-N1 High 데이터 손실 결함을 B②-R에서 먼저 해소·독립 검증해야 함)**
