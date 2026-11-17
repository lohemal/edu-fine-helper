# P2-2d/e 설계-R2 Codex 독립 검증 보고서

- 검증일: 2026-11-17 (Asia/Seoul)
- 대상 커밋: `a1af27e76f45f4483f160064de6140f75386330d`
- 기준 커밋: `eb7760ccc7af0be4a347315e3974c771c9eff967`
- 범위: 설계 문서·합성 fixture·재현 테스트의 정적 검토와 로컬 테스트. 실제 서비스와 운영 DOM은 접속하지 않았다.

## 1. Git 상태

| 항목 | 결과 |
|---|---|
| 저장소 최상위 | `C:/Users/monmi/orca/workspaces/edu-fine-helper/verify-p2-2ab` |
| 브랜치 | `monmi0817-tech/verify-p2-2ab` |
| 시작 HEAD | `eb7760ccc7af0be4a347315e3974c771c9eff967` |
| 대상 해시 | `a1af27e76f45f4483f160064de6140f75386330d` |
| fast-forward | 일반 실행은 `ORIG_HEAD.lock` 권한 오류로 실패했고, 지시에서 허용한 동일 명령의 권한 상승 재실행 1회가 성공했다. 다른 merge/rebase/reset/checkout은 하지 않았다. |
| 검증 시작 상태 | 대상 HEAD, clean |

대상 이력은 `70500e4`(§13·§14 설계-R2) → `a1af27e`(테스트·합성 upgrade fixture)의 직선 2개 커밋이다.

## 2. 범위 확인

`git diff --stat eb7760c..a1af27e`의 변경은 다음 세 파일뿐이다.

| 파일 | 변경 |
|---|---:|
| `docs/storage-design.md` | 설계-R2, 256줄 규모 |
| `tests/unit/p2-2de-design.test.js` | 50건으로 보강, 422줄 규모 |
| `tests/fixtures/p2-2de-upgrade-v1.json` | 신규 합성 fixture, 347줄 |

제품 코드, 기존 P1 테스트, manifest/package/README/점검표에는 변경이 없다. fixture는 `[테스트]` 계열 합성 품목·고정 ID/시각으로만 구성되며 URL·이메일·전화번호·실사용 개인정보 패턴은 발견하지 못했다.

## 3. 테스트 결과와 실패 이름 집합

### 3.1 전체 1회

`npm.cmd test` 실측:

- tests **573**
- pass **471**
- fail **102**
- cancelled/skipped/todo **0/0/0**
- 종료 코드 **1**(의도된 재현 실패)

실패 분포는 `p2-2de-design` 42 + `p2-2-identity` 11 + `p2-2-identity-r` 23 + `p2-2-identity-r2` 26 = **102**다. 그 밖 파일의 예상 밖 실패는 **0**이다.

### 3.2 요구된 단독 실행

| 파일 | tests/pass/fail |
|---|---:|
| `p2-2de-design.test.js` | **50/8/42** |
| `p2-2-identity.test.js` | **32/21/11** |
| `p2-2-identity-r.test.js` | **30/7/23** |
| `p2-2-identity-r2.test.js` | **26/0/26** |
| `p2-2c-r.test.js` | **48/48/0** |
| `p2-2c-r2.test.js` | **25/25/0** |
| `p2-2c-r3.test.js` | **9/9/0** |
| `merge.test.js` | **5/5/0** |
| `conflict.test.js` | **13/13/0** |
| `concurrency.test.js` | **18/18/0** |
| `idempotency.test.js` | **19/19/0** |
| `integrity.test.js` | **12/12/0** |
| `resolved-retention.test.js` | **15/15/0** |
| `editor-ui.test.js` | **9/9/0** |
| `autosave.test.js` | **8/8/0** |

### 3.3 기준 81건과 이름 단위 비교

기준 `475d973`을 `%TEMP%`에 `git archive -o`로 독립 추출해 `p2-2de-design.test.js`를 재실행했고 **26/5/21**을 확인했다. 임시 디렉터리는 실행 뒤 삭제했다.

- 기준 전체 실패 81건 중 다른 파일의 60건과 설계 파일의 동일 이름 20건, 합계 **80건 유지**.
- 제거 1건: `P2DE-H4-OBSERVATION-ORDER`.
- 정합·강화로 실패 집합에 들어온 3건: 위 테스트를 실제 popup 경로로 바꾼 `P2DE-H4-OBSERVATION-ORDER-POPUP`, `P2DE-H1-STALE-NEWID-CURRENTGEN`, 강화된 `P2DE-M2-RESOLVE-RETRY-NODUP`.
- 신규 실패 **19건**: DER-H1 1, H2/M1 4, DER-M2 1, upgrade 4, M4 2, 결정 ③·④ 2, 실패 주입 4, Q3 snapshot 1.
- 산식: **81 - 1 + 3 + 19 = 102**. 개발자 보고의 유지 80/정합 3/신규 19/예상 밖 0과 일치한다.

## 4. 필수 항목 해소 판정

| 항목 | 판정 | 독립 근거 |
|---|---|---|
| DER-H1 | **해소** | E1~E3를 모두 요구하고 무버전·필드 부재·`metaEpoch`를 증거에서 제외했다(`storage-design.md:922-929`). upgrade/복원 테스트도 직접 경로를 탄다. |
| DER-H2 | **부분 해소** | `h`/`oh`/관측 순서 3층 분리는 옳지만 `H`의 충돌 저항·정규 직렬화와 `oh`의 정렬/중복/coverage 정확 필드가 정의되지 않았다(`:1057-1069`). |
| DER-H3 | **해소(운영 근거는 G0 미확정)** | §13의 미대응 삭제 문장을 canonical Q4로 통일했고 전문 검색에서도 단순 부재 자동 삭제·제외 규칙은 남지 않았다(`:421,607,645,1102-1115`). |
| DER-M1 | **해소(설계·테스트)** | 추출기→popup→store→coordinator→provenance 전달 및 첫 op 고정 규칙, 실제 popup 경로 테스트가 있다(`:992-1008`; 테스트 `:522-553`). |
| DER-M2 | **부분 해소** | 원본 결과와 변형 `x`를 분리해 단일 done 모순은 해소했다. 그러나 32비트 현행 해시 충돌과 변형/격리 키 무제한 증가는 해결되지 않았다(`:952-958,1189`). |
| DER-M3 | **해소** | `v/gen/gen0`, hv 없는 done, legacy 격리, 큐 이관을 결정적으로 정의했고 합성 fixture가 각 형식을 포함한다(`:1125-1138`). |
| DER-M4 | **부분 해소** | trusted/untrusted/unknown·동률·미래·역행 규칙은 추가됐으나 상수의 실측 근거가 없고 테스트는 동률/1시간 미래 두 경계만 다룬다(`:999-1009`; 테스트 `:629-658`). |
| DER-L1 | **해소** | §14-9가 확정 ①~④와 남은 결정 3건을 분리한다(`:1192-1203`). |
| 기술 조건 1 | **부분 해소** | DER-H2/M2의 해시 계약이 남는다. |
| 기술 조건 2 | **부분 해소** | 전달·불신 규칙은 있으나 경계값과 정규형 테스트가 부족하다. |
| 기술 조건 3 | **부분 해소** | 복수 hash 결과 모델은 있으나 hash 충돌과 무제한 변형 저장이 남는다. |
| 기술 조건 4 | **해소** | upgrade 규칙과 fixture가 존재하고 P1 대조를 포함한다. |
| 기술 조건 5 | **부분 해소** | phase-1 일반/QUOTA, restart, stale refresh, cleanup, S1 generation은 있다. 추적표가 요구한 **orphan 정리와 restore-backup/meta-conflict 실패 주입은 “향후 확장”으로 남았다**(`:1044`). |
| 기술 조건 6(WEAK 4건) | **해소** | #15 gen/gen0 전제, #18 실제 popup, #20 결정적 backup key/실패 주입, #22 명시적 invalid·사유·무복원·열림을 확인한다(`:870-877`). |
| 기술 조건 7 | **부분 해소** | immutable snapshot 규칙은 생겼지만 `onChanged` 메모리 확인은 최종 동시 변경을 원자적으로 막지 못한다(`:1051-1055`). 테스트도 승인 callback 중 변경만 검증한다. |
| 확정 결정 ① | **해소** | 측정 전 eviction 금지, 보호 참조, 측정 계획이 명시됐다(`:983-990`). |
| 확정 결정 ② | **해소** | 무버전 기록은 사실상 증거 불가·격리, E1~E3가 확정 정책과 같다. |
| 확정 결정 ③ | **해소(행 경계는 G0 미확정)** | `removal-unconfirmed` S1 + 전체 Excel 차단으로 일치한다. |
| 확정 결정 ④ | **해소** | legacy apply는 사용자 필드만 허용하고 식별 메타데이터는 불변이다(`:932-937`). |
| §13/§14 Q4 | **해소(운영 DOM 미검증)** | 하나의 규칙으로 정리됐다. G0 전에는 삭제 근거 없음으로 처리한다. |

## 5. DER-H2 심층 검토

### 5.1 세 층 분리

`h`는 requestId 하나가 가리키는 고정 op의 멱등성, `oh`는 같은 장바구니 관측 상태, `extractedAt+clock`은 관측 순서라는 분리는 정확하다. 따라서:

- 완료 뒤 동일 상태 재클릭은 새 requestId의 `applied/unchanged` 새 관측이어야 하고 duplicate가 아니다.
- 미완료 상태에서 `oh`가 같을 때만 첫 op(첫 `extractedAt`)를 재전송한다.
- 같은 requestId의 시각만 다른 op는 conflicting duplicate로 격리하고 원본 결과를 보존한다.
- hv 없는 완료 기록은 옛 필드 목록으로 비교하므로 업그레이드 전 requestId 의미를 유지한다.

현재 popup의 `importRequest`는 창 메모리에만 있지만, store가 성공적으로 기록한 뒤 worker가 재시작하는 경로는 `draftOp:<requestId>`의 고정 op가 담당한다. popup을 닫았다가 다시 여는 것은 재추출을 수반한 새 관측이므로 새 requestId가 맞다. 이 경계는 설계상 성립한다.

### 5.2 남은 반례

1. **해시 충돌:** 현재 `shared/coordinator.js:270-274`는 32비트 DJB2 계열이다. 메모리 반례 실행에서 서로 다른 상품명 `13jbmfc1wa94av`와 `hyt16g1vxceuv`가 동일 hash `1r29xrr`를 만들었다. 설계의 `H`가 알고리즘·원문 동등성 재확인을 지정하지 않으므로 현행을 확장하면 다른 op를 duplicate로 오인할 수 있다.
2. **`oh` 정규형 부재:** `storage-design.md:1064`의 “품목별 … coverage 요약”은 품목 정렬 키, 동일 상품 복수 행의 multiplicity, 객체 키 순서, `unread/mergedCards` 등 정확한 coverage 필드를 정의하지 않는다. DOM 순서만 바뀐 동일 상태가 다른 `oh`가 되거나, 중요한 판독 근거 변화가 같은 `oh`가 될 수 있다.
3. **경계 사례 누락:** 13개 표에는 품목 순서만 변경, coverage 배열 순서만 변경, 동일 origin 복수 행, malformed/invalid `extractedAt`, 신뢰 경계 정확히 ±1초/2초/5분/10분, popup 종료 후 저장된 pending op 재발견이 없다.

필수 보완은 (a) 버전된 canonical encoder, (b) SHA-256 등 충돌 저항 digest 또는 digest 충돌 시 canonical payload 비교, (c) `oh`의 정렬·중복·coverage 필드 명세, (d) 위 경계 테스트다.

## 6. DER-H1 증거 모델

E1(조정자 직접 기록), E2(seq 단위의 생성/삭제 세대), E3(metaSchema와 직접 관찰한 `hadMeta:false`)를 모두 요구하므로 사용자 결정 ②보다 약하지 않다. `metaEpoch`, 무버전, 단순 필드 부재, `source`는 증거에서 제외됐다. P2-2d 이후 조정자가 생성한 세대 일치 tombstone/v2 충돌 항목만 무메타 복원을 허용한다.

구현 시 주의점은 구형 클라이언트가 `baseItem`을 보내지 않았다는 이유로 `hadMeta:false`를 만들면 안 된다는 것이다. 반드시 조정자가 현재/삭제 직전 품목을 직접 읽은 경우만 E3를 기록해야 한다. 테스트 `P2DE-DER-H1-LEGACY-NOMETA-ISOLATE`는 invalid와 기록 보존만 허용해 실제 `openLegacyReviews` 격리를 강제하지 않으므로 WEAK로 분류했지만, 별도 `P2DE-UPG-LEGACY-ISOLATE`가 이관 격리를 검증한다.

## 7. Q4 정합

전문 검색 결과 §13 M11/M13, reconcile 단계, 제외 전환, 배송 그룹 부재, §14-3-12가 다음 한 규칙을 따른다.

- `seen`에 있고 체크 해제: `unchecked`로 보존.
- `complete:false`: S3, 기존 품목 불변.
- product/variant는 같고 line/seller가 바뀜: S1 `key-changed`.
- 단순 부재(G0 전): S1 `removal-unconfirmed`, 삭제·제외 없음, Excel 차단.
- G0로 실제 삭제의 충분한 근거가 확정된 뒤에만 제거 + 복원 기록.

따라서 DER-H3는 문서 수준에서 해소됐다. 실제 삭제/품절/로딩 DOM 근거는 사용자 수동 G0가 끝나기 전까지 **미확정**이다.

## 8. DER-M1~M4

| 항목 | 검토 |
|---|---|
| M1 전달 | 실제 extractor 결과의 `extractedAt`을 popup op와 provenance까지 전달하고, 같은 op 재시도는 첫 값을 고정한다. 테스트가 값을 직접 주입하지 않고 popup을 통과한다. |
| M2 복수 결과 | `done[r].h` 원본과 `x[h′]` 변형을 분리한 것은 정확하다. 다만 `x`와 `draftOpRejected` 무제한은 MAX_DONE 1,000을 한 requestId로 우회해 storage quota를 소진할 수 있다. 삭제 기록 정책 ①은 tombstone의 자동 삭제 금지이지, 공격/결함성 conflicting duplicate를 무제한 보존하라는 결정이 아니다. |
| M3 migration | `refreshedAt` 없는 itemized record는 `gen0=gen`, 있는 record는 `gen0=null`, legacy는 격리, hv 없는 done은 그대로라는 규칙은 기존 생성/갱신 코드(`coordinator.js:184-201`)와 대조해 구현 가능하다. 중단 후 재실행 시 key/내용이 결정적이어야 한다. |
| M4 clock | 안전 실패(S1)는 데이터 손실을 막는다. 그러나 1초/2초/5분/10분은 근거가 없는 기술 기본값이고 테스트는 동률·1시간 미래뿐이다. boundary/rollback/invalid/오래된 frozen op를 추가하고 G0·실사용 telemetry 전에는 설정 상수로 격리해야 한다. |

## 9. 원자 저장·Q3

상세/backup 선기록 → draft 효과·권위 포인터·done 한 번 → 정리 순서는 chrome.storage의 한 `set` 호출 내 키 묶음 원자성과 맞는다. 결정적 key, stale refresh 재처리, quota/worker restart 표도 일관된다. 다만 orphan 정리와 backup 복구 중 meta-conflict/실패는 테스트가 아직 없다.

Q3의 `{draftSeq,s3Gens}` 토큰, 매 시도 소비, 승인 뒤 재읽기, snapshot 하나로 exportRows/XLSX를 만드는 규칙은 이전보다 강하다. 그러나 `onChanged`는 비동기 알림이다. 다른 창의 storage write가 “메모리 최신 seq 확인” 직후 또는 알림 전달 전에 완료되면 동기 XLSX 구간은 그 변경을 보지 못하고 이전 snapshot 파일을 만들 수 있다. 현 테스트(`tests/unit/p2-2de-design.test.js:788-814`)는 confirm callback 안에서 변경하고 300ms를 기다려 단순 재읽기만으로도 잡히므로 이 창을 검증하지 않는다.

구현 전 “race-free”의 의미를 다음 중 하나로 확정해야 한다.

- coordinator가 export snapshot/lease를 한 draft 쓰기로 발급하고, 그 정확한 snapshot에서 파일을 만든다는 snapshot isolation을 계약으로 삼는다(발급 뒤 변경은 다음 export 대상).
- 또는 최신 상태 파일을 반드시 요구한다면 coordinator가 export lease 동안 변경을 직렬화/무효화하고, 파일 생성 완료 acknowledgement까지 세대를 관리한다.

브라우저 파일 쓰기와 chrome.storage를 한 트랜잭션으로 묶을 수 없으므로 “항상 최최신”과 “파일 쓰기 원자성”을 동시에 주장해서는 안 된다.

## 10. 재현 테스트 50건 판정

판정 합계: **VALID 45 / WEAK 5 / INVALID 0**. 실패 42건은 모두 명시된 미구현 경로에서 실패했다.

| # | 테스트 ID(접두사 `P2DE-`) | 판정 | 근거 |
|---:|---|---|---|
| 1 | C4B-DEL | VALID | 삭제 뒤 무메타 복원에서 origin/extracted 보존을 직접 단언 |
| 2 | C4B-DEL 대조(P1·L10) | VALID | 무메타 P1 결과 대조 |
| 3 | POLICY2-LEGACY-ISOLATE | VALID | 자동 적용 금지·현재값/기록 보존 |
| 4 | IDEMP-INVALID | VALID | invalid 종결·동일 ID 재전송 결과 |
| 5 | IDEMP-INVALID 대조 | VALID | 새 ID current 선택 탈출 경로 |
| 6 | IDEMP-STALE | VALID | stale 재전송의 옛 선택 차단 |
| 7 | H1-STALE-NEWID-OLDGEN | VALID | 새 ID라도 옛 gen 차단 |
| 8 | H1-STALE-NEWID-NOGEN | VALID | 갱신 기록의 no-gen 차단 |
| 9 | H1-STALE-NEWID-CURRENTGEN | VALID | gen/gen0 존재·갱신 전제를 먼저 단언 |
| 10 | H1-NOGEN-UNREFRESHED 대조 | VALID | 구 큐 P1 호환 |
| 11 | HASH-COVERAGE | VALID | coverage가 request hash 의미에 포함됨을 검증 |
| 12 | EDITOR-REASON | VALID | 실제 UI 고정 문구·탈출 안내 |
| 13 | REBASE | VALID | 사용자 규격+원격 metadata-only 변경 |
| 14 | R2M1 무료→유료 | VALID | shipping.status S2·Excel 차단 |
| 15 | R2M1 금액 X→Y | VALID | totalPrice S2·사용자 값 보존 |
| 16 | Q3-EXCEL | VALID | 매 시도 2차 승인 소비 |
| 17 | R2H1 | VALID | generation 상세·권위 포인터 |
| 18 | R2H1-FAILURE | VALID | 선기록/draft 실패·결정적 재시도 |
| 19 | H4-OBSERVATION-ORDER-POPUP | VALID | 실제 extractor+popup, S1·Excel까지 검증 |
| 20 | M2-RESOLVE-RETRY-NODUP | VALID | 정확한 backup key와 효과 1회 |
| 21 | REJECTED-NO-DUP-QUARANTINE | VALID | 동일 변형 재격리 방지 |
| 22 | POLICY1-NO-PROOF | VALID | schema 표지만으로 무메타 증거 불인정 |
| 23 | POLICY1-GENERATION-MISMATCH | VALID | invalid 코드·무복원·충돌 열림 |
| 24 | C4B-DEL-SHIPPING | VALID | `shipping.group`까지 삭제 복원 |
| 25 | POLICY4-NO-EVICTION | VALID | 305건 자동 삭제 금지 |
| 26 | Q1-EXCLUDED-S1 | VALID | 제외 품목 관련 S1도 전체 차단 |
| 27 | Q1-EXCLUDED-S2 대조 | VALID | 기존 저장 충돌 차단 유지 |
| 28 | DER-H1-LEGACY-NOMETA-ISOLATE | **WEAK** | invalid/보존은 보지만 실제 격리 이동을 강제하지 않음 |
| 29 | H2-SAME-ID-NEW-EXTRACTEDAT | VALID | 시각만 다른 같은 ID와 원본 결과 보존 |
| 30 | H2-RECLICK-SAME-STATE 대조 | **WEAK** | 값·격리 없음만 확인; 새 requestId, `applied/unchanged`, provenance 최신화, `oh`를 단언하지 않아 현 코드도 통과 |
| 31 | H2-RECLICK-COVERAGE-CHANGED | VALID | 미완료 op의 coverage 변화 시 새 op |
| 32 | M1-POPUP-EXTRACTEDAT | VALID | 실제 popup 전달·provenance |
| 33 | M1-RETRY-FROZEN-EXTRACTEDAT | VALID | 재추출 시각이 달라도 첫 op 고정 |
| 34 | M2-APPLIED-THEN-VARIANTS | VALID | 원본+2변형+반복 재전송; 다만 stress는 별도 필요 |
| 35 | UPG-GEN-MIGRATION | VALID | refreshed 유무별 gen0 직접 확인 |
| 36 | UPG-DONE-NO-HV 대조 | **WEAK** | duplicate는 보지만 hv 없는 기록을 다시 쓰지 않았는지 직접 단언하지 않음 |
| 37 | UPG-QUEUED-RESOLVE-UNREFRESHED 대조 | **WEAK** | 행위는 보지만 이 테스트 자체는 v/gen/gen0 이관을 단언하지 않음(35번과 결합 시 보완) |
| 38 | UPG-QUEUED-RESOLVE-REFRESHED | VALID | gen0 불명 기록 no-gen stale |
| 39 | UPG-LEGACY-ISOLATE | VALID | 상세 전체·openLegacyReviews·기존 표식 이동 |
| 40 | UPG-V1-NOMETA-REFUSED | VALID | 무버전 deleted-elsewhere 복원 거부 |
| 41 | M4-TIE | VALID | 동률 상이값 자동 선택 금지 |
| 42 | M4-FUTURE | VALID | 1시간 미래 불신·S1 |
| 43 | DEC3-REMOVAL-UNCONFIRMED-EXCEL | VALID | Q4 결정 ③ 직접 검증 |
| 44 | DEC4-LEGACY-USER-FIELDS-ONLY | VALID | 허용 필드 적용·metadata 거부 |
| 45 | FAIL-PHASE1-WRITE | VALID | 일반 선기록 실패 |
| 46 | FAIL-PHASE1-QUOTA | VALID | quota 시 효과 비노출 |
| 47 | FAIL-RESTART-BETWEEN | VALID | 선기록 직후 worker 중단 |
| 48 | FAIL-STALE-REFRESH-CRASH | VALID | 갱신 record/draft 사이 중단 |
| 49 | FAIL-CLEANUP 대조 | VALID | 정리 실패 후 다음 처리 |
| 50 | Q3-SNAPSHOT-RACE | **WEAK** | 승인 중 변경은 잡지만 최종 seq 확인 직후/알림 전 변경 창은 못 검증 |

## 11. P1 호환

현재 제품 코드는 무변경이고 merge/conflict/concurrency/idempotency/integrity/resolved-retention/editor/autosave 단독 테스트가 전부 통과했다. 설계의 hv 없는 done 옛 필드 비교, provenance 없는 품목의 기존 reconcile, unrefreshed itemized 기록 no-gen 허용은 업그레이드 호환 방향이 맞다.

구현 gate는 다음과 같다.

1. `store.js`의 현행 `done 존재 = applied`를 `isTerminal`/`isApplied`로 분리하고 invalid/stale/rejected에서 편집 내용을 adopt하지 않는다.
2. hv 없는 완료 기록을 다시 쓰지 않고 옛 content field 목록으로만 비교한다.
3. legacy 격리는 확정 정책에 따른 의도적 P1 동작 변경임을 L10의 “P1과 같다” 범위에서 명시적으로 제외한다.
4. P1 완료 기록 1,001건 경계와 혼합 상태 prune, old queue의 service-worker restart를 통합 테스트한다.

## 12. 남은 결정 3건·시계 상수 의견

1. **측정 수치·정리 방식:** 지금 고정값을 정하지 않는 것이 맞다. 합성 100/1,000/5,000/10,000건과 실제 프로필의 bytes/p50/p95를 먼저 측정하되, 사용자 실제 프로필 진단은 명시 동의·로컬 집계만 사용한다. tombstone 보호 참조는 어떤 수치에서도 삭제 금지다. conflicting duplicate `x`는 tombstone 결정과 분리해 방어 상한/집계 정책을 설계해야 한다.
2. **manifest version:** P2-2 정식 배포 시 상향을 권장한다. 운영상 migration 경계·지원 진단에 유용하지만 E1~E3의 무메타 증거로 사용해서는 안 된다.
3. **직접 추가 품목 증거:** 현 설계처럼 불인정을 권장한다. `source:'직접 추가'`는 사용자/구형 코드가 만들 수 있어 조정자의 직접 관찰 증거가 아니며, 잘못 신뢰하면 다른 상품의 무메타 행을 자동 복원할 수 있다.
4. **시계 상수:** 1초/2초/5분/10분을 확정 정책으로 보지 말고 named configuration으로 둔다. 정확 경계, sleep/resume, NTP 전후, invalid ISO, worker restart를 테스트하고 S1 발생률을 측정한 뒤 조정한다. 안전 실패(S1)는 유지한다.

## 13. 새로 발견한 문제

| ID | 심각도 | 문제·반례 | 근거 |
|---|---|---|---|
| R2-N1 | **High** | 요청 `H` 알고리즘·충돌 처리 미정. 현행 32비트 해시에서 서로 다른 두 item name이 `1r29xrr`로 충돌해 다른 op가 duplicate로 오인될 수 있음 | `shared/coordinator.js:270-274`, `storage-design.md:1063` |
| R2-N2 | **High** | Q3의 onChanged 메모리 seq 확인은 확인 직후/알림 전 동시 write를 원자적으로 막지 못해 승인 snapshot보다 최신 변경을 빠뜨린 Excel을 만들 수 있음 | `storage-design.md:1051-1055`, `tests/unit/p2-2de-design.test.js:788-814` |
| R2-N3 | **Medium** | `oh` canonical schema(정렬·multiplicity·coverage 정확 필드)가 없어 동일 상태 안정 판정과 근거 변화 감지가 구현마다 달라질 수 있음 | `storage-design.md:1064,1068-1069` |
| R2-N4 | **Medium** | 한 requestId의 `done.x`와 `draftOpRejected`가 무제한이고 MAX_DONE에 세지 않아 quota를 우회 소진 가능. 2변형 테스트만 존재 | `storage-design.md:952-957,1189`; 테스트 `:556-573` |
| R2-N5 | **Medium** | 기술 조건 5의 orphan 정리·backup restore/meta-conflict 실패 주입이 아직 “향후 확장”이어서 추적표 완료 조건을 충족하지 못함 | `storage-design.md:862,1026-1046` |
| R2-N6 | **Low** | 동일 상태 재클릭 대조가 새 requestId·unchanged·provenance/oh를 확인하지 않아 핵심 새 동작 없이 통과 | `tests/unit/p2-2de-design.test.js:488-501` |

해시 반례 명령은 Worktree 파일을 만들지 않는 `node -e` 메모리 실행이었고 결과는 `{"hash":"1r29xrr","a":"13jbmfc1wa94av","b":"hyt16g1vxceuv","i":138452}`였다.

## 14. 최종 판정과 착수 조건

### 판정

- **§14 통합 설계-R2: CONDITIONAL PASS.** DER-H1/H3/M1/M3/L1과 확정 결정 ①~④는 해소됐다. 그러나 사용자 강조 대상 DER-H2의 hash/`oh` 계약, Q3 race-free 정의, 무제한 변형 보관은 구현 전에 닫아야 한다.
- **재현 테스트: CONDITIONAL PASS.** 숫자·의도 실패는 정확하고 INVALID는 없지만 5건이 WEAK하며 해시 충돌, `oh` 정규형, clock 경계, orphan/backup, 진짜 최종 Q3 race가 빠졌다.
- **P2-2d/e 구현 착수: 조건부 가능.** 저장 스키마·gen 이관 등 독립 부분의 준비는 가능하지만, 아래 기술 조건을 설계·테스트에 먼저 반영하지 않은 채 P2-2d1/e2를 완료 처리해서는 안 된다.

### 구현 전 기술 조건

1. 버전된 canonical payload와 충돌 저항 hash(또는 digest 충돌 시 canonical payload 비교), `oh` 정렬/multiplicity/coverage 명세를 확정한다.
2. `done.x`/격리 키의 quota 방어를 tombstone 정책과 분리해 설계하고 stress·collision 테스트를 추가한다.
3. Q3의 보장 수준을 snapshot isolation 또는 coordinator export lease로 명확히 하고 최종 변경 창 반례를 통과시킨다.
4. orphan 정리, restore-backup/meta-conflict, phase-2 중단, 혼합 done 1,001건, clock 모든 경계 테스트를 추가한다.
5. WEAK 5건의 누락 단언을 보강한다.

### 사용자 결정·G0 조건

- 측정 후 tombstone 정리 수치/방식, manifest version, 직접 추가 품목 증거는 사용자 결정으로 남는다. 검증자 권장은 §12와 같다.
- Q4의 “실제 삭제 충분 근거”와 추출 안정성은 수동 G0 전까지 미확정으로 유지하며, 그 전에는 `removal-unconfirmed` S1 + Excel 차단을 적용해야 한다.

