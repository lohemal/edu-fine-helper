// HEAD N-2b — store 응답 유실 회수의 결과 권위 시험.
// 규칙(원자 설계 v3 RB-5·RB-3·K-1, v3.1 A1·G11): status 는 strict-valid done(hv2·h 일치·형식 정상)만 권위.
//  hashless·hv1·형식 손상·digest 불일치·판독 불가 → unverified(성공·실패 귀속 없음). opResults 는 같은 status·정확한 행의
//  상세만(문구는 현재 HEAD 상수 표와 정확 일치 — K-1). import applied 인데 상세가 없거나 맞지 않으면 unverified.
// 응답 유실 재현: worker 를 끄고 DRAFT_APPLY 를 응답 없이 받는 가짜 worker 로 바꿔, 그 사이 저장 상태를 시험이 직접 만든다.
// 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openPopup, extraction, seedDraft, P1_ITEMS } = require('./helpers/editor-page');

const R = 'r1-n2btest-0001';
const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const patchOp = (id, name) => ({ type: 'patch', source: 'editor', requestId: id, createdAt: '2026-11-29T00:00:00.000Z', baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name }, baseRev: 0 }] });
const importOp = id => ({ type: 'import', source: 'popup', requestId: id, createdAt: '2026-11-29T00:00:00.000Z', mall: 'G마켓', baseSeq: 0, items: [{ name: '합성 품목', quantity: 1, totalPrice: 1000 }] });

async function setup({ prior } = {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.done = storage.data.draft.done || {};
  storage.data.draft.opResults = storage.data.draft.opResults || {};
  if (prior) Object.assign(storage.data.draft.done, prior.done || {}), Object.assign(storage.data.draft.opResults, prior.opResults || {});
  const page = await openPopup(storage, extraction('G마켓', []));
  return { storage, DS: page.window.DraftStore, U: page.window.HelperUtils };
}
// 다음 DRAFT_APPLY 를 응답 없이 받고, 그 순간 저장 상태를 craft 로 만든다(조정자 처리 + 응답 유실 흉내).
function loseResponse(storage, craft) {
  storage.worker?.kill();
  storage.ensureWorker = () => ({ deliver: async message => { if (message?.type === 'DRAFT_APPLY') craft(storage.data); return undefined; }, kill() {} });
}
const h2 = (U, op) => U.canonDigestSync('op:v1', U.opContent(op));
const tOf = id => parseInt(/^r1-([0-9a-z]+)-/.exec(id)[1], 36);
function processed(data, { done, opResult, keep = false }) {
  data.draft.done[R] = done;
  if (opResult === undefined) delete data.draft.opResults[R]; else data.draft.opResults[R] = opResult;
  if (!keep) delete data[opKey(R)];
}
const isSuccess = r => r.status === 'applied' || r.status === 'duplicate';

// ==== N-2a 잔여(Q9/Q14) — strict done 권위 ==========================================================
test('N-2b B1: 유효 hv2 stale done + 상충 opResults applied → 응답 유실 회수도 stale(성공 아님)', async () => {
  const { storage, DS, U } = await setup();
  const op = patchOp(R, 'A');
  loseResponse(storage, data => processed(data, { done: { t: tOf(R), h: h2(U, op), hv: 2, s: 'stale', e: 'stale-version' }, opResult: { status: 'applied', added: 1, skipped: 0, conflicts: [] } }));
  const result = await DS.submit(op);
  assert.equal(result.status, 'stale');
  assert.equal(result.code, 'stale-version');
  assert.equal(result.added, undefined, '상충 opResults 상세 미투영');
});

// ==== RB-5: 귀속 금지 done → unverified =============================================================
for (const [label, makeDone] of [
  ['hash 없음 stale(보낸 뒤 생성)', () => ({ t: tOf(R), s: 'stale' })],
  ['hv1 legacy hash 일치 applied', (U, op) => ({ t: tOf(R), h: U.legacyOpHash(op), hv: 1, s: 'applied' })],
  ['hv 없음 legacy hash 일치 applied', (U, op) => ({ t: tOf(R), h: U.legacyOpHash(op), s: 'applied' })],
  ['형식 손상(t 문자열) applied', (U, op) => ({ t: 'x', h: h2(U, op), hv: 2, s: 'applied' })],
  ['허용 밖 s(duplicate)', (U, op) => ({ t: tOf(R), h: h2(U, op), hv: 2, s: 'duplicate' })],
  ['digest 불일치 + 이 내용의 variant 증거 x[h2]', (U, op) => ({ t: tOf(R), h: 's256:' + 'Z'.repeat(43), hv: 2, s: 'applied', x: { [h2(U, op)]: { s: 'rejected', kind: 'conflicting-duplicate', hv: 2, n: 1 } } })]
]) {
  test(`N-2b RB-5: ${label} → unverified(성공·실패 귀속 없음)`, async () => {
    const { storage, DS, U } = await setup();
    const op = patchOp(R, 'A');
    loseResponse(storage, data => processed(data, { done: makeDone(U, op), opResult: { status: 'applied', added: 1, skipped: 0, conflicts: [] } }));
    const result = await DS.submit(op);
    assert.equal(result.status, 'error');
    assert.equal(result.unverified, true);
    assert.equal(result.code, 'request-content-unverifiable');
  });
}

// ==== missing-conflict·terminal 상세(K-1) ==========================================================
const resolveOp = id => ({ type: 'resolve', source: 'editor', requestId: id, createdAt: '2026-11-29T00:00:00.000Z', conflictId: 'r1-cfx-1', choices: { p1: 'incoming' } });
test('N-2b K-1: missing-conflict(G8) — done invalid+e → missing-conflict, recoveryNeeded 상세 유지', async () => {
  const { storage, DS, U } = await setup();
  const op = resolveOp(R);
  loseResponse(storage, data => processed(data, { done: { t: tOf(R), h: h2(U, op), hv: 2, s: 'invalid', e: 'missing-conflict' }, opResult: { status: 'missing-conflict', recoveryNeeded: true, code: 'missing-conflict', requestId: R } }));
  const result = await DS.submit(op);
  assert.equal(result.status, 'missing-conflict');
  assert.equal(result.code, 'missing-conflict');
  assert.equal(result.recoveryNeeded, true);
});
test('N-2b K-1: G11 conflict-key-occupied(patch) — 상수 문구 정확 일치 시 kind·reason 유지', async () => {
  const { storage, DS, U } = await setup();
  const op = patchOp(R, 'A');
  const reason = U.TERMINAL_TEXT.conflictKeyOccupied;
  loseResponse(storage, data => processed(data, { done: { t: tOf(R), h: h2(U, op), hv: 2, s: 'rejected', e: 'conflict-key-occupied' }, opResult: { status: 'rejected', kind: 'conflict-key-occupied', reason, code: 'conflict-key-occupied', requestId: R } }));
  const result = await DS.submit(op);
  assert.equal(result.status, 'rejected');
  assert.equal(result.kind, 'conflict-key-occupied');
  assert.equal(result.reason, reason);
});
for (const [label, opResult] of [
  ['reason 문구 불일치(구형·변조)', { status: 'rejected', kind: 'conflict-key-occupied', reason: '다른 문구', code: 'conflict-key-occupied' }],
  ['kind ≠ done.e', { status: 'rejected', kind: 'backup-key-occupied', reason: 'x', code: 'conflict-key-occupied' }],
  ['다른 행의 필드(error) 혼입', { status: 'rejected', kind: 'conflict-key-occupied', reason: null, error: 'x' }]
]) {
  test(`N-2b K-1: G11 ${label} → status·code 만, 상세 전체 폐기`, async () => {
    const { storage, DS, U } = await setup();
    const op = patchOp(R, 'A');
    loseResponse(storage, data => processed(data, { done: { t: tOf(R), h: h2(U, op), hv: 2, s: 'rejected', e: 'conflict-key-occupied' }, opResult }));
    const result = await DS.submit(op);
    assert.equal(result.status, 'rejected');
    assert.equal(result.code, 'conflict-key-occupied');
    assert.equal(result.kind, undefined);
    assert.equal(result.reason, undefined);
    assert.equal(result.error, undefined);
  });
}

// ==== applied 상세(RB-3)·import 규칙 =================================================================
test('N-2b RB-3: import applied + S3 incomplete 상세(정확) → applied·importStatus 유지(편집기·팝업이 미저장으로 표시)', async () => {
  const { storage, DS, U } = await setup();
  const op = importOp(R);
  loseResponse(storage, data => processed(data, { done: { t: tOf(R), h: h2(U, op), hv: 2, s: 'applied' }, opResult: { status: 'applied', requestId: R, conflictKey: null, conflicts: [], added: 0, skipped: 0, importStatus: 'incomplete' } }));
  const result = await DS.submit(op);
  assert.equal(result.status, 'applied');
  assert.equal(result.importStatus, 'incomplete');
});
for (const [label, opResult] of [
  ['opResults prune(없음)', undefined],
  ['상충 status(stale)', { status: 'stale' }],
  ['added 음수', { status: 'applied', conflicts: [], added: -1, skipped: 0 }],
  ['conflicts 원소 비문자열', { status: 'applied', conflicts: [1], added: 0, skipped: 0 }],
  ['importStatus·observation 동시', { status: 'applied', conflicts: [], added: 0, skipped: 0, importStatus: 'incomplete', observation: 'out-of-order', reviewId: R }],
  ['conflictKey 가 done.k 와 다름', { status: 'applied', conflicts: [], added: 0, skipped: 0, conflictKey: 'draftConflict:other' }]
]) {
  test(`N-2b RB-4: import applied + 상세 ${label} → unverified(성공 문구 금지)`, async () => {
    const { storage, DS, U } = await setup();
    const op = importOp(R);
    loseResponse(storage, data => processed(data, { done: { t: tOf(R), h: h2(U, op), hv: 2, s: 'applied' }, opResult }));
    const result = await DS.submit(op);
    assert.equal(result.status, 'error');
    assert.equal(result.unverified, true);
  });
}
test('N-2b RB-3: patch applied + opResults prune → applied(비-import 는 상세 없이 성공, conflictKey 는 done.k)', async () => {
  const { storage, DS, U } = await setup();
  const op = patchOp(R, 'A');
  loseResponse(storage, data => processed(data, { done: { t: tOf(R), h: h2(U, op), hv: 2, s: 'applied', k: 'draftConflict:' + R } }));
  const result = await DS.submit(op);
  assert.equal(result.status, 'applied');
  assert.equal(result.conflictKey, 'draftConflict:' + R);
  assert.equal(result.added, undefined);
});
test('N-2b 회귀: 같은 내용 재전송(보내기 전 유효 applied done) 회수 → duplicate·original applied', async () => {
  const op = patchOp(R, 'A');
  const probe = await setup();
  const done = { t: tOf(R), h: h2(probe.U, op), hv: 2, s: 'applied' };
  const { storage, DS } = await setup({ prior: { done: { [R]: done }, opResults: { [R]: { status: 'applied', requestId: R, conflictKey: null, conflicts: [], added: 1, skipped: 0 } } } });
  loseResponse(storage, data => { delete data[opKey(R)]; });
  const result = await DS.submit(op);
  assert.equal(result.status, 'duplicate');
  assert.equal(result.original, 'applied');
  assert.equal(result.added, 1);
});
test('N-2b: 회수 결과는 unverified 일 때 성공 필드·문구 필드를 갖지 않는다(popup/editor 성공 분기 미진입 조건)', async () => {
  const { storage, DS } = await setup();
  const op = patchOp(R, 'A');
  loseResponse(storage, data => processed(data, { done: { t: tOf(R), s: 'applied' }, opResult: { status: 'applied', added: 3, skipped: 0, conflicts: [] } }));
  const result = await DS.submit(op);
  assert.ok(!isSuccess(result));
  assert.deepEqual(Object.keys(result).sort(), ['code', 'error', 'requestId', 'status', 'unverified']);
});

// ==== K-1 상수 표 공유 =================================================================================
test('N-2b K-1: TERMINAL_TEXT 는 동결이며 coordinator 가 같은 표를 사용(중복 문구 정의 없음)', async () => {
  const fs = require('node:fs'); const path = require('node:path');
  const { U } = await setup();
  assert.ok(Object.isFrozen(U.TERMINAL_TEXT));
  const coordinatorText = fs.readFileSync(path.join(__dirname, '..', '..', 'shared', 'coordinator.js'), 'utf8');
  for (const key of ['legacyUnsupported', 'resolveMetaConflict', 'legacyReviewRequired', 'choiceMissing', 'identityReject', 'conflictKeyOccupied', 'backupKeyOccupied']) {
    assert.equal(typeof U.TERMINAL_TEXT[key], 'string', key);
    assert.ok(!coordinatorText.includes(`'${U.TERMINAL_TEXT[key]}'`), `coordinator 에 ${key} 문구 리터럴 중복`);
  }
});
