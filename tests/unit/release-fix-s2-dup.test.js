// S2-SI2(S2-OPEN-DUP-1 수정, 사용자 승인 2026-12-05): S2 가 열린 채 같은 장바구니를 다시 가져올 때마다 같은 품목·필드의 열린 S2 가 늘던 문제(상품·배송비).
//  승인 동작: 가져오기 S2 는 품목 단위 — 품목마다 열린 가져오기 S2 항목은 하나(기존 기록을 그 자리에서 갱신, I2 제한 예외). 열린 S2 는 필드를 잠근다(자동 적용·기준선 전진 없음).
//  최신이 아닌 해결 요청은 stale(효과 없음). D1 사용자 값으로 돌아와도 자동 종료 없음, D2 배송비 미확인 관측은 S2·기준선·관측 무변경, D3 새 결과 필드 없음. 합성 11번가 DOM 만.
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
// 시험 전제 보정(2026-12-05 사용자 승인 A군): 실제 11번가처럼 판매자 영역마다 행 밖 판매자 합계(.total_price) 1개 — 기대값·안전 단언 무변경
const eSeller = (items, seller = 's1', fee = '2,500원') => `<div class="seller_box"><ul>${items.join('')}</ul>${fee === null ? '' : `<div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">${fee}</span></div>`}<div class="seller_sum"><span class="total_price"><i class="number">99,999</i>원</span></div></div>`;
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
const hasObservation = item => Boolean(item?.provenance && typeof item.provenance.requestId === 'string' && Number.isInteger(item.provenance.appliedSeq));
const OBS = ['requestId', 'appliedSeq', 'extractedAt', 'clock', 'receivedAt', 'oh', 'ohv'];
const observationOf = prov => Object.fromEntries(OBS.filter(f => prov?.[f] !== undefined).map(f => [f, prov[f]]));
const userView = item => item && { id: item.id, option: item.option, name: item.name, quantity: item.quantity, totalPrice: item.totalPrice, source: item.source };
async function tokenOf(storage, reviewId) {
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  const key = `draftIdentityReview:${reviewId}:${gen}`;
  const u = storage.ensureWorker().context.HelperUtils;
  return { gen, key, recordDigest: u.srv1.digest(u.a2.realmCopy(storage.data[key]).value).digest };
}
async function resolve(storage, DS, reviewId, pairs, leftovers, extra = {}) {
  const token = await tokenOf(storage, reviewId);
  return submit(storage, DS, { type: 'identity-resolve', source: 'editor', reviewId, gen: token.gen, recordDigest: token.recordDigest, pairs, leftovers, ...extra });
}
const incomingIndex = (detail, name) => detail.groups.flatMap(group => group.incoming).findIndex(item => item.name === name);

const conflictRecords = storage => storage.keys('draftConflict:').map(key => storage.data[key]);
const tokenOf2 = tokenOf;
async function editorOf(storage) { const { openEditor } = require('./helpers/editor-page'); return openEditor(storage); }
const U2 = storage => storage.ensureWorker().context.HelperUtils;
async function excelRows(storage) {
  const editor = await editorOf(storage);
  editor.click(editor.$('exportBtn'));
  await new Promise(r => setTimeout(r, 300));
  const files = editor.calls.files.slice();
  editor.close();
  return files;
}

// ---- 합성 v1.1.2 저장 형태(실제 v1.1.2 코드가 만든 저장소 U-v112-storage.json 의 구조만 — 9필드 고정, 배송비 행 id `11st-shipping-<시각>-<순번>`·
//  name '배송비'·option ''·quantity 1·url = 장바구니 페이지 주소, shipping·origin·provenance 없음). 실제 값 없음, tests/fixtures 무변경. ----
const T = 1796428879907;
const prod = (n, product, name, price, extra = {}) => ({ id: `11st-${T}-${n}`, name, option: 'EA', quantity: 1, selected: true, source: MALL, totalPrice: price, unitPrice: price, url: `https://www.11st.co.kr/products/${product}`, ...extra });
const ship = (n, price = 3000, extra = {}) => ({ id: `11st-shipping-${T}-${n}`, name: '배송비', option: '', quantity: 1, selected: true, source: MALL, totalPrice: price, unitPrice: price, url: 'https://cart.11st.co.kr/cart/synthetic-cart', ...extra });
const gmShip = () => ({ id: `gm-shipping-${T}-0`, name: '배송비', option: '', quantity: 1, selected: true, source: 'G마켓', totalPrice: 2500, unitPrice: 2500, url: 'https://cart.gmarket.co.kr/ko/cart' });
const manual = () => ({ id: '00000000-0000-4000-8000-0000000000aa', name: '[합성] 직접 추가 품목', option: 'EA', quantity: 1, selected: true, source: '직접 추가', totalPrice: 5000, unitPrice: 5000, url: '' });
const seedOf = items => ({ draft: { items, updatedAt: '2026-12-05T00:01:25.881Z' } });
const PEN = () => prod(0, 9101, '[합성] 연필', 1100);
const NOTE = () => prod(1, 9201, '[합성] 공책', 2100);
const cartOf = (sellers) => eCart(...sellers.map(([items, seller, fee]) => eSeller(items, seller, fee)));
const penItem = (price = '1,100') => eItem({ seq: 1, product: 9101, name: '[합성] 연필', price, seller: 's1' });
const noteItem = () => eItem({ seq: 2, product: 9201, name: '[합성] 공책', price: '2,100', seller: 's2' });
const shipRows = storage => (storage.data.draft.items || []).filter(item => item.source === MALL && item.name === '배송비');
const s1Groups = storage => openS1(storage).flatMap(entry => (entry.detail.groups || [entry.detail]).map(group => ({ reviewId: entry.id, ...group })));
async function firstImport(seed, html, { k = 0, tag = 'first', oh = 'oh-A' } = {}) {
  const storage = createStorage(seed);
  const DS = await client(storage);
  const op = importOp(cart(html), { k, tag, baseSeq: 0, oh });
  const result = await submit(storage, DS, op);
  return { storage, DS, op, result };
}
const shipIncomingIndexes = detail => detail.groups.flatMap(group => group.incoming).map((item, index) => [item, index]).filter(([item]) => item.name === '배송비').map(([, index]) => index);

async function edit(storage, DS, id, fields) {
  const { provenance, ...item } = itemOf(storage, id);
  const result = await submit(storage, DS, { type: 'patch', source: 'editor', changes: [{ id, baseRev: storage.data.draft.revs[id], item: { ...item, ...fields } }] });
  assert.equal(result.status, 'applied', `전제: 편집 저장 ${JSON.stringify(result)}`);
}
const shipsOf = storage => (storage.data.draft.items || []).filter(item => item.source === MALL && item.shipping);
const openConflictIds = storage => Object.keys(storage.data.draft?.openConflicts || {});
const shipCart = (fee = '2,500원', extra = false) => cartOf([[[penItem(), ...(extra ? [eItem({ seq: 4, product: 9401, name: '[합성] 지우개', price: '900', seller: 's1' })] : [])], 's1', fee]]);
let kSeq = 10;
async function importCart(storage, DS, html, tag, oh = `oh-${tag}`) {
  const op = importOp(cart(html), { k: kSeq++, tag, baseSeq: storage.data.draft.seq, oh });
  const result = await submit(storage, DS, op);
  assert.equal(result.status, 'applied', `전제: ${tag} ${JSON.stringify(result).slice(0, 200)}`);
  return op;
}
const resolveS2 = (storage, DS, record, choices) => submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices, seenGen: record.gen });
// 사용자 확정 배송비 3,000(장바구니 2,500) → 같은 장바구니 가져오기 → S2(base:null) → [현재 목록 값]
async function confirmedThenCurrent() {
  const storage = createStorage(seedOf([]));
  const DS = await client(storage);
  await importCart(storage, DS, shipCart(), 'first');
  const [ship0] = shipsOf(storage);
  await edit(storage, DS, ship0.id, { totalPrice: 3000, shipping: { ...ship0.shipping, status: 'paid', confirmedByUser: true } });
  await importCart(storage, DS, shipCart(), 'second');
  const [record] = conflictRecords(storage);
  assert.ok(record, '전제: S2');
  assert.deepEqual(record.items[0].fields.totalPrice, { base: null, current: 3000, incoming: 2500 }, '전제: 기준 없는 첫 S2(결정 A)');
  const r = await resolveS2(storage, DS, record, { [ship0.id]: { totalPrice: 'current' } });
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 200));
  return { storage, DS, id: ship0.id, record };
}

// ---- S2-SI2 시험 보조 ----
const openS2 = (storage, itemId) => Object.keys(storage.data.draft?.openConflicts || {}).map(id => storage.data[`draftConflict:${id}`])
  .filter(record => record && record.items.some(entry => entry.kind === 'import-update' && (!itemId || entry.itemId === itemId)));
const entryOf = (record, itemId) => record.items.find(entry => entry.itemId === itemId);
const prodCart = (price = '1,000', { name = '[합성] 연필', qty = 1, fee = '2,500원' } = {}) => cartOf([[[eItem({ seq: 1, product: 9101, name, price, qty, seller: 's1' })], 's1', fee]]);
const PID = 'pen';
async function productS2({ userFields = { totalPrice: 1200 }, cartFirst = {}, cartConflict = { price: '1,300' } } = {}) {
  const storage = createStorage(seedOf([]));
  const DS = await client(storage);
  const op = importOp(cart(prodCart(cartFirst.price || '1,000', cartFirst)), { k: kSeq++, tag: 'p1', baseSeq: 0, oh: 'oh-p1' });
  op.items.filter(item => item.name !== '배송비').forEach(item => { item.id = PID; });
  assert.equal((await submit(storage, DS, op)).status, 'applied');
  await edit(storage, DS, PID, userFields);
  await importCart(storage, DS, prodCart(cartConflict.price, cartConflict), 'p2');
  const records = openS2(storage, PID);
  assert.equal(records.length, 1, `전제: S2 1건 ${JSON.stringify(conflictRecords(storage)).slice(0, 300)}`);
  return { storage, DS, record: records[0] };
}
async function shipS2() {
  const storage = createStorage(seedOf([]));
  const DS = await client(storage);
  await importCart(storage, DS, shipCart(), 's-first');
  const [ship0] = shipsOf(storage);
  await edit(storage, DS, ship0.id, { totalPrice: 3000, shipping: { ...ship0.shipping, status: 'paid', confirmedByUser: true } });
  await importCart(storage, DS, shipCart(), 's-second');
  const records = openS2(storage, ship0.id);
  assert.equal(records.length, 1, '전제: 배송비 S2 1건');
  return { storage, DS, id: ship0.id, record: records[0] };
}
const recordNow = (storage, record) => clone(storage.data[`draftConflict:${record.id}`]);

test('S2DUP-PROD-REPEAT: 상품 S2 가 열린 채 같은 장바구니를 3번 다시 가져와도 열린 S2 는 1건·같은 conflictId, gen0 유지', async () => {
  const { storage, DS, record } = await productS2();
  for (let i = 0; i < 3; i++) {
    await importCart(storage, DS, prodCart('1,300'), `p-again${i}`);
    const records = openS2(storage, PID);
    assert.equal(records.length, 1, `${i + 1}번째: 열린 S2 ${records.length}건`);
    assert.equal(records[0].id, record.id, '다른 기록으로 바뀜');
    assert.equal(records[0].gen0, record.gen0, 'gen0 바뀜');
    assert.deepEqual(entryOf(records[0], PID).fields.totalPrice, { base: 1000, current: 1200, incoming: 1300 });
  }
  assert.equal(itemOf(storage, PID).totalPrice, 1200);
});

test('S2DUP-SHIP-REPEAT: 배송비 S2 도 같은 장바구니 반복 가져오기에서 1건·같은 conflictId', async () => {
  const { storage, DS, id, record } = await shipS2();
  for (let i = 0; i < 3; i++) {
    await importCart(storage, DS, shipCart(), `s-again${i}`);
    const records = openS2(storage, id);
    assert.equal(records.length, 1, `${i + 1}번째: 열린 S2 ${records.length}건`);
    assert.equal(records[0].id, record.id);
    assert.equal(records[0].gen0, record.gen0);
  }
  assert.equal(itemOf(storage, id).totalPrice, 3000);
});

test('S2DUP-MIXED: 상품·배송비 항목이 함께 든 기록은 그 자리에서 갱신 — 새 기록 없음', async () => {
  const storage = createStorage(seedOf([]));
  const DS = await client(storage);
  const op = importOp(cart(prodCart('1,000')), { k: kSeq++, tag: 'm1', baseSeq: 0, oh: 'oh-m1' });
  op.items.filter(item => item.name !== '배송비').forEach(item => { item.id = PID; });
  await submit(storage, DS, op);
  const [ship0] = shipsOf(storage);
  await edit(storage, DS, PID, { totalPrice: 1200 });
  await edit(storage, DS, ship0.id, { totalPrice: 3000, shipping: { ...ship0.shipping, status: 'paid', confirmedByUser: true } });
  await importCart(storage, DS, prodCart('1,300'), 'm2');
  const [record] = openS2(storage);
  assert.deepEqual(record.items.map(e => e.itemId).sort(), [PID, ship0.id].sort(), '전제: 한 기록에 두 항목');
  await importCart(storage, DS, prodCart('1,300'), 'm3');
  assert.deepEqual(Object.keys(storage.data.draft.openConflicts), [record.id], '새 기록이 생김');
  assert.deepEqual(recordNow(storage, record).items.map(e => e.itemId).sort(), [PID, ship0.id].sort());
});

test('S2DUP-CHANGED-OBS: 관측 1,300 → 1,400 이면 incoming·observed 가 최신, gen 바뀜·gen0 유지, 해결 뒤 기준선 1,400', async () => {
  for (const choice of ['incoming', 'current']) {
    const { storage, DS, record } = await productS2();
    await importCart(storage, DS, prodCart('1,400'), `obs-${choice}`);
    const now = recordNow(storage, record);
    const entry = entryOf(now, PID);
    assert.deepEqual([entry.fields.totalPrice.incoming, entry.observed.totalPrice], [1400, 1400], '최신 관측 아님');
    assert.notEqual(now.gen, record.gen, '관측이 바뀌었는데 gen 그대로');
    assert.equal(now.gen0, record.gen0);
    const r = await resolveS2(storage, DS, now, { [PID]: { totalPrice: choice } });
    assert.equal(r.status, 'applied', `${choice}: ${JSON.stringify(r).slice(0, 200)}`);
    assert.deepEqual([itemOf(storage, PID).totalPrice, itemOf(storage, PID).extracted.totalPrice], [choice === 'incoming' ? 1400 : 1200, 1400]);
    assert.deepEqual(openS2(storage, PID), []);
  }
});

test('S2DUP-OLD-GEN: 갱신 전 seenGen 으로 보낸 해결은 stale — 효과 없음, 기록을 다시 열거나 새로 만들지 않음', async () => {
  const { storage, DS, record } = await productS2();
  await importCart(storage, DS, prodCart('1,400'), 'oldgen');
  const before = clone(storage.data.draft.items);
  const now = recordNow(storage, record);
  const r = await resolveS2(storage, DS, record, { [PID]: { totalPrice: 'incoming' } });
  assert.equal(r.status, 'stale', JSON.stringify(r).slice(0, 200));
  assert.deepEqual(storage.data.draft.items, before, '효과가 있음');
  assert.deepEqual(recordNow(storage, record), now, '기록이 바뀜');
  assert.equal(openS2(storage, PID).length, 1);
});

test('S2DUP-VANISH: 장바구니가 사용자 값으로 돌아와도 S2 는 열린 채(D1) — 자동 변경 없음, Excel 차단', async () => {
  const { storage, DS, record } = await productS2();
  await importCart(storage, DS, prodCart('1,200'), 'vanish');
  const records = openS2(storage, PID);
  assert.equal(records.length, 1, 'S2 가 닫히거나 늘어남');
  assert.equal(records[0].id, record.id);
  assert.deepEqual(entryOf(records[0], PID).fields.totalPrice, { base: 1000, current: 1200, incoming: 1200 });
  assert.deepEqual([itemOf(storage, PID).totalPrice, itemOf(storage, PID).extracted.totalPrice], [1200, 1000], '자동 변경');
  assert.equal((await excelRows(storage)).length, 0, 'S2 가 열린 채 Excel');
});

test('S2DUP-SHIP-UNKNOWN: 배송비 미확인 관측은 열린 S2 를 그대로 두고 기준선·관측을 바꾸지 않음(D2)', async () => {
  const { storage, DS, id, record } = await shipS2();
  const before = recordNow(storage, record);
  const item = itemOf(storage, id);
  await importCart(storage, DS, shipCart('조건부'), 's-unknown');
  assert.deepEqual(openS2(storage, id).map(r => r.id), [record.id]);
  assert.deepEqual(recordNow(storage, record), before, 'S2 기록이 바뀜');
  assert.deepEqual([itemOf(storage, id).totalPrice, itemOf(storage, id).extracted], [item.totalPrice, item.extracted]);
});

test('S2DUP-FIELDSET-UNION: 잠근 필드(총금액) ∪ 새 충돌 필드(품명·수량) — 한 항목, 다른 단위 자동 적용 없음', async () => {
  const { storage, DS, record } = await productS2({ userFields: { totalPrice: 1200, name: '[합성] 연필(사용자)', quantity: 2 } });
  assert.deepEqual(Object.keys(entryOf(record, PID).fields).sort(), ['totalPrice'], '전제: 총금액만');
  await importCart(storage, DS, prodCart('1,300', { name: '[합성] 연필 신형', qty: 3 }), 'union');
  const records = openS2(storage, PID);
  assert.equal(records.length, 1);
  const fields = entryOf(records[0], PID).fields;
  assert.deepEqual(Object.keys(fields).sort(), ['name', 'quantity', 'totalPrice']);
  assert.deepEqual(fields.quantity, { base: 1, current: 2, incoming: 3 });
  const item = itemOf(storage, PID);
  assert.deepEqual([item.name, item.quantity, item.totalPrice], ['[합성] 연필(사용자)', 2, 1200]);
});

test('S2DUP-NO-AUTO: 잠근 필드는 장바구니가 기준값으로 돌아와도 자동 적용·기준선 전진 없음, 항목은 최신 관측', async () => {
  const { storage, DS, record } = await productS2();
  await importCart(storage, DS, prodCart('1,000'), 'back-to-base');
  const records = openS2(storage, PID);
  assert.equal(records.length, 1);
  assert.deepEqual(entryOf(records[0], PID).fields.totalPrice, { base: 1000, current: 1200, incoming: 1000 });
  assert.deepEqual([itemOf(storage, PID).totalPrice, itemOf(storage, PID).extracted.totalPrice], [1200, 1000]);
  assert.equal(records[0].id, record.id);
});

test('S2DUP-PATCH-ORIGIN: 편집기 저장 S2(opType patch)는 가져오기가 갱신하지 않음', async () => {
  const storage = createStorage(seedOf([]));
  const DS = await client(storage);
  const op = importOp(cart(prodCart('3,500')), { k: kSeq++, tag: 'pt1', baseSeq: 0, oh: 'oh-pt1' });
  op.items.filter(item => item.name !== '배송비').forEach(item => { item.id = PID; });
  await submit(storage, DS, op);
  const { provenance, ...baseItem } = itemOf(storage, PID);
  const baseRev = storage.data.draft.revs[PID];
  await importCart(storage, DS, prodCart('3,800'), 'pt2');
  await submit(storage, DS, { type: 'patch', source: 'editor', changes: [{ id: PID, baseRev, baseItem: clone(baseItem), item: { ...baseItem, totalPrice: 4000 } }] });
  const [patchRecord] = conflictRecords(storage).filter(r => r.opType === 'patch');
  assert.ok(patchRecord, '전제: 편집기 S2');
  const snapshot = clone(patchRecord);
  await importCart(storage, DS, prodCart('3,900'), 'pt3');
  assert.deepEqual(storage.data[`draftConflict:${patchRecord.id}`], snapshot, '편집기 S2 가 가져오기로 바뀜');
});

test('S2DUP-IDENTITY: S1 짝 지정 경로도 같은 품목의 열린 S2 를 갱신(새 기록 없음) / v1.1.2 배송비 짝 뒤 다시 가져오기 — S2 1건·base null', async () => {
  {
    const { storage, DS, id, record } = await shipS2();
    await importCart(storage, DS, shipCart('2,800원', true), 'members');
    const [s1] = openS1(storage);
    assert.ok(s1, '전제: 구성 변경 S1');
    const flat = s1.detail.groups.flatMap(group => group.incoming);
    const shipIndex = flat.findIndex(item => item.name === '배송비');
    const candidates = s1.detail.groups.flatMap(group => group.candidates.map(c => c.itemId));
    const r = await resolve(storage, DS, s1.id, Object.fromEntries(flat.map((item, index) => [index, index === shipIndex ? id : 'new'])), Object.fromEntries(candidates.filter(c => c !== id).map(c => [c, 'keep'])));
    assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 200));
    const records = openS2(storage, id);
    assert.deepEqual(records.map(x => x.id), [record.id], '짝 지정이 새 S2 기록을 만듦');
    assert.deepEqual(entryOf(records[0], id).fields.totalPrice, { base: null, current: 3000, incoming: 2800 }, '그룹이 바뀌었으니 base null');
  }
  {
    const { storage, DS } = await firstImport(seedOf([PEN(), ship(0, 3000)]), shipCart());
    const [s1] = openS1(storage);
    assert.equal((await resolve(storage, DS, s1.id, { [shipIncomingIndexes(s1.detail)[0]]: ship(0).id }, {})).status, 'applied');
    const first = openS2(storage, ship(0).id);
    assert.equal(first.length, 1);
    await importCart(storage, DS, shipCart(), 'legacy-again');
    const records = openS2(storage, ship(0).id);
    assert.deepEqual(records.map(x => x.id), [first[0].id], '다시 가져오기가 새 S2');
    assert.equal(entryOf(records[0], ship(0).id).fields.totalPrice.base, null);
  }
});

test('S2DUP-OTHER-ITEM: 다른 품목의 새 충돌은 새 기록 — 품목이 섞이지 않음', async () => {
  const storage = createStorage(seedOf([]));
  const DS = await client(storage);
  const two = (a, b) => cartOf([[[eItem({ seq: 1, product: 9101, name: '[합성] 연필', price: a, seller: 's1' }), eItem({ seq: 2, product: 9102, name: '[합성] 공책', price: b, seller: 's1' })], 's1', '2,500원']]);
  const op = importOp(cart(two('1,000', '2,000')), { k: kSeq++, tag: 'o1', baseSeq: 0, oh: 'oh-o1' });
  const ids = ['pen', 'note'];
  op.items.filter(item => item.name !== '배송비').forEach((item, index) => { item.id = ids[index]; });
  await submit(storage, DS, op);
  await edit(storage, DS, 'pen', { totalPrice: 1200 });
  await edit(storage, DS, 'note', { totalPrice: 2200 });
  await importCart(storage, DS, two('1,300', '2,000'), 'o2');
  const [penRecord] = openS2(storage, 'pen');
  assert.deepEqual(penRecord.items.map(e => e.itemId), ['pen']);
  await importCart(storage, DS, two('1,300', '2,300'), 'o3');
  assert.deepEqual(openS2(storage, 'pen').map(r => r.id), [penRecord.id]);
  const noteRecords = openS2(storage, 'note');
  assert.equal(noteRecords.length, 1);
  assert.notEqual(noteRecords[0].id, penRecord.id, '다른 품목이 같은 기록에 섞임');
  assert.deepEqual(noteRecords[0].items.map(e => e.itemId), ['note']);
  assert.deepEqual(recordNow(storage, penRecord).items.map(e => e.itemId), ['pen']);
});

test('S2DUP-FAIL: 갱신 선기록 실패·draft 쓰기 실패·readback 되돌림 — 성공 응답 없음, 재처리 1회로 같은 gen, 재전송은 중복', async () => {
  for (const mode of ['prewrite', 'draft', 'readback']) {
    const { storage, DS, record } = await productS2();
    const before = clone(storage.data.draft.items);
    const recordBefore = recordNow(storage, record);
    const op = importOp(cart(prodCart('1,400')), { k: kSeq++, tag: `f-${mode}`, baseSeq: storage.data.draft.seq, oh: `oh-f-${mode}` });
    let injected = false;
    if (mode === 'readback') {
      const prior = clone(storage.data.draft);
      storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.done?.[op.requestId]) { injected = true; storage.data.draft = clone(prior); } };
    } else storage.failWhen = value => {
      const hit = mode === 'prewrite' ? Object.keys(value).some(key => key.startsWith('draftConflict:')) : Object.prototype.hasOwnProperty.call(value, 'draft');
      if (hit) injected = true;
      return hit;
    };
    storage.data[`draftOp:${op.requestId}`] = op;
    const result = (await storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op.requestId })).result;
    storage.afterSet = null;
    storage.failWhen = null;
    assert.ok(injected, `${mode}: 주입`);
    assert.notEqual(result?.status, 'applied', `${mode}: 성공 응답`);
    assert.deepEqual(storage.data.draft.items, before, `${mode}: 목록이 바뀜`);
    if (mode === 'prewrite') assert.deepEqual(recordNow(storage, record), recordBefore, 'prewrite: 기록이 바뀜');
    const written = recordNow(storage, record);
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(storage);
    assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', `${mode}: 재처리`);
    const after = recordNow(storage, record);
    if (mode !== 'prewrite') assert.equal(after.gen, written.gen, `${mode}: 재처리 gen 이 다름`);
    assert.equal(openS2(storage, PID).length, 1, `${mode}: S2 수`);
    assert.equal(entryOf(after, PID).fields.totalPrice.incoming, 1400);
    const snap = [clone(storage.data.draft.items), recordNow(storage, record)];
    const again = await submit(storage, DS, op);
    assert.ok(['applied', 'duplicate'].includes(again.status), `${mode}: 재전송 ${again.status}`);
    assert.deepEqual([clone(storage.data.draft.items), recordNow(storage, record)], snap, `${mode}: 재전송이 바꿈`);
  }
});

test('S2DUP-LEGACY-DUPS: 수정 전에 생긴 중복 S2 2건 — 옛 기록 해결은 stale, 다시 가져오기는 둘 다 최신 관측으로 갱신, 해결 전 Excel 차단, 해결 뒤 금액 정확', async () => {
  const { storage, DS, record } = await productS2();
  // 수정 전 동작 재현: 같은 품목·더 늦은 관측(currentRev 큼, 1,400)의 두 번째 열린 S2 기록(gen 없는 정상 기록)
  const dupId = `r1-${(Date.now() + 5000).toString(36)}-dup`;
  const entry = entryOf(record, PID);
  const dup = { id: dupId, createdAt: new Date().toISOString(), source: 'popup', requestId: dupId, opType: 'import', createdSeq: record.createdSeq + 1, metaSchema: 1,
    items: [{ ...clone(entry), fields: { totalPrice: { ...entry.fields.totalPrice, incoming: 1400 } }, observed: { ...entry.observed, totalPrice: 1400 }, currentRev: entry.currentRev + 1 }] };
  const draft = clone(storage.data.draft);
  draft.openConflicts = { ...draft.openConflicts, [dupId]: { t: Date.now() } };
  await storage.set({ [`draftConflict:${dupId}`]: dup, draft });
  assert.equal(openS2(storage, PID).length, 2, '전제: 중복 2건');
  const before = clone(storage.data.draft.items);
  const old = await resolveS2(storage, DS, record, { [PID]: { totalPrice: 'incoming' } });
  assert.equal(old.status, 'stale', `옛 기록 해결이 적용됨 ${JSON.stringify(old).slice(0, 200)}`);
  assert.deepEqual(storage.data.draft.items, before);
  assert.equal((await excelRows(storage)).length, 0, '해결 전 Excel');
  await importCart(storage, DS, prodCart('1,500'), 'dups-again');
  const records = openS2(storage, PID);
  assert.equal(records.length, 2, '중복 기록을 지우거나 합침(불확실 기록은 그대로)');
  for (const r of records) assert.equal(entryOf(r, PID).fields.totalPrice.incoming, 1500, `${r.id}: 최신 관측으로 갱신되지 않음`);
  const [first, second] = records;
  assert.equal((await resolveS2(storage, DS, first, { [PID]: { totalPrice: 'incoming' } })).status, 'applied');
  assert.deepEqual([itemOf(storage, PID).totalPrice, itemOf(storage, PID).extracted.totalPrice], [1500, 1500]);
  const stale = await resolveS2(storage, DS, recordNow(storage, second), { [PID]: { totalPrice: 'current' } });
  assert.equal(stale.status, 'stale', '기준선이 바뀐 남은 기록이 옛 기준으로 적용됨');
  const rebased = recordNow(storage, second);
  assert.deepEqual(entryOf(rebased, PID).fields.totalPrice, { base: 1500, current: 1500, incoming: 1500 }, '남은 기록이 최신 기준선 관측으로 다시 쓰이지 않음');
  assert.equal((await resolveS2(storage, DS, rebased, { [PID]: { totalPrice: 'current' } })).status, 'applied');
  assert.deepEqual(openS2(storage, PID), []);
  const files = await excelRows(storage);
  assert.equal(files.length, 1, '해결 뒤 Excel 생성 안 됨');
  assert.deepEqual(files[0].rows.filter(row => row[0] === '[합성] 연필').map(row => row[4]), [1500]);
});
