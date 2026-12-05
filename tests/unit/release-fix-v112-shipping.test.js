// v1.2.0 Fix 1(사용자 승인 2026-12-05, Medium): v1.1.2 배송비 행(실제 v1.1.2 저장 형태 — shipping·origin·provenance 없음)을 업데이트 뒤 상품으로 다루어
//  legacy-unmatched S1 + 새 배송비 행 즉시 추가(중복)가 되던 문제. 승인 동작: 실제 v1.1.2 배송비 행 서명(utils isLegacyShippingRow)일 때만 배송비로 보고,
//  새 배송비 행은 바로 추가하지 않고 기존 shipping-group S1(incoming = 새 배송비 행, candidates = 이전 배송비 행, 묶음 키 shipping:<첫 이전 행 id>)에 보류,
//  새 배송비가 없으면 removal-unconfirmed. 명시 짝 지정으로만 승계(정규화한 행으로 inheritShipping — id·사용자 금액 유지, 금액이 다르면 S2), 유지는 kept.
//  이름만 '배송비'인 상품(상품 주소·origin)은 배송비가 아님. 같은 쇼핑몰만. 합성 데이터(실제 v1.1.2 저장소의 구조만), tests/fixtures 무변경.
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

test('V112SHIP-SIGNATURE: v1.1.2 배송비 행 판별은 실제 v1.1.2 저장 형태 전체 서명일 때만 — 상품 주소·origin·provenance·shipping·추가 키·다른 쇼핑몰 주소·id 형식이 다르면 아님', async () => {
  const storage = createStorage();
  const u = U2(storage);
  assert.equal(typeof u.isLegacyShippingRow, 'function', '판별 함수 없음');
  assert.equal(u.isLegacyShippingRow(ship(0)), true, '11번가 v1.1.2 배송비 행');
  assert.equal(u.isLegacyShippingRow(gmShip()), true, 'G마켓 v1.1.2 배송비 행');
  assert.equal(u.isLegacyShippingRow(ship(0, 2800)), true, '사용자가 금액을 고친 행');
  const not = {
    '상품 행 id + 이름 배송비 + 상품 주소': prod(5, 9301, '배송비', 3000, { option: '' }),
    '상품 행 id + 이름 배송비 + 장바구니 주소': prod(5, 9301, '배송비', 3000, { option: '', url: 'https://cart.11st.co.kr/cart/synthetic-cart' }),
    '배송비 id + 상품 주소': ship(0, 3000, { url: 'https://www.11st.co.kr/products/9301' }),
    'origin 있음': ship(0, 3000, { origin: { v: 1, mall: MALL, product: 'products:9301' } }),
    'provenance 있음': ship(0, 3000, { provenance: { requestId: 'r1-x', appliedSeq: 1 } }),
    'shipping 있음(신규 형식)': ship(0, 3000, { shipping: { status: 'paid', sellerKey: 's1', evidence: '' } }),
    'excluded 있음': ship(0, 3000, { excluded: { reason: 'unchecked', since: 1, requestId: 'r1-x' } }),
    '추가 키(sellerKey)': ship(0, 3000, { sellerKey: 's1' }),
    '이름 다름': ship(0, 3000, { name: '배송비(묶음)' }),
    '규격 있음': ship(0, 3000, { option: 'EA' }),
    '다른 쇼핑몰 주소': ship(0, 3000, { url: 'https://cart.gmarket.co.kr/ko/cart' }),
    '쇼핑몰과 id 접두 불일치': ship(0, 3000, { source: 'G마켓' }),
    '직접 추가': { ...manual(), name: '배송비', option: '' },
    '키 누락(unitPrice)': (({ unitPrice, ...rest }) => rest)(ship(0))
  };
  for (const [label, item] of Object.entries(not)) assert.equal(u.isLegacyShippingRow(item), false, label);
  assert.equal(u.isShippingLike(ship(0)), true);
  assert.equal(u.isShippingLike(u.normalizeItem({ name: '배송비', totalPrice: 1, source: MALL })), true, '신규 형식 배송비 행');
  assert.equal(u.isShippingLike(prod(5, 9301, '배송비', 3000, { option: '' })), false, '이름만 배송비인 상품');
});

test('V112SHIP-SAME: v1.1.2 배송비 3,000 → 새 배송비 3,000 — 새 배송비 행을 바로 추가하지 않고 shipping-group S1(후보 = 이전 배송비 행), 같은 가져오기의 상품은 정상 적용, Excel 차단 → 짝 지정하면 id·금액 유지·S2 없음·중복 행 없음, Excel 정확', async () => {
  const { storage, DS, result } = await firstImport(seedOf([PEN(), ship(0), manual()]), cartOf([[[penItem()], 's1', '3,000원']]));
  assert.equal(result.status, 'applied', JSON.stringify(result).slice(0, 200));
  const groups = s1Groups(storage);
  assert.deepEqual(groups.map(g => [g.reason, g.groupKey]), [['shipping-group', `shipping:${ship(0).id}`]], `S1 묶음 ${JSON.stringify(groups.map(g => g.reason))}`);
  assert.deepEqual(groups[0].candidates.map(c => c.itemId), [ship(0).id]);
  assert.deepEqual(groups[0].incoming.map(i => [i.name, i.totalPrice]), [['배송비', 3000]]);
  assert.deepEqual(shipRows(storage).map(i => i.id), [ship(0).id], '새 배송비 행이 바로 추가됨(중복)');
  assert.deepEqual(itemOf(storage, ship(0).id), ship(0), '이전 배송비 행이 바뀜');
  assert.ok(itemOf(storage, PEN().id).provenance, '같은 가져오기의 상품이 적용되지 않음');
  assert.equal((await excelRows(storage)).length, 0, 'S1 미해결인데 Excel 생성');
  const [s1] = openS1(storage);
  const r = await resolve(storage, DS, s1.id, { [shipIncomingIndexes(s1.detail)[0]]: ship(0).id }, {});
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 300));
  const after = itemOf(storage, ship(0).id);
  assert.deepEqual([after.id, after.totalPrice, after.shipping?.status, after.shipping?.confirmedByUser], [ship(0).id, 3000, 'paid', true]);
  assert.equal(shipRows(storage).length, 1, '중복 배송비 행');
  assert.deepEqual(conflictRecords(storage), [], '같은 금액인데 S2');
  const files = await excelRows(storage);
  assert.equal(files.length, 1, 'S1 해결 뒤 Excel 생성 안 됨');
  assert.deepEqual(files[0].rows, [['내용', '규격', '단위', '수량', '예상단가'], ['[합성] 연필', 'EA', '', 1, 1100], ['배송비', '', '', 1, 3000], ['[합성] 직접 추가 품목', 'EA', '', 1, 5000]]);
});

test('V112SHIP-DIFF: v1.1.2 배송비 3,000 → 장바구니 3,500 — 짝 지정하면 기존 S2(import-update)로 사용자 선택, 고를 때까지 3,000, 고른 값으로 Excel 정확', async () => {
  for (const [choice, want] of [['incoming', 3500], ['current', 3000]]) {
    const { storage, DS } = await firstImport(seedOf([PEN(), ship(0)]), cartOf([[[penItem()], 's1', '3,500원']]));
    const [s1] = openS1(storage);
    assert.equal((await resolve(storage, DS, s1.id, { [shipIncomingIndexes(s1.detail)[0]]: ship(0).id }, {})).status, 'applied');
    const [record] = conflictRecords(storage);
    assert.ok(record, `${choice}: S2 없음`);
    assert.deepEqual(record.items.map(e => [e.itemId, e.kind]), [[ship(0).id, 'import-update']]);
    assert.deepEqual(record.items[0].fields.totalPrice, { base: null, current: 3000, incoming: 3500 });
    assert.equal(itemOf(storage, ship(0).id).totalPrice, 3000, '고르기 전에 덮어씀');
    assert.equal((await excelRows(storage)).length, 0, 'S2 미해결인데 Excel');
    const r = await submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices: { [ship(0).id]: { totalPrice: choice } }, seenGen: record.gen });
    assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 200));
    assert.equal(itemOf(storage, ship(0).id).totalPrice, want);
    const files = await excelRows(storage);
    assert.deepEqual(files[0]?.rows?.at(-1), ['배송비', '', '', 1, want], `${choice}: Excel 금액`);
  }
});

// M-SHIP-AMBIG(사용자 승인 2026-12-05)로 기대값 변경: 이전 배송비 2개·새 배송비 2개는 모호 — 엇갈린 짝을 포함해 모든 짝 지정이 거부되고(효과 없음),
//  새 배송비 추가 + 이전 행 삭제(A)만 허용된다. 이전 기대값(엇갈린 짝 허용 → 두 행 S2)은 판매자 근거 없이 다른 판매자 금액·id 를 붙일 수 있어 출시 차단 Medium.
test('V112SHIP-SELLERS: 판매자가 다른 새 배송비 2개 + 이전 배송비 행 2개 — 자동 대응 없이 한 S1, 짝 지정(엇갈린 짝 포함)은 거부·무변경, A(추가+삭제)만 허용', async () => {
  const { storage, DS } = await firstImport(seedOf([PEN(), NOTE(), ship(0, 3000), ship(1, 2500)]), cartOf([[[penItem()], 's1', '3,000원'], [[noteItem()], 's2', '2,500원']]));
  const groups = s1Groups(storage).filter(g => g.reason === 'shipping-group');
  assert.equal(groups.length, 1, '한 S1 묶음');
  assert.deepEqual(groups[0].candidates.map(c => c.itemId).sort(), [ship(0).id, ship(1).id].sort());
  assert.deepEqual(groups[0].incoming.map(i => i.totalPrice).sort(), [2500, 3000]);
  assert.deepEqual(shipRows(storage).map(i => i.id).sort(), [ship(0).id, ship(1).id].sort(), '자동 추가·삭제');
  const [s1] = openS1(storage);
  const flat = s1.detail.groups.flatMap(group => group.incoming);
  const idx = price => flat.findIndex(item => item.name === '배송비' && item.totalPrice === price);
  const before = clone(storage.data.draft.items);
  for (const pairs of [{ [idx(3000)]: ship(1).id, [idx(2500)]: ship(0).id }, { [idx(3000)]: ship(0).id, [idx(2500)]: ship(1).id }]) {
    const r = await resolve(storage, DS, s1.id, pairs, {});
    assert.equal(r.status, 'invalid', `모호한 짝이 허용됨 ${JSON.stringify(r).slice(0, 200)}`);
    assert.deepEqual(storage.data.draft.items, before, '거부인데 목록이 바뀜');
  }
  const r = await resolve(storage, DS, s1.id, { [idx(3000)]: 'new', [idx(2500)]: 'new' }, { [ship(0).id]: 'delete', [ship(1).id]: 'delete' });
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 300));
  assert.deepEqual(shipRows(storage).map(i => i.totalPrice).sort(), [2500, 3000]);
  assert.deepEqual(conflictRecords(storage), []);
});

test('V112SHIP-PRODUCT-NAMED: 이름이 "배송비"인 v1.1.2 일반 상품 행(상품 주소)은 배송비로 다루지 않는다 — 이전 상품 확인(legacy-unmatched) 후보, 배송비 묶음 후보 아님, 값 무변경', async () => {
  const fake = prod(7, 9301, '배송비', 4000, { option: '' });
  const { storage } = await firstImport(seedOf([PEN(), fake, ship(0)]), cartOf([[[penItem()], 's1', '3,000원']]));
  const groups = s1Groups(storage);
  const holding = groups.filter(g => g.candidates.some(c => c.itemId === fake.id)).map(g => g.reason);
  assert.deepEqual(holding, ['legacy-unmatched'], `이름이 배송비인 상품의 S1 사유 ${JSON.stringify(holding)}`);
  assert.ok(!groups.some(g => g.reason === 'shipping-group' && g.candidates.some(c => c.itemId === fake.id)), '상품을 배송비 후보로 다룸');
  assert.deepEqual(itemOf(storage, fake.id), fake, '상품 행이 바뀜');
  assert.ok(groups.some(g => g.reason === 'shipping-group' && g.candidates.some(c => c.itemId === ship(0).id)), '진짜 이전 배송비 행은 배송비 묶음');
});

// M-SHIP-AMBIG(사용자 승인 2026-12-05)로 기대값 변경: 이전 배송비 2개·새 배송비 1개는 모호 — 짝 지정·유지는 거부, A(새 배송비 추가 + 이전 행 삭제)만 허용.
//  이전 기대값(어느 한 행과 짝 + 나머지 유지/삭제 허용)은 판매자 근거 없이 행을 고르게 하고, 유지 + 새 행은 이중 청구가 된다.
test('V112SHIP-AMBIGUOUS: 이전 배송비 행 2개·새 배송비 1개 — 자동 병합·삭제·중복 추가 없음, 짝 지정·유지 거부, A 만 허용', async () => {
  const { storage, DS } = await firstImport(seedOf([PEN(), ship(0, 3000), ship(1, 3000)]), cartOf([[[penItem()], 's1', '3,000원']]));
  const [group] = s1Groups(storage).filter(g => g.reason === 'shipping-group');
  assert.deepEqual(group.candidates.map(c => c.itemId).sort(), [ship(0).id, ship(1).id].sort());
  assert.equal(shipRows(storage).length, 2, '자동 변경');
  const [s1] = openS1(storage);
  const index = shipIncomingIndexes(s1.detail)[0];
  const before = clone(storage.data.draft.items);
  for (const leftover of ['keep', 'delete']) {
    const r = await resolve(storage, DS, s1.id, { [index]: ship(1).id }, { [ship(0).id]: leftover });
    assert.equal(r.status, 'invalid', `${leftover}: 모호한 짝이 허용됨`);
    assert.deepEqual(storage.data.draft.items, before);
  }
  const keep = await resolve(storage, DS, s1.id, { [index]: 'new' }, { [ship(0).id]: 'keep', [ship(1).id]: 'keep' });
  assert.equal(keep.status, 'invalid', '유지 + 새 행(이중 청구)이 허용됨');
  const r = await resolve(storage, DS, s1.id, { [index]: 'new' }, { [ship(0).id]: 'delete', [ship(1).id]: 'delete' });
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 300));
  assert.equal(shipRows(storage).length, 1);
  assert.equal(itemOf(storage, ship(0).id), undefined);
});

test('V112SHIP-INVALID: 배송비 행을 상품과 짝 지을 수 없고(상품을 배송비 행과도), 이전 배송비 행의 Excel 제외는 거부 — 효과 없음', async () => {
  const seed = seedOf([prod(0, 9101, '[합성] 연필(이전)', 1100, { url: 'https://www.11st.co.kr/products/9999' }), ship(0)]);
  const { storage, DS } = await firstImport(seed, cartOf([[[penItem()], 's1', '3,000원']]));
  const [s1] = openS1(storage);
  const flat = s1.detail.groups.flatMap(group => group.incoming);
  const productIndex = flat.findIndex(item => item.name !== '배송비');
  const shipIndex = flat.findIndex(item => item.name === '배송비');
  const candidates = s1.detail.groups.flatMap(group => group.candidates.map(c => c.itemId));
  assert.ok(productIndex >= 0 && shipIndex >= 0 && candidates.includes(ship(0).id), `전제 ${JSON.stringify(s1.detail.groups.map(g => g.reason))}`);
  const before = clone(storage.data.draft.items);
  const legacyProductId = `11st-${T}-0`;
  const pairsBase = Object.fromEntries(flat.map((item, index) => [index, 'new']));
  const leftAll = Object.fromEntries(candidates.map(id => [id, 'keep']));
  // 새 배송비 → 이전 상품, 새 상품 → 이전 배송비
  for (const pairs of [{ ...pairsBase, [shipIndex]: legacyProductId }, { ...pairsBase, [productIndex]: ship(0).id }]) {
    const left = { ...leftAll };
    for (const target of Object.values(pairs)) delete left[target];
    const r = await resolve(storage, DS, s1.id, pairs, left);
    assert.equal(r.status, 'invalid', `종류가 다른 짝이 적용됨 ${JSON.stringify(r).slice(0, 200)}`);
    assert.deepEqual(storage.data.draft.items, before);
  }
  const r = await resolve(storage, DS, s1.id, pairsBase, { ...leftAll, [ship(0).id]: 'exclude' });
  assert.equal(r.status, 'invalid', '배송비 행 Excel 제외가 적용됨');
  assert.deepEqual(storage.data.draft.items, before);
});

// M-SHIP-AMBIG(사용자 승인 2026-12-05)로 기대값 변경: 새 배송비가 있는 묶음에서 이전 배송비 유지 + 새 행 추가는 이중 청구라 거부된다.
//  유지(kept)는 새 배송비가 없는 removal-unconfirmed 묶음에서 확인한다(같은 oh 재질문 없음·다른 oh 재판정 성질은 그대로).
test('V112SHIP-KEEP: 이전 배송비 행 유지 → kept 기록, 같은 관측(oh) 다시 가져오기에서 다시 묻지 않음(값·id 유지), 다른 oh 면 다시 판정 — 새 배송비가 있으면 유지 + 추가는 거부', async () => {
  {
    const { storage, DS } = await firstImport(seedOf([PEN(), ship(0)]), cartOf([[[penItem()], 's1', '3,000원']]));
    const [s1] = openS1(storage);
    const r = await resolve(storage, DS, s1.id, { [shipIncomingIndexes(s1.detail)[0]]: 'new' }, { [ship(0).id]: 'keep' });
    assert.equal(r.status, 'invalid', '유지 + 새 배송비 추가(이중 청구)가 허용됨');
  }
  const storage = createStorage(seedOf([PEN(), ship(0)]));
  const DS = await client(storage);
  const noShip = (k, tag, oh, price) => { const op = importOp(cart(cartOf([[[penItem(price)], 's1', null]])), { k, tag, baseSeq: storage.data.draft.seq, oh }); op.items = op.items.filter(item => item.name !== '배송비'); return op; };
  assert.equal((await submit(storage, DS, noShip(0, 'first', 'oh-A'))).status, 'applied');
  const [s1] = openS1(storage);
  const r = await resolve(storage, DS, s1.id, {}, { [ship(0).id]: 'keep' });
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 300));
  assert.equal(storage.data.draft.identityResolved[s1.id]?.kept?.[ship(0).id], 'oh-A', 'kept 기록 없음');
  assert.deepEqual(itemOf(storage, ship(0).id), ship(0));
  await submit(storage, DS, noShip(2, 'same', 'oh-A'));
  assert.deepEqual(openS1(storage), [], '같은 oh 에서 다시 물음');
  assert.deepEqual(itemOf(storage, ship(0).id), ship(0), '유지한 행이 바뀜');
  await submit(storage, DS, noShip(4, 'other', 'oh-B', '1,200'));
  assert.ok(s1Groups(storage).some(g => g.candidates.some(c => c.itemId === ship(0).id)), '다른 oh 인데 다시 판정하지 않음');
});

test('V112SHIP-NO-INCOMING: 새 배송비가 없으면 이전 배송비 행은 removal-unconfirmed(삭제 없음)', async () => {
  // 11번가 추출기는 판매자마다 배송비 행(금액 없으면 미확인)을 만들므로, 배송비 행이 없는 가져오기 요청은 선택 품목에서 배송비 행을 뺀 요청으로 만든다
  const storage = createStorage(seedOf([PEN(), ship(0)]));
  const DS = await client(storage);
  const op = importOp(cart(cartOf([[[penItem()], 's1', null]])), { k: 0, tag: 'noship', baseSeq: 0, oh: 'oh-A' });
  op.items = op.items.filter(item => item.name !== '배송비');
  assert.equal((await submit(storage, DS, op)).status, 'applied');
  const groups = s1Groups(storage).filter(g => g.candidates.some(c => c.itemId === ship(0).id));
  assert.deepEqual(groups.map(g => [g.reason, g.incoming.length]), [['removal-unconfirmed', 0]]);
  assert.deepEqual(itemOf(storage, ship(0).id), ship(0));
});

test('V112SHIP-MALL: 쇼핑몰 격리 — 11번가 가져오기는 G마켓 이전 배송비 행·직접 추가 품목을 건드리지 않고 S1 후보로도 넣지 않음', async () => {
  const { storage } = await firstImport(seedOf([PEN(), ship(0), gmShip(), manual()]), cartOf([[[penItem()], 's1', '3,000원']]));
  assert.deepEqual(itemOf(storage, gmShip().id), gmShip());
  assert.deepEqual(itemOf(storage, manual().id), manual());
  assert.ok(!s1Groups(storage).some(g => g.candidates.some(c => c.itemId === gmShip().id || c.itemId === manual().id)), '다른 쇼핑몰 행이 후보');
});

test('V112SHIP-RETRY: 같은 가져오기 재전송은 S1·행을 늘리지 않음, 첫 가져오기 저장 실패·짝 지정 readback 되돌림은 성공 응답 없이 재처리 1회', async () => {
  {
    const { storage, DS, op } = await firstImport(seedOf([PEN(), ship(0)]), cartOf([[[penItem()], 's1', '3,000원']]));
    const snap = clone(storage.data.draft.items);
    const s1n = openS1(storage).length;
    const again = await submit(storage, DS, op);
    assert.ok(['applied', 'duplicate'].includes(again.status), again.status);
    assert.deepEqual(storage.data.draft.items, snap, '재전송이 목록을 바꿈');
    assert.equal(openS1(storage).length, s1n, '재전송이 S1 을 늘림');
  }
  {
    const storage = createStorage(seedOf([PEN(), ship(0)]));
    const DS = await client(storage);
    const op = { ...importOp(cart(cartOf([[[penItem()], 's1', '3,000원']])), { k: 0, tag: 'fail', baseSeq: 0, oh: 'oh-A' }) };
    let failed = false;
    storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { failed = true; return true; } return false; };
    const first = await DS.submit(op);
    await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
    storage.failWhen = null;
    assert.ok(failed);
    assert.notEqual(first.status, 'applied');
    assert.deepEqual(itemOf(storage, ship(0).id), ship(0));
    assert.deepEqual(openS1(storage), []);
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(storage);
    assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
    assert.equal(s1Groups(storage).filter(g => g.reason === 'shipping-group').length, 1);
    assert.equal(shipRows(storage).length, 1);
  }
  {
    const { storage } = await firstImport(seedOf([PEN(), ship(0)]), cartOf([[[penItem()], 's1', '3,000원']]));
    const [s1] = openS1(storage);
    const token = await tokenOf2(storage, s1.id);
    const op = { type: 'identity-resolve', source: 'editor', requestId: `r1-${Date.now().toString(36)}-shiprb`, createdAt: new Date().toISOString(), reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: { [shipIncomingIndexes(s1.detail)[0]]: ship(0).id }, leftovers: {} };
    const prior = clone(storage.data.draft);
    let reverted = false;
    storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.identityResolved?.[s1.id]) { reverted = true; storage.data.draft = clone(prior); } };
    storage.data[`draftOp:${op.requestId}`] = op;
    const result = (await storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op.requestId })).result;
    storage.afterSet = null;
    assert.ok(reverted);
    assert.notEqual(result.status, 'applied', `되돌려졌는데 성공 ${JSON.stringify(result).slice(0, 200)}`);
    assert.deepEqual(itemOf(storage, ship(0).id), ship(0));
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(storage);
    assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
    assert.equal(itemOf(storage, ship(0).id).shipping?.confirmedByUser, true);
    assert.equal(shipRows(storage).length, 1, '중복 적용');
  }
});

test('V112SHIP-EDITOR: 편집기 S1 화면 — 새 배송비의 짝 후보에 이전 배송비 행이 나오고, 이전 배송비 행에는 Excel 제외 선택지가 없음', async () => {
  const { storage } = await firstImport(seedOf([PEN(), ship(0)]), cartOf([[[penItem()], 's1', '3,000원']]));
  const editor = await editorOf(storage);
  editor.click(editor.$('conflictOpen'));
  assert.ok(await waitFor(() => editor.$('conflictBody').querySelector('select[data-pair]'), 3000), '짝 선택 없음');
  const select = [...editor.$('conflictBody').querySelectorAll('select[data-pair]')][0];
  assert.ok([...select.options].some(o => o.value === ship(0).id), '이전 배송비 행이 짝 후보에 없음');
  const left = editor.$('conflictBody').querySelector(`select[data-leftover="${ship(0).id}"]`);
  assert.ok(left, '유지/삭제 선택 없음');
  assert.ok(![...left.options].some(o => o.value === 'exclude'), '배송비 행에 Excel 제외 선택지');
  editor.close();
});
