// P-8 조건 ② D-β 쓰기 경로(사용자 승인 2026-12-03 "D-1~D-9 확정 및 조건 ② 구현 재개" §3).
// β1: S3 incomplete 원소 seq·itemEffect, done.q·f 결속(V24:60, D-1), strict done 허용 필드 확장, realmCopy __proto__ key 보존, prune 보호(retainedFailureOps).
// β2: import rejection writer(cond3:54·56, m4 §6-1): replay-unverifiable·expired·unreadable(SRV1 가능)·id-reused(import variant) —
//  importStatus[mall] 7필드 + done[rejectionId]{t,s,q,f,rv,rd} + E3 audit 를 한 W2, readback 확인 뒤 7필드 rejected 응답·pending 정리.
//  W2·codec·digest 실패 → pending·기존 기록 보존, status error, rejectionId 비노출. 같은 요청 재도착 → 같은 rejected, 새 쓰기 없음. done[sourceRequestId] 불변.
// 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, seedDraft, P1_ITEMS } = require('./helpers/editor-page');

const R = 'r1-p8w-0001';
const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const snapshot = value => JSON.parse(JSON.stringify(value));
const U = storage => storage.ensureWorker().context.HelperUtils;
const importOp = (extra = {}) => ({ type: 'import', source: 'popup', mall: '11번가', baseSeq: 0, requestId: R, createdAt: '2026-11-28T00:00:00.000Z', items: [{ name: '합성 상품', quantity: 1, totalPrice: 1000 }], ...extra });

async function storageWith({ op = importOp(), done, extraDraft = {} } = {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  if (done !== undefined) storage.data.draft.done = { ...(storage.data.draft.done || {}), [R]: done };
  Object.assign(storage.data.draft, extraDraft);
  storage.data[opKey(R)] = op;
  storage.worker.kill();
  return storage;
}
const REJECTION_FIELDS = ['code', 'itemEffect', 'reason', 'rejectionId', 'requestId', 'sourceRequestId', 'status'];
function expectRejection(storage, response, code, mall = '11번가') {
  const result = response.result;
  assert.equal(result.status, 'rejected', JSON.stringify(result));
  for (const field of REJECTION_FIELDS) assert.ok(field in result, `응답 필드 ${field} 없음`);
  assert.equal(result.code, code);
  assert.equal(result.requestId, R);
  assert.equal(result.sourceRequestId, R);
  assert.equal(result.itemEffect, 0);
  assert.ok(typeof result.reason === 'string' && result.reason);
  const rid = result.rejectionId;
  assert.match(rid, /^import-reject:v1:[A-Za-z0-9_-]{43}$/);
  const element = storage.data.draft.importStatus[mall];
  assert.equal(U(storage).p8.elementCheck(mall, snapshot(element)).ok, true, JSON.stringify(U(storage).p8.elementCheck(mall, snapshot(element))));
  assert.equal(element.requestId, rid);
  assert.equal(element.code, code);
  assert.equal(element.seq, storage.data.draft.seq);
  const done = storage.data.draft.done[rid];
  assert.deepEqual(Object.keys(done).sort(), ['f', 'q', 'rd', 'rv', 's', 't']);
  assert.equal(done.s, 'applied');
  assert.equal(done.q, element.seq);
  assert.deepEqual(snapshot(done.f), { m: mall, k: 'unsupported' });
  assert.equal(done.rv, 'import-reject:v1');
  assert.equal(done.rd, element.sourceRequestDigest);
  const audits = Object.values(storage.data.draft.auditWarnings || {}).filter(a => a.event === 'import-request-rejected');
  assert.equal(audits.length, 1);
  assert.equal(audits[0].subjectId, rid);
  assert.equal(audits[0].subjectDigest, element.sourceRequestDigest);
  return rid;
}

// ==== β1 ===========================================================================================
test('β1 S3: incomplete 원소에 seq(=draft.seq)·itemEffect 0, done.q·f 결속, 형식 검증 통과, 같은 요청 재전송은 duplicate', async () => {
  const op = importOp({ seen: [], complete: false, partial: 'preview', coverage: { complete: false, items: 1, unread: [{ reason: 'x' }] } }); // importFormOf → s3 'incomplete'
  const storage = await storageWith({ op });
  await apply(storage, R);
  const element = storage.data.draft.importStatus['11번가'];
  if (!element) return assert.fail('S3 원소 없음 — fixture 가 S3 로 분류되지 않음: ' + JSON.stringify(storage.data.draft.done[R]));
  assert.equal(element.state, 'incomplete');
  assert.equal(element.seq, storage.data.draft.seq);
  assert.equal(element.itemEffect, 0);
  assert.equal(U(storage).p8.elementCheck('11번가', snapshot(element)).ok, true);
  const done = storage.data.draft.done[R];
  assert.equal(done.q, element.seq);
  assert.deepEqual(snapshot(done.f), { m: '11번가', k: 'incomplete' });
  assert.ok(U(storage).strictDoneStatus(snapshot(done), done.h), 'q·f 가 있는 done 이 strict 아님');
  storage.data[opKey(R)] = op;
  storage.worker.kill();
  assert.equal((await apply(storage, R)).result.status, 'duplicate');
});
test('β1 realmCopy: own key "__proto__" 를 prototype 으로 바꾸지 않고 own key 로 보존(exact-key 검사 우회 방지)', async () => {
  const storage = await storageWith();
  const u = U(storage);
  const value = JSON.parse('{"a":1,"__proto__":{"x":1}}');
  const copy = u.a2.realmCopy(value);
  assert.equal(copy.ok, true);
  assert.ok(Object.prototype.hasOwnProperty.call(copy.value, '__proto__'), '__proto__ own key 소실');
  assert.equal(Object.getPrototypeOf(copy.value) === null || Object.getPrototypeOf(Object.getPrototypeOf(copy.value)) === null, true);
  assert.deepEqual(Object.keys(copy.value).sort(), ['__proto__', 'a']);
});
test('β1 prune 보호: retainedFailureOps 의 실패 요청 ID 는 완료 기록 정리에서 보호된다(협조자 prune 보호 집합에 포함)', async () => {
  const storage = await storageWith();
  const ctx = storage.ensureWorker().context;
  assert.equal(typeof ctx.DraftCoordinator.protectedForPrune, 'function', 'prune 보호 집합 노출 없음');
  const draft = { seq: 5, importStatus: { '11번가': { state: 'incomplete', requestId: 'r1-fail-1', seq: 5, itemEffect: 0 } }, done: {} };
  assert.ok(ctx.DraftCoordinator.protectedForPrune(draft, new Set()).has('r1-fail-1'));
});

// ==== β2 rejection writer ==========================================================================
test('β2 replay-unverifiable: import 의 hashless done 재도착 → 7필드 rejected·importStatus·done[rejectionId]·E3 한 W2, pending 정리, 원 done·품목 불변', async () => {
  const storage = await storageWith({ done: { t: 0, h: null, s: 'applied' } });
  const doneBefore = snapshot(storage.data.draft.done[R]);
  const itemsBefore = snapshot(storage.data.draft.items);
  const response = await apply(storage, R);
  expectRejection(storage, response, 'request-replay-unverifiable');
  assert.deepEqual(snapshot(storage.data.draft.done[R]), doneBefore, 'done[sourceRequestId] 수정');
  assert.deepEqual(snapshot(storage.data.draft.items), itemsBefore);
  assert.equal(storage.keys('draftOp:').length, 0);
});
test('β2 멱등: 같은 요청이 다시 오면 같은 rejected, 새 seq·audit·세대 없음', async () => {
  const storage = await storageWith({ done: { t: 0, h: null, s: 'applied' } });
  const first = await apply(storage, R);
  const after = snapshot(storage.data.draft);
  storage.data[opKey(R)] = importOp();
  storage.worker.kill();
  const second = await apply(storage, R);
  assert.equal(second.result.status, 'rejected');
  assert.equal(second.result.rejectionId, first.result.rejectionId);
  assert.deepEqual(snapshot(storage.data.draft), after, '재도착이 저장 상태를 다시 씀');
  assert.equal(storage.keys('draftOp:').length, 0);
});
test('β2 expired: 완료 기록 prune 뒤 import → request-expired rejection', async () => {
  const storage = await storageWith({ extraDraft: { doneWatermark: Date.parse('2030-01-01T00:00:00.000Z') } });
  expectRejection(storage, await apply(storage, R), 'request-expired');
});
test('β2 unreadable(SRV1 가능 — 객체 키 짝 없는 서로게이트): request-unreadable rejection', async () => {
  const storage = await storageWith({ op: importOp({ items: [{ name: 'x', quantity: 1, totalPrice: 1000, ['\uD800k']: 1 }] }) });
  expectRejection(storage, await apply(storage, R), 'request-unreadable');
  assert.equal(storage.keys('draftOp:').length, 0);
});
test('β2 id-reused(import variant): strict done 과 다른 내용 → request-id-reused rejection, done[sourceRequestId] 에 variant 증거를 쓰지 않음', async () => {
  const storage = await storageWith({ done: { t: 1, hv: 2, h: 's256:' + 'Q'.repeat(43), s: 'applied' } });
  const doneBefore = snapshot(storage.data.draft.done[R]);
  expectRejection(storage, await apply(storage, R), 'request-id-reused');
  assert.deepEqual(snapshot(storage.data.draft.done[R]), doneBefore, 'done[sourceRequestId] 수정(x 등)');
});
test('β2 알려진 두 쇼핑몰이 아니면 mall = (unknown)', async () => {
  const storage = await storageWith({ op: importOp({ mall: '직접 추가' }), done: { t: 0, h: null, s: 'applied' } });
  expectRejection(storage, await apply(storage, R), 'request-replay-unverifiable', '(unknown)');
});
test('β2 W2 실패: pending·기존 기록 보존, status error, rejectionId 비노출', async () => {
  const storage = await storageWith({ done: { t: 0, h: null, s: 'applied' } });
  const before = snapshot(storage.data.draft);
  storage.failWhen = value => Object.prototype.hasOwnProperty.call(value, 'draft');
  const response = await apply(storage, R);
  storage.failWhen = null;
  assert.notEqual(response?.result?.status, 'rejected');
  assert.equal(response?.result?.rejectionId, undefined);
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)]);
  assert.deepEqual(snapshot(storage.data.draft), before);
  storage.worker.kill();
});
test('β2 fail-closed: audit container 손상·같은 rejectionId 의 다른 기록이면 쓰지 않고 pending 보존', async () => {
  const corruptAudit = await storageWith({ done: { t: 0, h: null, s: 'applied' }, extraDraft: { auditWarnings: null } });
  const before = snapshot(corruptAudit.data.draft);
  const r1 = await apply(corruptAudit, R);
  assert.equal(r1.result.status, 'error');
  assert.deepEqual(snapshot(corruptAudit.data.draft), before);
  assert.deepEqual(corruptAudit.keys('draftOp:'), [opKey(R)]);
  corruptAudit.worker.kill();
  // 같은 rejectionId 자리에 다른 rd 의 기록
  const probe = await storageWith({ done: { t: 0, h: null, s: 'applied' } });
  const rid = (await apply(probe, R)).result.rejectionId;
  const conflict = await storageWith({ done: { t: 0, h: null, s: 'applied' } });
  conflict.data.draft.done[rid] = { t: 1, s: 'applied', q: 1, f: { m: '11번가', k: 'unsupported' }, rv: 'import-reject:v1', rd: 's256:' + 'Z'.repeat(43) };
  const conflictBefore = snapshot(conflict.data.draft);
  const r2 = await apply(conflict, R);
  assert.equal(r2.result.status, 'error');
  assert.deepEqual(snapshot(conflict.data.draft), conflictBefore);
  assert.deepEqual(conflict.keys('draftOp:'), [opKey(R)]);
  conflict.worker.kill();
});
test('β2 Excel: rejection 뒤 importActiveBlocker 가 미확인 실패로 차단', async () => {
  const storage = await storageWith({ done: { t: 0, h: null, s: 'applied' } });
  await apply(storage, R);
  assert.ok(U(storage).p8.importActiveBlocker(snapshot(storage.data.draft)).length > 0);
});
test('β2 원문 보존: 거절된 import 원문은 정리 전에 격리 기록(draftOpRejected:*, kind=code)에 보존되고 재도착에도 1건', async () => {
  const storage = await storageWith({ done: { t: 0, h: null, s: 'applied' } });
  const raw = snapshot(storage.data[opKey(R)]);
  await apply(storage, R);
  const records = storage.keys('draftOpRejected:').map(key => storage.data[key]).filter(record => record.op?.requestId === R);
  assert.equal(records.length, 1);
  assert.deepEqual(snapshot(records[0].op), raw);
  assert.equal(records[0].kind, 'request-replay-unverifiable');
  storage.data[opKey(R)] = importOp();
  storage.worker.kill();
  await apply(storage, R);
  assert.equal(storage.keys('draftOpRejected:').map(key => storage.data[key]).filter(record => record.op?.requestId === R).length, 1);
});
test('β2 원문 보존 실패(격리 쓰기 실패) → W2·응답 rejected 없이 pending 보존', async () => {
  const storage = await storageWith({ done: { t: 0, h: null, s: 'applied' } });
  const before = snapshot(storage.data.draft);
  storage.failWhen = value => Object.keys(value).some(key => key.startsWith('draftOpRejected:'));
  const response = await apply(storage, R);
  storage.failWhen = null;
  assert.notEqual(response?.result?.status, 'rejected');
  assert.deepEqual(snapshot(storage.data.draft), before);
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)]);
  storage.worker.kill();
});
