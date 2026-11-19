# P2-2 B④-R3 Codex 독립 재검증 보고서

- 검증일: 2026-11-19 (Asia/Seoul)
- 기준: `9197f92ff...` (B④-R2 FAIL 보고서 포함)
- 대상: `f3c334b229d9a7a0ec58e08e65477dfc35030e3a`
- 실제 서비스·브라우저: 실행하지 않음

## 1. Git 상태와 범위

초기 기준과 clean 상태를 확인했다. 일반 권한의 fast-forward는 `ORIG_HEAD.lock` 권한 오류로 변경 없이 실패했고, 허용된 동일 명령을 권한 상승으로 한 번 재실행하여 대상까지 fast-forward했다. 대상 diff는 다음 네 파일뿐이다.

```powershell
git rev-parse HEAD
# f3c334b229d9a7a0ec58e08e65477dfc35030e3a
git diff --stat 9197f92..f3c334b
# docs/storage-design.md                   |  66 +
# shared/utils.js                          |   5 +
# tests/unit/p2-2-b4-lineage-model.test.js | 267 +
# tests/unit/p2-2de-design.test.js         |  63 +
git diff --exit-code c6bd815..f3c334b -- tests
# 출력 없음
```

`abddc65`는 기존 설계 테스트 파일에 63줄을 추가했고 삭제·변경은 없다. `c6bd815`는 참조 모델 파일을 새로 추가했으며 이후 테스트 diff는 비어 있다. 제품 변경은 `shared/utils.js` 5줄뿐이다. store/editor/popup/manifest, 저장 형식, 키 namespace, journal, 잠금, 자동 삭제는 바뀌지 않았다.

## 2. 전체 및 소유 테스트

### 2.1 전체 반복

```powershell
npm.cmd test
```

| 회차/조건 | 전체 | 통과 | 실패 | duration_ms | 비고 |
|---|---:|---:|---:|---:|---|
| 순차 1 | 1,167 | 1,114 | 53 | 335,368.8019 | 기준과 일치 |
| 병렬 부하 A | 1,167 | 1,113 | 54 | 339,005.7660 | autosave:51 추가 실패 |
| 병렬 부하 B | 1,167 | 1,114 | 53 | 341,167.9346 | 기준과 일치 |
| 순차 2 | 1,167 | 1,114 | 53 | 358,418.9319 | 기준과 일치 |

따라서 개발 보고의 정상 회차 `1167/1114/53`을 세 번 재현했지만 모든 실행이 동일하다는 주장은 할 수 없다. 병렬 부하 한 회차에서 autosave가 추가로 실패했다. 정상 53건 집합은 이전 B④-R2 기준과 동일하고 정규화 SHA-256은 `999fe1a016ad6b88f36e33672b301855a7aae0e389434b9daec3bdbc2da97f88`이다. 공식 98건 SHA-256 `764481120a6e65ae0fd6fbede01d3a4328f72d7957580b4b12a7162df4f9e5eb` 대비 새 제품 실패는 없고, 기존 의도 밖 PASS 19건의 분류 변화도 없다.

설계 파일 단독은 642/631/11이었다. H4 `P2DE-H4-OBSERVATION-ORDER-POPUP`의 Excel 차단 단언을 포함한 미구현 테스트이므로 전체 통합 상태는 PASS가 아니다.

### 2.2 회귀 묶음

```powershell
node --test tests/unit/merge.test.js tests/unit/conflict.test.js tests/unit/concurrency.test.js tests/unit/idempotency.test.js tests/unit/integrity.test.js tests/unit/resolved-retention.test.js tests/unit/editor-ui.test.js
# 91/91
node --test --test-name-pattern="P2DE-B2" tests/unit/p2-2de-design.test.js
# 89/89
node --test --test-name-pattern="P2DE-B3" tests/unit/p2-2de-design.test.js
# 68/68
node --test --test-name-pattern="P2DE-B4" tests/unit/p2-2de-design.test.js
# 125/125
node --test tests/unit/p2-2-b4-lineage-model.test.js
# 2/2
```

P1 91, B② 89, B③·B③-R 68, B④ 계열 125, 모델 2가 모두 통과했다. B④ 계열 125는 기존 B④/B④-R/B④-R2와 신규 B④-R3 8건을 함께 포함한다.

## 3. B④-R3 계보 검증

### 3.1 B4R2-N1 재발 여부 — PASS

독립 P/Q/R 반례(최초 P, 중간 Q, 최신 R이 Q를 건너뛰어 P를 부모로 주장)를 같은 생성 증거/다른 생성 증거와 중간 삭제 세대가 현재 세대보다 작음/같음의 네 조합으로 재실행했다. 수정 전 4건은 적용됐지만 대상에서는 모두 `invalid/restore-base-missing`이며 품목·사용자 입력·rev·seq·충돌 의미 정보·tombstone·백업·Q1이 보존되고 applied 기록이 없다. 다중 품목 중 하나만 손상된 경우도 전체 거부한다.

```powershell
node --test --test-name-pattern="P2DE-B4R3" tests/unit/p2-2de-design.test.js
# 8/8
```

근거: `shared/utils.js:590-613`, 특히 `matches[0] !== index - 1` 검사(`:605`)와 중간 삭제 세대 검사(`:607-608`), 재현·대조 `tests/unit/p2-2de-design.test.js:5914-5965`.

### 3.2 직전 삭제 기록 검증 — PASS

제품은 복원 증거 `(fromItemBorn, fromDeletedSeq)`의 정확히 하나인 선행 기록을 찾은 뒤 그 위치가 현재 기록의 바로 전 위치인지 요구한다. 또한 근거 삭제 세대와 현재 `itemBorn` 사이에 다른 정수 삭제 세대가 있으면 손상으로 판정한다. 즉 위치 조건과 세대 조건을 모두 적용한다. 자동 보정이나 다른 후보 선택은 없다.

두 번째 조건은 정상 정렬 목록에서는 첫 조건과 일부 겹치지만, 순서가 손상된 목록에 존재하는 세대 개입도 거부하는 방어다. CAS나 저장 원자성 보장은 이 순수 판정 함수의 범위가 아니다.

### 3.3 중간 세대 건너뛰기 — PASS

동일/상이 creation, 중간 삭제 세대 `<`/`=` 현재 세대, 다중 품목 일부 손상 모두 거부했다. 참조 모델의 B3/B4, swap/dup/drop 계열과 별도 무작위 모델에서도 건너뛰기·중복·순서 역전이 포함됐다. 같은 seq를 이용해 오래된 부모를 선택하는 우회도 관찰되지 않았다.

### 3.4 정상 같은 세대 처리 — PASS

직접 부모를 매번 가리키는 3세대 계보는 정상 적용됐다. 가져오기 교체가 복원 품목을 지우고 같은 처리에서 같은 id를 새로 만든 경우, 직전 삭제 세대와 새 생성 세대가 같고 새 기록에 restoration이 없는 정상 경로도 적용됐다. 따라서 사용자 결정의 “정상 같은 세대 가져오기 교체 유지”를 과잉 차단하지 않는다.

### 3.5 참조 모델 독립성 — PASS(범위 제한)

참조 파일은 제품의 `latestTombstoneOf`, `isTombstoneEntry`, creation/restoration validator를 import해 기대값을 만들지 않는다. `refEntryOk`와 `refLatest`를 파일 안에서 다시 구현하고 제품 함수는 비교 대상 B로만 호출한다(`tests/unit/p2-2-b4-lineage-model.test.js:11-90,168-198`). 계약의 exact-key, Q3/Q5, L1/L3/L4, 직전 부모 규칙을 독립 함수로 표현했다.

다만 참조 구현의 제어 흐름과 조건식이 제품과 매우 유사하다. 특히 부모 match 수집, `parentIndex`, 중간 세대 scan(`:73-86`)은 같은 계약을 같은 방식으로 옮겼으므로 공통 오독 가능성이 0은 아니다. 따라서 이를 단독 완전 증명으로 보지 않고 직접 반례, 조정자 표본, 별도 무작위 oracle과 결합했다.

### 3.6 전수 범위와 별도 교차 검증 — PASS(명시 범위)

```powershell
node --test tests/unit/p2-2-b4-lineage-model.test.js
# generated=380050 executed=379700 excluded=350 mismatches=0
# resolveSample executed=44 mismatches=0
```

380,050개 중 제외 350개는 “선행 기록이 없는데 prev를 요구한 v1”과 “missing v1”이 동일 의미인 중복이다. A 계열은 기록 1~2, 작은 세대 0..3, 생성 5종, 복원 4종, v1/v2, provenance·draft seq 경계를 다룬다. B 계열은 기록 3~4, 연속/간격 세대, 직전/건너뛰기/누락, swap/dup/drop을 다룬다(`:114-164`). 사용자 지정 작은 범위에는 부합한다.

별도 inline Node 교차 검증은 제품과 다른 방식으로 “현재 기록의 배열상 직전 entry를 직접 부모 후보로 삼고 참조 pair의 유일성을 확인”하는 seeded 무작위 oracle을 사용했다. 기록 1~7, 세대 약 0~20, skip/duplicate/delete/adjacent-swap 100,000건에서 valid 43,439, corrupt 56,561, 불일치 0이었다. 이 교차 검증도 개별 entry 형식 검증에는 기존 validator를 사용했으므로 계보 선택 독립 검증이지 모든 필드 validator의 완전 검증은 아니다.

기록 5개 이상 전체 조합, 큰 수 경계, 악의적 임의 객체, 실제 저장 데이터 전체는 탐색 범위 밖이다. 보고서와 §14가 이 한계를 명시하므로 과장된 완전 검증 주장은 없다.

### 3.7 실제 처리 경로 표본 44건 — PASS

유효 16, 손상 16, 수정 전 B4R2-N1 불일치군 120개 중 6, 다중 품목 6을 실제 `DraftStore.submit(resolve)` 경로로 실행했다(`tests/unit/p2-2-b4-lineage-model.test.js:201-266`). 결과 status와 승계된 creation/restoration/관측 provenance가 모델 예측과 모두 일치했다. 다중 일부 손상도 전체 거부했다. 표본 44는 전수 조정자 경로 검증이 아니며 그처럼 표현하지 않는다.

### 3.8 기존 B④ 계약과 데이터 보존 — PASS

B④ 계열 125/125와 P1/B②/B③ 묶음이 통과했다. B4-N1 배송 컨테이너, B4-N2 형식·의미 일관성, B4R-N3 반복 계보, v1/v2, 최초 세대 연속성, Y1(import-replace provenance 비승계), 여러 품목 전체 거부가 유지된다. 거부 fixture는 품목·사용자 입력·rev·seq·born·충돌 의미 정보·삭제 기록·백업·Q1 및 applied 부재를 비교한다. gen 없는 충돌은 허용된 `v/gen/gen0/mig` 이관만 발생하며 gen이 있는 현재 형식은 불필요하게 바뀌지 않는다.

### 3.9 테스트 고정과 변경 범위 — PASS

`git show --stat abddc65`는 기존 파일 +63/−0, `git show --stat c6bd815`는 새 파일 +267/−0이다. `git diff --exit-code c6bd815..f3c334b -- tests`는 비어 있다. 구현 커밋은 `shared/utils.js`만 바꿨고 승인 밖 저장 형식·제품 파일 변경은 없다.

### 3.10 실패 기준·의도 밖 PASS·회귀 — PASS(통합 미완성)

정상 세 회차의 53건은 이전 53과 동일하다. 공식 98 대비 신규 실패 0이며 감소 상태는 이전 분류(B③ 해결 16, 의도 밖 PASS 19, B④ 해결 10)를 유지한다. 새 의도 밖 PASS는 없다. H4 Excel 단언은 여전히 실패한다. 기능 회귀 묶음 수치는 §2.2와 같다.

## 4. autosave.test.js:51 간헐 실패

### 4.1 재현 결과

전체 테스트를 두 개 동시에 실행한 병렬 부하 회차 하나에서 다음 테스트가 추가 실패했다.

`저장: 저장 실패를 감지해 안내하고, 다시 시도하면 저장된다` (`tests/unit/autosave.test.js:51`)

테스트는 재시도 클릭 뒤 고정 `sleep(50)`만 기다리고 곧바로 “자동 저장됨” 문구를 단언한다. 실패 위치는 그 UI 단언이며, 다음 줄의 저장 데이터 단언에는 도달하지 않았다.

추가 검증:

```powershell
# 대상 테스트 단독 반복
1..20 | % { node --test --test-name-pattern='저장 실패' tests/unit/autosave.test.js }
# 20/20, 실패 0

# 모델 전수 파일과 같은 runner에 함께 넣어 반복
1..10 | % { node --test --test-name-pattern='P2DE-B4-LINEAGE-MODEL|저장 실패' tests/unit/p2-2-b4-lineage-model.test.js tests/unit/autosave.test.js }
# 10/10, 실패 0
```

별도 inline 계측은 정상 100회, 모델 프로세스 3개 동시 부하 200회, 외부 CPU busy loop 3개 부하 200회에서 50ms 시점 UI 지연 0·저장 데이터 누락 0이었다. 실제 실패 회차는 단언에서 중단되어 그 순간 저장 데이터 자체를 직접 관찰하지 못했다. 따라서 “모든 부하에서 안정”이나 “실패 순간 데이터 보존을 직접 입증”했다고 주장하지 않는다.

### 4.2 원인 분류 — C, Low, 테스트 담당

- A(실제 저장 데이터 손실): 증거 없음.
- B(제품 저장 상태 관리 결함): 코드상 저장 성공 처리와 `lastError` 해제/UI emit이 같은 완료 경로에 있고, 독립 계측에서 불일치가 없으므로 현재 증거로는 해당하지 않음.
- **C(고정 대기 시간 타이밍 문제): 가장 부합.** 전체 병렬 부하에서만 1회 50ms 안에 완료되지 않았고 단독·모델 동시 반복에서는 재현되지 않았다.

심각도는 **Low**다. B④-R3 계보 기능이나 데이터 보존 계약을 바꾸지 않지만 전체 suite 신뢰성을 낮춘다. 테스트 담당 단계에서 고정 `sleep(50)`을 최대 3초 이내의 조건 기반 대기(저장됨 또는 명확한 terminal error)로 바꾸고, UI 상태뿐 아니라 저장 데이터와 `beforeUnload=false`를 함께 단언해야 한다. 이번 검증에서는 제품·테스트를 수정하지 않았다.

## 5. 남은 위험과 이관

| 항목 | 상태/심각도 | 담당 |
|---|---|---|
| H4 Excel 차단 단언 | 미구현, 전체 통합 실패 유지 / 기존 High 계약 | P2-2e2 |
| 정상 S1·Q1 및 해결 UI | 단계 이관 | P2-2e1/e2 |
| 안전한 품목 대응·G0 기반 삭제 판정 | 단계 이관 | P2-2d3 + G0 수동 점검 |
| CAS 없는 여러 페이지/SW 경쟁 | 미검증 런타임 위험, 보장하지 않음 | 실제 MV3 통합 검증 |
| 실제 chrome.storage set 원자성·quota | 브라우저 미실행으로 미검증 | 실제 MV3·quota 주입 검증 |
| 실제 쇼핑몰 DOM/식별 근거 | 미검증 | G0 수동 점검 |
| 모델 탐색 범위 밖 계보 | 알려진 검증 한계 | 후속 property/fuzz 검증 |
| autosave 고정 50ms | C형 간헐 테스트 결함, Low | 테스트 안정화 단계 |

CAS·실제 MV3·quota·G0를 검증했다는 주장은 하지 않는다. B④-R3 수정은 순수 계보 판정 5줄이며 이 미검증 범위를 넓히거나 새 저장 보장을 주장하지 않는다.

## 6. 최종 판정

- **B④-R3(=B④ 전체) 기능 판정: PASS.** 직전 삭제 기록 위치·세대 조건, 건너뛰기 차단, 정상 같은 세대 처리, 다중 전체 거부와 데이터 보존을 직접 반례·기존 125건·모델 전수·독립 무작위 10만건으로 확인했다. 새 High/Medium 제품 결함은 발견하지 못했다.
- **autosave 위험: C형 테스트 타이밍 문제, Low.** 병렬 전체 실행에서 1회 재현됐으므로 무시하지 않되, 현재 증거상 저장 데이터 손실이나 B④-R3 제품 결함으로 분류하지 않는다.
- **전체 통합 테스트: PASS 아님.** 정상 회차도 53건이 실패하고 H4 Excel 단언이 포함된다.
- **남은 구현/검증:** P2-2d3·P2-2e1·P2-2e2, G0, 실제 MV3/CAS/quota, autosave 테스트 안정화.

B①~B④ 종합 보고 진행 가능: 예
