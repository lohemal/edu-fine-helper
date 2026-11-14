// P1-R 경계 테스트 — G마켓 (R01 인덱스 혼용, R02/R03 배송 조건, R04 카드 하단 묶음배송)
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, shippingOf, productsOf } = require('./helpers/dom');
const { cart } = require('./helpers/gmarket-builder');

const selectedShipping = result => shippingOf(result).filter(item => item.selected);
// 상품명 → 그 상품이 연결된 배송비 품목
const shippingFor = (result, name) => {
  const product = productsOf(result).find(item => item.name === name);
  assert.ok(product, `상품 없음: ${name}`);
  return shippingOf(result).find(item => item.sellerKey === product.sellerKey);
};

// ---- R01: 제외된 상품 때문에 인덱스가 비연속이 되는 경우 ----------------------
const SELLER_A = items => ({ header: '배송비 3,000원', attrs: 'data-seller="A"', items });
const SELLER_B = items => ({ header: '배송비 2,500원', attrs: 'data-seller="B"', items });
const EXCLUDED = { code: 900, name: '품절 상품 가격없음', price: 0 };
const p = (code, name, price, checked = true) => ({ code, name, price, checked });
// 제외 상품 위치(앞·중간·뒤) × 선택 상태(전체 선택 / 판매자 A 해제 / 판매자 B 해제)
const layouts = {
  '앞': (a, b) => [SELLER_A([EXCLUDED, p(1, '보드마카', 8900, a)]), SELLER_B([p(2, '스테이플러 심', 4500, b), p(3, '지우개', 1000, b)])],
  '중간': (a, b) => [SELLER_A([p(1, '보드마카', 8900, a), EXCLUDED, p(4, '자', 2000, a)]), SELLER_B([p(2, '스테이플러 심', 4500, b), p(3, '지우개', 1000, b)])],
  '뒤': (a, b) => [SELLER_A([p(1, '보드마카', 8900, a)]), SELLER_B([p(2, '스테이플러 심', 4500, b), p(3, '지우개', 1000, b), EXCLUDED])]
};
const selections = { '전체 선택': [true, true], '판매자 A 해제': [false, true], '판매자 B 해제': [true, false] };
for (const [where, build] of Object.entries(layouts)) {
  for (const [label, [a, b]] of Object.entries(selections)) {
    test(`R01: 제외 상품이 ${where}에 있고 ${label} — 추출이 중단되지 않고 판매자별 배송비·선택 상태가 맞다`, () => {
      const result = extract(cart({ sellers: build(a, b) }));
      assert.ok(!productsOf(result).some(item => item.name === EXCLUDED.name), '가격 없는 상품은 제외');
      assert.equal(shippingFor(result, '보드마카').totalPrice, 3000);
      assert.equal(shippingFor(result, '보드마카').selected, a);
      assert.equal(shippingFor(result, '스테이플러 심').totalPrice, 2500);
      assert.equal(shippingFor(result, '지우개').totalPrice, 2500);
      assert.equal(shippingFor(result, '지우개').selected, b);
      assert.equal(shippingOf(result).length, 2, '판매자별 1건, 중복·누락 없음');
    });
  }
}
test('R01: 프로모션 행이 앞에 있고 판매자 B 상품만 선택 해제된 경우 선택 상태가 판매자별로 맞다', () => {
  const sellers = [
    SELLER_A([{ code: 800, name: '쿠폰적용가 안내', price: 7000 }, { code: 1, name: '보드마카', price: 8900 }]),
    SELLER_B([{ code: 2, name: '스테이플러 심', price: 4500, checked: false }])
  ];
  const result = extract(cart({ sellers }));
  assert.equal(productsOf(result).length, 2);
  assert.equal(shippingFor(result, '보드마카').selected, true);
  assert.equal(shippingFor(result, '스테이플러 심').selected, false);
});

// ---- R02/R03: 판매자 영역 배송 조건 문구 ------------------------------------------
const headerCases = [
  ['조건부 무료배송 (5만원 이상)', 'unknown', 0],
  ['5만원 이상 무료배송', 'unknown', 0],
  ['3만 원 이상 구매 시 무료', 'unknown', 0],
  ['무료배송 (50,000 원 이상)', 'unknown', 0],
  // P1-R08 기대값 수정: 조건부 금액은 정책 문구 → 청구액 미확정(unknown). 50,000원을 고르지 않는 것은 계속 보장.
  ['배송비 50,000원 미만 3,000원', 'unknown', 0],
  ['배송비 3,000원 (5만 원 이상 무료)', 'unknown', 0],
  ['5만원 이상 구매 시 무료 / 배송비 2,500원', 'unknown', 0],
  ['배송비 무료', 'free', 0]
];
for (const [header, status, amount] of headerCases) {
  test(`R02/R03: 판매자 배송비 "${header}" → ${status} ${amount}`, () => {
    const result = extract(cart({ sellers: [{ header, attrs: 'data-seller="A"', items: [{ code: 1, name: '보드마카', price: 8900 }] }] }));
    const shipping = selectedShipping(result);
    if (status === 'free') return assert.equal(shipping.length, 0, '무료배송은 품목으로 만들지 않음');
    assert.equal(shipping.length, 1);
    assert.equal(shipping[0].shipping.status, status);
    assert.equal(shipping[0].totalPrice, amount);
  });
}

// ---- R04: 카드 하단 배송비 ---------------------------------------------------------
test('R04: 판매자 구분 근거 없이 카드 2개에 3,000원씩 표시되면 3,000원×2로 확정하지 않고 확인 필요 1건으로 묶는다', () => {
  const result = extract(cart({ sellers: [{ wrap: false, items: [
    { code: 1, name: '풀', price: 7000, card: '배송비 3,000원' },
    { code: 2, name: '가위', price: 9000, card: '배송비 3,000원' }
  ] }] }));
  const shipping = selectedShipping(result);
  assert.equal(shipping.filter(item => item.shipping.status === 'paid').length, 0, '확정 금액을 임의로 만들지 않음');
  assert.equal(shipping.length, 1);
  assert.equal(shipping[0].shipping.status, 'unknown');
  assert.equal(shipping[0].totalPrice, 0);
  assert.match(shipping[0].shipping.evidence, /3,000원/);
  assert.equal(shippingFor(result, '풀').id, shippingFor(result, '가위').id, '두 상품이 같은 확인 필요 그룹에 연결');
});
test('R04: 같은 판매자 묶음에 "묶음배송" 표시가 있으면 카드별 같은 배송비를 1회만 계산한다', () => {
  const result = extract(cart({ sellers: [{ label: '묶음배송', attrs: 'data-seller="A"', items: [
    { code: 1, name: '풀', price: 7000, card: '배송비 3,000원' },
    { code: 2, name: '가위', price: 9000, card: '배송비 3,000원' }
  ] }] }));
  const shipping = selectedShipping(result);
  assert.deepEqual(shipping.map(item => [item.shipping.status, item.totalPrice]), [['paid', 3000]]);
});
test('R04: 같은 판매자 묶음이지만 묶음/개별 근거가 없으면 확인 필요로 남긴다 (금액이 같다는 이유로 합치지 않음)', () => {
  const result = extract(cart({ sellers: [{ attrs: 'data-seller="A"', items: [
    { code: 1, name: '풀', price: 7000, card: '배송비 3,000원' },
    { code: 2, name: '가위', price: 9000, card: '배송비 3,000원' }
  ] }] }));
  const shipping = selectedShipping(result);
  assert.equal(shipping.length, 1);
  assert.equal(shipping[0].shipping.status, 'unknown');
});
test('R04: "개별배송" 표시가 있으면 상품별 배송비를 각각 보존한다', () => {
  const result = extract(cart({ sellers: [{ attrs: 'data-seller="A"', items: [
    { code: 1, name: '풀', price: 7000, card: '개별배송 배송비 3,000원' },
    { code: 2, name: '가위', price: 9000, card: '개별배송 배송비 3,000원' }
  ] }] }));
  assert.deepEqual(selectedShipping(result).map(item => [item.shipping.status, item.totalPrice]), [['paid', 3000], ['paid', 3000]]);
});
test('R04: 서로 다른 판매자의 카드 배송비는 금액이 같아도 각각 보존한다', () => {
  const result = extract(cart({ sellers: [
    { attrs: 'data-seller="A"', items: [{ code: 1, name: '풀', price: 7000, card: '배송비 3,000원' }] },
    { attrs: 'data-seller="B"', items: [{ code: 2, name: '가위', price: 9000, card: '배송비 3,000원' }] }
  ] }));
  const shipping = selectedShipping(result);
  assert.deepEqual(shipping.map(item => item.totalPrice), [3000, 3000]);
  assert.notEqual(shippingFor(result, '풀').sellerKey, shippingFor(result, '가위').sellerKey);
});
test('R04: 서로 다른 판매자의 서로 다른 카드 배송비를 각각 연결하고, 선택 해제 판매자는 제외한다', () => {
  const result = extract(cart({ sellers: [
    { attrs: 'data-seller="A"', items: [{ code: 1, name: '풀', price: 7000, card: '배송비 3,000원' }] },
    { attrs: 'data-seller="B"', items: [{ code: 2, name: '가위', price: 9000, card: '배송비 2,500원', checked: false }] },
    { attrs: 'data-seller="C"', items: [{ code: 3, name: '자', price: 2000, card: '배송비 4,000원' }] }
  ] }));
  assert.equal(shippingFor(result, '풀').totalPrice, 3000);
  assert.equal(shippingFor(result, '가위').totalPrice, 2500);
  assert.equal(shippingFor(result, '가위').selected, false);
  assert.equal(shippingFor(result, '자').totalPrice, 4000);
  assert.deepEqual(selectedShipping(result).map(item => item.totalPrice).sort((a, b) => a - b), [3000, 4000]);
});
test('R04: 판매자 구분 근거가 없는 카드 배송비가 1건뿐이면 그대로 사용한다', () => {
  const result = extract(cart({ sellers: [{ wrap: false, items: [{ code: 1, name: '풀', price: 7000, card: '배송비 3,000원' }] }] }));
  assert.deepEqual(selectedShipping(result).map(item => [item.shipping.status, item.totalPrice]), [['paid', 3000]]);
});
test('판매자 영역 배송비가 판매자별로 같은 금액이어도 각각 보존한다', () => {
  const result = extract(cart({ sellers: [
    { header: '배송비 3,000원', attrs: 'data-seller="A"', items: [{ code: 1, name: '풀', price: 7000 }] },
    { header: '배송비 3,000원', attrs: 'data-seller="B"', items: [{ code: 2, name: '가위', price: 9000 }] }
  ], aside: '6,000원' }));
  assert.deepEqual(selectedShipping(result).map(item => item.totalPrice), [3000, 3000]);
});
test('R04: 장바구니 전체를 감싸는 seller 클래스 요소는 판매자 구분 근거로 보지 않는다', () => {
  const html = cart({ sellers: [{ wrap: false, items: [
    { code: 1, name: '풀', price: 7000, card: '배송비 3,000원' },
    { code: 2, name: '가위', price: 9000, card: '배송비 3,000원' }
  ] }] }).replace('<div class="box__cart">', '<div class="box__cart box__seller-list">');
  const shipping = selectedShipping(extract(html));
  assert.deepEqual(shipping.map(item => [item.shipping.status, item.totalPrice]), [['unknown', 0]]);
  assert.match(shipping[0].shipping.evidence, /판매자 구분 불가/);
});
test('R04: 묶음배송 표시가 있어도 카드별 금액이 다르면 합치지 않고 확인 필요로 남긴다', () => {
  const result = extract(cart({ sellers: [{ label: '묶음배송', attrs: 'data-seller="A"', items: [
    { code: 1, name: '풀', price: 7000, card: '배송비 3,000원' },
    { code: 2, name: '가위', price: 9000, card: '배송비 2,500원' }
  ] }] }));
  const shipping = selectedShipping(result);
  assert.deepEqual(shipping.map(item => [item.shipping.status, item.totalPrice]), [['unknown', 0]]);
  assert.match(shipping[0].shipping.evidence, /3,000원, 2,500원/);
});
test('R04: 묶음배송 그룹의 카드 중 일부만 선택 해제되어도 배송비 1건은 선택 상태를 유지한다', () => {
  const result = extract(cart({ sellers: [{ label: '묶음배송', attrs: 'data-seller="A"', items: [
    { code: 1, name: '풀', price: 7000, card: '배송비 3,000원', checked: false },
    { code: 2, name: '가위', price: 9000, card: '배송비 3,000원' }
  ] }] }));
  assert.deepEqual(selectedShipping(result).map(item => item.totalPrice), [3000]);
});
