# P2-2d/e 사전 통합 설계 Codex 독립 검증 보고서

- 검증일: 2026-11-17 (Asia/Seoul)
- 검증 대상: `fe2700fe83fa5527126fa5c3ee0847af2b3cc2f6`
- 기준: `fe326b8b5ae572487b2745180b9491760e9b69cb`
- 범위: §14 통합 설계, §13 Q1~Q4 정합 수정, 설계 재현 테스트
- 실제 에듀파인·G마켓·11번가 운영 DOM: **미검증**(접속하지 않음)

## 1. Git 상태

시작 시 저장소 최상위는 `C:/Users/monmi/orca/workspaces/edu-fine-helper/verify-p2-2ab`, 브랜치는 `monmi0817-tech/verify-p2-2ab`, HEAD는 `fe326b8b5ae572487b2745180b9491760e9b69cb`였고 `git status --short` 출력은 없어 clean이었다. `git rev-parse fe2700f`는 `fe2700fe83fa5527126fa5c3ee0847af2b3cc2f6`을 반환했다.

최초 일반 권한의 `git merge --ff-only fe2700f`는 worktree `ORIG_HEAD.lock` 권한 오류로 실패했고, 사전 허용 범위에 따라 같은 명령을 권한 상승으로 정확히 한 번 재실행해 fast-forward에 성공했다. 이후 HEAD가 대상 전체 해시와 일치하고 작업 파일 변경이 없음을 확인했다. 기준 실패 집합 검증용 사본은 `%TEMP%/p2de-baseline-fe326b8`에 `git archive`로 만들었고 실행 뒤 디렉터리와 tar 모두 삭제되어 존재하지 않음을 확인했다.

## 2. 범위 확인

`git diff --stat fe326b8..fe2700f`와 name-status를 직접 확인한 결과는 다음과 같다.

| 파일 | 변경 | 판정 |
|---|---:|---|
| `docs/storage-design.md` | +220/- | §14 신설과 §13 Q1~Q4 정합 수정 |
| `tests/unit/p2-2de-design.test.js` | 신규 225행 | 설계 재현 13건 |
| `tests/unit/p2-2-identity.test.js` | +7/- | 체크 해제 결정 ③/Q4 기대값 1건 |
| `tests/unit/p2-2-identity-r.test.js` | +10/- | R-H1, Q4 기대값 2건 |
| `tests/unit/p2-2-identity-r2.test.js` | +10/- | key-changed/Q4 기대값 1건 |

제품 코드와 P1 테스트는 변경되지 않았다. `shared/`, `content/`, `editor/`, `popup/`, `background.js`, `store.js`, manifest/package 파일, README, 기존 검증 보고서의 diff는 0이다. 대상 이력은 `23eb85b` → `7a9c72d` → `fe2700f`의 직선 3커밋이다.

변경된 기존 테스트 4건은 단언을 약화한 것이 아니라 확정 결정을 더 구체화했다. 체크 해제는 `excluded.reason='unchecked'`, 안정 줄 근거 없는 복수 행은 `S1(order-unstable)`, 완전 판독에서 실제로 사라진 상품은 삭제, 식별키 변경은 사용자 입력 유무와 무관하게 S1을 요구한다. 다만 문서 본문에는 이 기대값과 모순되는 문장이 남아 있다(§11).

## 3. 테스트 결과

### 3.1 전체 1회

`npm.cmd test` 결과를 임의 보정 없이 기록한다.

- tests **527**
- pass **457**
- fail **70**
- cancelled/skipped/todo **0/0/0**
- duration_ms **305751.521**

실패는 기존 P2-2 설계 재현 60건과 신규 §14 재현 10건이다. P1·P2-1 및 이번 범위와 무관한 예상 밖 실패는 0건이다.

### 3.2 실패 이름 집합 비교

기준 `fe326b8`의 제품·테스트를 `%TEMP%` archive에서 직접 실행한 identity 3파일 결과는 **88/29/59**였다. 대상 identity 3파일은 **88/28/60**이다. 실행시간을 제외한 이름 집합 비교는 다음과 같다.

- 기준과 동일: **56개**
- 제거(이름 변경): **3개** — R #7 복수 행 occ 영속, R #11 removed-from-cart 제외, R2 #9 사용자 입력 없는 line 변경
- 추가: **4개** — 위 3건의 확정 결정 반영 이름 + 체크 해제 보존 회귀 1건
- 신규 §14 실패 추가: **10개**
- 전체 기준 대비: 제거 3, 추가 14, 최종 실패 70

따라서 개발자 보고의 실패 이름 변화와 숫자는 일치한다.

### 3.3 단독 실행

| 파일 | tests/pass/fail | 판정 |
|---|---:|---|
| `p2-2de-design` | **13/3/10** | 의도된 미구현 실패 10 |
| `p2-2-identity` | **32/21/11** | 기존 10 + 결정 ③ 회귀 신규 실패 1 |
| `p2-2-identity-r` | **30/7/23** | 이름 2개 변경, 개수 동일 |
| `p2-2-identity-r2` | **26/0/26** | 이름 1개 변경, 개수 동일 |
| `p2-2c-r2` | **25/25/0** | 통과 |
| `merge` | **5/5/0** | 통과 |
| `conflict` | **13/13/0** | 통과 |
| `concurrency` | **18/18/0** | 통과 |
| `idempotency` | **19/19/0** | 통과 |
| `integrity` | **12/12/0** | 통과 |
| `resolved-retention` | **15/15/0** | 통과 |
| `editor-ui` | **9/9/0** | 통과 |
| `autosave` | **8/8/0** | 통과 |

## 4. 식별 메타데이터 손실 경로 커버리지

| 경로 | 현재 코드 대조 | §14 커버 | 판정 |
|---|---|---|---|
| 1 추출·정규화 | extractors가 origin/extracted/group/coverage를 만들고 `normalizeItem`이 보존 | C1 중첩·C1-UX·G0 잔여 포함 | 포함. 운영 DOM은 미검증 |
| 2 저장·재가져오기 | `applyImport`가 mall 품목을 교체하고 `dedupKey` 사용 | §13 reconcile, provenance, Q4 연결 | 포함하나 provenance 순서 근거 결함 있음 |
| 3 편집·동시 편집 | `store.js` cmp/adopt는 전체 item 비교, patch는 baseRev와 sameUser | baseItem 필드 rebase | 포함. store의 baseItem 송신·adopt 소비 테스트는 부족 |
| 4 병합·충돌 생성 | `mergeItems`, `applyPatch`가 현재/incoming/currentRev 기록 | baseMeta, v2, metaConflict | 포함 |
| 5 충돌 해결 | stale 검사 뒤 C4B A′, invalid/stale는 현재 done 없음 | L7 종결 기록 | 포함하나 충돌 세대 토큰이 빠짐 |
| 6 다른 창 삭제 복원 | deleted-elsewhere에서 무메타 incoming을 그대로 push | baseMeta/tombstone 복원 | 포함하나 tombstone 세대 검증이 빠짐 |
| 7 구형 P1-R2 충돌 | `applyLegacyResolve`가 목록 전체 교체 | 현 메타 보존·목록 백업 | 포함하나 미결정 A안을 확정함 |
| 8 중복·거부·재시도 | popup signature, store contentKey, coordinator hash/done/quarantine | L7/L11/hv | 주요 경로 포함. rejected 재전송·requeue 중복 격리는 불명확 |
| 9 백업·복구 | backup/rejected/review 키는 있으나 일반 복구 흐름 없음 | 선기록과 L12 | **부분**. 실패 뒤 중복 선기록과 실제 복구 절차가 없음 |
| 10 Excel | 현재 열린 저장 충돌만 선차단 | S1/S2/S3/제외 판정표 | 포함하나 Q1 범위와 승인 소비 규칙이 모순·누락 |

background는 조정자를 호출하는 운반 경로라 별도 메타데이터 변환은 없고 제품 코드도 이번에 바뀌지 않았다. popup 재시도는 signature와 contentKey에 포함됐지만 quarantine에서 동일 요청 재격리, error requeue, backup을 실제 목록으로 복원하는 경로는 추적표에 충분히 정의되지 않았다. import 뒤 editor `adopt`는 경로 3에 언급되지만, 메타데이터-only 갱신·로컬 dirty·baseItem 송신을 잇는 통합 테스트가 필요하다.

## 5. 삭제·복원·구형 충돌

deleted-elsewhere와 legacy 전체 교체에서 현재 발생하는 조용한 메타데이터 소실 원인은 정확히 짚었다. `baseItem → baseMeta → metaTombstone`의 우선순위와 `hadMeta:false`를 명시하는 방향도 타당하다. P1 기록(`v` 없음)은 기존 복원 결과를 유지하므로 L10 의도와 맞는다.

그러나 다음은 구현 전 해소가 필요하다.

1. `metaTombstone[itemId]`만으로는 삭제 세대를 식별하지 못한다. ID가 삭제 뒤 재사용되거나 오래된 요청이 늦게 도착하면 다른 세대의 메타데이터를 붙일 수 있다. tombstone의 `seq/requestId`를 충돌 `baseRev/baseSeq`와 검증하고 불일치하면 S1/거부해야 한다.
2. 최근 300건 정책은 아직 사용자 미결정인데 §14-3-1·14-3-5·14-6에서는 확정값처럼 쓰였다. 열린 저장 충돌만 보호하면 아직 도착하지 않은 지연 요청, 열린 S1, 백업이 참조하는 삭제 기록은 301번째 삭제에 밀릴 수 있다.
3. legacy A+백업은 §14-3-2에서 “선택”됐지만 §14-9에서는 사용자 결정 대기다. ID만 같은 현 품목에 legacy 사용자 필드를 적용하는 것은 ID 재사용/구형 `legacy-0`에서 다른 상품으로 오염될 수 있다.
4. L12는 “모든 경로 복원 가능”을 요구하지만 §14-8은 300건 이후 기준 소실·수동 재추가를 허용한다. L12를 “보호 참조 또는 보존 한도 안”으로 제한하거나, eviction 전 영속 backup/검토 기록으로 옮겨야 한다.

## 6. 거부·멱등성

invalid/stale를 `done.s`와 hash로 종결하고 동일 requestId 재전송을 재평가하지 않는 원칙은 P1 I1~I3를 올바르게 확장한다. `hv`가 없는 과거 done은 옛 필드 목록으로 hash를 재계산하도록 한 호환 규칙도 타당하다. 효과 없는 종결 write에서 seq를 올리지 않는 것도 불필요한 충돌을 줄인다.

하지만 상태 모델은 다음 두 지점에서 불완전하다.

- **stale 충돌 세대 누락:** `P2DE-IDEMP-STALE 대조`는 stale 후 새 requestId면 같은 옛 choices를 바로 적용하도록 요구한다. 현재 코드에서도 첫 stale가 record.current를 BOX2로 갱신한 뒤, 새 requestId에 실린 옛 `incoming` 선택은 사용자가 BOX2를 보았다는 증거 없이 SET을 적용한다. 새 requestId는 사용자 재확인의 증거가 아니다. resolve 요청에 사용자가 본 `conflictVersion`/record hash를 넣고 현재 generation과 같을 때만 적용해야 한다. 이 대조 테스트는 현재 형태로 INVALID다.
- **종결 결과 소비자:** 현재 `store.js isApplied()`는 `done` 존재를 모두 applied로 취급하고 storage change에서 patch inflight를 `finishInflight`한다. 설계대로 invalid/stale done을 추가할 때 `isTerminal`과 `isApplied`를 분리하고 popup/editor/watchApplied가 `done.s`를 각각 처리해야 한다. coordinator도 동일 invalid/stale 재전송에 `duplicate`가 아니라 저장된 상태·사유를 돌려준다는 규칙을 구현해야 한다.

`rejected`는 “기존 보관 규칙”이라고만 되어 있다. 같은 requestId를 반복하면 `draftOpRejected:<id>:2`처럼 중복 격리가 늘어날 수 있고, error requeue와 영구 rejected의 재시도 가능 여부도 상태 전이표에서 분리돼야 한다. 완료 기록 1,000건과 doneWatermark 경계는 기존 P1 테스트로 검증됐지만 invalid/stale/rejected 혼합 1,001건 경계 테스트는 새로 필요하다.

## 7. 원자 저장·복구

S1 상세를 generation 키에 먼저 쓰고 draft 포인터·효과·done을 한 draft write로 전환하는 R2-H1 방향은 chrome.storage의 실제 원자 단위와 맞는다. draft write 실패 시 미커밋 generation이 노출되지 않고, 포인터 이전 generation이 계속 유효한 점도 타당하다.

다만 §14-3-9의 4단계는 복구 알고리즘까지 완성하지 못했다.

- 상세/충돌/backup 선기록 성공 후 draft write가 실패하면 재실행 시 같은 내용을 덮어쓸지 새 backup을 만들지 규칙이 없다. 현재 coordinator의 backup 키 충돌 회피 방식이라면 중복 backup이 생길 수 있다.
- generation orphan의 검색·삭제 시점, 보존 기간, 저장소 오류가 반복될 때의 재시도 상한이 없다.
- `draftConflict:*`, `draftBackup:*`, `draftIdentityReview:*` 각각에 deterministic generation/requestId를 두고, 동일 내용 재실행은 동일 키를 재사용하며, 다른 내용은 새 generation으로 분리해야 한다.
- 실패 주입 테스트는 상세 전/후, backup 전/후, draft 전/후, 요청 키 정리 전/후뿐 아니라 orphan 정리 실패와 quota 부족도 포함해야 한다.

따라서 R2-H1 기본 구조는 타당하지만 R2-M3의 “중복·소실 없음”을 구현할 정도로 상세하지는 않다.

## 8. Excel 차단 정책

S3 `incomplete` 차단, `incomplete-confirmed`에서 Excel 직전 2차 승인, S1/S2 우선 차단, 체크 해제 품목 출력 제외라는 큰 방향은 사용자 결정과 일치한다. XLSX 5열은 제품 코드 무변경과 기존 테스트 통과로 유지됐다.

그러나 Q1은 문서 내부에서 일치하지 않는다. §13-0-3은 “S1/S2 남으면 전체 차단”이라고 적지만 §13-11과 §13-17은 “활성 Excel 대상 관련” S1/S2만 차단하고 제외 품목만 관련된 S2는 열어 둔다. §14-5도 “활성 관련 S1/S2”로 한정한다. 사용자가 확정한 Q1 문구대로라면 미해결 S1/S2가 하나라도 남으면 부분 Excel 없이 전체 차단해야 한다. 어느 범위가 최종 규칙인지 하나로 정리해야 한다.

Q3의 “그 생성 1회 승인”도 상태가 부족하다. 승인을 어떤 draft seq/importStatus generation에 묶는지, 승인 대화상자 뒤 draft가 바뀌면 무효화하는지, 파일 쓰기 실패 때 승인을 소비하는지, 성공 뒤 다음 내보내기에서 반드시 다시 묻는지가 정의되지 않았다. 안전한 규칙은 최신 draft와 S3 generation을 다시 읽은 직후 승인하고 성공/실패와 관계없이 그 시도에만 소비하는 것이다.

## 9. 기존 P1 호환

제품 코드가 바뀌지 않았고 merge/conflict/concurrency/idempotency/integrity/resolved-retention/editor-ui/autosave 단독이 모두 통과했으므로 **이번 커밋 자체의 P1 회귀는 없다**. 메타데이터 없는 deleted-elsewhere 대조도 통과했다.

향후 변경의 호환 설계 중 `hv 없음 = 옛 hash`, 충돌 record `v 없음 = P1`, 필드·키 추가 방식은 적절하다. 반면 다음 조건이 구현 gate다.

- `done.s=invalid/stale`를 기존 `Boolean(done)` 성공 판정과 분리한다.
- legacy A안을 택한다면 동일 ID만으로 현재 상품을 신뢰하지 말고 현재 origin이 있는 경우 구형 record의 상품 동일성을 알 수 없음을 보수적으로 처리한다.
- 메타데이터 없는 P1 품목의 merge/patch/resolve 모든 분기 결과를 수정 전과 차분 비교한다.
- 요청 hash 업그레이드 직전 완료된 같은 requestId가 coverage 추가만으로 conflicting duplicate가 되지 않음을 hv 경계 테스트로 보장한다.

## 10. 신규 13건 판정

| # | 테스트 | 판정 | 근거 |
|---:|---|---|---|
| 1 | P2DE-C4B-DEL | **WEAK** | 실제 origin 소실 때문에 실패하고 복원 불변식은 정당하다. 다만 extracted 일부·shipping.group, 잘못된 tombstone 세대, baseMeta와 tombstone 상이 경로를 검사하지 않는다. |
| 2 | C4B-DEL P1 대조 | **VALID** | 무메타 P1 deleted-elsewhere 결과 불변을 직접 검사하며 통과한다. |
| 3 | P2DE-LEGACY-META | **INVALID** | 실제 소실 때문에 실패하지만 사용자 미결정 쟁점 2의 A+백업을 사실상 확정한다. B 격리 선택도 공통 무손실 원칙을 만족할 수 있다. |
| 4 | P2DE-IDEMP-INVALID | **VALID** | 현 A′ invalid가 done/e에 남지 않는 정확한 결함을 재현한다. 동일 ID 재전송의 열린 충돌 유지도 검사한다. |
| 5 | invalid 새 ID current 대조 | **VALID** | 정상 재시도를 막지 않는 공통 최소선이며 통과한다. |
| 6 | P2DE-IDEMP-STALE | **VALID** | 동일 requestId 재평가가 갱신 record에 옛 선택을 적용하는 실제 결함을 재현한다. |
| 7 | stale 새 ID 대조 | **INVALID** | 새 requestId만으로 사용자가 갱신된 현재값을 확인했다고 볼 수 없다. conflict generation 없이 옛 choice 적용을 정상으로 고정한다. |
| 8 | P2DE-HASH-COVERAGE | **VALID** | coverage만 다른 동일 ID가 duplicate가 되는 정확한 hash 누락을 재현한다. |
| 9 | P2DE-EDITOR-REASON | **VALID** | 고정 오안내를 재현하고 필수 “거부 사유 안내”만 요구한다. 문구 위치/표현 선택은 과도하게 고정하지 않는다. |
| 10 | P2DE-REBASE | **VALID** | baseItem이 있어도 현재 patch가 충돌하는 실제 미구현을 재현하고 사용자 규격+최신 metadata를 함께 단언한다. |
| 11 | P2DE-R2M1 | **WEAK** | 무료↔유료 충돌과 사용자 확인 보존은 유효하다. 이름과 달리 Excel 차단은 단언하지 않고 paid→free, 금액 X→Y 분기도 없다. |
| 12 | P2DE-Q3-EXCEL | **WEAK** | 1차 승인 미구현에서 정확히 실패한다. 성공한 1회 뒤 세 번째 export가 다시 묻는지, draft 변경·S1/S2 우선 차단은 검사하지 않는다. |
| 13 | P2DE-R2H1 | **WEAK** | generation 포인터 존재는 유효하나 실패 주입, 갱신, stale gen, orphan 정리, 원자 스냅샷을 검사하지 않는다. |

집계는 **VALID 7 / WEAK 4 / INVALID 2**다. 10개 실패는 모두 현재 미구현/잔여 결함에서 발생했으며 fixture 경로 오류는 없었다. 그러나 INVALID 2건 때문에 “확정 결정·공통 불변식에만 근거”한다는 파일 머리말은 성립하지 않는다.

## 11. 설계 모순·누락

1. **Q4 직접 모순:** §13 M11은 체크 해제와 장바구니 삭제 모두 Excel 제외라고 하고, M13·13-0-3은 체크 해제만 제외하고 확실한 장바구니 삭제는 삭제한다고 한다. §13 결정표의 “삭제는 명시 행동만”도 Q4와 충돌한다.
2. **Q1 직접 모순:** “S1/S2 남으면 전체 차단”과 “활성 관련 상태만 차단/제외 품목 S2는 허용”이 공존한다.
3. **미결정의 선확정:** 복원 기준 부재 C안, legacy A+백업, 고정 메시지 방식, tombstone 300건을 본문에서 선택/스키마로 확정한 뒤 §14-9에서 결정 대기라고 한다.
4. **L1 정의 모순:** §14 서두는 provenance/baseMeta/metaTombstone도 “식별 메타데이터”라고 정의하지만 L1은 식별 메타데이터를 추출기만 만든다고 한다. 이 세 필드는 coordinator가 만든다. “관측 메타데이터”와 “수명주기 메타데이터”를 분리해야 한다.
5. **provenance 최신성 오판:** `provenance.seq`는 적용 순서이지 DOM 관측 시점이 아니다. 오래된 popup A의 요청이 최신 popup B 뒤 늦게 도착하면 A가 더 큰 seq를 받아 오래된 seller/product 근거가 “최신”으로 자동 선택될 수 있다. 관측 `baseSeq`·requestTime과 적용 seq를 분리하고, 순서가 뒤집힌 import는 S1/재판독해야 한다.
6. **resolve generation 누락:** identity review에는 gen이 있으나 일반 저장 충돌 resolve에는 사용자가 본 record version/hash가 없다. stale 후 새 ID 옛 선택 적용을 막지 못한다.
7. **실제 backup 복구 누락:** L12는 복원 가능성을 선언하지만 backup 목록을 검토·복원하는 안전한 조작, 현재 metadata와의 병합, 복구 자체의 idempotency가 없다.
8. **구현 단계 파일 누락:** P2-2d2에서 `editor/editor.js`를 “없음 예상”으로 적었지만 baseItem을 보내려면 store의 base snapshot만으로 충분한지 통합 확인이 필요하고, 거부/메타 충돌 표시는 P2-2e1에서 editor HTML/JS 변경이 필수다. 상태 소비 테스트와 failure-injection 전용 테스트 파일도 단계에 명시해야 한다.

## 12. 사용자 결정 쟁점 4건 의견

결정은 사용자 몫이며 아래는 독립 권장안이다.

1. **삭제 복원 기준 없음 — 자동 복원 거부 권장.** 단, `hadMeta:false` tombstone 또는 P1 record처럼 원래 무메타임을 증명하면 기존 복원을 허용한다. 반례: 오래된 무메타 창의 “BOX” 수정본을 자동 복원한 뒤 다음 import가 이름·가격이 같은 새 상품과 legacy 대응하면 BOX가 다른 상품으로 승계된다.
2. **구형 충돌 — B 검토 격리 권장.** A의 ID별 적용은 구형 `legacy-0`/재사용 ID가 현재 다른 상품을 가리킬 때 품명·규격·수량을 오염시킬 수 있다. 예: 과거 `legacy-0=물풀 BOX` 기록을 현재 `legacy-0=가위 EA`에 적용하면 origin은 가위인데 사용자 필드는 물풀이 된다. 목록 backup만으로 잘못된 Excel 생성을 예방하지 못한다. 격리 후 품목별 명시 복구가 안전하다.
3. **편집기 사유 — reason code + 기존 메시지 영역 고정 안내 권장.** `meta-conflict`, `restore-base-missing`, `stale-version`을 구분하고 현재 선택으로 삭제 유지/재판독 등 실제 탈출 경로를 안내해야 한다. 반례: 지금처럼 “모든 값을 선택”만 표시하면 이미 전부 선택한 사용자가 incoming을 반복해 무한 거부를 겪거나 충돌을 포기한다.
4. **삭제 기록 한도 — 고정 300 승인 보류 권장.** 먼저 quota 측정과 지연 요청 경계를 시험하고, 열린 conflict뿐 아니라 openIdentityReview·backup·아직 처리 대기인 baseRev가 참조하는 세대는 무기한 보호해야 한다. 반례: 대량 장바구니에서 301개 삭제 뒤 늦은 편집 요청이 도착하면 필요한 첫 tombstone이 제거돼 자동 복원 거부 또는 잘못된 세대 복원이 된다. 한도가 필요하면 최소한 eviction 전에 검토/backup 키로 승격해야 한다.

## 13. 새로 발견한 문제

| ID | 심각도 | 문제와 재현 근거 | 위치 |
|---|---|---|---|
| DE-H1 | **High** | stale 후 **새 requestId**만 만들면 갱신된 현재값을 사용자가 보지 않아도 옛 incoming 선택을 적용한다. 신규 대조 테스트가 이 위험을 정상 동작으로 고정 | `docs/storage-design.md:807-818`, `tests/unit/p2-2de-design.test.js:112` |
| DE-H2 | **High** | Q4가 M11/기존 결정표에서는 cart 삭제도 제외, M13에서는 삭제로 서로 다르다. 구현자가 어느 문장을 따르면 사용자 입력 보존 또는 목록 정리가 달라짐 | `docs/storage-design.md:246`, `:289`, `:291` |
| DE-H3 | **High** | Q1 “S1/S2 남으면 전체 차단”과 활성 관련 상태만 차단 규칙이 충돌해 미해결 제외 품목이 있는 Excel을 허용할 수 있음 | `docs/storage-design.md:257`, `:477`, `:594`, `:906-909` |
| DE-H4 | **High** | 적용 seq를 추출 최신성으로 사용. 지연 도착한 오래된 import가 더 큰 seq로 최신 metadata를 덮을 수 있음 | `docs/storage-design.md:765`, `:783`, `:835` |
| DE-M1 | **Medium** | conflict resolve에 사용자가 본 record generation/hash가 없어 stale 뒤 새 ID 옛 choice를 차단 못함 | `docs/storage-design.md:841-851`, `tests/unit/p2-2de-design.test.js:102-118` |
| DE-M2 | **Medium** | 선기록 성공/draft 실패 재시도 때 backup·상세 키의 결정적 재사용과 orphan/quota 복구가 미정 | `docs/storage-design.md:840-850` |
| DE-M3 | **Medium** | Q3 2차 승인을 draft/S3 generation에 묶고 소비하는 규칙과 재승인 테스트가 없음 | `docs/storage-design.md:623`, `:909`, `tests/unit/p2-2de-design.test.js:186-211` |
| DE-M4 | **Medium** | 미결정 쟁점 4건을 본문/스키마/legacy 테스트가 이미 선택해 설계와 테스트가 사용자 결정을 선점 | `docs/storage-design.md:799-831`, `:915`, `:939-943`, `tests/unit/p2-2de-design.test.js:65` |
| DE-L1 | **Low** | L1의 “추출기만 생성”과 metadata 정의(provenance/baseMeta/tombstone 포함)가 용어상 모순 | `docs/storage-design.md:759`, `:765` |

## 14. 최종 판정

| 대상 | 판정 | 이유 |
|---|---|---|
| §14 통합 설계 | **FAIL** | 10개 수명주기 경로를 폭넓게 조사했고 핵심 잔여 결함을 잡았지만, stale resolve 세대·provenance 순서라는 High 안전 결함, Q1/Q4 직접 모순, 미결정 선확정, 실패 복구/승인 소비 누락으로 구현 기준이 단일하지 않다. |
| 설계 재현 테스트 | **CONDITIONAL PASS** | 13/3/10으로 실제 미구현을 재현하고 fixture 오류는 없으나 VALID 7/WEAK 4/INVALID 2다. legacy 미결정 선확정과 stale 새-ID 옛 선택 허용은 수정해야 한다. |
| P2-2d/e 구현 착수 | **불가** | 아래 기술 조건과 사용자 결정을 먼저 반영한 설계·테스트 수정 후 재검증이 필요하다. |

기술 조건은 (1) 일반 conflict generation/hash를 resolve 요청에 포함, (2) provenance 관측 순서와 적용 순서 분리, (3) Q1/Q4 문장 하나로 통일, (4) deterministic 선기록·backup/orphan 복구와 단계별 실패 주입, (5) Q3 승인 generation/소비 규칙, (6) terminal done 소비자 전수 분기, (7) tombstone 세대 검증·보호 참조, (8) WEAK 테스트 보강과 INVALID 테스트 수정이다.

사용자 결정 조건은 §14-9의 4건이다. 특히 legacy 처리는 A를 전제로 한 테스트를 결정 전 구현 gate로 쓰면 안 되며, 삭제 기록 300건도 quota·지연 요청 시험 전 확정 스키마로 두면 안 된다. 운영 DOM G0는 계속 미검증이며 실제 배포 전 별도 필수 gate다.
