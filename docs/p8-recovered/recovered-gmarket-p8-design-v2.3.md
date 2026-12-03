# P-8 저장 단계 비병합 설계 v2.3 — Codex v2.2 재검증(H1-R1~R3·H2/A6·M7~M12·Low) 반영 (설계 문서, 코드 변경 없음, 구현 미승인)

작성 2026-11-24 · 기준 코드 `feat-p2-safety` HEAD `a793c2f`(읽기만) · 이전: v2.2(`gmarket-p8-design-v2.2.md`) ← v2.1 ← v2 · 검토: `codex-gm-p8v22-review.md`(CONDITIONAL)
**우선순위: v2.3 > v2.2 > v2.1 > v2.** v2.3 은 바뀐 절만 전체를 다시 쓴다. 여기 없는 절은 v2.2 그대로 유효하다.
표기: **[코드]** HEAD 직접 확인 / **[실행]** 테스트 실행 산출물 / **[추적]** 사본 저장소 계측 실행(§6) / **미확인** / **추론**.
관련: 결정표 `gmarket-p8-decision-table-v2.md`, 실패표 `p8v21\failure-table-v2.3.md`, A7e 목록 `p8v21\a7e-migration-list.md`, 출시 기준 `gmarket-release-criteria-v1.3.md`.

> **P-8 구현은 승인되지 않았다.** 이 문서의 계약·키·필드는 모두 제안이며 A2 등 별도 승인 대상이다.

---

## 0. 결정 기록 갱신 (2026-11-24 사용자 승인 요구사항)

| # | 요구(의미 그대로) | 반영 |
|---|---|---|
| 1 | **H1-R1** 미확인 실패에 연결된 `done` 기록(현재 `importStatus[*].requestId`, 관련 시 `ack.requestId`)은 1,000건 정리에서 지우지 않는다. 1,000/1,001 경계·확인 전후·중복·재시작·부분 쓰기 테스트. Excel 차단 상태와 사용자 표시 사유가 분리·고아가 되지 않음을 정의. 확인된 실패 기록의 보존·정리 정책 | §1 |
| 2 | **H1-R2** `[id, rev]` 만의 digest 를 **내용 기반 digest** 로 교체(주 설계). 포함 필드·제외 이유, 필드 순서·누락·중복·정규화(유니코드·숫자 형식)·구버전 데이터·재업그레이드 처리, 계산 불가·신뢰 불가 → fail-closed, 내용 변경 시 확인이 살아남지 않는 반례(내림-편집-재업그레이드로 rev 불변 포함). **H1-R3** 확인 digest 검사와 실제 `exportRows` 입력을 같은 draft 스냅샷에 결속 | §2 |
| 3 | **A6 fail-closed**: 11번가 이전 형식 요청을 교체+dedup 로 통과시키자는 권고 **철회**. 지원하지 않는 이전 형식 요청(두 쇼핑몰 모두)은 영속 실패 또는 S3, 재가져오기 요구. 대기 요청 스캔·격리·중복·재시작·팝업 닫힘. 이전 형식 요청이 P-8 검증 경로를 우회할 수 없다는 불변식(강제 위치·검증 방법) | §3 |
| 4 | **A7e 테스트 이름 단위 목록**(파일·이름·현재 결과·입력/도우미 변경·단언 의미 유지 여부·keep/migrate/keep-as-legacy-compat). 호출 수와 테스트 수를 섞지 않음. 기대값 변경(A7a~d) 과 입력 이관(A7e) 분리. 호환 검증 테스트 유지. Low 1~3. 표현 정정(결정표 1·A6·A7e). m1~m4 미결 유지. D-4 를 A6 fail-closed 와 일치 | §4~§7, 결정표 v2, A7e 목록 |

v2.2 의 결정 상태(9-1~9-10 결정됨, D-3 미결 등)는 그대로다.

---

## 1. H1-R1 — 실패 기록 보존과 차단·사유의 결속 (v2.2 §1-3·§1-6 대체 부분)

### 1-1. 현 코드 사실 [코드]

- `MAX_DONE = 1000`(`shared/coordinator.js:498`). `prune`(`:798-821`)은 `done` 이 1,000 을 넘으면 생성 시각 `t` 오름차순으로 지우되 `protectedOps` 만 보호한다(`:805`).
- `protectedOpsOf(context)`(`:621`) = 대기 요청 id(`context.pendingIds`) + 삭제에 실패해 남은 `draftOp:*` 키(`lingering`). **`importStatus` 가 가리키는 요청은 보호되지 않는다.**
- 따라서 v2.2 §1-3 의 확인 조건 ④("원 요청 done 존재")는 실패 뒤 다른 요청 1,000건 이상이 완료되면 영구히 거짓이 되어 확인 불가 → Excel 영구 차단(Codex M7).

### 1-2. 보호 규칙(제안 — A2)

`prune` 의 보호 집합 = 기존 `protectedOps` ∪ **`retainedFailureOps(draft)`**:

```text
retainedFailureOps(draft) = { s.requestId, s.ack?.requestId  for s in Object.values(draft.importStatus ?? {}) if isPlainObject(s) }
```

- `importStatus` 가 손상(평범한 객체 아님)이면 회차가 이미 blocked(D-2)라 `prune` 이 실행되지 않는다(현행 구조, `coordinator.js:1134-1139` [코드]).
- 보호 때문에 1,000 을 넘으면 넘긴 채 보존(삭제 강제 없음). 보호 대상은 쇼핑몰당 최대 2(실패 요청·확인 요청) → 상한 초과는 최대 쇼핑몰 수 × 2(추론: 2~4건).
- `doneWatermark` 는 실제로 지운 항목으로만 올라간다(현행). 보호된 오래된 항목은 워터마크 계산에서 빠지므로 I3(워터마크 이하 요청은 적용 증명 불가) 의미가 바뀌지 않는다.

### 1-3. 확인 조건 정정

v2.2 §1-3 확인 조건 ④ 를 다음으로 바꾼다: "**`importStatus[mall]` 자체가 실패 증거**다(`state`·`requestId`·`itemEffect:0`·`request` 요약이 같은 W2 로 `done` 과 함께 쓰였음). `done[requestId]` 는 보호 규칙으로 보존되며, 있으면 결과가 실패와 일치해야 하고(불일치 = 손상 → 차단), **없으면(이전 데이터·보호 도입 전 퇴출) 손상으로 보고 차단 + 복구 안내**(확인 불가가 아니라 recoveryNeeded)". 즉 확인 가능 여부가 `done` 퇴출에 좌우되지 않도록 보호하고, 그래도 없으면 조용히 허용하지 않는다.

### 1-4. 차단 상태와 사유의 결속(분리·고아 금지 불변식)

| 불변식 | 내용 |
|---|---|
| B1 단일 원천 | Excel 차단 여부와 사용자에게 보이는 실패 사유는 **같은 객체 `draft.importStatus[mall]`** 에서만 읽는다(`state`·`code`/`reason`·`request` 요약·`at`). `importWarnings`·`done` 은 이력·증거일 뿐 차단 원천이 아니다 |
| B2 같은 쓰기 | 실패 상태의 생성·덮어쓰기·해제·확인은 각각 **한 번의 draft set** 이다(W2). 차단만 있고 사유가 없는 상태, 사유만 있고 차단이 없는 상태가 저장소에 존재할 수 없다 |
| B3 표시 실패 | 편집기가 사유를 표시할 수 없으면(필드 손상·미지 code) "가져오기 실패 기록 손상 — Excel 차단" 으로 표시하고 차단은 유지 |
| B4 고아 없음 | `importStatus[mall]` 이 가리키는 `done`·`importWarnings` 원소는 §1-2·v2.2 §1-6 규칙으로 보호. 반대로 `importStatus` 에 없는 실패는 차단하지 않는다(이력만) |

### 1-5. 확인된 실패의 보존·정리 정책

| 상태 | `importStatus[mall]` | `done[실패]`·`done[확인]` | `importWarnings` |
|---|---|---|---|
| 미확인 | 유지(차단) | 보호 | 현재 세대 원소 보호 |
| 확인됨(같은 세대) | 유지(`ack`, 내용 digest 일치 시 허용) | 둘 다 보호 | 실패·확인 원소 보호 |
| 같은 쇼핑몰 완전 판독으로 해제 | 삭제 + `cleared` 이력 | 보호 해제 → 일반 1,000 규칙 | 보호 해제 → 일반 50 규칙 |
| 새 실패로 대체 | 새 세대로 덮어씀 + `superseded` 이력 | 옛 세대 보호 해제 | 옛 원소 보호 해제 |

### 1-6. 테스트(신규)

| ID | 내용 |
|---|---|
| T-R1-1 | 실패 F 뒤 다른 완료 요청 999건(done 합계 1,000) → F 보존·확인 가능 |
| T-R1-2 | 1,001 건째(초과) → 보호 없는 가장 오래된 항목만 퇴출, F 보존, 확인 가능 |
| T-R1-3 | 확인 후 1,001 건 → `done[F]`·`done[ack]` 보존, Excel 허용 유지(내용 불변 시) |
| T-R1-4 | 완전 판독으로 해제 뒤 1,001 건 → F 퇴출 허용 |
| T-R1-5 | 같은 requestId F 재전송 → duplicate, 보호·상태 불변 |
| T-R1-6 | 조정자 재시작(메모리 소실) 뒤 prune → 보호는 draft 에서 다시 계산되므로 동일 |
| T-R1-7 | 실패 W2 실패(부분 쓰기 주입) → `importStatus`·`done` 모두 없음(둘이 갈라지지 않음), 재처리 1회 |
| T-R1-8 | 보호 도입 전 데이터 모의: `importStatus[mall]` 있음·`done[F]` 없음 → 확인 요청 거절·recoveryNeeded 표시·Excel 차단 |
| T-R1-9 | 두 쇼핑몰 실패 + 확인 → 보호 4건, 상한 초과 허용 |

---

## 2. H1-R2·H1-R3 — 내용 기반 확인 digest와 내보내기 스냅샷 결속 (v2.2 §1-2 `itemsDigest` 대체)

### 2-1. 정의

```text
ackDigest(draft, mall) = canonDigest('ack-items:v2', {
  mall,
  items: [ project(normalizeItem(item), draft.revs) for item in draft.items if item.source === mall ]  // id 오름차순(UTF-16 코드 단위) 정렬
})
project(x, revs) = {
  id, name, option, quantity, quantityStatus: x.quantityStatus ?? null, totalPrice,
  source, url, selected,
  optionText: x.optionText ?? null,
  excluded: x.excluded ?? null,                          // 제외 여부·사유 — Excel 포함 여부를 바꿈
  shipping: x.shipping ? { status, confirmedByUser: x.shipping.confirmedByUser === true } : null,
  origin: x.origin ?? null,                              // 식별 — 대응·S1 판정을 바꿈
  rev: Number.isInteger(revs?.[x.id]) ? revs[x.id] : null  // 보조(내용 digest 가 주, rev 는 보강)
}
```

### 2-2. 포함·제외 이유

| 필드 | 포함 | 이유 |
|---|---|---|
| `name`·`option`·`quantity`·`quantityStatus`·`totalPrice` | 예 | Excel 5열(`exportRows`, `utils.js:117-123` [코드])과 검사(`inspect`)를 직접 바꿈 |
| `source`·`url` | 예 | 쇼핑몰 범위·legacy 상품 번호(대응)를 바꿈 |
| `selected` | 예 | 장바구니 체크 관측값 — 현 Excel 에는 안 쓰이나 제외 전환·대응 근거(§13-17) |
| `optionText`·`origin` | 예 | 식별·S1 판정 |
| `excluded` | 예 | Excel 포함 여부(9-7 로 rev 도 오름) |
| `shipping.status`·`confirmedByUser` | 예 | 배송비 Excel 포함·사용자 확정 |
| `rev` | 보조 | rev 가 바뀌면 무효(편집 감지 보강). 없으면 `null` 로 넣고 내용으로 판정 |
| `unitPrice` | 아니오 | `normalizeItem` 이 `totalPrice/quantity` 로 다시 계산하는 파생값 |
| `provenance`·`extracted` | 아니오 | 관측 메타데이터. unchanged 가져오기만으로도 바뀌어(`coordinator.js:897-898` provenance 전진 [코드]) 내용이 같은데 확인이 깨지는 오탐을 만듦. 대신 이 쇼핑몰의 **효과 있는** 가져오기는 위 포함 필드를 바꾸므로 감지됨 |
| `sellerKey`·`shipping.sellerKey`·`evidence`·`group` | 아니오 | 표시·그룹 근거. Excel·확인 대상 판단에 영향 없음(추론). 배송 그룹 변화로 배송비 행이 바뀌면 `totalPrice`·`shipping.status` 로 감지 |

### 2-3. 정규화·순서·누락·중복

| 항목 | 규칙 |
|---|---|
| 필드 순서 | `canon:v1` 이 키를 UTF-16 순으로 정렬(`utils.js:259` [코드]) — 객체 키 순서 무관 |
| 품목 순서 | id 정렬 — 목록 순서만 바뀐 경우(드래그 등)는 확인 유지(Excel 행 순서는 바뀌지만 내용 집합은 동일 — **미결 질문 Q-H1**: 행 순서 변화도 무효로 볼지. 기본은 유지) |
| 누락 필드 | 명시 `null` 로 넣어 "없음"과 `''` 를 구별 |
| 유니코드 | **정규화하지 않는다**(`canon` 원칙과 같음). NFC/NFD 차이도 내용 변화로 보고 무효 — 안전 방향 |
| 숫자 | `normalizeItem` 결과(정수 반올림·`Math.max`)를 그대로. `-0`→`0`(canon), 비유한수 → canon 거부 → fail-closed |
| 중복 id | 같은 쇼핑몰에 같은 id 가 둘 이상 → **fail-closed**(digest 불가 → 차단). (`migrate` 는 읽을 때 `-dup` 을 붙이지만[`coordinator.js:64-69`] 편집기가 저장소 원값을 읽는 경로에서는 보장되지 않음 — 추론) |
| 평범하지 않은 값 | canon 거부 코드(순환·함수·lone surrogate 등) → fail-closed |
| id 없음 | fail-closed |

### 2-4. 구버전·재업그레이드

- 버전 태그 `'ack-items:v2'` — v2.2 의 `ack-items:v1`(id·rev) 로 저장된 `ack` 는 **알 수 없는 버전 = 무효**(다시 확인). 출시 전 설계라 실데이터는 없음(추론).
- v1.1.x 로 내림 → 편집 → 재업그레이드: v1.1.x 는 `revs` 를 올리지 않지만(추론, v2.1 §9 T-R4) **내용이 바뀌면 digest 가 달라져 확인 무효**. 내용이 원래와 완전히 같게 되돌려졌으면 확인 유지(내용 동일 — 안전).
- 내림 동안 v1.1.x 가 `importStatus`·`ack` 를 지웠다면(추론: v1.1.2 store 는 draft 키를 펼쳐 보존하는 형태라 지우지 않을 가능성이 큼) 차단도 사라지지만 그 경우 실패 상태도 없으므로 B1 에 따라 확인 문제 없음. 지워졌는지 여부는 브라우저 왕복 검증(출시 기준 DR-2)으로 확인.
- 신뢰 불가 데이터: `draft.items` 가 배열이 아님·품목이 객체가 아님 → fail-closed(차단 + recoveryNeeded).

### 2-5. 반례(확인이 살아남지 않음)

| # | 경로 | `[id,rev]` 방식(v2.2) | 내용 digest(v2.3) |
|---|---|---|---|
| C-1 | 확인 → v1.1.2 로 내림 → 같은 id 의 규격 EA→BOX 편집(rev 불변) → 재업그레이드 | **확인 유지(오류)** | `option` 변화 → 무효·차단 |
| C-2 | 확인 → 편집기에서 수량 수정 | 무효(rev) | 무효 |
| C-3 | 확인 → 다른 창의 오래된 patch 가 같은 값으로 덮음(rev 증가, 내용 동일) | 무효 | rev 보조 포함 → 무효(보수적) |
| C-4 | 확인 → 내림 중 품목 삭제 후 같은 id 로 다시 추가 불가(직접 추가는 새 UUID) | 무효 | 무효 |
| C-5 | 확인 → 내림 중 `excluded` 행이 v1.1.2 에서 편집되어 `excluded` 필드가 보존된 채 값만 바뀜 | 유지(오류) | 무효 |
| C-6 | 확인 → 품목 순서만 변경 | 유지 | 유지(Q-H1 기본) |
| C-7 | 확인 → NFD 로 같은 글자 재입력 | 유지 | 무효(안전 방향 오탐) |

### 2-6. H1-R3 — 확인 검사와 `exportRows` 입력의 같은 스냅샷 결속

- 현 코드: `exportExcel` 은 저장소에서 충돌 목록만 다시 읽고(`sync.refreshConflicts()`), 실제 내보내는 품목은 **편집기 메모리** `draft.items` 다(`editor/editor.js:389-408`, 특히 `const items = draft.items.map(HelperUtils.normalizeItem)` [코드]). 판정 대상과 출력 대상이 다른 원천이다.
- 규칙(e2 구현 계약): 내보내기 1회는 저장소 **스냅샷 하나** `snap = chrome.storage.local.get(null)` 에서 ① 차단 판정(S1·S2·`importStatus`·ack digest) ② `exportRows(snap.draft.items 중 excluded 아닌 것)` 를 **모두** 계산한다. 편집기 메모리와 스냅샷이 다르면(미저장 편집) 먼저 저장을 끝내고 다시 시도하게 한다.
- 기존 e2 재확인(C1 생성 직전·C2 제공 직전 — 예정 실패 `P2DE-EXPORT-RECHECK-*` [실행]) 에서는 **매 재확인마다 같은 스냅샷 규칙으로 판정과 행을 다시 계산**하고, 행이 바뀌면 승인 무효(기존 Q3 재승인 규칙과 같음).
- 테스트: T-R3-1 판정 후 생성 전 다른 창이 그 쇼핑몰 행을 바꿈 → 재확인에서 digest 불일치 → 파일 없음 / T-R3-2 편집기 미저장 상태 → 내보내기 보류 / T-R3-3 판정 스냅샷과 행 스냅샷이 같은 객체에서 나왔음을 도우미로 단언.

### 2-7. 확인 반복(Low 1)

같은 세대·같은 `ackDigest` 로 새 `import-ack` 가 오면 **no-op**: 결과 `applied`·`ackUnchanged:true`, `importStatus` 불변, `importWarnings` 에 새 이벤트를 남기지 않는다(감사 이벤트 중복 방지). digest 가 다르면(변경 후 재확인) `ack` 갱신 + `ack` 이벤트 1건. 테스트 T-AK1·T-AK2.

---

## 3. A6 — 이전 형식 요청 fail-closed (v2.2 §1-1 의 "형식 ②③ 11번가 현행 유지"와 결정표 v1 A6 권고 **철회**)

### 3-1. 규칙

| 요청 | 처리 |
|---|---|
| 가져오기 형식 ①(이전 형식: `seen`·`complete`·`partial` 모두 없음), **쇼핑몰 무관** | **지원 불가 실패**: `importStatus[mall] = {state:'unsupported', code:'request-format-legacy', itemEffect:0, …}`, 목록 무변경, 재가져오기 요구. 원문은 기존 격리 기록(`draftOpRejected:*`, 예산 200 — `utils.js` `QUARANTINE_BUDGET` [코드])에 보존해 감사 가능 |
| 형식 ②③(신규 필드 일부 누락·형식 오류) | 현행 invalid 코드 유지 + **같은 실패 상태 기록**(쇼핑몰 무관) |
| 형식 ④⑤ | S3(현행) |
| 형식 ⑥ G마켓 계약 위반(ohv·rowEvidence·variant) | 지원 불가(v2.2 §1) |
| `op.mall` 이 없거나 알려진 쇼핑몰이 아님 | 실패 상태를 붙일 쇼핑몰이 없으므로 `importStatus['(unknown)']` 로 기록 → Excel 차단(추론: 제품에서는 생기지 않음) |
| patch·resolve·restore 등 가져오기가 아닌 요청 | 이 절과 무관(현행) |

- 결과: **가져오기의 교체+`dedupKey` 경로(`applyImport` 현행 본문)는 어떤 요청으로도 도달하지 않는다.** `dedupKey` 함수는 배송비 구분 등 다른 용도로만 남는다.
- 사용자 영향: 업그레이드 직전 팝업에서 만든 11번가 요청이 대기 중이었다면 적용되지 않고 실패로 남는다(재가져오기 안내). v1.1.2 팝업은 형식 ① 요청을 만든다(추론: v1.1.2 팝업에 `seen` 없음 — `git show v1.1.2:popup/popup.js` 로 확인 필요, 미확인).

### 3-2. 대기 요청 스캔·격리·중복·재시작·팝업 닫힘

| 상황 | 처리 |
|---|---|
| 업그레이드 후 첫 처리 회차 | 기존 회차 시작 스냅샷(`coordinator.js` processPending — `all` 읽기 [코드])에서 대기 `draftOp:*` 를 시간순으로 처리하므로 별도 스캔 없이 각 이전 형식 요청이 차례로 실패 상태가 된다. 추가로 `draftQueueStatus` 에 "이전 버전에서 만든 가져오기 요청 n건 — 적용하지 않음(다시 가져와 주세요)"을 기록(표시용, 제안) |
| 같은 쇼핑몰 이전 형식 요청 여러 건 | 각각 새 세대로 덮어씀 → 마지막 것이 현재 실패, 앞의 것은 `superseded` 이력 |
| 같은 requestId 중복 | `done` duplicate(현행 해시 비교 — 다른 내용이면 변형 격리 현행) |
| 처리 중 SW 재시작 | `draftOp` 가 남아 다음 회차에 같은 결과(W2 원자) |
| 팝업 닫힘 | 상태가 draft 에 남아 편집기 경고·Excel 차단 |
| 격리 예산(200) 소진 | 현행처럼 원문 없이 요약만(실패 상태는 그대로 기록 — 차단은 예산과 무관) |

### 3-3. 우회 불가 불변식

| 항목 | 내용 |
|---|---|
| 불변식 INV-A6 | "가져오기 요청이 목록에 효과를 내려면 `importFormOf(op)` 가 `{form:'new', s3:null}` 이고, G마켓이면 계약 검사(ohv 2·rowEvidence·variant)를 통과해야 한다. 그 밖의 가져오기 요청은 효과 0 + 실패 상태" |
| 강제 위치 | `shared/coordinator.js` 의 가져오기 분기 **한 곳**(현 `:873-889` 형식 판별 직후) — 대응 엔진(`reconcile` 적용 함수)은 이 분기 뒤에서만 호출. 현행 `applyImport` 의 교체 본문은 삭제 |
| 검증 1(구조) | 정적 테스트: 대응 적용 함수의 호출 지점이 그 분기 하나뿐임을 소스 검사(기존 "정책 표는 popup.js 한 곳" 테스트와 같은 방식 — `p2-safety-gmarket-block.test.js` [코드]) |
| 검증 2(property) | 무작위 요청 생성기: `seen`·`complete`·`partial`·`coverage`·`ohv`·`rowEvidence`·`mall` 을 있음/없음/잘못된 값으로 조합 → 정상 신규 형식이 아니면 항상 목록 바이트 불변 + 실패 상태 |
| 검증 3(결함 주입) | 정상 요청에서 `seen` 하나만 지움 / `complete` 만 지움 / 대기열에 v1.1.2 형태 요청 seed → 실패 상태, 효과 0 |
| 검증 4(종단) | v1.1.2 스냅샷 + v1.1.2 형태 대기 요청 → 새 버전 처리 → 목록 불변·편집기 경고·Excel 차단·재가져오기 후 해제 |

### 3-4. D-4 일치

A6 fail-closed 를 채택하면 "G마켓 계약 강제를 조정자에서"(D-4a)는 같은 분기의 일부가 되며, D-4b("G마켓 연결 단위로 미룸")는 A6 와 모순(이전 형식·비계약 G마켓 요청이 대응 엔진에 들어감)이므로 **선택지에서 제외**한다. D-4 는 "강제 위치 = 조정자 분기(필수)"로 확정 권고하고, 남는 선택은 테스트 이관 방식뿐(결정표 v2).

---

## 4. A7 — 기대값 변경(A7a~d·A7f) 과 입력 이관(A7e) 분리

| 묶음 | 성격 | 승인 대상 | 근거 문서 |
|---|---|---|---|
| A7a·A7b·A7c | 기대값 변경(79건 안 3건) | 결정 귀결 기대 변경 | v2.1 §12-A7 |
| A7d | 기대값 변경(E5~E9, 현재 PASS) | 항목별 | v2.2 §9-A7 |
| **A7f(신설)** | **A6 fail-closed 귀결 기대 변경** — 이전 형식 요청의 **호환 동작 자체를 검증하는 테스트**는 입력(이전 형식)을 그대로 두고 기대 결과를 "실패 상태·효과 0"으로 바꿈(keep-as-legacy-compat) | 이름 단위 | `a7e-migration-list.md` 의 keep-as-legacy-compat 행 |
| **A7e** | **입력·도우미 이관**(단언 의미 불변) — G마켓 요청을 계약 형태로, 이전 형식 요청을 신규 형식으로 | 이름 단위 목록 **존재 후에만** 승인 가능 | `a7e-migration-list.md` 의 migrate 행 |

- A7e 는 "기대값 변경"이 아니다. 실패표의 기대값 열에서도 분리 표기한다(failure-table-v2.3).
- 유지: 이전 형식 요청의 해시(hv:2) 불변·변형 격리 등 **호환 검증 테스트는 삭제하지 않는다** — 입력을 바꾸면 검증 목적이 사라지므로 keep-as-legacy-compat 로 분류하고 기대만 A7f 로 바꾼다.
- 결함 주입 대조: A7e 의 각 migrate 테스트는 이관 전후 같은 결함 주입(v2 §8-3 ①~⑦, v2.3 §3-3 검증 3)에 똑같이 실패해야 한다 — 이관 PR 의 필수 첨부.

A7e 목록의 요약 수치와 도출 방법은 §6.

---

## 5. 기타 보정

| # | 항목 | 내용 |
|---|---|---|
| Low 2 | `identityResolved` 보호 사슬 quota | v2.2 §7 보호 ④(supersede `by` 사슬) 때문에 500 초과가 길게 이어질 수 있다 — 안전 방향이므로 유지하되 **관찰**: `prune` 이 상한을 넘긴 채 끝나면 `draftQueueStatus` 에 `identityResolvedOver: n` 기록, 출시 관찰(OB) 항목에 포함. 사슬 보호는 **열린 review 에서 시작하는 사슬**로만 제한(열린 review 가 없는 사슬은 보호 ④ 해제)하는 개정을 함께 제안 |
| Low 3 | A5/G0 기록 범위 | "개수·이름만"의 **이름 = DOM class 이름·고정 UI 문구(버튼·안내 레이블)만**. 상품명·판매자명·옵션 값·가격·상품 번호·URL·계정 정보는 기록하지 않음 |
| M11 | 관찰 분모 5명·30회 | 저빈도 결함의 "High 0" 근거로는 약함 — 제안값이며 **사용자 위험 수용 대상**으로 명시(출시 기준 v1.3) |
| M12 | `legacy:unknown` 대형 review | 의도된 비용(결정 ① B). UI: 묶음의 보류 줄 수가 10 을 넘으면 "이전 버전 행 {k}개 때문에 새 줄 {n}개가 확인 전 저장되지 않았습니다 — 이전 행을 먼저 정리하면 나머지가 한 번에 처리됩니다" 경고(A10 추가). 해결 순서 안내: 미상 legacy 를 제외·삭제하면 다음 가져오기에서 남은 줄은 정상 대응(추론) |
| M2(유지) | 쇼핑몰 단위 stale | v2.2 §4 그대로 — **m1~m4 미결**(권고 m1) |

---

## 6. A7e 목록 도출 방법 (M9·M10)

- **호출 수 ≠ 테스트 수**: `b3Op(` 는 정의 1 + 호출 40 [Codex 확인]. 한 테스트가 여러 번 호출하거나 도우미 안에서 호출하므로 테스트 수 추정에 쓰지 않는다.
- **방법(동적 추적)**: HEAD 를 `git archive` 로 스크래치패드 사본에 풀고, **사본의** `tests/unit/helpers/editor-page.js` `createStorage` 에만 계측을 넣었다(원 저장소 무변경). 계측은 ① 저장소 인스턴스가 만들어질 때 호출 스택에서 `*.test.js` 위치를 기록 ② 그 저장소에 쓰인 `draftOp:*`(가져오기 요청)와 초기 seed 대기 요청의 형태(쇼핑몰·`seen`/`complete` 유무·`ohv`·`rowEvidence`·variant 종류)를 기록. 사본에서 전체 테스트를 실행하고, TAP 의 테스트 위치(시작 줄)로 각 저장소를 **가장 바깥 테스트 본문**에 대응시켰다.
- 영향 판정: 그 테스트가 **G마켓 가져오기 요청**(현재는 전부 계약 형태가 아님) 또는 **이전 형식 가져오기 요청(쇼핑몰 무관)** 을 조정자에 넣으면 영향.
- 분류: 테스트 이름이 이전 형식·P1·hv:2·구형 호환 검증을 뜻하면 keep-as-legacy-compat(A7f), 그 밖 영향 테스트는 migrate(A7e). 이름 기반 분류는 **추론** — 승인 전 사람 검토.
- 한계: 반복 생성(템플릿) 테스트는 정의 위치가 같아 반복별 구분이 안 됨(같은 결과로 표시). `createStorage` 를 쓰지 않는 테스트(추출기·utils·모델 — 조정자에 요청을 넣지 않음)는 대상 밖.
- 결과 요약: **A7E_SUMMARY_PLACEHOLDER**

---

## 7. 선행조건 체크리스트 (v2.2 §10 갱신)

| # | 항목 | 상태 |
|---|---|---|
| A1 | 설계 승인(v2.3) | 미결 — 결정표 v2 블록 1 권고는 **H1-R1·H1-R2·A6 가 이 문서로 닫혔다고 Codex 가 재검증한 뒤에만** 유효 |
| A2 | 추가 쓰기 범위 | 승인 대기 — v2.3 추가: done 보호 집합, `ack-items:v2` 내용 digest, 실패 code `request-format-legacy`, `ackUnchanged` no-op, `identityResolvedOver` 관찰 |
| A3·A4·A11 | — | 결정됨 |
| A5 | G0 | 승인·수행 대기(기록 범위 Low 3 반영) |
| A6 | 이전 형식 위장 방어 | **fail-closed 를 기본 권고로 정정**(§3) — 승인 대기 |
| A7 | a~d·f(기대 변경) / e(입력 이관) | 분리. A7e 는 목록 존재(§6) — 사람 검토 후 승인 가능 |
| A8 | E1·E2 원문 보존 | 승인 대기 |
| A9 | 79건 | failure-table-v2.3(A7e 분리 표기) |
| A10 | UI | 승인 대기(+M12 경고, 실패 기록 손상 표시) |

**결론: 구현 승인 요청 — 아직 불가.** 남은 것: v2.3 에 대한 Codex 재검증, 결정표 v2 의 사용자 결정(A2·A5·A6·A7·A8·A10·D-1·D-2·D-4·Q-OWN-1), A5 실제 결과.

## 8. 잔여 위험 (v2.2 §12 에 추가)

| # | 위험 |
|---|---|
| R23 | 내용 digest 의 보수성: rev 만 오른 경우·NFD 차이에도 확인 무효(오탐) — 반복 확인 비용 |
| R24 | 업그레이드 직전 대기 중이던 11번가 요청은 실패로 남고 재가져오기 필요(A6 의 의도된 비용) |
| R25 | `exportExcel` 을 저장소 스냅샷 기반으로 바꾸면 미저장 편집이 있을 때 내보내기가 한 번 지연됨(H1-R3 의 비용) |
| R26 | A7e 이관·A7f 기대 변경 규모가 커서 이관 중 단언 약화 위험 — 결함 주입 대조 필수 |
| R27 | done 보호로 `done` 이 1,000 을 조금 넘을 수 있음(쇼핑몰 수 × 2) — 영향 미미(추론) |
