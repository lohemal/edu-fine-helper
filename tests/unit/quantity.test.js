// 수량 오인식 재현 테스트
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractFixture, loadBase, productsOf } = require('./helpers/dom');

test('수량 요소가 없는 "A4 복사용지 24,600원"에서 상품명의 4를 수량으로 오인하지 않는다', () => {
  const result = extractFixture('gmarket-Q01-no-quantity.html');
  const [item] = productsOf(result);
  assert.ok(item, '상품은 추출되어야 함');
  assert.equal(item.totalPrice, 24600);
  assert.notEqual(item.quantity, 4, '상품명 숫자가 수량으로 추출됨');
  assert.equal(item.quantityStatus, 'unknown', '확인되지 않은 수량은 unknown 상태');
  assert.ok(!(item.quantity >= 1), '확인되지 않은 수량을 임의로 확정함');
});

test('base.quantity: 명확한 수량 표시만 인식하고 그 외에는 null', () => {
  const B = loadBase();
  assert.equal(B.quantity('3'), 3);
  assert.equal(B.quantity(' 12 '), 12);
  assert.equal(B.quantity('수량: 2'), 2);
  assert.equal(B.quantity('수량 5개'), 5);
  assert.equal(B.quantity('2개'), 2);
  assert.equal(B.quantity('Qty 7'), 7);
  assert.equal(B.quantity('A4 복사용지 24,600원'), null);
  assert.equal(B.quantity('A4 복사용지'), null);
  assert.equal(B.quantity('24,600원'), null);
  assert.equal(B.quantity(''), null);
  assert.equal(B.quantity(undefined), null);
  assert.equal(B.quantity('0'), null);
});

test('수량 입력란이 있는 기존 사례는 그대로 인식한다', () => {
  const result = extractFixture('../extractor-fixture.html');
  const [item] = productsOf(result);
  assert.equal(item.quantity, 2);
  assert.notEqual(item.quantityStatus, 'unknown');
  assert.equal(item.totalPrice, 24600);
  assert.equal(item.unitPrice, 12300);
});
