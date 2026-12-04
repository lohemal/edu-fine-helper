// 관측 순서 보류 S1 수동 폐기(2026-12-04 사용자 승인 — identity-resolve resolution:'discard-held').
//  근거: docs/release-gate/2026-12-04-s1-discard-d3-gate.md §1-2·§5-1, storage-design §13-16(SI3 stale-review·SI7·SI8·SI10), §14-7-18 9절(Q6).
//  합성 데이터만.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openEditor, seedDraft, sleep, waitFor } = require('./helpers/editor-page');

const MALL = '11번가';
const opKey = id => `draftOp:${id}`;
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const snapshot = value => JSON.parse(JSON.stringify(value));
const U = storage => storage.ensureWorker().context.HelperUtils;
let counter = 0;
const rid = (at = Date.now()) => `r1-${at.toString(36)}-${String(++counter).padStart(4, '0')}bbbb-4bbb-8bbb-bbbbbbbbbbbb`;
const elevenItem = (name, price, line) => ({ name, option: 'EA', quantity: 1, totalPrice: price, source: MALL, url: '', origin: { v: 1, mall: MALL, seller: 's1', product: `prd:${line}`, variant: '', line: String(line), occ: 1 }, extracted: { name, quantity: 1, quantityStatus: '', totalPrice: price } });
function importOp(items, extractedAgoMs) {
  const now = Date.now();
  return { type: 'import', source: 'popup', mall: MALL, baseSeq: 0, requestId: rid(now), createdAt: new Date(now).toISOString(), extractedAt: new Date(now - extractedAgoMs).toISOString(), items };
}
async function holdOnce(storage, price, agoMs) {
  const older = importOp([elevenItem('합성 크레파스', price, 31)], agoMs);
  storage.data[opKey(older.requestId)] = older;
  const result = (await apply(storage, older.requestId)).result;
  assert.equal(result.observation, 'out-of-order', `전제: 보류 — ${JSON.stringify(result).slice(0, 160)}`);
  return result.reviewId;
}
async function heldStorage() {
  const storage = createStorage(seedDraft([]));
  await processAll(storage);
  const newer = importOp([elevenItem('합성 크레파스', 3500, 31)], 300);
  storage.data[opKey(newer.requestId)] = newer;
  assert.equal((await apply(storage, newer.requestId)).result.status, 'applied');
  const reviewId = await holdOnce(storage, 3000, 4000);
  return { storage, reviewId };
}
function tokenOf(storage, reviewId) {
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  const key = `draftIdentityReview:${reviewId}:${gen}`;
  const u = U(storage);
  return { gen, key, recordDigest: u.srv1.digest(u.a2.realmCopy(storage.data[key]).value).digest };
}
const discardOp = (reviewId, token, extra = {}) => ({ type: 'identity-resolve', source: 'editor', requestId: rid(), createdAt: new Date().toISOString(), reviewId, gen: token.gen, recordDigest: token.recordDigest, resolution: 'discard-held', ...extra });
async function submit(storage, op) {
  storage.data[opKey(op.requestId)] = op;
  return (await apply(storage, op.requestId)).result;
}
const itemsOf = storage => snapshot(storage.data.draft.items);

test('S1-DISCARD 정상: 열린 표식만 닫고 identityResolved·done 기록, 품목·clockMark·provenance 불변, 상세 키 정리, Excel 차단 해제', async () => {
  const { storage, reviewId } = await heldStorage();
  const token = tokenOf(storage, reviewId);
  const items = itemsOf(storage);
  const clockMark = snapshot(storage.data.draft.clockMark);
  const op = discardOp(reviewId, token);
  const result = await submit(storage, op);
  assert.equal(result.status, 'applied', JSON.stringify(result).slice(0, 200));
  const draft = storage.data.draft;
  assert.equal(draft.openIdentityReviews?.[reviewId], undefined, '열린 표식이 남음');
  assert.deepEqual(snapshot(draft.identityResolved?.[reviewId]), { how: 'user', seq: draft.seq, requestId: op.requestId });
  assert.equal(draft.done[op.requestId].s, 'applied');
  assert.deepEqual(itemsOf(storage), items, '품목이 바뀜(보류된 오래된 값 적용 등)');
  assert.deepEqual(snapshot(draft.clockMark), clockMark, 'clockMark 가 바뀜');
  assert.equal(draft.items[0].totalPrice, 3500, '오래된 장바구니 값(3,000)이 적용됨');
  assert.deepEqual(storage.keys(opKey(op.requestId)), [], 'pending 이 남음');
  assert.equal(storage.data[token.key], undefined, '상세 키 미정리(SI8)');
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  assert.ok(await waitFor(() => page.calls.files.length === 1, 3000), `해결 뒤 Excel 미생성: ${page.calls.alert.join('|')}`);
  page.close();
});
test('S1-DISCARD stale-review: gen·recordDigest 불일치, 이미 닫힌 S1 → 효과 0', async () => {
  const { storage, reviewId } = await heldStorage();
  const token = tokenOf(storage, reviewId);
  const before = snapshot(storage.data.draft.openIdentityReviews);
  for (const [label, op] of [['gen', discardOp(reviewId, { ...token, gen: 'g-other' })], ['digest', discardOp(reviewId, { ...token, recordDigest: 's256:' + 'C'.repeat(43) })], ['review', discardOp('r1-nope-0001', token)]]) {
    const result = await submit(storage, op);
    assert.equal(result.status, 'stale', `${label}: ${JSON.stringify(result).slice(0, 160)}`);
    assert.equal(result.code, 'stale-review', label);
    assert.deepEqual(snapshot(storage.data.draft.openIdentityReviews), before, `${label}: 표식이 바뀜`);
    assert.equal(storage.data.draft.identityResolved?.[reviewId], undefined, label);
  }
  assert.equal((await submit(storage, discardOp(reviewId, token))).status, 'applied');
  const again = await submit(storage, discardOp(reviewId, token)); // 다른 requestId 로 이미 닫힌 S1
  assert.equal(again.status, 'stale');
  assert.equal(again.code, 'stale-review');
});
test('S1-DISCARD 허용 범위 밖: 다른 사유 S1·pairs 동시 사용·resolution 누락 → invalid identity-discard-reason, 효과 0', async () => {
  const { storage, reviewId } = await heldStorage();
  const token = tokenOf(storage, reviewId);
  const before = snapshot(storage.data.draft.openIdentityReviews);
  for (const [label, op] of [['pairs', discardOp(reviewId, token, { pairs: { 0: 'new' } })], ['leftovers', discardOp(reviewId, token, { leftovers: {} })], ['resolution', discardOp(reviewId, token, { resolution: undefined })]]) {
    if (op.resolution === undefined) delete op.resolution;
    const result = await submit(storage, op);
    assert.equal(result.status, 'invalid', `${label}: ${JSON.stringify(result).slice(0, 160)}`);
    assert.equal(result.code, 'identity-discard-reason', label);
    assert.deepEqual(snapshot(storage.data.draft.openIdentityReviews), before, label);
  }
  // 다른 사유 S1: 상세 사유를 바꾸고 그 기록의 digest 로 정확히 요청해도 거절
  storage.data[token.key] = { ...storage.data[token.key], reason: 'count-mismatch' };
  const result = await submit(storage, discardOp(reviewId, tokenOf(storage, reviewId)));
  assert.equal(result.status, 'invalid', JSON.stringify(result).slice(0, 160));
  assert.equal(result.code, 'identity-discard-reason');
  assert.ok(storage.data.draft.openIdentityReviews[reviewId]);
});
test('S1-DISCARD 저장 실패: draft 쓰기 실패 → 표식·pending 보존, done 없음 → 다음 회차 1회 적용', async () => {
  const { storage, reviewId } = await heldStorage();
  const op = discardOp(reviewId, tokenOf(storage, reviewId));
  // 시험 정정(구현 전 전제 오류): 일반 요청 경로는 저장소 오류를 같은 처리 안에서 재시도(applyWithRetry)하므로 1회 실패로는 끝나지 않는다 —
  //  재시도가 모두 끝날 때까지 이 효과 쓰기를 계속 실패시킨다(의도 유지: 저장 실패 시 효과 0·보존, 다음 회차 1회 적용).
  let failed = false;
  storage.failWhen = value => { if (Object.prototype.hasOwnProperty.call(value, 'draft') && !value.draft.openIdentityReviews?.[reviewId]) { failed = true; return true; } return false; };
  const first = await submit(storage, op);
  storage.failWhen = null;
  assert.ok(failed, '전제: 실패 주입');
  assert.notEqual(first.status, 'applied');
  assert.ok(storage.data.draft.openIdentityReviews[reviewId]);
  assert.equal(storage.data.draft.done[op.requestId], undefined);
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)]);
  await processAll(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
  assert.equal(storage.data.draft.openIdentityReviews?.[reviewId], undefined);
});
test('S1-DISCARD readback 실패: 쓰기 직후 저장 값이 되돌아가면 성공으로 응답하지 않고 pending 보존', async () => {
  const { storage, reviewId } = await heldStorage();
  const op = discardOp(reviewId, tokenOf(storage, reviewId));
  const prior = snapshot(storage.data.draft);
  let reverted = false;
  storage.afterSet = value => { if (!reverted && Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.identityResolved?.[reviewId]) { reverted = true; storage.data.draft = snapshot(prior); } };
  const result = await submit(storage, op);
  storage.afterSet = null;
  assert.ok(reverted, '전제: 되돌림 주입');
  assert.notEqual(result.status, 'applied', '확인 못 한 처리를 성공으로 응답');
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)], 'pending 소실');
});
test('S1-DISCARD 재시도 멱등: 같은 요청 재전송은 duplicate, identityResolved·done 불변', async () => {
  const { storage, reviewId } = await heldStorage();
  const op = discardOp(reviewId, tokenOf(storage, reviewId));
  assert.equal((await submit(storage, op)).status, 'applied');
  const resolved = snapshot(storage.data.draft.identityResolved);
  const done = snapshot(storage.data.draft.done[op.requestId]);
  const again = await submit(storage, op);
  assert.ok(['duplicate', 'applied'].includes(again.status), JSON.stringify(again).slice(0, 160));
  assert.deepEqual(snapshot(storage.data.draft.identityResolved), resolved);
  assert.deepEqual(snapshot(storage.data.draft.done[op.requestId]), done);
});
test('S1-DISCARD 다른 S1·S2 보존: 선택한 S1 만 닫히고 다른 S1·열린 저장 충돌은 그대로, Excel 은 계속 차단', async () => {
  const { storage, reviewId } = await heldStorage();
  const other = await holdOnce(storage, 2800, 6000);
  assert.notEqual(other, reviewId);
  // 열린 저장 충돌(S2 계열 — openConflicts): 오래된 기준 rev 로 같은 품목을 다르게 고친 patch
  const item = storage.data.draft.items[0];
  const patch = { type: 'patch', source: 'editor', requestId: rid(), createdAt: new Date().toISOString(), baseSeq: 0, changes: [{ id: item.id, baseRev: 0, item: { ...item, name: '다른 창 편집' } }] };
  await submit(storage, patch);
  const conflicts = snapshot(storage.data.draft.openConflicts || {});
  assert.ok(Object.keys(conflicts).length >= 1, '전제: 열린 저장 충돌');
  const result = await submit(storage, discardOp(reviewId, tokenOf(storage, reviewId)));
  assert.equal(result.status, 'applied', JSON.stringify(result).slice(0, 160));
  assert.ok(storage.data.draft.openIdentityReviews[other], '다른 S1 이 닫힘');
  assert.deepEqual(snapshot(storage.data.draft.openConflicts), conflicts, '열린 저장 충돌이 바뀜');
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  await sleep(300);
  assert.equal(page.calls.files.length, 0, '다른 S1·충돌이 남았는데 Excel 생성');
  page.close();
});
test('S1-DISCARD 화면: [보류된 장바구니 폐기]는 보류·현재 값 비교 뒤 2단계 확인, 새 판독 확인 시에만 성공 표시, 그 뒤 Excel 허용', async () => {
  const { storage, reviewId } = await heldStorage();
  const page = await openEditor(storage);
  assert.ok(await waitFor(() => !page.$('conflictNotice').hidden));
  page.click(page.$('conflictOpen'));
  assert.ok(await waitFor(() => page.$('conflictDialog').open));
  const button = page.$('conflictBody').querySelector('button[data-action="s1-discard"]');
  assert.ok(button, '폐기 버튼 없음');
  assert.match(page.$('conflictBody').textContent, /3,000/);
  assert.match(page.$('conflictBody').textContent, /3,500/);
  page.click(button);
  assert.ok(await waitFor(() => storage.data.draft.openIdentityReviews?.[reviewId] === undefined, 4000), '폐기되지 않음');
  assert.equal(page.calls.confirm.length, 2, '확인이 두 번이 아님');
  assert.match(page.calls.confirm[1], /적용되지 않/);
  assert.match(page.calls.confirm[1], /현재 목록은 바뀌지 않/);
  assert.ok(await waitFor(() => page.$('conflictNotice').hidden, 3000), '해결 뒤에도 안내가 남음');
  await sleep(1600);
  page.click(page.$('exportBtn'));
  assert.ok(await waitFor(() => page.calls.files.length === 1, 3000), page.calls.alert.join('|'));
  page.close();
});
test('S1-DISCARD 화면 취소·token 변경: 두 번째 확인을 취소하거나 표시 뒤 상세가 바뀌면 요청을 보내지 않는다', async () => {
  const { storage, reviewId } = await heldStorage();
  let n = 0;
  const page = await openEditor(storage, { confirmAnswer: () => (++n % 2 === 1) });
  assert.ok(await waitFor(() => !page.$('conflictNotice').hidden));
  page.click(page.$('conflictOpen'));
  assert.ok(await waitFor(() => page.$('conflictDialog').open));
  const ops = () => storage.keys('draftOp:').length + Object.keys(storage.data.draft.done || {}).length;
  const before = ops();
  page.click(page.$('conflictBody').querySelector('button[data-action="s1-discard"]'));
  await sleep(200);
  assert.equal(ops(), before, '2차 확인 취소인데 제출');
  page.window.confirm = msg => { page.calls.confirm.push(String(msg)); return true; };
  const token = tokenOf(storage, reviewId);
  storage.data[token.key] = { ...storage.data[token.key], createdAt: 'changed' }; // 상세 원값 변경 → digest 변경
  page.click(page.$('conflictBody').querySelector('button[data-action="s1-discard"]'));
  await sleep(300);
  assert.ok(storage.data.draft.openIdentityReviews[reviewId], 'token 이 바뀌었는데 폐기됨');
  page.close();
});
