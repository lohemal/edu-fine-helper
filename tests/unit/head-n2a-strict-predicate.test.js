// HEAD N-2a 보완(N-N2A-2) — S-1 종결 status 투영의 국소 strict predicate 시험.
// T-a: predicate 단독(진단용 동결 노출 DraftCoordinator.n2aSafety.terminalDoneOf). 정상 객체는 worker realm 에서 만든다
//      (coordinator 의 Object.prototype 기준 — host realm 객체는 교차 realm 이라 무효가 정상).
// T-b: 실제 applyOne 경로. readDraft→migrate 의 JSON 복제가 S-1 보다 먼저 실행되어 getter·Proxy trap 을 이미 실행한다.
//      따라서 "S-1 전체 getter 0회"는 주장하지 않는다 — getter 0 은 predicate 단독(T-a)에만 적용된다.
//      또한 predicate 이전에 sameAsOriginal(done.h·hv)·done.s 분기가 복제본을 일반 판독한다(범위 밖, 변경 없음).
// 한계(사용자 결정 UD-SP-3): 일관되게 응답하는 Proxy(거짓 prototype 포함)는 reflection 만으로 식별할 수 없다 — 시험은
//      이를 안전으로 단언하지 않고 한계로 기록한다. 수용 범위는 JSON 복제 뒤 S-1 로 한정.
// 범위 밖·병합 차단: H-SP-1(cond3:48 — 무효 done 에서 pending 삭제, 2026-12-03 해소 — 아래 시험 전환), H-SP-2(N-2b 거짓 성공) — todo 로 기록.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createStorage, seedDraft, P1_ITEMS } = require('./helpers/editor-page');

const ROOT = path.join(__dirname, '..', '..');
const R = 'r1-n2astrict-0001';
const H = 's256:' + 'A'.repeat(43);
const H2 = 's256:' + 'B'.repeat(43);
const opKey = id => `draftOp:${id}`;
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const patchOp = (id, name) => ({ type: 'patch', source: 'editor', requestId: id, createdAt: '2026-11-28T00:00:00.000Z', baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name }, baseRev: 0 }] });
const OP = () => patchOp(R, 'A');

// ---- T-a 도구 -------------------------------------------------------------------------------
async function seam() {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  const sandbox = storage.ensureWorker().context;
  const context = { Object: vm.runInContext('Object', sandbox), JSON: vm.runInContext('JSON', sandbox), DraftCoordinator: sandbox.DraftCoordinator, sandbox };
  const inWorker = value => vm.runInContext(`(${JSON.stringify(value)})`, sandbox); // worker realm 의 평범한 객체
  return { storage, context, terminalDoneOf: sandbox.DraftCoordinator.n2aSafety.terminalDoneOf, inWorker };
}
const base = (extra = {}) => ({ t: 1, hv: 2, h: H, s: 'stale', e: 'stale', ...extra });
// getter·trap 계수: getter 호출과 Proxy trap 을 서로 다른 변수로 센다.
function countingProxy(target, overrides = {}) {
  const traps = {};
  const handler = {};
  for (const name of ['get', 'set', 'has', 'ownKeys', 'getOwnPropertyDescriptor', 'getPrototypeOf', 'setPrototypeOf', 'defineProperty', 'deleteProperty', 'isExtensible', 'preventExtensions']) {
    handler[name] = (...args) => { traps[name] = (traps[name] || 0) + 1; return overrides[name] ? overrides[name](...args) : Reflect[name](...args); };
  }
  return { proxy: new Proxy(target, handler), traps };
}
const otherTraps = traps => Object.entries(traps).filter(([name]) => name !== 'getPrototypeOf' && name !== 'getOwnPropertyDescriptor').reduce((sum, [, n]) => sum + n, 0);

// ==== T-a: predicate 단독 ===================================================================
test('N-2a strict T-a 노출: n2aSafety 는 동결, 함수만, 제품 코드 소비자 0 (시험·진단용, 장기 API 아님)', async () => {
  const { context } = await seam();
  const safety = context.DraftCoordinator.n2aSafety;
  assert.equal(Object.isFrozen(safety), true);
  assert.deepEqual(Object.keys(safety), ['terminalDoneOf']);
  assert.equal(typeof safety.terminalDoneOf, 'function');
  const consumers = [];
  for (const dir of ['shared', 'popup', 'editor', 'content']) {
    const full = path.join(ROOT, dir);
    if (!fs.existsSync(full)) continue;
    for (const file of fs.readdirSync(full).filter(name => name.endsWith('.js'))) {
      const text = fs.readFileSync(path.join(full, file), 'utf8');
      if (/n2aSafety/.test(text) && file !== 'coordinator.js') consumers.push(`${dir}/${file}`);
    }
  }
  if (/n2aSafety/.test(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'))) consumers.push('background.js');
  assert.deepEqual(consumers, []);
  const coordinatorText = fs.readFileSync(path.join(ROOT, 'shared', 'coordinator.js'), 'utf8').split(/\r?\n/).filter(line => !/^\s*\/\//.test(line)).join('\n'); // 주석 줄 제외
  assert.equal((coordinatorText.match(/n2aSafety/g) || []).length, 1, 'coordinator 안에서도 노출 1곳 외 사용 없음');
});

for (const s of ['stale', 'rejected', 'invalid']) {
  test(`N-2a strict T-a: 정상 hv2 done(${s}, worker realm) → 투영`, async () => {
    const { terminalDoneOf, inWorker } = await seam();
    const result = terminalDoneOf(inWorker(base({ s, e: s === 'invalid' ? undefined : s })), H);
    assert.equal(result.status, s);
  });
}
test('N-2a strict T-a: null prototype done → 투영', async () => {
  const { terminalDoneOf, context } = await seam();
  const done = Object.assign(context.Object.create(null), base());
  assert.deepEqual({ ...terminalDoneOf(done, H) }, { status: 'stale', code: 'stale' });
});
test('N-2a strict T-a: 교차 realm(host) 평범한 객체는 무효(coordinator Object.prototype 기준) — 시험은 worker realm 객체를 써야 함', async () => {
  const { terminalDoneOf } = await seam();
  assert.equal(terminalDoneOf(base(), H), null);
});
test('N-2a strict T-a: N-N2A-2 반례 — 비표준 prototype + getter t → 무효, getter 0', async () => {
  const { terminalDoneOf, context } = await seam();
  let getterCalls = 0;
  const done = context.Object.create(context.JSON.parse('{"weird":1}'));
  Object.defineProperty(done, 't', { get() { getterCalls++; return 1; }, enumerable: true, configurable: true });
  Object.assign(done, { hv: 2, h: H, s: 'stale' });
  assert.equal(terminalDoneOf(done, H), null);
  assert.equal(getterCalls, 0);
});
for (const key of ['t', 'h', 'hv', 's', 'e']) {
  test(`N-2a strict T-a: accessor ${key} → 무효, getter 0`, async () => {
    const { terminalDoneOf, inWorker } = await seam();
    const done = inWorker(base());
    const value = done[key];
    let getterCalls = 0;
    delete done[key];
    Object.defineProperty(done, key, { get() { getterCalls++; return value; }, enumerable: true, configurable: true });
    assert.equal(terminalDoneOf(done, H), null);
    assert.equal(getterCalls, 0);
  });
}
for (const [label, t] of [['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity], ['소수', 1.5], ['문자열', '1'], ['null', null]]) {
  test(`N-2a strict T-a: t ${label} → 무효`, async () => {
    const { terminalDoneOf, inWorker, context } = await seam();
    const done = inWorker(base());
    done.t = t;
    assert.equal(terminalDoneOf(done, H), null);
    void context;
  });
}
test('N-2a strict T-a: t 없음 → 무효', async () => {
  const { terminalDoneOf, inWorker } = await seam();
  const done = inWorker(base());
  delete done.t;
  assert.equal(terminalDoneOf(done, H), null);
});
for (const [label, h, requestH] of [['짧은 digest(요청 h 와 같음)', 'abc', 'abc'], ['접두사 없음(요청 h 와 같음)', 'A'.repeat(48), 'A'.repeat(48)], ['패딩 포함', 's256:' + 'A'.repeat(42) + '=', 's256:' + 'A'.repeat(42) + '='], ['요청 h 가 문자열 아님', H, undefined]]) {
  test(`N-2a strict T-a: 잘못된 digest — ${label} → 무효`, async () => {
    const { terminalDoneOf, inWorker } = await seam();
    assert.equal(terminalDoneOf(inWorker(base({ h })), requestH), null);
  });
}
test('N-2a strict T-a: 현재 요청 digest 불일치 → 무효', async () => {
  const { terminalDoneOf, inWorker } = await seam();
  assert.equal(terminalDoneOf(inWorker(base()), H2), null);
});
for (const [label, mutate] of [
  ['hashless', done => { delete done.h; delete done.hv; }],
  ['h null', done => { done.h = null; }],
  ['hv 없음', done => { delete done.hv; }],
  ['hv1', done => { done.hv = 1; }],
  ['hv 문자열 "2"', done => { done.hv = '2'; }]
]) {
  test(`N-2a strict T-a: ${label} → 무효`, async () => {
    const { terminalDoneOf, inWorker } = await seam();
    const done = inWorker(base());
    mutate(done);
    assert.equal(terminalDoneOf(done, H), null);
  });
}
for (const [label, value] of [['s applied(S-3 대상)', 'applied'], ['s duplicate', 'duplicate'], ['s missing-conflict(저장 형식 아님)', 'missing-conflict'], ['s 숫자', 7], ['s 없음', undefined]]) {
  test(`N-2a strict T-a: malformed — ${label} → 무효`, async () => {
    const { terminalDoneOf, inWorker } = await seam();
    const done = inWorker(base());
    if (value === undefined) delete done.s; else done.s = value;
    assert.equal(terminalDoneOf(done, H), null);
  });
}
for (const [label, make] of [['null', () => null], ['문자열', () => 'stale'], ['숫자', () => 1], ['배열', context => context.JSON.parse(`[1]`)], ['함수', context => vm.runInContext('(function f() {})', context.sandbox)]]) {
  test(`N-2a strict T-a: malformed done(${label}) → 무효`, async () => {
    const { terminalDoneOf, context } = await seam();
    assert.equal(terminalDoneOf(make(context), H), null);
  });
}
// e 선택 필드 경계
test('N-2a strict T-a: e 없음 → 투영, code 없음', async () => {
  const { terminalDoneOf, inWorker } = await seam();
  const done = inWorker(base());
  delete done.e;
  const result = terminalDoneOf(done, H);
  assert.equal(result.status, 'stale');
  assert.equal(result.code, undefined);
});
test('N-2a strict T-a: e 빈 문자열 → 투영, code 없음', async () => {
  const { terminalDoneOf, inWorker } = await seam();
  const result = terminalDoneOf(inWorker(base({ s: 'invalid', e: '' })), H);
  assert.equal(result.status, 'invalid');
  assert.equal(result.code, undefined);
});
for (const [label, e] of [['숫자', 5], ['null', null], ['객체', { x: 1 }], ['true', true]]) {
  test(`N-2a strict T-a: e 문자열 아님(${label}) → 투영(유효), code 없음`, async () => {
    const { terminalDoneOf, inWorker } = await seam();
    const result = terminalDoneOf(inWorker(base({ s: 'rejected', e })), H);
    assert.equal(result.status, 'rejected');
    assert.equal(result.code, undefined);
  });
}
test('N-2a strict T-a: missing-conflict — s invalid + e missing-conflict → missing-conflict·code', async () => {
  const { terminalDoneOf, inWorker } = await seam();
  assert.deepEqual({ ...terminalDoneOf(inWorker(base({ s: 'invalid', e: 'missing-conflict' })), H) }, { status: 'missing-conflict', code: 'missing-conflict' });
});
test('N-2a strict T-a: missing-conflict 예외는 invalid 에서만 — stale + e missing-conflict 는 stale', async () => {
  const { terminalDoneOf, inWorker } = await seam();
  const result = terminalDoneOf(inWorker(base({ s: 'stale', e: 'missing-conflict' })), H);
  assert.equal(result.status, 'stale');
  assert.equal(result.code, 'missing-conflict');
});
test('N-2a strict T-a: 다른 키(k·c·x·capped)는 검사하지 않음(정확 키 집합 계약 아님) → 투영', async () => {
  const { terminalDoneOf, inWorker } = await seam();
  assert.equal(terminalDoneOf(inWorker(base({ k: 'ck', c: null, x: {}, capped: { rn: 1 } })), H).status, 'stale');
});
// Proxy — trap 은 실행된다(0 아님). 상한과 그 밖 trap 0 을 단언한다.
test('N-2a strict T-a: Proxy(정상 응답) — getPrototypeOf 1·getOwnPropertyDescriptor 5·그 밖 trap 0, getter 0 (식별 한계: 투영됨)', async () => {
  const { terminalDoneOf, inWorker } = await seam();
  const { proxy, traps } = countingProxy(inWorker(base()));
  const result = terminalDoneOf(proxy, H);
  assert.equal(result.status, 'stale', '일관되게 응답하는 Proxy 는 식별 불가(한계 기록 — 안전 단언 아님)');
  assert.equal(traps.getPrototypeOf, 1);
  assert.equal(traps.getOwnPropertyDescriptor, 5);
  assert.equal(otherTraps(traps), 0, `get·has·ownKeys 등 실행: ${JSON.stringify(traps)}`);
});
test('N-2a strict T-a: Proxy getPrototypeOf trap 예외 → 무효, 예외 전파 없음, 그 뒤 trap 0', async () => {
  const { terminalDoneOf, inWorker } = await seam();
  const { proxy, traps } = countingProxy(inWorker(base()), { getPrototypeOf: () => { throw new Error('trap boom'); } });
  assert.equal(terminalDoneOf(proxy, H), null);
  assert.equal(traps.getPrototypeOf, 1);
  assert.equal(traps.getOwnPropertyDescriptor || 0, 0);
  assert.equal(otherTraps(traps), 0);
});
test('N-2a strict T-a: Proxy getOwnPropertyDescriptor trap 예외 → 무효, 예외 전파 없음', async () => {
  const { terminalDoneOf, inWorker } = await seam();
  const { proxy, traps } = countingProxy(inWorker(base()), { getOwnPropertyDescriptor: () => { throw new Error('trap boom'); } });
  assert.equal(terminalDoneOf(proxy, H), null);
  assert.equal(traps.getPrototypeOf, 1);
  assert.equal(traps.getOwnPropertyDescriptor, 1);
  assert.equal(otherTraps(traps), 0);
});
test('N-2a strict T-a: Proxy 가 비표준 prototype 을 그대로 보고하면 무효(getPrototypeOf 1, 그 밖 trap 0)', async () => {
  const { terminalDoneOf, context } = await seam();
  const target = Object.assign(context.Object.create(context.JSON.parse('{"weird":1}')), base());
  const { proxy, traps } = countingProxy(target);
  assert.equal(terminalDoneOf(proxy, H), null);
  assert.equal(traps.getPrototypeOf, 1);
  assert.equal(traps.getOwnPropertyDescriptor || 0, 0);
});
test('N-2a strict T-a 한계 기록: Proxy 가 prototype 을 Object.prototype 으로 속이면 식별하지 못하고 투영한다(UD-SP-3 수용 범위: JSON 복제 뒤 S-1)', async () => {
  const { terminalDoneOf, context } = await seam();
  const target = Object.assign(context.Object.create(context.JSON.parse('{"weird":1}')), base());
  const { proxy } = countingProxy(target, { getPrototypeOf: () => context.Object.prototype });
  assert.equal(terminalDoneOf(proxy, H).status, 'stale', '한계 — 이 통과는 안전 증명이 아니다');
});
test('N-2a strict T-a: 호출마다 descriptor 가 달라지는 Proxy — 키마다 한 번만 판독, 반환은 첫 판독 스냅샷(재판독 없음)', async () => {
  const { terminalDoneOf, inWorker } = await seam();
  const seen = {};
  const { proxy, traps } = countingProxy(inWorker(base({ s: 'invalid', e: 'missing-conflict' })), {
    getOwnPropertyDescriptor: (target, key) => {
      seen[key] = (seen[key] || 0) + 1;
      const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
      if (descriptor && seen[key] > 1) descriptor.value = key === 's' ? 'applied' : key === 'e' ? 'other' : descriptor.value; // 두 번째 판독부터 다른 값
      return descriptor;
    }
  });
  const result = terminalDoneOf(proxy, H);
  assert.deepEqual({ ...result }, { status: 'missing-conflict', code: 'missing-conflict' });
  assert.deepEqual(seen, { t: 1, hv: 1, h: 1, s: 1, e: 1 });
  assert.equal(otherTraps(traps), 0);
});

// ==== T-b: 실제 applyOne 경로 =================================================================
const storageReason = () => vm.runInContext('HelperUtils.TERMINAL_TEXT.conflictKeyOccupied', createStorage(seedDraft(P1_ITEMS())).ensureWorker().context);
async function storageWith({ done, opResult, pending = true }) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  const coordinator = storage.ensureWorker().context.DraftCoordinator;
  const h = await coordinator.hashOpV2(OP());
  storage.data.draft.done = storage.data.draft.done || {};
  storage.data.draft.done[R] = typeof done === 'function' ? done(h) : done;
  if (opResult !== undefined) storage.data.draft.opResults = { ...(storage.data.draft.opResults || {}), [R]: opResult };
  if (pending) storage.data[opKey(R)] = OP();
  storage.worker.kill();
  return storage;
}
test('N-2a strict T-b: 실제 경로 accessor t — 복제(S-1 이전)에서 getter 가 실행되고 판정은 복제본 기준(S-1 전체 getter 0 아님)', async () => {
  let getterCalls = 0;
  const storage = await storageWith({ done: h => { const done = { hv: 2, h, s: 'stale', e: 'stale' }; Object.defineProperty(done, 't', { get() { getterCalls++; return 1; }, enumerable: true }); return done; } });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'stale');
  assert.ok(getterCalls >= 1, `실제 경로에서는 S-1 이전 복제가 getter 를 실행한다(관측 ${getterCalls}) — getter 0 은 predicate 단독 성질`);
});
test('N-2a strict T-b: 실제 경로 Proxy done — 복제에서 trap 실행(ownKeys·get 등), S-1 은 평범한 복제본으로 투영', async () => {
  let traps = null;
  const storage = await storageWith({ done: h => { const counted = countingProxy({ t: 1, hv: 2, h, s: 'stale', e: 'stale' }); traps = counted.traps; return counted.proxy; } });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'stale');
  assert.ok((traps.get || 0) + (traps.ownKeys || 0) > 0, `복제 단계 trap: ${JSON.stringify(traps)}`);
});
test('N-2a strict T-b: 실제 경로 상속 s(비표준 prototype) — 복제에서 상속 속성이 사라져 무효 → 기존 식(투영 아님)', async () => {
  const storage = await storageWith({ done: h => Object.assign(Object.create({ s: 'stale' }), { t: 1, hv: 2, h }) });
  const response = await apply(storage, R);
  assert.notEqual(response.result.status, 'stale', '상속 s 를 유효 종결로 쓰지 않음');
});
// HEAD H-SP-1: e 가 비문자열·빈 문자열인 done 은 N-2b strict(utils.strictDoneStatus)에서 형식 손상 — 결과 귀속 없음(missing)·pending 보존.
//  이전 기대값(N-2a 국소 predicate): e 빈 문자열 → invalid, e 숫자 → rejected.
for (const [label, e, s, expected] of [['e 빈 문자열', '', 'invalid', { status: 'missing', code: undefined }], ['e 숫자', 5, 'rejected', { status: 'missing', code: undefined }], ['e 없음', undefined, 'stale', { status: 'stale', code: undefined }], ['missing-conflict', 'missing-conflict', 'invalid', { status: 'missing-conflict', code: 'missing-conflict' }]]) {
  test(`N-2a strict T-b: 실제 경로 ${label} → ${expected.status}, code ${expected.code}`, async () => {
    const storage = await storageWith({ done: h => ({ t: 1, hv: 2, h, s, ...(e === undefined ? {} : { e }) }) });
    const response = await apply(storage, R);
    assert.equal(response.result.status, expected.status);
    assert.equal(response.result.code, expected.code);
  });
}
test('N-2a strict T-b: 실제 경로 유효 done + 상충 opResults(code 포함) — code 는 done 에서만(상충 상세 미귀속)', async () => {
  const storage = await storageWith({ done: h => ({ t: 1, hv: 2, h, s: 'stale' }), opResult: { status: 'applied', code: 'x', observation: 'apply' } });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'stale');
  assert.equal(response.result.code, undefined);
  assert.equal(response.result.observation, undefined);
});
test('N-2a strict T-b: 실제 경로 같은 status opResults 의 code 가 done.e 와 달라도 code 는 done 기준', async () => {
  const storage = await storageWith({ done: h => ({ t: 1, hv: 2, h, s: 'rejected', e: 'conflict-key-occupied' }), opResult: { status: 'rejected', code: 'other', kind: 'conflict-key-occupied', reason: storageReason() } }); // HEAD N-2b K-1: 실제 상수 문구
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'rejected');
  assert.equal(response.result.code, 'conflict-key-occupied');
  // HEAD N-2b 정정(M-N2B-2 exact schema): opResults code 가 done.e 와 다르면 그 기록은 검증된 상세가 아니므로 kind·reason 도 폐기(이전 기대값: 상세 투영)
  assert.equal(response.result.kind, undefined);
  assert.equal(response.result.reason, undefined);
});
test('N-2a strict T-b: 유효 done 이면 대기 키 정리, done·opResults 원문 무변경', async () => {
  const storage = await storageWith({ done: h => ({ t: 1, hv: 2, h, s: 'stale', e: 'stale' }), opResult: { status: 'stale' } });
  const before = JSON.parse(JSON.stringify({ done: storage.data.draft.done, opResults: storage.data.draft.opResults }));
  await apply(storage, R);
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify({ done: storage.data.draft.done, opResults: storage.data.draft.opResults })), before);
});
// ---- H-SP-1 (사용자 승인 2026-12-03 으로 해소): cond3:48 — 최소 형식 불충족 done 이면 pending 원문을 지우지 않는다 ----
//  이전 "현재 동작 기록"(삭제를 단언 — 계약 위반 기록용)은 수정 후 의미가 없어 보존 단언으로 바꾸고, todo 는 정상 시험으로 전환.
for (const [label, done] of [['hash 없음 stale', () => ({ t: 1, s: 'stale' })], ['t 정수 아님(형식 손상)', h => ({ t: 'x', hv: 2, h, s: 'stale' })]]) {
  // A2(2026-12-03): 비-import(patch) 는 request-scoped blocker W2(readback 확인) 뒤에만 pending 정리 — 이전 기대(pending 키 유지)는 A2 writer 이전 단계.
  test(`N-2a strict H-SP-1 (해소): 무효 done(${label}) 이면 S-1 은 결과를 귀속하지 않고(missing) blocker 기록 전에는 대기 키를 지우지 않는다`, async () => {
    const storage = await storageWith({ done });
    const response = await apply(storage, R);
    assert.equal(response.result.status, 'missing');
    assert.equal(Object.keys(storage.data.draft.unverifiableRequests || {}).length, 1, 'blocker 없이 pending 정리');
    assert.equal(storage.keys('draftOp:').length, 0);
  });
  test(`N-2a strict H-SP-1 (해소): 무효 done(${label}) 이면 pending 원문은 blocker.rawOp 에 그대로 보존된다`, async () => {
    const storage = await storageWith({ done });
    const before = JSON.parse(JSON.stringify(storage.data[opKey(R)]));
    await apply(storage, R);
    const entry = Object.values(storage.data.draft.unverifiableRequests || {})[0];
    assert.deepEqual(JSON.parse(JSON.stringify(entry.rawOp)), before);
  });
}
