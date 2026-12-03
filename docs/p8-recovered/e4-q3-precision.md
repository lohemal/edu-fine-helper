# E4·Q3·정책 승인 — 확정 계약 대비 정밀화 기록 (2026-12-03)

근거 승인: 사용자 지시 "D 최종 보완 및 출시 검증 단계 진입"(2026-12-03) §2·§3·§4. 확정 계약(feat-p2-safety `docs/contracts/p8/` 8건)은 수정하지 않는다. 이 문서는 계약이 정하지 않은 부분을 어떻게 채웠는지만 기록한다.

## 1. 정책 승인 (§2)

| 항목 | 확정값 | 구현 위치 |
|---|---|---|
| 재구성 백업 상한 | `P8_BACKUP_CAP = 5`. 같은 원본(SRV1 digest 일치)의 유효 백업은 재사용(새 쓰기 없음). 서로 다른 백업이 5개 이상이면 새 재구성 거절(원 컨테이너·차단 유지). 자동 삭제 없음. 형식이 맞지 않거나 digest 가 다른 기존 백업은 재사용하지 않음(정상 백업으로 보지 않음). 그런 백업도 개수에는 포함됨(삭제하지 않으므로 보수적) | `shared/coordinator.js` import-quarantine-rebuild |
| Excel 미저장 편집 | 저장을 먼저 시도(flush)하고, 저장이 끝난 뒤 저장소 snapshot(C1)으로 판정·행 생성. 저장이 끝나지 않으면 중단·안내. C1/C2 snapshot 일관성은 기존대로 | `editor/editor.js` exportExcel |

## 2. E4 source discard (§3, cond2 문구 4·6)

승인 7항목은 `e4-minimal-proposal.md` 와 같다. 구현하면서 정한 세부:

1. **digest 정의.** `p8.sourceRecordDigest(sourceKey, value)` = SRV1 digest(`{domain:'quarantine-source:v1', sourceKey, value}`). 빈 sourceKey, 판독 실패, codec 실패는 `ok:false` 이며 이 경우 폐기하지 않는다.
   - SRV1(codec 850fe4f)은 짝 없는 서로게이트를 escape 하므로 이런 값도 digest 계산 대상이다.
   - 실제 저장소(JSON)에서 digest 를 계산할 수 없는 경우(깊이 초과 등)는 `importStatus` 컨테이너 판독 자체가 실패한다. 그러면 컨테이너 손상으로 처리되고 E4 대상이 아니다.
2. **대상 판정.** `p8.sourceDiscardCheck(draft, sourceKey)`로 판정한다. 아래 조건을 모두 만족해야 대상이다.
   - `importStatus` 를 판독할 수 있다.
   - sourceKey 가 무효 원소(미지 key 또는 형식 위반)다.
   - storage-record:v1 UTF-8 크기가 16,384 byte 를 넘는다.
   - digest 를 계산할 수 있다.
3. **저장 한도(quota) 사례는 fail-closed 로 제한한다.**
   - 계약 문구 4 의 "저장 한도 때문에 옮길 수 없는" 16KB 이하 원소는, 이동 실패를 증명할 영속 기록이 없다.
   - 그 기록을 새로 두려면 새 schema 가 필요하다. 그래서 이런 원소는 직접 폐기 대상으로 인정하지 않는다. 원본은 보존되고 가져오기 차단은 유지된다.
   - 격리 저장소에 빈 칸이 생기면(격리 기록 폐기 등) 기존 이동 경로가 다시 시도한다.
   - 이 범위를 넓히려면 별도 승인과 schema 결정이 필요하다.
4. **op 형식.** `{type:'import-quarantine-source-discard', requestId, sourceKey, sourceRecordDigest}`(+ source·createdAt)이다. hv2 입력 필드는 D-8 에서 이미 정한 것을 쓴다.
5. **처리 순서.** 이 op 는 recovery-only dispatcher 의 5번째 op 다(cond2 문구 6). 처리 위치는 회차 최상단이며, 기준은 최신 raw snapshot 이다(H-D-1).
6. **한 번의 쓰기(원자성).**
   - source 삭제, E4 audit(`import-quarantine-source-discarded`, subjectId = full sourceKey, subjectDigest = digest), hv2 done(`{t,h,hv:2,s:'applied'}`, 새 필드 없음)은 모두 `draft` 한 key 안에 있다.
   - 그래서 `chrome.storage.local.set` 한 번으로 함께 쓰인다(단일 key 쓰기 — 다중 key 비원자성 없음).
   - raw overlay 덮기 대상에 `auditWarnings` 를 추가했다. 다른 op 는 이 필드를 바꾸지 않으므로 원본 값(손상 값 포함)이 그대로 남는다.
7. **성공 판정과 pending 정리.** readback 으로 다음 셋을 모두 확인한 뒤에만 성공이다. 그 뒤에 pending 을 보호 삭제(`removePendingIfSame`)한다.
   - source 가 없다.
   - audit 가 일치한다.
   - done 이 applied 다.
8. **불일치·대상 아님.** 기존 code `stale-version` 을 쓰고 효과는 0 이다. 새 응답 code 는 없다.
9. **실패 처리.** 다음 경우는 모두 requestOnly error 다. 원본·pending 은 보존된다.
   - 컨테이너(importStatus·auditWarnings) 손상
   - audit 생성 실패
   - 쓰기 실패(quota 포함)
   - readback 실패
10. **재시도·응답 유실.** 같은 requestId 의 done 이 있으면 dispatcher 가 duplicate 로 응답한다. audit 은 auditId 가 at 을 포함하지 않으므로 다시 만들어지지 않는다.
11. **남는 경쟁.** 조정자는 단일 writer 이므로 다른 실행 맥락의 draft 쓰기는 없다. pending 조회와 삭제 사이의 경쟁은 기존 A2 범위의 알려진 한계(조건부 삭제 API 없음)와 같다.
12. **화면.**
    - 대상 원소에만 [원본 직접 폐기] 버튼을 둔다.
    - 1차 확인에서 대상·크기·digest 를 보여 준다. 2차 확인에서는 "삭제·되돌릴 수 없음·격리 사본/백업 없음·감사에는 이름·digest 만" 을 알린다.
    - 제출 직전에 새로 판독해 token 을 다시 확인한다.
    - 응답이 applied 이고, 새 판독에서 source 부재와 audit 이 확인될 때만 성공을 표시한다.
    - 대상이 아닌 원소는 사유만 보여 주고 버튼을 두지 않는다.
13. **이전 버전 호환.** E4 audit event 를 모르는 이전 버전은 이 audit 를 손상으로 보고 Excel 을 차단한다(fail-closed, 수용).

## 3. Q3 최소 기능 (§4, cond2 문구 5 · storage-design §14-3-9·§14-5)

- **사용한 전이.** 기존 확정 전이만 쓴다.
  - `incomplete-confirmed` 는 Excel 시도마다 재고지하고 그 시도 1회에 대한 승인(2차 승인)을 받는다.
  - 해제는 같은 쇼핑몰의 다음 완전 추출 import 에서만 한다. 기존 조정자 코드가 이미 처리한다.
  - 저장소 쓰기, 새 schema, 새 op 는 없다.
- **승인 범위.** 승인은 그 시도에만 쓰이고 소비된다. 승인 대상 key 는 같은 snapshot 의 `{seq, gens:[쇼핑몰, requestId, seq]}` canonical 값이다.
- **변경 감지.** 다음 각 시점에 새 snapshot 을 다시 읽는다. 품목이나 Q3 key 가 달라졌으면 파일을 만들지 않고 안내하며, 다음 시도에서 다시 묻는다.
  - 승인 창을 닫은 직후
  - 경고 확인 창에서 진행할 때(C2)
- **묻지 않고 차단하는 경우.** Q3 외의 다른 import 차단 사유나 A2·충돌 차단이 함께 있으면 묻지 않고 차단한다.
- **구현하지 않은 부분: 1차 승인.** 제한 적용 import `partial:'confirmed'` 의 writer 는 구현하지 않았다. 현재 `incomplete` 상태는 import-ack(K1~K5)나 다음 완전 추출로 풀 수 있으므로 사용자가 조치할 수 없는 영구 차단은 아니다.
- **구현하지 않은 부분: 자동 재질문.** P2-2e2 의 재확인 반복 상한(P2DE-EXPORT-RECHECK-*), 즉 변경 감지 시 같은 클릭 안에서 자동으로 다시 묻는 동작은 구현하지 않았다. 대신 파일 없이 중단하고 다음 클릭에서 다시 묻는다.
- **기존 기준선 시험 3건.** `p2-2de-design` 의 Q3 시험 3건은 기준선 실패로 남는다. fixture 가 D-2(a) 이전 형식(`gen`, seq 없음)이라 현재 계약에서는 무효 원소이기 때문이다.
