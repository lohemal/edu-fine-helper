// P2-2c — 추출기 식별 정보(origin·extracted)·카드 구분(NEW-H1)·추출 완전성(coverage)·옵션 누락(OPT-R1/R2)·
// 정규화 보존·배송 그룹 식별 근거(shipping.group) 테스트.
// 근거: docs/storage-design.md §13-4(origin), §13-5(coverage), §13-7(OPT-R1/R2), §13-10(정규화 보존), §13-18(배송 그룹 키).
// 원칙: DOM 에서 실제로 읽은 값만 식별 근거로 쓴다. 근거가 없으면 구성요소를 null 로 두고 evidence 를 'none' 으로
//       기록한다(순번·해시·이름 조합 등 임의 식별자 금지). 모든 DOM 은 합성 DOM 이며 운영 DOM 은 미검증(G0)이다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, loadUtils, ELEVENST } = require('./helpers/dom');
const { createStorage, openPopup, openEditor, importViaPipeline, seedDraft, waitFor } = require('./helpers/editor-page');

const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const isShippingRow = item => item.name === '배송비';
const productsOf = result => result.items.filter(item => !isShippingRow(item));
const shippingOf = result => result.items.filter(isShippingRow);

// ---- 합성 장바구니 ------------------------------------------------------------------------
function gCard({ code, href, name, price = '3,000원', qty = 1, checked = true, inner = '', priceHtml }) {
  const link = href || `https://item.gmarket.co.kr/Item?goodscode=${code}`;
  const qtyHtml = qty === null ? '' : `<input class="text__count" value="${qty}">`;
  return `<li class="cart--basket_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <a class="link__item" href="${link}">${name}</a>
    ${inner.includes('%QTY%') ? inner.replace('%QTY%', qtyHtml) : `${inner}${qtyHtml}`}
    ${priceHtml ?? `<div class="box__price-seller"><span class="text__value">${price}</span></div>`}</li>`;
}
function gRowsCard({ code, name, rows }) {
  return `<li class="cart--basket_item"><input type="checkbox" checked>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${code}">${name}</a>
    ${rows.map(row => `<div class="box__option-item"><span class="text__option">${row.option}</span><input class="text__count" value="${row.qty ?? 1}"><div class="box__price-seller"><span class="text__value">${row.price ?? '3,000원'}</span></div></div>`).join('')}
  </li>`;
}
// attrs: 판매자 묶음 요소의 속성(예: 'data-seller="A"'). null 이면 속성 없는 묶음(클래스만).
function gSeller(cards, { attrs = 'data-seller="A"', fee = '배송비 2,500원' } = {}) {
  const info = fee === null ? '' : ` <span class="text__delivery">${fee}</span>`;
  return `<div class="box__seller-group"${attrs ? ` ${attrs}` : ''}><div class="box__seller-info"><span class="text__seller">판매자</span>${info}</div><ul>${cards.join('')}</ul></div>`;
}
const gCart = sellers => page(`<div class="box__cart">${sellers.join('')}</div>`);
const gOpt = text => `<div class="box__option"><span class="text__option">${text}</span></div>`;

function eItem({ seq = null, product, name, price = '3,000', seller = 's1', inner = '', qtyName }) {
  const log = seq === null ? `{"content_name":"${name}"}` : `{"basket_sequence":"${seq}","content_name":"${name}"}`;
  const qtyLog = seq === null ? '{"order_quantity":"1"}' : `{"basket_sequence":"${seq}","order_quantity":"1"}`;
  const priceHtml = seller ? `<div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div>` : `<div class="total_price"><i class="number">${price}</i>원</div>`;
  return `<li class="prd_item"><input type="checkbox" checked>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='${log}'>${name}</a></div>
    ${inner}
    <input class="input_count_modify" name="qty_${qtyName ?? seq ?? product}" value="1" data-log-body='${qtyLog}'>
    ${priceHtml}</li>`;
}
function eSeller(items, seller = 's1') {
  return `<div class="seller_box"><ul>${items.join('')}</ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">2,500원</span></div></div>`;
}
const eCart = sellers => page(sellers.join(''));
const g = html => extract(html);
const e = html => extract(html, ELEVENST);

// ---- 1. origin·extracted (§13-4) ------------------------------------------------------------------------
test('P2-2c/1 G마켓: origin 은 goodscode·판매자 속성(data-seller)·옵션 원문에서 읽고, 줄 번호는 근거 없음(null/none)이다', () => {
  const [item] = productsOf(g(gCart([gSeller([gCard({ code: 9001, name: '[테스트] 티셔츠', qty: 2, price: '6,000원', inner: gOpt('색상: 빨강') })])])));
  assert.deepEqual(item.origin, {
    v: 1, mall: 'G마켓',
    seller: 'attr:data-seller=A', sellerEvidence: 'attr',
    product: 'goodscode:9001', productEvidence: 'goodscode',
    variant: '색상: 빨강',
    line: null, lineEvidence: 'none',
    occ: 1, confidence: 'high'
  });
  assert.deepEqual(item.extracted, { name: '[테스트] 티셔츠', quantity: 2, quantityStatus: '', totalPrice: 6000 });
});

test('P2-2c/1 G마켓: 판매자 속성이 없으면 seller 는 null(속성 없는 묶음은 evidence "class", 묶음 자체가 없으면 "none") — gm-group 순번을 판매자로 쓰지 않는다', () => {
  const classOnly = productsOf(g(gCart([gSeller([gCard({ code: 9002, name: '[테스트] 풀' })], { attrs: null })])))[0];
  assert.equal(classOnly.origin.seller, null);
  assert.equal(classOnly.origin.sellerEvidence, 'class');
  assert.match(classOnly.sellerKey, /^gm-/, '호환용 sellerKey(배송 그룹 순번)는 유지');
  const bare = productsOf(g(page(`<ul>${gCard({ code: 9003, name: '[테스트] 자' })}</ul>`)))[0];
  assert.equal(bare.origin.seller, null);
  assert.equal(bare.origin.sellerEvidence, 'none');
  for (const item of [classOnly, bare]) assert.ok(!/gm-group|gm-unverified/.test(JSON.stringify(item.origin)), `origin 에 배송 그룹 순번: ${JSON.stringify(item.origin)}`);
});

test('P2-2c/1 G마켓: goodscode 가 없는 상품 링크는 링크 주소를 product 로(evidence "url", 신뢰도 medium)', () => {
  const [item] = productsOf(g(gCart([gSeller([gCard({ href: 'https://item.gmarket.co.kr/Item?no=77#top', name: '[테스트] 링크만 있는 상품' })])])));
  assert.equal(item.origin.product, 'url:https://item.gmarket.co.kr/Item?no=77');
  assert.equal(item.origin.productEvidence, 'url');
  assert.equal(item.origin.confidence, 'medium');
});

test('P2-2c/1 G마켓: occ 는 같은 상품·옵션·판매자·줄의 DOM 순서 번호이고, 옵션이 다르면 각자 1이다', () => {
  const twins = productsOf(g(gCart([gSeller([gRowsCard({ code: 9004, name: '[테스트] 티셔츠', rows: [{ option: '색상: 빨강' }, { option: '색상: 빨강', qty: 2, price: '6,000원' }, { option: '색상: 파랑' }] })])])));
  assert.deepEqual(twins.map(item => [item.origin.variant, item.origin.occ]), [['색상: 빨강', 1], ['색상: 빨강', 2], ['색상: 파랑', 1]]);
});

test('P2-2c/1 11번가: origin 은 /products/ 번호·basket_sequence·price_box 판매자 키에서 읽는다', () => {
  const [item] = productsOf(e(eCart([eSeller([eItem({ seq: 501, product: 7001, name: '[테스트] 색연필', inner: '<div class="prd_option"><span class="option_txt">24색</span></div>' })])])));
  assert.deepEqual(item.origin, {
    v: 1, mall: '11번가',
    // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): 검증된 판매자 식별값 없음
    seller: null, sellerEvidence: 'none',
    product: 'products:7001', productEvidence: 'products-path',
    variant: '24색',
    line: 'basket:501', lineEvidence: 'basket_sequence',
    occ: 1, confidence: 'high'
  });
  assert.deepEqual(item.extracted, { name: '[테스트] 색연필', quantity: 1, quantityStatus: '', totalPrice: 3000 });
});

test('P2-2c/1 11번가: 줄 번호·판매자 영역이 없으면 line·seller 는 null(evidence none), 신뢰도 medium — 11st-unverified 를 판매자로 쓰지 않는다', () => {
  // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): 금액은 행 금액 상자만 — 이 DOM(금액이 행 .total_price 뿐)은 품목 0·'가격을 읽지 못함'·complete:false.
  //  줄 번호·판매자 근거 없는 행의 안전 판독(seller·line null, medium, 11st-unverified)은 실제 금액 상자가 있는 SUPP-5 가 확인한다.
  const result = e(eCart([`<div class="seller_box"><ul>${eItem({ product: 7002, name: '[테스트] 지우개', seller: '' })}</ul></div>`]));
  assert.equal(productsOf(result).length, 0, '금액 상자 없는 행을 품목으로 만듦');
  assert.ok(result.coverage.unread.some(entry => entry.reason === '가격을 읽지 못함'), 'unread 사유 없음');
  assert.equal(result.coverage.complete, false);
  assert.ok(!result.items.some(item => item.origin?.seller === '11st-unverified'), '11st-unverified 를 판매자로 씀');
});

test('P2-2c/1 임의 식별자 금지: origin 값은 상품명·가격·순번으로 만들지 않는다(같은 이름·가격 상품도 DOM 근거가 같을 때만 같은 값)', () => {
  const items = productsOf(g(page(`<ul>${gCard({ code: 9011, name: '[테스트] 같은 이름' })}${gCard({ code: 9012, name: '[테스트] 같은 이름' })}</ul>`)));
  assert.deepEqual(items.map(item => item.origin.product), ['goodscode:9011', 'goodscode:9012']);
  for (const item of items) {
    const text = JSON.stringify(item.origin);
    assert.ok(!text.includes('같은 이름') && !text.includes('3000') && !text.includes('3,000'), `origin 에 이름·가격: ${text}`);
  }
  // P2-2c-R WEAK #7 보강: goodscode 없이 같은 링크 주소만 있는 두 카드 — product 는 같은 링크 주소 그대로이고,
  // 순번(occ)으로 서로 다른 product 를 만들어 내지 않는다(구분은 occ 1·2 뿐, 다른 식별 구성요소는 동일).
  const urlOnly = productsOf(g(page(`<ul>${gCard({ href: 'https://item.gmarket.co.kr/Item?no=5', name: '[테스트] 1호' })}${gCard({ href: 'https://item.gmarket.co.kr/Item?no=5', name: '[테스트] 2호' })}</ul>`)));
  assert.equal(urlOnly.length, 2);
  assert.deepEqual(urlOnly.map(item => item.origin.product), ['url:https://item.gmarket.co.kr/Item?no=5', 'url:https://item.gmarket.co.kr/Item?no=5']);
  assert.deepEqual(urlOnly.map(item => item.origin.occ), [1, 2]);
  const { occ: _a, ...first } = urlOnly[0].origin;
  const { occ: _b, ...second } = urlOnly[1].origin;
  assert.deepEqual(first, second, 'occ 외 식별 구성요소가 임의로 달라짐');
});

// ---- 2. 카드 구분(NEW-H1)·11번가 줄 구분·coverage (§13-5) ---------------------------------------------------
test('P2-2c/2 NEW-H1 G마켓: 같은 goodscode 카드 2개(수량 입력란 없음)는 두 품목, 각자 품명, occ 1·2', () => {
  const result = g(gCart([gSeller([gCard({ code: 9101, name: '[테스트] 카드 1호', qty: null }), gCard({ code: 9101, name: '[테스트] 카드 2호', qty: null })])]));
  const items = productsOf(result);
  assert.deepEqual(items.map(item => item.name), ['[테스트] 카드 1호', '[테스트] 카드 2호']);
  assert.deepEqual(items.map(item => item.origin.occ), [1, 2]);
  assert.equal(result.coverage.mergedCards, 0);
});

test('P2-2c/2 NEW-H1 G마켓: 같은 goodscode 카드 2개(각자 수량 입력란)도 품명·수량·가격이 서로 섞이지 않는다', () => {
  const items = productsOf(g(gCart([gSeller([gCard({ code: 9102, name: '[테스트] 카드 1호' }), gCard({ code: 9102, name: '[테스트] 카드 2호', qty: 2, price: '6,000원' })])])));
  assert.deepEqual(items.map(item => [item.name, item.quantity, item.totalPrice]), [['[테스트] 카드 1호', 1, 3000], ['[테스트] 카드 2호', 2, 6000]]);
});

test('P2-2c/2 G마켓: 같은 goodscode 를 판매자 A·B 묶음이 표시하면 두 품목이고 판매자 근거가 각각 A·B', () => {
  const items = productsOf(g(gCart([
    gSeller([gCard({ code: 9103, name: '[테스트] 복사용지' })], { attrs: 'data-seller="A"' }),
    gSeller([gCard({ code: 9103, name: '[테스트] 복사용지' })], { attrs: 'data-seller="B"' })
  ])));
  assert.deepEqual(items.map(item => item.origin.seller), ['attr:data-seller=A', 'attr:data-seller=B']);
});

test('P2-2c/2 G마켓 coverage: 정상 장바구니는 링크·카드·영역·품목 수가 맞고 complete=true, 선택 안 한 상품도 seen 근거에 남는다', () => {
  const result = g(gCart([gSeller([gCard({ code: 9111, name: '[테스트] A' }), gCard({ code: 9112, name: '[테스트] B', checked: false })])]));
  const c = result.coverage;
  assert.deepEqual({ links: c.links, cards: c.cards, roots: c.roots, items: c.items, mergedCards: c.mergedCards, unread: c.unread, complete: c.complete },
    { links: 2, cards: 2, roots: 2, items: 2, mergedCards: 0, unread: [], complete: true });
  assert.deepEqual(c.products.map(p => p.selected), [true, false], 'Q4 근거: 체크 해제 상품도 추출 근거에 포함');
  assert.ok(c.products.every(p => typeof p.key === 'string' && p.key.includes('goodscode:')));
});

test('P2-2c/2 G마켓 coverage: 가격을 읽지 못한 카드가 있으면 unread 에 사유가 남고 complete=false', () => {
  const result = g(gCart([gSeller([gCard({ code: 9121, name: '[테스트] A' }), gCard({ code: 9122, name: '[테스트] B', priceHtml: '<div class="box__info">가격 정보를 불러오는 중</div>' })])]));
  assert.equal(productsOf(result).length, 1);
  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.unread.length, 1);
  assert.ok(result.coverage.unread[0].reason, '사유 없음');
});

test('P2-2c/2 G마켓 coverage: 카드 경계가 없는 같은 goodscode 링크 2개는 추측해 나누지 않고 complete=false', () => {
  const html = page(`<div class="box__cart"><div class="box__group">
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=9131">[테스트] 경계 없음 1</a> <span>3,000원</span>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=9131">[테스트] 경계 없음 2</a> <span>3,000원</span>
  </div></div>`);
  const result = g(html);
  assert.equal(result.coverage.complete, false);
  // P2-2c-R WEAK #13 보강: 경계를 찾지 못한 사유가 링크마다 남고, 카드를 만들어 내지 않으며(mergedCards 0),
  // 품목은 읽은 영역 수를 넘지 않는다(추측으로 두 품목을 만들지 않음).
  assert.equal(result.coverage.unread.filter(entry => entry.reason === '상품 카드 경계를 찾지 못함').length, 2);
  assert.equal(result.coverage.mergedCards, 0);
  assert.ok(result.coverage.items <= result.coverage.roots, JSON.stringify(result.coverage));
});

test('P2-2c/2 11번가: 같은 상품 번호·줄 번호 없음·판매자 s1/s2 두 줄은 두 품목, coverage complete', () => {
  const result = e(eCart([
    eSeller([eItem({ product: 7101, name: '[테스트] 복사용지', seller: 's1', qtyName: 'a' })], 's1'),
    eSeller([eItem({ product: 7101, name: '[테스트] 복사용지', seller: 's2', qtyName: 'b' })], 's2')
  ]));
  // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): seller 는 둘 다 null — 두 줄은 occ(DOM 순서)로만 구분(순서 변경 시 임의 대응 없이 S1: SUPP-2)
  assert.deepEqual(productsOf(result).map(item => item.origin.seller), [null, null]);
  assert.deepEqual(productsOf(result).map(item => item.origin.occ), [1, 2], '같은 식별 근거 두 줄의 순번');
  assert.equal(result.coverage.complete, true);
  assert.equal(result.coverage.items, 2);
});

test('P2-2c/2 11번가: 같은 상품·옵션의 두 장바구니 줄은 basket_sequence 로 구분된다', () => {
  const items = productsOf(e(eCart([eSeller([eItem({ seq: 601, product: 7102, name: '[테스트] 펜' }), eItem({ seq: 602, product: 7102, name: '[테스트] 펜' })])])));
  assert.deepEqual(items.map(item => [item.origin.line, item.origin.occ]), [['basket:601', 1], ['basket:602', 1]]);
});

test('P2-2c/2 팝업은 추출 coverage 를 가져오기 요청에 그대로 담고, 저장된 품목에 origin·extracted 가 남는다', async () => {
  const storage = createStorage();
  const result = g(gCart([gSeller([gCard({ code: 9141, name: '[테스트] 팝업 상품' })])]));
  // P2 안전 통합: G마켓 고유 기능 — 팝업과 같은 요청 생성 함수(buildImportOp)로 만든 요청을 조정자에 제출(정책 검사만 건너뜀)
  await importViaPipeline(storage, { ok: true, ...result });
  await waitFor(() => storage.keys('draftOp:').length === 0);
  const opWrite = storage.writes.flatMap(write => Object.entries(write)).find(([key, value]) => key.startsWith('draftOp:') && value.type === 'import');
  // 쓰기 기록은 팝업 창(jsdom)의 객체 참조이므로 순수 데이터로 바꿔 비교한다.
  assert.deepEqual(JSON.parse(JSON.stringify(opWrite?.[1].coverage ?? null)), result.coverage, '요청에 coverage 없음');
  const [stored] = storage.data.draft.items.filter(item => !item.shipping);
  assert.equal(stored.origin?.product, 'goodscode:9141');
  assert.equal(stored.extracted?.totalPrice, 3000);
});

// ---- 3. OPT-R1/R2 (§13-7) ----------------------------------------------------------------------------------
test('P2-2c/3 OPT-R1 G마켓: 옵션 영역 안 수량 입력란 뒤의 단위 글자("개")는 옵션에 넣지 않는다', () => {
  const [item] = productsOf(g(gCart([gSeller([gCard({ code: 9201, name: '[테스트] 상품', inner: '<div class="box__option"><span>색상: 빨강</span>%QTY%<span>개</span></div>' })])])));
  assert.equal(item.optionText, '색상: 빨강');
});

test('P2-2c/3 OPT-R1 G마켓: 옵션 영역 안 선택 상자(select)의 글자는 빼고 옵션 값만 읽는다', () => {
  const [item] = productsOf(g(gCart([gSeller([gCard({ code: 9202, name: '[테스트] 상품', inner: '<div class="box__option"><span>색상: 빨강</span><select><option>빨강</option><option>파랑</option></select></div>' })])])));
  assert.equal(item.optionText, '색상: 빨강');
});

test('P2-2c/3 OPT-R2 오탐 방지: "selected" 단독 클래스·선택 상태 표시는 옵션이 아니다', () => {
  const html = gCart([gSeller([gCard({ code: 9203, name: '[테스트] 상품', inner: '<span class="selected">선택됨</span><div class="item_selected">빨강 계열 인기</div>' })])]);
  assert.equal(productsOf(g(html))[0].optionText, undefined);
});

test('P2-2c/3 OPT-R2 11번가: variant·choice 의미 클래스의 선택값을 읽는다', () => {
  const [item] = productsOf(e(eCart([eSeller([eItem({ seq: 701, product: 7201, name: '[테스트] 상품', inner: '<div class="variant_text">크기: L</div>' })])])));
  assert.equal(item.optionText, '크기: L');
  // P2-2c-R WEAK #20 보강: choice 값 역할 클래스도 읽고, 값 역할 근거 없는 variant·choice 단독 문구는 읽지 않는다.
  const choice = productsOf(e(eCart([eSeller([eItem({ seq: 702, product: 7202, name: '[테스트] 상품', inner: '<span class="choice_value">색상: 파랑</span>' })])])))[0];
  assert.equal(choice.optionText, '색상: 파랑');
  const recommend = productsOf(e(eCart([eSeller([eItem({ seq: 703, product: 7203, name: '[테스트] 상품', inner: '<div class="variant">추천 상품</div><div class="choice">배송 변경 수량 세트</div>' })])])))[0];
  assert.equal(recommend.optionText, undefined);
});

// ---- 4. 정규화 보존 (§13-10, M7) -----------------------------------------------------------------------------
test('P2-2c/4 normalizeItem 은 origin·extracted·shipping.group 을 보존하고, 없을 때는 만들지 않는다', () => {
  const U = loadUtils();
  const origin = { v: 1, mall: 'G마켓', seller: null, sellerEvidence: 'none', product: 'goodscode:1', productEvidence: 'goodscode', variant: '', line: null, lineEvidence: 'none', occ: 1, confidence: 'high' };
  const extracted = { name: '풀', quantity: 1, quantityStatus: '', totalPrice: 1000 };
  const item = U.normalizeItem({ id: 'a', name: '풀', quantity: 1, totalPrice: 1000, source: 'G마켓', origin, extracted });
  assert.deepEqual(item.origin, origin);
  assert.deepEqual(item.extracted, extracted);
  const group = { v: 1, mall: 'G마켓', seller: null, sellerEvidence: 'none', members: ['goodscode:1|-|-'], memberEvidence: 'seller-row' };
  const ship = U.normalizeItem({ id: 's', name: '배송비', quantity: 1, totalPrice: 3000, source: 'G마켓', sellerKey: 'gm-group-1', shipping: { status: 'paid', sellerKey: 'gm-group-1', evidence: '배송비 3,000원', group } });
  assert.deepEqual(ship.shipping.group, group);
  const legacy = U.normalizeItem({ id: 'l', name: '풀', quantity: 1, totalPrice: 1000 });
  assert.ok(!('origin' in legacy) && !('extracted' in legacy), '없는 식별 정보를 만들어 냄');
  assert.equal(U.normalizeItem(item).origin.product, 'goodscode:1', '다시 정규화해도 유지');
});

test('P2-2c/4 편집기에서 규격을 고쳐 저장해도 추출된 origin·extracted 가 그대로 남는다', async () => {
  const [item] = productsOf(g(gCart([gSeller([gCard({ code: 9301, name: '[테스트] 보드마카' })])])));
  assert.ok(item.origin && item.extracted, '전제: 추출 품목에 origin·extracted');
  const storage = createStorage(seedDraft([{ ...item, id: 'x' }]));
  const editor = await openEditor(storage);
  const input = editor.rows()[0].querySelector('[data-field="option"]');
  editor.type(input, 'BOX');
  editor.commit(input);
  assert.ok(await waitFor(() => storage.data.draft.items[0].option === 'BOX' && editor.saveState() === '자동 저장됨', 3000));
  assert.deepEqual(storage.data.draft.items[0].origin, item.origin);
  assert.deepEqual(storage.data.draft.items[0].extracted, item.extracted);
  editor.close();
});

test('P2-2c/4 XLSX 5열 불변: 식별 정보가 있는 추출 품목도 exportRows 는 5열', () => {
  const U = loadUtils();
  const rows = U.exportRows(g(gCart([gSeller([gCard({ code: 9302, name: '[테스트] 풀' })])])).items);
  assert.ok(rows.every(row => row.length === 5));
  assert.deepEqual(rows[0], ['내용', '규격', '단위', '수량', '예상단가']);
});

// ---- 5. 배송 그룹 식별 근거 (§13-18) --------------------------------------------------------------------------
test('P2-2c/5 G마켓: 판매자 영역 배송비 행의 shipping.group 은 판매자 속성·담당 상품 origin 키·근거를 담고, gm-group 순번은 sellerKey 에만 남는다', () => {
  const result = g(gCart([
    gSeller([gCard({ code: 9401, name: '[테스트] A1' }), gCard({ code: 9402, name: '[테스트] A2', inner: gOpt('색상: 빨강') })], { attrs: 'data-seller="A"', fee: '배송비 2,500원' }),
    gSeller([gCard({ code: 9403, name: '[테스트] B1' })], { attrs: 'data-seller="B"', fee: '배송비 3,000원' })
  ]));
  const groups = shippingOf(result).map(item => item.shipping.group);
  assert.deepEqual(groups, [
    { v: 1, mall: 'G마켓', seller: 'attr:data-seller=A', sellerEvidence: 'attr', members: ['goodscode:9401|-|-', 'goodscode:9402|색상: 빨강|-'], memberEvidence: 'seller-row' },
    { v: 1, mall: 'G마켓', seller: 'attr:data-seller=B', sellerEvidence: 'attr', members: ['goodscode:9403|-|-'], memberEvidence: 'seller-row' }
  ]);
  assert.deepEqual(shippingOf(result).map(item => item.sellerKey), ['gm-group-1', 'gm-group-2'], '호환용 순번 유지');
  assert.ok(groups.every(group => !JSON.stringify(group).includes('gm-group')));
});

test('P2-2c/5 G마켓: 배송비 표시를 찾지 못한 미확인 그룹은 seller=null·evidence none·memberEvidence unverified', () => {
  const result = g(gCart([gSeller([gCard({ code: 9411, name: '[테스트] 지우개' })], { attrs: null, fee: null })]));
  const [ship] = shippingOf(result);
  assert.deepEqual(ship.shipping.group, { v: 1, mall: 'G마켓', seller: null, sellerEvidence: 'none', members: ['goodscode:9411|-|-'], memberEvidence: 'unverified' });
});

test('P2-2c/5 11번가: 판매자별 배송비 행의 shipping.group 은 판매자 키·그 판매자 상품 origin 키를 담는다', () => {
  // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): 실제 구조처럼 판매자 영역마다 행 밖 판매자 합계 1개(이 시험 DOM 만) — group.seller 표지는 'delivery_fee_sum:<배송비 요소 키>'
  const withTotal = html => html.replace(/(<span id="delivery_fee_sum_[^"]+">[^<]*<\/span><\/div>)/g, '$1<div class="seller_sum"><span class="total_price"><i class="number">99,999</i>원</span></div>');
  const result = e(withTotal(eCart([
    eSeller([eItem({ seq: 801, product: 7301, name: '[테스트] 펜' }), eItem({ seq: 802, product: 7302, name: '[테스트] 자' })], 's1'),
    eSeller([eItem({ seq: 803, product: 7303, name: '[테스트] 풀', seller: 's2' })], 's2')
  ])));
  assert.deepEqual(shippingOf(result).map(item => item.shipping.group), [
    { v: 1, mall: '11번가', seller: 'delivery_fee_sum:s1', sellerEvidence: 'delivery_fee_sum', members: ['products:7301|-|basket:801', 'products:7302|-|basket:802'], memberEvidence: 'delivery_fee_sum' },
    { v: 1, mall: '11번가', seller: 'delivery_fee_sum:s2', sellerEvidence: 'delivery_fee_sum', members: ['products:7303|-|basket:803'], memberEvidence: 'delivery_fee_sum' }
  ]);
});
