# P2-2 B④-R Codex 독립 재검증 보고서

- 검증일: 2026-11-19 (Asia/Seoul)
- 기준: `0a6a59408e1435e729e3e9021d7c525bfd3eb5b5`
- 대상: `cf54cccfdf33a64c5038df9a1d7907d650fcd086`
- 실제 서비스·브라우저: 실행하지 않음

## 1. Git 상태와 범위

`git merge --ff-only monmi0817-tech/feat-p2-2-identity`를 한 번 실행했고 권한 오류 뒤 승인 범위에서 같은 명령을 재실행하여 fast-forward했다. 대상은 `797397b`(테스트 추가), `07f7b10`(coordinator 3줄·utils 의미 검증 7줄), `cf54ccc`(설계 기록)이다.

```powershell
git rev-parse HEAD
# cf54cccfdf33a64c5038df9a1d7907d650fcd086
git diff --name-status 0a6a594..cf54ccc
git diff --exit-code 797397b..cf54ccc -- tests
```

변경 파일은 `docs/storage-design.md`, `shared/coordinator.js`, `shared/utils.js`, `tests/unit/p2-2de-design.test.js`뿐이다. `store`, `editor`, `popup`, `manifest`, content/background, 저장 namespace·journal·잠금·자동 삭제는 바뀌지 않았다. `797397b`는 기존 파일 끝에 112줄을 추가했으며 이후 tests diff는 비어 있다.

## 2. 테스트 결과

### 2.1 전체 3회

```powershell
npm.cmd test
```

| 회차 | 전체 | 통과 | 실패 | 실패 이름 집합 |
|---|---:|---:|---:|---|
| 1 | 1099 | 1046 | 53 | 동일 |
| 2 | 1099 | 1046 | 53 | 동일 |
| 3 | 1099 | 1046 | 53 | 동일 |

세 회차의 실패 이름은 대상 전 53건과 동일하고, 기존 정규화 방식 SHA-256은 `999fe1a016ad6b88f36e33672b301855a7aae0e389434b9daec3bdbc2da97f88`로 유지된다. 공식 98건(SHA-256 `764481120a6e65ae0fd6fbede01d3a4328f72d7957580b4b12a7162df4f9e5eb`) 대비 새 실패는 0건이다. 감소 45건은 기존 B③ 해결 16건, 기존 의도 밖 PASS 19건, B④ 해결 10건으로 분류가 유지되며 새 의도 밖 PASS는 없다.

### 2.2 단독 회귀

```powershell
node --test --test-name-pattern "P2DE-B4R-" tests/unit/p2-2de-design.test.js
# 19/19
node --test --test-name-pattern "P2DE-B4-|P2DE-B3-EDITOR-ADD-NO-PROVENANCE" tests/unit/p2-2de-design.test.js
# 41/41
node --test --test-name-pattern "P2DE-B2-" tests/unit/p2-2de-design.test.js
# 89/89
node --test tests/unit/merge.test.js tests/unit/conflict.test.js tests/unit/concurrency.test.js tests/unit/idempotency.test.js tests/unit/integrity.test.js tests/unit/resolved-retention.test.js tests/unit/editor-ui.test.js
# P1 91/91
```

B③·B③-R 묶음은 90건 중 89 통과, 알려진 `P2DE-H4-OBSERVATION-ORDER-POPUP` 1건만 실패했다. 따라서 전체 통합 테스트는 PASS가 아니다.

## 3. 필수 항목별 판정

### 3.1 B4-N1 사용자 식별 정보 소실 차단 — PASS

`shared/coordinator.js:145-169`의 `restorationOf`는 tombstone에 group이 있는데 incoming `shipping`이 plain object가 아니면 `restore-base-missing`으로 전체 거부한다. ABSENT·null·array·string 네 반례에서 품목, 사용자 입력, rev/born/seq, tombstone, 충돌·백업·Q1이 불변이고 invalid 종결만 추가됨을 확인했다. 정상 `shipping` 객체에 group만 없으면 대조 테스트가 기존처럼 group을 복원한다.

재현: `node --test --test-name-pattern "P2DE-B4R-N1-SHIPPING-CONTAINER" tests/unit/p2-2de-design.test.js`.

### 3.2 B4-N2 손상 tombstone 거부 — **부분 PASS, 새 Medium 결함**

`shared/utils.js:543-559`는 (a) `hadMeta`와 origin/extracted/group 실제 존재 일치, (b) `patch/editor-add`, `import/popup-import` 생성 쌍, (c) `itemBorn < deletedSeq`를 검사한다. 승인된 8개 모순은 모두 `restore-base-missing`으로 전체 거부하며 자동 보정·이전 후보 선택은 없다.

그러나 같은 계열 독립 탐색에서 **B4R-N3**을 발견했다. `isCreationRecord`는 `createdSeq`가 정수인지밖에 보지 않고 tombstone의 `itemBorn`과 동일한 세대인지 검증하지 않는다. 다음 명령에서 `itemBorn=5`, `deletedSeq=9`인데 `createdSeq=-1,0,4,5,8,9,10`이 모두 creation 및 tombstone 유효로 판정됐다.

```powershell
node -e "global.self=global; require('./shared/utils.js'); const base={itemBorn:5,deletedSeq:9,deletedBy:{requestId:'r',opType:'patch',cause:'editor-delete'},hadMeta:false,metaSchema:1,source:'G마켓',origin:null,extracted:null,group:null,provenance:null}; for(const n of [-1,0,4,5,8,9,10]){const t={...base,creation:{requestId:'c',opType:'patch',channel:'editor-add',createdSeq:n,metaSchema:1}}; console.log(n,HelperUtils.isCreationRecord(t.creation),HelperUtils.isTombstoneEntry(t));}"
# 모든 행: true true
```

이는 §14-3-1 E-M의 “`createdSeq`가 `itemBorn`과 같은 세대” 조건과 §14-7-21의 신뢰 생성 증거 계약을 위반한다. 손상 creation이 복원 품목으로 승계되어 이후 직접 추가 증거처럼 보일 수 있으므로 Medium이다. 최소 수정은 tombstone 검증 시 `creation === null || creation.createdSeq === itemBorn`을 강제하고, 음수·삭제 이후·다른 세대 대조 및 전체 불변 테스트를 추가하는 것이다.

### 3.3 유효 tombstone 정상 복원 — PASS

hadMeta, 무메타, `patch/editor-add`, `import/popup-import` 네 대조가 모두 applied다. 승인 수정으로 정상 이전 형식을 오탐 거부하지 않았다. 단 3.2의 세대 일치 결함을 고친 뒤 `createdSeq===itemBorn`인 대조를 유지해야 한다.

### 3.4 다중 품목 전체 거부 원자성 — PASS

두 품목 중 하나의 tombstone만 모순인 `P2DE-B4R-N2-MULTI-ONE-CORRUPT`에서 어느 품목도 복원되지 않았다. `applyResolve`는 모든 `restorationOf` 계획을 먼저 검증한 뒤 적용하므로 부분 적용이 없다.

### 3.5 거부 요청 데이터 보존 — PASS(승인 반례), B4R-N3 보완 필요

승인 반례들은 품목·사용자 입력·revs·born·seq·충돌 의미 정보·tombstone·백업·Q1을 보존하고 `done/opResults=invalid`, `appliedOps` 미추가를 확인한다. 다만 B4R-N3 손상 creation은 거부되지 않고 증거로 수용될 수 있으므로 모든 손상 tombstone에 대한 계약은 아직 완결되지 않았다.

### 3.6 ensureGen 이관 구분 — PASS

`P2DE-B4R-ENSUREGEN-DISTINCT`에서 gen이 있는 현재 형식 기록은 거부 전후 bytes가 동일하다. gen 없는 기록은 B① 계약대로 `v/gen/gen0/mig`만 추가되고 items 등 의미 정보와 사용자 품목은 불변이다. 이 결정적 이관은 B④ 복원 적용이 아니다.

### 3.7 Y1 재발 — PASS

`P2DE-B4-PATH2-IMPORT-CAUSE-NO-TRANSFER`가 import-replace tombstone의 관측 provenance를 승계하지 않고 다음 가져오기를 S1 보류로 만든다. editor-delete·resolve-delete는 신뢰 조건을 통과한 경우에만 provenance를 승계한다.

### 3.8 B② 백업·복원 회귀 — PASS

B② 89/89. 결정적 백업, phase1, baseRevs·backupDigest, meta-conflict, 규칙 A, 응답 유실·실패 주입이 유지됐다. `P2DE-B4-BACKUP-COMPAT`도 tombstone을 소비·변경하지 않는다.

### 3.9 B③-R 혼합 보류 회귀 — PASS

혼합 provenance의 새 관측 누락·같은 관측·모두 포함·오래됨·양쪽 무시각 조합은 모두 전체 hold이고, 사용자 입력·provenance·rev가 보존된다. 전체 provenance 없음은 P1 호환, 전체 있음은 기존 B③ 판정이다. 알려진 H4 Excel 단언만 별도 실패한다.

### 3.10 quota 안전 실패 — PASS(합성), 실제 런타임 미검증

`P2DE-B4-QUOTA-FAIL-CLOSED`에서 tombstone 포함 draft set 실패 시 삭제·tombstone·done이 모두 남지 않고 요청은 blocked/pending이다. 305개/305 entry 측정은 약 159,601 bytes, entry당 약 523 bytes였으며 자동 삭제는 없다. 실제 브라우저 quota 경계는 실행하지 않아 미검증이다.

### 3.11 테스트 검증력 — PASS(승인 범위), B4R-N3 누락

`0a6a594..797397b`는 기존 기대 변경 없이 19건 추가, `797397b..cf54ccc -- tests`는 비어 있다. N1 4개 실패+1 대조, N2 8개 실패+4 대조, 다중 1, ensureGen 1로 승인 결함에는 유효하다. 다만 creation `createdSeq` 경계/세대 일치가 빠져 B4R-N3을 잡지 못한다.

### 3.12 전체 3회·기준 비교 — PASS(재현성), 통합 PASS 아님

세 회차 모두 1099/1046/53, 실패 이름 동일, 예상 밖 실패 0. P1 91/91, B② 89/89, B④ 41/41, B④-R 19/19이다. 숫자 안정성은 구현 완결성을 의미하지 않으며, 독립 반례 B4R-N3은 기존 테스트 공백에서 발견됐다.

### 3.13 B④ 전체 재판정 — FAIL

이전 보고서 3.1~3.17 중 B4-N1과 승인된 B4-N2 축은 해소됐다. 세 삭제 경로 원자 기록, 원인/source/식별 메타/세대 검증, 다중 원자 거부, provenance 분리, REBASE, B② 호환, Y1, hv:2, quota fail-closed, 범위 준수 판정은 유지한다. 그러나 신뢰 생성 증거의 세대 일치가 여전히 검증되지 않으므로 B④ 증거 모델 전체는 완료되지 않았다.

## 4. 남은 지적과 이관

| 항목 | 심각도 | 담당 |
|---|---|---|
| B4R-N3: creation.createdSeq가 itemBorn과 다른/음수/삭제 이후여도 신뢰 tombstone으로 수용 | Medium | **B④-R 후속 수정·독립 재검증** |
| 정상 S1이 있어도 Excel 생성되는 H4 | High(통합) | P2-2e2 |
| CAS 부재·동시 MV3 worker·실제 multi-key set 원자성·실제 quota | 미검증 | Release 전 실제 브라우저 점검 |
| 품목 대응·실제 삭제 판정·배송 그룹 대응 | High(통합) | P2-2d3 + G0 |
| S1 정식 해결 화면 | Medium(통합) | P2-2e1 |
| Excel Q1/Q3·경쟁 조건 | High(통합) | P2-2e2 |

G0 실제 쇼핑몰 DOM은 수동 점검 전이며 상품 행·중첩·숨김·배송 그룹 근거를 확정하지 않았다. 실제 서비스와 브라우저를 실행하지 않았으므로 CAS/MV3/quota 보장은 주장하지 않는다.

## 5. 최종 판정

### B④-R(=B④ 전체): **FAIL**

B4-N1과 승인된 B4-N2 수정은 재현·대조·회귀를 통과했다. 그러나 신뢰 생성 기록의 세대 조건을 검사하지 않는 B4R-N3 Medium이 새로 확인됐다. 사용자 규칙상 B④ 범위의 새 Medium 결함이므로 PASS 또는 CONDITIONAL PASS가 불가능하다.

### 전체 통합 테스트: **미완성(전체 PASS 아님)**

3회 모두 1099/1046/53이며 알려진 H4(P2-2e2)를 포함한 53건이 남는다. CAS·실제 MV3·quota는 미검증이고, P2-2d3·P2-2e1·P2-2e2 및 G0 항목은 위 표대로 이관한다.

B①~B④ 종합 보고 진행 가능: 아니오(B4R-N3 Medium 생성 증거 세대 불일치 수용을 B④에서 수정·재검증해야 함)
