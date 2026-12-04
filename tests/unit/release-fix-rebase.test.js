// 출시 차단 A1/MISS-3(Codex 483341b 검증, 사용자 승인 2026-12-04): 필드 단위 rebase(storage-design §13-7).
//  편집기 저장(baseRev·baseItem)이 그사이 바뀐 품목(가져오기 등)에 도착하면 사용자 편집 필드 단위로 합친다 — 편집기만 바꾼 필드는 적용, 현재만 바꾼 필드는 유지,
//  같게 바꾸면 그 값, 같은 필드를 다르게 바꾸면 자동 병합하지 않고 기존 충돌 체계(both-modified, 품목 단위 보존). 묶음 필드(quantity+quantityStatus,
//  totalPrice+배송비 상태·확인)는 함께 판단. 숨은 메타데이터(origin·extracted·optionText·url·sellerKey·selected·provenance)는 현재 값(M8).
//  편집기 adopt(§13-7 7): 보낸 뒤 다시 고치지 않은 품목은 background 결과로 바꾼다(옛 가격 재전송 금지).
// 합성 11번가 DOM 만. 관측 간격은 extractedAt 을 직접 정한다(B③ apply).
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
const applyPath = (storage, op) => { const r = storage.data.draft.opResults?.[op.requestId]; return r?.status === 'applied' && !r.unchanged && r.observation === undefined && r.importStatus === undefined; };
const conflictRecords = storage => storage.keys('draftConflict:').map(key => storage.data[key]);
const userView = item => item && { id: item.id, name: item.name, option: item.option, quantity: item.quantity, quantityStatus: item.quantityStatus, totalPrice: item.totalPrice };
const CART = ({ price = '3,000', qty = 1, name = '[테스트] 보드마카' } = {}) => eCart(eSeller([eItem({ seq: 5101, product: 9901, name, price, qty })]));

// 첫 가져오기 → 편집기가 본 기준(baseItem·baseRev) 저장 → 가져오기(장바구니 값 변경)가 먼저 적용
async function staleBaseSetup(nextCart = { price: '3,500' }) {
  const storage = createStorage();
  const DS = await client(storage);
  assert.equal((await submit(storage, DS, importOp(cart(CART(), ['pen']), { k: 0, tag: 'first', baseSeq: 0 }))).status, 'applied');
  const baseItem = itemOf(storage, 'pen');
  const baseRev = storage.data.draft.revs.pen;
  const op = importOp(cart(CART(nextCart), ['pen2']), { k: 1, tag: 'second', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op), '전제: 두 번째 가져오기 대응 경로');
  assert.notEqual(storage.data.draft.revs.pen, baseRev, '전제: 그사이 품목 rev 변경');
  return { storage, DS, baseItem, baseRev };
}
const stalePatch = (baseItem, baseRev, fields, extra = {}) => {
  const { provenance, ...item } = clone(baseItem);
  return { type: 'patch', source: 'editor', changes: [{ id: 'pen', baseRev, baseItem: clone(item), item: { ...item, ...fields }, ...extra }] };
};

test('REBASE-DISJOINT: 편집기는 규격만, 가져오기는 가격만 바꿨으면 필드 단위로 합쳐 규격 BOX·최신 가격 3,500원·id 유지, 충돌 없음, 숨은 메타데이터·provenance 는 현재 값', async () => {
  const { storage, DS, baseItem, baseRev } = await staleBaseSetup();
  const current = itemOf(storage, 'pen');
  const result = await submit(storage, DS, stalePatch(baseItem, baseRev, { option: 'BOX' }));
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.deepEqual(conflictRecords(storage), [], '서로 다른 필드 변경이 충돌이 됨');
  const after = itemOf(storage, 'pen');
  assert.equal(after.option, 'BOX');
  assert.equal(after.totalPrice, 3500, '장바구니 가격이 옛 값으로 되돌아감');
  for (const field of ['origin', 'extracted', 'provenance', 'url', 'optionText', 'sellerKey', 'selected']) assert.deepEqual(after[field], current[field], `${field} 는 현재 값 유지`);
});

test('REBASE-SAME-FIELD: 같은 필드(총금액)를 편집기·가져오기가 다르게 바꾸면 자동 병합하지 않고 충돌로 보존 — 목록 무변경(다른 필드 편집도 일부 적용하지 않음)', async () => {
  const { storage, DS, baseItem, baseRev } = await staleBaseSetup();
  const before = itemOf(storage, 'pen');
  const result = await submit(storage, DS, stalePatch(baseItem, baseRev, { totalPrice: 4000, option: 'BOX' }));
  assert.equal(result.status, 'applied', JSON.stringify(result));
  // 계획 B(사용자 승인 2026-12-04, §13-7 3): 장바구니 값과의 같은 단위 충돌은 필드 단위 S2 — 충돌 단위(총금액)는 자동 병합 없이 현재 값, 충돌 안 한 규격만 적용
  const after = itemOf(storage, 'pen');
  assert.deepEqual({ ...after, option: before.option }, before, '충돌 단위(총금액)나 숨은 메타데이터가 바뀜');
  assert.equal(after.option, 'BOX', '충돌 안 한 단위(규격) 미적용');
  const records = conflictRecords(storage);
  assert.equal(records.length, 1, '충돌 기록 없음');
  assert.equal(records[0].items[0].itemId, 'pen');
  assert.equal(records[0].items[0].kind, 'import-update', '장바구니 값과의 충돌이 S2 가 아님');
  assert.deepEqual(records[0].items[0].fields.totalPrice, { base: 3000, current: 3500, incoming: 4000 }, '편집기 값·현재 값·기준이 충돌 기록에 보존되지 않음');
});

test('REBASE-SAME-VALUE: 편집기·가져오기가 같은 필드를 같은 값으로 바꾸면 그 값, 다른 편집 필드는 적용', async () => {
  const { storage, DS, baseItem, baseRev } = await staleBaseSetup();
  const result = await submit(storage, DS, stalePatch(baseItem, baseRev, { totalPrice: 3500, option: 'SET' }));
  assert.equal(result.status, 'applied');
  assert.deepEqual(conflictRecords(storage), []);
  assert.deepEqual(userView(itemOf(storage, 'pen')), { ...userView(itemOf(storage, 'pen')), option: 'SET', totalPrice: 3500 });
});

test('REBASE-ATOMIC-QUANTITY: 수량과 수량 상태는 한 묶음 — 가져오기가 수량을 바꾸고 편집기도 수량을 다르게 바꾸면 충돌(반쪽 병합 없음), 가져오기가 수량만·편집기가 품명만 바꾸면 합침', async () => {
  {
    const { storage, DS, baseItem, baseRev } = await staleBaseSetup({ qty: 3, price: '9,000' });
    const before = itemOf(storage, 'pen');
    assert.equal(before.quantity, 3, '전제: 가져오기 수량 3');
    await submit(storage, DS, stalePatch(baseItem, baseRev, { quantity: 2, quantityStatus: 'unknown' }));
    assert.deepEqual(itemOf(storage, 'pen'), before, '수량 묶음 충돌인데 일부 적용');
    assert.equal(conflictRecords(storage).length, 1);
  }
  {
    const { storage, DS, baseItem, baseRev } = await staleBaseSetup({ qty: 3, price: '9,000' });
    await submit(storage, DS, stalePatch(baseItem, baseRev, { name: '[테스트] 보드마카(학년실)' }));
    assert.deepEqual(conflictRecords(storage), []);
    const after = itemOf(storage, 'pen');
    assert.deepEqual([after.name, after.quantity, after.totalPrice], ['[테스트] 보드마카(학년실)', 3, 9000]);
  }
});

test('REBASE-NO-BASEITEM: 기준 원문(baseItem)이 없거나 다른 상품이면 필드 단위 판단 없이 품목 단위 충돌로 보존(§13-7 5)', async () => {
  for (const variant of ['missing', 'other-product']) {
    const { storage, DS, baseItem, baseRev } = await staleBaseSetup();
    const before = itemOf(storage, 'pen');
    const op = stalePatch(baseItem, baseRev, { option: 'BOX' });
    if (variant === 'missing') delete op.changes[0].baseItem;
    else op.changes[0].baseItem.origin = { ...op.changes[0].baseItem.origin, product: 'products:1' };
    await submit(storage, DS, op);
    assert.deepEqual(itemOf(storage, 'pen'), before, `${variant}: 목록이 바뀜`);
    assert.equal(conflictRecords(storage).length, 1, `${variant}: 충돌 보존 없음`);
  }
});

test('REBASE-STORAGE-FAIL: 저장이 끝까지 실패하면 목록 무변경·성공 응답 없음, 재처리에서 1회 필드 단위 적용', async () => {
  const { storage, DS, baseItem, baseRev } = await staleBaseSetup();
  const before = itemOf(storage, 'pen');
  const op = { ...stalePatch(baseItem, baseRev, { option: 'BOX' }), requestId: `r1-${Date.now().toString(36)}-rbfail`, createdAt: new Date().toISOString() };
  let failed = false;
  storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { failed = true; return true; } return false; };
  const first = await DS.submit(op);
  await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
  storage.failWhen = null;
  assert.ok(failed, '전제: 실패 주입');
  assert.notEqual(first.status, 'applied');
  assert.deepEqual(itemOf(storage, 'pen'), before, '쓰기 실패인데 목록이 바뀜');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
  assert.deepEqual([itemOf(storage, 'pen').option, itemOf(storage, 'pen').totalPrice], ['BOX', 3500]);
  assert.deepEqual(conflictRecords(storage), []);
});

test('REBASE-EDITOR-ADOPT: 편집기 규격 저장이 실패한 사이 가져오기가 가격을 바꾸고, 그 뒤 편집기 저장이 도착하면 규격 BOX·가격 3,500원·id 가 남고 편집기도 최신 가격으로 바뀌어 다음 저장에서 옛 가격을 되돌리지 않는다', async () => {
  const storage = createStorage();
  const DS = await client(storage);
  assert.equal((await submit(storage, DS, importOp(cart(CART(), ['pen']), { k: 0, tag: 'first', baseSeq: 0 }))).status, 'applied');
  const editor = await openEditor(storage);
  const field = (id, name) => editor.rows()[editor.draft().items.findIndex(item => item.id === id)].querySelector(`[data-field="${name}"]`);
  storage.failWhen = value => Object.keys(value).some(key => key.startsWith('draftOp:') && JSON.stringify(value[key]).includes('"BOX"'));
  editor.type(field('pen', 'option'), 'BOX');
  editor.commit(field('pen', 'option'));
  assert.ok(await waitFor(() => /저장 실패/.test(editor.saveState()), 3000), '전제: 편집기 저장 실패');
  const op = importOp(cart(CART({ price: '3,500' }), ['pen2']), { k: 1, tag: 'second', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op), '전제: 가져오기 대응 경로');
  storage.failWhen = null;
  editor.click(editor.$('saveState'));
  await waitFor(() => storage.keys('draftOp:').length === 0 && editor.saveState() === '자동 저장됨', 4000);
  await sleep(500);
  await settle(storage);
  const after = itemOf(storage, 'pen');
  assert.deepEqual([after.id, after.option, after.totalPrice], ['pen', 'BOX', 3500], '규격·최신 가격·id');
  assert.deepEqual(conflictRecords(storage), [], '서로 다른 필드라 충돌 아님');
  const local = editor.draft().items.find(item => item.id === 'pen');
  assert.deepEqual([local.option, local.totalPrice], ['BOX', 3500], '편집기가 옛 가격을 그대로 들고 있음');
  // 다음 편집(품명)도 가격을 되돌리지 않는다
  editor.type(field('pen', 'name'), '[테스트] 보드마카 검정');
  editor.commit(field('pen', 'name'));
  assert.ok(await waitFor(() => itemOf(storage, 'pen')?.name === '[테스트] 보드마카 검정' && editor.saveState() === '자동 저장됨', 4000), '품명 저장');
  assert.equal(itemOf(storage, 'pen').totalPrice, 3500, '다음 저장이 옛 가격을 되돌림');
  editor.close();
});
