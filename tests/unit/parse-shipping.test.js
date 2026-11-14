// base.parseShipping — 배송비 문자열 → 상태 모델 해석 테스트
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBase } = require('./helpers/dom');

const cases = [
  ['배송비 3,000원', 'paid', 3000],
  ['배송비: 2,500원', 'paid', 2500],
  ['배송비 | 3,000원', 'paid', 3000],
  ['묶음배송 | 배송비 3,000원', 'paid', 3000],
  // P1-R08 기대값 수정: 조건(기준금액·차등·지역 추가요금) 문구와 함께 표시된 금액은 배송 정책이며,
  // 현재 장바구니가 조건을 충족하는지 확인하지 않았으므로 실제 청구액으로 확정할 수 없다 → unknown.
  ['배송비 3,000원 무료배송 (50,000원 이상)', 'unknown', 0],
  ['배송비 3,000원 (50,000원 이상 구매 시 무료)', 'unknown', 0],
  ['배송비 50,000원 이상 구매 시 무료 3,000원', 'unknown', 0],
  ['배송비 3,000원 / 도서산간 5,000원 추가', 'unknown', 0],
  ['배송비 무료', 'free', 0],
  ['배송비: 무료배송', 'free', 0],
  ['배송비 0원', 'free', 0],
  ['무료배송', 'free', 0],
  // P1-R08: 조건 문구 뒤의 "무료배송"이 현재 상태인지 정책 제목인지 문구만으로 구분할 수 없음 → unknown
  ['배송비 50,000원 이상 구매 시 무료 무료배송', 'unknown', 0],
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
  // P1-R08 기대값 수정: R03 에서는 조건금액을 배송비로 오인하지 않는 것만 확인했으나,
  // 조건부 금액은 정책이므로 청구액으로 확정하지 않는다 (50,000원도 3,000원도 확정하지 않음).
  ['배송비 50,000원 미만 3,000원', 'unknown', 0],
  ['50,000원 미만 구매 시 배송비 3,000원', 'unknown', 0],
  ['배송비 3,000원 (3만원 초과 시 무료)', 'unknown', 0],
  ['배송비 2,500원 (2만원 이하 구매 시)', 'unknown', 0],
  ['배송비 3,000원 (5만 원 이상 구매 시 무료)', 'unknown', 0],
  ['5만원 이상 구매 시 무료 / 배송비 2,500원', 'unknown', 0],
  ['50,000원 이상 무료 / 미만 3,000원', 'unknown', 0],
  // "무료배송까지 N원 남음"이 선택 상품 기준으로 계산된 값인지 확인할 수 없음 → unknown
  ['무료배송까지 12,000원 남음 · 배송비 3,000원', 'unknown', 0],
  ['최소 주문금액 10,000원 · 배송비 무료', 'free', 0],
  ['배송비 3,000 원', 'paid', 3000],
  // P1-R3: "배송비 합계"의 금액은 배송비, 상품금액 합계는 배송비가 아님
  ['배송비 합계 3,000원', 'paid', 3000],
  ['상품 합계 19,400원 · 배송비 합계 3,000원', 'paid', 3000],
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
  // P1-R08: 조건 문구가 섞인 원문은 정책 → unknown. 근거는 원문 대신 후보 금액·조건만 요약한다(판매자명 등 미보관).
  const parsed = B.parseShipping('판매자 홍길동상회 · 배송비 3,000원 · 50,000원 이상 구매 시 무료 · 아주 긴 안내문 '.repeat(5));
  assert.equal(parsed.status, 'unknown');
  assert.match(parsed.evidence, /3,000원/);
  assert.match(parsed.evidence, /50,000원 이상/);
  assert.doesNotMatch(parsed.evidence, /홍길동|안내문/);
  assert.equal(B.parseShipping('배송비 3,000원').evidence, '배송비 3,000원', '일반 표시는 라벨에 붙은 금액 문구만 근거로 저장');
});
