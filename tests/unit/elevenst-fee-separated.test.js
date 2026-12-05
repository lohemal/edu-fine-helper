// 11번가 유료 배송비 금액 판독(사용자 승인 최소 수정 2026-12-05) — 실제 G0-A(aacb45c): 유료 4 영역 결속은 맞았으나 배송비 요소 글자가 숫자만("3,000")이라
//  parseShipping 이 '금액 없음: 3,000'(unknown 0원)으로 판정. 진단 6(실제 DOM 구조만): 배송비 요소 = dd 안 i.number(자식 0·보임·행 밖), 자기 글자 = 콤마 숫자(양수, 원 없음),
//  바로 뒤 텍스트 노드 = '원', 부모 dd 글자 = 숫자 토큰 1개·무료/조건/할인/추가 단어 없음·/^(배송비)?\s*\d[\d,]*\s*원$/.
//  승인 규칙: 기존 영역 검증 통과·배송비 요소 1개·보임 + 자기 글자 콤마 양의 정수 + 다음 형제(공백 텍스트 건너뜀)가 정확히 '원' + 부모 글자 숫자 토큰 1개 +
//  무료·조건·할인·추가 단어 없음 + 부모 글자 '[배송비] 금액원' 모양일 때만 원화 유료 배송비. 그 밖은 기존 parseShipping(요소 글자) 그대로(불확실하면 unknown, 0 → 무료 금지).
//  합성 값만, Chrome 미실행.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST, shippingOf, productsOf } = require('./helpers/dom');
const { cartHtml, separatedSections, separatedCart, standardCart, R, FEES } = require('./helpers/elevenst-real-cart');
const F = require('./helpers/elevenst-flow');

const e = html => extract(html, ELEVENST);
const paidSeller = key => `delivery_fee_sum:${key}`;
const memberOf = spec => `products:${spec.product}|${spec.option || '-'}|basket:${spec.seq}`;
const shipOf = (result, key) => shippingOf(result).filter(item => item.shipping?.group?.seller === paidSeller(key));
const statusAmount = item => [item.shipping.status, item.totalPrice];
const EXPECTED = [[FEES.A, 3000], [FEES.B, 2500], [FEES.C, 3500], [FEES.D, 4000]];
const ddA = inner => separatedCart({ A: { feeDd: inner } });
const fee = key => `id="delivery_fee_sum_${key}"`;

test('SEP-1 실제 형태(dd > i.number 숫자 + 원): 유료 4 영역 금액 정확(paid), 3상품 영역 1행·구성 3, 무료 후보 unknown, 근거 문구 짧고 이름 없음', () => {
  const result = e(separatedCart());
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage.unread));
  for (const [key, amount] of EXPECTED) {
    const rows = shipOf(result, key);
    assert.equal(rows.length, 1, `${key} 행 수`);
    assert.deepEqual(statusAmount(rows[0]), ['paid', amount], `${key} 금액(근거 ${rows[0].shipping.evidence})`);
    assert.equal(rows[0].unitPrice, amount);
    assert.equal(rows[0].shipping.evidence, 'delivery_fee_sum 숫자+원');
  }
  assert.deepEqual(shipOf(result, FEES.C)[0].shipping.group.members, [R.p3, R.p4, R.p5].map(memberOf).sort());
  const freeRow = shippingOf(result).find(item => String(item.shipping.group.seller).startsWith('section-members:'));
  assert.deepEqual(statusAmount(freeRow), ['unknown', 0], '무료 후보');
  assert.equal(shippingOf(result).length, 5);
  for (const row of shippingOf(result)) for (const spec of Object.values(R)) assert.ok(!row.shipping.evidence.includes(spec.name));
  for (const amount of [99000, 88000, 200000]) assert.ok(!result.items.some(item => item.totalPrice === amount), `합계 ${amount} 혼입`);
});

test('SEP-2 회귀: 요소 안 "3,000원" 기존 형태는 그대로 paid(기존 parseShipping 경로)', () => {
  const result = e(standardCart());
  for (const [key, amount] of EXPECTED) assert.deepEqual(statusAmount(shipOf(result, key)[0]), ['paid', amount], key);
});

test('SEP-3 자기 글자가 0·빈 값·글자·음수·소수·잘못된 콤마·공백 섞임 → unknown 0원(0 을 무료로 바꾸지 않음)', () => {
  for (const own of ['0', '', 'abc', '-3,000', '3,000.5', '3,00', '30,00,0', '3 000', '00']) {
    const result = e(ddA(key => `<i class="number" ${fee(key)}>${own}</i>원`));
    const rows = shipOf(result, FEES.A);
    assert.equal(rows.length, 1, `${JSON.stringify(own)}: 행 수`);
    assert.deepEqual(statusAmount(rows[0]), ['unknown', 0], `${JSON.stringify(own)}: ${rows[0].shipping.evidence}`);
    assert.notEqual(rows[0].shipping.status, 'free');
  }
});

test('SEP-4 부모 글자에 숫자 둘·합산·만원 단위 → unknown', () => {
  const cases = {
    '숫자 둘': key => `<i class="number" ${fee(key)}>3,000</i>원 <span>2,500원</span>`,
    '합산': key => `<i class="number" ${fee(key)}>3,000</i>원 + 1,000원`,
    '앞에 다른 숫자': key => `1건 <i class="number" ${fee(key)}>3,000</i>원`,
    '만원': key => `<i class="number" ${fee(key)}>3</i>만원`
  };
  for (const [label, dd] of Object.entries(cases)) assert.deepEqual(statusAmount(shipOf(e(ddA(dd)), FEES.A)[0]), ['unknown', 0], label);
});

test('SEP-5 부모 글자에 무료·조건·할인·추가 단어 → unknown', () => {
  const words = ['무료', '조건부', '할인', '추가', '도서산간', '쿠폰', '기준', '예상'];
  for (const word of words) {
    for (const dd of [key => `${word} <i class="number" ${fee(key)}>3,000</i>원`, key => `<i class="number" ${fee(key)}>3,000</i>원 ${word}`]) {
      assert.deepEqual(statusAmount(shipOf(e(ddA(dd)), FEES.A)[0]), ['unknown', 0], word);
    }
  }
  assert.deepEqual(statusAmount(shipOf(e(ddA(key => `<i class="number" ${fee(key)}>3,000</i>원 이상`)), FEES.A)[0]), ['unknown', 0], '이상');
});

test('SEP-6 원 없음·다른 단위·다음 형제가 원이 아님·요소 안 자식 요소 → unknown', () => {
  const cases = {
    '원 없음': key => `<i class="number" ${fee(key)}>3,000</i>`,
    'USD': key => `<i class="number" ${fee(key)}>3,000</i>USD`,
    '개': key => `<i class="number" ${fee(key)}>3,000</i>개`,
    '원정': key => `<i class="number" ${fee(key)}>3,000</i>원정`,
    '원이 요소로': key => `<i class="number" ${fee(key)}>3,000</i><span>원</span>`,
    '원이 앞에': key => `원<i class="number" ${fee(key)}>3,000</i>`,
    '자식 요소': key => `<i class="number" ${fee(key)}><b>3,000</b></i>원`
  };
  for (const [label, dd] of Object.entries(cases)) assert.deepEqual(statusAmount(shipOf(e(ddA(dd)), FEES.A)[0]), ['unknown', 0], label);
  // 공백 텍스트는 건너뛰고 '원'이면 허용
  assert.deepEqual(statusAmount(shipOf(e(ddA(key => `배송비 <i class="number" ${fee(key)}>3,000</i> 원`)), FEES.A)[0]), ['paid', 3000], '공백 + 원·배송비 표지');
});

test('SEP-7 배송비 요소 중복·영역 모호·숨은 배송비 → 그 영역 상품 판매자 미확인 unknown, 다른 영역과 교차 결속 없음, 금액 오독 없음', () => {
  for (const [label, over] of [['배송비 요소 2', { C: { extraFee: '1,000원' } }], ['판매자 합계 2', { C: { totals: 2 } }], ['숨은 배송비', { C: { hiddenFee: true } }]]) {
    const result = e(separatedCart(over));
    assert.equal(shipOf(result, FEES.C).length, 0, `${label}: 위반 영역 유료 그룹`);
    for (const spec of [R.p3, R.p4, R.p5]) assert.equal(productsOf(result).find(i => i.origin.product === `products:${spec.product}`).sellerKey, '11st-unverified', `${label}: ${spec.name}`);
    const unverified = shippingOf(result).filter(s => s.shipping.group.seller === null);
    assert.deepEqual(unverified.map(statusAmount), [['unknown', 0]], `${label}: 미확인 행`);
    for (const [key, amount] of EXPECTED.filter(([k]) => k !== FEES.C)) {
      const rows = shipOf(result, key);
      assert.deepEqual(rows.map(statusAmount), [['paid', amount]], `${label}: ${key}`);
      assert.ok(![R.p3, R.p4, R.p5].some(spec => rows[0].shipping.group.members.includes(memberOf(spec))), `${label}: 교차 결속`);
    }
    assert.ok(!shippingOf(result).some(s => s.totalPrice === 1000 || s.totalPrice === 3500), `${label}: 위반 영역 금액 사용`);
  }
});

test('SEP-8 조정자 통합: 실제 형태 장바구니 가져오기 → Excel 유료 배송비 정확·중복 없음(무료 후보 unknown 제외), 같은 장바구니 재가져오기 S1·S2 없음', async () => {
  const ctx = await F.fresh(separatedCart());
  const run = await F.excelRun(ctx.storage);
  assert.equal(run.files.length, 1, run.alerts.join(' / '));
  assert.deepEqual(F.excelShipping(run.files), [2500, 3000, 3500, 4000]);
  for (const tag of ['again1', 'again2']) {
    await F.importCart(ctx.storage, ctx.DS, separatedCart(), tag);
    assert.deepEqual([F.openS1(ctx.storage).length, F.openConflictIds(ctx.storage).length], [0, 0], tag);
  }
  assert.equal(F.shipsOf(ctx.storage).length, 5, '배송비 행 중복');
  // 사용자 확정 뒤 같은 장바구니(장바구니 금액 = 사용자 값) → S1·S2 없음, 키 변경은 기존 보류(REKEY-1 과 같음)
  const [pA] = F.shipOfSeller(ctx.storage, paidSeller(FEES.A));
  await F.edit(ctx.storage, ctx.DS, pA.id, { shipping: { ...pA.shipping, status: 'paid', confirmedByUser: true } });
  await F.importCart(ctx.storage, ctx.DS, separatedCart(), 'confirmed-same');
  assert.deepEqual([F.openS1(ctx.storage).length, F.openConflictIds(ctx.storage).length], [0, 0]);
  await F.importCart(ctx.storage, ctx.DS, separatedCart({ A: { key: 'fa99' } }), 'rekey');
  assert.equal(F.shipOfSeller(ctx.storage, paidSeller('fa99')).length, 0, '키 변경 새 행 활성 추가');
  assert.ok(F.s1Groups(ctx.storage).some(g => g.reason === 'shipping-group' && g.candidates.some(c => c.itemId === pA.id)));
});
