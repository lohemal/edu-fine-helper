# P2-2 B④ Codex 독립 재검증 보고서

- 검증일: 2026-11-19 (Asia/Seoul)
- 기준: `c53ccb4feabdf2d2a0882e6547184a51a350a06c`
- 대상: `2ccf745dc0e8dc7b7f54f7f91e8f48ddd3c97ae2`
- 범위: B④ 삭제 증거·복원·생성 기록·조건부 provenance 승계, B①~B③-R 회귀
- 실제 서비스·브라우저: 실행하지 않음

## 1. Git 상태와 범위

검증 Worktree가 기준 커밋에서 깨끗한 것을 확인한 뒤 다음 명령을 한 번 실행했다.

```powershell
git merge --ff-only monmi0817-tech/feat-p2-2-identity
git rev-parse HEAD
git status --short --branch
```

fast-forward 결과는 `2ccf745dc0e8dc7b7f54f7f91e8f48ddd3c97ae2`다. 대상 diff는 `docs/storage-design.md`, `shared/coordinator.js`, `shared/store.js`, `shared/utils.js`, `tests/unit/p2-2de-design.test.js`뿐이다. `editor/`, `popup/`, `manifest.json`, `content`, `background.js`, `package.json`은 바뀌지 않았다. 새 namespace·journal·잠금·자동 삭제·manifest version 변경도 없다.

구현은 승인 형식인 `draft.metaTombstone`, 품목 `provenance.creation`, 충돌 항목 `baseRev`, patch `changes[].baseItem` 및 tombstone의 `provenance/deletedBy/source`에 한정된다. 단, 아래 B4-N1·N2 때문에 저장 계약의 엄격한 복원 검증은 완성되지 않았다.

## 2. 테스트 결과

### 2.1 전체 3회

```powershell
npm.cmd test
```

| 회차 | 전체 | 통과 | 실패 | 정규화 실패 ID SHA-256 |
|---|---:|---:|---:|---|
| 1 | 1080 | 1027 | 53 | `999fe1a016ad6b88f36e33672b301855a7aae0e389434b9daec3bdbc2da97f88` |
| 2 | 1080 | 1027 | 53 | 동일 |
| 3 | 1080 | 1027 | 53 | 동일 |

세 회차 실패 이름 집합은 동일했다. 공식 기준 98건(SHA-256 `764481120a6e65ae0fd6fbede01d3a4328f72d7957580b4b12a7162df4f9e5eb`) 대비 신규 실패는 0이다. B③-R의 63건에서 빠진 것은 정확히 다음 B④ 소유 10건이며, 모두 3회차 로그에서 실제 PASS를 확인했다.

`P2DE-C4B-DEL`, `P2DE-C4B-DEL-SHIPPING`, `P2DE-DER-H1-LEGACY-NOMETA-ISOLATE`, `P2DE-POL3-MANUAL-CREATION-PROOF`, `P2DE-POL3-SOURCE-FIELD-NOT-PROOF`, `P2DE-POLICY1-GENERATION-MISMATCH`, `P2DE-POLICY1-NO-PROOF`, `P2DE-POLICY4-NO-EVICTION`, `P2DE-REBASE`, `P2DE-UPG-V1-NOMETA-REFUSED`.

공식 98건 대비 감소 45건의 분류는 B③ 실제 해결 16, 기존 의도 밖 PASS 19, 위 B④ 10이다. 신규 의도 밖 PASS는 찾지 못했다. 공식 기준 98건과 그 SHA는 갱신하면 안 된다.

### 2.2 단독 회귀

```powershell
node --test tests/unit/merge.test.js tests/unit/conflict.test.js tests/unit/concurrency.test.js tests/unit/idempotency.test.js tests/unit/integrity.test.js tests/unit/resolved-retention.test.js tests/unit/editor-ui.test.js
# 91/91

node --test --test-name-pattern "P2DE-B2-" tests/unit/p2-2de-design.test.js
# 89/89

node --test --test-name-pattern "P2DE-B4-|P2DE-B3-EDITOR-ADD-NO-PROVENANCE" tests/unit/p2-2de-design.test.js
# 41/41

node --test --test-name-pattern "P2DE-B3R-N1-|P2DE-B3-|P2DE-H2-RECLICK|P2DE-M1-POPUP|P2DE-M1-RETRY|P2DE-M4-TIE|P2DE-M4-FUTURE|P2DE-N3-OH-|P2DE-N5-CLOCK-|P2DE-H4-OBSERVATION" tests/unit/p2-2de-design.test.js
# 90개 중 89 PASS, H4 1 FAIL
```

B②·P1 회귀는 없다. B③/B③-R 범위의 유일한 실패는 `P2DE-H4-OBSERVATION-ORDER-POPUP`의 정상 S1 Excel 차단 단언이며 P2-2e2 미완성이다.

## 3. 필수 항목 1~17 판정

### 3.1 Y1 사용자 데이터 손실 — PASS(보고된 경로), 신규 경계 FAIL

`P2DE-B4-PATH2-IMPORT-CAUSE-NO-TRANSFER`는 수정 전 import-replace tombstone의 provenance를 무조건 승계하면 다음 가져오기가 되살린 사용자 규격·수량을 지우는 Y1을 고정한다. 대상은 import-replace 원인에서는 관측 provenance를 승계하지 않아 혼재 S1 보류로 전환하고 사용자 값이 남는다. editor-delete·resolve-delete는 엄격 검증 뒤 기존 provenance를 승계한다.

그러나 3.17의 B4-N1은 shipping 컨테이너가 통째로 빠진 정상 입력 경계에서 식별 메타데이터를 다시 조용히 잃는다. 따라서 B④ 전체 데이터 손실 차단은 FAIL이다.

### 3.2 세 삭제 경로·원자성 — PASS(코드/합성 저장소), 실제 MV3 미검증

`appendTombstone`은 `applyPatch`의 editor-delete(`shared/coordinator.js:278`), `applyImport`의 import-replace(`:96`), `applyResolve`의 resolve-delete(`:384`)에서 공용으로 호출된다. 삭제 효과·tombstone·done은 최종 draft 한 set에 들어간다. `P2DE-B4-TOMBSTONE-PATCH-ATOMIC`, `-IMPORT-REMOVE`, `-RESOLVE-DELETE`, `-QUOTA-FAIL-CLOSED`가 저장 실패·재시도 시 한쪽만 남지 않음을 확인한다. 실제 MV3 `chrome.storage.local.set` 원자성은 브라우저 금지 때문에 미검증이다.

### 3.3 삭제 원인 위조·불일치 — PASS(정상 생성 경로), 손상 entry 엄격성 부분 FAIL

조정자가 cause에서 opType을 결정하고 `isTombstoneEntry`는 세 허용 pair만 받는다(`shared/utils.js:545-550`). 요청자가 보낸 provenance/creation은 신규 생성 경로에서 무시된다. 다만 B4-N2처럼 `hadMeta`와 실제 메타 필드의 모순, creation의 허용 opType/channel 조합은 엄격히 거부하지 않는다.

### 3.4 최신 삭제·세대·식별 메타·source — PASS(정상 entry), B4-N2 조건부

`restorationOf`는 최신 배열 원소만 보고 `itemBorn <= baseRev < deletedSeq`, source, origin/extracted/group canonical 일치를 검사한다(`shared/coordinator.js:145-169`). 이전 세대로 후퇴하지 않고 불일치는 `meta-conflict`/`tombstone-generation-mismatch`다. 그러나 “엄격 유효한 entry” predicate 자체가 의미 모순을 놓치는 B4-N2가 남는다.

### 3.5 여러 품목 전체 적용/거부 — PASS

`applyResolve`는 모든 deleted-elsewhere 선택을 먼저 `restorationOf`로 계획하고 하나라도 실패하면 적용 루프 전에 invalid를 반환한다(`shared/coordinator.js:371-390`). `P2DE-B4-MULTI-RESOLVE-ALL-OR-NOTHING`과 snapshot 단언이 품목·rev·born·tombstone·충돌·백업 불변을 확인한다.

### 3.6 creation/관측 provenance 분리 — PASS

관측 predicate는 `isObservationProvenance`이고 creation-only 품목은 B③ refs에 포함하지 않는다. 신규 add는 조정자 creation만 쓰고, unchanged 전진은 creation을 보존한다. 혼재 행은 B③-R 전체 hold를 유지한다. Q6 변경은 “provenance 없음”을 “관측 provenance 없음 + 조정자 creation 있음 + 요청자 위조 없음”으로 강화했다.

### 3.7 REBASE baseItem 검증 — PASS(승인 계약 기준)

store는 기준 원문을 `baseItem`으로 보내고 coordinator는 plain object, 같은 id, 정수 baseRev, 같은 세대, 사용자 필드 동일, `origin.product` 동일을 검사한다(`shared/coordinator.js:173-182`, `shared/store.js:365-366`). 검증 실패는 기존 충돌 경로로 간다. baseItem은 메타 복원 원본으로 쓰지 않고 현재 메타/provenance를 보존한다.

### 3.8 B② 백업·restore-backup — PASS

결정적 `draftBackup:<conflictId>:<resolveRequestId>`, phase1, 백업 규칙 A, baseRevs/backupDigest, 현재 식별 메타 유지가 그대로다. B② 89/89이며 `P2DE-B4-BACKUP-COMPAT`은 B④ resolve 백업과 restore-backup 뒤 tombstone bytes가 바뀌지 않음을 확인한다.

### 3.9 B③-R 혼합 보류 — PASS

creation-only와 관측 provenance를 분리한 뒤에도 provenance 있는 행/없는 행 혼재는 관측 시각과 무관하게 전체 hold다. import-replace 복원은 관측 provenance를 승계하지 않아 다음 import가 사용자 값을 지우지 않고 혼재 보류한다. B③ 묶음 90건 중 H4 Excel 1건 외 89건이 통과했다.

### 3.10 hv:2 호환 — PASS

`baseItem`은 기존 `changes` 내부 값이므로 새 요청 hash에는 반영되지만 baseItem 없는 기존 op canonical 입력은 바뀌지 않는다. `P2DE-B4-BASEITEM-LEGACY-HASH`가 기존 고정 hash `s256:MC6IXhBWg6fKQeH7YYzn3k8fvot7VAPFoUYy5fVLK9I`를 확인하고 같은 requestId에서 baseItem만 바뀐 변형을 rejected로 고정한다.

### 3.11 용량·보존·quota — PASS(합성), 후속 필요

자동 삭제는 없다. 합성 측정은 305 entry, 159,601 bytes(평균 약 523 bytes), draft의 약 99.6%였다. quota 실패는 deletion/tombstone/done 모두 미적용, op 대기, blocked로 fail-closed한다. 실제 브라우저 quota와 장기 사용량은 미검증이며 저장량·성능 측정 뒤 보존 정책을 정해야 한다(P2-2e2 이후 운영 결정).

### 3.12 CAS·브라우저 원자성 표시 — PASS(문서), 런타임 미검증

§14-7-21/22는 단일 coordinator 직렬화만 보장하고, 두 worker·외부 저장 변경·CAS 부재의 append 유실과 실제 MV3 set/quota는 비보장으로 적었다. 과장된 보장 주장은 찾지 못했다.

### 3.13 ensureGen 이관 — PASS(B① 허용 이관), 관찰 필요

독립 합성에서 gen 없는 정상 itemized deleted-elsewhere 기록과 손상 tombstone entry를 두고 resolve했다. 처리 회차 시작의 `ensureGen`이 먼저 `v:2`, `gen`, `gen0`, `mig:'p2-2d'`를 기록하고, resolve는 `invalid/restore-base-missing`이었다. 충돌 items, 사용자 품목, rev, born, seq, tombstone은 바뀌지 않았고 invalid done/opResult만 추가됐다. 이는 `shared/coordinator.js:667-674, 1132-1155`의 B① 결정적 이관이며 B④가 복원 거부를 우회한 것이 아니다. 다만 “거부 전후 충돌 key bytes 완전 동일”이라고 단언하면 틀리므로 보고·테스트에서 이관 필드와 사용자 데이터 불변을 구분해야 한다.

### 3.14 테스트 변경 검증력 — PASS(승인 변경), 경계 누락 WEAK

`c53ccb4..9fd3a96`에서 기존 테스트 변경은 Q6 한 건뿐이고 나머지는 추가다. `9fd3a96..718fa45`의 세 보정은 승인 조건과 일치한다: REPEAT-GENERATIONS는 `revs?.a`만, CREATION-RECORDS는 G마켓 품목을 명시 선택하고 정확히 하나를 단언, ENTRY-STRICT는 fixture에 gen/gen0만 추가한다. `git diff 718fa45..2ccf745 -- tests`는 비어 있다.

Q6는 위조 관측값 무시 단언을 유지·강화한다. 다만 `P2DE-C4B-DEL-SHIPPING`은 incoming에 shipping 객체가 있고 group만 없는 경우만 다루며, shipping 객체 자체가 없는 B4-N1을 놓친다. `TOMBSTONE-ENTRY-STRICT`도 필수 필드 누락만 다루고 의미 모순 B4-N2를 놓친다. 따라서 신규 41건은 개별 기대에는 VALID지만 복원 경계 커버리지는 WEAK다.

### 3.15 전체 테스트·실패 집합 — PASS(재현), 전체 제품은 미완성

3회 `1080/1027/53`, 세 회차 실패 ID SHA 동일, 공식 98 대비 신규 실패 0, B③-R 63 대비 감소 10을 재현했다. P1 91/91, B② 89/89, B④ 41/41이다. 그러나 H4 및 다른 53건이 남아 전체 통합 테스트 상태는 PASS가 아니다.

### 3.16 반례 50건 + Y1~Y4 — 부분 해소

- B4-01, 03~21, 23~41, 48~50 및 Y1·Y2·Y4: 승인 범위의 코드/테스트에서 의도한 경로를 확인했다.
- **B4-02 부분:** group만 빠진 shipping 객체는 복원하지만 shipping 객체 자체가 없으면 B4-N1로 group을 잃는다.
- **B4-22 부분:** 필수 필드 누락은 거부하지만 `hadMeta`와 실제 메타의 의미 모순은 B4-N2로 통과한다.
- B4-42·43: CAS/외부 변경 런타임 비보장.
- B4-44·45: 실제 장바구니 삭제 판정·교차 ID 대응은 P2-2d3/G0.
- B4-46·47: 개인정보 최소화/용량 측정은 구현됐으나 보존 기간·정리 정책은 후속 결정.
- Y3: 승계 provenance의 과거 appliedSeq를 그대로 유지해 더 보수적으로 hold될 수 있는 알려진 안전 방향 한계.

따라서 개발 기록의 “50+Y1~Y4 대응” 표는 추적성은 있으나 B4-02와 B4-22를 완전히 해소한 것으로 읽으면 안 된다.

### 3.17 승인 범위 — PASS

editor/popup/manifest 등 금지 파일은 무변경이고 B④ 외 P2-2d3/e1/e2 기능을 앞당기지 않았다. 형식 변경은 승인 목록뿐이다.

## 4. 새로 발견한 문제

### B4-N1 — High — incoming에 shipping 객체가 없으면 tombstone의 `shipping.group`을 조용히 버리고 applied

- 근거: `shared/coordinator.js:159-163`은 `tomb.group`이 있어도 `incoming.shipping`이 plain object일 때만 group을 복사한다. 객체가 없을 때 거부하지도 shipping을 만들지도 않고 `applied`로 진행한다.
- 독립 합성: shipping.group만 식별 메타로 가진 배송 행을 editor-delete한 뒤, 오래된 창이 shipping 객체 자체가 없는 같은 ID 품목을 저장해 deleted-elsewhere 충돌을 만들고 incoming으로 해결했다. 결과는 `status:'applied'`, 복원 품목에 `shipping`/`group` 없음, tombstone은 `hadMeta:true`와 원래 group을 그대로 보유했다.
- 재현 명령: `node -e` + `tests/unit/helpers/editor-page` 합성 저장소를 사용했다. 실제 브라우저/서비스는 쓰지 않았다.
- 영향: 식별 메타데이터의 조용한 소실, B4-02/R9-I15, “불확실하면 전체 거부” 위반이다. 구형/불완전 편집기 사본 경계에서 정상 도달 가능하므로 High다.
- 필수 수정: `tomb.group`이 있는데 incoming shipping 컨테이너가 없으면 기본값을 발명하지 말고 전체 `invalid`(`restore-base-missing` 또는 명시 코드)로 거부하거나, 계약상 신뢰 가능한 shipping 행 판별 후 group을 보존하는 방식을 사용자 승인받아야 한다. `P2DE-B4-C4B-DEL-SHIPPING-CONTAINER-ABSENT`에서 품목·rev·seq·충돌·tombstone·백업 불변과 Q1 유지를 단언해야 한다.

### B4-N2 — Medium — 엄격 tombstone predicate가 의미 모순과 creation 허용 조합을 검증하지 않음

- 근거: `shared/utils.js:547-555`는 각 메타 필드 타입과 `hadMeta` 타입만 보며 `hadMeta === (origin/extracted/group 중 객체 존재)`를 확인하지 않는다. `isCreationRecord`(`:543-544`)도 임의의 문자열 opType/channel을 허용해 계약의 `patch/editor-add`, `import/popup-import` 조합을 강제하지 않는다.
- 독립 합성: 정상 tombstone의 `hadMeta`만 false로 바꾸고 origin 객체는 그대로 둔 뒤 무메타 incoming 복원을 요청했다. entry가 유효로 인정되어 `applied`, 복원 품목의 origin은 소실됐다.
- 영향: 손상/불명확한 삭제 증거를 “원래 무메타” 또는 생성 증거로 오신뢰할 수 있어 Q2 엄격 검증과 R9-I3/I6/I7을 위반한다. 저장 손상·수동 복구 경계이므로 Medium이지만 B④ 완료 조건에는 직접 영향한다.
- 필수 수정: hadMeta-메타 존재 일치, creation opType/channel 허용 pair, 필요하면 source/세대 관계를 원본 기준으로 검증하고 하나라도 모순이면 entry 전체를 증거로 쓰지 않아야 한다. 의미 모순 matrix와 전체 불변 snapshot 테스트가 필요하다.

## 5. 이관·미검증 항목

- **H4 / P2-2e2:** 정상 S1이 있으면 Excel 전체 차단. 현재 알려진 실패 1건으로 전체 통합 PASS 아님.
- **P2-2d3:** import-replace로 되살린 출처 없는 행의 품목 대응, 실제 장바구니 삭제 판정, 교차 ID 대응, 배송비 3,000원 사용자 입력 소실.
- **P2-2e1:** S1 정식 검토·해결 화면과 누적 상태 처리.
- **P2-2e2:** Excel 차단·Q3 승인/재확인 및 export race.
- **G0:** 실제 쇼핑몰 DOM의 삭제·품절·로딩·선택 해제·식별키 변경 증거. 실제 페이지를 사용하지 않아 미검증.
- **런타임:** CAS 부재, 동시 service worker, 실제 MV3 multi-key set 원자성, 실제 quota. 합성 저장소 밖 보장하지 않는다.

## 6. 최종 판정

### B④ 범위 판정: **FAIL**

삭제 세 경로, 원자 저장, 정상 tombstone 세대/identity/source 검사, B′ provenance 승계, Y1 차단, REBASE, B②/B③/P1 회귀는 구현됐다. 그러나 B4-N1 High가 정상 도달 가능한 구형/불완전 incoming에서 `shipping.group` 식별 메타데이터를 조용히 소실시키고, B4-N2 Medium은 손상 tombstone을 엄격 증거로 오신뢰한다. 사용자 규칙상 B④ 범위의 새 High/Medium이므로 PASS/CONDITIONAL PASS가 불가능하다.

### 전체 통합 테스트 결과: **미완성(전체 PASS 아님)**

세 회차 모두 `1080/1027/53`; 신규 실패는 없지만 53건이 남고 H4 Excel 단언이 포함된다. 테스트 숫자의 안정성은 구현 완결성을 대신하지 않는다.

### 남은 지적과 담당

| 항목 | 심각도 | 담당 단계 |
|---|---|---|
| B4-N1 shipping 컨테이너 부재 시 group 소실 | High | **B④-R, 종합 보고 전 필수** |
| B4-N2 tombstone 의미 일관성·creation pair 미검증 | Medium | **B④-R, 종합 보고 전 필수** |
| H4 정상 S1 Excel 차단 | High(통합) | P2-2e2 |
| CAS/MV3/quota 실제 동작 | 미검증 | 실제 브라우저 런타임 검증/Release gate |
| 품목 대응·실제 삭제 판정 | High(통합) | P2-2d3 + G0 |
| S1 해결 화면 | Medium(통합) | P2-2e1 |

B①~B④ 종합 보고 진행 가능: 아니오(B4-N1 High·B4-N2 Medium을 B④-R에서 해소·재검증해야 함)
