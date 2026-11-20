# P2-2d3 d3-1 Codex 독립 재검증

- 검증일: 2026-11-20 (Asia/Seoul)
- 대상: `d15dfc05b76a23bfe5fe722990a42adb92866dfd`
- 기준: `76f54e2` (d3-0 사전 검증 보고서 포함)
- 범위: d3-1 요청 형식 6분류, S3 안전 보류, 팝업 요청 스냅샷 및 안내, 승인된 테스트 변경과 회귀
- 제한: 실제 G마켓·11번가, 실제 브라우저·MV3, CAS·quota는 실행하지 않았다.

## 1. Git 상태와 변경 범위

검증 worktree를 `git merge --ff-only monmi0817-tech/feat-p2-2-identity`로 대상까지 fast-forward했다. 검증 시작 시 대상 전체 해시는 위와 같고, 제품 변경은 `popup/popup.js`, `shared/coordinator.js`, `shared/utils.js`뿐이다. `store.js`, `editor`, content script, `manifest.json`은 바뀌지 않았다. 테스트 고정 뒤 구현 커밋에서 테스트를 다시 바꾸지 않았음도 다음 명령으로 확인했다.

```powershell
git diff --name-status 76f54e2..d15dfc0
git diff f3326b2..d15dfc0 -- tests
# 두 번째 명령 출력 없음
```

저장 형식은 승인된 `seen`, `complete`, `partial`, `importStatus`, `importWarnings` 사용 범위 안이다. 새 key namespace, journal, lock, 자동 삭제는 없다.

## 2. 전체 및 회귀 테스트

### 2.1 전체 실행

동일 명령을 필수 3회 실행했고 모두 같았다. 실패 이름 확인을 위한 추가 진단 1회도 같은 79개였다.

```powershell
node --test --test-reporter=tap "tests/unit/**/*.test.js"
```

| 회차 | tests | pass | fail | duration_ms |
|---:|---:|---:|---:|---:|
| 1 | 1199 | 1120 | 79 | 408725.7324 |
| 2 | 1199 | 1120 | 79 | 385631.2168 |
| 3 | 1199 | 1120 | 79 | 381479.2365 |
| 이름 진단 | 1199 | 1120 | 79 | 361194.7160 |

전체 통합 테스트는 **PASS가 아니다**. 79건이 실패한다.

### 2.2 실패 ID 차분

d3-0의 84건에서 실제로 빠진 것은 다음 6건이다.

1. `MISS-4/M3/S3`
2. `D5/SI9`
3. `P2DE-D3-IMPORTSTATUS-CORRUPT` 2건
4. `P2DE-D3-POPUP-COMPLETE-NEEDS-EVIDENCE`
5. `P2DE-D3-POPUP-SEEN-SNAPSHOT`

새 실패는 계획대로 d3-2 소유인 `P2DE-D3-1-ORIGIN-PRODUCT-MISSING` 1건뿐이다. 따라서 `84 - 6 + 1 = 79`가 이름 단위로 재현된다.

공식 98건 기준(SHA-256 `764481120a6e65ae0fd6fbede01d3a4328f72d7957580b4b12a7162df4f9e5eb`) 밖의 9건은 d3-0의 E1~E3 세 건과 다음 d3-2/d3-3 고정 테스트 여섯 건이다.

- E1~E3: 같은 쇼핑몰 두 팝업 동시 가져오기, 편집기 미저장+팝업 신규 품목, 팝업 판독 뒤 편집기 수정 보존
- `P2DE-D3-RECONCILE-PROVENANCE-PRESERVE`
- `P2DE-D3-S1-GROUPS-ONE-RECORD`
- `P2DE-D3-C09-S1-POINTER-FAIL-RESTART`
- `P2DE-D3-SAME-CART-TWICE-ID-STABLE`
- `P2DE-D3-1-ORIGIN-PRODUCT-MISSING`
- `P2DE-D3-RECONCILE-MODEL-EXHAUSTIVE`

의도 밖 PASS 19건은 E4의 1.25초 조건과 실제 결과 단언으로 계속 FAIL이며 해결로 계산하지 않았다.

### 2.3 P1 및 B①~B④ 회귀

```powershell
# 191f694 archive에서 현재 node_modules만 참조
node --test merge conflict concurrency idempotency integrity resolved-retention editor-ui
# 91/91/0

# 대상의 개정 E1~E3 포함
node --test merge conflict concurrency idempotency integrity resolved-retention editor-ui
# 91/88/3 (E1~E3만 실패)

node --test --test-name-pattern="P2DE-B2" tests/unit/p2-2de-design.test.js  # 89/89
node --test --test-name-pattern="P2DE-B3" tests/unit/p2-2de-design.test.js  # 68/68
node --test --test-name-pattern="P2DE-B4" tests/unit/p2-2de-design.test.js  # 125/125
node --test tests/unit/p2-2-b4-lineage-model.test.js                        # 2/2
```

P1 원본 기준 91/91과 개정 기준 88/91을 혼동하지 않았다. B② 89/89, B③·B③-R 68/68, B④ 계열 125/125, 계보 모델 2/2로 해당 영역의 새 회귀는 없다.

## 3. 항목별 판정

### 3.1 coverage 기반 `complete` — PASS(합성 DOM), G0 미검증

`popup/popup.js:107`은 오직 `result.coverage?.complete === true`일 때만 `complete=true`로 만든다. 근거가 없으면 `complete=false`, `partial:'preview'`가 요청에 들어간다. G마켓과 11번가 추출기는 각각 합성 DOM에서 coverage를 만들며, 정상·불완전 fixture에서 이 분기가 확인된다. `P2DE-D3-POPUP-COMPLETE-NEEDS-EVIDENCE` 및 d3-1 생산자 테스트가 통과했다.

다만 실제 장바구니에서 `coverage.complete`가 참이 되는 비율과 행 누락 여부는 G0 G1·G2·G7 없이는 알 수 없다. 따라서 실제 사이트에 대한 PASS는 선언하지 않는다.

### 3.2 동일 스냅샷·비동기 경합 — PASS(합성 런타임)

팝업은 한 content 응답 객체에서 선택 품목, `seen`, `coverage`, `complete`, `oh`를 만들고(`popup/popup.js:77-108`), `clickGen`이 달라지면 앞선 비동기 해시 결과를 요청으로 만들지 않는다(`:72`, `:98-103`). 두 클릭 테스트는 `items`·`seen`·`oh`가 한 추출 결과에 속하고 세 번째 요청이 없음을 단언하며 통과했다. 실제 MV3 메시지/worker 중단은 미검증이다.

### 3.3 6분류의 invalid/S3 경계 — PASS

`shared/utils.js:626-637`과 독립 probe로 다음을 확인했다.

| 입력 | 결과 |
|---|---|
| 신규 필드 일부 누락 | `invalid/import-fields-incomplete` |
| `seen:null` | `invalid/import-fields-invalid` |
| `complete=false`라도 `seen` 형식 손상 | `invalid/import-fields-invalid` |
| 정상 형식 `complete=false` | S3 `incomplete` |
| `complete=true`, coverage 근거 없음 | S3 `contradiction` |
| 선택 품목과 `seen.selected` 불일치 | S3 `contradiction` |
| 같은 requestId 내용 hash 불일치 | B① `rejected` |

모순 관측은 대응·삭제 근거로 들어가지 않는다. invalid와 S3의 효과가 섞이는 경로를 찾지 못했다.

### 3.4 S3 데이터 보존·해제 — PASS

합성 저장소에 사용자 수정 품명·규격·수량·금액, rev/born, `clockMark`, 관측/creation provenance, 기존 S1 상세와 구형 충돌 검토를 둔 뒤 S3를 제출했다. 품목·사용자 입력·rev·born·clockMark·provenance·기존 S1/충돌 기록은 바이트 값 비교에서 같았다. 허용 변화는 draft seq/updatedAt, done/appliedOps/opResults, 같은 쇼핑몰 `importStatus`/`importWarnings`뿐이었다.

같은 쇼핑몰의 이후 정상 신규 형식 요청이 실제 apply 또는 unchanged가 될 때만 S3가 해제되고, hold는 해제하지 않는다(`shared/coordinator.js:1066-1068`). 다른 쇼핑몰 상태는 건드리지 않는다.

독립 명령:

```powershell
node "$env:TEMP\p2-2d3-verify\d31-probe.js"
# preservation: PASS
```

### 3.5 완료 기록·중복·재시작·100건 한계 — PASS(계약), 알려진 Release 차단 유지

S3는 품목 적용 성공이 아니라 **요청 처리가 영속 완료**됐다는 의미로 done `s:'applied'`와 `importStatus:'incomplete'`를 남긴다. 같은 원문 재전송은 `duplicate + incomplete`를 반환하며 B③ hold의 완료 의미와 일치한다. worker 재시작 뒤 done/opResults 회수도 고정 테스트가 통과한다.

독립 probe에서 이후 101개 요청으로 최초 결과를 `opResults` 상한 밖으로 밀어낸 뒤 같은 요청을 재전송하면 `duplicate`지만 `importStatus`가 없음을 재현했다. 팝업이 이를 "0개 품목을 저장했습니다"로 오표시할 수 있다. 데이터 손실은 없지만 사용자 오인 위험이므로 §14의 P2-2e2 필수·Release 차단 기록은 정확하며 해소로 판정하지 않는다.

### 3.6 팝업 문구 — PASS, 테스트 보강 권고

S3 applied/duplicate 분기는 일반 성공보다 먼저 평가되고 정확히 `장바구니 일부를 읽지 못해 적용하지 않았습니다.`를 오류 스타일로 표시한다(`popup/popup.js:59-65`). 독립 popup 합성 실행에서 같은 문구를 확인했다. invalid, out-of-order, unchanged, 일반 성공은 각기 다른 분기다. `contradiction`도 목록을 적용하지 않았다는 문구 의미와 모순되지 않는다.

고정 테스트에는 이 정확한 문구·분기 자체를 직접 단언하는 테스트가 없어 Low 보강 사항으로 남긴다. P2-2e2에서 opResults 상한 회수까지 함께 고정해야 한다.

### 3.7 이전 요청·hv:2·위장 요청 — PASS(현재 승인 범위)

`OP_CONTENT_FIELDS`에는 신규 필드가 이미 들어 있었고 undefined 필드는 해시 입력에서 제외된다(`shared/utils.js:535-536`). 따라서 저장돼 있던 이전 형식 원문과 h는 바뀌지 않는다. 세 필드가 모두 없는 요청은 legacy 경로를 유지하고, 일부만 있는 요청은 invalid다.

개발 빌드형 위장 요청(coverage/oh는 있으나 신규 세 필드 없음)은 여전히 legacy로 판정될 수 있다. 이는 d3-2 전 별도 결정 사항으로 §14에 정확히 기록됐고 d3-1이 몰래 강화하지 않았다.

### 3.8 테스트 도우미 E10 — PASS, d3-2 전 재검토 필요

`tests/unit/helpers/editor-page.js:266-270`의 `extraction()`은 실제 추출기와 같은 이름의 최소 coverage 필드를 기본으로 붙이고, `coverage:null`이면 근거 없음 fixture를 보존한다. 기존 15개 테스트의 단언은 바뀌지 않았고 origin을 새로 만들지 않았다. 따라서 d3-1에서 원래 동시성·충돌·재시도 목적을 S3로 우회시키지 않는 보정이다.

다만 origin 없는 도우미 품목은 d3-2의 `origin-product-missing` 계약에 걸린다. d3-2 전에는 실제 합성 origin/extracted를 붙이는 별도 승인 변경이 필요하며, E10을 그대로 재사용해 15건을 다시 우회시키면 안 된다.

### 3.9 승인 테스트 수정 3건 — **FAIL (Medium, D31-N1)**

스냅샷 두 테스트의 `clone()` 보정은 교차 realm prototype만 제거한다. 원소·순서·중복·필드 및 `op.items` 품명 비교가 그대로라 검증력 유지로 PASS다.

그러나 `tests/unit/p2-2-identity-r.test.js:401`의 `MISS-8/NEW-M3` 보정은 승인 조건을 충족하지 않는다.

- 첫 요청은 `complete:true`지만 coverage가 없다.
- item에는 origin이 없고, `seen`은 `selected:false`다.
- 따라서 `importFormOf` 결과는 정상 적용이 아니라 S3 `contradiction`이다.
- 실측 첫 hash는 `s256:aizECZa9xnxZ1nXE2Xc5MtAYJ5y8UiNrl_lczViDrWo`; `complete:false`와 `seen:[]` 변형은 서로 다른 hash이며 B①이 먼저 `rejected/conflicting-duplicate`로 막는다.
- 즉 세 hash가 다르고 원 완료 기록이 유지되는 것은 맞지만, 첫 요청이 실제 품목 적용 경로라는 단언은 없다. 테스트는 S3로 **우연히 통과**한다.

§14도 이 사실을 `docs/storage-design.md:2732-2740`에 기록한다. 다른 실제 적용 경로 충돌 테스트 7건은 유지되어 제품 hash 계약 자체의 회귀는 발견되지 않았지만, 사용자가 이 테스트에 지정한 "형식 오류·S3로 우연히 통과하지 않음" 조건을 위반한 고정 테스트 공백이다. 적용 경로에서 requestId 변형 격리를 증명한다는 이름·목적과 실제 전제가 다르므로 Medium으로 판정한다.

필수 수정 테스트:

1. 첫 item에 계약형 origin을 넣는다.
2. `seen`의 같은 origin을 `selected:true`로 둔다.
3. `coverage.complete:true`를 넣고 첫 결과가 S3가 아닌 실제 적용임을 단언한다.
4. draft에 품목이 실제 반영되고 `importStatus`가 없음을 단언한다.
5. 두 변형은 `rejected/conflicting-duplicate`, 원 done/h 불변, 품목/사용자 데이터 불변을 단언한다.

이 결함은 제품 코드 결함 발견이 아니라 **승인 테스트의 검증 공백**이지만, 고정 테스트를 구현 게이트로 쓰는 현재 단계에서는 다음 단위 전에 고쳐야 한다.

### 3.10 `origin-product-missing` — PASS(계약), 구현은 d3-2 미완성

`origin-product-missing`은 §13 허용 목록에 있고, 기존 origin 없는 품목의 `legacy-unmatched`와 새 관측 품목의 식별 증거 부재를 구분한다(`docs/storage-design.md:2458-2461`). 고정 테스트는 S1 원문에 이름·수량·금액·옵션·source를 보존하고 기존 품목/사용자 입력을 바꾸지 않을 것을 요구한다. 현재 19개 d3-1 표적 실행은 18 PASS/1 FAIL이며 이 1건이 정확히 d3-2 소유다. d3-1에서 앞당겨 구현하지 않은 것은 범위 준수다.

### 3.11 전체 회귀와 기준 — PASS(숫자·ID), 전체 통합은 미완성

필수 3회 수치, d3-0 84건과의 6 감소·1 증가, 공식 98 밖 9건, P1 원본/개정 분리, B②~B④ 회귀를 모두 직접 재현했다. 현재 79건과 알려진 H4/P2-2e2를 포함해 전체 통합 테스트는 미완성이다. 의도 밖 PASS 19건은 계속 FAIL이므로 해결로 오계산하지 않았다.

### 3.12 G0 및 변경 범위 — PASS(표시), G0 미완료

문서는 실제 `coverage.complete` 비율을 검증했다고 과장하지 않고 G0 G1(행 구조), G2(중첩·숨김 행), G7(수량·옵션 표시)을 d3-2 전 필수로 둔다. 실제 DOM, CAS, 다중 MV3 worker, 실제 browser storage 원자성, quota는 미검증이다. 제품 변경 범위는 승인된 세 파일뿐이다.

## 4. 새 지적과 남은 조건

| ID | 심각도 | 판정 | 근거 | 담당/기한 |
|---|---|---|---|---|
| D31-N1 | **Medium** | 미해소 | `MISS-8/NEW-M3` 첫 요청이 실제 적용이 아니라 S3 contradiction인데 테스트가 hash 선행 거부로 통과 | d3-1 테스트 고정 재수정, d3-2 승인 전 |
| D31-L1 | Low | 보강 | 팝업 S3 정확 문구/다른 상태 비표시를 고정 테스트가 직접 단언하지 않음; 독립 합성 실행은 PASS | P2-2e2 전 |
| 기존 opResults 상한 | Medium/Release 차단 | 알려진 미해소 | 101건 뒤 duplicate에서 `importStatus` 소실 및 성공 오표시 재현 | P2-2e2 |
| G0 G1·G2·G7 | 구현 전 필수 | 미검증 | 실제 쇼핑몰 coverage 근거·비율 미확정 | d3-2 착수 승인 전 수동 G0 |
| `origin-product-missing` | d3-2 소유 | 예상 실패 | 19 표적 중 유일한 FAIL | d3-2 |

## 5. 종합 판정

### d3-1 판정: **FAIL**

제품 구현의 6분류, S3 fail-closed 보존, 동일 스냅샷, 팝업 안내, hv:2 호환에서는 새 High/Medium 제품 결함을 찾지 못했다. 그러나 사용자 지정 검증 조건이 명시적으로 금지한 S3 우연 통과가 승인 수정 테스트 `MISS-8/NEW-M3`에 남아 있고, 이를 Medium 테스트 게이트 결함(D31-N1)으로 판정했다. 사용자 규칙상 새 Medium이므로 d3-1을 PASS/CONDITIONAL PASS로 올릴 수 없다.

### 전체 통합 테스트

**미완성(전체 PASS 아님).** 3회 모두 `1199/1120/79`이고, H4/P2-2e2와 d3-2~d3-5·e1/e2 소유 실패가 남는다. CAS·실제 MV3·quota·실제 브라우저 저장 원자성은 미검증이다.

### 다음 단계 전제

1. D31-N1을 실제 적용 경로 fixture와 효과 단언으로 수정하고 독립 재검증할 것.
2. G0 G1·G2·G7을 G마켓·11번가 각각 수동 점검하고 실제 coverage 근거를 기록할 것.
3. 이전 형식 위장 강화안, E5~E9 개별 변경, E1·E2 S1 원문 보존 단언의 승인/소유 단계를 확정할 것.
4. `origin-product-missing`을 d3-2에서 fail-closed S1로 구현할 것.

**d3-2 착수 전 조건 충족 여부: G0(G1·G2·G7) 미완료 및 D31-N1 Medium 테스트 공백으로 아니오.**
