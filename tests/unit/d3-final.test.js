// P2-2d3 남은 승인 항목(사용자 승인 2026-12-04) — 삭제된 품목의 S2 기록 닫기(choices 'discard'), M-81-2 손상 excluded 복구(excluded-repair),
// 제외된 품목이 든 배송 그룹 S1, identity-pairs-invalid 문구. 근거: storage-design §13-8·§13-16·§13-17·§13-18, release-gate 2026-12-04-s1-discard-d3-gate.
// 모든 장바구니는 합성 11번가 DOM(실제 추출기 elevenst.js 로 판독). 실제 사이트·개인 정보 없음. 관측 간격은 extractedAt 을 직접 정한다(B③ apply).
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
async function removeItem(storage, DS, id) {
  const result = await submit(storage, DS, { type: 'patch', source: 'editor', changes: [{ id, baseRev: storage.data.draft.revs[id], item: null }] });
  assert.equal(result.status, 'applied', `전제: 편집기 삭제 ${JSON.stringify(result)}`);
  assert.equal(itemOf(storage, id), undefined, '전제: 품목 삭제');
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
async function exportFiles(storage) {
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  const files = editor.calls.files;
  editor.close();
  return files;
}
const rid = tag => `r1-${Date.now().toString(36)}-${tag}`;

// ================================ 2. 삭제된 품목의 S2 기록 닫기(choices 'discard') ================================
//  resolve { conflictId, choices: { <itemId>: { <선택 필드>: 'discard' } }, seenGen } — 그 import-update 항목의 품목이 최신 draft 에 없을 때만,
//  선택 필드 전부 'discard'(섞기 불가), seenGen 필수(= 기록 gen). 품목·값을 만들거나 되살리지 않고 그 S2 표식만 닫는다. 원 기록·선택은 백업(draftBackup).
const glueCart = (qty, price) => eCart(eSeller([eItem({ seq: 2401, product: 7401, name: '[테스트] 풀', qty, price }), eItem({ seq: 2402, product: 7402, name: '[테스트] 가위', price: '1,000' })]));
async function deletedS2Setup({ fields = { quantity: 4 } } = {}) {
  const { storage, DS } = await firstImport(glueCart(1, '3,000'), ['glue', 'scis']);
  await edit(storage, DS, 'glue', fields);
  await importAt(storage, DS, glueCart(3, '9,000'), ['n', 'm'], 1, 's2');
  const [record] = conflictRecords(storage);
  assert.ok(record && record.items[0].kind === 'import-update', '전제: S2');
  await removeItem(storage, DS, 'glue');
  return { storage, DS, record: clone(storage.data[`draftConflict:${record.id}`]) };
}
const discardOp = (record, extra = {}) => ({ type: 'resolve', source: 'editor', conflictId: record.id, choices: { glue: { quantity: 'discard' } }, seenGen: record.gen, ...extra });
test('D3F-S2-DISCARD: 삭제된 품목의 S2 는 discard 로 기록만 닫는다 — 품목·값 생성/복원 없음, 다른 품목 불변, 원 기록·선택·사유는 백업(정상 백업 형식), Excel 허용', async () => {
  const { storage, DS, record } = await deletedS2Setup();
  const items = clone(storage.data.draft.items);
  const tomb = clone(storage.data.draft.metaTombstone);
  const op = { ...discardOp(record), requestId: rid('s2d') };
  const result = await submit(storage, DS, op);
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.deepEqual(clone(storage.data.draft.items), items, '품목이 생기거나 바뀜');
  assert.deepEqual(clone(storage.data.draft.metaTombstone), tomb, '삭제 기록이 바뀜');
  assert.equal(storage.data.draft.openConflicts?.[record.id], undefined, 'S2 표식이 남음');
  assert.equal(storage.data.draft.resolved?.[record.id]?.r, op.requestId, '해결 증거 없음');
  assert.equal(storage.data[`draftConflict:${record.id}`], undefined, '닫힌 기록 키가 남음');
  const backupKey = `draftBackup:${record.id}:${op.requestId}`;
  assert.deepEqual(storage.keys('draftBackup:'), [backupKey]);
  const backup = storage.data[backupKey];
  assert.equal(U.isRegularBackup(backup, record.id, op.requestId), true, '정상 백업 형식이 아님');
  assert.deepEqual(clone(backup.conflict), record, '원 충돌 기록이 백업에 그대로 남지 않음');
  assert.deepEqual(clone(backup.choices), { glue: { quantity: 'discard' } }, '닫은 사유(선택)가 백업에 없음');
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
  const files = await exportFiles(storage);
  assert.equal(files.length, 1, '닫은 뒤 Excel 차단');
  assert.deepEqual(files[0].rows.slice(1).map(row => row[0]), ['[테스트] 가위', '배송비'], '삭제된 품목이 Excel 에 다시 나타남');
});
test('D3F-S2-DISCARD-PRESENT: 품목이 최신 draft 에 있으면 discard 는 invalid — 효과 없음(표식·기록·품목 불변)', async () => {
  const { storage, DS } = await firstImport(glueCart(1, '3,000'), ['glue', 'scis']);
  await edit(storage, DS, 'glue', { quantity: 4 });
  await importAt(storage, DS, glueCart(3, '9,000'), ['n', 'm'], 1, 's2');
  const [record] = conflictRecords(storage);
  const before = clone(storage.data.draft.items);
  const result = await submit(storage, DS, discardOp(record));
  assert.equal(result.status, 'invalid', JSON.stringify(result));
  assert.deepEqual(clone(storage.data.draft.items), before);
  assert.ok(storage.data.draft.openConflicts?.[record.id]);
  assert.deepEqual(clone(storage.data[`draftConflict:${record.id}`]), clone(record), '기록이 바뀜');
  assert.deepEqual(storage.keys('draftBackup:'), []);
});
test('D3F-S2-DISCARD-TOKEN: seenGen 누락·불일치는 stale(효과 0), discard 와 current 섞기는 invalid, 삭제된 품목에 current/incoming 은 기존대로 stale', async () => {
  const { storage, DS, record } = await deletedS2Setup({ fields: { quantity: 4, totalPrice: 5000 } });
  assert.deepEqual(Object.keys(record.items[0].fields).sort(), ['quantity', 'totalPrice'], '전제: 두 필드 S2');
  const snapshot = () => clone({ items: storage.data.draft.items, open: storage.data.draft.openConflicts, backups: storage.keys('draftBackup:') });
  const before = snapshot();
  const all = { glue: { quantity: 'discard', totalPrice: 'discard' } };
  const cases = [
    [{ seenGen: undefined, choices: all }, 'stale'],
    [{ seenGen: 's256:' + 'A'.repeat(43), choices: all }, 'stale'],
    [{ choices: { glue: { quantity: 'discard', totalPrice: 'current' } } }, 'invalid'],
    [{ choices: { glue: { quantity: 'discard' } } }, 'invalid'],
    [{ choices: { glue: 'discard' } }, 'invalid']
  ];
  for (const [extra, status] of cases) {
    const op = discardOp(record, extra);
    if (extra.seenGen === undefined && Object.prototype.hasOwnProperty.call(extra, 'seenGen')) delete op.seenGen;
    const result = await submit(storage, DS, op);
    assert.equal(result.status, status, `${JSON.stringify(extra)}: ${JSON.stringify(result)}`);
    assert.deepEqual(snapshot(), before, `${JSON.stringify(extra)}: 효과 발생`);
  }
  const legacy = await submit(storage, DS, discardOp(clone(storage.data[`draftConflict:${record.id}`]), { choices: { glue: { quantity: 'current', totalPrice: 'current' } } }));
  assert.equal(legacy.status, 'stale', `삭제된 품목에 current 선택 — 기존 동작 변경: ${JSON.stringify(legacy)}`);
  assert.deepEqual(snapshot().items, before.items);
  const fresh = clone(storage.data[`draftConflict:${record.id}`]);
  const ok = await submit(storage, DS, discardOp(fresh, { choices: all }));
  assert.equal(ok.status, 'applied', JSON.stringify(ok));
});
test('D3F-S2-DISCARD-DUP: 같은 요청 재전송은 duplicate(다시 적용 없음), 새 요청은 already-resolved/missing-conflict — 효과 없음', async () => {
  const { storage, DS, record } = await deletedS2Setup();
  const op = { ...discardOp(record), requestId: rid('s2dup') };
  assert.ok(['applied', 'duplicate'].includes((await submit(storage, DS, op)).status));
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
  const seq = storage.data.draft.seq;
  const items = clone(storage.data.draft.items);
  assert.equal((await submit(storage, DS, clone(op))).status, 'duplicate');
  assert.equal(storage.data.draft.seq, seq, '재전송이 다시 적용됨');
  const resolved = clone(storage.data.draft.resolved[record.id]);
  const other = await submit(storage, DS, discardOp(record));
  assert.ok(['already-resolved', 'missing-conflict'].includes(other.status), other.status);
  assert.deepEqual(clone(storage.data.draft.resolved[record.id]), resolved, '해결 증거가 바뀜');
  assert.deepEqual(clone(storage.data.draft.items), items);
  assert.equal(storage.keys('draftBackup:').length, 1, '백업 중복');
});
test('D3F-S2-DISCARD-FAIL: draft 쓰기가 재시도 끝까지 실패하면 성공 응답 없음·표식 유지 → 다음 회차 1회 적용, readback 이 되돌려지면 성공으로 응답하지 않고 pending 보존', async () => {
  const { storage, DS, record } = await deletedS2Setup();
  const op = { ...discardOp(record), requestId: rid('s2fail'), createdAt: new Date().toISOString() };
  let failed = false;
  storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { failed = true; return true; } return false; };
  const first = await submit(storage, DS, op);
  await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
  storage.failWhen = null;
  assert.ok(failed, '전제: 실패 주입');
  assert.notEqual(first.status, 'applied', JSON.stringify(first));
  assert.ok(storage.data.draft.openConflicts?.[record.id], '쓰기 실패인데 표식이 닫힘');
  assert.equal(storage.data.draft.done[op.requestId], undefined);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', '재처리 뒤 적용되지 않음');
  assert.equal(storage.data.draft.openConflicts?.[record.id], undefined);
  assert.equal(storage.keys('draftBackup:').length, 1, '백업 중복');
  // readback 되돌림
  const second = await deletedS2Setup();
  const op2 = { ...discardOp(second.record), requestId: rid('s2rb'), createdAt: new Date().toISOString() };
  const prior = clone(second.storage.data.draft);
  let reverted = false;
  second.storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.resolved?.[second.record.id]) { reverted = true; second.storage.data.draft = clone(prior); } }; // 구간 동안 계속 되돌림
  second.storage.data[`draftOp:${op2.requestId}`] = op2; // 조정자 직접 처리(store 의 응답 대기·재확인 없이 이 회차 응답만 본다 — S1-DISCARD readback 시험과 같은 방식)
  const result = (await second.storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op2.requestId })).result;
  second.storage.afterSet = null;
  assert.ok(reverted, '전제: readback 되돌림 주입');
  assert.notEqual(result.status, 'applied', `저장이 되돌려졌는데 성공 응답 ${JSON.stringify(result)}`);
  assert.ok(second.storage.data.draft.openConflicts?.[second.record.id], '표식이 닫힘');
  assert.ok(second.storage.keys(`draftOp:${op2.requestId}`).length === 1, 'pending 이 지워짐');
  await second.storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(second.storage);
  assert.equal(second.storage.data.draft.done[op2.requestId]?.s, 'applied', 'readback 실패 뒤 재처리 미적용');
  assert.equal(second.storage.keys('draftBackup:').length, 1);
});
test('D3F-S2-DISCARD-EDITOR: 편집기는 목록에 없는 품목의 S2 를 "기록만 닫기" 선택으로 보여 주고, 2단계 확인·새 판독 token 확인 뒤 제출하며 readback 으로 닫힘을 확인한다 — 두 번째 확인 취소면 요청 없음', async () => {
  const { storage, record } = await deletedS2Setup();
  let n = 0;
  const cancel = await openEditor(storage, { confirmAnswer: () => (++n % 2 === 1) });
  await waitFor(() => cancel.$('conflictBody').textContent.length > 0, 2000);
  assert.match(cancel.$('conflictBody').textContent, /현재 목록에 없는 품목/);
  assert.match(cancel.$('conflictBody').textContent, /되살리지 않/);
  const radio = cancel.$('conflictBody').querySelector('input[type=radio][value="discard"]');
  assert.ok(radio, '기록만 닫기 선택 없음');
  assert.equal(cancel.$('conflictBody').querySelectorAll('input[type=radio][data-field]').length, 0, '없는 품목에 현재/장바구니 값 선택을 보여 줌');
  radio.checked = true;
  cancel.click(cancel.$('conflictApply'));
  await sleep(300);
  assert.equal(cancel.calls.confirm.length, 2, '확인이 두 번이 아님');
  assert.equal(storage.keys('draftOp:').length, 0, '취소했는데 요청을 보냄');
  assert.ok(storage.data.draft.openConflicts?.[record.id]);
  cancel.close();
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictBody').textContent.length > 0, 2000);
  editor.$('conflictBody').querySelector('input[type=radio][value="discard"]').checked = true;
  editor.click(editor.$('conflictApply'));
  assert.ok(await waitFor(() => !storage.data.draft.openConflicts?.[record.id], 4000), '편집기 discard 가 적용되지 않음');
  assert.equal(editor.calls.confirm.length, 2);
  assert.match(editor.calls.confirm.join('\n'), /되살리지 않/);
  await sleep(200);
  assert.equal(itemOf(storage, 'glue'), undefined, '삭제된 품목이 되살아남');
  editor.close();
  assert.equal((await exportFiles(storage)).length, 1, '닫은 뒤 Excel 차단');
});
test('D3F-S2-DISCARD-EDITOR-STALE: 확인하는 사이 기록 세대가 바뀌면 요청을 보내지 않는다(새 판독 token 재검증)', async () => {
  const { storage, record } = await deletedS2Setup();
  const editor = await openEditor(storage, { confirmAnswer: () => {
    const key = `draftConflict:${record.id}`;
    storage.data[key] = { ...storage.data[key], gen: 's256:' + 'B'.repeat(43) };
    return true;
  } });
  await waitFor(() => editor.$('conflictBody').textContent.length > 0, 2000);
  editor.$('conflictBody').querySelector('input[type=radio][value="discard"]').checked = true;
  editor.click(editor.$('conflictApply'));
  await sleep(400);
  assert.equal(storage.keys('draftOp:').length, 0, '바뀐 기록에 요청을 보냄');
  assert.equal(Object.keys(storage.data.draft.done).some(id => storage.data.draft.opResults?.[id]?.status && storage.writes.some(w => w && w['draftOp:' + id]?.type === 'resolve')), false, '해결 요청이 처리됨');
  assert.ok(storage.data.draft.openConflicts?.[record.id]);
  editor.close();
});

// ================================ 3. M-81-2 손상 excluded 복구(excluded-repair) ================================
//  요청 { type:'excluded-repair', itemId, recordDigest, choice:'active'|'excluded' } — recordDigest = 그 품목 저장 원값 excluded 의 SRV1 digest
//  (HelperUtils.srv1.digest(a2.realmCopy(item.excluded).value).digest). excluded 가 있는데 isExcludedRecord 가 아닌 품목에만 — 정상 제외·활성 품목은 invalid.
//  active = excluded 제거(Excel 포함), excluded = { reason:'unchecked', since:<새 seq>, requestId }. 원 손상 값은 기존 정상 백업 형식 draftBackup:<requestId>:<requestId> 에 보존.
const CORRUPT = { reason: 'bogus', since: 'x' };
const repairSeed = (corrupt = CORRUPT) => seedDraft([
  { id: 'bad', selected: true, name: '[테스트] 손상 제외', option: 'BOX', quantity: 2, totalPrice: 1200, source: MALL, url: '', excluded: corrupt },
  { id: 'ok', selected: true, name: '[테스트] 정상', option: 'EA', quantity: 1, totalPrice: 1000, source: MALL, url: '' },
  { id: 'ex', selected: true, name: '[테스트] 정상 제외', option: 'EA', quantity: 1, totalPrice: 700, source: MALL, url: '', excluded: { reason: 'unchecked', since: 1, requestId: 'r1-x' } },
  { id: 'ship', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 2500, source: MALL, sellerKey: 's1', url: '', shipping: { status: 'paid', sellerKey: 's1', evidence: '2,500원', confirmedByUser: true } }
]);
const digestOf = (storage, value) => { const u = storage.ensureWorker().context.HelperUtils; return u.srv1.digest(u.a2.realmCopy(value).value).digest; };
async function repairSetup(corrupt) {
  const storage = createStorage(repairSeed(corrupt));
  const DS = await client(storage);
  await waitFor(() => Array.isArray(storage.data.draft?.items), 2000);
  return { storage, DS };
}
const repairOp = (storage, choice, extra = {}) => ({ type: 'excluded-repair', source: 'editor', itemId: 'bad', recordDigest: digestOf(storage, itemOf(storage, 'bad')?.excluded), choice, ...extra });
const others = storage => clone((storage.data.draft.items || []).filter(item => item.id !== 'bad'));
const userView = item => { const { excluded, provenance, ...rest } = item; return rest; };
for (const [choice, expectExcluded, names] of [['active', false, ['[테스트] 손상 제외', '[테스트] 정상', '배송비']], ['excluded', true, ['[테스트] 정상', '배송비']]]) {
  test(`D3F-REPAIR-${choice.toUpperCase()}: 손상 excluded 품목을 ${choice} 로 복구 — id·사용자 값 유지, 다른 품목·배송비 행 불변, 원 손상 값 백업, Excel 행·금액 = 목록 상태`, async () => {
    const { storage, DS } = await repairSetup();
    assert.equal((await exportFiles(storage)).length, 0, '전제: 손상 excluded 로 Excel 차단');
    const before = itemOf(storage, 'bad');
    const rest = others(storage);
    const op = { ...repairOp(storage, choice), requestId: rid(`rep-${choice}`) };
    const result = await submit(storage, DS, op);
    assert.ok(['applied', 'duplicate'].includes(result.status), JSON.stringify(result)); // duplicate = worker 가 먼저 처리한 같은 요청의 저장 결과(original applied)
    const after = itemOf(storage, 'bad');
    assert.deepEqual(userView(after), userView(before), 'id·사용자 값이 바뀜');
    if (expectExcluded) {
      assert.equal(U.isExcludedRecord(after.excluded), true, JSON.stringify(after.excluded));
      assert.deepEqual(after.excluded, { reason: 'unchecked', since: storage.data.draft.revs.bad, requestId: op.requestId }, 'since 가 이번 seq·requestId 가 아님');
    } else assert.equal(Object.prototype.hasOwnProperty.call(after, 'excluded'), false, 'excluded 가 남음');
    assert.deepEqual(others(storage), rest, '다른 품목·배송비 행이 바뀜');
    const backupKey = `draftBackup:${op.requestId}:${op.requestId}`;
    assert.deepEqual(storage.keys('draftBackup:'), [backupKey], '감사 백업 없음');
    const backup = storage.data[backupKey];
    assert.equal(U.isRegularBackup(backup, op.requestId, op.requestId), true, '정상 백업 형식이 아님');
    assert.deepEqual(clone(backup.conflict.items[0].current.excluded), CORRUPT, '원 손상 값이 보존되지 않음');
    assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
    const files = await exportFiles(storage);
    assert.equal(files.length, 1, '복구 뒤 Excel 차단');
    assert.deepEqual(files[0].rows.slice(1).map(row => row[0]), names);
    assert.deepEqual(files[0].rows, clone(U.exportRows(storage.data.draft.items)), 'Excel 행·금액이 목록 상태와 다름');
  });
}
test('D3F-REPAIR-INVALID: 정상 제외·활성 품목·배송비 행 excluded·잘못된 choice·itemId 누락은 invalid — 효과 없음', async () => {
  const { storage, DS } = await repairSetup();
  const snap = () => clone(storage.data.draft.items);
  const before = snap();
  const cases = [
    { itemId: 'ex', recordDigest: digestOf(storage, itemOf(storage, 'ex').excluded), choice: 'active' },
    { itemId: 'ok', recordDigest: digestOf(storage, null), choice: 'excluded' },
    { choice: 'deleted' },
    { choice: undefined },
    { itemId: '' },
    { recordDigest: 7 }
  ];
  for (const extra of cases) {
    const op = repairOp(storage, 'active', extra);
    for (const key of Object.keys(op)) if (op[key] === undefined) delete op[key];
    const result = await submit(storage, DS, op);
    assert.equal(result.status, 'invalid', `${JSON.stringify(extra)}: ${JSON.stringify(result)}`);
    assert.deepEqual(snap(), before, `${JSON.stringify(extra)}: 효과 발생`);
  }
  assert.deepEqual(storage.keys('draftBackup:'), []);
  // 배송비 행의 손상 excluded 를 'excluded' 로 복구하는 것은 invalid(배송비 행은 Excel 제외 불가 — active 만)
  const ship = createStorage(seedDraft([{ id: 'bship', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 2500, source: MALL, sellerKey: 's1', url: '', shipping: { status: 'paid', sellerKey: 's1', evidence: '2,500원' }, excluded: CORRUPT }]));
  const SDS = await client(ship);
  await waitFor(() => Array.isArray(ship.data.draft?.items), 2000);
  const shipResult = await submit(ship, SDS, { type: 'excluded-repair', source: 'editor', itemId: 'bship', recordDigest: digestOf(ship, CORRUPT), choice: 'excluded' });
  assert.equal(shipResult.status, 'invalid', JSON.stringify(shipResult));
  assert.deepEqual(clone(itemOf(ship, 'bship').excluded), CORRUPT);
});
test('D3F-REPAIR-STALE: recordDigest 불일치·품목 없음은 stale — 효과 없음', async () => {
  const { storage, DS } = await repairSetup();
  const before = clone(storage.data.draft.items);
  const wrong = await submit(storage, DS, repairOp(storage, 'active', { recordDigest: digestOf(storage, { reason: 'other' }) }));
  assert.equal(wrong.status, 'stale', JSON.stringify(wrong));
  const gone = await submit(storage, DS, repairOp(storage, 'active', { itemId: 'nope' }));
  assert.equal(gone.status, 'stale', JSON.stringify(gone));
  assert.deepEqual(clone(storage.data.draft.items), before);
  assert.deepEqual(storage.keys('draftBackup:'), []);
});
test('D3F-REPAIR-DUP: 같은 요청 재전송은 duplicate(다시 적용 없음), 복구 뒤 같은 token 의 새 요청은 효과 없음', async () => {
  const { storage, DS } = await repairSetup();
  const op = { ...repairOp(storage, 'excluded'), requestId: rid('repdup') };
  assert.ok(['applied', 'duplicate'].includes((await submit(storage, DS, op)).status));
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
  const seq = storage.data.draft.seq;
  const items = clone(storage.data.draft.items);
  assert.equal((await submit(storage, DS, clone(op))).status, 'duplicate');
  assert.equal(storage.data.draft.seq, seq, '재전송이 다시 적용됨');
  const { requestId, ...rest } = op;
  const again = await submit(storage, DS, { ...rest, choice: 'active' });
  assert.ok(['invalid', 'stale'].includes(again.status), JSON.stringify(again));
  assert.deepEqual(clone(storage.data.draft.items), items, '다시 적용됨');
  assert.equal(storage.keys('draftBackup:').length, 1, '백업 중복');
});
test('D3F-REPAIR-FAIL: draft 쓰기가 재시도 끝까지 실패하면 성공 응답 없음·품목 무변경 → 다음 회차 1회 적용, readback 되돌림이면 성공 응답 없음·pending 보존 → 1회 적용', async () => {
  const { storage, DS } = await repairSetup();
  const op = { ...repairOp(storage, 'active'), requestId: rid('repfail'), createdAt: new Date().toISOString() };
  let failed = false;
  storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { failed = true; return true; } return false; };
  const first = await submit(storage, DS, op);
  await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
  storage.failWhen = null;
  assert.ok(failed, '전제: 실패 주입');
  assert.notEqual(first.status, 'applied', JSON.stringify(first));
  assert.deepEqual(clone(itemOf(storage, 'bad').excluded), CORRUPT, '쓰기 실패인데 품목이 바뀜');
  assert.equal(storage.data.draft.done?.[op.requestId], undefined);
  assert.equal((await exportFiles(storage)).length, 0, '쓰기 실패인데 Excel 허용');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', '재처리 뒤 미적용');
  assert.equal(itemOf(storage, 'bad').excluded, undefined);
  assert.equal(storage.keys('draftBackup:').length, 1, '백업 중복');
  const second = await repairSetup();
  const op2 = { ...repairOp(second.storage, 'excluded'), requestId: rid('reprb'), createdAt: new Date().toISOString() };
  const prior = clone(second.storage.data.draft);
  let reverted = false;
  // 되돌림은 이 시험 구간 동안 계속(같은 처리 안·다른 회차의 재처리도 확인 실패) — 첫 회차만 되돌리면 뒤 회차의 정상 확인 결과가 응답으로 올 수 있다
  second.storage.afterSet = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.done?.[op2.requestId]) { reverted = true; second.storage.data.draft = clone(prior); } };
  second.storage.data[`draftOp:${op2.requestId}`] = op2;
  const result = (await second.storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId: op2.requestId })).result;
  second.storage.afterSet = null;
  assert.ok(reverted, '전제: readback 되돌림 주입');
  assert.notEqual(result.status, 'applied', `저장이 되돌려졌는데 성공 응답 ${JSON.stringify(result)}`);
  assert.deepEqual(second.storage.keys(`draftOp:${op2.requestId}`), [`draftOp:${op2.requestId}`], 'pending 소실');
  await second.storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(second.storage);
  assert.equal(second.storage.data.draft.done[op2.requestId]?.s, 'applied');
  assert.equal(U.isExcludedRecord(itemOf(second.storage, 'bad').excluded), true);
  assert.equal(second.storage.keys('draftBackup:').length, 1);
});
test('D3F-REPAIR-HASH: itemId·choice 는 OP_CONTENT_FIELDS 끝에 추가 — 요청 hash 에 들어가고 기존 필드·순서는 그대로', () => {
  const W = createStorage().ensureWorker().context.HelperUtils; // 실제 utils(배열 상수 포함)
  const fields = clone(W.OP_CONTENT_FIELDS);
  assert.deepEqual(fields.slice(-2), ['itemId', 'choice']);
  assert.equal(fields.indexOf('resolution'), fields.length - 3, '기존 끝 필드 뒤에 추가되지 않음');
  const op = { type: 'excluded-repair', requestId: 'r1-a', itemId: 'bad', recordDigest: 's256:' + 'A'.repeat(43), choice: 'active' };
  const h = W.canonDigestSync('op:v1', W.opContent(op));
  assert.notEqual(W.canonDigestSync('op:v1', W.opContent({ ...op, choice: 'excluded' })), h, 'choice 가 hash 에 없음');
  assert.notEqual(W.canonDigestSync('op:v1', W.opContent({ ...op, itemId: 'other' })), h, 'itemId 가 hash 에 없음');
});
test('D3F-REPAIR-EDITOR: "제외 상태 손상" 품목에 복구 선택(포함·제외 유지)을 보여 주고, 2단계 확인(두 번째 취소면 요청 없음)·새 판독 token 재검증·readback 확인 뒤에만 성공 — 그 뒤 Excel 허용', async () => {
  const { storage } = await repairSetup();
  let n = 0;
  const cancel = await openEditor(storage, { confirmAnswer: () => (++n % 2 === 1) });
  await waitFor(() => cancel.window.document.querySelector('button[data-repair="active"]'), 2000);
  const button = cancel.window.document.querySelector('button[data-repair="active"]');
  assert.ok(button, '복구 버튼 없음');
  assert.ok(cancel.window.document.querySelector('button[data-repair="excluded"]'), 'Excel 제외 유지 버튼 없음');
  cancel.click(button);
  await sleep(300);
  assert.equal(cancel.calls.confirm.length, 2, '확인이 두 번이 아님');
  assert.equal(storage.keys('draftOp:').length, 0, '취소했는데 요청을 보냄');
  cancel.close();
  // 확인 중 저장 값이 바뀌면(token 불일치) 요청 없음
  const stale = await openEditor(storage, { confirmAnswer: () => {
    storage.data.draft = { ...storage.data.draft, items: storage.data.draft.items.map(item => (item.id === 'bad' ? { ...item, excluded: { reason: 'changed' } } : item)) };
    return true;
  } });
  await waitFor(() => stale.window.document.querySelector('button[data-repair="active"]'), 2000);
  const doneBefore = Object.keys(storage.data.draft.done || {}).length;
  stale.click(stale.window.document.querySelector('button[data-repair="active"]'));
  await sleep(400);
  assert.equal(storage.keys('draftOp:').length, 0, '바뀐 값에 요청을 보냄');
  assert.equal(Object.keys(storage.data.draft.done || {}).length, doneBefore, '요청이 처리됨');
  stale.close();
  storage.data.draft = { ...storage.data.draft, items: storage.data.draft.items.map(item => (item.id === 'bad' ? { ...item, excluded: CORRUPT } : item)) };
  const editor = await openEditor(storage);
  await waitFor(() => editor.window.document.querySelector('button[data-repair="excluded"]'), 2000);
  editor.click(editor.window.document.querySelector('button[data-repair="excluded"]'));
  assert.ok(await waitFor(() => U.isExcludedRecord(itemOf(storage, 'bad')?.excluded), 4000), '편집기 복구가 적용되지 않음');
  assert.equal(editor.calls.confirm.length, 2);
  await waitFor(() => !editor.window.document.querySelector('button[data-repair]'), 2000);
  assert.equal(editor.window.document.querySelector('button[data-repair]'), null, '복구 뒤에도 손상 표시');
  editor.close();
  const files = await exportFiles(storage);
  assert.equal(files.length, 1, '복구 뒤 Excel 차단');
  assert.deepEqual(files[0].rows, clone(U.exportRows(storage.data.draft.items)), 'Excel 행·금액이 목록 상태와 다름');
});

// ================================ 4. 제외된 품목이 든 배송 그룹(사용자 승인 2026-12-04) ================================
//  사용자 확정 배송비 행 p 와 정확히 같은 그룹(seller·members) q 라도, 그 그룹 구성 상품(members) 중 p 를 마지막으로 확정·승계한 뒤 Excel 제외된 상품이 있으면
//  (excluded.since > rev(p)) 자동 승계하지 않고 p 보존 + S1 shipping-group — 기존 identity-resolve(짝/새 그룹+유지·삭제)로 해결, 해결 뒤 같은 장바구니에서 재발 없음.
const tokenOfS1 = (storage, reviewId) => {
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  const key = `draftIdentityReview:${reviewId}:${gen}`;
  const u = storage.ensureWorker().context.HelperUtils;
  return { gen, recordDigest: u.srv1.digest(u.a2.realmCopy(storage.data[key]).value).digest };
};
const shipGroupCart = (bChecked, other = null) => eCart(eSeller([eItem({ seq: 4701, product: 9701, name: '[테스트] 배송 가', price: '1,000' }), eItem({ seq: 4702, product: 9702, name: '[테스트] 배송 나', price: '2,000', checked: bChecked })], 's1', '조건부'), // 장바구니 배송비 미확인(조건부) — 사용자 확정 3,000원과의 S2 없이 승계 여부만 본다
  ...(other ? [eSeller([eItem({ seq: 4711, product: 9711, name: '[테스트] 다른 판매자 다', price: '1,500', seller: 's2' }), eItem({ seq: 4712, product: 9712, name: '[테스트] 다른 판매자 라', price: '500', seller: 's2', checked: other.dChecked })], 's2', '3,000원')] : []));
async function shipExcludedSetup({ other = false } = {}) {
  const { storage, DS } = await firstImport(shipGroupCart(true, other ? { dChecked: true } : null), other ? ['ga', 'na', 'da', 'ra'] : ['ga', 'na']);
  const ship = shippingRows(storage).find(item => item.shipping.sellerKey === 's1');
  await edit(storage, DS, ship.id, { totalPrice: 3000, shipping: { ...ship.shipping, status: 'paid', confirmedByUser: true } });
  return { storage, DS, shipId: ship.id };
}
const shipS1 = storage => openS1(storage).find(entry => (entry.detail?.groups || []).some(g => g.reason === 'shipping-group'));
test('D3F-SHIP-EXCLUDED: 사용자 확정 배송 그룹의 상품이 체크 해제(Excel 제외)되면 같은 구성 그룹이라도 자동 승계하지 않고 S1 shipping-group — 사용자 금액 보존·새 배송비 행 없음(이중 청구 없음)·Excel 차단', async () => {
  const { storage, DS, shipId } = await shipExcludedSetup();
  await importAt(storage, DS, shipGroupCart(false), ['n1', 'n2'], 1, 'uncheck');
  assert.equal(U.isExcludedRecord(itemOf(storage, 'na').excluded), true, '전제: 체크 해제 상품 Excel 제외');
  const s1 = shipS1(storage);
  assert.ok(s1, '제외된 상품이 든 배송 그룹을 자동 승계함(S1 shipping-group 없음)');
  const group = s1.detail.groups.find(g => g.reason === 'shipping-group');
  assert.deepEqual(group.candidates.map(c => c.itemId), [shipId]);
  assert.deepEqual(group.incoming.map(item => item.name), ['배송비']);
  assert.deepEqual(shippingRows(storage).map(item => ({ id: item.id, totalPrice: item.totalPrice, confirmed: item.shipping.confirmedByUser })), [{ id: shipId, totalPrice: 3000, confirmed: true }], '사용자 금액이 바뀌거나 배송비 행이 늘어남');
  assert.equal((await exportFiles(storage)).length, 0, 'S1 이 열려 있는데 Excel 생성');
});
test('D3F-SHIP-EXCLUDED-RESOLVE: 그 S1 은 기존 identity-resolve 로 해결 — 같은 그룹(짝)이면 사용자 금액 1행, 해결 뒤 최신 목록으로 Excel 행·금액 일치, 같은 장바구니 재가져오기에서 재발 없음 / 새 그룹+삭제면 새 행 1행', async () => {
  {
    const { storage, DS, shipId } = await shipExcludedSetup();
    await importAt(storage, DS, shipGroupCart(false), ['n1', 'n2'], 1, 'uncheck');
    const s1 = shipS1(storage);
    const index = s1.detail.groups.flatMap(g => g.incoming).findIndex(item => item.name === '배송비');
    const token = tokenOfS1(storage, s1.id);
    const result = await submit(storage, DS, { type: 'identity-resolve', source: 'editor', reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: { [index]: shipId }, leftovers: {} });
    assert.equal(result.status, 'applied', JSON.stringify(result));
    assert.deepEqual(shippingRows(storage).map(item => ({ id: item.id, totalPrice: item.totalPrice })), [{ id: shipId, totalPrice: 3000 }], '승계 실패·이중 행');
    const files = await exportFiles(storage);
    assert.equal(files.length, 1, '해결 뒤 Excel 차단');
    assert.deepEqual(files[0].rows, clone(U.exportRows(storage.data.draft.items)), 'Excel 이 최신 목록 상태와 다름');
    assert.deepEqual(files[0].rows.slice(1).map(row => [row[0], row[3], row[4]]), [['[테스트] 배송 가', 1, 1000], ['배송비', 1, 3000]], 'Excel 행·금액(제외 상품 없음·배송비 1행)');
    await importAt(storage, DS, shipGroupCart(false), ['m1', 'm2'], 2, 'again');
    assert.equal(shipS1(storage), undefined, '해결한 배송 그룹 S1 이 같은 장바구니에서 재발');
    assert.deepEqual(shippingRows(storage).map(item => ({ id: item.id, totalPrice: item.totalPrice })), [{ id: shipId, totalPrice: 3000 }]);
  }
  {
    const { storage, DS, shipId } = await shipExcludedSetup();
    await importAt(storage, DS, shipGroupCart(false), ['n1', 'n2'], 1, 'uncheck');
    const s1 = shipS1(storage);
    const index = s1.detail.groups.flatMap(g => g.incoming).findIndex(item => item.name === '배송비');
    const token = tokenOfS1(storage, s1.id);
    const result = await submit(storage, DS, { type: 'identity-resolve', source: 'editor', reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: { [index]: 'new' }, leftovers: { [shipId]: 'delete' } });
    assert.equal(result.status, 'applied', JSON.stringify(result));
    assert.deepEqual(shippingRows(storage).map(item => ({ totalPrice: item.totalPrice, status: item.shipping.status })), [{ totalPrice: 0, status: 'unknown' }], '새 그룹 행(장바구니 미확인)만 남아야 함(이중 청구 없음)');
    assert.deepEqual(openS1(storage), [], 'S1 이 닫히지 않음');
  }
});
test('D3F-SHIP-EXCLUDED-OTHER-SELLER: 다른 판매자 그룹의 상품 제외는 이 그룹 승계에 영향 없음(판매자 섞임 없음) — 이 그룹은 그대로 승계·S1 없음', async () => {
  const { storage, DS, shipId } = await shipExcludedSetup({ other: true });
  await importAt(storage, DS, shipGroupCart(true, { dChecked: false }), ['n1', 'n2', 'n3', 'n4'], 1, 'other');
  assert.equal(U.isExcludedRecord(itemOf(storage, 'ra').excluded), true, '전제: 다른 판매자 상품 제외');
  assert.equal(shipS1(storage), undefined, '다른 판매자 상품 제외로 이 그룹이 보류됨');
  const s1Row = shippingRows(storage).filter(item => item.shipping.sellerKey === 's1');
  assert.deepEqual(s1Row.map(item => ({ id: item.id, totalPrice: item.totalPrice })), [{ id: shipId, totalPrice: 3000 }], '이 그룹 사용자 금액 승계 실패');
  assert.deepEqual(shippingRows(storage).filter(item => item.shipping.sellerKey === 's2').map(item => item.totalPrice), [3000], '다른 판매자 배송비 행');
});
test('D3F-SHIP-EXCLUDED-CONTROL: 제외 변화 없이 같은 구성 그룹을 다시 가져오면 기존대로 자동 승계(S1 없음)', async () => {
  const { storage, DS, shipId } = await shipExcludedSetup();
  await importAt(storage, DS, shipGroupCart(true), ['n1', 'n2'], 1, 'same');
  assert.equal(shipS1(storage), undefined);
  assert.deepEqual(shippingRows(storage).map(item => ({ id: item.id, totalPrice: item.totalPrice })), [{ id: shipId, totalPrice: 3000 }]);
});

// ================================ 5. identity-pairs-invalid 편집기 문구(확인) ================================
//  잘못된 짝 지정 요청(invalid identity-pairs-invalid)은 편집기에 코드가 아니라 이해할 수 있는 한국어 문구로 보이고, S1·품목은 그대로다.
//  조정자 응답에 error 문구가 있는 경우(직접 응답)와 없는 경우(재전송 회수 등 상세 없는 종결 결과) 모두.
async function keyChangedS1() {
  const { storage, DS } = await firstImport(eCart(eSeller([eItem({ seq: 4801, product: 9801, name: '[테스트] 색연필' })])), ['old']);
  await edit(storage, DS, 'old', { option: 'BOX' });
  await importAt(storage, DS, eCart(eSeller([eItem({ seq: 4802, product: 9801, name: '[테스트] 색연필', price: '3,300' })])), ['inc'], 1, 'kc');
  const [s1] = openS1(storage);
  assert.equal(s1?.detail?.reason, 'key-changed', '전제: S1(key-changed)');
  return { storage, reviewId: s1.id };
}
for (const [label, wrap] of [
  ['조정자 응답 문구', orig => op => orig({ ...op, pairs: { ...op.pairs, 7: 'new' } })], // 기록에 없는 순번 → 실제 조정자 invalid(identity-pairs-invalid + 문구)
  ['문구 없는 종결 결과', () => async op => ({ status: 'invalid', code: 'identity-pairs-invalid', requestId: op.requestId || 'r1-x' })]
]) {
  test(`D3F-PAIRS-INVALID-MESSAGE [${label}]: identity-pairs-invalid 는 편집기에 한국어 안내로 표시(코드 노출 없음) — S1·품목 불변`, async () => {
    const { storage, reviewId } = await keyChangedS1();
    const items = clone(storage.data.draft.items);
    const editor = await openEditor(storage);
    await waitFor(() => editor.$('conflictBody').querySelector('select[data-pair="0"]'), 2000);
    const DSW = editor.window.DraftStore;
    DSW.submit = wrap(DSW.submit.bind(DSW));
    const select = editor.$('conflictBody').querySelector('select[data-pair="0"]');
    select.value = 'old';
    select.dispatchEvent(new editor.window.Event('change', { bubbles: true }));
    editor.click(editor.$('conflictBody').querySelector('button[data-action="s1-resolve"]'));
    assert.ok(await waitFor(() => /맞지 않/.test(editor.$('conflictSummary').textContent), 3000), `안내 문구 없음: ${editor.$('conflictSummary').textContent}`);
    assert.doesNotMatch(editor.$('conflictSummary').textContent, /identity-pairs-invalid/, '코드가 그대로 노출됨');
    assert.match(editor.$('conflictSummary').textContent, /적용하지 않았습니다/);
    assert.ok(storage.data.draft.openIdentityReviews?.[reviewId], 'S1 이 닫힘');
    assert.deepEqual(clone(storage.data.draft.items), items, '품목이 바뀜');
    editor.close();
  });
}
test('D3F-PAIR-S2-OPTYPE (확인): 짝 지정이 만든 S2 기록은 opType "import"(장바구니 관측 값)·source "editor"·requestId = 해결 요청 — 정상 충돌 기록으로 판별되고 편집기 필드 선택으로 해결된다', async () => {
  const { storage, DS } = await firstImport(eCart(eSeller([eItem({ seq: 4901, product: 9901, name: '[테스트] 지우개' })])), ['old']);
  await edit(storage, DS, 'old', { totalPrice: 2000 });
  await importAt(storage, DS, eCart(eSeller([eItem({ seq: 4902, product: 9901, name: '[테스트] 지우개', price: '3,300' })])), ['inc'], 1, 'kc2');
  const [s1] = openS1(storage);
  assert.equal(s1?.detail?.reason, 'key-changed', '전제: S1');
  const token = tokenOfS1(storage, s1.id);
  const op = { type: 'identity-resolve', source: 'editor', requestId: rid('pairs2'), reviewId: s1.id, gen: token.gen, recordDigest: token.recordDigest, pairs: { 0: 'old' }, leftovers: {} };
  const result = await submit(storage, DS, op);
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const [record] = conflictRecords(storage);
  assert.ok(record, '짝 지정 3자 비교 S2 없음');
  assert.deepEqual({ opType: record.opType, source: record.source, requestId: record.requestId, kind: record.items[0].kind }, { opType: 'import', source: 'editor', requestId: op.requestId, kind: 'import-update' });
  assert.equal(U.isRegularConflictRecord(record, record.id), true, '정상 충돌 기록이 아님');
  assert.equal(itemOf(storage, 'old').totalPrice, 2000, '사용자 값이 덮어써짐');
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictBody').querySelector('input[type=radio][data-field="totalPrice"]'), 2000);
  editor.$('conflictBody').querySelector('input[type=radio][data-field="totalPrice"][value="current"]').checked = true;
  editor.click(editor.$('conflictApply'));
  assert.ok(await waitFor(() => !Object.keys(storage.data.draft.openConflicts || {}).length, 3000), '편집기 필드 해결이 적용되지 않음');
  assert.equal(itemOf(storage, 'old').totalPrice, 2000);
  editor.close();
});
