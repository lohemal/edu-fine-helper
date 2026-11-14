// P1-R4 R08 — 정책·예시·안내·예상 문맥과 실제 청구액을 구분한다.
// 실제 G마켓 장바구니 DOM 을 확보하지 못했으므로, 정책 문구가 있는 배송 그룹에서는 어떤 표시도 청구액 근거로 삼지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, shippingOf } = require('./helpers/dom');
const { loadBase } = require('./helpers/dom');
const { cart } = require('./helpers/gmarket-builder');

const selectedShipping = result => shippingOf(result).filter(item => item.selected);
const statusAmount = item => [item.shipping.status, item.totalPrice];
const one = (name, code, extra = {}) => ({ code, name, price: 9000, ...extra });
const sellerWith = (headerHtml, items = [one('풀', 1)], extra = {}) =>
  extract(cart({ sellers: [{ headerHtml, attrs: 'data-seller="A"', items }], ...extra }));
const unknownOnly = result => assert.deepEqual(selectedShipping(result).map(statusAmount), [['unknown', 0]]);

test('R08 음성(Codex 반례): "정책 예시: 선택상품 1개" + "배송비 합계 3,000원"은 청구액이 아니다', () => {
  unknownOnly(sellerWith('<span>50,000원 이상 구매 시 무료배송</span><div><span>정책 예시: 선택상품 1개</span><span>배송비 합계 3,000원</span></div>'));
});
test('R08 음성: "선택상품 2개 기준 배송비 안내 6,000원"', () => {
  unknownOnly(sellerWith('<span>50,000원 이상 구매 시 무료배송</span><div><span>선택상품 2개 기준 배송비 안내</span> <span>6,000원</span></div>', [one('풀', 1), one('가위', 2)]));
});
test('R08 음성: "예상 배송비 합계 3,000원"', () => {
  unknownOnly(sellerWith('<span>50,000원 이상 구매 시 무료배송</span><div><span>선택상품 1개</span> <span>예상 배송비 합계 3,000원</span></div>'));
});
test('R08 음성: 정책 문구 없이도 "예상 배송비 3,000원"·"배송비 기준 3,000원"은 청구액이 아니다', () => {
  unknownOnly(sellerWith('<span class="text__delivery">예상 배송비 3,000원</span>'));
  unknownOnly(sellerWith('<span class="text__delivery">배송비 기준 3,000원</span>'));
});
test('R08 음성: 판매자 선택 수와 전체 선택 수가 우연히 일치해도(전체 요약의 선택상품 1개) 청구액으로 쓰지 않는다', () => {
  const result = extract(cart({ sellers: [
    { headerHtml: '<span>50,000원 이상 구매 시 무료배송</span>', attrs: 'data-seller="A"', items: [one('풀', 1)] },
    { header: '배송비 2,500원', attrs: 'data-seller="B"', items: [one('가위', 2, { checked: false })] }
  ] }).replace('</body>', '<div class="box__total"><span>선택상품 1개</span> <span>배송비 합계 3,000원</span></div></body>'));
  const shipping = selectedShipping(result);
  assert.ok(!shipping.some(item => item.shipping.status === 'paid' && item.totalPrice === 3000), '전체 요약 합계를 판매자 청구액으로 확정');
  assert.deepEqual(shipping.map(statusAmount), [['unknown', 0]]);
});
test('R08 음성: 배송 합계가 갱신 중(aria-busy)인 상태', () => {
  unknownOnly(sellerWith('<span>50,000원 이상 구매 시 무료배송</span><div aria-busy="true"><span>선택상품 1개</span><span>배송비 합계 3,000원</span></div>'));
});
test('R08 음성: 배송정책 영역 안에 청구액처럼 보이는 영역이 중첩된 상태', () => {
  unknownOnly(sellerWith('<div class="box__policy">50,000원 이상 구매 시 무료배송 <div><span>선택상품 1개</span> <span>배송비 합계 3,000원</span></div></div>'));
});
test('R08 음성: 정책 문구가 있으면 "선택상품 N개 · 배송비 합계" 표시 형태가 맞아도 확정하지 않는다(실제 DOM 근거 없음)', () => {
  unknownOnly(sellerWith('<span>50,000원 이상 구매 시 무료배송</span><div><span>선택상품 1개</span><span>배송비 합계 3,000원</span></div>'));
  unknownOnly(sellerWith('<span>기본 배송비 3,000원 · 50,000원 이상 구매 시 무료</span><div><span>선택상품 1개</span><span>배송비 합계 무료</span></div>'));
});

// ---- 기존 정상 추출 유지 ------------------------------------------------------------
test('R08 긍정: 조건·정책 문구가 없는 "배송비 3,000원" / "배송비 합계 3,000원" / "배송비 무료"는 그대로', () => {
  const paid = extract(cart({ sellers: [{ header: '배송비 3,000원', attrs: 'data-seller="A"', items: [one('풀', 1)] }] }));
  assert.deepEqual(selectedShipping(paid).map(statusAmount), [['paid', 3000]]);
  const total = extract(cart({ sellers: [{ header: '배송비 합계 3,000원', attrs: 'data-seller="A"', items: [one('풀', 1)] }] }));
  assert.deepEqual(selectedShipping(total).map(statusAmount), [['paid', 3000]]);
  const free = extract(cart({ sellers: [{ header: '배송비 무료', attrs: 'data-seller="A"', items: [one('풀', 1)] }] }));
  assert.equal(shippingOf(free).length, 0);
});
test('R08 파서: 비청구 문맥(정책·예시·안내·기준·예상·참고)이 있으면 정책으로 분류한다', () => {
  const B = loadBase();
  for (const text of ['정책 예시: 배송비 3,000원', '배송비 안내 3,000원', '예상 배송비 3,000원', '참고: 배송비 3,000원', '2개 기준 배송비 6,000원']) {
    const parsed = B.parseShipping(text);
    assert.equal(parsed.status, 'unknown', text);
    assert.equal(parsed.policy, true, text);
  }
  assert.equal(B.parseShipping('배송비 3,000원').status, 'paid');
  assert.equal(B.parseShipping('배송비 무료').status, 'free');
  assert.equal(B.parseShipping('최소 주문금액 10,000원 · 배송비 무료').status, 'free');
});
