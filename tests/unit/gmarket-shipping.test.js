// G마켓 배송비 추출 재현 테스트 (CASE-G01 ~ G04) 및 회귀 테스트
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractFixture, readFixture, extract, shippingOf, productsOf } = require('./helpers/dom');

const selectedShipping = result => shippingOf(result).filter(item => item.selected);

test('CASE-G01: 무료배송 기준금액 50,000원을 배송비로 오인하지 않는다', () => {
  const result = extractFixture('gmarket-G01-threshold.html');
  const shipping = selectedShipping(result);
  assert.equal(shipping.length, 1, '배송비 품목은 1개여야 함');
  assert.equal(shipping[0].totalPrice, 3000);
  assert.equal(shipping[0].shipping?.status, 'paid');
  assert.ok(!shipping.some(item => item.totalPrice === 50000), '기준금액이 배송비로 추출됨');
  assert.equal(productsOf(result).length, 1);
  assert.equal(productsOf(result)[0].totalPrice, 24600);
  assert.equal(productsOf(result)[0].quantity, 2);
});

test('CASE-G02: 조건부 무료배송 판매자와 일반 유료배송 판매자의 배송비를 모두 추출한다', () => {
  const result = extractFixture('gmarket-G02-mixed-sellers.html');
  const amounts = selectedShipping(result).map(item => item.totalPrice).sort((a, b) => a - b);
  assert.deepEqual(amounts, [2500, 3000], '판매자 A 3,000원 + 판매자 B 2,500원, 중복·누락 없음');
  assert.ok(!shippingOf(result).some(item => item.totalPrice === 5500), '전체 결제 요약 배송비(5,500원)가 품목으로 들어감');
  assert.ok(selectedShipping(result).every(item => item.shipping?.status === 'paid'));
  const keys = new Set(selectedShipping(result).map(item => item.sellerKey));
  assert.equal(keys.size, 2, '판매자 그룹 키가 서로 달라야 함');
  assert.equal(productsOf(result).length, 3);
});

test('CASE-G03: 선택 해제된 판매자 B의 배송비는 제외한다', () => {
  const result = extractFixture('gmarket-G03-partial-select.html');
  const amounts = selectedShipping(result).map(item => item.totalPrice);
  assert.deepEqual(amounts, [3000], '판매자 A 배송비만 선택 상태여야 함');
  const unselectedProduct = productsOf(result).find(item => /스테이플러/.test(item.name));
  assert.ok(unselectedProduct, '선택 해제된 상품도 추출 결과에는 포함(selected=false)');
  assert.equal(unselectedProduct.selected, false);
});

test('CASE-G04: 배송비 정보가 없으면 0원으로 확정하지 않고 unknown 상태로 처리한다', () => {
  const result = extractFixture('gmarket-G04-no-shipping-info.html');
  const shipping = selectedShipping(result);
  assert.equal(shipping.length, 1, '확인 필요 배송비 품목이 1개 있어야 함');
  assert.equal(shipping[0].shipping?.status, 'unknown');
  assert.ok(!shipping.some(item => item.shipping?.status === 'free'), '추출 실패를 무료배송으로 처리함');
  assert.ok(!shipping.some(item => item.shipping?.status === 'paid'));
});

test('회귀: 무료배송 판매자는 배송비 품목을 만들지 않고, 묶음배송은 한 번만 계산한다', () => {
  const result = extractFixture('gmarket-G05-free-and-bundle.html');
  const shipping = selectedShipping(result);
  assert.deepEqual(shipping.map(item => item.totalPrice), [3000], '묶음배송 3,000원 1건만');
  assert.equal(shipping[0].shipping?.status, 'paid');
  assert.ok(!shipping.some(item => item.shipping?.status === 'unknown'), '명확한 무료배송이 unknown 으로 남음');
  assert.equal(productsOf(result).length, 3);
});

test('회귀: 기존 fixture(옵션 다중 행)는 옵션 행 수만큼 품목이 나뉜다', () => {
  const result = extractFixture('../gmarket-multi-option.html');
  const products = productsOf(result);
  assert.equal(products.length, 3);
  assert.deepEqual(products.map(item => item.quantity), [1, 2, 3]);
  assert.deepEqual(products.map(item => item.totalPrice), [1650, 3300, 4950]);
  assert.ok(products.every(item => /크리스마스 카드만들기/.test(item.name)));
});

test('회귀: README 사례 — "50,000원 이상 구매 시 무료 3,000원"은 3,000원, "… 무료 무료배송"은 무료', () => {
  const page = (deliveryText) => readFixture('gmarket-G01-threshold.html')
    .replace('배송비 3,000원 무료배송 (50,000원 이상)', deliveryText);
  const paid = extract(page('배송비 50,000원 이상 구매 시 무료 3,000원'));
  assert.deepEqual(selectedShipping(paid).map(item => item.totalPrice), [3000]);
  const free = extract(page('배송비 50,000원 이상 구매 시 무료 무료배송'));
  assert.equal(selectedShipping(free).length, 0, '무료배송은 품목으로 만들지 않음');
});

test('G마켓: 배송비 행에 금액 후보가 여러 개라 판단할 수 없으면 unknown 으로 남긴다', () => {
  const page = readFixture('gmarket-G01-threshold.html')
    .replace('배송비 3,000원 무료배송 (50,000원 이상)', '배송비 3,000원 / 도서산간 5,000원 추가');
  const result = extract(page);
  const shipping = selectedShipping(result);
  // 명시적으로 "배송비 3,000원"이 라벨과 붙어 있으므로 3,000원을 채택하되, 그 외 금액은 무시한다.
  assert.deepEqual(shipping.map(item => item.totalPrice), [3000]);
  const ambiguous = extract(readFixture('gmarket-G01-threshold.html')
    .replace('배송비 3,000원 무료배송 (50,000원 이상)', '배송비 안내: 2,500원 또는 3,000원'));
  assert.equal(selectedShipping(ambiguous)[0]?.shipping?.status, 'unknown');
  assert.equal(selectedShipping(ambiguous)[0]?.totalPrice, 0);
});
