// M-SHIP-AMBIG 선택지 A 확인(사용자 조건부 승인 2026-12-05): 모호한 경우 A(새 배송비 추가 + 이전 배송비 행 삭제)만 제공, B 미제공·요청 계약 확장 없음.
//  A 의 조건(다른 조합 거부·이중 청구/판매자 혼재 없음·새 배송비 누락 없음·취소 무효과·백업과 저장 원자성·stale/중복 무효과·관측 판매자/그룹) 시험.
//  합성 11번가 DOM 만(v1.1.2 저장 형태는 구조만).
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

const shipsOfMall = storage => (storage.data.draft.items || []).filter(item => item.source === MALL && item.name === '배송비');
const openConflictIds = storage => Object.keys(storage.data.draft?.openConflicts || {});
const sellerItem = (seq, product, name, price, seller) => eItem({ seq, product, name, price, seller });
// 판매자 s1(연필, 배송비 fee1)·s2(공책, 배송비 fee2) 장바구니. fee2 = null 이면 판매자 s2 없음
const cart2 = (fee1 = '3,000원', fee2 = '2,500원') => cartOf([[[penItem()], 's1', fee1], ...(fee2 ? [[[noteItem()], 's2', fee2]] : [])]);
async function setupAmbig(legacyCount, fee2) {
  const legacy = Array.from({ length: legacyCount }, (_, i) => ship(i, i === 0 ? 3000 : 2500));
  const ctx = await firstImport(seedOf([PEN(), NOTE(), ...legacy]), cart2('3,000원', fee2));
  const [s1] = openS1(ctx.storage);
  const flat = s1.detail.groups.flatMap(group => group.incoming);
  const shipIdx = flat.map((item, index) => [item, index]).filter(([item]) => item.name === '배송비').map(([, index]) => index);
  const allNew = Object.fromEntries(flat.map((item, index) => [index, 'new']));
  const groupCandidates = s1.detail.groups.flatMap(group => group.candidates.map(c => c.itemId));
  return { ...ctx, s1, legacy, flat, shipIdx, allNew, groupCandidates };
}
const leftoversFor = (ctx, choice, except = []) => Object.fromEntries(ctx.groupCandidates.filter(id => !except.includes(id)).map(id => [id, ctx.legacy.some(l => l.id === id) ? choice : 'keep']));
async function expectInvalid(ctx, pairs, leftovers, label) {
  const before = clone(ctx.storage.data.draft.items);
  const r = await resolve(ctx.storage, ctx.DS, ctx.s1.id, pairs, leftovers);
  assert.equal(r.status, 'invalid', `${label}: 허용됨 ${JSON.stringify(r).slice(0, 200)}`);
  assert.deepEqual(ctx.storage.data.draft.items, before, `${label}: 거부인데 목록이 바뀜`);
  assert.ok(ctx.storage.data.draft.openIdentityReviews[ctx.s1.id], `${label}: S1 이 닫힘`);
}
async function optionA(ctx) {
  const r = await resolve(ctx.storage, ctx.DS, ctx.s1.id, ctx.allNew, leftoversFor(ctx, 'delete'));
  assert.equal(r.status, 'applied', `A(새 배송비 추가 + 이전 배송비 삭제): ${JSON.stringify(r).slice(0, 300)}`);
  return r;
}
const excelShipping = files => files[0].rows.filter(row => row[0] === '배송비').map(row => row[4]).sort((a, b) => a - b);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const NOTICE_SELLER = '이전 버전의 배송비에는 판매자 정보가 없어 새 배송비와 정확하게 연결할 수 없습니다.';
const NOTICE_REPLACE = '새 배송비로 교체하면 이전에 직접 수정한 배송비 금액은 새 행에 자동 반영되지 않습니다. 이전 값은 백업에 보존되며, 필요한 경우 새 배송비를 다시 수정해야 합니다.';
// 사용자가 직접 고친 이전 배송비 금액(2,800·1,900)이 있는 2:2 구성
async function setupUserEdited() {
  const legacy = [ship(0, 2800), ship(1, 1900)];
  const ctx = await firstImport(seedOf([PEN(), NOTE(), ...legacy]), cart2('3,000원', '2,500원'));
  const [s1] = openS1(ctx.storage);
  const flat = s1.detail.groups.flatMap(group => group.incoming);
  const shipIdx = flat.map((item, index) => [item, index]).filter(([item]) => item.name === '배송비').map(([, index]) => index);
  const allNew = Object.fromEntries(flat.map((item, index) => [index, 'new']));
  const groupCandidates = s1.detail.groups.flatMap(group => group.candidates.map(c => c.itemId));
  return { ...ctx, s1, legacy, flat, shipIdx, allNew, groupCandidates };
}
const aOp = (ctx, token, tag) => ({ type: 'identity-resolve', source: 'editor', requestId: `r1-${Date.now().toString(36)}-${tag}`, createdAt: new Date().toISOString(), reviewId: ctx.s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: ctx.allNew, leftovers: leftoversFor(ctx, 'delete') });

test('A-ONLY: 모호한 묶음(2:2)에서는 A 외의 어떤 조합도 S1 을 닫지 못한다 — 짝·유지·제외·일부 선택 누락·유지/삭제 혼합 모두 거부·무변경', async () => {
  const ctx = await setupAmbig(2, '2,500원');
  const [a, b] = ctx.shipIdx;
  const del = leftoversFor(ctx, 'delete');
  const cases = {
    '짝(첫 행)': [{ ...ctx.allNew, [a]: ship(0).id }, leftoversFor(ctx, 'delete', [ship(0).id])],
    '짝 두 개': [{ ...ctx.allNew, [a]: ship(0).id, [b]: ship(1).id }, leftoversFor(ctx, 'delete', [ship(0).id, ship(1).id])],
    '유지 하나 + 삭제 하나': [ctx.allNew, { ...del, [ship(0).id]: 'keep' }],
    '모두 유지': [ctx.allNew, leftoversFor(ctx, 'keep')],
    '제외': [ctx.allNew, { ...del, [ship(1).id]: 'exclude' }],
    '새 배송비 선택 누락': [(({ [a]: _, ...rest }) => rest)(ctx.allNew), del],
    '이전 행 선택 누락': [ctx.allNew, (({ [ship(0).id]: _, ...rest }) => rest)(del)]
  };
  for (const [label, [pairs, leftovers]] of Object.entries(cases)) await expectInvalid(ctx, pairs, leftovers, label);
  assert.equal((await excelRows(ctx.storage)).length, 0, '거부 뒤에도 Excel 차단 유지');
  await optionA(ctx);
});

test('A-SELLER-GROUP: A 로 추가한 새 배송비 행은 관측한 판매자·배송 그룹 그대로(이전 행 id·금액을 붙이지 않음), 이전 행 삭제·새 행 추가가 한 번의 저장', async () => {
  const ctx = await setupAmbig(2, '2,500원');
  const incomingShips = ctx.flat.filter(item => item.name === '배송비');
  await optionA(ctx);
  const rows = shipsOfMall(ctx.storage);
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.ok(!ctx.legacy.some(l => l.id === row.id), '이전 행 id 가 붙음');
    const source = incomingShips.find(q => q.shipping.sellerKey === row.shipping.sellerKey);
    assert.ok(source, `관측에 없는 판매자 ${row.shipping.sellerKey}`);
    assert.deepEqual([row.totalPrice, row.shipping.group], [source.totalPrice, source.shipping.group], '관측한 금액·그룹과 다름');
  }
  const draftWrites = ctx.storage.writes.filter(value => Object.prototype.hasOwnProperty.call(value, 'draft'));
  const last = draftWrites.at(-1).draft.items;
  assert.ok(!last.some(item => ctx.legacy.some(l => l.id === item.id)) && last.filter(item => item.source === MALL && item.shipping).length === 2, '삭제·추가가 같은 draft 쓰기가 아님');
});

test('A-BACKUP-USER: 사용자가 직접 고친 이전 배송비 금액(2,800·1,900)은 해결 전 값 그대로 백업에 보존, 새 행에는 자동 반영 안 됨, Excel 은 새 배송비 합계(3,000 + 2,500)', async () => {
  const ctx = await setupUserEdited();
  await optionA(ctx);
  const evidence = ctx.storage.data.draft.identityResolved[ctx.s1.id];
  const backup = ctx.storage.data[`draftBackup:${ctx.s1.id}:${evidence.requestId}`];
  for (const l of ctx.legacy) assert.deepEqual(backup.conflict.items.find(e => e.itemId === l.id), { itemId: l.id, kind: 'deleted-here', current: l, incoming: null }, `${l.id} 백업`);
  assert.deepEqual(shipsOfMall(ctx.storage).map(i => i.totalPrice).sort((x, y) => x - y), [2500, 3000], '이전 금액이 새 행에 반영됨');
  const files = await excelRows(ctx.storage);
  const ships = excelShipping(files);
  assert.deepEqual(ships, [2500, 3000]);
  assert.equal(ships.reduce((sum, v) => sum + v, 0), 5500, 'Excel 배송비 합계');
});

test('A-FAIL: 백업 쓰기 실패·draft 쓰기 실패·readback 되돌림 — 어느 경우도 성공 응답·일부 적용 없음(이전 행·새 행 혼재 없음), 다음 회차 1회 적용', async () => {
  for (const mode of ['backup', 'draft', 'readback']) {
    const ctx = await setupAmbig(2, '2,500원');
    const before = clone(ctx.storage.data.draft.items);
    const token = await tokenOf(ctx.storage, ctx.s1.id);
    const op = aOp(ctx, token, `a${mode}`);
    let injected = false;
    if (mode === 'readback') {
      const prior = clone(ctx.storage.data.draft);
      ctx.storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.identityResolved?.[ctx.s1.id]) { injected = true; ctx.storage.data.draft = clone(prior); } };
    } else {
      ctx.storage.failWhen = value => {
        const hit = mode === 'backup' ? Object.keys(value).some(key => key.startsWith('draftBackup:')) : Object.prototype.hasOwnProperty.call(value, 'draft');
        if (hit) injected = true;
        return hit;
      };
    }
    ctx.storage.data[`draftOp:${op.requestId}`] = op;
    const result = (await ctx.storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op.requestId })).result;
    ctx.storage.afterSet = null;
    ctx.storage.failWhen = null;
    assert.ok(injected, `${mode}: 전제 — 주입`);
    assert.notEqual(result?.status, 'applied', `${mode}: 성공 응답`);
    assert.deepEqual(ctx.storage.data.draft.items, before, `${mode}: 일부 적용`);
    assert.ok(ctx.storage.data.draft.openIdentityReviews[ctx.s1.id], `${mode}: S1 이 닫힘`);
    assert.equal(ctx.storage.keys(`draftOp:${op.requestId}`).length, 1, `${mode}: 대기 요청이 지워짐`);
    await ctx.storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(ctx.storage);
    assert.equal(ctx.storage.data.draft.done[op.requestId]?.s, 'applied', `${mode}: 재처리`);
    assert.deepEqual(shipsOfMall(ctx.storage).map(i => i.totalPrice).sort((x, y) => x - y), [2500, 3000], `${mode}: 1회 적용`);
    assert.equal(ctx.storage.keys(`draftBackup:${ctx.s1.id}:`).length, 1, `${mode}: 백업 1건`);
  }
});

test('A-REIMPORT: A 뒤 같은 장바구니를 같은 관측·다른 관측으로 다시 가져와도 재질문·중복 없음', async () => {
  const ctx = await setupAmbig(2, '2,500원');
  await optionA(ctx);
  for (const [k, oh] of [[4, 'oh-A'], [6, 'oh-C']]) {
    await submit(ctx.storage, ctx.DS, importOp(cart(cart2('3,000원', '2,500원')), { k, tag: `re-${oh}`, baseSeq: ctx.storage.data.draft.seq, oh }));
    assert.deepEqual(openS1(ctx.storage), [], `${oh}: 재질문`);
    assert.deepEqual(openConflictIds(ctx.storage), [], `${oh}: S2`);
    assert.deepEqual(shipsOfMall(ctx.storage).map(i => i.totalPrice).sort((x, y) => x - y), [2500, 3000], `${oh}: 중복·누락`);
  }
});

test('A-BASELINE: A 로 추가한 새 배송비 행은 관측 기준선(extracted)을 가진다 — 사용자가 새 행을 이전 금액으로 다시 고쳐도(확정) 같은 장바구니에서 S2 없음(M-SHIP-REPEAT 와 호환)', async () => {
  const ctx = await setupUserEdited();
  await optionA(ctx);
  const s1row = shipsOfMall(ctx.storage).find(i => i.shipping.sellerKey === 's1');
  assert.equal(s1row.extracted?.totalPrice, 3000, '새 행에 관측 기준선 없음');
  const { provenance, ...item } = clone(s1row);
  const r = await submit(ctx.storage, ctx.DS, { type: 'patch', source: 'editor', changes: [{ id: s1row.id, baseRev: ctx.storage.data.draft.revs[s1row.id], item: { ...item, totalPrice: 2800, shipping: { ...item.shipping, status: 'paid', confirmedByUser: true } } }] });
  assert.equal(r.status, 'applied');
  for (const [k, oh] of [[4, 'oh-D'], [6, 'oh-E']]) {
    await submit(ctx.storage, ctx.DS, importOp(cart(cart2('3,000원', '2,500원')), { k, tag: `base-${oh}`, baseSeq: ctx.storage.data.draft.seq, oh }));
    assert.deepEqual(openConflictIds(ctx.storage), [], `${oh}: 사용자만 바꾼 금액인데 S2`);
    assert.equal(itemOf(ctx.storage, s1row.id).totalPrice, 2800, `${oh}: 사용자 금액`);
  }
});

test('A-UPGRADE-FULL: v1.1.2 전체 경로 — 이전 배송비 2개(사용자 수정 금액)·상품(사용자 규격)·직접 추가 → 첫 가져오기(S1, Excel 차단) → A → 같은 장바구니 다시 가져오기 → Excel 정확', async () => {
  const seed = seedOf([prod(0, 9101, '[합성] 연필', 1100, { option: 'BOX' }), NOTE(), ship(0, 2800), ship(1, 1900), manual()]);
  const { storage, DS } = await firstImport(seed, cart2('3,000원', '2,500원'));
  assert.equal((await excelRows(storage)).length, 0, 'S1 미해결인데 Excel');
  assert.equal(itemOf(storage, PEN().id).option, 'BOX', '사용자 규격 유지');
  const [s1] = openS1(storage);
  const flat = s1.detail.groups.flatMap(group => group.incoming);
  const candidates = s1.detail.groups.flatMap(group => group.candidates.map(c => c.itemId));
  const r = await resolve(storage, DS, s1.id, Object.fromEntries(flat.map((item, index) => [index, 'new'])), Object.fromEntries(candidates.map(id => [id, 'delete'])));
  assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 200));
  await submit(storage, DS, importOp(cart(cart2('3,000원', '2,500원')), { k: 4, tag: 'full-again', baseSeq: storage.data.draft.seq, oh: 'oh-F' }));
  assert.deepEqual(openS1(storage), []);
  assert.deepEqual(openConflictIds(storage), []);
  const files = await excelRows(storage);
  assert.equal(files.length, 1, 'Excel 생성 안 됨');
  assert.deepEqual(files[0].rows.slice(1).map(row => [row[0], row[1], row[4]]).sort(), [['[합성] 연필', 'BOX', 1100], ['[합성] 공책', 'EA', 2100], ['배송비', '', 3000], ['배송비', '', 2500], ['[합성] 직접 추가 품목', 'EA', 5000]].sort());
});

test('A-EDITOR-TEXT: 편집기 안내 두 문구(정확히)·A 확인 창 — 사용자가 백업에서 직접 되돌릴 수 있다고 암시하지 않음, 취소하면 요청 없음·Excel 차단 유지', async () => {
  const { openEditor } = require('./helpers/editor-page');
  const ctx = await setupUserEdited();
  const editor = await openEditor(ctx.storage, { confirmAnswer: false });
  editor.click(editor.$('conflictOpen'));
  assert.ok(await waitFor(() => editor.$('conflictBody').querySelector('select[data-pair]'), 3000));
  const text = editor.$('conflictBody').textContent;
  assert.ok(text.includes(NOTICE_SELLER), '판매자 정보 안내 문구');
  assert.ok(text.includes(NOTICE_REPLACE), '교체 안내 문구');
  for (const select of editor.$('conflictBody').querySelectorAll('select[data-pair]')) select.value = 'new';
  for (const select of editor.$('conflictBody').querySelectorAll('select[data-leftover]')) select.value = 'delete';
  const ops = () => Object.keys(ctx.storage.data.draft.done || {}).length + ctx.storage.keys('draftOp:').length;
  const before = ops();
  editor.click(editor.$('conflictBody').querySelector('button[data-action="s1-resolve"]'));
  await sleep(300);
  assert.equal(editor.calls.confirm.length, 1, '교체 확인 창');
  const dialog = editor.calls.confirm[0];
  assert.match(dialog, /자동 반영되지 않습니다/);
  for (const shown of [text, dialog]) assert.doesNotMatch(shown, /백업에서 (되돌|복원|복구)할 수 있|백업으로 (되돌|복원|복구)할 수 있|되돌릴 수 있습니다|복원할 수 있습니다/, '사용자가 백업에서 되돌릴 수 있다고 암시');
  assert.equal(ops(), before, '취소했는데 요청');
  editor.close();
  assert.equal((await excelRows(ctx.storage)).length, 0, '취소 뒤 Excel 차단 해제');
  assert.ok(ctx.storage.data.draft.openIdentityReviews[ctx.s1.id]);
});
