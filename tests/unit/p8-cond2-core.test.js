// P-8 조건 ② D-α 순수 함수 층 시험 — HelperUtils.p8 (저장소 쓰기·조정자 writer 없음) + 편집기 Excel C1/C2 연결.
// 근거(우선순위 순): 확정 계약 cond2(문구 2·3·5, 보완 A·B, domain 분리)·cond3(:54·:56 rejection 7필드·done rv/rd, :81 Excel)·
//  cond5(K1~K5 의미)·m4·결정표 v3 → 복원 설계 V24(§1 K1~K5, §2-1 원소, §2-3 prune 보호, §3 ack-items:v3 projector).
// 사용자 결정(2026-12-03): D-1(a) state 별 exact-key, D-2(a) incomplete-confirmed 는 Excel 차단, D-3(a) ack 5필드,
//  D-4(a) invalid reason 우선순위, D-5(a) schemaVersion 1, D-6 backupKey 'draftQuarantineBackup:<UUID v4>',
//  D-8(a) OP_CONTENT_FIELDS 끝 7필드 추가, D-9 V24 기본값(id 정렬·배송 그룹/판매자 키 제외).
// 합성 데이터만 사용한다. 실제 사용자 데이터·Chrome 없음.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createStorage, openEditor, seedDraft, P1_ITEMS, sleep } = require('./helpers/editor-page');

const ROOT = path.join(__dirname, '..', '..');
function loadRealm() {
  const context = vm.createContext({});
  context.self = context;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'shared', 'utils.js'), 'utf8'), context, { filename: 'shared/utils.js' });
  return context;
}
const realm = loadRealm();
const U = realm.HelperUtils;
const P8 = () => { assert.ok(U.p8, 'HelperUtils.p8 없음'); return U.p8; };
// utils realm 안의 값(같은 realm) — 저장소 판독 값은 다른 realm 일 수 있으므로 시험 대부분은 이 파일 realm 의 평범한 객체(교차 realm)로 넣는다.
const inRealm = value => vm.runInContext(`JSON.parse(${JSON.stringify(JSON.stringify(value))})`, realm);
const clone = value => JSON.parse(JSON.stringify(value));
const plainOut = value => JSON.parse(JSON.stringify(value));

const GM = 'G마켓';
const EL = '11번가';
const UNK = '(unknown)';
const ISO = '2026-12-03T00:00:00.000Z';
const DIGEST_A = 's256:' + 'A'.repeat(43);
const DIGEST_B = 's256:' + 'B'.repeat(43);
const UUID1 = '0b5e8c2a-1d3f-4a6b-8c9d-0e1f2a3b4c5d';
const UUID2 = '1c6f9d3b-2e4a-4b7c-9dae-1f2a3b4c5d6e';
const UUID3 = '2d7a0e4c-3f5b-4c8d-aebf-2a3b4c5d6e7f';

const incomplete = extra => ({ state: 'incomplete', requestId: 'r1-fail-1', seq: 5, itemEffect: 0, ...extra });
const legacyEl = extra => ({ state: 'unsupported', code: 'request-format-legacy', itemEffect: 0, requestId: 'r1-legacy-1', seq: 4, ...extra });
const SRC_ID = 'r1-source-1';
function rejectionId(code = 'request-unreadable', sourceRequestDigest = DIGEST_A, sourceRequestId = SRC_ID) {
  const r = U.p0ids.rejectionId(inRealm({ sourceRequestId, sourceRequestDigest, code }));
  assert.equal(r.ok, true);
  return r.id;
}
const rejectionEl = (code = 'request-unreadable', extra = {}) => ({ state: 'unsupported', code, itemEffect: 0, requestId: rejectionId(code), sourceRequestId: SRC_ID, sourceRequestDigest: DIGEST_A, seq: 6, ...extra });
const ackOf = extra => ({ requestId: 'r1-ack-1', at: ISO, seq: 7, digestVersion: 'ack-items:v3', itemsDigest: DIGEST_B, ...extra });
const check = (mall, value) => plainOut(P8().elementCheck(mall, value));

// ==== 1. 원소 exact-key·reason 우선순위(D-1·D-4) ==========================================================================
test('P8C2-ELEMENT-VALID: state 별 허용 형태 — incomplete·incomplete-confirmed(필수 4 + 선택), legacy 5필드(+at/ack), rejection 7필드(+at/ack)', () => {
  assert.deepEqual(plainOut(P8().MALLS), [GM, EL, UNK]);
  assert.ok(Object.isFrozen(P8()), 'p8 namespace 동결');
  for (const mall of [GM, EL, UNK]) {
    assert.deepEqual(check(mall, incomplete()), { ok: true }, mall);
    assert.deepEqual(check(mall, incomplete({ at: ISO, reason: 'incomplete', coverage: { complete: false }, ack: ackOf(), recoveredFrom: 'r1-old', request: { mall: '쿠팡' } })), { ok: true });
    assert.deepEqual(check(mall, incomplete({ state: 'incomplete-confirmed' })), { ok: true });
    assert.deepEqual(check(mall, incomplete({ coverage: null })), { ok: true }, 'coverage null(현 writer 형식)');
    assert.deepEqual(check(mall, legacyEl()), { ok: true });
    assert.deepEqual(check(mall, legacyEl({ at: ISO, ack: ackOf() })), { ok: true });
    for (const code of ['request-unreadable', 'request-id-reused', 'request-expired', 'request-replay-unverifiable']) {
      assert.deepEqual(check(mall, rejectionEl(code)), { ok: true }, code);
      assert.deepEqual(check(mall, rejectionEl(code, { at: ISO, ack: ackOf() })), { ok: true }, code);
    }
  }
  // ack 내용 손상은 원소 형식 위반이 아니라 K1(확인 기록 손상)으로 판정한다
  assert.deepEqual(check(GM, incomplete({ ack: 'broken' })), { ok: true });
  // 같은 realm 값도 같은 결과
  assert.deepEqual(plainOut(P8().elementCheck(GM, inRealm(rejectionEl()))), { ok: true });
});

test('P8C2-ELEMENT-UNKNOWN-KEY: 허용 밖 쇼핑몰 key 는 값과 무관하게 unknown-key/not-allowed-mall', () => {
  for (const key of ['쿠팡', '', 'g마켓', 'G마켓 ', '__proto__x', 'unknown']) {
    assert.deepEqual(check(key, incomplete()), { ok: false, kind: 'unknown-key', reason: 'not-allowed-mall' }, key);
    assert.deepEqual(check(key, null), { ok: false, kind: 'unknown-key', reason: 'not-allowed-mall' }, key);
  }
});

test('P8C2-ELEMENT-REASONS: not-plain-object · bad-state · bad-requestId · bad-seq · bad-itemEffect', () => {
  const bad = (value, reason, label) => assert.deepEqual(check(GM, value), { ok: false, kind: 'invalid-element', reason }, label);
  for (const value of [null, undefined, 1, 'x', true, [], [incomplete()]]) bad(value, 'not-plain-object', JSON.stringify(value));
  // bad-state: state 누락·미지, state 별 code 위반, 추가·누락 key, 선택 필드 형식
  const { state, ...noState } = incomplete();
  bad(noState, 'bad-state', 'state 누락');
  bad(incomplete({ state: 'ok' }), 'bad-state', '미지 state');
  bad(incomplete({ state: 'INCOMPLETE' }), 'bad-state', '대소문자');
  bad(incomplete({ code: 'request-format-legacy' }), 'bad-state', 'incomplete 에 code');
  const { code, ...legacyNoCode } = legacyEl();
  bad(legacyNoCode, 'bad-state', 'unsupported code 누락');
  bad(legacyEl({ code: 'import-fields-invalid' }), 'bad-state', '미승인 unsupported code');
  bad(legacyEl({ sourceRequestId: SRC_ID }), 'bad-state', 'legacy 에 sourceRequestId');
  bad(legacyEl({ reason: 'x' }), 'bad-state', 'legacy 에 reason');
  bad(legacyEl({ recoveredFrom: 'r1-old' }), 'bad-state', 'legacy 에 recoveredFrom');
  bad(incomplete({ gen: 's3g1' }), 'bad-state', '추가 key gen(옛 fixture 형태)');
  bad(incomplete({ sourceRequestDigest: DIGEST_A }), 'bad-state', 'incomplete 에 sourceRequestDigest');
  const { seq, ...noSeq } = incomplete();
  bad(noSeq, 'bad-state', 'seq 누락은 key 누락(bad-state)');
  const { itemEffect, ...noEffect } = incomplete();
  bad(noEffect, 'bad-state', 'itemEffect 누락(V24 T-M2-3)');
  const { sourceRequestDigest, ...rejNoDigest } = rejectionEl();
  bad(rejNoDigest, 'bad-state', 'rejection sourceRequestDigest 누락');
  bad(rejectionEl('request-expired', { reason: 'x' }), 'bad-state', 'rejection 추가 key');
  bad(rejectionEl('request-expired', { recoveredFrom: 'r1-old' }), 'bad-state', 'rejection recoveredFrom 금지');
  bad(incomplete({ at: 12345 }), 'bad-state', 'at 숫자');
  bad(incomplete({ at: '2026-12-03' }), 'bad-state', 'at ISO 아님');
  bad(incomplete({ reason: 5 }), 'bad-state', 'reason 비문자열');
  bad(incomplete({ coverage: [] }), 'bad-state', 'coverage 배열');
  bad(incomplete({ request: 'x' }), 'bad-state', 'request 비객체');
  // bad-requestId
  bad(incomplete({ requestId: '' }), 'bad-requestId', '빈 requestId');
  bad(incomplete({ requestId: 7 }), 'bad-requestId', '숫자 requestId');
  bad(incomplete({ requestId: rejectionId() }), 'bad-requestId', '정상 원소에 import-reject prefix');
  bad(incomplete({ requestId: 'request-unverifiable:v1:' + 'A'.repeat(43) }), 'bad-requestId', 'blocker prefix');
  bad(incomplete({ recoveredFrom: '' }), 'bad-requestId', 'recoveredFrom 빈 문자열');
  bad(legacyEl({ requestId: null }), 'bad-requestId', 'legacy requestId null');
  bad(rejectionEl('request-unreadable', { requestId: 'r1-not-a-rejection' }), 'bad-requestId', 'rejection prefix 없음');
  bad(rejectionEl('request-unreadable', { requestId: rejectionId('request-expired') }), 'bad-requestId', '다른 code 로 계산한 rejectionId');
  bad(rejectionEl('request-unreadable', { requestId: 'import-reject:v1:' + 'Z'.repeat(43) }), 'bad-requestId', '재계산 불일치');
  bad(rejectionEl('request-unreadable', { sourceRequestDigest: 's256:short' }), 'bad-requestId', 'sourceRequestDigest 형식');
  bad(rejectionEl('request-unreadable', { sourceRequestDigest: DIGEST_B }), 'bad-requestId', 'sourceRequestDigest 바꿔치기(재계산 불일치)');
  bad(rejectionEl('request-unreadable', { sourceRequestId: '' }), 'bad-requestId', 'sourceRequestId 빈 문자열');
  bad(rejectionEl('request-unreadable', { sourceRequestId: 'import-reject:v1:x' }), 'bad-requestId', 'sourceRequestId 예약 prefix');
  // bad-seq
  for (const value of [0, -1, 1.5, '5', null, Number.MAX_SAFE_INTEGER + 1, NaN]) bad(incomplete({ seq: value }), 'bad-seq', `seq ${value}`);
  // bad-itemEffect
  for (const value of [1, -0.5, '0', null, false]) bad(incomplete({ itemEffect: value }), 'bad-itemEffect', `itemEffect ${value}`);
});

test('P8C2-ELEMENT-PRECEDENCE: 첫 위반 하나만 — not-plain-object > bad-state > bad-requestId > bad-seq > bad-itemEffect', () => {
  const reason = value => check(GM, value).reason;
  assert.equal(reason({ state: 'x', requestId: 5, seq: 'a', itemEffect: 1 }), 'bad-state');
  assert.equal(reason({ state: 'incomplete', requestId: 5, seq: 'a', itemEffect: 1, extra: 1 }), 'bad-state', '추가 key 가 requestId 보다 앞');
  assert.equal(reason({ state: 'incomplete', requestId: 5, seq: 'a', itemEffect: 1 }), 'bad-requestId');
  assert.equal(reason({ state: 'incomplete', requestId: 'r1', seq: 'a', itemEffect: 1 }), 'bad-seq');
  assert.equal(reason({ state: 'incomplete', requestId: 'r1', seq: 1, itemEffect: 1 }), 'bad-itemEffect');
  assert.equal(reason(rejectionEl('request-unreadable', { requestId: 'bad', seq: 0, itemEffect: 2 })), 'bad-requestId');
});

test('P8C2-ELEMENT-ACCESSOR: getter 를 실행하지 않고 accessor 원소는 not-plain-object(판독 불가)', () => {
  let ran = 0;
  const value = incomplete();
  Object.defineProperty(value, 'seq', { enumerable: true, get() { ran++; return 5; } });
  assert.equal(check(GM, value).ok, false);
  assert.equal(ran, 0, 'getter 실행됨');
});

// ==== 2. importStatus 컨테이너 상태 =======================================================================================
test('P8C2-IMPORTSTATUS-STATE: 부재·undefined·null = absent, 비평범 = corrupt, 원소별 valid/invalid 분리', () => {
  const st = draft => plainOut(P8().importStatusState(draft));
  assert.deepEqual(st({ items: [] }), { state: 'absent', valid: {}, invalid: [] });
  assert.deepEqual(st({ importStatus: undefined }), { state: 'absent', valid: {}, invalid: [] });
  assert.deepEqual(st({ importStatus: null }), { state: 'absent', valid: {}, invalid: [] }, 'coord:1456 현행 규칙 — null 은 통과');
  for (const value of [[], 'x', 3, true, [incomplete()]]) assert.equal(st({ importStatus: value }).state, 'corrupt', JSON.stringify(value));
  assert.deepEqual(st({ importStatus: {} }), { state: 'ok', valid: {}, invalid: [] });
  const r = st({ importStatus: { [GM]: incomplete(), [EL]: incomplete({ seq: 0 }), '쿠팡': incomplete(), [UNK]: legacyEl() } });
  assert.equal(r.state, 'ok');
  assert.deepEqual(Object.keys(r.valid).sort(), [UNK, GM].sort());
  assert.deepEqual(r.invalid.sort((a, b) => (a.key < b.key ? -1 : 1)), [{ key: EL, kind: 'invalid-element', reason: 'bad-seq' }, { key: '쿠팡', kind: 'unknown-key', reason: 'not-allowed-mall' }].sort((a, b) => (a.key < b.key ? -1 : 1)));
  // accessor 컨테이너·draft 자체 accessor → corrupt(getter 미실행)
  let ran = 0;
  const draft = {};
  Object.defineProperty(draft, 'importStatus', { enumerable: true, get() { ran++; return {}; } });
  assert.equal(st(draft).state, 'corrupt');
  const box = {};
  Object.defineProperty(box, GM, { enumerable: true, get() { ran++; return incomplete(); } });
  assert.equal(st({ importStatus: box }).state, 'corrupt');
  assert.equal(ran, 0);
});

// ==== 3. ack-items:v3 projector(V24 §3, D-9) ==============================================================================
const baseItems = () => [
  { id: 'a', selected: true, name: '풀', option: 'EA', quantity: 2, totalPrice: 6000, unitPrice: 3000, source: GM, url: 'https://item.example/1', sellerKey: 'gm-group-1', optionText: '색상: 흰색', quantityStatus: 'read', origin: { product: '1', line: 1 }, extracted: { name: '풀' }, provenance: { requestId: 'r0' } },
  { id: 's', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 2500, source: GM, url: '', sellerKey: 'gm-group-1', shipping: { status: 'paid', confirmedByUser: false, sellerKey: 'gm-group-1', evidence: '배송비 2,500원', group: { seller: 'A', members: ['a'] } } },
  { id: 'b', selected: false, name: '지우개', option: 'BOX', quantity: '3', totalPrice: 900, source: GM, excluded: { reason: 'unchecked', since: 4, requestId: 'r1-x' } },
  { id: 'e', selected: true, name: '연필', option: 'EA', quantity: 1, totalPrice: 500, source: EL, url: '' }
];
const ackBase = () => ({ seq: 9, items: baseItems(), revs: { a: 2, s: 1, b: 3, e: 1 } });
const digestOf = (draft, mall = GM) => plainOut(P8().ackItemsDigest(draft, mall));

test('P8C2-ACKDIGEST-PIN: projector 출력 = canonDigest("ack-items:v3", {mall, items}) — 포함 필드·null 규칙·rev 고정(독립 계산)', () => {
  const draft = { items: [{ id: 'a', name: '풀', option: 'EA', quantity: 2, totalPrice: 6000, unitPrice: 3000, source: GM, url: '', selected: true, sellerKey: 'x' }], revs: { a: 3 } };
  const expected = U.canonDigestSync('ack-items:v3', inRealm({ mall: GM, items: [{ id: 'a', name: '풀', option: 'EA', quantity: 2, quantityStatus: null, totalPrice: 6000, source: GM, url: '', selected: true, optionText: null, excluded: null, shipping: null, origin: null, rev: 3 }] }));
  assert.deepEqual(digestOf(draft), { ok: true, digest: expected });
  assert.match(expected, /^s256:[A-Za-z0-9_-]{43}$/);
  // 범위 밖 쇼핑몰 품목이 없으면 빈 목록 digest
  assert.deepEqual(digestOf({ items: [], revs: {} }), { ok: true, digest: U.canonDigestSync('ack-items:v3', inRealm({ mall: GM, items: [] })) });
});

test('P8C2-ACKDIGEST-STABLE: 결정성·행 순서 무관·key 순서 무관·숫자 표기(1·"1")·undefined≡null·realm 무관', () => {
  const d1 = digestOf(ackBase());
  assert.equal(d1.ok, true);
  assert.deepEqual(digestOf(ackBase()), d1, '반복 호출 결정성');
  const reversed = ackBase(); reversed.items.reverse();
  assert.deepEqual(digestOf(reversed), d1, '행 순서만 바뀜(Q-H1 기본값: 확인 유지)');
  const reordered = ackBase(); reordered.items = reordered.items.map(item => Object.fromEntries(Object.entries(item).reverse()));
  assert.deepEqual(digestOf(reordered), d1, 'key 순서');
  const numeric = ackBase(); numeric.items[2].quantity = 3;
  assert.deepEqual(digestOf(numeric), d1, '"3" 과 3 은 같은 값(Number)');
  const nulls = ackBase(); nulls.items[0].optionText = undefined;
  const nulls2 = ackBase(); delete nulls2.items[0].optionText;
  assert.deepEqual(digestOf(nulls), digestOf(nulls2));
  const opt1 = ackBase(); opt1.items[0].option = null;
  const opt2 = ackBase(); delete opt2.items[0].option;
  assert.deepEqual(digestOf(opt1), digestOf(opt2), 'option undefined ≡ null');
  assert.deepEqual(plainOut(P8().ackItemsDigest(inRealm(ackBase()), GM)), d1, '같은 realm 값');
  // 다른 쇼핑몰 품목 변경은 영향 없음
  const other = ackBase(); other.items[3].name = '바뀐 11번가 품목'; other.revs.e = 9;
  assert.deepEqual(digestOf(other), d1);
  assert.notDeepEqual(digestOf(other, EL), digestOf(ackBase(), EL));
});

test('P8C2-ACKDIGEST-EXCLUDED-FIELDS (T-D2, D-9): unitPrice·provenance·extracted·sellerKey·shipping.sellerKey/evidence/group 변경은 digest 유지', () => {
  const d1 = digestOf(ackBase());
  const mutations = [
    d => { d.items[0].unitPrice = 1; },
    d => { d.items[0].provenance = { requestId: 'other' }; },
    d => { delete d.items[0].provenance; },
    d => { d.items[0].extracted = { name: '다른 관측' }; },
    d => { d.items[0].sellerKey = 'gm-group-9'; },
    d => { d.items[1].sellerKey = 'gm-group-9'; },
    d => { d.items[1].shipping.sellerKey = 'gm-group-9'; },
    d => { d.items[1].shipping.evidence = '다른 근거'; },
    d => { d.items[1].shipping.group = { seller: 'B', members: ['x', 'y'] }; },
    d => { d.items[0].unknownMeta = { anything: 1 }; }
  ];
  mutations.forEach((mutate, index) => { const d = ackBase(); mutate(d); assert.deepEqual(digestOf(d), d1, `제외 필드 변경 ${index}`); });
});

test('P8C2-ACKDIGEST-INCLUDED-FIELDS (T-D1): 포함 필드 하나만 바뀌어도 digest 변경 → K5 재확인', () => {
  const d1 = digestOf(ackBase()).digest;
  const mutations = {
    name: d => { d.items[0].name = '풀 대용량'; },
    nameNfd: d => { d.items[0].name = '풀'.normalize('NFD'); },
    option: d => { d.items[0].option = 'BOX'; },
    quantity: d => { d.items[0].quantity = 3; },
    quantityStatus: d => { d.items[0].quantityStatus = 'unread'; },
    totalPrice: d => { d.items[0].totalPrice = 6001; },
    url: d => { d.items[0].url = 'https://item.example/2'; },
    selected: d => { d.items[0].selected = false; },
    optionText: d => { d.items[0].optionText = '색상: 검정'; },
    excludedAdd: d => { d.items[0].excluded = { reason: 'unchecked', since: 9, requestId: 'r1-y' }; },
    excludedRemove: d => { delete d.items[2].excluded; },
    excludedReason: d => { d.items[2].excluded.reason = 'removed'; },
    shippingStatus: d => { d.items[1].shipping.status = 'free'; },
    shippingConfirmed: d => { d.items[1].shipping.confirmedByUser = true; },
    origin: d => { d.items[0].origin.line = 2; },
    rev: d => { d.revs.a = 3; },
    revRemoved: d => { delete d.revs.a; },
    id: d => { d.items[0].id = 'a2'; d.revs.a2 = d.revs.a; },
    sourceOut: d => { d.items[0].source = EL; },
    itemAdded: d => { d.items.push({ id: 'n', name: '새 품목', quantity: 1, totalPrice: 1, source: GM }); },
    itemRemoved: d => { d.items.splice(2, 1); }
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const d = ackBase(); mutate(d);
    const r = digestOf(d);
    assert.equal(r.ok, true, label);
    assert.notEqual(r.digest, d1, `포함 필드 ${label} 변경이 digest 를 바꾸지 않음`);
  }
});

test('P8C2-ACKDIGEST-FAIL (F-1~F-8, T-D4·T-D5): 계산 불가는 ok:false — UUID 생성·정규화 없이 반복해도 같은 결과', () => {
  const fail = (mutate, label) => { const d = ackBase(); mutate(d); const r = digestOf(d); assert.equal(r.ok, false, label); assert.deepEqual(digestOf(d), r, `${label}: 반복 결정성`); };
  fail(d => { d.items = 'x'; }, 'F-1 items 비배열');
  fail(d => { delete d.items; }, 'F-1 items 없음');
  fail(d => { d.items.push(null); }, 'F-2 원소 null');
  fail(d => { d.items.push([1]); }, 'F-2 원소 배열');
  fail(d => { delete d.items[3].id; }, 'F-3 다른 쇼핑몰 원소 id 없음(전체 목록 검사)');
  fail(d => { d.items[0].id = ''; }, 'F-3 빈 id');
  fail(d => { d.items[0].id = 5; }, 'F-3 숫자 id');
  fail(d => { d.items[0].id = 'x'.repeat(257); }, 'F-3 257자');
  fail(d => { d.items[0].id = 'a\ud800'; }, 'F-3 lone surrogate');
  fail(d => { d.items[3].id = 'a'; }, 'F-4 다른 쇼핑몰과 id 중복');
  fail(d => { d.items.push({ ...d.items[0] }); }, 'F-4 같은 쇼핑몰 id 중복');
  fail(d => { d.items[0].name = 5; }, 'F-5 name 숫자');
  fail(d => { d.items[0].option = 3; }, 'F-5 option 숫자');
  fail(d => { d.items[0].quantity = 'abc'; }, 'F-5 quantity 비숫자 문자열');
  fail(d => { d.items[0].quantity = ''; }, 'F-5 quantity 빈 문자열');
  fail(d => { d.items[0].totalPrice = Infinity; }, 'F-5 totalPrice 비유한');
  fail(d => { d.items[0].quantityStatus = null; }, 'F-5 quantityStatus null(문자열·undefined 만)');
  fail(d => { d.items[0].url = 1; }, 'F-5 url 숫자');
  fail(d => { d.items[0].selected = 'true'; }, 'F-5 selected 문자열');
  fail(d => { d.items[0].optionText = null; }, 'F-5 optionText null');
  fail(d => { d.items[2].excluded = { reason: 'unchecked', since: 4 }; }, 'F-5 excluded 필드 누락');
  fail(d => { d.items[2].excluded.extra = 1; }, 'F-5 excluded 추가 필드');
  fail(d => { d.items[2].excluded.since = 1.5; }, 'F-5 excluded since 비정수');
  fail(d => { d.items[2].excluded = 'unchecked'; }, 'F-5 excluded 문자열');
  fail(d => { d.items[1].shipping = 'paid'; }, 'F-5 shipping 비객체');
  fail(d => { d.items[1].shipping.status = 1; }, 'F-5 shipping.status 숫자');
  fail(d => { d.items[1].shipping.confirmedByUser = 'yes'; }, 'F-5 confirmedByUser 문자열');
  fail(d => { d.items[0].origin = 'x'; }, 'F-5 origin 비객체');
  fail(d => { d.items[0].origin = { bad: 'a\udc00' }; }, 'F-5 origin canon 거부(lone surrogate)');
  fail(d => { d.items[0].name = '\ud800'; }, 'F-8 name lone surrogate canon 거부');
  fail(d => { d.revs = null; }, 'F-6 revs null');
  fail(d => { delete d.revs; }, 'F-6 revs 없음');
  fail(d => { d.revs = []; }, 'F-6 revs 배열');
  fail(d => { d.revs.a = '2'; }, 'F-7 revs[id] 문자열');
  fail(d => { d.revs.a = 2.5; }, 'F-7 revs[id] 비정수');
  // 다른 쇼핑몰 품목의 필드 형식은 범위 밖(F-5 는 범위 원소만)
  const d = ackBase(); d.items[3].name = 5;
  assert.equal(digestOf(d).ok, true);
  // draft 자체가 객체가 아니면 실패
  assert.equal(digestOf(null).ok, false);
  assert.equal(digestOf('x').ok, false);
});

// ==== 4. ackValidity K1~K5 (V24 §1-2, cond5, D-3) =========================================================================
function ackDraft({ mall = GM, element, failDone, ackDone, ack, seq = 10 } = {}) {
  const draft = ackBase();
  draft.seq = seq;
  const el = element || incomplete({ requestId: 'r1-fail-1', seq: 5 });
  const D = plainOut(P8().ackItemsDigest(draft, mall)).digest;
  const theAck = ack === undefined ? ackOf({ requestId: 'r1-ack-1', seq: 7, itemsDigest: D }) : ack;
  if (theAck !== null) el.ack = theAck;
  draft.importStatus = { [mall]: el };
  draft.done = {
    [el.requestId]: failDone || { t: 1, s: 'applied', q: el.seq, f: { m: mall, k: el.state } },
    'r1-ack-1': ackDone || { t: 2, h: DIGEST_A, hv: 2, s: 'applied', q: 7, a: { m: mall, r: el.requestId, d: D, v: 'ack-items:v3' } }
  };
  return { draft, D };
}
const validity = (draft, mall = GM) => plainOut(P8().ackValidity(draft, mall));

test('P8C2-ACK-VALID: K1~K5 모두 성립하면 valid(incomplete·legacy·rejection, G마켓·11번가)', () => {
  assert.deepEqual(validity(ackDraft().draft), { valid: true, reason: 'none' });
  assert.deepEqual(validity(ackDraft({ mall: EL }).draft, EL), { valid: true, reason: 'none' });
  const legacy = ackDraft({ element: legacyEl({ requestId: 'r1-legacy-1', seq: 4 }) });
  assert.deepEqual(validity(legacy.draft), { valid: true, reason: 'none' });
  const rej = rejectionEl('request-expired', { seq: 6 });
  const rejCase = ackDraft({ element: rej, failDone: { t: 1, s: 'applied', q: 6, f: { m: GM, k: 'unsupported' }, rv: 'import-reject:v1', rd: DIGEST_A } });
  assert.deepEqual(validity(rejCase.draft), { valid: true, reason: 'none' });
  assert.deepEqual(validity(inRealm(ackDraft().draft)), { valid: true, reason: 'none' }, '같은 realm');
});

test('P8C2-ACK-K1: ack exact 5필드·형식 위반은 ack-corrupt', () => {
  const corrupt = (ackMutate, label) => {
    const { draft } = ackDraft();
    ackMutate(draft.importStatus[GM].ack, draft);
    assert.deepEqual(validity(draft), { valid: false, reason: 'ack-corrupt' }, label);
  };
  corrupt(a => { a.extra = 1; }, '추가 필드');
  corrupt(a => { delete a.at; }, 'at 누락(D-3 5필드)');
  corrupt(a => { a.at = 5; }, 'at 비문자열');
  corrupt(a => { a.requestId = ''; }, '빈 requestId');
  corrupt(a => { a.seq = '7'; }, 'seq 문자열');
  corrupt(a => { a.seq = 7.5; }, 'seq 비정수');
  corrupt(a => { a.digestVersion = 'ack-items:v2'; }, '옛 digestVersion(T-D7)');
  corrupt(a => { a.itemsDigest = 5; }, 'itemsDigest 비문자열');
  corrupt((a, d) => { d.importStatus[GM].ack = 'x'; }, 'ack 비객체');
  corrupt((a, d) => { d.importStatus[GM].ack = null; }, 'ack null');
  corrupt((a, d) => { d.importStatus[GM].ack = [a]; }, 'ack 배열');
});

test('P8C2-ACK-K2: done[ack.requestId] 결속 위반은 ack-corrupt (T-M1-2·3·4·5)', () => {
  const corrupt = (mutate, label) => { const { draft } = ackDraft(); mutate(draft); assert.deepEqual(validity(draft), { valid: false, reason: 'ack-corrupt' }, label); };
  corrupt(d => { delete d.done['r1-ack-1']; }, 'done[A] 삭제');
  corrupt(d => { d.done['r1-ack-1'].s = 'invalid'; }, 's 다름');
  corrupt(d => { d.done['r1-ack-1'].q = 8; }, 'q ≠ ack.seq');
  corrupt(d => { delete d.done['r1-ack-1'].a; }, 'a 없음(다른 요청의 done)');
  corrupt(d => { d.done['r1-ack-1'].a = 'x'; }, 'a 비객체');
  corrupt(d => { d.done['r1-ack-1'].a.m = EL; }, 'a.m 다른 쇼핑몰');
  corrupt(d => { d.done['r1-ack-1'].a.r = 'r1-other'; }, 'a.r 다른 세대');
  corrupt(d => { d.done['r1-ack-1'].a.d = DIGEST_A; }, 'a.d ≠ itemsDigest');
  corrupt(d => { d.done['r1-ack-1'].a.v = 'ack-items:v2'; }, 'a.v 다름');
  corrupt(d => { d.done = null; }, 'done 컨테이너 손상');
  corrupt(d => { d.done = []; }, 'done 배열');
});

test('P8C2-ACK-K3: 실패 done 교차 일치 위반은 ack-corrupt (T-M1-6, rejection rv/rd 포함)', () => {
  const corrupt = (mutate, label, opts) => { const { draft } = ackDraft(opts); mutate(draft); assert.deepEqual(validity(draft), { valid: false, reason: 'ack-corrupt' }, label); };
  corrupt(d => { delete d.done['r1-fail-1']; }, 'done[F] 없음');
  corrupt(d => { delete d.done['r1-fail-1'].f; }, 'f 없음');
  corrupt(d => { d.done['r1-fail-1'].f.m = EL; }, 'f.m 다름');
  corrupt(d => { d.done['r1-fail-1'].f.k = 'unsupported'; }, 'f.k ≠ state');
  corrupt(d => { d.done['r1-fail-1'].q = 4; }, 'done[F].q ≠ seq');
  corrupt(d => { d.done['r1-fail-1'].s = 'invalid'; }, 'done[F].s ≠ applied');
  const rej = () => rejectionEl('request-expired', { seq: 6 });
  const rejDone = () => ({ t: 1, s: 'applied', q: 6, f: { m: GM, k: 'unsupported' }, rv: 'import-reject:v1', rd: DIGEST_A });
  corrupt(d => { d.done[d.importStatus[GM].requestId].rd = DIGEST_B; }, 'rejection rd ≠ sourceRequestDigest', { element: rej(), failDone: rejDone() });
  corrupt(d => { delete d.done[d.importStatus[GM].requestId].rv; }, 'rejection rv 없음', { element: rej(), failDone: rejDone() });
  corrupt(d => { d.done[d.importStatus[GM].requestId].rv = 'import-reject:v2'; }, 'rejection rv 다름', { element: rej(), failDone: rejDone() });
});

test('P8C2-ACK-K4: seq 순서만 — ack.seq ≤ draft.seq, ack.seq > 실패 seq', () => {
  const corrupt = (mutate, label) => { const { draft } = ackDraft(); mutate(draft); assert.deepEqual(validity(draft), { valid: false, reason: 'ack-corrupt' }, label); };
  corrupt(d => { d.seq = 6; }, 'ack.seq > draft.seq');
  corrupt(d => { delete d.seq; }, 'draft.seq 없음');
  corrupt(d => { d.seq = '10'; }, 'draft.seq 문자열');
  corrupt(d => { d.importStatus[GM].ack.seq = 5; d.done['r1-ack-1'].q = 5; }, 'ack.seq = 실패 seq');
  corrupt(d => { d.importStatus[GM].ack.seq = 3; d.done['r1-ack-1'].q = 3; }, 'ack.seq < 실패 seq');
  const { draft } = ackDraft(); draft.seq = 7;
  assert.deepEqual(validity(draft), { valid: true, reason: 'none' }, 'ack.seq === draft.seq 는 허용');
});

test('P8C2-ACK-K5: 확인 뒤 포함 필드 변경·digest 계산 불가는 ack-stale(K5 만 거짓), K1~K4 와 함께면 ack-corrupt', () => {
  const stale = (mutate, label) => { const { draft } = ackDraft(); mutate(draft); assert.deepEqual(validity(draft), { valid: false, reason: 'ack-stale' }, label); };
  stale(d => { d.items[0].name = '확인 뒤 바뀐 품명'; }, '품명 변경');
  stale(d => { d.revs.a = 99; }, 'rev 변경');
  stale(d => { d.items.push({ id: 'z', name: '추가', quantity: 1, totalPrice: 1, source: GM }); }, '품목 추가');
  stale(d => { d.items[3].id = 'a'; }, 'digest 계산 불가(F-4)');
  // 제외 필드 변경은 유지(D-9)
  const keep = ackDraft(); keep.draft.items[1].shipping.group = { seller: 'Z' }; keep.draft.items[0].sellerKey = 'other'; keep.draft.items.reverse();
  assert.deepEqual(validity(keep.draft), { valid: true, reason: 'none' });
  // K1~K4 하나 + K5 → ack-corrupt
  const both = ackDraft(); both.draft.items[0].name = '바뀜'; delete both.draft.done['r1-ack-1'];
  assert.deepEqual(validity(both.draft), { valid: false, reason: 'ack-corrupt' });
});

test('P8C2-ACK-NOT-APPLICABLE: (unknown) 는 항상 무효, ack 없음·원소 무효·원소 없음은 valid:false/none', () => {
  const unk = ackDraft({ mall: UNK });
  assert.equal(validity(unk.draft, UNK).valid, false, '(unknown) 은 ack 유효 불가');
  const noAck = ackDraft({ ack: null });
  assert.deepEqual(validity(noAck.draft), { valid: false, reason: 'none' });
  assert.deepEqual(validity({ items: [], revs: {}, seq: 1 }), { valid: false, reason: 'none' });
  const badEl = ackDraft(); badEl.draft.importStatus[GM].itemEffect = 1;
  assert.equal(validity(badEl.draft).valid, false);
  const conf = ackDraft({ element: incomplete({ state: 'incomplete-confirmed' }) });
  assert.equal(validity(conf.draft).valid, false, 'incomplete-confirmed 는 K3(f.k) 로 성립 불가');
  assert.equal(validity(ackDraft().draft, '쿠팡').valid, false);
});

// ==== 5. 격리 저장소 컨테이너(cond2 문구 2·3, 보완 A, domain 분리, D-5·D-6) =================================================
const entryDigest = e => { const r = U.srv1.digest(inRealm({ domain: 'quarantine-entry:v1', sourceKey: e.sourceKey, kind: e.kind, reason: e.reason, origin: e.origin, value: e.value })); assert.equal(r.ok, true); return r.digest; };
const rebuildDigest = e => { const r = U.srv1.digest(inRealm({ domain: 'quarantine-rebuild:v1', kind: e.kind, reason: e.reason, sourceDigest: e.sourceDigest, backupKey: e.backupKey, backupDigest: e.backupDigest })); assert.equal(r.ok, true); return r.digest; };
function normalEntry(extra = {}, { redigest = true } = {}) {
  const e = { entryId: UUID1, seq: 1, at: 1764720000000, sourceKey: '쿠팡', kind: 'unknown-key', reason: 'not-allowed-mall', origin: { requestId: 'r1-a', seq: 3, state: 'incomplete' }, digestVersion: 'storage-record:v1+sha256', value: { state: 'incomplete', nested: [1, 'a', null, true] }, ...extra };
  if (redigest && !('recordDigest' in extra)) e.recordDigest = entryDigest(e);
  return e;
}
function rebuildEntry(extra = {}) {
  const e = { entryId: UUID2, seq: 2, at: 1764720000001, kind: 'container-rebuild', reason: 'corrupt-container', sourceDigest: DIGEST_A, backupKey: 'draftQuarantineBackup:' + UUID3, backupDigest: DIGEST_A, digestVersion: 'storage-record:v1+sha256', ...extra };
  if (!('recordDigest' in extra)) e.recordDigest = rebuildDigest(e);
  return e;
}
const container = (entries, extra = {}) => ({ schemaVersion: 1, nextSeq: 3, entries: Object.fromEntries(entries.map(e => [e.entryId, e])), ...extra });
const qstate = draft => plainOut(P8().quarantineState(draft));

test('P8C2-QUARANTINE-VALID: 부재 = absent(빈), 빈 wrapper·일반·재구성 원소 정상 = ok', () => {
  assert.deepEqual(qstate({}), { state: 'absent', entries: {} });
  assert.deepEqual(qstate({ importStatusQuarantine: { schemaVersion: 1, nextSeq: 1, entries: {} } }), { state: 'ok', entries: {} });
  const ok = qstate({ importStatusQuarantine: container([normalEntry(), rebuildEntry()]) });
  assert.equal(ok.state, 'ok');
  assert.deepEqual(Object.keys(ok.entries).sort(), [UUID1, UUID2].sort());
  for (const [kind, reason] of [['invalid-element', 'not-plain-object'], ['invalid-element', 'bad-state'], ['invalid-element', 'bad-requestId'], ['invalid-element', 'bad-seq'], ['invalid-element', 'bad-itemEffect']]) {
    assert.equal(qstate({ importStatusQuarantine: container([normalEntry({ sourceKey: GM, kind, reason })]) }).state, 'ok', `${kind}/${reason}`);
  }
  assert.equal(qstate({ importStatusQuarantine: container([normalEntry({ origin: {} })]) }).state, 'ok', 'origin 필드 모두 선택');
  assert.equal(qstate({ importStatusQuarantine: container([normalEntry({ value: null, sourceKey: '' })]) }).state, 'ok', 'value null·빈 sourceKey');
  assert.equal(qstate({ importStatusQuarantine: inRealm(container([normalEntry()])) }).state, 'ok', '같은 realm');
});

test('P8C2-QUARANTINE-CORRUPT: wrapper·원소 exact-key·타입·범위·조합·digest 위반은 모두 컨테이너 손상', () => {
  const corrupt = (q, label) => assert.equal(qstate({ importStatusQuarantine: q }).state, 'corrupt', label);
  corrupt(null, 'null');
  for (const value of [[], 'x', 1, true]) corrupt(value, `비평범 ${JSON.stringify(value)}`);
  corrupt(container([], { extra: 1 }), 'wrapper 추가 필드');
  const { nextSeq, ...noNext } = container([]);
  corrupt(noNext, 'nextSeq 누락');
  corrupt(container([], { schemaVersion: '1' }), 'schemaVersion 문자열');
  corrupt(container([], { schemaVersion: 2 }), '미지 schemaVersion');
  corrupt(container([], { entries: [] }), 'entries 배열');
  corrupt(container([], { entries: null }), 'entries null');
  corrupt(container([], { nextSeq: 0 }), 'nextSeq 0');
  corrupt(container([], { nextSeq: 1.5 }), 'nextSeq 비정수');
  corrupt(container([], { nextSeq: Number.MAX_SAFE_INTEGER + 1 }), 'nextSeq 비 safe');
  corrupt(container([normalEntry()], { nextSeq: 1 }), 'nextSeq ≤ seq');
  corrupt({ schemaVersion: 1, nextSeq: 3, entries: { [UUID1.toUpperCase()]: normalEntry({ entryId: UUID1.toUpperCase() }) } }, '대문자 UUID');
  corrupt({ schemaVersion: 1, nextSeq: 3, entries: { 'q-1': normalEntry({ entryId: 'q-1' }) } }, '옛 q-<seq> 형식(자동 변환 금지)');
  corrupt({ schemaVersion: 1, nextSeq: 3, entries: { [UUID1.replace(/-4/, '-1')]: normalEntry({ entryId: UUID1.replace(/-4/, '-1') }) } }, 'UUID v1');
  corrupt({ schemaVersion: 1, nextSeq: 3, entries: { [UUID3]: normalEntry() } }, 'key ≠ entryId');
  corrupt(container([normalEntry(), normalEntry({ entryId: UUID3 })]), '중복 seq');
  for (const seq of [0, -1, 1.5, '1', 3]) corrupt(container([normalEntry({ seq })]), `seq ${seq}`);
  for (const at of [-1, 1.5, '2026-12-03T00:00:00.000Z', null, Number.MAX_SAFE_INTEGER + 1]) corrupt(container([normalEntry({ at })]), `at ${at}`);
  corrupt(container([normalEntry({ sourceKey: 5 })]), 'sourceKey 숫자');
  corrupt(container([normalEntry({ kind: 'unknown-key', reason: 'bad-state' })]), 'kind/reason 조합');
  corrupt(container([normalEntry({ kind: 'invalid-element', reason: 'not-allowed-mall' })]), 'kind/reason 조합 2');
  corrupt(container([normalEntry({ kind: 'container-rebuild', reason: 'corrupt-container' })]), '일반 필드를 가진 재구성 kind');
  corrupt(container([normalEntry({ kind: 'other', reason: 'not-allowed-mall' })]), '미지 kind');
  corrupt(container([normalEntry({ origin: { extra: 1 } })]), 'origin 미지 필드');
  corrupt(container([normalEntry({ origin: { requestId: '' } })]), 'origin.requestId 빈 문자열');
  corrupt(container([normalEntry({ origin: { seq: 1.5 } })]), 'origin.seq 비정수');
  corrupt(container([normalEntry({ origin: { state: 'ok' } })]), 'origin.state 미지');
  corrupt(container([normalEntry({ origin: null })]), 'origin null');
  corrupt(container([normalEntry({ digestVersion: 'storage-record:v1' })]), 'digestVersion');
  corrupt(container([normalEntry({ recordDigest: DIGEST_A })]), 'recordDigest 불일치');
  corrupt(container([normalEntry({ recordDigest: 's256:abc' })]), 'recordDigest 형식');
  corrupt(container([normalEntry({ valueDigest: DIGEST_A })]), '일반 원소 추가 필드(옛 valueDigest)');
  const { value, ...noValue } = normalEntry();
  corrupt(container([noValue]), '일반 원소 value 누락');
  const tampered = normalEntry(); tampered.value = { state: 'changed' };
  corrupt(container([tampered]), 'value 변경(recordDigest 불일치)');
  const sourceKeyTampered = normalEntry(); sourceKeyTampered.sourceKey = '쿠팡2';
  corrupt(container([sourceKeyTampered]), 'sourceKey 변경');
  // 재구성 원소
  corrupt(container([rebuildEntry({ value: 1 })]), '재구성 원소 value 금지');
  corrupt(container([rebuildEntry({ sourceKey: 'x' })]), '재구성 원소 sourceKey 금지');
  corrupt(container([rebuildEntry({ origin: {} })]), '재구성 원소 origin 금지');
  corrupt(container([rebuildEntry({ reason: 'bad-state' })]), '재구성 reason');
  corrupt(container([rebuildEntry({ backupKey: '' })]), 'backupKey 빈');
  corrupt(container([rebuildEntry({ backupKey: 'draftBackup:q:' + UUID3 })]), 'backupKey 다른 접두(D-6)');
  corrupt(container([rebuildEntry({ backupKey: 'draftQuarantineBackup:' + UUID3.toUpperCase() })]), 'backupKey 대문자 UUID');
  corrupt(container([rebuildEntry({ sourceDigest: 's256:x' })]), 'sourceDigest 형식');
  corrupt(container([rebuildEntry({ backupDigest: 5 })]), 'backupDigest 타입');
  const { backupDigest, ...noBackupDigest } = rebuildEntry();
  corrupt(container([noBackupDigest]), '재구성 필드 누락');
  // domain 분리: 같은 필드 값이어도 다른 domain 으로 계산한 digest 는 불일치
  const rb = rebuildEntry();
  const crossDomain = U.srv1.digest(inRealm({ domain: 'quarantine-entry:v1', kind: rb.kind, reason: rb.reason, sourceDigest: rb.sourceDigest, backupKey: rb.backupKey, backupDigest: rb.backupDigest }));
  corrupt(container([rebuildEntry({ recordDigest: crossDomain.digest })]), '재구성 원소에 일반 domain digest');
  const ne = normalEntry();
  const crossDomain2 = U.srv1.digest(inRealm({ domain: 'quarantine-rebuild:v1', sourceKey: ne.sourceKey, kind: ne.kind, reason: ne.reason, origin: ne.origin, value: ne.value }));
  corrupt(container([normalEntry({ recordDigest: crossDomain2.digest })]), '일반 원소에 재구성 domain digest');
  // accessor(getter 미실행)
  let ran = 0;
  const acc = normalEntry();
  Object.defineProperty(acc, 'value', { enumerable: true, get() { ran++; return 1; } });
  corrupt(container([acc]), 'accessor value');
  const draft = {};
  Object.defineProperty(draft, 'importStatusQuarantine', { enumerable: true, get() { ran++; return container([]); } });
  assert.equal(qstate(draft).state, 'corrupt');
  assert.equal(ran, 0, 'getter 실행됨');
});

// ==== 6. prune 보호 집합(V24 §2-3) ========================================================================================
test('P8C2-RETAINED: 유효 원소 requestId + K1 형식 ack.requestId 만(최대 6), 무효·미지 key·K1 위반 ack 는 보호하지 않음', () => {
  const ids = draft => [...P8().retainedFailureOps(draft)].sort();
  const full = {
    importStatus: {
      [GM]: incomplete({ requestId: 'g-f', ack: ackOf({ requestId: 'g-a' }) }),
      [EL]: legacyEl({ requestId: 'e-f', ack: ackOf({ requestId: 'e-a' }) }),
      [UNK]: rejectionEl('request-expired', { ack: ackOf({ requestId: 'u-a' }) })
    }
  };
  assert.deepEqual(ids(full), ['e-a', 'e-f', 'g-a', 'g-f', rejectionId('request-expired'), 'u-a'].sort());
  assert.equal(ids(full).length, 6);
  const partial = { importStatus: { [GM]: incomplete({ requestId: 'g-f', ack: ackOf({ requestId: 'g-a', extra: 1 }) }), [EL]: incomplete({ requestId: 'e-f', seq: 0, ack: ackOf({ requestId: 'e-a' }) }), '쿠팡': incomplete({ requestId: 'c-f' }) } };
  assert.deepEqual(ids(partial), ['g-f'], 'K1 위반 ack·무효 원소·미지 key 제외');
  assert.deepEqual(ids({ importStatus: [] }), []);
  assert.deepEqual(ids({}), []);
});

// ==== 7. importActiveBlocker(cond2 문구 5, cond3:81, D-2) ==================================================================
const blockers = draft => [...P8().importActiveBlocker(draft)].sort();
test('P8C2-BLOCKER: 사유별 차단 — 손상·미지 key·형식 위반·미확인·확인 손상/무효·(unknown)·incomplete-confirmed·격리', () => {
  assert.deepEqual(blockers({ items: [] }), []);
  assert.deepEqual(blockers(undefined), [], 'draft 없음(빈 저장소)');
  assert.deepEqual(blockers({ importStatus: null }), []);
  assert.deepEqual(blockers({ importStatus: {} }), []);
  assert.ok(blockers({ importStatus: [] }).includes('import-status-corrupt'));
  assert.ok(blockers({ importStatus: { '쿠팡': incomplete() } }).includes('import-status-unknown-key'));
  assert.ok(blockers({ importStatus: { [GM]: incomplete({ gen: 'x' }) } }).includes('import-status-invalid-element'));
  assert.deepEqual(blockers({ importStatus: { [GM]: incomplete() } }), ['import-failure-unconfirmed'], '확인 없는 허용 쇼핑몰 실패');
  assert.deepEqual(blockers({ importStatus: { [EL]: legacyEl() } }), ['import-failure-unconfirmed']);
  assert.deepEqual(blockers(ackDraft().draft), [], '유효 K1~K5 확인 = 예외 허용');
  const rejCase = ackDraft({ element: rejectionEl('request-expired', { seq: 6 }), failDone: { t: 1, s: 'applied', q: 6, f: { m: GM, k: 'unsupported' }, rv: 'import-reject:v1', rd: DIGEST_A } });
  assert.deepEqual(blockers(rejCase.draft), [], 'rejection 실패도 유효 확인이면 허용');
  const corruptAck = ackDraft(); delete corruptAck.draft.done['r1-ack-1'];
  assert.deepEqual(blockers(corruptAck.draft), ['import-ack-corrupt']);
  const staleAck = ackDraft(); staleAck.draft.items[0].quantity = 99;
  assert.deepEqual(blockers(staleAck.draft), ['import-ack-stale']);
  assert.deepEqual(blockers({ importStatus: { [UNK]: legacyEl() } }), ['import-status-unknown-mall'], '(unknown) 원소');
  const unkAcked = ackDraft({ mall: UNK });
  assert.deepEqual(blockers(unkAcked.draft), ['import-status-unknown-mall'], '(unknown) 은 확인으로 해제 불가');
  assert.deepEqual(blockers({ importStatus: { [GM]: incomplete({ state: 'incomplete-confirmed' }) } }), ['import-incomplete-confirmed'], 'D-2 Q3 UI 없음 → 차단');
  assert.deepEqual(blockers({ importStatusQuarantine: container([normalEntry()]) }), ['quarantine-entries']);
  assert.deepEqual(blockers({ importStatusQuarantine: { schemaVersion: 1, nextSeq: 1, entries: {} } }), [], '빈 격리 저장소는 차단 아님');
  assert.deepEqual(blockers({ importStatusQuarantine: null }), ['quarantine-corrupt']);
  // 복수 사유
  const many = ackDraft(); many.draft.importStatus['쿠팡'] = 1; many.draft.importStatusQuarantine = container([rebuildEntry()]);
  assert.deepEqual(blockers(many.draft), ['import-status-unknown-key', 'quarantine-entries'].sort());
  // draft 자체가 평범한 객체가 아님 → 판독 불가 차단
  assert.ok(blockers('x').length > 0);
  assert.ok(blockers([]).length > 0);
});

// ==== 8. OP_CONTENT_FIELDS(D-8) ==========================================================================================
test('P8C2-OPCONTENT: 끝에 7필드 추가 — 기존 필드·순서·기존 hash 불변, 새 필드는 hash 에 포함', () => {
  const fields = plainOut(U.OP_CONTENT_FIELDS);
  // 기대 변경(2026-12-04 사용자 승인): S1 수동 폐기 resolution 을 끝에 추가(앞 필드·순서·기존 hash 불변은 그대로 단언)
  // 기대 변경(2026-12-04 사용자 승인, M-81-2 excluded-repair): itemId·choice 를 끝에 추가(앞 필드·순서·기존 hash 불변은 그대로 단언)
  const tail = ['statusRequestId', 'digestVersion', 'itemsDigest', 'entryId', 'sourceKey', 'sourceRecordDigest', 'sourceDigest', 'resolution', 'itemId', 'choice'];
  assert.deepEqual(fields.slice(-tail.length), tail);
  assert.deepEqual(fields.slice(0, -tail.length), ['type', 'mall', 'baseSeq', 'items', 'changes', 'conflictId', 'choices', 'seen', 'complete', 'coverage', 'partial', 'reviewId', 'gen', 'seenGen', 'pairs', 'leftovers', 'apply', 'extractedAt', 'digest', 'confirm', 'backupKey', 'itemIds', 'baseRevs', 'backupDigest', 'oh', 'ohv', 'replacesUnverifiable', 'blockerId', 'recordDigest']);
  const legacy = { type: 'import', source: 'popup', requestId: 'r1-x-1', createdAt: '2026-11-19T00:00:00.000Z', mall: 'G마켓', baseSeq: 3, extractedAt: '2026-11-19T00:00:00.000Z', items: [{ id: 'a', name: '풀', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '' }], coverage: { complete: true } };
  assert.equal(U.canonDigestSync('op:v1', U.opContent(legacy)), 's256:licfqAeBjhrWUzswcao92YOtISOsd1WtzPFmh_iBqVg', '기존 import hv:2 불변');
  const ack1 = { type: 'import-ack', requestId: 'r1-k', mall: GM, statusRequestId: 'r1-f', digestVersion: 'ack-items:v3', itemsDigest: DIGEST_A };
  const h1 = U.canonDigestSync('op:v1', U.opContent(ack1));
  for (const field of ['statusRequestId', 'itemsDigest', 'digestVersion']) assert.notEqual(U.canonDigestSync('op:v1', U.opContent({ ...ack1, [field]: 'other' })), h1, field);
  const qd = { type: 'import-quarantine-discard', requestId: 'r1-q', entryId: UUID1, recordDigest: DIGEST_A };
  assert.notEqual(U.canonDigestSync('op:v1', U.opContent(qd)), U.canonDigestSync('op:v1', U.opContent({ ...qd, entryId: UUID2 })), 'entryId');
  const sd = { type: 'import-quarantine-source-discard', requestId: 'r1-s', sourceKey: '쿠팡', sourceRecordDigest: DIGEST_A };
  assert.notEqual(U.canonDigestSync('op:v1', U.opContent(sd)), U.canonDigestSync('op:v1', U.opContent({ ...sd, sourceKey: '쿠팡2' })), 'sourceKey');
  assert.notEqual(U.canonDigestSync('op:v1', U.opContent(sd)), U.canonDigestSync('op:v1', U.opContent({ ...sd, sourceRecordDigest: DIGEST_B })), 'sourceRecordDigest');
  const s1d = { type: 'identity-resolve', requestId: 'r1-i', reviewId: 'r1-v', gen: 'g1', recordDigest: DIGEST_A, resolution: 'discard-held' };
  assert.notEqual(U.canonDigestSync('op:v1', U.opContent(s1d)), U.canonDigestSync('op:v1', U.opContent({ ...s1d, resolution: 'other' })), 'resolution');
  const rb = { type: 'import-quarantine-rebuild', requestId: 'r1-r', sourceDigest: DIGEST_A };
  assert.notEqual(U.canonDigestSync('op:v1', U.opContent(rb)), U.canonDigestSync('op:v1', U.opContent({ ...rb, sourceDigest: DIGEST_B })), 'sourceDigest');
});

// ==== 9. 편집기 Excel C1/C2 연결 ==========================================================================================
function storageWithImportStatus(importStatus, items = [{ id: 'p1', selected: true, name: '보드마카', option: 'EA', quantity: 1, totalPrice: 8900, source: GM, url: '' }]) {
  const seed = seedDraft(items);
  if (importStatus !== undefined) seed.draft.importStatus = importStatus;
  return createStorage(seed);
}
test('P8C2-EDITOR-C1: 확인 없는 실패·incomplete-confirmed·격리 원소가 있으면 Excel 생성(C1) 차단, 안내 표시', async () => {
  for (const [label, mutate] of [
    ['incomplete', s => { s.data.draft.importStatus = { [GM]: incomplete() }; }],
    // 기대 변경(사용자 승인 2026-12-03 Q3): incomplete-confirmed 단독은 무조건 차단이 아니라 Excel 시도마다 재고지·1회 승인 — p8-e4-q3.test.js Q3-* 에서 검증(거절 시 파일 없음 포함).
    ['unknown-key', s => { s.data.draft.importStatus = { '쿠팡': incomplete() }; }],
    ['quarantine', s => { s.data.draft.importStatusQuarantine = container([normalEntry()]); }]
  ]) {
    const storage = storageWithImportStatus(undefined);
    mutate(storage);
    const page = await openEditor(storage);
    page.click(page.$('exportBtn'));
    await sleep(80);
    assert.equal(page.calls.files.length, 0, `${label}: Excel 생성됨`);
    assert.ok(page.calls.alert.some(text => /가져오기/.test(text) && /Excel/.test(text)), `${label}: 안내 없음 ${page.calls.alert.join('|')}`);
    page.close?.();
  }
});
test('P8C2-EDITOR-C1-ALLOW: importStatus 없음·빈 격리 저장소는 기존대로 Excel 생성', async () => {
  const storage = storageWithImportStatus({});
  storage.data.draft.importStatusQuarantine = { schemaVersion: 1, nextSeq: 1, entries: {} };
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  await sleep(80);
  assert.equal(page.calls.files.length, 1, `차단됨: ${page.calls.alert.join('|')}`);
  page.close?.();
});
test('P8C2-EDITOR-C2: 확인 창이 열린 뒤 생긴 import 실패도 진행 직전(C2) 재판정으로 차단', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  await sleep(40);
  assert.equal(page.$('exportDialog').open, true, '전제: 미확인 배송비 확인 창');
  storage.data.draft.importStatus = { [EL]: incomplete() };
  page.click(page.$('exportAnyway'));
  await sleep(80);
  assert.equal(page.calls.files.length, 0, 'C2 에서 차단되지 않음');
  assert.ok(page.calls.alert.some(text => /가져오기/.test(text)), page.calls.alert.join('|'));
  page.close?.();
});
