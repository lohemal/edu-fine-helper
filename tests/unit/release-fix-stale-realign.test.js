// stale 갱신 시 기준선 재정렬(사용자 조건부 승인 2026-12-04, storage-design §13-7 4 — 숨은 메타데이터는 patch·resolve 로 되돌리지 않음).
//  품목 단위 충돌(both-modified)이 열린 뒤 다른 가져오기가 그 품목을 다시 바꾸면 해결 요청은 stale 로 기록만 최신화된다. 이때 편집기 쪽 값(incoming)이
//  충돌 당시 기준선(extracted)을 그대로 들고 있어, 다시 [저장하려던 값]을 고르면 origin 이 같아도 extracted 차이만으로 meta-conflict 로 막혔다.
//  승인 범위: stale 갱신에서, 편집기 쪽 값과 현재 품목의 식별 근거(origin·배송 그룹)가 같을 때만 편집기 쪽 extracted 를 현재 품목 값으로 맞춘다.
//  origin·배송 그룹이 다르거나 근거가 부족(origin 한쪽 없음)하면 맞추지 않는다(C4B 거부 유지). id·사용자 값·origin·배송 그룹은 바꾸지 않는다.
//  같은 필드 충돌은 자동 해결하지 않는다(사용자 선택 필수). 최신 상태 확인·저장·readback·완료 기록 체계 무변경.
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
const recordOf = (storage, id) => clone(storage.data[`draftConflict:${id}`]);
// 같은 필드 충돌(편집기 4,000 vs 가져오기 3,800) → 충돌이 열린 채 가져오기가 3,900 으로 다시 바꿈 → 첫 해결 요청은 stale(기록 최신화)
async function staleSetup(patchEdit = () => {}) {
  const { storage, DS, baseItem, baseRev } = await setup();
  const patch = stalePatch('pen', baseItem, baseRev, { totalPrice: 4000 });
  // 계획 B: 장바구니 상대를 증명할 수 있는 충돌은 S2 가 되므로, 기준선 재정렬 대상인 품목 단위 충돌(both-modified)을 만들려고 증명 근거(기준 원문의 관측)를 뺀다
  delete patch.changes[0].baseItem.extracted;
  patchEdit(patch);
  const record = await conflictOf(storage, DS, patch);
  const third = importOp(cart(CART({ price: '3,900' }), ['pen3']), { k: 3, tag: 'third', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, third);
  const current = itemOf(storage, 'pen');
  assert.deepEqual([current.totalPrice, current.extracted.totalPrice], [3900, 3900], '전제: 충돌 뒤 가져오기 3,900');
  const first = await submit(storage, DS, resolveOp(record, { pen: 'incoming' }));
  assert.equal(first.status, 'stale', `전제: 첫 해결 요청 stale ${JSON.stringify(first).slice(0, 200)}`);
  assert.equal(itemOf(storage, 'pen').totalPrice, 3900, '전제: stale 은 적용 없음');
  const refreshed = recordOf(storage, record.id);
  return { storage, DS, record, refreshed, current };
}

test('SRA-REPRO: 충돌이 열린 뒤 가져오기가 품목을 다시 바꿔 stale 갱신된 기록 — 같은 식별 근거면 [저장하려던 값] 4,000 이 적용(readback)되고 식별 정보 충돌로 막히지 않음', async () => {
  const { storage, DS, record, refreshed, current } = await staleSetup();
  const incoming = refreshed.items[0].incoming;
  assert.equal(incoming.totalPrice, 4000, '편집기 값 보존');
  assert.deepEqual(incoming.extracted, current.extracted, '편집기 쪽 기준선이 현재 품목 값으로 맞춰지지 않음');
  assert.deepEqual(incoming.origin, record.items[0].incoming.origin, 'origin 이 바뀜');
  assert.equal(incoming.id, 'pen');
  assert.deepEqual(refreshed.items[0].current, current, '기록의 현재 값이 최신이 아님');
  const result = await submit(storage, DS, resolveOp(refreshed, { pen: 'incoming' }));
  assert.equal(result.status, 'applied', `stale 갱신 뒤 [저장하려던 값]이 막힘: ${JSON.stringify(result).slice(0, 300)}`);
  const after = itemOf(storage, 'pen');
  assert.deepEqual([after.id, after.totalPrice, after.name, after.option], ['pen', 4000, current.name, current.option], '사용자 선택 값·id');
  for (const field of META) assert.deepEqual(after[field], current[field], `${field} 는 현재 값`);
  assert.equal(storage.data.draft.done[result.requestId]?.s, 'applied', 'readback 완료 기록');
  assert.deepEqual(openConflictIds(storage), [], '충돌이 닫히지 않음');
});

test('SRA-CURRENT: stale 갱신 뒤 [현재 목록 값]을 고르면 3,900 유지', async () => {
  const { storage, DS, refreshed, current } = await staleSetup();
  const result = await submit(storage, DS, resolveOp(refreshed, { pen: 'current' }));
  assert.equal(result.status, 'applied', JSON.stringify(result).slice(0, 200));
  assert.deepEqual(itemOf(storage, 'pen'), current);
  assert.deepEqual(openConflictIds(storage), []);
});

test('SRA-IDENTITY: 식별 근거가 다르거나(판매자 다름) 부족하면(편집기 쪽 origin 없음) stale 갱신이 기준선을 맞추지 않고 [저장하려던 값]은 계속 meta-conflict 거부·무변경', async () => {
  for (const variant of ['seller', 'origin-missing']) {
    const { storage, DS, record, refreshed, current } = await staleSetup(patch => {
      const change = patch.changes[0];
      delete change.baseItem; // 필드 단위 rebase 없이 편집기 사본 그대로 기록
      if (variant === 'seller') change.item.origin = { ...change.item.origin, seller: 'other-seller' };
      else delete change.item.origin;
    });
    assert.deepEqual(refreshed.items[0].incoming.extracted, record.items[0].incoming.extracted, `${variant}: 근거가 다른데 기준선을 맞춤`);
    const result = await submit(storage, DS, resolveOp(refreshed, { pen: 'incoming' }));
    assert.equal(result.status, 'invalid', `${variant}: ${JSON.stringify(result).slice(0, 200)}`);
    assert.equal(result.code, 'meta-conflict', variant);
    assert.deepEqual(itemOf(storage, 'pen'), current, `${variant}: 목록이 바뀜`);
    assert.equal(openConflictIds(storage).length, 1, `${variant}: 충돌이 닫힘`);
  }
});

test('SRA-NO-AUTO: stale 갱신은 같은 필드 충돌을 자동 해결하지 않는다 — 목록 3,900·충돌 열림·기록에 두 값(4,000/3,900) 모두 보존, 선택 없는 해결 요청은 거부', async () => {
  const { storage, DS, refreshed } = await staleSetup();
  assert.equal(itemOf(storage, 'pen').totalPrice, 3900);
  assert.equal(openConflictIds(storage).length, 1, '충돌이 자동으로 닫힘');
  assert.deepEqual([refreshed.items[0].incoming.totalPrice, refreshed.items[0].current.totalPrice], [4000, 3900]);
  const result = await submit(storage, DS, resolveOp(refreshed, {}));
  assert.equal(result.status, 'invalid', '선택 없이 해결됨');
  assert.equal(itemOf(storage, 'pen').totalPrice, 3900);
  assert.equal(openConflictIds(storage).length, 1);
});

test('SRA-STORAGE-FAIL: stale 갱신 뒤 해결 저장이 실패하면 성공 응답 없음·목록 3,900·충돌 유지 → 재처리 1회 4,000', async () => {
  const { storage, DS, refreshed, current } = await staleSetup();
  const op = { ...resolveOp(refreshed, { pen: 'incoming' }), requestId: `r1-${Date.now().toString(36)}-srafail`, createdAt: new Date().toISOString() };
  let failed = false;
  storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { failed = true; return true; } return false; };
  const first = await DS.submit(op);
  await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
  storage.failWhen = null;
  assert.ok(failed, '전제: 실패 주입');
  assert.notEqual(first.status, 'applied', '저장 실패인데 성공 응답');
  assert.deepEqual(itemOf(storage, 'pen'), current, '저장 실패인데 목록이 바뀜');
  assert.equal(openConflictIds(storage).length, 1);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
  assert.equal(itemOf(storage, 'pen').totalPrice, 4000);
  assert.deepEqual(openConflictIds(storage), []);
});

test('SRA-REFRESH-FAIL: stale 갱신 기록 쓰기가 실패해도 성공 응답·적용 없음, 재처리 뒤 갱신·선택 정상', async () => {
  const { storage, DS, baseItem, baseRev } = await setup();
  const unprovable = stalePatch('pen', baseItem, baseRev, { totalPrice: 4000 });
  delete unprovable.changes[0].baseItem.extracted; // 계획 B: both-modified 전제(장바구니 상대 증명 근거 없음)
  const record = await conflictOf(storage, DS, unprovable);
  await submit(storage, DS, importOp(cart(CART({ price: '3,900' }), ['pen3']), { k: 3, tag: 'third', baseSeq: storage.data.draft.seq }));
  const op = { ...resolveOp(record, { pen: 'incoming' }), requestId: `r1-${Date.now().toString(36)}-srarf`, createdAt: new Date().toISOString() };
  let failed = false;
  storage.failWhen = value => { if (Object.keys(value).some(key => key.startsWith('draftConflict:'))) { failed = true; return true; } return false; };
  const first = await DS.submit(op);
  await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked' || storage.keys('draftOp:').length === 0, 8000);
  storage.failWhen = null;
  assert.ok(failed, '전제: 갱신 쓰기 실패 주입');
  assert.notEqual(first.status, 'applied');
  assert.equal(itemOf(storage, 'pen').totalPrice, 3900, '갱신 실패인데 값이 바뀜');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(itemOf(storage, 'pen').totalPrice, 3900, 'stale 요청이 적용됨');
  const refreshed = recordOf(storage, record.id);
  assert.deepEqual(refreshed.items[0].incoming.extracted, itemOf(storage, 'pen').extracted, '재처리 뒤 기준선 미정렬');
  assert.equal((await submit(storage, DS, resolveOp(refreshed, { pen: 'incoming' }))).status, 'applied');
  assert.equal(itemOf(storage, 'pen').totalPrice, 4000);
});

test('SRA-DUPLICATE: 같은 해결 요청 재전송·stale 요청 재전송은 값을 바꾸지 않는다', async () => {
  const { storage, DS, record, refreshed } = await staleSetup();
  const op = { ...resolveOp(refreshed, { pen: 'incoming' }), requestId: `r1-${Date.now().toString(36)}-sradup`, createdAt: new Date().toISOString() };
  assert.equal((await submit(storage, DS, op)).status, 'applied');
  const snap = clone(storage.data.draft.items);
  const again = await submit(storage, DS, op);
  assert.ok(['applied', 'duplicate'].includes(again.status), `재전송 결과 ${again.status}`);
  assert.deepEqual(storage.data.draft.items, snap, '재전송이 값을 바꿈');
  const staleAgain = await submit(storage, DS, resolveOp(record, { pen: 'current' }));
  assert.notEqual(staleAgain.status, 'applied', '해결된 충돌에 옛 요청이 적용됨');
  assert.deepEqual(storage.data.draft.items, snap, '옛 요청이 값을 바꿈');
  assert.equal(itemOf(storage, 'pen').totalPrice, 4000);
});
