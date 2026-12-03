// P-8 조건 ② D-β3 — 남은 조정자 writer(사용자 승인 2026-12-03 "D-1~D-9 확정 및 조건 ② 구현 재개", d-restore §3 D-5~D-8).
//  1) import-ack writer(V24 §1-1): 확인 W2 → ackValidity 유효·importActiveBlocker 해제, digest 불일치 invalid, 세대 불일치 stale, 반복 확인 no-op
//  2) 복구 op(cond2 문구 6·V24 §4-3): import-discard·import-recover(D-7 rejection 거부)·import-quarantine-discard(문구 3)·import-quarantine-rebuild(문구 7·보완 A, D-6)
//  3) 격리 이동(cond2 문구 1·2·4·보완 A·B, D-5): UTF-16 순서·상한 20·16KB 경계·미지 key·UUID 충돌 fail-closed·import gate(복구 op 는 통과)
//  4) 각 writer 의 W2 실패 → pending·저장 상태 보존
// E4(import-quarantine-source-discard)는 미승인 — 다루지 않는다. 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('crypto');
const { createStorage, seedDraft, P1_ITEMS } = require('./helpers/editor-page');

const MALL = '11번가';
const R = 'r1-c2r-0001'; // S3 실패 import
const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const snapshot = value => JSON.parse(JSON.stringify(value));
const U = storage => storage.ensureWorker().context.HelperUtils;
const CREATED = '2026-12-03T00:00:00.000Z';
const s3Op = (extra = {}) => ({ type: 'import', source: 'popup', mall: MALL, baseSeq: 0, requestId: R, createdAt: '2026-11-28T00:00:00.000Z', items: [{ name: '합성 상품', quantity: 1, totalPrice: 1000 }], seen: [], complete: false, partial: 'preview', coverage: { complete: false, items: 1, unread: [{ reason: 'x' }] }, ...extra });
const normalImport = (requestId, extra = {}) => ({ type: 'import', source: 'popup', mall: MALL, baseSeq: 0, requestId, createdAt: CREATED, items: [{ name: '합성 상품', quantity: 1, totalPrice: 1000 }], ...extra });
const recoveryOp = (type, requestId, fields) => ({ type, source: 'editor', requestId, createdAt: CREATED, ...fields });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function send(storage, op) {
  storage.data[opKey(op.requestId)] = op;
  const response = await apply(storage, op.requestId);
  return response?.result;
}
// S3 incomplete 실패 원소(11번가)가 있는 저장소
async function s3Storage() {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data[opKey(R)] = s3Op();
  await apply(storage, R);
  const element = storage.data.draft.importStatus?.[MALL];
  assert.ok(element && element.state === 'incomplete', 'S3 원소 없음');
  return storage;
}
// rejection 원소가 있는 저장소(mall: 11번가 또는 '(unknown)')
async function rejectionStorage(mall = MALL) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.done = { ...(storage.data.draft.done || {}), [R]: { t: 0, h: null, s: 'applied' } };
  storage.data[opKey(R)] = normalImport(R, { mall });
  const result = (await apply(storage, R)).result;
  assert.equal(result.status, 'rejected', JSON.stringify(result));
  const key = mall === MALL ? MALL : '(unknown)';
  assert.equal(storage.data.draft.importStatus[key].requestId, result.rejectionId);
  return { storage, rid: result.rejectionId, key };
}
const digestOf = (storage, mall = MALL) => U(storage).p8.ackItemsDigest(snapshot(storage.data.draft), mall).digest;
const ackOp = (storage, requestId, extra = {}) => recoveryOp('import-ack', requestId, {
  mall: MALL, statusRequestId: storage.data.draft.importStatus[MALL].requestId, digestVersion: 'ack-items:v3', itemsDigest: digestOf(storage), ...extra
});
const blocker = storage => snapshot(U(storage).p8.importActiveBlocker(snapshot(storage.data.draft))); // vm realm 배열 → 이 realm
// 저장소의 draft 쓰기를 계속 실패시킨 채로 요청 하나를 보내고, pending·draft 가 그대로인지 확인한다(재시도 소진 → storage error).
async function expectW2FailurePreserves(storage, op) {
  storage.data[opKey(op.requestId)] = op;
  const before = snapshot(storage.data.draft);
  storage.failWhen = value => Object.prototype.hasOwnProperty.call(value, 'draft');
  const result = (await apply(storage, op.requestId))?.result;
  storage.failWhen = null;
  assert.notEqual(result?.status, 'applied', JSON.stringify(result));
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)], 'pending 소실');
  assert.deepEqual(snapshot(storage.data.draft), before, 'W2 실패인데 draft 변경');
  storage.worker.kill();
}
// 이 worker 의 crypto.randomUUID 를 바꾼다(subtle·getRandomValues 는 원래 것).
function stubUuid(storage, next) {
  const ctx = storage.ensureWorker().context;
  ctx.crypto = { subtle: webcrypto.subtle, getRandomValues: array => webcrypto.getRandomValues(array), randomUUID: next };
}
const srvDigest = (storage, value) => { const u = U(storage); const copy = u.a2.realmCopy(value); return u.srv1.digest(copy.value).digest; };

// ==== 1. import-ack ================================================================================
test('ack 성공: 한 W2 로 ack·done[A]{q,a}·seq·이력 기록 → ackValidity 유효, importActiveBlocker 가 그 쇼핑몰을 더 이상 막지 않음', async () => {
  const storage = await s3Storage();
  assert.ok(blocker(storage).includes('import-failure-unconfirmed'));
  const element = snapshot(storage.data.draft.importStatus[MALL]);
  const seqBefore = storage.data.draft.seq;
  const op = ackOp(storage, 'r1-c2r-a001');
  const result = await send(storage, op);
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const draft = storage.data.draft;
  assert.equal(draft.seq, seqBefore + 1);
  const ack = draft.importStatus[MALL].ack;
  assert.deepEqual(Object.keys(ack).sort(), ['at', 'digestVersion', 'itemsDigest', 'requestId', 'seq']);
  assert.equal(ack.requestId, op.requestId);
  assert.equal(ack.seq, draft.seq);
  assert.equal(ack.itemsDigest, op.itemsDigest);
  assert.equal(draft.importStatus[MALL].requestId, element.requestId, '실패 세대가 바뀜');
  const done = draft.done[op.requestId];
  assert.equal(done.s, 'applied');
  assert.equal(done.q, ack.seq);
  assert.deepEqual(snapshot(done.a), { m: MALL, r: element.requestId, d: op.itemsDigest, v: 'ack-items:v3' });
  const warning = draft.importWarnings.at(-1);
  assert.equal(warning.event, 'ack');
  assert.equal(warning.requestId, element.requestId);
  assert.equal(warning.ackRequestId, op.requestId);
  assert.deepEqual(snapshot(U(storage).p8.ackValidity(snapshot(draft), MALL)), { valid: true, reason: 'none' });
  assert.deepEqual(blocker(storage), []);
  assert.deepEqual(storage.keys('draftOp:'), []);
});
test('ack digest 불일치 → invalid ack-digest-mismatch, 원소·seq 불변', async () => {
  const storage = await s3Storage();
  const before = snapshot(storage.data.draft.importStatus);
  const seq = storage.data.draft.seq;
  const result = await send(storage, ackOp(storage, 'r1-c2r-a002', { itemsDigest: 's256:' + 'A'.repeat(43) }));
  assert.equal(result.status, 'invalid');
  assert.equal(result.code, 'ack-digest-mismatch');
  assert.deepEqual(snapshot(storage.data.draft.importStatus), before);
  assert.equal(storage.data.draft.seq, seq);
  assert.ok(blocker(storage).includes('import-failure-unconfirmed'));
  assert.deepEqual(storage.keys('draftOp:'), []);
});
test('ack digestVersion 이 ack-items:v3 가 아니면 invalid ack-digest-mismatch', async () => {
  const storage = await s3Storage();
  const result = await send(storage, ackOp(storage, 'r1-c2r-a003', { digestVersion: 'ack-items:v2' }));
  assert.equal(result.status, 'invalid');
  assert.equal(result.code, 'ack-digest-mismatch');
  assert.equal(storage.data.draft.importStatus[MALL].ack, undefined);
});
test('ack 세대 불일치(statusRequestId)·원소 없음·허용 밖 쇼핑몰 → stale stale-version, 효과 0', async () => {
  const storage = await s3Storage();
  const before = snapshot(storage.data.draft.importStatus);
  const stale = await send(storage, ackOp(storage, 'r1-c2r-a004', { statusRequestId: 'r1-other-0001' }));
  assert.equal(stale.status, 'stale');
  assert.equal(stale.code, 'stale-version');
  const noElement = await send(storage, ackOp(storage, 'r1-c2r-a005', { mall: 'G마켓' }));
  assert.equal(noElement.status, 'stale');
  const unknown = await send(storage, ackOp(storage, 'r1-c2r-a006', { mall: '(unknown)' }));
  assert.equal(unknown.status, 'stale');
  assert.deepEqual(snapshot(storage.data.draft.importStatus), before);
  assert.equal(storage.data.draft.done['r1-c2r-a004'].s, 'stale');
});
test('반복 확인: 같은 세대·같은 digest 의 유효 ack 가 있으면 done 만 기록(새 seq 없음), 원래 ack 유지', async () => {
  const storage = await s3Storage();
  const first = ackOp(storage, 'r1-c2r-a007');
  assert.equal((await send(storage, first)).status, 'applied');
  const ackBefore = snapshot(storage.data.draft.importStatus[MALL].ack);
  const seq = storage.data.draft.seq;
  const warnings = storage.data.draft.importWarnings.length;
  const again = ackOp(storage, 'r1-c2r-a008');
  const result = await send(storage, again);
  assert.equal(result.status, 'applied');
  assert.deepEqual(snapshot(storage.data.draft.importStatus[MALL].ack), ackBefore, '원래 ack 가 바뀜');
  assert.equal(storage.data.draft.seq, seq, '반복 확인이 seq 를 올림');
  assert.equal(storage.data.draft.importWarnings.length, warnings);
  assert.equal(storage.data.draft.done[again.requestId].s, 'applied');
  assert.equal(storage.data.draft.done[again.requestId].a, undefined);
  assert.equal(U(storage).p8.ackValidity(snapshot(storage.data.draft), MALL).valid, true);
  // 같은 요청 재전송은 일반 duplicate
  assert.equal((await send(storage, first)).status, 'duplicate');
});
test('ack 뒤 내용이 바뀌면(K5) 다시 확인할 수 있다 — 새 ack 로 교체', async () => {
  const storage = await s3Storage();
  assert.equal((await send(storage, ackOp(storage, 'r1-c2r-a009'))).status, 'applied');
  storage.data.draft.items.find(item => item.source === MALL).quantity = 9;
  assert.equal(U(storage).p8.ackValidity(snapshot(storage.data.draft), MALL).reason, 'ack-stale');
  const second = ackOp(storage, 'r1-c2r-a010');
  assert.equal((await send(storage, second)).status, 'applied');
  assert.equal(storage.data.draft.importStatus[MALL].ack.requestId, second.requestId);
  assert.equal(U(storage).p8.ackValidity(snapshot(storage.data.draft), MALL).valid, true);
});
test('ack W2 실패 → pending·draft 보존', async () => {
  const storage = await s3Storage();
  await expectW2FailurePreserves(storage, ackOp(storage, 'r1-c2r-a011'));
});

// ==== 2. import-discard ============================================================================
const discardOp = (requestId, statusRequestId, extra = {}) => recoveryOp('import-discard', requestId, { mall: '(unknown)', statusRequestId, ...extra });
test('import-discard 성공: (unknown) rejection 원소 삭제·discarded 이력·done x, 원문 격리 기록은 보존, 차단 해제', async () => {
  const { storage, rid } = await rejectionStorage('직접 추가');
  assert.ok(blocker(storage).includes('import-status-unknown-mall'));
  const rejected = storage.keys('draftOpRejected:');
  assert.ok(rejected.length >= 1);
  const op = discardOp('r1-c2r-d001', rid);
  const result = await send(storage, op);
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.equal(Object.prototype.hasOwnProperty.call(storage.data.draft.importStatus, '(unknown)'), false);
  const warning = storage.data.draft.importWarnings.at(-1);
  assert.equal(warning.event, 'discarded');
  assert.equal(warning.mall, '(unknown)');
  assert.equal(warning.requestId, rid);
  assert.equal(warning.discardRequestId, op.requestId);
  assert.deepEqual(snapshot(storage.data.draft.done[op.requestId].x), { m: '(unknown)', r: rid });
  assert.deepEqual(storage.keys('draftOpRejected:'), rejected, '원문 격리 기록 삭제');
  assert.deepEqual(blocker(storage), []);
  assert.deepEqual(storage.keys('draftOp:'), []);
});
test('import-discard 세대 불일치 → stale, 허용 쇼핑몰 대상 → invalid import-discard-mall, 효과 0', async () => {
  const { storage, rid } = await rejectionStorage('직접 추가');
  const before = snapshot(storage.data.draft.importStatus);
  const stale = await send(storage, discardOp('r1-c2r-d002', 'r1-other-0001'));
  assert.equal(stale.status, 'stale');
  assert.equal(stale.code, 'stale-version');
  const mall = await send(storage, discardOp('r1-c2r-d003', rid, { mall: MALL }));
  assert.equal(mall.status, 'invalid');
  assert.equal(mall.code, 'import-discard-mall');
  assert.deepEqual(snapshot(storage.data.draft.importStatus), before);
});
test('import-discard: 실패 done(K3) 불일치 또는 원문·요약 없음 → stale, 효과 0', async () => {
  const { storage, rid } = await rejectionStorage('직접 추가');
  storage.data.draft.done[rid].q = 999;
  const before = snapshot(storage.data.draft.importStatus);
  assert.equal((await send(storage, discardOp('r1-c2r-d004', rid))).status, 'stale');
  assert.deepEqual(snapshot(storage.data.draft.importStatus), before);
  const second = await rejectionStorage('직접 추가');
  for (const key of second.storage.keys('draftOpRejected:')) delete second.storage.data[key];
  assert.equal((await send(second.storage, discardOp('r1-c2r-d005', second.rid))).status, 'stale');
  assert.ok(second.storage.data.draft.importStatus['(unknown)']);
});
test('import-discard W2 실패 → pending·draft 보존', async () => {
  const { storage, rid } = await rejectionStorage('직접 추가');
  await expectW2FailurePreserves(storage, discardOp('r1-c2r-d006', rid));
});

// ==== 3. import-recover ============================================================================
const recoverOp = (requestId, statusRequestId, extra = {}) => recoveryOp('import-recover', requestId, { mall: MALL, statusRequestId, ...extra });
test('import-recover 성공: 새 세대(recoveredFrom·seq·done f/q), ack 없음 → 차단 유지, 이어서 ack 하면 해제', async () => {
  const storage = await s3Storage();
  const old = snapshot(storage.data.draft.importStatus[MALL]);
  storage.data.draft.done[old.requestId].q = 777; // K3 손상 모의(U-3)
  const seq = storage.data.draft.seq;
  const op = recoverOp('r1-c2r-v001', old.requestId);
  const result = await send(storage, op);
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const element = storage.data.draft.importStatus[MALL];
  assert.equal(element.requestId, op.requestId);
  assert.equal(element.recoveredFrom, old.requestId);
  assert.equal(element.state, 'incomplete');
  assert.equal(element.seq, seq + 1);
  assert.equal(storage.data.draft.seq, seq + 1);
  assert.equal(element.itemEffect, 0);
  assert.equal(element.ack, undefined);
  assert.equal(element.reason, old.reason);
  assert.deepEqual(snapshot(element.coverage), old.coverage);
  assert.equal(U(storage).p8.elementCheck(MALL, snapshot(element)).ok, true);
  const done = storage.data.draft.done[op.requestId];
  assert.equal(done.q, element.seq);
  assert.deepEqual(snapshot(done.f), { m: MALL, k: 'incomplete' });
  assert.equal(storage.data.draft.importWarnings.at(-1).event, 'recovered');
  assert.ok(blocker(storage).includes('import-failure-unconfirmed'), '재기록만으로 차단이 풀림');
  assert.equal((await send(storage, ackOp(storage, 'r1-c2r-v002'))).status, 'applied');
  assert.deepEqual(blocker(storage), []);
});
test('import-recover: rejection 원소는 D-7 로 거부(invalid import-recover-rejection), 세대 불일치 stale, 허용 밖 쇼핑몰 invalid', async () => {
  const { storage, rid } = await rejectionStorage(MALL);
  const before = snapshot(storage.data.draft.importStatus);
  const d7 = await send(storage, recoverOp('r1-c2r-v003', rid));
  assert.equal(d7.status, 'invalid');
  assert.equal(d7.code, 'import-recover-rejection');
  const stale = await send(storage, recoverOp('r1-c2r-v004', 'r1-other-0001'));
  assert.equal(stale.status, 'stale');
  assert.equal(stale.code, 'stale-version');
  const unknown = await send(storage, recoverOp('r1-c2r-v005', rid, { mall: '(unknown)' }));
  assert.equal(unknown.status, 'invalid');
  assert.equal(unknown.code, 'import-recover-mall');
  assert.deepEqual(snapshot(storage.data.draft.importStatus), before);
});
test('import-recover W2 실패 → pending·draft 보존', async () => {
  const storage = await s3Storage();
  await expectW2FailurePreserves(storage, recoverOp('r1-c2r-v006', storage.data.draft.importStatus[MALL].requestId));
});

// ==== 4. 격리 이동(mover) ==========================================================================
async function storageWithStatus(importStatus, extraDraft = {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data[opKey('r1-c2r-seed')] = normalImport('r1-c2r-seed', { items: [] }); // draft 를 한 번 써서 revs 등 생성
  await apply(storage, 'r1-c2r-seed');
  storage.data.draft.importStatus = importStatus;
  Object.assign(storage.data.draft, extraDraft);
  return storage;
}
const entriesOf = storage => Object.values(storage.data.draft.importStatusQuarantine?.entries || {}).sort((a, b) => a.seq - b.seq);
test('이동: 미지 key·형식 위반 원소를 UTF-16 key 순으로 entry 로 옮기고 source 를 같은 set 에서 삭제(보완 A 형식·domain digest)', async () => {
  const storage = await storageWithStatus({ zeta: { state: 'incomplete', requestId: 'r1-x', seq: 3 }, Alpha: 1, [MALL]: { state: 'bogus', requestId: 'r1-y', seq: 2, itemEffect: 0 } });
  await processAll(storage);
  const q = storage.data.draft.importStatusQuarantine;
  assert.equal(q.schemaVersion, 1);
  const entries = entriesOf(storage);
  assert.deepEqual(entries.map(e => e.sourceKey), ['11번가', 'Alpha', 'zeta'].sort());
  assert.deepEqual(entries.map(e => e.seq), [1, 2, 3]);
  assert.equal(q.nextSeq, 4);
  assert.deepEqual(snapshot(storage.data.draft.importStatus), {});
  const byKey = Object.fromEntries(entries.map(e => [e.sourceKey, e]));
  assert.equal(byKey.zeta.kind, 'unknown-key');
  assert.equal(byKey.zeta.reason, 'not-allowed-mall');
  assert.deepEqual(snapshot(byKey.zeta.origin), { requestId: 'r1-x', seq: 3, state: 'incomplete' });
  assert.equal(byKey[MALL].kind, 'invalid-element');
  assert.equal(byKey[MALL].reason, 'bad-state');
  assert.deepEqual(snapshot(byKey[MALL].origin), { requestId: 'r1-y', seq: 2 }, 'origin 에 허용 밖 state 가 들어감');
  assert.deepEqual(snapshot(byKey.Alpha.origin), {});
  for (const entry of entries) {
    assert.match(entry.entryId, UUID);
    assert.equal(entry.digestVersion, 'storage-record:v1+sha256');
    assert.equal(entry.recordDigest, srvDigest(storage, { domain: 'quarantine-entry:v1', sourceKey: entry.sourceKey, kind: entry.kind, reason: entry.reason, origin: entry.origin, value: entry.value }));
  }
  assert.equal(U(storage).p8.quarantineState(snapshot(storage.data.draft)).state, 'ok');
  assert.ok(blocker(storage).includes('quarantine-entries'));
});
test('이동 상한 20: 22개 중 UTF-16 순 앞 20개만 이동, 나머지 2개는 원위치 + import gate(복구 op 는 계속 처리)', async () => {
  const status = {};
  for (let n = 21; n >= 0; n--) status[`k${String(n).padStart(2, '0')}`] = { n };
  const storage = await storageWithStatus(status);
  await processAll(storage);
  assert.equal(entriesOf(storage).length, 20);
  assert.deepEqual(entriesOf(storage).map(e => e.sourceKey), Array.from({ length: 20 }, (_, n) => `k${String(n).padStart(2, '0')}`));
  assert.deepEqual(Object.keys(storage.data.draft.importStatus).sort(), ['k20', 'k21']);
  // gate: 새 import 는 적용하지 않고 pending 보존(requestOnly error)
  const imp = normalImport('r1-c2r-g001');
  storage.data[opKey(imp.requestId)] = imp;
  const entry = entriesOf(storage)[0];
  const discard = recoveryOp('import-quarantine-discard', 'r1-c2r-g002', { entryId: entry.entryId, recordDigest: entry.recordDigest });
  storage.data[opKey(discard.requestId)] = discard;
  const itemsBefore = snapshot(storage.data.draft.items);
  const result = (await apply(storage, imp.requestId)).result;
  assert.equal(result.status, 'error');
  assert.equal(result.requestOnly, true);
  assert.deepEqual(storage.keys(opKey(imp.requestId)), [opKey(imp.requestId)], 'gate 가 pending 을 지움');
  assert.deepEqual(snapshot(storage.data.draft.items), itemsBefore);
  assert.equal(storage.data.draft.done[imp.requestId], undefined);
  // 같은 회차의 격리 폐기는 처리되고, 빈 slot 으로 다음 원소(k20)가 이동된다
  assert.equal(storage.data.draft.done[discard.requestId]?.s, 'applied');
  assert.deepEqual(Object.keys(storage.data.draft.importStatus), ['k21']);
  assert.equal(entriesOf(storage).length, 20);
});
test('이동 16KB 경계: storage-record:v1 16,384 bytes 는 이동, 16,385 bytes 는 원위치(gate 유지)', async () => {
  const storage = await storageWithStatus({});
  const u = U(storage);
  const at = 'a'.repeat(16377);
  const over = 'a'.repeat(16378);
  assert.equal(u.srv1.encode(at).byteLength, 16384);
  assert.equal(u.srv1.encode(over).byteLength, 16385);
  storage.data.draft.importStatus = { 'size-at': at, 'size-over': over };
  await processAll(storage);
  assert.deepEqual(entriesOf(storage).map(e => e.sourceKey), ['size-at']);
  assert.equal(entriesOf(storage)[0].value, at);
  assert.deepEqual(Object.keys(storage.data.draft.importStatus), ['size-over']);
  const imp = normalImport('r1-c2r-g003');
  assert.equal((await send(storage, imp)).status, 'error');
  assert.deepEqual(storage.keys(opKey(imp.requestId)), [opKey(imp.requestId)]);
});
test('이동 UUID 충돌: 발급 UUID 가 이미 entries 에 있으면(또는 같은 회차 중복) 쓰지 않고 fail-closed', async () => {
  const storage = await storageWithStatus({ first: 1 });
  const fixed = '11111111-1111-4111-8111-111111111111';
  stubUuid(storage, () => fixed);
  await processAll(storage);
  assert.equal(entriesOf(storage)[0].entryId, fixed);
  storage.data.draft.importStatus = { second: 2 };
  const before = snapshot(storage.data.draft);
  await processAll(storage);
  assert.deepEqual(snapshot(storage.data.draft), before, 'UUID 충돌인데 씀');
  // 같은 회차에 두 번 같은 UUID
  const other = await storageWithStatus({ a: 1, b: 2 });
  stubUuid(other, () => '22222222-2222-4222-8222-222222222222');
  const otherBefore = snapshot(other.data.draft);
  await processAll(other);
  assert.deepEqual(snapshot(other.data.draft), otherBefore);
  // 형식이 UUID v4 가 아니면 fail-closed
  const bad = await storageWithStatus({ a: 1 });
  stubUuid(bad, () => 'NOT-A-UUID');
  const badBefore = snapshot(bad.data.draft);
  await processAll(bad);
  assert.deepEqual(snapshot(bad.data.draft), badBefore);
});
test('이동: 격리 컨테이너 손상이면 이동하지 않고 import gate', async () => {
  const storage = await storageWithStatus({ zeta: 1 }, { importStatusQuarantine: 'broken' });
  await processAll(storage);
  assert.deepEqual(snapshot(storage.data.draft.importStatus), { zeta: 1 });
  assert.equal(storage.data.draft.importStatusQuarantine, 'broken');
  const imp = normalImport('r1-c2r-g004');
  assert.equal((await send(storage, imp)).status, 'error');
  assert.deepEqual(storage.keys(opKey(imp.requestId)), [opKey(imp.requestId)]);
});
test('이동 W2 실패 → source·컨테이너 보존, import gate 유지', async () => {
  const storage = await storageWithStatus({ zeta: 1 });
  const before = snapshot(storage.data.draft);
  storage.failWhen = value => Object.prototype.hasOwnProperty.call(value, 'draft');
  await processAll(storage);
  storage.failWhen = null;
  assert.deepEqual(snapshot(storage.data.draft), before);
  storage.worker.kill();
});
test('gate 없음: 무효 원소가 모두 이동되면 import 는 정상 적용', async () => {
  const storage = await storageWithStatus({ zeta: 1 });
  await processAll(storage);
  const result = await send(storage, normalImport('r1-c2r-g005'));
  assert.equal(result.status, 'applied', JSON.stringify(result));
});

// ==== 5. import-quarantine-discard =================================================================
test('격리 폐기 성공: 정확 token 이면 entry 삭제(nextSeq 유지)·이력·done, Excel 격리 차단 해제', async () => {
  const storage = await storageWithStatus({ zeta: 1 });
  await processAll(storage);
  const entry = entriesOf(storage)[0];
  const nextSeq = storage.data.draft.importStatusQuarantine.nextSeq;
  const op = recoveryOp('import-quarantine-discard', 'r1-c2r-q001', { entryId: entry.entryId, recordDigest: entry.recordDigest });
  const result = await send(storage, op);
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.deepEqual(snapshot(storage.data.draft.importStatusQuarantine), { schemaVersion: 1, nextSeq, entries: {} });
  assert.equal(storage.data.draft.importWarnings.at(-1).event, 'quarantine-discarded');
  assert.equal(storage.data.draft.done[op.requestId].s, 'applied');
  assert.deepEqual(blocker(storage), []);
  assert.deepEqual(storage.keys('draftOp:'), []);
});
test('격리 폐기 token 불일치(digest·entryId) → stale, 효과 0', async () => {
  const storage = await storageWithStatus({ zeta: 1 });
  await processAll(storage);
  const entry = entriesOf(storage)[0];
  const before = snapshot(storage.data.draft.importStatusQuarantine);
  const wrongDigest = await send(storage, recoveryOp('import-quarantine-discard', 'r1-c2r-q002', { entryId: entry.entryId, recordDigest: 's256:' + 'B'.repeat(43) }));
  assert.equal(wrongDigest.status, 'stale');
  assert.equal(wrongDigest.code, 'stale-version');
  const wrongId = await send(storage, recoveryOp('import-quarantine-discard', 'r1-c2r-q003', { entryId: '33333333-3333-4333-8333-333333333333', recordDigest: entry.recordDigest }));
  assert.equal(wrongId.status, 'stale');
  assert.deepEqual(snapshot(storage.data.draft.importStatusQuarantine), before);
});
test('격리 폐기: 컨테이너 손상(entry digest 계산 불일치 포함) → requestOnly error, 쓰기 없음·pending 보존', async () => {
  const storage = await storageWithStatus({ zeta: 1 });
  await processAll(storage);
  const entry = entriesOf(storage)[0];
  storage.data.draft.importStatusQuarantine.entries[entry.entryId].value = 2; // recordDigest 불일치 → 손상
  const before = snapshot(storage.data.draft);
  const op = recoveryOp('import-quarantine-discard', 'r1-c2r-q004', { entryId: entry.entryId, recordDigest: entry.recordDigest });
  const result = await send(storage, op);
  assert.equal(result.status, 'error');
  assert.equal(result.requestOnly, true);
  assert.deepEqual(snapshot(storage.data.draft), before);
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)]);
});
test('격리 폐기 W2 실패 → pending·draft 보존', async () => {
  const storage = await storageWithStatus({ zeta: 1 });
  await processAll(storage);
  const entry = entriesOf(storage)[0];
  await expectW2FailurePreserves(storage, recoveryOp('import-quarantine-discard', 'r1-c2r-q005', { entryId: entry.entryId, recordDigest: entry.recordDigest }));
});

// ==== 6. import-quarantine-rebuild =================================================================
const CORRUPT = { schemaVersion: 2, junk: ['합성', 1] };
const rebuildOp = (storage, requestId, extra = {}) => recoveryOp('import-quarantine-rebuild', requestId, { sourceDigest: srvDigest(storage, storage.data.draft.importStatusQuarantine), ...extra });
test('재구성 성공: 손상 원문을 draftQuarantineBackup:<UUID> 에 보존·재확인 뒤 재구성 원소 1개 컨테이너로 교체, 차단은 유지', async () => {
  const storage = await storageWithStatus({}, { importStatusQuarantine: CORRUPT });
  const op = rebuildOp(storage, 'r1-c2r-b001');
  const result = await send(storage, op);
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const q = storage.data.draft.importStatusQuarantine;
  assert.equal(q.schemaVersion, 1);
  assert.equal(q.nextSeq, 2);
  const entries = Object.values(q.entries);
  assert.equal(entries.length, 1);
  const entry = entries[0];
  assert.match(entry.entryId, UUID);
  assert.equal(entry.kind, 'container-rebuild');
  assert.equal(entry.reason, 'corrupt-container');
  assert.equal(entry.seq, 1);
  assert.equal(entry.sourceDigest, op.sourceDigest);
  assert.equal(entry.backupDigest, op.sourceDigest);
  assert.match(entry.backupKey, /^draftQuarantineBackup:[0-9a-f-]{36}$/);
  assert.deepEqual(snapshot(storage.data[entry.backupKey]), CORRUPT, '백업 원문 불일치');
  assert.equal(entry.recordDigest, srvDigest(storage, { domain: 'quarantine-rebuild:v1', kind: entry.kind, reason: entry.reason, sourceDigest: entry.sourceDigest, backupKey: entry.backupKey, backupDigest: entry.backupDigest }));
  assert.equal(U(storage).p8.quarantineState(snapshot(storage.data.draft)).state, 'ok');
  assert.ok(blocker(storage).includes('quarantine-entries'), '재구성만으로 차단이 풀림');
  // 재구성 원소 폐기 뒤에도 백업은 지우지 않는다(D-6)
  const discard = recoveryOp('import-quarantine-discard', 'r1-c2r-b002', { entryId: entry.entryId, recordDigest: entry.recordDigest });
  assert.equal((await send(storage, discard)).status, 'applied');
  assert.deepEqual(snapshot(storage.data[entry.backupKey]), CORRUPT);
  assert.deepEqual(blocker(storage), []);
});
test('재구성: sourceDigest 불일치 → stale, 컨테이너가 손상이 아니면 stale(효과 0)', async () => {
  const storage = await storageWithStatus({}, { importStatusQuarantine: CORRUPT });
  const result = await send(storage, rebuildOp(storage, 'r1-c2r-b003', { sourceDigest: 's256:' + 'C'.repeat(43) }));
  assert.equal(result.status, 'stale');
  assert.equal(result.code, 'stale-version');
  assert.deepEqual(snapshot(storage.data.draft.importStatusQuarantine), CORRUPT);
  assert.deepEqual(storage.keys('draftQuarantineBackup:'), []);
  const healthy = await storageWithStatus({ zeta: 1 });
  await processAll(healthy);
  const before = snapshot(healthy.data.draft.importStatusQuarantine);
  assert.equal((await send(healthy, rebuildOp(healthy, 'r1-c2r-b004'))).status, 'stale');
  assert.deepEqual(snapshot(healthy.data.draft.importStatusQuarantine), before);
});
test('재구성 CAS 실패: 백업 뒤 교체 직전 원문이 바뀌면 교체하지 않음(requestOnly error), 백업은 보존', async () => {
  const storage = await storageWithStatus({}, { importStatusQuarantine: CORRUPT });
  const op = rebuildOp(storage, 'r1-c2r-b005');
  storage.afterSet = value => { if (Object.keys(value).some(key => key.startsWith('draftQuarantineBackup:'))) storage.data.draft.importStatusQuarantine = 'changed'; };
  const result = await send(storage, op);
  storage.afterSet = null;
  assert.equal(result.status, 'error');
  assert.equal(result.requestOnly, true);
  assert.equal(storage.data.draft.importStatusQuarantine, 'changed');
  assert.equal(storage.data.draft.done[op.requestId], undefined);
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)]);
  assert.equal(storage.keys('draftQuarantineBackup:').length, 1, '백업이 지워짐');
});
test('재구성 백업 재읽기 불일치 → 교체하지 않음(requestOnly error)', async () => {
  const storage = await storageWithStatus({}, { importStatusQuarantine: CORRUPT });
  storage.afterSet = value => { for (const key of Object.keys(value)) if (key.startsWith('draftQuarantineBackup:')) storage.data[key] = 'tampered'; };
  const op = rebuildOp(storage, 'r1-c2r-b006');
  const result = await send(storage, op);
  storage.afterSet = null;
  assert.equal(result.status, 'error');
  assert.equal(result.requestOnly, true);
  assert.deepEqual(snapshot(storage.data.draft.importStatusQuarantine), CORRUPT);
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)]);
});
test('재구성 백업 쓰기 실패(quota) → 교체하지 않음(requestOnly error), pending 보존', async () => {
  const storage = await storageWithStatus({}, { importStatusQuarantine: CORRUPT });
  const op = rebuildOp(storage, 'r1-c2r-b007');
  storage.data[opKey(op.requestId)] = op;
  storage.failures = 1; // 다음 set(백업) 하나가 QUOTA 오류
  const result = (await apply(storage, op.requestId)).result;
  assert.equal(result.status, 'error');
  assert.equal(result.requestOnly, true);
  assert.deepEqual(snapshot(storage.data.draft.importStatusQuarantine), CORRUPT);
  assert.deepEqual(storage.keys('draftQuarantineBackup:'), []);
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)]);
});
test('재구성 draft W2 실패 → 컨테이너·pending 보존(requestOnly error)', async () => {
  const storage = await storageWithStatus({}, { importStatusQuarantine: CORRUPT });
  const op = rebuildOp(storage, 'r1-c2r-b008');
  storage.data[opKey(op.requestId)] = op;
  storage.failWhen = value => Object.prototype.hasOwnProperty.call(value, 'draft');
  const result = (await apply(storage, op.requestId)).result;
  storage.failWhen = null;
  assert.equal(result.status, 'error');
  assert.deepEqual(snapshot(storage.data.draft.importStatusQuarantine), CORRUPT);
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)]);
  storage.worker.kill();
});
test('재구성 뒤 빈 slot 으로 남은 무효 원소가 이동되고 import gate 가 열린다', async () => {
  const storage = await storageWithStatus({ zeta: 1 }, { importStatusQuarantine: CORRUPT });
  await processAll(storage);
  assert.deepEqual(snapshot(storage.data.draft.importStatus), { zeta: 1 }, '손상 컨테이너인데 이동');
  assert.equal((await send(storage, rebuildOp(storage, 'r1-c2r-b009'))).status, 'applied');
  assert.deepEqual(snapshot(storage.data.draft.importStatus), {});
  assert.equal(entriesOf(storage).length, 2);
});

// ==== gate 범위(cond2 문구 6 — 오케스트레이터 정정): recovery-only op 4종 외 patch·import-ack 도 보류 =====================
test('gate(문구 6): 이동 못 한 무효 원소가 있으면 patch·import-ack 도 적용하지 않고 pending 보존, recovery op 는 처리', async () => {
  const status = {};
  for (let n = 21; n >= 0; n--) status[`k${String(n).padStart(2, '0')}`] = { n };
  const storage = await storageWithStatus(status);
  await processAll(storage);
  assert.deepEqual(Object.keys(storage.data.draft.importStatus).sort(), ['k20', 'k21'], '전제: gate 상태');
  const patch = { type: 'patch', source: 'editor', requestId: 'r1-c2r-gp01', createdAt: '2026-11-29T00:00:00.000Z', baseSeq: 0, changes: [] };
  const ack = { type: 'import-ack', source: 'editor', requestId: 'r1-c2r-gp02', createdAt: '2026-11-29T00:00:00.000Z', mall: '11번가', statusRequestId: 'x', digestVersion: 'ack-items:v3', itemsDigest: 's256:' + 'A'.repeat(43) };
  storage.data[opKey(patch.requestId)] = patch;
  storage.data[opKey(ack.requestId)] = ack;
  const draftBefore = snapshot(storage.data.draft);
  for (const op of [patch, ack]) {
    const result = (await apply(storage, op.requestId)).result;
    assert.equal(result.status, 'error', op.type);
    assert.equal(result.requestOnly, true, op.type);
    assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)], `${op.type} pending 삭제`);
    assert.equal(storage.data.draft.done[op.requestId], undefined, `${op.type} 완료 기록`);
  }
  assert.deepEqual(snapshot(storage.data.draft.items), draftBefore.items);
});
