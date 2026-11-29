// P0-a — SRV1(storage-record:v1) 순수 codec 시험: 권위 fixture v1.0.0 독립 runner + API 계약 + canon:v1 회귀.
// 근거: 원자 설계 v3.4(SRV1 종료본), P0-a 설계 v1~v4.1, tests/fixtures/srv1/SPEC-v1.md.
// runner 는 fixture 생성기·설계 참조 인코더를 사용하지 않는다. spec 을 codec realm 에서 직접 재구성하고 제품 HelperUtils.srv1 만 호출한다.
// fixture·기대값은 시험 통과를 위해 수정하지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
const FIXTURE_PATH = path.join(ROOT, 'tests', 'fixtures', 'srv1', 'srv1-golden-fixture-v1.0.0.json');
const FIXTURE_SHA256 = '9b60b42f1fe8dd1de48634b0cd2b83b5675bdfc59f07086d2aa2302fb027a110'; // LF 정규화 후
const ERROR_CODES = ['unsupported-type', 'non-finite-number', 'cycle', 'too-deep', 'read-error', 'non-plain-object', 'non-plain-array', 'symbol-key', 'array-extra-key', 'array-hole', 'accessor', 'non-enumerable', 'internal-error'];
const TAGS = ['null', 'true', 'false', 'undefined', 'bigint', 'function', 'symbolValue', 'num', 'str', 'arr', 'obj', 'crossRealm', 'builtin', 'nest', 'dag', 'selfCycle', 'cycleThroughArrays', 'cycleDeep', 'proxy', 'domainV21'];
const TRAPS = ['getPrototypeOf', 'ownKeys', 'getOwnPropertyDescriptor', 'get', 'has'];
const INDEX_KEY = /^(0|[1-9][0-9]*)$/;

// ---- 제품 utils.js 를 독립 realm 에 적재 -----------------------------------------------------------
function loadRealm() {
  const context = vm.createContext({});
  context.self = context;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'shared', 'utils.js'), 'utf8'), context, { filename: 'shared/utils.js' });
  return context;
}
const realm = loadRealm();
const U = realm.HelperUtils;
const SRV1 = U.srv1;

// ---- exact-key 검사(Reflect.ownKeys + descriptor) ------------------------------------------------
function ownDataKeys(value) {
  const keys = Reflect.ownKeys(value);
  for (const key of keys) {
    assert.equal(typeof key, 'string', `symbol key 존재: ${String(key)}`);
    const d = Object.getOwnPropertyDescriptor(value, key);
    assert.ok('value' in d, `accessor: ${key}`);
    assert.ok(d.enumerable, `비열거: ${key}`);
  }
  return keys;
}
function assertExactKeys(value, expected, label) {
  assert.deepEqual([...ownDataKeys(value)].sort(), [...expected].sort(), `${label} exact-key`);
}

// ---- fixture 읽기·구조 검증 -----------------------------------------------------------------------
const fixtureText = fs.readFileSync(FIXTURE_PATH, 'utf8');
const fixture = JSON.parse(fixtureText);
function validateSpec(spec, where) {
  assert.ok(spec !== null && typeof spec === 'object' && !Array.isArray(spec), `${where}: spec 객체`);
  const t = spec.t;
  assert.ok(TAGS.includes(t), `${where}: 허용 밖 tag ${t}`);
  const allowed = {
    null: [], true: [], false: [], undefined: [], bigint: [], function: [], symbolValue: [],
    num: ['v'], str: ['v'], arr: ['items', 'deleteIndex', 'extra', 'nonEnum', 'nonEnumIndex', 'accessorIndex'],
    obj: ['proto', 'props', 'nonEnum', 'accessors', 'symbols'], crossRealm: ['js'], builtin: ['name'], nest: ['n', 'kind', 'leaf'],
    dag: ['keys', 'shared'], selfCycle: ['props', 'selfKey'], cycleThroughArrays: [], cycleDeep: ['depth'], proxy: ['target', 'throwTrap'], domainV21: []
  }[t];
  for (const key of ownDataKeys(spec)) if (key !== 't') assert.ok(allowed.includes(key), `${where}: ${t} 허용 밖 필드 ${key}`);
  const req = { num: ['v'], str: ['v'], arr: ['items'], crossRealm: ['js'], builtin: ['name'], nest: ['n', 'kind', 'leaf'], dag: ['keys', 'shared'], selfCycle: ['props', 'selfKey'], cycleDeep: ['depth'], proxy: ['target', 'throwTrap'] }[t] || [];
  for (const key of req) assert.ok(Object.prototype.hasOwnProperty.call(spec, key), `${where}: ${t} 필수 ${key}`);
  const intList = (list, max, label) => { assert.ok(Array.isArray(list), label); assert.equal(new Set(list).size, list.length, `${label} 중복`); for (const i of list) assert.ok(Number.isInteger(i) && i >= 0 && i < max, `${label} 범위`); };
  switch (t) {
    case 'num': assert.ok((typeof spec.v === 'number' && Number.isFinite(spec.v)) || ['NaN', 'Infinity', '-0'].includes(spec.v), `${where}: num v`); break;
    case 'str': assert.equal(typeof spec.v, 'string', `${where}: str v`); break;
    case 'arr': {
      assert.ok(Array.isArray(spec.items), `${where}: items`);
      spec.items.forEach((s, i) => validateSpec(s, `${where}.items[${i}]`));
      const lists = ['deleteIndex', 'nonEnumIndex', 'accessorIndex'].filter(k => k in spec);
      for (const k of lists) intList(spec[k], spec.items.length, `${where}.${k}`);
      const all = lists.flatMap(k => spec[k]);
      assert.equal(new Set(all).size, all.length, `${where}: index 목록 간 상충`);
      const keyed = [...Object.keys(spec.extra || {}), ...Object.keys(spec.nonEnum || {})];
      assert.equal(new Set(keyed).size, keyed.length, `${where}: extra/nonEnum key 중복`);
      for (const k of keyed) { assert.notEqual(k, 'length', `${where}: length 예약`); assert.ok(!INDEX_KEY.test(k), `${where}: index 형태 key ${k}`); }
      for (const [k, s] of Object.entries({ ...(spec.extra || {}), ...(spec.nonEnum || {}) })) validateSpec(s, `${where}.${k}`);
      break;
    }
    case 'obj': {
      if ('proto' in spec) assert.ok(['object', 'null', 'user', 'userNullBased'].includes(spec.proto), `${where}: proto`);
      const props = spec.props || [], nonEnum = spec.nonEnum || [], accessors = spec.accessors || [];
      const keys = [...props.map(p => p[0]), ...nonEnum.map(p => p[0]), ...accessors];
      for (const k of keys) assert.equal(typeof k, 'string', `${where}: key 문자열`);
      assert.equal(new Set(keys).size, keys.length, `${where}: obj key 중복`);
      for (const [k, s] of [...props, ...nonEnum]) validateSpec(s, `${where}.${k}`);
      if ('symbols' in spec) assert.ok(Number.isInteger(spec.symbols) && spec.symbols >= 0, `${where}: symbols`);
      break;
    }
    case 'crossRealm': assert.ok(['({ a: 1, b: [2] })', '[1]'].includes(spec.js), `${where}: crossRealm 허용 밖`); break;
    case 'builtin': assert.ok(['Date', 'Map', 'Uint8Array'].includes(spec.name), `${where}: builtin`); break;
    case 'nest': assert.ok(Number.isInteger(spec.n) && spec.n >= 0 && ['a', 'o', 'alt'].includes(spec.kind), `${where}: nest`); validateSpec(spec.leaf, `${where}.leaf`); break;
    case 'dag': assert.ok(Array.isArray(spec.keys) && spec.keys.every(k => typeof k === 'string'), `${where}: dag keys`); validateSpec(spec.shared, `${where}.shared`); break;
    case 'selfCycle': assert.equal(typeof spec.selfKey, 'string'); for (const [k, s] of spec.props) validateSpec(s, `${where}.${k}`); break;
    case 'cycleDeep': assert.ok(Number.isInteger(spec.depth) && spec.depth >= 1, `${where}: depth`); break;
    case 'proxy': assert.ok(['ownKeys', 'getPrototypeOf'].includes(spec.throwTrap), `${where}: throwTrap`); validateSpec(spec.target, `${where}.target`); break;
    default: break;
  }
}

// ---- spec → codec realm 값 (defineProperty 구성, 문자열 평가 없음) --------------------------------
const R = {
  Object: vm.runInContext('Object', realm), Array: vm.runInContext('Array', realm), Reflect: vm.runInContext('Reflect', realm),
  Proxy: vm.runInContext('Proxy', realm), Symbol: vm.runInContext('Symbol', realm), Date: vm.runInContext('Date', realm),
  Map: vm.runInContext('Map', realm), Uint8Array: vm.runInContext('Uint8Array', realm), BigInt: vm.runInContext('BigInt', realm),
  newObject: () => vm.runInContext('({})', realm), newArray: () => vm.runInContext('[]', realm), fn: vm.runInContext('(() => 1)', realm)
};
const foreign = vm.createContext({});
const CROSS_REALM = { '({ a: 1, b: [2] })': () => vm.runInContext('({ a: 1, b: [2] })', foreign), '[1]': () => vm.runInContext('[1]', foreign) };
function build(spec, ctx) {
  const def = (target, key, value, enumerable = true) => R.Object.defineProperty(target, key, { value, enumerable, writable: true, configurable: true });
  const accessor = (target, key) => R.Object.defineProperty(target, key, { get() { ctx.getterCalls++; throw new Error('getter executed'); }, enumerable: true, configurable: true });
  switch (spec.t) {
    case 'null': return null;
    case 'true': return true;
    case 'false': return false;
    case 'undefined': return undefined;
    case 'bigint': return R.BigInt(1);
    case 'function': return R.fn;
    case 'symbolValue': return R.Symbol('x');
    case 'num': return spec.v === 'NaN' ? NaN : spec.v === 'Infinity' ? Infinity : spec.v === '-0' ? -0 : spec.v;
    case 'str': return spec.v;
    case 'arr': {
      const a = R.newArray();
      spec.items.forEach((s, i) => def(a, String(i), build(s, ctx)));
      for (const i of spec.deleteIndex || []) delete a[i];
      for (const [k, s] of Object.entries(spec.extra || {})) def(a, k, build(s, ctx));
      for (const [k, s] of Object.entries(spec.nonEnum || {})) def(a, k, build(s, ctx), false);
      for (const i of spec.nonEnumIndex || []) R.Object.defineProperty(a, String(i), { enumerable: false });
      for (const i of spec.accessorIndex || []) accessor(a, String(i));
      return a;
    }
    case 'obj': {
      const proto = { object: R.Object.prototype, null: null, user: (() => { const p = R.newObject(); def(p, 'inherited', 1); return p; })(), userNullBased: R.Object.create(null) }[spec.proto || 'object'];
      const o = R.Object.create(proto);
      for (const [k, s] of spec.props || []) def(o, k, build(s, ctx));
      for (const [k, s] of spec.nonEnum || []) def(o, k, build(s, ctx), false);
      for (const k of spec.accessors || []) accessor(o, k);
      for (let i = 0; i < (spec.symbols || 0); i++) def(o, R.Symbol('s' + i), i);
      return o;
    }
    case 'crossRealm': return CROSS_REALM[spec.js]();
    case 'builtin': return spec.name === 'Date' ? new R.Date(0) : spec.name === 'Map' ? new R.Map() : new R.Uint8Array(1);
    case 'nest': {
      let v = build(spec.leaf, ctx);
      for (let i = 0; i < spec.n; i++) {
        if (spec.kind === 'a' || (spec.kind === 'alt' && i % 2 === 0)) { const a = R.newArray(); def(a, '0', v); v = a; }
        else { const o = R.newObject(); def(o, 'k', v); v = o; }
      }
      return v;
    }
    case 'dag': { const shared = build(spec.shared, ctx); const o = R.newObject(); for (const k of spec.keys) def(o, k, shared); return o; }
    case 'selfCycle': { const o = R.newObject(); for (const [k, s] of spec.props) def(o, k, build(s, ctx)); def(o, spec.selfKey, o); return o; }
    case 'cycleThroughArrays': { const r = R.newArray(); const a1 = R.newArray(); const a2 = R.newArray(); def(r, '0', a1); def(a1, '0', a2); def(a2, '0', r); return r; }
    case 'cycleDeep': { const root = R.newObject(); let cur = root; for (let i = 0; i < spec.depth; i++) { const next = R.newObject(); def(cur, 'k', next); cur = next; } def(cur, 'back', root); return root; }
    case 'proxy': {
      const target = build(spec.target, ctx);
      const handler = R.newObject();
      for (const name of TRAPS) def(handler, name, (...args) => { ctx.traps[name] = (ctx.traps[name] || 0) + 1; if (name === spec.throwTrap) throw new Error('trap'); return R.Reflect[name](...args); });
      return new R.Proxy(target, handler);
    }
    case 'domainV21': {
      const o = R.newObject();
      def(o, 'domain', 'request-unverifiable-id:v1'); def(o, 'opType', 'patch'); def(o, 'sourceRequestId', 'r1-a-1');
      def(o, 'sourceRequestDigest', ctx.v20digest); def(o, 'reason', 'request-replay-unverifiable');
      return o;
    }
    default: throw new Error('unknown tag ' + spec.t);
  }
}
const newCtx = v20digest => ({ getterCalls: 0, traps: {}, v20digest });

// ==== fixture 구조 =================================================================================
test('SRV1 fixture: 파일 SHA(LF 정규화)·version·최상위 exact-key', () => {
  assert.equal(crypto.createHash('sha256').update(fixtureText.replace(/\r\n/g, '\n'), 'utf8').digest('hex'), FIXTURE_SHA256);
  assertExactKeys(fixture, ['name', 'version', 'policy', 'generatedFrom', 'accept', 'reject'], 'fixture');
  assert.equal(fixture.name, 'srv1-golden');
  assert.equal(fixture.version, '1.0.0');
  assert.equal(fixture.accept.length, 31);
  assert.equal(fixture.reject.length, 36);
});
test('SRV1 fixture: 항목 exact-key·ID 유일·spec SPEC-v1 schema', () => {
  const ids = [...fixture.accept, ...fixture.reject].map(e => e.id);
  assert.equal(new Set(ids).size, 67);
  for (const e of fixture.accept) {
    assert.match(e.id, /^V\d{2}$/);
    assertExactKeys(e, e.id === 'V21' ? ['id', 'input', 'spec', 'srv1', 'utf8Bytes', 'utf8Hex', 'digest', 'blockerId'] : ['id', 'input', 'spec', 'srv1', 'utf8Bytes', 'utf8Hex', 'digest'], e.id);
    validateSpec(e.spec, e.id);
  }
  for (const e of fixture.reject) {
    assert.match(e.id, /^R\d{2}b?$/);
    assertExactKeys(e, 'expect' in e ? ['id', 'input', 'spec', 'code', 'expect'] : ['id', 'input', 'spec', 'code'], e.id);
    assert.ok(ERROR_CODES.includes(e.code) && e.code !== 'internal-error', `${e.id} code`);
    validateSpec(e.spec, e.id);
    if (e.expect) {
      for (const k of ownDataKeys(e.expect)) assert.ok(['getterCalls', 'traps'].includes(k), `${e.id} expect key ${k}`);
      if ('getterCalls' in e.expect) assert.equal(e.expect.getterCalls, 0);
      if (e.expect.traps) for (const k of ownDataKeys(e.expect.traps)) { assert.ok(TRAPS.includes(k), `${e.id} trap ${k}`); assert.ok(Number.isSafeInteger(e.expect.traps[k]) && e.expect.traps[k] >= 0); }
    }
  }
});

// ==== API 계약 =====================================================================================
test('SRV1 API: HelperUtils.srv1 exact-key·동결, ERROR_CODES 정확히 13종·순서·동결', () => {
  assert.ok(SRV1, 'HelperUtils.srv1 없음');
  assertExactKeys(SRV1, ['encode', 'bytes', 'digest', 'ERROR_CODES'], 'srv1');
  assert.ok(Object.isFrozen(SRV1));
  for (const f of ['encode', 'bytes', 'digest']) assert.equal(typeof SRV1[f], 'function');
  assert.ok(Array.isArray(SRV1.ERROR_CODES) || R.Array.isArray(SRV1.ERROR_CODES));
  assert.ok(Object.isFrozen(SRV1.ERROR_CODES));
  assert.deepEqual([...SRV1.ERROR_CODES], ERROR_CODES);
});

// ==== accept 31 ====================================================================================
const v20 = fixture.accept.find(e => e.id === 'V20');
function checkAccept(e, v20digest) {
  const ctx = newCtx(v20digest);
  const value = build(e.spec, ctx);
  const enc = SRV1.encode(value);
  assertExactKeys(enc, ['ok', 'text', 'byteLength'], `${e.id} encode`);
  assert.ok(Object.isFrozen(enc));
  assert.equal(enc.ok, true);
  assert.equal(enc.text, e.srv1, `${e.id} srv1`);
  assert.equal(enc.byteLength, e.utf8Bytes, `${e.id} byteLength`);
  assert.equal(Buffer.from(new TextEncoder().encode(enc.text)).toString('hex'), e.utf8Hex, `${e.id} TextEncoder`);
  const by = SRV1.bytes(value);
  assertExactKeys(by, ['ok', 'bytes'], `${e.id} bytes`);
  assert.ok(Object.isFrozen(by));
  assert.equal(Buffer.from(by.bytes).toString('hex'), e.utf8Hex, `${e.id} bytes hex`);
  const dg = SRV1.digest(value);
  assertExactKeys(dg, ['ok', 'digest'], `${e.id} digest`);
  assert.ok(Object.isFrozen(dg));
  assert.equal(dg.digest, e.digest, `${e.id} digest`);
  assert.match(dg.digest, /^s256:[A-Za-z0-9_-]{43}$/);
  assert.equal(ctx.getterCalls, 0);
  // 결정성(비 Proxy)
  assert.equal(SRV1.encode(value).text, enc.text);
  return dg.digest;
}
test('SRV1 accept: V20 → V21 결속(V20 검증 성공 후 V21 구성, blockerId)', () => {
  const v20digest = checkAccept(v20, null);
  const v21 = fixture.accept.find(e => e.id === 'V21');
  const d21 = checkAccept(v21, v20digest);
  assert.equal('request-unverifiable:v1:' + d21.slice(5), v21.blockerId);
});
for (const e of fixture.accept.filter(x => x.id !== 'V20' && x.id !== 'V21')) {
  test(`SRV1 accept ${e.id}: ${e.input}`, () => { checkAccept(e, null); });
}

// ==== reject 36 ====================================================================================
for (const e of fixture.reject) {
  test(`SRV1 reject ${e.id}: ${e.input} → ${e.code}`, () => {
    for (const fn of ['encode', 'bytes', 'digest']) {
      const ctx = newCtx(null);
      const value = build(e.spec, ctx);
      let result;
      assert.doesNotThrow(() => { result = SRV1[fn](value); }, `${e.id} ${fn} throw`);
      assertExactKeys(result, ['ok', 'code'], `${e.id} ${fn}`);
      assert.ok(Object.isFrozen(result));
      assert.equal(result.ok, false);
      assert.equal(result.code, e.code, `${e.id} ${fn} code`);
      if (e.expect && 'getterCalls' in e.expect) assert.equal(ctx.getterCalls, e.expect.getterCalls, `${e.id} ${fn} getter`);
      if (e.expect?.traps) {
        for (const [name, n] of Object.entries(e.expect.traps)) assert.equal(ctx.traps[name] || 0, n, `${e.id} ${fn} trap ${name}`);
        for (const name of Object.keys(ctx.traps)) assert.ok(name in e.expect.traps, `${e.id} ${fn} 기대 밖 trap ${name}`);
      }
    }
  });
}

// ==== bytes 격리 ===================================================================================
test('SRV1 bytes: 매 호출 새 Uint8Array, 반환값 변경 후 재호출·digest·encode 불변', () => {
  const e = fixture.accept.find(x => x.id === 'V16');
  const value = build(e.spec, newCtx(null));
  const a = SRV1.bytes(value);
  const b = SRV1.bytes(value);
  assert.notEqual(a.bytes, b.bytes);
  assert.equal(Object.prototype.toString.call(a.bytes), '[object Uint8Array]');
  a.bytes.fill(0);
  assert.equal(Buffer.from(SRV1.bytes(value).bytes).toString('hex'), e.utf8Hex);
  assert.equal(SRV1.digest(value).digest, e.digest);
  assert.equal(SRV1.encode(value).text, e.srv1);
});

// ==== canon:v1 회귀 ================================================================================
test('canon:v1 회귀: canon·canonDigestSync 출력이 SRV1 과 독립이며 기존 값 그대로', () => {
  // 기존 canon 규칙(lone surrogate 거부, 키 정렬 JSON, prefix + "\n") 의 대표 값
  assert.equal(U.canon({ b: 1, a: [true, null, 'x'] }), '{"a":[true,null,"x"],"b":1}');
  assert.equal(U.canon(-0), '0');
  assert.throws(() => U.canon('\uD800'), e => e?.canonCode === 'lone-surrogate');
  const expected = 's256:' + crypto.createHash('sha256').update('op:v1\n{"a":1}', 'utf8').digest('base64url');
  assert.equal(U.canonDigestSync('op:v1', { a: 1 }), expected);
  // SRV1 은 canon 의 alias 가 아님
  assert.notEqual(SRV1.encode(vm.runInContext('({ a: 1 })', realm)).text, U.canon({ a: 1 }));
});
