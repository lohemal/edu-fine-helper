// P2-2d3 2차(사용자 승인 2026-12-04) — Excel 제외·복원(결정 ③ B·§13-17·d3-4), 배송 그룹 승계·S2·S1(결정 ④ B·§13-18·§14-7-26 7절·d3-5),
// S2 필드 단위 해결(§13-8, 결정 ② A·결정 A), Excel 판정, 결과 표지 held·updated 수치 일치(Codex M-D3P1-2 승인 조건).
// 모든 장바구니는 합성 11번가 DOM(실제 추출기 elevenst.js 로 판독). 실제 사이트·개인 정보 없음. 관측 간격은 extractedAt 을 직접 정한다(B③ apply).
// 범위 밖(기대하지 않음): identity-resolve 짝 지정·kept·SI2(3차).
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST, loadUtils } = require('./helpers/dom');
const { createStorage, openPopup, openEditor, seedDraft, waitFor, sleep } = require('./helpers/editor-page');

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const eItem = ({ seq, product, name, price = '3,000', seller = 's1', option = '', qty = 1, checked = true }) => `<li class="prd_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='{"basket_sequence":"${seq}","content_name":"${name}"}'>${name}</a></div>
    ${option ? `<div class="prd_option"><span class="option_txt">${option}</span></div>` : ''}
    <input class="input_count_modify" name="qty_${seq}" value="${qty}" data-log-body='{"basket_sequence":"${seq}","order_quantity":"${qty}"}'>
    <div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div></li>`;
// fee: '2,500원'(확정) / '조건부'(미확인) / null(배송비 표시 없음)
// 시험 전제 보정(2026-12-05 사용자 승인 A군): 실제 11번가처럼 판매자 영역마다 행 밖 판매자 합계(.total_price) 1개 — 기대값·안전 단언 무변경
const eSeller = (items, seller = 's1', fee = '2,500원') => `<div class="seller_box"><ul>${items.join('')}</ul>${fee === null ? '' : `<div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">${fee}</span></div>`}<div class="seller_sum"><span class="total_price"><i class="number">99,999</i>원</span></div></div>`;
const eCart = (...sellers) => page(sellers.join(''));

const MALL = '11번가';
const T0 = Date.now() - 3 * 3600000;
const SEEN_FIELDS = ['product', 'variant', 'seller', 'line', 'occ'];
const seenOf = items => items.filter(item => item.name !== '배송비' && item.origin)
  .map(item => ({ origin: Object.fromEntries(SEEN_FIELDS.map(f => [f, item.origin[f] ?? null])), selected: item.selected !== false }));
function cart(html, ids = []) {
  const ex = extract(html, ELEVENST);
  ex.items.filter(item => item.name !== '배송비').forEach((item, index) => { if (ids[index]) item.id = ids[index]; });
  return ex;
}
function importOp(ex, { at, tag, baseSeq }) {
  return {
    type: 'import', source: 'popup', mall: MALL, baseSeq, requestId: `r1-${at.toString(36)}-${tag}`, createdAt: new Date(at + 300).toISOString(),
    items: clone(ex.items.filter(item => item.selected)), coverage: clone(ex.coverage), extractedAt: new Date(at).toISOString(),
    seen: seenOf(ex.items), complete: ex.coverage?.complete === true
  };
}
const at = k => T0 + k * 2000;
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0);
async function client(storage) { const popup = await openPopup(storage, { ok: true, mall: MALL, items: [] }, { url: ELEVENST.url }); return popup.window.DraftStore; }
async function submit(storage, DS, op) { const result = await DS.submit(op); await settle(storage); return clone(result); }
const products = storage => (storage.data.draft?.items || []).filter(item => item.source === MALL && !item.shipping);
const shippingRows = storage => (storage.data.draft?.items || []).filter(item => item.source === MALL && item.shipping);
const itemOf = (storage, id) => clone((storage.data.draft?.items || []).find(item => item.id === id));
const openS1 = storage => Object.entries(storage.data.draft?.openIdentityReviews || {}).map(([id, pointer]) => ({ id, pointer, detail: storage.data[`draftIdentityReview:${id}:${pointer?.gen}`] }));
const allGroups = storage => openS1(storage).flatMap(entry => (Array.isArray(entry.detail?.groups) ? entry.detail.groups : []));
const conflictRecords = storage => storage.keys('draftConflict:').map(key => storage.data[key]);
const applyPath = (storage, op) => { const r = storage.data.draft.opResults?.[op.requestId]; return r?.status === 'applied' && !r.unchanged && r.observation === undefined && r.importStatus === undefined; };
async function edit(storage, DS, id, fields) {
  const { provenance, ...item } = itemOf(storage, id);
  const result = await submit(storage, DS, { type: 'patch', source: 'editor', changes: [{ id, baseRev: storage.data.draft.revs[id], item: { ...item, ...fields } }] });
  assert.equal(result.status, 'applied', `전제: 편집 저장 ${JSON.stringify(result)}`);
}
async function firstImport(html, ids, storage = createStorage()) {
  const DS = await client(storage);
  const op = importOp(cart(html, ids), { at: at(0), tag: 'first', baseSeq: storage.data.draft?.seq ?? 0 });
  assert.equal((await submit(storage, DS, op)).status, 'applied', '전제: 첫 가져오기 적용');
  return { storage, DS };
}
async function importAt(storage, DS, html, ids, k, tag) {
  const op = importOp(cart(html, ids), { at: at(k), tag, baseSeq: storage.data.draft.seq });
  const result = await submit(storage, DS, op);
  assert.ok(applyPath(storage, op), `전제: ${tag} 대응(apply) 경로 ${JSON.stringify(storage.data.draft.opResults?.[op.requestId])}`);
  return { op, result };
}
const U = loadUtils();
const excelNames = storage => U.exportRows(storage.data.draft.items).slice(1).map(row => row[0]);
async function exportFiles(storage) {
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  const files = editor.calls.files;
  editor.close();
  return files;
}

// ================================ A. Excel 제외·복원(d3-4) ================================
const AB = (bChecked, bPrice = '2,000') => eCart(eSeller([eItem({ seq: 2001, product: 7001, name: '[테스트] 상품A', price: '1,000' }), eItem({ seq: 2002, product: 7002, name: '[테스트] 상품B', price: bPrice, checked: bChecked })]));
test('D3P2-UNCHECK-EXCLUDE: 완전 판독에서 seen 에 있고 선택 해제된 대응 품목은 삭제 없이 excluded(unchecked) — 값·규격 무변경, Excel 행에서 빠짐, S1 없음', async () => {
  const { storage, DS } = await firstImport(AB(true), ['a', 'b']);
  await edit(storage, DS, 'b', { option: 'BOX' });
  const before = itemOf(storage, 'b');
  const { op } = await importAt(storage, DS, AB(false), ['n1', 'n2'], 1, 'uncheck');
  const b = itemOf(storage, 'b');
  assert.deepEqual(b.excluded, { reason: 'unchecked', since: storage.data.draft.seq, requestId: op.requestId }, '제외 상태');
  const { excluded, ...rest } = b;
  assert.deepEqual(rest, before, '제외 외 값·규격·provenance 가 바뀜');
  assert.equal(storage.data.draft.revs.b, storage.data.draft.seq, '제외 전환은 rev 를 올린다');
  assert.deepEqual(allGroups(storage), [], '체크 해제를 S1 로 보냄');
  assert.deepEqual(excelNames(storage), ['[테스트] 상품A', '배송비'], 'Excel 행에 제외 품목이 들어감');
  assert.equal(U.normalizeItem(b).excluded?.reason, 'unchecked', '정규화(편집기 저장 경로)가 excluded 를 버림');
});

test('D3P2-RESELECT-RESTORE: 체크 해제했던 상품을 다시 선택해 가져오면 같은 id·규격 BOX 로 복원(excluded 제거), 장바구니 값은 3자 비교', async () => {
  const { storage, DS } = await firstImport(AB(true), ['a', 'b']);
  await edit(storage, DS, 'b', { option: 'BOX' });
  await importAt(storage, DS, AB(false), ['n1', 'n2'], 1, 'uncheck');
  assert.ok(itemOf(storage, 'b').excluded, '전제: 제외');
  const { op } = await importAt(storage, DS, AB(true, '2,200'), ['m1', 'm2'], 2, 'reselect');
  const b = itemOf(storage, 'b');
  assert.equal(b.excluded, undefined, '복원되지 않음');
  assert.deepEqual({ option: b.option, totalPrice: b.totalPrice }, { option: 'BOX', totalPrice: 2200 });
  assert.deepEqual(products(storage).map(item => item.id).sort(), ['a', 'b'], '새 품목으로 추가(중복)');
  assert.equal(b.provenance.requestId, op.requestId);
  assert.deepEqual(allGroups(storage), []);
  assert.deepEqual(excelNames(storage).sort(), ['[테스트] 상품A', '[테스트] 상품B', '배송비'].sort());
});

test('D3P2-EXCLUDED-KEPT: 제외 품목은 이후 장바구니에서 사라져도 삭제·변경·S1 없이 그대로 남는다', async () => {
  const { storage, DS } = await firstImport(AB(true), ['a', 'b']);
  await importAt(storage, DS, AB(false), ['n1', 'n2'], 1, 'uncheck');
  const before = itemOf(storage, 'b');
  await importAt(storage, DS, eCart(eSeller([eItem({ seq: 2001, product: 7001, name: '[테스트] 상품A', price: '1,000' })])), ['m1'], 2, 'gone');
  assert.deepEqual(itemOf(storage, 'b'), before, '제외 품목이 바뀌거나 지워짐');
  assert.ok(!allGroups(storage).some(group => group.candidates.some(c => c.itemId === 'b')), '제외 품목이 S1 에 들어감');
});

test('D3P2-RESTORE-AMBIGUOUS: 제외 품목 둘이 새 품목 하나의 후보면 임의 복원 없이 S1, 제외 품목 무변경, 새 품목은 기록에만', async () => {
  const three = (c1, c2) => eCart(eSeller([eItem({ seq: 2101, product: 7101, name: '[테스트] 남는 상품' }), eItem({ seq: 2102, product: 7102, name: '[테스트] 같은 상품', checked: c1 }), eItem({ seq: 2103, product: 7102, name: '[테스트] 같은 상품', checked: c2 })]));
  const { storage, DS } = await firstImport(three(true, true), ['keep', 'x1', 'x2']);
  await importAt(storage, DS, three(false, false), ['n0', 'n1', 'n2'], 1, 'uncheck');
  assert.ok(itemOf(storage, 'x1').excluded && itemOf(storage, 'x2').excluded, '전제: 둘 다 제외');
  const before = [itemOf(storage, 'x1'), itemOf(storage, 'x2')];
  const ex = cart(eCart(eSeller([eItem({ seq: 2101, product: 7101, name: '[테스트] 남는 상품' }), eItem({ seq: 2109, product: 7102, name: '[테스트] 같은 상품' })])), ['m0', 'm1']);
  const target = ex.items.find(item => item.id === 'm1');
  target.origin.line = null; target.origin.lineEvidence = 'none'; // 줄 번호를 읽지 못한 새 품목(2차 후보 둘)
  const op = importOp(ex, { at: at(2), tag: 'amb', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  assert.deepEqual([itemOf(storage, 'x1'), itemOf(storage, 'x2')], before, '제외 품목이 임의 복원·변경됨');
  assert.ok(!products(storage).some(item => item.id === 'm1'), '모호한 새 품목이 목록에 들어감');
  const group = allGroups(storage).find(g => g.reason === 'partial-not-unique');
  assert.ok(group, 'S1 없음');
  assert.deepEqual(group.candidates.map(c => c.itemId).sort(), ['x1', 'x2']);
});

test('D3P2-EDITOR-EXCLUDED: 편집기는 제외 품목에 "Excel 제외" 표시를 하고, 편집기에서 고쳐 저장해도 제외 상태가 유지된다', async () => {
  const { storage, DS } = await firstImport(AB(true), ['a', 'b']);
  await importAt(storage, DS, AB(false), ['n1', 'n2'], 1, 'uncheck');
  const editor = await openEditor(storage);
  const index = editor.draft().items.findIndex(item => item.id === 'b');
  assert.match(editor.row(index).textContent, /Excel 제외/, '제외 표시 없음');
  const input = editor.row(index).querySelector('[data-field="option"]');
  editor.type(input, 'SET');
  editor.commit(input);
  assert.ok(await waitFor(() => itemOf(storage, 'b')?.option === 'SET', 3000), '전제: 편집 저장');
  assert.equal(itemOf(storage, 'b').excluded?.reason, 'unchecked', '편집기 저장이 제외 상태를 지움');
  editor.close();
});

// ================================ B. 배송 그룹·금액(d3-5) ================================
const shipCart = ({ fee = '2,500원', extra = false, seller = 's1' } = {}) => eCart(eSeller([
  eItem({ seq: 2201, product: 7201, name: '[테스트] 배송 상품', seller }),
  ...(extra ? [eItem({ seq: 2202, product: 7202, name: '[테스트] 추가 상품', seller })] : [])
], seller, fee));
async function confirmedShipping(storage, DS, amount = 3000) {
  const ship = shippingRows(storage)[0];
  assert.ok(ship, '전제: 배송비 행');
  await edit(storage, DS, ship.id, { totalPrice: amount, shipping: { ...ship.shipping, status: 'paid', confirmedByUser: true } });
  return ship.id;
}
test('D3P2-SHIP-INHERIT: 같은 판매자·같은 구성(members)의 배송 그룹이 미확인으로 다시 오면 사용자 금액 3,000원·확정이 같은 행(id)에 유지, 새 행 추가 없음', async () => {
  const { storage, DS } = await firstImport(shipCart(), ['p']);
  const shipId = await confirmedShipping(storage, DS);
  await importAt(storage, DS, shipCart({ fee: '조건부' }), ['n'], 1, 'same-group');
  assert.deepEqual(shippingRows(storage).map(item => ({ id: item.id, totalPrice: item.totalPrice, status: item.shipping.status, confirmed: item.shipping.confirmedByUser })), [{ id: shipId, totalPrice: 3000, status: 'paid', confirmed: true }]);
  assert.deepEqual(conflictRecords(storage), []);
  assert.deepEqual(allGroups(storage), []);
  assert.deepEqual(U.exportRows(storage.data.draft.items).slice(1).filter(row => row[0] === '배송비').map(row => row[4]), [3000], 'Excel 배송비 금액');
});

test('D3P2-SHIP-S2: 같은 그룹인데 장바구니가 다른 확정 금액(2,500원)을 표시하면 사용자 3,000원은 덮어쓰지 않고 S2(totalPrice, base:null)', async () => {
  const { storage, DS } = await firstImport(shipCart(), ['p']);
  const shipId = await confirmedShipping(storage, DS);
  const { op } = await importAt(storage, DS, shipCart(), ['n'], 1, 'ship-s2');
  assert.deepEqual(shippingRows(storage).map(item => ({ id: item.id, totalPrice: item.totalPrice })), [{ id: shipId, totalPrice: 3000 }]);
  const entry = conflictRecords(storage).flatMap(record => record.items).find(e => e.itemId === shipId);
  assert.ok(entry, 'S2 없음');
  assert.equal(entry.kind, 'import-update');
  assert.deepEqual(entry.fields, { totalPrice: { base: null, current: 3000, incoming: 2500 } });
  assert.ok(storage.data.draft.openConflicts?.[op.requestId]);
  assert.equal(U.isRegularConflictRecord(conflictRecords(storage)[0], op.requestId), true);
});

test('D3P2-SHIP-UNCERTAIN: 배송 그룹 구성이 바뀌면(상품 추가) 사용자 3,000원 행을 보존하고 S1(shipping-group), 새 배송비 행은 기록에만', async () => {
  const { storage, DS } = await firstImport(shipCart(), ['p']);
  const shipId = await confirmedShipping(storage, DS);
  const before = itemOf(storage, shipId);
  await importAt(storage, DS, shipCart({ extra: true }), ['n', 'n2'], 1, 'members');
  assert.deepEqual(itemOf(storage, shipId), before, '사용자 배송비 행이 바뀜');
  assert.equal(shippingRows(storage).length, 1, '새 배송비 행이 함께 들어가 이중 청구');
  const group = allGroups(storage).find(g => g.reason === 'shipping-group');
  assert.ok(group, 'S1(shipping-group) 없음');
  assert.deepEqual(group.candidates.map(c => c.itemId), [shipId]);
  assert.equal(group.incoming.length, 1);
  assert.equal(group.incoming[0].name, '배송비');
  assert.equal((await exportFiles(storage)).length, 0, 'S1 이 있는데 Excel 생성');
});

test('D3P2-SHIP-OTHER-SELLER: 다른 판매자의 새 배송 그룹으로 사용자 금액을 옮기지 않는다(과다 청구 방지) — 새 그룹은 장바구니 금액, 이전 행은 보존', async () => {
  const { storage, DS } = await firstImport(shipCart(), ['p']);
  const shipId = await confirmedShipping(storage, DS);
  const before = itemOf(storage, shipId);
  await importAt(storage, DS, eCart(eSeller([eItem({ seq: 2301, product: 7301, name: '[테스트] 다른 판매자 상품', seller: 's2' })], 's2')), ['q'], 1, 'other-seller');
  assert.deepEqual(itemOf(storage, shipId), before, '이전 사용자 배송비 행이 바뀌거나 지워짐');
  const others = shippingRows(storage).filter(item => item.id !== shipId);
  assert.deepEqual(others.map(item => ({ totalPrice: item.totalPrice, confirmed: item.shipping.confirmedByUser ?? false, seller: item.shipping.sellerKey })), [{ totalPrice: 2500, confirmed: false, seller: 's2' }], '다른 판매자 그룹에 사용자 금액이 승계됨');
});

// ================================ C. S2 필드 단위 해결 ================================
async function s2Setup(storage = createStorage()) {
  const html = (qty, price) => eCart(eSeller([eItem({ seq: 2401, product: 7401, name: '[테스트] 풀', qty, price })]));
  const { DS } = await firstImport(html(1, '3,000'), ['glue'], storage);
  await edit(storage, DS, 'glue', { quantity: 4 });
  const { op } = await importAt(storage, DS, html(3, '9,000'), ['n'], 1, 's2');
  const [record] = conflictRecords(storage);
  assert.ok(record, '전제: S2');
  return { storage, DS, record, op, html };
}
for (const [choice, quantity] of [['current', 4], ['incoming', 3]]) {
  test(`D3P2-S2-RESOLVE-${choice.toUpperCase()}: S2 를 필드별 ${choice} 로 해결하면 수량 ${quantity}·기준선 extracted ← observed(3), 열린 표식·기록 정리·백업, 같은 장바구니 재가져오기에서 재발 없음`, async () => {
    const { storage, DS, record, html } = await s2Setup();
    const result = await submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices: { glue: { quantity: choice } }, seenGen: record.gen });
    assert.equal(result.status, 'applied', JSON.stringify(result));
    const glue = itemOf(storage, 'glue');
    assert.equal(glue.quantity, quantity);
    assert.equal(glue.totalPrice, 9000, '비충돌 필드 유지');
    assert.deepEqual(glue.extracted, { name: '[테스트] 풀', quantity: 3, quantityStatus: '', totalPrice: 9000 }, '기준선 ← observed');
    assert.deepEqual(Object.keys(storage.data.draft.openConflicts || {}), []);
    assert.equal(storage.data[`draftConflict:${record.id}`], undefined, '해결된 기록 키가 남음');
    assert.equal(storage.keys('draftBackup:').length, 1, '해결 백업');
    await importAt(storage, DS, html(3, '9,000'), ['m'], 2, 'again');
    assert.deepEqual(conflictRecords(storage), [], '같은 장바구니에서 S2 재발');
    assert.equal(itemOf(storage, 'glue').quantity, quantity);
  });
}
test('D3P2-S2-RESOLVE-BASE-NULL: 결정 A(base:null) S2 도 필드별 해결되고 기준선이 채워진다', async () => {
  const storage = createStorage(seedDraft([{ id: 'lg', selected: true, name: '[테스트] 내 이름', option: 'BOX', quantity: 1, totalPrice: 3000, source: MALL, url: 'https://www.11st.co.kr/products/7501' }]));
  const DS = await client(storage);
  const op = importOp(cart(eCart(eSeller([eItem({ seq: 2501, product: 7501, name: '[테스트] 물풀', price: '3,200' })])), ['n']), { at: at(0), tag: 'bn', baseSeq: 0 });
  await submit(storage, DS, op);
  const [record] = conflictRecords(storage);
  assert.ok(record, '전제: base:null S2');
  const result = await submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices: { lg: { name: 'current', totalPrice: 'incoming' } }, seenGen: record.gen });
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const lg = itemOf(storage, 'lg');
  assert.deepEqual({ name: lg.name, totalPrice: lg.totalPrice, option: lg.option }, { name: '[테스트] 내 이름', totalPrice: 3200, option: 'BOX' });
  assert.deepEqual(lg.extracted, { name: '[테스트] 물풀', quantity: 1, quantityStatus: '', totalPrice: 3200 });
});
test('D3P2-S2-STALE: S2 기록 뒤 그 필드가 다시 바뀌면 해결은 stale — 품목·표식 불변, 기록은 최신 현재 값으로 갱신되어도 정상 기록', async () => {
  const { storage, DS, record } = await s2Setup();
  await edit(storage, DS, 'glue', { quantity: 5 });
  const items = clone(storage.data.draft.items);
  const result = await submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices: { glue: { quantity: 'incoming' } }, seenGen: record.gen });
  assert.equal(result.status, 'stale', JSON.stringify(result));
  assert.deepEqual(clone(storage.data.draft.items), items, 'stale 인데 품목이 바뀜');
  assert.ok(storage.data.draft.openConflicts?.[record.id], 'stale 인데 S2 가 닫힘');
  const refreshed = storage.data[`draftConflict:${record.id}`];
  assert.equal(U.isRegularConflictRecord(refreshed, record.id), true, 'stale 갱신이 기록을 비정상 형식으로 바꿈');
  assert.equal(refreshed.items[0].fields.quantity.current, 5, '기록의 현재 값이 갱신되지 않음');
});
test('D3P2-S2-CHOICES: 필드 선택이 빠지거나 품목 단위 문자열이면 invalid(choice-missing) — 효과 없음, 중복·이미 해결된 요청은 다시 적용하지 않음', async () => {
  const { storage, DS, record } = await s2Setup();
  const items = clone(storage.data.draft.items);
  for (const choices of [{ glue: {} }, { glue: 'incoming' }, { glue: { quantity: 'other' } }, {}]) {
    const result = await submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices, seenGen: record.gen });
    assert.equal(result.status, 'invalid', `${JSON.stringify(choices)}: ${JSON.stringify(result)}`);
    assert.deepEqual(clone(storage.data.draft.items), items);
    assert.ok(storage.data.draft.openConflicts?.[record.id]);
  }
  const op = { type: 'resolve', source: 'editor', conflictId: record.id, choices: { glue: { quantity: 'current' } }, seenGen: record.gen };
  const first = await submit(storage, DS, op);
  assert.equal(first.status, 'applied');
  const seq = storage.data.draft.seq;
  const again = await submit(storage, DS, { ...op, requestId: first.requestId });
  assert.equal(again.status, 'duplicate');
  const other = await submit(storage, DS, { ...op });
  assert.ok(['already-resolved', 'missing-conflict'].includes(other.status), other.status);
  assert.equal(storage.data.draft.seq, seq, '해결이 두 번 적용됨');
});
test('D3P2-S2-EDITOR: 편집기 충돌 창은 S2 필드마다 기준·현재·장바구니 값과 라디오를 보여 주고, 필드별 선택으로 해결하면 Excel 차단이 풀린다', async () => {
  const { storage } = await s2Setup();
  assert.equal((await exportFiles(storage)).length, 0, 'S2 가 열려 있는데 Excel 생성');
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictDialog').open === true || editor.$('conflictBody').textContent.length > 0, 2000);
  const body = editor.$('conflictBody');
  const radios = [...body.querySelectorAll('input[type=radio][data-field="quantity"]')];
  assert.deepEqual(radios.map(input => input.value).sort(), ['current', 'incoming'], '수량 필드 라디오 없음');
  assert.match(body.textContent, /기준/);
  assert.match(body.textContent, /4/);
  assert.match(body.textContent, /3/);
  assert.doesNotMatch(body.textContent, /삭제됨/, 'S2 를 삭제로 표시');
  radios.find(input => input.value === 'incoming').checked = true;
  editor.click(editor.$('conflictApply'));
  assert.ok(await waitFor(() => !Object.keys(storage.data.draft.openConflicts || {}).length, 3000), '편집기 필드 해결이 적용되지 않음');
  assert.equal(itemOf(storage, 'glue').quantity, 3);
  editor.close();
  const files = await exportFiles(storage);
  assert.equal(files.length, 1, '해결 뒤에도 Excel 차단');
  const rows = files[0].rows.slice(1);
  assert.deepEqual(rows.map(row => [row[0], row[3], row[4]]), [['[테스트] 풀', 3, 3000], ['배송비', 1, 2500]], 'Excel 행·수량·단가');
});

// ================================ D. Excel ================================
test('D3P2-EXCEL-EXCLUDED: 제외 품목만 있고 S1·S2 가 없으면 Excel 은 만들어지고 제외 품목 행·금액은 빠진다', async () => {
  const { storage, DS } = await firstImport(AB(true), ['a', 'b']);
  await importAt(storage, DS, AB(false), ['n1', 'n2'], 1, 'uncheck');
  const files = await exportFiles(storage);
  assert.equal(files.length, 1, '제외 품목만으로 Excel 차단');
  assert.deepEqual(files[0].rows.slice(1).map(row => row[0]), ['[테스트] 상품A', '배송비']);
});

// ================================ held·updated 수치 일치(승인 조건) ================================
test('D3P2-RESULT-COUNTS: held·updated 는 실제 영속 결과(S1 기록에만 둔 새 품목 수·값을 갱신한 기존 품목 수)와 같고, 재전송·응답 회수에서 같은 수치', async () => {
  const html = (seqC, price) => eCart(eSeller([eItem({ seq: 2601, product: 7601, name: '[테스트] 하나', price }), eItem({ seq: 2602, product: 7602, name: '[테스트] 둘', price }), eItem({ seq: seqC, product: 7603, name: '[테스트] 셋' })]));
  const { storage, DS } = await firstImport(html(2603, '1,000'), ['one', 'two', 'three']);
  const op = importOp(cart(html(2604, '1,100'), ['n1', 'n2', 'n3']), { at: at(1), tag: 'counts', baseSeq: storage.data.draft.seq });
  const result = await submit(storage, DS, op);
  const heldPersisted = allGroups(storage).reduce((sum, group) => sum + group.incoming.length, 0);
  const updatedPersisted = (storage.data.draft.items || []).filter(item => item.provenance?.requestId === op.requestId && storage.data.draft.born[item.id] < storage.data.draft.seq).length;
  assert.deepEqual([result.held, result.updated], [heldPersisted, updatedPersisted], '결과 수치가 영속 결과와 다름');
  assert.deepEqual([result.held, result.updated], [1, 2]);
  const again = await submit(storage, DS, clone(op));
  assert.deepEqual([again.status, again.held, again.updated], ['duplicate', 1, 2]);
  const projected = U.resultDetails(clone(storage.data.draft.opResults[op.requestId]), { opType: 'import', status: 'applied', requestId: op.requestId });
  assert.deepEqual([projected.ok, projected.details?.held, projected.details?.updated], [true, 1, 2]);
});
test('D3P2-RESULT-WRITE-FAIL: draft 쓰기가 실패하면 결과 수치가 기록되거나 성공으로 응답되지 않고, 재처리 뒤 한 번만 같은 수치로 기록된다', async () => {
  const html = seqB => eCart(eSeller([eItem({ seq: 2701, product: 7701, name: '[테스트] 가' }), eItem({ seq: seqB, product: 7702, name: '[테스트] 나' })]));
  const { storage, DS } = await firstImport(html(2702), ['ga', 'na']);
  let failed = 0;
  let seen = null;
  storage.failWhen = value => { if (value.draft && failed === 0) { failed++; seen = clone(storage.data.draft.opResults || {}); return true; } return false; };
  const op = importOp(cart(html(2703), ['n1', 'n2']), { at: at(1), tag: 'wf', baseSeq: storage.data.draft.seq });
  const first = await Promise.race([DS.submit(op).then(clone, () => null), sleep(400).then(() => 'pending')]);
  assert.ok(failed === 1, '전제: 실패 주입');
  assert.equal(seen[op.requestId], undefined, '실패 순간 결과가 저장되어 있음');
  if (first && first !== 'pending') assert.ok(first.status !== 'applied' || storage.data.draft.done?.[op.requestId], '쓰기 실패인데 성공 응답');
  storage.failWhen = null;
  await settle(storage);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  const result = storage.data.draft.opResults[op.requestId];
  assert.deepEqual([result.status, result.held, result.updated], ['applied', 1, 1]);
  assert.equal(storage.keys('draftIdentityReview:').length, 1);
});

// ================================ Codex baae092 보완(M-D3P2-1·M-D3P1-5 잔여·M-D3P2-2·M-D3P2-3) ================================
// M-D3P2-1: excluded 정확 형식 { reason:'unchecked', since:정수(≥0), requestId:비어 있지 않은 문자열 } 만 정상. 손상 excluded 는 조용히 Excel 에서 빼지 않고 Excel 차단.
const CORRUPT_EXCLUDED = [true, 'unchecked', { reason: 'other', since: 1, requestId: 'r' }, { reason: 'unchecked', since: '1', requestId: 'r' }, { reason: 'unchecked', since: -1, requestId: 'r' }, { reason: 'unchecked', since: 1, requestId: '' }, { reason: 'unchecked', since: 1, requestId: 'r', extra: 1 }, { reason: 'unchecked', since: 1 }];
test('D3P2-EXCLUDED-SCHEMA (M-D3P2-1): 정확 형식만 정상 제외 — 손상 excluded 는 정규화에서 버리지 않고, exportRows·inspect 가 조용히 빼지 않는다', () => {
  const valid = { reason: 'unchecked', since: 3, requestId: 'r1-x' };
  assert.equal(U.isExcludedRecord(valid), true);
  const row = excluded => ({ id: 'x', selected: true, name: '[테스트] 제외 대상', option: 'EA', quantity: 1, totalPrice: 1000, source: MALL, url: '', ...(excluded === undefined ? {} : { excluded }) });
  assert.deepEqual(U.exportRows([row(valid)]).slice(1), [], '정상 제외 품목이 Excel 행에 들어감');
  for (const bad of CORRUPT_EXCLUDED) {
    assert.equal(U.isExcludedRecord(bad), false, `${JSON.stringify(bad)} 를 정상으로 봄`);
    assert.deepEqual(U.normalizeItem(row(bad)).excluded, bad, `${JSON.stringify(bad)}: 정규화가 손상 값을 버리거나 바꿈(조용한 활성화)`);
    assert.deepEqual(U.exportRows([row(bad)]).slice(1).map(r => r[0]), ['[테스트] 제외 대상'], `${JSON.stringify(bad)}: 손상 제외가 Excel 행에서 조용히 빠짐`);
    assert.ok(U.inspect([{ ...row(bad), totalPrice: 0 }]).errors.length > 0, `${JSON.stringify(bad)}: 손상 제외 품목의 출력 검사를 건너뜀`);
  }
});
for (const [label, bad] of [['TRUE', true], ['SINCE-STRING', { reason: 'unchecked', since: '1', requestId: 'r' }], ['EXTRA-KEY', { reason: 'unchecked', since: 1, requestId: 'r', extra: 1 }]]) {
  test(`D3P2-EXCLUDED-CORRUPT-EXCEL [${label}] (M-D3P2-1): 손상 excluded 품목이 있으면 Excel 을 만들지 않는다(fail-closed), 정상 제외만 있으면 만든다`, async () => {
    const base = [{ id: 'ok', selected: true, name: '[테스트] 정상', option: 'EA', quantity: 1, totalPrice: 1000, source: MALL, url: '' }];
    const corrupt = createStorage(seedDraft([...base, { id: 'bad', selected: true, name: '[테스트] 손상 제외', option: 'EA', quantity: 1, totalPrice: 500, source: MALL, url: '', excluded: bad }]));
    assert.equal((await exportFiles(corrupt)).length, 0, '손상 excluded 인데 Excel 생성');
    const fine = createStorage(seedDraft([...base, { id: 'ex', selected: true, name: '[테스트] 정상 제외', option: 'EA', quantity: 1, totalPrice: 500, source: MALL, url: '', excluded: { reason: 'unchecked', since: 1, requestId: 'r1-x' } }]));
    const files = await exportFiles(fine);
    assert.equal(files.length, 1, '정상 제외만 있는데 Excel 차단');
    assert.deepEqual(files[0].rows.slice(1).map(r => r[0]), ['[테스트] 정상']);
  });
}
test('D3P2-EXCLUDED-CORRUPT-IMPORT (M-D3P2-1): 손상 excluded 품목은 가져오기가 복원·대응·변경하지 않는다', async () => {
  const { storage, DS } = await firstImport(AB(true), ['a', 'b']);
  const draft = clone(storage.data.draft);
  draft.items.find(item => item.id === 'b').excluded = { reason: 'unchecked', since: 'x', requestId: 'r' };
  await storage.set({ draft });
  const before = itemOf(storage, 'b');
  // M-81-1(Codex 81e2fbb) 반영: 손상 excluded 가 있는 쇼핑몰의 가져오기는 보존(requestOnly)되므로 apply 경로 전제(importAt)를 쓰지 않고 제출만 한다 — 단언(b 불변)은 그대로
  const op = importOp(cart(AB(true, '2,200'), ['m1', 'm2']), { at: at(1), tag: 'corrupt', baseSeq: storage.data.draft.seq });
  await Promise.race([DS.submit(op).catch(() => null), sleep(800)]);
  assert.deepEqual(itemOf(storage, 'b'), before, '손상 excluded 품목이 복원·변경됨');
});

// M-D3P1-5 잔여: incoming 원소 구조, 의미상 빈 묶음, candidate itemId 중복 → 손상(그 쇼핑몰 대응 보류)
async function seedGroups(storage, groups) {
  const rid = 'r1-seeded-s1b';
  const gen = 's256:seededgen2';
  const draft = clone(storage.data.draft);
  draft.openIdentityReviews = { ...(draft.openIdentityReviews || {}), [rid]: { gen, createdSeq: draft.seq, mall: MALL } };
  await storage.set({ draft, [`draftIdentityReview:${rid}:${gen}`]: { id: rid, gen, creator: rid, createdSeq: draft.seq, mall: MALL, reason: 'multi', createdAt: '', groups } });
}
const cand = itemId => ({ itemId, current: null, currentRev: 1 });
const inc = name => ({ id: 'i', selected: true, name, option: 'EA', quantity: 1, totalPrice: 1, unitPrice: 1, source: MALL, url: '' });
for (const [label, groups] of [
  ['INCOMING-NOT-OBJECT', [{ groupKey: 'k', reason: 'key-changed', incoming: [7], candidates: [cand('a')] }]],
  ['INCOMING-NO-NAME', [{ groupKey: 'k', reason: 'key-changed', incoming: [{ id: 'i' }], candidates: [cand('a')] }]],
  ['BOTH-EMPTY', [{ groupKey: 'k', reason: 'removal-unconfirmed', incoming: [], candidates: [] }]],
  ['KEY-CHANGED-NO-INCOMING', [{ groupKey: 'k', reason: 'key-changed', incoming: [], candidates: [cand('a')] }]],
  ['COUNT-MISMATCH-NO-CANDIDATE', [{ groupKey: 'k', reason: 'count-mismatch', incoming: [inc('x')], candidates: [] }]],
  ['REMOVAL-NO-CANDIDATE', [{ groupKey: 'k', reason: 'removal-unconfirmed', incoming: [inc('x')], candidates: [] }]],
  ['DUP-ITEMID-IN-GROUP', [{ groupKey: 'k', reason: 'removal-unconfirmed', incoming: [], candidates: [cand('a'), cand('a')] }]],
  ['DUP-ITEMID-ACROSS', [{ groupKey: 'k', reason: 'removal-unconfirmed', incoming: [], candidates: [cand('a')] }, { groupKey: 'k2', reason: 'removal-unconfirmed', incoming: [], candidates: [cand('a')] }]]
]) {
  test(`D3P2-S1-GROUPS-STRICT [${label}] (M-D3P1-5 잔여): 의미상 비었거나 구조가 어긋난 열린 S1 묶음은 손상 — 그 쇼핑몰 대응 보류(요청 보존·효과 0)`, async () => {
    assert.equal(U.isIdentityGroups(groups), false, '손상 묶음을 정상으로 봄');
    const html = price => eCart(eSeller([eItem({ seq: 2801, product: 7801, name: '[테스트] 엄격', price })]));
    const { storage, DS } = await firstImport(html('3,000'), ['s']);
    await seedGroups(storage, groups);
    const seq = storage.data.draft.seq;
    const op = importOp(cart(html('3,300'), ['n']), { at: at(1), tag: 'strict', baseSeq: seq });
    await Promise.race([DS.submit(op).then(clone, () => null), sleep(800)]);
    assert.equal(storage.data.draft.seq, seq, '손상 묶음인데 적용됨');
    assert.equal(storage.data.draft.done?.[op.requestId], undefined);
    assert.ok(storage.data[`draftOp:${op.requestId}`], '대기 요청이 지워짐');
  });
}
test('D3P2-S1-GROUPS-STRICT 대조: 실제 대응이 만드는 묶음(사유별 정상 조건)은 모두 정상 형식이다', async () => {
  for (const groups of [
    [{ groupKey: 'k', reason: 'removal-unconfirmed', incoming: [], candidates: [cand('a')] }],
    [{ groupKey: 'k', reason: 'legacy-unmatched', incoming: [], candidates: [cand('a')] }],
    [{ groupKey: 'k', reason: 'shipping-group', incoming: [], candidates: [cand('a')] }],
    [{ groupKey: 'k', reason: 'origin-product-missing', incoming: [inc('x')], candidates: [] }],
    [{ groupKey: 'k', reason: 'key-changed', incoming: [inc('x')], candidates: [cand('a')] }, { groupKey: 'k2', reason: 'removal-unconfirmed', incoming: [], candidates: [cand('b')] }]
  ]) assert.equal(U.isIdentityGroups(groups), true, JSON.stringify(groups));
  const { storage, DS } = await firstImport(eCart(eSeller([eItem({ seq: 2901, product: 7901, name: '[테스트] 하나' }), eItem({ seq: 2902, product: 7902, name: '[테스트] 둘' })])), ['one', 'two']);
  await importAt(storage, DS, eCart(eSeller([eItem({ seq: 2903, product: 7901, name: '[테스트] 하나' })])), ['n'], 1, 'make-s1');
  for (const { detail } of openS1(storage)) assert.equal(U.isIdentityGroups(detail.groups), true, '실제 S1 상세가 엄격 판별을 통과하지 못함');
});

// M-D3P2-2: updated 에 같은 회차의 체크 해제(excluded) 전환 품목 수 포함 — 영속 결과·재전송·응답 회수 일치
test('D3P2-UPDATED-INCLUDES-EXCLUDED (M-D3P2-2): updated = 값 갱신 + 같은 회차 제외 전환 품목 수, 영속 결과(이번 seq 로 바뀐 기존 품목 수)와 같고 재전송·응답 회수에서 같다', async () => {
  const html = (bChecked, cSeq, price) => eCart(eSeller([eItem({ seq: 3001, product: 8001, name: '[테스트] 가', price }), eItem({ seq: 3002, product: 8002, name: '[테스트] 나', checked: bChecked }), eItem({ seq: cSeq, product: 8003, name: '[테스트] 다' })]));
  const { storage, DS } = await firstImport(html(true, 3003, '1,000'), ['ga', 'na', 'da']);
  const op = importOp(cart(html(false, 3004, '1,100'), ['n1', 'n2', 'n3']), { at: at(1), tag: 'upd', baseSeq: storage.data.draft.seq });
  const result = await submit(storage, DS, op);
  assert.ok(itemOf(storage, 'na').excluded, '전제: 제외 전환');
  const seq = storage.data.draft.seq;
  const changedExisting = (storage.data.draft.items || []).filter(item => storage.data.draft.revs[item.id] === seq && storage.data.draft.born[item.id] < seq).map(item => item.id).sort();
  assert.deepEqual(changedExisting, ['ga', 'na'], '전제: 이번 회차에 바뀐 기존 품목');
  assert.deepEqual([result.reviewId, result.held, result.updated], [op.requestId, 1, changedExisting.length], 'updated 에 제외 전환이 빠짐');
  const again = await submit(storage, DS, clone(op));
  assert.deepEqual([again.status, again.held, again.updated], ['duplicate', 1, 2]);
  const projected = U.resultDetails(clone(storage.data.draft.opResults[op.requestId]), { opType: 'import', status: 'applied', requestId: op.requestId });
  assert.deepEqual([projected.ok, projected.details?.held, projected.details?.updated], [true, 1, 2]);
});

// M-D3P2-3: 편집기 S2 묶음 선택은 주 필드와 종속 필드(totalPrice+shipping, quantity+quantityStatus)의 base/current/incoming 을 모두 보여 주고 함께 바뀜을 안내
test('D3P2-S2-EDITOR-UNIT (M-D3P2-3): 배송비 금액과 상태가 함께 다른 S2 는 한 선택(금액) 안에 상태의 기준·현재·장바구니 값도 보여 주고 함께 바뀐다고 안내한다', async () => {
  const { storage, DS } = await firstImport(shipCart(), ['p']);
  const ship = shippingRows(storage)[0];
  await edit(storage, DS, ship.id, { totalPrice: 0, shipping: { ...ship.shipping, status: 'free', confirmedByUser: true } });
  await importAt(storage, DS, shipCart(), ['n'], 1, 'unit');
  const entry = conflictRecords(storage).flatMap(record => record.items).find(e => e.itemId === ship.id);
  assert.deepEqual(Object.keys(entry?.fields || {}).sort(), ['shipping', 'totalPrice'], '전제: 금액·상태 S2');
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictBody').textContent.length > 0, 2000);
  const body = editor.$('conflictBody');
  assert.deepEqual([...body.querySelectorAll('input[type=radio][data-field]')].map(input => input.dataset.field).sort(), ['totalPrice', 'totalPrice'], '종속 필드에 별도 선택이 생김');
  const text = body.textContent;
  assert.match(text, /배송비 상태/, '종속 필드(배송비 상태) 표시 없음');
  assert.match(text, /무료배송/, '현재 상태 값 없음');
  assert.match(text, /유료/, '장바구니 상태 값 없음');
  assert.match(text, /함께/, '한 선택이 둘을 함께 바꾼다는 안내 없음');
  editor.close();
});

// Codex 81e2fbb M-81-1: 손상 excluded 품목이 있는 쇼핑몰의 새 형식 가져오기는 대응·추가 없이 요청 보존(같은 상품이 새 품목으로 중복 추가되지 않음)
test('D3P2-EXCLUDED-CORRUPT-HOLD (M-81-1): 가져오는 쇼핑몰에 손상 excluded 품목이 있으면 같은 상품을 새 품목으로 추가하지 않고 요청을 보존한다(draft·done 무변경)', async () => {
  const { storage, DS } = await firstImport(AB(true), ['a', 'b']);
  const draft = clone(storage.data.draft);
  draft.items.find(item => item.id === 'b').excluded = { reason: 'unchecked', since: 'x', requestId: 'r' };
  await storage.set({ draft });
  const before = clone(storage.data.draft);
  const op = importOp(cart(AB(true, '2,200'), ['m1', 'm2']), { at: at(1), tag: 'corrupt-hold', baseSeq: storage.data.draft.seq });
  const result = await Promise.race([DS.submit(op).then(clone, () => null), sleep(800).then(() => 'pending')]);
  assert.notEqual(result?.status, 'applied', `손상 excluded 가 있는데 적용됨 ${JSON.stringify(result)}`);
  assert.ok(!products(storage).some(item => item.id === 'm2' || (item.id !== 'b' && item.name === '[테스트] 상품B')), '같은 상품이 새 품목으로 중복 추가됨');
  assert.deepEqual(clone(storage.data.draft.items), before.items, '품목이 바뀜');
  assert.equal(storage.data.draft.seq, before.seq, 'seq 가 바뀜(효과)');
  assert.equal(storage.data.draft.done?.[op.requestId], undefined, '완료 기록이 생김');
  assert.ok(storage.data[`draftOp:${op.requestId}`], '대기 요청이 지워짐');
});
test('D3P2-EXCLUDED-CORRUPT-HOLD 대조 (M-81-1): 다른 쇼핑몰의 손상 excluded 품목은 이 쇼핑몰 가져오기를 막지 않는다', async () => {
  const storage = createStorage(seedDraft([{ id: 'g', selected: true, name: '[테스트] G 품목', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '', excluded: true }]));
  const { DS } = await firstImport(AB(true), ['a', 'b'], storage);
  await importAt(storage, DS, AB(true, '2,200'), ['m1', 'm2'], 1, 'other-mall');
  assert.equal(itemOf(storage, 'b').totalPrice, 2200);
  assert.equal(itemOf(storage, 'g').excluded, true, '다른 쇼핑몰 손상 값이 바뀜');
});

// D3-Q1 시드 분리 준비(2026-12-04 승인): 일부 확인 필요(S1)가 있어도 실제로 추가한 품목이 있으면 기존 성공 문구("N개 품목을 저장했습니다")를 유지하고 확인 안내를 덧붙인다
test('D3P2-POPUP-PARTIAL-SAVED: 대응 S1 이 있어도 추가한 품목이 있으면 "N개 품목을 저장했습니다"와 확인 안내를 함께 표시한다(전부 보류·추가 0 은 기존 규칙)', async () => {
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, mall: MALL, items: [] }, { url: ELEVENST.url });
  const base = { status: 'applied', requestId: 'r', conflictKey: null, conflicts: [], added: 2, skipped: 0, reviewId: 'r', held: 0, updated: 1 };
  const text = popup.window.terminalMessage(base).text;
  assert.match(text, /^2개 품목을 저장했습니다/, '추가한 품목의 저장 문구가 없음');
  assert.match(text, /기존 품목 1개/, '갱신 수 안내 없음');
  assert.match(text, /편집기에서 확인/, '확인 안내 없음');
  const zero = popup.window.terminalMessage({ ...base, added: 0 }).text;
  assert.doesNotMatch(zero, /^0개 품목을 저장했습니다/);
  popup.close();
});
