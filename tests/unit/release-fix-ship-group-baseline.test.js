// M-SHIP-BASELINE-GROUP-1(Codex, 사용자 승인 2026-12-05): inheritShipping 이 p 를 복제한 뒤 그룹 정보를 바꾸면서, 그룹이 다를 때(기준선 b 는 null)도
//  이전 그룹의 extracted 기준선을 새 그룹 행에 남겨 다음 가져오기에서 그 값을 새 그룹 기준으로 쓰던 문제. 수정: 그룹이 다르면 이전 기준선을 지우고,
//  새 그룹 기준선은 실제 관측으로만(승계 시 관측 = 사용자 값, 또는 사용자가 S2 를 해결할 때). 미확인 관측은 추정 없음(그래도 이전 기준선은 지움). 합성 11번가 DOM 만.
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

// 그룹 A(연필만) 배송비 행: 사용자 3,000·기준선 2,500 → 그룹 B(연필+지우개, 2,800) 관측은 구성 변경으로 S1 → 사용자가 명시 짝 → S2(base:null)
const groupB = (fee = '2,800원') => shipCart(fee, true);
async function pairedToGroupB() {
  const ctx = await confirmedThenCurrent();
  const { storage, DS, id } = ctx;
  assert.equal(itemOf(storage, id).extracted?.totalPrice, 2500, '전제: 그룹 A 기준선 2,500');
  await importCart(storage, DS, groupB(), 'groupB');
  const [s1] = openS1(storage);
  assert.ok(s1, '전제: 구성 변경 S1');
  const flat = s1.detail.groups.flatMap(group => group.incoming);
  const shipIndex = flat.findIndex(item => item.name === '배송비');
  const candidates = s1.detail.groups.flatMap(group => group.candidates.map(c => c.itemId));
  const pairs = Object.fromEntries(flat.map((item, index) => [index, index === shipIndex ? id : 'new']));
  const leftovers = Object.fromEntries(candidates.filter(c => c !== id).map(c => [c, 'keep']));
  return { ...ctx, s1, pairs, leftovers };
}
const s2Of = (storage, id) => conflictRecords(storage).filter(r => r.items.some(e => e.itemId === id && e.kind === 'import-update'));

test('SHIPGRP-PAIR: 다른 그룹 관측과 명시 짝 → 새 그룹 행에 이전 그룹 기준선(2,500)이 남지 않음, S2 base null, 사용자 금액·id 유지', async () => {
  const { storage, DS, id, s1, pairs, leftovers } = await pairedToGroupB();
  const r = await resolve(storage, DS, s1.id, pairs, leftovers);
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 200));
  const after = itemOf(storage, id);
  assert.deepEqual([after.id, after.totalPrice, after.shipping.confirmedByUser], [id, 3000, true]);
  assert.equal(after.shipping.group.members.length, 2, '전제: 그룹 B 로 승계');
  assert.equal(after.extracted, undefined, `이전 그룹 기준선이 새 그룹 행에 남음 ${JSON.stringify(after.extracted)}`);
  const [record] = s2Of(storage, id);
  assert.deepEqual(record.items[0].fields.totalPrice, { base: null, current: 3000, incoming: 2800 });
  assert.equal((await excelRows(storage)).length, 0, 'S2 미해결인데 Excel');
});

test('SHIPGRP-REIMPORT-UNRESOLVED: S2 를 풀기 전에 같은 그룹 B 장바구니를 다시 가져와도 S2 base 는 null(2,500 아님)', async () => {
  const { storage, DS, id, s1, pairs, leftovers } = await pairedToGroupB();
  assert.equal((await resolve(storage, DS, s1.id, pairs, leftovers)).status, 'applied');
  await importCart(storage, DS, groupB(), 'groupB-again');
  const records = s2Of(storage, id);
  assert.equal(records.length, 1, `열린 S2 ${records.length}건(S2-SI2: 품목당 하나)`);
  for (const record of records) for (const entry of record.items.filter(e => e.itemId === id)) {
    assert.equal(entry.fields.totalPrice.base, null, `잘못된 기준 ${JSON.stringify(entry.fields.totalPrice)}`);
    if (entry.fields.shipping) assert.equal(entry.fields.shipping.base, null);
  }
  assert.equal(itemOf(storage, id).extracted, undefined, '관측 없이 기준선이 생김');
  assert.equal(itemOf(storage, id).totalPrice, 3000);
});

test('SHIPGRP-RESOLVE: S2 해결 뒤 기준선 = 실제 관측 2,800, 같은 관측 다시 가져오기 S2 없음, 금액 변경(3,100)은 base 2,800 으로 재판정, Excel 금액 정확', async () => {
  const { storage, DS, id, s1, pairs, leftovers } = await pairedToGroupB();
  assert.equal((await resolve(storage, DS, s1.id, pairs, leftovers)).status, 'applied');
  const [record] = s2Of(storage, id);
  assert.equal((await resolveS2(storage, DS, record, { [id]: { totalPrice: 'current' } })).status, 'applied');
  assert.equal(itemOf(storage, id).extracted?.totalPrice, 2800, '해결 뒤 기준선이 관측값이 아님');
  const files = await excelRows(storage);
  assert.deepEqual(files[0]?.rows?.filter(row => row[0] === '배송비').map(row => row[4]), [3000], 'Excel 배송비');
  await importCart(storage, DS, groupB(), 'groupB-same');
  assert.deepEqual(openConflictIds(storage), [], '같은 관측에서 S2');
  await importCart(storage, DS, groupB('3,100원'), 'groupB-change');
  const [next] = s2Of(storage, id);
  assert.ok(next, '금액 변경인데 S2 없음');
  assert.deepEqual(next.items[0].fields.totalPrice, { base: 2800, current: 3000, incoming: 3100 });
});

test('SHIPGRP-UNKNOWN: 다른 그룹 미확인 관측과 짝 지어도 이전 그룹 기준선은 남기지 않고(추정 없음) S2 도 만들지 않음', async () => {
  const ctx = await confirmedThenCurrent();
  const { storage, DS, id } = ctx;
  await importCart(storage, DS, groupB('조건부'), 'groupB-unknown');
  const [s1] = openS1(storage);
  assert.ok(s1, '전제: 구성 변경 S1');
  const flat = s1.detail.groups.flatMap(group => group.incoming);
  const shipIndex = flat.findIndex(item => item.name === '배송비');
  const candidates = s1.detail.groups.flatMap(group => group.candidates.map(c => c.itemId));
  const r = await resolve(storage, DS, s1.id, Object.fromEntries(flat.map((item, index) => [index, index === shipIndex ? id : 'new'])), Object.fromEntries(candidates.filter(c => c !== id).map(c => [c, 'keep'])));
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 200));
  assert.equal(itemOf(storage, id).extracted, undefined, '미확인 관측인데 이전 그룹 기준선이 남음');
  assert.deepEqual([itemOf(storage, id).totalPrice, s2Of(storage, id).length], [3000, 0]);
});

test('SHIPGRP-SAME-GROUP: 같은 그룹 승계는 기존대로 기준선 유지(회귀) — 2,500 관측은 S2 없음, 기준선 2,500', async () => {
  const { storage, DS, id } = await confirmedThenCurrent();
  await importCart(storage, DS, shipCart(), 'same-group');
  assert.deepEqual(openConflictIds(storage), []);
  assert.equal(itemOf(storage, id).extracted?.totalPrice, 2500);
});

test('SHIPGRP-FAIL-DUP: 짝 지정 저장 실패·readback 되돌림은 성공 응답 없이 무변경 → 재처리 1회(이전 그룹 기준선 없음), 재전송 불변', async () => {
  for (const mode of ['draft', 'readback']) {
    const { storage, DS, id, s1, pairs, leftovers } = await pairedToGroupB();
    const before = itemOf(storage, id);
    const token = await tokenOf(storage, s1.id);
    const op = { type: 'identity-resolve', source: 'editor', requestId: `r1-${Date.now().toString(36)}-grp${mode}`, createdAt: new Date().toISOString(), reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs, leftovers };
    let injected = false;
    if (mode === 'readback') {
      const prior = clone(storage.data.draft);
      storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.identityResolved?.[s1.id]) { injected = true; storage.data.draft = clone(prior); } };
    } else storage.failWhen = value => { const hit = Object.prototype.hasOwnProperty.call(value, 'draft'); if (hit) injected = true; return hit; };
    storage.data[`draftOp:${op.requestId}`] = op;
    const result = (await storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op.requestId })).result;
    storage.afterSet = null;
    storage.failWhen = null;
    assert.ok(injected, `${mode}: 주입`);
    assert.notEqual(result?.status, 'applied', `${mode}: 성공 응답`);
    assert.deepEqual(itemOf(storage, id), before, `${mode}: 무변경`);
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(storage);
    assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', `${mode}: 재처리`);
    assert.equal(itemOf(storage, id).extracted, undefined, `${mode}: 이전 그룹 기준선`);
    const snap = clone(storage.data.draft.items);
    const again = await submit(storage, DS, op);
    assert.ok(['applied', 'duplicate'].includes(again.status));
    assert.deepEqual(storage.data.draft.items, snap, `${mode}: 재전송이 바꿈`);
  }
});
