// 11번가 묶음 배송 중첩 목록(실제 G0-A a5bb570, 진단 7·8, 사용자 승인 최소 수정 2026-12-06):
//  실제 3상품 유료 영역 = div.c_order_cart_list > ul.bundle-list.bundle-list--single > li.group_prd > ul > li.s_cart_prd ×3.
//  기존 sameUl 은 행을 가진 ul 이 정확히 1개여야 해서 바깥·안쪽 ul 2개로 거부 → '판매자 영역을 찾지 못함'(unverified).
//  승인 sameUl: 모든 행의 가장 가까운 ul 이 같은 U · node 안의 행을 가진 다른 ul 은 모두 U 의 조상이고 행 집합(객체 동일성)이 U 와 같음 ·
//  U 의 행 집합 = rows · node !== U · node.contains(U). 그 밖 조건(배송비 1·판매자 합계 1·모든 행 정상·겹침/중첩/키 충돌 없음·무료 후보 규칙)은 그대로.
//  행마다 '배송비 3,500원' 문구(id 없음)를 넣어 합산·오독이 없는지 본다. 합성 값만, Chrome 미실행.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST, shippingOf, productsOf } = require('./helpers/dom');
const { cartHtml, separatedSections, R, FEES, row, nestedList, sellerTotal } = require('./helpers/elevenst-real-cart');
const F = require('./helpers/elevenst-flow');

const e = html => extract(html, ELEVENST);
const paidSeller = key => `delivery_fee_sum:${key}`;
const memberOf = spec => `products:${spec.product}|${spec.option || '-'}|basket:${spec.seq}`;
const shipOf = (result, key) => shippingOf(result).filter(item => item.shipping?.group?.seller === paidSeller(key));
const statusAmount = item => [item.shipping.status, item.totalPrice];
const C3 = [R.p3, R.p4, R.p5];
const sectionsWith = (cOver = {}, over = {}) => separatedSections({ ...over, C: { nested: 2, ...cOver } });
const nestedCart = (cOver, over) => cartHtml(sectionsWith(cOver, over));
const unverifiedOf = result => shippingOf(result).filter(s => s.shipping.group.seller === null);
function assertCRejected(result, label) {
  assert.equal(shipOf(result, FEES.C).length, 0, `${label}: 영역 C 유료 그룹`);
  for (const spec of C3) assert.equal(productsOf(result).find(i => i.origin.product === `products:${spec.product}`)?.sellerKey, '11st-unverified', `${label}: ${spec.name}`);
  assert.deepEqual(unverifiedOf(result).map(statusAmount), [['unknown', 0]], `${label}: 미확인 행`);
  for (const [key, amount] of [[FEES.A, 3000], [FEES.B, 2500], [FEES.D, 4000]]) {
    const rows = shipOf(result, key);
    assert.deepEqual(rows.map(statusAmount), [['paid', amount]], `${label}: ${key}`);
    assert.ok(!C3.some(spec => rows[0].shipping.group.members.includes(memberOf(spec))), `${label}: 교차 결속`);
  }
  assert.ok(!shippingOf(result).some(s => s.totalPrice === 3500 || s.totalPrice === 10500 || s.totalPrice === 99000), `${label}: C 금액·행 문구 합산·판매자 합계 사용`);
}

test('NEST-1 실제 구조 3상품 묶음(2단 ul) → 배송비 1행 3,500·구성 3, 행 문구 합산·판매자 합계 사용 없음', () => {
  const result = e(nestedCart());
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage.unread));
  const rows = shipOf(result, FEES.C);
  assert.equal(rows.length, 1, `C 배송비 행 수(미확인 ${unverifiedOf(result).length})`);
  assert.deepEqual(statusAmount(rows[0]), ['paid', 3500]);
  assert.deepEqual(rows[0].shipping.group.members, C3.map(memberOf).sort());
  assert.ok(!shippingOf(result).some(s => [10500, 99000].includes(s.totalPrice)), '행 문구 합산·판매자 합계');
  for (const spec of C3) {
    const item = productsOf(result).find(i => i.origin.product === `products:${spec.product}`);
    assert.equal(item.sellerKey, FEES.C);
    assert.equal(item.totalPrice, Number(spec.price.replace(/,/g, '')), `${spec.name} 행 금액(행 배송비 문구 미사용)`);
  }
});

test('NEST-2 순수 중첩 3·4단 → 인정(1행 3,500)', () => {
  for (const levels of [3, 4]) {
    const rows = shipOf(e(nestedCart({ nested: levels })), FEES.C);
    assert.deepEqual(rows.map(statusAmount), [['paid', 3500]], `${levels}단`);
    assert.deepEqual(rows[0].shipping.group.members, C3.map(memberOf).sort());
  }
});

test('NEST-3 중첩된 무료 후보 → unknown 유지(무료·0원 자동 판정 없음), 구성 표지', () => {
  const result = e(nestedCart({}, { F: { nested: 2 } }));
  const freeRows = shippingOf(result).filter(s => String(s.shipping.group.seller).startsWith('section-members:'));
  assert.deepEqual(freeRows.map(statusAmount), [['unknown', 0]]);
  assert.deepEqual(freeRows[0].shipping.group.members, [memberOf(R.p7)]);
  assert.equal(unverifiedOf(result).length, 0);
});

test('NEST-4 전체 7상품·5판매자(1/1/3 중첩/1 + 무료 1) → 유료 4행·무료 후보 unknown 1행', () => {
  const result = e(nestedCart());
  assert.equal(productsOf(result).length, 7);
  for (const [key, amount] of [[FEES.A, 3000], [FEES.B, 2500], [FEES.C, 3500], [FEES.D, 4000]]) assert.deepEqual(shipOf(result, key).map(statusAmount), [['paid', amount]], key);
  assert.equal(shippingOf(result).length, 5);
  assert.equal(shippingOf(result).filter(s => s.shipping.status === 'unknown').length, 1);
  assert.equal(unverifiedOf(result).length, 0);
});

test('NEST-5·6 행이 서로 다른 안쪽 ul 로 나뉨·바깥 ul 에 행 직접 추가 → 거부(미확인 unknown, 교차 결속 없음)', () => {
  assertCRejected(e(nestedCart({ nestedExtra: { split: true } })), '나뉜 목록');
  const extraRow = { seq: 311, product: 9311, name: '[합성] 상품차', price: '1,000', qty: 1 };
  const result = e(nestedCart({ nestedExtra: { outerRow: extraRow } }));
  assert.equal(shipOf(result, FEES.C).length, 0, '바깥 ul 추가 행');
  assert.equal(productsOf(result).find(i => i.origin.product === 'products:9311').sellerKey, '11st-unverified');
});

test('NEST-7 두 판매자 중첩·영역 중첩·행 겹침·키 충돌 → 바깥/충돌 영역 거부, 교차 결속 없음', () => {
  // 바깥 영역(배송비 B) 안에 중첩 묶음 영역 C 가 통째로 들어감 → 바깥은 배송비 2개라 거부, C 는 자기 배송비·ul·합계만 가져 인정(바깥 행·금액 혼입 없음)
  const sections = sectionsWith();
  const c = sections.find(s => s.key === FEES.C);
  const { paid } = require('./helpers/elevenst-real-cart');
  const outer = { kind: 'raw', html: `<div class="outer_seller">${nestedList([R.p2], 2)}<dl><dd><i class="number" id="delivery_fee_sum_${FEES.B}">2,500</i>원</dd></dl>${sellerTotal('1')}${paid(c)}</div>` };
  const result = e(cartHtml([...sections.filter(s => s.key !== FEES.B && s.key !== FEES.C), outer]));
  assert.equal(shipOf(result, FEES.B).length, 0, '바깥 영역 인정');
  assert.equal(productsOf(result).find(i => i.origin.product === 'products:9201').sellerKey, '11st-unverified');
  assert.deepEqual(shipOf(result, FEES.C).map(s => [statusAmount(s), s.shipping.group.members]), [[['paid', 3500], C3.map(memberOf).sort()]], '안쪽 영역에 바깥 행 혼입');
  assert.ok(!shippingOf(result).some(s => s.totalPrice === 2500), '바깥 금액 사용');
  // 키 충돌: 다른 영역이 같은 키 → 둘 다 거부
  const clash = e(nestedCart({}, { A: { key: FEES.C } }));
  assert.equal(shipOf(clash, FEES.C).length, 0, '같은 키 두 영역');
  assert.ok(!shippingOf(clash).some(s => s.shipping.status === 'paid' && (s.totalPrice === 3500 || s.totalPrice === 3000)), '키 충돌 영역 금액 사용');
  // 행 겹침(중첩 행): 중첩 묶음 안 행 안에 행 → 판독 실패·거부
  const nestedRow = e(nestedCart({ rows: [{ ...R.p3, rowFeeText: '배송비 3,500원' }], nested: 2 }).replace('<div id="price_box_30177_sale_price"', `<ul>${row(R.p5)}</ul><div id="price_box_30177_sale_price"`)); // 영역 C 의 행(p3) 안에 행 중첩
  assert.equal(nestedRow.coverage.complete, false, '중첩 행인데 완전 판독');
  assert.equal(shipOf(nestedRow, FEES.C).length, 0, '중첩 행 영역 인정');
});

test('NEST-8 중첩 구조에서 배송비 요소 2·판매자 합계 2·숨은 배송비 → 거부(미확인 unknown, 교차 결속 없음)', () => {
  assertCRejected(e(nestedCart({ extraFee: '1,000원' })), '배송비 요소 2');
  assertCRejected(e(nestedCart({ totals: 2 })), '판매자 합계 2');
  assertCRejected(e(nestedCart({ hiddenFee: true })), '숨은 배송비');
});

test('NEST-9·10·11 조정자: 이전 후보(aacb45c/a5bb570) 저장 형태 — 영역 C 배송비가 판매자 미확인 unknown·미확정 → 실제 중첩 장바구니 재가져오기 → 유료 3,500(S1·S2 없음), 3회 반복 중복 없음, Excel 유료 4행', async () => {
  // 이전 후보에서 중첩 영역 C 가 미확인이던 저장 형태를 같은 추출 결과 모양으로 만든다(영역 C 판매자 합계 2 → 미확인 그룹 seller null·members C·unknown 0)
  const ctx = await F.fresh(nestedCart({ totals: 2 }));
  const old = F.shipsOf(ctx.storage).filter(s => s.shipping.group.seller === null);
  assert.deepEqual(old.map(s => [s.shipping.status, s.totalPrice, s.shipping.confirmedByUser === true, [...s.shipping.group.members].sort()]), [['unknown', 0, false, C3.map(memberOf).sort()]], '전제: 이전 후보 저장 형태');
  const productIds = F.productsIn(ctx.storage).map(i => i.id).sort();
  for (const tag of ['fixed1', 'fixed2', 'fixed3']) {
    await F.importCart(ctx.storage, ctx.DS, nestedCart(), tag);
    assert.deepEqual([F.openS1(ctx.storage).length, F.openConflictIds(ctx.storage).length], [0, 0], `${tag}: S1/S2`);
    const cRows = F.shipOfSeller(ctx.storage, paidSeller(FEES.C));
    assert.deepEqual(cRows.map(s => [s.shipping.status, s.totalPrice]), [['paid', 3500]], `${tag}: C 배송비`);
    assert.equal(F.shipsOf(ctx.storage).filter(s => s.shipping.group.seller === null).length, 0, `${tag}: 미확인 행 남음`);
    assert.equal(F.shipsOf(ctx.storage).length, 5, `${tag}: 배송비 행 중복`);
    assert.deepEqual(F.productsIn(ctx.storage).map(i => i.id).sort(), productIds, `${tag}: 상품 재대응`);
  }
  const run = await F.excelRun(ctx.storage);
  assert.equal(run.files.length, 1, run.alerts.join(' / '));
  assert.deepEqual(F.excelShipping(run.files), [2500, 3000, 3500, 4000], 'Excel 유료 배송비 4행');
});
