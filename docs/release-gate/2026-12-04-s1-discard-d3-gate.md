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
