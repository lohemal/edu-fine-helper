// 출시 차단 M-UPGRADE-1 남은 경로(사용자 승인 2026-12-04): v1.1.2 이전 품목(관측 출처 provenance 없음)을 S1(legacy-unmatched) 해결에서
//  '제외'(Excel 제외)로 고르면, 그 품목이 출처 없이 남아 관측 순서 판정(observationPlan)의 출처 혼재 규칙이 그 쇼핑몰의 이후 가져오기를 계속 보류한다.
//  승인된 해결(exclude): 출처를 만들지 않고, 유효한 사용자 제외 증거가 있는 출처 없는 이전 품목만 출처 혼재 판정에서 뺀다.
//   유효 증거 = 품목 excluded.requestId 가 그 S1 을 해결한 identity-resolve 요청 id + 같은 requestId 의 identityResolved 항목(how:'user', seq = excluded.since)
//   + 그 해결의 기존 백업(draftBackup:<reviewId>:<requestId>)이 같은 품목·같은 쇼핑몰·'exclude' 선택을 기록. 손상·불일치면 빼지 않는다(보류 유지, fail-closed).
//  discard-held(관측 순서 보류 폐기)는 증거에 관측 digest(oh)가 없어 이번 수정 범위 밖(결정 제안) — 대신 열린 legacy S1 을 해결하면 풀리는지만 확인한다.
// 저장 형태는 tests/fixtures/v112-storage-snapshot.json 과 같은 형식의 합성 데이터(fixture 파일 무변경). 합성 11번가 DOM 만.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST } = require('./helpers/dom');
const { createStorage, openPopup, waitFor } = require('./helpers/editor-page');

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const eItem = ({ seq, product, name, price = '3,000', seller = 's1', option = '', qty = 1, checked = true }) => `<li class="prd_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='{"basket_sequence":"${seq}","content_name":"${name}"}'>${name}</a></div>
    ${option ? `<div class="prd_option"><span class="option_txt">${option}</span></div>` : ''}
    <input class="input_count_modify" name="qty_${seq}" value="${qty}" data-log-body='{"basket_sequence":"${seq}","order_quantity":"${qty}"}'>
    <div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div></li>`;
const eSeller = (items, seller = 's1', fee = '2,500원') => `<div class="seller_box"><ul>${items.join('')}</ul>${fee === null ? '' : `<div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">${fee}</span></div>`}</div>`;
const eCart = (...sellers) => page(sellers.join(''));

const MALL = '11번가';
const T0 = Date.now() - 3 * 3600000;
const at = k => T0 + k * 2000;
const SEEN_FIELDS = ['product', 'variant', 'seller', 'line', 'occ'];
const seenOf = items => items.filter(item => item.name !== '배송비' && item.origin)
  .map(item => ({ origin: Object.fromEntries(SEEN_FIELDS.map(f => [f, item.origin[f] ?? null])), selected: item.selected !== false }));
const cart = html => extract(html, ELEVENST);
function importOp(ex, { k, tag, baseSeq, oh }) {
  return {
    type: 'import', source: 'popup', mall: MALL, baseSeq, requestId: `r1-${at(k).toString(36)}-${tag}`, createdAt: new Date(at(k) + 300).toISOString(),
    items: clone(ex.items.filter(item => item.selected)), coverage: clone(ex.coverage), extractedAt: new Date(at(k)).toISOString(),
    seen: seenOf(ex.items), complete: ex.coverage?.complete === true, oh
  };
}
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0, 8000);
async function client(storage) { const popup = await openPopup(storage, { ok: true, mall: MALL, items: [] }, { url: ELEVENST.url }); return popup.window.DraftStore; }
async function submit(storage, DS, op) { const result = await DS.submit(op); await settle(storage); return clone(result); }
const itemOf = (storage, id) => clone((storage.data.draft?.items || []).find(item => item.id === id));
const openS1 = storage => Object.entries(storage.data.draft?.openIdentityReviews || {}).map(([id, pointer]) => ({ id, pointer, detail: storage.data[`draftIdentityReview:${id}:${pointer?.gen}`] }));
const resultOf = (storage, op) => storage.data.draft.opResults?.[op.requestId];
const applyPath = (storage, op) => { const r = resultOf(storage, op); return r?.status === 'applied' && !r.unchanged && r.observation === undefined && r.importStatus === undefined; };
const notHeld = (storage, op) => { const r = resultOf(storage, op); return r?.status === 'applied' && r.observation === undefined; };
const held = (storage, op) => resultOf(storage, op)?.observation === 'out-of-order';
const hasObservation = item => Boolean(item?.provenance && typeof item.provenance.requestId === 'string' && Number.isInteger(item.provenance.appliedSeq));
const userView = item => item && { id: item.id, option: item.option, name: item.name, quantity: item.quantity, totalPrice: item.totalPrice, source: item.source, url: item.url };
async function tokenOf(storage, reviewId) {
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  const key = `draftIdentityReview:${reviewId}:${gen}`;
  const u = storage.ensureWorker().context.HelperUtils;
  return { gen, key, recordDigest: u.srv1.digest(u.a2.realmCopy(storage.data[key]).value).digest };
}
async function resolve(storage, DS, reviewId, pairs, leftovers) {
  const token = await tokenOf(storage, reviewId);
  return submit(storage, DS, { type: 'identity-resolve', source: 'editor', reviewId, gen: token.gen, recordDigest: token.recordDigest, pairs, leftovers });
}
async function discardHeld(storage, DS, reviewId) {
  const token = await tokenOf(storage, reviewId);
  return submit(storage, DS, { type: 'identity-resolve', source: 'editor', reviewId, gen: token.gen, recordDigest: token.recordDigest, resolution: 'discard-held' });
}
const incomingIndex = (detail, name) => detail.groups.flatMap(group => group.incoming).findIndex(item => item.name === name);

// ---- 합성 v1.1.2 저장 형태(release-fix-upgrade.test.js 와 같은 구성) ----
const V112 = () => ({
  draft: {
    items: [
      { id: 'gm-1795389015212-0-0', selected: true, name: '보드마카 검정 12자루', option: 'BOX', quantity: 3, totalPrice: 8900, unitPrice: 2967, source: 'G마켓', url: 'https://item.gmarket.co.kr/Item?goodscode=2001' },
      { id: 'gm-shipping-1795389015220-0', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: 'https://cart.gmarket.co.kr/ko/cart' },
      { id: '11st-1795389015754-0', selected: true, name: '색종이 100매', option: 'BOX', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: MALL, url: 'https://www.11st.co.kr/products/7201' },
      { id: '11st-1795389015756-1', selected: true, name: '물티슈 10팩', option: 'SET', quantity: 1, totalPrice: 9900, unitPrice: 9900, source: MALL, url: 'https://www.11st.co.kr/products/7301' },
      { id: '11st-1795389015757-2', selected: true, name: '지우개 20개', option: 'EA', quantity: 2, totalPrice: 4000, unitPrice: 2000, source: MALL, url: 'https://www.11st.co.kr/products/7401' },
      { id: '00000000-0000-4000-8000-000000000001', selected: true, name: '[합성] 직접 추가 품목', option: 'EA', quantity: 1, totalPrice: 0, unitPrice: 0, source: '직접 추가', url: '' }
    ],
    updatedAt: '2026-11-22T03:00:00.000Z'
  }
});
const ID = { boxed: '11st-1795389015754-0', wipe: '11st-1795389015756-1', eraser: '11st-1795389015757-2', gm: 'gm-1795389015212-0-0', gmShip: 'gm-shipping-1795389015220-0', manual: '00000000-0000-4000-8000-000000000001' };
const PEN = { id: '11st-1795389015758-3', selected: true, name: '볼펜 10자루', option: 'SET', quantity: 1, totalPrice: 6000, unitPrice: 6000, source: MALL, url: 'https://www.11st.co.kr/products/7601' };
const CART_A = () => eCart(eSeller([
  eItem({ seq: 1, product: 7201, name: '색종이 100매' }),
  eItem({ seq: 2, product: 7301, name: '물티슈 10팩', option: '10팩 묶음', price: '9,900' })
]));
const CART_B = () => eCart(eSeller([
  eItem({ seq: 1, product: 7201, name: '색종이 100매', price: '3,300' }),
  eItem({ seq: 2, product: 7301, name: '물티슈 10팩', option: '10팩 묶음', price: '9,900' })
]));
const OTHERS = [ID.gm, ID.gmShip, ID.manual];
const seedOf = id => V112().draft.items.find(item => item.id === id);

async function upgradeSetup(seed = V112()) {
  const storage = createStorage(seed);
  const DS = await client(storage);
  const op = importOp(cart(CART_A()), { k: 0, tag: 'first', baseSeq: 0, oh: 'oh-A' });
  assert.equal((await submit(storage, DS, op)).status, 'applied', '전제: 첫 가져오기 적용');
  assert.ok(applyPath(storage, op), '전제: 첫 가져오기 대응 경로');
  const [s1] = openS1(storage);
  assert.equal(s1?.detail?.reason, 'legacy-unmatched', '전제: S1(legacy-unmatched)');
  return { storage, DS, s1, first: op };
}
// 물티슈는 짝 지정(출처 승계), 지우개는 Excel 제외 — 해결 뒤 지우개만 출처 없이 남는다
async function excludeSetup() {
  const ctx = await upgradeSetup();
  const { storage, DS, s1 } = ctx;
  const result = await resolve(storage, DS, s1.id, { [incomingIndex(s1.detail, '물티슈 10팩')]: ID.wipe }, { [ID.eraser]: 'exclude' });
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const evidence = storage.data.draft.identityResolved[s1.id];
  const eraser = itemOf(storage, ID.eraser);
  assert.equal(evidence?.how, 'user', '전제: 사용자 해결 증거');
  assert.equal(eraser.excluded?.requestId, evidence.requestId, '전제: 제외 기록 requestId = 해결 요청');
  assert.equal(eraser.excluded?.since, evidence.seq, '전제: 제외 기록 since = 해결 seq');
  assert.equal(hasObservation(eraser), false, '전제: 제외한 이전 품목에 출처를 만들지 않음');
  const backupKey = `draftBackup:${s1.id}:${evidence.requestId}`;
  assert.ok(storage.data[backupKey], '전제: 해결 백업');
  return { ...ctx, evidence, backupKey };
}

test('UPGX-EXCLUDE-NEXT: 이전 품목을 S1 해결에서 제외하면 출처를 만들지 않고, 다음 가져오기(새 관측·같은 관측)는 보류·재질문 없이 적용된다', async () => {
  const { storage, DS } = await excludeSetup();
  const eraser = itemOf(storage, ID.eraser);
  const same = importOp(cart(CART_A()), { k: 2, tag: 'xsame', baseSeq: storage.data.draft.seq, oh: 'oh-A' });
  await submit(storage, DS, same);
  assert.ok(notHeld(storage, same), `같은 관측 다시 가져오기가 보류됨 ${JSON.stringify(resultOf(storage, same))}`);
  assert.equal(openS1(storage).length, 0, '제외한 이전 품목을 다시 물음');
  const next = importOp(cart(CART_B()), { k: 4, tag: 'xnext', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  await submit(storage, DS, next);
  assert.ok(applyPath(storage, next), `제외 뒤 다음 가져오기가 보류됨(영구 보류) ${JSON.stringify(resultOf(storage, next))}`);
  assert.equal(openS1(storage).length, 0, '새 S1 없음');
  assert.equal(itemOf(storage, ID.boxed).totalPrice, 3300, '장바구니 값 반영');
  assert.deepEqual(itemOf(storage, ID.eraser), eraser, '제외 품목 무변경(출처·값·제외 기록)');
  assert.equal(hasObservation(itemOf(storage, ID.eraser)), false, '제외 품목에 출처가 생김');
  for (const id of OTHERS) assert.deepEqual(itemOf(storage, id), seedOf(id), `${id}: 다른 쇼핑몰·직접 추가 품목 무변경`);
});

const DAMAGES = {
  'wrong-requestId': ({ storage }) => { storage.data.draft.items.find(item => item.id === ID.eraser).excluded.requestId = 'r1-zzzz-other'; },
  'missing-identityResolved': ({ storage, s1 }) => { delete storage.data.draft.identityResolved[s1.id]; },
  'how-not-user': ({ storage, s1 }) => { storage.data.draft.identityResolved[s1.id].how = 'obsolete'; },
  'since-mismatch': ({ storage }) => { storage.data.draft.items.find(item => item.id === ID.eraser).excluded.since -= 1; },
  'other-item': ({ storage, backupKey }) => {
    const backup = storage.data[backupKey];
    backup.choices.leftovers = { [ID.wipe]: 'exclude' };
    for (const row of backup.conflict.items) if (row.itemId === ID.eraser) row.itemId = ID.wipe;
  },
  'other-mall': ({ storage, backupKey }) => {
    for (const row of storage.data[backupKey].conflict.items) if (row.itemId === ID.eraser) { row.current.source = 'G마켓'; row.incoming.source = 'G마켓'; }
  },
  'backup-missing': ({ storage, backupKey }) => { delete storage.data[backupKey]; },
  'backup-other-request': ({ storage, backupKey }) => { storage.data[backupKey].requestId = 'r1-zzzz-other'; }
};
for (const [name, damage] of Object.entries(DAMAGES)) {
  test(`UPGX-FAILCLOSED(${name}): 제외 증거가 손상·불일치면 출처 혼재 판정에서 빼지 않는다 — 보류 유지, 품목 무변경`, async () => {
    const ctx = await excludeSetup();
    const { storage, DS } = ctx;
    damage(ctx);
    const before = clone(storage.data.draft.items.filter(item => item.source === MALL));
    const next = importOp(cart(CART_B()), { k: 4, tag: `x${name.slice(0, 6)}`, baseSeq: storage.data.draft.seq, oh: 'oh-B' });
    await submit(storage, DS, next);
    assert.ok(held(storage, next), `손상·불일치 증거인데 보류되지 않음 ${JSON.stringify(resultOf(storage, next))}`);
    assert.deepEqual(clone(storage.data.draft.items.filter(item => item.source === MALL)), before, '보류인데 품목이 바뀜');
    assert.equal(hasObservation(itemOf(storage, ID.eraser)), false, '출처를 만들면 안 됨');
  });
}

test('UPGX-Q6: 제외 뒤에도 관측 순서가 거꾸로인 가져오기는 보류(Q6)되고, 그 S1 은 이후 정상 가져오기로 자동 종료되지 않는다', async () => {
  const { storage, DS } = await excludeSetup();
  const older = importOp(cart(CART_B()), { k: -5, tag: 'xolder', baseSeq: storage.data.draft.seq, oh: 'oh-OLD' });
  await submit(storage, DS, older);
  assert.ok(held(storage, older), `오래된 관측이 보류되지 않음 ${JSON.stringify(resultOf(storage, older))}`);
  assert.equal(itemOf(storage, ID.boxed).totalPrice, 3000, '오래된 관측 값이 적용됨');
  const q6 = openS1(storage).find(entry => entry.id === older.requestId);
  assert.equal(q6?.detail?.reason, 'observation-out-of-order', '전제: Q6 S1');
  const newer = importOp(cart(CART_B()), { k: 6, tag: 'xnewer', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  await submit(storage, DS, newer);
  assert.ok(notHeld(storage, newer), `제외 뒤 정상 가져오기가 보류됨 ${JSON.stringify(resultOf(storage, newer))}`);
  assert.ok(storage.data.draft.openIdentityReviews[older.requestId], 'Q6 S1 이 자동으로 닫힘');
  assert.equal(storage.data.draft.identityResolved[older.requestId], undefined, 'Q6 S1 해결 증거가 자동으로 생김');
});

test('UPGX-FAIL: 제외 해결 저장 실패·readback 되돌림이면 성공 응답·제외 증거 없음(다음 가져오기는 보류 유지) → 재처리 1회 뒤에만 보류 해제', async () => {
  for (const mode of ['write', 'readback']) {
    const { storage, DS, s1 } = await upgradeSetup();
    const token = await tokenOf(storage, s1.id);
    const op = { type: 'identity-resolve', source: 'editor', requestId: `r1-${Date.now().toString(36)}-x${mode}`, createdAt: new Date().toISOString(), reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: { [incomingIndex(s1.detail, '물티슈 10팩')]: ID.wipe }, leftovers: { [ID.eraser]: 'exclude' } };
    let result;
    let injected = false;
    if (mode === 'write') {
      storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { injected = true; return true; } return false; };
      result = await DS.submit(op);
      await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
      storage.failWhen = null;
    } else {
      const prior = clone(storage.data.draft);
      storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.identityResolved?.[s1.id]) { injected = true; storage.data.draft = clone(prior); } };
      storage.data[`draftOp:${op.requestId}`] = op;
      result = (await storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op.requestId })).result;
      storage.afterSet = null;
      assert.equal(storage.keys(`draftOp:${op.requestId}`).length, 1, `${mode}: pending 이 지워짐`);
    }
    assert.ok(injected, `${mode}: 전제 실패 주입`);
    assert.notEqual(result.status, 'applied', `${mode}: 저장 실패인데 성공 응답 ${JSON.stringify(result)}`);
    assert.equal(itemOf(storage, ID.eraser).excluded, undefined, `${mode}: 저장 실패인데 제외됨`);
    assert.equal(storage.data.draft.identityResolved?.[s1.id], undefined, `${mode}: 저장 실패인데 해결 증거가 남음`);
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(storage);
    assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', `${mode}: 재처리 뒤 적용되지 않음`);
    assert.equal(itemOf(storage, ID.eraser).excluded?.requestId, op.requestId, `${mode}: 재처리 제외 기록`);
    const next = importOp(cart(CART_B()), { k: 4, tag: `xf${mode.slice(0, 4)}`, baseSeq: storage.data.draft.seq, oh: 'oh-B' });
    await submit(storage, DS, next);
    assert.ok(applyPath(storage, next), `${mode}: 재처리 뒤 다음 가져오기 보류 ${JSON.stringify(resultOf(storage, next))}`);
    assert.equal(storage.data.draft.items.filter(item => item.id === ID.eraser).length, 1, `${mode}: 중복`);
  }
});

test('UPGX-IMPORT-FAIL: 제외 뒤 다음 가져오기의 저장이 실패하면 성공 응답·값 반영 없음(pending 보존) → 재처리 1회 적용, 제외 품목 무변경', async () => {
  const { storage, DS } = await excludeSetup();
  const eraser = itemOf(storage, ID.eraser);
  const op = importOp(cart(CART_B()), { k: 4, tag: 'xifail', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  let injected = false;
  storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { injected = true; return true; } return false; };
  const first = await DS.submit(op);
  await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
  storage.failWhen = null;
  assert.ok(injected, '전제: 실패 주입');
  assert.notEqual(first.status, 'applied', JSON.stringify(first));
  assert.equal(itemOf(storage, ID.boxed).totalPrice, 3000, '저장 실패인데 값이 반영됨');
  assert.equal(storage.data.draft.done[op.requestId], undefined, '저장 실패인데 완료 기록');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.ok(applyPath(storage, op), `재처리 뒤 적용되지 않음 ${JSON.stringify(resultOf(storage, op))}`);
  assert.equal(itemOf(storage, ID.boxed).totalPrice, 3300);
  assert.equal(storage.data.draft.items.filter(item => item.source === MALL && !item.shipping).length, 3, '중복 적용');
  assert.deepEqual(itemOf(storage, ID.eraser), eraser, '제외 품목 무변경');
});

test('UPGX-ISOLATION: 제외 증거는 그 쇼핑몰·그 품목에만 — id·사용자 값 보존, 다른 쇼핑몰·직접 추가 품목 무변경, 이전 형식 가져오기는 보류 유지(제외 품목 삭제 없음)', async () => {
  const { storage, DS } = await excludeSetup();
  const eraser = itemOf(storage, ID.eraser);
  assert.deepEqual(userView(eraser), userView(seedOf(ID.eraser)), '제외한 이전 품목 id·사용자 값 보존');
  const ex = cart(CART_B());
  const legacyOp = { type: 'import', source: 'popup', mall: MALL, baseSeq: storage.data.draft.seq, requestId: `r1-${at(3).toString(36)}-xold`, createdAt: new Date(at(3) + 300).toISOString(), items: clone(ex.items.filter(item => item.selected)), extractedAt: new Date(at(3)).toISOString() };
  await submit(storage, DS, legacyOp);
  assert.ok(held(storage, legacyOp), '이전 형식 요청은 출처 혼재로 보류되어야 함');
  assert.deepEqual(itemOf(storage, ID.eraser), eraser, '이전 형식 가져오기로 제외 품목이 바뀜');
  const next = importOp(cart(CART_B()), { k: 6, tag: 'xiso', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  await submit(storage, DS, next);
  assert.ok(notHeld(storage, next), `신규 형식 가져오기 보류 ${JSON.stringify(resultOf(storage, next))}`);
  for (const id of OTHERS) {
    assert.deepEqual(itemOf(storage, id), seedOf(id), `${id}: 다른 쇼핑몰·직접 추가 품목 무변경`);
    assert.equal(hasObservation(itemOf(storage, id)), false, `${id}: 출처가 생김`);
  }
  assert.equal(itemOf(storage, ID.wipe).option, 'SET', '짝 지은 품목 규격 유지');
  assert.equal(itemOf(storage, ID.wipe).id, ID.wipe);
});

test('UPGX-DISCARD-THEN-RESOLVE: 출처 혼재 보류를 discard-held 로 폐기해도 보류는 그대로(증거에 관측 digest 없음 — 영구 예외 없음), 열린 legacy S1 을 제외로 해결하면 다음 가져오기는 적용되고 남은 Q6 S1 은 자동 종료되지 않는다', async () => {
  const { storage, DS, s1 } = await upgradeSetup();
  const h1 = importOp(cart(CART_B()), { k: 2, tag: 'xh1', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  await submit(storage, DS, h1);
  assert.ok(held(storage, h1), '전제: 출처 혼재 보류');
  assert.equal((await discardHeld(storage, DS, h1.requestId)).status, 'applied', '전제: discard-held');
  const h2 = importOp(cart(CART_B()), { k: 4, tag: 'xh2', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  await submit(storage, DS, h2);
  assert.ok(held(storage, h2), '폐기 증거만으로 보류를 풀면 안 됨(관측 digest 결속 없음)');
  const items = clone(storage.data.draft.items);
  const result = await resolve(storage, DS, s1.id, { [incomingIndex(s1.detail, '물티슈 10팩')]: ID.wipe }, { [ID.eraser]: 'exclude' });
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.ok(storage.data.draft.openIdentityReviews[h2.requestId], 'Q6 S1 이 legacy 해결로 닫힘');
  const next = importOp(cart(CART_B()), { k: 6, tag: 'xh3', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  await submit(storage, DS, next);
  assert.ok(notHeld(storage, next), `legacy S1 제외 해결 뒤에도 보류 ${JSON.stringify(resultOf(storage, next))}`);
  assert.ok(storage.data.draft.openIdentityReviews[h2.requestId], 'Q6 S1 이 자동으로 닫힘');
  assert.deepEqual(userView(itemOf(storage, ID.eraser)), userView(items.find(item => item.id === ID.eraser)), '제외 품목 사용자 값 보존');
});

test('UPGX-SWEEP: 한 업그레이드 시나리오에서 짝 지정·유지·제외를 함께 해결 — 같은 관측은 보류·재질문 없음, 새 관측은 유지 품목만 재판정, 제외 품목은 출처 없이 무변경', async () => {
  const seed = V112();
  seed.draft.items.splice(5, 0, clone(PEN));
  const { storage, DS, s1, first } = await upgradeSetup(seed);
  assert.deepEqual(s1.detail.groups[0].candidates.map(c => c.itemId).sort(), [ID.wipe, ID.eraser, PEN.id].sort(), '전제: 후보 3개');
  const result = await resolve(storage, DS, s1.id, { [incomingIndex(s1.detail, '물티슈 10팩')]: ID.wipe }, { [ID.eraser]: 'keep', [PEN.id]: 'exclude' });
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.equal(itemOf(storage, ID.wipe).provenance?.requestId, first.requestId, '짝 지정 출처 승계');
  for (const id of [ID.eraser, PEN.id]) assert.equal(hasObservation(itemOf(storage, id)), false, `${id}: 출처를 만들면 안 됨`);
  const pen = itemOf(storage, PEN.id);
  const same = importOp(cart(CART_A()), { k: 2, tag: 'xswsame', baseSeq: storage.data.draft.seq, oh: 'oh-A' });
  await submit(storage, DS, same);
  assert.ok(notHeld(storage, same), `같은 관측 보류 ${JSON.stringify(resultOf(storage, same))}`);
  assert.equal(openS1(storage).length, 0, '같은 관측에서 다시 물음');
  const next = importOp(cart(CART_B()), { k: 4, tag: 'xswnext', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  await submit(storage, DS, next);
  assert.ok(applyPath(storage, next), `새 관측 보류 ${JSON.stringify(resultOf(storage, next))}`);
  const candidates = openS1(storage).flatMap(entry => entry.detail.groups).filter(group => group.reason === 'legacy-unmatched').flatMap(group => group.candidates.map(c => c.itemId));
  assert.deepEqual(candidates, [ID.eraser], '새 관측에서 유지 품목만 재판정(제외 품목은 묻지 않음)');
  assert.deepEqual(itemOf(storage, PEN.id), pen, '제외 품목 무변경');
  assert.equal(itemOf(storage, ID.boxed).totalPrice, 3300);
  assert.equal(itemOf(storage, ID.wipe).option, 'SET');
  for (const id of OTHERS) assert.deepEqual(itemOf(storage, id), seedOf(id), `${id}: 무변경`);
});
