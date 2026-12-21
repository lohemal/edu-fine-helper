// G마켓 실제 장바구니 가져오기 재개(사용자 승인 규칙, 2026-12-06) — 실제 장바구니 읽기 전용 진단(gm-diag-1·2) 구조를 반영한 합성 DOM 시험.
//  규칙 1: dl.unit--item 줄마다 품목 1(옵션 줄 = 별도 품목, origin.variant = 옵션 글자, 같은 코드+옵션은 occ), origin.line null.
//  규칙 2: 할인 전 가격(deletion)·쿠폰 금액은 쓰지 않는다. 후보 가격 0·2개 이상 → 그 줄 unread. 줄 금액(합계)은 그대로 저장.
//  규칙 3: 배송 그룹 = li.cart--basket 하나, 금액은 footer div.cart--basket--total 배송비 블록만. 무료 → 품목 없음. 모호·불일치 → unknown(0원 무료 확정 금지).
//  규칙 4: buybox 존재만으로 거부하지 않음(장바구니 제어가 든 buybox 만 그 주문 unread). 규칙 5: 체크 해제 → selected:false, 판매 종료 → excluded,
//   알 수 없는 case_·수량·품명·코드·경로 밖 → unread(complete:false).
//  상품명·코드·가격은 합성값. 실제 팝업(popup.js) → background 조정자 → 편집기·Excel 경로는 E2E 시험(GMR-E*)에서 함께 확인한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, extractProduct, shippingOf, productsOf, readFixture, loadUtils, ROOT } = require('./helpers/dom');
const { createStorage, openPopup, openEditor, waitFor } = require('./helpers/editor-page');
const { standardCart, standardBaskets, page, P, GM_URL, row } = require('./helpers/gmarket-real-cart');

const e = html => extract(html, { url: GM_URL });
const memberOf = spec => `goodscode:${spec.code}|${spec.opts ? spec.opts.map(([n, v]) => (n === null ? v : `${n}: ${v}`)).join(' / ') : '-'}|-`;
const sellerOf = specs => `basket-members:${JSON.stringify(specs.map(memberOf).sort())}`;
const shipAmounts = result => shippingOf(result).map(item => [item.shipping.status, item.totalPrice]);
const shipOfSpecs = (result, specs) => shippingOf(result).filter(item => item.shipping.group.seller === sellerOf(specs));
const BASKETS = [[P.g1r, P.g1b, P.g1g], [P.g2a, P.g2b], [P.g3], [P.g4], [P.g5]];

// ---------------------------------------------------------------- 1. 정상 판독
test('GMR-1 정상: 묶음 5·상품 5·줄 8 → 품목 8(옵션 줄 별도), 할인가 사용(할인 전 금액 미사용), 수량 2 이상 줄 합계 그대로, complete:true', () => {
  const result = e(standardCart());
  const products = productsOf(result);
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage.unread));
  assert.deepEqual(result.coverage.unread, []);
  assert.equal(result.coverage.rowEvidence, 'quantity-controls');
  assert.equal(products.length, 8, '품목 수(옵션 줄마다 1)');
  const expect = [
    ['1001', '색상: 빨강', 1, 3500], ['1001', '색상: 파랑', 1, 5000], ['1001', '색상: 초록', 1, 5800],
    ['1002', '규격: A4', 2, 11600], ['1002', '규격: A5', 2, 11600], ['1003', '평량: 80g', 7, 46200],
    ['1004', '', 3, 15460], ['1005', '폭: 18mm', 5, 9890]
  ];
  assert.deepEqual(products.map(item => [item.origin.product.replace('goodscode:', ''), item.origin.variant, item.quantity, item.totalPrice]), expect);
  for (const item of products) {
    assert.equal(item.selected, true);
    assert.equal(item.source, 'G마켓');
    assert.match(item.name, /^\[합성\] /);
    assert.equal(item.origin.line, null, 'origin.line 은 null(dd id 승격 금지)');
    assert.equal(item.origin.productEvidence, 'goodscode');
    assert.equal(item.origin.confidence, 'high');
    assert.equal(item.origin.occ, 1);
    assert.deepEqual(item.extracted, { name: item.name, quantity: item.quantity, quantityStatus: '', totalPrice: item.totalPrice });
    assert.equal(item.optionText || '', item.origin.variant);
    // P0-3 D(사용자 결정): 규격(option) = 옵션 글자(variant 와 같은 결합), 옵션 없음 = 'EA'
    assert.equal(item.option, item.origin.variant || 'EA', `${item.origin.product} 규격`);
  }
  // 할인 전 가격·쿠폰 금액·묶음 합계 금액은 어떤 품목에도 들어가지 않는다
  for (const amount of [18180, 10750, 1000, 14300, 23200, 17800, 26700, 18460, 13190]) assert.ok(!products.some(item => item.totalPrice === amount), `${amount} 혼입`);
  // 15,460 은 3 으로 나누어떨어지지 않는다 — 총금액은 그대로, 단가는 기존 반올림 동작
  const glue = products.find(item => item.origin.product === 'goodscode:1004');
  assert.deepEqual([glue.totalPrice, glue.quantity, glue.unitPrice], [15460, 3, 5153]);
  // 같은 상품의 서로 다른 옵션 줄은 서로 다른 품목(variant), 같은 코드+같은 옵션 줄은 occ 로 구분
  assert.equal(new Set(products.filter(item => item.origin.product === 'goodscode:1001').map(item => item.origin.variant)).size, 3);
  const twin = e(standardCart({ 1: { orders: [{ rows: [P.g2a, P.g2a] }] } }));
  assert.deepEqual(productsOf(twin).filter(item => item.origin.product === 'goodscode:1002').map(item => item.origin.occ), [1, 2]);
  assert.equal(twin.coverage.complete, true);
});

test('GMR-2 배송비: 묶음마다 그룹 1, footer 금액만 — 3,500·3,500·(무료 → 행 없음)·3,000·3,300 정확히 4행(본문 안내 이중 계산 없음), 합계 = 주문금액 122,350', () => {
  const result = e(standardCart());
  const ships = shippingOf(result);
  assert.deepEqual(shipAmounts(result), [['paid', 3500], ['paid', 3500], ['paid', 3000], ['paid', 3300]]);
  assert.equal(ships.length, 4, '배송비 행 중복');
  for (const [index, specs] of BASKETS.entries()) {
    const own = shipOfSpecs(result, specs);
    assert.equal(own.length, index === 2 ? 0 : 1, `묶음 ${index + 1} 배송비 행 수`);
    if (!own.length) continue;
    const g = own[0].shipping.group;
    assert.deepEqual({ ...g, members: undefined }, { v: 1, mall: 'G마켓', seller: sellerOf(specs), sellerEvidence: 'basket-members', members: undefined, memberEvidence: 'basket' });
    assert.deepEqual(g.members, specs.map(memberOf).sort());
    assert.equal(own[0].sellerKey, own[0].shipping.sellerKey);
    // 묶음 상품의 sellerKey = 그 묶음 배송비 행의 sellerKey (편집기 관련 상품 표시)
    const members = productsOf(result).filter(item => specs.some(spec => memberOf(spec) === `${item.origin.product}|${item.origin.variant || '-'}|-`));
    assert.ok(members.every(item => item.sellerKey === own[0].sellerKey));
    assert.equal(own[0].selected, true);
  }
  const free = result.shippingGroups.find(g => g.status === 'free');
  assert.ok(free, '무료 묶음 그룹 요약');
  const total = result.items.reduce((sum, item) => sum + item.totalPrice, 0);
  assert.equal(total, 122350, '상품 합계 + 배송비 = 묶음 주문금액 합');
  assert.equal(shippingOf(result).reduce((sum, item) => sum + item.totalPrice, 0), 13300);
  assert.equal(result.coverage.complete, true);
  // 새 배송비 행은 v1.1.2 배송비 행으로 오인되지 않는다(키 9개 형태 아님)
  const { loadUtils } = require('./helpers/dom');
  const U = loadUtils();
  assert.ok(ships.every(item => U.isLegacyShippingRow(item) === false && U.isShipping(item) === true));
});

// ---------------------------------------------------------------- 2. 배송비 미확인
test('GMR-3 배송비 미확인: footer 배송비 블록 없음·2개·본문 안내와 불일치·안내 2개·0원·다른 글자·금액 2개 → 그 묶음만 unknown(0원), 다른 묶음 그대로', () => {
  const cases = [
    ['footer 블록 없음', { fee: { kind: 'none' }, info: null }],
    ['footer 블록 2개', { extraDelivery: { kind: 'paid', amount: 3000 } }],
    ['본문 안내 금액 불일치', { info: 3000 }],
    ['본문 안내 2개', { extraInfo: 3000 }],
    ['ul.order--list 2개(독립 배송 그룹)', { extraList: [{ rows: [{ ...P.g5, code: '1099', name: '[합성] 지우개' }] }] }],
    ['0원 표시(무료 단정 금지)', { fee: { kind: 'paid', amount: 0 }, info: null }],
    ['배송비 블록에 조건 글자', { fee: { html: '<div class="c3 delivery"><span class="label">배송비</span><span class="format-price"><span class="box__format-amount"><strong class="text__value">3,300</strong><span class="text__unit">원</span></span></span><em>3만원 이상 무료</em></div>' } }],
    ['라벨이 배송비 아님', { fee: { html: '<div class="c3 delivery"><span class="label">결제금액</span><span class="format-price"><span class="box__format-amount"><strong class="text__value">3,300</strong><span class="text__unit">원</span></span></span></div>' } }],
    ['단위 없음', { fee: { html: '<div class="c3 delivery"><span class="label">배송비</span><span class="format-price"><span class="box__format-amount"><strong class="text__value">3,300</strong></span></span></div>' } }],
    ['무료와 금액 함께', { fee: { html: '<div class="c3 delivery"><span class="label">배송비</span><strong class="price free">무료</strong><span class="format-price"><span class="box__format-amount"><strong class="text__value">3,300</strong><span class="text__unit">원</span></span></span></div>' } }]
  ];
  for (const [label, patch] of cases) {
    const result = e(standardCart({ 4: patch }, { summary: null }));
    const extra = label.startsWith('ul.order--list') ? [P.g5, { ...P.g5, code: '1099', name: '[합성] 지우개' }] : [P.g5];
    const own = shipOfSpecs(result, extra);
    assert.equal(own.length, 1, `${label}: 배송비 행 수 ${JSON.stringify(shippingOf(result).map(s => s.shipping.group.seller))}`);
    assert.deepEqual([own[0].shipping.status, own[0].totalPrice], ['unknown', 0], `${label}: unknown 아님 ${own[0].shipping.evidence}`);
    assert.deepEqual(shipAmounts(result).slice(0, 3), [['paid', 3500], ['paid', 3500], ['paid', 3000]], `${label}: 다른 묶음 영향`);
    assert.equal(result.coverage.complete, true, `${label}: 배송비 미확인은 상품 판독 완전성과 별개`);
  }
  // 무료 묶음의 본문에 유료 금액 안내가 있으면 불일치 → unknown(무료 확정 금지)
  const freeMismatch = e(standardCart({ 2: { info: 2500 } }, { summary: null }));
  assert.deepEqual(shipOfSpecs(freeMismatch, [P.g3]).map(s => [s.shipping.status, s.totalPrice]), [['unknown', 0]]);
});

test('GMR-3b 주문 요약 배송비 대조: 모두 선택 + 묶음 배송비 모두 확인일 때 유료 합계 ≠ 요약 → G마켓 배송비 전부 unknown, 같으면·요약 없음·체크 해제 있으면 대조하지 않음', () => {
  const mismatch = e(standardCart({}, { summary: '12,300원' }));
  assert.ok(shippingOf(mismatch).length === 5 && shippingOf(mismatch).every(s => s.shipping.status === 'unknown' && s.totalPrice === 0), JSON.stringify(shipAmounts(mismatch)));
  assert.equal(mismatch.coverage.complete, true);
  assert.deepEqual(shipAmounts(e(standardCart({}, { summary: '13,300원' }))), [['paid', 3500], ['paid', 3500], ['paid', 3000], ['paid', 3300]]);
  assert.deepEqual(shipAmounts(e(standardCart({}, { summary: null }))), [['paid', 3500], ['paid', 3500], ['paid', 3000], ['paid', 3300]]);
  const unchecked = e(standardCart({ 0: { orders: [{ rows: [P.g1r, P.g1b, P.g1g], checked: false }] } }, { summary: '9,800원' }));
  assert.deepEqual(shipAmounts(unchecked), [['paid', 3500], ['paid', 3500], ['paid', 3000], ['paid', 3300]], '체크 해제가 있으면 요약 대조 생략');
});

// ---------------------------------------------------------------- 3. buybox·선택·판매 종료
test('GMR-4 buybox: 무해한 buybox 는 무시(상품으로 읽지 않음, complete:true), 장바구니 제어가 든 buybox → 그 주문 항목 unread(complete:false)', () => {
  const harmless = e(standardCart({ 3: { orders: [{ rows: [P.g4], buybox: true }] } }));
  assert.equal(harmless.coverage.complete, true, JSON.stringify(harmless.coverage.unread));
  assert.equal(productsOf(harmless).length, 8);
  assert.ok(!productsOf(harmless).some(item => item.totalPrice === 500));
  assert.deepEqual(shipAmounts(harmless), [['paid', 3500], ['paid', 3500], ['paid', 3000], ['paid', 3300]]);
  const controls = e(standardCart({ 3: { orders: [{ rows: [P.g4], buybox: 'controls' }] } }));
  assert.equal(controls.coverage.complete, false);
  assert.ok(controls.coverage.unread.some(u => /buybox/.test(u.reason)), JSON.stringify(controls.coverage.unread));
  assert.ok(!productsOf(controls).some(item => item.origin.product === 'goodscode:1004'), '제어 buybox 주문의 줄을 품목으로 만듦');
  const withLink = e(standardCart({ 3: { orders: [{ rows: [P.g4], buybox: '<div class="section box__buybox"><a href="https://item.gmarket.co.kr/Item?goodscode=9999">[합성] 다른 상품</a></div>' }] } }));
  assert.equal(withLink.coverage.complete, false, '상품 코드 링크가 든 buybox');
});

test('GMR-5 체크 해제 항목 → 그 줄 품목 selected:false(삭제하지 않음), 묶음 전체 해제면 배송비 행도 selected:false, complete:true', () => {
  const result = e(standardCart({ 1: { orders: [{ rows: [P.g2a, P.g2b], checked: false }] } }));
  assert.equal(result.coverage.complete, true);
  const g2 = productsOf(result).filter(item => item.origin.product === 'goodscode:1002');
  assert.deepEqual(g2.map(item => item.selected), [false, false]);
  assert.equal(productsOf(result).filter(item => item.selected).length, 6);
  assert.equal(shipOfSpecs(result, [P.g2a, P.g2b])[0].selected, false);
  assert.deepEqual(result.coverage.products.filter(p => !p.selected).length, 2);
});

test('GMR-6 판매 종료 줄(case_soldout·item_soldout) → 품목 아님, coverage.excluded 기록, 나머지 줄 정상(complete:true)', () => {
  const result = e(standardCart({ 0: { orders: [{ rows: [P.g1r, P.g1b, P.g1g, { ...P.g1r, opts: [['색상', '검정']], soldout: true }] }] } }));
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage.unread));
  assert.equal(productsOf(result).length, 8);
  assert.deepEqual(result.coverage.excluded, [{ reason: 'soldout' }]);
  assert.ok(!productsOf(result).some(item => item.origin.variant === '색상: 검정'));
  assert.deepEqual(shipOfSpecs(result, [P.g1r, P.g1b, P.g1g]).map(s => s.totalPrice), [3500], '판매 종료 줄은 배송 그룹 구성에 넣지 않음');
});

// ---------------------------------------------------------------- 4. 판독 불가(fail-closed)
test('GMR-7 판독 불가 → complete:false: 알 수 없는 case_·수량 글자/0/빈 값/숨은 입력·가격 모호/없음·품명/코드 없음·경로 밖 줄·줄 밖 수량 입력란·숨은 줄·줄 안 체크박스', () => {
  const ambiguous = '<div class="section item_price"><span class="format-price"><span class="box__format-amount"><strong class="text__value">9,890</strong><span class="text__unit">원</span></span></span><span class="format-price"><span class="box__format-amount"><strong class="text__value">10,750</strong><span class="text__unit">원</span></span></span></div>';
  const outsidePrice = '<div class="section item_price"><span class="format-price"><span class="box__format-amount"><strong class="text__value">9,890</strong><span class="text__unit">원</span></span></span></div><div class="section item_benefit"><strong class="text__value">500</strong></div>';
  const rowCases = [
    ['알 수 없는 case_ 토큰', { cls: 'case_limited' }],
    ['수량 글자', { qtyValue: 'abc' }], ['수량 0', { qtyValue: '0' }], ['수량 빈 값', { qtyValue: '' }], ['수량 소수', { qtyValue: '1.5' }],
    ['가격 후보 2개', { priceHtml: ambiguous }], ['가격 없음', { priceHtml: '<div class="section item_price"></div>' }],
    ['가격 영역 밖 금액', { priceHtml: outsidePrice }], ['할인 전 가격만', { priceHtml: '<div class="section item_price"><span class="format-price" role="deletion"><span class="box__format-amount"><strong class="text__value">10,750</strong><span class="text__unit">원</span></span></span></div>' }],
    ['품명 없음', { noName: true }], ['상품 코드 링크 없음', { noLink: true }],
    ['숨은 줄', { hidden: true }], ['줄 안 체크박스', { extra: '<input type="checkbox" checked>' }],
    ['수량 입력란 2개', { extra: '<input class="item_qty_count" type="text" value="5">' }]
  ];
  for (const [label, patch] of rowCases) {
    const result = e(standardCart({ 4: { orders: [{ rows: [{ ...P.g5, ...patch }] }] } }));
    assert.equal(result.coverage.complete, false, `${label}: 완전 판독 허용`);
    assert.ok(result.coverage.unread.length > 0, `${label}: unread 없음`);
    assert.ok(!productsOf(result).some(item => item.origin.product === 'goodscode:1005'), `${label}: 판독 실패 줄이 품목이 됨`);
  }
  const structural = [
    ['줄 밖 수량 입력란', standardCart({}, { outside: '<div><input class="item_qty_count" value="1"></div>' })],
    ['경로 밖 줄', standardCart({}, { outside: `<div class="other">${row({ ...P.g5, code: '1098' })}</div>` })],
    ['범위 안 알 수 없는 영역의 상품 링크', standardCart({}, { scopeExtra: '<li class="unknown"><a href="https://item.gmarket.co.kr/Item?goodscode=1097">[합성] 숨은 상품</a></li>' })],
    ['장바구니 범위 2개', standardCart().replace('</body>', '<div><ol class="basket_list_group"></ol></div></body>')],
    ['묶음 본문 없음', page({ baskets: standardBaskets() }).replace('<div class="cart--basket_body">', '<div class="cart--basket_main">')],
    ['div.item 2개인 주문 항목', standardCart({ 4: { orders: [{ rows: [P.g5], orderExtra: '<div class="item"><div class="item_info"></div></div>' }] } })]
  ];
  for (const [label, html] of structural) {
    const result = e(html);
    assert.equal(result.coverage.complete, false, `${label}: 완전 판독 허용`);
    assert.ok(result.coverage.unread.length > 0, `${label}: unread 없음`);
  }
  // 장바구니 범위 밖의 추천 상품 링크(수량 입력란 없음)는 읽지 않고 막지도 않는다
  assert.equal(e(standardCart()).coverage.complete, true);
});

test('GMR-8 제품 extract() 는 동기·matches 유지, 실제 구조 표지가 없으면(이전 합성 구조·빈 페이지) 과거 판독으로 돌아가지 않고 items 0·complete:false (H-GM-P0-1)', () => {
  const { loadPage } = require('./helpers/dom');
  const window = loadPage(standardCart(), { url: GM_URL });
  const extractor = window.ShopExtractors.gmarket;
  assert.equal(extractor.matches('cart.gmarket.co.kr'), true);
  assert.equal(extractor.matches('www.gmarket.com'), true);
  assert.equal(extractor.matches('11st.co.kr'), false);
  const out = extractor.extract();
  assert.equal(typeof out?.then, 'undefined');
  assert.equal(out.mall, 'G마켓');
  // Codex 재현: 커밋된 이전 합성 fixture 를 제품 extract() 로 → 이전에는 complete:true·품목 5
  for (const [label, html] of [['gmarket-P21-options.html', readFixture('gmarket-P21-options.html')], ['gmarket-G02-mixed-sellers.html', readFixture('gmarket-G02-mixed-sellers.html')],
    ['빈 페이지', '<!doctype html><html><body><p>[합성] 빈 페이지</p></body></html>']]) {
    const result = extractProduct(html, { url: GM_URL });
    assert.equal(result.coverage.complete, false, `${label}: 완전 판독`);
    assert.deepEqual(result.items, [], `${label}: 품목이 나옴`);
    assert.ok(result.coverage.unread.length > 0, `${label}: unread 사유 없음`);
  }
});

test('GMR-8b 과거 휴리스틱 판독은 시험 전용 이름으로만 남고 제품 경로(content.js·팝업)에서 부르지 않는다', () => {
  const fs = require('fs');
  const path = require('path');
  const { loadPage } = require('./helpers/dom');
  const window = loadPage(readFixture('gmarket-P21-options.html'), { url: GM_URL });
  const extractor = window.ShopExtractors.gmarket;
  assert.equal(typeof extractor.extractLegacyForTests, 'function', '시험 전용 이전 판독 함수');
  assert.notEqual(extractor.extract, extractor.extractLegacyForTests);
  const content = fs.readFileSync(path.join(ROOT, 'content/content.js'), 'utf8');
  assert.match(content, /extractor.extract()/, 'content.js 는 extract() 만 부른다');
  for (const file of ['content/content.js', 'popup/popup.js', 'background.js', 'shared/coordinator.js', 'shared/utils.js', 'editor/editor.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /extractLegacyForTests|uniqueRoots|extractRoot/, `${file} 가 이전 판독을 참조`);
  }
  const src = fs.readFileSync(path.join(ROOT, 'content/extractors/gmarket.js'), 'utf8');
  const body = src.slice(src.indexOf('    extract() {'), src.indexOf('    extractLegacyForTests'));
  assert.ok(body.length > 0 && !/uniqueRoots|extractRoot/.test(body), '제품 extract() 본문이 이전 판독을 부름');
});

// ---------------------------------------------------------------- 5. 실제 팝업 → 조정자 → 편집기·Excel
const MALL = 'G마켓';
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0, 8000);
const itemOf = (storage, id) => clone((storage.data.draft?.items || []).find(item => item.id === id));
const openS1 = storage => Object.entries(storage.data.draft?.openIdentityReviews || {}).map(([id, pointer]) => ({ id, pointer, detail: storage.data[`draftIdentityReview:${id}:${pointer?.gen}`] }));
const s1Groups = storage => openS1(storage).flatMap(entry => (entry.detail.groups || [entry.detail]).map(group => ({ reviewId: entry.id, ...group })));
const openConflictIds = storage => Object.keys(storage.data.draft?.openConflicts || {});
const conflictRecords = storage => storage.keys('draftConflict:').map(key => storage.data[key]);
const shipsOf = storage => (storage.data.draft.items || []).filter(item => item.source === MALL && item.shipping);
const productsIn = storage => (storage.data.draft.items || []).filter(item => item.source === MALL && !item.shipping);
const shipOfSeller = (storage, seller) => shipsOf(storage).filter(item => item.shipping?.group?.seller === seller);
const snapshot = storage => (storage.data.draft.items || []).map(({ provenance, ...item }) => item).sort((a, b) => a.id.localeCompare(b.id));
// 관측 시각: 실제 사용처럼 회차 사이 간격을 2초로 둔다(조정자 동률 판정 tieMs 1초 — 같은 순간의 두 관측은 순서 판정 불가로 보류). REAL11 시험과 같은 방식.
const T0 = Date.now() - 5 * 60000;
let kSeq = 1;
// 실제 팝업 화면(popup.html + popup.js)에서 가져오기 버튼을 눌러 저장까지 — 쇼핑몰 정책·요청 생성·조정자 경로 그대로
async function popupImport(storage, html) {
  const ex = e(html);
  ex.extractedAt = new Date(T0 + (kSeq++) * 2000).toISOString();
  const popup = await openPopup(storage, { ok: true, ...ex }, { url: GM_URL });
  const text = await popup.importCart(8000);
  popup.close();
  await settle(storage);
  return { text, ex };
}
async function client(storage) { const popup = await openPopup(storage, { ok: true, mall: MALL, items: [] }, { url: GM_URL }); return popup.window.DraftStore; }
async function submit(storage, DS, op) { const result = await DS.submit(op); await settle(storage); return clone(result); }
async function edit(storage, DS, id, fields) {
  const { provenance, ...item } = itemOf(storage, id);
  const result = await submit(storage, DS, { type: 'patch', source: 'editor', changes: [{ id, baseRev: storage.data.draft.revs[id], item: { ...item, ...fields } }] });
  assert.equal(result.status, 'applied', `전제: 편집 저장 ${JSON.stringify(result)}`);
}
const resolveS2 = (storage, DS, record, choices) => submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices, seenGen: record.gen });
async function fresh() {
  const storage = createStorage({ draft: { items: [], updatedAt: '2026-12-06T00:00:00.000Z' } });
  const { text } = await popupImport(storage, standardCart());
  assert.match(text, /12개 품목을 저장했습니다/, `첫 가져오기 문구: ${text}`);
  return { storage, DS: await client(storage) };
}
async function excel(storage) {
  const editor = await openEditor(storage);
  const grandTotal = editor.$('grandTotal').textContent;
  const banner = editor.window.document.body.textContent.includes('G마켓 값 재확인');
  editor.click(editor.$('exportBtn'));
  await waitFor(() => editor.$('exportDialog').open || editor.calls.files.length > 0, 3000);
  const dialog = editor.$('exportDialog').open ? editor.$('exportBody').textContent : '';
  if (editor.$('exportDialog').open) editor.click(editor.$('exportAnyway'));
  await waitFor(() => editor.calls.files.length > 0, 3000);
  const files = editor.calls.files.slice();
  editor.close();
  return { files, grandTotal, dialog, banner };
}

test('GMR-E1 실제 팝업 가져오기: 상품 8 + 배송비 4 저장, 같은 장바구니 재가져오기 3회 — 중복·S1·S2 없음, 값·id 그대로; Excel 행·합계 = 편집기 합계(반올림 1원 경고)', async () => {
  const { storage } = await fresh();
  assert.equal(productsIn(storage).length, 8);
  assert.deepEqual(shipsOf(storage).map(item => item.totalPrice).sort((a, b) => a - b), [3000, 3300, 3500, 3500]);
  assert.equal(storage.data.draft.items.reduce((sum, item) => sum + item.totalPrice, 0), 122350);
  const before = snapshot(storage);
  for (const tag of ['again1', 'again2', 'again3']) {
    const { text } = await popupImport(storage, standardCart());
    assert.doesNotMatch(text, /저장되지 않음|적용하지 않았습니다|확인 필요/, `${tag}: ${text}`);
    assert.deepEqual(s1Groups(storage), [], `${tag}: S1`);
    assert.deepEqual(openConflictIds(storage), [], `${tag}: S2`);
    assert.equal(productsIn(storage).length, 8, `${tag}: 상품 중복`);
    assert.equal(shipsOf(storage).length, 4, `${tag}: 배송비 중복`);
    const now = snapshot(storage);
    assert.deepEqual(now.map(item => [item.id, item.name, item.optionText || '', item.quantity, item.totalPrice, item.selected]),
      before.map(item => [item.id, item.name, item.optionText || '', item.quantity, item.totalPrice, item.selected]), `${tag}: 값 변경`);
  }
  const { files, grandTotal, dialog, banner } = await excel(storage);
  assert.equal(files.length, 1, 'Excel 생성 안 됨');
  assert.equal(grandTotal, '122,350원', '편집기 합계');
  assert.match(dialog, /2행으로 나눠/, 'G마켓 나누어떨어지지 않는 품목 안내(15,460 ÷ 3)');
  assert.doesNotMatch(dialog, /반올림 단가가 기록됩니다/, 'G마켓 분할 대상인데 반올림 기록 안내');
  assert.equal(banner, false, 'v1.2.4: 정상 가져온 G마켓 행(기준선·옵션 원본 일치, 충돌 없음)에는 G마켓 값 재확인 표시·상단 안내 없음');
  const rows = files[0].rows.slice(1);
  assert.equal(rows.length, 13, 'Excel 행: 상품 8(15,460 ÷ 3 품목은 2행) + 유료 배송비 4');
  const excelTotal = rows.reduce((sum, r) => sum + r[3] * r[4], 0);
  assert.equal(excelTotal, 122350, 'Excel 합계 = 편집기 합계(정확)');
  assert.deepEqual(rows.filter(r => r[0] === '[합성] 물풀'), [['[합성] 물풀', 'EA', '', 2, 5153], ['[합성] 물풀', 'EA', '', 1, 5154]], 'C-1 분할 행');
  assert.deepEqual(rows.filter(r => r[0] === '[합성] 색연필 세트').map(r => [r[1], r[3], r[4]]), [['색상: 빨강', 1, 3500], ['색상: 파랑', 1, 5000], ['색상: 초록', 1, 5800]], 'Excel 규격 열 = 옵션');
  assert.deepEqual(rows.filter(r => r[0] === '배송비').map(r => r[4]).sort((a, b) => a - b), [3000, 3300, 3500, 3500]);
});

test('GMR-E2 사용자 수정 보존: 상품 품명·총금액 수정은 재가져오기에서 유지(S1·S2 없음), 유료 배송비 수정은 첫 재가져오기 기준 없는 S2 1회 → [현재 목록 값] 뒤 S1·S2 없음·값 유지', async () => {
  const { storage, DS } = await fresh();
  const target = productsIn(storage).find(item => item.origin.product === 'goodscode:1001' && item.origin.variant === '색상: 파랑');
  await edit(storage, DS, target.id, { name: '[합성] 색연필 세트(수정)', totalPrice: 4800 });
  const [ship] = shipOfSeller(storage, sellerOf([P.g4]));
  assert.equal(ship.totalPrice, 3000, '전제');
  await edit(storage, DS, ship.id, { totalPrice: 2500, shipping: { ...ship.shipping, status: 'paid', confirmedByUser: true } });
  await popupImport(storage, standardCart());
  assert.deepEqual(s1Groups(storage), [], 'S1');
  const records = conflictRecords(storage);
  assert.equal(records.length, 1, `S2 기록 수 ${JSON.stringify(records.map(r => r.items.map(i => [i.itemId, Object.keys(i.fields)])))}`);
  assert.equal(records[0].items.length, 1);
  assert.equal(records[0].items[0].itemId, ship.id, '상품 수정은 S2 대상이 아님(사용자만 바꿈)');
  assert.deepEqual(records[0].items[0].fields.totalPrice, { base: null, current: 2500, incoming: 3000 });
  assert.deepEqual([itemOf(storage, target.id).name, itemOf(storage, target.id).totalPrice], ['[합성] 색연필 세트(수정)', 4800], '상품 사용자 값 덮어씀');
  assert.equal(itemOf(storage, ship.id).totalPrice, 2500, '고르기 전 배송비 덮어씀');
  assert.equal((await resolveS2(storage, DS, records[0], { [ship.id]: { totalPrice: 'current' } })).status, 'applied');
  for (const tag of ['repeat1', 'repeat2']) {
    await popupImport(storage, standardCart());
    assert.deepEqual(s1Groups(storage), [], `${tag}: S1`);
    assert.deepEqual(openConflictIds(storage), [], `${tag}: S2`);
    assert.deepEqual([itemOf(storage, target.id).name, itemOf(storage, target.id).totalPrice], ['[합성] 색연필 세트(수정)', 4800], `${tag}: 상품 값`);
    const after = itemOf(storage, ship.id);
    assert.deepEqual([after.totalPrice, after.shipping.status, after.shipping.confirmedByUser], [2500, 'paid', true], `${tag}: 배송비 값`);
    assert.equal(productsIn(storage).length, 8);
    assert.equal(shipsOf(storage).length, 4, `${tag}: 배송비 중복`);
  }
  // 사용자 확인 값이 장바구니와 같으면 첫 재가져오기부터 S1·S2 없음(같은 묶음 표지·구성 → 자동 승계)
  const ctx = await fresh();
  const [shipB] = shipOfSeller(ctx.storage, sellerOf([P.g5]));
  await edit(ctx.storage, ctx.DS, shipB.id, { shipping: { ...shipB.shipping, status: 'paid', confirmedByUser: true } });
  await popupImport(ctx.storage, standardCart());
  assert.deepEqual([s1Groups(ctx.storage), openConflictIds(ctx.storage)], [[], []]);
  assert.equal(itemOf(ctx.storage, shipB.id).shipping.confirmedByUser, true);
  assert.equal(shipsOf(ctx.storage).length, 4);
});

test('GMR-E3 체크 해제 재가져오기 → 그 품목 Excel 제외(삭제 없음), 다시 체크하면 복원; 판독 불완전 장바구니는 아무것도 적용하지 않음', async () => {
  const { storage } = await fresh();
  const target = productsIn(storage).find(item => item.origin.product === 'goodscode:1003');
  await popupImport(storage, standardCart({ 2: { orders: [{ rows: [P.g3], checked: false }] } }));
  assert.equal(itemOf(storage, target.id).excluded?.reason, 'unchecked');
  assert.deepEqual(s1Groups(storage), []);
  await popupImport(storage, standardCart());
  assert.equal(itemOf(storage, target.id).excluded, undefined, '복원 실패');
  const before = snapshot(storage);
  const { text } = await popupImport(storage, standardCart({ 4: { orders: [{ rows: [{ ...P.g5, qtyValue: 'abc' }] }] } }));
  assert.match(text, /일부를 읽지 못해 적용하지 않았습니다/, text);
  assert.deepEqual(snapshot(storage), before, '불완전 판독인데 목록 변경');
});

// ---------------------------------------------------------------- 6. P0-3(Codex P0-2 지적·사용자 결정 반영)
const PRICE = (inner, attrs = '') => `<div class="section item_price"${attrs}>${inner}</div>`;
const FMT = (value, { unit = true, style = '', aria = '' } = {}) => `<span class="format-price"><span class="box__format-amount"${style ? ` style="${style}"` : ''}${aria ? ` aria-hidden="${aria}"` : ''}><strong class="text__value">${value}</strong>${unit ? '<span class="text__unit">원</span>' : ''}</span></span>`;
const SALE = (value, { unit = true, style = '' } = {}) => `<span class="box__sale-amount" role="insertion"${style ? ` style="${style}"` : ''}><strong class="text__value">${value}</strong>${unit ? '<span class="text__unit">원</span>' : ''}</span>`;
test('GMR-7b 상품 가격·수량·체크박스 표시 검증(M-GM-P0-1): 단위 누락·숨김 후보·구조 불명확·숨은/비활성 수량칸·숨은 체크박스 → 그 줄 unread(complete:false)', () => {
  const rowCases = [
    ['정가 단위(원) 누락', { priceHtml: PRICE(FMT('9,890', { unit: false })) }],
    ['할인가 단위(원) 누락', { priceHtml: PRICE(`<span class="format-price" role="deletion"><span class="box__format-amount"><strong class="text__value">10,750</strong><span class="text__unit">원</span></span></span>${SALE('9,890', { unit: false })}`) }],
    ['유일 가격 후보가 숨김(display:none)', { priceHtml: PRICE(FMT('9,890', { style: 'display:none' })) }],
    ['유일 가격 후보가 aria-hidden', { priceHtml: PRICE(FMT('9,890', { aria: 'true' })) }],
    ['가격 영역 자체가 숨김(hidden)', { priceHtml: PRICE(FMT('9,890'), ' hidden') }],
    ['숨김 할인가 + 별도 표시 정가', { priceHtml: PRICE(`${SALE('8,000', { style: 'display:none' })}${FMT('9,890')}`) }],
    ['숨김 정가 + 별도 표시 할인가', { priceHtml: PRICE(`${FMT('10,750', { style: 'display:none' })}${SALE('9,890')}`) }],
    ['가격이 금액 상자 밖(구조 불명확)', { priceHtml: PRICE('<strong class="text__value">9,890</strong><span class="text__unit">원</span>') }],
    ['할인가 상자에 role 없음(구조 불명확)', { priceHtml: PRICE('<span class="box__sale-amount"><strong class="text__value">9,890</strong><span class="text__unit">원</span></span>') }],
    ['단위가 원이 아님', { priceHtml: PRICE(FMT('9,890').replace('>원<', '>점<')) }]
  ];
  for (const [label, patch] of rowCases) {
    const result = e(standardCart({ 4: { orders: [{ rows: [{ ...P.g5, ...patch }] }] } }));
    assert.equal(result.coverage.complete, false, `${label}: 완전 판독 허용`);
    assert.ok(!productsOf(result).some(item => item.origin.product === 'goodscode:1005'), `${label}: 판독 실패 줄이 품목이 됨`);
  }
  const html = standardCart();
  const controlCases = [
    ['숨은 수량칸(display:none)', html.replace('value="5">', 'value="5" style="display:none">')],
    ['비활성 수량칸(disabled)', html.replace('value="5">', 'value="5" disabled>')],
    ['수량칸 hidden 속성', html.replace('value="5">', 'value="5" hidden>')],
    ['숨은 체크박스(display:none)', html.replace(/(<input type="checkbox" class="input__checkbox")( checked>)(?![\s\S]*<input type="checkbox" class="input__checkbox")/, '$1 style="display:none"$2')],
    ['체크박스 aria-hidden', html.replace(/(<input type="checkbox" class="input__checkbox")( checked>)(?![\s\S]*<input type="checkbox" class="input__checkbox")/, '$1 aria-hidden="true"$2')]
  ];
  for (const [label, changed] of controlCases) {
    assert.notEqual(changed, html, `${label}: 변형 실패`);
    const result = e(changed);
    assert.equal(result.coverage.complete, false, `${label}: 완전 판독 허용`);
    assert.ok(!productsOf(result).some(item => item.origin.product === 'goodscode:1005'), `${label}: 판독 실패 줄이 품목이 됨`);
  }
  // 대조: 정상 할인가·정가 구조는 그대로 판독
  assert.equal(e(standardCart()).coverage.complete, true);
});

// ---- P0-4(Codex P0-3 재검증 M-GM-P03-1·L-GM-P03-1): 가격 전용 엄격 표시 판정·단위 바로 다음 형제 --------------------
//  가격 strong·'원' 단위·그 조상(div.section.item_price 까지)에만 opacity 0·content-visibility:hidden·명확한 0×0 clipping 을 추가로 거부한다.
//  체크박스·수량칸에는 적용하지 않는다(커스텀 체크박스 opacity 0 허용). 실제 Chrome geometry(getClientRects) 판정은 미적용 — jsdom 은 레이아웃이 없다.
const AMT = (inner, { box = '', sec = '' } = {}) => PRICE(`<span class="format-price"><span class="box__format-amount"${box ? ` style="${box}"` : ''}>${inner}</span></span>`, sec ? ` style="${sec}"` : '');
const WON = (style = '') => `<span class="text__unit"${style ? ` style="${style}"` : ''}>원</span>`;
const VAL = (style = '') => `<strong class="text__value"${style ? ` style="${style}"` : ''}>9,890</strong>`;
const okRow = (result, label) => {
  assert.equal(result.coverage.complete, true, `${label}: 정상 표시인데 판독 불가`);
  const item = productsOf(result).find(it => it.origin.product === 'goodscode:1005');
  assert.ok(item, `${label}: 품목 없음`);
  return item;
};
const badRow = (result, label) => {
  assert.equal(result.coverage.complete, false, `${label}: 완전 판독 허용`);
  assert.ok(!productsOf(result).some(item => item.origin.product === 'goodscode:1005'), `${label}: 판독 실패 줄이 품목이 됨`);
};
const g5 = patch => e(standardCart({ 4: { orders: [{ rows: [{ ...P.g5, ...patch }] }] } }));
test('GMR-7c 가격 전용 엄격 표시 판정(M-GM-P03-1): 후보·단위·조상 opacity 0, content-visibility:hidden, 0×0+overflow 숨김, clip-path 0 크기 → unread; 정상·반투명 가격과 opacity 0 커스텀 체크박스·수량칸은 통과', () => {
  const hidden = [
    ['후보 strong opacity:0', AMT(VAL('opacity:0') + WON())],
    ['후보 strong opacity:0.0', AMT(VAL('opacity:0.0') + WON())],
    ['단위 opacity:0', AMT(VAL() + WON('opacity:0'))],
    ['금액 상자(조상) opacity:0', AMT(VAL() + WON(), { box: 'opacity:0' })],
    ['가격 영역(조상) opacity:0', AMT(VAL() + WON(), { sec: 'opacity:0' })],
    ['할인가 상자 opacity:0', PRICE(`<span class="format-price" role="deletion"><span class="box__format-amount"><strong class="text__value">10,750</strong><span class="text__unit">원</span></span></span><span class="box__sale-amount" role="insertion" style="opacity:0"><strong class="text__value">9,890</strong><span class="text__unit">원</span></span>`)],
    ['후보 content-visibility:hidden', AMT(VAL('content-visibility:hidden') + WON())],
    ['조상 content-visibility:hidden', AMT(VAL() + WON(), { box: 'content-visibility:hidden' })],
    ['금액 상자 width:0;height:0;overflow:hidden', AMT(VAL() + WON(), { box: 'width:0;height:0;overflow:hidden' })],
    ['후보 width:0;height:0;overflow:clip', AMT(VAL('width:0;height:0;overflow:clip') + WON())],
    ['가격 영역 clip-path:inset(50%)', AMT(VAL() + WON(), { sec: 'clip-path:inset(50%)' })]
  ];
  for (const [label, priceHtml] of hidden) badRow(g5({ priceHtml }), label);
  // 과잉 거부 금지: 정상 구조, 반투명(opacity 0.5), 0 크기이지만 overflow 숨김 없음, overflow 숨김이지만 크기 있음
  okRow(g5({}), '정상 할인가');
  assert.equal(okRow(g5({ priceHtml: AMT(VAL() + WON()) }), '정상 정가').totalPrice, 9890);
  assert.equal(okRow(g5({ priceHtml: AMT(VAL('opacity:0.5') + WON()) }), '반투명 가격').totalPrice, 9890);
  okRow(g5({ priceHtml: AMT(VAL() + WON(), { box: 'width:0;height:0' }) }), '0 크기·overflow visible');
  okRow(g5({ priceHtml: AMT(VAL() + WON(), { box: 'overflow:hidden' }) }), 'overflow 숨김·크기 있음');
  // 체크박스·수량칸에는 opacity·geometry 판정을 적용하지 않는다(커스텀 체크박스)
  const html = standardCart();
  const lastBox = /(<input type="checkbox" class="input__checkbox")( checked>)(?![\s\S]*<input type="checkbox" class="input__checkbox")/;
  for (const [label, changed] of [
    ['체크박스 opacity:0(커스텀 체크박스)', html.replace(lastBox, '$1 style="opacity:0;position:absolute;width:0;height:0;overflow:hidden"$2')],
    ['수량칸 opacity:0', html.replace('value="5">', 'value="5" style="opacity:0">')]
  ]) {
    assert.notEqual(changed, html, `${label}: 변형 실패`);
    const item = okRow(e(changed), label);
    assert.equal(item.selected, true);
    assert.equal(item.quantity, 5);
  }
});

test('GMR-7d 단위 결속(L-GM-P03-1): 원 단위는 가격 strong 의 바로 다음 요소 형제 span.text__unit 이어야 한다 — 앞에 있음·사이에 다른 요소·하위 wrapper 안 → unread, 실제 진단 구조는 통과', () => {
  const cases = [
    ['단위가 앞에 있음(정가)', AMT(WON() + VAL())],
    ['사이에 다른 요소(정가)', AMT(VAL() + '<span class="text__sep"></span>' + WON())],
    ['단위가 하위 wrapper 안(정가)', AMT(VAL() + `<span class="box__unit">${WON()}</span>`)],
    ['단위가 앞에 있음(할인가)', PRICE(`<span class="box__sale-amount" role="insertion">${WON()}${VAL()}</span>`)],
    ['사이에 다른 요소(할인가)', PRICE(`<span class="box__sale-amount" role="insertion">${VAL()}<em></em>${WON()}</span>`)],
    ['단위가 하위 wrapper 안(할인가)', PRICE(`<span class="box__sale-amount" role="insertion">${VAL()}<span>${WON()}</span></span>`)]
  ];
  for (const [label, priceHtml] of cases) badRow(g5({ priceHtml }), label);
  // 실제 진단 구조(strong.text__value 바로 뒤 span.text__unit): 정가·할인가 모두 통과
  assert.equal(okRow(g5({ priceHtml: AMT(VAL() + WON()) }), '진단 정가 구조').totalPrice, 9890);
  assert.equal(okRow(g5({ priceHtml: PRICE(`<span class="box__sale-amount" role="insertion">${VAL()}${WON()}</span>`) }), '진단 할인가 구조').totalPrice, 9890);
  assert.equal(okRow(g5({ priceHtml: AMT(`${VAL()}\n  ${WON()}`) }), '사이에 공백 글자만').totalPrice, 9890);
});

// ---- P0-5(Codex P0-4 재검증 M-GM-P04-1, 사용자 고정 허용 범위): 가격 전용 판정에 clip-path·filter·transform·scale 추가 ----
//  clip-path·filter 는 none(빈 값) 이외 거부, transform 은 matrix/matrix3d 행렬식 0·scale 인자 0·해석 불가 함수 거부(translate 허용),
//  scale 속성은 0 포함·해석 불가 거부. 실제 Chrome 은 transform 을 matrix()/matrix3d() 로 계산하므로 그 문자열을 직접 넣어 같은 경로를 고정한다
//  (jsdom 은 원문 함수 목록을 그대로 돌려준다).
test('GMR-7e 가격 전용 clip-path·filter·transform·scale 판정(M-GM-P04-1): 완전 비표시와 해석 불가 값은 unread, translate·확대·단위 행렬은 통과, 체크박스·수량칸에는 미적용', () => {
  const styles = [
    'clip-path:inset(50% 50%)', 'clip-path:inset(50% 0 50% 0)', 'clip-path:polygon(0 0,0 0,0 0)', 'clip-path:inset(50%)',
    'filter:opacity(0)', 'filter:blur(0px)',
    'transform:scale(0)', 'transform:translateX(5px) scale(0)', 'transform:scale(1,0)', 'transform:scaleY(0)', 'transform:scale3d(1,0,1)', 'transform:scale(0%)',
    'transform:matrix(0,0,0,0,0,0)', 'transform:matrix(0, 0, 0, 0, 0, 0)', 'transform:matrix(1, 0, 0, 0, 0, 0)', 'transform:matrix(1, 2, 2, 4, 0, 0)',
    'transform:matrix3d(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)', 'transform:matrix(1, 0, 0, abc, 0, 0)',
    'transform:rotate(45deg)', 'transform:skewX(10deg)', 'transform:scale(abc)', 'transform:translateX(5px) rotate(1deg)',
    'scale:0', 'scale:1 0'
  ];
  for (const style of styles) {
    for (const [where, priceHtml] of [
      ['후보', AMT(VAL(style) + WON())],
      ['단위', AMT(VAL() + WON(style))],
      ['금액 상자', AMT(VAL() + WON(), { box: style })],
      ['가격 영역', AMT(VAL() + WON(), { sec: style })],
      ['할인가 상자', PRICE(`<span class="box__sale-amount" role="insertion" style="${style}">${VAL()}${WON()}</span>`)]
    ]) badRow(g5({ priceHtml }), `${where} ${style}`);
  }
  // 통과: 정상 정가·할인가, 이동·확대·단위 행렬(Chrome 계산 형식 포함), none
  okRow(g5({}), '정상 할인가');
  for (const style of [
    'transform:translate(2px,3px)', 'transform:translateY(-1px)', 'transform:scale(1.1)', 'transform:matrix(1,0,0,1,5,5)',
    'transform:matrix(1, 0, 0, 1, 5, 5)', 'transform:matrix(1.1, 0, 0, 1.1, 0, 0)', 'transform:matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)',
    'transform:none', 'filter:none', 'clip-path:none', 'scale:1.1', 'scale:none'
  ]) {
    assert.equal(okRow(g5({ priceHtml: AMT(VAL(style) + WON(), { box: style }) }), style).totalPrice, 9890);
    assert.equal(okRow(g5({ priceHtml: PRICE(`<span class="box__sale-amount" role="insertion" style="${style}">${VAL()}${WON()}</span>`) }), `할인가 ${style}`).totalPrice, 9890);
  }
  // 체크박스·수량칸에는 가격 전용 판정을 적용하지 않는다
  const html = standardCart();
  const lastBox = /(<input type="checkbox" class="input__checkbox")( checked>)(?![\s\S]*<input type="checkbox" class="input__checkbox")/;
  const heavy = 'filter:opacity(0);clip-path:inset(50%);transform:scale(0);scale:0';
  for (const [label, changed] of [
    ['체크박스 filter·clip-path·transform·scale', html.replace(lastBox, `$1 style="${heavy}"$2`)],
    ['수량칸 filter·clip-path·transform·scale', html.replace('value="5">', `value="5" style="${heavy}">`)]
  ]) {
    assert.notEqual(changed, html, `${label}: 변형 실패`);
    const item = okRow(e(changed), label);
    assert.equal(item.selected, true);
    assert.equal(item.quantity, 5);
  }
});

// ---- P0-5 보완(Codex P0-5 재검증 M-GM-P05-1·Low): matrix3d 전체 행렬식·유한성, 원문 translate/scale 인자 문법·개수 ----
//  원문 함수(jsdom)와 Chrome 계산형 matrix/matrix3d 가 같은 의미면 같은 판정을 내리는지 고정한다.
test('GMR-7f transform 동치·유한성(M-GM-P05-1): singular matrix3d·비유한 행렬식·scale z 0·잘못된 translate/scale 인자 → unread, 정상 이동·확대·단위 행렬은 통과', () => {
  const bad = [
    'transform:scale3d(1,1,0)', 'transform:matrix3d(1,0,0,0,0,1,0,0,0,0,0,0,0,0,0,1)',
    'transform:matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0)', 'transform:scaleZ(0)',
    'transform:matrix(1e308,1e308,1e308,1e308,0,0)', 'transform:matrix(1e309,0,0,1,0,0)',
    'transform:translateX(bad)', 'transform:translate(1px,2px,3px)', 'transform:translate()', 'transform:translateX(1px,2px)',
    'transform:translate3d(1px,2px)', 'transform:translateX(5)', 'transform:scale(1,1,1)', 'transform:scaleX(1,2)', 'transform:scale3d(1,1)'
  ];
  for (const style of bad) {
    badRow(g5({ priceHtml: AMT(VAL() + WON(), { box: style }) }), `금액 상자 ${style}`);
    badRow(g5({ priceHtml: AMT(VAL(style) + WON()) }), `후보 ${style}`);
  }
  const good = [
    'transform:translate(2px,3px)', 'transform:translateY(-1px)', 'transform:scale(1.1)', 'transform:matrix(1, 0, 0, 1, 5, 5)',
    'transform:matrix(1e-7,0,0,1e-7,0,0)', 'transform:matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)', 'scale:1.1',
    'transform:translate(0)', 'transform:translate3d(1px, 2%, 0)', 'transform:translateX(1.5em) scale(1.1, 0.9)', 'transform:scale3d(1,1,2)', 'transform:scaleZ(2)',
    'transform:matrix3d(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 5, 5, 0, 1)'
  ];
  for (const style of good) assert.equal(okRow(g5({ priceHtml: AMT(VAL(style) + WON(), { box: style }) }), style).totalPrice, 9890);
});

// ---- P0-5 마지막 보완(Codex M-GM-P05S-1): matrix/matrix3d 행렬식을 십진 문자열 → BigInt 정확 연산(Bareiss)으로 판정 ----
//  부동소수점 잔차로 특이 행렬이 통과하지 않게 한다. 지수 절댓값 상한 308(초과·형식 불일치 → 해석 불가 거부).
test('GMR-7g 행렬식 정확 연산(M-GM-P05S-1): 선형종속 matrix3d·-0 특이·지수 상한 초과·형식 불일치 → unread, 피벗 교환 필요 비특이·극소 배율·음수 행렬식은 통과', () => {
  const bad = [
    'transform:matrix3d(1,1,-3,2, 1,3,1,-2, 2,3,2,3, 2,4,-2,0)', // 4행 = 1행 + 2행(Codex 재현)
    'transform:matrix3d(0.1,0.2,0.3,0, 0.4,0.5,0.6,0, 0.5,0.7,0.9,0, 0,0,0,1)', // 3행 = 1행 + 2행(소수 — 부동소수점 잔차 유발)
    'transform:matrix(0.1, 0.2, 0.3, 0.6, 0, 0)', // 0.1×0.6 − 0.2×0.3 = 0(부동소수점으로는 비영)
    'transform:matrix(-0, 0, 0, 1, 0, 0)', 'transform:matrix(1, -0, 2, -0, 0, 0)',
    'transform:matrix(1e309, 0, 0, 1, 0, 0)', 'transform:matrix(1e-309, 0, 0, 1, 0, 0)',
    'transform:matrix(1, 0, 0, 1, 0, 1e400)', 'transform:matrix(1, 0, 0, 1, 0x10, 0)', 'transform:matrix(1., 0, 0, 1, 0, 0) x',
    'transform:matrix(+-1, 0, 0, 1, 0, 0)', 'transform:matrix(1e, 0, 0, 1, 0, 0)', 'transform:matrix(., 0, 0, 1, 0, 0)'
  ];
  for (const style of bad) badRow(g5({ priceHtml: AMT(VAL() + WON(), { box: style }) }), style);
  const good = [
    'transform:matrix3d(0,1,0,0, 1,0,0,0, 0,0,0,1, 0,0,1,0)', // 피벗 0 → 행 교환 필요, det 1
    'transform:matrix3d(0,0,0,2, 0,0,3,0, 0,5,0,0, 7,0,0,0)', // 반대각, det 210
    'transform:matrix(0, 1, 1, 0, 0, 0)', // 음수 행렬식(-1)
    'transform:matrix(1e-7,0,0,1e-7,0,0)', 'transform:matrix3d(1e-7,0,0,0, 0,1e-7,0,0, 0,0,1,0, 0,0,0,1)',
    'transform:matrix(-1, -0, 0, -1, 0, 0)', 'transform:matrix(1.0E2, 0, 0, .5, -3.25, +4)',
    'transform:matrix(1e308, 0, 0, 1e-308, 0, 0)', 'transform:matrix(0.1, 0.2, 0.3, 0.7, 0, 0)'
  ];
  for (const style of good) assert.equal(okRow(g5({ priceHtml: AMT(VAL(style) + WON(), { box: style }) }), style).totalPrice, 9890);
});

// ---- G1 실제 Chrome 진단(gm-diag-3.2·4.1) 반영: 항목 썸네일 보조 링크, footer 라벨 '묶음배송비 적용 중', 무료 문구 '무료배송' ----
const AMOUNT_HTML = '<span class="box__format-amount"><strong class="text__value">3,500</strong><span class="text__unit">원</span></span>';
test('GMR-10 실제 구조(G1): div.item 직속 [item_check, item_img(썸네일 a[같은 goodscode] > img), item_info] → 상품 8·유료 배송비 4행 13,300·무료 묶음 행 없음·전체 122,350·complete:true', () => {
  const result = e(standardCart());
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage.unread));
  assert.deepEqual(result.coverage.unread, []);
  assert.deepEqual(productsOf(result).map(item => item.totalPrice), [3500, 5000, 5800, 11600, 11600, 46200, 15460, 9890]);
  assert.deepEqual(shipAmounts(result), [['paid', 3500], ['paid', 3500], ['paid', 3000], ['paid', 3300]]);
  assert.equal(shipOfSpecs(result, [P.g3]).length, 0, '무료 묶음 배송비 행');
  assert.equal(result.items.reduce((sum, item) => sum + item.totalPrice, 0), 122350);
  assert.ok(!result.items.some(item => /link__thumb/.test(item.url || '')) && productsOf(result).length === 8, '보조 링크가 품목이 됨');
});

test('GMR-10b 썸네일 보조 링크 예외는 좁게: goodscode 다름·제어/금액/상품 요소·링크 2개·직속 아님·item_img 2개·img 아닌 내용 → unread(complete:false)', () => {
  const T = code => `<a class="link__thumb" href="https://item.gmarket.co.kr/Item?goodscode=${code}"><img src="data:," alt=""></a>`;
  const cases = [
    ['썸네일 goodscode 다름', { img: T('9999') }],
    ['item_img 안 수량칸', { img: T('1005') + '<input class="item_qty_count" type="text" value="5">' }],
    ['item_img 안 체크박스', { img: T('1005') + '<input type="checkbox" checked>' }],
    ['item_img 안 금액 strong', { img: T('1005') + '<strong class="text__value">9,890</strong>' }],
    ['item_img 안 버튼', { img: T('1005') + '<button type="button">담기</button>' }],
    ['item_img 안 role 요소', { img: T('1005') + '<span role="link">보기</span>' }],
    ['item_img 안 상품명', { img: T('1005') + '<span class="item_name">[합성] 투명 테이프</span>' }],
    ['item_img 안 링크 2개', { img: T('1005') + T('1005') }],
    ['링크가 item_img 직속 아님', { img: `<span>${T('1005')}</span>` }],
    ['링크 안 img 2개', { img: '<a href="https://item.gmarket.co.kr/Item?goodscode=1005"><img src="data:,"><img src="data:,"></a>' }],
    ['링크 안 img 없이 글자', { img: '<a href="https://item.gmarket.co.kr/Item?goodscode=1005">[합성] 투명 테이프</a>' }],
    ['item_img 가 div.item 직속 아님', { img: false, itemExtra: `<div class="wrap"><div class="item_img">${T('1005')}</div></div>` }],
    ['항목에 item_img 2개', { itemExtra: `<div class="item_img">${T('1005')}</div>` }]
  ];
  for (const [label, patch] of cases) {
    const result = e(standardCart({ 4: { orders: [{ rows: [P.g5], ...patch }] } }));
    assert.equal(result.coverage.complete, false, `${label}: 완전 판독 허용`);
  }
  // 같은 항목 줄 goodscode 가 두 종류면(썸네일은 하나와 일치) 예외 불가
  const mixed = e(standardCart({ 4: { orders: [{ rows: [P.g5, { ...P.g5, code: '1098', name: '[합성] 지우개', opts: [['폭', '12mm']] }] }] } }));
  assert.equal(mixed.coverage.complete, false, '항목 줄 코드 두 종류');
  // item_img 가 비어 있거나(링크 없음) 없는 경우는 링크 예외와 무관 — 기존처럼 판독
  assert.equal(e(standardCart({ 4: { orders: [{ rows: [P.g5], img: '' }] } })).coverage.complete, true);
  assert.equal(e(standardCart({ 4: { orders: [{ rows: [P.g5], img: false }] } })).coverage.complete, true);
  // 표시 여부는 조건이 아니다: 보이는 썸네일도 같은 예외
  assert.equal(e(standardCart({ 4: { orders: [{ rows: [P.g5], img: T('1005') }] } })).coverage.complete, true);
});

test('GMR-11 footer 배송비 라벨·무료 문구(G1): \'묶음배송비 적용 중\' 정확 일치만 유료, \'무료\'·\'무료배송\' 정확 일치만 무료 — 비슷한 글자·무료+숫자 → 그 묶음 unknown', () => {
  const paidBlock = label => `<div class="c3 delivery"><span class="label">${label}</span><span class="format-price">${AMOUNT_HTML}</span></div>`;
  for (const label of ['묶음배송비 적용 중', '묶음배송비', '배송비', ' 묶음배송비  적용 중 ']) {
    const result = e(standardCart({ 0: { fee: { kind: 'paid', amount: 3500, html: paidBlock(label) } } }));
    assert.deepEqual(shipOfSpecs(result, [P.g1r, P.g1b, P.g1g]).map(s => [s.shipping.status, s.totalPrice]), [['paid', 3500]], `${label}: 유료 아님`);
  }
  for (const label of ['묶음배송비 적용', '묶음배송비 적용 중 안내', '배송비 적용 중', '묶음 배송비 적용중(조건)', '묶음배송비 적용 중 3만원 이상 무료']) {
    const result = e(standardCart({ 0: { fee: { kind: 'paid', amount: 3500, html: paidBlock(label) } } }, { summary: null }));
    assert.deepEqual(shipOfSpecs(result, [P.g1r, P.g1b, P.g1g]).map(s => [s.shipping.status, s.totalPrice]), [['unknown', 0]], `${label}: unknown 아님`);
    assert.equal(result.coverage.complete, true);
  }
  const freeBlock = (text, extra = '') => `<div class="c3 delivery"><span class="label">배송비</span><strong class="price free">${text}</strong>${extra}</div>`;
  for (const text of ['무료', '무료배송', ' 무료배송 ']) {
    const result = e(standardCart({ 2: { fee: { kind: 'free', html: freeBlock(text) } } }));
    assert.equal(shipOfSpecs(result, [P.g3]).length, 0, `${text}: 무료 아님`);
  }
  for (const [label, html] of [
    ['무료배송비', freeBlock('무료배송비')], ['무료 배송 예정', freeBlock('무료 배송 예정')], ['조건부 무료', freeBlock('조건부 무료')],
    ['무료배송 + 숫자 strong', freeBlock('무료배송', `<span class="format-price">${AMOUNT_HTML}</span>`)]
  ]) {
    const result = e(standardCart({ 2: { fee: { kind: 'free', html } } }, { summary: null }));
    assert.deepEqual(shipOfSpecs(result, [P.g3]).map(s => [s.shipping.status, s.totalPrice]), [['unknown', 0]], `${label}: unknown 아님`);
  }
});

// ---- G1 보완(Codex g1fix Medium·Low): 무료 strong 위치·블록 전체 텍스트 검증, 라벨은 gcNorm 후 정확 일치(내부 공백 제거 비교 없음) ----
test('GMR-11b 무료 판정 구조·전체 텍스트(G1 보완 Medium): 무료 strong 은 배송비 블록 직속(라벨 다음)·블록 글자 = 라벨+무료 문구뿐 — wrapper·다른 위치·금액 글자·안내·추가 요소·숨은 글자 → unknown; 라벨 내부 공백이 다르면 unknown(Low)', () => {
  const unknownFree = (label, html) => {
    const result = e(standardCart({ 2: { fee: { kind: 'free', html } } }, { summary: null }));
    assert.deepEqual(shipOfSpecs(result, [P.g3]).map(s => [s.shipping.status, s.totalPrice]), [['unknown', 0]], `${label}: unknown 아님`);
    assert.equal(result.coverage.complete, true, `${label}: 배송비 미확인은 상품 판독 완전성과 별개`);
  };
  const D = inner => `<div class="c3 delivery">${inner}</div>`;
  const L = '<span class="label">배송비</span>';
  for (const [label, html] of [
    ['무료 strong 이 추가 wrapper 안', D(`${L}<span class="format-price"><strong class="price free">무료배송</strong></span>`)],
    ['무료 strong 이 라벨 안', D('<span class="label">배송비<strong class="price free">무료배송</strong></span>')],
    ['무료 strong 이 라벨 앞', D(`<strong class="price free">무료배송</strong>${L}`)],
    ['일반 텍스트 조건부 3,000원 동반', D(`${L}<strong class="price free">무료배송</strong>조건부 3,000원`)],
    ['추가 안내 문구 요소', D(`${L}<strong class="price free">무료배송</strong><em>3만원 이상 구매 시</em>`)],
    ['빈 span 추가', D(`${L}<strong class="price free">무료배송</strong><span></span>`)],
    ['img 추가', D(`${L}<strong class="price free">무료배송</strong><img src="data:," alt="">`)],
    ['빈 strong 추가', D(`${L}<strong class="price free">무료배송</strong><strong></strong>`)],
    ['숨은 텍스트(display:none)', D(`${L}<strong class="price free">무료배송</strong><span style="display:none">3,000원</span>`)],
    ['무료 strong 안 추가 요소', D(`${L}<strong class="price free"><span>무료배송</span></strong>`)],
    ['블록 앞 텍스트', D(`도서산간 ${L}<strong class="price free">무료배송</strong>`)]
  ]) unknownFree(label, html);
  // 유지: 실제 b3 구조와 공백·개행이 섞인 같은 구조는 무료(배송비 행 없음)
  for (const html of [D(`${L}<strong class="price free">무료배송</strong>`), D(`\n  ${L}\n  <strong class="price free"> 무료배송 </strong>\n`), D('<span class="label">묶음배송비 적용 중</span><strong class="price free">무료</strong>')]) {
    const result = e(standardCart({ 2: { fee: { kind: 'free', html } } }));
    assert.equal(shipOfSpecs(result, [P.g3]).length, 0, `무료 아님: ${html}`);
    assert.equal(result.coverage.complete, true);
  }
  // 라벨(Low): gcNorm(앞뒤·연속 공백 정규화) 후 '배송비'·'묶음배송비'·'묶음배송비 적용 중' 정확 일치만
  const paidBlock = label => `<div class="c3 delivery"><span class="label">${label}</span><span class="format-price">${AMOUNT_HTML}</span></div>`;
  for (const label of ['묶음 배송비적용중', '묶음배송비적용중', '묶음배송비 적용중', '묶음 배송비 적용 중', '묶음배송비적용 중', '배 송비', '묶음 배송비']) {
    const result = e(standardCart({ 0: { fee: { kind: 'paid', amount: 3500, html: paidBlock(label) } } }, { summary: null }));
    assert.deepEqual(shipOfSpecs(result, [P.g1r, P.g1b, P.g1g]).map(s => [s.shipping.status, s.totalPrice]), [['unknown', 0]], `${label}: unknown 아님`);
  }
  for (const label of ['묶음배송비 적용 중', ' 묶음배송비  적용 중 ', '\n묶음배송비\n적용 중', '묶음배송비', '배송비']) {
    const result = e(standardCart({ 0: { fee: { kind: 'paid', amount: 3500, html: paidBlock(label) } } }));
    assert.deepEqual(shipOfSpecs(result, [P.g1r, P.g1b, P.g1g]).map(s => [s.shipping.status, s.totalPrice]), [['paid', 3500]], `${JSON.stringify(label)}: 유료 아님`);
  }
  // 표준 장바구니(실제 구조) 기대 유지
  const result = e(standardCart());
  assert.equal(result.coverage.complete, true);
  assert.deepEqual(shipAmounts(result), [['paid', 3500], ['paid', 3500], ['paid', 3000], ['paid', 3300]]);
  assert.equal(result.items.reduce((sum, item) => sum + item.totalPrice, 0), 122350);
});

test('GMR-9 C-1 Excel 분할: G마켓 상품의 총금액이 수량으로 나누어떨어지지 않을 때만 2행 [(q−r)개×u]+[r개×(u+1)] — 수량합·금액합 정확, 5열 불변; 11번가·직접 추가·배송비·나누어떨어지는 G마켓은 그대로', () => {
  const U = loadUtils();
  const base = { selected: true, name: '[합성] 물풀', option: 'EA', url: '' };
  const rows = items => U.exportRows(items).slice(1);
  assert.deepEqual(rows([{ ...base, id: 'a', source: 'G마켓', quantity: 3, totalPrice: 15460 }]), [['[합성] 물풀', 'EA', '', 2, 5153], ['[합성] 물풀', 'EA', '', 1, 5154]]);
  assert.deepEqual(U.exportRows([])[0], ['내용', '규격', '단위', '수량', '예상단가'], '머리행 5열 불변');
  // 불변 대상: 11번가·직접 추가(같은 금액), 배송비, 나누어떨어지는 G마켓
  assert.deepEqual(rows([{ ...base, id: 'b', source: '11번가', quantity: 3, totalPrice: 15460 }]), [['[합성] 물풀', 'EA', '', 3, 5153]]);
  assert.deepEqual(rows([{ ...base, id: 'c', source: '직접 추가', quantity: 3, totalPrice: 15460 }]), [['[합성] 물풀', 'EA', '', 3, 5153]]);
  assert.deepEqual(rows([{ ...base, id: 'd', source: 'G마켓', quantity: 2, totalPrice: 11600, option: '규격: A4' }]), [['[합성] 물풀', '규격: A4', '', 2, 5800]]);
  assert.deepEqual(rows([{ id: 's', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3300, source: 'G마켓', url: '', sellerKey: 'k', shipping: { status: 'paid', sellerKey: 'k' } }]), [['배송비', '', '', 1, 3300]]);
  // 속성 시험: 결정적 의사난수 total/q 600쌍
  let seed = 20261206;
  const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 600; i++) {
    const q = 1 + rand(40);
    const total = 1 + rand(500000);
    const out = rows([{ ...base, id: `p${i}`, source: 'G마켓', quantity: q, totalPrice: total, option: '색상: 빨강' }]);
    const r = total % q;
    assert.equal(out.length, r ? 2 : 1, `${total}/${q} 행 수`);
    assert.equal(out.reduce((sum, row) => sum + row[3], 0), q, `${total}/${q} 수량합`);
    assert.equal(out.reduce((sum, row) => sum + row[3] * row[4], 0), total, `${total}/${q} 금액합`);
    for (const row of out) {
      assert.equal(row.length, 5);
      assert.deepEqual([row[0], row[1], row[2]], ['[합성] 물풀', '색상: 빨강', '']);
      assert.ok(Number.isInteger(row[3]) && row[3] >= 1 && Number.isInteger(row[4]) && row[4] >= 0, `${total}/${q} 행 값`);
    }
    if (r) assert.deepEqual(out.map(row => [row[3], row[4]]), [[q - r, Math.floor(total / q)], [r, Math.floor(total / q) + 1]]);
  }
  // 검사(inspect): G마켓 분할 대상은 오류 없이 2행 분할 안내(경고), 11번가 문구는 그대로
  const gm = U.inspect([{ ...base, id: 'a', source: 'G마켓', quantity: 3, totalPrice: 15460 }]);
  assert.deepEqual(gm.errors, []);
  assert.match(gm.issues.find(issue => issue.type === 'rounding').message, /Excel에서 2행으로 나눠/);
  const st = U.inspect([{ ...base, id: 'b', source: '11번가', quantity: 3, totalPrice: 15460 }]);
  assert.equal(st.issues.find(issue => issue.type === 'rounding').message, '총금액 15,460원 ÷ 3개가 나누어떨어지지 않습니다. 반올림 단가 5,153원 × 3 = 15,459원 (1원 차이). 금액 또는 수량을 확인하세요.');
});

test('GMR-E4 옵션 규격: 사용자가 고친 규격·품명은 재가져오기에서 보존(S1·S2 없음), 체크 해제→재체크 복원에서도 보존, Excel 규격 열에 반영', async () => {
  const { storage, DS } = await fresh();
  const red = productsIn(storage).find(item => item.origin.variant === '색상: 빨강');
  const glue = productsIn(storage).find(item => item.origin.product === 'goodscode:1004');
  assert.deepEqual([red.option, glue.option], ['색상: 빨강', 'EA'], '전제: 규격 = 옵션 / 옵션 없음 EA');
  await edit(storage, DS, red.id, { option: '12색 1세트' });
  await edit(storage, DS, glue.id, { option: '50g' });
  for (const tag of ['again1', 'again2']) {
    await popupImport(storage, standardCart());
    assert.deepEqual([s1Groups(storage), openConflictIds(storage)], [[], []], `${tag}: S1·S2`);
    assert.deepEqual([itemOf(storage, red.id).option, itemOf(storage, glue.id).option], ['12색 1세트', '50g'], `${tag}: 사용자 규격 덮어씀`);
    assert.equal(productsIn(storage).length, 8, `${tag}: 중복`);
  }
  await popupImport(storage, standardCart({ 0: { orders: [{ rows: [P.g1r, P.g1b, P.g1g], checked: false }] } }));
  assert.equal(itemOf(storage, red.id).excluded?.reason, 'unchecked');
  await popupImport(storage, standardCart());
  assert.equal(itemOf(storage, red.id).excluded, undefined, '복원 실패');
  assert.equal(itemOf(storage, red.id).option, '12색 1세트', '복원 뒤 사용자 규격');
  assert.deepEqual([s1Groups(storage), openConflictIds(storage)], [[], []]);
  const { files } = await excel(storage);
  const rows = files[0].rows.slice(1);
  assert.deepEqual(rows.filter(r => r[0] === '[합성] 색연필 세트').map(r => r[1]), ['12색 1세트', '색상: 파랑', '색상: 초록']);
  assert.deepEqual(rows.filter(r => r[0] === '[합성] 물풀').map(r => [r[1], r[3], r[4]]), [['50g', 2, 5153], ['50g', 1, 5154]]);
});

test('GMR-E5 실제 구조 표지가 없는 G마켓 페이지(이전 합성 구조)를 팝업으로 가져오면 저장하지 않는다(H-GM-P0-1 — 과거 판독 미사용)', async () => {
  const storage = createStorage({ draft: { items: [], updatedAt: '2026-12-06T00:00:00.000Z' } });
  const before = JSON.stringify(storage.data);
  const ex = extractProduct(readFixture('gmarket-P21-options.html'), { url: GM_URL });
  const popup = await openPopup(storage, { ok: true, ...ex }, { url: GM_URL });
  const text = await popup.importCart(8000);
  popup.close();
  await settle(storage);
  assert.doesNotMatch(text, /저장했습니다/, text);
  assert.deepEqual(storage.data.draft.items, [], '품목 저장');
  assert.equal(JSON.stringify(storage.data), before, '저장소 변경');
});
