// G마켓 배송비 추출 재현 테스트 (CASE-G01 ~ G04) 및 회귀 테스트
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractFixture, readFixture, extract, shippingOf, productsOf } = require('./helpers/dom');

const selectedShipping = result => shippingOf(result).filter(item => item.selected);

test('CASE-G01: 무료배송 기준금액 50,000원을 배송비로 오인하지 않는다', () => {
  const result = extractFixture('gmarket-G01-threshold.html');
  const shipping = selectedShipping(result);
  assert.equal(shipping.length, 1, '배송비 품목은 1개여야 함');
  // P1-R08 기대값 수정: "배송비 3,000원 무료배송 (50,000원 이상)"은 배송 정책 문구다.
  // 현재 구매금액이 조건을 충족하는지 확인하지 않았으므로 3,000원도 확정하지 않고 후보로만 남긴다.
  assert.equal(shipping[0].totalPrice, 0);
  assert.equal(shipping[0].shipping?.status, 'unknown');
  assert.match(shipping[0].shipping.evidence, /3,000원/);
  assert.ok(!shipping.some(item => item.totalPrice === 50000), '기준금액이 배송비로 추출됨');
  assert.equal(productsOf(result).length, 1);
  assert.equal(productsOf(result)[0].totalPrice, 24600);
  assert.equal(productsOf(result)[0].quantity, 2);
});

test('CASE-G02: 조건부 무료배송 판매자와 일반 유료배송 판매자의 배송비를 모두 추출한다', () => {
  const result = extractFixture('gmarket-G02-mixed-sellers.html');
  const amounts = selectedShipping(result).map(item => item.totalPrice).sort((a, b) => a - b);
  // P1-R08 기대값 수정: 판매자 A "배송비 3,000원 (50,000원 이상 구매 시 무료)"는 정책 문구 → unknown(0원),
  // 판매자 B 일반 유료배송 2,500원은 paid. 판매자별 1건씩, 중복·누락 없음.
  assert.deepEqual(amounts, [0, 2500]);
  assert.ok(!shippingOf(result).some(item => item.totalPrice === 5500), '전체 결제 요약 배송비(5,500원)가 품목으로 들어감');
  assert.deepEqual(selectedShipping(result).map(item => item.shipping?.status).sort(), ['paid', 'unknown']);
  const keys = new Set(selectedShipping(result).map(item => item.sellerKey));
  assert.equal(keys.size, 2, '판매자 그룹 키가 서로 달라야 함');
  assert.equal(productsOf(result).length, 3);
});

test('CASE-G03: 선택 해제된 판매자 B의 배송비는 제외한다', () => {
  const result = extractFixture('gmarket-G03-partial-select.html');
  const amounts = selectedShipping(result).map(item => item.totalPrice);
  // P1-R08 기대값 수정: 판매자 A 는 조건부 정책 문구 → unknown(0원). 판매자 B(선택 해제) 배송비는 제외.
  assert.deepEqual(amounts, [0], '판매자 A 배송비만 선택 상태여야 함');
  assert.deepEqual(selectedShipping(result).map(item => item.shipping?.status), ['unknown']);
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

// P1-R08 기대값 수정: 두 문구 모두 조건 문구가 함께 있어 현재 청구액(3,000원/무료)을 확정할 수 없음 → unknown
test('회귀: README 사례 — "50,000원 이상 구매 시 무료 3,000원"·"… 무료 무료배송"은 정책 문구이므로 unknown', () => {
  const page = (deliveryText) => readFixture('gmarket-G01-threshold.html')
    .replace('배송비 3,000원 무료배송 (50,000원 이상)', deliveryText);
  const paid = extract(page('배송비 50,000원 이상 구매 시 무료 3,000원'));
  assert.deepEqual(selectedShipping(paid).map(item => [item.shipping.status, item.totalPrice]), [['unknown', 0]]);
  const free = extract(page('배송비 50,000원 이상 구매 시 무료 무료배송'));
  assert.deepEqual(selectedShipping(free).map(item => [item.shipping.status, item.totalPrice]), [['unknown', 0]]);
});

test('G마켓: 배송비 행에 금액 후보가 여러 개라 판단할 수 없으면 unknown 으로 남긴다', () => {
  const page = readFixture('gmarket-G01-threshold.html')
    .replace('배송비 3,000원 무료배송 (50,000원 이상)', '배송비 3,000원 / 도서산간 5,000원 추가');
  const result = extract(page);
  const shipping = selectedShipping(result);
  // P1-R08 기대값 수정: 지역 추가요금이 함께 표시되면 배송지에 따라 청구액이 달라지므로 확정하지 않는다.
  assert.deepEqual(shipping.map(item => [item.shipping.status, item.totalPrice]), [['unknown', 0]]);
  const ambiguous = extract(readFixture('gmarket-G01-threshold.html')
    .replace('배송비 3,000원 무료배송 (50,000원 이상)', '배송비 안내: 2,500원 또는 3,000원'));
  assert.equal(selectedShipping(ambiguous)[0]?.shipping?.status, 'unknown');
  assert.equal(selectedShipping(ambiguous)[0]?.totalPrice, 0);
});
