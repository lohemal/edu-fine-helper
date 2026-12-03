// A+B+C 안정화(사용자 승인 2026-12-03 "A+B+C 안정화 및 D 계약 복원" §4·§5·§7).
// §4 unreadable watcher: 판독 불가 요청을 기다리는 watchApplied 는 같은 requestId 의 격리 기록(draftOpRejected:<id>:invalid-payload)이 생기면
//  기존 unverified 응답 형식(status error·unverified)으로 1회 통지(성공·적용 표시 없음, pending 보존). 이 페이지가 보낸 요청이면 원문 일치일 때만.
//  통지를 놓쳐도 한 번 더 저장소를 다시 읽는 경로가 있다.
// §5 R0 audit: 기존 유효 blocker 재사용 시 audit 가 없으면 그대로 재사용(소급 생성 없음), 있으면 형식·결속 검증, 손상 audit 는 수정하지 않고 Excel 차단 유지.
// §7 import variant: 원문이 격리 기록으로 보존됐음을 확인한 경우에만 pending 정리, 요약만 남는 경우(xs·capped·예산)에는 pending 보존.
// 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, seedDraft, P1_ITEMS, sleep } = require('./helpers/editor-page');

const R = 'r1-a2stab-0001';
const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const snapshot = value => JSON.parse(JSON.stringify(value));
const U = storage => storage.ensureWorker().context.HelperUtils;

// ==== §4 unreadable watcher ========================================================================
async function storeClient(storage) {
  const { openPopup } = require('./helpers/editor-page');
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  return popup.window.DraftStore;
}
const unreadable = id => ({ type: 'import', source: 'popup', mall: '11번가', baseSeq: 0, requestId: id, createdAt: '2026-11-28T00:00:00.000Z', items: [{ id: 'x', name: 'x', ['\uD800k']: 1 }] });
test('§4 watcher: 외부에서 기록된 판독 불가 요청을 기다리면 격리 기록이 생길 때 unverified 오류 1회 통지, 성공 아님, pending 보존', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  const calls = [];
  DS.watchApplied(requestId, result => calls.push(result));
  await storage.set({ [opKey(requestId)]: unreadable(requestId) });
  await processAll(storage);
  await sleep(50);
  await processAll(storage);
  await sleep(50);
  assert.equal(calls.length, 1, `통지 ${calls.length}회`);
  assert.equal(calls[0].status, 'error');
  assert.equal(calls[0].unverified, true);
  assert.equal(calls[0].requestId, requestId);
  assert.deepEqual(storage.keys('draftOp:'), [opKey(requestId)]);
});
test('§4 watcher: 다른 requestId 의 판독 불가 격리 기록에는 통지하지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await storeClient(storage);
  const mine = DS.newRequestId();
  const other = DS.newRequestId();
  const calls = [];
  const cancel = DS.watchApplied(mine, result => calls.push(result));
  await storage.set({ [opKey(other)]: unreadable(other) });
  await processAll(storage);
  await sleep(50);
  assert.deepEqual(calls, []);
  cancel();
});
test('§4 watcher: 등록 전에 이미 격리 기록이 있어도(통지 놓침) 등록 시 저장소를 읽어 1회 통지', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  await storage.set({ [opKey(requestId)]: unreadable(requestId) });
  await processAll(storage);
  const calls = [];
  DS.watchApplied(requestId, result => calls.push(result.status));
  await sleep(50);
  assert.deepEqual(calls, ['error']);
});

// ==== §5 R0 audit ==================================================================================
async function blockedStorage() {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.done = { ...(storage.data.draft.done || {}), [R]: { t: 0, h: null, s: 'applied' } };
  storage.data[opKey(R)] = { type: 'patch', source: 'editor', requestId: R, createdAt: '2026-11-28T00:00:00.000Z', baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name: 'B' }, baseRev: 0 }] };
  storage.worker.kill();
  await apply(storage, R);
  return storage;
}
const reArrive = storage => { storage.data[opKey(R)] = { type: 'patch', source: 'editor', requestId: R, createdAt: '2026-11-28T00:00:00.000Z', baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name: 'B' }, baseRev: 0 }] }; storage.worker.kill(); };
test('§5 R0: 대응 audit 가 없는 유효 blocker 도 재사용(pending 정리), audit 를 소급 생성하지 않는다', async () => {
  const storage = await blockedStorage();
  storage.data.draft.auditWarnings = {};
  const blockersBefore = snapshot(storage.data.draft.unverifiableRequests);
  reArrive(storage);
  await apply(storage, R);
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.deepEqual(snapshot(storage.data.draft.auditWarnings), {}, 'audit 소급 생성');
  assert.deepEqual(snapshot(storage.data.draft.unverifiableRequests), blockersBefore);
});
test('§5 R0: 대응 audit 가 유효하면 그대로 두고 재사용', async () => {
  const storage = await blockedStorage();
  const before = snapshot({ b: storage.data.draft.unverifiableRequests, a: storage.data.draft.auditWarnings });
  reArrive(storage);
  await apply(storage, R);
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.deepEqual(snapshot({ b: storage.data.draft.unverifiableRequests, a: storage.data.draft.auditWarnings }), before);
});
test('§5 R0: audit 가 손상이면 수정하지 않고(blocker 권위 불변) Excel 차단 유지, pending 은 보존', async () => {
  const storage = await blockedStorage();
  const auditId = Object.keys(storage.data.draft.auditWarnings)[0];
  storage.data.draft.auditWarnings[auditId] = { ...storage.data.draft.auditWarnings[auditId], at: -5 };
  const before = snapshot({ b: storage.data.draft.unverifiableRequests, a: storage.data.draft.auditWarnings });
  reArrive(storage);
  await apply(storage, R);
  assert.deepEqual(snapshot({ b: storage.data.draft.unverifiableRequests, a: storage.data.draft.auditWarnings }), before, '손상 audit·blocker 변경');
  assert.equal(storage.keys('draftOp:').length, 1, 'audit 손상 중 pending 정리');
  const reasons = U(storage).a2.excelGate(snapshot(storage.data));
  assert.ok(reasons.includes('audit-corrupt') && reasons.includes('unverifiable-blocker'));
  storage.worker.kill();
});

// ==== §7 import variant ============================================================================
const importOp = name => ({ type: 'import', source: 'popup', mall: '11번가', baseSeq: 0, requestId: R, createdAt: '2026-11-28T00:00:00.000Z', items: [{ name, quantity: 1, totalPrice: 1000 }] });
async function importVariantStorage(name, mutateDone = () => {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.done = { ...(storage.data.draft.done || {}), [R]: { t: 1, hv: 2, h: 's256:' + 'Q'.repeat(43), s: 'applied' } };
  mutateDone(storage.data.draft.done[R]);
  storage.data[opKey(R)] = importOp(name);
  storage.worker.kill();
  return storage;
}
test('§7 import variant: 원문이 격리 기록으로 보존(readback 확인)된 경우에만 pending 정리', async () => {
  const storage = await importVariantStorage('변형');
  const before = snapshot(storage.data[opKey(R)]);
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'rejected');
  const kept = storage.keys('draftOpRejected:').map(key => storage.data[key]).find(record => JSON.stringify(record.op) === JSON.stringify(before));
  assert.ok(kept, '격리 원문 없음');
  assert.equal(storage.keys('draftOp:').length, 0);
});
test('§7 import variant: 요약만 남는 경우(capped)에는 원문이 어디에도 없으므로 pending 보존·Excel 차단', async () => {
  const storage = await importVariantStorage('요약만', done => { done.capped = { at: 't', rn: 1 }; });
  const before = snapshot(storage.data[opKey(R)]);
  await apply(storage, R);
  assert.deepEqual(snapshot(storage.data[opKey(R)]), before, 'capped import variant pending 삭제(원문 소실)');
  assert.ok(U(storage).a2.excelGate(snapshot(storage.data)).includes('variant-pending'));
  storage.worker.kill();
});
test('§7 import variant: 원문 격리 쓰기가 실패하면 pending 보존', async () => {
  const storage = await importVariantStorage('격리 실패');
  const before = snapshot(storage.data[opKey(R)]);
  storage.failWhen = value => Object.keys(value).some(key => key.startsWith('draftOpRejected:'));
  await apply(storage, R);
  storage.failWhen = null;
  assert.deepEqual(snapshot(storage.data[opKey(R)]), before);
  storage.worker.kill();
});
