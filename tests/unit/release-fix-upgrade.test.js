// 출시 차단 M-UPGRADE-1(Codex 483341b 검증, 사용자 승인 2026-12-04): v1.1.2 저장 데이터(관측 출처 provenance 없음)로 업데이트한 뒤
//  첫 가져오기에서 대응되지 않은 이전 버전 품목(legacy-unmatched)이 출처 없이 남으면, 관측 순서 판정(observationPlan)의 출처 혼재 규칙이
//  그 쇼핑몰의 이후 모든 가져오기를 보류(S1 observation-out-of-order)한다. 승인된 해결:
//   - 명시 짝 지정: 사용자가 S1 해결에서 출처 없는 이전 품목을 관측 품목과 짝 지으면, 그 S1 을 만든 관측의 provenance 를 승계(id·규격·사용자 값 유지).
//   - 유지(keep): 출처를 만들지 않는다. 사용자가 유지한 품목(identityResolved kept 증거, 같은 itemId)은 출처 혼재 보류 판정에서 빼고,
//     같은 관측(oh)에서는 다시 묻지 않으며, 관측이 바뀌면 다시 판정한다(조용한 수용·영구 보류 없음).
// 저장 형태는 tests/fixtures/v112-storage-snapshot.json(실제 v1.1.2 배포 코드 스냅샷)과 같은 형식의 합성 데이터(fixture 파일 무변경). 합성 11번가 DOM 만.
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

// ---- 합성 v1.1.2 저장 형태(tests/fixtures/v112-storage-snapshot.json 과 같은 필드 구성: id·selected·name·option·quantity·totalPrice·unitPrice·source·url,
//  draft 는 items·updatedAt 만 — seq·revs·provenance·origin 없음). G마켓 행(가져오기 중단 중)·직접 추가 행 포함. ----
const V112 = () => ({
  draft: {
    items: [
      { id: 'gm-1795389015212-0-0', selected: true, name: '보드마카 검정 12자루', option: 'BOX', quantity: 3, totalPrice: 8900, unitPrice: 2967, source: 'G마켓', url: 'https://item.gmarket.co.kr/Item?goodscode=2001' },
      { id: 'gm-shipping-1795389015220-0', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: 'https://cart.gmarket.co.kr/ko/cart' },
      // 승격(URL 상품 번호 + 옵션 원문 1:1) 대상 — 사용자 규격 BOX
      { id: '11st-1795389015754-0', selected: true, name: '색종이 100매', option: 'BOX', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: MALL, url: 'https://www.11st.co.kr/products/7201' },
      // 승격 안 됨(v1.1.2 는 옵션 원문을 저장하지 않았는데 장바구니에는 옵션 원문이 있음) — 사용자 규격 SET·사용자 금액
      { id: '11st-1795389015756-1', selected: true, name: '물티슈 10팩', option: 'SET', quantity: 1, totalPrice: 9900, unitPrice: 9900, source: MALL, url: 'https://www.11st.co.kr/products/7301' },
      // 장바구니에 더 이상 없는 상품(유지 대상)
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
// 다른 관측: 색종이 가격만 바뀜(물티슈·지우개 그대로)
const CART_B = () => eCart(eSeller([
  eItem({ seq: 1, product: 7201, name: '색종이 100매', price: '3,300' }),
  eItem({ seq: 2, product: 7301, name: '물티슈 10팩', option: '10팩 묶음', price: '9,900' })
]));

// 업데이트 뒤 첫 가져오기 — 승격 품목은 출처 획득, 승격 안 된 이전 품목 2개는 legacy-unmatched S1(새 관측 물티슈는 S1 에만)
async function upgradeSetup() {
  const storage = createStorage(V112());
  const DS = await client(storage);
  const op = importOp(cart(CART_A()), { k: 0, tag: 'first', baseSeq: 0, oh: 'oh-A' });
  assert.equal((await submit(storage, DS, op)).status, 'applied', '전제: 첫 가져오기 적용');
  assert.ok(applyPath(storage, op), '전제: 첫 가져오기 대응 경로');
  const [s1] = openS1(storage);
  assert.equal(s1?.detail?.reason, 'legacy-unmatched', '전제: S1(legacy-unmatched)');
  assert.deepEqual(s1.detail.groups[0].candidates.map(c => c.itemId).sort(), [ID.wipe, ID.eraser].sort(), '전제: 후보 = 승격 안 된 이전 품목 2개');
  return { storage, DS, s1, first: op };
}

test('UPG-FIRST: v1.1.2 저장 데이터로 업데이트한 뒤 첫 가져오기 — 승격 품목은 id·규격 유지+출처 획득, 승격 안 된 이전 품목은 삭제 없이 S1, G마켓·직접 추가 품목 무변경', async () => {
  const before = V112().draft.items;
  const { storage, first } = await upgradeSetup();
  const boxed = itemOf(storage, ID.boxed);
  assert.deepEqual(userView(boxed), { ...userView(before[2]) }, '승격 품목 id·규격·값 유지');
  assert.equal(boxed.provenance.requestId, first.requestId, '승격 품목은 이번 관측 출처');
  for (const id of [ID.wipe, ID.eraser]) {
    assert.deepEqual(userView(itemOf(storage, id)), userView(before.find(item => item.id === id)), `${id} 값 유지`);
    assert.equal(hasObservation(itemOf(storage, id)), false, `${id}: 관측하지 않은 품목에 출처를 만들면 안 됨`);
  }
  for (const id of [ID.gm, ID.gmShip, ID.manual]) assert.deepEqual(itemOf(storage, id), before.find(item => item.id === id), `${id}: 다른 쇼핑몰·직접 추가 품목 무변경`);
});

test('UPG-PAIR: S1 에서 출처 없는 이전 품목을 관측 품목과 명시 짝 지으면 그 S1 을 만든 관측의 출처를 승계(id·규격·사용자 값 유지) — 다음 가져오기는 보류되지 않고 대응된다', async () => {
  const { storage, DS, s1, first } = await upgradeSetup();
  const index = incomingIndex(s1.detail, '물티슈 10팩');
  const result = await resolve(storage, DS, s1.id, { [index]: ID.wipe }, { [ID.eraser]: 'delete' });
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const wipe = itemOf(storage, ID.wipe);
  assert.equal(wipe.option, 'SET', '사용자 규격 유지');
  assert.equal(wipe.totalPrice, 9900);
  assert.equal(wipe.origin?.product, 'products:7301', '짝 지정으로 origin 반영');
  assert.deepEqual(observationOf(wipe.provenance), observationOf(itemOf(storage, ID.boxed).provenance), '그 S1 을 만든 관측의 출처 승계');
  assert.equal(wipe.provenance.requestId, first.requestId);
  // 다음 가져오기(다른 관측) — 출처 혼재 보류 없음
  const op = importOp(cart(CART_B()), { k: 2, tag: 'next', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op), `짝 지정 뒤 다음 가져오기가 보류됨 ${JSON.stringify(resultOf(storage, op))}`);
  assert.equal(openS1(storage).length, 0, '새 S1 없음');
  assert.equal(itemOf(storage, ID.boxed).totalPrice, 3300, '장바구니 값 반영');
  assert.equal(itemOf(storage, ID.boxed).option, 'BOX');
  assert.equal(itemOf(storage, ID.wipe).option, 'SET');
  assert.equal(itemOf(storage, ID.wipe).id, ID.wipe);
  for (const id of [ID.gm, ID.gmShip, ID.manual]) assert.deepEqual(itemOf(storage, id), V112().draft.items.find(item => item.id === id), `${id}: 다른 쇼핑몰·직접 추가 품목 무변경`);
});

test('UPG-KEEP-SAME: 유지한 이전 품목은 출처를 만들지 않고, 같은 관측(oh)의 다시 가져오기에서 보류·재질문 없이 대응된다', async () => {
  const { storage, DS, s1 } = await upgradeSetup();
  const index = incomingIndex(s1.detail, '물티슈 10팩');
  const result = await resolve(storage, DS, s1.id, { [index]: ID.wipe }, { [ID.eraser]: 'keep' });
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.equal(storage.data.draft.identityResolved[s1.id]?.kept?.[ID.eraser], 'oh-A', '유지 증거(kept) = 그 S1 을 만든 관측 oh');
  assert.equal(hasObservation(itemOf(storage, ID.eraser)), false, '유지한 이전 품목에 출처를 만들면 안 됨');
  const eraser = clone(itemOf(storage, ID.eraser));
  const op = importOp(cart(CART_A()), { k: 2, tag: 'same', baseSeq: storage.data.draft.seq, oh: 'oh-A' });
  await submit(storage, DS, op);
  assert.ok(notHeld(storage, op), `같은 관측 다시 가져오기가 보류됨 ${JSON.stringify(resultOf(storage, op))}`);
  assert.equal(openS1(storage).length, 0, '같은 관측에서 유지한 품목을 다시 물음');
  assert.deepEqual(itemOf(storage, ID.eraser), eraser, '유지 품목 무변경');
});

test('UPG-KEEP-NEW: 관측이 바뀌면 유지했던 이전 품목을 다시 판정(S1 legacy-unmatched) — 보류되지도 조용히 수용되지도 않으며 값·id 는 그대로', async () => {
  const { storage, DS, s1 } = await upgradeSetup();
  const index = incomingIndex(s1.detail, '물티슈 10팩');
  assert.equal((await resolve(storage, DS, s1.id, { [index]: ID.wipe }, { [ID.eraser]: 'keep' })).status, 'applied');
  const eraser = clone(itemOf(storage, ID.eraser));
  const op = importOp(cart(CART_B()), { k: 2, tag: 'newobs', baseSeq: storage.data.draft.seq, oh: 'oh-B' });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op), `관측이 바뀐 가져오기가 보류됨(영구 보류) ${JSON.stringify(resultOf(storage, op))}`);
  const groups = openS1(storage).flatMap(entry => entry.detail.groups);
  assert.ok(groups.some(group => group.reason === 'legacy-unmatched' && group.candidates.some(c => c.itemId === ID.eraser)), '새 관측에서 유지 품목을 다시 판정하지 않음(조용한 수용)');
  assert.deepEqual(itemOf(storage, ID.eraser), eraser, '재판정 중 유지 품목 무변경');
  assert.equal(itemOf(storage, ID.boxed).totalPrice, 3300, '대응 품목은 새 관측 반영');
});

test('UPG-MIX: 판매자·옵션이 섞인 이전 품목 — 같은 상품 이전 행 2개는 승격하지 않고 S1, 사용자가 고른 짝만 출처 승계, 유지 행은 출처 없음, 다른 판매자 행과 섞이지 않음', async () => {
  const seed = V112();
  seed.draft.items.push(
    { id: '11st-x-1', selected: true, name: '연필 12자루', option: 'BOX', quantity: 1, totalPrice: 5000, unitPrice: 5000, source: MALL, url: 'https://www.11st.co.kr/products/7501' },
    { id: '11st-x-2', selected: true, name: '연필 12자루', option: 'SET', quantity: 2, totalPrice: 10000, unitPrice: 5000, source: MALL, url: 'https://www.11st.co.kr/products/7501' }
  );
  const storage = createStorage(seed);
  const DS = await client(storage);
  const html = () => eCart(
    eSeller([eItem({ seq: 1, product: 7201, name: '색종이 100매' }), eItem({ seq: 2, product: 7301, name: '물티슈 10팩', option: '10팩 묶음', price: '9,900' })], 's1'),
    eSeller([eItem({ seq: 3, product: 7501, name: '연필 12자루', option: 'HB', price: '5,000', seller: 's2' }), eItem({ seq: 4, product: 7501, name: '연필 12자루', option: '2B', price: '10,000', qty: 2, seller: 's2' })], 's2')
  );
  const op = importOp(cart(html()), { k: 0, tag: 'mix', baseSeq: 0, oh: 'oh-M' });
  await submit(storage, DS, op);
  const [s1] = openS1(storage);
  assert.ok(s1, '전제: S1');
  const incoming = s1.detail.groups.flatMap(group => group.incoming);
  const pencil2B = incoming.findIndex(item => item.optionText === '2B');
  const pencilHB = incoming.findIndex(item => item.optionText === 'HB');
  const wipe = incoming.findIndex(item => item.name === '물티슈 10팩');
  assert.ok(pencil2B >= 0 && pencilHB >= 0 && wipe >= 0, '전제: S1 에 새 관측 3개');
  const result = await resolve(storage, DS, s1.id, { [pencil2B]: '11st-x-2', [pencilHB]: 'new', [wipe]: ID.wipe }, { '11st-x-1': 'keep', [ID.eraser]: 'keep' });
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const x2 = itemOf(storage, '11st-x-2');
  assert.equal(x2.option, 'SET', '짝 지은 이전 행 규격 유지');
  assert.equal(x2.origin.variant, '2B');
  // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): 검증된 판매자 식별값 없음 → origin.seller null. 다른 판매자 행과 섞이지 않음은 variant(2B)·줄 번호로 확인
  assert.equal(x2.origin.seller, null, '짝 지은 관측 품목의 판매자(없음)만');
  assert.equal(x2.origin.line, 'basket:4', '짝 지은 관측 품목의 줄만');
  assert.equal(x2.provenance.requestId, op.requestId, '그 S1 을 만든 관측 출처 승계');
  for (const id of ['11st-x-1', ID.eraser]) assert.equal(hasObservation(itemOf(storage, id)), false, `${id}: 유지 행에 출처를 만들면 안 됨`);
  assert.equal(itemOf(storage, '11st-x-1').option, 'BOX');
  // 같은 관측 다시 가져오기 — 보류·재질문 없음
  const again = importOp(cart(html()), { k: 2, tag: 'mix2', baseSeq: storage.data.draft.seq, oh: 'oh-M' });
  await submit(storage, DS, again);
  assert.ok(notHeld(storage, again), `같은 관측 다시 가져오기 보류 ${JSON.stringify(resultOf(storage, again))}`);
  assert.equal(openS1(storage).length, 0, '같은 관측에서 다시 물음');
  const pencils = storage.data.draft.items.filter(item => item.name === '연필 12자루').map(item => [item.id, item.option, item.origin?.variant ?? null]).sort();
  assert.equal(pencils.length, 3, '연필 행 수(이전 2 + 새 1) — 중복·소실 없음');
  assert.deepEqual(pencils.find(p => p[0] === '11st-x-1'), ['11st-x-1', 'BOX', null], '유지 행은 다른 관측 행과 묶이지 않음');
});

test('UPG-FAIL: 짝 지정 저장이 끝까지 실패하거나 readback 이 되돌려지면 성공 응답·출처 승계 없음(pending 보존) → 재처리에서 1회 적용', async () => {
  // 쓰기 실패
  {
    const { storage, DS, s1 } = await upgradeSetup();
    const index = incomingIndex(s1.detail, '물티슈 10팩');
    const token = await tokenOf(storage, s1.id);
    const op = { type: 'identity-resolve', source: 'editor', requestId: `r1-${Date.now().toString(36)}-upgfail`, createdAt: new Date().toISOString(), reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: { [index]: ID.wipe }, leftovers: { [ID.eraser]: 'keep' } };
    let failed = false;
    storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { failed = true; return true; } return false; };
    const first = await DS.submit(op);
    await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
    storage.failWhen = null;
    assert.ok(failed, '전제: 실패 주입');
    assert.notEqual(first.status, 'applied', JSON.stringify(first));
    assert.equal(hasObservation(itemOf(storage, ID.wipe)), false, '쓰기 실패인데 출처가 승계됨');
    assert.ok(storage.data.draft.openIdentityReviews[s1.id], '쓰기 실패인데 S1 이 닫힘');
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(storage);
    assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', '재처리 뒤 적용되지 않음');
    assert.equal(itemOf(storage, ID.wipe).provenance?.oh, 'oh-A');
    assert.equal(itemOf(storage, ID.wipe).option, 'SET');
  }
  // readback 되돌림
  {
    const { storage, s1 } = await upgradeSetup();
    const index = incomingIndex(s1.detail, '물티슈 10팩');
    const token = await tokenOf(storage, s1.id);
    const op = { type: 'identity-resolve', source: 'editor', requestId: `r1-${Date.now().toString(36)}-upgrb`, createdAt: new Date().toISOString(), reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: { [index]: ID.wipe }, leftovers: { [ID.eraser]: 'keep' } };
    const prior = clone(storage.data.draft);
    let reverted = false;
    storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.identityResolved?.[s1.id]) { reverted = true; storage.data.draft = clone(prior); } };
    storage.data[`draftOp:${op.requestId}`] = op;
    const result = (await storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op.requestId })).result;
    storage.afterSet = null;
    assert.ok(reverted, '전제: readback 되돌림 주입');
    assert.notEqual(result.status, 'applied', `저장이 되돌려졌는데 성공 응답 ${JSON.stringify(result)}`);
    assert.equal(hasObservation(itemOf(storage, ID.wipe)), false);
    assert.equal(storage.keys(`draftOp:${op.requestId}`).length, 1, 'pending 이 지워짐');
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(storage);
    assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', 'readback 실패 뒤 재처리 미적용');
    assert.equal(itemOf(storage, ID.wipe).provenance?.oh, 'oh-A');
    assert.equal(storage.data.draft.items.filter(item => item.name === '물티슈 10팩').length, 1, '중복 적용');
  }
});

test('UPG-ISOLATION: 유지 증거·출처 승계는 그 쇼핑몰·그 품목에만 — 다른 쇼핑몰의 이전 품목·직접 추가 품목은 출처가 생기지 않고, 이전 형식(origin 없는) 가져오기에서는 유지 품목이 있어도 출처 혼재 보류가 그대로다', async () => {
  const { storage, DS, s1 } = await upgradeSetup();
  const index = incomingIndex(s1.detail, '물티슈 10팩');
  assert.equal((await resolve(storage, DS, s1.id, { [index]: ID.wipe }, { [ID.eraser]: 'keep' })).status, 'applied');
  for (const id of [ID.gm, ID.gmShip, ID.manual]) assert.equal(hasObservation(itemOf(storage, id)), false, `${id}: 다른 쇼핑몰 품목에 출처가 생김`);
  // 이전 형식(신규 필드 없는) 요청은 P1 교체 경로라 출처 없는 행을 지울 수 있다 — 유지 증거로 보류를 풀지 않는다
  const ex = cart(CART_B());
  const legacyOp = { type: 'import', source: 'popup', mall: MALL, baseSeq: storage.data.draft.seq, requestId: `r1-${at(3).toString(36)}-oldform`, createdAt: new Date(at(3) + 300).toISOString(), items: clone(ex.items.filter(item => item.selected)), extractedAt: new Date(at(3)).toISOString() };
  await submit(storage, DS, legacyOp);
  assert.ok(itemOf(storage, ID.eraser), '유지한 이전 품목이 이전 형식 가져오기로 지워짐');
  assert.equal(resultOf(storage, legacyOp)?.observation, 'out-of-order', '이전 형식 요청은 출처 혼재로 보류되어야 함');
});
