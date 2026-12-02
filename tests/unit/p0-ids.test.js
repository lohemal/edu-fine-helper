// P0 ID 순수 함수 시험 — sourceRequestDigest·blockerId·rejectionId (저장소 쓰기·blocker 생성·삭제·UI 없음).
// 근거: 확정 계약 cond3:48(비-import sourceRequestDigest·blockerId), cond3:54·:56(import sourceRequestDigest·rejectionId, prefix 정상 ID 금지),
//  P0-a′ ID 설계(p0a-prime-id-design.md §1~§2.3)와 Codex 검토 M-P0AP-1(domain↔op.type 결속)·M-P0AP-2(rejectionId 입력 exact).
// golden vector: p0a-prime-vector-candidates.json(SHA-256 7f938ab54828c645…) — Codex 가 제품 codec 으로 독립 재계산해 일치 확인한 값.
// 추가 독립 경로: 기대 ID 를 제품 srv1.encode 원문 + node:crypto SHA-256·base64url 로 다시 계산해 비교(제품 digest 경로와 별개).
// 합성 데이터만 사용한다. codec(SRV1 v1.0.0)·fixture 는 수정하지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
function loadRealm() {
  const context = vm.createContext({});
  context.self = context;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'shared', 'utils.js'), 'utf8'), context, { filename: 'shared/utils.js' });
  return context;
}
const realm = loadRealm();
const U = realm.HelperUtils;
// codec realm 에서 입력 구성(P-A): JSON 원문을 그 realm 의 JSON.parse 로 만든다.
const inRealm = value => vm.runInContext(`JSON.parse(${JSON.stringify(JSON.stringify(value))})`, realm);
const b64url = buffer => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const independentHash = value => { const enc = U.srv1.encode(inRealm(value)); assert.equal(enc.ok, true); return b64url(crypto.createHash('sha256').update(enc.text, 'utf8').digest()); };

const RAW_PATCH = { type: 'patch', source: 'editor', requestId: 'r1-mih3k2a0-1b2c3d4e-0000-4000-8000-000000000001', createdAt: '2026-11-29T00:00:00.000Z', baseSeq: 3, changes: [{ id: 'p1', item: { name: '복사용지 A4', quantity: 2, totalPrice: 24000, option: 'EA' }, baseRev: 1 }] };
const RAW_PATCH_PHASE1 = { ...RAW_PATCH, phase1: { hv: 2, h: 's256:' + 'A'.repeat(43) } };
const RAW_IMPORT = { type: 'import', source: 'popup', mall: 'G마켓', baseSeq: 0, items: [{ name: '테스트', quantity: 1, totalPrice: 1000 }], requestId: 'r1-mih3k2a0-1b2c3d4e-0000-4000-8000-000000000002', createdAt: '2026-11-29T00:00:00.000Z' };
const V = {
  srdNonImport: 's256:GkYL20fElnsy5mlsein7PNhOi7FuWSzmA4U5iMfyouI',
  srdNonImportWithPhase1: 's256:ggynInPkGDjeSpKf6PmvuTkh-S_9Owc666MAu884HKk',
  srdImport: 's256:Jm1c3u7jVBTxHqkLRqcxRs6h7M9C9DNsljv1tvWZQvE',
  blockerId: 'request-unverifiable:v1:GHdfxRkejOMz1bjyxE9eC5R0LNGb1vCDXSf6ys0Ngok',
  rejection: {
    'request-unreadable': 'import-reject:v1:4EGK_ww36TAjyBbWM2G1j0TQQJejx-QJ6zzWFwjeRpo',
    'request-id-reused': 'import-reject:v1:MCafT1JYB4vwpSHj5-m5c3ACowzX_-sOGjiflr3W3tY',
    'request-expired': 'import-reject:v1:SnsskAMTspkfjcpOG-NVEKc4l-snv6O9or-9NZ2xAa0',
    'request-replay-unverifiable': 'import-reject:v1:3UEF_W-e6k4Q__mwOL16gIXhdHXRq02Z0EIXYXCr7Xw'
  }
};
const NON_IMPORT = ['patch', 'resolve', 'legacy-apply', 'legacy-ack', 'restore-backup'];
const REJECT_CODES = ['request-unreadable', 'request-id-reused', 'request-expired', 'request-replay-unverifiable'];
const DIGEST_RE = /^s256:[A-Za-z0-9_-]{43}$/;
const P = () => U.p0ids;
const blockerInput = (over = {}) => inRealm({ opType: 'patch', sourceRequestId: RAW_PATCH.requestId, sourceRequestDigest: V.srdNonImport, reason: 'request-replay-unverifiable', ...over });
const rejectionInput = (over = {}) => inRealm({ sourceRequestId: RAW_IMPORT.requestId, sourceRequestDigest: V.srdImport, code: 'request-replay-unverifiable', ...over });
const plain = value => JSON.parse(JSON.stringify(value));

// ==== API 형태 =====================================================================================
test('P0-ID API: HelperUtils.p0ids 는 동결, 정확히 세 함수와 상수(접두·도메인)만 노출', () => {
  assert.ok(P(), 'p0ids 없음');
  assert.ok(Object.isFrozen(P()));
  assert.deepEqual(Object.keys(P()).sort(), ['DOMAINS', 'PREFIXES', 'blockerId', 'rejectionId', 'sourceRequestDigest']);
  assert.deepEqual(plain(P().PREFIXES), { blocker: 'request-unverifiable:v1:', rejection: 'import-reject:v1:' });
  assert.deepEqual(plain(P().DOMAINS), { nonImportSource: 'request-unverifiable-source:v1', importSource: 'import-reject-source:v1', blockerId: 'request-unverifiable-id:v1', rejectionId: 'import-reject-id:v1' });
  assert.ok(Object.isFrozen(P().PREFIXES) && Object.isFrozen(P().DOMAINS));
});

// ==== sourceRequestDigest ==========================================================================
test('P0-ID sourceRequestDigest: golden vector — 비-import(patch)·import, 결과 exact {ok,digest}·동결', () => {
  const a = P().sourceRequestDigest(inRealm(RAW_PATCH));
  assert.deepEqual(plain(a), { ok: true, digest: V.srdNonImport });
  assert.ok(Object.isFrozen(a));
  assert.deepEqual(plain(P().sourceRequestDigest(inRealm(RAW_IMPORT))), { ok: true, digest: V.srdImport });
  assert.equal(V.srdNonImport, 's256:' + independentHash({ domain: 'request-unverifiable-source:v1', op: RAW_PATCH }));
  assert.equal(V.srdImport, 's256:' + independentHash({ domain: 'import-reject-source:v1', op: RAW_IMPORT }));
});
test('P0-ID sourceRequestDigest (M-P0AP-1): domain 은 rawOp.type 으로 함수 안에서 결정 — import 는 import domain, 비-import 5종은 비-import domain', () => {
  for (const type of NON_IMPORT) {
    const op = { ...RAW_PATCH, type };
    const r = P().sourceRequestDigest(inRealm(op));
    assert.equal(r.ok, true, type);
    assert.equal(r.digest, 's256:' + independentHash({ domain: 'request-unverifiable-source:v1', op }), type);
    assert.notEqual(r.digest, 's256:' + independentHash({ domain: 'import-reject-source:v1', op }), type);
  }
  const imp = P().sourceRequestDigest(inRealm(RAW_IMPORT));
  assert.notEqual(imp.digest, 's256:' + independentHash({ domain: 'request-unverifiable-source:v1', op: RAW_IMPORT }));
});
test('P0-ID sourceRequestDigest: type 없음·알 수 없는 type·비문자열·accessor type·비객체 → {ok:false, code:invalid-input}(getter 미실행)', () => {
  const bad = [inRealm({ ...RAW_PATCH, type: 'unknown' }), inRealm({ source: 'x' }), inRealm({ ...RAW_PATCH, type: 3 }), null, 'patch', 7, inRealm([RAW_PATCH])];
  for (const value of bad) assert.deepEqual(plain(P().sourceRequestDigest(value)), { ok: false, code: 'invalid-input' });
  let calls = 0;
  const acc = inRealm(RAW_PATCH);
  delete acc.type;
  vm.runInContext('(o, f) => Object.defineProperty(o, "type", { get: f, enumerable: true })', realm)(acc, () => { calls++; return 'patch'; });
  assert.deepEqual(plain(P().sourceRequestDigest(acc)), { ok: false, code: 'invalid-input' });
  assert.equal(calls, 0);
});
test('P0-ID sourceRequestDigest: SRV1 수용 밖 rawOp(NaN·undefined 값·교차 realm) → SRV1 code 그대로 fail-closed(임의 값 대체 없음)', () => {
  const nan = inRealm(RAW_PATCH); nan.baseSeq = NaN;
  assert.deepEqual(plain(P().sourceRequestDigest(nan)), { ok: false, code: 'non-finite-number' });
  const undef = inRealm(RAW_PATCH); undef.extra = undefined;
  assert.deepEqual(plain(P().sourceRequestDigest(undef)), { ok: false, code: 'unsupported-type' });
  const foreign = { ...RAW_PATCH }; // 시험 realm 객체(codec realm 밖)
  const r = P().sourceRequestDigest(foreign);
  assert.equal(r.ok, false);
  assert.ok(U.srv1.ERROR_CODES.includes(r.code) || r.code === 'invalid-input', r.code);
});
test('P0-ID GAP-12 결정성: 같은 rawOp 반복·키 삽입 순서 무관 동일, phase1 유무는 digest 를 바꾼다(계약 문언 rawOp 그대로 — writer 사용 전 결정 필요)', () => {
  const first = P().sourceRequestDigest(inRealm(RAW_PATCH)).digest;
  for (let i = 0; i < 5; i++) assert.equal(P().sourceRequestDigest(inRealm(RAW_PATCH)).digest, first);
  const reordered = Object.fromEntries(Object.entries(RAW_PATCH).reverse());
  assert.equal(P().sourceRequestDigest(inRealm(reordered)).digest, first);
  const withPhase1 = P().sourceRequestDigest(inRealm(RAW_PATCH_PHASE1)).digest;
  assert.equal(withPhase1, V.srdNonImportWithPhase1);
  assert.notEqual(withPhase1, first);
});

// ==== blockerId ====================================================================================
test('P0-ID blockerId: golden vector, 출력 형식 request-unverifiable:v1:+43, 결과 exact {ok,id}·동결', () => {
  const r = P().blockerId(blockerInput());
  assert.deepEqual(plain(r), { ok: true, id: V.blockerId });
  assert.ok(Object.isFrozen(r));
  assert.match(r.id, /^request-unverifiable:v1:[A-Za-z0-9_-]{43}$/);
  assert.equal(r.id, 'request-unverifiable:v1:' + independentHash({ domain: 'request-unverifiable-id:v1', opType: 'patch', sourceRequestId: RAW_PATCH.requestId, sourceRequestDigest: V.srdNonImport, reason: 'request-replay-unverifiable' }));
});
test('P0-ID blockerId: 비-import 5종 각각 성공·서로 다름, import·알 수 없는 opType 거부', () => {
  const ids = NON_IMPORT.map(opType => P().blockerId(blockerInput({ opType })));
  assert.ok(ids.every(r => r.ok));
  assert.equal(new Set(ids.map(r => r.id)).size, NON_IMPORT.length);
  for (const opType of ['import', 'request-unverifiable-discard', '', 'Patch']) assert.deepEqual(plain(P().blockerId(blockerInput({ opType }))), { ok: false, code: 'invalid-input' }, opType);
});
test('P0-ID blockerId: 입력 exact-key·타입 — 누락·초과·비문자열·빈 ID·digest 형식·reason 불일치·예약 prefix ID·accessor → invalid-input', () => {
  const cases = [
    (() => { const v = blockerInput(); delete v.reason; return v; })(),
    blockerInput({ extra: 1 }),
    blockerInput({ domain: 'request-unverifiable-id:v1' }),
    blockerInput({ sourceRequestId: '' }),
    blockerInput({ sourceRequestId: 5 }),
    blockerInput({ sourceRequestDigest: V.srdNonImport.slice(0, -1) }),
    blockerInput({ sourceRequestDigest: V.srdNonImport.replace('s256:', 's257:') }),
    blockerInput({ sourceRequestDigest: V.srdNonImport + '=' }),
    blockerInput({ reason: 'request-expired' }),
    blockerInput({ sourceRequestId: 'import-reject:v1:abc' }),
    blockerInput({ sourceRequestId: 'request-unverifiable:v1:abc' }),
    null, inRealm([]), { ...plain(blockerInput()) } // 시험 realm 평범 객체 — codec realm 밖은 거부
  ];
  for (const [index, value] of cases.entries()) assert.deepEqual(plain(P().blockerId(value)), { ok: false, code: 'invalid-input' }, `case ${index}`);
  let calls = 0;
  const acc = blockerInput(); delete acc.reason;
  vm.runInContext('(o, f) => Object.defineProperty(o, "reason", { get: f, enumerable: true })', realm)(acc, () => { calls++; return 'request-replay-unverifiable'; });
  assert.deepEqual(plain(P().blockerId(acc)), { ok: false, code: 'invalid-input' });
  assert.equal(calls, 0);
});

// ==== rejectionId ==================================================================================
test('P0-ID rejectionId: golden vector 4 code, 출력 형식 import-reject:v1:+43, 결과 exact {ok,id}·동결', () => {
  for (const code of REJECT_CODES) {
    const r = P().rejectionId(rejectionInput({ code }));
    assert.deepEqual(plain(r), { ok: true, id: V.rejection[code] }, code);
    assert.ok(Object.isFrozen(r));
    assert.equal(r.id, 'import-reject:v1:' + independentHash({ domain: 'import-reject-id:v1', sourceRequestId: RAW_IMPORT.requestId, sourceRequestDigest: V.srdImport, code }), code);
  }
});
test('P0-ID rejectionId (M-P0AP-2): 입력 exact-key·타입 — sourceRequestId 비어 있지 않은 문자열·예약 prefix 금지, digest 형식, code 4종, 초과·누락·accessor → invalid-input', () => {
  const cases = [
    (() => { const v = rejectionInput(); delete v.code; return v; })(),
    rejectionInput({ extra: 1 }),
    rejectionInput({ domain: 'import-reject-id:v1' }),
    rejectionInput({ sourceRequestId: '' }),
    rejectionInput({ sourceRequestId: null }),
    rejectionInput({ sourceRequestId: 'import-reject:v1:x' }),
    rejectionInput({ sourceRequestId: 'request-unverifiable:v1:x' }),
    rejectionInput({ sourceRequestDigest: 'sha:' + 'A'.repeat(43) }),
    rejectionInput({ sourceRequestDigest: 's256:' + 'A'.repeat(42) + '+' }),
    rejectionInput({ code: 'request-replay-unverifiable ' }),
    rejectionInput({ code: 'invalid-payload' }),
    null, { ...plain(rejectionInput()) }
  ];
  for (const [index, value] of cases.entries()) assert.deepEqual(plain(P().rejectionId(value)), { ok: false, code: 'invalid-input' }, `case ${index}`);
  let calls = 0;
  const acc = rejectionInput(); delete acc.code;
  vm.runInContext('(o, f) => Object.defineProperty(o, "code", { get: f, enumerable: true })', realm)(acc, () => { calls++; return 'request-expired'; });
  assert.deepEqual(plain(P().rejectionId(acc)), { ok: false, code: 'invalid-input' });
  assert.equal(calls, 0);
});

// ==== ID 종류 간 충돌·결정성(GAP-12 관련) ==============================================================
test('P0-ID 충돌 분리: blockerId·rejectionId·digest 는 접두가 서로 달라 문자열 공간이 겹치지 않고, 같은 입력은 항상 같은 ID', () => {
  const b = P().blockerId(blockerInput()).id;
  const r = P().rejectionId(rejectionInput()).id;
  const d = P().sourceRequestDigest(inRealm(RAW_PATCH)).digest;
  assert.ok(b.startsWith('request-unverifiable:v1:') && !b.startsWith('import-reject:v1:') && !DIGEST_RE.test(b));
  assert.ok(r.startsWith('import-reject:v1:') && !r.startsWith('request-unverifiable:v1:') && !DIGEST_RE.test(r));
  assert.match(d, DIGEST_RE);
  for (let i = 0; i < 3; i++) { assert.equal(P().blockerId(blockerInput()).id, b); assert.equal(P().rejectionId(rejectionInput()).id, r); }
  // 같은 해시 입력 형태라도 domain 분리로 blockerId 와 rejectionId 의 해시 부분이 다르다(동일 sourceRequestId·digest 사용 시)
  const sameSrc = P().rejectionId(rejectionInput({ sourceRequestId: RAW_PATCH.requestId, sourceRequestDigest: V.srdNonImport })).id;
  assert.notEqual(sameSrc.slice('import-reject:v1:'.length), b.slice('request-unverifiable:v1:'.length));
});
test('P0-ID GAP-12 전파: phase1 유무로 sourceRequestDigest 가 다르면 blockerId 도 달라진다(같은 논리 요청의 중복 ID 위험 — writer 사용 경계 필요)', () => {
  const withoutPhase1 = P().blockerId(blockerInput({ sourceRequestDigest: P().sourceRequestDigest(inRealm(RAW_PATCH)).digest })).id;
  const withPhase1 = P().blockerId(blockerInput({ sourceRequestDigest: P().sourceRequestDigest(inRealm(RAW_PATCH_PHASE1)).digest })).id;
  assert.notEqual(withoutPhase1, withPhase1);
});
test('P0-ID 순수성: 함수 호출이 입력 객체를 바꾸지 않는다', () => {
  const op = inRealm(RAW_PATCH); const before = JSON.stringify(op);
  P().sourceRequestDigest(op);
  assert.equal(JSON.stringify(op), before);
  const bi = blockerInput(); const b0 = JSON.stringify(bi); P().blockerId(bi); assert.equal(JSON.stringify(bi), b0);
  const ri = rejectionInput(); const r0 = JSON.stringify(ri); P().rejectionId(ri); assert.equal(JSON.stringify(ri), r0);
});
