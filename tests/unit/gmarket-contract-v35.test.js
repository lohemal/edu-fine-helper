// G마켓 계약 v3.5 첫 구현 — 가상 장바구니 DOM 검증 (실제 G마켓 접속·장바구니 조작 없음).
// 근거: %TEMP%\p2-2d3\next\gmarket-contract-design-v3.md (우선순위 §11 v3.5 > §10 > §9 > §8 > §7 > 본문).
// 범위: content/extractors/gmarket.js 의 extractContract() 만 검증한다. 기존 extract()·팝업 차단·저장 경로는 대상 아님.
// 테스트 이름 접두: GC-<계약>-<번호>.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadPage, plain, ROOT } = require('./helpers/dom');
const { page } = require('./helpers/gmarket-contract-builder');

// 정숙 구간은 구현에서 300ms 미만으로 줄일 수 없다(GC-C12-09). 재표본 간격만 짧게 준다.
const FAST = { sampleMs: 10 };
function load(html) {
  const window = loadPage(html);
  // 실측: 체크 상태는 HTML [checked] 속성이 아니라 .checked 프로퍼티로만 드러난다(2차 D3). 프로퍼티로 설정한다.
  for (const box of window.document.querySelectorAll('input[data-t-checked]')) {
    box.checked = box.getAttribute('data-t-checked') === '1';
    box.removeAttribute('data-t-checked');
  }
  return window;
}
async function run(html, opts = FAST, prepare = null) {
  const window = load(html);
  if (prepare) prepare(window);
  return { window, result: plain(await window.ShopExtractors.gmarket.extractContract(opts)) };
}
async function contract(html, opts, prepare) { return (await run(html, opts, prepare)).result; }
const products = result => result.items.filter(item => item.name !== '배송비');
const reasons = result => result.contract.reasons.map(entry => entry.reason);
function assertS3(result, reason) {
  assert.equal(result.contract.state, 's3', `S3 이어야 함: ${JSON.stringify(result.contract.reasons)}`);
  assert.equal(result.coverage.complete, false);
  assert.ok(result.coverage.unread.length > 0, 'unread 근거가 있어야 함');
  assert.deepEqual(result.items, [], 'S3 이면 품목을 내보내지 않는다(부분 적용 금지)');
  if (reason) assert.ok(reasons(result).includes(reason), `사유 ${reason} 없음: ${reasons(result).join(',')}`);
}
function assertOk(result) {
  assert.equal(result.contract.state, 'ok', `정상이어야 함: ${JSON.stringify(result.contract.reasons)}`);
  assert.equal(result.coverage.complete, true);
  assert.deepEqual(result.coverage.unread, []);
}
// 기본 가상 장바구니 단위
const R = (code, name, extra = {}) => ({ code, name, regular: 1000, ...extra });
const G = (rows, extra = {}) => ({ rows, ...extra });
const B = (...lists) => ({ lists });
const one = (rowExtra = {}, groupExtra = {}, pageExtra = {}) => page({ baskets: [B([G([R(101, '합성 볼펜', rowExtra)], groupExtra)])], ...pageExtra });

// ---- 정상 장바구니(3~5차 실측 구조 종합) ----------------------------------------------------------------
const NORMAL = () => page({
  baskets: [
    B(
      [G([R(101, '합성 볼펜', { sale: 900, regular: 1200 }), R(101, '합성 볼펜', { sale: 900, regular: 1200, opts: [['색상', '빨강']] })]),
        G([R(102, '합성 노트', { opts: [['색상', '파랑'], ['크기', 'A5']] })], { checked: false })],
      [G([R(103, '합성 지우개', { regular: 500 }), R(103, '합성 지우개', { regular: 500 })])]
    ),
    B([G([R(104, '합성 자', { soldout: '판매 종료' }), R(105, '합성 풀', { regular: 700 })]),
      G([R(106, '합성 테이프', { soldout: '옵션 정보/재고가 변경되어 주문할 수 없습니다. 다시 장바구니에 담아주세요.' })])])
  ]
});

test('GC-OK-01 정상 장바구니: 장부 합 = 전체 줄, 분류별 개수, complete', async () => {
  const result = await contract(NORMAL());
  assertOk(result);
  const ledger = result.contract.ledger;
  assert.deepEqual(ledger, { total: 8, saved: 5, unchecked: 1, soldout: 1, 'unorderable-option-changed': 1, unread: 0 });
  assert.equal(ledger.saved + ledger.unchecked + ledger.soldout + ledger['unorderable-option-changed'] + ledger.unread, ledger.total);
  assert.equal(products(result).length, 6, '저장 후보 5 + 체크 해제 1');
  assert.deepEqual(result.coverage.excluded.map(entry => entry.reason).sort(), ['soldout', 'unchecked', 'unorderable-option-changed']);
});

test('GC-OK-02 줄별 필드는 같은 dl 에서 읽는다(가격·옵션·수량·이름·코드)', async () => {
  const result = await contract(NORMAL());
  const rows = products(result).map(item => [item.name, item.origin.product, item.optionText || '', item.quantity, item.totalPrice, item.unitPrice, item.selected]);
  assert.deepEqual(rows, [
    ['합성 볼펜', 'goodscode:101', '', 1, 900, 900, true],
    ['합성 볼펜', 'goodscode:101', '색상: 빨강', 1, 900, 900, true],
    ['합성 노트', 'goodscode:102', '색상: 파랑 / 크기: A5', 1, 1000, 1000, false],
    ['합성 지우개', 'goodscode:103', '', 1, 500, 500, true],
    ['합성 지우개', 'goodscode:103', '', 1, 500, 500, true],
    ['합성 풀', 'goodscode:105', '', 1, 700, 700, true]
  ]);
});

test('GC-OK-03 같은 상품·같은 옵션 두 줄은 합치지 않고 occ 1·2 로 구분, line 은 null(DOM id 승격 금지)', async () => {
  const result = await contract(NORMAL());
  const erasers = products(result).filter(item => item.origin.product === 'goodscode:103');
  assert.equal(erasers.length, 2);
  assert.deepEqual(erasers.map(item => item.origin.occ), [1, 2]);
  for (const item of products(result)) {
    assert.equal(item.origin.line, null);
    assert.equal(item.origin.lineEvidence, 'none');
    assert.equal(item.origin.seller, null);
    assert.equal(item.origin.variant, item.optionText || '');
  }
  assert.doesNotMatch(JSON.stringify(result.items), /syn-desc-/, 'DOM id 값을 결과에 싣지 않는다(보조 지문 전용)');
});

test('GC-OK-04 범위 밖 추천(module-list)·안내 항목(text__signal-guide)은 무시하고 과잉 차단하지 않는다', async () => {
  const result = await contract(NORMAL());
  assertOk(result);
  assert.ok(!products(result).some(item => item.origin.product === 'goodscode:7777'));
});

test('GC-OK-05 C9: 배송비는 확정하지 않고 unknown 1건(기존 unknown 동작)', async () => {
  const result = await contract(NORMAL());
  const shipping = result.items.filter(item => item.name === '배송비');
  assert.equal(shipping.length, 1);
  assert.equal(shipping[0].shipping.status, 'unknown');
  assert.equal(shipping[0].totalPrice, 0);
  assert.equal(shipping[0].sellerKey, 'gm-unverified');
});

test('GC-OK-06 판매 종료·주문 불가 줄은 품목으로 만들지 않는다(체크와 무관)', async () => {
  const result = await contract(NORMAL());
  assert.ok(!products(result).some(item => ['goodscode:104', 'goodscode:106'].includes(item.origin.product)));
});

test('GC-OK-07 class token first 는 상태 판정에 쓰지 않는다(Y-03형 case_soldout first 줄 정상 분류)', async () => {
  const result = await contract(one({ soldout: '판매 종료' }));
  // 판매 종료 줄만 있으면 저장 품목 0 → S3(no-items). first 로 인한 미지 상태 사유는 없어야 한다.
  assert.ok(!reasons(result).includes('unknown-row-state'));
  assert.equal(result.contract.ledger.soldout, 1);
});

// ---- §11 buybox fail-closed ------------------------------------------------------------------------------
test('GC-BB-01 li.order--idx 직속 div.section.box__buybox 가 있으면 그 주문 항목 unread, 전체 S3', async () => {
  const result = await contract(page({ baskets: [B([G([R(101, '합성 볼펜')], { buybox: true }), G([R(102, '합성 노트')])])] }));
  assertS3(result, 'buybox');
  assert.equal(result.contract.ledger.unread, 1);
  assert.equal(result.contract.ledger.saved, 1, 'buybox 없는 항목은 정상 분류되지만 전체는 S3');
});
test('GC-BB-02 buybox 안에 링크·가격·제어가 없어도 존재 자체로 S3', async () => {
  assertS3(await contract(one({}, { buybox: '<div class="section box__buybox"></div>' })), 'buybox');
});
test('GC-BB-03 buybox 가 한 주문 항목의 여러 줄을 모두 unread 로 만든다', async () => {
  const result = await contract(page({ baskets: [B([G([R(101, 'A'), R(101, 'A', { opts: [['색상', '빨강']] })], { buybox: true })])] }));
  assertS3(result, 'buybox');
  assert.equal(result.contract.ledger.unread, 2);
});
test('GC-BB-04 알려진 위치가 아닌 .box__buybox(div.item 안) → S3', async () => {
  assertS3(await contract(one({}, { itemExtra: '<div class="section box__buybox"></div>' })), 'buybox-position');
});

// ---- C1·C4 범위·경로 ----------------------------------------------------------------------------------------
test('GC-C1-01 범위 ol.basket_list_group 이 없으면 S3', async () => {
  assertS3(await contract(one({}, {}, { wrap: () => '<div id="cart_list"><ol class="basket_list__group"></ol></div>' })), 'scope');
});
test('GC-C1-02 범위가 2개면 S3', async () => {
  assertS3(await contract(one({}, {}, { wrap: scope => `<div id="cart_list">${scope}</div><ol class="basket_list_group"></ol>` })), 'scope');
});
test('GC-C1-03 범위가 #cart_list 밖이면 S3', async () => {
  assertS3(await contract(one({}, {}, { wrap: scope => `<div id="other">${scope}</div>` })), 'scope');
});
test('GC-C1-04 판매자 묶음 0(행 0) → S3', async () => {
  assertS3(await contract(page({ baskets: [] })), 'no-rows');
});
test('GC-C1-05 범위 직접 자식 중 처음 보는 요소에 상품 링크가 있으면 S3', async () => {
  assertS3(await contract(one({}, {}, { scopeExtra: '<li class="new-block"><a href="https://item.gmarket.co.kr/Item?goodscode=55">x</a></li>' })), 'unknown-scope-child');
});
test('GC-C1-06 범위 직접 자식 중 처음 보는 요소에 링크·제어가 없으면 무시', async () => {
  assertOk(await contract(one({}, {}, { scopeExtra: '<li class="new-block"><p>안내</p></li>' })));
});
// Codex 검증(impl1) H1: 미분류 직접 자식 "자체"가 상품 구조인 경우(자손이 아니라)
for (const [name, extra] of [
  ['빈 dl.unit--item', '<dl class="unit--item"></dl>'],
  ['빈 li.order--idx', '<li class="order--idx"></li>'],
  ['빈 ul.order--list', '<ul class="order--list"></ul>'],
  ['div.item', '<div class="item"></div>']
]) {
  test(`GC-C1-H1 범위 직접 자식 자체가 ${name} → S3 (정상 줄이 함께 있어도)`, async () => {
    assertS3(await contract(one({}, {}, { scopeExtra: extra })), 'unknown-scope-child');
  });
}
test('GC-C1-H1b 주문 항목 직속 미분류 자식 자체가 dl.unit--item → S3', async () => {
  assertS3(await contract(one({}, { orderExtra: '<dl class="unit--item"></dl>' })), 'unknown-order-child');
});
test('GC-C1-07 안내 항목(text__signal-guide) 안에 수량칸이 생기면 S3', async () => {
  assertS3(await contract(one({}, {}, { guide: '<li class="text__signal-guide"><input class="item_qty_count" value="1"></li>' })), 'guide-control');
});
test('GC-C1-08 안내 항목 안의 상품 링크 하나만으로는 차단하지 않는다(§9 ②)', async () => {
  assertOk(await contract(one({}, {}, { guide: '<li class="text__signal-guide"><a href="https://item.gmarket.co.kr/Item?goodscode=55">안내</a></li>' })));
});
test('GC-C1-09 허용 경로 밖 dl.unit--item(div.item 바로 아래) → S3', async () => {
  assertS3(await contract(one({}, { itemExtra: '<dl class="unit--item"><dd class="unit--item_desc" id="x-out"></dd></dl>' })), 'outside-path');
});
test('GC-C1-10 판매자 묶음 머리글의 상품 링크(허용 경로 밖) → S3', async () => {
  const html = page({ baskets: [{ lists: [[G([R(101, 'A')])]], header: '<a href="https://item.gmarket.co.kr/Item?goodscode=101">판매자</a>' }] });
  assertS3(await contract(html), 'outside-path');
});
test('GC-C1-11 li.order--idx 에 div.item 이 2개면 그 항목 unread → S3', async () => {
  assertS3(await contract(one({}, { orderExtra: '<div class="item"><div class="item_check"><input type="checkbox"></div></div>' })), 'order-item');
});
test('GC-C1-12 li.order--idx 의 처음 보는 직속 자식에 제어가 있으면 S3, 없으면 무시', async () => {
  assertS3(await contract(one({}, { orderExtra: '<div class="box__other"><button type="button">전환</button></div>' })), 'unknown-order-child');
  assertOk(await contract(one({}, { orderExtra: '<div class="box__other"><p>안내</p></div>' })));
});
test('GC-C1-13 여러 ul.order--list 를 모두 순회한다', async () => {
  const result = await contract(page({ baskets: [B([G([R(1, 'A')])], [G([R(2, 'B')])], [G([R(3, 'C')])])] }));
  assertOk(result);
  assert.deepEqual(products(result).map(item => item.origin.product), ['goodscode:1', 'goodscode:2', 'goodscode:3']);
});
test('GC-C1-14 숨김 줄(hidden 속성) → S3', async () => {
  assertS3(await contract(one().replace('<dl class="unit--item', '<dl hidden class="unit--item')), 'hidden-row');
});

// ---- C2 가격 ----------------------------------------------------------------------------------------------------
test('GC-C2-01 할인 후(insertion) 1개 → 그 값, 할인 전(deletion)은 쓰지 않는다', async () => {
  const result = await contract(one({ sale: 800, regular: 1000 }));
  assertOk(result);
  assert.equal(products(result)[0].totalPrice, 800);
});
test('GC-C2-02 할인 없음: deletion 밖 정가 1개 → 그 값', async () => {
  assert.equal(products(await contract(one({ regular: 1500 })))[0].totalPrice, 1500);
});
const PRICE = inner => `<div class="section item_price">${inner}</div>`;
const INS = v => `<span class="box__sale-amount" role="insertion"><strong class="text__value">${v}</strong>원</span>`;
const DEL = v => `<span class="format-price" role="deletion"><span class="box__format-amount"><strong class="text__value">${v}</strong>원</span></span>`;
const REG = v => `<span class="format-price"><span class="box__format-amount"><strong class="text__value">${v}</strong>원</span></span>`;
for (const [name, html] of [
  ['할인 후 2개', PRICE(DEL('1,000') + INS('800') + INS('700'))],
  ['할인 후 + deletion 밖 정가 동시', PRICE(REG('1,000') + INS('800'))],
  ['제3 가격(strong.text__value 기타)', PRICE(REG('1,000') + '<span class="box__card"><strong class="text__value">900</strong></span>')],
  ['할인 전만 있음', PRICE(DEL('1,000'))],
  ['가격 0', PRICE(REG('0'))],
  ['숫자 아님', PRICE(REG('가격문의'))],
  ['가격 영역 없음', '']
]) {
  test(`GC-C2-${name} → S3`, async () => { assertS3(await contract(one({ priceHtml: html })), 'price'); });
}
test('GC-C2-08 가격 영역 2개 → S3', async () => {
  assertS3(await contract(one({ priceHtml: PRICE(REG('1,000')) + PRICE(REG('1,000')) })), 'price');
});
// Codex 검증(impl1) M1: §8 C2 는 쿠폰 영역 금액을 구조로 제외한다 — 이전 기대값(S3)은 계약과 반대였으므로 바로잡는다.
test('GC-C2-09 쿠폰 영역(div.section.item_coupon) 안 금액은 가격 후보·제3 가격에서 제외 → 정상, 가격 불변', async () => {
  const result = await contract(one({ regular: 1500, coupon: false, extra: '<div class="section item_coupon"><button type="button" class="button__coupon" aria-pressed="false">쿠폰</button><strong class="text__value">100</strong></div>' }));
  assertOk(result);
  assert.equal(products(result)[0].totalPrice, 1500);
});
// Codex 재검증(impl2) High: 쿠폰 영역과 가격 영역이 서로 포함하거나 같은 노드면 구조 모순 → S3 (쿠폰 금액을 가격으로 승격 금지)
for (const [name, priceHtml] of [
  ['쿠폰 영역이 가격 영역을 감쌈', `<div class="section item_coupon">${PRICE(REG('1,000'))}</div>`],
  ['한 노드가 item_coupon·item_price 동시', `<div class="section item_coupon item_price">${REG('100')}</div>`],
  ['가격 영역 안에 쿠폰 영역', PRICE(REG('1,000') + '<div class="section item_coupon"><strong class="text__value">100</strong></div>')]
]) {
  test(`GC-C2-12 ${name} → S3`, async () => { assertS3(await contract(one({ coupon: false, priceHtml })), 'price'); });
}
test('GC-C2-10 가격·쿠폰 영역 밖 strong.text__value(다른 혜택 영역) → S3', async () => {
  assertS3(await contract(one({ extra: '<div class="section item_benefit"><strong class="text__value">100</strong></div>' })), 'price');
});
test('GC-C2-11 가격 영역 안 후보가 없고 영역 밖에 정가 형식 금액 → S3 (영역 밖 값을 정가로 받지 않음)', async () => {
  assertS3(await contract(one({ priceHtml: PRICE(DEL('1,000')), extra: '<div class="section item_extra"><span class="box__format-amount"><strong class="text__value">900</strong></span></div>' })), 'price');
});

// ---- C3 수량(P-2 가) --------------------------------------------------------------------------------------------
test('GC-C3-01 수량 2 이상 줄이 있으면 S3(P-2 가)', async () => {
  assertS3(await contract(one({ qty: 12 })), 'quantity-2plus');
});
test('GC-C3-02 체크 해제 줄이라도 수량 2 이상이면 S3', async () => {
  assertS3(await contract(page({ baskets: [B([G([R(1, 'A')]), G([R(2, 'B', { qty: 2 })], { checked: false })])] })), 'quantity-2plus');
});
for (const [name, qtyHtml] of [
  ['수량칸 없음', ''],
  ['수량칸 2개', '<input class="item_qty_count" value="1"><input class="item_qty_count" value="1">'],
  ['수량 0', '<input class="item_qty_count" value="0">'],
  ['수량 소수', '<input class="item_qty_count" value="1.5">'],
  ['수량 빈 값', '<input class="item_qty_count" value="">']
]) {
  test(`GC-C3-${name} → S3`, async () => { assertS3(await contract(one({ qtyHtml })), 'quantity'); });
}
test('GC-C3-08 수량은 value 프로퍼티로 읽는다(속성 1 · 프로퍼티 3 → 수량 2 이상 S3)', async () => {
  const result = await contract(one(), FAST, window => { window.document.querySelector('input.item_qty_count').value = '3'; });
  assertS3(result, 'quantity-2plus');
});

// ---- C5 옵션 --------------------------------------------------------------------------------------------------
test('GC-C5-01 이름 없는 값 하나 → 값만', async () => {
  assert.equal(products(await contract(one({ opts: [[null, '빨강']] })))[0].optionText, '빨강');
});
for (const [name, opts, reason] of [
  ['이름에 구분자 :', [['색:상', '빨강']], 'option-delimiter'],
  ['값에 구분자 " / "', [['색상', '빨강 / 파랑']], 'option-delimiter'],
  ['이름 없는 값과 이름 있는 값 혼합', [[null, '빨강'], ['크기', 'L']], 'option-mixed'],
  ['빈 값', [['색상', '']], 'option'],
  ['빈 이름', [['', '빨강']], 'option']
]) {
  test(`GC-C5-${name} → S3`, async () => { assertS3(await contract(one({ opts })), reason); });
}
test('GC-C5-07 옵션 영역은 있는데 항목 0 → S3', async () => {
  assertS3(await contract(one({ extra: '<div class="section item_option"><ul></ul></div>' })), 'option');
});
test('GC-C5-08 case_nooption 과 옵션 영역 동시 존재(모순) → S3', async () => {
  assertS3(await contract(one({ opts: [['색상', '빨강']], cls: 'case_nooption' })), 'option');
});
test('GC-C5-09 숨김 옵션 값 복제(for_a11y 외) → S3', async () => {
  const html = one({ opts: [['색상', '빨강']] }).replace('<span class="option_value">빨강</span>', '<span class="option_value">빨강</span><span class="option_value" hidden>빨강</span>');
  assertS3(await contract(html), 'option');
});
test('GC-C5-11 유일한 옵션 값이 숨김(hidden) → S3', async () => {
  const html = one({ opts: [['색상', '빨강']] }).replace('<span class="option_value">빨강</span>', '<span class="option_value" hidden>빨강</span>');
  assertS3(await contract(html), 'option');
});
test('GC-C5-10 옵션 영역 2개 → S3', async () => {
  assertS3(await contract(one({ opts: [['색상', '빨강']], extra: '<div class="section item_option"><ul><li><span class="option_value">x</span></li></ul></div>' })), 'option');
});

// ---- C6 선택 --------------------------------------------------------------------------------------------------
test('GC-C6-01 체크박스 0 → 그 묶음 unread', async () => {
  assertS3(await contract(one({}, { checkHtml: '<div class="item_check"></div>' })), 'checkbox');
});
test('GC-C6-02 체크박스 2 → S3', async () => {
  assertS3(await contract(one({}, { checkHtml: '<div class="item_check"><input type="checkbox"><input type="checkbox"></div>' })), 'checkbox');
});
test('GC-C6-03 체크박스 disabled → S3', async () => {
  assertS3(await contract(one({}, { checkHtml: '<div class="item_check"><input type="checkbox" disabled data-t-checked="1"></div>' })), 'checkbox');
});
test('GC-C6-04 정확한 쿠폰 버튼(div.section.item_coupon > button.button__coupon[aria-pressed])은 선택 요소가 아님', async () => {
  assertOk(await contract(one()));
});
for (const [name, extra] of [
  ['쿠폰 영역 밖 aria-pressed 버튼', '<div class="section item_benefit"><button class="button__coupon" aria-pressed="true">혜택</button></div>'],
  ['쿠폰 영역 안이지만 button 아님', '<div class="section item_coupon"><span class="button__coupon" aria-pressed="false">x</span></div>'],
  ['쿠폰 버튼에 role=checkbox', '<div class="section item_coupon"><button class="button__coupon" role="checkbox" aria-pressed="false">x</button></div>'],
  ['쿠폰 버튼에 aria-checked', '<div class="section item_coupon"><button class="button__coupon" aria-checked="true" aria-pressed="false">x</button></div>'],
  ['쿠폰 영역 직속 아님', '<div class="section item_coupon"><span><button class="button__coupon" aria-pressed="false">x</button></span></div>'],
  ['줄 안 role=switch', '<div role="switch" aria-checked="true">x</div>'],
  ['줄 안 radio', '<input type="radio" name="r">'],
  ['줄 안 aria-selected', '<div aria-selected="true">x</div>']
]) {
  test(`GC-C6-${name} → 그 묶음 unread, S3`, async () => { assertS3(await contract(one({ coupon: false, extra })), 'selection-control'); });
}
// Codex 검증(impl1) L1: 비선택 role=button 은 쿠폰 예외 유지, 그 밖 role 은 unread
test('GC-C6-14 정확한 쿠폰 버튼에 role=button → 쿠폰 예외 유지(정상)', async () => {
  assertOk(await contract(one({ coupon: false, extra: '<div class="section item_coupon"><button type="button" role="button" class="button__coupon" aria-pressed="false">쿠폰</button></div>' })));
});
test('GC-C6-15 정확한 쿠폰 버튼에 role=tab(선택 의미 가능) → S3', async () => {
  assertS3(await contract(one({ coupon: false, extra: '<div class="section item_coupon"><button type="button" role="tab" class="button__coupon" aria-pressed="false">쿠폰</button></div>' })), 'selection-control');
});
test('GC-C6-13 선택은 .checked 프로퍼티(속성 checked 이지만 프로퍼티 false → 체크 해제)', async () => {
  const result = await contract(one({}, { checkHtml: '<div class="item_check"><input type="checkbox" checked></div>' }), FAST, window => {
    window.document.querySelector('div.item_check input').checked = false;
  });
  assertOk(result);
  assert.equal(products(result)[0].selected, false);
  assert.equal(result.contract.ledger.unchecked, 1);
});

// ---- C7 상태 --------------------------------------------------------------------------------------------------
test('GC-C7-01 알 수 없는 상태 문구(일시품절) → S3, 자동 제외 금지', async () => {
  assertS3(await contract(one({ soldout: '일시품절' })), 'unknown-row-state');
});
test('GC-C7-02 상태 문구 strong 없음 → S3', async () => {
  assertS3(await contract(one({ soldout: true })), 'unknown-row-state');
});
test('GC-C7-03 판매 종료 줄 안 수량칸(모순) → S3', async () => {
  assertS3(await contract(one({ soldout: '판매 종료', extra: '<input class="item_qty_count" value="1">' })), 'soldout-contradiction');
});
test('GC-C7-04 case_soldout 아닌데 상태 영역·품절 문구 → S3', async () => {
  assertS3(await contract(one({ extra: '<div class="section item_soldout"><strong>품절</strong></div>' })), 'unknown-row-state');
});
test('GC-C7-07 case_soldout 아닌 줄에 일시품절 문구(상태 영역 없이) → S3', async () => {
  assertS3(await contract(one({ extra: '<p class="text__state">일시품절</p>' })), 'unknown-row-state');
});
test('GC-C7-05 처음 보는 case_* token → S3', async () => {
  assertS3(await contract(one({ cls: 'case_pause' })), 'unknown-row-state');
});
// Codex 검증(impl1) M2: 알려진 상태 줄은 묶음 체크박스 오류보다 상태가 우선(§10 C7). 구매 가능 줄에는 체크박스 규칙 그대로.
test('GC-C7-08 체크박스 없는 묶음의 판매 종료 줄 + 다른 정상 묶음 → 판매 종료 제외, 정상', async () => {
  const html = page({ baskets: [B([G([R(1, 'A', { soldout: '판매 종료' })], { checkHtml: '<div class="item_check"></div>' }), G([R(2, 'B')])])] });
  const result = await contract(html);
  assertOk(result);
  assert.deepEqual([result.contract.ledger.soldout, result.contract.ledger.saved], [1, 1]);
});
test('GC-C7-09 disabled 체크박스 묶음: 판매 종료 줄은 제외, 같은 묶음의 구매 가능 줄은 unread → S3', async () => {
  const html = page({ baskets: [B([G([R(1, 'A', { soldout: '판매 종료' }), R(2, 'B')], { checkHtml: '<div class="item_check"><input type="checkbox" disabled data-t-checked="1"></div>' })])] });
  const result = await contract(html);
  assertS3(result, 'checkbox');
  assert.deepEqual([result.contract.ledger.soldout, result.contract.ledger.unread], [1, 1]);
});
test('GC-C7-10 buybox 는 상태보다 우선: buybox 항목의 판매 종료 줄도 unread', async () => {
  const result = await contract(page({ baskets: [B([G([R(1, 'A', { soldout: '판매 종료' })], { buybox: true }), G([R(2, 'B')])])] }));
  assertS3(result, 'buybox');
  assert.equal(result.contract.ledger.soldout, 0);
});
test('GC-C7-06 문구 공백 정규화 후 알려진 두 문구만 분류', async () => {
  const result = await contract(page({ baskets: [B([G([R(1, 'A'), R(2, 'B', { soldout: '  판매\n 종료 ' })])])] }));
  assertOk(result);
  assert.equal(result.contract.ledger.soldout, 1);
});

// ---- C8 장부·식별 연결 -------------------------------------------------------------------------------------------
test('GC-C8-01 줄 id(dd.unit--item_desc) 중복 → 두 줄 unread, S3', async () => {
  const result = await contract(page({ baskets: [B([G([R(1, 'A', { id: 'dup' }), R(2, 'B', { id: 'dup' })])])] }));
  assertS3(result, 'row-id');
  assert.equal(result.contract.ledger.unread, 2);
});
test('GC-C8-02 줄 id 없음 → S3', async () => {
  assertS3(await contract(one({ id: null })), 'row-id');
});
test('GC-C8-03 dd.unit--item_desc 없음 → S3', async () => {
  assertS3(await contract(one({ descHtml: '<dd class="other"><a href="https://item.gmarket.co.kr/Item?goodscode=1"><span class="item_name">A</span></a></dd>' })), 'row-id');
});
test('GC-C8-04 한 줄 안 상품 링크의 코드가 서로 다르면 S3', async () => {
  assertS3(await contract(one({ extra: '<a href="https://item.gmarket.co.kr/Item?goodscode=999">다른</a>' })), 'product');
});
test('GC-C8-05 상품 링크 없음 → S3', async () => {
  assertS3(await contract(one({ linkHtml: '<span class="item_name">A</span>' })), 'product');
});
test('GC-C8-06 상품명 요소 0 또는 2 → S3', async () => {
  assertS3(await contract(one({ nameHtml: '<span>A</span>' })), 'name');
  assertS3(await contract(one({ extra: '<span class="item_name">B</span>' })), 'name');
});
test('GC-C8-07 장부: 모든 행 정확히 한 분류, 합 = 전체 (혼합 장바구니)', async () => {
  const html = page({ baskets: [B([G([R(1, 'A'), R(2, 'B', { soldout: '판매 종료' })]), G([R(3, 'C')], { checked: false }), G([R(4, 'D', { qty: 2 })])])] });
  const result = await contract(html);
  const l = result.contract.ledger;
  assert.equal(l.total, 4);
  assert.equal(l.saved + l.unchecked + l.soldout + l['unorderable-option-changed'] + l.unread, 4);
  assert.deepEqual([l.saved, l.unchecked, l.soldout, l.unread], [1, 1, 1, 1]);
  assertS3(result, 'quantity-2plus');
});
test('GC-C8-08 한 묶음의 판매 종료·정상 혼재: 줄별 상태 우선, 나머지는 묶음 체크(해제)를 따른다', async () => {
  const result = await contract(page({ baskets: [B([G([R(1, 'A', { soldout: '판매 종료' }), R(2, 'B')], { checked: false })])] }));
  assert.deepEqual([result.contract.ledger.soldout, result.contract.ledger.unchecked], [1, 1]);
});

// ---- C11 S3 출력 -----------------------------------------------------------------------------------------------
test('GC-C11-01 S3 결과는 품목 0, complete=false, 사유·장부 포함', async () => {
  const result = await contract(one({ qty: 2 }));
  assertS3(result);
  assert.ok(result.contract.ledger.total >= 1);
  assert.equal(result.mall, 'G마켓');
});
test('GC-C11-02 판매 종료만 있어 저장 가능 품목이 0이면 S3(no-items)', async () => {
  assertS3(await contract(one({ soldout: '판매 종료' })), 'no-items');
});

// ---- C12 안정성 --------------------------------------------------------------------------------------------------
test('GC-C12-01 정숙 구간 기본값 300ms·총 3회', async () => {
  const window = load(one());
  const started = Date.now();
  const result = plain(await window.ShopExtractors.gmarket.extractContract());
  assertOk(result);
  assert.ok(Date.now() - started >= 280, '기본 정숙 구간 300ms');
  assert.equal(result.contract.attempts, 1);
  assert.equal(result.contract.maxAttempts, 3);
});
// Codex 검증(impl1) L2: 호출 옵션으로 정숙 구간을 300ms 미만으로 줄일 수 없다
test('GC-C12-09 quietMs:0 을 주어도 정숙 구간은 300ms', async () => {
  const window = load(one());
  const started = Date.now();
  const result = plain(await window.ShopExtractors.gmarket.extractContract({ quietMs: 0 }));
  assertOk(result);
  assert.ok(Date.now() - started >= 280, `정숙 구간 단축됨: ${Date.now() - started}ms`);
});
// Codex 재검증(impl3): 장바구니 밖 변화도 CSS 로 장바구니 표시를 바꿀 수 있어 거르지 않는다(impl1 L3 필터 철회 — fail-closed 우선).
// 대가(사용성 잔여): 장바구니 밖이 계속 바뀌면 3회 후 S3.
test('GC-C12-10 #cart_list 밖(추천 영역)이 계속 바뀌면 3회 후 S3(외부 영향 구별 불가)', async () => {
  const window = load(one());
  let n = 0;
  const timer = setInterval(() => window.document.querySelector('ul.module-list__grid').setAttribute('data-x', String(n++)), 8);
  try {
    const result = plain(await window.ShopExtractors.gmarket.extractContract());
    assertS3(result, 'unstable');
    assert.equal(result.contract.attempts, 3);
  } finally { clearInterval(timer); }
});
test('GC-C12-17 외부 <style> 글자 A→B→A(장바구니 행 숨김 규칙) → 재시도', async () => {
  const window = load(one().replace('<body>', '<body><style id="ext">/* visible */</style>'));
  const style = window.document.getElementById('ext');
  setTimeout(() => { style.textContent = '#cart_list dl.unit--item{display:none}'; setTimeout(() => { style.textContent = '/* visible */'; }, 20); }, 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract());
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-18 조상 아닌 형제의 속성 A→B→A(형제 선택자로 표시 제어 가능) → 재시도', async () => {
  const window = load(one().replace('<div id="cart_list">', '<div id="layout-state"></div><div id="cart_list">'));
  const state = window.document.getElementById('layout-state');
  setTimeout(() => { state.setAttribute('data-hide-cart', '1'); setTimeout(() => state.removeAttribute('data-hide-cart'), 20); }, 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract());
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-19 CSS(외부 stylesheet)로 숨겨진 행 → S3 hidden-row', async () => {
  assertS3(await contract(one().replace('<body>', '<body><style>#cart_list dl.unit--item{display:none}</style>')), 'hidden-row');
});
// Codex 재검증(impl4): 자손이 되돌릴 수 없는 CSS 숨김(content-visibility:hidden·opacity:0)은 조상 어디에 있어도 hidden-row,
// visibility 는 행 자신의 계산값(cascade 결과)만 본다.
for (const [name, html] of [
  ['행 content-visibility:hidden', one().replace('<dl class="unit--item', '<dl style="content-visibility:hidden" class="unit--item')],
  ['행 opacity:0', one().replace('<dl class="unit--item', '<dl style="opacity:0" class="unit--item')],
  ['조상(item_info) content-visibility:hidden', one().replace('<div class="item_info">', '<div class="item_info" style="content-visibility:hidden">')],
  ['범위 밖 조상(body) opacity:0 (외부 stylesheet)', one().replace('<body>', '<body><style>body{opacity:0}</style>')],
  ['조상 visibility:hidden, 행 재정의 없음', one().replace('<div class="item_info">', '<div class="item_info" style="visibility:hidden">')]
]) {
  test(`GC-C12-22 ${name} → S3 hidden-row`, async () => { assertS3(await contract(html), 'hidden-row'); });
}
// §12 사용자 승인(2026-11-24): 속성 숨김 검사는 범위 요소 자신까지 포함
test('GC-C12-27 범위 요소 ol.basket_list_group[aria-hidden="true"] → S3 hidden-row', async () => {
  assertS3(await contract(one().replace('<ol class="basket_list_group">', '<ol class="basket_list_group" aria-hidden="true">')), 'hidden-row');
});
test('GC-C12-28 범위 요소 aria-hidden="false" 는 숨김 아님 → 정상(대조)', async () => {
  assertOk(await contract(one().replace('<ol class="basket_list_group">', '<ol class="basket_list_group" aria-hidden="false">')));
});
test('GC-C12-29 범위 부모(#cart_list)의 aria-hidden 은 속성 검사 범위 밖(현행 유지) → 정상', async () => {
  assertOk(await contract(one().replace('<div id="cart_list">', '<div id="cart_list" aria-hidden="true">')));
});
test('GC-C12-23 조상 visibility:hidden 이어도 행이 visibility:visible 로 재정의되면 보이는 행 → 정상', async () => {
  const html = one().replace('<div class="item_info">', '<div class="item_info" style="visibility:hidden">').replace('<dl class="unit--item', '<dl style="visibility:visible" class="unit--item');
  assertOk(await contract(html));
});
test('GC-C12-24 content-visibility:auto 행은 숨김 아님 → 정상', async () => {
  assertOk(await contract(one().replace('<dl class="unit--item', '<dl style="content-visibility:auto" class="unit--item')));
});
test('GC-C12-25 DOM 변화 없이 계산 opacity 가 A→B→A(표본과 겹침) → 표시 재표본으로 재시도', async () => {
  const window = load(one());
  const original = window.getComputedStyle.bind(window);
  let fade = false;
  window.getComputedStyle = node => {
    const style = original(node);
    if (!fade || !node.matches?.('dl.unit--item')) return style;
    return { display: style.display, visibility: style.visibility, opacity: '0', contentVisibility: '', getPropertyValue: () => '' };
  };
  setTimeout(() => { fade = true; setTimeout(() => { fade = false; }, 150); }, 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract());
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-26 재표본 중 계산 스타일 읽기 오류 → 삼키지 않고 변화로 보아 재시도', async () => {
  const window = load(one());
  const original = window.getComputedStyle.bind(window);
  let broken = false;
  window.getComputedStyle = node => { if (broken) throw new Error('합성 오류'); return original(node); };
  setTimeout(() => { broken = true; setTimeout(() => { broken = false; }, 150); }, 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract());
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-20 창 크기 변경(resize, 반응형) → 재시도', async () => {
  const window = load(one());
  setTimeout(() => window.dispatchEvent(new window.Event('resize')), 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract());
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-21 DOM 변화 없이 계산된 표시가 A→B→A(미디어 쿼리 등) → 표시 재표본으로 재시도', async () => {
  const window = load(one());
  const original = window.getComputedStyle.bind(window);
  let hide = false;
  window.getComputedStyle = node => {
    const style = original(node);
    return hide && node.matches?.('dl.unit--item') ? { display: 'none', visibility: style.visibility } : style;
  };
  setTimeout(() => { hide = true; setTimeout(() => { hide = false; }, 150); }, 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract());
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-11 #cart_list 안 범위 옆에 임시 노드가 생겼다 사라짐(A→B→A 구조) → 재시도', async () => {
  const window = load(one());
  const list = window.document.querySelector('#cart_list');
  setTimeout(() => { const temp = window.document.createElement('div'); temp.className = 'loading'; list.appendChild(temp); setTimeout(() => temp.remove(), 20); }, 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract());
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-12 재표본 간격은 50ms 보다 길게 할 수 없다(sampleMs:1000 이어도 구간 안 속성 A→B→A 감지)', async () => {
  const window = load(one());
  const input = window.document.querySelector('input.item_qty_count');
  setTimeout(() => { input.value = '2'; }, 5);
  setTimeout(() => { input.value = '1'; }, 180);
  const result = plain(await window.ShopExtractors.gmarket.extractContract({ sampleMs: 1000 }));
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
// Codex 재검증(impl2) Medium: #cart_list 자체 A→B→A 교체(같은 A 노드 복원)도 재시도
test('GC-C12-13 #cart_list 자체를 B(수량 2)로 교체했다가 같은 A 노드로 복원 → 재시도', async () => {
  const window = load(one());
  const a = window.document.querySelector('#cart_list');
  setTimeout(() => {
    const b = a.cloneNode(true);
    b.querySelector('input.item_qty_count').value = '2';
    a.replaceWith(b);
    setTimeout(() => b.replaceWith(a), 20);
  }, 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract());
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-14 #cart_list 조상의 속성 A→B→A(body hidden 토글) → 재시도', async () => {
  const window = load(one());
  const body = window.document.body;
  setTimeout(() => { body.setAttribute('data-state', 'loading'); setTimeout(() => body.removeAttribute('data-state'), 20); }, 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract());
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-15 #cart_list 밖에 노드가 한 번 추가됨 → 재시도 후 정상(외부 변화도 셈)', async () => {
  const window = load(one());
  setTimeout(() => { const ad = window.document.createElement('div'); ad.className = 'ad'; window.document.body.appendChild(ad); }, 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract());
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-02 정숙 구간 중 DOM 변경 1회 → 재시도 후 안정되면 정상', async () => {
  const window = load(one());
  setTimeout(() => window.document.querySelector('.cart--basket_header').setAttribute('data-x', '1'), 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract(FAST));
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-03 계속 바뀌면 총 3회 후 S3(unstable)', async () => {
  const window = load(one());
  let n = 0;
  const timer = setInterval(() => window.document.querySelector('.cart--basket_header').setAttribute('data-x', String(n++)), 8);
  try {
    const result = plain(await window.ShopExtractors.gmarket.extractContract(FAST));
    assertS3(result, 'unstable');
    assert.equal(result.contract.attempts, 3);
  } finally { clearInterval(timer); }
});
test('GC-C12-04 속성(value)만 바뀌고 이벤트·mutation 없음 → 재표본으로 감지', async () => {
  const window = load(one());
  const input = window.document.querySelector('input.item_qty_count');
  setTimeout(() => { input.value = '1 '; }, 5);
  setTimeout(() => { input.value = '1'; }, 200);
  const result = plain(await window.ShopExtractors.gmarket.extractContract({ quietMs: 40, sampleMs: 5 }));
  assert.ok(result.contract.attempts >= 2, '속성 변화로 재시도');
});
test('GC-C12-08 A→B→A 속성만(이벤트·mutation 없음, 구간 안에서 원복) → 재표본으로 감지해 재시도', async () => {
  // 실시간 타이머로는 부하 상태에서 B 구간을 표본이 놓칠 수 있어(표본 방식의 본질적 한계) 가짜 타이머로 결정적으로 재현한다:
  // 시도 1 의 정숙 구간 안에서 B 로 바꾼 뒤 재표본 1회 → A 로 원복 → 구간 종료. 재표본이 없으면 B 를 볼 수 없다.
  const window = load(one());
  const input = window.document.querySelector('input.item_qty_count');
  const intervals = [];
  const timeouts = [];
  window.setInterval = fn => { intervals.push(fn); return intervals.length; };
  window.clearInterval = () => {};
  window.setTimeout = fn => { timeouts.push(fn); return timeouts.length; };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  let settled = null;
  window.ShopExtractors.gmarket.extractContract({ quietMs: 60, sampleMs: 4 }).then(value => { settled = value; });
  await flush();
  assert.equal(timeouts.length, 1, '시도 1 정숙 구간 시작');
  input.value = '2';
  intervals.forEach(fn => fn());
  input.value = '1';
  timeouts.shift()();
  for (let i = 0; i < 10 && !settled; i++) { await flush(); while (timeouts.length) timeouts.shift()(); }
  await flush();
  const result = plain(settled);
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-16 정숙 구간 종료 직전(같은 작업 안) 변화 → 아직 전달 안 된 MutationObserver 기록도 확인해 재시도', async () => {
  // 가짜 타이머: 목록 안 속성을 바꾼 직후 같은 동기 흐름에서 정숙 구간 종료 콜백을 부른다(관찰자 콜백은 아직 미전달 → takeRecords 로만 보임).
  const window = load(one());
  const intervals = [];
  const timeouts = [];
  window.setInterval = fn => { intervals.push(fn); return intervals.length; };
  window.clearInterval = () => {};
  window.setTimeout = fn => { timeouts.push(fn); return timeouts.length; };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  let settled = null;
  window.ShopExtractors.gmarket.extractContract().then(value => { settled = value; });
  await flush();
  assert.equal(timeouts.length, 1, '시도 1 정숙 구간 시작');
  // 정숙 구간 종료(Promise resolve) 직후 같은 동기 흐름에서 A→B→A 변화: 관찰자 콜백보다 await 이어서 실행이 먼저 오므로
  // 이 변화는 takeRecords() 로만 보인다(최종 스냅샷 지문은 원복되어 같음).
  const header = window.document.querySelector('.cart--basket_header');
  timeouts.shift()();
  header.setAttribute('data-x', '1');
  header.removeAttribute('data-x');
  for (let i = 0; i < 10 && !settled; i++) { await flush(); while (timeouts.length) timeouts.shift()(); }
  await flush();
  const result = plain(settled);
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-05 A→B→A (checked 프로퍼티, change 이벤트) → 재시도', async () => {
  const window = load(one());
  const box = window.document.querySelector('div.item_check input');
  setTimeout(() => { box.checked = false; box.dispatchEvent(new window.Event('change', { bubbles: true })); box.checked = true; }, 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract(FAST));
  assertOk(result);
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-06 이벤트만 발생(값 같음)도 변화로 보고 재시도', async () => {
  const window = load(one());
  setTimeout(() => window.document.querySelector('input.item_qty_count').dispatchEvent(new window.Event('input', { bubbles: true })), 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract(FAST));
  assert.equal(result.contract.attempts, 2);
});
test('GC-C12-07 정숙 구간 앞뒤 스냅샷이 다르면(행 추가) 재시도', async () => {
  const window = load(page({ baskets: [B([G([R(1, 'A')])])] }));
  setTimeout(() => {
    const ul = window.document.querySelector('ul.order--list');
    ul.insertAdjacentHTML('beforeend', ul.innerHTML.replace('syn-desc', 'syn-late'));
  }, 5);
  const result = plain(await window.ShopExtractors.gmarket.extractContract(FAST));
  assert.equal(result.contract.attempts, 2);
  assert.equal(result.contract.ledger.total, 2);
});

// ---- 범위 고정(정적) ----------------------------------------------------------------------------------------------
test('GC-SCOPE-01 extractContract 는 content.js·팝업·조정자·공용 파일에 연결되지 않는다(저장 경로 미적용)', () => {
  for (const file of ['content/content.js', 'popup/popup.js', 'shared/coordinator.js', 'shared/utils.js', 'shared/store.js', 'background.js', 'editor/editor.js', 'content/extractors/base.js', 'content/extractors/elevenst.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /extractContract/, `${file} 에서 extractContract 참조`);
  }
});
test('GC-SCOPE-02 기존 extract() 는 동기 함수로 그대로 남는다', () => {
  const window = load(NORMAL());
  const out = window.ShopExtractors.gmarket.extract();
  assert.equal(typeof out?.then, 'undefined');
  assert.equal(out.mall, 'G마켓');
});
