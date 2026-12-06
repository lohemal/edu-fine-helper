# 11번가 실제 DOM 호환 수정 — 시험 전제 보정(A군)·기대값 변경 제안(B/C군)·결정 3 시험

- 작성: 2026-12-05, 브랜치 `integ/v120-11st-fix`(제품 수정 커밋 9580102 기준). 제품 파일 무변경(이 문서의 작업은 시험·문서만).
- 근거: 실제 11번가 G0-A 사용자 DevTools 개수 확인 — 판매자 영역(유료 4·무료 후보 1)마다 행 밖·영역 안 판매자 주문 합계 `.total_price` 1개.
- Chrome·실제 사이트 실행 없음. 합성 값만 사용. tests/fixtures 무변경.

## 1. A군 — 시험 전제 보정(사용자 승인, 57건)

옛 합성 판매자 영역에는 실제 사이트에 있는 판매자 주문 합계가 없어서, 승인 설계의 유료 영역 조건(판매자 합계 정확히 1개)을 채우지 못했다.
그래서 배송비가 unknown으로 바뀌어 실패했다. 각 판매자 영역 안, 행 밖에 아래 요소 1개를 넣었다. 기대값·안전 단언은 하나도 바꾸지 않았다.

```html
<div class="seller_sum"><span class="total_price"><i class="number">99,999</i>원</span></div>
```

- 대부분 파일: `eSeller()` 도우미의 `div.seller_box` 안, 배송비 영역(`div.delivery`) 뒤(배송비 없는 영역은 `ul` 뒤)에 넣었다.
- `elevenst-row-container.test.js`: `cart()`만 새 `sellerT()`를 쓴다. `seller()`를 직접 쓰는 다른 시험(C군 ROW-11ST 수량 하위 영역·중첩)의 DOM은 바꾸지 않았다.
- `elevenst-shipping.test.js` E01·E03, `gmarket-r2.test.js` R08의 E01: fixture 파일은 읽기 전용이라 그대로 두었다. 메모리에서 `withSellerTotals()`로 각 `div.delivery` 뒤에 넣었다. E02(B군)는 바꾸지 않았다.
- 결과: 보정 전 57건 실패, 보정 후 57건 통과. 해당 15개 파일 222건 중 실패 2건은 B/C군(E02, ROW-11ST 수량 하위 영역)이며 손대지 않았다.

| # | 시험 ID | 파일 | 추가한 DOM 요소(위치) |
|---|---|---|---|
| 1 | D3F-S2-DISCARD-EDITOR | d3-final.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 2 | D3F-S2-DISCARD | d3-final.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 3 | D3F-SHIP-EXCLUDED-CONTROL | d3-final.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 4 | D3F-SHIP-EXCLUDED-OTHER-SELLER | d3-final.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 5 | D3F-SHIP-EXCLUDED-RESOLVE | d3-final.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 6 | D3F-SHIP-EXCLUDED | d3-final.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 7 | D3P2-EXCEL-EXCLUDED | d3-phase2.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 8 | D3P2-RESELECT-RESTORE | d3-phase2.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 9 | D3P2-S2-EDITOR-UNIT (M-D3P2-3) | d3-phase2.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 10 | D3P2-S2-EDITOR | d3-phase2.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 11 | D3P2-SHIP-INHERIT | d3-phase2.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 12 | D3P2-SHIP-OTHER-SELLER | d3-phase2.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 13 | D3P2-SHIP-S2 | d3-phase2.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 14 | D3P2-UNCHECK-EXCLUDE | d3-phase2.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 15 | D3P3-PAIR-EXISTING | d3-phase3.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 16 | D3P3-SHIP-RESOLVE | d3-phase3.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 17 | ROW-11ST 결속 | elevenst-row-container.test.js | cart() 의 판매자 영역(div.s_cart_seller)에 div.delivery 뒤 div.seller_sum>span.total_price 1개(새 sellerT — seller() 는 무변경) |
| 18 | ROW-11ST 판매자 5·상품 7 | elevenst-row-container.test.js | cart() 의 판매자 영역(div.s_cart_seller)에 div.delivery 뒤 div.seller_sum>span.total_price 1개(새 sellerT — seller() 는 무변경) |
| 19 | CASE-E01 | elevenst-shipping.test.js | fixture 원문(읽기 전용) 무변경, 메모리에서 각 div.delivery 뒤 div.seller_sum>span.total_price 1개(withSellerTotals) |
| 20 | CASE-E03 | elevenst-shipping.test.js | fixture 원문(읽기 전용) 무변경, 메모리에서 각 div.delivery 뒤 div.seller_sum>span.total_price 1개(withSellerTotals) |
| 21 | R08 | gmarket-r2.test.js | 인라인 판매자 영역 div.delivery 뒤 div.seller_sum>span.total_price 1개 + E01 fixture 메모리 보정(withSellerTotals) |
| 22 | NEW-L1 11번가 | p2-2-identity-r.test.js | eSeller() 판매자 영역(div.seller_box) div.delivery 뒤 div.seller_sum>span.total_price 1개 |
| 23 | PS2-EXCEL | release-fix-patch-s2.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 24 | S2DUP-IDENTITY | release-fix-s2-dup.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 25 | S2DUP-LEGACY-DUPS | release-fix-s2-dup.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 26 | S2DUP-MIXED | release-fix-s2-dup.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 27 | S2DUP-SHIP-REPEAT | release-fix-s2-dup.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 28 | S2DUP-SHIP-UNKNOWN | release-fix-s2-dup.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 29 | A-BACKUP-USER | release-fix-ship-ambig-a.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 30 | A-BASELINE | release-fix-ship-ambig-a.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 31 | A-FAIL | release-fix-ship-ambig-a.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 32 | A-REIMPORT | release-fix-ship-ambig-a.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 33 | A-SELLER-GROUP | release-fix-ship-ambig-a.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 34 | A-UPGRADE-FULL | release-fix-ship-ambig-a.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 35 | AMBIG-1x2·2x2 | release-fix-ship-ambig.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 36 | AMBIG-2x1 | release-fix-ship-ambig.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 37 | AMBIG-EDITOR | release-fix-ship-ambig.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 38 | AMBIG-REPEAT | release-fix-ship-ambig.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 39 | SHIPGRP-FAIL-DUP | release-fix-ship-group-baseline.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 40 | SHIPGRP-PAIR | release-fix-ship-group-baseline.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 41 | SHIPGRP-REIMPORT-UNRESOLVED | release-fix-ship-group-baseline.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 42 | SHIPGRP-RESOLVE | release-fix-ship-group-baseline.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 43 | SHIPGRP-SAME-GROUP | release-fix-ship-group-baseline.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 44 | SHIPGRP-UNKNOWN | release-fix-ship-group-baseline.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 45 | SHIPNAME-IMPORT | release-fix-ship-name.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 46 | SHIPNAME-REGRESSION | release-fix-ship-name.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 47 | SHIPREP-CHANGE | release-fix-ship-repeat.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 48 | SHIPREP-FREE | release-fix-ship-repeat.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 49 | SHIPREP-MEMBERS | release-fix-ship-repeat.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 50 | SHIPREP-PAIR | release-fix-ship-repeat.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 51 | SHIPREP-READBACK | release-fix-ship-repeat.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 52 | SHIPREP-REALIGN | release-fix-ship-repeat.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 53 | SHIPREP-SAME | release-fix-ship-repeat.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 54 | SHIPREP-UNKNOWN | release-fix-ship-repeat.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 55 | V112SHIP-DIFF | release-fix-v112-shipping.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 56 | V112SHIP-SAME | release-fix-v112-shipping.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |
| 57 | V112SHIP-SELLERS | release-fix-v112-shipping.test.js | eSeller() 판매자 영역(div.seller_box) 안 배송비 영역 뒤(배송비 없는 영역은 ul 뒤) div.seller_sum>span.total_price 1개 |

## 2. B군(8건)·C군(4건) — 기대값 변경 제안(미승인, 시험 무변경)

이 12건은 시험 DOM이나 기대값을 바꾸지 않았고 계속 실패한다. 아래는 사용자 결정을 위한 제안이다.
- 공통 근거(승인 설계): 검증된 판매자 식별값이 없어 `origin.seller = null`이다. 상품 대응은 product + variant + line으로 한다. 행은 링크의 가장 가까운 행 컨테이너이고, 금액은 행 금액 상자만 쓴다.
- 확인 방법: D3P1-SELLER-ONLY-DIFF와 UPG-MIX는 임시 복사본에서 seller 기대값만 null로 바꿔 실행했다(커밋 안 함). 나머지 단언은 모두 통과했다. R-M2 seller는 임시 계측으로 실제 결과를 확인했다.

### B군 — 판매자 식별

**D3P1-SELLER-ONLY-DIFF** (`d3-phase1.test.js:138`) ★
- 현재 기대: 판매자만 다른 두 줄 `origin.seller` = `price_box:sa`·`price_box:sb`.
- 제안 기대: `seller: null`(두 줄 모두).
- 사유: price_box 키는 실제로 행마다 다른 값이라 판매자 식별값이 아니다(G0-A).
- 목적 보존: id·규격(SET)·금액 재대응과 S1 없음은 그대로다. 두 줄은 줄 번호(basket:301/302)로 구분된다. 임시 복사본 확인에서 나머지 단언이 모두 통과했다.
- 약화 여부: 줄 번호가 있으면 약화 없음. 줄 번호가 없으면 occ(DOM 순서)로만 구분되어 약화된다.
- 보완 시험: 필요. 실제 구조에서 같은 상품·다른 줄 2행 중 한 행만 사용자 수정 → 재가져오기(줄 순서 바꿈 포함) → 각자 대응, S1 없음. 줄 번호가 없으면 순서 바꿈에 S1(order-unstable).

**R-M2 seller** (`p2-2-identity-r2.test.js:245`) ★
- 현재 기대: 판매자 키만 바뀐 같은 상품·같은 줄(BOX) → 대응 경로 실행 + S1(key-changed) 1건.
- 제안 기대: 같은 상품·같은 줄은 같은 품목으로 정확히 대응한다. S1은 없다. BOX 유지, 교체·중복 없음. 이 시험 DOM에서는 관측이 같아 결과가 `unchanged`다.
- 사유: 판매자가 식별 키에서 빠졌다. 계측 결과는 old-id·BOX 유지, 새 품목 없음, S1 0이었다.
- 목적 보존: '조용한 교체 금지'는 지켜진다(BOX 유지, 추가 없음). 'seller 변경 = S1'은 설계상 없어진다. 식별키 변경 S1은 줄 번호 변경 시험(R-M2 line `:233`, R-M2·Q4 `:259`)이 계속 확인한다.
- 약화 여부: 판매자 변경 감지가 상품 단위에서 사라진다. 배송비는 배송비 키가 바뀌면 확정 행이 S1이 된다(REAL11-8d).
- 보완 시험: 필요. 실제 구조에서 BOX 사용자 수정 + 배송비 요소 키 변경 → 상품 BOX 유지·중복 없음, 확정 배송비는 S1이고 자동 승계 없음.

**UPG-MIX** (`release-fix-upgrade.test.js:168`) ★
- 현재 기대: 짝 지은 품목 `origin.seller` = `price_box:s2`.
- 제안 기대: `origin.seller` = null.
- 사유: 판매자 식별값 없음.
- 목적 보존: 짝 지은 행의 규격(SET)·variant(2B)·출처 승계, 유지 행에 출처 없음, 같은 관측 재가져오기에서 보류·재질문 없음, 연필 3행 모두 그대로다. 임시 복사본 확인에서 통과했다. '다른 판매자 행과 섞이지 않음'은 variant·줄 번호로 보장된다.
- 약화 여부: 없음.
- 보완 시험: 선택(같은 상품·다른 옵션·다른 영역 업데이트 짝 지정, 실제 구조).

**DEDUP 11번가** (`p2-2-identity.test.js:239`)
- 현재 기대: 판매자 키 없음 전제(`11st-unverified` 2개), 2품목 저장.
- 제안 기대: 시험 DOM(금액이 행 `.total_price`에만 있음)에서는 품목 0, 판독 불완전(S3), 저장 0.
- 사유: 금액은 행 금액 상자만 읽는다.
- 목적 보존: 이름·가격이 같은 다른 줄을 합치지 않는다는 목적은 REAL11-8g(같은 상품·다른 줄 → 2품목)가 확인한다.
- 약화 여부: 없음.
- 보완 시험: 권장. 금액 상자 있음·판매자 영역 없음·같은 이름·가격 2줄 → 2품목, 둘 다 `11st-unverified`.

**P2-2c/1 origin** (`p2-2c-extract.test.js:93`)
- 현재 기대: `seller: 'price_box:s1', sellerEvidence: 'price_box'`.
- 제안 기대: `seller: null, sellerEvidence: 'none'`. 나머지는 같다.
- 사유: 판매자 식별값 없음.
- 목적 보존: product·line·variant·occ·confidence·extracted 단언은 유지된다. REAL11-1이 seller null을 확인한다.
- 약화 여부: 없음.
- 보완 시험: 불필요.

**P2-2c/2** (`p2-2c-extract.test.js:187`)
- 현재 기대: 줄 번호 없는 같은 상품 두 줄의 seller = s1·s2, complete, items 2.
- 제안 기대: seller [null, null], occ 1·2, complete, items 2.
- 사유: 판매자 식별값 없음.
- 목적 보존: 두 품목으로 남는 것(items 2)은 유지된다.
- 약화 여부: 있음. 다시 가져올 때 두 줄은 occ(DOM 순서)로만 구분된다. 교환 가능하면 순서대로 대응하고, 아니면 order-unstable S1이다(d3 규칙).
- 보완 시험: 필요. 줄 번호 없음·같은 상품 2줄 중 하나만 사용자 수정 → DOM 순서 바꿔 재가져오기 → 잘못된 대응 없이 S1.

**P2-2c/5** (`p2-2c-extract.test.js:300`)
- 현재 기대: group.seller = `price_box:s1`/`s2`, 판매자별 members.
- 제안 기대: 판매자 합계 전제 보정을 함께 하면 group.seller = `delivery_fee_sum:s1`/`s2`, 같은 members·근거.
- 사유: 표지 형식이 바뀌었다.
- 목적 보존: 영역별 배송 그룹·members 분리는 REAL11-5가 확인한다.
- 약화 여부: 없음.
- 보완 시험: 불필요(전제 보정 + 문자열 변경 승인 필요).

**CASE-E02** (`elevenst-shipping.test.js:26`)
- 현재 기대: 배송비 영역 없음 → unknown, sellerKey `s77`, 0원.
- 제안 기대: unknown, sellerKey `11st-unverified`, 0원.
- 사유: price_box 키는 판매자 키가 아니다. 어느 영역에도 속하지 않으면 판매자 미확인이다.
- 목적 보존: '무료로 간주하지 않음'(unknown·0원)은 그대로다. REAL11-7도 같은 목적을 확인한다.
- 약화 여부: 없음.
- 보완 시험: 불필요.

### C군 — 행 구조·금액

**ROW-11ST 수량 하위 영역** (`elevenst-row-container.test.js:99`) ★
- 현재 기대: 전제 7품목 추출, complete:false.
- 제안 기대: 품목 0. complete:false. unread에 '품목 영역으로 읽지 못한 링크'·'추출기가 인식하지 못한 장바구니 행'.
- 사유: 행은 링크의 가장 가까운 행 컨테이너다. 수량 칸만 감싼 `.prd_item`은 링크를 품지 않으므로 행이 아니다. 링크는 행 밖으로 판정된다.
- 목적 보존: '수량 칸만 감싼 컨테이너로 완전 판독 허용 금지'는 더 강하게 지켜진다. REAL11-4(행 밖 링크)도 같은 목적을 확인한다.
- 약화 여부: 없음.
- 보완 시험: 불필요(전제 단언만 0으로).

**P2-2c/1 줄 번호 없음** (`p2-2c-extract.test.js:106`)
- 현재 기대: 금액이 행 `.total_price`뿐인 행 → 품목 1, seller·line null, confidence medium.
- 제안 기대: 품목 0('가격을 읽지 못함'), complete:false.
- 사유: 금액은 행 금액 상자만 읽는다.
- 목적 보존: `11st-unverified`를 판매자로 쓰지 않는다는 목적은 REAL11-1(seller null)이 일부 확인한다. line null·medium은 보완이 필요하다.
- 약화 여부: 없음.
- 보완 시험: 권장. 금액 상자 있음·줄 번호 없음·판매자 영역 없음 → seller null·line null·medium·sellerKey `11st-unverified`.

**P2CR-C1 알려진 컨테이너 없음** (`p2-2c-r2.test.js:36`)
- 현재 기대: 전제 품목 1, rowEvidence insufficient, complete:false.
- 제안 기대: 품목 0. rowEvidence insufficient, complete:false는 그대로다.
- 사유: 행 밖 링크는 품목으로 만들지 않는다.
- 목적 보존: 안전 단언 2개(insufficient·complete:false)가 유지된다.
- 약화 여부: 없음.
- 보완 시험: 불필요.

**P2CR-C1 컨테이너 밖 품목** (`p2-2c-r2.test.js:43`)
- 현재 기대: 전제 품목 2, insufficient, complete:false.
- 제안 기대: 품목 1(행 안 1개만). insufficient, complete:false는 그대로다.
- 사유: 위와 같다.
- 목적 보존: 위와 같다.
- 약화 여부: 없음.
- 보완 시험: 불필요.

## 3. 결정 3 시험(새 시험 REAL11-10, `tests/unit/elevenst-real-cart.test.js`)

실제 구조 합성 DOM(유료 4·무료 후보 1)에서 확인한 내용:
1. 유료 영역 A 배송비를 3,000에서 3,300으로 사용자 수정(확정)한 뒤 첫 재가져오기를 한다.
   - S2 기록 1건·열린 S2 1건·항목 1건이고, 대상은 그 배송비 행이다.
   - `totalPrice {base:null, current:3300, incoming:3000}`, S1 없음.
   - 고르기 전에는 3,300이 유지되고 Excel은 차단된다.
2. [현재 목록 값]을 고른 뒤 같은 장바구니를 3회 다시 가져온다. S1·S2가 없고, 3,300·paid·확정이 유지되며, 기준선은 3,000이고, 배송비 행은 5행(중복 없음)이다.
3. Excel: 미확인 배송비 확인 창(1건) → 그대로 내보내기.
   - 배송비 단가는 [2,500, 3,300, 3,500, 4,000]으로, 사용자 값이 반영되고 무료 후보 unknown은 제외된다.
   - 상품은 6행이다(체크 해제 1 제외).

## 4. 전체 회귀(커밋 21e576d 기준, `node --test "tests/unit/**/*.test.js"` + failkeys)

- 전체 2267(기존 2251 + 새 16), 통과 2253, 실패 14.
- 실패 14건: 출시 제외 기준 실패 2건(r2 "D5: 명시 확인 후…", de "P2DE-Q3-EXCEL")과 미승인 B/C군 12건(위 2절, 무변경)뿐이다. A군·새 시험 실패 0, 그 밖의 새 실패 0.

## 5. 범위 밖(별도 검토 중)

- 배송비 요소 키가 바뀐 뒤 S1을 '유지'로 해결하면 이중 청구가 될 수 있다(REAL11-8d 관찰). 수정은 하지 않았고 Codex 설계 검토를 기다린다.

## 6. B/C군 12건 기대값 변경 실행 기록(사용자 조건부 승인 2026-12-05)

- 순서: 보완 시험 5종(`tests/unit/elevenst-identity-supp.test.js`, SUPP-1~5)을 먼저 커밋(7cb366c)했고, 수정 전 SUPP-1·2·4·5가 통과함을 확인한 뒤 변경했다. SUPP-3은 H-SHIP-REKEY-DUP-1 수정 대상이다.
- 바꾼 것은 2절 표의 '제안 기대'뿐이다. 아래의 '변경 전 안전 단언'은 원문을 그대로 기록한 것이다. 각 단언은 유지되거나, 같은 목적을 새 설계 기준으로 확인하는 단언·보완 시험으로 대체되었다. 단언을 지워서 통과시킨 경우는 없다.

| 시험 / 파일 | 변경 전 안전 단언(원문 요지) | 변경 | 목적 보존 근거 |
|---|---|---|---|
| D3P1-SELLER-ONLY-DIFF / d3-phase1 | 두 줄 모두 저장 · 재가져오기 apply 경로 · {ea, EA, 1100}·{eb, SET, 2200} 각자 대응 · `openS1 = []` | seller 값만 `price_box:sa/sb` → null | 나머지 단언 전부 유지. 줄 번호 구분은 SUPP-1 |
| R-M2 seller / p2-2-identity-r2 | `e4Applied`(apply 경로, 두 번째 가져오기 1건·applied·unchanged 아님) · key-changed S1 존재 · `activeIn = [{old-id, BOX}]` · `openReviews = 1` | apply 경로 → 완료 1건·applied(unchanged 허용) · key-changed 없음 · `openReviews = 0` | `activeIn = [{old-id, BOX}]`(조용한 교체 금지) 그대로. 줄 번호 변경 S1은 R-M2 line·Q4. 키 변경 + 규격 수정은 SUPP-3 |
| UPG-MIX / release-fix-upgrade | 짝 지은 이전 행 규격 SET · variant 2B · seller `price_box:s2` · 출처 승계 · 유지 행 출처 없음 · 같은 관측 재질문 없음 · 연필 3행 | seller → null + 단언 추가 `origin.line = basket:4` | 나머지 그대로. 섞임 방지는 variant·줄 번호 단언 |
| ROW-11ST 수량 하위 영역 / elevenst-row-container | 전제 품목 7 · `complete:false` | 품목 0 + unread '품목 영역으로 읽지 못한 링크' + rowEvidence insufficient 추가 | `complete:false` 유지(더 엄격). REAL11-4 |
| DEDUP 11번가 / p2-2-identity | 전제 sellerKey `['11st-unverified'×2]` · 저장 2품목(이름·가격으로 합치지 않음) | 추출 0 · complete:false · 가져오기 후 저장 0(S3) | 이름·가격 합치지 않음은 SUPP-4(실제 금액 상자 2행 → 추출·저장 2) |
| P2-2c/1 origin / p2-2c-extract | origin 전체 일치(seller `price_box:s1`·evidence price_box, product·variant·line·occ·confidence) · extracted | seller null·'none' | 나머지 필드 그대로 |
| P2-2c/1 줄 번호 없음 / p2-2c-extract | sellerKey `11st-unverified`, seller·line null·none, medium | 품목 0 · unread '가격을 읽지 못함' · complete:false · `11st-unverified`를 seller로 쓰지 않음 | 안전 판독 목적은 SUPP-5(금액 상자 있는 줄 번호 없는 행) |
| P2-2c/2 / p2-2c-extract | seller `[price_box:s1, price_box:s2]` · complete · items 2 | seller `[null, null]` + 단언 추가 occ `[1, 2]` | complete·items 2 유지. 순서 변경 임의 대응 금지는 SUPP-2 |
| P2-2c/5 / p2-2c-extract | 판매자별 group(seller·sellerEvidence·members·memberEvidence) 일치 | 이 시험 DOM에만 판매자 합계 1개(실제 구조) · seller `delivery_fee_sum:s1/s2` | members·근거 분리 그대로. REAL11-5 |
| CASE-E02 / elevenst-shipping | 선택 배송비 1 · unknown · sellerKey s77 · 0원 | sellerKey `11st-unverified` | unknown·0원(무료로 간주하지 않음) 그대로 |
| P2CR-C1 알려진 컨테이너 없음 / p2-2c-r2 | 전제 품목 1 · insufficient · complete:false | 품목 0 | 안전 단언 2개 그대로 |
| P2CR-C1 컨테이너 밖 품목 / p2-2c-r2 | 전제 품목 2 · insufficient · complete:false | 품목 1 | 안전 단언 2개 그대로 |

## 7. H-SHIP-REKEY-DUP-1 수정((b)+(c), 사용자 승인 2026-12-05)

- 바꾼 제품 파일:
  - `shared/coordinator.js`: reconcileShipping의 후보 관계에 members 같음/겹침을 추가하고, applyIdentityPairs의 M-SHIP-AMBIG를 일반화했다.
  - `editor/editor.js`: `writeExcel`·`excelSnapshot` 배송비 충돌 가드를 추가했다.
  - `shared/utils.js`는 바꾸지 않았다(EXPECTED_UTILS_SHA256 무변경).
- 가드 위치 근거:
  - 실제 Excel 파일은 `editor/editor.js` `writeExcel`(유일한 `XLSX.writeFile` 호출)에서만 만들어진다. C1·C2·확인 창 경로가 모두 이 함수를 거치므로 여기서 최종 차단한다.
  - 같은 판정을 `excelSnapshot`에도 넣어 확인 창 전에 안내한다.
  - `utils.exportRows`는 행만 만들고 차단 결과를 돌려줄 수단이 없다(편집기도 함께 바꿔야 함). `store.js` `listConflicts`는 충돌 목록·편집기 충돌 창에 섞여 의미가 달라진다.
- 시험:
  - `elevenst-ship-rekey.test.js` 13건(수정 전 10 실패), 보완 `elevenst-identity-supp.test.js` SUPP-3(수정 전 실패).
  - 이 브랜치의 `REAL11-8d`는 결함 관찰 단언('새 키 행 1개 활성 추가')을 수정 후 동작('활성 추가 없이 같은 S1에 보류')으로 바꿨다. 자동 승계 없음·S1·Excel 차단 단언은 유지했다.
- 전체 회귀: 2285건 중 통과 2283, 실패 2(출시 제외 D5·P2DE-Q3-EXCEL만).
- 참고: 커밋 7cb366c 메시지의 '수정 전 18건 중 12건 실패'는 커밋 직전 고친 SUPP-2 시험 버그를 포함한 수치다. 커밋된 시험 기준으로는 11건(SUPP-3 + REKEY 10건)이다.

## 8. 잔여 경로 — 키 + 줄 번호 동시 변경 뒤 '유지' 제한((가), 사용자 조건부 승인 2026-12-05)

- 제품 변경: `shared/coordinator.js` applyIdentityPairs 해결 검증만 바꿨다(removal-unconfirmed 확정 유료 배송비 '유지' 제한). 근거는 기존 `born[r] ≥ 상세 createdSeq`와 상품(product|variant) 겹침이다.
- 시험: `elevenst-ship-rekey-line.test.js` 7건(수정 전 4 실패: LINE-1·4·5·7, 대조 3 통과). 수정 후 7/7 통과.
- 과차단 범위:
  - 막는 것: 이전 영역이 사라지고 같은 상품을 새 줄로 파는 유료 새 배송비가 생긴 경우(LINE-5 둘째)만 유지를 막는다.
  - 막지 않는 것: 상품이 다른 새 판매자, 새 유료 행이 없는 경우, 무료·미확인 새 행, 무료 확인 이전 행.
- 전체 회귀: 2292건 중 통과 2290, 실패 2(D5·P2DE-Q3-EXCEL만).

## 9. 분리형 유료 배송비 금액 판독(a5bb570, 사용자 승인 2026-12-05)

- 계기: aacb45c 실제 G0-A 에서 상품·판매자 영역·결속은 맞았으나 유료 배송비 4행이 모두 배송비 확인 필요(unknown, 근거 "금액 없음")였다.
- 실제 구조(사용자 진단 6, 읽기 전용·구조만): 배송비 요소에는 숫자만 있고 '원'은 요소 밖 다음 텍스트에 있다. 일반형은 `<dd>배송비 <i class="number" id="delivery_fee_sum_K">N</i>원</dd>`.
- 수정(`content/extractors/elevenst.js` `separatedWonFee`): 기존 영역 검증·배송비 요소 1개·보임 조건에 더해 아래가 모두 맞을 때만 유료로 읽는다. 하나라도 어긋나면 기존 `parseShipping`(요소 글자)으로 돌아가며, 불확실하면 unknown 이다.
  1. 배송비 요소에 자식 요소가 없다.
  2. 요소 글자가 콤마 양의 정수다.
  3. 다음 형제(공백 텍스트는 건너뜀)가 정확히 '원'이다.
  4. 부모가 단일 금액 형태다(부모 글자의 숫자 토큰이 1개이고 요소 글자와 같다).
  5. 부모 글자에 무료·조건·할인·추가·정책 단어가 없다.
  6. 부모 글자가 '[배송비] 금액원' 모양이다.
  - 0 은 양의 정수가 아니므로 유료로 읽지 않는다(무료 자동 판정도 없음 — 무료 후보 unknown 유지).
  - 판독 근거는 'delivery_fee_sum 숫자+원' 으로 남긴다.
- 기존 '3,000원' 요소 형식은 기존 경로 그대로다. `base.js`·shared·편집기·계약·저장 형식은 바꾸지 않았다.
- 시험 `elevenst-fee-separated.test.js` SEP-1~8(수정 전 4 실패). 전체 회귀 2300/2298/2. Codex 코드 CONDITIONAL PASS(High·Medium 0, L-FEE-1~3), Chrome R8 654/0, Codex R8 증거 PASS.

## 10. 묶음 배송 중첩 목록(f8e7aeb, 사용자 승인 2026-12-06)

- 계기: a5bb570 실제 G0-A 에서 상품 3개 묶음 영역이 미확인 판매자(unverified)로 처리되었다.
- 실제 구조(사용자 진단 7·8, 읽기 전용·개수와 구조만): 묶음 배송은 목록 안에 목록을 둔다 — `ul.bundle-list.bundle-list--single > li.group_prd > ul > li.s_cart_prd ×3`. 영역 안에서 행을 가진 ul 은 2개이고, 각 행의 가장 가까운 ul 은 하나이며, 두 ul 의 행 집합(객체)은 같았다. 이전 `sameUl` 은 "행을 가진 ul 이 하나"를 요구해 이 구조를 거부했다.
- 수정(`sameUl`): 모든 행의 가장 가까운 ul 이 같은 U 이고, 영역 안에서 행을 가진 다른 ul 은 모두 U 의 조상이며 행 집합이 U 와 객체 단위로 같을 때만 같은 목록으로 본다. U 의 행 집합 = 영역 행, 영역 노드 ≠ U, 영역이 U 를 포함. 나뉜 목록·바깥 ul 에 추가 행이 있으면 거부한다. 유료(배송비 1·합계 1·모든 행 정상·겹침/중첩/키 충돌)·무료 후보 조건은 바꾸지 않았다. `base.js`·shared·편집기·계약·저장 형식 무변경.
- 시험 `elevenst-nested-bundle.test.js`(수정 전 8건 중 6 실패, 거부 대조 2건 통과, NEST-7 시험 버그 정정 — 단언 무변경). 전체 회귀 2308/2306/2. Codex 코드 PASS(신규 Low 없음), Chrome R9 693/0, Codex R9 증거 PASS.
- 실제 G0-A(f8e7aeb): 사용자 흐름 기준 PASS(내부 S1/S2 미판독) — `2026-12-05-g0-11st-final-checklist.md` "G0-A 결과(f8e7aeb)".
