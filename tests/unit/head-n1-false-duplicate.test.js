// HEAD N-1 — 조정자 process() 회수 fallback 의 requestId-only duplicate(거짓 성공) 재현·회귀 시험.
// 범위: N-1 만. N-2(opResults 권위 순서)·N-3·N-4 는 이 파일에서 고치지 않으며, 관찰한 잔여는 todo 로만 남긴다.
// 실제 background.js(coordinator) 와 store.js 를 구동한다. 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openPopup, extraction, product, seedDraft, P1_ITEMS, waitFor } = require('./helpers/editor-page');

const R = 'r1-n1test-0001';
const opKey = id => `draftOp:${id}`;
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
// 새 worker 로 교체한다(Chrome service worker 재시작 — 메모리의 recent 소실).
async function restartWorker(storage) {
  await processAll(storage);
  storage.worker.kill();
  const worker = storage.ensureWorker();
  await worker.deliver({ type: 'DRAFT_PROCESS' }); // 기동 처리 완료 대기
  return worker;
}
const patchOp = (id, name) => ({ type: 'patch', source: 'editor', requestId: id, createdAt: new Date().toISOString(), baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name }, baseRev: 0 }] });
async function v2Hash(storage, op) {
  return storage.ensureWorker().context.DraftCoordinator.hashOpV2(op);
}
async function storageWithDone(doneEntry, extra = {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.done = storage.data.draft.done || {}; // 쓰기 없는 기동은 migrate 결과를 저장하지 않음 — 컨테이너를 직접 둔다
  storage.data.draft.done[R] = typeof doneEntry === 'function' ? await doneEntry(storage) : doneEntry;
  Object.assign(storage.data.draft, extra);
  storage.worker.kill();
  return storage;
}

// ---- 사례 1·2: worker 재시작 후 recent 없음, done 만 존재 ------------------------------------
test('N-1 #1·2: 재시작 worker 가 recent 없이 done[R](applied) 만 보고 requestId-only duplicate 를 반환하지 않는다', async () => {
  const storage = await storageWithDone(async s => ({ t: 1, h: await v2Hash(s, patchOp(R, 'A')), hv: 2, s: 'applied' }));
  assert.equal(storage.keys('draftOp:').length, 0);
  const response = await apply(storage, R);
  assert.equal(response.ok, true);
  assert.notEqual(response.result.status, 'duplicate', '내용 결속 없는 duplicate 성공');
  assert.equal(response.result.status, 'missing');
});

// ---- 사례 3: requestId 같고 내용 다름 — 이전 worker 가 variant 로 거부한 뒤 재시작 ---------------
test('N-1 #3: 같은 requestId·다른 내용이 variant 로 거부된 뒤 재시작 worker 의 응답이 duplicate 성공이 아니다', async () => {
  const storage = await storageWithDone(async s => ({ t: 1, h: await v2Hash(s, patchOp(R, 'A')), hv: 2, s: 'applied' }));
  storage.data[opKey(R)] = patchOp(R, 'B');
  await processAll(storage);
  // 사용자 승인 2026-12-03 §3: 비-import variant 는 pending 원문을 보존하고 재처리마다 같은 rejected(성공 아님)를 돌려준다 — 이전 기대(정리 뒤 재시작 응답 missing).
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)], '이전 worker 가 variant pending 을 삭제함');
  storage.worker.kill();
  const response = await apply(storage, R);
  assert.notEqual(response.result.status, 'duplicate', '거부된 다른 내용 요청이 성공으로 보고됨');
  assert.equal(response.result.status, 'rejected');
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, P1_ITEMS()[0].name, '다른 내용이 적용됨');
});

// ---- 사례 3(store 종단): 페이지 제출 → 이전 worker 처리 → 응답 전 재시작 -------------------------
async function popupStore(storage) {
  const page = await openPopup(storage, extraction('G마켓', []));
  return page.window.DraftStore;
}
// 다음 DRAFT_APPLY 하나를: 현재 worker 가 대기열을 모두 처리한 뒤 죽고, 새 worker 가 받게 만든다.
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
test('N-1 #3 종단: 같은 requestId 로 다른 내용을 제출하고 처리 뒤 응답 전 재시작되면 store 결과가 성공이 아니다(variant 거부로 회수)', async () => {
  const storage = await storageWithDone(async s => ({ t: 1, h: await v2Hash(s, patchOp(R, 'A')), hv: 2, s: 'applied' }));
  const DS = await popupStore(storage);
  armRestartBeforeApply(storage);
  const result = await DS.submit(patchOp(R, 'B'));
  assert.ok(!['applied', 'duplicate'].includes(result.status), `거짓 성공: ${result.status}`);
  // 사용자 승인 2026-12-03 §3: 비-import variant 는 pending 원문을 보존하고 재처리마다 같은 rejected(성공 아님)를 돌려준다. pending 이 남아 재시작 뒤 조정자가 다시 처리해 rejected 를 직접 돌려준다(이전 기대값: N-2b RB-5 회수 경로의 error·unverified).
  assert.equal(result.status, 'rejected');
  assert.equal(storage.keys('draftOp:').length, 1, 'variant pending 삭제');
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, P1_ITEMS()[0].name, '다른 내용이 적용되지 않음');
});

// ---- 사례 4: requestId·내용 같음(정상 재전송) — store 가 내용 결속으로 duplicate 회수 ---------------
test('N-1 #4: 같은 requestId·같은 내용 재전송은 재시작 뒤에도 duplicate 로 회수된다(정상 duplicate 회귀 없음)', async () => {
  const op = patchOp(R, 'A');
  const storage = await storageWithDone(async s => ({ t: 1, h: await v2Hash(s, op), hv: 2, s: 'applied' }));
  const DS = await popupStore(storage);
  armRestartBeforeApply(storage);
  const result = await DS.submit({ ...op });
  assert.equal(result.status, 'duplicate');
  assert.equal(result.original, 'applied');
});

// ---- 사례 5·6: done 없음 / opResults 만 존재 ---------------------------------------------------
test('N-1 #5: done 이 없으면 missing (기존과 같음)', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'missing');
});
test('N-1 #6: opResults 만 있고 done 이 없으면 opResults 를 성공 근거로 쓰지 않는다(missing)', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.opResults = { ...(storage.data.draft.opResults || {}), [R]: { status: 'applied' } };
  storage.worker.kill();
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'missing');
});

// ---- 사례 7: done 과 opResults 상충 -------------------------------------------------------------
test('N-1 #7a: done 은 applied·opResults 는 stale 로 상충해도 fallback 이 duplicate 성공을 만들지 않는다', async () => {
  const storage = await storageWithDone(async s => ({ t: 1, h: await v2Hash(s, patchOp(R, 'A')), hv: 2, s: 'applied' }));
  storage.data.draft.opResults = { ...(storage.data.draft.opResults || {}), [R]: { status: 'stale' } };
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'missing');
});
// HEAD N-2a 에서 실제 단언 통과 확인 후 todo → 정상 시험 전환(S-2 는 requestId 만으로 종결 결과를 귀속하지 않음 → missing).
test('N-1 #7b (N-2a 해소): done 은 stale·opResults 는 applied 이어도 fallback 이 opResults status(applied)를 돌려주지 않는다', async () => {
  const storage = await storageWithDone(async s => ({ t: 1, h: await v2Hash(s, patchOp(R, 'A')), hv: 2, s: 'stale', e: 'stale' }));
  storage.data.draft.opResults = { ...(storage.data.draft.opResults || {}), [R]: { status: 'applied' } };
  const response = await apply(storage, R);
  assert.notEqual(response.result.status, 'applied');
  assert.equal(response.result.status, 'missing');
});

// ---- 사례 8: 손상된 done(hash 없음) -------------------------------------------------------------
test('N-1 #8: hash 없는 손상 done 도 fallback 에서 duplicate 성공이 되지 않는다', async () => {
  const storage = await storageWithDone({ s: 'applied' });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'missing');
});

// ---- 사례 9: 응답 유실 후 재호출(첫 제출이 적용된 뒤 응답 전 재시작) ---------------------------------
test('N-1 #9: 첫 제출이 적용된 뒤 응답 전 worker 가 재시작돼도 store 는 내용 결속으로 applied 를 회수한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await popupStore(storage);
  armRestartBeforeApply(storage);
  const result = await DS.submit(patchOp(DS.newRequestId(), 'C'));
  assert.ok(['applied', 'duplicate'].includes(result.status), result.status);
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, 'C');
});

// ---- 사례 10: 정상 신규 요청 --------------------------------------------------------------------
test('N-1 #10: 정상 신규 요청은 applied', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await popupStore(storage);
  const result = await DS.submit(patchOp(DS.newRequestId(), 'D'));
  assert.equal(result.status, 'applied');
  assert.ok(await waitFor(() => storage.keys('draftOp:').length === 0, 2000));
});

// ---- 같은 worker 안의 정상 duplicate(recent) 는 그대로 --------------------------------------------
test('N-1 회귀: 같은 worker 가 처리한 요청의 응답은 recent 에서 그대로 온다(재시작 없음)', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await popupStore(storage);
  const op = patchOp(DS.newRequestId(), 'E');
  assert.equal((await DS.submit(op)).status, 'applied');
  const again = await apply(storage, op.requestId);
  assert.notEqual(again.result.status, 'missing', '같은 worker 의 recent 결과 소실');
});
