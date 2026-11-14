# 품의 목록 저장 구조 설계 (P1-R3)

## 1. 문제

P1-R2까지는 팝업과 편집기가 각자 `chrome.storage.local`의 `draft` 키 전체를 읽고, 고친 뒤, 다시 쓰는 구조였습니다.

- `chrome.storage.local`에는 원자적 compare-and-swap이 없습니다. "읽기 → 재확인 → 쓰기" 사이에 다른 창이 쓰면 한쪽 변경이 사라집니다.
- 충돌 감지는 열려 있는 편집기가 `storage.onChanged`를 받을 때만 동작했습니다. 편집기가 닫혀 있고 팝업 두 개가 동시에 저장하면 감지 주체가 없어 한쪽 품목이 조용히 사라졌습니다(Codex R10-1).
- 충돌 기록이 여러 개일 때 편집기는 메모리의 한 건만 보고 해결 완료로 표시했습니다(Codex R10-2).

## 2. 대안 비교

| 기준 | A. background 단일 작성자 큐 (메모리) | B. 변경 연산 로그 + 직렬화 적용 | C. 버전·충돌 보존 공통 조정자 (각 창이 직접 씀) |
|---|---|---|---|
| 구현 복잡도 | 중간 | 중간 | 중간 (P1-R2 방식) |
| MV3 생명주기 | service worker 중단 시 메모리 큐의 요청 유실 | 요청이 저장소에 남아 재시작 후 재처리 가능 | 해당 없음 |
| 팝업 종료 시 미완료 요청 | 메시지 전달 전 종료되면 유실 | 요청 기록이 먼저 영속화되면 유실 없음 | 쓰기 전 종료면 유실 |
| service worker 중단·재시작 | 진행 중 요청 유실 | 재시작 시 남은 요청 적용 | 해당 없음 |
| 저장 실패·재시도 | 큐에서 재시도 가능, 중단 시 유실 | 요청이 남아 있어 재시도 가능 | 각 창이 개별 재시도 |
| 중복 요청 | requestId 로 구분 가능 | requestId + 적용 기록으로 멱등 | 구분 어려움 |
| 충돌 감지 | 단일 작성자라 쓰기 경합 없음 | 적용 시 품목 버전 비교로 감지 | 사후 감지만 가능, 감지 주체 없으면 소실 |
| v1.1.1 호환 | 가능 | 가능 (필드 추가) | 가능 |
| 실제 소실 가능성 | 중단 시 있음 | 요청 기록 쓰기 실패(사용자에게 실패 표시) 외에는 낮음 | 동시 쓰기 시 있음 (R10-1 재현) |
| Chrome·Edge 호환 | 같음 (MV3) | 같음 | 같음 |

## 3. 선택: A + B — "영속 요청 기록 + background 단일 적용자 + 품목 버전 검사"

- 각 창은 `draft`를 직접 쓰지 않습니다. 변경을 요청 하나로 만들어 **자기만의 키** `draftOp:<requestId>`에 씁니다. 키가 요청마다 다르므로 창끼리 쓰기 경합이 없습니다.
- background service worker가 유일한 `draft` 작성자입니다. 메모리 Promise 체인으로 요청을 하나씩 적용합니다. 남아 있는 `draftOp:*` 키를 `createdAt` 순으로 읽어 적용하므로, 재시작 후에도 같은 경로로 이어서 처리합니다.
- 적용 결과는 `draft`의 `appliedOps`(최근 적용 requestId)와 `opResults`(요청별 결과)에 **같은 쓰기**로 기록합니다. 그다음 요청 키를 지웁니다. 쓰기와 키 삭제 사이에 중단되면 재시작 후 `appliedOps`를 보고 다시 적용하지 않고 키만 정리합니다(멱등).
- 품목마다 마지막으로 바꾼 순번(`revs[id] = seq`)을 기록합니다. 요청에는 요청자가 본 품목 버전(`baseRev`)을 담습니다. 적용 시 버전이 다르면 덮어쓰지 않고, 현재 값을 유지한 채 요청의 변경을 충돌 기록 `draftConflict:<requestId>`에 보존합니다. 같은 요청을 다시 적용해도 키가 같아 중복 기록이 생기지 않습니다.
- 응답(성공)은 `draft` 쓰기가 끝난 뒤에만 보냅니다. 요청자는 응답을 못 받아도 `draft.appliedOps`에 자기 requestId가 나타나는 것을 `storage.onChanged`로 확인하면 성공으로 봅니다. 둘 다 확인하지 못하면 "처리 대기"로 표시하고 성공으로 표시하지 않습니다.

C만 쓰는 방식은 감지 주체가 없을 때 소실을 막지 못합니다. A만 쓰는 방식은 service worker 중단 시 메모리 큐가 사라집니다. 그래서 요청을 먼저 영속화(B)하고 단일 작성자(A)가 적용하는 방식을 택했습니다.

## 4. 데이터 모델 (v1.1.1 호환: 필드 추가만)

```text
draft = {
  items: [...],                  // 기존과 같음 (v1.1.1 품목 그대로)
  updatedAt,                     // 기존
  seq,                           // 적용된 요청 순번 (없으면 0으로 간주)
  revs: { [itemId]: seq },       // 품목별 마지막 변경 순번 (없으면 0)
  appliedOps: [requestId...],    // 최근 적용 요청 (최대 300)
  opResults: { [requestId]: { status, conflictKey } }  // 최근 결과 (최대 100)
}
draftOp:<requestId>      = { requestId, createdAt, source, type, ... }    // 요청자가 씀, 적용 후 삭제
draftConflict:<requestId> = { id, createdAt, source, items: [{ itemId, kind, incoming, current, currentRev }] }
draftBackup:<conflictId>  = { conflict, choices, resolvedAt }             // 충돌별 백업, 덮어쓰지 않음
```

## 5. 요청 종류

| type | 보내는 곳 | 적용 규칙 |
|---|---|---|
| `import` | 팝업 | 해당 쇼핑몰 품목 중 `rev <= baseSeq`(팝업이 읽은 시점에 있던 것)만 교체한다. 그 뒤 다른 요청이 추가한 품목은 유지한다. 그 뒤 수정된 품목은 지우지 않고 충돌로 보존한다. 새 품목은 dedupKey로 중복을 제외하고 추가한다. |
| `patch` | 편집기 | 품목별 upsert/delete를 `baseRev`와 비교해 적용한다. 다르면 충돌로 보존한다(양쪽 수정, 삭제 대 수정). 새 품목은 추가한다. |
| `resolve` | 편집기 | 충돌 기록의 품목별 선택(`incoming` / `current`)을 적용한다. 기록 후 현재 값이 또 바뀌었으면 적용하지 않고 기록을 최신으로 갱신한다(stale). 적용 전에 `draftBackup:<id>`를 쓴다. |

## 6. 실패·재시도·복구

- **요청 키 쓰기 실패:** 저장소 오류이며 아무것도 저장되지 않았습니다. 요청자는 실패를 표시하고 같은 requestId로 재시도할 수 있게 합니다.
- **적용 중 저장소 오류:** 요청 키가 남습니다. 적용자는 1초, 2초, 4초, 8초 간격으로 재시도하고, 그래도 실패하면 다음 이벤트나 재시작 때 다시 처리합니다. 요청자에게는 실패 응답을 보내며 성공으로 표시하지 않습니다.
- **service worker 중단:**
  - `draft` 쓰기 전에 중단되면 요청 키가 남아 재시작 후 적용됩니다.
  - `draft` 쓰기 후, 키 삭제 전에 중단되면 `appliedOps`로 중복 적용을 막고 키만 정리합니다.
- **재시작 시점:** service worker가 시작될 때 남은 요청을 처리합니다. 요청 키가 쓰일 때 오는 `storage.onChanged`, 요청자의 메시지, `runtime.onStartup`에서도 처리를 시작합니다.
- **같은 requestId 중복 제출:** 요청 키가 같으므로 덮어쓰기만 되고, `appliedOps`에 있으면 다시 적용하지 않습니다.

## 7. 남는 위험 (보장하지 않는 것)

- 요청 키 쓰기 자체가 실패하거나, 그 쓰기가 끝나기 전에 창이 닫히면 그 변경은 저장되지 않습니다. 편집기는 실패·대기를 표시하고 이탈 경고를 띄웁니다. 팝업은 닫히면 표시할 수 없습니다.
- `draft`와 `draftConflict:*`는 별도 쓰기입니다. 충돌 기록을 먼저 쓰고 `draft`를 씁니다. 그 사이에 중단되면 같은 키로 다시 적용되므로 중복이나 유실은 없지만, 잠시 충돌 기록만 있는 상태가 생길 수 있습니다.
- service worker가 하나라는 전제에 의존합니다. MV3는 확장마다 service worker를 하나만 실행합니다.
- 여러 키를 한 번에 쓰는 `set` 호출의 원자성은 문서로 보장되지 않으므로 이 설계는 그것에 의존하지 않습니다.
- 실제 Chrome·Edge에서 service worker 중단·재시작 시점의 동작은 테스트 환경에서 모의한 것이며, 실제 브라우저에서는 검증하지 않았습니다.

## 8. 검증

- **자동 테스트(Node):**
  - `tests/unit/concurrency.test.js`, `tests/unit/conflict.test.js`는 실제 `background.js`·`coordinator.js`·`store.js`·`popup.js`·`editor.js`를 함께 구동합니다.
  - 확인 대상은 최종 `draft`, 남은 요청 키, `appliedOps`, 충돌 기록, 충돌별 백업, 화면 표시입니다.
  - service worker 중단은 worker 의 저장소 호출과 메시지 응답을 영원히 끝나지 않게 만드는 방식으로 모의합니다. 쓰기 전 중단과 쓰기 후·정리 전 중단을 모두 다룹니다.
- **브라우저 모의(Chromium):**
  - `tests/background-harness.html` 탭이 background 역할을 하고, `tests/editor-harness.html` 탭들이 `BroadcastChannel`로 요청합니다.
  - 탭을 닫았다 다시 여는 방식으로 중단·재시작을 흉내 냅니다.
  - 이 하네스의 저장소는 탭 간 localStorage 한 키이므로 실제 `chrome.storage.local`과 다릅니다.
- **미검증:** 실제 확장 설치 상태의 service worker 중단·재시작, `chrome.storage` 동시 쓰기, Edge 동작.
