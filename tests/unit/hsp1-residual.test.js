// H-SP-1 잔여 경로(사용자 승인 2026-12-03 §3·§5 C) — 권위 있는 완료·blocker·rejection 기록 없이 pending 원문을 지우지 않는다.
// quarantine 멱등화: 같은 요청·같은 원문 digest·같은 오류 종류면 기존 유효 격리 기록 재사용(requestId 만으로 판정 금지), 후보 손상이면 fail-closed.
// 경로: 알 수 없는 type·비-storage 영구 오류·만료 import → 멱등 격리 + pending 보존(Excel quarantined-pending 차단),
//  판독 불가(canonical 실패) → ID·done 생성 없이 pending 보존·status 'error'(§5), resolve not-open 두 분기 → 종결 기록(draft set) 성공 뒤에만 pending 정리.
// variant(strict done·다른 내용)는 계약상 비-import 해제 경로가 없어 이번 범위에서 기존 동작 유지(사용자 결정 대상).
// 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, seedDraft, P1_ITEMS } = require('./helpers/editor-page');

const R = 'r1-hspres-0001';
const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const snapshot = value => JSON.parse(JSON.stringify(value));
const rejectedKeys = storage => storage.keys('draftOpRejected:').filter(key => key === `draftOpRejected:${R}` || key.startsWith(`draftOpRejected:${R}:`));
async function storageWithOp(op, extraDraft = {}, extra = {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  Object.assign(storage.data.draft, extraDraft);
  Object.assign(storage.data, extra);
  storage.data[opKey(R)] = op;
  storage.worker.kill();
  return storage;
}
const U = storage => storage.ensureWorker().context.HelperUtils;
const unknownOp = (extra = {}) => ({ type: 'mystery', source: 'editor', requestId: R, createdAt: '2026-11-28T00:00:00.000Z', ...extra });
const brokenPatch = (extra = {}) => ({ type: 'patch', source: 'editor', requestId: R, createdAt: '2026-11-28T00:00:00.000Z', baseSeq: 0, changes: 5, ...extra });
const importOp = (extra = {}) => ({ type: 'import', source: 'popup', requestId: R, createdAt: '2026-11-28T00:00:00.000Z', mall: '11번가', baseSeq: 0, items: [{ name: '합성', quantity: 1, totalPrice: 1000 }], ...extra });

// ==== quarantine 멱등화 + pending 보존 =================================================================
for (const [label, make, kind, extraDraft] of [
  ['알 수 없는 type', unknownOp, 'invalid', {}],
  ['비-storage 영구 오류', brokenPatch, 'error', {}],
  ['만료 import(watermark)', importOp, 'expired', { doneWatermark: Date.parse('2030-01-01T00:00:00.000Z') }]
]) {
  test(`H-SP-1 잔여 ${label}: 격리 기록 1건(멱등) + pending 원문 보존, 여러 회차에도 격리 기록이 늘지 않음, 성공 아님, Excel 차단`, async () => {
    const storage = await storageWithOp(make(), extraDraft);
    const before = snapshot(storage.data[opKey(R)]);
    const itemsBefore = snapshot(storage.data.draft.items);
    const response = await apply(storage, R);
    assert.ok(!['applied', 'duplicate'].includes(response.result.status), response.result.status);
    for (let i = 0; i < 3; i++) await processAll(storage);
    const keys = rejectedKeys(storage);
    assert.equal(keys.length, 1, `격리 기록 수 ${keys.length}`);
    assert.equal(storage.data[keys[0]].kind, kind);
    assert.deepEqual(snapshot(storage.data[keys[0]].op), before, '격리 원문 불일치');
    assert.deepEqual(storage.keys('draftOp:'), [opKey(R)], 'pending 삭제 — 격리 기록은 pending 보존을 대체하지 않음');
    assert.deepEqual(snapshot(storage.data[opKey(R)]), before);
    assert.deepEqual(snapshot(storage.data.draft.items), itemsBefore);
    assert.ok(U(storage).a2.excelGate(snapshot(storage.data)).includes('quarantined-pending'));
    storage.worker.kill();
  });
}
test('H-SP-1 quarantine 멱등화: requestId 가 같아도 원문 digest 가 다르면 재사용하지 않고 새 격리 기록', async () => {
  const storage = await storageWithOp(unknownOp());
  await apply(storage, R);
  storage.data[opKey(R)] = unknownOp({ note: '다른 원문' });
  storage.worker.kill();
  await apply(storage, R);
  const keys = rejectedKeys(storage);
  assert.equal(keys.length, 2);
  assert.ok(keys.some(key => storage.data[key].op.note === '다른 원문'));
  storage.worker.kill();
});
test('H-SP-1 quarantine 멱등화: 같은 원문이라도 오류 종류가 다르면 재사용하지 않는다', async () => {
  const storage = await storageWithOp(unknownOp(), {}, { [`draftOpRejected:${R}`]: { op: unknownOp(), kind: 'error', reason: '다른 종류', at: 't' } });
  await apply(storage, R);
  const keys = rejectedKeys(storage);
  assert.equal(keys.length, 2);
  assert.deepEqual(keys.map(key => storage.data[key].kind).sort(), ['error', 'invalid']);
  storage.worker.kill();
});
test('H-SP-1 quarantine 멱등화: 같은 요청의 기존 격리 후보가 손상이면 새 기록·삭제 없이 fail-closed(error)', async () => {
  const storage = await storageWithOp(unknownOp(), {}, { [`draftOpRejected:${R}`]: 5 });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'error');
  assert.deepEqual(rejectedKeys(storage), [`draftOpRejected:${R}`]);
  assert.equal(storage.data[`draftOpRejected:${R}`], 5, '손상 후보를 덮어씀');
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)]);
  storage.worker.kill();
});

// ==== 판독 불가(canonical 실패) — §5 ===================================================================
test('H-SP-1 잔여 판독 불가(객체 키 짝 없는 서로게이트): ID·done 생성 없이 pending 보존, status error, 원문 격리 사본 1건(멱등), Excel 차단', async () => {
  const op = importOp({ items: [{ name: 'x', quantity: 1, totalPrice: 1000, ['\uD800k']: 1 }] });
  const storage = await storageWithOp(op);
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'error');
  for (let i = 0; i < 2; i++) await processAll(storage);
  assert.equal(storage.data.draft.done?.[R], undefined, 'done 생성(임의 종결)');
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)]);
  assert.equal(rejectedKeys(storage).length, 1);
  assert.equal(Object.keys(storage.data.draft.unverifiableRequests || {}).length, 0, '임의 ID 생성');
  assert.ok(U(storage).a2.excelGate(snapshot(storage.data)).includes('quarantined-pending'));
  storage.worker.kill();
});

// ==== resolve not-open 두 분기 — 종결 기록 성공 뒤에만 pending 정리 ==========================================
const resolveOp = () => ({ type: 'resolve', source: 'editor', requestId: R, createdAt: '2026-11-28T00:00:00.000Z', conflictId: 'r1-hspres-cfx', choices: { p1: 'incoming' } });
// utils.isRegularConflictRecord 를 만족하는 정상 일반 충돌 기록
const regularRecord = () => ({ v: 2, id: 'r1-hspres-cfx', requestId: 'r1-hspres-cfx', createdAt: '2026-11-28T00:00:00.000Z', source: 'editor', opType: 'patch', gen: 'g1', gen0: 'g1', items: [{ itemId: 'p1', kind: 'both-modified', current: { ...P1_ITEMS()[0] }, incoming: { ...P1_ITEMS()[0], name: '다른 값' } }] });
for (const [label, extraDraft, extra, response] of [
  ['해결 증거 있음', { openConflicts: {}, resolved: { 'r1-hspres-cfx': { r: 'r1-other', at: 't' } } }, {}, 'already-resolved'],
  // 회차 시작 충돌 키 분류가 열리지 않은·증거 없는 정상 기록을 먼저 검토 격리하므로 apply 는 기록 없음 분기로 간다(응답 missing-conflict) —
  //  기록 있음 분기 자체는 분류와 apply 사이에 기록이 생기는 경합에서만 도달(코드 판독 대상). 여기서는 종결 기록·pending 순서만 고정한다.
  ['정상 충돌 기록 있음·증거 없음', { openConflicts: {} }, { 'draftConflict:r1-hspres-cfx': regularRecord() }, null]
]) {
  test(`H-SP-1 잔여 resolve not-open(${label}): 응답은 기존과 같고 종결 기록(invalid·missing-conflict) 뒤 pending 정리`, async () => {
    const storage = await storageWithOp(resolveOp(), extraDraft, extra);
    const result = await apply(storage, R);
    if (response) assert.equal(result.result.status, response);
    else assert.ok(!['applied', 'duplicate'].includes(result.result.status), result.result.status);
    assert.equal(storage.data.draft.done[R].s, 'invalid');
    assert.equal(storage.data.draft.done[R].e, 'missing-conflict');
    assert.equal(storage.data.draft.done[R].hv, 2);
    assert.equal(storage.keys('draftOp:').length, 0);
  });
  test(`H-SP-1 잔여 resolve not-open(${label}): 종결 기록 저장이 실패하면 pending 원문 보존`, async () => {
    const storage = await storageWithOp(resolveOp(), extraDraft, extra);
    const before = snapshot(storage.data[opKey(R)]);
    storage.failWhen = value => Object.prototype.hasOwnProperty.call(value, 'draft');
    await apply(storage, R);
    assert.deepEqual(storage.keys('draftOp:'), [opKey(R)]);
    assert.deepEqual(snapshot(storage.data[opKey(R)]), before);
    storage.failWhen = null;
    storage.worker.kill();
  });
}

// ==== requeue(사용자 복구) — 보존된 pending 과 공존 ===================================================
test('H-SP-1 잔여 requeue: 같은 requestId 의 다른 원문 pending 이 있으면 격리 사본으로 덮어쓰지 않는다', async () => {
  // 살아 있는 worker 에서 바로 requeue(재기동 시 startup 처리가 먼저 돌지 않게)
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data[opKey(R)] = brokenPatch({ note: '대기 중인 다른 원문' });
  storage.data[`draftOpRejected:${R}`] = { op: brokenPatch(), kind: 'error', reason: '이전 오류', at: 't' };
  await storage.ensureWorker().deliver({ type: 'DRAFT_REQUEUE' });
  assert.equal(storage.data[opKey(R)].note, '대기 중인 다른 원문', '보존 pending 을 격리 사본으로 덮어씀');
  storage.worker.kill();
});

// ==== 요청 단위 오류는 회차를 막지 않는다(cond3:48 "다른 정상 요청의 처리는 계속") =============================
test('H-SP-1 잔여: 판독 불가 요청이 대기열 앞에 있어도 뒤의 정상 요청은 같은 회차에 적용되고 재시도 예약·blocked 상태가 없다', async () => {
  const bad = importOp({ createdAt: '2026-11-27T00:00:00.000Z', items: [{ name: 'x', quantity: 1, totalPrice: 1000, ['\uD800k']: 1 }] });
  const storage = await storageWithOp(bad);
  const R2 = 'r1-hspres-0002';
  storage.data[opKey(R2)] = { type: 'patch', source: 'editor', requestId: R2, createdAt: '2026-11-28T00:00:00.000Z', baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name: '뒤 요청' }, baseRev: 0 }] };
  await processAll(storage);
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, '뒤 요청', '뒤 요청이 처리되지 않음(회차 차단)');
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)], '판독 불가 원문만 보존');
  assert.notEqual(storage.data.draftQueueStatus?.state, 'blocked');
  storage.worker.kill();
});
