# P2-2d/e 설계-R3 독립 검증 보고서

- 검증일: 2026-11-17 (Asia/Seoul)
- 검증자: Codex 독립 검증 워커
- 대상: `4503b1fa0b12f9b43a67be865f416aab462bcc35`
- 기준: `91bc0e1769d1a20c94052550d9e2f71fb8df9d40`
- 실제 서비스 접속·유료 크레딧 사용: 없음

## 1. Git 상태

검증 시작 시 경로는 `C:\Users\monmi\orca\workspaces\edu-fine-helper\verify-p2-2ab`, 브랜치는 `monmi0817-tech/verify-p2-2ab`, HEAD는 `91bc0e1769d1a20c94052550d9e2f71fb8df9d40`, 작업 트리는 clean이었다. 지시된 `git merge --ff-only 4503b1fa0b12f9b43a67be865f416aab462bcc35`은 최초 실행에서 `.git/worktrees/verify-p2-2ab/ORIG_HEAD.lock` 권한 오류가 났고, 허용된 범위에서 권한 상승으로 한 번 재실행해 fast-forward에 성공했다. 이후 HEAD는 대상 전체 해시와 일치했다.

검증 대상 이력은 `eea260e`(설계-R3)와 `4503b1f`(재현 테스트) 두 커밋이다. 보고서 커밋 전 제품 대상 HEAD와 작업 트리 상태를 다시 확인했다.

## 2. 변경 범위

`91bc0e1..4503b1f`의 변경 파일은 다음 둘뿐이다.

| 파일 | 판정 |
|---|---|
| `docs/storage-design.md` | §14 설계-R3 보완. 제품 코드 아님 |
| `tests/unit/p2-2de-design.test.js` | 기존 50건 보강 및 26건 추가 |

제품 코드, 기존 fixture, manifest, package 파일, 다른 테스트 파일은 변경되지 않았다. `git diff --check`도 오류가 없었다. 따라서 이번 커밋 자체가 P1/P2-1 런타임 동작을 바꾸지는 않는다.

## 3. 테스트 결과

### 3.1 전체 1회

`npm.cmd test` 실측 결과는 다음과 같다. 의도된 미구현 재현 실패로 종료 코드는 1이었다.

- 전체: **599**
- 통과: **477**
- 실패: **122**
- 취소/건너뜀/todo: **0/0/0**
- 실행 시간: `358313.1084ms`

기준 573/471/102와 이름 단위로 비교한 결과는 개발자 보고와 일치한다.

- 유지 실패: **102** — 기준 실패 전부 유지
- 정합 보강으로 통과→실패: **2** — `P2DE-H2-RECLICK-SAME-STATE`, `P2DE-UPG-QUEUED-RESOLVE-UNREFRESHED`
- 신규 실패: **18** — 설계-R3 신규 26건 중 대조 8건을 제외한 재현
- 예상 밖 실패: **0**
- 기존 실패 삭제 또는 기대값 완화: 없음

### 3.2 단독 실행

| 파일 | 전체/통과/실패 |
|---|---:|
| `p2-2de-design.test.js` | 76/14/62 |
| `p2-2-identity.test.js` | 32/21/11 |
| `p2-2-identity-r.test.js` | 30/7/23 |
| `p2-2-identity-r2.test.js` | 26/0/26 |
| `p2-2c-r.test.js` | 48/48/0 |
| `p2-2c-r2.test.js` | 25/25/0 |
| `p2-2c-r3.test.js` | 9/9/0 |
| `merge.test.js` | 5/5/0 |
| `conflict.test.js` | 13/13/0 |
| `concurrency.test.js` | 18/18/0 |
| `idempotency.test.js` | 19/19/0 |
| `integrity.test.js` | 12/12/0 |
| `resolved-retention.test.js` | 15/15/0 |
| `editor-ui.test.js` | 9/9/0 |
| `autosave.test.js` | 8/8/0 |

기존 P1 충돌·동시성·멱등·무결성·보존·편집기·autosave 단독 테스트는 모두 통과했다.

## 4. R2-N1~N6 판정

| 항목 | 판정 | 독립 검증 근거 |
|---|---|---|
| R2-N1 요청 hash | **부분 해소** | `canon:v1`과 SHA-256/hv:2, 구형 hv 공존 규칙은 명시됐다(`storage-design.md:1119-1140`). 현행 DJB2에서 `collide-3v`와 `collide-50`이 실제로 모두 `hu8xc4`임을 Node로 재현했고 SHA-256 모사에서는 키 순서가 달라도 같은 43자 digest가 됐다. 그러나 배열의 `undefined`/희소 원소, BigInt·함수·순환·비평범 객체 처리 규칙이 없다. 독립 모사에서는 `[undefined]`가 `unsupported`였으며 구현에 따라 `null` 등으로 달라질 수 있다. canonical 입력 도메인 또는 명시적 거부 규칙을 구현 전 고정해야 한다. NFC `é`와 NFD `é`는 의도대로 다른 hash였으나, 이 선택도 문서의 “정규화 없음”과 일치한다. |
| R2-N2 Excel snapshot | **부분 해소** | ticket 발급 시 Q1/Q3 판정과 snapshot을 같은 직렬 처리로 묶는 구조는 최종 변경 창을 막는다(`:1100-1113`). 화면과 파일이 다를 때 seq 안내도 있다. 다만 snapshot 선기록 성공 후 draft의 `exportTickets` 포인터 쓰기 실패 시 `draftExport:*` 고아를 찾고 지우는 조건·재시도 규칙이 권위 포인터/실패 주입 표에 없다. 또한 “발급 시점 snapshot을 출력하고 이후 변경은 다음 파일”은 사용자에게 보이는 정책 선택인데 명시 승인 기록이 없다. |
| R2-N3 `oh:v1` | **부분 해소** | 행 정렬·multiplicity·coverage 배열 정규형과 버전은 구체화됐다(`:1142-1151`). 하지만 행 레코드에서 `sellerEvidence`, `productEvidence`, `lineEvidence`, `confidence`를 제외하면서 “근거 변화는 coverage로 판정”한다고 했고, 고정 coverage 목록에도 이 행별 근거는 없다. 같은 식별값을 다른 강도의 근거로 읽은 경우 같은 `oh`가 되어 실패한 이전 op를 재사용할 수 있다. |
| R2-N4 변형 상한 | **부분 해소** | `VARIANT_CAP=8`, 전역 `QUARANTINE_BUDGET=200`과 tombstone 분리는 quota 방어 방향으로 타당하다(`:993-997`). 그러나 상한 이후에는 마지막 hash `xl` 하나만 남기므로, 과거 초과 변형을 다시 보내면 이미 본 변형인지 알 수 없고 `xn`이 다시 증가한다. 이는 “변형별 한 번” 멱등과 “초과 변형 수” 의미를 만족시키지 못한다. 신규 stress는 서로 다른 50개만 보내 이 반례를 놓친다. |
| R2-N5 실패·clock | **해소(구현 검증 필요)** | S1 orphan, backup meta-conflict/retry, phase-2 중단, 혼합 done 1,001건, clock 경계가 설계와 테스트로 구체화됐다(`:1088-1093`). 경계 대조와 실패 주입이 실제 storage/worker 경로를 타며 단순 상수 비교 assertion이 아니다. 실제 상수는 실측 전 기술 기본값이므로 운영 측정 후 조정 대상이다. |
| R2-N6 동일 상태 재클릭 | **해소** | 보강 테스트가 두 requestId 상이, 두 번째 `unchanged`, 최신 provenance, 같은 `oh`, 품목 불변, S1/S2/격리 부재를 모두 단언한다(`tests/unit/p2-2de-design.test.js:498-523`). 기존 구현에서 실제 실패하므로 공허한 대조가 아니다. |

## 5. 구현 전 기술 조건 1~5

| 조건 | 판정 | 이유 |
|---|---|---|
| 1 canonical payload·hash·oh | **부분** | SHA-256 계약은 좋아졌으나 canonical 미지원 값과 행별 evidence 누락이 남는다. |
| 2 quota 방어·collision | **부분** | 충돌 반례와 상한은 존재하지만 상한 이후 동일 변형 재전송의 멱등 증거가 없다. |
| 3 Q3 최종 변경 창 | **부분** | snapshot ticket은 창을 닫지만 정책 승인과 고아 ticket 수명주기가 남는다. |
| 4 orphan·backup·clock | **해소** | 구현 경로 실패 주입과 경계 대조가 추가됐다. export snapshot 고아는 이 조건의 추적 대상에서 빠져 별도 결함으로 기록한다. |
| 5 WEAK 5건 | **부분 해소** | #28, #30, #36, #37, #50은 핵심 전제·결과를 더 강하게 단언한다. 다만 신규 직접 추가 대조는 생성 증거 자체를 단언하지 않아 새 WEAK가 생겼다. |

## 6. 정책 결정 ①~③

1. **삭제 기록 측정 전 자동 삭제 금지:** 본문은 미확정 수치와 tombstone 자동 삭제 금지를 유지한다. 변형 원문 신규 보관 상한을 tombstone과 분리한 것도 타당하다. 다만 초과 변형의 카운터 의미는 기술적으로 다시 정의해야 한다.
2. **manifest.version:** 증거 모델에서 제외했고 실제 배포 승인 때만 증가한다고 명시했다(`storage-design.md:963,1303`). 검색상 manifest version을 복원 증거로 쓰는 다른 문장은 없다.
3. **직접 추가 증거:** `provenance.creation`을 조정자가 최초 생성 처리 때 기록하고 완료 기록 또는 세대 일치 tombstone과 결속시키는 E-M은 단순 `source` 표시보다 강하다(`:961-962`). 설계는 해소로 볼 수 있다. 다만 테스트 #75는 `provenance.creation`, `createdSeq`, tombstone 복사, 완료 증거를 확인하지 않고 현재 P1 복원 결과만 확인해 현행 코드에서도 통과한다. 테스트는 보강해야 한다.

## 7. 재현 테스트 76건 판정

판정 기준은 assertion이 해당 불변식을 직접 관찰하는지, 현행 미구현 때문에 실패하는지, 미승인 정책을 고정하지 않는지다. 아래 번호는 파일 내 실행 순서다.

| 번호 | 테스트(축약) | 판정 |
|---:|---|---|
| 1 | C4B-DEL 메타 복원 | VALID |
| 2 | C4B-DEL P1 대조 | VALID |
| 3 | legacy isolate | VALID |
| 4 | invalid 멱등 | VALID |
| 5 | 새 requestId current 대조 | VALID |
| 6 | stale 같은 id | VALID |
| 7 | stale 새 id/oldgen | VALID |
| 8 | stale 새 id/nogen | VALID |
| 9 | currentgen 정상 적용 | VALID |
| 10 | unrefreshed P1 대조 | VALID |
| 11 | coverage hash | VALID |
| 12 | 편집기 사유 | VALID |
| 13 | metadata-only rebase | VALID |
| 14 | 배송 무료↔유료 S2 | VALID |
| 15 | 배송 금액 X→Y S2 | VALID |
| 16 | Q3 Excel 재승인 | VALID |
| 17 | S1 generation 포인터 | VALID |
| 18 | S1 failure 원자성 | VALID |
| 19 | 관측 역순 popup | VALID |
| 20 | resolve retry no-dup | VALID |
| 21 | rejected 격리 1회 | VALID |
| 22 | 복원 근거 없음 | VALID |
| 23 | tombstone 세대 불일치 | VALID |
| 24 | 배송 group 복원 | VALID |
| 25 | tombstone 305건 무삭제 | VALID |
| 26 | 제외 품목 S1 Excel 차단 | VALID |
| 27 | 제외 품목 S2 대조 | VALID |
| 28 | legacy 무메타 격리 | VALID |
| 29 | 같은 id/다른 extractedAt | VALID |
| 30 | 동일 상태 새 관측 | VALID |
| 31 | coverage 변경 새 op | VALID |
| 32 | popup extractedAt 전달 | VALID |
| 33 | 재시도 시각 고정 | VALID |
| 34 | applied 뒤 복수 변형 | VALID |
| 35 | gen 이관 | VALID |
| 36 | hv 없는 done 대조 | VALID |
| 37 | queued unrefreshed 이관 | VALID |
| 38 | queued refreshed stale | VALID |
| 39 | legacy upgrade isolate | VALID |
| 40 | v1 무메타 복원 거부 | VALID |
| 41 | clock 동률 | VALID |
| 42 | 미래 시각 | VALID |
| 43 | removal-unconfirmed | VALID |
| 44 | legacy 사용자 필드만 | VALID |
| 45 | phase1 일반 실패 | VALID |
| 46 | phase1 quota | VALID |
| 47 | phase1 뒤 restart | VALID |
| 48 | stale refresh crash | VALID |
| 49 | cleanup P1 대조 | VALID |
| 50 | Q3 승인 snapshot race | VALID |
| 51 | 32비트 충돌/SHA-256 | VALID |
| 52 | canonical key order | VALID |
| 53 | export ticket final window | **WEAK** — 동작 검증은 강하지만 미승인 snapshot 정책을 확정 |
| 54 | Q3 ticket final window | **WEAK** — 같은 정책 의존 |
| 55 | oh 순서 무관 | VALID |
| 56 | oh multiplicity | VALID |
| 57 | oh unread 변화 | VALID |
| 58 | variant 50 stress | **WEAK** — 초과 변형 재전송을 검사하지 않음 |
| 59 | S1 orphan cleanup | VALID |
| 60 | backup meta-conflict | VALID |
| 61 | backup retry | VALID |
| 62 | phase2 interrupt 대조 | VALID |
| 63 | mixed done 1,001 대조 | VALID |
| 64 | clock tie 1000 | VALID |
| 65 | tie 1001 대조 | VALID |
| 66 | after 2000 대조 | VALID |
| 67 | after 2001 | VALID |
| 68 | before 600000 대조 | VALID |
| 69 | before 600001 | VALID |
| 70 | future within 대조 | VALID |
| 71 | future beyond | VALID |
| 72 | invalid ISO | VALID |
| 73 | sleep/resume | VALID |
| 74 | rollback/restart | VALID |
| 75 | 직접 추가 생성 증거 대조 | **WEAK** — 생성·tombstone 증거를 직접 단언하지 않아 현행 코드도 통과 |
| 76 | source 표시 불인정 | VALID |

합계: **VALID 72 / WEAK 4 / INVALID 0**. 미구현 재현 62건은 설명된 제품 미구현 때문에 실패했고 하네스 오류는 발견하지 못했다. 다만 개별 VALID와 별개로 `oh` 행별 evidence, canonical 미지원 값, 초과 변형 재전송, export 고아 snapshot 테스트가 누락됐다.

## 8. P1 호환

- 제품 코드 무변경이므로 이번 커밋 자체 회귀는 없다. P1 단독 테스트도 전부 통과했다.
- hv 없는 done은 구형 7필드+DJB2로 비교하고 재작성하지 않아 기존 requestId 의미를 유지한다. 이 구형 충돌 위험은 기존 기록에 한정해 명시적으로 수용한다.
- hv:2는 신규 기록에만 적용하고 `hv:1`은 미사용 예약값으로 취급한다. 이관 중 혼용 규칙은 존재한다.
- export ticket은 새 키이므로 기존 draft를 깨지 않지만, 고아 snapshot 정리 계약을 추가해야 quota·개인정보 사본 수명을 보장할 수 있다.
- `metaTombstone` 무자동삭제와 legacy 격리는 기존 무메타 품목의 사용자 필드를 보존하며, 신뢰 증거 없는 자동 복원만 거부한다.

## 9. 새로 발견한 문제

| ID | 심각도 | 문제·반례 | 근거 |
|---|---|---|---|
| R3-N1 | **Medium** | `oh:v1`에서 식별값은 같지만 `productEvidence`/`lineEvidence`/`sellerEvidence` 또는 confidence가 strong→none으로 바뀌어도 고정 coverage가 같으면 같은 `oh`다. 판독 근거 변화인데 실패 전 op를 재사용할 수 있다. | `docs/storage-design.md:1145-1149`; 테스트 `:943-947`은 unread만 검사 |
| R3-N2 | **Medium** | `VARIANT_CAP` 이후 마지막 hash 하나만 보존한다. 9번째 변형 A, 10번째 B, 다시 A를 보내면 A가 이미 거부됐는지 판별할 수 없어 `xn`이 중복 증가한다. 변형별 1회 멱등 증거가 깨진다. | `docs/storage-design.md:993-995`; 테스트 `:950-966` |
| R3-N3 | **Medium** | canonical encoder의 배열 `undefined`/희소 원소 및 unsupported 값 처리 규칙이 없다. 같은 op를 서로 다른 producer/이관 코드가 만들면 `null`, 생략, 거부 중 구현이 갈릴 수 있다. | `docs/storage-design.md:1119-1126`; 테스트 `:858-868` |
| R3-N4 | **Medium** | `draftExport:*` 선기록 뒤 draft 포인터 쓰기 실패 시 고아 snapshot 정리 기준이 없다. snapshot에는 전체 품목 사본이 있어 quota와 보존 기간 문제가 생긴다. | `docs/storage-design.md:1058-1085,1108-1110` |
| R3-N5 | **Medium / 사용자 결정** | snapshot isolation은 발급 뒤 변경을 현재 Excel에서 제외하는 사용자 가시 정책이다. 기술적으로 일관되지만 사용자 확정 목록에 선택 승인 기록이 없고 신규 테스트가 이를 확정한다. | `docs/storage-design.md:1102-1112`; 테스트 `:904-910` |
| R3-N6 | **Low** | 직접 추가 긍정 대조가 `provenance.creation`, 완료 증거, tombstone 복사를 확인하지 않아 E-M 없이도 통과한다. | `tests/unit/p2-2de-design.test.js:1122-1133` |

## 10. A/B/C 최종 분류

여기서 A는 **코드 작성 전 계약을 고쳐야 하는 차단 항목**, B는 **계약이 충분해 구현과 테스트를 함께 진행할 항목**, C는 **실제 G0 뒤에만 확정할 항목**이다. 개발자 표의 A는 “원래 A였음”과 “현재도 A임”을 구분하지 않아 재분류했다.

| 항목 | 최종 분류 | 근거 |
|---|---|---|
| R2-N1 SHA-256/hv 공존 | **A** | 큰 방향은 확정됐지만 canonical 입력 도메인의 미지원 값 규칙을 먼저 고정해야 저장 hash를 다시 이관하지 않는다. |
| R2-N2 export ticket | **A** | snapshot 정책 사용자 승인과 고아 snapshot 원자 복구 계약이 필요하다. |
| R2-N3 `oh:v1` | **A** | 행별 판독 evidence가 빠진 채 버전 1을 구현하면 즉시 oh:v2 이관이 필요하다. |
| R2-N4 변형 상한 | **A** | 초과 변형 재전송을 “동일 변형”으로 셀지, “수신 횟수”로 셀지 계약과 증거 구조를 정해야 한다. |
| R2-N5 실패·clock | **B** | 규칙과 경계가 충분하며 구현 중 실패 주입으로 검증 가능하다. |
| R2-N6 동일 상태 재클릭 | **B** | 테스트가 충분히 강화됐다. |
| 기술 조건 1 | **A** | N1·N3와 동일. |
| 기술 조건 2 | **A/B 혼합** | hash는 A, quota 구현은 B이나 N4 초과 멱등 계약은 A. |
| 기술 조건 3 | **A** | N2와 동일. |
| 기술 조건 4 | **B** | orphan/backup/clock 구현 및 실패 주입 가능. 단 export orphan은 A에서 별도 보완. |
| 기술 조건 5 | **B** | 기존 WEAK는 강화됐고 직접 추가 증거 대조 보강은 구현과 함께 가능. |
| 삭제 기록 측정·무자동삭제 | **B** | 수치 결정 전 측정 계측만 구현 가능, 자동 삭제는 금지. |
| manifest version | **B** | 증거에서 배제됐고 코드 변경 불필요. 실제 배포 때만 사용자 승인. |
| 직접 추가 E-M | **B** | 설계는 충분하나 생성·삭제 기록을 직접 단언하는 테스트 보강 필요. |
| Q4 실제 부재·행 경계·배송 그룹 안정성 | **C** | 실제 DOM G0 전에는 `removal-unconfirmed`와 Excel 차단 유지. |

## 11. 숨은 사용자 결정

확인된 추가 사용자 결정은 하나다.

- **Excel 동시 변경 처리:** (A) 발급 시 snapshot을 그대로 출력하고 이후 변경은 다음 Excel에 반영·안내, 또는 (B) 발급 뒤 변경 감지 시 현재 시도를 취소하고 재확인. 현재 문서는 A를 선택했지만 사용자 확정 기록은 없다. “항상 최신”은 보장할 수 없다는 기술 설명과 별개로, 어느 사용자 경험을 택할지는 사용자 결정이다.

`VARIANT_CAP`, `QUARANTINE_BUDGET`, `CLOCK_CONFIG`의 수치는 안전 실패와 측정 후 조정을 전제로 한 기술 기본값이므로 현 단계에서 별도 사용자 결정으로 올릴 필요는 없다. 다만 사용자가 이들을 제품 정책으로 보겠다고 판단하면 §14-9의 결정 목록으로 승격해야 한다.

## 12. 구현 착수 가능 범위

전체 P2-2d/e를 한 번에 착수하는 것은 아직 부적절하다. 다음 B 단위는 병렬 정책 확정 없이 시작할 수 있다.

1. **충돌 세대·상태 이관:** `gen/gen0`, invalid/stale/rejected 결과 모델, legacy review 격리. 통과 조건: `P2DE-H1-*`, `P2DE-UPG-*`, `P2DE-IDEMP-*`, 기존 conflict/idempotency/integrity 전부.
2. **원자 기록·복구:** S1 generation, 결정적 backup key, restore-backup meta-conflict, phase-1/2 실패 처리. 통과 조건: `P2DE-R2H1*`, `P2DE-FAIL-*`, `P2DE-N5-ORPHAN-*`, `P2DE-N5-RESTORE-*`, 기존 resolved-retention 전부.
3. **관측 시각 전달·순서 안전 실패:** extractedAt 고정 전달, clock 신뢰·역행·동률 S1. 통과 조건: `P2DE-M1-*`, `P2DE-H4-*`, `P2DE-M4-*`, `P2DE-N5-CLOCK-*`.
4. **복원 증거·삭제 기록(무자동삭제):** E1~E3·E-M, 세대 일치 tombstone. 통과 조건: `P2DE-POLICY1-*`, `P2DE-C4B-DEL*`, `P2DE-POL3-*` 보강판, 305건 무삭제.

A 조건을 고치기 전에는 신규 hash/`oh:v1` 저장 형식 확정, 변형 상한 최종 구조, export ticket/Excel 생성을 완료 처리하면 안 된다. G0 전에는 실제 부재 자동 삭제·자동 제외·배송 그룹 자동 승계·완전 판독 기반 제거를 금지하고 모든 불확실 부재를 S1 `removal-unconfirmed`로 보존해야 한다.

## 13. 최종 판정

- **§14 설계-R3: CONDITIONAL PASS.** R2-N5·N6와 다수 생명주기 계약은 구현 가능한 수준으로 개선됐지만, hash canonical 입력 도메인, `oh` evidence, 변형 초과 멱등, export 고아 snapshot 및 snapshot 사용자 정책은 구현 전 보완이 필요하다.
- **재현 테스트: CONDITIONAL PASS.** 실측 76/14/62이며 VALID 72, WEAK 4, INVALID 0이다. 전체 599/477/122에서 예상 밖 실패는 없다. 누락된 네 반례군을 추가해야 한다.
- **P2-2d/e 구현 착수: 부분 조건부 가능.** §12의 B 단위만 시작할 수 있다. A 항목의 문서·테스트 보완과 snapshot 정책 사용자 결정 전에는 hash/oh/export/variant-limit을 확정 구현하지 말아야 한다. C 항목은 G0 결과 전까지 안전 실패(S1·보존·Excel 차단)만 구현 가능하다.

