# P-8 조건 ② 정의 원천 복원 (D-restore) — 읽기 전용 조사 · 구현·실행 아님

작성 2026-12-03 · 코드·시험·계약·git 변경 없음. 동작 주장은 **미검증**. d-spec.md 의 공백 목록을 이어받는다.
약칭: V24/V23 = 아래 복원본(행 번호는 복원본 기준), c2/c3/m4/c5/dt = `feat-p2-safety/docs/contracts/p8/` 계약, coord/utils = `integ-p0/shared/{coordinator,utils}.js`(HEAD `2781113`).

## 0. 원본 탐색 결과 — **디스크 파일은 소실, 대화 기록에서 내용 복원 성공**
- 원래 위치: `C:\Users\monmi\AppData\Local\Temp\p2-2d3\next\gmarket-p8-design-v2.{3,4}.md`(round13 `p8-a2rec-contract.md:29-30` 에 SHA 기록: V24 `9f74ea57…`, V23 `b018ebde…`). 현재 `next\` 최상위 .md 전부·`next\p8v21\`(백업 `*.pre-cond4.bak`·`*.pre-cond5.bak` 포함) 비어 있음 — Temp 정리로 소실(p8v21 mtime 12-03 11:38).
- 없음 확인: git(공용 저장소 1개 = 13 worktree 모두 `Documents\edu-fine-helper-v1.1.1\edu-fine-helper\.git`) `git log --all --reflog -S` 로 `design-v2.4`·`design-v2.3`·`ack-items:v3`·`ackValidity`·`import-recover`·`import-discard`·`importStatusQuarantine`·`IMPORT_STATUS_MALLS`·`retainedFailureOps` = 0 commit(계약 디렉터리도 미커밋). stash 0, tag `v1.1.2` 뿐. `~\.codex`·`AppData\Roaming\orca`·`Documents`·`orca`·memory: 파일명·내용 0건(memory 는 언급만).
- **복원 출처**: Claude 대화 기록 `~\.claude\projects\C--Users-monmi-orca-workspaces-edu-fine-helper-hotfix-v112-gmarket-block\9f11c11a-….jsonl` + `subagents\agent-a7840263ad4f1b7c0.jsonl`. V24 = Write(11-24 02:42) → sed·node 치환(open-items 표·M6 요약) → Edit 5건 → 머리말 sed 2건 순서 재생. V23 = Write(11-24 02:04)(11-25 머리말 "대체 표시" 1줄 미반영).
- **검증**: 당시 Read 결과 4건과 대조 — 이후 수정된 행만 다르고 나머지 일치. c5:54-58 이 인용한 "설계 v2.4 22·34·61·265행"이 복원본 같은 행과 정확히 일치. 단 기록 SHA 와 바이트 불일치(이후 머리말 소수정 추정) → **내용 복원, 바이트 동일성 미확인**.
- 복원본 저장: 같은 폴더 `recovered-gmarket-p8-design-v2.4.md`(325행)·`recovered-gmarket-p8-design-v2.3.md`(272행).
- **지위 주의**: V24 는 "구현 미승인·계약·키·필드는 모두 제안, A2 승인 대상"(V24:8). dt 블록 1(설계 승인) 조건부·블록 2(A2) "A2 전체 미결"(dt:24). 확정 계약(c2:45·49, c3:54·73, c5:24)이 이름으로 가리키는 정의의 원천일 뿐, 그 자체가 확정 계약은 아니다.

## 1. v2.3/v2.4 인용 위치 (file:line → 말하는 내용)
| 위치 | 내용 |
|---|---|
| dt:3 | 결정표 v3 근거 = V24(> V23 > …) |
| dt:13-21 | 블록 1 V24 최종 승인 **조건부**, 하위 (v) Q-H1·(vi) digest 범위 미결 |
| dt:32 | A2 V24 추가분: `done[ack].a{m,r,d,v}`·`done[실패].f{m,k}`·`done.q`·`done[폐기].x`·`importStatus[mall].seq`·`recoveredFrom`·`ack.seq/digestVersion`·`IMPORT_STATUS_MALLS`·prune 보호 허용 키×2(최대 6)·`ack-items:v3` 원값 projector·op 3종 + `OP_CONTENT_FIELDS` 끝 `key`·`digestVersion`·`itemsDigest` |
| dt:75 / dt:143 / dt:198 | V24 추가 화면 문구 / 원 품목 `excluded` 기준(V24 §3-2) / V24 머리말 주석 |
| c2:94 | V24 §2-2 "격리 상한"·"같은 키" 행·이동 형식 `{value,at,seq}` → **대체됨**(c2 문구 1·2·4) |
| c2:95 | V24 §4-3 U-2 `{type:'import-quarantine-discard', key}` → **대체됨**(`{entryId, recordDigest}`) |
| c3:124-125 | V23 §3 "형식 ① 쇼핑몰 무관 → 지원 불가" 범위 → P5 도달 legacy 만 / 거절 실패 세대 → `rejectionId` |
| c5:54-58 | V24 22·34행(M1 출처 증명), §1-1(itemsDigest 증거), 61행(같은 W2 증명, K2·K4 → K4 는 순서만), 265행(1-4 K1~K5) → 위협 모델 한정 |
| round12 `…step1-r4.md:833` | 태그 [설계 V24:line] = A2 미승인 설계 |
| round13 `p8-a2rec-contract*.md`(7개, 예 `-r6.md:105-106`) | V24·V23 SHA-256 기록 |

## 2. 공백별 복원 결과
상태: **복원됨(출처)** / **기존 규칙으로 확정 가능** / **미정의**(→ §3 결정표).

### 2-1. K1~K5·ackValidity·ack 저장 위치·projector — **복원됨(V24 §1·§3, c5 로 의미 한정)**
- 요청 op(V24:39): `{type:'import-ack', mall, statusRequestId, digestVersion:'ack-items:v3', itemsDigest}`. 조정자 W2(V24:40-44): `importStatus[mall].ack = {requestId:A, at, seq:S, digestVersion, itemsDigest:D}` · `done[A] = {t, h, s:'applied', q:S, a:{m:mall, r:statusRequestId, d:D, v:digestVersion}}` · `importWarnings += {event:'ack', mall, requestId:statusRequestId, ackRequestId:A, at}`. 조정자가 다시 계산한 digest ≠ 요청 → invalid `ack-digest-mismatch`(V24:46).
- **ack 저장 위치 = `importStatus[mall].ack`**(원소 내부 필드). ack 대상 = 허용 쇼핑몰의 `incomplete`·`unsupported` 둘 다(K3 `f.k`, V24:60), `(unknown)` 제외(V24:202, c2:45).
- `ackValidity(draft, mall)` 순수 함수, Excel·편집기 공용(V24:48). 술어(V24:54-58):
  - K1 `ack` 평범한 객체, `requestId` 비어 있지 않은 문자열·`seq` 정수·`digestVersion==='ack-items:v3'`·`itemsDigest` 문자열 "정확히".
  - K2 `done[ack.requestId]` 존재 ∧ `s==='applied'` ∧ `q===ack.seq` ∧ `a` 평범한 객체 ∧ `a.m===mall` ∧ `a.r===importStatus[mall].requestId` ∧ `a.d===ack.itemsDigest` ∧ `a.v===ack.digestVersion`.
  - K3(V24:56·60) `done[F=importStatus[mall].requestId]` 존재 ∧ `f.m===mall` ∧ `f.k===importStatus[mall].state` ∧ `done[F].q===importStatus[mall].seq`.
  - K4 `ack.seq ≤ draft.seq` ∧ `ack.seq > importStatus[mall].seq` (c5:24·35: 순서만, 정체성 검사 아님).
  - K5 `ackDigest(draft, mall)` 계산 성공 ∧ `=== ack.itemsDigest`.
  - 결과(V24:62, c5:24): K1~K4 거짓 = "확인 기록 손상", K5 만 거짓 = "확인 무효·재확인" — 둘 다 예외 불성립. 반복 확인 = 같은 세대·같은 digest 면 no-op(`ackUnchanged:true`, ack 는 원 A 유지; V24:63, V23:159).
- `ack-items:v3` projector(V24 §3-1·3-2, 114-147): raw 만 읽음(`normalizeItem`·`migrate` 금지) → F-1 items 배열 / F-2 원소 평범한 객체 / F-3 raw `id` 문자열 1~256·lone surrogate 금지 / F-4 **전체 목록** id 중복 / 범위 = `source===mall` / F-5 필드별 원값 검증(id·name·option·quantity·quantityStatus·totalPrice·source·url·selected·optionText·**excluded `{reason,since,requestId}` exact**·shipping{status,confirmedByUser}·origin·rev) / F-6 `revs` 평범한 객체 / F-7 `revs[id]` 정수 / id UTF-16 오름차순 → `canonDigest('ack-items:v3', {mall, items})`(V24:122; 현 `utils:392-395` = `'s256:'+b64url(SHA-256(prefix+'\n'+canon))` 존재). 제외 필드 `unitPrice`·`provenance`·`extracted`·`sellerKey`·`shipping.sellerKey/evidence/group`(V24:155-157). 실패 → 계산 불가 = Excel 차단·확인 거절.
- 남는 것: dt:18 (v) Q-H1·(vi) 범위는 **사용자 하위 선택 미결** — V24 기본값(id 정렬 = 행 순서 무관 유지, 배송 그룹 제외)을 권고로 둔다(§3 D-9). K1 "정확히" 4필드 vs writer 의 `at` 5필드 불일치 → §3 D-3.

### 2-2. G1-1 seq S·done.q 발급원 — **기존 규칙으로 확정 가능**
- V24 K4 `ack.seq ≤ draft.seq`(V24:57) ⇒ S 는 `draft.seq` 계열. 현 W2 는 `seq = draft.seq + 1`(coord:1070) → 적용 시 `draft.seq = seq`(coord:1299), S3 incomplete 도 같은 경로. ⇒ **모든 실패·ack·rejection·recover W2 는 S = draft.seq+1, 같은 W2 에서 draft.seq=S, `importStatus[mall].seq = done[해당].q = S`**(V24:60). 멱등 재처리(같은 rejectionId)는 새 seq 없음(c3:54).

### 2-3. G1-2 importStatus[mall] 덮어쓰기(`(unknown)` 포함) — **복원됨(V23 §1-5·§3-2) + 현 코드 일치**
- V23:65 "새 실패로 대체 → 새 세대로 덮어씀 + `superseded` 이력, 옛 세대 보호 해제", V23:184 "같은 쇼핑몰 여러 건 → 각각 새 세대로 덮어씀, 마지막이 현재". 현 S3 writer 도 무조건 덮어씀(coord:1123). 덮어쓰면 ack 도 사라짐 = c2:45 "세대 변경 즉시 무효"와 정합. `(unknown)` 도 같은 규칙 → 앞 세대 M4 회수는 0 후보 = m4 "회수 불가"(fail-closed, 데이터 손실 아님 — 원문은 `draftOpRejected:*`).
- 형식 위반 원소는 회차 시작 시 먼저 격리(c2:41)되므로 덮어쓰기 대상은 빈 칸 또는 유효 원소뿐.

### 2-4. G1-4 incomplete / incomplete-confirmed 원소 — **부분 복원**
- V24 §2-1(V24:79): 원소 = 평범한 객체 + `state∈{incomplete, unsupported, incomplete-confirmed}` + `requestId` 문자열 + `seq` 정수 + `itemEffect===0`("신규 실패만; 기존 `incomplete-confirmed` 는 Q3 규칙"). V24 T-M2-3: itemEffect 누락 → 격리·차단.
- 현 writer(coord:1123) `{state:'incomplete', requestId, at(ISO, coord:20), reason, coverage}` — seq·itemEffect 없음 → writer 에 `seq:S`·`itemEffect:0` 추가 필요. **호환 문제 없음**: `v1.1.2` 태그에 `importStatus` 0건(`git show v1.1.2:shared/coordinator.js`), writer 최초 도입 f1ea1a9(11-20, 미출시).
- `done[F].f` 미기록(현 recordDone coord:688-689) → S3 W2 에 `q:S, f:{m, k:'incomplete'}` 추가 필요(V24:60).
- **미정의**: exact-key 여부·선택 필드 목록(→ D-1), `incomplete-confirmed` 의 필드·writer(현 writer 없음, `partial:'confirmed'` 는 utils:1164 에서 invalid; 시험 fixture `p2-2de-design.test.js:869·997` 은 `{state:'incomplete-confirmed', gen, requestId}` — seq 없음)(→ D-2).

### 2-5. G1-5 invalid-element reason — **부분 복원**
- `request-format-legacy` 원소: V23:169 `{state:'unsupported', code:'request-format-legacy', itemEffect:0, …}` + V24:79(requestId·seq) + c3:77(P5 도달 legacy 만). P5 정상 처리이므로 requestId = **원 요청 ID**(rejectionId 아님, sourceRequestId/Digest 없음; 그 두 필드는 c3:54 rejection 4 code 전용). → 형태 복원됨.
- 매핑 우선순위·5 reason 밖 위반(code·sourceRequest*·추가/누락 key) **미정의**(→ D-4).

### 2-6. G2-1 quarantine 컨테이너 — **대부분 확정 가능**
- 위치 `draft.importStatusQuarantine` — **복원됨**(V24:86 "draft.importStatusQuarantine[…]").
- 부재 = 빈 컨테이너, `null`·비평범 = 손상 — **기존 규칙으로 확정**: 같은 계열 A2 컨테이너 판정 `a2ContainerState`(utils:865-871: descriptor 없음 → absent·빈, null → corrupt). 최초 이동 W2 에서 생성.
- 초기 `nextSeq` = **1** — c2:33·67 "1 ≤ seq < nextSeq, nextSeq > max seq" 에서 유도(빈 컨테이너 최소값).
- `schemaVersion` 리터럴 — **미정의**(코드 전체에 schemaVersion 0건)(→ D-5).
- 참고 G1-0: `importStatus` 자체의 null 은 V24:85·c2:87 모두 "현행 D-2" 를 따르므로 현 coord:1456(undefined·null 통과) 유지 = **기존 규칙으로 확정**.

### 2-7. G2-3 rebuild backup key·예산 — **미정의**(c2 §8 "폐기 후 보존 기간·운영 총예산 미결" 명시)
- 기존 `draftBackup:` 접두는 결정적 문법 `draftBackup:<c>:<r>` 만 허용(coord:479-480·841-842) → 재사용 시 문법 충돌. (→ D-6)

### 2-8. G4-1 done.t 값 — **기존 규칙으로 확정 가능**
- 모든 done 은 `t = requestTime(op)`(coord:689·699), prune 은 t 순으로 지우고 watermark 를 t 로 올림(coord:899-907, I2·I3 coord:473-476). ⇒ `done[rejectionId].t = requestTime({requestId: sourceRequestId, createdAt: rawOp?.createdAt})`(검증된 원 ID 사용 — raw 판독 불가여도 계산 가능, coord:494-498). `now()` epoch 는 watermark 를 현재로 끌어올려 대기 요청 전체를 I3 로 막을 위험 → 채택 불가. ack·recover·discard done 도 각 요청의 requestTime.

### 2-9. G4-3 prune 보호 — **복원됨(V24 §2-3, V24:95-102)**
- `retainedFailureOps(draft) = ∪ mall∈IMPORT_STATUS_MALLS, isValidStatus(importStatus[mall]) : {importStatus[mall].requestId, importStatus[mall].ack?.requestId(K1 형식일 때만)}` → `prune` 보호 집합 = 기존 `protectedOpsOf`(coord:705) ∪ 이것. 최대 6. 격리·형식 위반 원소는 보호 안 함. rejection 원소는 requestId=rejectionId 이므로 `done[rejectionId]` 보호(c3:54 "일반 실패와 동일"과 정합). doneWatermark 는 실제로 지운 항목으로만 상승(V23:43).

### 2-10. import-discard / import-recover 요청 — **복원됨(V24 §4-3, V24:197-204)**
- `import-discard`: `{type:'import-discard', mall:'(unknown)', statusRequestId}`. 조건: 현재 `importStatus['(unknown)'].requestId===statusRequestId` ∧ `itemEffect===0` ∧ K3 성립 ∧ 원문 또는 요약 존재. 효과(한 W2): 원소 삭제, `importWarnings` `discarded`(원·폐기 requestId), `done[폐기].x = {m:'(unknown)', r}`. 허용 쇼핑몰 대상 → invalid(T-M7-7).
- `import-recover`: `{type:'import-recover', mall, statusRequestId}`. 조건: 현재 requestId 일치 ∧ 허용 쇼핑몰. 효과: `importStatus[mall] = {…원 state·code, requestId:복구 id, seq:S, itemEffect:0, recoveredFrom:원 requestId}`, `done[복구 id].f`, 이력 `recovered`. **차단 해제 안 함**(이후 ack 필요).
- dispatcher 위치·5종 한정은 c2:49·c3:73 확정. 미정의: rejection 원소 재기록 시 `sourceRequestId/Digest` 처리(→ D-7).

### 2-11. G5-1 recovery op opContent — **부분 복원**
- V24/dt:32: `OP_CONTENT_FIELDS` 끝에 `digestVersion`·`itemsDigest` 추가(`key` 는 c2 로 대체). 현 목록(utils:1069)에 `recordDigest`·`backupKey`·`backupDigest`·`blockerId`·`mall` 있음. **`statusRequestId`·`entryId`·`sourceKey`·`sourceRecordDigest`·`sourceDigest` 는 어디에도 없음** → 넣지 않으면 같은 requestId·다른 대상이 hv2 정확 중복으로 오판(→ D-8). 결과 done 은 `import-discard` 만 `x` 복원, 나머지는 일반 hv2 done.

## 3. 남은 최소 결정표 (미정의 항목만 · 새 schema 최소)
| # | 항목 | 선택지 | 권고 기본값(근거) |
|---|---|---|---|
| D-1 | importStatus 원소 key 규칙 | (a) state 별 exact-key: 공통 필수 `state,requestId,seq,itemEffect` + 허용 선택 `at,reason,coverage,code,ack,recoveredFrom,request` / rejection 4 code 는 c3 7필드 + `at,ack` (b) 필수만 검사·추가 key 허용 | **(a)** — c2 exact-key 계열과 일치, 추가 key = 형식 위반(D-4 로 reason). `at` = ISO 문자열(현 coord:20 유지) |
| D-2 | `incomplete-confirmed` | (a) D-1 incomplete 와 같은 필드, writer 없음(Q3 미구현) → Excel 은 Q3 UI 없을 때 **차단**(fail-closed) (b) seq 없는 옛 형태(`gen` 포함) 허용 (c) P-8 범위에서 상태 자체 형식 위반 처리 | **(a)** — V24:79 상태 목록 유지, writer·UI 는 A10/Q3 승인 후. fixture(p2-2de:869·997)는 A7 기대 변경 대상으로 등록 |
| D-3 | ack exact-key | (a) `{requestId,at,seq,digestVersion,itemsDigest}` 5필드(writer V24:41 기준) (b) K1 문언 4필드, `at` 금지 | **(a)** — writer·표시와 일치, K1 "정확히"는 이 5필드로 해석 |
| D-4 | invalid-element reason 매핑·우선순위 | (a) 순서 not-plain-object → bad-state(누락/미지 state·state 별 code 위반·추가/누락 key) → bad-requestId(requestId·sourceRequestId·sourceRequestDigest·`import-reject:v1:` prefix/재계산 불일치) → bad-seq → bad-itemEffect, 첫 위반 1개만 기록 (b) c2 reason enum 확장(계약 변경) | **(a)** — c2:67 5 reason 닫힌 집합 유지 |
| D-5 | quarantine `schemaVersion` 리터럴 | (a) 정수 `1` (b) 문자열 `'import-status-quarantine:v1'` | **(a)** — 단순·비교 명확(미지 값 = 손상, c2:33) |
| D-6 | rebuild backup key·예산·보존 | key: (a) `draftQuarantineBackup:<UUID v4>` (b) `draftBackup:q:<uuid>`. 예산: (a) 동시 존재 상한 = rebuild blocker 수(실질 1~수 개), 상한 초과 시 rebuild 거절·차단 유지 (b) 별도 바이트 예산. 보존: (a) 폐기 후에도 자동 삭제 안 함(수동/후속 결정) (b) N일 | key **(a)**(coord:841 문법 충돌 회피), 예산 **(a)**, 보존 **(a)**(가장 보수적 — c2 §8 미결을 "삭제 없음"으로 고정) |
| D-7 | import-recover 로 rejection 원소 재기록 | (a) 7필드 유지 + `requestId=복구 id`·`recoveredFrom=rejectionId`, validator 는 `recoveredFrom` 있으면 rejectionId 재계산 대신 `recoveredFrom` 재계산 검사, M4 회수는 0후보 처리 (b) recover 는 rejection 원소 거부(invalid) — 재가져오기·ack 로만 | **(b)** — rejection 원소는 done[rejectionId] 가 보호(§2-9)되어 K3 불일치가 드물고, 새 schema 0 |
| D-8 | opContent 추가 필드 | (a) `OP_CONTENT_FIELDS` 끝에 `statusRequestId, digestVersion, itemsDigest, entryId, sourceKey, sourceRecordDigest, sourceDigest` 추가(없으면 필터돼 기존 hash 불변, utils:1070) (b) recovery op 별 별도 hash | **(a)** — 기존 hv2 방식 그대로 |
| D-9 | dt 블록 1 (v) Q-H1·(vi) digest 범위 | (v) 행 순서만 변경 시 확인 유지/무효, (vi) 배송 그룹·판매자 키 변화 유지/무효 | V24 기본값 **유지/유지**(id 정렬·제외 필드) — 사용자 승인 필요 |

- 위 외 d-spec 항목 중 G1-3(prefix 검증 위치)·G2-2(이동 회차·차단 기록 형식)·G4-2(done exact-key)·E4 7건은 이번 조사 범위 밖(원본에도 정의 없음 — V24 는 c2·c3 이전 문서).
- 착수 영향: §2-1~2-3·2-8~2-10 복원으로 **D-5(K1~K5) 착수 가능 조건은 D-3·D-9 승인**만 남는다. D-1·D-2·D-4·D-5 는 D-1 validator 착수 전, D-6·D-7·D-8 은 dispatcher 착수 전 결정 필요.
