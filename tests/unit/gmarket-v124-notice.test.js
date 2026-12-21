// v1.2.4 G마켓 경고 표시 개선(사용자 승인 2026-12-21) — 화면 표시만. 정상 가져온 G마켓 행만 'G마켓 값 재확인'·상단 안내를 숨기고,
//  확인이 필요한 행(이전 버전·코드/원본 누락·값/옵션 수정·충돌)은 그대로 표시한다. 저장 데이터·Excel 결과는 바뀌지 않는다.
//  품목은 실제 추출기(standardCart 합성 DOM)가 만든 그대로를 저장소에 넣어 편집기로 연다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, productsOf, shippingOf } = require('./helpers/dom');
const { createStorage, openEditor, waitFor } = require('./helpers/editor-page');
const { standardCart, GM_URL } = require('./helpers/gmarket-real-cart');

const BADGE = /G마켓 값 재확인/;
const clone = value => JSON.parse(JSON.stringify(value));
// 추출기 출력: 상품 8(1004 = 옵션 없음 variant '') + 유료 배송비 4
const genuine = () => {
  const result = extract(standardCart(), { url: GM_URL });
  const products = productsOf(result).map((item, i) => ({ ...clone(item), id: `g-${i}` }));
  const ships = shippingOf(result).map((item, i) => ({ ...clone(item), id: `gs-${i}` }));
  return { products, ships };
};
const ELEVEN = { id: 'e-1', selected: true, name: '[합성] 11번가 상품', option: 'EA', quantity: 1, totalPrice: 5000, unitPrice: 5000, source: '11번가', url: 'https://www.11st.co.kr/products/1' };
const LEGACY_PRODUCT = { id: 'old-1', selected: true, name: '[합성] 이전 버전 G마켓', option: 'EA', quantity: 2, totalPrice: 7000, unitPrice: 3500, source: 'G마켓', url: 'https://item.gmarket.co.kr/Item?goodscode=9001' };
const LEGACY_SHIP = { id: 'gm-shipping-1700000000000-0', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: GM_URL };

async function open(items, extra = {}) {
  const storage = createStorage({ draft: { items, updatedAt: '2026-12-21T00:00:00.000Z', ...extra } });
  const before = clone(storage.data);
  const page = await openEditor(storage);
  await new Promise(resolve => setTimeout(resolve, 60)); // 충돌 목록 첫 조회 뒤 표시 재계산
  const badgeOf = id => page.rows()[page.draft().items.findIndex(item => item.id === id)].querySelector('.badges').textContent;
  return { storage, before, page, badgeOf, notice: () => ({ hidden: page.$('gmarketNotice').hidden, text: page.$('gmarketNotice').textContent }) };
}

test('V124-1 정상 가져온 G마켓 상품·배송비(옵션 없음 상품 포함)만 있으면 재확인 표시·상단 안내가 없고, 저장소는 바뀌지 않는다', async () => {
  const { products, ships } = genuine();
  assert.ok(products.some(item => item.origin.variant === '' && item.optionText === undefined), '옵션 없음 상품(variant "") 포함');
  const { storage, before, page, badgeOf, notice } = await open([...products, ...ships, ELEVEN]);
  for (const item of [...products, ...ships]) assert.doesNotMatch(badgeOf(item.id), BADGE, item.id);
  assert.doesNotMatch(badgeOf('e-1'), BADGE);
  assert.deepEqual(notice(), { hidden: true, text: '' });
  assert.deepEqual(storage.data, before, '표시 계산이 저장소를 바꾸지 않음');
  page.close();
});

test('V124-2 확인 필요 행은 표시 유지: 이전 버전·코드 누락/무효·원본 값 누락·이름/수량/금액/옵션 수정·옵션 원본 누락·수량 미확인', async () => {
  const { products } = genuine();
  const base = products.find(item => item.optionText); // 옵션 있는 상품
  const v = (id, change) => { const item = clone(base); item.id = id; change(item); return item; };
  const cases = [
    LEGACY_PRODUCT,
    v('no-code', item => { delete item.origin.product; }),
    v('bad-code', item => { item.origin.product = 'goodscode:12 34'; }),
    v('url-evidence', item => { item.origin.productEvidence = 'url'; }),
    v('no-extracted', item => { delete item.extracted; }),
    v('bad-extracted', item => { item.extracted = { name: item.name, quantity: '1', totalPrice: item.totalPrice }; }),
    v('name-edit', item => { item.name = `${item.name} 수정`; }),
    v('qty-edit', item => { item.quantity += 1; }),
    v('price-edit', item => { item.totalPrice += 100; }),
    v('option-edit', item => { item.optionText = `${item.optionText} 변경`; }),
    v('option-gone', item => { delete item.optionText; }),
    v('variant-missing', item => { delete item.origin.variant; }),
    v('variant-null', item => { item.origin.variant = null; }),
    v('qty-unknown', item => { item.quantityStatus = 'unknown'; item.quantity = 0; })
  ];
  const ok = clone(base);
  const { storage, before, badgeOf, notice, page } = await open([ok, ...cases]);
  assert.doesNotMatch(badgeOf(ok.id), BADGE, '같은 상품 원본 그대로는 숨김');
  for (const item of cases) assert.match(badgeOf(item.id), BADGE, item.id);
  assert.equal(notice().hidden, false);
  assert.match(notice().text, new RegExp(`표시가 있는 G마켓 행이 ${cases.length}개`));
  assert.deepEqual(storage.data, before);
  page.close();
});

test('V124-3 옵션 없음 상품: variant "" 이고 현재 옵션도 없으면 숨김, 옵션이 생기면 표시', async () => {
  const { products } = genuine();
  const none = products.find(item => item.origin.variant === '');
  const added = { ...clone(none), id: 'none-added', optionText: '색상: 빨강' };
  const { badgeOf, page } = await open([none, added]);
  assert.doesNotMatch(badgeOf(none.id), BADGE);
  assert.match(badgeOf('none-added'), BADGE);
  page.close();
});

test('V124-4 미해결 충돌이 하나라도 있으면 모든 G마켓 행에 표시·상단 안내(11번가 행은 표시 없음)', async () => {
  const { products, ships } = genuine();
  const { badgeOf, notice, page } = await open([...products, ...ships, ELEVEN], { openConflicts: { 'c-test': { t: 1 } } });
  for (const item of [...products, ...ships]) assert.match(badgeOf(item.id), BADGE, item.id);
  assert.doesNotMatch(badgeOf('e-1'), BADGE);
  assert.equal(notice().hidden, false);
  assert.match(notice().text, new RegExp(`표시가 있는 G마켓 행이 ${products.length + ships.length}개`));
  page.close();
});

test('V124-5 배송비: 새 형식 미확인은 G마켓 표시 없이 "배송비 확인 필요" 유지, 이전 형식 배송비는 G마켓 표시 유지', async () => {
  const { ships } = genuine();
  const unknown = { ...clone(ships[0]), id: 'gs-unknown', totalPrice: 0, shipping: { ...clone(ships[0].shipping), status: 'unknown' } };
  const { badgeOf, page } = await open([unknown, LEGACY_SHIP]);
  assert.doesNotMatch(badgeOf('gs-unknown'), BADGE);
  assert.match(badgeOf('gs-unknown'), /배송비 확인 필요/);
  assert.match(badgeOf(LEGACY_SHIP.id), BADGE);
  page.close();
});

test('V124-6 편집기에서 정상 행의 이름·금액을 고치면 바로 표시되고 상단 안내가 나타난다(원래 값으로 되돌리면 다시 숨김)', async () => {
  const { products } = genuine();
  const item = products[0];
  const { page, badgeOf, notice } = await open([item]);
  assert.doesNotMatch(badgeOf(item.id), BADGE);
  const type = (field, value) => { const el = page.rows()[0].querySelector(`[data-field="${field}"]`); el.value = String(value); el.dispatchEvent(new page.window.Event('input', { bubbles: true })); };
  type('name', `${item.name}X`);
  assert.match(badgeOf(item.id), BADGE);
  assert.equal(notice().hidden, false);
  type('name', item.name);
  assert.doesNotMatch(badgeOf(item.id), BADGE);
  type('totalPrice', item.totalPrice + 10);
  assert.match(badgeOf(item.id), BADGE);
  page.close();
});

test('V124-7 Excel 결과 불변: 표시가 숨겨진 정상 장바구니와 표시가 붙는 같은 값의 장바구니(충돌 기록 없음)가 같은 Excel 행을 만든다', async () => {
  const { products, ships } = genuine();
  const shown = [...products, ...ships].map(item => { const copy = clone(item); delete copy.extracted; return copy; }); // 원본 값만 제거 → 표시
  const files = [];
  for (const items of [[...products, ...ships], shown]) {
    const { page } = await open(items);
    page.click(page.$('exportBtn'));
    await waitFor(() => page.$('exportDialog').open || page.calls.files.length > 0, 3000);
    if (page.$('exportDialog').open) page.click(page.$('exportAnyway'));
    await waitFor(() => page.calls.files.length > 0, 3000);
    files.push(page.calls.files[0].rows);
    page.close();
  }
  assert.ok(files[0].length > 1);
  assert.deepEqual(files[1], files[0]);
});

// Codex V124-M1(fail-closed): 편집기를 연 뒤 다른 창·백그라운드가 검토 표식·충돌 기록을 바꾸거나 충돌 조회가 실패하면 표시를 되살린다.
const tick = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));
async function openVerified() {
  const { products } = genuine();
  const item = products[0];
  const opened = await open([item]);
  assert.doesNotMatch(opened.badgeOf(item.id), BADGE, '처음에는 정상 행 표시 없음');
  return { ...opened, item };
}

test('V124-8 열린 뒤 다른 창에서 같은 상품 확인(S1) 표식이 생기면 표시·상단 안내가 다시 나타난다', async () => {
  const { storage, page, badgeOf, notice, item } = await openVerified();
  await storage.set({ draft: { ...clone(storage.data.draft), openIdentityReviews: { r1: { gen: 'g1' } } } });
  await tick();
  assert.match(badgeOf(item.id), BADGE);
  assert.equal(notice().hidden, false);
  page.close();
});

test('V124-9 열린 뒤 구형 검토 표식이 생기면 표시가 다시 나타난다', async () => {
  const { storage, page, badgeOf, item } = await openVerified();
  await storage.set({ draft: { ...clone(storage.data.draft), openLegacyReviews: { 'legacy-1': { t: 1 } } } });
  await tick();
  assert.match(badgeOf(item.id), BADGE);
  page.close();
});

test('V124-10 충돌 기록이 바뀐 뒤 조회가 실패하면 표시를 유지하고, 조회가 되살아나 충돌이 없으면 다시 숨긴다', async () => {
  const { storage, page, badgeOf, item } = await openVerified();
  const realGet = storage.get;
  storage.get = key => { if (key === null || key === undefined) throw new Error('IO error: get failed'); return realGet(key); };
  await storage.set({ 'draftConflict:x1': { id: 'x1' } });
  await tick();
  assert.match(badgeOf(item.id), BADGE, '조회 실패 중에는 표시');
  storage.get = realGet;
  await storage.remove('draftConflict:x1');
  await tick();
  assert.doesNotMatch(badgeOf(item.id), BADGE, '조회 성공·충돌 0건이면 다시 숨김');
  page.close();
});

// Codex V124-M1-R1: 늦게 끝난 이전 판독이 최신 판독 결과를 덮지 않는다(latest-wins), 표식 없는 구형 검토 상세 변경도 감지한다.
test('V124-11 이전(빈) 충돌 판독이 최신 S1 판독보다 늦게 끝나도 표시를 숨기지 않는다', async () => {
  const { storage, page, badgeOf, item } = await openVerified();
  const realGet = storage.get;
  let fullReads = 0;
  let releaseOld;
  storage.get = key => {
    if (key !== null && key !== undefined) return realGet(key);
    fullReads++;
    const snapshot = clone(storage.data);
    if (fullReads === 1) return new Promise(resolve => { releaseOld = () => resolve(snapshot); });
    return snapshot;
  };
  await storage.set({ draft: { ...clone(storage.data.draft), openIdentityReviews: {} } });
  await storage.set({ draft: { ...clone(storage.data.draft), openIdentityReviews: { r1: { gen: 'g1' } } } });
  await tick(30);
  assert.match(badgeOf(item.id), BADGE, '최신 S1 판독 반영');
  releaseOld();
  await tick(30);
  assert.match(badgeOf(item.id), BADGE, '늦게 끝난 이전 빈 판독이 표시를 숨기면 안 됨');
  storage.get = realGet;
  page.close();
});

test('V124-12 표식 없는 구형 검토 상세(draftConflictReview:) 가 생기면 표시가 다시 나타난다', async () => {
  const { storage, page, badgeOf, item } = await openVerified();
  await storage.set({ 'draftConflictReview:legacy-1': { kind: 'legacy-p1r2', conflictId: 'legacy-1' } });
  await tick();
  assert.match(badgeOf(item.id), BADGE);
  page.close();
});
