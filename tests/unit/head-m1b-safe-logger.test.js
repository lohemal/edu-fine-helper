// HEAD M1-B — coordinator 의 주입 logger 직접 호출 6곳(LG-1~LG-6)을 안전한 helper 로 격리하는 시험.
// 설계: round15-n1/hs1/logger-m1-design.md + codex-hs1-merge-logger-review.md §5.2 조건.
// 각 LG 마다 (a) logger 가 throw 해도 처리 흐름·결과·저장 효과가 같음, (b) 정상 logger 에서 level·문구·인자 순서·횟수·인자 타입을 단언한다.
// 실제 background.js(coordinator) 를 구동한다. 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, seedDraft, P1_ITEMS } = require('./helpers/editor-page');

const PREFIX = '[에듀파인 품의 도우미] ';
const STATUS = 'draftQueueStatus';
const R = 'r1-m1b-0001';
const patchOp = (id, name) => ({ type: 'patch', source: 'editor', requestId: id, createdAt: new Date().toISOString(), baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name }, baseRev: 0 }] });
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const deliver = (storage, message) => storage.ensureWorker().deliver(message);
const processOnce = storage => deliver(storage, { type: 'DRAFT_PROCESS' });

// throwOn: 'error' | 'warn' | null — 그 level 의 logger 호출이 throw 한다.
// worker 를 빈 대기열로 먼저 기동·처리해 두어(기동 회차 완료), 시험이 유발하는 회차가 정확히 1회가 되게 한다.
async function setup({ throwOn = null, withOp = true, makeConsole = null } = {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  storage.virtualDelays = [5000];
  storage.quietLogs = true;
  storage.logs = [];
  storage.onLog = (level, args) => {
    storage.logs.push({ level, args });
    if (throwOn && level === throwOn) throw new Error(`logger ${level} down`);
  };
  if (makeConsole) storage.makeConsole = makeConsole;
  await processOnce(storage);
  storage.logs.length = 0;
  if (withOp) storage.data[`draftOp:${R}`] = patchOp(R, 'M1B-A');
  return storage;
}
const logsWith = (storage, text) => storage.logs.filter(entry => typeof entry.args[0] === 'string' && entry.args[0].startsWith(PREFIX + text));
const isStringOrStringArray = value => typeof value === 'string' || (Array.isArray(value) && value.every(item => typeof item === 'string'));
function assertSafeArgs(storage) {
  for (const entry of storage.logs) {
    for (const arg of entry.args) assert.ok(isStringOrStringArray(arg), `logger 인자가 문자열·문자열 배열이 아님(${entry.level}: ${typeof arg})`);
  }
}

// ---- 경로 유발기 ----------------------------------------------------------------------------
// LG-1: draft 쓰기 계속 실패 → 재시도 소진(실제 지연 100·300·1000·3000ms) → blocked
function failDraftWrites(storage, reason = () => new Error('IO error: write failed')) {
  const originalSet = storage.set.bind(storage);
  storage.set = value => has(value, 'draft') ? Promise.reject(reason()) : originalSet(value);
}
// LG-2: applyOne 안 비-storage 예외(hashOpV2 의 opContent)
function injectApplyError(storage) {
  const U = storage.ensureWorker().context.HelperUtils;
  U.opContent = () => { throw new Error('injected non-storage failure'); };
}
// LG-3: 적용 뒤 draftOp 정리 1회 실패
function failFirstOpRemove(storage, reason = () => new Error('IO error: remove failed')) {
  const originalRemove = storage.remove.bind(storage);
  let failOnce = true;
  storage.remove = keys => {
    if (failOnce && [].concat(keys).some(key => key.startsWith('draftOp:'))) { failOnce = false; return Promise.reject(reason()); }
    return originalRemove(keys);
  };
}
// LG-4: 같은 requestId 다른 내용 + 격리 보관 상한(200) 도달
async function prepareVariantAtBudget(storage) {
  const worker = storage.ensureWorker();
  await processOnce(storage); // 원래 요청 적용 → done[R]
  for (let i = 0; i < 200; i++) storage.data[`draftOpRejected:r1-dummy-${i}`] = { op: { requestId: `r1-dummy-${i}` }, kind: 'invalid', reason: 'x', at: '' };
  const variant = patchOp(R, 'M1B-VARIANT');
  storage.data[`draftOp:${R}`] = variant;
  return worker.context.DraftCoordinator.hashOpV2(variant);
}
// LG-5: 전체 읽기 실패 + 상태 기록 실패
function failReadsAndStatus(storage) {
  const originalGet = storage.get.bind(storage);
  storage.get = key => key === null ? Promise.reject(new Error('IO error: read failed')) : originalGet(key);
  storage.failWhen = value => has(value, STATUS);
}
// LG-6: 열린 표식만 있고 상세 기록 없는 충돌
function addMissingConflictMarker(storage) {
  storage.data.draft = { ...storage.data.draft, openConflicts: { 'r1-missing-conflict': { t: 0 } } };
}

// ==== LG-1 ====================================================================================
test('M1-B LG-1(a): write-error 재시도 소진 시 logger.error 가 throw 해도 blocked(storage)·write 예약·pending 보존', async () => {
  const storage = await setup({ throwOn: 'error' });
  failDraftWrites(storage);
  const response = await processOnce(storage);
  assert.equal(response.ok, true);
  assert.equal(storage.data[STATUS]?.state, 'blocked');
  assert.equal(storage.data[STATUS]?.kind, 'storage');
  assert.equal(storage.worker.virtual.pending(), 1);
  assert.ok(storage.data[`draftOp:${R}`]);
});
test('M1-B LG-1(b): 정상 logger — error 1회, (문구, requestId, 오류 message) 순서, 모두 문자열', async () => {
  const storage = await setup();
  failDraftWrites(storage);
  await processOnce(storage);
  const entries = logsWith(storage, '저장 요청 적용 실패(저장소 오류)');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'error');
  assert.deepEqual(entries[0].args.slice(1), [R, 'IO error: write failed']);
  assertSafeArgs(storage);
});

// ==== LG-2 ====================================================================================
test('M1-B LG-2(a): 비-storage 오류 격리 직전 logger.error 가 throw 해도 그 요청만 error 격리되고 회차가 계속된다', async () => {
  const storage = await setup({ throwOn: 'error' });
  injectApplyError(storage);
  storage.data['draftOp:r1-m1b-0002'] = patchOp('r1-m1b-0002', 'M1B-B');
  const response = await processOnce(storage);
  assert.equal(response.ok, true);
  assert.equal(storage.data[`draftOpRejected:${R}`]?.kind, 'error', '기존과 같은 error 격리');
  // H-SP-1 잔여(2026-12-03): 영구 오류 요청은 멱등 격리 + pending 보존(격리가 pending 보존을 대체하지 않음) — 이전 기대(pending 0건). 뒤 요청은 같은 회차에 처리됨.
  // 주입(opContent throw)은 두 요청 모두에 걸리므로 두 요청 모두 이 회차에 error 격리되고(회차 계속) 원문 pending 은 둘 다 보존된다.
  assert.equal(storage.data['draftOpRejected:r1-m1b-0002']?.kind, 'error', '두 번째 요청이 이 회차에 처리되지 않음');
  assert.deepEqual(storage.keys('draftOp:').sort(), [`draftOp:${R}`, 'draftOp:r1-m1b-0002'].sort(), '격리 요청 원문 보존');
});
test('M1-B LG-2(b): 정상 logger — error 1회(요청당), (문구, requestId, message) 순서, 모두 문자열', async () => {
  const storage = await setup();
  injectApplyError(storage);
  await processOnce(storage);
  const entries = logsWith(storage, '요청 격리');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'error');
  assert.deepEqual(entries[0].args.slice(1), [R, 'injected non-storage failure']);
  assertSafeArgs(storage);
});

// ==== LG-3 ====================================================================================
test('M1-B LG-3(a): 적용 뒤 정리 실패 시 logger.warn 이 throw 해도 이미 적용된 요청이 rejected 로 바뀌지 않는다', async () => {
  const storage = await setup({ throwOn: 'warn' });
  failFirstOpRemove(storage);
  const response = await deliver(storage, { type: 'DRAFT_APPLY', requestId: R });
  assert.equal(response.ok, true);
  assert.equal(response.result.status, 'applied', `거짓 결과: ${response.result.status}/${response.result.kind}`);
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, 'M1B-A');
  assert.equal(storage.data.draft.done[R]?.s, 'applied');
  assert.equal(storage.keys('draftOpRejected:').length, 0, '적용된 요청을 격리하지 않음');
});
test('M1-B LG-3(b): 정상 logger — warn 1회, (문구, key, message) 순서, 정리 실패 키는 다음 회차에 정리', async () => {
  const storage = await setup();
  failFirstOpRemove(storage);
  await processOnce(storage);
  const entries = logsWith(storage, '정리 실패(다음 처리 때 다시 시도)');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'warn');
  assert.deepEqual(entries[0].args.slice(1), [`draftOp:${R}`, 'IO error: remove failed']);
  assertSafeArgs(storage);
});

// ==== LG-4 ====================================================================================
test('M1-B LG-4(a): 변형 요청·보관 상한에서 logger.warn 이 throw 해도 error 격리가 아니라 변형 요약(variant-limit)으로 끝난다', async () => {
  const storage = await setup({ throwOn: 'warn' });
  const h = await prepareVariantAtBudget(storage);
  const response = await deliver(storage, { type: 'DRAFT_APPLY', requestId: R });
  assert.equal(response.ok, true);
  assert.equal(response.result.status, 'rejected');
  assert.equal(response.result.kind, 'variant-limit');
  assert.ok(storage.data.draft.done[R]?.xs?.[h], '변형 digest 요약 기록');
  assert.equal(storage.data[`draftOpRejected:${R}`], undefined, 'error 격리 없음');
});
test('M1-B LG-4(b): 정상 logger — warn 1회, (문구, requestId) 순서', async () => {
  const storage = await setup();
  await prepareVariantAtBudget(storage);
  await processOnce(storage);
  const entries = logsWith(storage, '격리 원문 보관 상한 도달 — 변형 요약만 기록');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'warn');
  assert.deepEqual(entries[0].args.slice(1), [R]);
  assertSafeArgs(storage);
});

// ==== LG-5 ====================================================================================
test('M1-B LG-5(a): 상태 기록 실패 시 logger.warn 이 throw 해도 회차가 정상 종료되고 read 재시도가 유지된다', async () => {
  const storage = await setup({ throwOn: 'warn' });
  failReadsAndStatus(storage);
  const response = await processOnce(storage);
  assert.equal(response.ok, true);
  assert.equal(storage.worker.virtual.pending(), 1);
  assert.ok(storage.data[`draftOp:${R}`]);
});
test('M1-B LG-5(b): 정상 logger — 상태 기록 실패 warn 1회, (문구, message) 순서', async () => {
  const storage = await setup();
  failReadsAndStatus(storage);
  await processOnce(storage);
  const entries = logsWith(storage, '대기 상태 기록 실패');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'warn');
  assert.deepEqual(entries[0].args.slice(1), ['IO error: storage temporarily unavailable']); // harness failWhen 의 오류 message
  assertSafeArgs(storage);
});

// ==== LG-6 ====================================================================================
test('M1-B LG-6(a): 상세 기록 없는 열린 충돌 경고에서 logger.warn 이 throw 해도 대기 요청을 적용한다', async () => {
  const storage = await setup({ throwOn: 'warn' });
  addMissingConflictMarker(storage);
  const response = await processOnce(storage);
  assert.equal(response.ok, true);
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, 'M1B-A');
});
test('M1-B LG-6(b): 정상 logger — warn 1회, (문구, 충돌 id 문자열 배열) 순서', async () => {
  const storage = await setup();
  addMissingConflictMarker(storage);
  await processOnce(storage);
  const entries = logsWith(storage, '상세 기록이 없는 열린 충돌(복구 필요)');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'warn');
  assert.equal(JSON.stringify(entries[0].args.slice(1)), JSON.stringify([['r1-missing-conflict']])); // worker VM 배열(다른 realm) 값 비교
  assertSafeArgs(storage);
});

// ==== G8 logger 객체 자체의 이상(메서드 getter·Proxy trap·함수 아닌 메서드) ===================================
const hostileConsoles = {
  'method getter throw': base => {
    const logger = { ...base };
    for (const level of ['error', 'warn']) Object.defineProperty(logger, level, { configurable: true, get() { throw new Error(`getter ${level}`); } });
    return logger;
  },
  'Proxy get trap throw': base => new Proxy(base, { get(target, key) { if (key === 'error' || key === 'warn') throw new Error(`trap ${String(key)}`); return target[key]; } }),
  'non-function method': base => ({ ...base, error: 'not a function', warn: 42 })
};
for (const [label, makeConsole] of Object.entries(hostileConsoles)) {
  test(`M1-B G8 (${label}): LG-2(error)·LG-6(warn) 경로가 logger 이상과 무관하게 같은 결과`, async () => {
    const storage = await setup({ makeConsole }); // 기동 전에 logger 를 바꿔야 coordinator 가 그 객체를 쓴다
    addMissingConflictMarker(storage);
    injectApplyError(storage);
    storage.data['draftOp:r1-m1b-0002'] = patchOp('r1-m1b-0002', 'M1B-B');
    const response = await processOnce(storage);
    assert.equal(response.ok, true);
    assert.equal(storage.data[`draftOpRejected:${R}`]?.kind, 'error');
    // H-SP-1 잔여(2026-12-03): 영구 오류 요청은 멱등 격리 + pending 보존(격리가 pending 보존을 대체하지 않음) — 이전 기대(pending 0건)
    assert.equal(storage.data['draftOpRejected:r1-m1b-0002']?.kind, 'error'); // 주입이 두 요청 모두에 걸림 — 둘 다 이 회차에 격리
    assert.deepEqual(storage.keys('draftOp:').sort(), [`draftOp:${R}`, 'draftOp:r1-m1b-0002'].sort());
  });
}

// ==== G8 오류 객체 부작용 0 (logger 경로) ===================================================================
test('M1-B G8: 정리 실패 사유 객체의 message getter·toString·toPrimitive 가 logger 경로에서 실행되지 않는다', async () => {
  const storage = await setup();
  const calls = { getter: 0, toString: 0, toPrimitive: 0 };
  failFirstOpRemove(storage, () => {
    const error = new Error('placeholder');
    Object.defineProperty(error, 'message', { configurable: true, get() { calls.getter++; return 'x'; } });
    error.toString = () => { calls.toString++; return 'x'; };
    error[Symbol.toPrimitive] = () => { calls.toPrimitive++; return 'x'; };
    return error;
  });
  await processOnce(storage);
  assert.deepEqual(calls, { getter: 0, toString: 0, toPrimitive: 0 });
  assertSafeArgs(storage);
});

// ==== context 제한: 문자열이 아닌 requestId 는 그대로 넘기지 않는다 ==============================================
test('M1-B context: requestId 가 문자열이 아니면 logger 에 객체·숫자를 넘기지 않고 문자열로만 기록한다', async () => {
  const storage = await setup({ withOp: false });
  storage.data['draftOp:r1-m1b-num'] = { ...patchOp('x', 'M1B-N'), requestId: 12345 };
  injectApplyError(storage);
  await processOnce(storage);
  assert.ok(storage.logs.length > 0);
  assertSafeArgs(storage);
});

// ==== L-M1B-1 보완 — 외부 context 는 문자열 전용(typeof 판정만), 내부 생성 배열은 전용 경로 ======================
// logSafeContext 는 typeof 만 쓴다. typeof 는 Proxy 의 어떤 trap 도, getter·toString·Symbol.toPrimitive 도 실행하지 않으므로
// 아래 시험은 "모든 trap 0회"를 단언한다(검사 과정 자체에 trap 이 필요 없다는 사실에 근거한 단언 — 과장 아님).
async function logSafety() {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  storage.quietLogs = true;
  return storage.ensureWorker().context.DraftCoordinator.logSafety;
}
const FIXED = '(문자열 아님)';
const PROXY_TRAPS = ['get', 'set', 'has', 'ownKeys', 'getOwnPropertyDescriptor', 'defineProperty', 'deleteProperty', 'getPrototypeOf', 'setPrototypeOf', 'isExtensible', 'preventExtensions', 'apply', 'construct'];
function countingProxy(target) {
  const calls = {};
  const handler = {};
  for (const trap of PROXY_TRAPS) handler[trap] = (...args) => { calls[trap] = (calls[trap] || 0) + 1; return Reflect[trap](...args); };
  return { proxy: new Proxy(target, handler), calls };
}
test('M1-B L1: accessor 원소 배열 — getter 0회, 고정 문구', async () => {
  const { logSafeContext } = await logSafety();
  let getterCalls = 0;
  const array = [];
  Object.defineProperty(array, 0, { enumerable: true, configurable: true, get() { getterCalls++; return 'x'; } });
  assert.equal(logSafeContext(array), FIXED);
  assert.equal(getterCalls, 0);
});
test('M1-B L1: Proxy 배열 — 어떤 trap 도 호출하지 않고 고정 문구', async () => {
  const { logSafeContext } = await logSafety();
  const { proxy, calls } = countingProxy(['x', 'y']);
  assert.equal(logSafeContext(proxy), FIXED);
  assert.deepEqual(calls, {}, `호출된 trap: ${JSON.stringify(calls)}`);
});
test('M1-B L1: sparse 배열·비문자 원소 배열·문자열 배열 모두 외부 배열이면 고정 문구(신뢰하지 않음)', async () => {
  const { logSafeContext } = await logSafety();
  // eslint-disable-next-line no-sparse-arrays
  assert.equal(logSafeContext([, 'a']), FIXED);
  assert.equal(logSafeContext(['a', 1]), FIXED);
  assert.equal(logSafeContext(['a', 'b']), FIXED, 'Array.isArray·원소 타입만으로 외부 배열을 신뢰하지 않음');
});
test('M1-B L1: 객체·숫자 등 — toString·Symbol.toPrimitive 0회, 고정 문구 / 문자열은 그대로', async () => {
  const { logSafeContext } = await logSafety();
  const calls = { toString: 0, toPrimitive: 0 };
  const value = { toString() { calls.toString++; return 'x'; }, [Symbol.toPrimitive]() { calls.toPrimitive++; return 'x'; } };
  assert.equal(logSafeContext(value), FIXED);
  assert.deepEqual(calls, { toString: 0, toPrimitive: 0 });
  assert.equal(logSafeContext(12345), FIXED);
  assert.equal(logSafeContext(null), FIXED);
  assert.equal(logSafeContext(undefined), FIXED);
  assert.equal(logSafeContext('r1-abc'), 'r1-abc');
});
for (const [label, requestId] of [['객체', { a: 1 }], ['배열', ['x']]]) {
  test(`M1-B L1 종단: 저장된 요청의 requestId 가 ${label}이면 logger 에 고정 문구만 간다(LG-2)`, async () => {
    const storage = await setup({ withOp: false });
    storage.data['draftOp:r1-m1b-ext'] = { ...patchOp('x', 'M1B-E'), requestId };
    injectApplyError(storage);
    await processOnce(storage);
    const entries = logsWith(storage, '요청 격리');
    assert.equal(entries.length, 1);
    assert.equal(entries[0].args[1], FIXED);
    assertSafeArgs(storage);
  });
}
test('M1-B L1: 내부 생성 문자열 배열(LG-6 missingRecords)은 전용 경로로 배열 그대로 전달된다', async () => {
  const storage = await setup();
  storage.data.draft = { ...storage.data.draft, openConflicts: { 'r1-missing-a': { t: 0 }, 'r1-missing-b': { t: 0 } } };
  await processOnce(storage);
  const entries = logsWith(storage, '상세 기록이 없는 열린 충돌(복구 필요)');
  assert.equal(entries.length, 1);
  assert.ok(Array.isArray(entries[0].args[1]));
  assert.equal(JSON.stringify(entries[0].args[1]), JSON.stringify(['r1-missing-a', 'r1-missing-b']));
  assertSafeArgs(storage);
});
