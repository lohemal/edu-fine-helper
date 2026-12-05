// H-SHIP-REKEY-DUP-1(Codex 설계 검토 High, 사용자 승인 수정 (b)+(c) 2026-12-05) — 11번가 배송비 요소 키가 바뀐 재가져오기의 이중 청구.
//  수정 전 경로: 키 변경 → 확정 p 는 removal-unconfirmed S1(incoming 없음) + 새 q 는 즉시 활성 추가 → p '유지' → S1 종료 → Excel 에 p·q 두 유료 행.
//  (b) 조정자: 확정 p 와 새 q 의 group.members(비어 있지 않음)가 같거나 겹치면 판매자 키가 달라도 q 를 바로 넣지 않고 p·q 를 shipping-group S1 하나에 보류.
//      'q 새 행 + p 유지'는 거부(identity-pairs-invalid, 효과 없음). 명시 1:1 짝(inheritShipping — p id·사용자 금액 유지, 차이는 S2, 그룹이 달라 base null·이전 기준선 삭제)
//      또는 '새 행 전부 + 이전 행 삭제(백업)'만 허용. 자동 승계는 기존 exact(같은 판매자 키 + 같은 members)뿐. 겹침은 사용자 확인 후보 근거일 뿐.
//  (c) Excel 직전: 같은 쇼핑몰 활성(제외 아님) 유료 배송비 행끼리 members 가 같거나 겹치면 파일 생성 차단(경고 후 진행 없음, 자동 합산·병합·삭제 없음).
//  합성 값만, Chrome 미실행.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, waitFor } = require('./helpers/editor-page');
const { cartHtml, standardSections, standardCart, R, FEES } = require('./helpers/elevenst-real-cart');
const F = require('./helpers/elevenst-flow');

const paidSeller = key => `delivery_fee_sum:${key}`;
const memberOf = spec => `products:${spec.product}|${spec.option || '-'}|basket:${spec.seq}`;
const freeSeller = specs => `section-members:${JSON.stringify(specs.map(memberOf).sort())}`;
const activeShips = storage => F.shipsOf(storage).filter(item => item.excluded === undefined);
const overlapping = (storage, spec) => activeShips(storage).filter(item => (item.shipping.group?.members || []).includes(memberOf(spec)));
const flatIncoming = s1 => s1.detail.groups.flatMap(group => group.incoming);
const shipIndexes = s1 => flatIncoming(s1).map((item, index) => [item, index]).filter(([item]) => item.name === '배송비' && item.shipping).map(([, index]) => index);
const allNew = s1 => Object.fromEntries(flatIncoming(s1).map((item, index) => [index, 'new']));
const candidateIds = s1 => s1.detail.groups.flatMap(group => group.candidates.map(c => c.itemId));

// 유료 영역 A(키 fa01, members [p1]) 배송비를 사용자가 3,300 으로 확정한 상태
async function confirmA(amount = 3300) {
  const ctx = await F.fresh();
  const [p] = F.shipOfSeller(ctx.storage, paidSeller(FEES.A));
  await F.edit(ctx.storage, ctx.DS, p.id, { totalPrice: amount, shipping: { ...p.shipping, status: 'paid', confirmedByUser: true } });
  return { ...ctx, p: F.itemOf(ctx.storage, p.id) };
}
// 키 A → B(members 같음, 장바구니 3,000) 재가져오기
async function rekeyA(ctx, tag = 'rekey', over = {}) {
  await F.importCart(ctx.storage, ctx.DS, standardCart({ A: { key: 'fa99' }, ...over }), tag);
  const [s1] = F.openS1(ctx.storage);
  return s1;
}

test('REKEY-1 키 A→B·members 같음: 새 q 는 활성 추가 없음, p·q 가 shipping-group S1 하나에 보류, p 무변경, Excel 차단', async () => {
  const ctx = await confirmA();
  const s1 = await rekeyA(ctx);
  assert.equal(F.shipOfSeller(ctx.storage, paidSeller('fa99')).length, 0, '새 q 가 바로 활성 행으로 추가됨(이중 청구 경로)');
  assert.deepEqual(F.itemOf(ctx.storage, ctx.p.id), ctx.p, '이전 확정 행이 바뀜');
  assert.equal(F.openS1(ctx.storage).length, 1, 'S1 기록 수');
  const groups = F.s1Groups(ctx.storage).filter(g => g.candidates.some(c => c.itemId === ctx.p.id));
  assert.equal(groups.length, 1, 'p 가 든 S1 묶음 수');
  assert.equal(groups[0].reason, 'shipping-group', `묶음 사유 ${groups[0].reason}`);
  assert.deepEqual(groups[0].incoming.filter(i => i.shipping).map(i => [i.shipping.group.seller, i.totalPrice]), [[paidSeller('fa99'), 3000]], '보류된 q');
  assert.ok(s1);
  assert.equal(overlapping(ctx.storage, R.p1).length, 1, 'p1 배송 묶음 활성 행 수');
  assert.equal((await F.excelRun(ctx.storage)).files.length, 0, 'S1 미해결인데 Excel');
});

test('REKEY-2 q 새 행 + p 유지 → identity-pairs-invalid·효과 없음·S1 유지', async () => {
  const ctx = await confirmA();
  const s1 = await rekeyA(ctx);
  const idx = shipIndexes(s1);
  assert.equal(idx.length, 1, '전제: 보류된 q 1');
  const before = F.clone(ctx.storage.data.draft.items);
  const r = await F.resolve(ctx.storage, ctx.DS, s1.id, allNew(s1), Object.fromEntries(candidateIds(s1).map(id => [id, 'keep'])));
  assert.equal(r.status, 'invalid', `유지 + 새 행 허용: ${JSON.stringify(r).slice(0, 200)}`);
  assert.equal(r.code, 'identity-pairs-invalid');
  assert.deepEqual(ctx.storage.data.draft.items, before, '거부인데 목록 변경');
  assert.ok(ctx.storage.data.draft.openIdentityReviews[s1.id], 'S1 닫힘');
});

test('REKEY-3 1:1 짝 → p id·3,300 유지, 그룹 B/M, 차이 3,000 은 S2 하나(base null, 이전 기준선 삭제), S2 해결 전 Excel 차단, 해결 뒤 Excel 정확·재가져오기 재발 없음', async () => {
  const ctx = await confirmA();
  const s1 = await rekeyA(ctx);
  const [q] = shipIndexes(s1);
  const r = await F.resolve(ctx.storage, ctx.DS, s1.id, { ...allNew(s1), [q]: ctx.p.id }, {});
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 300));
  const after = F.itemOf(ctx.storage, ctx.p.id);
  assert.deepEqual([after.id, after.totalPrice, after.shipping.status, after.shipping.confirmedByUser], [ctx.p.id, 3300, 'paid', true]);
  assert.equal(after.shipping.group.seller, paidSeller('fa99'));
  assert.deepEqual(after.shipping.group.members, [memberOf(R.p1)]);
  assert.equal(after.extracted, undefined, 'GROUP-1: 다른 그룹 기준선이 남음');
  assert.equal(overlapping(ctx.storage, R.p1).length, 1, '배송비 행 중복');
  const records = F.conflictRecords(ctx.storage);
  assert.equal(records.length, 1, 'S2 수');
  assert.deepEqual(records[0].items.map(i => [i.itemId, i.fields.totalPrice]), [[ctx.p.id, { base: null, current: 3300, incoming: 3000 }]]);
  assert.equal((await F.excelRun(ctx.storage)).files.length, 0, 'S2 미해결인데 Excel');
  assert.equal((await F.resolveS2(ctx.storage, ctx.DS, records[0], { [ctx.p.id]: { totalPrice: 'current' } })).status, 'applied');
  const run = await F.excelRun(ctx.storage);
  assert.equal(run.files.length, 1, `Excel 안 됨 ${run.alerts.join(' / ')}`);
  assert.deepEqual(F.excelShipping(run.files), [2500, 3300, 3500, 4000], 'Excel 배송비(무료 후보 unknown 제외)');
  for (const tag of ['again1', 'again2']) {
    await F.importCart(ctx.storage, ctx.DS, standardCart({ A: { key: 'fa99' } }), tag);
    assert.deepEqual([F.openS1(ctx.storage).length, F.openConflictIds(ctx.storage).length], [0, 0], `${tag}: S1/S2 재발`);
    assert.equal(F.itemOf(ctx.storage, ctx.p.id).totalPrice, 3300);
  }
});

test('REKEY-4 q 새 행 + p 삭제 → 백업, p1 배송 묶음 활성 행은 q 하나(3,000·미확정), Excel 정확', async () => {
  const ctx = await confirmA();
  const s1 = await rekeyA(ctx);
  const r = await F.resolve(ctx.storage, ctx.DS, s1.id, allNew(s1), Object.fromEntries(candidateIds(s1).map(id => [id, 'delete'])));
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 300));
  assert.equal(F.itemOf(ctx.storage, ctx.p.id), undefined, 'p 남음');
  const rows = overlapping(ctx.storage, R.p1);
  assert.deepEqual(rows.map(i => [i.shipping.group.seller, i.totalPrice, i.shipping.confirmedByUser === true]), [[paidSeller('fa99'), 3000, false]]);
  const backups = ctx.storage.keys(`draftBackup:${s1.id}:`);
  assert.equal(backups.length, 1, '백업 수');
  assert.deepEqual(ctx.storage.data[backups[0]].conflict.items.find(i => i.itemId === ctx.p.id)?.current, ctx.p, '백업의 해결 전 값');
  const run = await F.excelRun(ctx.storage);
  assert.deepEqual(F.excelShipping(run.files), [2500, 3000, 3500, 4000]);
});

test('REKEY-5a 같은 키 회귀: 확정 행은 기존 exact 규칙으로 자동 승계(S1 없음), 순서 변경 + 키 변경은 REKEY-1 과 같은 보류', async () => {
  const ctx = await confirmA(3000);
  await F.importCart(ctx.storage, ctx.DS, standardCart(), 'same');
  assert.deepEqual([F.openS1(ctx.storage).length, F.openConflictIds(ctx.storage).length], [0, 0], '같은 키·같은 금액인데 S1/S2');
  assert.equal(F.itemOf(ctx.storage, ctx.p.id).shipping.confirmedByUser, true);
  const ctx2 = await confirmA();
  const sections = standardSections({ A: { key: 'fa99' } }).reverse();
  await F.importCart(ctx2.storage, ctx2.DS, cartHtml(sections), 'rekey-reordered');
  assert.equal(F.shipOfSeller(ctx2.storage, paidSeller('fa99')).length, 0, '순서 변경 + 키 변경: q 활성 추가');
  assert.ok(F.s1Groups(ctx2.storage).some(g => g.reason === 'shipping-group' && g.candidates.some(c => c.itemId === ctx2.p.id)));
});

test('REKEY-5b 키 변경 + members 일부 겹침(영역 C 의 상품 하나가 D 로 이동): 겹치는 새 행 모두 보류, 모호 → 짝·유지 거부, 새 행 전부 + 이전 행 삭제만', async () => {
  const ctx = await F.fresh();
  const [pC] = F.shipOfSeller(ctx.storage, paidSeller(FEES.C));
  await F.edit(ctx.storage, ctx.DS, pC.id, { shipping: { ...pC.shipping, status: 'paid', confirmedByUser: true } });
  const sections = standardSections({ C: { key: 'fc99' } });
  const c = sections.find(s => s.key === 'fc99');
  const moved = c.rows.pop();
  sections.find(s => s.key === FEES.D).rows.push(moved);
  await F.importCart(ctx.storage, ctx.DS, cartHtml(sections), 'partial');
  assert.equal(F.shipOfSeller(ctx.storage, paidSeller('fc99')).length + F.shipOfSeller(ctx.storage, paidSeller(FEES.D)).length, 0, '겹치는 새 행이 활성 추가됨');
  const [s1] = F.openS1(ctx.storage);
  const group = s1.detail.groups.find(g => g.candidates.some(cand => cand.itemId === pC.id));
  assert.deepEqual(group.incoming.filter(i => i.shipping).map(i => i.shipping.group.seller).sort(), [paidSeller(FEES.D), paidSeller('fc99')].sort(), '보류된 새 행');
  const before = F.clone(ctx.storage.data.draft.items);
  const others = Object.fromEntries(candidateIds(s1).filter(id => id !== pC.id).map(id => [id, 'keep']));
  for (const index of shipIndexes(s1)) {
    const r = await F.resolve(ctx.storage, ctx.DS, s1.id, { ...allNew(s1), [index]: pC.id }, others);
    assert.equal(r.status, 'invalid', '모호한데 1:1 짝 허용');
  }
  const keep = await F.resolve(ctx.storage, ctx.DS, s1.id, allNew(s1), { ...others, [pC.id]: 'keep' });
  assert.equal(keep.status, 'invalid', '유지 허용');
  assert.deepEqual(ctx.storage.data.draft.items, before);
  const a = await F.resolve(ctx.storage, ctx.DS, s1.id, allNew(s1), { ...others, [pC.id]: 'delete' });
  assert.equal(a.status, 'applied', JSON.stringify(a).slice(0, 300));
  assert.equal(F.itemOf(ctx.storage, pC.id), undefined);
  assert.deepEqual(F.excelShipping((await F.excelRun(ctx.storage)).files), [2500, 3000, 3500, 4000]);
});

test('REKEY-5c 키 변경 + members 겹침 없음: 보류 없이 기존 removal-unconfirmed, 유지하면 두 행이 남지만 구조상 같은 배송 묶음 근거가 없어 Excel 가드 대상 아님(설명용 관찰)', async () => {
  const ctx = await confirmA();
  const p8 = { seq: 601, product: 9601, name: '[합성] 상품아', price: '6,100', qty: 1 };
  await F.importCart(ctx.storage, ctx.DS, standardCart({ A: { key: 'fa99', rows: [p8] } }), 'disjoint');
  const groups = F.s1Groups(ctx.storage);
  assert.ok(groups.some(g => g.reason === 'removal-unconfirmed' && g.candidates.some(c => c.itemId === ctx.p.id)), '기존 경로 아님');
  assert.equal(F.shipOfSeller(ctx.storage, paidSeller('fa99')).length, 1, '겹침 없는 새 행은 기존대로 추가');
  const [s1] = F.openS1(ctx.storage);
  const r = await F.resolve(ctx.storage, ctx.DS, s1.id, allNew(s1), Object.fromEntries(candidateIds(s1).map(id => [id, 'keep'])));
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 200));
  const run = await F.excelRun(ctx.storage);
  assert.equal(run.files.length, 1, `겹침 없는 두 행인데 차단 ${run.alerts.join(' / ')}`);
  assert.deepEqual(F.excelShipping(run.files), [2500, 3000, 3300, 3500, 4000], '사용자가 이전 상품(p1)과 그 배송비를 명시 유지한 결과');
});

test('REKEY-6a 여러 판매자·여러 q: A·B 둘 다 키 변경 → 각자 1:1 짝만 허용(교차 짝 거부), A 만 S2', async () => {
  const ctx = await confirmA();
  const [pB] = F.shipOfSeller(ctx.storage, paidSeller(FEES.B));
  await F.edit(ctx.storage, ctx.DS, pB.id, { shipping: { ...pB.shipping, status: 'paid', confirmedByUser: true } });
  await F.importCart(ctx.storage, ctx.DS, standardCart({ A: { key: 'fa99' }, B: { key: 'fb99' } }), 'rekey2');
  assert.equal(F.shipOfSeller(ctx.storage, paidSeller('fa99')).length + F.shipOfSeller(ctx.storage, paidSeller('fb99')).length, 0);
  const [s1] = F.openS1(ctx.storage);
  const flat = flatIncoming(s1);
  const qA = flat.findIndex(i => i.shipping?.group?.seller === paidSeller('fa99'));
  const qB = flat.findIndex(i => i.shipping?.group?.seller === paidSeller('fb99'));
  assert.ok(qA >= 0 && qB >= 0, '전제: q 둘 보류');
  const cross = await F.resolve(ctx.storage, ctx.DS, s1.id, { ...allNew(s1), [qA]: pB.id, [qB]: ctx.p.id }, {});
  assert.equal(cross.status, 'invalid', '교차 짝 허용');
  const r = await F.resolve(ctx.storage, ctx.DS, s1.id, { ...allNew(s1), [qA]: ctx.p.id, [qB]: pB.id }, {});
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 300));
  assert.deepEqual(F.conflictRecords(ctx.storage).flatMap(rec => rec.items.map(i => i.itemId)), [ctx.p.id], 'S2 대상');
  assert.equal(activeShips(ctx.storage).length, 5, '배송비 행 수');
});

test('REKEY-6b 무료↔유료·unknown: 무료 확인 행의 영역이 유료(새 키)로 바뀌면 보류 + 짝이면 S2(무료 0 vs 유료 2,000); 확정 유료 영역이 판매자 미확인(unknown)으로 바뀌면 기존 보류', async () => {
  const ctx = await F.fresh();
  const [pF] = F.shipOfSeller(ctx.storage, freeSeller([R.p7]));
  await F.edit(ctx.storage, ctx.DS, pF.id, { totalPrice: 0, shipping: { ...pF.shipping, status: 'free', confirmedByUser: true } });
  const sections = standardSections();
  sections[4] = { kind: 'paid', key: 'fe05', fee: '2,000원', rows: [R.p7] };
  await F.importCart(ctx.storage, ctx.DS, cartHtml(sections), 'free-to-paid');
  assert.equal(F.shipOfSeller(ctx.storage, paidSeller('fe05')).length, 0, '유료로 바뀐 새 행 활성 추가');
  const [s1] = F.openS1(ctx.storage);
  const [q] = shipIndexes(s1);
  assert.equal((await F.resolve(ctx.storage, ctx.DS, s1.id, allNew(s1), { [pF.id]: 'keep' })).status, 'invalid', '무료 유지 + 유료 새 행');
  const r = await F.resolve(ctx.storage, ctx.DS, s1.id, { ...allNew(s1), [q]: pF.id }, {});
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 300));
  const [record] = F.conflictRecords(ctx.storage);
  assert.deepEqual(record.items[0].fields, { totalPrice: { base: null, current: 0, incoming: 2000 }, shipping: { base: null, current: 'free', incoming: 'paid' } });
  assert.deepEqual([F.itemOf(ctx.storage, pF.id).totalPrice, F.itemOf(ctx.storage, pF.id).shipping.status], [0, 'free'], '고르기 전 덮어씀');
  // 유료 확정 → 판매자 미확인(영역 위반: 판매자 합계 2)
  const c2 = await confirmA();
  await F.importCart(c2.storage, c2.DS, standardCart({ A: { totals: 2 } }), 'to-unverified');
  assert.ok(F.s1Groups(c2.storage).some(g => g.reason === 'shipping-group' && g.candidates.some(c => c.itemId === c2.p.id)), '미확인 관측 보류');
  assert.equal(activeShips(c2.storage).filter(s => s.shipping.group.seller === null).length, 0, '미확인 새 행 활성 추가');
  assert.deepEqual(F.itemOf(c2.storage, c2.p.id), c2.p);
});

test('REKEY-7 stale token·중복 제출·저장 실패·readback 되돌림 — 부분 적용·두 활성 행·거짓 성공 없음, 재처리 1회', async () => {
  { // stale: 후보 rev 변경
    const ctx = await confirmA();
    const s1 = await rekeyA(ctx);
    const token = await F.tokenOf(ctx.storage, s1.id);
    const draft = F.clone(ctx.storage.data.draft);
    draft.revs[ctx.p.id] = (draft.revs[ctx.p.id] ?? 0) + 99;
    await ctx.storage.set({ draft });
    const [q] = shipIndexes(s1);
    const r = await F.submit(ctx.storage, ctx.DS, { type: 'identity-resolve', source: 'editor', reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: { ...allNew(s1), [q]: ctx.p.id }, leftovers: {} });
    assert.equal(r.status, 'stale');
    assert.equal(overlapping(ctx.storage, R.p1).length, 1, 'stale 인데 활성 행 변화');
  }
  for (const mode of ['draft', 'readback']) {
    const ctx = await confirmA();
    const s1 = await rekeyA(ctx);
    const token = await F.tokenOf(ctx.storage, s1.id);
    const [q] = shipIndexes(s1);
    const op = { type: 'identity-resolve', source: 'editor', requestId: `r1-${Date.now().toString(36)}-rk${mode}`, createdAt: new Date().toISOString(), reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: { ...allNew(s1), [q]: ctx.p.id }, leftovers: {} };
    const before = F.clone(ctx.storage.data.draft.items);
    let injected = false;
    if (mode === 'readback') {
      const prior = F.clone(ctx.storage.data.draft);
      ctx.storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.identityResolved?.[s1.id]) { injected = true; ctx.storage.data.draft = F.clone(prior); } };
    } else ctx.storage.failWhen = value => { const hit = Object.prototype.hasOwnProperty.call(value, 'draft'); if (hit) injected = true; return hit; };
    ctx.storage.data[`draftOp:${op.requestId}`] = op;
    const result = (await ctx.storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op.requestId })).result;
    ctx.storage.afterSet = null;
    ctx.storage.failWhen = null;
    assert.ok(injected, `${mode}: 주입`);
    assert.notEqual(result?.status, 'applied', `${mode}: 거짓 성공`);
    assert.deepEqual(ctx.storage.data.draft.items, before, `${mode}: 일부 적용`);
    await ctx.storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await F.settle(ctx.storage);
    assert.equal(ctx.storage.data.draft.done[op.requestId]?.s, 'applied', `${mode}: 재처리`);
    assert.equal(overlapping(ctx.storage, R.p1).length, 1, `${mode}: 활성 행 1`);
    const snap = F.clone(ctx.storage.data.draft.items);
    const again = await F.submit(ctx.storage, ctx.DS, op);
    assert.ok(['applied', 'duplicate'].includes(again.status), `${mode}: 재전송 ${again.status}`);
    assert.deepEqual(ctx.storage.data.draft.items, snap, `${mode}: 재전송이 바꿈`);
    assert.equal(F.conflictRecords(ctx.storage).length, 1, `${mode}: S2 1건`);
  }
});

test('REKEY-8 반복 재가져오기 수렴: 보류 S1 은 1건 유지, 짝 뒤 열린 S2 도 1건(S2-SI2)·사용자 값·기준선 없음 유지 → [현재 목록 값] 뒤 기준선 = 관측, 재발 없음', async () => {
  const ctx = await confirmA();
  await rekeyA(ctx);
  for (const tag of ['r1', 'r2']) {
    await F.importCart(ctx.storage, ctx.DS, standardCart({ A: { key: 'fa99' } }), `held-${tag}`);
    assert.equal(F.openS1(ctx.storage).length, 1, `${tag}: S1 수`);
    assert.equal(F.shipOfSeller(ctx.storage, paidSeller('fa99')).length, 0, `${tag}: q 활성`);
    assert.deepEqual(F.itemOf(ctx.storage, ctx.p.id), ctx.p, `${tag}: p 변경`);
  }
  const [s1] = F.openS1(ctx.storage);
  const [q] = shipIndexes(s1);
  assert.equal((await F.resolve(ctx.storage, ctx.DS, s1.id, { ...allNew(s1), [q]: ctx.p.id }, {})).status, 'applied');
  const firstId = F.conflictRecords(ctx.storage)[0].id;
  for (const tag of ['s1', 's2']) {
    await F.importCart(ctx.storage, ctx.DS, standardCart({ A: { key: 'fa99' } }), `s2-${tag}`);
    const records = F.conflictRecords(ctx.storage);
    assert.deepEqual(records.map(r => r.id), [firstId], `${tag}: S2 수렴`);
    assert.deepEqual(records[0].items[0].fields.totalPrice, { base: null, current: 3300, incoming: 3000 }, `${tag}: 기준`);
    assert.equal(F.itemOf(ctx.storage, ctx.p.id).totalPrice, 3300);
    assert.equal(F.itemOf(ctx.storage, ctx.p.id).extracted, undefined, `${tag}: 해결 전 기준선 생성`);
  }
  const [record] = F.conflictRecords(ctx.storage);
  assert.equal((await F.resolveS2(ctx.storage, ctx.DS, record, { [ctx.p.id]: { totalPrice: 'current' } })).status, 'applied');
  assert.equal(F.itemOf(ctx.storage, ctx.p.id).extracted?.totalPrice, 3000);
  await F.importCart(ctx.storage, ctx.DS, standardCart({ A: { key: 'fa99' } }), 'after');
  assert.deepEqual([F.openS1(ctx.storage).length, F.openConflictIds(ctx.storage).length], [0, 0]);
});

// ---- (c) Excel 직전 가드: 저장소에 p·q 가 이미 공존(손상·이전 상태) ----
async function coexist(mutate) {
  const ctx = await confirmA();
  const draft = F.clone(ctx.storage.data.draft);
  const p = draft.items.find(item => item.id === ctx.p.id);
  const q = F.clone(p);
  q.id = `${p.id}-dup`;
  q.totalPrice = 3000; q.unitPrice = 3000;
  q.sellerKey = 'fa99';
  q.shipping = { ...q.shipping, sellerKey: 'fa99', confirmedByUser: false, group: { ...q.shipping.group, seller: paidSeller('fa99') } };
  mutate?.(q, draft);
  draft.items.push(q);
  draft.revs[q.id] = draft.seq;
  await ctx.storage.set({ draft });
  return ctx;
}
test('REKEY-9 Excel 가드: 같은 members 의 활성 유료 배송비 두 행이 이미 공존하면 실제 생성 경로(Excel 만들기)가 파일을 만들지 않고 한국어 안내', async () => {
  const ctx = await coexist();
  const run = await F.excelRun(ctx.storage);
  assert.equal(run.files.length, 0, '중복 유료 배송비인데 Excel 생성');
  assert.ok(run.alerts.some(m => /배송비 충돌/.test(m)), `안내 없음 ${run.alerts.join(' / ')}`);
  assert.equal(F.itemOf(ctx.storage, `${ctx.p.id}-dup`).totalPrice, 3000, '자동 변경');
  assert.equal(F.itemOf(ctx.storage, ctx.p.id).totalPrice, 3300, '자동 변경');
  // 일부 겹침도 차단
  const partial = await coexist(q => { q.shipping.group.members = [...q.shipping.group.members, 'products:9999|-|basket:999']; });
  assert.equal((await F.excelRun(partial.storage)).files.length, 0, '일부 겹침인데 Excel');
});
test('REKEY-9b Excel 가드 대조: 한쪽이 unknown·무료·제외이거나 members 가 겹치지 않거나 다른 쇼핑몰이면 차단하지 않음(unknown 을 유료·0원으로 바꾸지 않음)', async () => {
  const cases = {
    unknown: q => { q.shipping.status = 'unknown'; q.totalPrice = 0; q.unitPrice = 0; },
    excluded: q => { q.excluded = { reason: 'unchecked', since: 1, requestId: 'r1-x' }; },
    disjoint: q => { q.shipping.group.members = ['products:9999|-|basket:999']; }
  };
  for (const [label, mutate] of Object.entries(cases)) {
    const ctx = await coexist(mutate);
    const run = await F.excelRun(ctx.storage);
    assert.equal(run.files.length, 1, `${label}: 차단됨 ${run.alerts.join(' / ')}`);
    if (label === 'unknown') assert.equal(F.itemOf(ctx.storage, `${ctx.p.id}-dup`).shipping.status, 'unknown', 'unknown 변경');
  }
});
