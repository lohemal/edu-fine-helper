# 출시 범위 결정 — v1.2.0 후보 integ/p0-final-candidate = f8e7aeb (2026-12-06)

이 문서는 출시 게이트 문서다. 범위·검증 결과·출시 제외 기능·남은 Low·남은 출시 조건을 한곳에 모은다.
처음 판(`integ/p0-release-fix` 4bd6959)은 후보 5d9b2df 기준이었다. 그 뒤 배포 v1.1.2 와 핫픽스 C안을 병합하고 버전을 1.2.0 으로 올린 `integ/v120-merge` 기준(d8774be)으로 고쳤다. 실제 11번가 G0-A 가 d8774be·aacb45c·a5bb570 에서 차례로 FAIL 하고 원인을 하나씩 고친 뒤, `integ/v120-11st-fix` 의 f8e7aeb 에서 사용자 흐름 기준 PASS 했다. 이 판은 그 기준이다.

## 1. 후보

| 항목 | 값 |
|---|---|
| 출시 후보 | **`integ/p0-final-candidate` = `f8e7aeb`** (f8e7aebc67d34a2bb5168bd8ce878cb007693649, `integ/v120-11st-fix`). Codex 코드 PASS·Chrome R9 693/0·Codex R9 증거 PASS·실제 G0-A PASS(사용자 흐름 기준)(2절). **G0-B 실제 업데이트(R1-B)·합성 업데이트 경로 사용자 확인(R8)·사용자 push·병합·출시 승인 대기** |
| 보존 백업 브랜치 | `integ/p0-final-candidate-a5bb570`, `-aacb45c`, `-d8774be`, `-5d9b2df`, `-483341b`, `-cac3b96`(모두 `integ/p0-final-candidate-` 접두) — 움직이지 않는다 |
| 이전 후보 | `a5bb570`(G0-A FAIL — 중첩 묶음 목록), `aacb45c`(G0-A FAIL — 유료 배송비 금액 unknown), `d8774be`(G0-A FAIL — 숨은 수량 입력란, 행 범위 밖 체크박스, 잘못된 판매자 키), 그 전 `5d9b2df` — 각각 백업 브랜치에 남아 있다 |
| aacb45c → f8e7aeb 제품 변경 | `content/extractors/elevenst.js` 만: a5bb570 숫자·'원' 분리형 유료 배송비 금액(`separatedWonFee`, 엄격 조건 8개), f8e7aeb 묶음 배송 중첩 목록(`sameUl`). 근거 `2026-12-05-11st-real-dom-test-premise.md` 9·10절 |
| d8774be → aacb45c 제품 변경 | `content/extractors/elevenst.js`(실제 구조: 행 `li.s_cart_prd`, 숨은 tel 수량 입력란, 행 체크박스, 유료 판매자 영역 `div.c_order_cart_list` — 배송비 요소·목록·판매자 합계 각 1개, 무료 후보는 배송비 `unknown`, `origin.seller` null), `shared/coordinator.js`(H-SHIP-REKEY-DUP-1 보류·'유지' 거부·잔여 경로 (가)), `editor/editor.js`(겹치는 유료 배송비 Excel 차단). 근거 `2026-12-05-11st-real-dom-test-premise.md` |
| 병합한 줄기 | 배포 v1.1.2(태그 `v1.1.2` = `b51263b`), 핫픽스 C안(`monmi0817-tech/hotfix-v112-gmarket-block` = `07859fb`). 둘 다 이력 보존 병합(--no-ff)으로 조상이 되었다 |
| 커밋별 대응 | `docs/release-gate/2026-12-05-v112-integration-map.md` |
| manifest 버전 | `1.2.0` (배포 1.1.2 보다 큼. Chrome 자리별 정수 비교, 시험 `v120-integration.test.js`) |
| 제품 코드 차이(5d9b2df 대비) | 병합 시점에는 `manifest.json` 버전 한 줄(뒤에 description, Low-3). 그 뒤 Fix-1(`shared/utils.js`·`shared/coordinator.js`·`editor/editor.js`)·Fix-2(`popup/popup.js`·`editor/editor.js` 문구)·배송비 수정(L-SHIP-NAME·M-SHIP-REPEAT·M-SHIP-AMBIG·M-SHIP-BASELINE-GROUP-1)·S2-SI2(`shared/coordinator.js`)로 바뀌었다(4절). `git diff --stat 5d9b2df..d8774be -- shared popup editor manifest.json`: 5 파일 |

## 2. 검증 요약

| 검증 | 결과 | 근거 |
|---|---|---|
| 전체 회귀(integ/v120-merge) | 2180건 중 통과 2178, 실패 2 (커밋 a8f5fe8 에서 실행, 문서 커밋은 시험에 영향 없음) | `node --test "tests/unit/**/*.test.js"`. 실패는 3절의 출시 제외 시험 2건뿐이고 기준(5d9b2df: 2115건 중 2113 통과·2 실패)과 실패 key 가 같다. 늘어난 65건 = 병합으로 들어온 시험 57건 + 새 시험 8건 |
| 전체 회귀(Fix-1·Fix-2 뒤, 153a431 + 문서) | 2203건 중 통과 2201, 실패 2 — 실패 key 는 출시 제외 2건 그대로(새 실패 없음). 늘어난 15건 = Fix-1 12 + Fix-2 3 | `node --test "tests/unit/**/*.test.js"` + failkeys |
| 전체 회귀(배송비 3건 뒤, 1b0e92d) | 2223건 중 통과 2221, 실패 2 — 실패 key 는 출시 제외 2건 그대로(새 실패 없음). 늘어난 20건 = L 4 + REPEAT 8 + AMBIG 8 | `node --test "tests/unit/**/*.test.js"` + failkeys |
| 병합으로 들어온 시험 | 57/57 통과 | C안 `gmarket-block` 26·`cross-mall-import` 4, v1.1.2 `hotfix-v112` 27. 후보의 승인된 새 동작과 모순되는 시험의 조정·제외 내역은 대응표 3절(제외 9건은 원문을 `v1.1.2` 태그에 보존) |
| 새 시험 `v120-integration.test.js` | 8/8 통과(버전 올리기 전 6/8) | 버전·정체성, 11번가 주입 재시도 저장, 빈 저장소 가져오기, 합성 v1.1.2 저장 데이터의 업데이트·편집기 호환, G마켓 차단 유지. 결함 주입 3종 모두 검출 |
| 전체 회귀(GROUP-1 뒤, 2cda050) | 2237건 중 통과 2235, 실패 2 — 출시 제외 2건 그대로 | 늘어난 14건 = AMBIG A 확인 8 + GROUP-1 6 |
| **전체 회귀(후보 d8774be)** | **2251건 중 통과 2249, 실패 2** — 실패 key 는 출시 제외 2건(r2 "D5…", de "P2DE-Q3-EXCEL")뿐 | `node --test "tests/unit/**/*.test.js"`. 늘어난 14건 = S2-SI2 14. Codex 가 같은 수치를 독립 재실행으로 확인 |
| 격리 합성 Chrome — 이전 빌드 | 9bb1b08(R3)·22d7b53(R4)·2cda050(R5) | R3 은 M-SHIP-REPEAT 를, R5 는 열린 S2 중복(S2-OPEN-DUP-1)을 재현했고 이후 수정됐다(4절) |
| **격리 합성 Chrome R6 — 후보 d8774be** | **PASS** — 기존 119/119, 새 묶음 256/256, 팝업 13/13, 새 설치 13/13, 배송 그룹 G 16/16, S2-SI2 16/16, 업데이트 U 20/20·21/21·31/31, `ok:false` 0 | `%TEMP%\p2-2d3\next\round15-n1\integ\chrome-v120-r6\`. tar SHA-256 `4e66f43c…b262`(`git archive d8774be` 독립 재생성과 일치, 확장 파일 189/189 SAME). 합성 장바구니·격리 프로필·CDP 제어 Chrome 범위 |
| Codex — 배송비 2차(22d7b53) | FAIL → GROUP-1 Medium 지적 | 이후 수정(2cda050), 재검증 PASS(GROUP-1)·열린 S2 중복 Medium 새로 지적 |
| **Codex — S2-SI2(d8774be)** | **PASS(요청된 합성·정적·커밋 시험 범위), 출시 차단 High 0·Medium 0** | S2-OPEN-DUP-1 해소, 문서·구현 일치, R6 증거 판독(빌드 해시 독립 재생성 일치). Low 4건(4절). 실제 11번가는 판단 범위 밖 |
| Codex — 공정 Medium(시험한 빌드 증명) | 충족(d8774be) | Codex 가 `git archive d8774be` 로 tar 를 다시 만들어 R6 tar SHA-256 과 같음을 확인했다 |
| 실제 11번가 G0-A(d8774be) | **FAIL** — 실제 장바구니 일부 판독 실패로 가져오기 거부(안전 차단) | 원인: 숨은 수량 입력란, 행 범위 밖 체크박스, 잘못된 판매자 키. 사용자 진단 2~5 는 읽기 전용·개수와 구조만(실제 이름·값 기록 없음) |
| **전체 회귀(후보 aacb45c)** | **2292건 중 통과 2290, 실패 2** — 출시 제외 2건(D5·P2DE-Q3-EXCEL)뿐 | `node --test "tests/unit/**/*.test.js"`. Codex 독립 재실행 일치 |
| **격리 합성 Chrome R7 — 후보 aacb45c** | **PASS** — 팝업 13/13, 새 설치 13/13, G 16/16, S2-SI2 16/16, U 20/20·21/21·31/31, REKEY RK-pair 20/20·RK-delete 17/17·RKL 17/17·RKL 대조 14/14, RS 36/36, Excel 가드 8/8, 음성 9/9 | `%TEMP%\p2-2d3\next\round15-n1\integ\chrome-v120-r7\`. tar SHA-256 `59c2fdee…8d24`(`git archive aacb45c` 와 일치, 확장 197 파일 실행 전후 불변). 하네스 오류로 다시 돌린 RK-pair 첫 실행 기록은 별도 보존 |
| **Codex — 11번가 실제 구조 수정(aacb45c)** | **CONDITIONAL PASS(합성·정적·커밋 시험 범위), 신규 출시 차단 High 0·Medium 0** | 추출기·H-SHIP-REKEY-DUP-1·Excel 가드·시험 변경·R7 PASS, 잔여 (가) CONDITIONAL. Low L1~L4(4-1절). 조건: 실제 G0-A/B |
| Codex — 공정 Medium(시험한 빌드 증명) | 충족(aacb45c) | R7 tar 가 `git archive aacb45c` 와 일치 |
| 실제 11번가 G0-A(aacb45c) | **FAIL** — 상품·영역·결속은 맞았으나 유료 배송비 4행이 모두 unknown | 금액 숫자와 '원'이 다른 노드로 나뉜 구조(사용자 진단 6) |
| a5bb570(분리형 배송비 금액) | Codex 코드 CONDITIONAL PASS(High·Medium 0, L-FEE-1~3), 시험 `elevenst-fee-separated` 8건(수정 전 4 실패), 회귀 2300/2298/2, **Chrome R8 654/0**, Codex R8 증거 PASS(tar SHA `e1833985…7f52`) | `chrome-v120-r8\` |
| 실제 11번가 G0-A(a5bb570) | **FAIL** — 상품 3개 묶음 영역이 미확인 판매자로 처리 | 묶음 배송의 목록 안 목록(사용자 진단 7·8) |
| **f8e7aeb(묶음 중첩 목록)** | **Codex 코드 PASS(High·Medium 0, 신규 Low 없음)**, 시험 `elevenst-nested-bundle`, **전체 회귀 2308/2306/2**(출시 제외 D5·P2DE-Q3-EXCEL 만) | Codex 독립 재실행 일치 |
| **격리 합성 Chrome R9 — 후보 f8e7aeb** | **PASS — ok 693 / false 0**(중첩 3상품 배송비 1행, 행별 배송비·판매자 합계 비혼입, 무료 후보 unknown, Excel 유료 4행·중복 없음, 반복 가져오기 수렴, 중첩 음성, a5bb570→f8e7aeb 같은 ID 갱신) | `chrome-v120-r9\`, tar SHA-256 `b3774658…51cfa`(`git archive f8e7aeb` 와 일치, 199 파일 불변). **Codex R9 증거 PASS** |
| **실제 11번가 G0-A(f8e7aeb)** | **PASS(사용자 흐름 기준, 내부 S1/S2 미판독)** | 확장 ID 유지·1.2.0·오류 없음·기존 데이터 유지, 상품 7·배송비 5(유료 4 합계 13,000원 + 무료 후보 unknown 1), 12개·192,750원, 상품 3개 묶음 배송비 1회·배송 그룹에 상품 3개, Excel 상품 7 + 유료 배송비 4(unknown 은 경고 뒤 제외), 같은 장바구니 재가져오기 "변경 사항이 없습니다(확인 시각만 갱신)"·12개/192,750원 유지. "S1/S2 없음"은 UI 기준 확인 항목 미표시·Excel 생성 가능 범위의 관찰이다. 지금 체크 상태만 사용(체크 해제 경로 미시험), 키 안정성은 짧은 재가져오기만 관찰. 실제 사이트 미시험: 무료↔유료 전환, 장바구니 변경 S2, 실제 REKEY, v1.1.2 업그레이드(G0-B) |

**미검증:** 실제 11번가 사이트에서 추출기 전체를 돌린 검증은 아직 없다(G0-A, 5절 R1-A). 실제 장바구니 데이터로 v1.1.2 → 1.2.0 업데이트와 이전 버전 배송비 승계를 확인한 적도 없다(G0-B, R1-B). 사람이 일반 Chrome 에서 합성 데이터로 교체·다시 로드(↻)하는 업데이트도 아직 확인하지 않았다(R8). 지금까지는 합성 시험·CDP 제어 격리 Chrome 결과만 있다(6절).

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

### 배송비 3건 — 수정함(사용자 승인 2026-12-05, Codex v1.2.0 FAIL 대응). 재검증 완료(합성 범위 — Codex PASS·Chrome R6 PASS, d8774be)

Codex(9bb1b08 판정)는 `M-SHIP-REPEAT`·`M-SHIP-AMBIG` 를 출시 차단 Medium, `L-SHIP-NAME` 을 Low 로 판정했다. 승인된 순서(L → REPEAT → AMBIG)로 각각 시험 선행·구현했다(7절 커밋). 새 저장 필드·키 없음.

- **L-SHIP-NAME(Low) — 수정함.** `normalizeItem` 이 이름만으로 배송비를 정하지 않는다: 이름이 '배송비'여도 정상 상품 식별(`origin.product` 비어 있지 않은 문자열 — 조정자 `hasProduct` 와 같은 `utils.hasProductOrigin`)이 있으면 일반 상품. origin 이 없거나 손상·불완전하면 기존대로 배송비 행(손상 관측은 판독 모순 S3 로 fail-closed). v1.1.2 구조 판별 `isLegacyShippingRow` 무변경. 시험 `release-fix-ship-name.test.js` 4건(구현 전 3건 중 2 실패, 회귀 1건 추가).
- **M-SHIP-REPEAT(Medium) — 수정함.** 배송비 행도 기존 `extracted` 를 장바구니 관측 기준선으로 쓴다. 관측이 확정일 때만 b = `p.extracted.totalPrice`(p 에 기준선이 있고 p·q 판매자·정렬 members 가 같을 때만): 관측 = 사용자 값 → S2 없음·기준선 ← 관측 / 관측 = 기준선 → S2 없음(사용자만 바꿈, 값·기준선 유지) / 그 밖 → S2(base = b, 상태 base = b>0 ? 'paid' : 'free', 없으면 null — 결정 A), 해결 전 기준선 무변경. 미확인 관측은 기준선 무변경. S2 해결 시 배송비 행도 기준선 ← observed(편집기 S2 제외). stale 기준선 재정렬은 양쪽 배송비 행·같은 그룹·관측 provenance 일 때만. 시험 `release-fix-ship-repeat.test.js` 8건(구현 전 6 실패).
  - **계약 문구 변경:** `docs/storage-design.md` §14-7-26 7절(기준선 규칙 — "기준선과 같으면 S2 없음"), §13-7 4(배송비 행 기준선도 patch·resolve 로 되돌리지 않음·재정렬 조건), §13-3 S2 해결·§13-0-1 NEW-M2(배송비 행 포함), `shared/coordinator.js` S2 해결 주석.
- **M-SHIP-AMBIG(Medium) — 수정함(선택지 B 는 미구현, 결정 필요).** v1.1.2 배송비 행(판매자 근거 없음)이 후보인 묶음에서 이전 배송비 행과의 명시 짝은 이전 1개·새 배송비 1개일 때만(자동 짝 없음). 2개 이상이면 짝 거부(identity-pairs-invalid, 효과 없음). 새 배송비가 있는 묶음에서 이전 행 유지는 새 행 추가와 함께 이중 청구라 거부. 허용 해결 = 1:1 짝 또는 **A(새 배송비 추가 + 이전 행 삭제 — 기존 백업에 해결 전 값 보존, 새 행에 자동 적용 없음, 편집기 별도 명시 확인)**. 편집기는 "이전 버전의 배송비에는 판매자 정보가 없어 새 배송비와 정확하게 연결할 수 없습니다." 와 새 배송비의 판매자 키·금액 근거를 보여 준다. **B(이전 행 유지, 이중 청구 없이)는 기존 요청 형식으로 "이번 관측의 새 배송비 행을 추가하지 않음"을 표현할 수 없어 구현하지 않았다** — Excel 허용 여부 이전에 해결 경로 자체가 없다(결정 제안은 보고서). 시험 `release-fix-ship-ambig.test.js` 8건(구현 전 5 실패) + 기존 `V112SHIP-SELLERS`·`AMBIGUOUS`·`KEEP` 기대값 변경 3건(이유는 시험 주석·커밋).
- **동작 변경(사용자 영향):** 업데이트 뒤 v1.1.2 배송비 행이 여러 개거나 새 배송비가 여러 개면 짝 지정 대신 "새 배송비 추가 + 이전 행 삭제"만 고를 수 있다(직접 고친 이전 금액은 백업에만 남고, 필요하면 새 행 금액을 직접 고친다).
- **M-SHIP-BASELINE-GROUP-1(Medium, Codex 발견 — 수정함, 사용자 승인 2026-12-05):** M-SHIP-REPEAT 의 `inheritShipping` 이 다른 배송 그룹과 명시 짝을 지을 때 이전 그룹 기준선(extracted)을 새 그룹 행에 남겨, S2 미해결 중 같은 그룹을 다시 가져오면 그 값을 새 그룹 기준(base)으로 쓰던 문제. 그룹(판매자·정렬 members)이 다르면 기준선을 지우고(미확인 관측이어도), 새 그룹 기준선은 실제 관측(관측 = 사용자 값, 또는 S2 해결)으로만 기록한다. 시험 `release-fix-ship-group-baseline.test.js` 6건(구현 전 4 실패). 회귀 2237/2235/2(C 2건만). Codex 재검증 PASS(GROUP-1 해소), 격리 Chrome R5·R6 G 시나리오 PASS.
- **S2-OPEN-DUP-1(Medium, Codex 발견·출시 차단) — S2-SI2 로 수정함(사용자 승인 2026-12-05).** S2 가 열린 채 같은 장바구니를 다시 가져올 때마다 같은 품목·필드의 열린 S2 가 늘고(상품·배송비), 옛 기록도 적용될 수 있던 문제. 가져오기 S2 를 품목 단위 하나로 관리(기존 열린 기록을 그 자리에서 갱신 — 이전 관측은 최신 관측으로 대체), 열린 S2 필드 잠금, 최신이 아닌 해결은 stale, gen 에 S2 필드·관측 포함. 결정 D1(사용자 값으로 돌아와도 자동 종료 없음)·D2(배송비 미확인 관측은 무변경)·D3(새 결과 필드 없음). 계약 문구: storage-design §13-3·§13-8·§13-16 S2-SI2·§13-20·§14-3-3·I2 표·§14-7-26 7절, d3-gate §6-5. 시험 `release-fix-s2-dup.test.js` 14건(구현 전 12 실패) + 기존 1건 강화. 회귀 2251/2249/2(C 2건만). Codex PASS(High·Medium 0, Low 4건 — 4-1절), 격리 Chrome R6 S2-SI2 16/16.
- **H-SHIP-REKEY-DUP-1(High, Codex 설계 검토 — 수정함, 사용자 승인 (b)+(c) 2026-12-05, 브랜치 `integ/v120-11st-fix`):**
  - **문제 경로:** 11번가 배송비 요소 키가 재가져오기에서 바뀌면, 확정 배송비 p는 removal-unconfirmed가 되고 새 q는 즉시 활성 추가되었다. 이때 p를 '유지'하면 같은 배송 묶음 유료 배송비가 Excel에 두 번 들어가는 경로가 있었다.
  - **M-SHIP-AMBIG 결정 문구 확장:**
    - 판단 기준: v1.1.2 행에만 쓰던 'q 새 행 + p 유지 거부, 명시 1:1 짝 또는 새 행 전부 + 이전 행 삭제만' 규칙을 신형 배송비 행에도 적용한다. 적용 대상은 판매자 표지가 같거나 한쪽이 없거나, members가 같거나 겹치는 경우다.
    - 처리: members가 같거나 겹치면 판매자 표지가 달라도 q를 바로 넣지 않고 p와 함께 shipping-group S1에 보류한다.
    - 변하지 않는 것: 자동 승계는 기존 exact 규칙뿐이다. v1.1.2 행 규칙은 그대로다.
  - **(c) Excel 생성 직전 가드:** 같은 쇼핑몰의 활성 유료 배송비 members가 같거나 겹치면 차단한다(편집기 `writeExcel`·`excelSnapshot`).
  - 시험: `elevenst-ship-rekey.test.js` 13건(수정 전 10 실패 — REKEY-4·5c·9b 는 기존 동작 대조라 통과) + 보완 `elevenst-identity-supp` SUPP-3. 계약 문구: storage-design §14-7-26 7절.
- **알려진 한계(출시 노트와 같은 문구):** 이전 버전에서 판매자 정보 없이 저장된 배송비 행이 여러 개라면, 업데이트 후 첫 가져오기에서 새 배송비 행으로 교체해야 할 수 있습니다. 이전에 직접 수정한 배송비는 새 행에 자동 반영되지 않으므로 다시 확인하고 입력해야 합니다.
- **선택지 A 확인(사용자 조건부 승인 2026-12-05):** 모호한 경우 A 만 제공한다. **선택지 B(이전 배송비 행 유지)는 이번 출시에서 제공하지 않는다** — identity-resolve 요청 계약(pairs = 'new' | 후보 id)을 확장하지 않았다. A 조건(다른 조합 거부·이중 청구/판매자 혼재 없음·새 배송비 누락 없음·취소 무효과·백업과 draft 저장 원자성·stale/중복 무효과·관측 판매자/그룹)은 시험 `release-fix-ship-ambig-a.test.js` 로 확인. A 로 추가한 새 배송비 행은 관측 금액을 기준선(기존 extracted)으로 가진다(M-SHIP-REPEAT 호환). 편집기 문구는 승인 문구 두 개를 그대로 쓰고, 백업에서 사용자가 직접 되돌릴 수 있다고 암시하지 않는다.

### 4-1. 남은 Low 전체 목록(후보 f8e7aeb 기준, 모두 출시 비차단 — 1~11 은 d8774be 까지, L1~L4 는 aacb45c, L-FEE-1~3 은 a5bb570 Codex 판정. f8e7aeb 는 신규 Low 없음)

출시 노트 "알려진 한계"에 사용자가 겪을 수 있는 것만 쉬운 말로 옮겼다(사용자 영향 열 "있음"). 나머지는 내부 품질 항목이다.

| # | Low | 출처 | 사용자 영향 |
|---|---|---|---|
| 1 | **Low-1 보류 폐기(discard-held) 뒤에도** 출처 없는 이전 버전 품목의 S1 을 따로 해결해야 다음 가져오기가 반영된다 | 위 Low-1 | 있음 |
| 2 | **Low-2 백업 복구(restore-backup) 진단 문구**가 실제와 맞지 않고, 일부 안내가 일반 화면에 없는 "백업 되돌리기"를 언급한다. 고른 값을 화면에서 되돌릴 수 없다 | 위 Low-2 | 있음 |
| 3 | **D2 시험 검출력 공백** — `v120-diff-replacements` D2 의 "같은 키 두 번째 행 없음" 단언이 문서에 적힌 최소 결함 주입을 잡지 못한다 | Codex(9bb1b08 판정, 22d7b53 판정에서 유지) | 없음(시험 강도) |
| 4 | **선택지 A 재입력 부담** — 이전 버전 배송비 행을 A(새 배송비 추가 + 이전 행 삭제)로 교체하면 이전에 직접 고친 배송비를 다시 입력해야 하고, 직접 복원 화면이 없다 | Codex(22d7b53 판정) | 있음 |
| 5 | **충돌 해결 알림에 내부 키 `draftBackup:*` 가 그대로 보인다**(기존 동작) | 격리 Chrome R4 관찰, Codex(22d7b53 판정) | 있음(문구) |
| 6 | **판매자·배송 그룹 근거가 없는 배송비 행**은 짝 지정마다 기준선을 지우므로, 관측과 사용자 금액이 다르면 기준값 없는(base 없음) S2 확인이 다시 생길 수 있다. 그룹 이동 직후 첫 S2 의 기준값 없음은 승인된 결정 A | Codex(2cda050 판정) | 있음(확인 반복) |
| 7 | **S2-SI2 — 수정 전 개발 중복의 추가 확인 1회:** 수정 전에 이미 생긴 중복 S2 는 자동 삭제하지 않아, 첫 해결 뒤 나머지를 한 번 더 확인해야 한다(v1.1.2 데이터에는 S2 가 없다) | Codex(d8774be 판정) | 거의 없음(개발 중 데이터) |
| 8 | **S2-SI2 — 해결 때 저장소 전체 읽기 1회 추가**(`shared/coordinator.js:2890`). 정확성 문제 아님 | Codex(d8774be 판정) | 없음 |
| 9 | **S2-SI2 — 같은 의미의 관측도 새 요청이면 gen 이 바뀌어**, 열어 둔 편집기의 충돌 확인이 한 번 "다시 확인" 될 수 있다 | Codex(d8774be 판정) | 있음(재확인 1회) |
| 10 | **S2-SI2 — 성공 확인(readback)이 갱신된 충돌 상세 바이트를 다시 대조하지 않는다.** 단일 처리자·원자 저장 전제에서 안전하고, 잘못돼도 열린 표식 때문에 Excel 은 막힌다 | Codex(d8774be 판정) | 없음 |
| 11 | **Fix-2 대기 안내는 자동 감지가 아니다.** ↻ 없이 파일만 바꾸면 "아직 처리되지 않았습니다"가 계속될 수 있고, 사용자가 ↻ 를 눌러야 한다 | 위 Fix-2 | 있음 |
| L1 | **배송비 '유지' 거부 안내가 일반 문구다** — 배송비 요소 키가 바뀐 묶음에서 이전 확정 배송비를 '유지'하면 거부되지만, 배송비 전용 설명이 아니라 일반 짝 지정 오류 문구(`identity-pairs-invalid`)가 나와 원인을 알기 어렵다(`shared/coordinator.js:1935`) | Codex(aacb45c 판정) | 있음(문구) |
| L2 | **같은 상품·옵션을 다른 판매자가 파는 경우 '유지' 과차단** — 줄 번호가 바뀐 뒤 다른 판매자의 같은 product+variant 가 공존하면 잔여 경로 (가)가 '유지'를 막을 수 있다. 값 삭제는 없고 다른 해결 선택은 남는다 | Codex(aacb45c 판정) | 있음(선택 제한) |
| L3 | **식별 근거가 전부 바뀌거나 이미 공존하던 행은 같은 판매자임을 증명할 수 없다** — 두 유료 행의 근거가 모두 바뀐 경우나 구성이 겹치지 않는 행이 이미 공존하면 최종 가드가 잡지 못한다(명시 '유지'와 결합될 때의 설계 한계) | Codex(aacb45c 판정) | 있음(드묾) |
| L4 | **숨김 템플릿 행도 안전 차단(fail-closed)** — 사이트 구조가 바뀌어 숨은 템플릿 행이 생기면 정상 장바구니도 가져오기가 막힐 수 있다. 데이터 손실보다 안전한 실패이며 실제 G0 확인 대상이다 | Codex(aacb45c 판정) | 있음(가져오기 거부 가능) |
| L-FEE-1 | **분리형 배송비 금액의 형식 경계 시험 부족** — 금액 숫자에 `0001` 같은 앞자리 0 양수와 앞뒤 공백(trim)을 허용한다. 금액 왜곡은 없지만 그 형식 경계 시험이 없다(`content/extractors/elevenst.js:175`, `:180`) | Codex(a5bb570 판정) | 없음 |
| L-FEE-2 | **금지어 목록 이중 관리** — 분리형 판독의 무료·조건·할인·추가·정책 금지어 집합이 `base.js` 정책 정규식과 따로 있다. 지금은 안전하지만 정책 단어가 늘면 두 목록을 함께 고쳐야 한다 | Codex(a5bb570 판정) | 없음(유지보수) |
| L-FEE-3 | **과차단** — 금액 숫자와 '원' 사이에 주석·요소가 끼면 의미가 분명해도 배송비 확인 필요(unknown)로 남는다. 잘못된 금액이 아니라 안전한 실패다 | Codex(a5bb570 판정) | 있음(확인 필요 표시 가능) |

수정되어 목록에서 뺀 것: Low-3(description), L-SHIP-NAME.

**알려진 검증 한계 — 이전 버전 배송비 승계는 합성 시험으로만 검증된다.** v1.1.2 는 실제 11번가 구조에서 배송비 행을 거의 만들지 못한다(상품 금액 상자 키와 배송비 요소 키가 일치하지 않음 — Codex aacb45c 판정 §9). 그래서 Fix-1·M-SHIP-AMBIG(1:1 명시 짝·결정 A)는 실제 G0-B 로 도달하지 않을 가능성이 높고, 격리 Chrome R3~R9 U 시나리오와 단위 시험(`release-fix-v112-shipping`·`release-fix-ship-ambig*`·REAL11-9)으로만 검증된다. 또 v1.1.2 는 실제 구조에서 체크박스를 행 범위 밖으로 보아 체크 해제 상품도 저장할 수 있다(이전 버전 동작, G0-B 에서 관찰).

## 5. 남은 출시 조건(모두 충족 전 출시 금지)

| # | 조건 | 상태 |
|---|---|---|
| R1-A | **G0-A 새 설치 — 실제 11번가.** 점검 전용 프로필에서 실제 장바구니의 행·판매자 영역·수량·금액·체크 상태, 유료 배송비·무료 후보 unknown, 팝업 → 저장 → 편집 → Excel, 재가져오기를 사용자가 직접 확인한다. 절차: `docs/release-gate/2026-12-05-g0-11st-final-checklist.md` "G0-A". 이력: d8774be·aacb45c·a5bb570 FAIL → f8e7aeb PASS(2절) | **PASS (사용자 흐름 기준, 내부 S1/S2 미판독)** — f8e7aeb. 실제 사이트 NOT TESTED: 체크 해제 경로, 사용자 수정값 보존, 무료↔유료 전환, 장바구니 변경 S2, 실제 REKEY, 긴 간격·새로고침 뒤 키 안정성, G마켓 차단 |
| R1-B | **G0-B 실제 업데이트 — 실제 11번가.** 별도 전용 프로필에서 v1.1.2(배포 ZIP 또는 태그 `v1.1.2`)로 실제 장바구니를 가져와 편집한 뒤, 같은 폴더를 f8e7aeb 로 교체·↻ 하고 ID·데이터·사용자 수정 보존, 체크 해제 상품 영향(v1.1.2 관찰), S1/S2, 해결 뒤 Excel 을 사용자가 직접 확인한다. 이전 버전 배송비 승계는 v1.1.2 가 실제 구조에서 배송비 행을 만들지 못할 가능성이 높아 NOT TESTED(합성만)일 수 있다(4-1절 한계). 절차: 같은 문서 "G0-B" | **미검증** |
| R2 | **Codex 검증 — 병합 결과·시험 조정·Fix 1·2·배송비 수정·S2-SI2·11번가 실제 구조 수정(추출기·H-SHIP-REKEY-DUP-1·잔여 (가)·Excel 가드)** | **완료(f8e7aeb)** — Codex 코드 PASS(f8e7aeb 중첩 목록, 신규 Low 없음)·R9 증거 PASS, a5bb570 분리형 금액 코드 CONDITIONAL PASS(L-FEE-1~3)·R8 증거 PASS, aacb45c CONDITIONAL PASS(L1~L4). 모두 신규 출시 차단 High 0·Medium 0. 이전 판정: d8774be PASS |
| R3 | **격리 합성 Chrome 실행을 후보 빌드로 다시 수행** | **완료(f8e7aeb)** — Chrome R9 PASS(ok 693 / false 0, 2절). 이전: R7(aacb45c)·R8(a5bb570 654/0). 합성 장바구니·CDP 제어 Chrome 범위 |
| R7 | **배송비 수정 결과 확인**(M-SHIP-REPEAT·M-SHIP-AMBIG·GROUP-1·S2-OPEN-DUP-1 해소, AMBIG 선택지 B 결정) | **완료(d8774be)** — Codex 판정으로 해소 확인. 선택지 B 는 이번 출시에서 제공하지 않음(사용자 조건부 승인, 4절) |
| R8 | **v1.1.2 → v1.2.0 업데이트 경로 사용자 확인 — 합성 데이터**(점검 전용 Chrome 프로필, 직접 추가 4행, 실제 UI 설치와 일반 Chrome 의 ↻). **일반 사용자 데이터 보존**을 본다. 실제 배송비 승계는 R1-B 가 맡으며 서로 갈음하지 않는다. 절차: `docs/release-gate/2026-12-05-update-path-plan.md` | **미실행** |
| R4 | push·병합·출시는 각각 **별도 사용자 승인** | 미승인 |
| R5 | **G마켓 가져오기 비활성 유지.** `popup/popup.js:8-15` `MALL_IMPORT_POLICY` 'G마켓' = `blocked`. 해제는 별도 승인 사항이다. | 유지 중(시험 `v120-integration` D·`p2-safety-gmarket-block`, Chrome R6 팝업) |
| R6 | **대응표 3절의 시험 9건 제외에 대한 사용자 확인** | 사용자 조건부 승인(2026-12-05) — 대응표 5절 감사. Codex(9bb1b08 판정) CONDITIONAL PASS: 신규 High/Medium 공백 없음, D2 검출력 Low(4-1 #3) |

**남은 출시 조건(f8e7aeb):** R1-B(G0-B 실제 업데이트, 미검증), R8(합성 업데이트 사용자 확인, 미실행), R4(push·병합·출시 각각 사용자 승인), R5(G마켓 가져오기 비활성 유지). R6 은 사용자 조건부 승인 상태.

**계속 제외:** D5(일부만 읽힌 장바구니 제한 적용)와 Q3 1차 승인은 이번 출시에 넣지 않는다(3절). 해당 시험 2건은 실패로 남긴다.

## 6. 버전·확장 정체성·저장 데이터·업데이트 경로

- **버전:** `manifest.json` 1.1.2(병합으로 받음) → `1.2.0`. README 제목 `v1.2.0`, `package.json`·`package-lock.json` 루트 버전 `1.2.0`. 1.2.0 > 1.1.2(Chrome 자리별 정수 비교).
- **확장 정체성:** 버전·description(Low-3) 외 manifest 필드(`manifest_version`·`name`·`permissions`·`host_permissions`·`action`·`background`·`content_scripts`·`icons`·`web_accessible_resources`)는 v1.1.2 와 같다. v1.1.2 와 1.2.0 모두 `key`·`update_url` 이 없다. 권한이 늘지 않아 업데이트 때 권한 재승인 창이 생길 이유가 없다(실제 Chrome 에서는 미확인).
- **저장 키·형식:** v1.1.2 는 `chrome.storage.local` 의 `draft`({ items, updatedAt }) 하나만 쓴다. 1.2.0 도 같은 `draft` 키를 읽고, 없는 필드만 채운다(`shared/coordinator.js:45-72` `migrate`). 요청·충돌·백업은 새 키(`draftOp:*`·`draftConflict:*`·`draftBackup:*` 등)로 따로 둔다.
- **업데이트 때 초기화 없음:** `background.js:38-39` 의 `onStartup`·`onInstalled` 는 남은 요청 처리(`processPending`)만 하고 `reason` 을 보지 않는다. `reason:'update'` 전용 분기·저장소 비우기(`storage.local.clear`)·이관 스크립트는 없다. 사용자 [초기화] 버튼만 목록을 지운다. 합성 v1.1.2 데이터로 `onInstalled({reason:'update'})` 를 실행해 `draft` 가 남고 품목 값·순서가 같음을 시험으로 확인했다(실제 Chrome 업데이트는 미확인).
- **배포 방식과 업데이트 경로:** v1.1.2 는 Chrome 웹 스토어가 아니라 **ZIP(압축해제된 확장 프로그램, 개발자 모드)** 으로 배포했다(README "설치"·"업데이트 방법"). 그래서:
  - 자동 업데이트가 없다. **버전만 올린다고 기존 설치가 업데이트되지 않는다.** 사용자가 기존 폴더의 파일을 새 파일로 바꾸고 확장 관리 화면에서 다시 로드해야 한다.
  - 압축해제 확장의 ID 는 `key` 가 없으면 **폴더 경로**로 정해진다. 다른 폴더에 풀어 로드하면 다른 확장이 되어 기존 저장 데이터가 보이지 않는다(데이터는 기존 ID 아래 남는다).
  - 확장을 삭제하면 저장 데이터가 지워진다.
  - 다시 로드 뒤 `onInstalled`(reason `update`)가 오는지는 실제 Chrome 에서 확인하지 않았다. 오지 않아도 service worker 시작 시 `processPending` 이 같은 일을 한다(`background.js:41`).
  - 이전 버전 파일로 되돌리기는 시험하지 않았다. 1.2.0 이 더한 필드(Excel 제외 표시 등)는 v1.1.2 에서 반영되지 않을 수 있다.
  - **이미 확인한 것(합성·CDP 제어 격리 Chrome R3~R6):** 같은 고정 폴더를 새 빌드로 교체한 뒤 ID 동일, 저장소 구조 동일, 사용자 편집·직접 추가 품목·배송비 사용자 금액 유지, ↻ 클릭 뒤 대기 요청 1회 처리. ↻ 없이 파일 교체·재실행하면 옛 worker 가 남는 현상(Fix-2 안내 대상)도 재현했다.
  - **확인하지 않은 것:** 사람이 "압축해제된 확장 프로그램을 로드합니다" 로 설치한 일반 Chrome 에서의 교체·↻. 사용자 확인 절차는 `2026-12-05-update-path-plan.md`(R8, 미실행). 그 절차는 쇼핑몰 없이 편집기 직접 추가로만 데이터를 만든다. **v1.1.2 가 실제 장바구니에서 가져온 품목의 업데이트(이전 버전 품목 S1·v1.1.2 배송비 행 승계)는 G0-B(R1-B, 사용자 승인 2026-12-05, 미검증)가 맡는다.** G0-B 전까지는 합성 결과로만 뒷받침된다.

## 7. 커밋(integ/v120-merge → integ/p0-final-candidate, 5d9b2df 이후)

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
| `fe9ba13` | Chrome R3 결과·미해결 배송비 항목 기록 |
| `e737ae0`·`a6742e7`·`22d7b53` | M-SHIP-AMBIG 선택지 A 확인 시험 선행·마무리·문서 |
| `5a87784`·`35c6d69`·`2cda050` | M-SHIP-BASELINE-GROUP-1 시험 선행(6건 중 4 실패)·구현·문서 |
| `c4a4db0`·`35fc1d2`·`d8774be` | S2-SI2 시험 선행(14건 중 12 실패)·구현·계약 문서. d8774be = 직전 후보(백업 `integ/p0-final-candidate-d8774be`) |
| (이 문서 커밋) | 후보 d8774be 기준 갱신: G0 점검표, 업데이트 경로 계획(R8), 출시 범위 R 표·남은 Low, 출시 노트 알려진 한계 |
| (이 문서 커밋) | G0 점검표를 G0-A 새 설치·G0-B 실제 업데이트(사용자 승인 2026-12-05)로 분리, R1 → R1-A·R1-B, 안전 조건·PASS/FAIL/NOT TESTED 판정·시나리오별 중단 규칙·결과 양식, R8 과 상호 참조 |
| `c576e07`·`9580102` | 11번가 실제 구조 호환 시험 선행·추출기 수정(브랜치 `integ/v120-11st-fix`) |
| `7ca755b`·`21e576d`·`3d5e8f1` | 시험 전제 보정(A군 57)·결정 3 시험(REAL11-10)·전제 문서 |
| `7cb366c`·`a8d1efd` | 보완 시험 SUPP-1~5·REKEY 재현 시험·B/C군 12건 기대값 변경 |
| `f010eac` | H-SHIP-REKEY-DUP-1 수정(보류·'유지' 거부·Excel 가드) |
| `c6090c7`·`c0aa5d9`·`aacb45c` | 잔여 경로 (가) 시험·수정·계약 문구. aacb45c = 백업 `integ/p0-final-candidate-aacb45c` |
| (이 문서 커밋) | 후보 aacb45c 기준 갱신: G0 점검표 재대상(G0-A 재실행 준비·기대 구조·반복 가져오기·REKEY, G0-B v1.1.2 관찰), 출시 범위 R 표·Low L1~L4·합성 전용 검증 한계 |
| `90dd2ef`·`a5bb570` | 분리형 유료 배송비 금액 시험 선행(수정 전 4 실패)·수정(`separatedWonFee`) |
| `1942c11`·`f8e7aeb` | 묶음 배송 중첩 목록 시험 선행·수정(`sameUl`). **f8e7aeb = 출시 후보 `integ/p0-final-candidate`** |
| (이 문서 커밋) | 후보 f8e7aeb 기준 갱신: G0-A 실행 이력(d8774be·aacb45c·a5bb570 FAIL, f8e7aeb PASS 사용자 흐름 기준)과 결과 기록, R1-A PASS, 검증 요약(R8·R9·회귀 2308), L-FEE-1~3, 전제 문서 9·10절, 출시 노트 |

## 8. 관련 문서

- `docs/release-gate/2026-12-05-v112-integration-map.md` — v1.1.2·C안 18 커밋 대응표
- `docs/release-gate/2026-12-04-g0-checklist.md`, `2026-12-04-g0-11st-result.md` — 이전 G0(행 경계 G-R1 PASS)
- `docs/release-gate/2026-12-04-s1-discard-d3-gate.md` — S1 폐기·d3 결정, 출시 제외 기록(140행)
- `docs/release-gate/2026-12-05-g0-11st-final-checklist.md` — 이번 최종 실사이트 점검표(G0-A 새 설치 R1-A, G0-B 실제 업데이트 R1-B)
- `docs/release-gate/2026-12-05-update-path-plan.md` — v1.1.2 → v1.2.0 업데이트 경로 사용자 확인 계획(합성 데이터, R8)
- `docs/release-notes/v1.2.0-draft.md` — 사용자용 출시 노트 초안
