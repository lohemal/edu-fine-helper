// B/C군 기대값 변경(사용자 조건부 승인 2026-12-05) 전에 먼저 넣는 보완 시험 5종 — origin.seller = null(검증된 판매자 식별값 없음) 설계에서
//  판매자 대신 줄 번호(line)·순번(occ)·product·variant 로 원래 안전 목적(같은 상품 다른 줄 분리·조용한 교체 금지·임의 대응 금지)을 확인한다.
//  실제 구조 합성 DOM(helpers/elevenst-real-cart.js)만, Chrome 미실행.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cartHtml, standardSections, standardCart, R, FEES } = require('./helpers/elevenst-real-cart');
const { productsOf } = require('./helpers/dom');
const F = require('./helpers/elevenst-flow');

const paidSeller = key => `delivery_fee_sum:${key}`;
const byLine = (storage, line) => F.productsIn(storage).find(item => item.origin?.line === line);

test('SUPP-1 같은 상품·다른 줄 2행: 한 행만 사용자 규격 수정 → 행 순서를 바꿔 재가져오기 → 각 행이 자기 줄로 정확히 대응(S1 없음·규격 유지·금액 각자)', async () => {
  const twin = { ...R.p6, seq: 402, price: '8,200', qty: 2 };
  const build = reverse => {
    const sections = standardSections();
    const d = sections.find(s => s.key === FEES.D);
    d.rows = reverse ? [twin, R.p6] : [R.p6, twin];
    return cartHtml(reverse ? sections.reverse() : sections);
  };
  const { storage, DS } = await F.fresh(build(false));
  const a = byLine(storage, 'basket:401');
  const b = byLine(storage, 'basket:402');
  assert.ok(a && b && a.id !== b.id, '전제: 두 품목');
  assert.equal(a.origin.product, b.origin.product, '전제: 같은 상품');
  assert.equal(a.origin.seller, null);
  await F.edit(storage, DS, b.id, { option: 'BOX' });
  await F.importCart(storage, DS, build(true), 'reordered');
  assert.deepEqual(F.s1Groups(storage), [], 'S1');
  assert.deepEqual(F.openConflictIds(storage), [], 'S2');
  const a2 = byLine(storage, 'basket:401');
  const b2 = byLine(storage, 'basket:402');
  assert.deepEqual([a2.id, a2.option, a2.totalPrice], [a.id, 'EA', 4100], '401 행 대응');
  assert.deepEqual([b2.id, b2.option, b2.totalPrice], [b.id, 'BOX', 8200], '402 행 대응(규격이 다른 줄로 옮겨가면 안 됨)');
  assert.equal(F.productsIn(storage).filter(item => item.origin.product === a.origin.product).length, 2, '중복·소실');
});

test('SUPP-2 줄 번호 없는 같은 상품 2행: 한 행만 사용자 수정 → 순서 변경 재가져오기는 자동 대응하지 않고 S1(순서로 임의 대응 금지)', async () => {
  const x = { ...R.p6, omit: { seq: true } };
  const y = { ...R.p6, omit: { seq: true }, price: '8,200', qty: 2, rowKey: '40299' };
  const build = rows => { const sections = standardSections(); sections.find(s => s.key === FEES.D).rows = rows; return cartHtml(sections); };
  const { storage, DS } = await F.fresh(build([x, y]));
  const items = F.productsIn(storage).filter(item => item.origin.product === 'products:9401');
  assert.equal(items.length, 2, '전제: 두 품목');
  assert.ok(items.every(item => item.origin.line === null && item.origin.seller === null), '전제: 줄·판매자 없음');
  assert.deepEqual(items.map(item => item.origin.occ).sort(), [1, 2], '전제: occ 로만 구분');
  const edited = items.find(item => item.origin.occ === 2);
  await F.edit(storage, DS, edited.id, { option: 'BOX' });
  const before = F.clone(F.productsIn(storage).filter(item => item.origin.product === 'products:9401'));
  await F.importCart(storage, DS, build([y, x]), 'reordered');
  const groups = F.s1Groups(storage).filter(g => g.candidates.some(c => before.some(item => item.id === c.itemId)));
  assert.ok(groups.some(g => g.reason === 'order-unstable'), `줄 번호 없는 같은 상품을 순서로 자동 대응 ${JSON.stringify(F.s1Groups(storage).map(g => g.reason))}`);
  for (const item of before) assert.deepEqual(F.itemOf(storage, item.id), item, `${item.id} 가 S1 전에 바뀜`);
});

test('SUPP-3 상품 규격 수정 + 배송비 요소 키 변경 동시: 상품은 같은 줄로 대응(규격 유지·중복 없음·상품 S1 없음), 확정 배송비 행은 (b) 보류(q 활성 추가 없음)', async () => {
  const { storage, DS } = await F.fresh();
  const p1 = byLine(storage, 'basket:101');
  await F.edit(storage, DS, p1.id, { option: 'BOX' });
  const [ship] = F.shipOfSeller(storage, paidSeller(FEES.A));
  await F.edit(storage, DS, ship.id, { totalPrice: 3300, shipping: { ...ship.shipping, status: 'paid', confirmedByUser: true } });
  const shipBefore = F.itemOf(storage, ship.id);
  await F.importCart(storage, DS, standardCart({ A: { key: 'fa99' } }), 'rekey');
  const after = byLine(storage, 'basket:101');
  assert.deepEqual([after.id, after.option], [p1.id, 'BOX'], '상품 조용한 교체');
  assert.equal(F.productsIn(storage).filter(item => item.origin.product === 'products:9101').length, 1, '상품 중복');
  assert.ok(!F.s1Groups(storage).some(g => g.candidates.some(c => c.itemId === p1.id)), '상품이 S1 로 감(같은 줄인데)');
  assert.deepEqual(F.itemOf(storage, ship.id), shipBefore, '확정 배송비 변경');
  assert.equal(F.shipOfSeller(storage, paidSeller('fa99')).length, 0, '키가 바뀐 새 배송비가 활성 추가(이중 청구 경로)');
  assert.ok(F.s1Groups(storage).some(g => g.reason === 'shipping-group' && g.candidates.some(c => c.itemId === ship.id)), '확정 배송비 보류 S1 없음');
});

test('SUPP-4 같은 상품·같은 이름·같은 금액 2행(각자 실제 금액 상자·다른 줄) → 두 품목으로 추출·저장(이름·금액으로 합치지 않음)', async () => {
  const twin = { ...R.p6, seq: 402 };
  const sections = standardSections();
  sections.find(s => s.key === FEES.D).rows = [R.p6, twin];
  const html = cartHtml(sections);
  const extracted = productsOf(F.e(html)).filter(item => item.origin.product === 'products:9401');
  assert.equal(extracted.length, 2, '추출 단계 병합');
  assert.deepEqual(extracted.map(item => [item.name, item.totalPrice, item.origin.line]), [[R.p6.name, 4100, 'basket:401'], [R.p6.name, 4100, 'basket:402']]);
  const { storage } = await F.fresh(html);
  assert.equal(F.productsIn(storage).filter(item => item.origin.product === 'products:9401').length, 2, '저장 단계 병합');
});

test('SUPP-5 금액 상자 있고 줄 번호 없는 행(판매자 영역 근거 없음) → 안전 판독: seller·line null(evidence none), confidence medium, sellerKey 11st-unverified, 배송비 unknown', () => {
  const noSeq = { ...R.p7, omit: { seq: true } };
  // 무료 후보 영역도 줄 번호가 없으면 구성 표지를 만들지 않는다 → 판매자 미확인
  const result = F.e(cartHtml([...standardSections().filter(s => s.kind !== 'free'), { kind: 'free', rows: [noSeq] }]));
  const item = productsOf(result).find(i => i.origin.product === 'products:9501');
  assert.ok(item, '판독 안 됨');
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage.unread));
  assert.deepEqual([item.origin.seller, item.origin.sellerEvidence, item.origin.line, item.origin.lineEvidence, item.origin.confidence], [null, 'none', null, 'none', 'medium']);
  assert.equal(item.sellerKey, '11st-unverified');
  assert.equal(item.totalPrice, 5100);
  const ship = result.items.find(i => i.name === '배송비' && i.sellerKey === '11st-unverified');
  assert.deepEqual([ship.shipping.status, ship.totalPrice, ship.shipping.group.seller], ['unknown', 0, null]);
});
