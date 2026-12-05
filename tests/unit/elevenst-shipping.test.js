// 11번가 배송비 추출 재현 테스트 (CASE-E01 ~ E03)
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, extractFixture, readFixture, ELEVENST, shippingOf, productsOf } = require('./helpers/dom');
// 시험 전제 보정(2026-12-05 사용자 승인 A군): 실제 11번가처럼 판매자 영역마다 행 밖 판매자 합계(.total_price) 1개.
//  fixture 파일(읽기 전용)은 바꾸지 않고 메모리에서 각 div.delivery 뒤에 넣는다(E01·E03 만 — E02 는 B군 미승인이라 무변경). 기대값·안전 단언 무변경.
const { withSellerTotals } = require('./helpers/elevenst-real-cart');
const extractWithTotals = (name, opts) => extract(withSellerTotals(readFixture(name)), opts);

const selectedShipping = result => shippingOf(result).filter(item => item.selected);

test('CASE-E01: 밑줄이 포함된 판매자 키(seller_123)를 상품과 배송비에서 동일하게 인식한다', () => {
  const result = extractWithTotals('elevenst-E01-underscore-key.html', ELEVENST);
  const products = productsOf(result);
  assert.equal(products.length, 1);
  assert.equal(products[0].sellerKey, 'seller_123');
  assert.equal(products[0].quantity, 3);
  assert.equal(products[0].totalPrice, 30000);
  const shipping = selectedShipping(result);
  assert.equal(shipping.length, 1, '판매자 배송비 1건');
  assert.equal(shipping[0].totalPrice, 2500);
  assert.equal(shipping[0].sellerKey, 'seller_123');
  assert.equal(shipping[0].shipping?.status, 'paid');
});

test('CASE-E02: 배송비 영역이 없으면 무료배송이 아니라 unknown 으로 처리한다', () => {
  const result = extractFixture('elevenst-E02-missing-delivery.html', ELEVENST);
  const shipping = selectedShipping(result);
  assert.equal(shipping.length, 1);
  assert.equal(shipping[0].shipping?.status, 'unknown');
  // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): price_box 키는 판매자 키가 아님 — 어느 판매자 영역에도 속하지 않으면 판매자 미확인
  assert.equal(shipping[0].sellerKey, '11st-unverified');
  assert.equal(shipping[0].totalPrice, 0);
});

test('CASE-E03: 다중 판매자 — 판매자별 배송비 연결, 무료·선택 해제·전체 합계 제외', () => {
  const result = extractWithTotals('elevenst-E03-multi-seller.html', ELEVENST);
  const shipping = selectedShipping(result);
  assert.deepEqual(shipping.map(item => [item.sellerKey, item.totalPrice]), [['s1', 3000]]);
  assert.ok(!shippingOf(result).some(item => item.totalPrice === 5500), '전체 합계(5,500원)가 품목으로 포함됨');
  assert.ok(!shippingOf(result).some(item => item.sellerKey === 's2' && item.shipping?.status !== 'free'), '무료 판매자가 unknown/paid 로 처리됨');
  assert.ok(!selectedShipping(result).some(item => item.sellerKey === 's3'), '선택 해제 판매자 배송비 포함됨');
  assert.equal(productsOf(result).filter(item => item.selected).length, 3);
});
