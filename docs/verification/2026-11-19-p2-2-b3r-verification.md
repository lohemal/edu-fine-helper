# P2-2 B③-R Codex 독립 재검증 보고서

- 검증일: 2026-11-19 (Asia/Seoul)
- 대상: `9e74bb75a1a2be0691cba9433132bbcd8c935acf`
- 기준: `056a89dfc08f01c6d3d0aa8e1dcf39b1b153d652` (B③ Codex 보고서 포함)
- 범위 판정: **PASS**
- 전체 통합 상태: **미완성(전체 PASS 아님)** — H4 Excel 단언 1건을 포함해 63건 실패

## 1. Git 상태와 범위

검증 시작 시 기준 HEAD와 clean 상태를 확인했다. 최초 `git merge --ff-only monmi0817-tech/feat-p2-2-identity`는 worktree `ORIG_HEAD.lock` 권한 오류로 실패했고, 허용된 동일 명령 재실행으로 `9e74bb7`까지 fast-forward했다. 대상 전체 해시는 위와 같다.

```text
git rev-parse HEAD
# 9e74bb75a1a2be0691cba9433132bbcd8c935acf

git diff --stat 056a89d..9e74bb7
# docs/storage-design.md                 |  12 ++++
# shared/coordinator.js                  |   4 ++
# tests/unit/p2-2de-design.test.js       | 106 ++++++++++++++++++++++++++++++++
```

구현 변경은 [shared/coordinator.js](../../shared/coordinator.js:168)의 `observationPlan` 우선순위 4줄뿐이다. `popup.js`, `store.js`, `editor.js`, manifest 및 저장 형식은 바뀌지 않았다. 테스트 고정 커밋 뒤 `git diff 32cfe11..9e74bb7 -- tests`는 비어 있어 구현 중 테스트 재조정도 없다. P2-2d3 대응 엔진, X1, 충돌 해결, 자동 S1 종료는 앞당겨 구현되지 않았다.

## 2. 테스트 결과

### 2.1 전체 테스트 3회

```text
npm.cmd test
# 1회: 1040 / 977 / 63, 299207.5939 ms
# 2회: 1040 / 977 / 63, 355571.5894 ms
# 3회: 1040 / 977 / 63, 299822.6291 ms
```

세 회차의 실패 테스트 ID 집합은 동일했다. B③ 기준 63건 대비 신규 실패와 빠진 실패가 모두 0이다. 공식 기준 98건(SHA-256 `764481120a6e65ae0fd6fbede01d3a4328f72d7957580b4b12a7162df4f9e5eb`)과 비교하면 신규 실패 0, 감소 35이며 그 분류는 그대로다.

- B③에서 실제 해결한 16건: 재클릭·coverage·extractedAt·clock·oh 관련 소유 테스트
- 의도 밖 PASS 19건: 기존 B③ 보고서 §3.2의 7건 unchanged 우회와 12건 1초 tie 보류 우회. 이번 4줄 수정으로 새로 통과하거나 상태가 바뀐 항목은 없다.
- 남은 B③ 소유 실패: `P2DE-H4-OBSERVATION-ORDER-POPUP`의 마지막 Excel 차단 단언 1건

그러므로 공식 기준을 63건으로 갱신해서는 안 된다. 98건 목록과 SHA를 유지해야 한다.

### 2.2 단독·회귀 실행

```text
node --test --test-name-pattern "P2DE-B3R-N1-" tests/unit/p2-2de-design.test.js
# 7 / 7 / 0

node --test --test-name-pattern "P2DE-B3R-N1-|P2DE-B3-|P2DE-H2-RECLICK|P2DE-M1-POPUP|P2DE-M1-RETRY|P2DE-M4-TIE|P2DE-M4-FUTURE|P2DE-N3-OH-|P2DE-N5-CLOCK-|P2DE-H4-OBSERVATION" tests/unit/p2-2de-design.test.js
# 90 / 89 / 1 — 실패는 H4 Excel 단언 하나

node --test tests/unit/merge.test.js tests/unit/conflict.test.js tests/unit/concurrency.test.js tests/unit/idempotency.test.js tests/unit/integrity.test.js tests/unit/resolved-retention.test.js tests/unit/editor-ui.test.js
# P1 핵심 91 / 91 / 0

node --test --test-name-pattern "P2DE-B2-" tests/unit/p2-2de-design.test.js
# B②·B②-R 89 / 89 / 0
```

예상 밖 실패는 0이다.

## 3. 항목별 독립 판정

### 3.1 provenance 혼합 상태의 사용자 데이터 삭제 가능성 — PASS

구현은 같은 쇼핑몰 품목 중 평범한 provenance 객체 수가 0보다 크고 전체 품목 수보다 작으면 시각·동일 관측 판정보다 먼저 `hold`를 반환한다([coordinator.js](../../shared/coordinator.js:164), [coordinator.js](../../shared/coordinator.js:171)). 따라서 다음 일곱 조합을 모두 안전 방향으로 처리한다.

| 조합 | 결과 | 데이터 보존 |
|---|---|---|
| 더 새 관측에서 출처 없는 행 누락 | S1 보류 | 품목·입력·rev·provenance 불변 |
| 같은 관측처럼 보이고 출처 없는 행만 누락 | S1 보류, unchanged 아님 | 불변 |
| 새 관측이 모든 행을 포함하는 것처럼 보임 | S1 보류 | 이름·가격으로 임의 대응 안 함 |
| 더 오래된 관측 | S1 보류 | 불변 |
| 기존·새 요청 모두 시각 없음 | S1 보류 | P1 교체보다 혼합 검사가 우선 |
| 다른 쇼핑몰 품목 공존 | 대상 쇼핑몰만 S1 보류 | 다른 쇼핑몰 품목·rev 바이트 동일 |
| 새 관측 값 변경 | 전체 보류 | 부분 적용 없음 |

독립 합성 반례는 G마켓 혼합 행과 11번가 행을 함께 두고 새 G마켓 관측을 제출했다. 결과는 `status=applied, observation=out-of-order`, 품목 ID가 `p1,p2,e1` 그대로였고 11번가 `e1` 및 rev도 바뀌지 않았다. 여기서 `applied`는 보류 기록의 종결 상태이지 품목 효과 적용을 뜻하지 않는다.

```text
node --test %TEMP%\b3r-other-mall-probe.test.js
# mixed mall hold preserves another mall byte-for-byte: PASS
# {"status":"applied","observation":"out-of-order","ids":["p1","p2","e1"]}
```

### 3.2 혼합 상태의 동일 관측 처리 — PASS

`sameObservation` 자체도 provenance 수가 품목 수와 다르면 false를 반환한다([coordinator.js](../../shared/coordinator.js:152)). 더 중요한 것은 이번 혼합 검사가 `sameObservation` 호출보다 먼저라는 점이다. 신규 `CONTROL-MIXED-SAME-OBSERVATION`은 unchanged·효과 적용이 아니라 S1 보류이며, 출처 없는 행을 보존한다.

### 3.3 전체 provenance 부재 시 P1 호환 — PASS

`refs.length === 0`이면 기존 P1 apply 분기로 간다([coordinator.js](../../shared/coordinator.js:172)). 신규 대조 테스트는 시각 있는 요청을 검증한다. 별도로 `extractedAt`, `oh`, `ohv`가 모두 없는 이전 대기 요청을 합성 실행했으며 기존 두 행을 새 관측 한 행으로 교체하고 `observation` 표시를 만들지 않았다.

```text
node --test %TEMP%\b3r-other-mall-probe.test.js
# all rows without provenance preserve P1 replacement even when request has no observation time: PASS
# {"legacyStatus":"applied","legacyIds":["new-p1"]}
```

이 경우는 provenance가 **전혀 없는** 구형 데이터에 한정한다. 일부만 없으면 위 3.1의 보류가 우선한다.

### 3.4 전체 provenance 존재 시 기존 B③ 판정 — PASS

모두 존재하면 기존 `sameObservation`/clock 비교가 그대로 실행된다([coordinator.js](../../shared/coordinator.js:173)). 신규 대조에서 더 새고 다른 관측은 apply, 더 오래된 관측은 hold다. B③ 영역 단독 실행도 H4 Excel 단언 외 89건이 통과했다.

### 3.5 S1 보류 원자성과 허용 변경 목록 — PASS(하네스), 실제 MV3 미검증

공통 단언 [p2-2de-design.test.js](../../tests/unit/p2-2de-design.test.js:4978)은 보류 전후 `items`, `revs`, 사용자 입력, provenance를 깊은 비교하고 S1 허용 필드 외 draft 변화 및 S1 외 저장 키 변화를 거부한다. 허용 변화는 `seq`, `updatedAt`, 완료·결과 표시, `clockMark`, `openIdentityReviews`, `appliedOps`, S1 상세·대기 정리뿐이다. 상세 사유는 `observation-out-of-order`이고 포인터와 상세가 함께 존재한다.

Node 저장 하네스에서 이 계약은 통과했다. 다만 chrome.storage에는 CAS가 없고 실제 MV3 중단·복수 실행의 원자성은 브라우저를 실행하지 않았으므로 미검증이다. 보장 범위를 확장해 표현하면 안 된다.

### 3.6 기존 사용자 입력·provenance 보존 — PASS

혼합 보류에서 품목 배열과 rev가 완전히 같다는 단언이 사용자 입력과 provenance를 함께 보호한다. 일반 편집 경로도 현재 품목이 있으면 `keepProvenance`를 사용한다([coordinator.js](../../shared/coordinator.js:209), [coordinator.js](../../shared/coordinator.js:303)). 이번 변경은 해당 경로를 건드리지 않았고 P1 핵심 91건도 통과했다.

### 3.7 새로운 의도 밖 PASS와 기존 19건 — PASS(새 발생 없음)

전체 3회가 B③의 `1033/970/63`에서 테스트 7개 추가만 반영한 `1040/977/63`이고, 실패 ID 집합도 동일하다. 기존 의도 밖 PASS 19건은 상태 변화 없이 남았다. 이번 수정으로 추가된 의도 밖 PASS는 없다.

### 3.8 기존 B③ 테스트 검증력·테스트 고정 — PASS

`32cfe11`은 기존 테스트를 수정하지 않고 7건만 추가했다. `git diff 32cfe11..9e74bb7 -- tests`도 비어 있다. 일곱 테스트는 모두 VALID다.

- 실제 결함 재현: 새 관측 누락으로 출처 없는 행 삭제
- 안전 대조: 동일 관측, 모두 포함처럼 보이는 관측, 오래된 관측, 모두 provenance 없음, 모두 provenance 있음, 양쪽 시각 없음
- 보호 단언: 품목·사용자 입력·rev·provenance 불변, 부분 적용 없음, S1 포인터·상세, 잘못된 unchanged 없음, 허용 범위 밖 키 변화 없음

공통 도우미가 정확한 seq 증가량을 직접 단언하지는 않지만, 기존 B③ S1 원자성 테스트가 이를 소유하고 이번 단독 회귀에서 유지됐다. 검증력 약화는 아니다.

### 3.9 전체 테스트·공식 기준 비교 — PASS(재현), 전체 제품 상태는 미완성

요구 수치 `1040/977/63`을 3회 재현했고 실패 ID 집합이 매회 같았다. 공식 98건 대비 신규 실패 0, B③ 기준 63건 대비 신규/감소 0, P1 91/91, B② 89/89다. 다만 63건이 남고 H4 Excel 단언도 실패하므로 전체 통합을 PASS로 판정하지 않는다.

### 3.10 §14-7-20 알려진 한계 6항 — PASS

[storage-design.md](../storage-design.md:2082)는 수정 원인·우선순위·테스트·수치를 기록하고, [알려진 한계](../storage-design.md:2092)에 다음을 모두 명시한다.

1. 혼합 쇼핑몰 가져오기 지속 보류 가능
2. 반복 가져오기 시 S1 누적, 자동 종료 없음
3. 충돌 해결로 출처 없는 쇼핑몰 품목 생성 가능
4. 정식 해결 화면은 P2-2e1
5. 안전한 품목 대응·출처 처리는 P2-2d3 필수 검토
6. 미해결 상태 Release·배포 금지

H4/P2-2e2, CAS·실제 MV3 미검증, G0, 의도 밖 PASS 19건과 배송비 사용자 입력 소실도 기존 한계로 유지한다. 보장 과장은 발견하지 못했다.

### 3.11 경로 2 읽기 전용 분석 검토 — 동의

개발 워커 분석의 핵심 주장에 동의한다.

- `deleted-elsewhere`는 현재 품목이 없는 상태에서 incoming을 선택할 때 [applyResolve](../../shared/coordinator.js:307)가 incoming을 복제한 후 provenance를 명시적으로 제거한다. 이때 쇼핑몰 출처 행이 provenance 없이 재추가되어 혼합 상태가 된다.
- `both-added`·`both-modified`는 정상 해결 시 현재 품목이 존재하므로 `keepProvenance`가 현재 값을 보존한다. 해결 전 현재 품목이 사라지면 stale 검사가 먼저 막는다([coordinator.js](../../shared/coordinator.js:261)).
- `restore-backup`은 현재 품목 복제본에서 사용자 필드만 되돌려 provenance를 유지한다([coordinator.js](../../shared/coordinator.js:316)).
- 삭제 시점의 원래 provenance는 현재 저장 형식에 남지 않는다. 충돌 incoming이나 해결 백업에서 추정해 복원하면 X1을 약화하고 낡거나 위조된 관측을 신뢰하게 된다.

따라서 “해결 경로 중 혼합 행 생성은 deleted-elsewhere incoming 선택에 한정”이라는 분석은 타당하다. 직접 추가 등 해결 외 경로는 별도다. 근본 처리는 B④ 삭제 기록에 세대가 맞는 provenance 근거를 보존하도록 승인하거나 P2-2d3이 안전한 대응을 수행하는 것이다. 현재 B③-R의 보류는 데이터 손실을 막는 올바른 임시 안전 동작이며, X1 변경은 필요하지 않다.

## 4. 결론과 남은 위험

### B③-R 범위 기능 판정

**PASS.** 이전 High 결함인 “provenance 혼합 쇼핑몰에서 출처 없는 사용자 행을 P1 교체가 삭제”하는 경로가 모든 시각·포함·누락 조합에서 전체 S1 보류로 바뀌었다. 독립 다중 쇼핑몰 및 구형 무시각 반례도 통과했고 새 High/Medium 결함, P1/B② 회귀, 예상 밖 실패가 없다.

### 전체 통합 테스트 결과

**미완성(전체 PASS 아님).** 3회 모두 `1040/977/63`이며 63건이 실패한다. 공식 실패 기준은 98건과 기존 SHA를 유지하고 감소 35 중 의도 밖 PASS 19건은 해결로 세지 않는다.

### 알려진 H4 Excel 단언

**Medium, 담당 P2-2e2, Release 차단.** 관측 순서 S1 생성은 정상이나 S1이 열린 상태에서도 Excel이 생성되어 마지막 단언이 실패한다. B③-R 판정과 분리하며 전체 PASS로 표시하지 않는다.

### CAS·실제 브라우저 저장 원자성

**환경 미검증.** Node 하네스의 단일 조정자·한 번의 storage set은 검증했지만 CAS 부재, 복수 service worker, worker 중단·재시작과 실제 Edge/Chrome `onChanged` 순서는 브라우저 금지 조건 때문에 확인하지 않았다.

### P2-2d3·P2-2e1 이관

- **High/Release 차단, P2-2d3:** 기존 의도 밖 PASS 19건의 원 경로, 1초 초과 관측에서 배송비 사용자 입력 3,000원 소실, 실제 대응/reconcile, B② C09 종단 경쟁.
- **Medium/Release 차단, P2-2d3 또는 B④:** deleted-elsewhere로 되살린 provenance 없는 쇼핑몰 행이 만드는 지속 보류. 안전한 삭제 증거 또는 품목 대응이 필요하다.
- **Medium/Release 차단, P2-2e1:** 누적 S1의 정식 검토·해결 화면과 되살림 시 지속 보류 안내.

### G0 수동 점검

실제 쇼핑몰 DOM의 행 경계·중첩·숨김/반응형 중복, product/seller/line/shipping evidence 안정성, coverage 완전성은 실제 사이트를 실행하지 않았으므로 미검증이다. 자동 삭제·승계 근거로 확정하면 안 된다.

### B④ 착수 판정

B③-R 범위에 새 High/Medium 결함은 없고 B④의 삭제 증거·세대 기록은 오히려 경로 2의 근본 해결과 직접 연결된다. H4는 P2-2e2, 정식 S1 UI는 P2-2e1, 대응 엔진은 P2-2d3 소유이므로 B④ 착수를 막지는 않는다. 다만 실제 착수는 사용자 별도 승인 사항이며, 위 Release 차단 조건은 유지한다.

B④ 착수 가능: 예
