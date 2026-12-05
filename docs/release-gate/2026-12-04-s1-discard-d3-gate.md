# S1 수동 폐기 최소 계약안 · d3 공백 결정 확인 · G0 선행 조건 (2026-12-04)

근거: 사용자 지시 "S1 해결 계약 확정 및 d3 구현 준비"(2026-12-04).
대조한 설계·계약 위치는 다음과 같다.
- storage-design: §13-3 S1 열(338행), §13-8 스키마(447~451행), §13-16 SI1~SI10(589~600행), §14-7-18 9절(Q6), §14-7-26(2440~2490·2563~2580·2648행)
- 확정 P8 계약 8건: 변경 없음

이 문서는 결정표 한 장이다. 코드 변경은 아래 "승인 후 구현" 항목이 승인된 뒤에만 한다.

## 1. 관측 순서 S1 수동 폐기: 최소 계약 변경안 (구현 전 승인 필요)

### 1-1. 왜 `pairs` 에 'discard' 를 넣지 않는가

- `pairs` 는 "incoming 순번 → 기존 품목 id | 'new'"이다. 값을 하나 늘리면 incoming 마다 폐기와 적용이 섞일 수 있다.
  - 예: 일부 incoming 은 X 에 반영하고 일부는 폐기.
  - 이 조합은 관측 순서 S1 의 위험(오래된 장바구니 값의 부분 적용)을 그대로 남긴다.
- 승인된 동작은 "보류 기록 전체를 품목 변경 없이 닫기" 하나뿐이다.
  - 그래서 짝 지정과 섞이지 않는 **별도 해결 방식(필드)** 으로 한정한다.

### 1-2. 변경안

| 항목 | 최소안 |
|---|---|
| 요청 | `{ type:'identity-resolve', reviewId, gen, recordDigest, resolution:'discard-held' }`. `pairs`·`leftovers` 는 넣지 않는다(있으면 invalid). `source`·`createdAt`·`requestId` 는 기존 규칙. |
| 적용 대상 | `openIdentityReviews[reviewId]` 가 있고, 그 상세(`draftIdentityReview:<reviewId>:<gen>`)의 `reason === 'observation-out-of-order'` 인 S1 만. 다른 사유의 S1 에 오면 invalid(`identity-discard-reason`). |
| token | `gen` = 포인터 generation. `recordDigest` = 상세 기록 원값의 SRV1 digest(기존 `rawDigest` 와 같은 정의). 화면에 표시한 시점의 값을 결속한다. |
| 재검증 | 아래는 모두 stale(`stale-review`, SI3 의 기존 응답, 효과 0)이다. 판정은 최신 snapshot 으로 한다(현재 포인터 gen 과 상세 digest 를 다시 계산). <br>· 포인터 없음 <br>· gen 불일치 <br>· 상세 없음 또는 digest 불일치 <br>· 이미 닫힘 |
| 효과(한 draft set) | 다음 셋을 한 번의 draft 쓰기로 한다. <br>· `openIdentityReviews[reviewId]` 삭제 <br>· `identityResolved[reviewId] = { how:'user', seq, requestId }` (§13-16 정의 그대로) <br>· hv2 `done` <br>**품목·rev·born·clockMark·provenance·다른 S1·S2·importStatus 는 바꾸지 않는다.** 보류 incoming 값은 어디에도 적용하지 않는다. |
| 확인 | readback 으로 다음을 확인한 뒤에만 성공으로 응답하고 pending 을 정리한다. <br>· 포인터 부재 <br>· `identityResolved[reviewId]` 일치 <br>· done applied <br>· 품목 목록이 쓰기 전과 같음 |
| 상세 키 | draft 쓰기 다음에 지운다(SI8). 지우지 못해도 SI7(a)의 `identityResolved` 증거로 다음 처리 때 정리한다. |
| 손상 | 다음 경우는 requestOnly error(효과 0, pending 보존)다. <br>· `openIdentityReviews` 컨테이너 손상 → 기존 D-2 로 회차가 중단됨 <br>· `identityResolved` 컨테이너 손상 <br>· digest 계산 불가 <br>· 저장·readback 실패 |
| 멱등 | 같은 requestId 재시도는 기존 done 으로 duplicate 응답한다. 같은 S1 을 다른 requestId 로 다시 보내면 stale-review 다. |
| 자동 종료 | 없다(Q6 유지). 사용자가 이 요청을 보낼 때만 닫는다. |
| 화면 | 기존 S1 패널에 [보류된 장바구니 폐기] 버튼을 추가한다. <br>· 보류 값과 현재 값을 비교해 보여 준다. <br>· 2단계 확인: "보류된 오래된 장바구니 값은 적용되지 않고 버려집니다. 현재 목록은 바뀌지 않습니다." <br>· 제출 직전 새로 판독해 token 을 다시 검증한다. <br>· 응답이 applied 이고, 새 판독에서 포인터 부재와 `identityResolved` 를 확인할 때만 성공을 표시한다. <br>· 그 뒤 Excel 차단을 최신 snapshot 으로 다시 판정한다. |

### 1-3. 계약상 바뀌는 점(이것만)

1. identity-resolve 요청에 `resolution` 필드를 추가한다. 값은 `'discard-held'` 하나이며 `pairs`·`leftovers` 와 함께 쓸 수 없다.
2. `OP_CONTENT_FIELDS` 끝에 `resolution` 을 추가한다. 필드가 없는 기존 요청의 hv2 는 바이트 단위로 같다(D-8 과 같은 방식).
3. 새 응답 code 는 `identity-discard-reason` 하나다(다른 사유의 S1 에 폐기를 요청한 경우).

`identityResolved`·`stale-review`·SI7·SI8 은 설계에 이미 정의되어 있고 이번에 처음 구현한다. 새 저장 key 는 없다.

## 2. d3 설계 공백 결정(데이터 보존 우선, 승인) — 계약 대조

| 공백 | 승인 내용 | 계약 대조 | 판정 |
|---|---|---|---|
| A. 이전 품목(origin·extracted 없음) 승격 시 기준선 없음 | 자동 덮어쓰기 금지, 사용자 값 보존, 필요한 필드만 충돌 | 결정 ① B(승격 조건)와 M2(조용한 덮어쓰기 금지)에 맞는다. 다만 S2 기록 형식 `{base,current,incoming}` 에 base 가 없는 경우의 규칙이 없다. | **진행 가능(정밀화)** — 승격 시 공용 필드(name·quantity·quantityStatus·totalPrice)가 현재 값과 장바구니 값에서 다르면 S2 에 `base:null` 로 기록하고 현재 값을 유지한다. 같으면 그대로 둔다. `extracted` 는 S2 를 해결할 때 `observed` 로 채운다(§13-8 S2 해결 규칙과 같음). 새 필드 없음. |
| B. 수정된 미대응 품목 | import-replace 충돌로 보존 | §13 420행 "rev > baseSeq → 유지 + 기존 import-replace 충돌(현재 규칙)"과 같다. §14-7-26 4절 표에 이 행이 빠진 것은 누락으로 보고 420행을 따른다. | **진행 가능** |
| C. removal-unconfirmed "유지" 해결 뒤 재생성 금지 | 같은 세대·같은 증거로 재생성 금지, 새 변경 증거가 있을 때만 재판정 | SI6 의 재발 방지는 "해결 결과가 origin·제외 상태로 반영되어 다음 대응이 성립"하는 방식이다. 하지만 "장바구니에 없지만 유지"한 품목은 다음 가져오기에서도 장바구니에 없으므로 같은 S1 이 다시 생긴다. 막으려면 "사용자가 이 관측(oh) 기준 부재를 확인하고 유지함"을 품목이나 해결 기록에 남겨야 한다. 지금의 `identityResolved{how,seq,requestId}` 와 품목 스키마에는 그 자리가 없다. | **중단(계약 결정 필요)** — 최소안: `identityResolved[reviewId]` 에 `kept:{ <itemId>: <그때의 oh> }` 를 추가하고, 다음 가져오기가 같은 `oh`·같은 부재이면 재생성하지 않는다(새 필드 1개). 다른 선택지: 재생성을 허용하고 Excel 차단을 감수(UX 부담). |

## 3. G0(실제 장바구니 수동 점검) — d3 구현의 선행 조건

- 설계 2648행 "d3-2 구현 전 필수(사용자 결정 d)": G1·G2·G7 을 쇼핑몰마다 점검해야 한다.
- 점검 방식은 2026-11-17 결정 C안을 따른다.
  - 사용자가 직접 로그인한 브라우저의 개발자 도구 Elements 탭에서 Ctrl+F 로 선택자 개수만 센다.
  - 스크립트 실행, HTML 저장, 상품·개인 정보 기록은 하지 않는다.
- Claude 는 사용자 계정으로 로그인하거나 콘솔 스크립트를 실행하지 않는다(G0 스크립트 v2 보안 FAIL 이후 금지 유지).
- 그래서 **G0 는 사용자 수행이 필요하다.** 점검표: `docs/release-gate/2026-12-04-g0-checklist.md`.

## 4. d3 구현 착수 조건(이 문서 기준)

1. G0 결과가 G-R1(행 경계·complete 근거)을 뒷받침해야 한다. 11번가 우선.
2. 위 2-C 결정.
3. 1-2 승인. S1 수동 폐기는 d3 와 독립이라 먼저 구현할 수 있다.

---

## 5. 승인 뒤 정밀화 (2026-12-04 사용자 승인 "S1 discard 승인 및 d3 계약 정밀화")

### 5-1. S1 수동 폐기 — 구현 기준

1. **처리 위치.** 일반 요청 처리(`applyOne`) 안이다. A2 해제 B(`request-unverifiable-discard`)처럼 P8 가져오기 gate 앞에서 처리한다.
   - 이유: 이 요청은 importStatus·품목에 쓰지 않고 S1 표식만 닫는다.
2. **`identity-discard-reason`(invalid, 효과 0)의 의미는 "폐기 요청의 허용 범위 밖" 하나로 정한다.** 다음 경우가 해당한다.
   - `resolution !== 'discard-held'`(짝 지정 등 다른 identity-resolve 형식은 이번에 구현하지 않음)
   - `pairs`·`leftovers` 를 함께 보냄
   - 대상 S1 의 사유가 `observation-out-of-order` 가 아님
3. **token 이 맞지 않으면 stale(`stale-review`, 효과 0)이다.** 다음 경우가 해당한다.
   - `reviewId`·`gen`·`recordDigest` 형식이 틀림
   - 포인터가 없음, 또는 포인터 `gen` 이 다름
   - 상세 키가 없거나 정상 상세가 아님
   - 상세 원값의 SRV1 digest(`rawDigest`)가 `recordDigest` 와 다름
4. **효과(한 draft set):**
   - `openIdentityReviews` 에서 그 reviewId 를 제거한다.
   - `identityResolved[reviewId] = { how:'user', seq: 새 seq, requestId }` 를 기록한다. 컨테이너가 없으면 `{}` 로 시작하고, 평범한 객체가 아니면 손상으로 보아 requestOnly error 다.
   - `done` 은 hv2 applied 로 기록한다. 품목·revs·born·clockMark·provenance·openConflicts·다른 S1·importStatus 는 그대로다.
   - `seq` 는 증가시킨다. 다른 해결 요청과 같은 규칙이고, 품목 rev 는 바뀌지 않는다.
5. **readback 확인 항목:** 포인터 부재, `identityResolved[reviewId]` 일치, done strict applied, 품목 목록(canonical)이 쓰기 전과 같음.
   - 모두 성립할 때만 pending 을 보호 삭제(`removePendingIfSame`)하고, 상세 키를 지운다(SI8).
   - 상세 키를 지우지 못해도 다음 회차의 `cleanupOrphanIdentity` 가 생성 요청 완료 증거로 정리한다(SI7 a).
6. **`identityResolved` 보관 한도(500, SI8)** 는 이번 단계에서 넣지 않는다. 수동 폐기 1건당 1개만 늘고, 자동으로 쌓이는 경로가 없다. d3 에서 SI8 과 함께 넣는다(Low 로 기록).
7. **편집기 표시.** `listConflicts` 의 정상 S1 항목에 `recordDigest`(같은 정의)를 함께 넣고, 화면 token 으로 쓴다.

### 5-2. `kept` 결속 검토 결과

`oh:v1` 의 정의(`shared/utils.js` `ohInputOf`·`ohRowOf`)는 다음과 같다.
- 입력: 쇼핑몰 + 그 쇼핑몰 추출 행 전체 + coverage 요약
  - 행: origin 식별값, 관측 값(이름·수량·금액), optionText, 선택 여부, 배송 그룹
- 행 순서는 무관하고, 추출 시각은 포함하지 않는다.

그러므로 **같은 `oh` = 같은 장바구니 관측(내용·선택·판독 범위가 모두 같음)** 이다.

| 확인 항목 | 결과 |
|---|---|
| 잘못 억제할 위험 | 없다. `oh` 가 같으면 그 품목이 없다는 사실도 같은 관측에서 나온 것이다. |
| 너무 자주 다시 묻는 위험 | 있다(안전 방향). 같은 쇼핑몰의 다른 품목 가격 하나만 바뀌어도 `oh` 가 달라져 다시 판정한다. |
| 결속 범위 | `itemId` 와 그 쇼핑몰 관측에만 묶인다. 다른 품목·쇼핑몰에는 영향이 없다. |
| `oh` 없음 | 이전 형식 요청·계산 실패의 경우다. 억제하지 않고 다시 판정한다(팝업은 `oh` 없이 제출하지 않음). |

**결론:** `{ itemId: oh }` 그대로 안전하므로 필드를 넓히지 않는다.

**구현 시점:** `removal-unconfirmed` S1 을 만드는 쪽이 d3 이므로 d3 와 함께 구현한다. 사용자가 "유지"를 고른 해결 요청에서만 기록한다(자동 유지 없음).

## 6. d3 남은 승인 항목 구현 기록 (2026-12-04 사용자 승인)

### 6-1. 구현한 계약(요약)

| 항목 | 요청·규칙 | 저장 형식 |
|---|---|---|
| SI2 | 신규 형식 완전 판독 apply 의 S1 묶음이 같은 쇼핑몰 열린 대응 S1 과 묶음 기본 키(1차 묶음 키) 또는 후보 품목을 공유하면, 가장 오래된 review 를 같은 reviewId 새 세대로 갱신(`refreshedAt` = 갱신 요청 createdAt). 나머지 같은 묶음 review 는 `identityResolved{how:'superseded'}`. 관측 순서 보류 S1 은 대상 아님(Q6). | 기존 상세 키·포인터 형식(새 키 없음). 상세에 `refreshedAt` 필드(§13-16 SI2 설계 값) |
| 삭제된 품목 S2 | `resolve` choices `{<itemId>:{<선택 필드 전부>:'discard'}}` — 품목이 최신 draft 에 없고 `seenGen === 기록 gen` 일 때만. S2 표식만 닫음. | 기존 백업 `draftBackup:<conflictId>:<requestId>`(원 기록·선택). OP_CONTENT_FIELDS 무변경 |
| M-81-2 | `excluded-repair {itemId, recordDigest, choice:'active'\|'excluded'}` — recordDigest = 품목 저장 원값 `excluded` 의 SRV1 digest(`a2.realmCopy` → `srv1.digest`). 손상 값 품목에만. | 원 손상 값은 기존 백업 형식 `draftBackup:<requestId>:<requestId>`(`choices.excludedRepair`). OP_CONTENT_FIELDS 끝에 `itemId`·`choice`(기존 hv:2 불변) |
| 제외 뒤 배송 그룹 | 사용자 확정 배송비 행 p 의 정확 대응 그룹이라도, rev(p) 뒤 Excel 제외된 상품(`excluded.since > rev(p)`)이 p·q members 에 있으면 자동 승계 대신 S1 `shipping-group`. | 없음 |

감사 기록 선택 근거(M-81-2): A2 `auditWarnings` 항목은 `{auditId,event,subjectId,subjectDigest,at}` 5필드 고정이라 원 손상 값을 담을 수 없다. 원값 보존이 요구 조건이므로 이미 쓰는 정상 백업 형식(identity-resolve 삭제 백업과 같은 `conflict.items[{kind:'both-modified', current, incoming}]`)을 썼다. restore-backup 은 사용자 입력 필드만 되돌리므로 이 백업으로 손상 값을 다시 만들지 않는다.

### 6-2. 확인한 결정(재설계 없음)

- **짝 지정이 만든 S2 기록의 `opType:'import'` 유지.** `isRegularConflictRecord` 는 `import-update` 항목을 `opType` 이 `'import'` 또는 `'patch'` 인 기록에서만 정상으로 본다(**정정 2026-12-04 계획 B**: 처음에는 `'import'` 전용이었으나, 편집기 저장의 장바구니 값 충돌 S2 를 위해 `'patch'` 를 추가 — §6-4). 그 밖의 값이면 정상 기록이 아니어서 격리·Excel 차단(데이터 위험)된다. 기록의 incoming 은 실제로 그 S1 을 만든 가져오기의 장바구니 관측 값이므로 `import` 는 값의 출처를 정확히 나타낸다. 해결 주체는 `source:'editor'`·`requestId`(identity-resolve 요청)로 따로 남고, 편집기 요약 문구는 `source` 기준("편집기")이다. 시험 `D3F-PAIR-S2-OPTYPE`.
- **restore-backup 은 삭제된 품목을 되살리지 않는다(범위 유지).** 복구 대상은 "현재 목록에 있는 품목의 사용자 입력 필드(name·option·optionText·quantity·quantityStatus·totalPrice, 배송비 status·confirmedByUser)"뿐이고, 목록에 없는 품목은 `restore-item-missing`(아무것도 복구하지 않음)이다. 삭제된 품목의 값은 백업 키(`draftBackup:*`)에 그대로 남으며 지우는 경로가 없다(데이터 손실 경로 없음). 편집기·README·결과 문구 어디에도 "전체 복원"을 약속하는 문구가 없음을 확인했다(README 는 "백업에 남습니다"만 안내).
- **`identity-pairs-invalid` 는 잘못된 짝 지정 요청에만.** 사용처는 `applyIdentityPairs` 의 선택 검증(기록 밖 itemId·순번, 중복 짝, 누락, 짝 지은 후보 leftovers, 배송비 exclude, 종류 불일치, 관측 순서 보류 S1 에 짝 지정) 하나뿐이다. 편집기는 조정자 문구(직접 응답) 또는 고정 한국어 문구(상세 없는 종결 결과)로 표시하고 코드를 노출하지 않는다. 시험 `D3F-PAIRS-INVALID-MESSAGE` 2건.

### 6-3. 남은 한계

- SI2 의 "같은 묶음" 은 기본 키 공유 또는 후보 품목 공유로 넓게 본다(묶음 키가 2차 연결로 합쳐져도 같은 품목을 두 review 가 가리키지 않게). 그래서 서로 다른 모호 묶음이 한 review 로 합쳐질 수 있다(정보 손실 없음 — 새 관측 기준으로 모든 후보가 다시 기록됨).
- 제외 뒤 배송 그룹은 "rev(p) 이후 제외" 기준이다. 이 규칙 도입 전에 이미 제외된 상품과 함께 자동 승계된 행은 다시 묻지 않는다.
- ~~기존 실패 시험 `R-M1 SI2`·`R-M1 SI4` 는 관측 간격 없이 연속 가져와 두 번째부터 관측 순서 보류 S1(Q6)이 되므로 SI2 구현과 무관하게 실패로 남는다(시험 전제 문제, 기존 시험 단언 변경 금지 범위).~~
  **정정(2026-12-04, 출시 차단 수정 E1/SI4):** `R-M1 SI2` 는 관측 간격 전제 문제가 맞다. 그러나 `R-M1 SI4` 는 시간만의 문제가 아니었다 — 열린 S1 의 후보 행이 "열린 상태"로 세어져 §13-15 교환 가능(조건 2) 판정에서 빠지므로(`shared/utils.js` reconcilePlan `interchangeable`, 조정자 `openItemIdsOf`) 관측 간격을 두어도 2→1 로 생긴 count-mismatch S1 은 같은 개수로 돌아와 다시 S1 이 될 뿐 자동 폐기될 수 없었다. 수정: 같은 쇼핑몰의 정상 대응 S1(관측 순서 보류 제외, Q6)이 만든 열린 상태는 그 묶음 재판정에서 무시하고, 1:1 로 분명히 대응되면 기존 closings 로 `identityResolved{how:'obsolete'}`(시험 `tests/unit/release-fix-si4.test.js`). 두 기존 시험은 관측 간격 전제 보정(E4 방식) 뒤 통과한다.
- 출시 제외(Q3 1차 승인 화면 미구현): `P2DE-Q3-EXCEL`·`D5: 명시 확인 후에는 읽은 상품만 제한 적용` 은 실패로 남긴다(삭제·건너뛰기 없음).

### 6-4. 계획 B — 편집기 저장의 장바구니 값 충돌을 필드 단위 S2 로 (2026-12-04 사용자 승인, storage-design §13-7 3·A1)

- **생성 조건(장바구니 상대 증명, 모두):** 필드 단위 rebase(기준 원문 baseItem 검증 통과)에서 같은 사용자 단위가 서로 다르게 바뀜 · 배송비 행 아님 · 충돌 단위가 name·quantity(+quantityStatus)·totalPrice 뿐(option 충돌이 있으면 아님) · 편집기 사본 식별 근거(origin·배송 그룹)가 현재와 맞음 · 현재 품목에 관측 provenance 가 있고 `revs[id] === provenance.appliedSeq > baseRev`(마지막 내용 변경이 그 가져오기) · 단위마다 `baseItem.extracted` ≠ `current.extracted` 이고 현재 값 = `current.extracted`. 하나라도 아니면 기존 품목 단위 `both-modified`. 한 요청에 다른 충돌이 섞이면 S2 후보도 모두 `both-modified`(혼합 기록 없음).
- **효과:** 충돌 안 한 편집기 단위는 바로 적용, 충돌 단위는 고를 때까지 현재 값. 기록 `opType:'patch'`, 항목 `{itemId, kind:'import-update', fields:{<필드>:{base(편집기 기준), current(장바구니에서 반영된 현재 값), incoming(편집기 값)}}, observed(현재 관측), currentRev}`. 새 저장 필드·키 없음.
- **해결:** 기존 `resolve` choices `{itemId:{field:'current'|'incoming'}}`·stale·gen/seenGen 그대로. `opType:'patch'` S2 는 기준선(extracted)을 바꾸지 않는다(§13-7 4). S2 해결과 S2 를 만든 편집기 저장은 저장 뒤 다시 읽어 완료 기록·표식·품목을 확인한 뒤에만 성공.
- **알려진 한계:** 편집기 S2 해결 뒤 restore-backup 은 `restore-base-missing`(백업 항목에 `current` 품목이 없음 — 가져오기 S2 와 같음). 재설계하지 않고 편집기 S2 화면에 안내.
- **남는 판별 한계:** 가져오기 전에 다른 편집기가 그 단위를 나중 장바구니 값과 똑같이 바꿔 두었다면 저장 상태로는 구별할 수 없어 S2(현재 값 = 장바구니 관측 값)로 기록된다. 값 손실 없음(두 값 모두 기록, 사용자 선택).

변경한 기존 시험 기대값(계획 B — 안전 단언 약화 없음):

| 시험 | 바꾼 이유 |
|---|---|
| release-fix-rebase REBASE-SAME-FIELD | 장바구니 값과의 같은 필드 충돌이 품목 단위가 아니라 S2 — 충돌 단위(총금액)·숨은 메타데이터 무변경 단언 유지, 충돌 안 한 규격 적용·기록의 세 값 보존을 단언 |
| release-fix-rebase-meta RBM-REPRO·RBM-CURRENT·RBM-ATOMIC-QUANTITY·RBM-STORAGE-FAIL | 같은 시나리오가 S2 를 만들므로 해결 요청을 필드 선택 형식으로, 백업 증거를 S2 필드에서 확인. 값·메타데이터·저장 실패 단언은 그대로 |
| release-fix-stale-realign SRA-REPRO·CURRENT·NO-AUTO·STORAGE-FAIL·DUPLICATE·REFRESH-FAIL (staleSetup 공용 + REFRESH-FAIL) | 기준선 재정렬은 품목 단위 충돌 대상 — 장바구니 상대 증명 근거(baseItem.extracted)를 빼서 both-modified 전제를 유지(S2 stale 은 PS2-STALE). 단언 그대로 |
| d3-phase1 D3P1-S2-RECORD-STRICT | opType 'patch' 기록의 import-update 를 정상으로(계획 B), 그 밖 opType 은 여전히 거부함을 추가 단언 |
| srv1-internal-error EXPECTED_UTILS_SHA256 | utils.js isRegularConflictRecord 한 줄 변경 반영(srv1 코드 무변경) |

### 6-5. S2-SI2 — 가져오기 S2 품목 단위 하나(사용자 승인 2026-12-05, S2-OPEN-DUP-1 수정)

- **결정:** 가져오기 S2 는 품목 단위로 관리한다(품목마다 열린 가져오기 S2 항목 하나). 같은 품목을 다시 관측한 가져오기·짝 지정은 기존 열린 기록의 그 품목 항목을 최신 관측으로 제자리 갱신한다(I2 제한 예외, **이전 incoming 관측은 대체됨**). 열린 S2 필드는 잠긴다(자동 적용·기준선 전진 없음). 최신이 아닌 해결 요청은 stale.
- **D1** 장바구니가 사용자 값으로 돌아와도 S2 자동 종료 없음. **D2** 배송비 미확인 관측은 열린 S2·기준선·관측 무변경. **D3** 새 팝업 결과 필드 없음(갱신만 한 가져오기는 별도 안내가 없을 수 있음), 편집기 S2 표시·Excel 차단 유지.
- **세대:** `genOf` 가 S2 항목의 `fields`·`observed` 를 포함한다(옛 seenGen stale). 편집기 저장 S2(opType 'patch')는 갱신 대상 아님.
- **수정 전 중복:** 더 늦은 관측(`currentRev`)을 가진 기록만 해결 가능, 다시 가져오면 그 품목 항목을 가진 기록 모두를 최신 관측으로 갱신, 다른 기록 해결로 기준선이 바뀐 기록은 옛 관측을 적용하지 않고 기준선 관측으로 다시 씀(stale). 불확실한 기록은 합치거나 지우지 않음.
- 시험 `tests/unit/release-fix-s2-dup.test.js`(14건).
