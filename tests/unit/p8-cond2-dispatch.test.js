// P-8 조건 ② recovery-only dispatcher 최상단(H-D-1)·재구성 백업 상한/재사용(M-D-1)·rejection W2 prune(M-D-3) — Codex d7d72cc 검토 후속.
//  근거: cond3 최종 계약 문구 1·5(dispatcher 최상단, 최신 raw snapshot copy-on-write, 무관 손상 byte-for-byte 보존),
//   m4 annex §6-8(실제 source key 결속), cond2 문구 6·7, D-6(백업 key 형식 유지·자동 삭제 없음·용량 부족 시 거부).
//  E4(import-quarantine-source-discard)는 미승인 — 다루지 않는다. 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, seedDraft, P1_ITEMS } = require('./helpers/editor-page');

const MALL = '11번가';
const R = 'r1-c2d-0001';
const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const snapshot = value => JSON.parse(JSON.stringify(value));
const U = storage => storage.ensureWorker().context.HelperUtils;
const CREATED = '2026-12-03T00:00:00.000Z';
const normalImport = (requestId, extra = {}) => ({ type: 'import', source: 'popup', mall: MALL, baseSeq: 0, requestId, createdAt: CREATED, items: [{ name: '합성 상품', quantity: 1, totalPrice: 1000 }], ...extra });
const s3Op = requestId => normalImport(requestId, { createdAt: '2026-11-28T00:00:00.000Z', seen: [], complete: false, partial: 'preview', coverage: { complete: false, items: 1, unread: [{ reason: 'x' }] } });
const recoveryOp = (type, requestId, fields) => ({ type, source: 'editor', requestId, createdAt: CREATED, ...fields });
const patchOp = requestId => ({ type: 'patch', source: 'editor', requestId, createdAt: CREATED, baseSeq: 0, changes: [] });
const srvDigest = (storage, value) => { const u = U(storage); const copy = u.a2.realmCopy(value); return u.srv1.digest(copy.value).digest; };
const queueStatus = storage => storage.data.draftQueueStatus;
const draftWrites = storage => storage.writes.filter(value => Object.prototype.hasOwnProperty.call(value, 'draft')).length;

// 무관 컨테이너 손상 값(평범한 객체 아님 / 배열 아닌 tombstone 목록)
const CORRUPT_OC = ['손상된 열린 충돌 목록', { x: 1 }];
const CORRUPT_TOMB = { 'item-1': '배열 아님' };
const CORRUPT_IDR = '손상된 S1 포인터 목록';
const CORRUPT_Q = { schemaVersion: 2, junk: ['합성', 1] };

// (unknown) rejection 원소가 있는 저장소 — import-discard 대상
async function rejectionStorage() {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.done = { ...(storage.data.draft.done || {}), [R]: { t: 0, h: null, s: 'applied' } };
  storage.data[opKey(R)] = normalImport(R, { mall: '직접 추가' });
  const result = (await apply(storage, R)).result;
  assert.equal(result.status, 'rejected', JSON.stringify(result));
  assert.equal(storage.data.draft.importStatus['(unknown)'].requestId, result.rejectionId);
  return { storage, rid: result.rejectionId };
}
// S3 incomplete 원소(11번가)가 있는 저장소 — import-recover 대상
async function s3Storage(requestId = 'r1-c2d-s300') {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data[opKey(requestId)] = s3Op(requestId);
  await apply(storage, requestId);
  assert.equal(storage.data.draft.importStatus?.[MALL]?.state, 'incomplete', 'S3 원소 없음');
  return storage;
}
async function corruptQuarantineStorage(extraDraft = {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data[opKey('r1-c2d-seed')] = normalImport('r1-c2d-seed', { items: [] });
  await apply(storage, 'r1-c2d-seed');
  storage.data.draft.importStatus = {};
  storage.data.draft.importStatusQuarantine = snapshot(CORRUPT_Q);
  Object.assign(storage.data.draft, extraDraft);
  return storage;
}
const discardOp = (requestId, rid) => recoveryOp('import-discard', requestId, { mall: '(unknown)', statusRequestId: rid });
const rebuildOp = (storage, requestId) => recoveryOp('import-quarantine-rebuild', requestId, { sourceDigest: srvDigest(storage, storage.data.draft.importStatusQuarantine) });

// ==== H-D-1: 무관 컨테이너 손상 중에도 recovery op 는 최상단 dispatcher 에서 처리 ===========================
test('H-D-1 openConflicts 손상 + import-discard: 복구 op 는 적용, 손상 컨테이너 byte 그대로, 같은 회차 patch 는 pending·blocked', async () => {
  const { storage, rid } = await rejectionStorage();
  storage.data.draft.openConflicts = snapshot(CORRUPT_OC);
  const discard = discardOp('r1-c2d-d001', rid);
  const patch = patchOp('r1-c2d-p001');
  storage.data[opKey(discard.requestId)] = discard;
  storage.data[opKey(patch.requestId)] = patch;
  const result = (await apply(storage, discard.requestId)).result;
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const draft = storage.data.draft;
  assert.equal(JSON.stringify(draft.openConflicts), JSON.stringify(CORRUPT_OC), '무관 손상 컨테이너가 바뀜');
  assert.equal(Object.prototype.hasOwnProperty.call(draft.importStatus, '(unknown)'), false);
  assert.equal(draft.done[discard.requestId].s, 'applied');
  assert.deepEqual(storage.keys(opKey(discard.requestId)), [], '복구 op pending 이 남음');
  assert.deepEqual(storage.keys(opKey(patch.requestId)), [opKey(patch.requestId)], '일반 요청 pending 소실');
  assert.equal(draft.done[patch.requestId], undefined, '일반 요청이 처리됨');
  assert.equal(queueStatus(storage).state, 'blocked');
  assert.equal(queueStatus(storage).kind, 'corrupt-container');
  assert.equal(queueStatus(storage).pending, 1, '남은 대기 건수');
});
test('H-D-1 metaTombstone 손상 + import-quarantine-rebuild: 재구성 적용, tombstone 손상 값 byte 그대로', async () => {
  const storage = await corruptQuarantineStorage({ metaTombstone: snapshot(CORRUPT_TOMB) });
  const op = rebuildOp(storage, 'r1-c2d-b001');
  storage.data[opKey(op.requestId)] = op;
  const result = (await apply(storage, op.requestId)).result;
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.equal(JSON.stringify(storage.data.draft.metaTombstone), JSON.stringify(CORRUPT_TOMB));
  assert.equal(U(storage).p8.quarantineState(snapshot(storage.data.draft)).state, 'ok');
  assert.equal(storage.keys('draftQuarantineBackup:').length, 1);
  assert.deepEqual(storage.keys('draftOp:'), []);
  assert.equal(queueStatus(storage).kind, 'corrupt-container', '손상이 남았는데 차단 해제');
});
test('H-D-1 openIdentityReviews 손상 + import-recover: 새 세대 기록, 손상 포인터 목록 byte 그대로', async () => {
  const storage = await s3Storage();
  storage.data.draft.openIdentityReviews = CORRUPT_IDR;
  const el = storage.data.draft.importStatus[MALL];
  const op = recoveryOp('import-recover', 'r1-c2d-r001', { mall: MALL, statusRequestId: el.requestId });
  storage.data[opKey(op.requestId)] = op;
  const result = (await apply(storage, op.requestId)).result;
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.equal(storage.data.draft.openIdentityReviews, CORRUPT_IDR);
  assert.equal(storage.data.draft.importStatus[MALL].requestId, op.requestId);
  assert.equal(storage.data.draft.importStatus[MALL].recoveredFrom, el.requestId);
});
test('H-D-1 손상 중 복구 op 의 종결(stale)도 raw 쓰기 — 무관 손상 보존, done 기록·pending 정리', async () => {
  const { storage } = await rejectionStorage();
  storage.data.draft.openConflicts = snapshot(CORRUPT_OC);
  const before = snapshot(storage.data.draft.importStatus);
  const op = discardOp('r1-c2d-d002', 'r1-other-0001');
  storage.data[opKey(op.requestId)] = op;
  const result = (await apply(storage, op.requestId)).result;
  assert.equal(result.status, 'stale', JSON.stringify(result));
  assert.equal(JSON.stringify(storage.data.draft.openConflicts), JSON.stringify(CORRUPT_OC));
  assert.deepEqual(snapshot(storage.data.draft.importStatus), before);
  assert.equal(storage.data.draft.done[op.requestId].s, 'stale');
  assert.deepEqual(storage.keys(opKey(op.requestId)), []);
});
test('H-D-1 손상 중 복구 op W2 실패 → 원 draft·pending 보존(requestOnly 아님 포함, applied 아님)', async () => {
  const { storage, rid } = await rejectionStorage();
  storage.data.draft.openConflicts = snapshot(CORRUPT_OC);
  const op = discardOp('r1-c2d-d003', rid);
  storage.data[opKey(op.requestId)] = op;
  const before = snapshot(storage.data.draft);
  storage.failWhen = value => Object.prototype.hasOwnProperty.call(value, 'draft');
  const result = (await apply(storage, op.requestId))?.result;
  storage.failWhen = null;
  assert.notEqual(result?.status, 'applied', JSON.stringify(result));
  assert.deepEqual(snapshot(storage.data.draft), before, 'W2 실패인데 draft 변경');
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)], 'pending 소실');
  storage.worker.kill();
});
test('H-D-1 재실행 멱등: 같은 원문 재전송(hv2 정확 중복)은 저장 결과, 새 draft 쓰기 없음', async () => {
  const { storage, rid } = await rejectionStorage();
  storage.data.draft.openConflicts = snapshot(CORRUPT_OC);
  const op = discardOp('r1-c2d-d004', rid);
  storage.data[opKey(op.requestId)] = op;
  assert.equal((await apply(storage, op.requestId)).result.status, 'applied');
  const after = snapshot(storage.data.draft);
  const writes = draftWrites(storage);
  storage.worker.kill();
  storage.data[opKey(op.requestId)] = op;
  const again = (await apply(storage, op.requestId)).result;
  assert.equal(again.status, 'duplicate', JSON.stringify(again));
  assert.deepEqual(snapshot(storage.data.draft), after);
  assert.equal(draftWrites(storage), writes, '중복인데 draft 를 다시 씀');
  assert.deepEqual(storage.keys(opKey(op.requestId)), []);
});
test('H-D-1 key 결속 실패(draftOp:<다른 id>) 복구 op 는 처리하지 않고 원 entry·draft 보존', async () => {
  const { storage, rid } = await rejectionStorage();
  storage.data.draft.openConflicts = snapshot(CORRUPT_OC);
  const op = discardOp('r1-c2d-d005', rid);
  storage.data[opKey('r1-c2d-elsewhere')] = op;
  const before = snapshot(storage.data.draft);
  await processAll(storage);
  assert.deepEqual(snapshot(storage.data.draft), before);
  assert.deepEqual(snapshot(storage.data[opKey('r1-c2d-elsewhere')]), op);
  assert.equal(storage.data[opKey(op.requestId)], undefined, '재구성 key 생성');
});
test('H-D-1 대상 컨테이너(importStatus) 자체가 손상이면 그 op 만 효과 0(requestOnly error)·pending·원값 보존', async () => {
  const { storage, rid } = await rejectionStorage();
  storage.data.draft.importStatus = ['손상'];
  const op = discardOp('r1-c2d-d006', rid);
  storage.data[opKey(op.requestId)] = op;
  const before = snapshot(storage.data.draft);
  const result = (await apply(storage, op.requestId)).result;
  assert.equal(result.status, 'error', JSON.stringify(result));
  assert.equal(result.requestOnly, true);
  assert.deepEqual(snapshot(storage.data.draft), before);
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)]);
});
test('H-D-1 손상 없는 회차: 복구 op 가 더 이른 일반 요청보다 먼저 처리된다(최상단 dispatcher)', async () => {
  const { storage, rid } = await rejectionStorage();
  const early = patchOp('r1-c2c-p002'); // requestTime(c2c) < requestTime(c2d) — 일반 요청이 더 이르다
  const op = discardOp('r1-c2d-d007', rid);
  storage.data[opKey(early.requestId)] = early;
  storage.data[opKey(op.requestId)] = op;
  const order = [];
  storage.afterSet = value => { if (value.draft?.done) for (const id of [early.requestId, op.requestId]) if (value.draft.done[id] && !order.includes(id)) order.push(id); };
  await processAll(storage);
  storage.afterSet = null;
  assert.equal(storage.data.draft.done[op.requestId].s, 'applied');
  assert.deepEqual(order[0], op.requestId, `처리 순서 ${order}`);
});

// ==== M-D-1: 재구성 백업 재사용(멱등)·상한 ==============================================================
test('M-D-1 같은 손상 원문의 두 번째 재구성은 기존 백업을 재사용(새 key 없음)', async () => {
  const storage = await corruptQuarantineStorage();
  const first = rebuildOp(storage, 'r1-c2d-b101');
  storage.data[opKey(first.requestId)] = first;
  assert.equal((await apply(storage, first.requestId)).result.status, 'applied');
  const keys = storage.keys('draftQuarantineBackup:');
  assert.equal(keys.length, 1);
  storage.data.draft.importStatusQuarantine = snapshot(CORRUPT_Q); // 같은 손상 원문이 다시 생김
  const second = rebuildOp(storage, 'r1-c2d-b102');
  storage.data[opKey(second.requestId)] = second;
  const result = (await apply(storage, second.requestId)).result;
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.deepEqual(storage.keys('draftQuarantineBackup:'), keys, '새 백업 key 생성');
  const entry = Object.values(storage.data.draft.importStatusQuarantine.entries)[0];
  assert.equal(entry.backupKey, keys[0]);
  assert.equal(entry.backupDigest, second.sourceDigest);
  assert.equal(U(storage).p8.quarantineState(snapshot(storage.data.draft)).state, 'ok');
});
test('M-D-1 백업 상한(5개) 도달 시 새 재구성 거부(requestOnly error) — 컨테이너·백업·pending 보존', async () => {
  const storage = await corruptQuarantineStorage();
  for (let n = 0; n < 5; n++) storage.data[`draftQuarantineBackup:0000000${n}-0000-4000-8000-000000000000`] = { other: n };
  const op = rebuildOp(storage, 'r1-c2d-b103');
  storage.data[opKey(op.requestId)] = op;
  const result = (await apply(storage, op.requestId)).result;
  assert.equal(result.status, 'error', JSON.stringify(result));
  assert.equal(result.requestOnly, true);
  assert.deepEqual(snapshot(storage.data.draft.importStatusQuarantine), CORRUPT_Q);
  assert.equal(storage.keys('draftQuarantineBackup:').length, 5);
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)]);
});
test('M-D-1 상한이어도 같은 원문 백업이 이미 있으면 재사용해 재구성', async () => {
  const storage = await corruptQuarantineStorage();
  for (let n = 0; n < 4; n++) storage.data[`draftQuarantineBackup:0000000${n}-0000-4000-8000-000000000000`] = { other: n };
  const same = 'draftQuarantineBackup:00000009-0000-4000-8000-000000000000';
  storage.data[same] = snapshot(CORRUPT_Q);
  const op = rebuildOp(storage, 'r1-c2d-b104');
  storage.data[opKey(op.requestId)] = op;
  const result = (await apply(storage, op.requestId)).result;
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.equal(storage.keys('draftQuarantineBackup:').length, 5);
  assert.equal(Object.values(storage.data.draft.importStatusQuarantine.entries)[0].backupKey, same);
});

// ==== M-D-3: rejection W2 의 done prune ===============================================================
test('M-D-3 rejection W2: done 이 MAX_DONE 이면 가장 오래된 비보호 기록만 prune, 새 rejection done·유지 실패 원소 id 보존, watermark 는 지운 t 로만 상승', async () => {
  const storage = await s3Storage('r1-c2d-s301');
  const MAX_DONE = storage.ensureWorker().context.DraftCoordinator.MAX_DONE;
  const draft = storage.data.draft;
  const retained = draft.importStatus[MALL].requestId; // 유지 실패 원소(보호)
  const R2 = 'r1-c2d-x001';
  draft.done[retained].t = 5; // 가장 오래된 축이지만 보호
  draft.done[R2] = { t: 0, h: null, s: 'applied' }; // 무효 done → replay-unverifiable rejection(pending 이라 보호)
  const fillers = [];
  for (let n = 0; Object.keys(draft.done).length < MAX_DONE; n++) {
    const id = `r1-c2d-f${String(n).padStart(4, '0')}`;
    draft.done[id] = { t: 100 + n, h: null, s: 'applied' };
    fillers.push(id);
  }
  const watermarkBefore = draft.doneWatermark ?? null;
  assert.equal(Object.keys(draft.done).length, MAX_DONE);
  storage.data[opKey(R2)] = normalImport(R2, { mall: '직접 추가' });
  const result = (await apply(storage, R2)).result;
  assert.equal(result.status, 'rejected', JSON.stringify(result));
  const done = storage.data.draft.done;
  assert.equal(Object.keys(done).length, MAX_DONE, 'MAX_DONE 초과');
  assert.ok(done[result.rejectionId], '새 rejection done 소실');
  assert.ok(done[retained], '유지 실패 원소 done 소실');
  assert.ok(done[R2], 'done[sourceRequestId] 가 수정·삭제됨');
  assert.deepEqual(snapshot(done[R2]), { t: 0, h: null, s: 'applied' });
  assert.equal(done[fillers[0]], undefined, '가장 오래된 비보호 기록이 남음');
  assert.ok(done[fillers[1]]);
  assert.equal(storage.data.draft.doneWatermark, Math.max(watermarkBefore ?? -1, 100));
});

// ==== Codex b21033c 지적: dispatcher 는 migrate 없이 raw snapshot 판독(cond3:73) ======================================
test('H-D-1 raw 판독: 손상 회차에서 draft.seq 가 정수가 아니면(migrate 라면 0 으로 보정) 복구 op 를 판정하지 않고 효과 0·pending·원값 보존', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.openConflicts = ['손상'];
  storage.data.draft.seq = '5'; // 원본 형식 위반 — 정규화하지 않는다
  storage.data.draft.importStatus = { '(unknown)': { state: 'unsupported', code: 'request-format-legacy', itemEffect: 0, requestId: 'r1-x', seq: 1 } };
  const op = recoveryOp('import-discard', 'r1-c2d-raw1', { mall: '(unknown)', statusRequestId: 'r1-x' });
  storage.data[opKey(op.requestId)] = op;
  storage.worker.kill();
  const before = snapshot(storage.data.draft);
  await processAll(storage);
  assert.deepEqual(snapshot(storage.data.draft), before, 'migrate 식 보정으로 원본을 고쳐 씀');
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)]);
  storage.worker.kill();
});

// ==== Codex c03fa6b 지적: 정상 회차에서도 recovery dispatcher 가 일반 cleanup·migrate·이관 쓰기보다 먼저 ====================
test('H-D-1 순서(정상 회차): 복구 op 의 raw W2 가 이 회차의 첫 draft 쓰기이고, 그 쓰기에는 일반 이관(openConflicts 채움 등)이 섞이지 않는다', async () => {
  const { storage, rid } = await rejectionStorage();
  delete storage.data.draft.openConflicts; // 이전 형식 — 정상 회차의 migrate·ensureOpen 이 채워 쓰는 필드
  storage.data['draftConflict:r1-c2d-orphan'] = { junk: 1 }; // 판별 불능 충돌 기록 — 정상 회차의 일반 정리가 검토 격리로 즉시 쓰는 대상
  const op = discardOp('r1-c2d-ord1', rid);
  storage.data[opKey(op.requestId)] = op;
  storage.worker.kill();
  const writesBefore = storage.writes.length;
  await processAll(storage);
  const draftWrites = storage.writes.slice(writesBefore).filter(value => Object.prototype.hasOwnProperty.call(value, 'draft'));
  assert.ok(draftWrites.length >= 1, 'draft 쓰기 없음');
  const firstWrite = storage.writes[writesBefore];
  assert.ok(Object.prototype.hasOwnProperty.call(firstWrite, 'draft'), '이 회차 첫 저장 쓰기가 복구 op W2 가 아님(일반 정리 쓰기가 먼저): ' + Object.keys(firstWrite).join(','));
  const first = draftWrites[0].draft;
  assert.equal(first.importStatus?.['(unknown)'], undefined, '첫 draft 쓰기가 복구 op 의 효과가 아님(일반 정리·이관이 먼저 실행됨)');
  assert.equal(Object.prototype.hasOwnProperty.call(first, 'openConflicts'), false, '복구 op 쓰기에 일반 이관(openConflicts) 이 섞임 — migrate 경로');
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
});
