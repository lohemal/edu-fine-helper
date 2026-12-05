// M-SHIP-REPEAT(Codex v1.2.0 FAIL, 사용자 승인 2026-12-05): 사용자 확정 배송비와 장바구니 관측 금액이 다를 때 inheritShipping 이 매번 S2(base:null)를 만들고
//  해결해도 배송비 행 기준선(extracted)을 남기지 않아 같은 장바구니에서 S2 가 다시 열리던 문제. 승인 수정(기존 extracted 만, 새 키 없음):
//  관측이 확정(미확인 아님)일 때 — 같은 그룹(판매자·정렬 members 같음)이고 기준선이 있으면 b = extracted.totalPrice. 관측 = 사용자 값 → S2 없음·기준선 = 관측,
//  관측 = 기준선 → S2 없음(사용자 값·기준선 유지), 그 밖 → S2(base = b 또는 null). 미확인 관측은 기준선 무변경. 해결 시 배송비 행도 기준선 ← observed(편집기 S2 제외).
//  stale 기준선 재정렬은 양쪽 배송비 행·같은 그룹·관측 근거가 있을 때만. 합성 11번가 DOM 만.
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

test('SHIPREP-SAME: 3,000(사용자) vs 2,500(장바구니)에서 [현재 목록 값]을 고르면 기준선 = 관측 2,500, 같은 장바구니를 세 번 다시 가져와도 S2 재발 없음, Excel 3,000', async () => {
  const { storage, DS, id } = await confirmedThenCurrent();
  const after = itemOf(storage, id);
  assert.deepEqual([after.totalPrice, after.shipping.status, after.shipping.confirmedByUser], [3000, 'paid', true], '사용자 확정 값');
  assert.equal(after.extracted?.totalPrice, 2500, '관측 금액(기준선)이 기록되지 않음');
  for (let i = 0; i < 3; i++) {
    await importCart(storage, DS, shipCart(), `again${i}`);
    assert.deepEqual(openConflictIds(storage), [], `${i + 1}번째 같은 장바구니에서 S2 재발`);
    assert.deepEqual(openS1(storage), [], `${i + 1}번째 S1`);
    assert.deepEqual([itemOf(storage, id).totalPrice, itemOf(storage, id).extracted?.totalPrice], [3000, 2500], `${i + 1}번째 값·기준선`);
  }
  assert.equal(shipsOf(storage).length, 1, '배송비 행 중복');
  const files = await excelRows(storage);
  assert.equal(files.length, 1, 'Excel 생성 안 됨');
  assert.deepEqual(files[0].rows.filter(row => row[0] === '배송비').map(row => row[4]), [3000]);
});

test('SHIPREP-CHANGE: 장바구니 금액이 2,800 으로 바뀌면 3자 비교로 S2(base 2,500) — 자동 덮어쓰기 없음', async () => {
  const { storage, DS, id } = await confirmedThenCurrent();
  await importCart(storage, DS, shipCart('2,800원'), 'changed');
  const records = conflictRecords(storage);
  assert.equal(records.length, 1, 'S2 없음');
  assert.deepEqual(records[0].items[0].fields.totalPrice, { base: 2500, current: 3000, incoming: 2800 });
  assert.equal(itemOf(storage, id).totalPrice, 3000);
  assert.equal(itemOf(storage, id).extracted?.totalPrice, 2500, '고르기 전에 기준선이 바뀜');
  assert.equal((await resolveS2(storage, DS, records[0], { [id]: { totalPrice: 'incoming' } })).status, 'applied');
  assert.deepEqual([itemOf(storage, id).totalPrice, itemOf(storage, id).extracted?.totalPrice], [2800, 2800]);
  await importCart(storage, DS, shipCart('2,800원'), 'changed-again');
  assert.deepEqual(openConflictIds(storage), [], '해결한 S2 재발');
});

test('SHIPREP-FREE: 무료 ↔ 유료 — 사용자 무료배송 확인(0) vs 장바구니 유료 2,500 은 S2(상태·금액 한 묶음), [현재 목록 값] 뒤 같은 장바구니 재발 없음, 장바구니가 2,800 으로 바뀌면 기준(유료 2,500) 있는 S2', async () => {
  // 11번가 추출기는 무료배송 판매자의 배송비 행을 만들지 않으므로(content/extractors/elevenst.js shippingItems) 무료 쪽은 사용자 확인 값으로 만든다
  const storage = createStorage(seedOf([]));
  const DS = await client(storage);
  await importCart(storage, DS, shipCart(), 'first');
  const [ship0] = shipsOf(storage);
  await edit(storage, DS, ship0.id, { totalPrice: 0, shipping: { ...ship0.shipping, status: 'free', confirmedByUser: true } });
  await importCart(storage, DS, shipCart(), 'paid');
  let [record] = conflictRecords(storage);
  assert.ok(record, '무료 확인 vs 유료 관측인데 S2 없음');
  assert.deepEqual(record.items[0].fields, { totalPrice: { base: null, current: 0, incoming: 2500 }, shipping: { base: null, current: 'free', incoming: 'paid' } });
  assert.equal((await resolveS2(storage, DS, record, { [ship0.id]: { totalPrice: 'current' } })).status, 'applied');
  assert.deepEqual([itemOf(storage, ship0.id).totalPrice, itemOf(storage, ship0.id).shipping.status, itemOf(storage, ship0.id).extracted?.totalPrice], [0, 'free', 2500]);
  await importCart(storage, DS, shipCart(), 'paid-again');
  assert.deepEqual(openConflictIds(storage), [], '같은 장바구니에서 재발');
  await importCart(storage, DS, shipCart('2,800원'), 'paid-changed');
  [record] = conflictRecords(storage);
  assert.ok(record, '장바구니 변경인데 S2 없음');
  assert.deepEqual(record.items[0].fields, { totalPrice: { base: 2500, current: 0, incoming: 2800 }, shipping: { base: 'paid', current: 'free', incoming: 'paid' } });
  assert.deepEqual([itemOf(storage, ship0.id).totalPrice, itemOf(storage, ship0.id).shipping.status], [0, 'free'], '고르기 전에 덮어씀');
});

test('SHIPREP-UNKNOWN: 미확인(금액 판독 불가) 관측은 기준선·사용자 값을 바꾸지 않고 S2 도 만들지 않음', async () => {
  const { storage, DS, id } = await confirmedThenCurrent();
  const before = itemOf(storage, id);
  await importCart(storage, DS, shipCart('조건부'), 'unknown');
  assert.deepEqual(openConflictIds(storage), []);
  assert.deepEqual([itemOf(storage, id).totalPrice, itemOf(storage, id).extracted], [3000, before.extracted], '미확인 관측이 기준선을 바꿈');
});

test('SHIPREP-MEMBERS: 배송 그룹 구성이 바뀌면 기존 shipping-group S1(승계·S2 없음, 기준선 무변경)', async () => {
  const { storage, DS, id } = await confirmedThenCurrent();
  const before = itemOf(storage, id);
  await importCart(storage, DS, shipCart('2,500원', true), 'members');
  assert.ok(s1Groups(storage).some(g => g.reason === 'shipping-group' && g.candidates.some(c => c.itemId === id)), '구성 변경인데 S1 아님');
  assert.deepEqual(openConflictIds(storage), []);
  assert.deepEqual(itemOf(storage, id), before, '구성 변경에서 배송비 행이 바뀜');
});

test('SHIPREP-PAIR: v1.1.2 배송비 행을 S1 짝 지정한 첫 가져오기 — 금액 같으면 S2 없이 기준선 = 관측, 다르면 S2(base:null) 뒤 [현재 목록 값] → 다른 관측의 같은 장바구니에서 재발 없음', async () => {
  for (const [legacy, fee] of [[3000, '3,000원'], [3000, '2,500원']]) {
    const { storage, DS } = await firstImport(seedOf([PEN(), ship(0, legacy)]), shipCart(fee));
    const [s1] = openS1(storage);
    assert.equal((await resolve(storage, DS, s1.id, { [shipIncomingIndexes(s1.detail)[0]]: ship(0).id }, {})).status, 'applied');
    const observedFee = Number(fee.replace(/[^0-9]/g, ''));
    if (observedFee === legacy) {
      assert.deepEqual(conflictRecords(storage), [], '같은 금액인데 S2');
      assert.equal(itemOf(storage, ship(0).id).extracted?.totalPrice, observedFee, '같은 금액 승계에서 기준선 미기록');
    } else {
      const [record] = conflictRecords(storage);
      assert.deepEqual(record.items[0].fields.totalPrice, { base: null, current: legacy, incoming: observedFee });
      assert.equal((await resolveS2(storage, DS, record, { [ship(0).id]: { totalPrice: 'current' } })).status, 'applied');
      assert.equal(itemOf(storage, ship(0).id).extracted?.totalPrice, observedFee);
    }
    await importCart(storage, DS, shipCart(fee), `pair-again-${observedFee}`);
    assert.deepEqual(openConflictIds(storage), [], `${fee}: 같은 장바구니에서 S2 재발`);
    assert.deepEqual(openS1(storage), [], `${fee}: S1 재발`);
    assert.equal(itemOf(storage, ship(0).id).totalPrice, legacy, `${fee}: 사용자 금액`);
  }
});

test('SHIPREP-READBACK: [현재 목록 값] 해결의 readback 이 되돌려지면 성공 응답 없음·기준선·값 무변경 → 다음 회차 재처리로 값 3,000·기준선 2,500 일관, 재전송 불변', async () => {
  const storage = createStorage(seedOf([]));
  const DS = await client(storage);
  await importCart(storage, DS, shipCart(), 'first');
  const [ship0] = shipsOf(storage);
  await edit(storage, DS, ship0.id, { totalPrice: 3000, shipping: { ...ship0.shipping, status: 'paid', confirmedByUser: true } });
  await importCart(storage, DS, shipCart(), 'second');
  const [record] = conflictRecords(storage);
  const before = itemOf(storage, ship0.id);
  const op = { type: 'resolve', source: 'editor', conflictId: record.id, choices: { [ship0.id]: { totalPrice: 'current' } }, seenGen: record.gen, requestId: `r1-${Date.now().toString(36)}-shiprb`, createdAt: new Date().toISOString() };
  const prior = clone(storage.data.draft);
  let reverted = false;
  storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.done?.[op.requestId]) { reverted = true; storage.data.draft = clone(prior); } };
  storage.data[`draftOp:${op.requestId}`] = op;
  const result = (await storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op.requestId })).result;
  storage.afterSet = null;
  assert.ok(reverted, '전제: 되돌림 주입');
  assert.notEqual(result.status, 'applied', '되돌려졌는데 성공 응답');
  assert.deepEqual(itemOf(storage, ship0.id), before, '되돌려졌는데 값·기준선이 바뀜');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
  assert.deepEqual([itemOf(storage, ship0.id).totalPrice, itemOf(storage, ship0.id).extracted?.totalPrice], [3000, 2500]);
  const snap = clone(storage.data.draft.items);
  const again = await submit(storage, DS, op);
  assert.ok(['applied', 'duplicate'].includes(again.status));
  assert.deepEqual(storage.data.draft.items, snap, '재전송이 값을 바꿈');
});

test('SHIPREP-REALIGN: 배송비 행 품목 단위 충돌(편집기끼리)이 열린 뒤 가져오기가 기준선을 바꿔도(장바구니 = 현재 값 → 기준선 전진), 같은 그룹·관측 근거가 있으면 stale 갱신에서 편집기 쪽 기준선을 맞춰 [저장하려던 값] 적용', async () => {
  const { storage, DS, id } = await confirmedThenCurrent();
  const base = itemOf(storage, id);
  const baseRev = storage.data.draft.revs[id];
  await edit(storage, DS, id, { totalPrice: 3100 });
  const { provenance, ...stale } = clone(base);
  await submit(storage, DS, { type: 'patch', source: 'editor', changes: [{ id, baseRev, item: { ...stale, totalPrice: 3200 } }] });
  const [record] = conflictRecords(storage);
  assert.equal(record?.items[0]?.kind, 'both-modified', '전제: 편집기끼리 품목 단위 충돌');
  await importCart(storage, DS, shipCart('3,100원'), 'realign');
  assert.equal(itemOf(storage, id).extracted?.totalPrice, 3100, '전제: 장바구니 = 현재 값이면 기준선 전진');
  assert.deepEqual(openConflictIds(storage), [record.id], '전제: 새 S2 없음');
  const first = await submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices: { [id]: 'incoming' }, seenGen: record.gen });
  assert.equal(first.status, 'stale', '전제: 기준선 변경 뒤 stale');
  const refreshed = clone(storage.data[`draftConflict:${record.id}`]);
  assert.deepEqual(refreshed.items[0].incoming.extracted, itemOf(storage, id).extracted, '같은 그룹·관측 근거인데 기준선 미정렬');
  assert.deepEqual(refreshed.items[0].incoming.shipping.group, itemOf(storage, id).shipping.group);
  const r = await submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices: { [id]: 'incoming' }, seenGen: refreshed.gen });
  assert.equal(r.status, 'applied', `기준선 정렬 뒤 [저장하려던 값]이 막힘 ${JSON.stringify(r).slice(0, 200)}`);
  assert.deepEqual([itemOf(storage, id).totalPrice, itemOf(storage, id).extracted?.totalPrice], [3200, 3100]);
});
