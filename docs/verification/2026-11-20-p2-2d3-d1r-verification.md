# P2-2d3 d3-1-R Codex 독립 재검증

- 검증일: 2026-11-20
- 대상: `5c87b94a6e1ab1c3ad50fdb6aa9ac15483ef7fd8`
- 기준: `ad4f56b` (d3-1 Codex FAIL 보고서, D31-N1)
- 범위: 승인된 `MISS-8/NEW-M3` 테스트 1건 보강의 판별력, 제품 코드 불변, d3-1 전체 회귀
- 제한: 합성 Node 테스트만 사용했다. 실제 쇼핑몰·에듀파인·브라우저·MV3 런타임은 실행하지 않았다.

## 1. Git 상태와 변경 범위

검증 Worktree를 `git merge --ff-only monmi0817-tech/feat-p2-2-identity`로 대상까지 fast-forward했다. 검증 시작 HEAD는 정확히 `5c87b94a6e1ab1c3ad50fdb6aa9ac15483ef7fd8`였다.

```powershell
git diff --stat ad4f56b..5c87b94
# docs/storage-design.md             | 25 +++++++++++++++++++++++++
# tests/unit/p2-2-identity-r.test.js | 31 +++++++++++++++++++++++++++++--

git diff --name-only ad4f56b..5c87b94
# docs/storage-design.md
# tests/unit/p2-2-identity-r.test.js

git diff ad4f56b 5c87b94 -- shared popup editor content background.js manifest.json
# 출력 없음
```

`84933d2`는 승인된 테스트 한 건만, `5c87b94`는 §14 기록만 바꾼다. 공통 fixture/도우미와 제품 코드에는 변화가 없다. 임시 변이 사본과 P1 원본 archive는 `%TEMP%\p2-2d3-verify` 밖에서 실행한 뒤 삭제했다.

## 2. 전체 및 소유 영역 테스트

### 2.1 전체 테스트 3회

```powershell
node --test --test-reporter=tap "tests/unit/**/*.test.js"
```

| 회차 | tests | pass | fail | 시간 |
|---:|---:|---:|---:|---:|
| 1 | 1,199 | 1,120 | 79 | 291,874.8597 ms |
| 2 | 1,199 | 1,120 | 79 | 294,035.7378 ms |
| 3 | 1,199 | 1,120 | 79 | 296,527.0760 ms |

세 회 실패 이름 집합은 기준 `ad4f56b`의 79건과 동일하다. 테스트 수 변화, 새 실패, 빠진 실패는 모두 0이다. d3-0의 84건 대비 `-6 + 1 = 79`라는 기존 분류도 변하지 않았다.

- 공식 98건 기준 SHA-256 `764481120a6e65ae0fd6fbede01d3a4328f72d7957580b4b12a7162df4f9e5eb`와의 관계는 d3-1 보고서와 동일하다.
- 공식 기준 밖 9건(E1~E3 및 d3-2/d3-3 소유 6건)은 그대로다.
- 의도 밖 PASS 19건은 계속 FAIL이며 해결로 오계산하지 않았다.
- `P2DE-D3-1-ORIGIN-PRODUCT-MISSING`은 계획대로 d3-2 소유 실패로 남는다.

따라서 **전체 통합 테스트는 PASS가 아니다.** 현재 79건이 실패한다.

### 2.2 P1 및 B②~B④ 회귀

```powershell
# 현재 개정 테스트
node --test tests/unit/merge.test.js tests/unit/conflict.test.js tests/unit/concurrency.test.js `
  tests/unit/idempotency.test.js tests/unit/integrity.test.js `
  tests/unit/resolved-retention.test.js tests/unit/editor-ui.test.js
# 91 / 88 / 3 (승인된 E1~E3만 FAIL)

# 191f694 archive + 현재 node_modules 참조
node --test <동일 7개 파일>
# 91 / 91 / 0

node --test --test-name-pattern="P2DE-B2" tests/unit/p2-2de-design.test.js
# 89 / 89
node --test --test-name-pattern="P2DE-B3" tests/unit/p2-2de-design.test.js
# 68 / 68
node --test --test-name-pattern="P2DE-B4" tests/unit/p2-2de-design.test.js
# 125 / 125
node --test tests/unit/p2-2-b4-lineage-model.test.js
# 2 / 2
```

P1 원본과 개정 기준을 구분했고, B②·B③·B③-R·B④ 계열에서 새 회귀는 없다.

## 3. 항목별 판정

### 3.1 D31-N1 실제 해소 — PASS

대상 테스트는 첫 요청에 다음을 이 fixture 안에서만 추가한다(`tests/unit/p2-2-identity-r.test.js:401-435`).

- 품목에 전체 계약 형식 `origin`
- 동일 식별값의 `seen`, `selected:true`
- 실제 추출기와 같은 필드 구성을 가진 `coverage`, `complete:true`
- 첫 결과 `applied`, `added:1`, `importStatus` 없음, `unchanged`/관측 순서 보류 아님
- draft에 정확히 한 품목 추가, S3 상태 없음

표적만 실행하면 1/1 PASS다.

```powershell
node --test --test-reporter=tap `
  --test-name-pattern="MISS-8/NEW-M3: 같은 requestId" `
  tests/unit/p2-2-identity-r.test.js
# tests 1 / pass 1 / fail 0
```

제품 코드 그대로 별도 probe에서 `importFormOf(op)`는 `{form:'new', s3:null}`이었다. 영속 결과는 `status:'applied'`, `added:1`, `importStatus` 없음이었고 품목도 실제 draft에 들어갔다.

요청된 단언 파괴 변이는 Git archive 사본에서 각각 독립 실행했다.

| 변이 | 결과 | 잡힌 이유 |
|---|---|---|
| `coverage.complete` 제거 | 0/1 FAIL | 첫 요청이 S3 contradiction이 되어 `importStatus` 없음 단언 실패 |
| `seen.selected:true` → `false` | 0/1 FAIL | 선택 품목/seen 모순으로 S3, 같은 단언 실패 |
| 품목 `origin` 제거 | 0/1 FAIL | 선택 품목/seen 불일치로 S3, 같은 단언 실패 |

따라서 첫 요청이 ⑥ 실제 적용 경로를 타야만 테스트가 통과한다. 이전의 S3 우연 통과 공백은 해소됐다.

### 3.2 두 변형의 거부 원인 — PASS

독립 probe에서 원본과 두 변형의 hv:2 해시는 모두 달랐다.

- 원본: `s256:_EvVGxNqPrgwv-THBlK62tiiyymCOqZA8jkjkmqz6Tw`
- `complete:false`: `s256:GukPY7nQbL4a4_-pQetFwep3sO8dUDLEoweCY_JbuMY`
- `seen:[]`: `s256:qwpLt1tjI9fKDYPh64vh2O0Dz0Ld422n5Ggo9wr5tF4`

두 재전송 모두 응답은 `rejected`, 영속 변형 기록의 `kind`는 정확히 `conflicting-duplicate`였다. `done.x`에는 서로 다른 해시 두 건만 남았다. B①의 동일 requestId 해시 비교가 import 형식 판별보다 먼저 수행되므로, 거부가 invalid/S3 결과로 우연히 통과한 것이 아니다.

보충 관찰: `complete:false` 변형만 독립 요청으로 분류하면 `partial:'preview'`가 없어 `import-fields-incomplete`이고, `seen:[]`은 독립 요청에서 contradiction이다. 그러나 이 테스트의 검증 대상은 **이미 적용된 requestId에 다른 원문을 재전송했을 때의 해시 변형 격리**다. 응답·`done.x.kind`·서로 다른 해시를 함께 단언하므로 이 차이는 판정 공백을 만들지 않는다.

### 3.3 원 완료 기록·해시·품목·사용자 입력 불변 — PASS

테스트는 첫 적용 직후 `done`과 전체 `items`를 깊은 복사로 고정한다. 두 변형 처리 후:

- `x`를 제외한 원 `done`의 `t`, `h`, `hv`, `s` 전체가 동일하다.
- `x`는 정확히 두 건이고 각 키는 원본 `done.h`와 다르다.
- 두 변형 모두 `kind:'conflicting-duplicate'`다.
- 전체 `draft.items`가 바이트 값 비교상 동일하다.

품목 스냅샷이 전체 객체 배열이므로 이름·규격·수량·금액·식별/관측/생성 메타데이터 등 사용자 데이터가 함께 보호된다. 변형으로 `applied` 효과가 다시 생기지 않는다.

### 3.4 승인 범위와 기존 단언 유지 — PASS

`git diff ad4f56b..5c87b94 -- tests`를 전수 확인했다.

- 변경 테스트는 `MISS-8/NEW-M3` 1건뿐이다.
- 테스트 이름은 유지됐다.
- 기존 첫 요청 `status ∈ {applied,duplicate}` 단언은 `first.status` 변수로 옮겨 그대로 유지됐다.
- 기존 `complete` 차이와 `seen` 차이의 두 `rejected` 단언도 그대로다.
- 공통 `extraction()`/fixture/도우미와 다른 테스트는 변경되지 않았다.
- `origin`은 제품 계약의 전체 품목 형식이고, `seen.origin`은 생산자 `seenOf`가 만드는 정확한 5필드 형식이다(`shared/utils.js:616-636`).
- coverage는 추출기의 `coverage.complete` 근거를 포함하며 popup 생산 규칙과 정합한다(`popup/popup.js:105-108`).

기대값 완화나 단순 PASS 맞추기가 아니라 실제 적용 효과와 변형 격리 단언을 추가한 강화다.

### 3.5 제품 코드 불변 — PASS

```powershell
git diff ad4f56b 5c87b94 -- shared popup editor content background.js manifest.json
# 출력 없음
```

제품 코드, manifest, 저장 형식, 요청 해시 계약에는 변화가 없다.

### 3.6 전체 3회·기준 비교 — PASS(회귀 판정), 통합 미완성

3회 모두 `1199/1120/79`이며 실패 이름 집합도 동일하다. P1 원본 91/91, 개정 88/91, B② 89/89, B③·B③-R 68/68, B④+모델 127/127을 재현했다. 테스트 수 불변, 예상 밖 실패 0, 의도 밖 PASS 19 상태 변화 0이다.

### 3.7 d3-1 나머지 판정 — 변화 없음

기준 보고서의 3.1~3.12를 코드 diff와 회귀 결과로 다시 대조했다. D31-N1 외 제품 코드가 전혀 바뀌지 않았으므로 다음 판정은 유지된다.

- coverage 기반 complete와 동일 스냅샷 계약: 합성 범위 PASS, 실제 사이트는 G0 미검증
- 6분류 invalid/S3 경계와 S3 fail-closed 데이터 보존: PASS
- S3 완료 의미·중복/재시작: PASS
- 팝업 문구의 합성 동작: PASS, 정확 문구 고정 테스트 D31-L1은 Low 보강
- 이전 요청/hv:2 호환: PASS
- 위장 이전 형식 강화안: d3-2 전 사용자 결정 필요
- `origin-product-missing`: 계약 반영 완료, d3-2 구현 소유 실패
- 실제 MV3/CAS/quota/브라우저 저장 원자성: 미검증

## 4. 남은 지적과 단계 조건

| ID | 심각도 | 상태 | 근거 | 담당/기한 |
|---|---|---|---|---|
| D31-N1 | Medium → 해소 | PASS | 실제 적용 효과 단언 + 세 변이 모두 FAIL + 변형 hash/`done.x.kind` 확인 | 이번 d3-1-R |
| D31-L1 | Low | 미해소 보강 | 팝업 정확 S3 문구/다른 상태 미표시를 고정 테스트가 직접 단언하지 않음 | P2-2e2 전 |
| 기존 opResults 상한 | Medium / Release 차단 | 알려진 미해소 | 100건 초과 뒤 duplicate의 `importStatus`가 없어 성공 오표시 가능; 데이터 적용 손실은 없음 | P2-2e2 |
| G0 G1·G2·G7 | d3-2 구현 전 필수 | 미검증 | 실제 행 구조·중첩/숨김·수량/옵션 표시와 complete 근거 미확정 | 사용자 승인 수동 G0 |
| 이전 형식 위장 강화안 | 사용자 결정 | 미확정 | coverage/oh가 있으나 seen/complete가 없는 개발 중간 형식 처리 | d3-2 전 |
| `origin-product-missing` | d3-2 소유 | 예상 FAIL | 계약/허용 코드는 있으나 대응 엔진 미구현 | d3-2 |
| E5~E9 및 E1·E2 S1 원문 | 사용자 승인/후속 | 미확정 | 기존 단계 구분 유지 | d3-2~d3-3/P2-2e1 |

기존 opResults 문제는 이번 테스트 수정에서 새로 생긴 결함도, d3-1 제품 계약의 회귀도 아니다. 다만 사용자 오인을 일으키므로 P2-2e2 완료 전과 Release 전에 반드시 해소해야 한다. 전체 제품의 출시 가능 판정과 d3-1 범위 판정을 구분한다.

## 5. 종합 판정

### d3-1-R(=d3-1 전체) 판정: **PASS**

D31-N1의 Medium 테스트 게이트 공백은 실제 적용 경로 효과 단언, 해시 변형 영속 단언, 세 독립 변이로 해소됐다. 승인 범위 밖 테스트·제품 변경은 없고, 3회 전체 실행과 P1/B②~B④ 회귀에서 예상 밖 변화도 없다. d3-1 범위에 새 High/Medium 결함은 발견되지 않았다.

### 전체 통합 테스트 결과

**미완성 — 전체 PASS 아님.** 3회 모두 `1199/1120/79`이며 H4/P2-2e2와 d3-2~d3-5/P2-2e1·e2 소유 실패가 남는다. 실제 쇼핑몰 DOM, CAS, 다중 MV3 worker, 실제 브라우저 저장 원자성, quota는 미검증이다.

### 다음 단계 전제

1. G0 G1·G2·G7을 G마켓·11번가 각각 사용자 승인 수동 점검으로 완료하고 실제 `coverage.complete` 근거를 기록한다.
2. 이전 형식 위장 강화안을 결정한다.
3. E5~E9 개별 테스트 변경 승인과 E1·E2 S1 원문 보존 단언의 소유 단계를 확정한다.
4. d3-2에서 `origin-product-missing`을 fail-closed S1로 구현한다.
5. D31-L1과 opResults 상한 오표시는 P2-2e2/Release 전에 고정·해소한다.

**d3-2 착수 전 조건 충족 여부: 아니오(G0 G1·G2·G7 미완료, 이전 형식 위장 강화안 및 E5~E9 승인 조건 미확정).**
