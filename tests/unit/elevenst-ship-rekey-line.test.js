// H-SHIP-REKEY-DUP-1 잔여 경로(Medium, 사용자 조건부 승인 (가) 2026-12-05): 배송비 요소 키와 줄 번호가 함께 바뀌면 members(product|variant|line)가 겹치지 않아
//  확정 p 는 removal-unconfirmed S1, 새 유료 q 는 바로 추가 → p '유지' → 두 유료 행 → Excel 가드도 겹침 없음(가드는 넓히지 않음).
//  (가) S1 해결 검증만: removal-unconfirmed S1 의 사용자 확정 유료 배송비 p 를 '유지'하려 할 때, 그 S1 생성 가져오기(createdSeq) 이후 생긴(born ≥ createdSeq)
//  같은 쇼핑몰 활성 유료 배송비 행 중 p 와 상품(product|variant, 줄 번호 무시)이 겹치는 행이 있으면 거부(identity-pairs-invalid, 무변경, S1 유지).
//  허용: p 삭제(백업). removal-unconfirmed 는 incoming 이 비어 있어 1:1 짝은 표현할 수 없다. 합성 값만, Chrome 미실행.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cartHtml, standardSections, standardCart, R, FEES } = require('./helpers/elevenst-real-cart');
const F = require('./helpers/elevenst-flow');

const paidSeller = key => `delivery_fee_sum:${key}`;
const activePaid = storage => F.shipsOf(storage).filter(item => item.excluded === undefined && item.shipping.status === 'paid');
const productOf = member => member.slice(0, member.lastIndexOf('|'));
const sharesProduct = (row, product) => (row.shipping.group?.members || []).some(m => productOf(m) === product);
const flatIncoming = s1 => s1.detail.groups.flatMap(group => group.incoming);

async function confirm(ctx, key, amount) {
  const [p] = F.shipOfSeller(ctx.storage, paidSeller(key));
  await F.edit(ctx.storage, ctx.DS, p.id, { totalPrice: amount ?? p.totalPrice, shipping: { ...p.shipping, status: 'paid', confirmedByUser: true } });
  return F.itemOf(ctx.storage, p.id);
}
// 해결 요청: 상품 key-changed 묶음은 이전 품목과 짝(같은 상품), 나머지 새 품목은 새 행, 남은 후보는 choiceOf(후보) 로
function choices(storage, s1, choiceOf) {
  const pairs = {};
  const used = new Set();
  s1.detail.groups.forEach(group => {
    const base = s1.detail.groups.slice(0, s1.detail.groups.indexOf(group)).reduce((n, g) => n + g.incoming.length, 0);
    group.incoming.forEach((item, i) => {
      const twin = group.reason === 'key-changed' ? group.candidates.find(c => !used.has(c.itemId) && c.current?.origin?.product === item.origin?.product) : null;
      if (twin) { used.add(twin.itemId); pairs[base + i] = twin.itemId; } else pairs[base + i] = 'new';
    });
  });
  const leftovers = Object.fromEntries(s1.detail.groups.flatMap(g => g.candidates).filter(c => !used.has(c.itemId)).map(c => [c.itemId, choiceOf(F.itemOf(storage, c.itemId) || c.current)]));
  return { pairs, leftovers };
}
const keepAll = () => 'keep';
const deleteShip = item => (item?.shipping ? 'delete' : 'keep');
// 영역 A 의 키 + p1 줄 번호를 함께 바꾼 장바구니
const rekeyLine = (over = {}) => standardCart({ A: { key: 'fa99', rows: [{ ...R.p1, seq: 150 }] }, ...over });

test('LINE-1 키 + 줄 번호 동시 변경: 확정 유료 p 유지는 거부(무변경·S1 유지), p 삭제는 허용·백업, Excel 이중 청구 없음', async () => {
  const ctx = await F.fresh();
  const p = await confirm(ctx, FEES.A, 3300);
  await F.importCart(ctx.storage, ctx.DS, rekeyLine(), 'rekey-line');
  const [s1] = F.openS1(ctx.storage);
  assert.ok(s1.detail.groups.some(g => g.reason === 'removal-unconfirmed' && g.candidates.some(c => c.itemId === p.id)), '전제: p removal-unconfirmed');
  assert.equal(F.shipOfSeller(ctx.storage, paidSeller('fa99')).length, 1, '전제: 새 유료 q 활성(members 겹침 없음 — 보류 대상 아님)');
  const before = F.clone(ctx.storage.data.draft.items);
  const keep = choices(ctx.storage, s1, keepAll);
  const r = await F.resolve(ctx.storage, ctx.DS, s1.id, keep.pairs, keep.leftovers);
  assert.equal(r.status, 'invalid', `위험한 유지 허용: ${JSON.stringify(r).slice(0, 160)}`);
  assert.equal(r.code, 'identity-pairs-invalid');
  assert.deepEqual(ctx.storage.data.draft.items, before, '거부인데 목록 변경');
  assert.ok(ctx.storage.data.draft.openIdentityReviews[s1.id], 'S1 닫힘');
  assert.equal((await F.excelRun(ctx.storage)).files.length, 0, 'S1 미해결인데 Excel');
  const del = choices(ctx.storage, s1, deleteShip);
  const ok = await F.resolve(ctx.storage, ctx.DS, s1.id, del.pairs, del.leftovers);
  assert.equal(ok.status, 'applied', JSON.stringify(ok).slice(0, 200));
  assert.equal(F.itemOf(ctx.storage, p.id), undefined);
  assert.equal(ctx.storage.keys(`draftBackup:${s1.id}:`).length, 1, '백업');
  assert.equal(activePaid(ctx.storage).filter(row => sharesProduct(row, 'products:9101|-')).length, 1, '같은 상품 유료 배송비 행 수');
  const run = await F.excelRun(ctx.storage);
  assert.deepEqual(F.excelShipping(run.files), [2500, 3000, 3500, 4000], `Excel 이중 청구 ${run.alerts.join(' / ')}`);
  assert.equal(flatIncoming(s1).some(i => i.shipping), false, 'removal-unconfirmed 에 새 배송비가 없어 1:1 짝은 표현 불가(관찰)');
});

test('LINE-2 대조: 이전 영역이 사라지고 새 유료 배송비가 없으면 유지 허용(제한 대상 아님), Excel 정상', async () => {
  const ctx = await F.fresh();
  const p = await confirm(ctx, FEES.A, 3300);
  await F.importCart(ctx.storage, ctx.DS, cartHtml(standardSections().filter(s => s.key !== FEES.A)), 'gone');
  const [s1] = F.openS1(ctx.storage);
  const keep = choices(ctx.storage, s1, keepAll);
  const r = await F.resolve(ctx.storage, ctx.DS, s1.id, keep.pairs, keep.leftovers);
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 200));
  assert.equal(F.itemOf(ctx.storage, p.id).totalPrice, 3300);
  assert.deepEqual(F.excelShipping((await F.excelRun(ctx.storage)).files), [2500, 3300, 3500, 4000]);
});

test('LINE-3 대조: 기존 판매자 유지(같은 키 승계) + 새 판매자 추가 → S1 없음, 새 행 정상 추가, 차단 없음', async () => {
  const ctx = await F.fresh();
  const p = await confirm(ctx, FEES.A);
  const p8 = { seq: 601, product: 9601, name: '[합성] 상품아', price: '6,100', qty: 1 };
  await F.importCart(ctx.storage, ctx.DS, cartHtml([...standardSections(), { kind: 'paid', key: 'fe05', fee: '2,000원', rows: [p8] }]), 'add-seller');
  assert.deepEqual([F.openS1(ctx.storage).length, F.openConflictIds(ctx.storage).length], [0, 0]);
  assert.equal(F.itemOf(ctx.storage, p.id).shipping.confirmedByUser, true);
  assert.equal(F.shipOfSeller(ctx.storage, paidSeller('fe05')).length, 1);
  assert.deepEqual(F.excelShipping((await F.excelRun(ctx.storage)).files), [2000, 2500, 3000, 3500, 4000]);
});

test('LINE-4 여러 판매자 동시 변경(A·B 키 + 줄 번호): 유지 거부, 둘 다 삭제하면 적용·Excel 중복 없음', async () => {
  const ctx = await F.fresh();
  const pA = await confirm(ctx, FEES.A, 3300);
  const pB = await confirm(ctx, FEES.B, 2700);
  await F.importCart(ctx.storage, ctx.DS, rekeyLine({ B: { key: 'fb99', rows: [{ ...R.p2, seq: 250 }] } }), 'multi');
  const [s1] = F.openS1(ctx.storage);
  for (const [label, choiceOf] of [['둘 다 유지', keepAll], ['A 만 유지', item => (item?.id === pA.id ? 'keep' : deleteShip(item))], ['B 만 유지', item => (item?.id === pB.id ? 'keep' : deleteShip(item))]]) {
    const c = choices(ctx.storage, s1, choiceOf);
    assert.equal((await F.resolve(ctx.storage, ctx.DS, s1.id, c.pairs, c.leftovers)).status, 'invalid', label);
  }
  const del = choices(ctx.storage, s1, deleteShip);
  assert.equal((await F.resolve(ctx.storage, ctx.DS, s1.id, del.pairs, del.leftovers)).status, 'applied');
  assert.deepEqual(F.excelShipping((await F.excelRun(ctx.storage)).files), [2500, 3000, 3500, 4000]);
});

test('LINE-5 다른 판매자: 이전 영역 제거 + 상품이 다른 새 판매자 추가 → 유지 허용(좁은 판별: 상품 겹침 없음) / 같은 상품을 새 줄로 파는 새 판매자 → 유지 거부(과차단 가능 사례)', async () => {
  const p8 = { seq: 601, product: 9601, name: '[합성] 상품아', price: '6,100', qty: 1 };
  {
    const ctx = await F.fresh();
    const p = await confirm(ctx, FEES.A, 3300);
    await F.importCart(ctx.storage, ctx.DS, cartHtml([...standardSections().filter(s => s.key !== FEES.A), { kind: 'paid', key: 'fe05', fee: '2,000원', rows: [p8] }]), 'other-seller');
    const [s1] = F.openS1(ctx.storage);
    const keep = choices(ctx.storage, s1, keepAll);
    assert.equal((await F.resolve(ctx.storage, ctx.DS, s1.id, keep.pairs, keep.leftovers)).status, 'applied', '상품이 다른 새 판매자인데 유지 거부(과차단)');
    assert.equal(F.itemOf(ctx.storage, p.id).totalPrice, 3300);
  }
  {
    const ctx = await F.fresh();
    await confirm(ctx, FEES.A, 3300);
    await F.importCart(ctx.storage, ctx.DS, cartHtml([...standardSections().filter(s => s.key !== FEES.A), { kind: 'paid', key: 'fe05', fee: '2,000원', rows: [{ ...R.p1, seq: 160 }] }]), 'same-product-new-seller');
    const [s1] = F.openS1(ctx.storage);
    const keep = choices(ctx.storage, s1, keepAll);
    assert.equal((await F.resolve(ctx.storage, ctx.DS, s1.id, keep.pairs, keep.leftovers)).status, 'invalid', '같은 상품 새 줄 유료 배송비와 공존 유지 허용');
  }
});

test('LINE-6 유료/무료/미확인 전이: 새 행이 무료(행 없음)·미확인이면 유지 허용(Excel 에 둘이 함께 나갈 수 없음), 이전 행이 무료 확인이면 유지 허용', async () => {
  for (const [label, fee] of [['새 행 무료', '무료'], ['새 행 미확인', '3,000원 (5만원 이상 무료)']]) {
    const ctx = await F.fresh();
    await confirm(ctx, FEES.A, 3300);
    await F.importCart(ctx.storage, ctx.DS, rekeyLine({ A: { key: 'fa99', fee, rows: [{ ...R.p1, seq: 150 }] } }), `to-${label}`);
    const [s1] = F.openS1(ctx.storage);
    const keep = choices(ctx.storage, s1, keepAll);
    assert.equal((await F.resolve(ctx.storage, ctx.DS, s1.id, keep.pairs, keep.leftovers)).status, 'applied', label);
    const run = await F.excelRun(ctx.storage);
    assert.deepEqual(F.excelShipping(run.files), [2500, 3300, 3500, 4000], `${label}: Excel`);
  }
  // 이전 행이 사용자 무료 확인(0) → 새 유료 q 와 함께여도 Excel 에는 q 만
  const ctx = await F.fresh();
  const [pA] = F.shipOfSeller(ctx.storage, paidSeller(FEES.A));
  await F.edit(ctx.storage, ctx.DS, pA.id, { totalPrice: 0, shipping: { ...pA.shipping, status: 'free', confirmedByUser: true } });
  await F.importCart(ctx.storage, ctx.DS, rekeyLine(), 'free-old');
  const [s1] = F.openS1(ctx.storage);
  const keep = choices(ctx.storage, s1, keepAll);
  assert.equal((await F.resolve(ctx.storage, ctx.DS, s1.id, keep.pairs, keep.leftovers)).status, 'applied', '이전 무료 확인 유지');
  assert.deepEqual(F.excelShipping((await F.excelRun(ctx.storage)).files), [2500, 3000, 3500, 4000]);
});

test('LINE-7 거부된 유지의 중복 제출·stale token·삭제 해결 저장 실패 — 무변경·거짓 성공 없음·재처리 1회', async () => {
  const ctx = await F.fresh();
  const p = await confirm(ctx, FEES.A, 3300);
  await F.importCart(ctx.storage, ctx.DS, rekeyLine(), 'rk');
  const [s1] = F.openS1(ctx.storage);
  const token = await F.tokenOf(ctx.storage, s1.id);
  const keep = choices(ctx.storage, s1, keepAll);
  const keepOp = { type: 'identity-resolve', source: 'editor', requestId: `r1-${Date.now().toString(36)}-lkeep`, createdAt: new Date().toISOString(), reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, ...keep };
  const before = F.clone(ctx.storage.data.draft.items);
  assert.equal((await F.submit(ctx.storage, ctx.DS, keepOp)).status, 'invalid');
  assert.equal((await F.submit(ctx.storage, ctx.DS, keepOp)).status, 'invalid', '재전송이 다른 결과');
  assert.deepEqual(ctx.storage.data.draft.items, before);
  // stale: 후보 rev 변경 뒤 옛 token
  const draft = F.clone(ctx.storage.data.draft);
  draft.revs[p.id] = (draft.revs[p.id] ?? 0) + 99;
  await ctx.storage.set({ draft });
  const del = choices(ctx.storage, s1, deleteShip);
  assert.equal((await F.submit(ctx.storage, ctx.DS, { type: 'identity-resolve', source: 'editor', reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, ...del })).status, 'stale');
  assert.ok(F.itemOf(ctx.storage, p.id), 'stale 인데 삭제');
  // 저장 실패: 최신 token 으로 삭제 해결, draft 쓰기 실패 → 무변경 → 재처리 1회
  const [fresh] = F.openS1(ctx.storage);
  const t2 = await F.tokenOf(ctx.storage, fresh.id);
  const op = { type: 'identity-resolve', source: 'editor', requestId: `r1-${Date.now().toString(36)}-ldel`, createdAt: new Date().toISOString(), reviewId: fresh.id, gen: t2.gen, recordDigest: t2.recordDigest, ...choices(ctx.storage, fresh, deleteShip) };
  const snap = F.clone(ctx.storage.data.draft.items);
  let injected = false;
  ctx.storage.failWhen = value => { const hit = Object.prototype.hasOwnProperty.call(value, 'draft'); if (hit) injected = true; return hit; };
  ctx.storage.data[`draftOp:${op.requestId}`] = op;
  const result = (await ctx.storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op.requestId })).result;
  ctx.storage.failWhen = null;
  assert.ok(injected);
  assert.notEqual(result?.status, 'applied', '거짓 성공');
  assert.deepEqual(ctx.storage.data.draft.items, snap, '일부 적용');
  await ctx.storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await F.settle(ctx.storage);
  assert.equal(ctx.storage.data.draft.done[op.requestId]?.s, 'applied');
  assert.equal(F.itemOf(ctx.storage, p.id), undefined);
  assert.equal(activePaid(ctx.storage).filter(row => sharesProduct(row, 'products:9101|-')).length, 1);
});
