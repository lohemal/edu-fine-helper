// base.parseShipping — 배송비 문자열 → 상태 모델 해석 테스트
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBase } = require('./helpers/dom');

const cases = [
  ['배송비 3,000원', 'paid', 3000],
  ['배송비: 2,500원', 'paid', 2500],
  ['배송비 | 3,000원', 'paid', 3000],
  ['묶음배송 | 배송비 3,000원', 'paid', 3000],
  ['배송비 3,000원 무료배송 (50,000원 이상)', 'paid', 3000],
  ['배송비 3,000원 (50,000원 이상 구매 시 무료)', 'paid', 3000],
  ['배송비 50,000원 이상 구매 시 무료 3,000원', 'paid', 3000],
  ['배송비 3,000원 / 도서산간 5,000원 추가', 'paid', 3000],
  ['배송비 무료', 'free', 0],
  ['배송비: 무료배송', 'free', 0],
  ['배송비 0원', 'free', 0],
  ['무료배송', 'free', 0],
  ['배송비 50,000원 이상 구매 시 무료 무료배송', 'free', 0],
  ['2,500원', 'paid', 2500],
  ['무료', 'free', 0],
  ['', 'unknown', 0],
  ['배송비', 'unknown', 0],
  ['무료배송 (50,000원 이상)', 'unknown', 0],
  ['50,000원 이상 구매 시 무료', 'unknown', 0],
  ['배송비 안내: 2,500원 또는 3,000원', 'unknown', 0],
  ['2,500원 3,000원', 'unknown', 0]
];

for (const [input, status, amount] of cases) {
  test(`parseShipping(${JSON.stringify(input)}) → ${status} ${amount}`, () => {
    const B = loadBase();
    const parsed = B.parseShipping(input);
    assert.equal(parsed.status, status);
    assert.equal(parsed.amount, amount);
    assert.ok(typeof parsed.evidence === 'string' && parsed.evidence.length <= 80, 'evidence 는 80자 이하 문자열');
  });
}

test('parseShipping: evidence 에는 짧은 근거 문구만 남긴다', () => {
  const B = loadBase();
  const parsed = B.parseShipping('판매자 홍길동상회 · 배송비 3,000원 · 50,000원 이상 구매 시 무료 · 아주 긴 안내문 '.repeat(5));
  assert.equal(parsed.status, 'paid');
  assert.equal(parsed.evidence, '배송비 3,000원', '라벨에 붙은 금액 문구만 근거로 저장');
});
