# E4 source discard 최소 승인안 (단일안 — 승인 전 구현 안 함)

근거: cond2 문구 4("16KB 초과 또는 저장 한도 때문에 옮길 수 없지만 storage-record:v1 digest 는 계산 가능한 원소는 `{type:'import-quarantine-source-discard', sourceKey, sourceRecordDigest}`로만 직접 폐기 … 최신 snapshot 의 full sourceKey 와 현재 raw value digest 가 모두 일치할 때 한 draft set 에서 source 삭제·감사 warning·done 증거 … 불일치는 stale invalid·효과 0"), cond2 §0-1 관찰·§8(sourceRecordDigest domain 미지정), 문구 6(recovery-only dispatcher 5 op), A2 audit schema(a2-refinement.md).

| 항목 | 최소안(권고) | 이유 |
|---|---|---|
| 1. sourceRecordDigest domain | `s256:`+43 = SHA-256(storage-record:v1(`{domain:'quarantine-source:v1', sourceKey, value}`)) — value 는 `importStatus[sourceKey]` raw 원값 그대로 | entry(`quarantine-entry:v1`)·rebuild(`quarantine-rebuild:v1`)와 domain 분리 유지, sourceKey 까지 결속(다른 key 의 같은 값 오폐기 방지). codec·digest 실패 → 폐기 금지·차단 유지(문구 3·4) |
| 2. audit event | `import-quarantine-source-discarded`(E4)를 A2 audit event 허용 목록에 추가 | 문구 4 "감사 warning" 요구. 추가 전 구버전은 이 event 를 손상으로 보고 Excel 차단(fail-closed, 수용) |
| 3. subjectId · subjectDigest | subjectId = full `sourceKey`(비어 있지 않은 문자열, 형식 검사 그 외 없음), subjectDigest = `sourceRecordDigest` | 문구 2 "sourceKey 전체 저장". auditId 식(at 제외)은 기존 그대로 → 같은 sourceKey·같은 값의 재폐기는 같은 auditId(R2) |
| 4. opContent | 추가 필드 없음 — D-8 에서 이미 `sourceKey`·`sourceRecordDigest` 를 OP_CONTENT_FIELDS 에 추가 | hv2 정확 중복·변형 판정이 token 까지 덮음 |
| 5. done 증거 | 일반 hv2 완료 기록 `done[requestId] = {t: requestTime(op), h, hv:2, s:'applied'}`(새 done 필드 없음). source 삭제·E4 audit·done 을 한 draft set, readback 확인 뒤 pending 정리 | 새 schema 최소. 무엇을 폐기했는지는 audit(subjectId·subjectDigest)가 보존 |
| 6. mismatch 처리 | 최신 snapshot 의 sourceKey 부재·원값 digest 불일치·이미 이동된 원소 → 종결 `{status:'stale', code:'stale-version'}`(기존 code), 효과 0, source·audit 무변경 | 문구 4 "stale·효과 0", A2 해제 B 불일치와 같은 처리 |
| 7. 적용 범위 | 16,384 bytes 초과 또는 저장 한도(quota·set 실패)로 **이동할 수 없고** digest 는 계산 가능한 미격리 원소만. 상한(20) 초과분은 대상 아님(빈 칸이 생기면 이동 대상 — 문구 4). digest 불가 원소는 대상 아님(full raw backup 성공 전 차단 유지) | 문구 4 문언 그대로 |

- 함께 정해지는 것: dispatcher 의 5번째 op 형식 `{type:'import-quarantine-source-discard', requestId, sourceKey, sourceRecordDigest}`(+ 일반 source·createdAt), 화면 문구 8 의 한 record씩 token 처리.
- 승인 시 구현 단위: utils(sourceRecordDigest·E4 audit 검증) + coordinator dispatcher 1 경로 + 편집기 미격리 원소 폐기 버튼 + 시험. 다른 D 기능과 독립.
