// 격리 Chrome 시나리오 e(61dbaaf) Medium: 편집기 총금액 4,000 저장이 실패한 사이 가져오기가 가격을 3,800 으로 바꾸고(편집기 기준선 extracted 3,500),
//  재시도 저장이 같은 필드 충돌(both-modified)을 만든 뒤 [저장하려던 값]을 고르면 invalid meta-conflict("상품 식별 정보가 서로 달라…")로 막혔다.
//  원인: 필드 단위 rebase(§13-7 3, A1)가 같은 단위 충돌일 때 충돌 기록의 편집기 쪽 값(incoming)에 편집기 사본의 옛 숨은 메타데이터(extracted 3,500)를
//  그대로 담았다 — 현재 품목(extracted 3,800)과 origin 은 같은데 extracted 만 달라 resolveIncomingMeta 가 거부.
//  수정(§13-7 4 "숨은 메타데이터는 patch·resolve 로 되돌리지 않음"): rebase 가 만든 충돌의 incoming 은 현재 품목 기준(숨은 메타데이터·provenance·편집기가
//  바꾸지 않은 필드 = 현재 값) + 편집기가 바꾼 사용자 단위만 편집기 값. 식별 정보(origin·배송 그룹)가 진짜로 다르면 기존대로 거부(완화 없음).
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
const eSeller = (items, seller = 's1', fee = '2,500원') => `<div class="seller_box"><ul>${items.join('')}</ul>${fee === null ? '' : `<div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">${fee}</span></div>`}</div>`;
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
// 계획 B(사용자 승인 2026-12-04, §13-7 3): 장바구니 값과의 같은 단위 충돌(상대 증명)은 필드 단위 S2(opType patch). 충돌 안 한 단위만 바로 적용.
async function s2Of(storage, DS, patch, fields) {
  const result = await submit(storage, DS, patch);
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const records = conflictRecords(storage);
  assert.equal(records.length, 1, '전제: 확인 기록 1건');
  assert.deepEqual([records[0].opType, records[0].items.map(e => e.kind)], ['patch', ['import-update']], '전제: 편집기 S2');
  assert.deepEqual(Object.keys(records[0].items[0].fields).sort(), fields, '전제: 충돌 필드');
  return records[0];
}

test('RBM-REPRO: 편집기 4,000·가져오기 3,800(기준선 3,500) 같은 필드 충돌 — [저장하려던 값]을 고르면 4,000 적용(readback), 편집기가 바꾸지 않은 장바구니 변경(품명)은 유지, 숨은 메타데이터는 현재 값, 충돌 닫힘', async () => {
  const { storage, DS, baseItem, baseRev } = await setup({ price: '3,800', name: '[테스트] 보드마카 검정' });
  const current = itemOf(storage, 'pen');
  assert.equal(current.totalPrice, 3800, '전제: 가져오기 3,800');
  assert.equal(current.extracted.totalPrice, 3800, '전제: 현재 기준선 3,800');
  assert.equal(baseItem.extracted.totalPrice, 3500, '전제: 편집기 기준선 3,500');
  const record = await s2Of(storage, DS, stalePatch('pen', baseItem, baseRev, { totalPrice: 4000, option: 'BOX' }), ['totalPrice']);
  assert.equal(record.items[0].fields.totalPrice.incoming, 4000, '편집기 값 보존');
  assert.deepEqual([itemOf(storage, 'pen').option, itemOf(storage, 'pen').totalPrice], ['BOX', 3800], '충돌 안 한 규격은 바로 적용, 충돌 총금액은 고를 때까지 현재 값');
  const result = await submit(storage, DS, resolveOp(record, { pen: { totalPrice: 'incoming' } }));
  assert.equal(result.status, 'applied', `[저장하려던 값] 선택이 막힘: ${JSON.stringify(result)}`);
  const after = itemOf(storage, 'pen');
  assert.deepEqual([after.id, after.totalPrice, after.option, after.name], ['pen', 4000, 'BOX', '[테스트] 보드마카 검정'], '편집기 값 적용 + 편집기가 안 바꾼 품명은 장바구니 값');
  for (const field of META) assert.deepEqual(after[field], current[field], `${field} 는 현재 값 유지(옛 기준선 되돌림 금지)`);
  assert.deepEqual(openConflictIds(storage), [], '충돌이 닫히지 않음');
  // 같은 장바구니를 다시 가져와도 사용자 값 4,000 유지·새 충돌 없음(기준선이 3,800)
  const again = importOp(cart(CART({ price: '3,800', name: '[테스트] 보드마카 검정' }), ['pen3']), { k: 3, tag: 'again', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, again);
  assert.equal(itemOf(storage, 'pen').totalPrice, 4000, '같은 장바구니 재가져오기가 사용자 값을 되돌림');
  assert.deepEqual(openConflictIds(storage), [], '같은 장바구니에서 충돌 재발');
});

test('RBM-CURRENT: 같은 충돌에서 [현재 목록 값]을 고르면 3,800 유지·충돌 닫힘·편집기 값은 백업에 남음', async () => {
  const { storage, DS, baseItem, baseRev } = await setup();
  const current = itemOf(storage, 'pen');
  const record = await s2Of(storage, DS, stalePatch('pen', baseItem, baseRev, { totalPrice: 4000 }), ['totalPrice']);
  assert.deepEqual(itemOf(storage, 'pen'), current, '전제: 충돌 안 한 편집 없음 — 목록 무변경');
  const result = await submit(storage, DS, resolveOp(record, { pen: { totalPrice: 'current' } }));
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.deepEqual(itemOf(storage, 'pen'), current, '현재 값 유지');
  assert.deepEqual(openConflictIds(storage), []);
  const backups = storage.keys('draftBackup:').map(key => storage.data[key]);
  assert.ok(backups.some(b => b?.conflict?.items?.[0]?.fields?.totalPrice?.incoming === 4000), '편집기 값 4,000 이 백업에 없음');
});

test('RBM-IDENTITY: 식별 정보(origin 판매자·상품)가 진짜로 다른 편집기 값은 여전히 거부(meta-conflict) — 목록·충돌 무변경', async () => {
  for (const variant of ['seller', 'product-no-base']) {
    const { storage, DS, baseItem, baseRev } = await setup();
    const before = itemOf(storage, 'pen');
    const patch = stalePatch('pen', baseItem, baseRev, { totalPrice: 4000 });
    if (variant === 'seller') patch.changes[0].item.origin = { ...patch.changes[0].item.origin, seller: 'other-seller' };
    else { delete patch.changes[0].baseItem; patch.changes[0].item.origin = { ...patch.changes[0].item.origin, product: 'products:1' }; }
    const record = await conflictOf(storage, DS, patch);
    const result = await submit(storage, DS, resolveOp(record, { pen: 'incoming' }));
    assert.equal(result.status, 'invalid', `${variant}: 식별 정보가 다른데 적용됨 ${JSON.stringify(result)}`);
    assert.equal(result.code, 'meta-conflict', `${variant}: ${JSON.stringify(result)}`);
    assert.deepEqual(itemOf(storage, 'pen'), before, `${variant}: 목록이 바뀜`);
    assert.equal(openConflictIds(storage).length, 1, `${variant}: 충돌이 닫힘`);
  }
});

test('RBM-ATOMIC-QUANTITY: 수량+수량 상태는 한 묶음 — [저장하려던 값]은 편집기 수량·상태를 함께, [현재 목록 값]은 장바구니 수량을 함께', async () => {
  for (const choice of ['incoming', 'current']) {
    const { storage, DS, baseItem, baseRev } = await setup({ qty: 3, price: '10,500', name: '[테스트] 보드마카 3개' });
    const current = itemOf(storage, 'pen');
    assert.equal(current.quantity, 3, '전제: 가져오기 수량 3');
    const record = await s2Of(storage, DS, stalePatch('pen', baseItem, baseRev, { quantity: 0, quantityStatus: 'unknown', totalPrice: 3500 }), ['quantity', 'quantityStatus']);
    assert.deepEqual(itemOf(storage, 'pen'), current, '전제: 고를 때까지 수량 묶음은 현재 값');
    const result = await submit(storage, DS, resolveOp(record, { pen: { quantity: choice } }));
    assert.equal(result.status, 'applied', `${choice}: ${JSON.stringify(result)}`);
    const after = itemOf(storage, 'pen');
    if (choice === 'incoming') {
      assert.deepEqual([after.quantity, after.quantityStatus, after.totalPrice, after.name], [0, 'unknown', 10500, '[테스트] 보드마카 3개'], '편집기 수량 묶음 + 편집기가 안 바꾼 총금액·품명은 현재 값');
      for (const field of META) assert.deepEqual(after[field], current[field], `${field} 현재 값`);
    } else assert.deepEqual(after, current, '현재 값 유지');
  }
});

test('RBM-ATOMIC-SHIPPING: 배송비 총금액+배송비 상태(무료배송 확인)는 한 묶음 — 다른 창이 배송비를 3,000 으로 바꾼 뒤 오래된 편집기의 무료배송 확인이 도착해 충돌하면 고른 쪽의 금액·상태가 함께, 배송 그룹은 현재 값', async () => {
  for (const choice of ['incoming', 'current']) {
    const storage = createStorage();
    const DS = await client(storage);
    assert.equal((await submit(storage, DS, importOp(cart(CART(), ['pen']), { k: 0, tag: 'first', baseSeq: 0 }))).status, 'applied');
    const baseShip = shipOf(storage);
    const baseShipRev = storage.data.draft.revs[baseShip.id];
    const other = await submit(storage, DS, stalePatch(baseShip.id, baseShip, baseShipRev, { totalPrice: 3000 }));
    assert.equal(other.status, 'applied');
    const current = shipOf(storage);
    assert.deepEqual([current.id, current.totalPrice], [baseShip.id, 3000], '전제: 다른 창이 배송비 3,000 저장');
    const shipping = { ...clone(baseShip.shipping), status: 'free', confirmedByUser: true };
    const record = await conflictOf(storage, DS, stalePatch(baseShip.id, baseShip, baseShipRev, { totalPrice: 0, shipping }));
    const result = await submit(storage, DS, resolveOp(record, { [baseShip.id]: choice }));
    assert.equal(result.status, 'applied', `${choice}: ${JSON.stringify(result)}`);
    const after = shipOf(storage);
    if (choice === 'incoming') {
      assert.deepEqual([after.totalPrice, after.shipping.status, after.shipping.confirmedByUser], [0, 'free', true], '편집기 금액·상태 함께');
      assert.deepEqual(after.shipping.group, current.shipping.group, '배송 그룹은 현재 값');
      for (const field of ['origin', 'extracted', 'provenance']) assert.deepEqual(after[field], current[field], `${field} 현재 값`);
    } else assert.deepEqual(after, current, '현재 값 유지');
  }
});

test('RBM-STORAGE-FAIL: [저장하려던 값] 해결의 저장이 실패하면 성공 응답 없음·목록 3,800·충돌 유지 → 재처리에서 1회 4,000 적용', async () => {
  const { storage, DS, baseItem, baseRev } = await setup();
  const current = itemOf(storage, 'pen');
  const record = await s2Of(storage, DS, stalePatch('pen', baseItem, baseRev, { totalPrice: 4000 }), ['totalPrice']);
  const op = { ...resolveOp(record, { pen: { totalPrice: 'incoming' } }), requestId: `r1-${Date.now().toString(36)}-rbmfail`, createdAt: new Date().toISOString() };
  let failed = false;
  storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { failed = true; return true; } return false; };
  const first = await DS.submit(op);
  await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
  storage.failWhen = null;
  assert.ok(failed, '전제: 실패 주입');
  assert.notEqual(first.status, 'applied', '저장 실패인데 성공 응답');
  assert.deepEqual(itemOf(storage, 'pen'), current, '저장 실패인데 목록이 바뀜');
  assert.equal(openConflictIds(storage).length, 1, '저장 실패인데 충돌이 닫힘');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
  assert.equal(itemOf(storage, 'pen').totalPrice, 4000);
  assert.deepEqual(openConflictIds(storage), []);
});

test('RBM-EDITOR: 편집기 총금액 4,000 저장 실패 → 가져오기 3,800 → 재시도 충돌 → 충돌 창에서 [저장하려던 값] 선택이 적용되고 편집기·저장소 모두 4,000(식별 정보 오류 문구 없음), [현재 목록 값]은 3,800', async () => {
  for (const choice of ['incoming', 'current']) {
    const storage = createStorage();
    const DS = await client(storage);
    assert.equal((await submit(storage, DS, importOp(cart(CART(), ['pen']), { k: 0, tag: 'first', baseSeq: 0 }))).status, 'applied');
    const editor = await openEditor(storage);
    const field = (id, name) => editor.rows()[editor.draft().items.findIndex(item => item.id === id)].querySelector(`[data-field="${name}"]`);
    storage.failWhen = value => Object.keys(value).some(key => key.startsWith('draftOp:') && JSON.stringify(value[key]).includes('4000'));
    editor.type(field('pen', 'totalPrice'), '4000');
    editor.commit(field('pen', 'totalPrice'));
    assert.ok(await waitFor(() => /저장 실패/.test(editor.saveState()), 3000), '전제: 편집기 저장 실패');
    const op = importOp(cart(CART({ price: '3,800' }), ['pen2']), { k: 1, tag: 'second', baseSeq: storage.data.draft.seq });
    await submit(storage, DS, op);
    assert.ok(applyPath(storage, op), '전제: 가져오기 대응 경로');
    storage.failWhen = null;
    editor.click(editor.$('saveState'));
    assert.ok(await waitFor(() => storage.keys('draftOp:').length === 0 && conflictRecords(storage).length === 1, 4000), '전제: 같은 필드 충돌');
    await sleep(300);
    assert.equal(itemOf(storage, 'pen').totalPrice, 3800, '전제: 목록은 3,800');
    assert.ok(await waitFor(() => editor.$('conflictDialog').open, 3000), '전제: 충돌 창');
    for (const input of editor.window.document.querySelectorAll(`#conflictBody input[type=radio][value="${choice}"]`)) input.checked = true;
    editor.click(editor.$('conflictApply'));
    const want = choice === 'incoming' ? 4000 : 3800;
    assert.ok(await waitFor(() => openConflictIds(storage).length === 0 && storage.keys('draftOp:').length === 0, 4000), `${choice}: 충돌이 닫히지 않음 — ${editor.$('conflictSummary').textContent}`);
    await sleep(300);
    assert.doesNotMatch(editor.$('conflictSummary').textContent, /식별 정보/, `${choice}: 식별 정보 오류 문구`);
    assert.equal(itemOf(storage, 'pen').totalPrice, want, `${choice}: 저장소 값`);
    assert.ok(await waitFor(() => editor.draft().items.find(item => item.id === 'pen')?.totalPrice === want, 3000), `${choice}: 편집기 값이 저장소와 다름`);
    editor.close();
  }
});
