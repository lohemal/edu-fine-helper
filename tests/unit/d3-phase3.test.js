// P2-2d3 3차(사용자 승인 2026-12-04) — identity-resolve 짝 지정(pairs·leftovers)·S1 해결, kept{itemId:oh}, SI2·SI4, 배송 그룹 S1 해결.
// 근거: storage-design §13-3(S1 해결)·§13-8·§13-16 SI1~SI10, release-gate 2026-12-04-s1-discard-d3-gate §1-2·§5-2. 합성 11번가 DOM 만.
// 범위 밖(이 파일이 기대하지 않음): 삭제된 품목의 S2 복구·제외 뒤 members 재결속·손상 excluded 복구(결정 필요 — 보고).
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
async function submitRaw(storage, DS, op) { const result = await DS.submit(op); await settle(storage); return clone(result); }
// Codex f41bdc9 M-F41-1: 짝 지정 형식은 gen·recordDigest 필수 — 시험 요청에 token 이 없으면 최신 포인터의 token 을 붙인다(편집기와 같은 방식, 단언 불변).
//  포인터가 없으면(이미 닫힌 S1) 형식만 맞는 다른 token 을 붙인다. token 누락 자체를 확인하는 시험은 submitRaw 를 쓴다.
async function submit(storage, DS, op) {
  if (op?.type === 'identity-resolve' && !Object.prototype.hasOwnProperty.call(op, 'resolution') && !Object.prototype.hasOwnProperty.call(op, 'gen')) {
    const pointer = storage.data.draft?.openIdentityReviews?.[op.reviewId];
    if (pointer) { const key = 'draftIdentityReview:' + op.reviewId + ':' + pointer.gen; const u = storage.ensureWorker().context.HelperUtils; op = { ...op, gen: pointer.gen, recordDigest: u.srv1.digest(u.a2.realmCopy(storage.data[key]).value).digest }; }
    else op = { ...op, gen: 'closed-review', recordDigest: 's256:' + 'Z'.repeat(43) };
  }
  return submitRaw(storage, DS, op);
}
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

// ---- 3차 공용 ----
const rid = tag => `r1-${Date.now().toString(36)}-${tag}`;
const resolveOp = (reviewId, pairs, leftovers, extra = {}) => ({ type: 'identity-resolve', source: 'editor', reviewId, pairs, leftovers, ...extra });
async function tokenOf(storage, reviewId) {
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  const key = `draftIdentityReview:${reviewId}:${gen}`;
  const u = storage.ensureWorker().context.HelperUtils;
  return { gen, key, recordDigest: u.srv1.digest(u.a2.realmCopy(storage.data[key]).value).digest };
}
const ohOp = (ex, opts, oh) => ({ ...importOp(ex, opts), oh }); // oh 만 있고 ohv 없음 → B③ unchanged 판정 없이 대응 경로(kept 비교는 oh 문자열)
// 줄 번호가 바뀐 같은 상품 → S1(key-changed) 하나
async function keyChangedSetup() {
  const { storage, DS } = await firstImport(eCart(eSeller([eItem({ seq: 4001, product: 9001, name: '[테스트] 색연필' })])), ['old']);
  await edit(storage, DS, 'old', { option: 'BOX' });
  const { op } = await importAt(storage, DS, eCart(eSeller([eItem({ seq: 4002, product: 9001, name: '[테스트] 색연필', price: '3,300' })])), ['inc'], 1, 'kc');
  const [s1] = openS1(storage);
  assert.equal(s1?.detail?.reason, 'key-changed', '전제: S1(key-changed)');
  return { storage, DS, reviewId: s1.id, op };
}

// ================================ identity-resolve 짝 지정 ================================
test('D3P3-PAIR-EXISTING: S1 새 품목을 기존 품목과 같은 상품으로 지정하면 id·규격 유지 + 장바구니 값·origin 반영(3자 비교), S1 닫힘(identityResolved user)·상세 정리·Excel 허용, 같은 장바구니 재가져오기에서 재발 없음', async () => {
  const { storage, DS, reviewId } = await keyChangedSetup();
  const token = await tokenOf(storage, reviewId);
  const result = await submit(storage, DS, resolveOp(reviewId, { 0: 'old' }, {}, { gen: token.gen, recordDigest: token.recordDigest }));
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const old = itemOf(storage, 'old');
  assert.deepEqual({ option: old.option, totalPrice: old.totalPrice, line: old.origin.line }, { option: 'BOX', totalPrice: 3300, line: 'basket:4002' });
  assert.deepEqual(products(storage).map(item => item.id), ['old'], '새 품목이 추가됨');
  assert.equal(storage.data.draft.openIdentityReviews?.[reviewId], undefined, 'S1 이 닫히지 않음');
  assert.equal(storage.data.draft.identityResolved?.[reviewId]?.how, 'user');
  assert.equal(storage.data[token.key], undefined, '상세 키 미정리(SI8)');
  assert.equal((await exportFiles(storage)).length, 1, '해결 뒤 Excel 차단');
  await importAt(storage, DS, eCart(eSeller([eItem({ seq: 4002, product: 9001, name: '[테스트] 색연필', price: '3,300' })])), ['again'], 2, 'again');
  assert.deepEqual(openS1(storage), [], '해결한 S1 이 같은 장바구니에서 재발(SI6)');
});

test('D3P3-PAIR-NEW-LEFTOVERS: "새 품목" + 남은 후보 keep/exclude/delete — keep 은 그대로, exclude 는 Excel 제외, delete 는 백업을 먼저 쓰고 삭제', async () => {
  for (const choice of ['keep', 'exclude', 'delete']) {
    const { storage, DS, reviewId } = await keyChangedSetup();
    const before = itemOf(storage, 'old');
    const result = await submit(storage, DS, resolveOp(reviewId, { 0: 'new' }, { old: choice }));
    assert.equal(result.status, 'applied', `${choice}: ${JSON.stringify(result)}`);
    const added = products(storage).filter(item => item.id !== 'old');
    assert.equal(added.length, 1, `${choice}: 새 품목 추가`);
    assert.equal(added[0].origin.line, 'basket:4002');
    if (choice === 'keep') assert.deepEqual(itemOf(storage, 'old'), before, 'keep 인데 바뀜');
    if (choice === 'exclude') { const { excluded, ...rest } = itemOf(storage, 'old'); assert.equal(U.isExcludedRecord(excluded), true, '정상 제외 형식 아님'); assert.deepEqual({ ...rest, provenance: before.provenance }, before); }
    if (choice === 'delete') {
      assert.equal(itemOf(storage, 'old'), undefined, '삭제되지 않음');
      const backups = storage.keys('draftBackup:').map(key => storage.data[key]);
      assert.ok(backups.some(b => JSON.stringify(b).includes('"BOX"') && b.conflict?.items?.some(e => e.itemId === 'old' && e.current?.option === 'BOX')), '삭제 후보의 사용자 값이 백업에 없음');
      assert.equal(U.isRegularBackup(backups[0], reviewId, result.requestId), true, '정상 백업 형식 아님');
    }
    assert.equal(storage.data.draft.openIdentityReviews?.[reviewId], undefined, `${choice}: S1 이 닫히지 않음`);
  }
});

test('D3P3-PAIR-INVALID: 기록에 없는 itemId·순번, 같은 itemId 중복 짝, 빠진 순번·후보, 짝 지은 후보의 leftovers, 허용 밖 값은 invalid(identity-pairs-invalid) — 효과 0', async () => {
  const { storage, DS, reviewId } = await keyChangedSetup();
  const before = clone(storage.data.draft);
  for (const [label, pairs, leftovers] of [
    ['unknown-item', { 0: 'nope' }, { old: 'keep' }],
    ['unknown-index', { 0: 'new', 1: 'new' }, { old: 'keep' }],
    ['missing-index', {}, { old: 'keep' }],
    ['missing-leftover', { 0: 'new' }, {}],
    ['paired-leftover', { 0: 'old' }, { old: 'keep' }],
    ['bad-value', { 0: 'new' }, { old: 'drop' }],
    ['not-object', 'x', {}]
  ]) {
    const result = await submit(storage, DS, resolveOp(reviewId, pairs, leftovers));
    assert.equal(result.status, 'invalid', `${label}: ${JSON.stringify(result)}`);
    assert.equal(result.code, 'identity-pairs-invalid', label);
    assert.deepEqual(clone(storage.data.draft.items), before.items, `${label}: 품목이 바뀜`);
    assert.deepEqual(clone(storage.data.draft.openIdentityReviews), before.openIdentityReviews, `${label}: S1 이 바뀜`);
  }
});

test('D3P3-PAIR-DUP-ITEM: 두 새 품목을 같은 기존 품목에 짝 지으면 invalid', async () => {
  const twoRows = seqs => eCart(eSeller(seqs.map(seq => eItem({ seq, product: 9101, name: '[테스트] 같은 상품' }))));
  const { storage, DS } = await firstImport(twoRows([4101]), ['one']);
  const ex = cart(twoRows([4102, 4103]), ['i1', 'i2']);
  const op = importOp(ex, { at: at(1), tag: 'dup2', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  const [s1] = openS1(storage);
  assert.ok(s1, '전제: S1');
  const result = await submit(storage, DS, resolveOp(s1.id, { 0: 'one', 1: 'one' }, {}));
  assert.equal(result.status, 'invalid');
  assert.equal(result.code, 'identity-pairs-invalid');
});

test('D3P3-PAIR-STALE: 후보 품목이 그사이 바뀌면 stale-review(효과 0) — 기록은 최신 후보로 새 세대가 되고, 그 token 으로 다시 해결하면 적용', async () => {
  const { storage, DS, reviewId } = await keyChangedSetup();
  const token = await tokenOf(storage, reviewId);
  await edit(storage, DS, 'old', { name: '[테스트] 색연필(고침)' });
  const items = clone(storage.data.draft.items);
  const stale = await submit(storage, DS, resolveOp(reviewId, { 0: 'old' }, {}, { gen: token.gen, recordDigest: token.recordDigest }));
  assert.equal(stale.status, 'stale', JSON.stringify(stale));
  assert.equal(stale.code, 'stale-review');
  assert.deepEqual(clone(storage.data.draft.items), items, 'stale 인데 품목이 바뀜');
  const fresh = await tokenOf(storage, reviewId);
  assert.notEqual(fresh.gen, token.gen, '기록이 최신 후보로 갱신되지 않음');
  assert.equal(storage.data[fresh.key].candidates?.[0]?.currentRev ?? storage.data[fresh.key].groups[0].candidates[0].currentRev, storage.data.draft.revs.old);
  for (const [label, extra] of [['gen', { gen: token.gen }], ['digest', { gen: fresh.gen, recordDigest: 's256:' + 'A'.repeat(43) }]]) {
    const result = await submit(storage, DS, resolveOp(reviewId, { 0: 'old' }, {}, extra));
    assert.equal(result.code, 'stale-review', label);
  }
  const ok = await submit(storage, DS, resolveOp(reviewId, { 0: 'old' }, {}, { gen: fresh.gen, recordDigest: fresh.recordDigest }));
  assert.equal(ok.status, 'applied', JSON.stringify(ok));
  assert.equal(itemOf(storage, 'old').name, '[테스트] 색연필(고침)', '사용자 품명이 덮어써짐(3자 비교)');
});

test('D3P3-PAIR-DUPLICATE-AND-HELD: 같은 요청 재전송은 다시 적용하지 않고, 관측 순서 보류 S1 에는 짝 지정이 적용되지 않는다(discard-held 전용)', async () => {
  const { storage, DS, reviewId } = await keyChangedSetup();
  const dupToken = await tokenOf(storage, reviewId); // 재전송이 같은 내용이 되도록 token 을 처음부터 담는다(M-F41-1)
  const op = { ...resolveOp(reviewId, { 0: 'old' }, {}, { gen: dupToken.gen, recordDigest: dupToken.recordDigest }), requestId: rid('dupres') };
  assert.equal((await submit(storage, DS, op)).status, 'applied');
  const seq = storage.data.draft.seq;
  assert.equal((await submit(storage, DS, clone(op))).status, 'duplicate');
  assert.equal(storage.data.draft.seq, seq, '다시 적용됨');
  const again = await submit(storage, DS, resolveOp(reviewId, { 0: 'old' }, {}));
  assert.equal(again.code, 'stale-review', '닫힌 S1 에 다른 요청이 적용됨');
  // 관측 순서 보류 S1
  const held = createStorage();
  const HDS = await client(held);
  const newer = importOp(cart(eCart(eSeller([eItem({ seq: 4201, product: 9201, name: '[테스트] 보류' })])), ['h']), { at: at(5), tag: 'newer', baseSeq: 0 });
  await submit(held, HDS, newer);
  const older = importOp(cart(eCart(eSeller([eItem({ seq: 4201, product: 9201, name: '[테스트] 보류', price: '2,000' })])), ['h2']), { at: at(1), tag: 'older', baseSeq: held.data.draft.seq });
  await submit(held, HDS, older);
  const [hs1] = openS1(held);
  assert.equal(hs1?.detail?.reason, 'observation-out-of-order', '전제: 관측 보류 S1');
  const result = await submit(held, HDS, resolveOp(hs1.id, { 0: 'h' }, {}));
  assert.equal(result.status, 'invalid');
  assert.equal(result.code, 'identity-pairs-invalid');
  assert.equal(itemOf(held, 'h').totalPrice, 3000, '보류된 오래된 값이 적용됨');
});

// ================================ kept{itemId:oh} ================================
test('D3P3-KEPT: removal-unconfirmed 를 사용자가 keep 으로 해결하면 그 관측(oh) 기준으로 기록 — 같은 oh 의 다음 가져오기는 재생성 안 함, oh 가 다르면 다시 묻는다', async () => {
  const two = price => eCart(eSeller([eItem({ seq: 4301, product: 9301, name: '[테스트] 남는', price }), eItem({ seq: 4302, product: 9302, name: '[테스트] 빠지는' })]));
  const one = price => eCart(eSeller([eItem({ seq: 4301, product: 9301, name: '[테스트] 남는', price })]));
  const storage = createStorage();
  const DS = await client(storage);
  await submit(storage, DS, ohOp(cart(two('1,000'), ['keep', 'gone']), { at: at(0), tag: 'k0', baseSeq: 0 }, 's256:ohA'));
  await submit(storage, DS, ohOp(cart(one('1,100'), ['n1']), { at: at(1), tag: 'k1', baseSeq: storage.data.draft.seq }, 's256:ohB'));
  const [s1] = openS1(storage);
  assert.equal(s1?.detail?.reason, 'removal-unconfirmed', '전제: 부재 S1');
  const result = await submit(storage, DS, resolveOp(s1.id, {}, { gone: 'keep' }));
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.deepEqual(clone(storage.data.draft.identityResolved[s1.id].kept), { gone: 's256:ohB' }, 'kept 기록');
  const same = ohOp(cart(one('1,100'), ['n2']), { at: at(2), tag: 'k2', baseSeq: storage.data.draft.seq }, 's256:ohB');
  await submit(storage, DS, same);
  assert.ok(applyPath(storage, same), '전제: 대응 경로');
  assert.deepEqual(openS1(storage), [], '같은 관측(oh)인데 removal-unconfirmed 재생성');
  assert.ok(itemOf(storage, 'gone'), '유지한 품목이 지워짐');
  await submit(storage, DS, ohOp(cart(one('1,200'), ['n3']), { at: at(3), tag: 'k3', baseSeq: storage.data.draft.seq }, 's256:ohC'));
  assert.ok(allGroups(storage).some(g => g.reason === 'removal-unconfirmed' && g.candidates.some(c => c.itemId === 'gone')), '관측이 달라졌는데 다시 묻지 않음(자동 유지)');
});

// ================================ SI4·SI2 ================================
test('D3P3-SI4: 부재 S1 의 품목이 다음 완전 판독에서 다시 모호하지 않게 대응되면 그 S1 은 자동으로 닫힌다(obsolete)', async () => {
  const two = eCart(eSeller([eItem({ seq: 4401, product: 9401, name: '[테스트] 가' }), eItem({ seq: 4402, product: 9402, name: '[테스트] 나' })]));
  const { storage, DS } = await firstImport(two, ['ga', 'na']);
  await importAt(storage, DS, eCart(eSeller([eItem({ seq: 4401, product: 9401, name: '[테스트] 가' })])), ['n1'], 1, 'si4a');
  const [s1] = openS1(storage);
  assert.ok(s1, '전제: 부재 S1');
  await importAt(storage, DS, two, ['m1', 'm2'], 2, 'si4b');
  assert.deepEqual(openS1(storage), [], '대응이 다시 명확해졌는데 S1 이 남음');
  assert.equal(storage.data.draft.identityResolved?.[s1.id]?.how, 'obsolete');
  assert.deepEqual(products(storage).map(item => item.id).sort(), ['ga', 'na']);
});
// ---- SI2(§13-16, 사용자 승인 2026-12-04): (mall, groupKey) 마다 열린 review 하나 — 같은 묶음 S1 을 다시 만드는 가져오기는 기존 review 를 새 관측으로 갱신 ----
const si2Two = eCart(eSeller([eItem({ seq: 4501, product: 9501, name: '[테스트] 가' }), eItem({ seq: 4502, product: 9502, name: '[테스트] 나' })]));
const si2One = price => eCart(eSeller([eItem({ seq: 4501, product: 9501, name: '[테스트] 가', price })]));
async function si2Setup() {
  const { storage, DS } = await firstImport(si2Two, ['ga', 'na']);
  await importAt(storage, DS, si2One('3,100'), ['n1'], 1, 'si2a');
  const [first] = openS1(storage);
  assert.equal(first?.detail?.reason, 'removal-unconfirmed', '전제: 부재 S1');
  return { storage, DS, first };
}
test('D3P3-SI2: 같은 묶음에서 S1 이 계속되는 가져오기를 반복해도 열린 review 는 하나(같은 reviewId 새 세대 — 새 관측·후보 rev·refreshedAt)이고 상세 기록도 정리 뒤 하나', async () => {
  const { storage, DS, first } = await si2Setup();
  const { op } = await importAt(storage, DS, si2One('3,200'), ['n2'], 2, 'si2b');
  const open = openS1(storage);
  assert.equal(open.length, 1, '열린 review 가 둘');
  assert.equal(open[0].id, first.id, '같은 묶음인데 새 reviewId');
  assert.notEqual(open[0].pointer.gen, first.pointer.gen, '새 관측으로 갱신되지 않음');
  assert.equal(open[0].detail.creator, op.requestId, '갱신한 요청이 상세 creator 가 아님');
  assert.equal(typeof open[0].detail.refreshedAt, 'string', 'refreshedAt 없음');
  assert.equal(open[0].detail.groups[0].candidates[0].currentRev, storage.data.draft.revs.na, '후보 rev 가 최신이 아님');
  assert.equal(itemOf(storage, 'ga').totalPrice, 3200, '대응 품목은 일반 규칙대로 갱신');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.deepEqual(storage.keys('draftIdentityReview:'), [`draftIdentityReview:${first.id}:${open[0].pointer.gen}`], '옛 세대 상세가 정리되지 않음');
  assert.equal((await exportFiles(storage)).length, 0, 'S1 이 열려 있는데 Excel 생성');
});
test('D3P3-SI2-Q6: 관측 순서 보류 S1(observation-out-of-order)은 SI2 갱신·대체·자동 종료 대상이 아니다 — 같은 쇼핑몰 대응 S1 만 갱신', async () => {
  const { storage, DS } = await firstImport(si2Two, ['ga', 'na']);
  await importAt(storage, DS, si2One('3,100'), ['n1'], 5, 'q6a');
  const [apply] = openS1(storage);
  const older = importOp(cart(si2One('2,900'), ['o1']), { at: at(3), tag: 'q6old', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, older);
  const held = openS1(storage).find(entry => entry.detail?.reason === 'observation-out-of-order');
  assert.ok(held, '전제: 관측 보류 S1');
  const heldBefore = clone(held);
  await importAt(storage, DS, si2One('3,300'), ['n2'], 6, 'q6b');
  const open = openS1(storage);
  assert.equal(open.length, 2, `열린 S1 수 ${open.length}`);
  const heldAfter = open.find(entry => entry.id === held.id);
  assert.ok(heldAfter, '관측 보류 S1 이 닫히거나 대체됨(Q6)');
  assert.deepEqual(clone(heldAfter), heldBefore, '관측 보류 S1 이 갱신됨(Q6)');
  const applyAfter = open.find(entry => entry.id === apply.id);
  assert.ok(applyAfter && applyAfter.pointer.gen !== apply.pointer.gen, '대응 S1 이 같은 reviewId 로 갱신되지 않음');
  assert.equal(storage.data.draft.identityResolved?.[held.id], undefined, '관측 보류 S1 에 종료 증거');
});
test('D3P3-SI2-FAILURE: SI2 갱신의 draft 쓰기가 자동 재시도 끝까지 실패하면 열린 표식·done 무변경(미커밋 세대 비노출), 다음 회차 1회 적용·상세 키 중복 없음, 같은 요청 재전송은 duplicate', async () => {
  const { storage, DS, first } = await si2Setup();
  const op = importOp(cart(si2One('3,200'), ['n2']), { at: at(2), tag: 'si2f', baseSeq: storage.data.draft.seq });
  let failed = false;
  storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { failed = true; return true; } return false; };
  const firstResult = await submitRaw(storage, DS, op);
  await waitFor(() => failed && storage.data.draftQueueStatus?.state === 'blocked', 8000);
  assert.ok(failed, '전제: 실패 주입');
  assert.notEqual(firstResult.status, 'applied', `쓰기 실패인데 성공 응답 ${JSON.stringify(firstResult)}`);
  assert.deepEqual(clone(storage.data.draft.openIdentityReviews), { [first.id]: clone(first.pointer) }, '쓰기 실패 뒤 열린 표식이 바뀜');
  assert.equal(storage.data.draft.done[op.requestId], undefined, '쓰기 실패인데 완료 기록');
  storage.failWhen = null;
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', '재처리 뒤 적용되지 않음');
  const open = openS1(storage);
  assert.equal(open.length, 1);
  assert.equal(open[0].id, first.id);
  assert.notEqual(open[0].pointer.gen, first.pointer.gen);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.deepEqual(storage.keys('draftIdentityReview:'), [`draftIdentityReview:${first.id}:${open[0].pointer.gen}`], '상세 키 중복');
  const seq = storage.data.draft.seq;
  const again = await submitRaw(storage, DS, clone(op));
  assert.equal(again.status, 'duplicate', JSON.stringify(again));
  assert.equal(storage.data.draft.seq, seq, '재전송이 다시 적용됨');
  assert.deepEqual(clone(storage.data.draft.openIdentityReviews[first.id]), clone(open[0].pointer), '재전송이 세대를 바꿈');
});
test('D3P3-SI2-RETRY-ONCE: 한 번의 저장소 오류 뒤 같은 처리 안의 재시도가 성공하면 정상 적용(실패로 오판하지 않음) — 세대 갱신 1회', async () => {
  const { storage, DS, first } = await si2Setup();
  const op = importOp(cart(si2One('3,200'), ['n2']), { at: at(2), tag: 'si2r', baseSeq: storage.data.draft.seq });
  let failed = false;
  storage.failWhen = value => { if (!failed && Object.prototype.hasOwnProperty.call(value, 'draft')) { failed = true; return true; } return false; };
  const result = await submitRaw(storage, DS, op);
  storage.failWhen = null;
  assert.ok(failed, '전제: 실패 주입');
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const open = openS1(storage);
  assert.equal(open.length, 1);
  assert.equal(open[0].id, first.id);
  assert.notEqual(open[0].pointer.gen, first.pointer.gen);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.keys('draftIdentityReview:').length, 1, '상세 키 중복');
});
test('D3P3-SI2-STALE (SI5): 갱신 전 세대 token 으로 보낸 해결 요청은 stale-review — 효과 0, 최신 세대 token 은 적용', async () => {
  const { storage, DS, first } = await si2Setup();
  const oldToken = await tokenOf(storage, first.id);
  await importAt(storage, DS, si2One('3,200'), ['n2'], 2, 'si2s');
  const before = clone(storage.data.draft);
  const stale = await submitRaw(storage, DS, resolveOp(first.id, {}, { na: 'delete' }, { gen: oldToken.gen, recordDigest: oldToken.recordDigest }));
  assert.equal(stale.code, 'stale-review', JSON.stringify(stale));
  assert.deepEqual(clone(storage.data.draft.items), before.items, '옛 세대 해결이 품목을 바꿈');
  assert.deepEqual(clone(storage.data.draft.openIdentityReviews), before.openIdentityReviews);
  const fresh = await submit(storage, DS, resolveOp(first.id, {}, { na: 'keep' }));
  assert.equal(fresh.status, 'applied', JSON.stringify(fresh));
  assert.deepEqual(openS1(storage), []);
});
test('D3P3-SI2-DEDUP: 같은 묶음을 가리키는 열린 review 가 이미 둘이면(SI2 이전 저장 상태) 새 가져오기가 가장 오래된 review 하나로 갱신하고 나머지는 superseded 로 닫는다', async () => {
  const { storage, DS, first } = await si2Setup();
  const dupId = 'r1-0-si2dup';
  const dupGen = 'gen-dup';
  const detail = clone(first.detail);
  storage.data[`draftIdentityReview:${dupId}:${dupGen}`] = { ...detail, id: dupId, gen: dupGen, creator: dupId, createdSeq: first.pointer.createdSeq + 1 };
  storage.data.draft = { ...storage.data.draft, openIdentityReviews: { ...storage.data.draft.openIdentityReviews, [dupId]: { gen: dupGen, createdSeq: first.pointer.createdSeq + 1, mall: MALL } } };
  const { op } = await importAt(storage, DS, si2One('3,200'), ['n2'], 2, 'si2d');
  const open = openS1(storage);
  assert.deepEqual(open.map(entry => entry.id), [first.id], `열린 review ${open.map(entry => entry.id).join(', ')}`);
  assert.notEqual(open[0].pointer.gen, first.pointer.gen);
  const evidence = clone(storage.data.draft.identityResolved?.[dupId]);
  assert.equal(evidence?.how, 'superseded', JSON.stringify(evidence));
  assert.equal(evidence?.requestId, op.requestId);
  assert.ok(itemOf(storage, 'na'), '중복 review 정리로 품목이 바뀜');
});

// ================================ 배송 그룹 S1 해결 ================================
test('D3P3-SHIP-RESOLVE: 배송 그룹 S1 을 "같은 배송 그룹"으로 해결하면 사용자 금액 3,000원 행에 승계(새 행 없음), "새 그룹"+delete 면 새 행 추가·이전 행 백업 삭제, 배송비 행 exclude 는 invalid — 이중 청구 없음', async () => {
  const shipCart2 = extra => eCart(eSeller([eItem({ seq: 4601, product: 9601, name: '[테스트] 배송 상품' }), ...(extra ? [eItem({ seq: 4602, product: 9602, name: '[테스트] 추가 상품' })] : [])], 's1', '2,500원'));
  const setup = async () => {
    const { storage, DS } = await firstImport(shipCart2(false), ['p']);
    const ship = shippingRows(storage)[0];
    await edit(storage, DS, ship.id, { totalPrice: 3000, shipping: { ...ship.shipping, status: 'paid', confirmedByUser: true } });
    await importAt(storage, DS, shipCart2(true), ['p2', 'x'], 1, 'shipgrp');
    const s1 = openS1(storage).find(entry => (entry.detail.groups || []).some(g => g.reason === 'shipping-group'));
    assert.ok(s1, '전제: shipping-group S1');
    const index = s1.detail.groups.flatMap(g => g.incoming).findIndex(item => item.name === '배송비');
    return { storage, DS, s1, shipId: ship.id, index };
  };
  {
    const { storage, DS, s1, shipId, index } = await setup();
    const result = await submit(storage, DS, resolveOp(s1.id, { [index]: shipId }, {}));
    assert.equal(result.status, 'applied', JSON.stringify(result));
    assert.deepEqual(shippingRows(storage).map(item => ({ id: item.id, totalPrice: item.totalPrice })), [{ id: shipId, totalPrice: 3000 }], '승계 실패·이중 행');
    assert.equal(itemOf(storage, shipId).shipping.group.members.length, 2, '그룹 구성이 새 관측으로 갱신되지 않음');
    assert.equal(U.exportRows(storage.data.draft.items).slice(1).filter(row => row[0] === '배송비').length, 1, 'Excel 배송비 이중');
  }
  {
    const { storage, DS, s1, shipId, index } = await setup();
    const bad = await submit(storage, DS, resolveOp(s1.id, { [index]: 'new' }, { [shipId]: 'exclude' }));
    assert.equal(bad.code, 'identity-pairs-invalid', '배송비 행 exclude 허용');
    const result = await submit(storage, DS, resolveOp(s1.id, { [index]: 'new' }, { [shipId]: 'delete' }));
    assert.equal(result.status, 'applied', JSON.stringify(result));
    assert.deepEqual(shippingRows(storage).map(item => item.totalPrice), [2500], '새 그룹 행만 남아야 함');
    assert.ok(storage.keys('draftBackup:').some(key => JSON.stringify(storage.data[key]).includes(shipId)), '삭제한 사용자 배송비 행 백업 없음');
  }
});

// ================================ 편집기 S1 짝 지정 UI ================================
test('D3P3-EDITOR-PAIRS: 편집기 S1 패널에서 새 품목마다 짝(기존 품목/새 품목)과 남은 후보 처리를 고르고, 두 번 확인한 뒤 적용하면 S1 이 닫힌다', async () => {
  const { storage, reviewId } = await keyChangedSetup();
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictBody').querySelector('select[data-pair]'), 2000);
  const select = editor.$('conflictBody').querySelector('select[data-pair="0"]');
  assert.ok(select, '짝 지정 선택 없음');
  assert.deepEqual([...select.options].map(o => o.value).sort(), ['', 'new', 'old'].sort());
  select.value = 'old';
  select.dispatchEvent(new editor.window.Event('change', { bubbles: true }));
  editor.click(editor.$('conflictBody').querySelector('button[data-action="s1-resolve"]'));
  assert.ok(await waitFor(() => !storage.data.draft.openIdentityReviews?.[reviewId], 3000), '편집기 해결이 적용되지 않음');
  assert.ok(editor.calls.confirm.length >= 2, '2단계 확인 없음');
  assert.equal(itemOf(storage, 'old').totalPrice, 3300);
  editor.close();
});

// Codex f41bdc9 M-F41-1: 짝 지정 형식의 gen·recordDigest 는 필수(비어 있지 않은 문자열) — 누락·형식 오류·불일치는 stale-review, 효과 0
test('D3P3-TOKEN-REQUIRED (M-F41-1): token 누락(gen·recordDigest)·형식 오류·불일치는 stale-review 로 효과 없이 끝나고, 정확한 token 이면 적용된다', async () => {
  const { storage, DS, reviewId } = await keyChangedSetup();
  const token = await tokenOf(storage, reviewId);
  const before = { items: clone(storage.data.draft.items), seq: storage.data.draft.seq, pointers: clone(storage.data.draft.openIdentityReviews) };
  for (const [label, extra] of [
    ['no-tokens', {}],
    ['no-gen', { recordDigest: token.recordDigest }],
    ['no-digest', { gen: token.gen }],
    ['empty-gen', { gen: '', recordDigest: token.recordDigest }],
    ['digest-not-string', { gen: token.gen, recordDigest: 7 }],
    ['gen-mismatch', { gen: 'g-other', recordDigest: token.recordDigest }],
    ['digest-mismatch', { gen: token.gen, recordDigest: 's256:' + 'B'.repeat(43) }]
  ]) {
    const result = await submitRaw(storage, DS, resolveOp(reviewId, { 0: 'old' }, {}, extra));
    assert.equal(result.status, 'stale', `${label}: ${JSON.stringify(result).slice(0, 200)}`);
    assert.equal(result.code, 'stale-review', label);
    assert.deepEqual(clone(storage.data.draft.items), before.items, `${label}: 품목이 바뀜`);
    assert.deepEqual(clone(storage.data.draft.openIdentityReviews), before.pointers, `${label}: S1 이 바뀜`);
  }
  const ok = await submitRaw(storage, DS, resolveOp(reviewId, { 0: 'old' }, {}, { gen: token.gen, recordDigest: token.recordDigest }));
  assert.equal(ok.status, 'applied', JSON.stringify(ok).slice(0, 200));
  assert.equal(storage.data.draft.openIdentityReviews?.[reviewId], undefined);
});
