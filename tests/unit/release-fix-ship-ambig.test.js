// M-SHIP-AMBIG(Codex v1.2.0 FAIL, 사용자 승인 2026-12-05): v1.1.2 배송비 행에는 판매자 근거가 없는데 모든 이전 행을 한 S1 후보로 묶고 아무 짝이나 허용해
//  다른 판매자의 id·금액이 새 배송 그룹에 붙을 수 있던 문제. 승인 규칙: 이전 배송비 1개·새 배송비 1개인 묶음에서만 명시 짝 지정(자동 짝 없음),
//  2개 이상이면 짝 거부(identity-pairs-invalid, 효과 없음). 새 배송비가 있는 묶음에서 이전 행 유지 + 새 행 추가(이중 청구)는 거부 — 허용 해결은
//  A(새 배송비 추가 + 이전 행 삭제, 기존 백업). 편집기는 판매자 정보 없음 안내·새 배송비 판매자·금액 근거·삭제 백업 안내·명시 확인.
//  B(이전 행 유지 — 이중 청구 없이)는 기존 요청 형식으로 안전하게 표현할 수 없어 구현하지 않음(보고). 합성 11번가 DOM 만.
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

const sleep = ms => new Promise(r => setTimeout(r, ms));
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

test('AMBIG-1x1: 이전 배송비 1개·새 배송비 1개 — 명시 짝 지정 허용(자동 짝 없음), A(추가+삭제) 허용, 이전 행 유지 + 새 행 추가(이중 청구)는 거부', async () => {
  {
    const ctx = await setupAmbig(1, null);
    assert.deepEqual(ctx.shipIdx.length, 1, '전제: 새 배송비 1');
    assert.equal(shipsOfMall(ctx.storage).length, 1, '1:1 이라도 자동 짝·추가 없음');
    await expectInvalid(ctx, ctx.allNew, leftoversFor(ctx, 'keep'), '유지 + 새 행 추가');
    const pairs = { ...ctx.allNew, [ctx.shipIdx[0]]: ship(0).id };
    const r = await resolve(ctx.storage, ctx.DS, ctx.s1.id, pairs, leftoversFor(ctx, 'keep', [ship(0).id]));
    assert.equal(r.status, 'applied', JSON.stringify(r).slice(0, 200));
    assert.equal(itemOf(ctx.storage, ship(0).id).shipping?.confirmedByUser, true);
    assert.equal(shipsOfMall(ctx.storage).length, 1);
  }
  {
    const ctx = await setupAmbig(1, null);
    await optionA(ctx);
    assert.equal(itemOf(ctx.storage, ship(0).id), undefined, 'A 인데 이전 행이 남음');
    assert.equal(shipsOfMall(ctx.storage).length, 1, 'A 뒤 배송비 행 수');
  }
});

test('AMBIG-2x1: 이전 배송비 2개·새 배송비 1개 — 어느 이전 행과의 짝도 거부, 유지 거부, A 만 허용(이전 행 백업·새 행 1개·Excel 중복 없음)', async () => {
  const ctx = await setupAmbig(2, null);
  for (const target of [ship(0).id, ship(1).id]) {
    await expectInvalid(ctx, { ...ctx.allNew, [ctx.shipIdx[0]]: target }, leftoversFor(ctx, 'delete', [target]), `짝 ${target}`);
  }
  await expectInvalid(ctx, ctx.allNew, leftoversFor(ctx, 'keep'), '유지');
  const r = await optionA(ctx);
  for (const l of ctx.legacy) assert.equal(itemOf(ctx.storage, l.id), undefined, `${l.id} 남음`);
  const backupKey = `draftBackup:${ctx.s1.id}:${ctx.storage.data.draft.identityResolved[ctx.s1.id].requestId}`;
  const backup = ctx.storage.data[backupKey];
  assert.ok(backup, '삭제한 이전 배송비 행 백업 없음');
  for (const l of ctx.legacy) assert.deepEqual(backup.conflict.items.find(e => e.itemId === l.id)?.current, l, `${l.id}: 백업의 해결 전 값(사용자 금액 포함)`);
  const files = await excelRows(ctx.storage);
  assert.deepEqual(excelShipping(files), [3000], 'Excel 배송비 중복·누락');
  assert.ok(r);
});

test('AMBIG-1x2·2x2: 새 배송비가 판매자별 2개면 이전 행 1개든 2개든 짝 거부, A 만 허용 — 판매자별 금액(3,000·2,500)으로 Excel 정확', async () => {
  for (const legacyCount of [1, 2]) {
    const ctx = await setupAmbig(legacyCount, '2,500원');
    assert.equal(ctx.shipIdx.length, 2, '전제: 새 배송비 2');
    for (const index of ctx.shipIdx) {
      await expectInvalid(ctx, { ...ctx.allNew, [index]: ship(0).id }, leftoversFor(ctx, 'delete', [ship(0).id]), `${legacyCount}x2 짝`);
    }
    await expectInvalid(ctx, ctx.allNew, leftoversFor(ctx, 'keep'), `${legacyCount}x2 유지`);
    await optionA(ctx);
    assert.equal(shipsOfMall(ctx.storage).length, 2);
    assert.deepEqual(shipsOfMall(ctx.storage).map(i => i.shipping?.sellerKey).sort(), ['s1', 's2'], '새 행의 판매자');
    const files = await excelRows(ctx.storage);
    assert.deepEqual(excelShipping(files), [2500, 3000], `${legacyCount}x2: 판매자별 금액`);
  }
});

test('AMBIG-NO-DOUBLE: 거부된 유지 요청 뒤에도 이전 행·새 행이 함께 남지 않고(이중 청구 없음) S1 이 열린 동안 Excel 차단', async () => {
  const ctx = await setupAmbig(2, '2,500원');
  await expectInvalid(ctx, ctx.allNew, leftoversFor(ctx, 'keep'), '유지');
  assert.deepEqual(shipsOfMall(ctx.storage).map(i => i.id).sort(), [ship(0).id, ship(1).id].sort(), '새 배송비가 추가됨');
  assert.equal((await excelRows(ctx.storage)).length, 0, 'S1 미해결인데 Excel');
});

test('AMBIG-STALE-DUP-FAIL: stale(후보 rev 변경)·같은 요청 재전송·저장 실패 — A 는 1회만, 실패 시 무변경 뒤 재처리', async () => {
  {
    const ctx = await setupAmbig(2, null);
    const token = await tokenOf(ctx.storage, ctx.s1.id);
    const draft = clone(ctx.storage.data.draft);
    draft.revs[ship(0).id] = (draft.revs[ship(0).id] ?? 0) + 99;
    await ctx.storage.set({ draft });
    const r = await submit(ctx.storage, ctx.DS, { type: 'identity-resolve', source: 'editor', reviewId: ctx.s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: ctx.allNew, leftovers: leftoversFor(ctx, 'delete') });
    assert.equal(r.status, 'stale', `rev 바뀐 후보인데 ${r.status}`);
    assert.ok(itemOf(ctx.storage, ship(0).id), 'stale 인데 삭제됨');
  }
  {
    const ctx = await setupAmbig(2, null);
    const token = await tokenOf(ctx.storage, ctx.s1.id);
    const op = { type: 'identity-resolve', source: 'editor', requestId: `r1-${Date.now().toString(36)}-ambdup`, createdAt: new Date().toISOString(), reviewId: ctx.s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: ctx.allNew, leftovers: leftoversFor(ctx, 'delete') };
    let failed = false;
    ctx.storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { failed = true; return true; } return false; };
    const first = await ctx.DS.submit(op);
    await waitFor(() => ctx.storage.data.draftQueueStatus?.state === 'blocked', 8000);
    ctx.storage.failWhen = null;
    assert.ok(failed);
    assert.notEqual(first.status, 'applied');
    assert.ok(itemOf(ctx.storage, ship(0).id) && itemOf(ctx.storage, ship(1).id), '저장 실패인데 삭제');
    await ctx.storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(ctx.storage);
    assert.equal(ctx.storage.data.draft.done[op.requestId]?.s, 'applied');
    const snap = clone(ctx.storage.data.draft.items);
    const again = await submit(ctx.storage, ctx.DS, op);
    assert.ok(['applied', 'duplicate'].includes(again.status));
    assert.deepEqual(ctx.storage.data.draft.items, snap, '재전송이 바꿈');
    assert.equal(shipsOfMall(ctx.storage).length, 1, '배송비 행 1개');
  }
});

test('AMBIG-REPEAT: A 뒤 같은 장바구니(다른 관측) 다시 가져오기 — S1·S2 재발 없음, 배송비 중복 없음(REPEAT 수정과 공존)', async () => {
  const ctx = await setupAmbig(2, '2,500원');
  await optionA(ctx);
  const again = importOp(cart(cart2('3,000원', '2,500원')), { k: 4, tag: 'ambig-again', baseSeq: ctx.storage.data.draft.seq, oh: 'oh-B' });
  await submit(ctx.storage, ctx.DS, again);
  assert.deepEqual(openS1(ctx.storage), [], 'S1 재발');
  assert.deepEqual(openConflictIds(ctx.storage), [], 'S2');
  assert.equal(shipsOfMall(ctx.storage).length, 2, '배송비 중복');
});

test('AMBIG-EDITOR: 편집기 — 판매자 정보 없음 안내, 새 배송비의 판매자·금액 근거 표시, 모호하면 이전 행 짝 선택지 없음·유지 선택지 없음, 삭제 시 백업 안내와 명시 확인(취소하면 요청 없음)', async () => {
  const { openEditor } = require('./helpers/editor-page');
  const ctx = await setupAmbig(2, '2,500원');
  let answer = false;
  const editor = await openEditor(ctx.storage, { confirmAnswer: () => answer });
  editor.click(editor.$('conflictOpen'));
  assert.ok(await waitFor(() => editor.$('conflictBody').querySelector('select[data-pair]'), 3000));
  const text = editor.$('conflictBody').textContent;
  assert.match(text, /이전 버전의 배송비에는 판매자 정보가 없어 새 배송비와 정확하게 연결할 수 없습니다\./);
  assert.match(text, /판매자 s1/, '새 배송비 판매자 근거(s1) 표시 없음');
  assert.match(text, /판매자 s2/);
  assert.match(text, /백업/, '삭제 백업 안내 없음');
  // 사용자 승인 문구(2026-12-05)로 기대값 변경: "새 배송비로 교체하면 … 새 행에 자동 반영되지 않습니다 …" (의미 동일 — 새 행에 자동 적용하지 않음)
  assert.match(text, /새 행에 자동 반영되지 않습니다/, '삭제 시 새 행에 자동 적용하지 않는다는 안내 없음');
  for (const select of editor.$('conflictBody').querySelectorAll('select[data-pair]')) {
    assert.ok(![...select.options].some(o => ctx.legacy.some(l => l.id === o.value)), '모호한데 이전 배송비 짝 선택지');
  }
  for (const l of ctx.legacy) {
    const left = editor.$('conflictBody').querySelector(`select[data-leftover="${l.id}"]`);
    assert.ok(left, '이전 행 처리 선택 없음');
    assert.ok(![...left.options].some(o => o.value === 'keep'), '이중 청구가 되는 유지 선택지');
    assert.ok(![...left.options].some(o => o.value === 'exclude'));
  }
  for (const select of editor.$('conflictBody').querySelectorAll('select[data-pair]')) select.value = 'new';
  for (const select of editor.$('conflictBody').querySelectorAll('select[data-leftover]')) select.value = [...select.options].some(o => o.value === 'delete' && ctx.legacy.some(l => l.id === select.dataset.leftover)) ? 'delete' : 'keep';
  const ops = () => Object.keys(ctx.storage.data.draft.done || {}).length + ctx.storage.keys('draftOp:').length;
  const before = ops();
  const confirms = editor.calls.confirm.length;
  editor.click(editor.$('conflictBody').querySelector('button[data-action="s1-resolve"]'));
  await sleep(300);
  assert.ok(editor.calls.confirm.length > confirms, '이전 배송비 삭제에 명시 확인 없음');
  assert.match(editor.calls.confirm.at(-1), /백업/);
  assert.equal(ops(), before, '확인을 취소했는데 요청을 보냄');
  answer = true;
  editor.click(editor.$('conflictBody').querySelector('button[data-action="s1-resolve"]'));
  assert.ok(await waitFor(() => !ctx.storage.data.draft.openIdentityReviews?.[ctx.s1.id], 4000), '확인했는데 적용되지 않음');
  assert.equal(shipsOfMall(ctx.storage).length, 2);
  editor.close();
});

test('AMBIG-EDITOR-1x1: 1:1 이면 편집기가 이전 배송비 행을 짝 선택지로 보여 준다(자동 선택 없음)', async () => {
  const { openEditor } = require('./helpers/editor-page');
  const ctx = await setupAmbig(1, null);
  const editor = await openEditor(ctx.storage);
  editor.click(editor.$('conflictOpen'));
  assert.ok(await waitFor(() => editor.$('conflictBody').querySelector('select[data-pair]'), 3000));
  const shipSelect = [...editor.$('conflictBody').querySelectorAll('select[data-pair]')].find(select => select.dataset.pair === String(ctx.shipIdx[0]));
  assert.ok([...shipSelect.options].some(o => o.value === ship(0).id), '1:1 인데 짝 선택지 없음');
  assert.equal(shipSelect.value, '', '자동 선택');
  editor.close();
});
