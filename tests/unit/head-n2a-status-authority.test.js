// HEAD N-2a — 조정자(coordinator) 종결 결과 status 의 권위: opResults 가 아니라 유효한 종결 완료 기록(done)으로만 투영한다.
// 범위: shared/coordinator.js 의 S-1(applyOne 종결 재전송)·S-2(process fallback) 만.
//  - S-2: requestId 만으로는 종결 결과를 귀속하지 않는다 → 항상 missing (store 의 내용 결속 회수에 맡김).
//  - S-1: cond3:42 의 정확 중복 조건(평범한 객체·t 유한 정수·s 허용 집합·hv===2·h 가 새 요청 op:v1 digest 와 일치)을
//    만족하는 종결 done 만 status 투영에 쓴다. opResults 는 같은 status 일 때만 상세로 쓴다.
//  - hash 없음·hv1·형식 손상 done 은 V-HEAD-1/P0 범위 — 이번에 바꾸지 않고 현재 동작·잔여 결함을 시험(todo)으로 기록한다.
//  - N-2b(store.appliedResult 의 opResults 우선)는 범위 밖 — 잔여 거짓 성공을 todo 로 숨기지 않고 기록한다.
// 실제 background.js(coordinator) 와 store.js 를 구동한다. 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openPopup, extraction, seedDraft, P1_ITEMS } = require('./helpers/editor-page');

const R = 'r1-n2atest-0001';
const opKey = id => `draftOp:${id}`;
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const patchOp = (id, name) => ({ type: 'patch', source: 'editor', requestId: id, createdAt: '2026-11-28T00:00:00.000Z', baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name }, baseRev: 0 }] });
const OP = () => patchOp(R, 'A');
const coordinatorOf = storage => storage.ensureWorker().context.DraftCoordinator;
const v2Hash = (storage, op) => coordinatorOf(storage).hashOpV2(op);
const v1Hash = (storage, op) => coordinatorOf(storage).hashOp(op);
const snapshot = value => JSON.parse(JSON.stringify(value));
const originalName = () => P1_ITEMS()[0].name;

// done[R] 과 opResults[R] 을 둔 저장소. worker 는 죽인 상태로 돌려준다(새 worker 는 recent 없음).
async function storageWith({ done, opResult, pending = false, extraKeys = {} }) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.done = storage.data.draft.done || {}; // 쓰기 없는 기동은 migrate 결과를 저장하지 않음 — 컨테이너를 직접 둔다
  storage.data.draft.done[R] = typeof done === 'function' ? await done(storage) : done;
  if (opResult !== undefined) storage.data.draft.opResults = { ...(storage.data.draft.opResults || {}), [R]: opResult };
  if (pending) storage.data[opKey(R)] = OP();
  Object.assign(storage.data, extraKeys);
  storage.worker.kill();
  return storage;
}
const validDone = (s, e) => async storage => ({ t: 1, h: await v2Hash(storage, OP()), hv: 2, s, ...(e ? { e } : {}) });

async function popupStore(storage) {
  const page = await openPopup(storage, extraction('G마켓', []));
  return page.window.DraftStore;
}
// 다음 DRAFT_APPLY 하나를: 현재 worker 가 대기열을 모두 처리한 뒤 죽고, 새 worker 가 받게 만든다(응답 유실·재시작).
function armRestartBeforeApply(storage) {
  const original = storage.ensureWorker.bind(storage);
  let armed = true;
  storage.ensureWorker = () => {
    const worker = original();
    if (!armed) return worker;
    return { ...worker, deliver: async message => {
      if (!armed || message?.type !== 'DRAFT_APPLY') return worker.deliver(message);
      armed = false;
      await worker.deliver({ type: 'DRAFT_PROCESS' });
      worker.kill();
      return original().deliver(message);
    } };
  };
}

// ==== Q1·Q6·Q11: S-2 (requestId 만) — 종결 결과를 귀속하지 않고 항상 missing ==========================
test('N-2a Q1: S-2 — done stale(유효 hv2)·opResults applied 이면 applied 가 아니라 missing', async () => {
  const storage = await storageWith({ done: validDone('stale', 'stale'), opResult: { status: 'applied' } });
  const response = await apply(storage, R);
  assert.equal(response.ok, true);
  assert.notEqual(response.result.status, 'applied', '상충 opResults 로 거짓 성공');
  assert.equal(response.result.status, 'missing');
});
for (const [label, s, e, opResult] of [
  ['stale·opResults 없음', 'stale', 'stale', undefined],
  ['rejected+code·opResults 같은 상태', 'rejected', 'conflict-key-occupied', { status: 'rejected', kind: 'conflict-key-occupied', reason: '키 점유', code: 'conflict-key-occupied' }],
  ['invalid·opResults 없음', 'invalid', undefined, undefined],
  ['missing-conflict(invalid+e)·opResults missing-conflict', 'invalid', 'missing-conflict', { status: 'missing-conflict', recoveryNeeded: true, code: 'missing-conflict' }]
]) {
  test(`N-2a Q6/Q11: S-2 — 유효 종결 done(${label}) 도 requestId 만으로 종결 결과를 귀속하지 않는다(missing, 상세 없음)`, async () => {
    const storage = await storageWith({ done: validDone(s, e), opResult });
    const response = await apply(storage, R);
    assert.deepEqual(Object.keys(response.result).sort(), ['requestId', 'status']);
    assert.equal(response.result.status, 'missing');
    assert.equal(response.result.requestId, R);
  });
}
for (const [label, done] of [
  ['s:duplicate(손상)', validDone('duplicate')],
  ['s 숫자(손상)', validDone(7)],
  ['hash 없음 stale', { t: 1, s: 'stale' }],
  ['hv1 stale', async storage => ({ t: 1, h: v1Hash(storage, OP()), hv: 1, s: 'stale' })]
]) {
  test(`N-2a Q12: S-2 — 형식 손상·legacy done(${label}) + opResults applied 도 missing`, async () => {
    const storage = await storageWith({ done, opResult: { status: 'applied' } });
    const response = await apply(storage, R);
    assert.equal(response.result.status, 'missing');
  });
}
test('N-2a Q11 보존: S-2 missing 은 저장소를 바꾸지 않는다(done·opResults·대기·격리 키 그대로)', async () => {
  const storage = await storageWith({ done: validDone('stale', 'stale'), opResult: { status: 'applied' }, extraKeys: { 'draftOpRejected:other': { kind: 'invalid', op: { requestId: 'other' } } } });
  const before = snapshot({ draft: storage.data.draft, rejected: storage.data['draftOpRejected:other'], ops: storage.keys('draftOp:') });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'missing');
  const after = snapshot({ draft: storage.data.draft, rejected: storage.data['draftOpRejected:other'], ops: storage.keys('draftOp:') });
  assert.deepEqual(after.draft.done, before.draft.done);
  assert.deepEqual(after.draft.opResults, before.draft.opResults);
  assert.deepEqual(after.draft.items, before.draft.items);
  assert.deepEqual(after.rejected, before.rejected);
  assert.deepEqual(after.ops, before.ops);
});

// ==== Q2·Q3·Q4·Q5: S-1 (같은 내용 재전송, 유효 종결 done) — status 는 done 투영 =========================
for (const [s, e] of [['stale', 'stale'], ['rejected', 'conflict-key-occupied'], ['invalid', undefined]]) {
  test(`N-2a Q2: S-1 — 유효 종결 done(${s})·opResults applied 이면 ${s}(applied 아님), 대기 키 정리·draft 무변경`, async () => {
    const storage = await storageWith({ done: validDone(s, e), opResult: { status: 'applied', importStatus: 'complete', observation: 'apply' }, pending: true });
    const itemsBefore = snapshot(storage.data.draft.items);
    const response = await apply(storage, R);
    assert.notEqual(response.result.status, 'applied', '상충 opResults 로 거짓 성공');
    assert.equal(response.result.status, s);
    if (e) assert.equal(response.result.code, e);
    assert.equal(response.result.observation, undefined, '상충 opResults(applied) 의 상세를 종결 결과에 귀속하지 않음');
    assert.equal(response.result.importStatus, undefined);
    assert.equal(storage.keys('draftOp:').length, 0, '대기 키 정리(기존 동작)');
    assert.deepEqual(snapshot(storage.data.draft.items), itemsBefore);
    assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, originalName());
  });
}
for (const [label, opResult, extra] of [
  ['opResults applied(상충)', { status: 'applied' }, {}],
  // HEAD N-2b K-1: missing-conflict 상세 행은 resolve 전용이고 legacyState 는 enum(mismatch·duplicate·missing·damaged) — 이 patch fixture 는 행이 없어 상세 전체 폐기(이전 기대값 '유지' 는 N-2a 시점의 spread 규칙)
  ['opResults 같은 상태(patch — K-1 행 없음, 상세 폐기)', { status: 'missing-conflict', recoveryNeeded: true, legacyReview: true, legacyState: 'x', code: 'missing-conflict' }, {}],
  ['opResults 없음(prune)', undefined, {}],
  ['opResults 다른 실패 상태(stale)', { status: 'stale' }, {}]
]) {
  test(`N-2a Q3/Q13: S-1 — missing-conflict 종결(done invalid+e)은 ${label} 에서도 missing-conflict·code 유지`, async () => {
    const storage = await storageWith({ done: validDone('invalid', 'missing-conflict'), opResult, pending: true });
    const response = await apply(storage, R);
    assert.equal(response.result.status, 'missing-conflict');
    assert.equal(response.result.code, 'missing-conflict');
    for (const [key, value] of Object.entries(extra)) assert.equal(response.result[key], value, `상세 ${key} 유지`);
    if (!Object.keys(extra).length) assert.equal(response.result.recoveryNeeded, undefined);
  });
}
test('N-2a Q4: S-1 — rejected+code 재전송은 rejected, kind·reason 상세 유지', async () => {
  // HEAD N-2b K-1: reason 은 현재 HEAD 상수 문구와 정확히 일치할 때만 투영 — fixture 를 실제 생성 문구로(이전 임의 문구 '충돌 키 점유')
  const reasonText = await (async () => { const probe = createStorage(seedDraft(P1_ITEMS())); return probe.ensureWorker().context.HelperUtils.TERMINAL_TEXT.conflictKeyOccupied; })();
  const storage = await storageWith({ done: validDone('rejected', 'conflict-key-occupied'), opResult: { status: 'rejected', kind: 'conflict-key-occupied', reason: reasonText, code: 'conflict-key-occupied', requestId: R }, pending: true });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'rejected');
  assert.equal(response.result.kind, 'conflict-key-occupied');
  assert.equal(response.result.reason, reasonText);
  assert.equal(response.result.code, 'conflict-key-occupied');
  assert.equal(response.result.requestId, R);
});
test('N-2a Q5: S-1 — opResults 가 prune 된 stale 종결은 stale', async () => {
  const storage = await storageWith({ done: validDone('stale', 'stale'), pending: true });
  if (storage.data.draft.opResults) delete storage.data.draft.opResults[R]; // 컨테이너가 없을 수 있음(쓰기 없는 기동)
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'stale');
  assert.equal(response.result.code, 'stale');
});
test('N-2a Q2 store 직접 응답: 유효 stale done·opResults applied 에서 같은 내용 재제출은 stale(편집기 결과가 성공 아님)', async () => {
  const storage = await storageWith({ done: validDone('stale', 'stale'), opResult: { status: 'applied' } });
  const DS = await popupStore(storage);
  const result = await DS.submit(OP());
  assert.equal(result.status, 'stale');
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, originalName());
});

// ==== Q7·Q12: S-1 경계 — 유효 종결 done 이 아니면(hash 없음·hv1·형식 손상) ====
// HEAD H-SP-1(2026-12-03 해소): 이전 "현재 동작 기록"(done.s=stale 투영)과 V-HEAD-1 todo 는 H-SP-1 수정으로 바뀐다 —
//  무효 done 이면 조정자는 결과를 귀속하지 않고(missing) pending 원문을 보존한다. todo 는 정상 시험으로 전환.
for (const [label, done] of [
  ['hash 없음 stale', { t: 1, s: 'stale' }],
  ['hv1 stale', async storage => ({ t: 1, h: v1Hash(storage, OP()), hv: 1, s: 'stale' })],
  ['t 정수 아님 stale(형식 손상)', async storage => ({ t: 'x', h: await v2Hash(storage, OP()), hv: 2, s: 'stale' })]
]) {
  test(`N-2a Q7 경계(H-SP-1 해소): S-1 — ${label}·opResults 없음은 결과 귀속 없음(missing)·pending 보존, 성공으로 승격하지 않음`, async () => {
    const storage = await storageWith({ done, pending: true });
    const response = await apply(storage, R);
    assert.equal(response.result.status, 'missing'); // 이전 기대값 'stale'(done.s 투영) — H-SP-1 로 무효 done 은 귀속 금지
    // A2(2026-12-03): patch 는 blocker W2(원문 보존) 확인 뒤에만 pending 정리 — 이전 기대(pending 1건 유지)는 A2 writer 이전 단계
    assert.equal(Object.keys(storage.data.draft.unverifiableRequests || {}).length, 1, 'blocker 없이 pending 정리');
    assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, originalName(), '재적용 없음');
  });
  test(`N-2a Q7 (H-SP-1 해소): S-1 — ${label}·opResults applied 여도 opResults 로 applied 를 돌려주지 않는다`, async () => {
    const storage = await storageWith({ done, opResult: { status: 'applied' }, pending: true });
    const response = await apply(storage, R);
    assert.notEqual(response.result.status, 'applied');
  });
}
test('N-2a Q7 (H-SP-1 해소): S-1 — 허용 밖 done.s(duplicate, hv2 일치) 를 그대로 돌려주지 않는다(거짓 성공 없음)', async () => {
  const storage = await storageWith({ done: validDone('duplicate'), pending: true });
  const response = await apply(storage, R);
  assert.ok(!['applied', 'duplicate'].includes(response.result.status), response.result.status);
});

// ==== Q8: 정상 applied/duplicate·import 상세 회귀 ========================================================
// HEAD N-2b K-1·RB-3: S-3 상세도 정확 schema 로만 투영 — 이전 fixture(patch 에 import 전용 importStatus·observation 동시)는
//  실제 생성 경로에 없는 조합이라 상세 폐기 대상. 실제 patch applied 상세로 fixture 를 바꿔 "S-3 상세 유지" 를 검증하고, 부정합 조합은 폐기를 단언한다.
test('N-2a Q8: S-3 — applied done 같은 내용 재전송은 duplicate·original applied, 검증된 opResults 상세 유지', async () => {
  // HEAD N-2b 정정(L-N2B-1): 작성기는 충돌 목록이 있을 때만 conflictKey(=done.k)를 쓴다 — conflicts:['p1']+conflictKey:null 은 실제로 생기지 않는 조합이라 충돌 없는 실제 형태로
  const storage = await storageWith({ done: validDone('applied'), opResult: { status: 'applied', requestId: R, conflictKey: null, conflicts: [], added: 1, skipped: 0 }, pending: true });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'duplicate');
  assert.equal(response.result.original, 'applied');
  assert.equal(response.result.added, 1);
  assert.deepEqual([...response.result.conflicts], []);
  assert.equal(response.result.conflictKey, null);
  assert.equal(storage.keys('draftOp:').length, 0);
});
test('N-2a Q8b (N-2b): S-3 — patch 에 import 전용 상세(importStatus·observation 동시)가 섞인 opResults 는 상세 전체 폐기', async () => {
  const storage = await storageWith({ done: validDone('applied'), opResult: { status: 'applied', importStatus: 'incomplete', observation: 'out-of-order', conflictKey: null }, pending: true });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'duplicate');
  assert.equal(response.result.importStatus, undefined);
  assert.equal(response.result.observation, undefined);
});
test('N-2a Q8: 정상 신규 요청은 applied, 같은 worker 재조회도 recent 결과(missing 아님)', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await popupStore(storage);
  const op = patchOp(DS.newRequestId(), 'N');
  assert.equal((await DS.submit(op)).status, 'applied');
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, 'N');
  const again = await apply(storage, op.requestId);
  assert.equal(again.result.status, 'applied');
});
test('N-2a Q8: 같은 내용 재제출(재시작 뒤 store 회수)은 duplicate', async () => {
  const storage = await storageWith({ done: validDone('applied'), opResult: { status: 'applied' } });
  const DS = await popupStore(storage);
  armRestartBeforeApply(storage);
  const result = await DS.submit(OP());
  assert.equal(result.status, 'duplicate');
});

// ==== Q9·Q14: N-2b 잔여(store 응답 유실 회수 경로) — 숨기지 않고 todo 로 기록 ==============================
test('N-2a Q9 대조: 응답 유실 회수 — 유효 stale done·opResults stale 이면 store 회수도 stale', async () => {
  const storage = await storageWith({ done: validDone('stale', 'stale'), opResult: { status: 'stale' } });
  const DS = await popupStore(storage);
  armRestartBeforeApply(storage);
  const result = await DS.submit(OP());
  assert.equal(result.status, 'stale');
});
// HEAD N-2b 에서 실제 단언 통과 확인 후 todo → 정상 시험 전환(store 회수는 strict done 만 권위).
test('N-2a Q9/Q14 (N-2b 해소): 응답 유실 회수 — 유효 stale done·opResults applied 여도 store 가 opResults 로 거짓 성공을 만들지 않는다', async () => {
  const storage = await storageWith({ done: validDone('stale', 'stale'), opResult: { status: 'applied' } });
  const DS = await popupStore(storage);
  armRestartBeforeApply(storage);
  const result = await DS.submit(OP());
  assert.ok(!['applied', 'duplicate'].includes(result.status), `거짓 성공: ${result.status}`);
});
test('N-2a Q14 관찰: N-2b 잔여 경로에서 조정자는 S-1 에서 stale 로 종결했고 응답만 유실됐다(편집기 결과만 거짓)', async () => {
  const storage = await storageWith({ done: validDone('stale', 'stale'), opResult: { status: 'applied' } });
  const DS = await popupStore(storage);
  armRestartBeforeApply(storage);
  await DS.submit(OP());
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, originalName(), '데이터는 재적용되지 않음');
  assert.equal(storage.data.draft.done[R].s, 'stale');
  assert.equal(storage.keys('draftOp:').length, 0);
});
