// 11번가 배송비 추출 재현 테스트 (CASE-E01 ~ E03)
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractFixture, ELEVENST, shippingOf, productsOf } = require('./helpers/dom');

const selectedShipping = result => shippingOf(result).filter(item => item.selected);

test('CASE-E01: 밑줄이 포함된 판매자 키(seller_123)를 상품과 배송비에서 동일하게 인식한다', () => {
  const result = extractFixture('elevenst-E01-underscore-key.html', ELEVENST);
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
  assert.equal(shipping[0].sellerKey, 's77');
  assert.equal(shipping[0].totalPrice, 0);
});

test('CASE-E03: 다중 판매자 — 판매자별 배송비 연결, 무료·선택 해제·전체 합계 제외', () => {
  const result = extractFixture('elevenst-E03-multi-seller.html', ELEVENST);
  const shipping = selectedShipping(result);
  assert.deepEqual(shipping.map(item => [item.sellerKey, item.totalPrice]), [['s1', 3000]]);
  assert.ok(!shippingOf(result).some(item => item.totalPrice === 5500), '전체 합계(5,500원)가 품목으로 포함됨');
  assert.ok(!shippingOf(result).some(item => item.sellerKey === 's2' && item.shipping?.status !== 'free'), '무료 판매자가 unknown/paid 로 처리됨');
  assert.ok(!selectedShipping(result).some(item => item.sellerKey === 's3'), '선택 해제 판매자 배송비 포함됨');
  assert.equal(productsOf(result).filter(item => item.selected).length, 3);
});
