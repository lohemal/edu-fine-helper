# 출시 범위 결정 — v1.2.0 후보 integ/v120-merge (2026-12-05)

이 문서는 출시 게이트 문서다. 범위·검증 결과·출시 제외 기능·남은 Low·남은 출시 조건을 한곳에 모은다.
처음 판(`integ/p0-release-fix` 4bd6959)은 후보 5d9b2df 기준이었다. 이 판은 배포 v1.1.2 와 핫픽스 C안을 병합하고 버전을 1.2.0 으로 올린 `integ/v120-merge` 기준으로 고쳤다.

## 1. 후보

| 항목 | 값 |
|---|---|
| 출시 후보 | `integ/v120-merge` (커밋은 7절). **Chrome 실행 검증·Codex 검증·사용자 승인 대기** |
| 기반 | `integ/p0-final-candidate` = `5d9b2df` (5d9b2dfe663a335c463bc7089124eee121bea0d0) — ref 는 움직이지 않았다 |
| 병합한 줄기 | 배포 v1.1.2(태그 `v1.1.2` = `b51263b`), 핫픽스 C안(`monmi0817-tech/hotfix-v112-gmarket-block` = `07859fb`). 둘 다 이력 보존 병합(--no-ff)으로 조상이 되었다 |
| 커밋별 대응 | `docs/release-gate/2026-12-05-v112-integration-map.md` |
| manifest 버전 | `1.2.0` (배포 1.1.2 보다 큼. Chrome 자리별 정수 비교, 시험 `v120-integration.test.js`) |
| 제품 코드 차이(5d9b2df 대비) | 병합 시점에는 `manifest.json` 버전 한 줄(뒤에 description, Low-3). 그 뒤 Fix-1(`shared/utils.js`·`shared/coordinator.js`·`editor/editor.js`)·Fix-2(`popup/popup.js`·`editor/editor.js` 문구)로 바뀌었다(4절) |

## 2. 검증 요약

| 검증 | 결과 | 근거 |
|---|---|---|
| 전체 회귀(integ/v120-merge) | 2180건 중 통과 2178, 실패 2 (커밋 a8f5fe8 에서 실행, 문서 커밋은 시험에 영향 없음) | `node --test "tests/unit/**/*.test.js"`. 실패는 3절의 출시 제외 시험 2건뿐이고 기준(5d9b2df: 2115건 중 2113 통과·2 실패)과 실패 key 가 같다. 늘어난 65건 = 병합으로 들어온 시험 57건 + 새 시험 8건 |
| 전체 회귀(Fix-1·Fix-2 뒤, 153a431 + 문서) | 2203건 중 통과 2201, 실패 2 — 실패 key 는 출시 제외 2건 그대로(새 실패 없음). 늘어난 15건 = Fix-1 12 + Fix-2 3 | `node --test "tests/unit/**/*.test.js"` + failkeys |
| 전체 회귀(배송비 3건 뒤, 1b0e92d) | 2223건 중 통과 2221, 실패 2 — 실패 key 는 출시 제외 2건 그대로(새 실패 없음). 늘어난 20건 = L 4 + REPEAT 8 + AMBIG 8 | `node --test "tests/unit/**/*.test.js"` + failkeys |
| 병합으로 들어온 시험 | 57/57 통과 | C안 `gmarket-block` 26·`cross-mall-import` 4, v1.1.2 `hotfix-v112` 27. 후보의 승인된 새 동작과 모순되는 시험의 조정·제외 내역은 대응표 3절(제외 9건은 원문을 `v1.1.2` 태그에 보존) |
| 새 시험 `v120-integration.test.js` | 8/8 통과(버전 올리기 전 6/8) | 버전·정체성, 11번가 주입 재시도 저장, 빈 저장소 가져오기, 합성 v1.1.2 저장 데이터의 업데이트·편집기 호환, G마켓 차단 유지. 결함 주입 3종 모두 검출 |
| 격리 합성 Chrome 실행 | **이 후보에서는 미실행** | 이전 375/375 는 5d9b2df 빌드(tar SHA-256 `94bd7991…cd6`) 결과다. integ/v120-merge 는 manifest 버전이 달라 빌드 해시가 다르므로 그대로 옮겨 쓸 수 없다 |
| Codex — Medium 5건 | PASS(5d9b2df 기준) | 업그레이드 혼재·SI2 2건·rebase·SI4. 제품 코드가 버전 한 줄 외에 같으므로 결론은 유지될 것으로 보이나, **이 후보에 대한 Codex 재검증은 아직 없다** |
| Codex — 합성 범위 | CONDITIONAL PASS(5d9b2df 기준) | 합성 DOM·격리 Chrome 범위. 실제 11번가는 판단 범위 밖 |
| Codex — 공정 Medium(시험한 빌드 증명) | **미충족** | 5d9b2df 빌드에 대해 재확인 진행 중이었고, 이 후보는 빌드가 바뀌었으므로 새 빌드로 다시 증명해야 한다 |

**미검증:** 실제 11번가 사이트에서 추출기 전체를 돌린 검증은 아직 없다(G0 최종 점검 대기, 5절). 실제 Chrome 에서 v1.1.2 설치본을 1.2.0 으로 덮어쓰는 업데이트도 아직 확인하지 않았다(합성 시험만 있음, 6절).

## 3. 이번 출시에서 제외하는 기능

### 3-1. 제외 목록

| 기능 | 설계상 동작 | 현재 코드 |
|---|---|---|
| **D5 — 일부만 읽힌 장바구니를 명시 확인한 뒤 제한 적용** | 팝업 미리보기의 `#confirmPartialBtn` 을 누르면 읽은 상품만 반영하고, 읽지 못한 상품은 그대로 둔다. 상태는 `incomplete-confirmed` 로 남긴다. | 버튼이 없다(`popup/popup.html` 에 없음). 팝업은 일부 판독 실패면 `partial:'preview'` 만 보낸다(`popup/popup.js:145`). 조정자는 `partial` 값으로 `'preview'` 외에는 받지 않는다(`shared/utils.js:1260`, `import-fields-invalid`). |
| **Q3 1차 승인 — 제한 적용 승인 기록(writer)** | `partial:'confirmed'` 요청으로 `incomplete-confirmed` 상태를 기록하고, 승인 버튼을 둔다. | writer 와 버튼이 모두 없다. `incomplete-confirmed` 를 만드는 코드 경로가 없다. Q3 **2차** 승인은 구현되어 있다: Excel 을 만들 때마다 다시 알리고 1회만 승인한다(`editor/editor.js:1152-1161`). 하지만 1차 상태가 만들어지지 않으므로 정상 사용에서는 이 경로에 닿지 않는다. |

### 3-2. 일부러 실패로 남기는 시험(삭제·건너뛰기·강제 통과 금지)

| 파일 | 시험 이름 | 실패 이유 |
|---|---|---|
| `tests/unit/p2-2-identity-r2.test.js:458` | `D5: 명시 확인 후에는 읽은 상품만 제한 적용 — …` | `#confirmPartialBtn` 이 없다 |
| `tests/unit/p2-2de-design.test.js:300` | `P2DE-Q3-EXCEL: 1차 승인(제한 적용) 뒤에도 …` | 전제인 1차 승인 버튼이 없다 |

이 두 시험은 미구현 기능의 계약 시험이다. 다음 중 어느 것도 하지 않는다.
- 삭제
- `skip`·`todo` 표시
- 단언 약화
- 기대값을 현재 동작에 맞추기

나중에 기능을 구현하면 이 시험이 그대로 통과해야 한다. 근거: `docs/release-gate/2026-12-04-s1-discard-d3-gate.md:140`.

### 3-3. 사용자가 겪는 것(현재 실제 동작)

장바구니 일부를 읽지 못하는 경우가 있다. 예를 들면 가격을 읽지 못한 행, 화면에 보이지 않는 상품 행, 수량 칸이 없는 행이 있을 때다.

1. **팝업:** "장바구니 일부를 읽지 못해 적용하지 않았습니다."가 오류 문구로 나온다(`popup/popup.js:94`).
   - 읽은 상품의 가격 변경도 반영하지 않는다. 목록은 그대로다.
   - "읽은 것만 적용" 버튼은 **없다**(D5 제외).
2. **편집기:** 상단에 "가져오기 실패 확인 필요 … Excel을 만들 수 없습니다"가 표시된다(`editor/editor.js:941-943`). Excel 생성이 막힌다(`editor/editor.js:776-778`).
3. **사용자가 할 수 있는 일(둘 중 하나):**
   - 장바구니 페이지를 새로고침한다. 모든 상품이 보이는 상태에서 **다시 가져온다.** 완전히 읽히면 그 쇼핑몰의 실패 상태가 풀린다(시험 `D5/SI9`).
   - 편집기의 가져오기 실패 창에서 **[확인]** 을 누른다(`import-ack`, `editor/editor.js:1005-1014`).
     - 그 시점의 현재 목록을 장바구니와 대조했다는 기록이다. 그 쇼핑몰은 더 이상 Excel 을 막지 않는다.
     - 이번에 읽은 값은 **적용되지 않는다.** 목록이 바뀌면 다시 확인해야 한다.
4. **할 수 없는 일:** 일부만 읽힌 장바구니에서 읽은 상품만 골라 반영하기. 이 기능은 다음 출시 대상이다.

## 4. 남은 Low — 현재 동작 유지(출시 비차단, Codex 판단)

### Low-1. 보류 폐기 뒤에도 출처 없는 이전 버전 S1 은 따로 해결해야 한다

- **현재 동작**
  - v1.1.2 이하에서 저장한 품목에는 관측 출처(provenance)가 없다. 이런 품목이 같은 쇼핑몰의 "같은 상품 확인 필요"(S1) 후보로 열려 있다고 하자.
  - 그 상태에서는 같은 쇼핑몰의 가져오기가 출처 혼재로 계속 보류(관측 순서 보류 S1)될 수 있다.
  - [보류된 장바구니 폐기]는 지금 보류된 기록 하나만 닫는다. 이전 버전 품목의 S1 은 닫지 않는다. 그래서 다음 가져오기가 다시 보류될 수 있다.
- **사용자 영향**
  - 업그레이드 직후 11번가를 다시 가져오면 "저장하지 않음(확인 대상으로 보관)"이 반복될 수 있다.
  - S1 이 열린 동안에는 Excel 생성이 막힌다.
  - 이전 버전 품목의 S1 을 **짝 지정·유지·제외·삭제** 중 하나로 해결하면 풀린다. 값 손실은 없다(자동 덮어쓰기·자동 종료 없음).
- **완화**
  - 편집기는 이 조건일 때만 안내 문구를 보여 준다. 위치는 S1 창과 폐기 직후 알림이다.
  - README 도 같은 내용을 안내한다.
- **근거**
  - `editor/editor.js:126-147` — 안내 문구 `LEGACY_HOLD_GUIDANCE` 와 표시 조건
  - `editor/editor.js:236-270` — 폐기 뒤 알림, 특히 265-268행
  - `shared/coordinator.js:461`, `:476`, `:760`, `:2583-2585` — 출처 혼재 보류 판정과 유지·제외 예외
  - `README.md:99`
- **판정:** 출시 비차단(Codex Low). 해결 경로가 화면에 있고 데이터 위험이 없다.

### Low-2. 백업 복구(restore-backup) 거부 진단 문구가 실제와 맞지 않는다(UI 버튼 없음)

- **현재 동작**
  - `restore-backup` 요청은 조정자에서만 처리된다. 편집기에는 이 요청을 보내는 버튼이 없다. 근거:
    - `docs/storage-design.md:1948` "restore-backup 의 편집기 UI 없음"
    - `editor/editor.js` 에는 표시용 라벨(`:784`, `:794`)만 있다
  - S2(필드 단위 `import-update`) 해결 백업에는 필드별 `base`·`current`·`incoming` 값이 있다. 하지만 항목에 품목 객체 `current` 가 없다.
  - 그래서 복구를 요청하면 `restore-base-missing` 로 거부된다(`shared/coordinator.js:1518`). 이때 진단 문구는 "백업에 해결 전 값이 없는 품목이 있어 아무것도 복구하지 않았습니다"다(`shared/utils.js:430`).
  - 실제로는 해결 전 값이 백업에 **남아 있다.** 문구가 사실과 다르다.
  - 편집기 S2 안내(`editor/editor.js:343`, `:348`, `:369`)와 README(`README.md:96`)는 "백업 되돌리기로 이전 값을 복원할 수 없습니다"라고 한다. 그런데 일반 사용자에게는 애초에 "백업 되돌리기" 버튼이 없다.
- **사용자 영향**
  - 정상 사용 흐름에서는 이 진단 문구를 볼 일이 없다(요청을 보내는 화면이 없음).
  - 사용자는 S2 를 고르기 전에 두 값을 확인해야 한다. 고른 뒤 화면에서 되돌릴 방법은 없다.
  - 고르지 않은 값은 `draftBackup:*` 에 남는다. 지우는 경로가 없으므로 데이터 손실은 없다.
- **근거**
  - `shared/utils.js:424-431`
  - `shared/coordinator.js:1488-1530`
  - `docs/release-gate/2026-12-04-s1-discard-d3-gate.md:131`, `:147`
- **판정:** 출시 비차단(Codex Low). 문구만 부정확하고 데이터 위험이 없다. 문구 정정은 다음 범위로 둔다(계약 변경 없음).

### Low-3(통합 중 발견) — 수정함. manifest `description` 이 G마켓을 안내하던 문제

- 이전: `manifest.json:5` "G마켓·11번가 장바구니 상품을 읽어 …"(v1.1.2 배포본과 같음)가 확장 관리 화면에 보였다.
- 사용자 승인(2026-12-05)으로 description 한 필드만 "11번가 장바구니 상품을 읽어 품의용 엑셀 파일을 만듭니다. (G마켓 가져오기 일시 중단)" 으로 바꿨다.
- host_permissions·권한·버전(1.2.0)·기능 동작은 바꾸지 않았다. description 은 확장 ID·저장소와 무관한 표시 문구다.
- 시험: `tests/unit/v120-integration.test.js` (description 문구·132자 이하·권한 불변·출시 노트 일치, 정체성 비교는 description 만 새 문구로 기대).

### Fix-1(Medium, 수정함 — 사용자 승인 2026-12-05). v1.1.2 배송비 행이 업데이트 뒤 상품으로 다루어지던 문제

- **증거:** 실제 v1.1.2 코드로 만든 저장소(격리 Chrome, `chrome-v120/U-v112-storage.json`, `results-v120-U-keep.json`·`results-v120-U-delete.json`). v1.1.2 배송비 행은 `shipping`·origin·provenance 가 없는 9필드 행이라 `isShipping` 이 거짓 → 상품 경로의 legacy-unmatched S1(incoming 없음) + 새 배송비 행 즉시 추가(중복), 편집기는 배송비 행에 Excel 제외를 보여 주고 새 배송비와 짝 지을 수 없었다.
- **판별(엄격):** `shared/utils.js` `isLegacyShippingRow` — 실제 v1.1.2 저장 형태 전체(태그 v1.1.2 `shared/utils.js` normalizeItem 9필드, `content/extractors/elevenst.js`·`gmarket.js` shippingItems): 키 정확히 9개, name '배송비', option '', id `11st-shipping-<시각>-<순번>`/`gm-shipping-<시각>-<순번>`(source 와 짝), url = 같은 쇼핑몰 도메인의 비상품 주소. 이름만 '배송비'인 상품 행(상품 id·상품 주소·origin)은 아니다. `isShippingLike` 를 조정자·편집기가 같이 쓴다.
- **동작(동작 변경):** 같은 쇼핑몰에 v1.1.2 배송비 행이 있으면 새 배송비 행을 바로 추가하지 않고 기존 `shipping-group` S1 하나(incoming = 새 배송비 행, candidates = 이전 배송비 행, 묶음 키 `shipping:<첫 이전 행 id>`)에 보류한다. 새 배송비가 없으면 `removal-unconfirmed`. **같은 가져오기의 상품은 정상 적용**(이전에는 이전 배송비 행 때문에 legacy-unmatched S1 에 함께 보류될 수 있었다). 명시 짝 지정만 승계(정규화한 행으로 `inheritShipping` — id·사용자 금액 유지, 금액이 다르면 기존 S2), 상품과의 짝·배송비 Excel 제외는 거부, 유지는 `kept`(같은 oh 재질문 없음). 자동 병합·삭제·중복 추가 없음, S1 미해결 동안 Excel 차단. 이미 제외(`excluded`)된 행은 서명 밖이라 기존 의미 유지.
- **시험:** `tests/unit/release-fix-v112-shipping.test.js` 12건(구현 전 11건 실패).

### Fix-2(Low, 수정함 — 재평가 대기). 다시 로드(↻) 없이 파일만 교체했을 때 대기 안내

- **현재 동작(격리 Chrome 변형 A):** 파일만 교체하고 ↻ 를 누르지 않으면 v1.1.2 service worker 가 남아 첫 가져오기가 "아직 처리되지 않았습니다"에서 기다린다(pendingOps 1, 데이터 손실 없음). 변형 B·D 는 다시 로드·재실행 뒤 1.2.0 worker 가 떠서 가져오기가 처리됨(pendingOps 0)을 보였다. 단, A 에서 남은 대기 요청 자체가 ↻ 뒤 처리되는 장면은 격리 Chrome 에서 직접 기록되지 않았다(A 는 그 전에 중단).
- **수정:** 팝업 대기 안내·편집기 대기열 안내에 "이 상태가 계속되면 chrome://extensions에서 해당 확장 프로그램의 다시 로드(↻)를 눌러 주세요. 요청은 보관되어 다시 로드 뒤 자동 처리됩니다." 추가. 뒤 문장은 시험 `tests/unit/v120-pending-reload.test.js` PEND-RELOAD(처리하지 않는 worker 아래 draftOp 보존 + 새 worker 기동·onInstalled 가 1회 처리)와 기존 `concurrency.test.js` worker 중단·재시작 시험에 근거한다. 자동 감지·저장 형식·background 로직 변경 없음.
- **판정:** Low. 격리 Chrome R3(9bb1b08, `chrome-v120-r3`)에서 파일 교체 뒤 옛 worker 상태(6/6 재현)·팝업 새 안내 표시를 확인했고, `chrome://extensions` 개발자 모드의 실제 새로고침(↻) 클릭 뒤 같은 requestId 가 다시 누르지 않아도 1회 처리(완료 기록 1건, 중복 없음, readback 일치)됐다. 편집기 대기 안내는 편집기 자신의 요청에만 표시된다(팝업 요청에는 표시 안 됨). 실제 UI 설치본의 Chrome 재시작만으로 업데이트하는 경로는 미검증.

### 배송비 3건 — 수정함(사용자 승인 2026-12-05, Codex v1.2.0 FAIL 대응). **재검증 필요**

Codex(9bb1b08 판정)는 `M-SHIP-REPEAT`·`M-SHIP-AMBIG` 를 출시 차단 Medium, `L-SHIP-NAME` 을 Low 로 판정했다. 승인된 순서(L → REPEAT → AMBIG)로 각각 시험 선행·구현했다(7절 커밋). 새 저장 필드·키 없음.

- **L-SHIP-NAME(Low) — 수정함.** `normalizeItem` 이 이름만으로 배송비를 정하지 않는다: 이름이 '배송비'여도 정상 상품 식별(`origin.product` 비어 있지 않은 문자열 — 조정자 `hasProduct` 와 같은 `utils.hasProductOrigin`)이 있으면 일반 상품. origin 이 없거나 손상·불완전하면 기존대로 배송비 행(손상 관측은 판독 모순 S3 로 fail-closed). v1.1.2 구조 판별 `isLegacyShippingRow` 무변경. 시험 `release-fix-ship-name.test.js` 4건(구현 전 3건 중 2 실패, 회귀 1건 추가).
- **M-SHIP-REPEAT(Medium) — 수정함.** 배송비 행도 기존 `extracted` 를 장바구니 관측 기준선으로 쓴다. 관측이 확정일 때만 b = `p.extracted.totalPrice`(p 에 기준선이 있고 p·q 판매자·정렬 members 가 같을 때만): 관측 = 사용자 값 → S2 없음·기준선 ← 관측 / 관측 = 기준선 → S2 없음(사용자만 바꿈, 값·기준선 유지) / 그 밖 → S2(base = b, 상태 base = b>0 ? 'paid' : 'free', 없으면 null — 결정 A), 해결 전 기준선 무변경. 미확인 관측은 기준선 무변경. S2 해결 시 배송비 행도 기준선 ← observed(편집기 S2 제외). stale 기준선 재정렬은 양쪽 배송비 행·같은 그룹·관측 provenance 일 때만. 시험 `release-fix-ship-repeat.test.js` 8건(구현 전 6 실패).
  - **계약 문구 변경:** `docs/storage-design.md` §14-7-26 7절(기준선 규칙 — "기준선과 같으면 S2 없음"), §13-7 4(배송비 행 기준선도 patch·resolve 로 되돌리지 않음·재정렬 조건), §13-3 S2 해결·§13-0-1 NEW-M2(배송비 행 포함), `shared/coordinator.js` S2 해결 주석.
- **M-SHIP-AMBIG(Medium) — 수정함(선택지 B 는 미구현, 결정 필요).** v1.1.2 배송비 행(판매자 근거 없음)이 후보인 묶음에서 이전 배송비 행과의 명시 짝은 이전 1개·새 배송비 1개일 때만(자동 짝 없음). 2개 이상이면 짝 거부(identity-pairs-invalid, 효과 없음). 새 배송비가 있는 묶음에서 이전 행 유지는 새 행 추가와 함께 이중 청구라 거부. 허용 해결 = 1:1 짝 또는 **A(새 배송비 추가 + 이전 행 삭제 — 기존 백업에 해결 전 값 보존, 새 행에 자동 적용 없음, 편집기 별도 명시 확인)**. 편집기는 "이전 버전의 배송비에는 판매자 정보가 없어 새 배송비와 정확하게 연결할 수 없습니다." 와 새 배송비의 판매자 키·금액 근거를 보여 준다. **B(이전 행 유지, 이중 청구 없이)는 기존 요청 형식으로 "이번 관측의 새 배송비 행을 추가하지 않음"을 표현할 수 없어 구현하지 않았다** — Excel 허용 여부 이전에 해결 경로 자체가 없다(결정 제안은 보고서). 시험 `release-fix-ship-ambig.test.js` 8건(구현 전 5 실패) + 기존 `V112SHIP-SELLERS`·`AMBIGUOUS`·`KEEP` 기대값 변경 3건(이유는 시험 주석·커밋).
- **동작 변경(사용자 영향):** 업데이트 뒤 v1.1.2 배송비 행이 여러 개거나 새 배송비가 여러 개면 짝 지정 대신 "새 배송비 추가 + 이전 행 삭제"만 고를 수 있다(직접 고친 이전 금액은 백업에만 남고, 필요하면 새 행 금액을 직접 고친다).
- **M-SHIP-BASELINE-GROUP-1(Medium, Codex 발견 — 수정함, 사용자 승인 2026-12-05):** M-SHIP-REPEAT 의 `inheritShipping` 이 다른 배송 그룹과 명시 짝을 지을 때 이전 그룹 기준선(extracted)을 새 그룹 행에 남겨, S2 미해결 중 같은 그룹을 다시 가져오면 그 값을 새 그룹 기준(base)으로 쓰던 문제. 그룹(판매자·정렬 members)이 다르면 기준선을 지우고(미확인 관측이어도), 새 그룹 기준선은 실제 관측(관측 = 사용자 값, 또는 S2 해결)으로만 기록한다. 시험 `release-fix-ship-group-baseline.test.js` 6건(구현 전 4 실패). 회귀 2237/2235/2(C 2건만). **재검증 필요**(R2·R3).
- **S2-OPEN-DUP-1(Medium, Codex 발견·출시 차단) — S2-SI2 로 수정함(사용자 승인 2026-12-05).** S2 가 열린 채 같은 장바구니를 다시 가져올 때마다 같은 품목·필드의 열린 S2 가 늘고(상품·배송비), 옛 기록도 적용될 수 있던 문제. 가져오기 S2 를 품목 단위 하나로 관리(기존 열린 기록을 그 자리에서 갱신 — 이전 관측은 최신 관측으로 대체), 열린 S2 필드 잠금, 최신이 아닌 해결은 stale, gen 에 S2 필드·관측 포함. 결정 D1(사용자 값으로 돌아와도 자동 종료 없음)·D2(배송비 미확인 관측은 무변경)·D3(새 결과 필드 없음). 계약 문구: storage-design §13-3·§13-8·§13-16 S2-SI2·§13-20·§14-3-3·I2 표·§14-7-26 7절, d3-gate §6-5. 시험 `release-fix-s2-dup.test.js` 14건(구현 전 12 실패) + 기존 1건 강화. 회귀 2251/2249/2(C 2건만). **재검증 필요**(R2·R3).
- **알려진 한계(출시 노트와 같은 문구):** 이전 버전에서 판매자 정보 없이 저장된 배송비 행이 여러 개라면, 업데이트 후 첫 가져오기에서 새 배송비 행으로 교체해야 할 수 있습니다. 이전에 직접 수정한 배송비는 새 행에 자동 반영되지 않으므로 다시 확인하고 입력해야 합니다.
- **선택지 A 확인(사용자 조건부 승인 2026-12-05):** 모호한 경우 A 만 제공한다. **선택지 B(이전 배송비 행 유지)는 이번 출시에서 제공하지 않는다** — identity-resolve 요청 계약(pairs = 'new' | 후보 id)을 확장하지 않았다. A 조건(다른 조합 거부·이중 청구/판매자 혼재 없음·새 배송비 누락 없음·취소 무효과·백업과 draft 저장 원자성·stale/중복 무효과·관측 판매자/그룹)은 시험 `release-fix-ship-ambig-a.test.js` 로 확인. A 로 추가한 새 배송비 행은 관측 금액을 기준선(기존 extracted)으로 가진다(M-SHIP-REPEAT 호환). 편집기 문구는 승인 문구 두 개를 그대로 쓰고, 백업에서 사용자가 직접 되돌릴 수 있다고 암시하지 않는다.

## 5. 남은 출시 조건(모두 충족 전 출시 금지)

| # | 조건 | 상태 |
|---|---|---|
| R1 | **실제 11번가 G0 최종 점검.** 사용자가 직접 한다. 절차: `docs/release-gate/2026-12-05-g0-11st-final-checklist.md` (대상 빌드: integ/v120-merge) | **미검증** |
| R2 | **Codex 검증 — integ/v120-merge 병합 결과·시험 조정·Fix 1·2·배송비 3건(L-SHIP-NAME·M-SHIP-REPEAT·M-SHIP-AMBIG) 수정** | **재검증 필요**(9bb1b08 판정 FAIL 이후 제품 변경) |
| R3 | **격리 합성 Chrome 실행을 이 후보 빌드로 다시 수행** | **재검증 필요**(9bb1b08 실행 `chrome-v120-r3` 이후 배송비 3건 제품 변경 — 특히 U 경로 "짝 지정·금액 다름·현재 값 선택"·다중 배송비) |
| R7 | **배송비 3건 수정 결과 확인**(M-SHIP-REPEAT·M-SHIP-AMBIG 출시 차단 해소 여부, AMBIG 선택지 B 결정) | **재검증 필요** |
| R4 | push·병합·출시는 각각 **별도 사용자 승인** | 미승인 |
| R5 | **G마켓 가져오기 비활성 유지.** `popup/popup.js:8-15` `MALL_IMPORT_POLICY` 'G마켓' = `blocked`. 해제는 별도 승인 사항이다. | 유지 중(시험 `v120-integration` D·`p2-safety-gmarket-block`) |
| R6 | **대응표 3절의 시험 9건 제외에 대한 사용자 확인** | 사용자 조건부 승인(2026-12-05) — 대응표 5절 감사, Codex 판정 대기 |

## 6. 버전·확장 정체성·저장 데이터·업데이트 경로

- **버전:** `manifest.json` 1.1.2(병합으로 받음) → `1.2.0`. README 제목 `v1.2.0`, `package.json`·`package-lock.json` 루트 버전 `1.2.0`. 1.2.0 > 1.1.2(Chrome 자리별 정수 비교).
- **확장 정체성:** 버전 외 manifest 필드(`manifest_version`·`name`·`description`·`permissions`·`host_permissions`·`action`·`background`·`content_scripts`·`icons`·`web_accessible_resources`)는 v1.1.2 와 같다. v1.1.2 와 1.2.0 모두 `key`·`update_url` 이 없다. 권한이 늘지 않아 업데이트 때 권한 재승인 창이 생길 이유가 없다(실제 Chrome 에서는 미확인).
- **저장 키·형식:** v1.1.2 는 `chrome.storage.local` 의 `draft`({ items, updatedAt }) 하나만 쓴다. 1.2.0 도 같은 `draft` 키를 읽고, 없는 필드만 채운다(`shared/coordinator.js:45-72` `migrate`). 요청·충돌·백업은 새 키(`draftOp:*`·`draftConflict:*`·`draftBackup:*` 등)로 따로 둔다.
- **업데이트 때 초기화 없음:** `background.js:38-39` 의 `onStartup`·`onInstalled` 는 남은 요청 처리(`processPending`)만 하고 `reason` 을 보지 않는다. `reason:'update'` 전용 분기·저장소 비우기(`storage.local.clear`)·이관 스크립트는 없다. 사용자 [초기화] 버튼만 목록을 지운다. 합성 v1.1.2 데이터로 `onInstalled({reason:'update'})` 를 실행해 `draft` 가 남고 품목 값·순서가 같음을 시험으로 확인했다(실제 Chrome 업데이트는 미확인).
- **배포 방식과 업데이트 경로:** v1.1.2 는 Chrome 웹 스토어가 아니라 **ZIP(압축해제된 확장 프로그램, 개발자 모드)** 으로 배포했다(README "설치"·"업데이트 방법"). 그래서:
  - 자동 업데이트가 없다. **버전만 올린다고 기존 설치가 업데이트되지 않는다.** 사용자가 기존 폴더의 파일을 새 파일로 바꾸고 확장 관리 화면에서 다시 로드해야 한다.
  - 압축해제 확장의 ID 는 `key` 가 없으면 **폴더 경로**로 정해진다. 다른 폴더에 풀어 로드하면 다른 확장이 되어 기존 저장 데이터가 보이지 않는다(데이터는 기존 ID 아래 남는다).
  - 확장을 삭제하면 저장 데이터가 지워진다.
  - 다시 로드 뒤 `onInstalled`(reason `update`)가 오는지는 실제 Chrome 에서 확인하지 않았다. 오지 않아도 service worker 시작 시 `processPending` 이 같은 일을 한다(`background.js:41`).
  - 이전 버전 파일로 되돌리기는 시험하지 않았다. 1.2.0 이 더한 필드(Excel 제외 표시 등)는 v1.1.2 에서 반영되지 않을 수 있다.

## 7. 커밋(integ/v120-merge, 5d9b2df 이후)

| 커밋 | 내용 |
|---|---|
| `963ff72` | 핫픽스 C안 병합(충돌 5 파일 후보 판 유지, 시험 2 파일·README 절 추가) |
| `c2d970a` | 배포 v1.1.2 병합(충돌 6 파일 — 제품 5 파일 후보 판 유지, README 업데이트 절 추가·옵션 문구 정정, 하네스·시험 추가) |
| `d58dc3f` | 병합 시험 C 조정(대응표 3절) |
| `6d7a7cb` | 시험 선행 `v120-integration.test.js`(수정 전 6/8) |
| `a8f5fe8` | 버전 1.2.0 |
| (이 문서 커밋) | README G마켓·업데이트 안내 정정, 대응표·출시 범위·G0 점검표·출시 노트 갱신 |
| `b78ee28`·`29ca526`·`8d59cd3` | Fix-1 시험 선행(구현 전 12건 중 11 실패)·시험 전제 보정·구현(v1.1.2 배송비 행) |
| `e9cc94e`·`153a431` | Fix-2 시험 선행(구현 전 3건 중 2 실패)·구현(대기 안내 문구) + Fix-1 편집기 판별 |
| (이 문서 커밋) | Fix-1·Fix-2 문서(README·출시 노트·이 문서) |
| `2f6bed2`·`1037e76` | L-SHIP-NAME 시험 선행(구현 전 3건 중 2 실패)·구현 |
| `48edada`·`45b64ce` | M-SHIP-REPEAT 시험 선행(8건 중 6 실패)·구현 + storage-design 계약 문구 |
| `a2584ee`·`ecdd68a` | M-SHIP-AMBIG 시험 선행(새 8 + 기존 변경 3, 8 실패)·구현 |
| `1b0e92d` | L-SHIP-NAME 회귀(REPEAT·AMBIG 뒤) |
| (이 문서 커밋) | 배송비 3건 기록 |

## 8. 관련 문서

- `docs/release-gate/2026-12-05-v112-integration-map.md` — v1.1.2·C안 18 커밋 대응표
- `docs/release-gate/2026-12-04-g0-checklist.md`, `2026-12-04-g0-11st-result.md` — 이전 G0(행 경계 G-R1 PASS)
- `docs/release-gate/2026-12-04-s1-discard-d3-gate.md` — S1 폐기·d3 결정, 출시 제외 기록(140행)
- `docs/release-gate/2026-12-05-g0-11st-final-checklist.md` — 이번 최종 실사이트 점검표
- `docs/release-notes/v1.2.0-draft.md` — 사용자용 출시 노트 초안
