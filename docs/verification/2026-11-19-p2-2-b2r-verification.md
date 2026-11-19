# P2-2 B②-R Codex 독립 재검증 보고서

- 검증일: 2026-11-19 (Asia/Seoul)
- 대상: `75d8803dcd112aaa3331ea54196dcf4dfae7df80`
- 기준: `6203cd50279953e4a1af1710156b87f7937f73ea` (Codex B② FAIL 보고서 포함)
- 검증 Worktree: `C:/Users/monmi/orca/workspaces/edu-fine-helper/verify-p2-2ab`
- 브랜치: `monmi0817-tech/verify-p2-2ab`
- 제약: 실제 브라우저·쇼핑몰·에듀파인 미실행, 제품 코드·테스트 무수정

## 1. Git 상태와 범위

시작 HEAD `6203cd5`와 clean 상태를 확인한 뒤 `git merge --ff-only monmi0817-tech/feat-p2-2-identity`로 대상까지 직선 fast-forward했다. 일반 권한에서는 연결 Worktree의 `ORIG_HEAD.lock` 권한 오류가 나서 아무 변경 없이 실패했고, 같은 승인 명령을 권한 상승으로 재실행했다. 대상 이력은 `9249d80`(재현·대조 테스트 추가) → `5b29f0c`(제품 수정) → `75d8803`(§14 기록)이다.

`6203cd5..75d8803` 변경은 다음 네 파일뿐이다.

- `tests/unit/p2-2de-design.test.js`: 124행 추가
- `shared/utils.js`: `isRegularBackup` 및 `isRestorableItem`
- `shared/coordinator.js`: `itemId` 유일성 보장 주석 1줄
- `docs/storage-design.md`: §14-7-17

`git diff 9249d80..75d8803 -- tests`는 비어 있다. 테스트 고정 후 기대값·fixture·단언 변경이 없고, manifest·content/·popup/·background.js·editor/·package*·저장 키/스키마·마이그레이션은 무변경이다. 따라서 승인 범위 밖 형식 변경은 없다.

## 2. 전체·단독 테스트 결과

### 2.1 전체 3회

명령: `npm.cmd test`

| 회차 | tests | pass | fail | duration_ms |
|---:|---:|---:|---:|---:|
| 1 | 972 | 874 | 98 | 340807.4597 |
| 2 | 972 | 874 | 98 | 347331.6623 |
| 3 | 972 | 874 | 98 | 350141.1304 |

2·3회차 로그에서 `✖` 이름의 시간 부분을 제거하고 최초 등장 순서로 중복 제거한 98개를 LF로 결합해 SHA-256을 계산했다. 두 회차 모두 `764481120a6e65ae0fd6fbede01d3a4328f72d7957580b4b12a7162df4f9e5eb`이며, B② 보고서의 공식 기준과 정확히 같다. 숫자·이름 기준 신규 실패, PASS→FAIL, 예상 밖 실패는 0이다. 공식 기준 실패 목록은 [B② 보고서](./2026-11-19-p2-2-b2-verification.md)의 4개 파일 98건 목록과 SHA를 그대로 확정할 수 있다.

`P2DE-Q1-EXCLUDED-S1`은 계속 **의도 밖 PASS**다. 손상 S1 상세 때문에 fail-closed된 것이며 정상 S1 Excel 차단의 증거가 아니다(P2-2e2 담당).

### 2.2 필수 분리 실행

| 구분 | 명령 요약 | 결과 |
|---|---|---:|
| P1 핵심 | merge·conflict·concurrency·idempotency·integrity·resolved-retention·editor-ui 7파일 | **91/91/0** |
| 기존 B② | `--test-name-pattern "^(?!.*(?:CORRUPT-BACKUP-MATRIX-N1\|VALID-BACKUP-CONTROL)).*P2DE-B2-"` | **55/55/0** |
| 손상 행렬 | `--test-name-pattern "P2DE-B2-RESTORE-CORRUPT-BACKUP-MATRIX-N1"` | **23/23/0** |
| 정상 대조 | `--test-name-pattern "P2DE-B2-RESTORE-VALID-BACKUP-CONTROL"` | **11/11/0** |
| 기존 복구 | 새 행렬·대조를 제외한 `RESTORE` 패턴 | **15/15/0** |

수정 전 `9249d80` archive를 `%TEMP%`에 독립 추출하고 현재 Worktree의 `node_modules`만 참조해 같은 두 신규 패턴을 실행했다. 손상 행렬은 **0/23/23**(21 applied, 2 사유 불일치 포함), 정상 대조는 **11/11/0**이었다. 테스트가 수정 뒤 결과에 맞춰 공허하게 작성된 것이 아니라 결함을 실제로 재현하며, 임시 archive·로그·프로브는 검증 후 삭제했다.

## 3. 필수 항목별 판정

### 3.1 손상 백업의 기본값 정상화 금지 — PASS

`shared/utils.js:478-508`은 저장된 `entry.current`를 `normalizeItem`에 통과시키지 않고 원본 값에 직접 `isRestorableItem`을 적용한다. 빈 객체, 누락 필드, 문자열 숫자, 음수·소수, 잘못된 배송 구조는 기본값 보충 전에 `false`가 된다. `shared/coordinator.js:580-585`는 이 전체 검증이 실패하면 digest·복구 계획보다 먼저 `invalid/backup-invalid`를 종결한다.

재현: 손상 23건 단독 명령 및 독립 프로브의 `ORIGINAL_EMPTY_CURRENT`, `NULL_QUANTITYSTATUS`, `SHIPPING_GROUP_ARRAY`가 모두 `invalid/backup-invalid`; 품목·seq·백업 bytes 불변.

### 3.2 필수 필드 누락·타입 오류 — PASS

`shared/utils.js:497-507`에서 `name` 문자열, `quantity`·`totalPrice` 0 이상 정수, 선택 `option` 문자열/null, 선택 `optionText`·`quantityStatus` 문자열을 검사한다. `shipping`이 있으면 plain object, 상태 열거형, `confirmedByUser` boolean 여부와 선택 문자열·group 객체를 검사한다. 신규 행렬의 누락·타입·숫자·배송 17개 사례가 모두 정확한 `backup-invalid`로 거부됐다.

### 3.3 동일 itemId 중복 — PASS

`shared/utils.js:484-486`은 entry 검증 전에 모든 `itemId`의 Set 크기를 비교하므로 같은 값과 다른 값 중복을 모두 거부한다. `DUPLICATE_ITEMID_DIFFERENT`, `DUPLICATE_ITEMID_SAME` 및 독립 재현이 모두 `backup-invalid`였고, `coordinator.js:588`의 `find`가 임의 첫 값을 선택하는 경로에 도달하지 않았다.

### 3.4 일부 품목 손상 시 전체 거부 — PASS

`isRegularBackup(...).every(...)`가 백업의 모든 entry를 검사한 뒤에만 coordinator가 대상 `itemIds`의 plan을 만든다. 따라서 복구 대상 손상(`PARTIAL_TARGETED`)뿐 아니라 대상 외 손상(`PARTIAL_UNTARGETED`)도 전체 거부한다. 독립 프로브에서도 대상 `a`는 정상이고 비대상 `b`만 `{}`인 백업이 `backup-invalid`였으며 어느 품목도 바뀌지 않았다.

### 3.5 정상 이전 형식(P1 무메타·option 없음) — PASS

규칙 A는 `origin`·`extracted`·출처·URL에 새 제한을 두지 않고 `id`도 있을 때만 itemId 일치를 요구한다. `P1_PLAIN_NO_META`, `OPTIONAL_FIELDS_ABSENT`와 독립 `P1_OPTION_ABSENT_VALID`는 모두 applied였다. editor는 `editor.js:57,213,277,391`, popup은 `popup.js:71`, import는 `coordinator.js:107`에서 `normalizeItem`을 사용하고, 기존 P1 저장 품목도 name·quantity·totalPrice를 갖는다. 현재 정상 저장 경로가 규칙 A에 의해 오탐 거부되는 반례는 찾지 못했다.

### 3.6 규격 없음·null·빈 문자열 — PASS

`OPTION_ABSENT`, `OPTION_NULL`, `OPTION_EMPTY_STRING` 3건이 각각 복구 뒤 필드 없음 / null / `''`를 유지했다. `normalizeItem`과 `exportRows` 결과는 없음·null → `EA`, 빈 문자열 → 빈 규격이었고, name·quantity·totalPrice는 백업 값, origin·extracted·shipping 메타는 현재 값 그대로였다. 이는 `restoredItem`의 “원본에 없으면 삭제” 계약과 기존 정규화 계약을 동시에 보존한다.

### 3.7 사용자 데이터·백업 원본 bytes 보존 — PASS

모든 손상 행렬은 복구 전후 items·revs·seq와 `JSON.stringify(draftBackup:C1:R1)` 동일성을 단언한다. 독립 프로브도 같은 항목을 확인했다. 거부 경로는 draft의 done/opResults에 종결 결과만 추가하고 백업 키를 쓰거나 지우지 않는다.

### 3.8 부분 적용 없음 — PASS

`coordinator.js:586-595`는 모든 대상의 존재·current·baseRev·identity 검사를 plan에 모은 뒤 `596-599`에서만 일괄 적용한다. 백업 형식 검증은 이보다 앞선다. 대상 2개 중 하나 또는 비대상 entry가 손상된 사례에서 품목·rev·seq가 모두 불변이었다.

### 3.9 잘못된 applied 기록 없음 — PASS

손상 행렬 23건은 결과 `invalid`, code `backup-invalid`, `done[requestId].s === 'invalid'`, opResults 비-applied, appliedOps 미포함을 각각 확인한다. 독립 프로브에서도 동일했다. 동일 requestId 재전송은 B① 종결 결과 계약에 따라 저장된 invalid를 재사용한다.

### 3.10 기존 복구 기능·stale·meta-conflict — PASS

기존 복구 15/15와 기존 B② 55/55가 통과했다. `coordinator.js:583-594`의 backupDigest, baseRevs, 현재 품목 존재, meta-conflict 검사는 순서와 의미가 유지됐다. 현재 없는 품목 추가 금지(B④), 복구 필드 한정, 현재 식별 메타 유지, 응답 유실 멱등성에도 변경이 없다.

### 3.11 테스트 검증력과 고정 — PASS

`9249d80`은 기존 줄을 바꾸지 않고 124행만 추가했다. 수정 전 손상 23/23 실패·대조 11/11 통과, 수정 후 양쪽 모두 통과하므로 손상 검출과 오탐 방지를 함께 증명한다. `git diff 9249d80..75d8803 -- tests`는 0이다. 23건은 필수 누락·타입·중복·부분 손상을, 11건은 0·빈 문자열·선택 필드 없음·배송 확인·P1 무메타·규격 3상태를 실제 복구 결과까지 단언한다. 판정은 **VALID 34 / WEAK 0 / INVALID 0**이다.

### 3.12 정상 저장 경로 오탐 탐색 — PASS

제품 경로를 전수 대조했다. editor·popup은 저장 전에 `normalizeItem`, import는 수신 품목에 `normalizeItem`을 적용하며, 충돌 `current`는 이 draft 품목의 clone이다. 정규화 결과는 name 문자열, quantity·totalPrice 비음수 정수이고 배송 행은 허용 상태 객체다. P1 무메타와 option 없음 대조도 통과했다. 향후 사용자 필드 형식이 늘면 검사도 함께 갱신해야 하지만 현재 형식의 결함은 아니다.

### 3.13 공식 실패 기준 — PASS

전체 3회가 `972/874/98`, 실패 이름 SHA가 기존 공식안과 동일하고 다른 파일 실패는 없다. 따라서 B② 보고서의 98건 목록과 SHA-256을 **공식 기준으로 확정**할 수 있다. `P2DE-Q1-EXCLUDED-S1`의 의도 밖 PASS라는 주석도 그대로 유지해야 한다.

### 3.14 범위 준수 — PASS

제품 변경은 백업 유효성 검사와 그 보장에 관한 coordinator 주석뿐이다. 새 키·필드·namespace·journal·자동 삭제·마이그레이션이 없고 금지 경로도 무변경이다.

## 4. 독립 합성 반례

실제 브라우저 대신 `tests/unit/helpers/editor-page`의 메모리 저장소와 background VM을 사용해 임시 `%TEMP%` 스크립트로 직접 `restore-backup`을 제출했다.

| 반례 | 결과 | 핵심 불변식 |
|---|---|---|
| 기존 반례: `current:{}` | invalid / backup-invalid | 품명·규격·수량·금액 및 bytes 불변 |
| 기존 반례: 같은 itemId, FIRST/SECOND | invalid / backup-invalid | 첫 값 임의 선택 없음 |
| 같은 itemId, 값도 동일 | invalid / backup-invalid | 중복 자체를 손상으로 처리 |
| `quantityStatus:null` | invalid / backup-invalid | 선택 필드 원본 타입 검사 |
| `shipping.group:[]` | invalid / backup-invalid | 배열을 객체로 정상화하지 않음 |
| 비대상 b만 손상 | invalid / backup-invalid | 백업 전체 검사·부분 적용 없음 |
| P1 무메타·option 없음 정상 백업 | applied | 이전 형식 오탐 거부 없음 |

추가 데이터 손실·차단 우회·정상 데이터 오탐 반례는 발견되지 않았다.

## 5. B② 전체 단위 재판정

이전 B② 보고서의 다른 판정은 바뀌지 않는다.

- 5.1 결정적 백업·phase1 원자 선기록: PASS 유지.
- 5.2 restore-backup stale·부분 적용·메타 보존: B2-N1 해소로 PASS.
- 5.3 S1 상세·orphan·Excel 경계: 부분 PASS 및 담당 단계 유지. 실제 S1 producer와 같은 회차 생성·정리 경쟁 C09는 P2-2d3 종단 테스트, 정상 S1 Excel 차단은 P2-2e2 담당이며 B③ 착수 계약을 바꾸지 않는다.
- 5.4 resolvedAt·기존 hv:2: PASS 유지.
- 실제 Chrome/Edge MV3의 다중 키 `storage.set` 원자성은 브라우저 실행 금지로 계속 미검증이다. 합성 저장소 계약과 단일 set 호출은 검증됐으며, 이를 실제 환경 검증 완료로 과장하지 않는다.
- R4-N4는 B③에서 해소할 대상이므로 B③ **완료** 조건이지 착수 차단 조건은 아니다.

## 6. 최종 판정

- **B②-R(=B② 전체) 최종 판정: PASS**
- B2-N1 High 결함은 규칙 A대로 해소됐고, 수정 전 재현·수정 후 해소·정상 대조·P1 및 B② 회귀·공식 실패 집합 불변을 모두 독립 확인했다.
- 새 High/Medium/Low 제품 결함은 발견되지 않았다. 남은 C09(P2-2d3), 정상 S1 Excel 차단(P2-2e2), 실제 MV3 확인은 이미 분리된 후속 단계/환경 검증 항목이며 B③ 안전 계약을 변경하지 않는다.

**B③ 자동 진행 가능: 예**
