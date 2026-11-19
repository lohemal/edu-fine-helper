# P2-2 B④-R2 Codex 독립 재검증 보고서

- 검증일: 2026-11-19 (Asia/Seoul)
- 기준: `77ca8e355f4c2410e9e9a57a79599821db6342d9`
- 대상: `3273dc5b62407cdf30ee4bd2fa336eb4b7ccd554`
- 실제 서비스·브라우저: 실행하지 않음

## 1. Git 상태와 범위

초기 HEAD와 clean 상태를 확인한 뒤 `git merge --ff-only monmi0817-tech/feat-p2-2-identity`를 한 번 실행했다. 일반 권한 실행은 `ORIG_HEAD.lock` 권한 오류로 변경 없이 실패했고, 허용된 동일 명령을 권한 상승으로 한 번 재실행하여 `3273dc5`까지 fast-forward 했다. 대상 이력은 `dab6265`(계약), `ffe776f`(테스트), `f233986`(구현), `3273dc5`(기록)이다.

```powershell
git rev-parse HEAD
# 3273dc5b62407cdf30ee4bd2fa336eb4b7ccd554
git diff --name-status 77ca8e3..3273dc5
git diff --exit-code ffe776f..3273dc5 -- tests
```

변경 파일은 `shared/utils.js`, `shared/coordinator.js`, `tests/unit/p2-2de-design.test.js`, `docs/storage-design.md`뿐이다. `store`, `editor`, `popup`, `manifest`, content/background, 새 namespace·journal·잠금·자동 삭제·마이그레이션은 변경되지 않았다. 구현 후 테스트 diff는 비어 있다.

## 2. 테스트 결과

### 2.1 전체 3회

```powershell
npm.cmd test
```

| 회차 | 전체 | 통과 | 실패 | duration_ms |
|---|---:|---:|---:|---:|
| 1 | 1157 | 1104 | 53 | 314322.7279 |
| 2 | 1157 | 1104 | 53 | 344050.7232 |
| 3 | 1157 | 1104 | 53 | 331428.2242 |

세 회차 수치와 실패 ID 집합은 동일했다. 현재 53건은 B④-R 보고서의 53건과 같고 정규화 SHA-256은 `999fe1a016ad6b88f36e33672b301855a7aae0e389434b9daec3bdbc2da97f88`로 유지된다. 공식 98건 밖 신규 실패는 없다.

공식 기준은 과거 보고서의 값을 인용하는 데 그치지 않고, `f01bd5a`를 `%TEMP%\b4r2-official-baseline`에 `git archive`로 별도 추출하여 같은 네 파일의 `✖` 이름을 시간 제거·최초 등장 순서·LF 결합 방식으로 다시 계산했다. 결과는 정확히 98건, SHA-256 `764481120a6e65ae0fd6fbede01d3a4328f72d7957580b4b12a7162df4f9e5eb`였다. 임시 추출물은 확인 후 삭제했다. 공식 98 대비 새 실패는 0이고 감소 45의 기존 분류(B③ 해결 16, 의도 밖 PASS 19, B④ 해결 10)는 바뀌지 않았다.

### 2.2 단독 회귀

```powershell
node --test --test-name-pattern="P2DE-B4R2" tests/unit/p2-2de-design.test.js
# 58/58
node --test --test-name-pattern="P2DE-B4R-" tests/unit/p2-2de-design.test.js
# 19/19
node --test --test-name-pattern="P2DE-B4-" tests/unit/p2-2de-design.test.js
# 40/40
node --test --test-name-pattern="P2DE-B3-|P2DE-B3R-" tests/unit/p2-2de-design.test.js
# 68/68
node --test --test-name-pattern="P2DE-B2-" tests/unit/p2-2de-design.test.js
# 89/89
node --test tests/unit/merge.test.js tests/unit/conflict.test.js tests/unit/concurrency.test.js tests/unit/idempotency.test.js tests/unit/integrity.test.js tests/unit/resolved-retention.test.js tests/unit/editor-ui.test.js
# 91/91
```

B④-R2 58건, B④-R 19건, B④ 40건, B③·B③-R 68건, B② 89건, P1 핵심 91건은 모두 통과했다. `P2DE-H4-OBSERVATION-ORDER-POPUP`의 Excel 차단 단언은 계속 실패하므로 전체 통합 테스트는 PASS가 아니다.

## 3. 필수 항목별 판정

### 3.1 metaSchema 의미 변경 호환성 — PASS

`shared/coordinator.js:122-140`은 생성·복원 증거용 `RECORD_SCHEMA=1`과 삭제 기록용 `HelperUtils.TOMBSTONE_SCHEMA=2`를 분리한다. `shared/utils.js:456-471`의 일반 충돌 기록 판정은 계속 충돌 레코드 `metaSchema:1`만 보며, 삭제 기록 판정은 `shared/utils.js:555-584`에 한정된다. draft schema, 백업, restore-backup, REBASE가 삭제 기록 형식 번호를 관측 메타 스키마나 충돌 스키마로 비교하는 경로는 없었다. v1은 읽기 전용이고 새 삭제는 v2로만 기록된다.

재현: `rg -n "metaSchema|TOMBSTONE_SCHEMA" shared docs/storage-design.md` 및 B④·B④-R·B④-R2 단독 실행.

### 3.2 v1·v2 삭제 기록 구분 — PASS

`TOMBSTONE_FIELDS`는 v1 11키, v2 12키를 정확히 요구하고 v1의 `restoration` 키, v2의 restoration 누락, `metaSchema:3`, 하위 객체의 추가·누락 키를 모두 거부한다. 버전 위조를 기본값으로 보충하거나 v1을 v2로 소급 변경하지 않는다. `P2DE-B4R2-LINEAGE-CORRUPT`의 형식 경계와 F1 호환 대조가 통과했다.

### 3.3 반복 삭제·복원 시 최초 생성 증거 보존 — **부분 PASS**

정상 조정자 경로의 4회 반복은 `P2DE-B4R2-LINEAGE-REPEAT`에서 통과했다. `creation.createdSeq`는 최초 생성 세대로 유지되고 각 v2 tombstone의 `restoration`은 직전 정상 세대를 가리켰다. 그러나 §3.4의 새 반례처럼 조작·손상 목록에서 직전 세대를 건너뛰는 계보를 거부하지 못하므로 일반적인 “전체 계보 검증”은 완료되지 않았다.

### 3.4 복원 계보의 최초 세대까지 검증 — **FAIL (B4R2-N1, Medium)**

`shared/utils.js:590-608`은 restoration이 가리킨 `(fromItemBorn, fromDeletedSeq)` 쌍을 앞쪽에서 정확히 하나 찾고 그 경로만 재귀적으로 확인한다. 하지만 참조된 부모와 현재 기록 사이에 같은 품목의 더 최근 삭제 기록이 있어도, 그 기록의 `deletedSeq`가 현재 `itemBorn`과 같으면 `shared/utils.js:595`의 L3 검사(`>`, 같음 허용)를 통과한다. 결과적으로 최신 복원 기록이 직전 세대를 건너뛰고 오래된 세대를 가리키는 모순 목록을 유효한 계보로 승인한다.

독립 합성 반례:

```powershell
node -e "global.self=global; require('./shared/utils.js'); const c=(id,seq)=>({requestId:id,opType:'patch',channel:'editor-add',createdSeq:seq,metaSchema:1}); const t=(born,del,creation,restoration)=>({itemBorn:born,deletedSeq:del,deletedBy:{requestId:'d'+del,opType:'patch',cause:'editor-delete'},hadMeta:false,metaSchema:2,source:'직접 추가',origin:null,extracted:null,group:null,creation,provenance:null,restoration}); const p=t(0,2,c('c1',0),null); const q=t(2,3,c('c2',2),null); const r=t(3,4,c('c1',0),{requestId:'restore-old',restoredSeq:3,fromItemBorn:0,fromDeletedSeq:2,metaSchema:1}); console.log([p,q,r].map(HelperUtils.isTombstoneEntry)); console.log(HelperUtils.latestTombstoneOf([p,q,r],5));"
# entries [ true, true, true ]
# { tomb: r }  (corrupt가 아님)
```

P(0→2, creation c1) 뒤 Q(2→3, creation c2)가 존재하는데 R(3→4)은 Q가 아니라 P를 부모로 주장한다. 같은 seq 허용은 “가져오기 교체로 직전 삭제와 새 세대 생성이 같은 처리”를 위한 것이지만, restoration이 있는 R에서 Q를 건너뛰는 근거가 될 수 없다. `restorationOf`는 이 결과를 그대로 신뢰해 creation·관측 증거를 승계한다(`shared/coordinator.js:150-183`). 저장 손상·위조 시 다른 세대의 직접 추가 증거를 권위 증거로 사용할 수 있으므로 fail-closed 계약 위반이다.

필수 수정은 restoration 계보에서 참조 부모가 해당 품목의 **직전 tombstone**인지 검증하는 것이다. 최소한 현재 index와 부모 index 사이에 다른 entry가 있거나, 부모 삭제 뒤 현재 `itemBorn` 이하에 다른 삭제 세대가 있으면 전체를 `corrupt`로 거부해야 한다. `P2DE-B4R2-LINEAGE-SKIPS-INTERVENING`과 정상 same-seq 대조를 추가해야 한다.

### 3.5 손상 계보·세대 모순 전체 거부 — 부분 PASS

기존 16개 `LINEAGE-CORRUPT`, 다중 품목 한 건 손상, createdSeq 경계, 미래 seq, 역순, 중복 부모, 생성 기록 불일치는 모두 전체 거부되고 사용자 데이터는 불변이었다. 다만 §3.4의 “중간 세대 건너뛰기” 모순은 거부되지 않는다. 따라서 전체 항목은 부분 PASS다.

### 3.6 생성 기록·복원 증거 허용 필드 — PASS

creation 5필드, restoration 5필드, 관측 provenance 7필드 부분집합, deletedBy 3필드, entry 버전별 정확한 키 집합을 검사한다. 품명·URL·숨긴 creation·추가 키는 거부되고, 손상 creation은 삭제 시 원문 그대로 보존되나 복원 증거로 사용되지 않는다. 허용 필드만 복원 품목에 복사하며 사용자 필드는 incoming에서 온다.

### 3.7 최신 삭제 기록 손상 시 전체 거부 — PASS

`latestTombstoneOf`가 반환한 최신 entry가 형식·의미·계보 검사를 통과하지 못하면 `restorationOf`가 `restore-base-missing`으로 전체 거부한다. incoming에 식별 메타가 있어도 이전 기록이나 L2로 우회하지 않는다. `N3C-META-INCOMING` 3건과 빈 목록 대조가 통과했다. §3.4는 “최신을 손상으로 판별하지 못하는 별도 누락”이다.

### 3.8 L1·L3·L4 — 부분 PASS

- L1: 관측 `appliedSeq`는 1 이상이고 삭제 seq 미만이어야 하며, 복원 품목에서 `appliedSeq < itemBorn`은 정상 허용된다. B③ 역행 판정을 우회하는 값은 거부된다.
- L4: 최신 삭제 seq가 현재 draft seq보다 미래이면 거부된다. 계보의 부모 seq도 부등식 연결로 현재보다 작다.
- L3: 역순(`prior.deletedSeq > latest.itemBorn`)은 거부하고 같은 seq의 정상 교체는 허용한다. 그러나 같은 seq 허용과 restoration 연결을 결합한 §3.4 반례가 남아 L3의 전체 판정은 부분 PASS다.

### 3.9 unchanged에서 creation·restoration 보존 — PASS

`P2DE-B4R2-UNCHANGED-PRESERVES-RESTORATION`이 관측 provenance 전진 후 creation과 restoration의 바이트 의미가 그대로임을 확인한다. 구현도 `lifecycleOf`를 병합해 관측 필드만 갱신한다.

### 3.10 B4-N1·B4-N2·B4R-N3 재발 — PASS

배송 group이 있는데 incoming shipping이 없거나 null/array/string이면 전체 거부한다. hadMeta·creation 조합·`itemBorn < deletedSeq` 의미 모순과 `createdSeq !== itemBorn`인 첫 세대 기록도 거부한다. 정상 배송 컨테이너·정상 creation 대조는 applied다. 이전 세 결함은 재발하지 않았다.

### 3.11 B②·B③-R·Y1 회귀 — PASS

B② 89/89, B③·B③-R 68/68, Y1 포함 B④ 40/40, P1 91/91이다. 결정적 백업·restore-backup 규칙 A, 혼합 provenance 전체 보류, import-replace 삭제 기록의 관측 provenance 비승계가 유지된다. 현재 실패 H4는 이미 P2-2e2 소유로 알려진 Excel 단언이다.

### 3.12 CAS·실제 MV3·quota — 미검증/한계 유지

실제 브라우저는 실행하지 않았다. chrome.storage에는 CAS가 없고 단일 service worker 직렬화 밖의 동시 실행·외부 조작은 원자적으로 보장됐다고 판정하지 않는다. quota 실패 주입은 tombstone 포함 draft set이 실패하면 삭제·완료·tombstone이 함께 남지 않는 fail-closed 동작을 통과했지만, 실제 브라우저 quota 임계·MV3 중단 타이밍은 미검증이다. 문서는 이를 보장한다고 과장하지 않는다.

### 3.13 테스트 검증력 — PASS(새 반례 누락 별도)

`ffe776f`의 기존 테스트 변경은 승인된 네 테스트뿐이며 삭제는 정확히 5줄이다: VALID-CREATION 2건의 createdSeq 1→0, UPGRADE-BORN-ZERO의 v2/restoration 단언, PRIVACY-SCHEMA의 12키/restoration 단언이다. 기대를 완화하지 않고 새 형식 계약을 더 강하게 고정한다. 이후 tests diff는 비어 있다.

신규 58건은 58/58이다. 구현 전 통과 31건 중 27개가 “구형 구현이 v2를 몰라 이미 거부”하던 음성 테스트라는 사실만으로 공허하지는 않다. 각 음성군에는 정상 A/B/C·v1·same-seq·whitelist 대조가 있어 과잉 거부를 잡고, 구현 후 복원 성공 경로와 실제 반복 경로를 함께 단언한다. 다만 그 조합에는 §3.4의 “직전 세대 건너뛰기”가 없어 이 Medium 결함을 놓쳤다.

### 3.14 전체 3회·공식 기준 — PASS(전체 기능 PASS 아님)

3회 모두 `1157/1104/53`, 현재 실패 집합 동일, 공식 98건 SHA 독립 재계산 일치, 공식 밖 신규 실패 0이다. P1 91/91, B② 89/89, B③·B③-R 68/68, B④ 40/40, B④-R 19/19, B④-R2 58/58이다. 의도 밖 PASS 19의 분류 변화와 새 의도 밖 PASS는 발견하지 못했다.

### 3.15 범위·Q6·L2 — PASS/후속

제품 변경은 utils/coordinator에 한정되고 승인 밖 저장 형식은 없다. cf54ccc 개발 데이터(restoration 없이 `born !== createdSeq`)는 추정 이관 없이 거부·불변이다. §14의 L2는 source↔creation channel↔관측 provenance 관계에서 실제 손실 반례가 재현될 때 재검토하는 후속으로 정확히 남아 있다. 다만 이번 §3.4는 L2가 아니라 현재 승인 범위의 계보 판정 결함이므로 후속으로 미룰 수 없다.

## 4. 새로 발견한 문제

### B4R2-N1 — Medium — restoration 계보가 직전 삭제 세대를 건너뛰어도 유효 처리

- 근거: `shared/utils.js:590-608`, 특히 동일 seq를 무조건 허용하는 `:595`와 참조된 경로만 추적하는 `:598-606`; 소비 경로 `shared/coordinator.js:150-183`.
- 계약: `docs/storage-design.md:2141-2164`의 최신 세대·전체 계보·손상 최신 fail-closed.
- 영향: 손상·위조 저장소에서 더 최근 세대가 존재하는데 오래된 creation/관측 증거를 권위 증거로 승계할 수 있다. 자동 보정·이전 기록 임의 선택 금지와 최초 세대까지 실제 전체 계보 검증을 위반한다.
- 담당 단계: **B④-R3 선행 수정**. P2-2d3/e1/e2로 이관하면 안 된다.
- 필수 테스트: 중간 세대의 creation이 다름/같음, 중간 삭제 seq가 현재 born과 같음/작음, 다중 품목 중 하나만 건너뜀, 거부 시 품목·사용자 입력·rev·seq·충돌·tombstone·backup·Q1·done applied 불변, 정상 직전-parent same-seq 대조.

## 5. 통합 상태와 이관 항목

- **B④-R2(=B④ 전체) 판정: FAIL.** B4R-N3 자체와 v1/v2·반복 계보 구현은 해소됐지만 B4R2-N1 Medium이 남았다.
- **전체 통합 테스트: 미완성(전체 PASS 아님).** 53건이 실패하며 H4 Excel 단언이 포함된다.
- **알려진 H4:** P2-2e2에서 정상 S1 Excel 차단과 함께 완료해야 한다.
- **미검증:** 실제 MV3 서비스 워커, chrome.storage CAS/실제 원자성, 실제 quota 임계.
- **P2-2d3:** 안전한 품목 대응 엔진·배송비 3,000원 소실 계열·S1 종단 경쟁.
- **P2-2e1:** S1 정식 해결 화면과 provenance 혼합 해소.
- **P2-2e2:** Q1/Q3/Excel C1~C3·H4.
- **G0:** 실제 쇼핑몰 DOM의 행 경계·식별 근거 안정성은 사용자 수동 점검이 필요하다.
- **Low/후속:** L2 source/channel/관측 관계, tombstone 개수·용량 측정 후 보존 정책. 자동 삭제는 도입하지 않는다.

B①~B④ 종합 보고 진행 가능: 아니오(B4R2-N1 Medium 계보 건너뛰기 결함을 B④-R3에서 먼저 해소해야 함)
