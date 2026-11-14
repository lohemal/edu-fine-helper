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
  ['2,500원 3,000원', 'unknown', 0],
  // ---- P1-R02: 조건부 무료배송 (한국어 금액 표기 다양화) ----
  ['조건부 무료배송 (5만원 이상)', 'unknown', 0],
  ['조건부 무료배송', 'unknown', 0],
  ['5만원 이상 무료배송', 'unknown', 0],
  ['3만 원 이상 구매 시 무료', 'unknown', 0],
  ['50,000 원 이상 무료', 'unknown', 0],
  ['5만 원 이상 구매 시 무료배송', 'unknown', 0],
  ['무료배송 (5만 원 이상)', 'unknown', 0],
  ['무료배송 조건 50,000원', 'unknown', 0],
  ['1.5만원 이상 무료', 'unknown', 0],
  ['무료배송까지 12,000원 남음', 'unknown', 0],
  // ---- P1-R03: 조건금액과 청구 배송비 구분 ----
  ['배송비 50,000원 미만 3,000원', 'paid', 3000],
  ['50,000원 미만 구매 시 배송비 3,000원', 'paid', 3000],
  ['배송비 3,000원 (3만원 초과 시 무료)', 'paid', 3000],
  ['배송비 2,500원 (2만원 이하 구매 시)', 'paid', 2500],
  ['배송비 3,000원 (5만 원 이상 구매 시 무료)', 'paid', 3000],
  ['5만원 이상 구매 시 무료 / 배송비 2,500원', 'paid', 2500],
  ['무료배송까지 12,000원 남음 · 배송비 3,000원', 'paid', 3000],
  ['최소 주문금액 10,000원 · 배송비 무료', 'free', 0],
  ['배송비 3,000 원', 'paid', 3000],
  // 유료 금액과 무조건 무료 표시가 함께 있으면 판단하지 않음
  ['배송비 3,000원 무료배송', 'unknown', 0],
  // 조건금액 외에 배송비 후보가 둘 이상이면 판단하지 않음
  ['배송비 50,000원 미만 3,000원, 30,000원 미만 5,000원', 'unknown', 0]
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
