// P2-2d3 1차(d3-2 품목 대응·3자 비교·legacy 승격) — 사용자 승인 2026-12-04 범위의 합성 데이터 시험.
// 근거: docs/storage-design.md §13-6·§13-8·§13-15·§14-7-26 3·4·6절, docs/release-gate/2026-12-04-s1-discard-d3-gate.md §2(결정 A·B).
// 모든 장바구니는 합성 11번가 DOM(실제 추출기 elevenst.js 로 판독)이고 실제 사이트·개인 정보는 쓰지 않는다.
// 관측 간격은 요청의 extractedAt 을 직접 정해 B③ apply 경로(≥ 1,200ms)를 보장한다(실시간 대기 없음).
// 1차 범위 밖(이 파일이 기대하지 않음): excluded(체크 해제 제외)·SI2/SI4·S2/S1 해결·배송 그룹 승계(d3-4·d3-5·P2-2e).
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST, loadUtils } = require('./helpers/dom');
const { createStorage, openPopup, seedDraft, waitFor } = require('./helpers/editor-page');

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
// 합성 11번가 행: seq(장바구니 줄 번호)·product(/products/<번호>)·seller(price_box 키)·option(옵션 원문)·qty·price·checked
const eItem = ({ seq, product, name, price = '3,000', seller = 's1', option = '', qty = 1, checked = true }) => `<li class="prd_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='{"basket_sequence":"${seq}","content_name":"${name}"}'>${name}</a></div>
    ${option ? `<div class="prd_option"><span class="option_txt">${option}</span></div>` : ''}
    <input class="input_count_modify" name="qty_${seq}" value="${qty}" data-log-body='{"basket_sequence":"${seq}","order_quantity":"${qty}"}'>
    <div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div></li>`;
const eSeller = (items, seller = 's1') => `<div class="seller_box"><ul>${items.join('')}</ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">2,500원</span></div></div>`;
const eCart = (...sellers) => page(sellers.join(''));

const MALL = '11번가';
const T0 = Date.now() - 3 * 3600000;
const SEEN_FIELDS = ['product', 'variant', 'seller', 'line', 'occ'];
const seenOf = items => items.filter(item => !item.shipping && item.name !== '배송비' && item.origin)
  .map(item => ({ origin: Object.fromEntries(SEEN_FIELDS.map(f => [f, item.origin[f] ?? null])), selected: item.selected !== false }));
// 합성 추출 결과(ids: 상품 행 순서대로 고정 id)
function cart(html, ids = []) {
  const ex = extract(html, ELEVENST);
  ex.items.filter(item => item.name !== '배송비').forEach((item, index) => { if (ids[index]) item.id = ids[index]; });
  return ex;
}
// 계약 형식(§14-7-26 2절) 완전 판독 요청 — 팝업 생산자와 같은 필드(items=선택 품목, seen=선택·미선택 전체 식별 필드)
function importOp(ex, { at, tag, baseSeq }) {
  return {
    type: 'import', source: 'popup', mall: MALL, baseSeq, requestId: `r1-${at.toString(36)}-${tag}`, createdAt: new Date(at + 300).toISOString(),
    items: clone(ex.items.filter(item => item.selected)), coverage: clone(ex.coverage), extractedAt: new Date(at).toISOString(),
    seen: seenOf(ex.items), complete: ex.coverage?.complete === true
  };
}
const at = k => T0 + k * 2000; // 관측 간격 2초(B③ apply)
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0);
async function client(storage) { const popup = await openPopup(storage, { ok: true, mall: MALL, items: [] }, { url: ELEVENST.url }); return popup.window.DraftStore; }
async function submit(storage, DS, op) { const result = await DS.submit(op); await settle(storage); return clone(result); }
const products = storage => (storage.data.draft?.items || []).filter(item => item.source === MALL && !item.shipping);
const itemOf = (storage, id) => clone((storage.data.draft?.items || []).find(item => item.id === id));
const openS1 = storage => Object.entries(storage.data.draft?.openIdentityReviews || {}).map(([id, pointer]) => ({ id, pointer, detail: storage.data[`draftIdentityReview:${id}:${pointer?.gen}`] }));
const groupsOf = detail => (Array.isArray(detail?.groups) ? detail.groups : []);
const allGroups = storage => openS1(storage).flatMap(entry => groupsOf(entry.detail));
const conflictRecords = storage => storage.keys('draftConflict:').map(key => storage.data[key]);
const resultOf = (storage, op) => storage.data.draft.opResults?.[op.requestId];
const applyPath = (storage, op) => { const r = resultOf(storage, op); return r?.status === 'applied' && !r.unchanged && r.observation === undefined && r.importStatus === undefined; };
// 편집기 저장과 같은 patch 요청(사용자 입력)
async function edit(storage, DS, id, fields) {
  const current = itemOf(storage, id);
  const { provenance, ...item } = current;
  const result = await submit(storage, DS, { type: 'patch', source: 'editor', changes: [{ id, baseRev: storage.data.draft.revs[id], item: { ...item, ...fields } }] });
  assert.equal(result.status, 'applied', `전제: 편집 저장 ${JSON.stringify(result)}`);
}
async function firstImport(html, ids, storage = createStorage()) {
  const DS = await client(storage);
  const op = importOp(cart(html, ids), { at: at(0), tag: 'first', baseSeq: storage.data.draft?.seq ?? 0 });
  assert.equal((await submit(storage, DS, op)).status, 'applied', '전제: 첫 가져오기 적용');
  return { storage, DS };
}

// ================================ 순수 함수 계약(대응 4분류) ================================
test('D3P1-PLAN-PURE: reconcilePlan 은 variant(옵션)·seller 만 다른 상품을 대응하지 않고, 같은 원본 1:1 은 유일 대응한다', () => {
  const U = loadUtils();
  const o = (product, variant, seller, line, occ = 1) => ({ product, variant, seller, line, occ });
  const ex = (id, origin, user = null) => ({ id, origin, user, open: false, excluded: false });
  // variant 만 다름 → 대응 없음(추가·사라짐 후보), 2차 후보도 아님
  assert.deepEqual(U.reconcilePlan({ existing: [ex('a', o('p1', '빨강', 'S', null))], incoming: [{ origin: o('p1', '파랑', 'S', null) }] }), { pairs: [], reviews: [], added: [0], missing: ['a'] });
  // seller 값만 다름(양쪽 있음) → 증거 부족(key-changed)
  const changed = U.reconcilePlan({ existing: [ex('a', o('p1', '', 'S1', null))], incoming: [{ origin: o('p1', '', 'S2', null) }] });
  assert.deepEqual(changed.reviews.map(r => r.reason), ['key-changed']);
  assert.deepEqual(changed.pairs, []);
  // 같은 원본 → 유일 대응
  assert.deepEqual(U.reconcilePlan({ existing: [ex('a', o('p1', '', 'S', 'L1'))], incoming: [{ origin: o('p1', '', 'S', 'L1') }] }).pairs, [{ id: 'a', index: 0 }]);
  // 입력을 바꾸지 않는다(순수 함수)
  const input = { existing: [ex('a', o('p1', '', null, null)), ex('b', o('p1', '', null, null), 'BOX')], incoming: [{ origin: o('p1', '', null, null, 1) }, { origin: o('p1', '', null, null, 2) }] };
  const copy = clone(input);
  assert.deepEqual(U.reconcilePlan(input).reviews.map(r => r.reason), ['order-unstable']);
  assert.deepEqual(input, copy);
});

// ================================ 같은 장바구니 다시 가져오기 ================================
test('D3P1-SAME-CART: 같은 장바구니를 다시 가져오면 id·규격(BOX)·생성 기록이 유지되고 장바구니 값만 반영되며 S1·S2·충돌이 없다', async () => {
  const html = price => eCart(eSeller([eItem({ seq: 101, product: 5101, name: '[테스트] 볼펜', price }), eItem({ seq: 102, product: 5102, name: '[테스트] 공책' })]));
  const { storage, DS } = await firstImport(html('3,000'), ['pen', 'note']);
  await edit(storage, DS, 'pen', { option: 'BOX' });
  const born = clone(storage.data.draft.born);
  const creation = itemOf(storage, 'pen').provenance.creation;
  const op = importOp(cart(html('3,500'), ['x1', 'x2']), { at: at(1), tag: 'again', baseSeq: storage.data.draft.seq });
  assert.equal((await submit(storage, DS, op)).status, 'applied');
  assert.ok(applyPath(storage, op), '전제: 대응(apply) 경로');
  assert.deepEqual(products(storage).map(item => ({ id: item.id, option: item.option, totalPrice: item.totalPrice })).sort((a, b) => a.id.localeCompare(b.id)),
    [{ id: 'note', option: 'EA', totalPrice: 3000 }, { id: 'pen', option: 'BOX', totalPrice: 3500 }], 'id·규격 유지 + 장바구니 값 반영');
  const pen = itemOf(storage, 'pen');
  assert.equal(pen.extracted.totalPrice, 3500, '충돌 없는 대응은 기준선(extracted)을 새 관측으로 갱신');
  assert.deepEqual(pen.provenance.creation, creation, '생성 기록(creation) 보존');
  assert.equal(pen.provenance.requestId, op.requestId, '관측 provenance 갱신');
  assert.equal(storage.data.draft.born.pen, born.pen, 'born 유지');
  assert.equal(storage.data.draft.revs.pen, storage.data.draft.seq, 'rev = 이번 적용 seq');
  assert.deepEqual(openS1(storage), []);
  assert.deepEqual(conflictRecords(storage), []);
  assert.deepEqual(Object.keys(storage.data.draft.openConflicts || {}), []);
  assert.ok(!products(storage).some(item => item.id === 'x1' || item.id === 'x2'), '새 id 로 추가됨(교체)');
  assert.equal((storage.data.draft.metaTombstone || {}).pen, undefined, '대응 품목에 삭제 기록(교체)이 생김');
});

test('D3P1-LINE-CHANGED: 장바구니 줄 번호(basket_sequence)가 바뀌면 조용히 교체하지 않고 S1(key-changed) — 기존 품목 바이트 그대로, 새 품목은 S1 기록에만', async () => {
  const { storage, DS } = await firstImport(eCart(eSeller([eItem({ seq: 201, product: 5201, name: '[테스트] 색연필' })])), ['old']);
  await edit(storage, DS, 'old', { option: 'BOX' });
  const before = itemOf(storage, 'old');
  const revBefore = storage.data.draft.revs.old;
  const op = importOp(cart(eCart(eSeller([eItem({ seq: 202, product: 5201, name: '[테스트] 색연필' })])), ['new']), { at: at(1), tag: 'line', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op), '전제: 대응(apply) 경로');
  assert.deepEqual(itemOf(storage, 'old'), before, '기존 품목이 바뀜');
  assert.equal(storage.data.draft.revs.old, revBefore);
  assert.deepEqual(products(storage).map(item => item.id), ['old'], '새 품목이 목록에 들어감');
  const s1 = openS1(storage);
  assert.equal(s1.length, 1, 'S1 열린 표식 하나');
  assert.equal(s1[0].id, op.requestId, 'reviewId = 요청 id');
  assert.equal(s1[0].detail?.reason, 'key-changed', '단일 묶음이면 최상위 사유 = 묶음 사유');
  const [group] = groupsOf(s1[0].detail);
  assert.equal(group.reason, 'key-changed');
  assert.deepEqual(group.candidates.map(c => c.itemId), ['old']);
  assert.equal(group.candidates[0].currentRev, revBefore);
  assert.deepEqual(group.incoming.map(item => item.origin.line), ['basket:202'], '새 품목 원문 보존');
  assert.deepEqual(clone(s1[0].detail.incoming), clone(group.incoming), '단일 묶음이면 최상위 incoming 도 같은 값');
  assert.deepEqual(s1[0].pointer, { gen: s1[0].detail.gen, createdSeq: s1[0].detail.createdSeq, mall: MALL }, '포인터는 B② 형식');
  assert.deepEqual(conflictRecords(storage), [], '충돌 기록이 아니라 S1');
});

// ================================ seller·variant 만 다른 상품 ================================
test('D3P1-SELLER-ONLY-DIFF: 상품 번호·옵션이 같고 판매자만 다른 두 줄은 합치지 않고 따로 대응한다', async () => {
  const html = (a, b) => eCart(eSeller([eItem({ seq: 301, product: 5301, name: '[테스트] 지우개', seller: 'sa', price: a })], 'sa'), eSeller([eItem({ seq: 302, product: 5301, name: '[테스트] 지우개', seller: 'sb', price: b })], 'sb'));
  const { storage, DS } = await firstImport(html('1,000', '2,000'), ['ea', 'eb']);
  assert.deepEqual(products(storage).map(item => item.id).sort(), ['ea', 'eb'], '전제: 판매자만 다른 두 줄이 둘 다 저장');
  await edit(storage, DS, 'eb', { option: 'SET' });
  const op = importOp(cart(html('1,100', '2,200'), ['n1', 'n2']), { at: at(1), tag: 'seller', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  assert.deepEqual(products(storage).map(item => ({ id: item.id, option: item.option, totalPrice: item.totalPrice, seller: item.origin.seller })).sort((a, b) => a.id.localeCompare(b.id)), [
    // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): origin.seller 는 null — 두 줄은 줄 번호(basket:301/302)로 구분(SUPP-1)
    { id: 'ea', option: 'EA', totalPrice: 1100, seller: null },
    { id: 'eb', option: 'SET', totalPrice: 2200, seller: null }
  ]);
  assert.deepEqual(openS1(storage), []);
});

test('D3P1-VARIANT-ONLY-DIFF: 같은 상품·같은 판매자에서 옵션 원문만 다른 두 줄은 합치지 않고 각자 대응한다', async () => {
  const html = (a, b) => eCart(eSeller([eItem({ seq: 401, product: 5401, name: '[테스트] 티셔츠', option: '빨강', price: a }), eItem({ seq: 402, product: 5401, name: '[테스트] 티셔츠', option: '파랑', price: b })]));
  const { storage, DS } = await firstImport(html('5,000', '6,000'), ['red', 'blue']);
  assert.equal(products(storage).length, 2, '전제: 옵션만 다른 두 줄 저장');
  await edit(storage, DS, 'red', { option: 'BOX' });
  const op = importOp(cart(html('5,500', '6,600'), ['n1', 'n2']), { at: at(1), tag: 'variant', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  assert.deepEqual(products(storage).map(item => ({ id: item.id, option: item.option, optionText: item.optionText, totalPrice: item.totalPrice })).sort((a, b) => a.id.localeCompare(b.id)), [
    { id: 'blue', option: 'EA', optionText: '파랑', totalPrice: 6600 },
    { id: 'red', option: 'BOX', optionText: '빨강', totalPrice: 5500 }
  ]);
  assert.deepEqual(openS1(storage), []);
});

// ================================ 사용자 입력 3자 비교 ================================
test('D3P1-USER-EDITS: 사용자만 바꾼 품명·수량·규격은 유지하고 장바구니만 바뀐 금액은 반영한다(S2 없음)', async () => {
  const html = price => eCart(eSeller([eItem({ seq: 501, product: 5501, name: '[테스트] 풀', price })]));
  const { storage, DS } = await firstImport(html('3,000'), ['glue']);
  await edit(storage, DS, 'glue', { name: '[테스트] 풀(내 이름)', option: 'BOX', quantity: 2 });
  const op = importOp(cart(html('3,300'), ['n1']), { at: at(1), tag: 'edits', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  const glue = itemOf(storage, 'glue');
  assert.deepEqual({ name: glue.name, option: glue.option, quantity: glue.quantity, totalPrice: glue.totalPrice }, { name: '[테스트] 풀(내 이름)', option: 'BOX', quantity: 2, totalPrice: 3300 });
  assert.deepEqual(conflictRecords(storage), [], '사용자만 바꾼 필드는 충돌이 아님');
  assert.deepEqual(glue.extracted, { name: '[테스트] 풀', quantity: 1, quantityStatus: '', totalPrice: 3300 }, '기준선은 장바구니 관측값');
});

test('D3P1-S2-CONFLICT: 사용자 수량 4·장바구니 수량 3 → S2(import-update, base 1/current 4/incoming 3), 사용자 값 유지·비충돌 금액 반영·기준선 미전진, 정상 충돌 기록', async () => {
  const html = (qty, price) => eCart(eSeller([eItem({ seq: 601, product: 5601, name: '[테스트] 테이프', qty, price })]));
  const { storage, DS } = await firstImport(html(1, '3,000'), ['tape']);
  await edit(storage, DS, 'tape', { quantity: 4 });
  const op = importOp(cart(html(3, '9,000'), ['n1']), { at: at(1), tag: 's2', baseSeq: storage.data.draft.seq });
  const result = await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  const tape = itemOf(storage, 'tape');
  assert.deepEqual({ quantity: tape.quantity, totalPrice: tape.totalPrice }, { quantity: 4, totalPrice: 9000 }, '충돌 필드는 사용자 값, 비충돌 필드는 장바구니 값');
  assert.deepEqual(tape.extracted, { name: '[테스트] 테이프', quantity: 1, quantityStatus: '', totalPrice: 3000 }, 'S2 해결 전에는 기준선(extracted)을 전진하지 않음');
  const records = conflictRecords(storage);
  assert.equal(records.length, 1);
  const [record] = records;
  assert.equal(record.id, op.requestId);
  assert.equal(record.opType, 'import');
  const [entry] = record.items;
  assert.deepEqual(Object.keys(entry).sort(), ['currentRev', 'fields', 'itemId', 'kind', 'observed'], 'S2 항목 형식(§13-8)');
  assert.equal(entry.kind, 'import-update');
  assert.equal(entry.itemId, 'tape');
  assert.deepEqual(entry.fields, { quantity: { base: 1, current: 4, incoming: 3 } });
  assert.deepEqual(entry.observed, { name: '[테스트] 테이프', quantity: 3, quantityStatus: '', totalPrice: 9000 });
  assert.equal(entry.currentRev, storage.data.draft.revs.tape);
  assert.ok(storage.data.draft.openConflicts?.[op.requestId], 'S2 열린 표식(Excel 차단 근거)');
  assert.equal(result.conflictKey, `draftConflict:${op.requestId}`);
  assert.deepEqual(openS1(storage), [], 'S2 를 S1 로 섞음');
  const U = loadUtils();
  assert.equal(U.isRegularConflictRecord(record, op.requestId), true, 'S2 기록이 정상 충돌 기록으로 인정되지 않음(격리 위험)');
  assert.deepEqual(storage.keys('draftConflictReview:'), [], 'S2 기록이 검토 격리됨');
});

test('D3P1-S2-RECORD-STRICT: import-update 항목은 정해진 형식만 정상 — 허용 밖 키·필드·값 형식이 어긋나면 정상 기록이 아님', () => {
  const U = loadUtils();
  const entry = { itemId: 'x', kind: 'import-update', fields: { name: { base: null, current: 'A', incoming: 'B' }, totalPrice: { base: 1, current: 2, incoming: 3 } }, observed: { name: 'B', quantity: 1, quantityStatus: '', totalPrice: 3 }, currentRev: 4 };
  const record = items => ({ id: 'r', createdAt: 't', source: 'popup', requestId: 'r', opType: 'import', items });
  assert.equal(U.isRegularConflictRecord(record([entry]), 'r'), true);
  assert.equal(U.isRegularConflictRecord(record([{ ...entry, extra: 1 }]), 'r'), false, '허용 밖 키');
  assert.equal(U.isRegularConflictRecord(record([{ ...entry, fields: {} }]), 'r'), false, '빈 fields');
  assert.equal(U.isRegularConflictRecord(record([{ ...entry, fields: { option: { base: 'EA', current: 'BOX', incoming: 'EA' } } }]), 'r'), false, '사용자 필드(option)는 S2 대상 아님');
  assert.equal(U.isRegularConflictRecord(record([{ ...entry, fields: { totalPrice: { base: 1, current: 2 } } }]), 'r'), false, 'incoming 누락');
  assert.equal(U.isRegularConflictRecord(record([{ ...entry, fields: { totalPrice: { base: 1, current: '2', incoming: 3 } } }]), 'r'), false, '값 형식');
  assert.equal(U.isRegularConflictRecord(record([{ ...entry, observed: null }]), 'r'), false, 'observed 누락');
  assert.equal(U.isRegularConflictRecord(record([{ ...entry, currentRev: 'x' }]), 'r'), false, 'currentRev 형식');
  // 계획 B(사용자 승인 2026-12-04, §13-7 3): 편집기 저장 기록(patch)의 장바구니 값과의 충돌도 S2 — import·patch 기록에서만 정상
  assert.equal(U.isRegularConflictRecord({ ...record([entry]), opType: 'patch' }, 'r'), true, 'import-update 는 patch 기록에서도 정상(계획 B)');
  for (const opType of ['resolve', 'identity-resolve', 'restore-backup', undefined]) assert.equal(U.isRegularConflictRecord({ ...record([entry]), opType }, 'r'), false, `import-update 는 import·patch 기록에만(${opType})`);
});

test('D3P1-S2-RESOLVE-GUARD: S2(import-update) 기록에 기존 품목 단위 해결(incoming)이 와도 품목을 지우거나 바꾸지 않는다(필드 해결은 2차)', async () => {
  const html = (qty, price) => eCart(eSeller([eItem({ seq: 651, product: 5651, name: '[테스트] 클립', qty, price })]));
  const { storage, DS } = await firstImport(html(1, '3,000'), ['clip']);
  await edit(storage, DS, 'clip', { quantity: 4 });
  const op = importOp(cart(html(3, '9,000'), ['n1']), { at: at(1), tag: 's2g', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  const [record] = conflictRecords(storage);
  assert.ok(record, '전제: S2 기록');
  const before = clone(storage.data.draft.items);
  for (const choice of ['incoming', 'current']) {
    const result = await submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices: { clip: choice }, seenGen: record.gen });
    assert.notEqual(result.status, 'applied', `${choice}: 품목 단위 해결이 적용됨`);
    assert.deepEqual(clone(storage.data.draft.items), before, `${choice}: 품목이 바뀜(삭제 포함)`);
    assert.ok(storage.data.draft.openConflicts?.[record.id], `${choice}: S2 가 닫힘`);
    assert.deepEqual(conflictRecords(storage).map(r => clone(r.items)), [clone(record.items)], `${choice}: S2 기록이 바뀜`);
  }
});

test('D3P1-SHIPPING-EDIT-AFTER-READ: 팝업이 읽은 뒤 사용자가 고친 배송비 행은 다시 가져오기로 지우지 않고 충돌로 보존한다(배송 그룹 승계는 d3-5)', async () => {
  const { storage, DS } = await firstImport(eCart(eSeller([eItem({ seq: 701, product: 5701, name: '[테스트] 자' })])), ['ruler']);
  const baseSeq = storage.data.draft.seq;
  const ship = (storage.data.draft.items || []).find(item => item.source === MALL && item.shipping);
  assert.ok(ship, '전제: 배송비 행');
  await edit(storage, DS, ship.id, { totalPrice: 3000 });
  const op = importOp(cart(eCart(eSeller([eItem({ seq: 701, product: 5701, name: '[테스트] 자' })])), ['n1']), { at: at(1), tag: 'ship', baseSeq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  assert.equal(itemOf(storage, ship.id)?.totalPrice, 3000, '사용자가 고친 배송비 금액이 사라짐');
  assert.ok(conflictRecords(storage).some(record => record.items.some(entry => entry.itemId === ship.id && entry.kind === 'import-replace')), '배송비 수정분이 충돌로 보존되지 않음');
  assert.deepEqual(products(storage).map(item => item.id), ['ruler']);
});

// ================================ 이전 버전 품목(legacy) 승격 ================================
const legacy = (id, extra = {}) => ({ id, selected: true, name: '[테스트] 물풀', option: 'BOX', quantity: 1, totalPrice: 3000, source: MALL, url: '', ...extra });
test('D3P1-LEGACY-PROMOTE: URL 상품 번호·옵션이 서로 하나씩 맞는 이전 버전 품목은 id·규격 유지로 승격(origin·extracted 채움), S1·S2 없음', async () => {
  const storage = createStorage(seedDraft([legacy('lg', { url: 'https://www.11st.co.kr/products/5801' })]));
  const DS = await client(storage);
  const op = importOp(cart(eCart(eSeller([eItem({ seq: 801, product: 5801, name: '[테스트] 물풀' })])), ['n1']), { at: at(0), tag: 'promote', baseSeq: 0 });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  const item = itemOf(storage, 'lg');
  assert.deepEqual(products(storage).map(entry => entry.id), ['lg'], '승격 대신 새 품목 추가·교체');
  assert.equal(item.option, 'BOX');
  assert.equal(item.origin?.product, 'products:5801', 'origin 채움');
  assert.equal(item.origin?.line, 'basket:801');
  assert.deepEqual(item.extracted, { name: '[테스트] 물풀', quantity: 1, quantityStatus: '', totalPrice: 3000 }, '값이 같으면 기준선 채움');
  assert.deepEqual(openS1(storage), []);
  assert.deepEqual(conflictRecords(storage), []);
});

test('D3P1-LEGACY-BASE-NULL (결정 A): 승격 품목의 공용 필드가 장바구니 값과 다르면 덮어쓰지 않고 S2(base:null), 같은 필드는 그대로, 기준선은 해결 때', async () => {
  const storage = createStorage(seedDraft([legacy('lg', { url: 'https://www.11st.co.kr/products/5811', name: '[테스트] 내가 고친 이름', totalPrice: 3000 })]));
  const DS = await client(storage);
  const op = importOp(cart(eCart(eSeller([eItem({ seq: 811, product: 5811, name: '[테스트] 물풀', price: '3,200' })])), ['n1']), { at: at(0), tag: 'basenull', baseSeq: 0 });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  const item = itemOf(storage, 'lg');
  assert.deepEqual({ id: item.id, name: item.name, option: item.option, quantity: item.quantity, totalPrice: item.totalPrice }, { id: 'lg', name: '[테스트] 내가 고친 이름', option: 'BOX', quantity: 1, totalPrice: 3000 }, '사용자 값이 장바구니 값으로 덮어써짐');
  assert.equal(item.origin?.product, 'products:5811', '승격(origin) 자체는 됨');
  assert.equal(item.extracted, undefined, '기준선은 S2 해결 때 채움');
  const [record] = conflictRecords(storage);
  assert.ok(record, 'S2 기록 없음');
  const entry = record.items.find(e => e.itemId === 'lg');
  assert.equal(entry.kind, 'import-update');
  assert.deepEqual(entry.fields, { name: { base: null, current: '[테스트] 내가 고친 이름', incoming: '[테스트] 물풀' }, totalPrice: { base: null, current: 3000, incoming: 3200 } }, '다른 필드만 base:null 로 기록(같은 수량은 제외)');
  assert.deepEqual(openS1(storage), []);
});

test('D3P1-LEGACY-UNMATCHED: URL 근거가 없거나 하나씩 맞지 않는 이전 버전 품목은 그대로 두고 S1(legacy-unmatched), 미대응 새 품목은 목록이 아니라 같은 S1 에', async () => {
  const storage = createStorage(seedDraft([
    legacy('nourl'),
    legacy('dup1', { url: 'https://www.11st.co.kr/products/5821' }),
    legacy('dup2', { url: 'https://www.11st.co.kr/products/5821', option: 'SET' })
  ]));
  const before = clone(storage.data.draft.items);
  const DS = await client(storage);
  const op = importOp(cart(eCart(eSeller([eItem({ seq: 821, product: 5821, name: '[테스트] 물풀' }), eItem({ seq: 822, product: 5822, name: '[테스트] 새 상품' })])), ['n1', 'n2']), { at: at(0), tag: 'unmatched', baseSeq: 0 });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  for (const item of before) assert.deepEqual(itemOf(storage, item.id), item, `${item.id} 이 바뀜`);
  assert.deepEqual(products(storage).map(item => item.id).sort(), ['dup1', 'dup2', 'nourl'], '미대응 새 품목이 목록에 들어감');
  const group = allGroups(storage).find(g => g.reason === 'legacy-unmatched');
  assert.ok(group, 'S1(legacy-unmatched) 없음');
  assert.deepEqual(group.candidates.map(c => c.itemId).sort(), ['dup1', 'dup2', 'nourl']);
  assert.deepEqual(group.incoming.map(item => item.origin.product).sort(), ['products:5821', 'products:5822'], '미대응 새 품목 원문 보존');
  assert.deepEqual(conflictRecords(storage), []);
});

// ================================ 모호(복수 후보·증거 부족) ================================
test('D3P1-AMBIGUOUS: 줄 번호가 빠진 새 품목의 후보가 둘(A·C)이면 임의 대응 없이 S1(partial-not-unique) — 두 기존 품목 그대로, 새 품목은 S1 에만, 묶음 밖 정상 대응은 적용', async () => {
  const html = eCart(eSeller([eItem({ seq: 901, product: 5901, name: '[테스트] 가위' }), eItem({ seq: 902, product: 5901, name: '[테스트] 가위' }), eItem({ seq: 903, product: 5903, name: '[테스트] 칼', price: '1,000' })]));
  const { storage, DS } = await firstImport(html, ['a', 'c', 'knife']);
  const beforeA = itemOf(storage, 'a');
  const beforeC = itemOf(storage, 'c');
  const ex = cart(eCart(eSeller([eItem({ seq: 904, product: 5901, name: '[테스트] 가위', price: '3,300' }), eItem({ seq: 903, product: 5903, name: '[테스트] 칼', price: '1,100' })])), ['n1', 'n2']);
  const first = ex.items.find(item => item.id === 'n1');
  first.origin.line = null; first.origin.lineEvidence = 'none'; // 합성: 줄 번호를 읽지 못한 새 품목(2차 후보 A·C 둘)
  const op = importOp(ex, { at: at(1), tag: 'amb', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  assert.deepEqual(itemOf(storage, 'a'), beforeA, 'A 가 임의 대응·변경됨');
  assert.deepEqual(itemOf(storage, 'c'), beforeC, 'C 가 임의 대응·변경됨');
  assert.equal(itemOf(storage, 'knife').totalPrice, 1100, '모호 묶음 밖 정상 대응은 적용(M11)');
  assert.ok(!products(storage).some(item => item.id === 'n1'), '모호한 새 품목이 목록에 들어감');
  const group = allGroups(storage).find(g => g.reason === 'partial-not-unique');
  assert.ok(group, 'S1(partial-not-unique) 없음');
  assert.deepEqual(group.candidates.map(c => c.itemId).sort(), ['a', 'c']);
  assert.deepEqual(group.incoming.map(item => item.totalPrice), [3300]);
});

// ================================ 대응되지 않은 기존 품목(4절·결정 B) ================================
test('D3P1-UNMATCHED: 장바구니에 없는 기존 품목 — 읽은 뒤 수정(rev>baseSeq)은 import-replace 충돌로 보존(결정 B), 그 밖은 S1(removal-unconfirmed), 체크 해제는 삭제 없이 Excel 제외(2차 d3-4, 2026-12-04 승인으로 1차 임시 처리 대체)', async () => {
  const html = eCart(eSeller([
    eItem({ seq: 1001, product: 6001, name: '[테스트] 남는 상품' }), eItem({ seq: 1002, product: 6002, name: '[테스트] 고친 상품' }),
    eItem({ seq: 1003, product: 6003, name: '[테스트] 사라진 상품' }), eItem({ seq: 1004, product: 6004, name: '[테스트] 체크 해제 상품' })
  ]));
  const { storage, DS } = await firstImport(html, ['stay', 'edited', 'gone', 'unchecked']);
  const baseSeq = storage.data.draft.seq;
  await edit(storage, DS, 'edited', { option: 'BOX' }); // 팝업이 읽은 뒤 수정
  const before = { gone: itemOf(storage, 'gone'), unchecked: itemOf(storage, 'unchecked') };
  const ex = cart(eCart(eSeller([eItem({ seq: 1001, product: 6001, name: '[테스트] 남는 상품' }), eItem({ seq: 1004, product: 6004, name: '[테스트] 체크 해제 상품', checked: false })])), ['n1', 'n2']);
  const op = importOp(ex, { at: at(1), tag: 'unm', baseSeq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  assert.equal(itemOf(storage, 'edited')?.option, 'BOX', '읽은 뒤 수정한 품목이 지워짐');
  const conflicts = conflictRecords(storage).flatMap(record => record.items);
  assert.deepEqual(conflicts.map(entry => ({ itemId: entry.itemId, kind: entry.kind })), [{ itemId: 'edited', kind: 'import-replace' }], '결정 B: 수정된 미대응 품목은 import-replace 충돌');
  assert.deepEqual(itemOf(storage, 'gone'), before.gone, '사라진 품목이 삭제·변경됨');
  const { excluded, ...uncheckedRest } = itemOf(storage, 'unchecked');
  assert.deepEqual(uncheckedRest, before.unchecked, '체크 해제 품목이 삭제·변경됨');
  assert.equal(excluded?.reason, 'unchecked', '체크 해제 품목이 Excel 제외(unchecked)로 바뀌지 않음(d3-4)');
  const removal = allGroups(storage).filter(g => g.reason === 'removal-unconfirmed').flatMap(g => g.candidates.map(c => c.itemId)).sort();
  assert.deepEqual(removal, ['gone'], '부재 품목은 S1(removal-unconfirmed)로 보존(G0 전), 체크 해제는 S1 이 아니라 제외');
  assert.ok(!allGroups(storage).some(g => g.candidates.some(c => c.itemId === 'edited' || c.itemId === 'stay')), '유지·충돌 대상이 S1 에도 들어감');
  assert.equal(itemOf(storage, 'stay').provenance.requestId, op.requestId, '남는 상품은 정상 대응');
  assert.equal(Object.keys(storage.data.draft.metaTombstone || {}).filter(id => ['stay', 'edited', 'gone', 'unchecked'].includes(id)).length, 0, '상품 품목 삭제 기록(교체)이 생김');
});

test('D3P1-UNMATCHED-BORN: 팝업이 읽은 뒤 다른 가져오기가 추가한 품목(born>baseSeq)은 오래된 관측에 없어도 그대로 유지(S1·충돌 없음)', async () => {
  const { storage, DS } = await firstImport(eCart(eSeller([eItem({ seq: 1051, product: 6051, name: '[테스트] 원래 상품' })])), ['orig']);
  const staleBase = storage.data.draft.seq; // 오래된 팝업이 읽은 시점
  const newer = importOp(cart(eCart(eSeller([eItem({ seq: 1051, product: 6051, name: '[테스트] 원래 상품' }), eItem({ seq: 1052, product: 6052, name: '[테스트] 나중에 담은 상품' })])), ['o2', 'late']), { at: at(1), tag: 'newer', baseSeq: staleBase });
  await submit(storage, DS, newer);
  assert.ok(applyPath(storage, newer), '전제: 다른 가져오기 적용');
  const late = itemOf(storage, 'late');
  assert.ok(late && storage.data.draft.born.late > staleBase, '전제: 읽은 뒤 추가된 품목');
  const op = importOp(cart(eCart(eSeller([eItem({ seq: 1051, product: 6051, name: '[테스트] 원래 상품', price: '3,100' })])), ['o3']), { at: at(2), tag: 'stale', baseSeq: staleBase });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  assert.deepEqual(itemOf(storage, 'late'), late, '읽은 뒤 추가된 품목이 바뀌거나 지워짐');
  assert.ok(!allGroups(storage).some(g => g.candidates.some(c => c.itemId === 'late')), '읽은 뒤 추가된 품목이 S1 에 들어감');
  assert.ok(!conflictRecords(storage).some(record => record.items.some(entry => entry.itemId === 'late')), '읽은 뒤 추가된 품목이 충돌로 기록됨');
  assert.equal(itemOf(storage, 'orig').totalPrice, 3100, '원래 상품은 정상 대응');
});

// ================================ 중복·재시도·저장 실패 ================================
test('D3P1-DUPLICATE: 같은 요청을 다시 보내면(같은 requestId) 다시 적용하지 않는다 — S1·S2·품목 1회', async () => {
  const html = (seq, qty, price) => eCart(eSeller([eItem({ seq: 1101, product: 6101, name: '[테스트] 집게', qty, price }), eItem({ seq, product: 6102, name: '[테스트] 핀' })]));
  const { storage, DS } = await firstImport(html(1102, 1, '3,000'), ['clamp', 'pin']);
  await edit(storage, DS, 'clamp', { quantity: 5 });
  const op = importOp(cart(html(1103, 2, '6,000'), ['n1', 'n2']), { at: at(1), tag: 'dup', baseSeq: storage.data.draft.seq });
  assert.equal((await submit(storage, DS, op)).status, 'applied');
  const after = { items: clone(storage.data.draft.items), revs: clone(storage.data.draft.revs), seq: storage.data.draft.seq, conflicts: clone(conflictRecords(storage)), s1: storage.keys('draftIdentityReview:') };
  assert.equal(after.conflicts.length, 1, '전제: S2');
  assert.equal(after.s1.length, 1, '전제: S1(key-changed)');
  const again = await submit(storage, DS, clone(op));
  assert.equal(again.status, 'duplicate');
  assert.deepEqual(clone(storage.data.draft.items), after.items);
  assert.deepEqual(clone(storage.data.draft.revs), after.revs);
  assert.equal(storage.data.draft.seq, after.seq);
  assert.deepEqual(clone(conflictRecords(storage)), after.conflicts);
  assert.deepEqual(storage.keys('draftIdentityReview:'), after.s1);
  assert.equal(Object.keys(storage.data.draft.openIdentityReviews).length, 1);
});

test('D3P1-WRITE-FAIL: 대응 결과의 draft 쓰기가 실패하면 품목·포인터·충돌 표식 효과가 없고 요청은 보존되며, 재처리 뒤 S1·S2·품목 효과는 한 번만', async () => {
  const html = (seq, qty, price) => eCart(eSeller([eItem({ seq: 1201, product: 6201, name: '[테스트] 줄자', qty, price }), eItem({ seq, product: 6202, name: '[테스트] 각도기' })]));
  const { storage, DS } = await firstImport(html(1202, 1, '3,000'), ['tape', 'pro']);
  await edit(storage, DS, 'tape', { quantity: 5 });
  const before = { items: clone(storage.data.draft.items), seq: storage.data.draft.seq, open: clone(storage.data.draft.openConflicts || {}), pointers: clone(storage.data.draft.openIdentityReviews || {}) };
  let failed = 0;
  storage.failWhen = value => { if (value.draft && failed === 0) { failed++; return true; } return false; };
  const op = importOp(cart(html(1203, 2, '6,000'), ['n1', 'n2']), { at: at(1), tag: 'wfail', baseSeq: storage.data.draft.seq });
  await DS.submit(op).catch(() => null);
  await waitFor(() => failed > 0, 3000);
  assert.equal(failed, 1, '전제: draft 쓰기 실패 주입');
  storage.failWhen = null;
  // 실패 직후: 효과 없음(재시도 전에 확인할 수 없으면 최종 상태로 확인)
  await settle(storage);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', '재처리 뒤 완료');
  assert.equal(storage.data.draft.seq, before.seq + 1, '효과가 두 번 적용됨');
  assert.equal(conflictRecords(storage).length, 1, 'S2 기록 1건');
  assert.equal(storage.keys('draftIdentityReview:').length, 1, 'S1 상세 1건');
  assert.equal(Object.keys(storage.data.draft.openIdentityReviews || {}).length, 1);
  assert.equal(itemOf(storage, 'tape').quantity, 5);
  assert.deepEqual(storage.keys('draftOpRejected:'), [], '재처리가 점유 거부로 끝남');
  assert.deepEqual(storage.keys('draftOp:'), [], '대기 요청이 남음');
});

test('D3P1-WRITE-FAIL-SNAPSHOT: draft 쓰기가 실패한 순간 저장된 품목·포인터·열린 충돌은 이전 그대로(선기록은 S1 상세·S2 기록·phase1 뿐)', async () => {
  const html = (seq, qty, price) => eCart(eSeller([eItem({ seq: 1301, product: 6301, name: '[테스트] 컴퍼스', qty, price }), eItem({ seq, product: 6302, name: '[테스트] 삼각자' })]));
  const { storage, DS } = await firstImport(html(1302, 1, '3,000'), ['comp', 'tri']);
  await edit(storage, DS, 'comp', { quantity: 5 });
  const before = { items: clone(storage.data.draft.items), open: clone(storage.data.draft.openConflicts || {}), pointers: clone(storage.data.draft.openIdentityReviews || {}) };
  let atFailure = null;
  storage.failWhen = value => {
    if (atFailure || !value.draft) return false;
    atFailure = { items: clone(storage.data.draft.items), open: clone(storage.data.draft.openConflicts || {}), pointers: clone(storage.data.draft.openIdentityReviews || {}), s1: storage.keys('draftIdentityReview:'), s2: storage.keys('draftConflict:'), pending: clone(storage.data[`draftOp:${op.requestId}`]) };
    return true;
  };
  const op = importOp(cart(html(1303, 2, '6,000'), ['n1', 'n2']), { at: at(1), tag: 'snap', baseSeq: storage.data.draft.seq });
  await DS.submit(op).catch(() => null);
  await waitFor(() => atFailure !== null, 3000);
  assert.ok(atFailure, '전제: 실패 주입');
  storage.failWhen = null;
  assert.deepEqual(atFailure.items, before.items, '실패 순간 품목 효과가 저장됨');
  assert.deepEqual(atFailure.open, before.open, '실패 순간 열린 충돌 표식이 저장됨');
  assert.deepEqual(atFailure.pointers, before.pointers, '실패 순간 S1 포인터가 저장됨');
  assert.equal(atFailure.s1.length, 1, 'S1 상세 선기록 없음(planIdentityGeneration 경로 아님)');
  assert.equal(atFailure.s2.length, 1, 'S2 기록 선기록 없음');
  assert.ok(atFailure.pending?.phase1, '대기 요청 phase1 표지 없음');
  await settle(storage);
});

test('D3P1-READBACK-FAIL: 적용 뒤 대기 요청 재판독이 실패하면 요청은 남고(삭제하지 않음), 다음 처리에서 중복으로 정리되며 다시 적용하지 않는다', async () => {
  const html = price => eCart(eSeller([eItem({ seq: 1401, product: 6401, name: '[테스트] 칠판지우개', price })]));
  const { storage, DS } = await firstImport(html('3,000'), ['eraser']);
  const op = importOp(cart(html('3,400'), ['n1']), { at: at(1), tag: 'rb', baseSeq: storage.data.draft.seq });
  const key = `draftOp:${op.requestId}`;
  const get = storage.get.bind(storage);
  let blocked = 0;
  storage.get = k => { if (k === key && storage.data.draft?.done?.[op.requestId] && blocked < 3) { blocked++; throw new Error('IO error: read failed'); } return get(k); };
  await DS.submit(op).catch(() => null);
  await waitFor(() => blocked > 0 && storage.data.draft?.done?.[op.requestId], 3000);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', '전제: 적용');
  assert.ok(storage.data[key], '재판독 실패인데 대기 요청이 지워짐');
  const seq = storage.data.draft.seq;
  const items = clone(storage.data.draft.items);
  storage.get = get;
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data[key], undefined, '다음 처리에서 정리되지 않음');
  assert.equal(storage.data.draft.seq, seq, '다시 적용됨');
  assert.deepEqual(clone(storage.data.draft.items), items);
  assert.equal(itemOf(storage, 'eraser').totalPrice, 3400);
});

// ================================ Codex 9a93cb9 검증 보완(M-D3P1-5·M-D3P1-2) ================================
// M-D3P1-5: 열린 S1 상세의 groups(§14-7-26 6절 exact 형식)가 손상이면 그 쇼핑몰 품목 대응을 적용하지 않고 보류(pending 보존, 효과 0)
async function seedOpenS1(storage, { mall = MALL, groups }) {
  const rid = 'r1-seeded-s1';
  const gen = 's256:seededgen';
  const draft = clone(storage.data.draft);
  draft.openIdentityReviews = { ...(draft.openIdentityReviews || {}), [rid]: { gen, createdSeq: draft.seq, mall } };
  await storage.set({ draft, [`draftIdentityReview:${rid}:${gen}`]: { id: rid, gen, creator: rid, createdSeq: draft.seq, mall, reason: 'multi', createdAt: '', groups } });
}
const goodGroup = itemId => ({ groupKey: 'k', reason: 'key-changed', incoming: [{ id: 'i', name: '[테스트] 새 관측' }], candidates: [{ itemId, current: null, currentRev: 1 }] }); // key-changed 는 기존 후보·새 관측이 모두 있어야 정상(Codex M-D3P1-5 잔여 엄격화)
for (const [label, groups] of [
  ['NOT-ARRAY', 'x'],
  ['EMPTY', []],
  ['ELEMENT-NOT-OBJECT', [1]],
  ['CANDIDATES-MISSING', [{ groupKey: 'k', reason: 'key-changed', incoming: [] }]],
  ['CANDIDATE-ITEMID-INVALID', [{ groupKey: 'k', reason: 'key-changed', incoming: [], candidates: [{ itemId: 7, current: null, currentRev: 1 }] }]],
  ['EXTRA-KEY', [{ ...goodGroup('pen'), extra: true }]],
  ['REASON-UNKNOWN', [{ ...goodGroup('pen'), reason: 'whatever' }]]
]) {
  test(`D3P1-S1-GROUPS-DAMAGED [${label}] (M-D3P1-5): 같은 쇼핑몰의 열린 S1 상세 groups 가 손상이면 품목 대응을 적용하지 않고 요청을 보존한다(효과 0)`, async () => {
    const html = price => eCart(eSeller([eItem({ seq: 1501, product: 6501, name: '[테스트] 압정', price })]));
    const { storage, DS } = await firstImport(html('3,000'), ['pin']);
    await seedOpenS1(storage, { groups });
    const before = { items: clone(storage.data.draft.items), revs: clone(storage.data.draft.revs), seq: storage.data.draft.seq, keys: Object.keys(storage.data).sort() };
    const op = importOp(cart(html('3,300'), ['n1']), { at: at(1), tag: 'dmg', baseSeq: storage.data.draft.seq });
    const result = await Promise.race([DS.submit(op).then(clone, () => null), new Promise(resolve => setTimeout(() => resolve('pending'), 800))]);
    assert.notEqual(result?.status, 'applied', `손상 S1 이 있는데 적용됨 ${JSON.stringify(result)}`);
    assert.deepEqual(clone(storage.data.draft.items), before.items, '품목이 바뀜');
    assert.deepEqual(clone(storage.data.draft.revs), before.revs);
    assert.equal(storage.data.draft.seq, before.seq, 'seq 가 바뀜(효과)');
    assert.equal(storage.data.draft.done?.[op.requestId], undefined, '완료 기록이 생김');
    assert.ok(storage.data[`draftOp:${op.requestId}`], '대기 요청이 지워짐');
    assert.deepEqual(Object.keys(storage.data).filter(key => key !== `draftOp:${op.requestId}` && key !== 'draftQueueStatus').sort(), before.keys.filter(key => key !== 'draftQueueStatus'), '다른 저장 키가 생기거나 사라짐');
  });
}
test('D3P1-S1-GROUPS-DAMAGED 대조: 다른 쇼핑몰의 손상 groups 는 이 쇼핑몰 대응을 막지 않고, 정상 groups 는 그대로 대응한다', async () => {
  const html = price => eCart(eSeller([eItem({ seq: 1511, product: 6511, name: '[테스트] 클립보드', price })]));
  for (const [mall, groups] of [['G마켓', 'x'], [MALL, [goodGroup('other-id')]]]) {
    const { storage, DS } = await firstImport(html('3,000'), ['board']);
    await seedOpenS1(storage, { mall, groups });
    const op = importOp(cart(html('3,300'), ['n1']), { at: at(1), tag: 'ok', baseSeq: storage.data.draft.seq });
    await submit(storage, DS, op);
    assert.ok(applyPath(storage, op), `${mall}: 대응 경로가 막힘`);
    assert.equal(itemOf(storage, 'board').totalPrice, 3300, `${mall}: 대응 미적용`);
  }
});

// M-D3P1-2: 품목 대응이 S1 을 만들면 결과에 표지(reviewId·held·updated)가 있고, 팝업은 "저장했습니다"만으로 표시하지 않는다
test('D3P1-RESULT-MARK (M-D3P1-2): 대응 S1 을 만든 가져오기 결과는 reviewId·held(보류된 새 품목 수)·updated(갱신 수)를 담고, 재전송(duplicate)·응답 회수 투영에서도 유지된다', async () => {
  const html = (seqB, price) => eCart(eSeller([eItem({ seq: 1601, product: 6601, name: '[테스트] 스테이플러', price }), eItem({ seq: seqB, product: 6602, name: '[테스트] 심' })]));
  const { storage, DS } = await firstImport(html(1602, '3,000'), ['stapler', 'refill']);
  const op = importOp(cart(html(1603, '3,300'), ['n1', 'n2']), { at: at(1), tag: 'mark', baseSeq: storage.data.draft.seq });
  const result = await submit(storage, DS, op);
  assert.equal(result.status, 'applied');
  assert.equal(result.reviewId, op.requestId, '결과에 S1 표지(reviewId) 없음');
  assert.equal(result.held, 1, '보류된 새 품목 수');
  assert.equal(result.updated, 1, '대응 갱신 수');
  assert.equal(result.observation, undefined, '관측 순서 보류와 섞음');
  const again = await submit(storage, DS, clone(op));
  assert.equal(again.status, 'duplicate');
  assert.deepEqual([again.reviewId, again.held, again.updated], [op.requestId, 1, 1], '재전송 응답에서 표지가 사라짐');
  const U = loadUtils();
  const cached = clone(storage.data.draft.opResults[op.requestId]);
  const projected = U.resultDetails(cached, { opType: 'import', status: 'applied', requestId: op.requestId });
  assert.equal(projected.ok, true, '응답 회수 투영(resultDetails)이 표지 있는 결과를 거부');
  assert.deepEqual([projected.details.reviewId, projected.details.held, projected.details.updated], [op.requestId, 1, 1]);
  const bad = (patch, label) => assert.equal(U.resultDetails({ ...cached, ...patch }, { opType: 'import', status: 'applied', requestId: op.requestId }).ok, false, label);
  bad({ reviewId: 'other' }, 'reviewId 불일치');
  bad({ held: -1 }, 'held 형식');
  bad({ updated: 1.5 }, 'updated 형식');
  bad({ observation: 'out-of-order' }, '관측 보류 표지와 대응 표지 혼합');
  const { reviewId, ...noReview } = cached;
  assert.equal(U.resultDetails(noReview, { opType: 'import', status: 'applied', requestId: op.requestId }).ok, false, 'reviewId 없이 held·updated');
});
test('D3P1-POPUP-HONEST (M-D3P1-2): 팝업은 일부 보류면 반영 수와 "같은 상품 확인" 안내를, 전부 보류면 저장 문구 없이 확인 필요를 표시한다', async () => {
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, mall: MALL, items: [] }, { url: ELEVENST.url });
  const msg = result => popup.window.terminalMessage(result);
  const base = { status: 'applied', requestId: 'r', conflictKey: null, conflicts: [], added: 0, skipped: 0, reviewId: 'r' };
  const partial = msg({ ...base, held: 1, updated: 1 });
  assert.match(partial.text, /같은 상품/, '일부 보류 안내 없음');
  assert.match(partial.text, /목록에 넣지 않았/);
  assert.doesNotMatch(partial.text, /^0개 품목을 저장했습니다/, '반영 0개처럼 표시');
  const all = msg({ ...base, held: 2, updated: 0 });
  assert.doesNotMatch(all.text, /저장했습니다/, '전부 보류인데 저장 문구');
  assert.match(all.text, /같은 상품/);
  assert.equal(all.error, true, '전부 보류는 성공 표시가 아님');
  const removal = msg({ ...base, held: 0, updated: 1 });
  assert.match(removal.text, /확인/, '부재 S1 만 있어도 확인 안내 없음');
  for (const status of ['applied', 'duplicate']) assert.doesNotMatch(msg({ ...base, status, held: 1, updated: 0 }).text, /저장했습니다/, `${status}: 전부 보류인데 저장 문구`);
  // 표지 없는 기존 결과 문구는 그대로
  assert.equal(msg({ status: 'applied', requestId: 'r', conflictKey: null, conflicts: [], added: 2, skipped: 0 }).text, '2개 품목을 저장했습니다.');
  popup.close();
});
