// P1-R3 R08 — CSS 클래스명을 청구액 근거로 쓰지 않는다. 청구액은 "합계·청구액을 뜻하는 표시 문구" +
// "그 영역에 표시된 선택 상품 수 = 실제 체크된 상품 수"가 함께 확인될 때만 확정한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, shippingOf, productsOf } = require('./helpers/dom');
const { cart } = require('./helpers/gmarket-builder');

const selectedShipping = result => shippingOf(result).filter(item => item.selected);
const statusAmount = item => [item.shipping.status, item.totalPrice];
const one = (name, code, extra = {}) => ({ code, name, price: 9000, ...extra });
const POLICY = '<span class="policy-text">50,000원 이상 구매 시 무료배송</span>';
const sellerWith = (headerHtml, items = [one('풀', 1)]) => extract(cart({ sellers: [{ headerHtml, attrs: 'data-seller="A"', items }] }));

// ---- 필수 음성 테스트 ------------------------------------------------------------
for (const className of ['policy-total', 'policy-sum', 'policy-charge', 'condition-sum', 'charge-policy']) {
  test(`R08 음성: class="${className}" 의 "배송비 3,000원"은 청구액 근거가 아니다 → unknown`, () => {
    const result = sellerWith(`${POLICY} <span class="${className}">배송비 3,000원</span>`);
    assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
  });
  test(`R08 음성: id 에 ${className} 가 있어도 청구액 근거가 아니다 → unknown`, () => {
    const result = sellerWith(`${POLICY} <span id="${className}-1">배송비 3,000원</span>`);
    assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
  });
}
test('R08 음성: 정책 설명과 같은 금액의 "배송비 합계"라도 선택 상품 범위 표시가 없으면 unknown', () => {
  const result = sellerWith('<span class="policy-text">배송비 3,000원 (5만원 이상 무료)</span> <span>배송비 합계 3,000원</span>');
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
});
test('R08 음성: 정책 문구의 무료와 별도 "배송비 무료" 표시만으로는 무료를 확정하지 않는다', () => {
  const result = sellerWith('<span class="policy-text">기본 배송비 3,000원 · 50,000원 이상 구매 시 무료</span> <span class="text__delivery">배송비 무료</span>');
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
});
test('R08 음성: 전체 배송비 합계와 판매자별 배송비가 함께 표시돼도 합계를 별도 품목으로 중복 계산하지 않는다', () => {
  const result = extract(cart({ sellers: [
    { headerHtml: `${POLICY} <span class="policy-total">배송비 3,000원</span>`, attrs: 'data-seller="A"', items: [one('풀', 1)] },
    { header: '배송비 2,500원', attrs: 'data-seller="B"', items: [one('가위', 2)] }
  ], aside: '5,500원' }));
  const shipping = selectedShipping(result);
  assert.ok(!shipping.some(item => item.totalPrice === 5500), '전체 합계가 품목으로 들어감');
  assert.deepEqual(shipping.map(statusAmount).sort(), [['paid', 2500], ['unknown', 0]]);
});
test('R08 음성: 선택 해제 상품이 포함된 합계(표시된 선택 상품 수 ≠ 실제 체크 수)는 unknown', () => {
  const headerHtml = `${POLICY} <div class="box__summary"><span>선택상품 2개</span> <span>배송비 합계 3,000원</span></div>`;
  const result = sellerWith(headerHtml, [one('풀', 1), one('가위', 2, { checked: false })]);
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
});
test('R08 음성: 아직 갱신되지 않은 합계(aria-busy="true")는 unknown', () => {
  const headerHtml = `${POLICY} <div class="box__summary" aria-busy="true"><span>선택상품 1개</span> <span>배송비 합계 3,000원</span></div>`;
  assert.deepEqual(selectedShipping(sellerWith(headerHtml)).map(statusAmount), [['unknown', 0]]);
});
test('R08 음성: 체크 해제 직후 합계가 이전 선택 수(2개)를 표시하면 오래된 값으로 보고 unknown', () => {
  const headerHtml = `${POLICY} <div class="box__summary"><span>2개 상품 선택</span> <span>배송비 합계 6,000원</span></div>`;
  const result = sellerWith(headerHtml, [one('풀', 1), one('가위', 2, { checked: false })]);
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
});

// ---- 필수 긍정 테스트 ------------------------------------------------------------
test('R08 긍정: 조건 없는 "배송비 3,000원"은 paid', () => {
  const result = extract(cart({ sellers: [{ header: '배송비 3,000원', attrs: 'data-seller="A"', items: [one('풀', 1)] }] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['paid', 3000]]);
});
test('R08 긍정: 조건 없는 "배송비 무료"는 free (배송비 품목 없음)', () => {
  const result = extract(cart({ sellers: [{ header: '배송비 무료', attrs: 'data-seller="A"', items: [one('풀', 1)] }] }));
  assert.equal(shippingOf(result).length, 0);
});
// P1-R4 기대값 수정: "선택상품 N개 · 배송비 합계" 형태의 문구는 정책 예시에서도 똑같이 나타난다(Codex 반례).
// 실제 G마켓 DOM 에서 이 형태가 청구액 영역이라는 근거를 확보하지 못했으므로, 정책 문구가 있는 배송 그룹은
// 어떤 표시가 있어도 청구액을 확정하지 않는다 → unknown (gmarket-r4.test.js).
test('R08: 정책 문구가 있으면 "선택상품 1개 · 배송비 합계 3,000원"(선택 수 일치)이어도 unknown', () => {
  const headerHtml = `${POLICY} <div class="box__summary"><span>선택상품 1개</span> <span>배송비 합계 3,000원</span></div>`;
  assert.deepEqual(selectedShipping(sellerWith(headerHtml)).map(statusAmount), [['unknown', 0]]);
});
test('R08: 정책 문구가 있으면 선택 수가 일치하는 "배송비 합계 무료"도 무료로 확정하지 않는다 (P1-R4 기대값 수정)', () => {
  const headerHtml = `<span class="policy-text">기본 배송비 3,000원 · 50,000원 이상 구매 시 무료</span> <div class="box__summary"><span>선택상품 1개</span> <span>배송비 합계 무료</span></div>`;
  assert.deepEqual(selectedShipping(sellerWith(headerHtml)).map(statusAmount), [['unknown', 0]]);
});
test('R08: 일부만 체크하고 표시된 선택 수가 일치해도 정책 문구가 있으면 unknown (P1-R4 기대값 수정)', () => {
  const headerHtml = `${POLICY} <div class="box__summary"><span>선택상품 1개</span> <span>배송비 합계 3,000원</span></div>`;
  const result = sellerWith(headerHtml, [one('풀', 1), one('가위', 2, { checked: false })]);
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);
});
test('R08 긍정: 여러 판매자의 독립 배송비는 각각 paid', () => {
  const result = extract(cart({ sellers: [
    { header: '배송비 3,000원', attrs: 'data-seller="A"', items: [one('풀', 1)] },
    { header: '배송비 2,500원', attrs: 'data-seller="B"', items: [one('가위', 2)] },
    { header: '배송비 4,000원', attrs: 'data-seller="C"', items: [one('자', 3)] }
  ] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount), [['paid', 3000], ['paid', 2500], ['paid', 4000]]);
});
test('R08 긍정: 기존 묶음배송·개별배송 처리는 그대로 유지된다', () => {
  const result = extract(cart({ sellers: [{ label: '묶음배송', attrs: 'data-seller="A"', items: [
    one('풀', 1, { card: '개별배송 배송비 4,000원' }),
    one('가위', 2, { card: '배송비 3,000원' }),
    one('자', 3, { card: '배송비 3,000원' })
  ] }] }));
  assert.deepEqual(selectedShipping(result).map(statusAmount).sort(), [['paid', 3000], ['paid', 4000]]);
  assert.equal(productsOf(result).length, 3);
});
