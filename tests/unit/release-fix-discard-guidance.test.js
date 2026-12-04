// 보류 폐기 안내(사용자 승인 2026-12-04 선택지 A: 문구만, 스키마 변경 없음).
//  v1.1.2 이전 품목은 관측 출처가 없다. 같은 쇼핑몰에 출처 없는 이전 품목의 확인 기록(열린 S1)이 남아 있으면 그 쇼핑몰 가져오기는 출처 혼재로 계속 보류되고,
//  보류(관측 순서) 기록을 [보류된 장바구니 폐기]로 버려도 다음 가져오기는 다시 보류된다 — 이전 품목 기록을 짝 지정·유지·제외·삭제로 해결해야 풀린다.
//  편집기 안내는 그 조건일 때만: (가) 관측 순서 보류 S1 과 같은 쇼핑몰의 '출처 없는 이전 품목이 후보인 열린 S1' 이 함께 열려 있을 때 두 화면 모두,
//  (나) 이 편집기에서 그 쇼핑몰의 보류를 폐기했는데 그런 이전 품목 S1 이 남아 있을 때(메모리 상태 — 저장 필드 없음). 모든 폐기에 띄우지 않는다.
//  출처를 추정하거나 이전 품목 S1 을 자동으로 닫지 않는다. 문구에 내부 코드 없음.
// 저장 형태는 tests/fixtures/v112-storage-snapshot.json 과 같은 형식의 합성 데이터(fixture 파일 무변경). 합성 11번가 DOM 만.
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
const held = (storage, op) => resultOf(storage, op)?.observation === 'out-of-order';
const hasObservation = item => Boolean(item?.provenance && typeof item.provenance.requestId === 'string' && Number.isInteger(item.provenance.appliedSeq));
const userView = item => item && { id: item.id, option: item.option, name: item.name, quantity: item.quantity, totalPrice: item.totalPrice, source: item.source, url: item.url };
async function tokenOf(storage, reviewId) {
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  const key = `draftIdentityReview:${reviewId}:${gen}`;
  const u = storage.ensureWorker().context.HelperUtils;
  return { gen, key, recordDigest: u.srv1.digest(u.a2.realmCopy(storage.data[key]).value).digest };
}
async function resolve(storage, DS, reviewId, pairs, leftovers) {
  const token = await tokenOf(storage, reviewId);
  return submit(storage, DS, { type: 'identity-resolve', source: 'editor', reviewId, gen: token.gen, recordDigest: token.recordDigest, pairs, leftovers });
}
async function discardHeld(storage, DS, reviewId) {
  const token = await tokenOf(storage, reviewId);
  return submit(storage, DS, { type: 'identity-resolve', source: 'editor', reviewId, gen: token.gen, recordDigest: token.recordDigest, resolution: 'discard-held' });
}
const incomingIndex = (detail, name) => detail.groups.flatMap(group => group.incoming).findIndex(item => item.name === name);

// ---- 합성 v1.1.2 저장 형태(release-fix-upgrade.test.js 와 같은 구성) ----
const V112 = () => ({
  draft: {
    items: [
      { id: 'gm-1795389015212-0-0', selected: true, name: '보드마카 검정 12자루', option: 'BOX', quantity: 3, totalPrice: 8900, unitPrice: 2967, source: 'G마켓', url: 'https://item.gmarket.co.kr/Item?goodscode=2001' },
      { id: 'gm-shipping-1795389015220-0', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: 'https://cart.gmarket.co.kr/ko/cart' },
      { id: '11st-1795389015754-0', selected: true, name: '색종이 100매', option: 'BOX', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: MALL, url: 'https://www.11st.co.kr/products/7201' },
      { id: '11st-1795389015756-1', selected: true, name: '물티슈 10팩', option: 'SET', quantity: 1, totalPrice: 9900, unitPrice: 9900, source: MALL, url: 'https://www.11st.co.kr/products/7301' },
      { id: '11st-1795389015757-2', selected: true, name: '지우개 20개', option: 'EA', quantity: 2, totalPrice: 4000, unitPrice: 2000, source: MALL, url: 'https://www.11st.co.kr/products/7401' },
      { id: '00000000-0000-4000-8000-000000000001', selected: true, name: '[합성] 직접 추가 품목', option: 'EA', quantity: 1, totalPrice: 0, unitPrice: 0, source: '직접 추가', url: '' }
    ],
    updatedAt: '2026-11-22T03:00:00.000Z'
  }
});
const ID = { boxed: '11st-1795389015754-0', wipe: '11st-1795389015756-1', eraser: '11st-1795389015757-2', gm: 'gm-1795389015212-0-0', gmShip: 'gm-shipping-1795389015220-0', manual: '00000000-0000-4000-8000-000000000001' };
const CART_A = () => eCart(eSeller([
  eItem({ seq: 1, product: 7201, name: '색종이 100매' }),
  eItem({ seq: 2, product: 7301, name: '물티슈 10팩', option: '10팩 묶음', price: '9,900' })
]));
const CART_B = () => eCart(eSeller([
  eItem({ seq: 1, product: 7201, name: '색종이 100매', price: '3,300' }),
  eItem({ seq: 2, product: 7301, name: '물티슈 10팩', option: '10팩 묶음', price: '9,900' })
]));

async function upgradeSetup() {
  const storage = createStorage(V112());
  const DS = await client(storage);
  const op = importOp(cart(CART_A()), { k: 0, tag: 'first', baseSeq: 0, oh: 'oh-A' });
  assert.equal((await submit(storage, DS, op)).status, 'applied', '전제: 첫 가져오기 적용');
  const [s1] = openS1(storage);
  assert.equal(s1?.detail?.reason, 'legacy-unmatched', '전제: S1(legacy-unmatched)');
  return { storage, DS, s1 };
}
// 출처 혼재 보류(관측 순서 S1). early: 이전 품목 S1 보다 먼저 만든 요청(편집기가 오래된 순서로 하나씩 보여 주므로 보류 화면을 먼저 띄우기 위함)
async function holdImport(storage, DS, { k, tag, early = false }) {
  const op = importOp(cart(CART_B()), { k, tag, baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  if (early) op.createdAt = new Date(at(-30)).toISOString();
  await submit(storage, DS, op);
  assert.ok(held(storage, op), `전제: 보류 ${JSON.stringify(resultOf(storage, op))}`);
  return op;
}
const GUIDE = '[data-guidance="legacy-hold"]';
async function editorDialog(storage) {
  const page = await openEditor(storage);
  assert.ok(await waitFor(() => !page.$('conflictNotice').hidden), '전제: 확인 필요 안내');
  page.click(page.$('conflictOpen'));
  assert.ok(await waitFor(() => page.$('conflictDialog').open), '전제: 확인 창');
  return page;
}
const panelText = page => page.$('conflictSummary').textContent + page.$('conflictBody').textContent;
const guideOf = page => page.window.document.querySelector(`#conflictDialog ${GUIDE}`);
function assertGuideText(text) {
  assert.match(text, /보류.*폐기/, '보류 폐기 설명 없음');
  assert.match(text, /이전 버전/, '이전 버전 품목 설명 없음');
  assert.match(text, /짝 지정/);
  assert.match(text, /유지/);
  assert.match(text, /제외/);
  assert.match(text, /삭제/);
  assert.doesNotMatch(text, /legacy|out-of-order|observation|provenance|S1|S2|discard|removal|unmatched/i, '내부 코드 노출');
}

test('GUIDE-HELD: 같은 쇼핑몰에 출처 없는 이전 품목 확인 기록이 열린 채 보류된 가져오기 화면 — [보류된 장바구니 폐기] 옆에 안내 표시, 폐기 뒤 남은 이전 품목 기록 화면에도 표시, 이전 품목 기록은 자동으로 닫히지 않음', async () => {
  const { storage, DS, s1 } = await upgradeSetup();
  const h1 = await holdImport(storage, DS, { k: 2, tag: 'g1', early: true });
  const page = await editorDialog(storage);
  assert.ok(page.$('conflictBody').querySelector('button[data-action="s1-discard"]'), '전제: 보류 화면이 먼저');
  const guide = guideOf(page);
  assert.ok(guide, `보류 화면에 안내 없음: ${panelText(page)}`);
  assertGuideText(guide.textContent);
  page.click(page.$('conflictBody').querySelector('button[data-action="s1-discard"]'));
  assert.ok(await waitFor(() => storage.data.draft.openIdentityReviews?.[h1.requestId] === undefined, 4000), '폐기되지 않음');
  assert.ok(await waitFor(() => page.$('conflictBody').querySelector('[data-section="s1-group"], [data-section="s1-pairs"]'), 3000), '폐기 뒤 이전 품목 기록 화면');
  assert.ok(storage.data.draft.openIdentityReviews[s1.id], '이전 품목 기록이 자동으로 닫힘');
  const after = guideOf(page);
  assert.ok(after, `폐기 뒤 이전 품목 기록 화면에 안내 없음: ${panelText(page)}`);
  assertGuideText(after.textContent);
  assert.match(page.$('syncNotice').textContent, /이전 버전/, '폐기 완료 알림에 남은 이전 품목 기록 안내 없음');
  page.close();
});

test('GUIDE-LEGACY-FIRST: 이전 품목 기록이 먼저 보이는 경우(같은 쇼핑몰 보류도 열림)에도 이전 품목 기록 화면에 안내 표시', async () => {
  const { storage, DS } = await upgradeSetup();
  await holdImport(storage, DS, { k: 2, tag: 'g2' });
  const page = await editorDialog(storage);
  assert.ok(!page.$('conflictBody').querySelector('button[data-action="s1-discard"]'), '전제: 이전 품목 기록 화면이 먼저');
  const guide = guideOf(page);
  assert.ok(guide, `이전 품목 기록 화면에 안내 없음: ${panelText(page)}`);
  assertGuideText(guide.textContent);
  page.close();
});

test('GUIDE-NO-LEGACY: 이전 품목 기록 없이 관측 순서만 거꾸로인 보류 — 안내 없음, 폐기해도 안내 없음', async () => {
  const storage = createStorage();
  const DS = await client(storage);
  const newer = importOp(cart(CART_A()), { k: 4, tag: 'n4', baseSeq: 0, oh: 'oh-A' });
  assert.equal((await submit(storage, DS, newer)).status, 'applied');
  const older = importOp(cart(CART_B()), { k: 2, tag: 'n2', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  await submit(storage, DS, older);
  assert.ok(held(storage, older), '전제: 관측 순서 보류');
  const page = await editorDialog(storage);
  assert.ok(page.$('conflictBody').querySelector('button[data-action="s1-discard"]'), '전제: 보류 화면');
  assert.equal(guideOf(page), null, '이전 품목 기록이 없는데 안내 표시');
  page.click(page.$('conflictBody').querySelector('button[data-action="s1-discard"]'));
  assert.ok(await waitFor(() => storage.data.draft.openIdentityReviews?.[older.requestId] === undefined, 4000), '폐기되지 않음');
  await sleep(200);
  assert.doesNotMatch(page.$('syncNotice').textContent, /이전 버전/, '모든 폐기에 안내를 띄움');
  page.close();
});

test('GUIDE-RESOLVED: 이전 품목 기록을 해결(짝 지정·삭제)한 뒤 남은 보류 화면 — 안내 없음', async () => {
  const { storage, DS, s1 } = await upgradeSetup();
  await holdImport(storage, DS, { k: 2, tag: 'g3' });
  const result = await resolve(storage, DS, s1.id, { [incomingIndex(s1.detail, '물티슈 10팩')]: ID.wipe }, { [ID.eraser]: 'delete' });
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const page = await editorDialog(storage);
  assert.ok(page.$('conflictBody').querySelector('button[data-action="s1-discard"]'), '전제: 보류 화면');
  assert.equal(guideOf(page), null, '이전 품목 기록이 해결됐는데 안내 표시');
  page.close();
});

test('GUIDE-PREDICATE: 판정 — 같은 쇼핑몰·출처 없는 후보·목록에 남은 품목일 때만(다른 쇼핑몰·출처 있는 후보·목록에 없는 품목·보류 없음은 아님)', async () => {
  const storage = createStorage();
  const page = await openEditor(storage);
  const applies = page.window.legacyHoldGuidanceApplies;
  assert.equal(typeof applies, 'function', '판정 함수 없음');
  const obs = { requestId: 'r1-x', appliedSeq: 1, extractedAt: '2026-12-04T00:00:00.000Z', clock: 'trusted', receivedAt: '2026-12-04T00:00:00.000Z', oh: null, ohv: null };
  const heldRec = mall => ({ identityReview: true, reviewId: 'h', mall, reason: 'observation-out-of-order', incoming: [], candidates: [] });
  const legacy = (mall, provenance, itemId = 'old') => ({ identityReview: true, reviewId: 'l', mall, reason: 'legacy-unmatched', incoming: [], candidates: [{ itemId, current: { id: itemId, name: '지우개', source: mall, ...(provenance ? { provenance } : {}) } }] });
  const items = [{ id: 'old', source: '11번가' }];
  const H = heldRec('11번가');
  const L = legacy('11번가', null);
  assert.equal(applies(H, [H, L], items, new Set()), true, '보류 화면 + 같은 쇼핑몰 이전 품목 기록');
  assert.equal(applies(L, [H, L], items, new Set()), true, '이전 품목 기록 화면 + 같은 쇼핑몰 보류');
  assert.equal(applies(L, [L], items, new Set(['11번가'])), true, '이 편집기에서 그 쇼핑몰 보류 폐기 뒤');
  assert.equal(applies(H, [H], items, new Set()), false, '이전 품목 기록 없음');
  assert.equal(applies(L, [L], items, new Set()), false, '보류도 폐기도 없음');
  const other = legacy('G마켓', null);
  assert.equal(applies(H, [H, other], [{ id: 'old', source: 'G마켓' }], new Set()), false, '다른 쇼핑몰 이전 품목 기록');
  assert.equal(applies(L, [L], items, new Set(['G마켓'])), false, '다른 쇼핑몰 보류 폐기');
  const withObs = legacy('11번가', { ...obs });
  assert.equal(applies(H, [H, withObs], items, new Set()), false, '출처 있는 후보');
  assert.equal(applies(H, [H, L], [], new Set()), false, '목록에 없는 품목');
  page.close();
});

// 기존 해결 경로 회귀: discard-held 뒤에도 열린 이전 품목 기록이 있으면 다음 가져오기는 보류, 그 기록을 짝 지정·유지·제외·삭제로 해결하면 다음 가져오기 적용
for (const [label, leftovers, pairWipe] of [
  ['짝 지정+유지', { [ID.eraser]: 'keep' }, true],
  ['짝 지정+제외', { [ID.eraser]: 'exclude' }, true],
  ['짝 지정+삭제', { [ID.eraser]: 'delete' }, true],
  ['새 품목+모두 삭제', { [ID.wipe]: 'delete', [ID.eraser]: 'delete' }, false]
]) {
  test(`GUIDE-PATH(${label}): 보류 폐기 뒤 다음 가져오기는 여전히 보류 → 이전 품목 기록 해결 뒤 다음 가져오기 적용, 보류 폐기가 이전 품목 기록을 닫지 않음`, async () => {
    const { storage, DS, s1 } = await upgradeSetup();
    const h1 = await holdImport(storage, DS, { k: 2, tag: 'p1' });
    assert.equal((await discardHeld(storage, DS, h1.requestId)).status, 'applied', '전제: 보류 폐기');
    assert.ok(storage.data.draft.openIdentityReviews[s1.id], '보류 폐기가 이전 품목 기록을 닫음');
    const h2 = await holdImport(storage, DS, { k: 4, tag: 'p2' });
    assert.ok(held(storage, h2), '폐기 뒤 다음 가져오기 보류');
    const index = incomingIndex(s1.detail, '물티슈 10팩');
    const result = await resolve(storage, DS, s1.id, { [index]: pairWipe ? ID.wipe : 'new' }, leftovers);
    assert.equal(result.status, 'applied', JSON.stringify(result));
    assert.equal(storage.data.draft.openIdentityReviews[s1.id], undefined, '이전 품목 기록이 닫히지 않음');
    const next = importOp(cart(CART_B()), { k: 6, tag: 'p3', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
    await submit(storage, DS, next);
    assert.ok(notHeld(storage, next), `해결 뒤에도 보류 ${JSON.stringify(resultOf(storage, next))}`);
    assert.equal(itemOf(storage, ID.boxed).totalPrice, 3300, '다음 가져오기 값 반영');
    if (leftovers[ID.eraser] !== 'delete') assert.equal(hasObservation(itemOf(storage, ID.eraser)), false, '출처를 추정해 만듦');
  });
}
