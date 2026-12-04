// 출시 차단 E1/SI4(Codex 483341b 검증, 사용자 승인 2026-12-04): 이전에 모호했던 묶음이 새 완전 관측에서 1:1 로 분명히 대응되면 그 S1 을 폐기(identityResolved how 'obsolete').
//  원인: 열린 S1 의 후보 행은 "열린 상태"라 교환 가능(§13-15 조건 2) 판정에서 빠져 같은 개수로 돌아와도 다시 S1 이 됐다(count-mismatch S1 이 자동 폐기될 수 없음).
//  해결: 같은 쇼핑몰의 대응 S1(관측 순서 보류 제외 — Q6)이 만든 열린 상태는 그 묶음의 재판정에서 무시한다. 사용자 값이 다른 행(교환 불가)·S2 가 열린 행은 그대로 S1.
// 근거: storage-design §13-15·§13-16 SI4·Q6(§14-7-18). G마켓 형식 합성 관측(줄 번호 없음 — 같은 상품·옵션 행이 한 묶음) 을 조정자에 직접 제출(관측 간격은 extractedAt 으로 지정).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openPopup, openEditor, extraction, waitFor, sleep } = require('./helpers/editor-page');

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const MALL = 'G마켓';
const T0 = Date.now() - 3 * 3600000;
const at = k => T0 + k * 2000;
const SEEN_FIELDS = ['product', 'variant', 'seller', 'line', 'occ'];
const row = (id, name = '[테스트] 같은 티셔츠', extra = {}) => ({ id, selected: true, name, option: 'EA', optionText: '색상: 빨강', quantity: 1, totalPrice: 3000, source: MALL, url: '', ...extra });
function importOp(items, { k, tag, baseSeq }) {
  const ex = extraction(MALL, items);
  return {
    type: 'import', source: 'popup', mall: MALL, baseSeq, requestId: `r1-${at(k).toString(36)}-${tag}`, createdAt: new Date(at(k) + 300).toISOString(),
    items: clone(ex.items), coverage: clone(ex.coverage), extractedAt: new Date(at(k)).toISOString(),
    seen: ex.items.map(item => ({ origin: Object.fromEntries(SEEN_FIELDS.map(f => [f, item.origin[f] ?? null])), selected: true })), complete: true
  };
}
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0, 8000);
async function client(storage) { const popup = await openPopup(storage, { ok: true, mall: MALL, items: [] }); return popup.window.DraftStore; }
async function submit(storage, DS, op) { const result = await DS.submit(op); await settle(storage); return clone(result); }
const itemOf = (storage, id) => clone((storage.data.draft?.items || []).find(item => item.id === id));
const products = storage => (storage.data.draft?.items || []).filter(item => item.source === MALL && !item.shipping);
const openS1 = storage => Object.entries(storage.data.draft?.openIdentityReviews || {}).map(([id, pointer]) => ({ id, pointer, detail: storage.data[`draftIdentityReview:${id}:${pointer?.gen}`] }));
const applyPath = (storage, op) => { const r = storage.data.draft.opResults?.[op.requestId]; return r?.status === 'applied' && !r.unchanged && r.observation === undefined && r.importStatus === undefined; };
async function edit(storage, DS, id, fields) {
  const { provenance, ...item } = itemOf(storage, id);
  const result = await submit(storage, DS, { type: 'patch', source: 'editor', changes: [{ id, baseRev: storage.data.draft.revs[id], item: { ...item, ...fields } }] });
  assert.equal(result.status, 'applied', `전제: 편집 저장 ${JSON.stringify(result)}`);
}
async function exportFiles(storage) {
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  const files = editor.calls.files;
  editor.close();
  return files;
}
// 2행 → 1행(count-mismatch S1)
async function twoToOne({ userB = null, other = false } = {}) {
  const storage = createStorage();
  const DS = await client(storage);
  const extra = other ? [row('o1', '[테스트] 다른 양말'), row('o2', '[테스트] 다른 양말')] : [];
  const first = importOp([row('row-a'), row('row-b'), ...extra], { k: 0, tag: 'first', baseSeq: 0 });
  await submit(storage, DS, first);
  assert.ok(applyPath(storage, first));
  if (userB) await edit(storage, DS, 'row-b', userB);
  if (other) await edit(storage, DS, 'o2', { option: 'BOX' });
  const second = importOp([row('n1'), ...(other ? [row('n3', '[테스트] 다른 양말')] : [])], { k: 1, tag: 'shrink', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, second);
  assert.ok(applyPath(storage, second), '전제: 2→1 가져오기 대응 경로');
  const s1 = openS1(storage);
  assert.equal(s1.length, 1, '전제: S1 하나');
  assert.ok(s1[0].detail.groups.some(group => group.reason === 'count-mismatch' && group.candidates.some(c => c.itemId === 'row-a')), '전제: 2→1 count-mismatch');
  return { storage, DS, review: s1[0] };
}

test('SI4F-CLOSE: 2→1 로 생긴 S1 은 같은 장바구니가 2행(사용자 입력 없음)으로 돌아오면 1:1 대응으로 폐기(identityResolved obsolete) — id 유지, Excel 허용', async () => {
  const { storage, DS, review } = await twoToOne();
  const op = importOp([row('m1'), row('m2')], { k: 2, tag: 'back', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op), '전제: 대응 경로');
  assert.deepEqual(openS1(storage), [], '대응이 다시 명확해졌는데 이전 S1 이 남음');
  assert.equal(storage.data.draft.identityResolved?.[review.id]?.how, 'obsolete');
  assert.equal(storage.data.draft.identityResolved[review.id].requestId, op.requestId);
  assert.deepEqual(products(storage).map(item => item.id).sort(), ['row-a', 'row-b'], '행 id 가 바뀌거나 늘어남');
  assert.equal((await exportFiles(storage)).length, 1, 'S1 폐기 뒤에도 Excel 차단');
});

test('SI4F-KEEP-AMBIGUOUS: 행마다 사용자 값이 다르면(교환 불가) 2행으로 돌아와도 증거 부족 — S1 유지(삭제·병합 없음), 두 행 값 그대로', async () => {
  const { storage, DS } = await twoToOne({ userB: { option: 'BOX' } });
  const before = [itemOf(storage, 'row-a'), itemOf(storage, 'row-b')];
  const op = importOp([row('m1'), row('m2')], { k: 2, tag: 'back', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  assert.equal(openS1(storage).length, 1, '교환 불가인데 S1 이 닫힘');
  assert.deepEqual([itemOf(storage, 'row-a'), itemOf(storage, 'row-b')], before, '사용자 선택 없이 행이 바뀜');
  assert.equal((await exportFiles(storage)).length, 0);
});

test('SI4F-OTHER-GROUP: 한 S1 의 묶음 중 하나만 분명해지면 그 묶음만 빠지고 나머지 모호 묶음은 열린 채 남는다(Excel 차단 유지)', async () => {
  const { storage, DS } = await twoToOne({ other: true });
  const op = importOp([row('m1'), row('m2'), row('m3', '[테스트] 다른 양말')], { k: 2, tag: 'back', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applyPath(storage, op));
  const groups = openS1(storage).flatMap(entry => entry.detail.groups);
  assert.ok(groups.length >= 1, '남은 모호 묶음이 사라짐');
  assert.ok(groups.every(group => !group.candidates.some(c => c.itemId === 'row-a' || c.itemId === 'row-b')), '분명해진 묶음이 남음');
  assert.ok(groups.some(group => group.candidates.some(c => c.itemId === 'o2')), '다른 모호 묶음이 사라짐');
  assert.equal(itemOf(storage, 'o2').option, 'BOX');
  assert.equal((await exportFiles(storage)).length, 0);
});

test('SI4F-Q6: 관측 순서 보류 S1 은 새 관측이 분명히 대응돼도 자동으로 닫지 않는다', async () => {
  const storage = createStorage();
  const DS = await client(storage);
  await submit(storage, DS, importOp([row('row-a'), row('row-b')], { k: 0, tag: 'first', baseSeq: 0 }));
  const old = importOp([row('x1'), row('x2')], { k: -1, tag: 'older', baseSeq: storage.data.draft.seq });
  old.items[0].totalPrice = 2900;
  await submit(storage, DS, old);
  assert.equal(storage.data.draft.opResults[old.requestId]?.observation, 'out-of-order', '전제: 관측 순서 보류');
  const held = openS1(storage)[0].id;
  const op = importOp([row('m1'), row('m2')], { k: 2, tag: 'newer', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(storage.data.draft.openIdentityReviews?.[held], '관측 순서 보류 S1 이 자동으로 닫힘(Q6)');
});

test('SI4F-FAIL: 폐기 저장이 끝까지 실패하면 S1 이 열린 채 남고 성공 응답 없음 → 재처리에서 1회 폐기', async () => {
  const { storage, DS, review } = await twoToOne();
  const op = importOp([row('m1'), row('m2')], { k: 2, tag: 'backfail', baseSeq: storage.data.draft.seq });
  let failed = false;
  storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft')) { failed = true; return true; } return false; };
  const first = await DS.submit(op);
  await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 8000);
  storage.failWhen = null;
  assert.ok(failed);
  assert.notEqual(first.status, 'applied');
  assert.ok(storage.data.draft.openIdentityReviews?.[review.id], '쓰기 실패인데 S1 이 닫힘');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
  assert.deepEqual(openS1(storage), []);
  assert.equal(storage.data.draft.identityResolved?.[review.id]?.how, 'obsolete');
  assert.deepEqual(products(storage).map(item => item.id).sort(), ['row-a', 'row-b']);
});
