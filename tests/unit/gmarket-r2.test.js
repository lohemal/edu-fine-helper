// P1-R2 경계 테스트 — R08 배송 정책/청구액 분리, R09 묶음·개별 혼합, R11 일부 선택과 합계 배송비
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, extractFixture, readFixture, ELEVENST, shippingOf, productsOf } = require('./helpers/dom');
const { SELLER_TOTAL_HTML, withSellerTotals } = require('./helpers/elevenst-real-cart');
const { cart } = require('./helpers/gmarket-builder');

const selectedShipping = result => shippingOf(result).filter(item => item.selected);
const shippingFor = (result, name) => {
  const product = productsOf(result).find(item => item.name === name);
  assert.ok(product, `상품 없음: ${name}`);
  return shippingOf(result).find(item => item.sellerKey === product.sellerKey);
};
const statusAmount = item => [item.shipping.status, item.totalPrice];
const one = (name, code, extra = {}) => ({ code, name, price: 9000, ...extra });

// ---- R08: 배송 정책 문구 vs 실제 청구 배송비 -----------------------------------
test('R08: 정책 문구만 있으면(배송비 3,000원 (50,000원 이상 무료)) 청구액을 확정하지 않고 후보만 근거로 남긴다', () => {
  const result = extract(cart({ sellers: [{ header: '배송비 3,000원 (50,000원 이상 무료)', attrs: 'data-seller="A"', items: [one('풀', 1)] }] }));
  const [shipping] = selectedShipping(result);
  assert.deepEqual(statusAmount(shipping), ['unknown', 0]);
  assert.match(shipping.shipping.evidence, /3,000원/, '후보 금액은 근거로 표시');
  assert.doesNotMatch(shipping.shipping.evidence, /판매자/, '근거에 판매자명 등 원문 전체를 남기지 않음');
});
for (const header of ['50,000원 미만 3,000원', '50,000원 이상 무료 / 미만 3,000원', '배송비 3,000원 / 도서산간 5,000원 추가']) {
  test(`R08: "${header}" 는 적용 조건을 알 수 없으므로 unknown`, () => {
    const result = extract(cart({ sellers: [{ header, attrs: 'data-seller="A"', items: [one('풀', 1)] }] }));
    assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
  });
}
// P1-R3 기대값 수정: 클래스명(text__delivery-total)은 청구액 근거가 아니다(Codex R08 반례: policy-total 등).
// 청구액은 "배송비 합계" 등 표시 문구 + 선택 상품 수 일치가 함께 확인될 때만 확정한다 → 이 DOM 은 unknown.
// 긍정 사례는 gmarket-r3.test.js 의 "선택상품 1개 · 배송비 합계 3,000원" 테스트로 옮겼다.
test('R08: 정책 문구와 별도 요소가 클래스명만 합계(text__delivery-total)이면 청구액으로 쓰지 않는다', () => {
  const headerHtml = '<span class="text__policy">50,000원 이상 구매 시 무료배송</span> <span class="text__delivery-total">배송비 3,000원</span>';
  const result = extract(cart({ sellers: [{ headerHtml, attrs: 'data-seller="A"', items: [one('풀', 1)] }] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
});
test('R08: 정책 금액과 같은 일반 표시만 있으면(기본 배송비인지 청구액인지 불명) unknown', () => {
  const headerHtml = '<span class="text__policy">50,000원 이상 구매 시 무료배송</span> <span class="text__delivery">배송비 3,000원</span>';
  const result = extract(cart({ sellers: [{ headerHtml, attrs: 'data-seller="A"', items: [one('풀', 1)] }] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
});
// P1-R3 기대값 수정: 정책 옆의 별도 "배송비 무료" 표시가 현재 선택 상품 기준으로 계산된 값인지 확인할 근거가 없다
// (일부 선택 해제 후 갱신 전 값일 수 있음) → unknown. 선택 수가 일치하는 "배송비 합계 무료"만 free (gmarket-r3).
test('R08: 정책은 유료인데 별도 표시가 "배송비 무료"여도 선택 범위 근거가 없으면 unknown', () => {
  const headerHtml = '<span class="text__policy">기본 배송비 3,000원 · 50,000원 이상 구매 시 무료</span> <span class="text__delivery">배송비 무료</span>';
  const result = extract(cart({ sellers: [{ headerHtml, attrs: 'data-seller="A"', items: [one('풀', 1)] }] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
});
test('R08: 조건부 판매자와 일반 유료배송 판매자가 섞여도 일반 유료배송은 그대로 paid', () => {
  const result = extract(cart({ sellers: [
    { header: '배송비 3,000원 (50,000원 이상 무료)', attrs: 'data-seller="A"', items: [one('풀', 1)] },
    { header: '배송비 2,500원', attrs: 'data-seller="B"', items: [one('가위', 2)] },
    { header: '배송비 무료', attrs: 'data-seller="C"', items: [one('자', 3)] }
  ] }));
  assert.deepEqual(statusAmount(shippingFor(result, '풀')), ['unknown', 0]);
  assert.deepEqual(statusAmount(shippingFor(result, '가위')), ['paid', 2500]);
  assert.equal(shippingFor(result, '자'), undefined, '무료배송 판매자는 배송비 품목 없음');
});
test('R08: 카드 하단 배송비도 정책 문구면 unknown', () => {
  const result = extract(cart({ sellers: [{ attrs: 'data-seller="A"', items: [one('풀', 1, { card: '배송비 3,000원 (5만원 이상 무료)' })] }] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
});
test('R08: 11번가 판매자 배송비 요소에 조건 문구가 함께 있으면 unknown (같은 안전 기준)', () => {
  const html = `<!doctype html><html><body><div class="seller_box"><ul><li class="prd_item"><input type="checkbox" checked>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/1" name="풀" data-log-body='{"basket_sequence":"1"}'>풀</a></div>
    <input class="input_count_modify" name="qty_1" value="1" data-log-body='{"basket_sequence":"1","order_quantity":"1"}'>
    <div id="price_box_s1_sale_price"><i class="number">9,000</i>원</div></li></ul>
    <div class="delivery"><span id="delivery_fee_sum_s1">3,000원 (5만원 이상 무료)</span></div>${SELLER_TOTAL_HTML}</div></body></html>`;
  const result = extract(html, ELEVENST);
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
  // 일반 금액만 있는 기존 사례는 그대로 paid
  // 시험 전제 보정(2026-12-05 사용자 승인 A군): 판매자 영역마다 행 밖 판매자 합계(.total_price) 1개 — fixture 는 메모리에서만 보정, 기대값 무변경
  assert.deepEqual(selectedShipping(extract(withSellerTotals(readFixture('elevenst-E01-underscore-key.html')), ELEVENST)).map(statusAmount), [['paid', 2500]]);
});

// ---- R09: 묶음배송·개별배송 혼합 ---------------------------------------------------
const seller = (items, extra = {}) => ({ attrs: 'data-seller="A"', items, ...extra });
test('R09: 같은 판매자의 개별배송 상품과 묶음배송 상품은 합치지 않는다 (3,000원 + 3,000원)', () => {
  const result = extract(cart({ sellers: [seller([
    one('풀', 1, { card: '개별배송 배송비 3,000원' }),
    one('가위', 2, { card: '묶음배송 배송비 3,000원' })
  ])] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['paid', 3000], ['paid', 3000]]);
  assert.notEqual(shippingFor(result, '풀').id, shippingFor(result, '가위').id);
});
test('R09: 개별배송 1개 + 묶음배송 2개 → 개별 3,000원 + 묶음 3,000원 1회', () => {
  const result = extract(cart({ sellers: [seller([
    one('풀', 1, { card: '개별배송 배송비 3,000원' }),
    one('가위', 2, { card: '묶음배송 배송비 3,000원' }),
    one('자', 3, { card: '묶음배송 배송비 3,000원' })
  ])] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['paid', 3000], ['paid', 3000]]);
  assert.equal(shippingFor(result, '가위').id, shippingFor(result, '자').id, '묶음 상품은 같은 배송비');
  assert.notEqual(shippingFor(result, '풀').id, shippingFor(result, '가위').id);
});
test('R09: 판매자 영역 "묶음배송" 표시 + 일부 카드만 "개별배송" → 개별 상품만 분리', () => {
  const result = extract(cart({ sellers: [seller([
    one('풀', 1, { card: '개별배송 배송비 4,000원' }),
    one('가위', 2, { card: '배송비 3,000원' }),
    one('자', 3, { card: '배송비 3,000원' })
  ], { label: '묶음배송' })] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount).sort(), [['paid', 3000], ['paid', 4000]]);
});
test('R09: 동일 판매자 개별배송 여러 건은 각각 계산한다', () => {
  const result = extract(cart({ sellers: [seller([
    one('풀', 1, { card: '개별배송 배송비 3,000원' }),
    one('가위', 2, { card: '개별배송 배송비 3,000원' }),
    one('자', 3, { card: '개별배송 배송비 2,500원' })
  ])] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['paid', 3000], ['paid', 3000], ['paid', 2500]]);
});
test('R09: "묶음배송 불가"는 묶음 근거가 아니라 개별배송 근거다', () => {
  const result = extract(cart({ sellers: [seller([
    one('풀', 1, { card: '묶음배송 불가 · 배송비 3,000원' }),
    one('가위', 2, { card: '묶음배송 불가 · 배송비 3,000원' })
  ])] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['paid', 3000], ['paid', 3000]]);
});
test('R09: 개별배송을 분리한 뒤 남은 상품이 여럿인데 묶음 근거가 없으면 unknown', () => {
  const result = extract(cart({ sellers: [seller([
    one('풀', 1, { card: '개별배송 배송비 3,000원' }),
    one('가위', 2, { card: '배송비 3,000원' }),
    one('자', 3, { card: '배송비 3,000원' })
  ])] }));
  assert.deepEqual(statusAmount(shippingFor(result, '풀')), ['paid', 3000]);
  assert.deepEqual(statusAmount(shippingFor(result, '가위')), ['unknown', 0]);
  assert.equal(shippingFor(result, '가위').id, shippingFor(result, '자').id);
});

// ---- R11: 일부 선택과 합계 배송비 ---------------------------------------------------
test('R11: 상품 A 선택·B 해제 상태에서 전체 배송비 합계 5,500원만 있으면 확정하지 않는다', () => {
  const result = extract(cart({ sellers: [
    { attrs: 'data-seller="A"', items: [one('풀', 1)] },
    { attrs: 'data-seller="B"', items: [one('가위', 2, { checked: false })] }
  ], aside: '5,500원' }));
  const shipping = selectedShipping(result);
  assert.equal(shipping.filter(item => item.shipping.status === 'paid').length, 0, '합계 5,500원을 paid 로 확정함');
  assert.deepEqual(shipping.map(statusAmount), [['unknown', 0]]);
  assert.match(shipping[0].shipping.evidence, /선택/);
});
test('R11: 판매자 구분 근거가 없는 장바구니에서도 일부 선택 시 합계 배송비는 unknown', () => {
  const result = extract(cart({ sellers: [{ wrap: false, items: [one('풀', 1), one('가위', 2, { checked: false })] }], aside: '5,500원' }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
});
test('R11: 같은 판매자 영역 배송비라도 일부 상품만 선택되고 묶음 근거가 없으면 unknown', () => {
  const result = extract(cart({ sellers: [{ header: '배송비 6,000원', attrs: 'data-seller="A"', items: [one('풀', 1), one('가위', 2, { checked: false })] }] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
});
test('R11: 묶음배송 근거가 있는 판매자 배송비는 일부 선택이어도 1회 배송비로 유지한다', () => {
  const result = extract(cart({ sellers: [{ header: '묶음배송 | 배송비 3,000원', attrs: 'data-seller="A"', items: [one('풀', 1), one('가위', 2, { checked: false })] }] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['paid', 3000]]);
});
test('R11: 모든 상품이 선택되어 있으면 전체 합계 배송비를 그대로 사용한다 (기존 동작 유지)', () => {
  const result = extract(cart({ sellers: [
    { attrs: 'data-seller="A"', items: [one('풀', 1)] },
    { attrs: 'data-seller="B"', items: [one('가위', 2)] }
  ], aside: '5,500원' }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['paid', 5500]]);
});
test('R11: 선택 해제 판매자의 배송비는 포함하지 않는다', () => {
  const result = extract(cart({ sellers: [
    { header: '배송비 3,000원', attrs: 'data-seller="A"', items: [one('풀', 1)] },
    { header: '배송비 2,500원', attrs: 'data-seller="B"', items: [one('가위', 2, { checked: false })] }
  ], aside: '5,500원' }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['paid', 3000]]);
});
