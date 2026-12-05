// L-SHIP-NAME(사용자 승인 2026-12-05, Low): normalizeItem 이 이름만으로 배송비 행을 정해, 상품명이 정확히 '배송비'인 일반 상품이 배송비 객체를 얻고
//  seenOf 에서 빠져 가져오기 전체가 판독 모순(S3)으로 거부되던 문제. 수정: 정상 상품 식별(origin.product — 조정자 hasProduct 와 같은 기준)이 있으면 상품.
//  이름만으로 배송비를 정하지 않는다. v1.1.2 배송비 행 구조 판별(isLegacyShippingRow)은 무변경. 손상·불완전 origin 은 상품으로 보지 않음(fail-closed).
//  합성 11번가 DOM 만.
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

// 팝업과 같은 요청(선택 품목은 normalizeItem, seen 은 추출 결과 전체의 HelperUtils.seenOf) — popup/popup.js:122,145
function popupOp(storage, ex, { k, tag, baseSeq, oh = 'oh-N' }) {
  const u = U2(storage);
  const op = importOp(ex, { k, tag, baseSeq, oh });
  op.items = ex.items.filter(item => item.selected).map(item => u.normalizeItem(clone(item)));
  op.seen = u.seenOf(ex.items);
  return op;
}
const FAKE_NAME = '배송비';
const fakeItem = (price = '4,000') => eItem({ seq: 3, product: 9301, name: FAKE_NAME, price, seller: 's1' });
const productRows = storage => (storage.data.draft.items || []).filter(item => item.source === MALL && item.name === FAKE_NAME && !item.shipping && item.origin); // 상품 식별이 있는 행만(v1.1.2 배송비 행 제외)

test('SHIPNAME-NORMALIZE: 이름이 "배송비"여도 정상 상품 식별(origin.product)이 있으면 상품 — 이름만으로 배송비를 정하지 않음, origin 없는 행·v1.1.2 배송비 행은 그대로 배송비', async () => {
  const storage = createStorage();
  const u = U2(storage);
  const productOrigin = { v: 1, mall: MALL, seller: 'price_box:s1', product: 'products:9301', variant: '', line: 'basket:3', occ: 1, confidence: 'high' };
  const asProduct = u.normalizeItem({ id: 'x', name: FAKE_NAME, totalPrice: 4000, source: MALL, origin: productOrigin });
  assert.equal(asProduct.shipping, undefined, '상품 식별이 있는데 배송비로 정규화');
  assert.equal(asProduct.option, 'EA', '상품 규격 기본값');
  assert.equal(u.isShippingLike(asProduct), false);
  const plain = u.normalizeItem({ id: 'y', name: FAKE_NAME, totalPrice: 3000, source: MALL });
  assert.ok(plain.shipping, 'origin 없는 배송비 행(직접 추가·이전 형식)은 배송비');
  for (const damaged of [{ v: 1, mall: MALL, product: '' }, { v: 1, mall: MALL }, { v: 1, mall: MALL, product: 9301 }]) {
    assert.ok(u.normalizeItem({ id: 'z', name: FAKE_NAME, totalPrice: 3000, source: MALL, origin: damaged }).shipping, `손상·불완전 origin ${JSON.stringify(damaged)} 은 상품으로 보지 않음`);
  }
  assert.equal(u.isLegacyShippingRow(ship(0)), true, 'v1.1.2 배송비 행 판별 무변경');
  assert.ok(u.normalizeItem(ship(0)).shipping, 'v1.1.2 배송비 행 정규화는 배송비');
});

test('SHIPNAME-IMPORT: 이름이 "배송비"인 상품(상품 링크)을 팝업과 같은 요청으로 가져오면 상품으로 적용 — 판독 불완전(S3)이 아님, 추출기 배송비 행과 함께 존재, Excel 정확', async () => {
  const storage = createStorage();
  const DS = await client(storage);
  const ex = cart(cartOf([[[penItem(), fakeItem()], 's1', '3,000원']]));
  const op = popupOp(storage, ex, { k: 0, tag: 'fake', baseSeq: 0 });
  const result = await submit(storage, DS, op);
  assert.equal(result.status, 'applied', JSON.stringify(result).slice(0, 200));
  assert.equal(resultOf(storage, op)?.importStatus, undefined, `판독 불완전으로 처리됨 ${JSON.stringify(resultOf(storage, op))}`);
  assert.equal(storage.data.draft.importStatus?.[MALL], undefined, 'S3 상태가 생김');
  const products = productRows(storage);
  assert.equal(products.length, 1, '이름이 배송비인 상품이 상품으로 적용되지 않음');
  assert.deepEqual([products[0].totalPrice, products[0].origin?.product], [4000, 'products:9301']);
  const ships = (storage.data.draft.items || []).filter(item => item.source === MALL && item.shipping);
  assert.deepEqual(ships.map(item => item.totalPrice), [3000], '추출기 배송비 행');
  const files = await excelRows(storage);
  assert.equal(files.length, 1, 'Excel 생성 안 됨');
  assert.deepEqual(files[0].rows.slice(1).map(row => [row[0], row[4]]).sort(), [['[합성] 연필', 1100], ['배송비', 3000], ['배송비', 4000]].sort());
  // 같은 장바구니 다시 가져오기: 상품으로 대응(중복·S1 없음)
  const again = popupOp(storage, cart(cartOf([[[penItem(), fakeItem()], 's1', '3,000원']])), { k: 2, tag: 'fake2', baseSeq: storage.data.draft.seq, oh: 'oh-N2' });
  await submit(storage, DS, again);
  assert.equal(productRows(storage).length, 1, '다시 가져오기에서 중복');
  assert.deepEqual(openS1(storage), []);
});

test('SHIPNAME-DAMAGED: 이름이 "배송비"이고 origin 이 손상·불완전(product 없음)이면 상품으로 보지 않고 fail-closed — 판독 불완전(S3) 처리, 목록 무변경', async () => {
  const storage = createStorage(seedOf([PEN()]));
  const DS = await client(storage);
  const before = clone(storage.data.draft.items);
  const ex = cart(cartOf([[[penItem(), fakeItem()], 's1', '3,000원']]));
  const fake = ex.items.find(item => item.name === FAKE_NAME && !item.shipping);
  assert.ok(fake?.origin, '전제: 추출기가 상품 origin 을 만듦');
  fake.origin = { ...fake.origin, product: '' };
  const op = popupOp(storage, ex, { k: 0, tag: 'damaged', baseSeq: 0 });
  const result = await submit(storage, DS, op);
  assert.notEqual(resultOf(storage, op)?.importStatus, undefined, `fail-closed(S3) 아님: ${JSON.stringify(result).slice(0, 200)}`);
  assert.deepEqual(storage.data.draft.items, before, '손상 행이 있는데 목록이 바뀜');
});

// REPEAT·AMBIG 반영 뒤 회귀(사용자 승인 2026-12-05): 이름이 '배송비'인 상품은 v1.1.2 배송비 묶음의 새 배송비 개수에 들지 않는다 — 1:1 짝 지정 가능, 기준선 뒤 재발 없음
test('SHIPNAME-REGRESSION: v1.1.2 배송비 행 + 이름이 "배송비"인 상품 — 배송비 묶음의 새 배송비는 추출기 배송비 1개뿐(1:1 짝 허용), 상품은 상품으로 적용, 같은 장바구니 다시 가져오기 S1·S2 없음', async () => {
  const storage = createStorage(seedOf([PEN(), ship(0, 2800)]));
  const DS = await client(storage);
  const html = () => cartOf([[[penItem(), fakeItem()], 's1', '3,000원']]);
  const op = popupOp(storage, cart(html()), { k: 0, tag: 'reg', baseSeq: 0, oh: 'oh-R1' });
  assert.equal((await submit(storage, DS, op)).status, 'applied');
  assert.equal(resultOf(storage, op)?.importStatus, undefined, '판독 모순');
  const groups = s1Groups(storage).filter(g => g.reason === 'shipping-group');
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].incoming.map(i => [i.name, i.totalPrice, Boolean(i.shipping)]), [['배송비', 3000, true]], '상품을 새 배송비로 셈');
  assert.equal(productRows(storage).length, 1, '이름이 배송비인 상품 미적용');
  const [s1] = openS1(storage);
  const r = await resolve(storage, DS, s1.id, { [shipIncomingIndexes(s1.detail)[0]]: ship(0).id }, {});
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 200));
  const [record] = conflictRecords(storage);
  assert.ok(record, '금액이 다른데 S2 없음');
  assert.equal((await submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices: { [ship(0).id]: { totalPrice: 'current' } }, seenGen: record.gen })).status, 'applied');
  await submit(storage, DS, popupOp(storage, cart(html()), { k: 4, tag: 'reg2', baseSeq: storage.data.draft.seq, oh: 'oh-R2' }));
  assert.deepEqual(openS1(storage), []);
  assert.deepEqual(Object.keys(storage.data.draft.openConflicts || {}), [], 'S2 재발');
  assert.equal(itemOf(storage, ship(0).id).totalPrice, 2800);
  assert.equal(productRows(storage).length, 1);
});
