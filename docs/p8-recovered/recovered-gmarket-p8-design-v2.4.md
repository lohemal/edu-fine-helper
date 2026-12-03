# P-8 저장 단계 비병합 설계 v2.4 — 최종 종합 설계 라운드 (설계 문서, 코드 변경 없음, 구현 미승인)

작성 2026-11-24 · 기준 코드 `feat-p2-safety` HEAD `a793c2f`(읽기만) · 이전: v2.3 ← v2.2 ← v2.1 ← v2 · 검토: `codex-gm-p8v23-review.md`(CONDITIONAL, Medium 7·Low 4)
**우선순위: v2.4 > v2.3 > v2.2 > v2.1 > v2.** 바뀐 절은 전체를 다시 쓴다.
표기: **[코드]** HEAD 직접 확인 / **[추적]** 사본 저장소 계측 실행 / **미확인** / **추론**.
관련: 결정표 `gmarket-p8-decision-table-v3.md`, 사람 검토 목록 `p8v21/a7e-review-list-v2.md`, 출시 기준 `gmarket-release-criteria-v1.4.md`.

> **P-8 구현은 승인되지 않았다.** 계약·키·필드는 모두 제안이며 A2 등 별도 승인 대상이다.
> **[2026-11-25 추가 2] M4 §6-6~§6-12 확정**: 대기 원소 처리 경로(dispatcher 최상단 유지·ID/저장 key 결속·`type` 오류는 P4)와 Excel 새 predicate `unidentifiedPendingBlocker` 는 `gmarket-p8-cond3-m4-annex.md` §6-8·§6-9 를 따른다. 범주 (1) 미결: `M4-MULTI-RECOVERY`·`M4-NOID-RECOVERY`·`P4-INVALID-TERMINAL`(결정표 v3 블록 18-a·18-b·18-c). 조건 ②·③ 본문 우선순위 불변.
> **[2026-11-25 추가] M4 §6 확정**: 즉시 응답 7필드·W2 후 응답·원 요청 ID 부재(`request-source-id-unavailable`/`requestLocator`)·복수 후보 fail-closed 가 `gmarket-p8-cond3-m4-annex.md` §6 에 확정됐다(아래 "M4 §6 미결 2건" 문구는 이로써 대체됨). 복수 후보의 일반 복구는 결정표 v3 블록 18-a `M4-MULTI-RECOVERY`(미승인).
> **조건 ④ 최종 계약·조건 ③ 부속 M4(2026-11-25 사용자 승인, 문서 확정·구현 검증 전)**: A7e 테스트 영향 범위·입력 이관 절차는 `gmarket-p8-cond4-final-contract.md` 를 따른다. 합성 import 실패의 즉시 응답·응답 유실 회수는 `gmarket-p8-cond3-m4-annex.md` 를 따른다. M4 는 조건 ③ 본문을 보충만 하며, 충돌 시 조건 ③ 본문이 우선한다. M4 §6 미결 2건(응답 필드명·복수 후보 처리)은 별도 승인 대기다. A7g 는 결정표 v3 블록 3-g 에 등록됐다(기대값 변경 미승인).
> **조건 ③ 최종 계약(2026-11-25 사용자 승인, 문서 확정·구현 검증 전)**: A6 이전 형식 요청의 처리 순서(dispatcher → P0~P6), 정확 중복(hv2+SHA-256 만), `draft.done` 손상, 거절 실패(`rejectionId`, `sourceRequestDigest`), 비-import 재도착의 요청별 영속 blocker(`draft.unverifiableRequests`), 해제 경로 범위, Excel active blocker 판정은 `gmarket-p8-cond3-final-contract.md` 가 이 문서·v2.3 §3 보다 **우선**한다. 조건 ② 최종 계약은 그대로 유효하다.
> **조건 ② 최종 계약(2026-11-24 사용자 승인, 문서 확정·구현 검증 전)**: 격리 저장소(`importStatusQuarantine`) 형식·키·digest·상한·이동 순서·폐기·재구성·복구 요청·관련 Excel 판정은 `gmarket-p8-cond2-final-contract.md` 가 이 문서의 §2-2·§4-2·§4-3(U-2)보다 **우선**한다. 아래 해당 문구에 "대체됨" 표시가 있다.
> **전환 원칙(사용자, 2026-11-24)**: v2.4 이후에는 Medium 이 남았다는 이유만으로 문서를 다시 돌리지 않는다. 남는 항목은 §12 "미해결 항목 분류"의 세 범주로 처리한다.

---

## 0. 반영한 요구 (2026-11-24 사용자 승인)

| # | 요구(의미) | 절 |
|---|---|---|
| M1 | "적용 안 됨 확인"이 승인된 사용자 확인 행동에서 왔음을 증명하는 계약. 손상 데이터의 임의 ack 는 유효로 세지 않음 → recoveryNeeded·차단 | §1 |
| M2 | `importStatus` 허용 쇼핑몰 키 목록·개수 상한, 손상·미지 키는 정상 실패 기록과 분리·격리, prune 보호를 무한히 늘리지 않음, 허용 쇼핑몰의 미확인 실패 기록은 prune 으로 잃지 않음 | §2 |
| M3 | `normalizeItem` 과 독립된 digest 전용 projector, `excluded` 포함 전체 필드와 필드별 원값 검증 규칙 | §3 |
| M4 | UUID 생성·정규화 전에 원 id 의 존재·형식·중복 검사, 확인 불가 → fail-closed(순서 명시) | §3-1 |
| M5 | 배송 그룹·판매자 키 제외의 근거·범위("현재 Excel 출력 동일성"), 출력 영향 필드 변경 시 무효·제외 필드 변경 시 유지 테스트 | §3-3·§3-5 |
| M6 | `직접 추가` 50건 사람 검토 목록(실제 제품 저장 경로 vs 테스트 전용 import 경로 구분, (a)/(b)/(c) 처리안), 우선 검토 13건 같은 열 | §7, `a7e-review-list-v2.md` |
| M7 | 미지 쇼핑몰 실패의 원문 격리(상한)·사용자 명시 폐기·감사 기록·Excel 차단 해제 조건, 임의 삭제·무조건 해제 금지, A10 화면·A2 필드(제안) | §4 |
| Low | 반복 생성 80행 반복별 추적, 보수적 digest 재확인 비용, 미저장 편집 시 Excel 지연 정책. Q-H1·m1~m4 는 사용자 선택으로 유지 | §5·§6 |
| 전환 | 모든 미해결 항목을 (1) 구현 전 계약 확정 필수 (2) 구현 중 테스트로 검증 가능 (3) 출시 전 실측·운영 검증 필요 로 분류. 데이터 무결성에 영향을 주는 High·계약 공백은 (2)(3) 금지 | §12 |

---

## 1. M1 — 확인(ack) 출처 증명 계약 (v2.3 §1-3 대체)

### 1-1. 기록 형태 (A2 제안)

```text
import-ack 요청 op = { type:'import-ack', mall, statusRequestId, digestVersion:'ack-items:v3', itemsDigest }   // 편집기가 확인 시점에 계산해 담음
조정자 W2(한 번의 draft set):
  importStatus[mall].ack = { requestId:A, at, seq:S, digestVersion, itemsDigest:D }
  done[A] = { t, h, s:'applied', q:S, a:{ m:mall, r:statusRequestId, d:D, v:digestVersion } }   // 'a' 는 import-ack 전용 증거 필드(신규)
  importWarnings += { event:'ack', mall, requestId:statusRequestId, ackRequestId:A, at }
```

- 조정자는 확인 적용 시 **스스로 다시 계산한** digest 가 요청의 `itemsDigest` 와 같을 때만 기록한다(다르면 invalid `ack-digest-mismatch` — 사용자가 본 목록과 저장 목록이 다름). 따라서 `ack.itemsDigest` 는 "사용자가 본 내용 = 저장 내용"이 같았던 순간의 증거다.

### 1-2. 유효성 판정 (Excel 판정·편집기 표시 공통, 순수 함수 `ackValidity(draft, mall)`)

`importStatus[mall].ack` 가 **모두** 만족할 때만 "유효 확인":

| # | 조건 |
|---|---|
| K1 | `ack` 가 평범한 객체, 필드 `requestId`(비어 있지 않은 문자열)·`seq`(정수)·`digestVersion === 'ack-items:v3'`·`itemsDigest`(문자열) 정확히 |
| K2 | `done[ack.requestId]` 존재, `s === 'applied'`, `q === ack.seq`, `a` 가 평범한 객체이고 `a.m === mall`·`a.r === importStatus[mall].requestId`·`a.d === ack.itemsDigest`·`a.v === ack.digestVersion` |
| K3 | 실패 기록 `done[importStatus[mall].requestId]` 존재, 결과가 실패와 일치(S3: `s:'applied'` + `opResults`/결과에 `importStatus:'incomplete'` 기록이 없으면 `f` 필드로 판정 — 아래) |
| K4 | `ack.seq ≤ draft.seq` 이고 `ack.seq > importStatus[mall].seq`(실패 기록이 확인보다 먼저) |
| K5 | 현재 `ackDigest(draft, mall)`(§3) 계산 성공 + `=== ack.itemsDigest` |

- K3 보강: 실패 W2 에서 `done[F]` 에 `f:{ m:mall, k:'incomplete'|'unsupported' }` 를 함께 기록하고(A2), `importStatus[mall].seq = S_F` 를 기록한다. K3 = `done[F].f.m === mall && done[F].f.k === importStatus[mall].state && done[F].q === importStatus[mall].seq`.
- **"같은 W2 로 쓰였음"의 증명**: 저장소는 쓰기 시점을 따로 증명하지 못하므로, 같은 W2 에서만 동시에 생기는 값(`seq` 와 `done.q`, `a`·`f` 교차 필드)의 **일치**를 증거로 삼는다. 손상·부분 데이터에서 ack 객체만 남았거나 다른 요청의 done 을 가리키면 K2·K4 에서 걸린다.
- 결과: K1~K5 중 하나라도 거짓 → **확인 없음으로 취급하지 않고 "확인 기록 손상" recoveryNeeded** → Excel 차단, 사용자에게 §4-3 복구 절차 안내. (단 K5 만 거짓 = 확인 뒤 내용 변경 → 일반 "확인 무효, 다시 확인" 안내.)
- 반복 확인(v2.3 §2-7 Low 1): 같은 세대·같은 digest 면 no-op — `done[A2]` 는 기록되지만 `ack` 는 원래 A 를 유지(K2 는 A 로 판정).

### 1-3. 테스트

T-M1-1 정상 확인 → 유효 / T-M1-2 `done[A]` 삭제(손상 모의) → recoveryNeeded·차단 / T-M1-3 `done[A].a.r` 이 다른 세대 → 차단 / T-M1-4 `ack.seq` ≠ `done[A].q` → 차단 / T-M1-5 다른 요청(patch)의 done 을 가리키는 ack → 차단 / T-M1-6 ack 만 있고 실패 done 손상 → 차단 / T-M1-7 편집기 digest ≠ 조정자 digest(경합) → `ack-digest-mismatch` invalid, 상태 불변 / T-M1-8 1,001건 prune 뒤에도 A·F 보존(§2) → 유효 유지 / T-M1-9 반복 확인 no-op 뒤 K2 는 원 A 로 유효.

---

## 2. M2 — `importStatus` 키 경계와 prune 보호 범위 (v2.3 §1-2 대체)

### 2-1. 허용 키와 상한

| 규칙 | 내용 |
|---|---|
| 허용 키 | `IMPORT_STATUS_MALLS = ['G마켓', '11번가', '(unknown)']` — 앞 둘은 `popup/popup.js` `MALL_IMPORT_POLICY` 의 쇼핑몰과 같은 목록(공통 상수로 둠 — A2), `(unknown)` 은 §4 의 미지 쇼핑몰 실패 전용 |
| 개수 상한 | 허용 키 수(3). 즉 정상 상태에서 `importStatus` 는 최대 3 원소 |
| 원소 형식 | 평범한 객체 + `state ∈ {'incomplete','unsupported','incomplete-confirmed'}`(마지막은 기존 Q3 값) + `requestId` 문자열 + `seq` 정수 + `itemEffect === 0`(신규 실패만; 기존 `incomplete-confirmed` 는 Q3 규칙) |

### 2-2. 손상·미지 키의 분리·격리

| 상황 | 처리 |
|---|---|
| `importStatus` 가 평범한 객체가 아님 | 현행 D-2: 회차 전체 blocked(`corrupt-container`), 원값 보존 |
| 허용 밖 키(예: `'쿠팡'`, 임의 문자열) 또는 허용 키인데 원소 형식 위반 | 처리 회차 시작 시(쓰기 전) **한 번의 draft set** 으로 그 원소를 원값 그대로 `draft.importStatusQuarantine[<원래 키>] = { value:<원값>, at, seq }` 로 옮기고 `importStatus` 에서 뺀다. `importWarnings` 에 `quarantined` 이벤트. Excel 은 `importStatusQuarantine` 이 비어 있지 않은 동안 **차단**(recoveryNeeded, §4-3 복구 화면) |
| 격리 저장소 상한 | ~~`importStatusQuarantine` 최대 20 키. 넘치면 옮기지 않고 회차 blocked(`corrupt-container`) — 무제한 이동·삭제 금지~~ **대체됨** → `gmarket-p8-cond2-final-contract.md` 문구 4·6, §4(상한 20 유지, 20개 이동 선성공, 복구 요청은 차단 전 처리, UTF-16 사전순) |
| 같은 키가 이미 격리돼 있음 | ~~덮어쓰지 않고 `<키>#2`…(최대 20 안에서), 넘치면 blocked~~ **대체됨** → 최종 계약 문구 1(원소별 UUID 키, 충돌 fail-closed) |
| (이동 형식) | 위 행의 `draft.importStatusQuarantine[<원래 키>] = { value, at, seq }` 형식은 **대체됨** → 최종 계약 문구 2·보완 A(wrapper `schemaVersion/nextSeq/entries`, UUID 키 원소 exact-key) |

- 격리는 **삭제가 아니다**: 원값을 그대로 보존하고 사용자가 §4-3 으로 확인·폐기할 때까지 남는다.

### 2-3. prune 보호 범위

```text
retainedFailureOps(draft) = ∪ over mall in IMPORT_STATUS_MALLS where isValidStatus(importStatus[mall]):
                              { importStatus[mall].requestId, importStatus[mall].ack?.requestId(K1 형식일 때만) }
```

- 보호 대상은 **허용 키 × 최대 2 = 최대 6건**. 격리된 원소·형식 위반 원소는 보호 집합을 늘리지 않는다(Codex M2).
- 허용 쇼핑몰의 **형식이 정상인 미확인 실패**는 항상 보호된다 → prune 으로 잃지 않는다(요구 M2 후단).
- 형식 위반 원소는 격리되므로 그 `done` 은 보호되지 않을 수 있다 — 이 경우 Excel 은 격리 상태로 계속 차단되고, 사용자 복구(§4-3) 전까지 풀리지 않는다(안전 방향).

### 2-4. 테스트

T-M2-1 허용 키 3개 실패 + 확인 → 보호 6, 1,001건 prune 후 모두 보존 / T-M2-2 임의 키 1,000개(평범한 객체) → 첫 회차에 20개까지 격리 후 넘쳐서 blocked, prune 보호 0 증가 / T-M2-3 허용 키지만 `itemEffect` 누락 → 격리·차단 / T-M2-4 격리 원값 바이트 보존 / T-M2-5 정상 실패 + 손상 키 공존 → 정상 실패는 보호·표시, 손상은 격리·차단.

---

## 3. M3·M4·M5 — digest 전용 projector (v2.3 §2-1~2-3 대체)

### 3-1. 처리 순서 (M4)

`ackDigest(draft, mall)` 은 **원값(raw) 저장소 객체만** 읽는다. `normalizeItem`·`migrate` 를 호출하지 않는다(둘 다 id 를 만들어 넣을 수 있음 — `utils.js:56` `item.id || crypto.randomUUID()`, `coordinator.js:64-69` `legacy-${index}`·`-dup` [코드]).

1. `draft.items` 가 배열인지 확인 — 아니면 실패(F-1).
2. **모든** 원소(쇼핑몰 무관)에 대해: 평범한 객체인지(F-2), raw `id` 가 존재하고 `typeof === 'string'`, 길이 1~256, 짝 없는 서로게이트 없음(F-3).
3. **전체 목록에서** raw id 중복 검사 — 하나라도 중복이면 실패(F-4). (쇼핑몰 범위만 보면 다른 쇼핑몰과의 중복으로 편집기 동작이 엇갈리는 경우를 놓침.)
4. 범위 = raw `source` 가 문자열이고 `=== mall` 인 원소.
5. 범위 원소마다 §3-2 projector — 필드 검증 실패 시 실패(F-5).
6. `revs` 가 평범한 객체가 아니면 실패(F-6), `revs[id]` 가 있는데 정수가 아니면 실패(F-7).
7. id 오름차순(UTF-16 코드 단위) 정렬 → `canonDigest('ack-items:v3', {mall, items})`. canon 거부 → 실패(F-8).

실패(F-1~F-8) = **digest 계산 불가 → Excel 차단(recoveryNeeded "목록 데이터 확인 필요")**. 확인 요청도 거절된다(편집기가 digest 를 만들 수 없으므로). 이 순서는 UUID 생성·정규화 **이전**이며, 편집기·조정자 모두 같은 순수 함수(`HelperUtils.ackDigest`)를 쓴다.

### 3-2. projector (필드별 원값 검증)

| 필드 | 허용 원값 | 넣는 값 | 위반 시 |
|---|---|---|---|
| `id` | §3-1 규칙 | 원 문자열 | 실패 |
| `name` | 문자열·undefined·null | 원 문자열 또는 null(정리·`cleanName` 없이) | 실패 |
| `option` | 문자열·undefined·null | 원값 또는 null(undefined 와 null 은 같게 — `normalizeSpec` 이 둘 다 `EA` 로 봄, `utils.js:37-41`) | 실패 |
| `quantity` | 유한 숫자·숫자 문자열·undefined·null | `Number(raw)`(유한이어야), undefined/null → null | 비유한·기타 형식 실패 |
| `quantityStatus` | 문자열·undefined | 원값 또는 null | 실패 |
| `totalPrice` | `quantity` 와 같음 | 같음 | 실패 |
| `source` | 문자열 | 원값 | (범위 판정에서 이미 확인) |
| `url` | 문자열·undefined·null | 원값 또는 null | 실패 |
| `selected` | boolean·undefined | 원값 또는 null | 실패 |
| `optionText` | 문자열·undefined | 원값 또는 null | 실패 |
| **`excluded`** | undefined·null·평범한 객체 `{reason: 문자열, since: 정수, requestId: 문자열}`(정확한 키) | canon 객체 또는 null | 형식 위반 실패 |
| `shipping` | undefined·평범한 객체 | `{status: 원값(문자열·undefined), confirmedByUser: 원값(boolean·undefined)}` | 객체 아님·타입 위반 실패 |
| `origin` | undefined·평범한 객체 | canon 원값 전체 | canon 거부 실패 |
| `rev` | `revs[id]` 정수·없음 | 정수 또는 null | §3-1 F-7 |

- **`excluded` 는 원값에서 직접 읽는다** — 현재 `normalizeItem` 반환 객체에는 `excluded` 가 없다(`utils.js:44-71` — 반환 필드 id·selected·name·option·quantity·totalPrice·unitPrice·source·url·optionText·quantityStatus·sellerKey·shipping·origin·extracted [코드]). v2.3 의 `project(normalizeItem(item))` 은 철회(Codex M3).
- **연쇄 영향(구현 계약)**: Excel 출력의 제외 필터(e2)도 같은 이유로 `normalizeItem` 결과가 아니라 **원 품목의 `excluded`** 를 기준으로 해야 한다. 대안으로 `normalizeItem` 이 `excluded` 를 보존하도록 바꿀 수 있으나(A2 선택지 X-N), 그 경우 `comparable`·`userComparable`(병합 비교, `utils.js:151-166`)의 의미가 바뀌므로 별도 영향 분석이 필요 — **권고: normalizeItem 불변 + 원값 기준 필터**.
- 유니코드 정규화 없음(NFC/NFD 차이 = 다른 값), 숫자는 `Number()` 결과(1·1.0·"1" 은 같게 — Excel 의미가 같음).

### 3-3. 제외 필드와 범위 정의 (M5)

**digest 의 범위 = "현재 Excel 출력의 동일성 + 그 출력에 들어갈 행의 선택(제외·배송 상태)과 식별"**. 미래의 대응·배송 귀속에만 영향을 주는 필드는 범위 밖이다.

| 제외 필드 | 이유 | 바뀌어도 확인이 유지되는 것이 의도인가 |
|---|---|---|
| `unitPrice` | `normalizeItem` 이 `totalPrice/quantity` 로 다시 계산하는 파생값(원값은 무시됨) | 예 |
| `provenance`·`extracted` | 관측 메타데이터, unchanged 가져오기만으로 바뀜 | 예 |
| `sellerKey`, `shipping.sellerKey`·`shipping.evidence`·`shipping.group` | 배송 그룹 귀속·표시 근거. 현재 Excel 5열(`exportRows`, `utils.js:117-123`)을 바꾸지 않음. 그룹 변화가 실제 배송비 행 금액·상태를 바꾸면 `totalPrice`·`shipping.status` 로 감지 | **예**(사용자 결정 아님 — 범위 정의에서 따라옴. 결정표 블록 1 하위 (vi) 로 확인받음) |

### 3-4. 보수적 digest 의 재확인 비용 (Low 2)

내용 digest 는 Excel 출력이 같아도 바뀌는 경우가 있다: rev 만 오른 경우(같은 값 재저장), NFC/NFD 차이, `selected`·`origin`·`optionText` 변화(현재 Excel 에 안 나오지만 포함), 숫자 표기가 다른데 반올림 결과가 같은 경우. 이때 사용자는 같은 실패를 **다시 확인**해야 한다(버튼 1회). 오탐 비용은 사용성뿐이며 데이터 안전은 해치지 않는다. 빈도는 실측 전 미확인 → 출시 관찰 항목.

### 3-5. 테스트 (M5 포함)

| ID | 내용 |
|---|---|
| T-D1 | **포함 필드 전수**: §3-2 표의 각 필드를 하나씩 바꾸면 확인 무효(Excel 차단). `excluded` 를 rev 변화 없이 추가/제거(내림 모의) → 무효 |
| T-D2 | **제외 필드 전수**: `unitPrice`·`provenance`·`extracted`·`sellerKey`·`shipping.sellerKey/evidence/group` 만 바꾸면 확인 유지 — 의도된 범위임을 단언 |
| T-D3 | **출력 건전성 property**: 무작위 원값 변이 생성기 → `exportRows`(원값 `excluded` 필터 적용 후) 출력이 달라지면 반드시 digest 도 달라짐(역은 요구하지 않음) |
| T-D4 | raw id 없음·빈 문자열·숫자·중복(같은 쇼핑몰/다른 쇼핑몰)·lone surrogate → 계산 불가·차단, 호출을 반복해도 결과가 같음(UUID 비결정성 없음) |
| T-D5 | `revs[id]` 가 문자열 → 차단 |
| T-D6 | 같은 내용·다른 키 순서 → 같은 digest |
| T-D7 | `ack-items:v2`(v2.3) 확인 → 알 수 없는 버전 → 무효(재확인) |

---

## 4. M7 — 미지 쇼핑몰 실패와 손상 기록의 복구 경로 (L1 포함)

### 4-1. 대상

| 대상 | 생기는 곳 |
|---|---|
| U-1 `importStatus['(unknown)']` | `op.mall` 이 허용 쇼핑몰이 아닌 가져오기(v2.3 §3-1) |
| U-2 `importStatusQuarantine[*]` | §2-2 격리 |
| U-3 허용 쇼핑몰 실패인데 K3(실패 done) 불일치·누락 | 이전 데이터·손상 |
| U-4 ack 손상(K1·K2·K4 위반) | 손상 |

### 4-2. 원문 격리(상한)

- U-1 의 원 요청은 기존 격리 기록 `draftOpRejected:*`(전체 예산 200 — `utils.js:531` `QUARANTINE_BUDGET` [코드])에 보존. 예산 초과 시 기존 규칙대로 요약만 남기고 `importStatus['(unknown)'].request` 에 요약(쇼핑몰 문자열 앞 40자·요청 시각·품목 수·형식)을 둔다.
- U-2 는 원값이 `importStatusQuarantine` 안에 있다(상한 20).

### 4-3. 사용자 명시 처리와 차단 해제 조건

| 대상 | 사용자 행동 | 조정자 요청 | 적용 조건(모두) | 효과(한 번의 W2) |
|---|---|---|---|---|
| U-1 | "이 요청 폐기"(원문 요약 확인 후) | `{type:'import-discard', mall:'(unknown)', statusRequestId}` | 현재 `importStatus['(unknown)'].requestId === statusRequestId`, `itemEffect === 0`, K3 성립(실패 done 존재·일치), 원문 또는 요약 존재 | `importStatus['(unknown)']` 삭제, `importWarnings` `discarded`(원 requestId·폐기 requestId), `done[폐기]` 에 `x:{m:'(unknown)', r}` |
| U-2 | "격리된 기록 폐기"(원값 표시 후) | ~~`{type:'import-quarantine-discard', key}`~~ **대체됨** → 최종 계약 문구 3 `{entryId, recordDigest}` | ~~`importStatusQuarantine[key]` 존재~~ **대체됨** → 현재 원소와 두 값 정확 일치(불일치 stale invalid·효과 0) | 그 원소 삭제, `importWarnings` `quarantine-discarded`, `done` — 미격리 원소 직접 폐기·재구성은 최종 계약 문구 4·7 |
| U-3 | "실패 기록 다시 만들기" | `{type:'import-recover', mall, statusRequestId}` | 현재 `importStatus[mall].requestId === statusRequestId`, 허용 쇼핑몰 | 같은 실패를 **새 세대로 재기록**: `importStatus[mall] = {…원 state·code, requestId:복구 id, seq, itemEffect:0, recoveredFrom:원 requestId}`, `done[복구 id].f` 기록, 이력 `recovered`. 이후 일반 확인(§1)이 가능해짐 — **차단은 이 단계에서 풀리지 않음** |
| U-4 | "확인 다시 하기" | 일반 `import-ack` | §1 조건 | 손상 ack 를 새 ack 로 교체(이력 `ack-replaced`) |

- **해제 조건 요약**: Excel 차단이 풀리는 경로는 ① 같은 쇼핑몰 완전 판독 성공 ② 유효 확인(§1, 허용 쇼핑몰만) ③ U-1 폐기 ④ U-2 폐기 — 넷뿐이다. 각각 사용자 행동 또는 실제 장바구니 성공이 필요하고, 감사 이력이 남는다.
- **금지**: 실패 상태를 지우는 일반 "초기화" 버튼, 조건 없는 해제, 편집기에서의 직접 삭제, 오래됐다는 이유의 자동 삭제.
- 폐기된 원문(`draftOpRejected:*`)은 지우지 않는다(기존 격리 보존 규칙).

### 4-4. 테스트

T-M7-1 미지 쇼핑몰 요청 → U-1, 차단 / T-M7-2 폐기 → 해제·이력·원문 보존 / T-M7-3 다른 세대 폐기 → invalid / T-M7-4 U-2 격리 폐기 → 해제(다른 차단 없을 때) / T-M7-5 U-3 재기록 후 확인 → 해제, 재기록만으로는 해제 안 됨 / T-M7-6 폐기 W2 실패 → 상태 불변 / T-M7-7 허용 쇼핑몰 실패에 `import-discard` → invalid(허용 쇼핑몰은 폐기 불가 — 재가져오기 또는 확인).

---

## 5. 반복 생성 테스트의 반복별 추적 (Low 1)

- 방법(실행함): 사본 저장소에서 반복 생성 80개 이름을 **이름 하나씩**(`--test-name-pattern=^<이름>$`) 실행해 반복별 저장소 추적을 따로 얻었다. 결과는 `a7e-review-list-v2.md` §4(반복별 G마켓·이전 형식 요청 수). 이로써 v2.3 목록의 "같은 정의 위치 → 같은 추적 복제" 한계를 이름 단위로 해소했다.
- 이관 시 요구: 각 반복 이름마다 이관 전후 단언 결과 + 결함 주입 결과를 PR 에 첨부(이름 단위 대조표).

## 6. 미저장 편집이 있을 때의 Excel 정책 (Low 3, v2.3 §2-6 보강)

- 정책(제안): 편집기에 미저장 편집이 있으면 Excel 버튼을 누를 때 **먼저 저장(`sync.flush`)을 기다린 뒤**, 저장 완료가 확인되면 저장소 스냅샷 하나로 판정·출력한다. 저장이 실패·충돌하면 Excel 을 만들지 않고 이유를 표시한다("저장되지 않은 변경이 있어 Excel 을 만들지 않았습니다"). 자동 대기 상한 5초(제안) — 넘으면 중단 안내.
- 이유: 판정과 출력이 같은 저장 상태를 보게 하고(H1-R3), 사용자가 화면에서 본 값과 파일이 다르지 않게 한다.

## 7. A7e·직접 추가 50건 (M6)

- 실제 제품의 "직접 추가"는 **편집기 저장 경로**다: `editor/editor.js:410` `addBtn` → `normalizeItem`(`source` 기본값 `'직접 추가'`, `utils.js:60` [코드]) → `saveNow()` → `sync.flush()`(patch 요청). 팝업 가져오기(import) 생산자가 아니다.
- 테스트의 `{type:'import', mall:'직접 추가', …}`(예: `idempotency.test.js:38`, `p2-2de-design.test.js:417,627,894` [코드])는 **테스트 전용 운반 요청**으로, 대부분 요청 큐·완료 기록·해시·격리·응답 유실을 검증한다(쇼핑몰 의미 아님).
- 처리안: (a) 알려진 쇼핑몰의 완전한 신규 계약 fixture 로 이관 + 의미 보존 확인 / (b) patch 또는 범용 요청으로 재작성 / (c) 이전 형식 입력 유지(형식 판별 전 경로만 보거나 A6 호환 검증) — 이름별 배정은 `a7e-review-list-v2.md`. 요약: 아래 "M6 요약".
- 기대값 변경(A7a~d·A7f)과 입력 이관(A7e)은 계속 분리한다. 기존 호환 테스트(keep 4)는 유지.

**M6 요약**(`p8v21/a7e-review-list-v2.md`): 직접 추가 50건 = **(a) 7**(멱등·재시작·만료·재시도 — 가져오기 요청 의미 유지, 11번가 완전 신규 계약으로) · **(b) 29**(해시·정규형·변형 격리·응답 유실·요청 키 경합·저장 실패 — patch/범용 요청으로) · **(c) 9**(완료 기록 선기록 후 재전송 5·손상 컨테이너 4 — 형식 판별 전 경로라 이전 형식 입력 유지, 기대 불변 예상) · **제외 5**(반복별 추적상 직접 추가 import 를 넣지 않는 반복 — `ORPHAN-CREATOR-STATE-MATRIX` 6반복 중 5). 우선 검토 13건 = **(a) 4**(G마켓 팝업 저장 단언 3·드라이버 우회 1 — 계약 추출기 입력으로) · **(d) 변경 불필요 3**(요청 동치만 비교하는 `buildImportOp` G마켓 반복) · **제외 6**(같은 템플릿의 11번가·partial 반복 — 반복별 추적상 G마켓·이전 형식 요청 없음). 반복 생성 80건은 이름별 재실행으로 16건이 A7e 대상이 아님을 확인 → **A7e 영향 256 → 240**(v2.3 목록의 정의 단위 복제 오류 정정). 도출: 처리안은 이름·본문 검토(추론), 영향 여부는 반복별 동적 추적(사본 저장소).

## 8. 선행조건 체크리스트 (v2.3 §7 갱신)

| # | 항목 | 상태 |
|---|---|---|
| A1 | 설계 승인(v2.4) | 미결 — 결정표 v3 블록 1 |
| A2 | 추가 쓰기 범위 | 승인 대기 — v2.4 추가: `done.a`·`done.f`·`done.q`·`done.x`, `importStatus[*].seq`·`recoveredFrom`, `importStatusQuarantine`(상한 20), `IMPORT_STATUS_MALLS`, op `import-discard`·`import-quarantine-discard`·`import-recover`, `ack.digestVersion`·`ack.seq`, `ack-items:v3` |
| A5 | G0 | 승인·수행 대기 |
| A6 | 이전 형식 fail-closed | 승인 대기 |
| A7 | 기대값(a~d·f) / 입력 이관(e) | 승인 대기 — A7e 는 `a7e-review-list-v2.md` 사람 검토 후 |
| A8 | E1·E2 원문 보존 | 승인 대기 |
| A10 | UI | 승인 대기 — v2.4 추가: 확인 기록 손상·격리 기록·미지 요청 폐기·실패 기록 다시 만들기 화면, 미저장 편집 시 Excel 안내 |
| A3·A4·A9·A11 | — | 결정됨 / 작성됨 |

## 9. 잔여 위험 (v2.3 §8 에 추가)

| # | 위험 |
|---|---|
| R28 | `import-recover` 가 실패 기록을 재기록하므로 원 실패 요청의 완료 기록이 사라진 경우 감사 이력은 `recoveredFrom` 과 이력 이벤트에만 남음 |
| R29 | 격리 상한(20)·보호 상한(6)을 넘는 손상 데이터는 회차 blocked — 복구에 개발자 도움이 필요할 수 있음 |
| R30 | 편집기·조정자 digest 불일치(`ack-digest-mismatch`)가 잦으면 확인이 어려움 — 편집기는 저장 완료 후 digest 계산 |

---

## 12. 미해결 항목 분류 (전환 원칙 — 이 문서 이후 반복 개정하지 않음)

범주: **(1) 구현 전 계약 확정 필수** / **(2) 구현 중 테스트로 검증 가능** / **(3) 출시 전 실측·운영 검증 필요**. 데이터 무결성에 영향을 주는 High·계약 공백은 (1) 에만 둔다.

### 12-1. (1) 구현 전 계약 확정 필수 — 18건

| # | 항목 | 이유(한 줄) |
|---|---|---|
| 1-1 | P-8 설계 v2.4 최종 승인(결정표 블록 1) | 모든 구현 단위의 계약 원천 |
| 1-2 | A2 추가 쓰기 범위(v2.1~v2.4 누적: `excluded`·실패 상태·`ack`·`done.a/f/q/x`·`importStatusQuarantine`·`identityResolved`·op 4종 등) | 저장 형식 — 데이터 무결성 직결 |
| 1-3 | A6 이전 형식 fail-closed(INV-A6) | 승인 안 되면 교체+dedup 우회(데이터 병합) 재발 — 무결성 |
| 1-4 | M1 ack 출처 증명 필드·판정(K1~K5) | 손상 ack 가 Excel 을 열 수 있으면 무결성 공백 |
| 1-5 | M2 `IMPORT_STATUS_MALLS`·격리 상한 20·보호 상한 6 | 실패 기록 소실·무제한 보호를 막는 저장 계약 |
| 1-6 | M3·M4 digest 전용 projector·raw id 선검증 순서 + Excel 제외 필터를 원값 `excluded` 기준으로(또는 X-N `normalizeItem` 변경) | 제외 행이 Excel·확인에서 사라지는 공백 — 무결성 |
| 1-7 | M5 digest 범위("현재 Excel 출력 동일성") 확인(결정표 블록 1 (vi)) | 확인 무효화 기준 자체 |
| 1-8 | Q-H1 행 순서만 변경 시 확인 유지/무효 | digest 정의(정렬 여부)를 바꿈 |
| 1-9 | M7 복구 요청 계약(`import-discard`·`import-quarantine-discard`·`import-recover`)과 해제 조건 4경로 | Excel 차단 해제 규칙 — 무결성 |
| 1-10 | D-4 G마켓 계약 강제 위치 = 조정자 분기 | A6 와 같은 우회 차단 계약 |
| 1-11 | Q-OWN-1 d3-6(patch 필드 rebase) U-P8 포함 | 빠지면 오래된 편집기 저장이 새 가격을 되돌림(NEW-H3) — 무결성 |
| 1-12 | A7 기대값 변경 승인(A7a·A7b·A7c·A7d·A7f) | 테스트가 고정할 동작 계약 |
| 1-13 | A7e 이관 원칙·`a7e-review-list-v2.md` 처리안(a)(b)(c)(d) 승인 | 무엇을 바꾸고 무엇을 남길지의 합의 |
| 1-14 | A8 E1·E2 원문 보존 단언 | S1 원문 손실 감지 계약 |
| 1-15 | A10 UI 문구·동작(손상·격리·폐기·재기록·확인 무효·미저장 편집 시 Excel 대기 5초 정책 포함) | 사용자 행동이 저장 상태를 바꾸는 화면 |
| 1-16 | m1~m4 stale 완화 방식 선택 | m2 는 해결 요청 결속 계약을 바꿈 |
| 1-17 | D-1 `order-unstable` 해결 뒤 재발 정책 | (b) 선택 시 새 저장 필드 |
| 1-18 | (G마켓 연결 단위 착수 전) P-1 가격 의미·P-2 수량 2+·P-3 Excel 옵션 열 | 저장 금액·행의 의미 — 무결성. U-P8 에는 해당 없음(G마켓 차단) |

### 12-2. (2) 구현 중 테스트로 검증 가능 — 14건

| # | 항목 | 이유(한 줄) |
|---|---|---|
| 2-1 | W1 property·결함 주입(P1~P6, T-F1~F19) | 계약은 확정됨, 구현 증거만 필요 |
| 2-2 | H1-R1 보호 경계 T-R1-1~9, M2 T-M2-1~5 | 같음 |
| 2-3 | M1 T-M1-1~9 | 같음 |
| 2-4 | digest T-D1~D7(포함 필드 전수 무효·제외 필드 유지·출력 건전성 property) | 같음 |
| 2-5 | H1-R3 스냅샷 결속 T-R3-1~3, 미저장 편집 대기 | 같음 |
| 2-6 | A6 우회 불가 4종(구조·property·결함 주입·v1.1.2 seed 종단) | 같음 |
| 2-7 | M7 T-M7-1~7 | 같음 |
| 2-8 | v1 보류 review T-V1-1~8, stale T-ST1·2, legacy T-L1~L9, 11번가 T-E11 | 같음 |
| 2-9 | A7e 이관 테스트별 의미 보존 대조(이관 전후 결함 주입, 반복 생성 이름별) | 이관 시점에만 확인 가능 |
| 2-10 | keep-as-legacy-compat 4건으로 호환 검증이 충분한지(Codex §4) | 구현 후 이전 형식 경로 커버리지로 확인 |
| 2-11 | 79건 기준선의 이름별 전환(실패표 v2.3) | 구현 단위별 실행으로 확인 |
| 2-12 | `chrome.storage.local.set` 원자성 가정 S-1·S-2 의 방어(부분 반영 주입) | 설계가 가정 위반에도 안전하도록 되어 있음 — 테스트로 방어 확인(실제 브라우저 동작은 3-6) |
| 2-13 | M12 `legacy:unknown` 대형 묶음 경고 UI | 화면 테스트 |
| 2-14 | `P2DE-B3R-N1-CONTROL-MIXED-BOTH-NO-TIME` A7d 확장 여부(검토 1) | 구현 시 단언을 읽고 판정 — 기대 변경이면 1-12 로 승인받음 |

### 12-3. (3) 출시 전 실측·운영 검증 필요 — 15건

| # | 항목 | 이유(한 줄) |
|---|---|---|
| 3-1 | A5/G0 실제 조사(11번가 `basket_sequence` 결측률 포함) | 실제 DOM 만 답할 수 있음 |
| 3-2 | D-2 11번가 결측 시 S1 유지 여부 | 3-1 결과 필요(기본값 S1 은 안전) |
| 3-3 | D-3 출시 경로 A/B | 출시 결정 |
| 3-4 | OB-1~6 관찰 분모(5명·30회)의 위험 수용 | 운영 결정 |
| 3-5 | RB-2 통지 채널·RB-9 담당·연락 목록 보관 기간 | 운영 사실 |
| 3-6 | RB-8 원격 차단 부재 수용 | 운영 결정 |
| 3-7 | DR-1 백업 정책 | 운영 결정·사실 |
| 3-8 | v1.1.2↔신버전 브라우저 왕복(`importStatus`·`ack`·`excluded` 보존·무효화) | 실제 브라우저 |
| 3-9 | 실제 Chrome·Edge 에서 저장 원자성·SW 재시작 | 실제 브라우저 |
| 3-10 | 보수적 digest 재확인 빈도·편집기/조정자 digest 불일치(`ack-digest-mismatch`) 빈도 | 실사용 |
| 3-11 | `identityResolvedOver`·`order-unstable` 재발·stale 교착 빈도 | 실사용 |
| 3-12 | v1.1.2 계열 합친 기준선·manifest 버전(1.1.1 vs v1.1.2 태그) | 출시 엔지니어링 |
| 3-13 | 미출시 빌드(요청 대기열) 배포 이력 | 운영 사실 — 있으면 업그레이드 시 실패 상태 안내 |
| 3-14 | 실제 G마켓 지표 M-1~M-8(정숙 구간·S3 분포·성능·aria-hidden·비열거 숨김) | G마켓 연결 단위 |
| 3-15 | buybox 2단계 조사·§13 완화 | 확대 지원 단위 |

### 12-4. 분류 원칙 확인

- 데이터 무결성에 영향을 주는 계약 공백(A2·A6·M1·M2·M3·M4·M7·D-4·Q-OWN-1·P-1~P-3)은 모두 (1).
- (2) 는 계약이 이미 정해진 항목의 구현 증거, (3) 은 계약 밖 사실·운영 결정만.
- 이 분류 뒤에는 문서 개정 대신: (1) 은 사용자 결정·승인, (2) 는 구현 PR 의 테스트, (3) 은 출시 게이트에서 처리한다.

