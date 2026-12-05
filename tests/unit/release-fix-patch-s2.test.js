// 계획 B(사용자 승인 2026-12-04, storage-design §13-7 3 — "장바구니 값과의 충돌이면 S2", A1 "같은 필드의 상충 변경은 S2로 남김"):
//  편집기 저장(patch)의 필드 단위 rebase 에서 같은 사용자 단위가 충돌하고 그 상대가 장바구니 값임을 증명할 수 있으면 필드 단위 S2(import-update, opType 'patch')를 만든다.
//  장바구니 상대 증명(단위마다 모두): 기준 원문(baseItem) 검증 통과·식별 근거(origin·배송 그룹) 일치 + 현재 품목의 마지막 내용 변경이 가져오기
//   (revs[id] === provenance.appliedSeq > baseRev) + 그 단위의 장바구니 관측이 기준 이후 바뀜(baseItem.extracted ≠ current.extracted) + 현재 값 = 현재 관측(extracted).
//  하나라도 증명할 수 없으면 기존 품목 단위 충돌(both-modified). 편집기끼리 충돌·규격(option) 충돌·배송비 행·한 요청 안 혼합은 기존 경로.
//  충돌하지 않은 단위는 바로 적용, 충돌 단위는 사용자가 고를 때까지 현재 값. 해결: choices{itemId:{field:'current'|'incoming'}} — opType 'patch' S2 는
//  기준선(extracted)을 바꾸지 않는다(§13-7 4). 알려진 한계: 편집기 S2 해결 뒤 백업 되돌리기는 restore-base-missing(재설계 없음, 편집기 안내).
// 합성 11번가 DOM 만.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST } = require('./helpers/dom');
const { createStorage, openPopup, openEditor, waitFor, sleep } = require('./helpers/editor-page');

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const eItem = ({ seq, product, name, price = '3,000', seller = 's1', option = '', qty = 1, checked = true }) => `<li class="prd_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='{"basket_sequence":"${seq}","content_name":"${name}"}'>${name}</a></div>
    ${option ? `<div class="prd_option"><span class="option_txt">${option}</span></div>` : ''}
    <input class="input_count_modify" name="qty_${seq}" value="${qty}" data-log-body='{"basket_sequence":"${seq}","order_quantity":"${qty}"}'>
    <div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div></li>`;
// 시험 전제 보정(2026-12-05 사용자 승인 A군): 실제 11번가처럼 판매자 영역마다 행 밖 판매자 합계(.total_price) 1개 — 기대값·안전 단언 무변경
const eSeller = (items, seller = 's1', fee = '2,500원') => `<div class="seller_box"><ul>${items.join('')}</ul>${fee === null ? '' : `<div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">${fee}</span></div>`}<div class="seller_sum"><span class="total_price"><i class="number">99,999</i>원</span></div></div>`;
const eCart = (...sellers) => page(sellers.join(''));

const MALL = '11번가';
const T0 = Date.now() - 3 * 3600000;
const at = k => T0 + k * 2000;
const SEEN_FIELDS = ['product', 'variant', 'seller', 'line', 'occ'];
const seenOf = items => items.filter(item => item.name !== '배송비' && item.origin)
  .map(item => ({ origin: Object.fromEntries(SEEN_FIELDS.map(f => [f, item.origin[f] ?? null])), selected: item.selected !== false }));
function cart(html, ids = []) {
  const ex = extract(html, ELEVENST);
  ex.items.filter(item => item.name !== '배송비').forEach((item, index) => { if (ids[index]) item.id = ids[index]; });
  return ex;
}
function importOp(ex, { k, tag, baseSeq }) {
  return {
    type: 'import', source: 'popup', mall: MALL, baseSeq, requestId: `r1-${at(k).toString(36)}-${tag}`, createdAt: new Date(at(k) + 300).toISOString(),
    items: clone(ex.items.filter(item => item.selected)), coverage: clone(ex.coverage), extractedAt: new Date(at(k)).toISOString(),
    seen: seenOf(ex.items), complete: ex.coverage?.complete === true
  };
}
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0, 8000);
async function client(storage) { const popup = await openPopup(storage, { ok: true, mall: MALL, items: [] }, { url: ELEVENST.url }); return popup.window.DraftStore; }
async function submit(storage, DS, op) { const result = await DS.submit(op); await settle(storage); return clone(result); }
const itemOf = (storage, id) => clone((storage.data.draft?.items || []).find(item => item.id === id));
const shipOf = storage => clone((storage.data.draft?.items || []).find(item => item.name === '배송비' && item.source === MALL));
const applyPath = (storage, op) => { const r = storage.data.draft.opResults?.[op.requestId]; return r?.status === 'applied' && !r.unchanged && r.observation === undefined && r.importStatus === undefined; };
const conflictRecords = storage => storage.keys('draftConflict:').map(key => storage.data[key]);
const openConflictIds = storage => Object.keys(storage.data.draft?.openConflicts || {});
const NAME = '[테스트] 보드마카';
const CART = ({ price = '3,500', qty = 1, name = NAME, fee = '2,500원' } = {}) => eCart(eSeller([eItem({ seq: 5101, product: 9901, name, price, qty })], 's1', fee));
const META = ['origin', 'extracted', 'provenance', 'url', 'optionText', 'sellerKey', 'selected'];

// 첫 가져오기(기준선 3,500) → 편집기가 본 기준(baseItem·baseRev) → 가져오기(장바구니 변경)가 먼저 적용 → 오래된 편집기 저장 도착
async function setup(nextCart = { price: '3,800' }, firstCart = {}) {
  const storage = createStorage();
  const DS = await client(storage);
  assert.equal((await submit(storage, DS, importOp(cart(CART(firstCart), ['pen']), { k: 0, tag: 'first', baseSeq: 0 }))).status, 'applied');
  const baseItem = itemOf(storage, 'pen');
  const baseRev = storage.data.draft.revs.pen;
  const baseShip = shipOf(storage);
  const baseShipRev = storage.data.draft.revs[baseShip.id];
  const op = importOp(cart(CART(nextCart), ['pen2']), { k: 1, tag: 'second', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op), '전제: 두 번째 가져오기 대응 경로');
  return { storage, DS, baseItem, baseRev, baseShip, baseShipRev };
}
const stalePatch = (id, baseItem, baseRev, fields) => {
  const { provenance, ...item } = clone(baseItem);
  return { type: 'patch', source: 'editor', changes: [{ id, baseRev, baseItem: clone(item), item: { ...item, ...fields } }] };
};
async function conflictOf(storage, DS, patch) {
  const before = clone(storage.data.draft.items);
  const result = await submit(storage, DS, patch);
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.deepEqual(storage.data.draft.items, before, '전제: 같은 단위 충돌이면 목록 무변경');
  const records = conflictRecords(storage);
  assert.equal(records.length, 1, '전제: 충돌 기록 1건');
  return records[0];
}
const resolveOp = (record, choices) => ({ type: 'resolve', source: 'editor', conflictId: record.id, choices, seenGen: record.gen });
const recordOf = (storage, id) => clone(storage.data[`draftConflict:${id}`]);
const s2Records = storage => conflictRecords(storage).filter(r => r.items.some(e => e.kind === 'import-update'));
const s2Op = (record, choices, extra = {}) => ({ type: 'resolve', source: 'editor', conflictId: record.id, choices, seenGen: record.gen, ...extra });
const patchOf = (storage, id, fields) => ({ type: 'patch', source: 'editor', changes: [{ id, baseRev: storage.data.draft.revs[id], item: { ...(({ provenance, ...rest }) => rest)(itemOf(storage, id)), ...fields } }] });
async function utils(storage) { return storage.ensureWorker().context.HelperUtils; }
// 기본 시나리오: 기준선 3,500 → 가져오기 3,800(편집기가 본 뒤) → 오래된 편집기 저장(총금액 4,000 + 규격 BOX)
async function s2Setup(fields = { totalPrice: 4000, option: 'BOX' }, nextCart = { price: '3,800' }) {
  const ctx = await setup(nextCart);
  const before = itemOf(ctx.storage, 'pen');
  const result = await submit(ctx.storage, ctx.DS, stalePatch('pen', ctx.baseItem, ctx.baseRev, fields));
  return { ...ctx, before, result };
}

test('PS2-DISJOINT: 서로 다른 단위(편집기 규격·장바구니 가격)는 충돌 없이 합침', async () => {
  const { storage, result } = await s2Setup({ option: 'BOX' });
  assert.equal(result.status, 'applied');
  assert.deepEqual(conflictRecords(storage), []);
  assert.deepEqual([itemOf(storage, 'pen').option, itemOf(storage, 'pen').totalPrice], ['BOX', 3800]);
});

test('PS2-SAME-FIELD: 같은 단위(총금액)를 장바구니와 다르게 바꾸면 필드 단위 S2(opType patch) — 충돌 안 한 규격 BOX 는 바로 적용, 총금액은 고를 때까지 3,800, 두 값·기준 보존', async () => {
  const { storage, before, result } = await s2Setup();
  assert.equal(result.status, 'applied', JSON.stringify(result).slice(0, 200));
  const [record] = conflictRecords(storage);
  assert.ok(record, '충돌 기록 없음');
  assert.equal(record.opType, 'patch');
  assert.deepEqual(record.items.map(e => e.kind), ['import-update'], `S2 아님 ${JSON.stringify(record.items)}`);
  const entry = record.items[0];
  assert.deepEqual(entry.fields, { totalPrice: { base: 3500, current: 3800, incoming: 4000 } });
  assert.equal(entry.currentRev, storage.data.draft.revs.pen, 'currentRev = 현재 rev');
  assert.equal((await utils(storage)).isRegularConflictRecord(record, record.id), true, '정상 충돌 기록이 아님(격리 위험)');
  assert.ok(storage.data.draft.openConflicts[record.id], 'S2 가 열려 있지 않음');
  const after = itemOf(storage, 'pen');
  assert.deepEqual([after.id, after.option, after.totalPrice], ['pen', 'BOX', 3800], '충돌 안 한 단위 적용·충돌 단위는 현재 값');
  for (const field of META) assert.deepEqual(after[field], before[field], `${field} 는 현재 값`);
  for (const [choice, want] of [['incoming', 4000], ['current', 3800]]) {
    const ctx = await s2Setup();
    const [rec] = conflictRecords(ctx.storage);
    const extracted = itemOf(ctx.storage, 'pen').extracted;
    const r = await submit(ctx.storage, ctx.DS, s2Op(rec, { pen: { totalPrice: choice } }));
    assert.equal(r.status, 'applied', `${choice}: ${JSON.stringify(r).slice(0, 200)}`);
    const item = itemOf(ctx.storage, 'pen');
    assert.deepEqual([item.totalPrice, item.option], [want, 'BOX'], `${choice}: 선택 값`);
    assert.deepEqual(item.extracted, extracted, `${choice}: 편집기 S2 는 기준선을 바꾸지 않음`);
    assert.deepEqual(openConflictIds(ctx.storage), []);
    assert.equal(ctx.storage.data.draft.done[r.requestId]?.s, 'applied');
  }
});

test('PS2-MULTI: 여러 단위가 장바구니와 충돌하면 필드마다 따로 고름 — 품명은 현재, 수량·총금액은 편집기 값', async () => {
  const { storage, DS, result } = await s2Setup({ name: '[테스트] 보드마카(교무실)', quantity: 3, totalPrice: 9000 }, { name: '[테스트] 보드마카 검정', qty: 2, price: '7,600' });
  assert.equal(result.status, 'applied');
  const [record] = s2Records(storage);
  assert.ok(record, `S2 없음 ${JSON.stringify(conflictRecords(storage)).slice(0, 300)}`);
  assert.deepEqual(Object.keys(record.items[0].fields).sort(), ['name', 'quantity', 'totalPrice']);
  const r = await submit(storage, DS, s2Op(record, { pen: { name: 'current', quantity: 'incoming', totalPrice: 'incoming' } }));
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 200));
  const item = itemOf(storage, 'pen');
  assert.deepEqual([item.name, item.quantity, item.totalPrice], ['[테스트] 보드마카 검정', 3, 9000]);
});

test('PS2-ATOMIC-QUANTITY: 수량+수량 상태는 한 선택 — 편집기 수량 확인 필요(0) vs 장바구니 수량 3', async () => {
  for (const [choice, want] of [['incoming', [0, 'unknown']], ['current', [3, undefined]]]) {
    const { storage, DS } = await s2Setup({ quantity: 0, quantityStatus: 'unknown' }, { qty: 3, price: '10,500' });
    const [record] = s2Records(storage);
    assert.ok(record, '전제: S2');
    assert.deepEqual(Object.keys(record.items[0].fields).sort(), ['quantity', 'quantityStatus']);
    const r = await submit(storage, DS, s2Op(record, { pen: { quantity: choice } }));
    assert.equal(r.status, 'applied', `${choice}: ${JSON.stringify(r).slice(0, 200)}`);
    const item = itemOf(storage, 'pen');
    assert.deepEqual([item.quantity, item.quantityStatus], want, choice);
  }
});

test('PS2-EDITOR-VS-EDITOR: 다른 편집기가 바꾼 값과의 충돌은 기존 품목 단위(both-modified) — 목록 무변경', async () => {
  const storage = createStorage();
  const DS = await client(storage);
  await submit(storage, DS, importOp(cart(CART(), ['pen']), { k: 0, tag: 'first', baseSeq: 0 }));
  const baseItem = itemOf(storage, 'pen');
  const baseRev = storage.data.draft.revs.pen;
  assert.equal((await submit(storage, DS, patchOf(storage, 'pen', { totalPrice: 3900 }))).status, 'applied');
  const before = itemOf(storage, 'pen');
  await submit(storage, DS, stalePatch('pen', baseItem, baseRev, { totalPrice: 4000, option: 'BOX' }));
  const records = conflictRecords(storage);
  assert.deepEqual(records.map(r => r.items[0].kind), ['both-modified']);
  assert.deepEqual(itemOf(storage, 'pen'), before, '편집기끼리 충돌인데 일부 적용');
});

test('PS2-COINCIDENCE: 가져오기 뒤 다른 편집기가 품목을 바꿨다면(값이 장바구니 값과 우연히 같아도) 장바구니 상대로 보지 않고 both-modified', async () => {
  for (const variant of ['back-to-cart', 'other-field']) {
    const { storage, DS, baseItem, baseRev } = await setup();
    if (variant === 'back-to-cart') {
      await submit(storage, DS, patchOf(storage, 'pen', { totalPrice: 3900 }));
      await submit(storage, DS, patchOf(storage, 'pen', { totalPrice: 3800 }));
    } else await submit(storage, DS, patchOf(storage, 'pen', { name: '[테스트] 보드마카 B창' }));
    const before = itemOf(storage, 'pen');
    assert.equal(before.totalPrice, 3800, `${variant}: 전제 — 현재 값 = 장바구니 값`);
    assert.equal(before.extracted.totalPrice, 3800);
    await submit(storage, DS, stalePatch('pen', baseItem, baseRev, { totalPrice: 4000 }));
    assert.deepEqual(conflictRecords(storage).map(r => r.items[0].kind), ['both-modified'], `${variant}: 다른 편집기 변경을 장바구니로 오판`);
    assert.deepEqual(itemOf(storage, 'pen'), before, variant);
  }
});

test('PS2-OPTION: 규격(option) 충돌이 함께 있으면 장바구니 가격 충돌도 기존 품목 단위 충돌 — 목록 무변경', async () => {
  const storage = createStorage();
  const DS = await client(storage);
  await submit(storage, DS, importOp(cart(CART(), ['pen']), { k: 0, tag: 'first', baseSeq: 0 }));
  const baseItem = itemOf(storage, 'pen');
  const baseRev = storage.data.draft.revs.pen;
  await submit(storage, DS, patchOf(storage, 'pen', { option: 'BOX' }));
  const op = importOp(cart(CART({ price: '3,800' }), ['pen2']), { k: 1, tag: 'second', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op), '전제: 가져오기 대응');
  const before = itemOf(storage, 'pen');
  assert.deepEqual([before.option, before.totalPrice], ['BOX', 3800], '전제');
  await submit(storage, DS, stalePatch('pen', baseItem, baseRev, { option: 'SET', totalPrice: 4000 }));
  assert.deepEqual(conflictRecords(storage).map(r => r.items[0].kind), ['both-modified']);
  assert.deepEqual(itemOf(storage, 'pen'), before);
});

test('PS2-MIXED: 한 요청 안에 S2 후보와 품목 단위 충돌이 섞이면 모두 기존 품목 단위 충돌 — 어느 품목도 일부 적용하지 않음', async () => {
  const CART2 = ({ pen = '3,500', clip = '1,000' } = {}) => eCart(eSeller([eItem({ seq: 5101, product: 9901, name: NAME, price: pen }), eItem({ seq: 5102, product: 9902, name: '[테스트] 클립', price: clip })]));
  const storage = createStorage();
  const DS = await client(storage);
  await submit(storage, DS, importOp(cart(CART2(), ['pen', 'clip']), { k: 0, tag: 'first', baseSeq: 0 }));
  const base = { pen: itemOf(storage, 'pen'), clip: itemOf(storage, 'clip') };
  const revs = { ...storage.data.draft.revs };
  const op = importOp(cart(CART2({ pen: '3,800' }), ['p2', 'c2']), { k: 1, tag: 'second', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  await submit(storage, DS, patchOf(storage, 'clip', { totalPrice: 1200 }));
  const before = clone(storage.data.draft.items);
  const strip = item => (({ provenance, ...rest }) => rest)(clone(item));
  await submit(storage, DS, { type: 'patch', source: 'editor', changes: [
    { id: 'pen', baseRev: revs.pen, baseItem: strip(base.pen), item: { ...strip(base.pen), totalPrice: 4000, option: 'BOX' } },
    { id: 'clip', baseRev: revs.clip, baseItem: strip(base.clip), item: { ...strip(base.clip), totalPrice: 1500 } }
  ] });
  const [record] = conflictRecords(storage);
  assert.deepEqual(record.items.map(e => [e.itemId, e.kind]).sort(), [['clip', 'both-modified'], ['pen', 'both-modified']]);
  assert.deepEqual(storage.data.draft.items, before, '혼합 요청에서 일부 적용');
});

test('PS2-SHIPPING: 배송비 행 충돌은 기존 품목 단위 충돌', async () => {
  const storage = createStorage();
  const DS = await client(storage);
  await submit(storage, DS, importOp(cart(CART(), ['pen']), { k: 0, tag: 'first', baseSeq: 0 }));
  const ship = shipOf(storage);
  const rev = storage.data.draft.revs[ship.id];
  await submit(storage, DS, patchOf(storage, ship.id, { totalPrice: 3000 }));
  await submit(storage, DS, stalePatch(ship.id, ship, rev, { totalPrice: 0, shipping: { ...clone(ship.shipping), status: 'free', confirmedByUser: true } }));
  assert.deepEqual(conflictRecords(storage).map(r => r.items[0].kind), ['both-modified']);
});

test('PS2-C4B: 편집기 사본의 식별 근거(판매자)가 다르면 S2 로 만들지 않고 기존 both-modified — [저장하려던 값]은 meta-conflict 거부', async () => {
  const { storage, DS, baseItem, baseRev } = await setup();
  const before = itemOf(storage, 'pen');
  const patch = stalePatch('pen', baseItem, baseRev, { totalPrice: 4000 });
  patch.changes[0].item.origin = { ...patch.changes[0].item.origin, seller: 'other-seller' };
  await submit(storage, DS, patch);
  const [record] = conflictRecords(storage);
  assert.equal(record.items[0].kind, 'both-modified');
  const r = await submit(storage, DS, resolveOp(record, { pen: 'incoming' }));
  assert.deepEqual([r.status, r.code], ['invalid', 'meta-conflict']);
  assert.deepEqual(itemOf(storage, 'pen'), before);
});

test('PS2-STALE: S2 가 열린 뒤 가져오기가 3,900 으로 바꾸면 해결 요청은 stale(기록 현재 값 갱신) → 다시 고르면 적용', async () => {
  for (const [choice, want] of [['incoming', 4000], ['current', 3900]]) {
    const { storage, DS } = await s2Setup();
    const [record] = s2Records(storage);
    await submit(storage, DS, importOp(cart(CART({ price: '3,900' }), ['pen3']), { k: 3, tag: 'third', baseSeq: storage.data.draft.seq }));
    assert.equal(itemOf(storage, 'pen').totalPrice, 3900, '전제');
    const first = await submit(storage, DS, s2Op(record, { pen: { totalPrice: choice } }));
    assert.equal(first.status, 'stale', `${choice}: ${JSON.stringify(first).slice(0, 200)}`);
    const refreshed = recordOf(storage, record.id);
    assert.deepEqual(refreshed.items[0].fields.totalPrice, { base: 3500, current: 3900, incoming: 4000 }, '기록 갱신');
    const r = await submit(storage, DS, s2Op(refreshed, { pen: { totalPrice: choice } }));
    assert.equal(r.status, 'applied', `${choice}: ${JSON.stringify(r).slice(0, 200)}`);
    assert.equal(itemOf(storage, 'pen').totalPrice, want);
  }
});

test('PS2-PATCH-FAIL: S2 를 만드는 편집기 저장이 실패·readback 되돌림이면 성공 응답·S2 없음 → 재처리 1회로 같은 S2(결정적, currentRev = rev)', async () => {
  for (const mode of ['write', 'readback']) {
    const { storage, DS, baseItem, baseRev } = await setup();
    const before = itemOf(storage, 'pen');
    const op = { ...stalePatch('pen', baseItem, baseRev, { totalPrice: 4000, option: 'BOX' }), requestId: `r1-${Date.now().toString(36)}-ps2${mode}`, createdAt: new Date().toISOString() };
    let injected = false;
    if (mode === 'write') {
      storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { injected = true; return true; } return false; };
      const first = await DS.submit(op);
      await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
      storage.failWhen = null;
      assert.notEqual(first.status, 'applied', `${mode}: 성공 응답`);
    } else {
      const prior = clone(storage.data.draft);
      storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.done?.[op.requestId]) { injected = true; storage.data.draft = clone(prior); } };
      storage.data[`draftOp:${op.requestId}`] = op;
      const result = (await storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op.requestId })).result;
      storage.afterSet = null;
      assert.notEqual(result.status, 'applied', `${mode}: 되돌려졌는데 성공 응답 ${JSON.stringify(result).slice(0, 200)}`);
      assert.equal(storage.keys(`draftOp:${op.requestId}`).length, 1, `${mode}: pending 이 지워짐`);
    }
    assert.ok(injected, `${mode}: 전제 — 주입`);
    assert.deepEqual(itemOf(storage, 'pen'), before, `${mode}: 실패인데 목록이 바뀜`);
    assert.deepEqual(openConflictIds(storage), [], `${mode}: 실패인데 S2 가 열림`);
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(storage);
    assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', `${mode}: 재처리 미적용`);
    const records = s2Records(storage);
    assert.equal(records.length, 1, `${mode}: S2 1건`);
    assert.equal(records[0].items[0].currentRev, storage.data.draft.revs.pen, `${mode}: currentRev`);
    assert.deepEqual([itemOf(storage, 'pen').option, itemOf(storage, 'pen').totalPrice], ['BOX', 3800], `${mode}: 1회 적용`);
  }
});

test('PS2-RESOLVE-FAIL: S2 해결 저장 실패·readback 되돌림이면 성공 응답·변경 없음 → 재처리 1회, 같은 요청 재전송은 값 불변', async () => {
  for (const mode of ['write', 'readback']) {
    const { storage, DS } = await s2Setup();
    const [record] = s2Records(storage);
    const before = itemOf(storage, 'pen');
    const op = { ...s2Op(record, { pen: { totalPrice: 'incoming' } }), requestId: `r1-${Date.now().toString(36)}-ps2r${mode}`, createdAt: new Date().toISOString() };
    let injected = false;
    if (mode === 'write') {
      storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { injected = true; return true; } return false; };
      const first = await DS.submit(op);
      await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
      storage.failWhen = null;
      assert.notEqual(first.status, 'applied');
    } else {
      const prior = clone(storage.data.draft);
      storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.done?.[op.requestId]) { injected = true; storage.data.draft = clone(prior); } };
      storage.data[`draftOp:${op.requestId}`] = op;
      const result = (await storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op.requestId })).result;
      storage.afterSet = null;
      assert.notEqual(result.status, 'applied', `${mode}: 되돌려졌는데 성공 응답 ${JSON.stringify(result).slice(0, 200)}`);
      assert.ok(storage.data[`draftConflict:${record.id}`], `${mode}: 충돌 기록이 지워짐`);
    }
    assert.ok(injected, `${mode}: 전제 — 주입`);
    assert.deepEqual(itemOf(storage, 'pen'), before, `${mode}: 목록이 바뀜`);
    assert.equal(openConflictIds(storage).length, 1, `${mode}: S2 가 닫힘`);
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(storage);
    assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', `${mode}: 재처리`);
    assert.equal(itemOf(storage, 'pen').totalPrice, 4000);
    const snap = clone(storage.data.draft.items);
    const again = await submit(storage, DS, op);
    assert.ok(['applied', 'duplicate'].includes(again.status), `${mode}: 재전송 ${again.status}`);
    assert.deepEqual(storage.data.draft.items, snap, `${mode}: 재전송이 값을 바꿈`);
  }
});

test('PS2-EXCEL: S2 가 열린 동안 Excel 생성 차단, 해결 뒤 Excel 행이 정확', async () => {
  const { storage, DS } = await s2Setup();
  {
    const editor = await openEditor(storage);
    editor.click(editor.$('exportBtn'));
    await sleep(300);
    assert.equal(editor.calls.files.length, 0, 'S2 가 열렸는데 Excel 생성');
    editor.close();
  }
  const [record] = s2Records(storage);
  assert.equal((await submit(storage, DS, s2Op(record, { pen: { totalPrice: 'incoming' } }))).status, 'applied');
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  assert.ok(await waitFor(() => editor.calls.files.length === 1, 3000), editor.calls.alert.join('|'));
  assert.deepEqual(editor.calls.files[0].rows, [['내용', '규격', '단위', '수량', '예상단가'], [NAME, 'BOX', '', 1, 4000], ['배송비', '', '', 1, 2500]]);
  editor.close();
});

test('PS2-RESTORE: 편집기 S2 해결 뒤 백업 되돌리기는 restore-base-missing 으로 거부(값 무변경), 편집기 S2 화면에만 그 안내 표시', async () => {
  const { storage, DS } = await s2Setup();
  const [record] = s2Records(storage);
  {
    const editor = await openEditor(storage);
    editor.click(editor.$('conflictOpen'));
    assert.ok(await waitFor(() => editor.$('conflictBody').querySelector('[data-notice="s2-no-restore"]'), 3000), '편집기 S2 화면에 되돌리기 불가 안내 없음');
    const text = editor.$('conflictBody').textContent;
    assert.match(text, /편집기에서 저장하려던 값/);
    assert.match(text, /현재 목록 값\(장바구니에서 반영\)/);
    assert.match(editor.$('conflictBody').querySelector('[data-notice="s2-no-restore"]').textContent, /백업.*되돌/);
    editor.close();
  }
  const r = await submit(storage, DS, s2Op(record, { pen: { totalPrice: 'incoming' } }));
  assert.equal(r.status, 'applied');
  const backupKey = storage.keys('draftBackup:').find(key => key.startsWith(`draftBackup:${record.id}:`));
  assert.ok(backupKey, '백업 없음');
  const item = itemOf(storage, 'pen');
  const u = await utils(storage);
  const restore = await submit(storage, DS, { type: 'restore-backup', source: 'editor', backupKey, itemIds: ['pen'], baseRevs: { pen: storage.data.draft.revs.pen }, backupDigest: u.canonDigestSync('backup:v1', clone(storage.data[backupKey])) });
  assert.deepEqual([restore.status, restore.code], ['invalid', 'restore-base-missing']);
  assert.deepEqual(itemOf(storage, 'pen'), item, '거부인데 값이 바뀜');
  assert.equal(storage.data[backupKey].conflict.items[0].fields.totalPrice.current, 3800, '백업에 이전 값 보존');
});

test('PS2-RESTORE-NOTICE-SCOPE: 가져오기가 만든 S2(opType import) 화면에는 편집기 S2 안내·문구를 쓰지 않음', async () => {
  const storage = createStorage();
  const DS = await client(storage);
  await submit(storage, DS, importOp(cart(CART(), ['pen']), { k: 0, tag: 'first', baseSeq: 0 }));
  await submit(storage, DS, patchOf(storage, 'pen', { totalPrice: 4000 }));
  await submit(storage, DS, importOp(cart(CART({ price: '3,800' }), ['pen2']), { k: 1, tag: 'second', baseSeq: storage.data.draft.seq }));
  const [record] = s2Records(storage);
  assert.equal(record?.opType, 'import', '전제: 가져오기 S2');
  const editor = await openEditor(storage);
  editor.click(editor.$('conflictOpen'));
  assert.ok(await waitFor(() => editor.$('conflictBody').querySelector('[data-kind="import-update"]'), 3000));
  assert.equal(editor.$('conflictBody').querySelector('[data-notice="s2-no-restore"]'), null, '가져오기 S2 에 편집기 안내');
  assert.match(editor.$('conflictBody').textContent, /장바구니 값/);
  editor.close();
});

test('PS2-OLD-RECORDS: 기존 기록 — 가져오기 S2 해결은 기준선을 관측값으로 갱신(기존 규칙), 기준 원문 없는 편집기 충돌은 both-modified 그대로', async () => {
  const storage = createStorage();
  const DS = await client(storage);
  await submit(storage, DS, importOp(cart(CART(), ['pen']), { k: 0, tag: 'first', baseSeq: 0 }));
  await submit(storage, DS, patchOf(storage, 'pen', { totalPrice: 4000 }));
  await submit(storage, DS, importOp(cart(CART({ price: '3,800' }), ['pen2']), { k: 1, tag: 'second', baseSeq: storage.data.draft.seq }));
  const [record] = s2Records(storage);
  assert.equal((await submit(storage, DS, s2Op(record, { pen: { totalPrice: 'current' } }))).status, 'applied');
  assert.equal(itemOf(storage, 'pen').totalPrice, 4000);
  assert.equal(itemOf(storage, 'pen').extracted.totalPrice, 3800, '가져오기 S2 해결이 기준선을 관측값으로 갱신하지 않음');
  const ctx = await setup();
  const patch = stalePatch('pen', ctx.baseItem, ctx.baseRev, { totalPrice: 4000 });
  delete patch.changes[0].baseItem;
  await submit(ctx.storage, ctx.DS, patch);
  assert.deepEqual(conflictRecords(ctx.storage).map(r => r.items[0].kind), ['both-modified']);
});

test('PS2-EDITOR-UI: 편집기 화면 재현(저장 실패 → 가져오기 3,800 → 재시도) — S2 필드 선택으로 4,000/3,800 적용, 편집기·저장소 일치', async () => {
  for (const choice of ['incoming', 'current']) {
    const storage = createStorage();
    const DS = await client(storage);
    await submit(storage, DS, importOp(cart(CART(), ['pen']), { k: 0, tag: 'first', baseSeq: 0 }));
    const editor = await openEditor(storage);
    const field = (id, name) => editor.rows()[editor.draft().items.findIndex(item => item.id === id)].querySelector(`[data-field="${name}"]`);
    storage.failWhen = value => Object.keys(value).some(key => key.startsWith('draftOp:') && JSON.stringify(value[key]).includes('4000'));
    editor.type(field('pen', 'totalPrice'), '4000');
    editor.commit(field('pen', 'totalPrice'));
    assert.ok(await waitFor(() => /저장 실패/.test(editor.saveState()), 3000));
    await submit(storage, DS, importOp(cart(CART({ price: '3,800' }), ['pen2']), { k: 1, tag: 'second', baseSeq: storage.data.draft.seq }));
    storage.failWhen = null;
    editor.click(editor.$('saveState'));
    assert.ok(await waitFor(() => storage.keys('draftOp:').length === 0 && s2Records(storage).length === 1, 4000), `전제: 편집기 S2 ${JSON.stringify(conflictRecords(storage)).slice(0, 200)}`);
    assert.ok(await waitFor(() => editor.$('conflictDialog').open && editor.$('conflictBody').querySelector('input[data-field="totalPrice"]'), 3000));
    editor.$('conflictBody').querySelector(`input[data-field="totalPrice"][value="${choice}"]`).checked = true;
    editor.click(editor.$('conflictApply'));
    const want = choice === 'incoming' ? 4000 : 3800;
    assert.ok(await waitFor(() => openConflictIds(storage).length === 0, 4000), `${choice}: ${editor.$('conflictSummary').textContent}`);
    assert.equal(itemOf(storage, 'pen').totalPrice, want);
    assert.ok(await waitFor(() => editor.draft().items.find(item => item.id === 'pen')?.totalPrice === want, 3000), `${choice}: 편집기 값`);
    editor.close();
  }
});
