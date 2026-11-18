# P2-2 B①-R6 Codex 독립 재검증 보고서

- 검증 기준일: 2026-11-18 (Asia/Seoul, 장시간 테스트는 2026-11-19에 완료)
- 검증 대상: `f3b6ad4491c8539bda933b24225eab0f7cdfd36c`
- 기준: `4e280a3bb6f93471b4782de4ccb1a5e75ebd1b81`
- 검증 경로: `C:/Users/monmi/orca/workspaces/edu-fine-helper/verify-p2-2ab`
- 브랜치: `monmi0817-tech/verify-p2-2ab`
- 제약: 실제 브라우저·서비스 미실행, 제품 코드·테스트 무수정

## 1. Git 상태와 범위

`git merge --ff-only monmi0817-tech/feat-p2-2-identity`로 직선 이동했다. 일반 권한 실행이 `ORIG_HEAD.lock` 권한 오류로 아무 변경 없이 실패한 뒤, 승인된 동일 명령을 권한 상승으로 1회 재실행해 성공했다. 이력은 `ebd3fdc → 895afd2 → 2c9dbdd → fbbc4e0 → 9374a70 → eb33358 → 653ef37 → f3b6ad4`의 직선 8개 커밋이다.

변경 파일은 `docs/storage-design.md`, `editor/editor.js`, `shared/coordinator.js`, `shared/store.js`, `shared/utils.js`, 단위 테스트 5개(`conflict`, `idempotency`, `integrity`, `p2-2de-design`, `resolved-retention`)로 한정됐다. `manifest.json`, content/, popup/, background.js, package*, README, docs/verification 기존 보고서는 무변경이다. 승인된 저장 형식 변경은 `draftOp:<id>.phase1={hv:2,h}` 선택 필드 하나이며, 영구 충돌·복사·백업·종결 기록의 키/스키마는 유지됐다.

## 2. 테스 결과

### 2.1 전체 3회

| 회차 | tests | pass | fail | duration_ms |
|---:|---:|---:|---:|---:|
| 1 | 883 | 777 | 106 | 360350.7791 |
| 2 | 883 | 777 | 106 | 359943.5653 |
| 3 | 883 | 777 | 106 | 360228.1904 |

명령은 모두 `npm.cmd test`이다. 106건은 B①-R5 기준 이름 집합과 동일했다. 내역은 `p2-2de-design` 47건과 identity 3파일 59건(11+22+26)이며, PASS→FAIL·신규 실패·예상 밖 실패는 0건이다.

### 2.2 지정 단독 실행

| 파일 | tests/pass/fail |
|---|---:|
| p2-2de-design | 360/313/47 |
| p2-2c-r2 / p2-2c-r / p2-2c-r3 / p2-2c-extract | 25/25/0, 48/48/0, 9/9/0, 26/26/0 |
| p2-2-identity / -r / -r2 | 32/21/11, 30/8/22, 26/0/26 |
| merge / conflict / concurrency | 5/5/0, 13/13/0, 18/18/0 |
| idempotency / integrity / resolved-retention | 19/19/0, 12/12/0, 15/15/0 |
| editor-ui / autosave | 9/9/0, 8/8/0 |

P1 핵심 7파일(merge, conflict, concurrency, idempotency, integrity, resolved-retention, editor-ui)은 합계 **91/91** 통과했다. R6 표적 패턴 `B1R6|B1R5-OCCUPIED.*foreign-record|B1R5-OWN-RETRY`는 **91/91** 통과했다(신규·승인 88건 + 기존 보호 3건).

## 3. 사용자 필수 19개 항목 판정

아래 재현 명령의 `<pattern>`은 표의 패턴이다.

`node --test --test-name-pattern "<pattern>" tests/unit/p2-2de-design.test.js`

| # | 판정 | 근거 | 재현 패턴 |
|---:|---|---|---|
| 1 | PASS | `phase1Matches` 가 대기 원문 hv:2, `phase1.h`, 현재 op hash를 모두 비교한다(`shared/coordinator.js:480-494`). 누락·손상·hv·hash 불일치가 모두 거부된다. | `PHASE1-(MISSING|HASH|DAMAGED|HV)` |
| 2 | PASS | A08 `[BASEREV]`가 기존 단언 그대로 통과하며 다른 baseRev 요청은 재사용되지 않는다. | `MUTATION-MATRIX.*BASEREV` |
| 3 | PASS | 충돌 외 바로 적용될 변경값만 다른 요청이 거부되고 품목이 불변이다. | `PHASE1-DIFFERENT-APPLIED-CHANGE` |
| 4 | PASS | 가져올 품목만 다른 import가 거부되고 신규 품목이 추가되지 않는다. | `PHASE1-DIFFERENT-IMPORT-ITEMS` |
| 5 | PASS | 1단계 저장 후 SW 재시작을 모사해 충돌 키 재쓰기 0회·효과 1회를 확인했다. | `PHASE1-RESTART` |
| 6 | PASS | 새 충돌과 `draftOp.phase1`은 하나의 `storage.set(extra)`에 들어간다(`shared/coordinator.js:660-673`). 저장 실패 시 둘 다 없고 재처리 시 한 번에 생성된다. | `PHASE1-(WRITTEN-ATOMIC|WRITE-FAIL-NO-PARTIAL)` |
| 7 | PASS | 동일 ID 충돌은 `request-id-busy` 예외 또는 `request-overwritten` 오류이며 applied로 보고되지 않는다(`shared/store.js:152-203`). | `SAME-PAGE-SEQUENTIAL|OVERWRITE-DETECTED` |
| 8 | PASS | 거부된 변형은 기존 applied `done.h`를 변경하지 않고 `done.x`를 applied로 오인하지 않는다. | `OVERWRITE-DETECTED-DONE-X-CONSISTENT|SAME-PAGE-SEQUENTIAL` |
| 9 | PASS | 사용자 편집값·origin/extracted/shipping.group, `draftOp` 원문, 기존 `draftConflict` canonical bytes 보존이 foreign-record 13단언과 C03/C04에서 통과했다. | `OCCUPIED-(PATCH|IMPORT).*foreign-record|PRESERVE-ALL-FIELDS|PRESERVES-USER` |
| 10 | PASS | `crypto.randomUUID` 부재 시 `request-id-unavailable`, `retryable:false`로 실패하고 저장소·편집값은 불변이다(`shared/store.js:18-28`). | `REQUESTID-UUID-UNAVAILABLE` |
| 11 | PASS | `9374a70`의 변경은 반환 오류 확인을 예외 확인으로 바꾼 것뿐이다. 예외 필수, code, retryable, 키 미덮어쓰기, 원문 보존, done.x 일관성, applied 오표시의 7개 조건이 유지·강화됐다. | `PHASE1-SAME-ID-OTHER-REQUEST|SAME-PAGE-SEQUENTIAL` |
| 12 | PASS | popup은 submit 예외를 저장 실패로, editor/resolve는 error로 표시한다. 재시도는 새 ID를 발급하고 `reissuedFrom`을 전달하며 기존 대기 원문은 불변이다(`shared/store.js:135-183`). | `SAME-PAGE-SEQUENTIAL|OPKEY-SAME-ID-CONCURRENT-WRITERS` |
| 13 | PASS | fixture 9곳의 diff는 정상 충돌 fixture에 `opType`/`requestId`를 추가한 것뿐이다. 손상·legacy fixture는 정상화하지 않았고 P1 91/91이다. | 각 fixture 파일 단독 명령 |
| 14 | PASS | `git diff -U0 4e280a3..f3b6ad4 -- tests/unit`을 전수 검토했다. 승인된 foreign-record 2, OWN-RETRY, B09, A안 2 외 기존 예상값/단언 완화는 없다. | `git diff -U0 ... -- tests/unit` |
| 15 | PASS | OWN-RETRY·A06·A02 기존 기대가 유지됐다. B09는 실패 순간을 캡아 사본 0·표식 없음·원본/Q1 보존을 확인하고, 재처리 후 1+1을 확인하므로 완화가 아니다. | `OWN-RETRY|OWNER-(EQUAL-BYTES|EXACT-PHASE1)|LEGACY-ISOLATE-FAIL-AFTER-COPY` |
| 16 | PASS | 전체 3회 883/777/106, 실패 이름 106건 동일, P1 91/91, 예상 밖 0을 직접 재현했다. | `npm.cmd test` 3회 + 지정 단독 명령 |
| 17 | PASS | 스키마 변경은 phase1 하나뿐이고 금지 경로·manifest는 무변경이다. Chrome/Edge 88~91의 요청 생성 실패는 약한 난수 대체를 금지한 사용자 결정의 안전 결과이며, 문서에 적정히 표시되었다. 실제 MV3는 **미검증**. | `REQUESTID-UUID-UNAVAILABLE|LEGACY-FORMAT-READ` |
| 18 | PASS | §14-7-13 I13·D-4가 한 SW 인스턴스 내 직렬화만 보장하고, 서로 다른 페이지·동시 SW·외부 조작·종료 페이지 오류 전달을 비보장으로 명시한다(`docs/storage-design.md:1720,1747-1750,1776`). 보장 과장은 없다. | `OPKEY-SAME-ID-CONCURRENT-WRITERS` |
| 19 | PASS | 사전 반례 45건과 I1~I13을 아래와 같이 대조했다. 제품 위협 모델 밖 I13/C안 비보장 외 미해소 반례는 없다. | `B1R6` 표적 91/91 |

## 4. 반례 45건·R6-I1~I13 대응

상태: **해소**는 현재 위협 모델에서 코드+테스로 확인, **대조 통과**는 안전 현행이 유지된 반례, **알려진 한계**는 승인된 I13/C안 비보장 범위이다.

| ID | 상태 | 확인 근거 |
|---|---|---|
| A01 | 해소 | 동일 id/type·다른 내용 거부 |
| A02 | 해소 | phase1 없는 동일 bytes를 creator 증거로 쓰지 않음 |
| A03 | 대조 통과 | hv:2 done replay시 충돌 키 미쓰기 |
| A04 | 해소 | null/false/0/empty key를 own-property로 점유 판정 |
| A05 | 해소 | truthy 손상 키 거부·격리 |
| A06 | 해소 | 유효 phase1 재처리만 효과 1회 |
| A07 | 대조 통과 | 거부 원문·done/opResults 먱등 |
| A08 | 해소 | baseRev·change·import mutation matrix 거부 |
| A09 | 대조 통과 | open/resolved/done 조합 보존 |
| A10 | 대조 통과 | hv:2/no-h done 재전송 분리 |
| A11 | 알려진 한계 | 다른 페이지 동시 write는 CAS 없이 원자 방지 불가; 재읽기 탐지만 보장 |
| A12 | 대조 통과 | 정확한 중복·응답 유실 duplicate, 효과 1회 |
| B01 | 해소 | open 필드 없는 legacy 원본 보존·Q1 |
| B02 | 해소 | empty open legacy 원본 격리 |
| B03 | 해소 | review-only 표식 복구 |
| B04 | 해소 | 원본+사본 표식 복구, 중복 없음 |
| B05 | 대조 통과 | 완성 상태 반복/재시작 먱등 |
| B06 | 해소 | ID 불일치 사본 임의 선택 없음 |
| B07 | 해소 | 중복 사본 전부 보존, 표식만 복구 |
| B08 | 해소 | 부분 손상을 정합으로 추정하지 않음 |
| B09 | 해소 | 사본+표식 한 set, 실패 순간 0+0 |
| B10 | 해소 | 사본 write 실패 시 원본/Q1 유지, 재시도 |
| B11 | 해소 | canonical equality로 key-order 중복 방지 |
| B12 | 해소 | falsy 원본 감지·recoveryNeeded |
| B13 | 해소 | 손상 openLegacyReviews 콘테이너 fail-closed |
| C01 | 해소 | quarantine 후 terminal 실패 재시도, 원문 1·종결 1 |
| C02 | 해소 | quarantine storage 실패 시 op 유지·queue blocked |
| C03 | 해소 | unmarked legacy+새 요청의 원본·local·meta 보존 |
| C04 | 대조 통과 | marked legacy 거부시 품목·meta·원문 불변 |
| C05 | 해소 | rejected 200건에서도 새 원문 보관, 자동 삭제 없음 |
| C06 | 해소 | legacy/itemized 동일 ID 혼합·대체 금지 |
| C07 | 알려진 한계 | 외부 storage 변조·동시 SW는 CAS 없이 원자 방지 불가; 정상 writer는 안전 |
| C08 | 해소 | ensureGen은 엄격한 정상 기록에만 적용 |
| D01 | 해소 | original-only 처리 전·후 Q1 |
| D02 | 해소 | review-only 표식 없어도 Q1 |
| D03 | 대조 통과 | marker-only missing/recoveryNeeded |
| D04 | 해소 | 격리 중단 상태에서도 Q1 |
| D05 | 해소 | unmarked legacy 직접 resolve 거부·Q1 |
| D06 | 해소 | resolved 증거보다 legacy 원본 우선 |
| D07 | 해소 | done.c cleanup이 legacy 원본을 삭제하지 않음 |
| D08 | 해소 | 재시작/반복에도 사본 1·표식 1·Q1 |
| D09 | 해소 | 손상 openConflicts 콘테이너 corrupt-container/Q1 |
| D10 | 해소 | 손상 openLegacyReviews 콘테이너 corrupt-container/Q1 |
| D11 | 대조 통과 | marker가 resolved 증거보다 우선 |
| D12 | 대조 통과 | marked legacy에 직접 요청 거부·Q1 |

I1~I12는 위 반례에서 모두 확인됐다. I13은 현재 저장 계층에 CAS가 없어 기존 형식으로 완전 보장할 수 없으며, 문서가 이를 단일 SW 인스턴스의 제품 op에 한정한 위협 모델로 정확히 제한한다. B1R5-T1 foreign-record 2건은 사전 분석의 13개 단언(원본 키/bytes, 사본 1, legacy 표식/Q1, rejected/done/opResults, 원문 1, 재전송/재시작, draft/meta/backup 불변, itemized 미생성, 실패 주입)을 복원해 통과했다.

## 5. 신규 발견 문제

### R6-N1 (Low) — 저장 형식 문구 자체 모순

- 근거: `docs/storage-design.md:1702`는 “저장 형식 변경 없음(새 키·필드·마이그레이션 없음)”이라고 하지만, `:1733` 및 `:1761`은 승인된 유일한 변경으로 `draftOp:<id>.phase1` 선택 필드를 명시한다.
- 영향: 코드·테스트·D-1 세부 계약은 일관되므로 현재 데이터 보존이나 B② 안전 계약을 바꾸지 않는 문서 품질 문제이다.
- 담당/기한/검증: 문서 담당이 B② 병합 전 `:1702`를 “승인된 phase1 외 변경 없음”으로 정정하고, `rg "저장 형식 변경 없음|phase1" docs/storage-design.md`로 재검토한다.

### 승인된 한계·미검증

- Chrome/Edge 88~91은 `crypto.randomUUID` 부재로 새 요청 생성이 명시적으로 실패한다. 약한 난수 대체를 금지한 결정에 따른 알려진 호환성 영향이며, 릴리스 전 지원 브라우저 최소 버전 표시 방침이 필요하다.
- I13/C안의 동시 SW·외부 저장소 조작·종료 페이지 전달과 실제 MV3 런타임은 실제 브라우저 금지 지시로 **미검증**이다. 문서의 비보장 범위와 일치한다.

## 6. 최종 판정

- **최종 판정: CONDITIONAL PASS**
- High/Medium 미해소 결함, 데이터 손실, Q1 우회, P1 회귀, 예상 밖 실패는 발견하지 못했다. R6-I1~I12와 반례 45건은 제품 위협 모델 내에서 해소/대조 통과했고, I13/C안 한계는 정확히 문서화되었다.
- 남은 R6-N1은 승인된 `phase1` 스키마를 다른 절이 정확히 설명한 상태의 Low 문서 모순이며, B②의 안전성·계약을 변경하지 않는다. 담당 단계는 문서 정리, 기한은 B② 병합 전, 검증은 상기 `rg` 검토이다.

**B② 자동 진행 가능: 예**
