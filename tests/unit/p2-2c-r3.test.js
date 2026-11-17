// P2-2c-R3 — P2CR2-C1-NEST: 중첩 행 컨테이너의 완전 판독 오판(Codex P2-2c-R2 검증 §8·§10-5·§11).
// 원칙(사용자 지시): 신뢰할 수 있는 행 경계가 확인되지 않으면 완전 판독(complete=true)을 허용하지 않는다.
// 모든 DOM 은 합성 DOM 이다. 운영 G마켓·11번가 DOM 의 행 경계는 미검증(G0).
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, extractFixture, ELEVENST } = require('./helpers/dom');

const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const productsOf = result => result.items.filter(item => item.name !== '배송비');
const e = html => extract(html, ELEVENST);
const g = html => extract(html);

const eRowBody = ({ seq, product, name, price = '3,000', seller = 's1' }) => `<input type="checkbox" checked>
  <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='{"basket_sequence":"${seq}","content_name":"${name}"}'>${name}</a></div>
  <input class="input_count_modify" name="qty_${seq}" value="1" data-log-body='{"basket_sequence":"${seq}","order_quantity":"1"}'>
  <div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div>`;
const eRow = opts => `<li class="prd_item">${eRowBody(opts)}</li>`;
const eSeller = (rows, seller = 's1') => `<div class="seller_box"><ul>${rows.join('')}</ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">2,500원</span></div></div>`;
const LOADING_11 = '<div class="prd_item"><input type="checkbox" checked><div class="prd_name">[테스트] 두 번째 상품 정보를 불러오는 중</div></div>';

// ---- 재현: 11번가 중첩 행 ------------------------------------------------------------------------------------
test('P2CR2-C1-NEST 11번가: 정상 .prd_item 안에 미인식(로딩) .prd_item 이 중첩되면 완전 판독 아님', () => {
  const result = e(page(eSeller([`<li class="prd_item">${eRowBody({ seq: 1, product: 1, name: '[테스트] A' })}${LOADING_11}</li>`])));
  assert.deepEqual(productsOf(result).map(item => item.name), ['[테스트] A'], '전제: A 만 추출');
  assert.equal(result.coverage.complete, false, `중첩 미인식 행이 있는데 complete=true: ${JSON.stringify(result.coverage)}`);
  assert.equal(result.coverage.rowEvidence, 'insufficient');
});

test('P2CR2-C1-NEST 11번가: 정상 행 두 개를 감싼 판매자 묶음에 .prd_item 클래스가 붙어 있으면(경계 모호) 완전 판독 아님', () => {
  const result = e(page(`<div class="seller_box prd_item"><ul>${eRow({ seq: 2, product: 2, name: '[테스트] A' })}${eRow({ seq: 3, product: 3, name: '[테스트] B' })}</ul><div class="delivery"><span id="delivery_fee_sum_s1">2,500원</span></div></div>`));
  assert.equal(productsOf(result).length, 2, '전제: 두 상품 추출');
  assert.equal(result.coverage.complete, false, JSON.stringify(result.coverage));
  assert.equal(result.coverage.rowEvidence, 'insufficient');
});

test('P2CR2-C1-NEST 11번가: 정상 행 안에 정상 행이 중첩되어도(두 상품 모두 읽힘) 행 경계를 신뢰할 수 없어 완전 판독 아님', () => {
  const result = e(page(eSeller([`<li class="prd_item">${eRowBody({ seq: 4, product: 4, name: '[테스트] A' })}<div class="prd_item">${eRowBody({ seq: 5, product: 5, name: '[테스트] B' })}</div></li>`])));
  assert.equal(result.coverage.complete, false, JSON.stringify(result.coverage));
});

// ---- 정상 대조 -----------------------------------------------------------------------------------------------
test('P2CR2-C1-NEST 대조 11번가: 중첩 없는 정상 다행 장바구니(판매자 2곳·3행)는 complete=true', () => {
  const result = e(page(eSeller([eRow({ seq: 10, product: 10, name: '[테스트] A' }), eRow({ seq: 11, product: 11, name: '[테스트] B' })], 's1')
    + eSeller([eRow({ seq: 12, product: 12, name: '[테스트] C', seller: 's2' })], 's2')));
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage));
  assert.equal(result.coverage.cards, 3);
  assert.equal(result.coverage.rowEvidence, 'quantity-controls');
});

test('P2CR2-C1-NEST 대조 11번가: 기존 fixture E01·E02·E03·P21 은 complete=true 유지', () => {
  for (const name of ['elevenst-E01-underscore-key.html', 'elevenst-E02-missing-delivery.html', 'elevenst-E03-multi-seller.html', 'elevenst-P21-option.html']) {
    const c = extractFixture(name, ELEVENST).coverage;
    assert.equal(c.complete, true, `${name}: ${JSON.stringify(c)}`);
  }
});

test('P2CR2-C1-NEST 대조 11번가: 형제 로딩 행(P2CR-C1)은 계속 완전 판독 아님', () => {
  const result = e(page(eSeller([eRow({ seq: 20, product: 20, name: '[테스트] A' }), LOADING_11.replace(/div/g, 'li')])));
  assert.equal(result.coverage.complete, false);
});

// ---- G마켓 점검 ----------------------------------------------------------------------------------------------
const gCardBody = (code, name) => `<input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${code}">${name}</a><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">3,000원</span></div>`;
const gWrap = cards => page(`<div class="box__cart"><div class="box__seller-group" data-seller="A"><div class="box__seller-info"><span class="text__delivery">배송비 2,500원</span></div><ul>${cards}</ul></div></div>`);
const LOADING_G = '<div class="cart--basket_item"><span>[테스트] 두 번째 상품 정보를 불러오는 중</span></div>';

test('P2CR2-C1-NEST G마켓: 정상 카드(li.cart--basket_item) 안에 미인식 카드(.cart--basket_item)가 중첩되면 완전 판독 아님', () => {
  const result = g(gWrap(`<li class="cart--basket_item">${gCardBody(801, '[테스트] A')}${LOADING_G}</li>`));
  assert.deepEqual(productsOf(result).map(item => item.name), ['[테스트] A'], '전제: A 만 추출');
  assert.equal(result.coverage.complete, false, JSON.stringify(result.coverage));
});

test('P2CR2-C1-NEST 대조 G마켓: 중첩 없는 정상 카드·옵션별 행 카드·기존 fixture 는 complete=true 유지', () => {
  const plainCards = g(gWrap(`<li class="cart--basket_item">${gCardBody(811, '[테스트] A')}</li><li class="cart--basket_item">${gCardBody(812, '[테스트] B')}</li>`));
  assert.equal(plainCards.coverage.complete, true, JSON.stringify(plainCards.coverage));
  for (const name of ['gmarket-G02-mixed-sellers.html', 'gmarket-P21-options.html', '../gmarket-multi-option.html']) {
    assert.equal(extractFixture(name).coverage.complete, true, name);
  }
});

test('P2CR2-C1-NEST 대조 G마켓: 카드 안의 일반 목록(li, 카드 클래스 아님)은 중첩 행으로 보지 않는다', () => {
  const result = g(gWrap(`<li class="cart--basket_item">${gCardBody(821, '[테스트] A')}<ul class="list__benefit"><li>무료반품</li><li>오늘출발</li></ul></li>`));
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage));
});
