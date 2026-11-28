// HEAD HS-1 — processPending 첫 전체 읽기(get(null)) 실패의 로그·상태·best-effort 재시도 시험.
// 설계: round15-n1/hs1-design-r3.md. 범위: coordinator 읽기 실패 처리·공통 재시도 예약만. editor·store·background 는 바꾸지 않는다.
// 타이머: harness 의 worker 소유 scheduler — storage.virtualDelays=[5000] 이면 5초 재시도만 가상 큐로 가고 worker.virtual.fire() 로 실행한다.
// 실제 background.js(coordinator) 를 구동한다. 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openPopup, extraction, seedDraft, P1_ITEMS, clone, waitFor } = require('./helpers/editor-page');

const STATUS = 'draftQueueStatus';
const tick = () => new Promise(resolve => setImmediate(resolve));
async function ticks(n = 20) { for (let i = 0; i < n; i++) await tick(); }
const patchOp = (id, name) => ({ type: 'patch', source: 'editor', requestId: id, createdAt: new Date().toISOString(), baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name }, baseRev: 0 }] });
const ops = storage => Object.fromEntries(storage.keys('draftOp:').map(key => [key, clone(storage.data[key])]));
const statusWrites = storage => storage.writes.filter(value => Object.prototype.hasOwnProperty.call(value, STATUS)).length;
const logsOf = (storage, level) => storage.logs.filter(entry => entry.level === level);

// 읽기 실패 주입: mode 'throw'(동기 throw) / 'reject'. key===null(전체 읽기)만 실패시키고 다른 읽기는 정상.
function setup({ mode = 'reject', withOp = true, allGets = false } = {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  storage.virtualDelays = [5000];
  storage.quietLogs = true;
  storage.logs = [];
  storage.onLog = (level, args) => storage.logs.push({ level, args });
  if (withOp) storage.data['draftOp:r1-hs1-0001'] = patchOp('r1-hs1-0001', 'HS1-A');
  const original = storage.get.bind(storage);
  storage.readFail = false;
  storage.get = key => {
    if (storage.readFail && (key === null || allGets)) {
      const error = storage.readError ? storage.readError() : new Error('IO error: read failed');
      if (mode === 'throw') throw error;
      return Promise.reject(error);
    }
    return original(key);
  };
  return storage;
}
const deliver = (storage, message) => storage.ensureWorker().deliver(message);
const processOnce = storage => deliver(storage, { type: 'DRAFT_PROCESS' });

// ---- T1 정상 -------------------------------------------------------------------------------
test('HS-1 T1: 정상 읽기면 상태·재시도 예약을 만들지 않고 요청을 적용한다', async () => {
  const storage = setup();
  await processOnce(storage);
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, 'HS1-A');
  assert.equal(storage.worker.virtual.pending(), 0);
  assert.equal(storage.data[STATUS], undefined);
});

// ---- T2·T3·T4 실패 형태별 -------------------------------------------------------------------
for (const mode of ['throw', 'reject']) {
  test(`HS-1 T${mode === 'throw' ? 2 : 3}: 전체 읽기 ${mode === 'throw' ? '동기 throw' : 'reject'} → 로그 1·재시도 예약 1·blocked(storage-read)·쓰기 0`, async () => {
    const storage = setup({ mode });
    storage.readFail = true;
    const before = ops(storage);
    const draftBefore = clone(storage.data.draft);
    const response = await processOnce(storage);
    assert.equal(response.ok, true);
    assert.equal(storage.worker.virtual.pending(), 1, '5초 재시도 예약');
    const status = storage.data[STATUS];
    assert.equal(status?.state, 'blocked');
    assert.equal(status?.kind, 'storage-read');
    assert.ok(!Object.prototype.hasOwnProperty.call(status, 'pending'), '읽지 못한 대기 수를 기록하지 않음');
    assert.equal(logsOf(storage, 'error').length, 1, '상태 전이 시 error 1회');
    assert.deepEqual(ops(storage), before, 'pending 원문 보존');
    assert.deepEqual(storage.data.draft, draftBefore, 'draft 무변경');
    assert.equal(storage.writes.filter(value => !Object.prototype.hasOwnProperty.call(value, STATUS)).length, 0, '상태 외 쓰기 0');
  });
}
test('HS-1 T4: 반환값이 thenable 이 아니어도(non-thenable) 같은 처리', async () => {
  const storage = setup();
  const worker = storage.ensureWorker();
  await processOnce(storage);
  const local = worker.context.chrome.storage.local;
  const original = local.get;
  local.get = key => key === null ? {} : original(key);
  storage.data['draftOp:r1-hs1-0002'] = patchOp('r1-hs1-0002', 'HS1-B');
  await processOnce(storage);
  assert.equal(storage.data[STATUS]?.kind, 'storage-read');
  assert.equal(worker.virtual.pending(), 1);
  assert.ok(storage.data['draftOp:r1-hs1-0002']);
});

// ---- T5 지속 실패 ----------------------------------------------------------------------------
test('HS-1 T5: 지속 실패 — 발화마다 예약은 정확히 1개, 상태는 다시 쓰지 않음, error 는 1회·반복은 제한 기록', async () => {
  const storage = setup();
  storage.readFail = true;
  await processOnce(storage);
  let failures = 1;
  for (let i = 0; i < 6; i++) {
    assert.equal(storage.worker.virtual.fire(), true);
    await processOnce(storage);
    failures += 2;
    assert.equal(storage.worker.virtual.pending(), 1, `발화 ${i + 1} 뒤 예약 1`);
  }
  assert.equal(statusWrites(storage), 1, '같은 상태 재기록 생략');
  assert.equal(logsOf(storage, 'error').length, 1);
  assert.ok(logsOf(storage, 'warn').length <= Math.ceil(Math.log2(failures)) + 1, `반복 로그 제한(${logsOf(storage, 'warn').length}/${failures})`);
  assert.ok(storage.data['draftOp:r1-hs1-0001']);
});

// ---- T6·T7 회복 ------------------------------------------------------------------------------
test('HS-1 T6: 일시 실패 후 회복 — 재시도 발화에서 정상 적용, 상태 ok, 예약 0', async () => {
  const storage = setup();
  storage.readFail = true;
  await processOnce(storage);
  storage.readFail = false;
  assert.equal(storage.worker.virtual.fire(), true);
  await processOnce(storage);
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, 'HS1-A');
  assert.equal(storage.data[STATUS]?.state, 'ok');
  assert.equal(storage.worker.virtual.pending(), 0);
  assert.ok(logsOf(storage, 'warn').some(entry => String(entry.args[0]).includes('회복')), '회복 로그');
});
test('HS-1 T7/A2: 발화 전 다른 트리거로 회복하면 남은 read 예약을 취소한다(stale timer 없음)', async () => {
  const storage = setup();
  storage.readFail = true;
  await processOnce(storage);
  assert.equal(storage.worker.virtual.pending(), 1);
  storage.readFail = false;
  await deliver(storage, { type: 'DRAFT_REQUEUE' });
  await processOnce(storage);
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.equal(storage.worker.virtual.pending(), 0, 'read 예약 취소');
  assert.equal(storage.worker.virtual.fire(), false);
});

// ---- T8 worker 종료 -------------------------------------------------------------------------
test('HS-1 T8: worker.kill 이 그 worker 의 타이머를 모두 없애고, 새 worker 가 다시 판정·예약한다', async () => {
  const storage = setup();
  storage.readFail = true;
  const first = storage.ensureWorker();
  await processOnce(storage);
  assert.equal(first.virtual.pending(), 1);
  first.kill();
  assert.equal(first.virtual.pending(), 0, '죽은 worker 의 예약 소멸');
  assert.equal(first.timers.size, 0);
  assert.equal(first.virtual.fire(), false);
  const second = storage.ensureWorker();
  assert.notEqual(second, first);
  await processOnce(storage);
  assert.equal(second.virtual.pending(), 1, '새 worker 가 다시 예약');
  assert.equal(logsOf(storage, 'error').length, 2, '새 worker 의 첫 실패 error 1회');
  storage.readFail = false;
  second.virtual.fire();
  await processOnce(storage);
  assert.equal(storage.keys('draftOp:').length, 0);
});

// ---- T9 상태 기록 실패 / A9 반영 후 reject ------------------------------------------------------
test('HS-1 T9: 상태 기록이 실패해도 예외 없이 예약 유지·pending 보존', async () => {
  const storage = setup();
  storage.readFail = true;
  storage.failWhen = value => Object.prototype.hasOwnProperty.call(value, STATUS);
  const response = await processOnce(storage);
  assert.equal(response.ok, true);
  assert.equal(storage.worker.virtual.pending(), 1);
  assert.equal(storage.data[STATUS], undefined);
  assert.ok(storage.data['draftOp:r1-hs1-0001']);
});
test('HS-1 A9: 상태 기록이 반영된 뒤 reject 되어도 회복 회차에서 저장된 blocked 를 읽어 ok 로 바꾼다', async () => {
  const storage = setup();
  const originalSet = storage.set.bind(storage);
  storage.set = async value => {
    await originalSet(value);
    if (storage.readFail && Object.prototype.hasOwnProperty.call(value, STATUS)) throw new Error('IO error: status write result lost');
  };
  storage.readFail = true;
  await processOnce(storage);
  assert.equal(storage.data[STATUS]?.state, 'blocked');
  storage.readFail = false;
  storage.worker.virtual.fire();
  await processOnce(storage);
  assert.equal(storage.data[STATUS]?.state, 'ok');
});

// ---- T10·A11 보존 -----------------------------------------------------------------------------
test('HS-1 T10: 대기 요청 3건의 key·내용이 읽기 실패 동안 그대로다', async () => {
  const storage = setup();
  storage.data['draftOp:r1-hs1-0002'] = patchOp('r1-hs1-0002', 'HS1-B');
  storage.data['draftOp:r1-hs1-0003'] = patchOp('r1-hs1-0003', 'HS1-C');
  storage.readFail = true;
  const before = ops(storage);
  await processOnce(storage);
  storage.worker.virtual.fire();
  await processOnce(storage);
  assert.deepEqual(ops(storage), before);
});
test('HS-1 A11: 대기 요청 0건에서 읽기 실패해도 상태에 pending 0 을 쓰지 않고 ok 로 표시하지 않는다', async () => {
  const storage = setup({ withOp: false });
  storage.readFail = true;
  await processOnce(storage);
  assert.equal(storage.data[STATUS]?.state, 'blocked');
  assert.ok(!Object.prototype.hasOwnProperty.call(storage.data[STATUS], 'pending'));
});

// ---- T11 DRAFT_APPLY ------------------------------------------------------------------------
test('HS-1 T11a: DRAFT_APPLY 중 전체 읽기만 실패하면 성공·duplicate 가 아니다(missing)', async () => {
  const storage = setup();
  storage.readFail = true;
  const response = await deliver(storage, { type: 'DRAFT_APPLY', requestId: 'r1-hs1-0001' });
  assert.equal(response.ok, true);
  assert.ok(!['applied', 'duplicate'].includes(response.result.status), response.result.status);
  assert.ok(storage.data['draftOp:r1-hs1-0001']);
});
test('HS-1 T11b: DRAFT_APPLY 중 모든 읽기가 실패하면 오류 응답이고 성공이 아니다', async () => {
  const storage = setup({ allGets: true });
  storage.readFail = true;
  const response = await deliver(storage, { type: 'DRAFT_APPLY', requestId: 'r1-hs1-0001' });
  assert.ok(response.ok === false || !['applied', 'duplicate'].includes(response.result?.status));
  assert.ok(storage.data['draftOp:r1-hs1-0001']);
});

// ---- T12·A3·A4 read/write 예약 중재 --------------------------------------------------------------
async function makeWriteBlocked(storage) {
  storage.failWhen = value => Object.prototype.hasOwnProperty.call(value, 'draft');
  await processOnce(storage); // applyWithRetry 실제 지연(100·300·1000·3000ms) 후 blocked
  assert.equal(storage.data[STATUS]?.state, 'blocked');
  assert.notEqual(storage.data[STATUS]?.kind, 'storage-read');
  assert.equal(storage.worker.virtual.pending(), 1, 'write 재시도 예약');
}
test('HS-1 T12: write 예약이 있을 때 read 실패는 예약을 덮지 않는다', async () => {
  const storage = setup();
  await makeWriteBlocked(storage);
  const handle = storage.worker.virtual.queue[0].handle;
  storage.failWhen = null;
  storage.readFail = true;
  await processOnce(storage);
  assert.equal(storage.worker.virtual.pending(), 1);
  assert.equal(storage.worker.virtual.queue[0].handle, handle, '같은 write 예약 유지');
});
test('HS-1 A3·A4: read 예약 뒤 write 오류는 예약을 교체하고, 이후 정상 회차가 그 write 예약을 지우지 않는다', async () => {
  const storage = setup();
  storage.readFail = true;
  await processOnce(storage);
  assert.equal(storage.worker.virtual.pending(), 1);
  const readHandle = storage.worker.virtual.queue[0].handle;
  storage.readFail = false;
  await makeWriteBlocked(storage);
  assert.notEqual(storage.worker.virtual.queue[0].handle, readHandle, 'write 로 교체');
  storage.failWhen = null;
  storage.data['draftOp:r1-hs1-0001'] = storage.data['draftOp:r1-hs1-0001'] || patchOp('r1-hs1-0001', 'HS1-A');
  await processOnce(storage);
  assert.equal(storage.keys('draftOp:').length, 0, '정상 회차 적용');
  assert.equal(storage.worker.virtual.pending(), 1, 'write 예약 보존(기존 동작)');
});

// ---- A1 coalescing ---------------------------------------------------------------------------
test('HS-1 A1: 읽기 실패 중 여러 트리거가 와도 예약은 1개, 상태 기록 1회', async () => {
  const storage = setup();
  storage.readFail = true;
  await processOnce(storage);
  await Promise.all([processOnce(storage), processOnce(storage), deliver(storage, { type: 'DRAFT_APPLY', requestId: 'r1-hs1-0001' })]);
  await storage.set({ 'draftOp:r1-hs1-0009': patchOp('r1-hs1-0009', 'HS1-Z') }); // onChanged 트리거
  await processOnce(storage);
  assert.equal(storage.worker.virtual.pending(), 1);
  assert.equal(statusWrites(storage), 1);
});

// ---- A5 callback rejection -------------------------------------------------------------------
test('HS-1 A5: 재시도 발화 회차가 reject 해도 unhandled rejection 없이 로그만 남는다', async () => {
  const storage = setup();
  storage.readFail = true;
  await processOnce(storage);
  const U = storage.worker.context.HelperUtils;
  const originalPlain = U.isPlainObject;
  const unhandled = [];
  const onUnhandled = reason => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    storage.readFail = false;
    U.isPlainObject = () => { throw new Error('injected non-storage failure'); };
    assert.equal(storage.worker.virtual.fire(), true);
    await ticks(50);
    assert.equal(unhandled.length, 0, `unhandled: ${unhandled.map(String).join(', ')}`);
    assert.ok(logsOf(storage, 'error').some(entry => String(entry.args[0]).includes('재시도')), '재시도 실패 로그');
  } finally {
    U.isPlainObject = originalPlain;
    process.off('unhandledRejection', onUnhandled);
  }
});

// ---- A6·A7 safe logging ----------------------------------------------------------------------
test('HS-1 A6: logger.error 가 throw 해도 재시도 예약·상태 기록이 계속된다', async () => {
  const storage = setup();
  storage.onLog = level => { if (level === 'error' || level === 'warn') throw new Error('logger down'); };
  storage.readFail = true;
  const response = await processOnce(storage);
  assert.equal(response.ok, true);
  assert.equal(storage.worker.virtual.pending(), 1);
  assert.equal(storage.data[STATUS]?.kind, 'storage-read');
});
test('HS-1 A7: 오류의 message getter 가 throw 해도 처리 흐름이 깨지지 않는다', async () => {
  const storage = setup();
  storage.readError = () => { const error = new Error('x'); Object.defineProperty(error, 'message', { get() { throw new Error('getter boom'); } }); return error; };
  storage.readFail = true;
  const response = await processOnce(storage);
  assert.equal(response.ok, true);
  assert.equal(storage.worker.virtual.pending(), 1);
  assert.equal(storage.data[STATUS]?.kind, 'storage-read');
  const nullProto = setup();
  nullProto.readError = () => Object.create(null);
  nullProto.readFail = true;
  assert.equal((await processOnce(nullProto)).ok, true);
  assert.equal(nullProto.worker.virtual.pending(), 1);
});

// ---- A8 status write never-resolve (한계 확인) ------------------------------------------------------
test('HS-1 A8(한계): 상태 기록이 끝나지 않으면 예약은 생기지만 enqueue 가 막혀 재시도 회차가 실행되지 않는다(STORE-IO 이월)', async () => {
  const storage = setup();
  const originalSet = storage.set.bind(storage);
  storage.set = value => Object.prototype.hasOwnProperty.call(value, STATUS) ? new Promise(() => {}) : originalSet(value);
  let fullReads = 0;
  const failingGet = storage.get;
  storage.get = key => { if (key === null) fullReads++; return failingGet(key); };
  storage.readFail = true;
  const worker = storage.ensureWorker();
  await ticks(50);
  assert.equal(worker.virtual.pending(), 1, '상태 기록 전에 예약');
  const readsBefore = fullReads;
  assert.equal(worker.virtual.fire(), true);
  await ticks(50);
  assert.equal(fullReads, readsBefore, 'enqueue 정지로 재시도 회차 미실행(보장 범위 밖)');
  worker.kill();
});

// ---- A10 발화 후 enqueue 대기 중 외부 트리거 -------------------------------------------------------------
test('HS-1 A10: 재시도가 발화해 앞 회차 뒤에서 기다리는 동안 외부 트리거가 와도 요청은 한 번만 적용된다', async () => {
  const storage = setup();
  storage.readFail = true;
  await processOnce(storage);
  storage.readFail = false;
  storage.worker.setDelays = [200];
  const running = processOnce(storage);
  await ticks(5);
  assert.equal(storage.worker.virtual.fire(), true);
  const external = processOnce(storage);
  await Promise.all([running, external]);
  await processOnce(storage);
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.equal(storage.data.draft.items.filter(item => item.name === 'HS1-A').length, 1);
  assert.equal(Object.keys(storage.data.draft.done).filter(id => id === 'r1-hs1-0001').length, 1);
  assert.equal(storage.worker.virtual.pending(), 0);
});

// ---- T13 표시 한계 --------------------------------------------------------------------------
test('HS-1 T13(한계): 읽기 장애 중에는 store.queueStatus 도 읽지 못해 상태를 전달하지 못한다(성공 표시 없음)', async () => {
  const storage = setup();
  const page = await openPopup(storage, extraction('G마켓', []));
  storage.readFail = true;
  await processOnce(storage);
  await assert.rejects(page.window.DraftStore.queueStatus());
  assert.ok(await waitFor(() => storage.worker.virtual.pending() === 1, 1000));
});

// ==== HS-1 필수 정정 C 보완 — 공통 storageError 의 부작용 없는 변환(get/set/remove rejection) =====================
// 사유 객체의 getter·toString·Symbol.toPrimitive·Proxy get trap 이 한 번도 실행되지 않는지 호출 횟수로 단언한다.
// getter·변환 결과는 일부러 'QUOTA' 를 돌려줘, 실행되면 quota 로 오분류되는 것도 함께 드러나게 한다.
function hostileReason(kind) {
  const calls = { getter: 0, toString: 0, toPrimitive: 0, proxyGet: 0 };
  let reason;
  if (kind === 'error-getter') {
    reason = new Error('placeholder');
    Object.defineProperty(reason, 'message', { configurable: true, get() { calls.getter++; return 'QUOTA_BYTES hidden'; } });
    reason.toString = () => { calls.toString++; return 'QUOTA'; };
    reason[Symbol.toPrimitive] = () => { calls.toPrimitive++; return 'QUOTA'; };
  } else if (kind === 'plain-object') {
    reason = { toString() { calls.toString++; return 'QUOTA'; }, [Symbol.toPrimitive]() { calls.toPrimitive++; return 'QUOTA'; } };
  } else if (kind === 'proxy') {
    reason = new Proxy({}, {
      get() { calls.proxyGet++; return undefined; },
      getOwnPropertyDescriptor() { throw new Error('trap: descriptor'); },
      getPrototypeOf() { calls.proxyGet++; return Object.prototype; }
    });
  }
  return { reason, calls };
}
const noSideEffects = (calls, label) => assert.deepEqual(calls, { getter: 0, toString: 0, toPrimitive: 0, proxyGet: 0 }, `${label}: 사유 객체 부작용 호출`);

for (const kind of ['error-getter', 'plain-object', 'proxy']) {
  test(`HS-1 C get(${kind}): 전체 읽기 rejection 사유의 getter·문자열화·trap 을 실행하지 않고 storage-read 재시도를 유지한다`, async () => {
    const storage = setup();
    const hostile = hostileReason(kind);
    storage.readError = () => hostile.reason;
    storage.readFail = true;
    const before = ops(storage);
    const response = await processOnce(storage);
    assert.equal(response.ok, true);
    noSideEffects(hostile.calls, 'get');
    assert.equal(storage.data[STATUS]?.kind, 'storage-read');
    assert.equal(storage.worker.virtual.pending(), 1, 'read 재시도 유지');
    assert.deepEqual(ops(storage), before, 'pending 원문 보존');
  });
}

// set rejection: draft 쓰기가 사유를 reject → 기존 write-error 경로(재시도 지연 100·300·1000·3000ms 실제 대기 뒤 blocked)
async function blockedBySetReason(makeReason) {
  const storage = setup();
  const originalSet = storage.set.bind(storage);
  storage.set = value => Object.prototype.hasOwnProperty.call(value, 'draft') ? Promise.reject(makeReason()) : originalSet(value);
  const before = ops(storage);
  await processOnce(storage);
  return { storage, before };
}
for (const kind of ['error-getter', 'plain-object', 'proxy']) {
  test(`HS-1 C set(${kind}): 쓰기 rejection 사유의 부작용 없이 기존 write-error 재시도를 유지하고 quota 로 오분류하지 않는다`, async () => {
    const hostile = hostileReason(kind);
    const { storage, before } = await blockedBySetReason(() => hostile.reason);
    noSideEffects(hostile.calls, 'set');
    assert.equal(storage.data[STATUS]?.state, 'blocked');
    assert.equal(storage.data[STATUS]?.kind, 'storage', '알 수 없는 메시지를 quota 로 분류하지 않음');
    assert.equal(storage.worker.virtual.pending(), 1, 'write 재시도 유지');
    assert.deepEqual(ops(storage), before, 'pending 원문 보존');
  });
}
test('HS-1 C quota 회귀: 정상 Error 의 QUOTA 메시지는 그대로 quota 로 분류되고 메시지가 사유에 남는다', async () => {
  const { storage } = await blockedBySetReason(() => new Error('QUOTA_BYTES quota exceeded'));
  assert.equal(storage.data[STATUS]?.kind, 'quota');
  assert.ok(storage.data[STATUS]?.reason.includes('QUOTA_BYTES quota exceeded'), storage.data[STATUS]?.reason);
});
test('HS-1 C quota 오분류 방지: QUOTA 와 무관한 정상 Error 는 storage 로 분류되고 메시지가 남는다', async () => {
  const { storage } = await blockedBySetReason(() => new Error('IO error: disk busy'));
  assert.equal(storage.data[STATUS]?.kind, 'storage');
  assert.ok(storage.data[STATUS]?.reason.includes('IO error: disk busy'), storage.data[STATUS]?.reason);
});
test('HS-1 C 원시값 사유: 문자열 reject 는 String 으로 메시지가 되고 QUOTA 판정도 유지된다', async () => {
  const { storage } = await blockedBySetReason(() => 'QUOTA_BYTES (string reason)');
  assert.equal(storage.data[STATUS]?.kind, 'quota');
});

// remove rejection: 정상 적용 뒤 draftOp 정리 실패(safeRemove) — 결과는 적용, 키는 정리 실패로 남아 다음 처리 때 다시 시도
for (const kind of ['error-getter', 'plain-object', 'proxy']) {
  test(`HS-1 C remove(${kind}): 정리 rejection 사유의 부작용 없이 적용 결과를 유지한다`, async () => {
    const storage = setup();
    const hostile = hostileReason(kind);
    const originalRemove = storage.remove.bind(storage);
    let failOnce = true;
    storage.remove = keys => {
      const list = [].concat(keys);
      if (failOnce && list.some(key => key.startsWith('draftOp:'))) { failOnce = false; return Promise.reject(hostile.reason); }
      return originalRemove(keys);
    };
    await processOnce(storage);
    noSideEffects(hostile.calls, 'remove');
    assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, 'HS1-A', '적용 유지');
    assert.ok(storage.data.draft.done['r1-hs1-0001'], '완료 기록');
  });
}

// logger 예외 격리(저장 오류 경로): logger 가 throw 해도 write 재시도·상태 기록이 계속된다
// 잔여(범위 밖, 사용자 결정 대기): write-error 경로의 기존 logger.error 호출(applyWithRetry)은 safeLog 로 감싸지 않았다.
//  logger 가 throw 하면 그 회차가 reject 되어 write 재시도 예약·상태 기록이 일어나지 않는다. 이번 승인(storageError 최소 수정) 밖이라
//  숨기지 않고 todo 로 남긴다. 읽기 실패 경로의 logger 격리는 A6 에서 통과한다.
test('HS-1 C logger 격리: write-error 경로에서 logger 가 throw 해도 재시도 예약과 상태 기록이 유지된다', { todo: '범위 밖 잔여 — applyWithRetry 의 기존 logger 호출 미격리(사용자 결정 대기)' }, async () => {
  const storage = setup();
  storage.onLog = () => { throw new Error('logger down'); };
  const originalSet = storage.set.bind(storage);
  storage.set = value => Object.prototype.hasOwnProperty.call(value, 'draft') ? Promise.reject(new Error('IO error: x')) : originalSet(value);
  const response = await processOnce(storage);
  assert.equal(response.ok, true);
  assert.equal(storage.data[STATUS]?.state, 'blocked');
  assert.equal(storage.worker.virtual.pending(), 1);
});
