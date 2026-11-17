# P2-2d/e 설계-R 독립 검증 보고서

- 검증일: 2026-11-17 (Asia/Seoul)
- 검증자: Codex 독립 검증 워커
- 대상: `475d973c07b44bb862818eeb2d609117ed847d21`
- 범위: G0 비의존 설계와 재현 테스트. 실제 서비스 및 운영 DOM은 접속·검증하지 않았다.

## 1. Git 상태

| 항목 | 결과 |
|---|---|
| Worktree | `C:\Users\monmi\orca\workspaces\edu-fine-helper\verify-p2-2ab` |
| 브랜치 | `monmi0817-tech/verify-p2-2ab` |
| 시작 HEAD | `d352f20d9539921cbfce4afcdd242ecf79d02705` |
| 대상 HEAD | `475d973c07b44bb862818eeb2d609117ed847d21` |
| 이동 | 승인된 `git merge --ff-only 475d973` 1회. 일반 실행은 `ORIG_HEAD.lock` 권한 오류였고, 허용된 권한 상승 재실행으로 fast-forward 성공 |
| 대상 확인 후 상태 | clean |

`475d973` 커밋 메시지의 “현재 코드 20/26 실패”는 실측과 다르다. 단독 실행 결과는 **26건 중 21건 실패, 5건 통과**이며, 이 보고서는 이력 재작성 없이 실측값으로 정정한다.

## 2. 범위 확인

`d352f20..475d973` 변경은 다음 3개 파일뿐이다.

| 파일 | 변경 |
|---|---:|
| `docs/storage-design.md` | 435 lines |
| `tests/unit/p2-2-identity-r.test.js` | 10 lines |
| `tests/unit/p2-2de-design.test.js` | 233 lines |

제품 코드, P1 테스트, 저장소 구현, 편집기, 팝업, 백그라운드, manifest/package 파일은 바뀌지 않았다. 대상 커밋은 설계·재현 테스트만 변경했다. G0 스크립트 v2 및 실제 쇼핑몰 DOM은 검토 범위에서 제외했고 접근하지 않았다.

## 3. 테스트 결과와 실패 이름 집합

### 3.1 전체 1회

`npm.cmd test` 실측:

- 전체 **549**
- 통과 **468**
- 실패 **81**
- cancelled/skipped/todo **0/0/0**
- `duration_ms` **298391.4561**

예상 밖 실패는 0건이다. 기준 `4fc7c98`의 536/466/70과 이름 단위로 비교한 결과는 다음과 같다.

- 유지 실패: **68**
- 정합 변경으로 제거·이름 교체된 실패: **2**
  - `P2DE-LEGACY-META...`
  - 종전 `MISS-4/M11·M13·Q4...장바구니에서 사라진...확인 없이 삭제...`
- 추가된 실패 이름: **13**
- 현재 실패 집합: 기준 70건에서 이름이 제거·교체된 2건을 제외한 유지 68건 + 신규 이름 13건 = **81건**이다.

추가 13건은 정책 2 격리, H1 old/no-generation, R2-M1, R2-H1, H4 관측 순서, rejected quarantine, 정책 1 두 반례, C4B 배송행, 정책 4 no-eviction, Q1 제외 S1, 변경된 Q4 이름이다. 모두 의도한 미구현 경로에서 실패했다.

### 3.2 요구 단독 실행

| 파일 | 전체 | 통과 | 실패 |
|---|---:|---:|---:|
| `p2-2de-design.test.js` | 26 | 5 | 21 |
| `p2-2-identity.test.js` | 32 | 21 | 11 |
| `p2-2-identity-r.test.js` | 30 | 7 | 23 |
| `p2-2-identity-r2.test.js` | 26 | 0 | 26 |
| `p2-2c-r.test.js` | 48 | 48 | 0 |
| `p2-2c-r2.test.js` | 25 | 25 | 0 |
| `p2-2c-r3.test.js` | 9 | 9 | 0 |
| `merge.test.js` | 5 | 5 | 0 |
| `conflict.test.js` | 13 | 13 | 0 |
| `concurrency.test.js` | 18 | 18 | 0 |
| `idempotency.test.js` | 19 | 19 | 0 |
| `integrity.test.js` | 12 | 12 | 0 |
| `resolved-retention.test.js` | 15 | 15 | 0 |
| `editor-ui.test.js` | 9 | 9 | 0 |
| `autosave.test.js` | 8 | 8 | 0 |

기준 커밋을 `%TEMP%`에 `git archive`로 추출해 변경된 두 파일을 독립 실행했다. 기준은 `p2-2de-design` 13/3/10, `p2-2-identity-r` 30/7/23이었고, 위 집합 차이를 재현했다. 임시 사본은 삭제했다.

## 4. 일대일 추적성 판정

| 항목 | 설계·테스트 연결 | 판정 | 근거 |
|---|---|---|---|
| DE-H1 | §14-0, §14-2/3, H1 old/no/current-gen | 부분 해소 | 세대 검증 방향은 맞지만 기존 충돌의 `gen/gen0` 초기화·이관 규칙이 없고 current-gen 대조가 공허하다. |
| DE-H2 | §14-0, §14-6, Q1/Q4 테스트 | 미해소 | §14의 정식 Q4 문장과 §13의 삭제/미매칭 규칙이 서로 충돌한다. |
| DE-H3 | §14-0, §14-6, Q1 S1/S2 테스트 | 해소 | 제외 품목 포함 미해결 S1/S2 하나라도 있으면 전체 차단으로 단일화했다. |
| DE-H4 | §14-0, §14-2/3, observation 테스트 | 부분 해소 | 관측 순서 개념은 추가됐지만 `extractedAt`이 내용 해시에 없고 실제 popup 전달 경로도 빠져 있다. |
| DE-M1 | H1 세대 테스트 | 부분 해소 | 새 요청 ID도 낡은 세대 선택이면 거부한다는 규칙은 맞으나 구형 기록 이관이 미정이다. |
| DE-M2 | §14-2/3/5, R2-H1·retry 테스트 | 부분 해소 | detail 선기록→draft 포인터 전환은 타당하지만 phase-1 실패·orphan 정리·복구 상세가 부족하다. |
| DE-M3 | §14-2/5, Q3 테스트 | 해소 | 토큰 세대 결속, 1회 소비, 다음 시도 재승인을 명시한다. |
| DE-M4 | §14-1/6/9, 정책 테스트 | 부분 해소 | 이전 결정은 정리했으나 이번 확정 결정 2~4가 아직 미반영 또는 ‘미결정’으로 남아 있다. |
| DE-L1 | L1, 관측/생명주기 분리 | 해소 | `observedAt/extractedAt`과 `born/baseSeq/rev`의 의미를 분리했다. |
| R3-L1 | §14-0, G0 gate | 이 단계 해소 | G0 의존 항목으로 명시적으로 이관했다. 운영 DOM 자체는 미검증이다. |
| 기술 조건 1: 세대 검증 | §14-2/3 | 부분 | 규칙은 있으나 구형 record migration이 없다. |
| 기술 조건 2: 원자 저장 | §14-3/5 | 부분 | 포인터 전환은 맞으나 복구·정리 경계가 덜 명시됐다. |
| 기술 조건 3: Q1/Q4 | §14-6 | 부분 | Q1은 해소, Q4는 기존 문구와 충돌한다. |
| 기술 조건 4: 관측 순서 | §14-2/3 | 부분 | 해시·전달·시계 신뢰 규칙이 빠졌다. |
| 기술 조건 5: Q3 | §14-5/6 | 해소 | 승인 생성·소비 규칙이 구체적이다. |
| 기술 조건 6: 결과 상태 | §14-2/6 | 부분 | 동일 requestId의 상이한 여러 hash 결과를 단일 `done`으로 표현하는 규칙이 불명확하다. |
| 기술 조건 7: tombstone | §14-2/5/9 | 부분 | 세대·참조 보호는 있으나 측정 전 무삭제 결정을 확정 정책으로 승격해야 한다. |
| 기술 조건 8: 테스트 | 26건 | 부분 | 22 VALID, 4 WEAK, 0 INVALID다. |

추적표의 행·절·테스트는 형식적으로 모두 존재한다. 그러나 “존재”가 “해소”를 뜻하지는 않으며, 특히 DE-H2·DE-H4는 완료 조건을 현재 설계가 충족하지 못한다.

## 5. L1~L12 정합성

| 불변식 | 판정 | 검토 결과 |
|---|---|---|
| L1 | 해소 | 관측 시각과 저장 생명주기 값을 분리해 종전 용어 충돌을 바로잡았다. |
| L2 | 타당 | 식별 메타데이터 부재를 삭제 의사로 보지 않는다. |
| L3 | 타당 | 출처·기준값·양쪽 값을 보존하고 임의 선택하지 않는다. |
| L4 | 부분 | 늦은 관측을 자동 덮어쓰기하지 않는 원칙은 맞지만 신뢰할 관측 순서의 산출 규칙이 부족하다. |
| L5 | 타당 | 복원과 삭제에 근거·세대 검증을 요구한다. |
| L6 | 부분 | draft 포인터와 effect/done의 원자 묶음은 맞지만 외부 detail 교체·복구가 덜 규정됐다. |
| L7 | 부분 | rejected를 성공 완료로 취급하지 않지만 동일 requestId/복수 hash 표현이 모호하다. |
| L8 | 타당 | 충돌 해결 전후 최신 식별 정보 보존 원칙이 명확하다. |
| L9 | 타당 | S1/S2 및 Excel 차단 원칙과 양립한다. |
| L10 | 타당 | 무메타 P1 데이터의 사용자 필드 결과 불변을 요구한다. |
| L11 | 미충족 | 의미에 영향 주는 `extractedAt/observedAt`이 제안된 내용 필드 목록에서 빠졌다. |
| L12 | 타당 | 측정·결정 전 tombstone 자동 제거 금지와 부합한다. |

L1~L12 자체가 직접 모순되지는 않는다. 다만 L4·L7·L11의 구현 규칙이 불완전하고, §13의 오래된 Q4 문구가 L5·L9를 약화한다.

## 6. 상태 전이·충돌 세대·해시

DE-H1의 핵심인 “stale 응답 뒤 새 requestId로 옛 선택 재제출”은 요청 ID가 새롭더라도 `seenGen`이 현재 충돌 세대와 다르면 거부하도록 설계되어 방향이 맞다. rejected를 `applied/duplicate`로 기록하지 않고 정상적인 새 requestId 재시도는 허용하도록 상태도 분리했다.

그러나 다음 조건이 필요하다.

1. 현재 itemized 충돌 기록은 `items`가 있어도 `v`, `gen`, `gen0`가 없다(`shared/coordinator.js:445` 부근). 업그레이드 시 이 값을 어떤 결정적 값으로 초기화할지, 기존 편집기 요청의 `seenGen` 부재를 언제 허용할지 규칙이 없다.
2. 이미 `(requestId=A, hash=H1)`이 applied인 뒤 같은 A의 H2를 rejected로 만들 때 단일 `done[A]`를 덮으면 H1의 장기 멱등성이 사라지고, 덮지 않으면 H2의 거부 결과가 `done`에 없다. §14의 “모든 rejected는 done”과 “기존 applied 유지”를 동시에 만족하는 자료 구조가 없다. `(requestId, hash)`별 거부 증거나 원본 done 보존 예외가 필요하다.
3. 제안된 `OP_CONTENT_FIELDS`에는 `extractedAt/observedAt`이 없다. 두 import가 이 값만 다른 독립 반례에서 제안 필드 직렬화는 동일했다. 관측 순서가 overwrite/S1을 바꾸므로 내용 해시에 포함해야 한다.
4. 완료 기록 1000건 경계에서는 기존 `hv` 없는 기록과 새 `hv` 기록의 호환, applied 원본과 rejected 변형의 보관 우선순위를 명시해야 한다.

같은 requestId·같은 내용은 duplicate, 같은 requestId·다른 내용은 rejected/quarantine, 새 requestId·수정된 최신 세대는 정상 재시도라는 목표는 옳다. 위 저장 표현을 보완하기 전에는 완전한 상태 모델이 아니다.

## 7. 메타데이터 관측 순서

§14는 `extractedAt`을 실제 DOM 관측 시점, `observedAt`을 요청 생성 시점의 대체값으로 정의한다. 생명주기 값과 분리한 점은 개선이다. 그러나 구현 가능성에는 다음 공백이 있다.

- 추출기는 `content/extractors/gmarket.js:451-452`, `content/extractors/elevenst.js:215-216`에서 `extractedAt`을 만든다.
- 현재 `popup/popup.js:74`의 op 생성은 items와 coverage만 전달하고 `extractedAt`을 버린다.
- H4 테스트는 `tests/unit/p2-2de-design.test.js:310-317`에서 값을 직접 주입해 실제 전달 경로를 우회한다.
- 독립 탭의 wall clock은 앞섬·뒤처짐·동일 millisecond·재시작 후 역행이 가능하다. 미래 시각 허용 범위, tie 처리, 값 누락, 신뢰 불가 시 처리 규칙이 없다.

따라서 `extractedAt` 전달·서명·hash 반영을 명시하고, 신뢰 범위를 벗어난 시각이나 동률은 임의 순서화하지 말고 `observation-out-of-order` S1로 보존해야 한다. 더 강한 대안은 coordinator가 관측 접수 순번을 발급하되, 실제 관측 시각과 접수 순번을 모두 보존하는 것이다.

## 8. 원자 저장·실패 복구

설계의 3단계는 (1) 결정적 키의 상세 선기록, (2) 단일 `draft` set에 effect·pointer·done 동시 반영, (3) orphan 정리다. chrome.storage의 한 `set` 호출에 포함된 키 묶음을 원자 경계로 삼는 방향과 맞고, 상세 선기록 실패 시 포인터가 노출되지 않으며 draft 전환 실패 시 orphan만 남는 구조도 안전하다.

남은 조건은 다음과 같다.

- 충돌 상세를 같은 결정적 키에 교체할 때 이전 상세와 현재 draft pointer의 세대 관계 및 복구 선택 규칙을 명시할 것.
- phase-1 일부 성공, quota 오류, 재시작, cleanup 중단을 각각 실패 주입할 것.
- done이 보관 한도로 정리된 뒤 orphan 판단에 사용할 creator request/status 또는 안전 watermark를 상세에 보존할 것.
- backup 복원 시 현재 metadata와 backup metadata가 다르면 어느 한쪽을 자동 선택하지 말고 검토 상태로 보낼 것.
- S1 generation 상세, `openIdentityReviews`, `importStatus`, 충돌 상세, backup의 authoritative pointer를 한 문서에서 명확히 열거할 것.

R2-H1의 generation/detail→pointer 모델은 부분 해소됐지만 위 조건 없이 구현 완료 판정은 불가하다.

## 9. Q3 승인 생성·소비

최신 draft 재독→Q1 차단 확인→`{draftSeq,s3Gens}` 승인 토큰 생성→Excel 직전 재독→정확 일치 확인→성공·실패와 무관하게 1회 소비→다음 시도 재승인의 순서가 명확하다. 세대가 바뀌면 토큰 재사용을 막으므로 확정된 2단계 승인과 일치한다.

추가로, 두 번째 검증 직후 파일 행 생성 사이에 draft가 바뀌는 race를 막기 위해 **검증한 불변 snapshot으로 XLSX를 생성**하고 저장 직전 그 snapshot 식별자를 확인한다고 명시해야 한다. 무관한 변경으로도 재승인을 요구하는 것은 보수적 오탐이나 데이터 안전 측면에서는 허용 가능하다.

## 10. tombstone 세대·참조 보호·측정

세대 결속, 충돌·backup·S1 등 참조 중인 tombstone 보호, 측정 전 자동 삭제 금지 방향은 타당하다. 100/1000/5000/10000건에서 저장 용량과 처리 성능을 측정한다는 계획도 확정 결정 1과 부합한다.

다만 §14-9에서 여전히 이를 “보관 한도 선택”으로 표현한다. **측정 방법은 확정됐고 수치만 미정**이라는 상태로 바꾸고, 수치 결정 전에는 어떠한 자동 eviction도 구현하지 않는 완료 조건을 추적표에 명시해야 한다. 참조 보호는 한도 결정 이후에도 절대 조건이어야 한다.

## 11. Q1·Q4 및 확정 정책 정합성

Q1은 제외 품목을 포함해 미해결 S1/S2가 하나라도 있으면 정상 Excel 전체 차단으로 일관되며, S3의 2차 1회 승인과도 구분된다.

Q4는 §14의 정식 문장 자체는 “완전 판독+실제 삭제 충분 근거가 있을 때만 삭제/복원 기록, 불확실하면 `removal-unconfirmed` S1로 보존·Excel 차단”이라서 확정 결정과 맞는다. 하지만 기존 §13에 상충하는 문구가 남아 있다.

- `docs/storage-design.md:493`: 장바구니 삭제 품목을 보존하지 않는다고 단정한다.
- `docs/storage-design.md:596`: `removed-from-cart`, `key-changed` 상태를 스키마에 남긴다.
- `docs/storage-design.md:598`: 위 상태를 쓰지 않는다고 하면서 장바구니 삭제를 M13 삭제로 단정한다.
- `docs/storage-design.md:636`: 완전 판독이면 unmatched active item을 Excel 제외로 전환한다.

단순 미매칭은 삭제의 충분한 근거가 아니므로 마지막 규칙은 특히 위험하다. canonical Q4 한 문장으로 이 네 지점을 정리하고, 체크 해제·품절·로딩·식별키 변경·판독 실패를 구분하지 못하면 매칭·삭제 없이 S1로 보내야 한다.

## 12. 새 §14-9 결정 1~4 반영 필요 사항

| 확정 결정 | 대상 문서 상태 | 필요한 변경 |
|---|---|---|
| 1. 삭제 기록 한도는 측정 후 결정, 전에는 무삭제 | 본문은 대체로 일치하나 §14-9가 미결정 선택처럼 남음 | “절차 확정·수치 미정”으로 표기하고 측정 전 eviction 금지를 완료 조건으로 승격 |
| 2. 버전 없는 P1 기록은 출처·시점·당시 schema 증명이 있을 때만 무메타 증거 | **불일치** | `metaEpoch`보다 앞선 무버전 기록을 자동 신뢰하는 `docs/storage-design.md:878-880` 규칙 삭제. 증명 실패 시 격리 |
| 3. G0 전 미확정 상품 부재는 `removal-unconfirmed` S1·Excel 차단 | 정식 §14 문장에는 있으나 §13 충돌 및 §14-9 미결정 표기 | 기존 상충 규칙 제거, 확정으로 이동 |
| 4. legacy 검토 화면은 사용자 필드만 적용, 최신 metadata 불변 | 본문 `docs/storage-design.md:888`에는 반영됐으나 §14-9에서 미결정 | 확정 정책으로 이동하고 UI/통합 테스트 완료 조건 추가 |

결정 2의 현재 안은 `metaEpoch`를 seq로 설명하면서 충돌 “생성 시각”과 비교해 단위도 맞지 않는다. 더 근본적으로 P2-2c에서 이미 metadata가 생성된 뒤 업그레이드 시 `metaEpoch` 필드가 처음 생기므로 최초 metadata 시점을 복원할 수 없다. 단순 field/version 부재는 원래 무메타였다는 증거가 아니다.

## 13. 새 재현 테스트 26건 판정

| # | 테스트 요지 | 판정 | 근거 |
|---:|---|---|---|
| 1 | C4B 삭제 복원 metadata 보존 | VALID | 자동 복원 시 origin 손실을 직접 검출한다. |
| 2 | C4B 삭제 P1 무메타 대조 | VALID | 기존 P1 복원 결과 불변을 확인한다. |
| 3 | 정책 2 legacy 격리 | VALID | 자동 적용 금지와 최신 metadata 보존을 검증한다. |
| 4 | invalid 결과 idempotency 대조 | VALID | 현재 invalid가 done 처리되지 않는 기준 동작을 확인한다. |
| 5 | rejected 상태/정상 재시도 | VALID | 성공 완료 오기록과 새 요청 차단을 검출한다. |
| 6 | stale request 재처리 | VALID | stale가 applied/duplicate로 굳는 문제를 검출한다. |
| 7 | coverage hash | VALID | 판독 근거 변화가 내용 동일로 오판되는 문제를 검출한다. |
| 8 | editor reason | VALID | 확정된 사유 코드+고정 안내 요구를 직접 확인한다. |
| 9 | metadata-only rebase | VALID | 편집 중 원격 metadata 변경의 조용한 소실을 검출한다. |
| 10 | R2-M1 배송 금액 충돌 | VALID | 무료/유료 및 사용자 입력 충돌의 field-level S2를 확인한다. |
| 11 | Q3 Excel 2단계 승인 | VALID | 1회 승인 토큰과 재승인 요구를 확인한다. |
| 12 | R2-H1 실패 주입 | VALID | 상세/포인터 원자 전환 실패를 검출한다. |
| 13 | H1 old generation | VALID | 새 requestId라도 옛 선택 적용을 막는다. |
| 14 | H1 no generation | VALID | 세대 근거 없는 자동 resolve를 막는다. |
| 15 | H1 current generation 대조 | **WEAK** | `record.gen` 존재를 먼저 단언하지 않아 현재 `undefined === undefined`로도 통과할 수 있다. |
| 16 | R2-M1 X→Y 충돌 | VALID | 값 변경 후보가 사용자 입력을 덮는 경로를 검출한다. |
| 17 | R2-H1 generation 실패 | VALID | generation 상세와 pointer 전환의 불일치를 검출한다. |
| 18 | H4 observation order | **WEAK** | `extractedAt`을 직접 주입해 popup 전달·hash·S1/Excel 경로를 검증하지 않는다. |
| 19 | rejected 중복 quarantine | VALID | 같은 거부 재전송의 격리 중복을 검출한다. 단, 세 번째 hash 변형 보강 필요. |
| 20 | M2 resolve retry no duplicate | **WEAK** | 단일 draft-write 실패만 검사하며 phase-1/orphan/quota 및 새 결정적 key를 단언하지 않는다. |
| 21 | 정책 1 무근거 복원 거부 | VALID | 단순 metadata 부재를 증거로 쓰는 복원을 막는다. |
| 22 | 정책 1 generation mismatch | **WEAK** | `invalid`가 아니어도 seller가 null이면 허용한다. 확정 정책은 자동 복원 자체를 거부해야 한다. |
| 23 | C4B 배송행 metadata | VALID | `shipping.group` 손실을 직접 검출한다. |
| 24 | 정책 4 no eviction | VALID | 종전 임의 300건 삭제안을 방지한다. |
| 25 | Q1 제외 S1 차단 | VALID | 제외 품목 예외 없이 전체 차단을 확인한다. |
| 26 | Q1 제외 S2 대조 | VALID | 기존 S2 차단이 유지됨을 확인한다. |

합계는 **VALID 22 / WEAK 4 / INVALID 0**이다. 모든 실패는 현재 미구현 또는 설계 공백 때문에 발생했고 하네스 오류는 확인되지 않았다. 다만 WEAK 4건은 완료 gate로 사용하기 전에 위 단언을 보강해야 한다.

변경된 `p2-2-identity-r` 기대값은 “장바구니에서 사라짐”을 곧바로 제외 상태로 만들지 않고 원인 불확실 시 S1 검토로 보내는 Q4 강화이므로 완화가 아니다. legacy 테스트 교체도 자동 적용에서 격리로 강화된 것이다.

## 14. P1 호환성

제품 코드가 바뀌지 않았고 merge/conflict/concurrency/idempotency/integrity/resolved-retention/editor/autosave 단독 테스트가 모두 통과했다. 현 대상 자체가 P1 실행 결과를 회귀시키지는 않는다.

향후 구현에서는 다음 호환 조건이 필수다.

- metadata가 없는 v1.1.1/P1 item의 merge·삭제·수렴 결과와 충돌 kind를 그대로 유지할 것.
- `hv` 없는 기존 done은 기존 필드 목록으로 검증하고, 업그레이드 전 같은 requestId 재전송 의미를 바꾸지 않을 것.
- itemized이지만 `v/gen/gen0`가 없는 기존 충돌을 결정적으로 이관할 것.
- 구형 충돌을 무메타 증거로 자동 신뢰하지 말고 확정 결정 2의 입증 조건을 충족하지 못하면 격리할 것.
- schema 확장 필드 부재를 tombstone 또는 삭제 의사로 해석하지 않을 것.

현재 설계는 첫째·둘째 원칙은 명시하지만 기존 충돌 세대 이관과 엄격한 legacy 증명 규칙은 충족하지 못한다.

## 15. 새로 발견한 문제

| ID | 심각도 | 문제 | 독립 근거 |
|---|---|---|---|
| DER-H1 | High | 무버전 legacy를 `metaEpoch` 이전이라는 이유로 자동 신뢰 | `docs/storage-design.md:878-880`; seq/시각 단위 불일치, 업그레이드 전 metadata 최초 시점 복원 불가, 확정 결정 2 위반 |
| DER-H2 | High | 관측 순서가 의미를 바꾸지만 `extractedAt/observedAt`이 content hash에 없음 | `docs/storage-design.md:935-937,964-965`; 시각만 다른 두 op의 제안 필드 직렬화가 동일 |
| DER-H3 | High | Q4 canonical 규칙과 기존 §13 삭제·미매칭 규칙 충돌 | `docs/storage-design.md:493,596,598,636` 대 `:972`; 단순 unmatched를 삭제/제외로 오판 가능 |
| DER-M1 | Medium | 실제 popup 경로가 추출기의 `extractedAt`을 op에 전달하지 않음 | `gmarket.js:451-452`, `elevenst.js:215-216`, `popup.js:74`; 테스트는 값을 직접 주입 |
| DER-M2 | Medium | 같은 requestId의 applied H1과 rejected H2를 단일 `done[requestId]`로 표현하는 규칙이 모순 | `docs/storage-design.md:893-899,912`; 원본 멱등성 또는 거부 결과 중 하나가 유실될 수 있음 |
| DER-M3 | Medium | 기존 itemized 충돌의 `gen/gen0` migration 미정 | 새 schema 요구와 현재 `shared/coordinator.js:445` 부근 기록 형식의 간극 |
| DER-M4 | Medium | 독립 탭 wall clock 기반 observation ordering의 신뢰·tie·future 규칙 없음 | `docs/storage-design.md:935-938`; clock skew 시 최신 관측 오판 가능 |
| DER-L1 | Low | §14-9가 새 확정 결정 1·3·4를 계속 미결정으로 표시 | `docs/storage-design.md:1029-1033`; 구현자가 오래된 선택지를 따를 위험 |

## 16. 최종 판정과 다음 단계 조건

### 최종 판정

- **§14 통합 설계-R: FAIL**
- **재현 테스트: CONDITIONAL PASS** — 26건 중 VALID 22, WEAK 4, INVALID 0; 현재 코드에서는 21 실패/5 통과가 맞다.
- **P2-2d/e 구현 착수: 불가**

FAIL 근거는 단순 문서 표현이 아니라 데이터 안전에 직접 영향을 주는 High 3건이다. legacy 기록을 잘못 신뢰하면 최신 식별 metadata를 덮을 수 있고, 관측 시각을 hash하지 않으면 더 최신/더 오래된 import를 duplicate로 오인할 수 있으며, Q4 충돌 문구는 상품을 근거 없이 삭제·제외하게 만들 수 있다.

### 구현 착수 전 비-G0 기술 조건

1. DER-H1~H3를 해소하고 새 확정 결정 1~4를 canonical 정책과 추적표에 반영한다.
2. `extractedAt`의 extractor→popup→coordinator 전달, validation, content hash/signature 포함, clock 불신 처리까지 설계·테스트한다.
3. 동일 requestId·복수 hash의 applied/rejected 증거 보존 모델과 보관 한도 경계를 정의한다.
4. 기존 충돌의 `gen/gen0`, 기존 done의 `hv`, legacy record migration을 명시하고 upgrade fixture로 검증한다.
5. 원자 저장의 phase-1/phase-2/quota/restart/orphan/backup 실패 주입을 보강한다.
6. WEAK 4건을 강한 단언으로 보강한다.
7. Q3은 검증한 snapshot으로 Excel을 생성하도록 race-free 규칙을 추가한다.

G0 증거 수집·G0 의존 설계 검토는 별도 안전 검토 후 병행할 수 있다. 그러나 G0 결과와 무관한 위 High 결함이 해소되기 전에는 P2-2d/e 제품 코드 구현으로 넘어가서는 안 된다.
