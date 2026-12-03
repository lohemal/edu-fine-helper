// A2 비-import request-scoped blocker writer (cond3:48·:50·:81, 사용자 승인 2026-12-03 "로컬 통합 후보 구성 및 A2 writer 구현 승인" §4).
// schema: draft.unverifiableRequests[blockerId] = 8필드 exact {blockerId,opType,sourceRequestId,sourceRequestDigest,reason,createdAt,rawOp,recordDigest},
//  draft.auditWarnings[auditId] = 5필드 exact {auditId,event,subjectId,subjectDigest,at}. 부재 = 빈 상태, null·형식 손상 = 손상(fail-closed·Excel 차단).
// event: E1 request-unverifiable-blocked, E2 request-unverifiable-discarded (E3 import-request-rejected 는 조건 ② 회차).
// W2 = draft 한 번 set + readback exact 확인 뒤에만 pending 삭제. 해제는 A(replacesUnverifiable token 결속 새 요청 applied 와 같은 W2)·B(discard op)만.
// 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createStorage, seedDraft, P1_ITEMS, openEditor } = require('./helpers/editor-page');

const R = 'r1-a2blk-0001';
const R2 = 'r1-a2blk-0002';
const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const patchOp = (id, name, extra = {}) => ({ type: 'patch', source: 'editor', requestId: id, createdAt: '2026-11-28T00:00:00.000Z', baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name }, baseRev: 0 }], ...extra });
const snapshot = value => JSON.parse(JSON.stringify(value));
const DIGEST_RE = /^s256:[A-Za-z0-9_-]{43}$/;
const b64url = buffer => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function storageWith({ done = () => ({ t: 0, h: null, s: 'applied' }), op = patchOp(R, 'N'), extraDraft = {}, extra = {}, hasDone = true } = {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  const context = storage.ensureWorker().context;
  const h = await context.DraftCoordinator.hashOpV2(op);
  if (hasDone) storage.data.draft.done = { ...(storage.data.draft.done || {}), [op.requestId]: done(h) };
  Object.assign(storage.data.draft, extraDraft);
  Object.assign(storage.data, extra);
  storage.data[opKey(op.requestId)] = op;
  storage.worker.kill();
  return storage;
}
const U = storage => storage.ensureWorker().context.HelperUtils;
const blockers = storage => storage.data.draft.unverifiableRequests || {};
const audits = storage => storage.data.draft.auditWarnings || {};

// ==== 순수 함수 =====================================================================================
test('A2 buildBlocker: 8필드 exact, blockerId·sourceRequestDigest 는 p0ids, recordDigest 는 계약식(독립 해시), createdAt epoch ms', async () => {
  const storage = await storageWith();
  const u = U(storage);
  const raw = storage.data[opKey(R)];
  const built = u.a2.buildBlocker(raw, R, 1764374400000);
  assert.equal(built.ok, true);
  const e = built.entry;
  assert.deepEqual(Object.keys(e).sort(), ['blockerId', 'createdAt', 'opType', 'rawOp', 'reason', 'recordDigest', 'sourceRequestDigest', 'sourceRequestId']);
  const inRealm = value => u.a2.realmCopy(value).value; // 시험 값은 worker realm 으로 복사한 뒤 계산(SRV1 은 같은 realm 평범 객체만)
  const srd = u.p0ids.sourceRequestDigest(inRealm(raw)).digest;
  assert.equal(e.sourceRequestDigest, srd);
  assert.equal(e.blockerId, u.p0ids.blockerId(inRealm({ opType: 'patch', sourceRequestId: R, sourceRequestDigest: srd, reason: 'request-replay-unverifiable' })).id);
  assert.equal(e.reason, 'request-replay-unverifiable');
  assert.equal(e.createdAt, 1764374400000);
  assert.deepEqual(snapshot(e.rawOp), snapshot(raw));
  const enc = u.srv1.encode(inRealm({ domain: 'request-unverifiable-record:v1', blockerId: e.blockerId, opType: 'patch', sourceRequestId: R, sourceRequestDigest: srd, reason: 'request-replay-unverifiable', createdAt: 1764374400000, rawOp: e.rawOp }));
  assert.equal(e.recordDigest, 's256:' + b64url(crypto.createHash('sha256').update(enc.text, 'utf8').digest()));
  assert.equal(u.a2.blockerEntryValid(e.blockerId, e), true);
  // import·알 수 없는 type·SRV1 불가 rawOp → 만들지 않음(fail-closed)
  assert.equal(u.a2.buildBlocker({ ...raw, type: 'import' }, R, 1).ok, false);
  assert.equal(u.a2.buildBlocker({ ...raw, baseSeq: NaN }, R, 1).ok, false);
  assert.equal(u.a2.buildBlocker(raw, R, -1).ok, false);
  assert.equal(u.a2.buildBlocker(raw, R, 1.5).ok, false);
});
test('A2 blockerEntryValid: key 불일치·초과/누락 필드·reason·srd 재계산 불일치·recordDigest 불일치·createdAt 형식 → false', async () => {
  const storage = await storageWith();
  const u = U(storage);
  const e = snapshot(u.a2.buildBlocker(storage.data[opKey(R)], R, 5).entry);
  assert.equal(u.a2.blockerEntryValid(e.blockerId, e), true);
  const bad = [
    ['key', 'request-unverifiable:v1:' + 'A'.repeat(43), e],
    ['extra', e.blockerId, { ...e, extra: 1 }],
    ['missing', e.blockerId, (({ reason, ...rest }) => rest)(e)],
    ['reason', e.blockerId, { ...e, reason: 'request-expired' }],
    ['rawOp changed', e.blockerId, { ...e, rawOp: { ...e.rawOp, baseSeq: 9 } }],
    ['recordDigest', e.blockerId, { ...e, recordDigest: 's256:' + 'B'.repeat(43) }],
    ['createdAt', e.blockerId, { ...e, createdAt: '2026-11-28' }],
    ['null', e.blockerId, null]
  ];
  for (const [label, key, entry] of bad) assert.equal(u.a2.blockerEntryValid(key, entry), false, label);
  // phase1 만 다른 rawOp 로 저장된 entry 도 자기 recordDigest 가 맞으면 유효(같은 blockerId — CR-GAP12)
  const withPhase1 = u.a2.buildBlocker({ ...storage.data[opKey(R)], phase1: { hv: 2, h: 's256:' + 'C'.repeat(43) } }, R, 5).entry;
  assert.equal(withPhase1.blockerId, e.blockerId);
  assert.equal(u.a2.blockerEntryValid(withPhase1.blockerId, snapshot(withPhase1)), true);
});
test('A2 audit: auditId 식(at 제외)·5필드 exact·event enum·subject 형식, 손상 판정', async () => {
  const storage = await storageWith();
  const u = U(storage);
  const subjectId = 'request-unverifiable:v1:' + 'D'.repeat(43);
  const subjectDigest = 's256:' + 'E'.repeat(43);
  const built = u.a2.buildAudit('request-unverifiable-blocked', subjectId, subjectDigest, 7);
  assert.equal(built.ok, true);
  const enc = u.srv1.encode(u.a2.realmCopy({ domain: 'audit-warning-id:v1', event: 'request-unverifiable-blocked', subjectId, subjectDigest }).value);
  assert.equal(built.entry.auditId, 'audit:v1:' + b64url(crypto.createHash('sha256').update(enc.text, 'utf8').digest()));
  assert.deepEqual(Object.keys(built.entry).sort(), ['at', 'auditId', 'event', 'subjectDigest', 'subjectId']);
  assert.equal(u.a2.buildAudit('request-unverifiable-blocked', subjectId, subjectDigest, 99).entry.auditId, built.entry.auditId, 'at 이 auditId 에 들어감');
  const a = snapshot(built.entry);
  assert.equal(u.a2.auditEntryValid(a.auditId, a), true);
  for (const [label, entry] of [['event', { ...a, event: 'import-quarantine-source-discarded' }], ['extra', { ...a, x: 1 }], ['at', { ...a, at: -1 }], ['subject', { ...a, subjectId: 'x' }], ['digest', { ...a, subjectDigest: 'y' }]])
    assert.equal(u.a2.auditEntryValid(a.auditId, entry), false, label);
  assert.equal(u.a2.buildAudit('import-request-rejected', 'import-reject:v1:' + 'F'.repeat(43), subjectDigest, 1).ok, true, 'E3 형식');
  assert.equal(u.a2.buildAudit('import-request-rejected', subjectId, subjectDigest, 1).ok, false, 'E3 는 rejectionId 만');
});
test('A2 container 상태: 부재 = 빈, null·배열·원시값·accessor·entry 손상 = 손상', async () => {
  const storage = await storageWith();
  const u = U(storage);
  assert.equal(u.a2.containerState({}, 'unverifiableRequests').state, 'absent');
  assert.equal(u.a2.containerState({ unverifiableRequests: {} }, 'unverifiableRequests').state, 'ok');
  for (const v of [null, [], 0, 'x']) assert.equal(u.a2.containerState({ unverifiableRequests: v }, 'unverifiableRequests').state, 'corrupt', JSON.stringify(v));
  assert.equal(u.a2.containerState({ auditWarnings: { k: 1 } }, 'auditWarnings').state, 'corrupt');
  const acc = {}; Object.defineProperty(acc, 'auditWarnings', { get() { throw new Error('getter'); }, enumerable: true });
  assert.equal(u.a2.containerState(acc, 'auditWarnings').state, 'corrupt');
});

// ==== coordinator writer: 비-import unverifiable → blocker + E1 audit (한 W2, readback 뒤 pending 삭제) =========
test('A2 writer: hashless done 의 patch 재도착 → blocker 1건·E1 audit 1건·pending 삭제, done·품목 불변, 성공 응답 없음', async () => {
  const storage = await storageWith();
  const doneBefore = snapshot(storage.data.draft.done[R]);
  const itemsBefore = snapshot(storage.data.draft.items);
  const response = await apply(storage, R);
  assert.ok(!['applied', 'duplicate'].includes(response.result.status), response.result.status);
  const u = U(storage);
  const list = Object.entries(blockers(storage));
  assert.equal(list.length, 1);
  const [key, entry] = list[0];
  assert.equal(u.a2.blockerEntryValid(key, entry), true);
  assert.equal(entry.sourceRequestId, R);
  assert.equal(entry.opType, 'patch');
  const auditList = Object.values(audits(storage));
  assert.equal(auditList.length, 1);
  assert.equal(auditList[0].event, 'request-unverifiable-blocked');
  assert.equal(auditList[0].subjectId, key);
  assert.equal(auditList[0].subjectDigest, entry.recordDigest);
  assert.equal(storage.keys('draftOp:').length, 0, 'blocker W2 성공 뒤 pending 삭제');
  assert.deepEqual(snapshot(storage.data.draft.done[R]), doneBefore, 'done 수정 금지');
  assert.deepEqual(snapshot(storage.data.draft.items), itemsBefore);
});
test('A2 writer: 같은 요청이 phase1 만 다르게 다시 오면 blocker·audit 를 새로 만들지 않고(R0) pending 만 정리', async () => {
  const storage = await storageWith();
  await apply(storage, R);
  const before = snapshot({ b: blockers(storage), a: audits(storage) });
  storage.data[opKey(R)] = { ...patchOp(R, 'N'), phase1: { hv: 2, h: 's256:' + 'Z'.repeat(43) } };
  storage.worker.kill();
  await apply(storage, R);
  assert.deepEqual(snapshot({ b: blockers(storage), a: audits(storage) }), before);
  assert.equal(storage.keys('draftOp:').length, 0);
});
for (const [label, done] of [['hv1', () => ({ t: 1, h: 'abc', hv: 1, s: 'stale' })], ['형식 손상', h => ({ t: 'x', hv: 2, h, s: 'applied' })], ['null', () => null]]) {
  test(`A2 writer: ${label} done 도 같은 blocker 경로`, async () => {
    const storage = await storageWith({ done });
    await apply(storage, R);
    assert.equal(Object.keys(blockers(storage)).length, 1);
    assert.equal(storage.keys('draftOp:').length, 0);
  });
}
test('A2 writer: done 없음·appliedOps 에만 있음 → 재적용하지 않고 blocker', async () => {
  const storage = await storageWith({ hasDone: false });
  storage.data.draft.appliedOps = [...(storage.data.draft.appliedOps || []), R];
  const itemsBefore = snapshot(storage.data.draft.items);
  await apply(storage, R);
  assert.deepEqual(snapshot(storage.data.draft.items), itemsBefore, '재적용');
  assert.equal(Object.keys(blockers(storage)).length, 1);
});
test('A2 writer: 완료 기록 prune(requestTime <= doneWatermark) 비-import → blocker(과거 적용 추정 없음)', async () => {
  const storage = await storageWith({ hasDone: false, extraDraft: { doneWatermark: Date.parse('2030-01-01T00:00:00.000Z') } });
  const itemsBefore = snapshot(storage.data.draft.items);
  const response = await apply(storage, R);
  assert.ok(!['applied', 'duplicate'].includes(response.result.status));
  assert.deepEqual(snapshot(storage.data.draft.items), itemsBefore);
  assert.equal(Object.keys(blockers(storage)).length, 1);
  assert.equal(storage.keys('draftOp:').length, 0);
});

// ==== fail-closed: W2 실패·readback 불일치·container/entry 손상 ===========================================
test('A2 writer fail-closed: W2 set 실패 → blocker 없음·pending 원문 보존', async () => {
  const storage = await storageWith();
  const before = snapshot(storage.data[opKey(R)]);
  storage.failWhen = value => Object.prototype.hasOwnProperty.call(value, 'draft');
  await apply(storage, R);
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)]);
  assert.deepEqual(snapshot(storage.data[opKey(R)]), before);
  assert.equal(storage.data.draft.unverifiableRequests, undefined);
  storage.failWhen = null;
  storage.worker.kill();
});
test('A2 writer fail-closed: readback 불일치(다른 writer 가 직후 blocker 를 지움) → pending 보존', async () => {
  const storage = await storageWith();
  storage.afterSet = value => { if (value.draft?.unverifiableRequests) { const d = storage.data.draft; d.unverifiableRequests = {}; } };
  await apply(storage, R);
  storage.afterSet = null;
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)]);
  storage.worker.kill();
});
for (const [label, extraDraft] of [
  ['unverifiableRequests null', { unverifiableRequests: null }],
  ['unverifiableRequests 배열', { unverifiableRequests: [] }],
  ['auditWarnings null', { auditWarnings: null }],
  ['auditWarnings entry 손상', { auditWarnings: { 'audit:v1:x': { bad: 1 } } }]
]) {
  test(`A2 writer fail-closed: ${label} → W2 없음·원값 보존·pending 보존`, async () => {
    const storage = await storageWith({ extraDraft });
    const draftBefore = snapshot(storage.data.draft);
    await apply(storage, R);
    assert.deepEqual(storage.keys('draftOp:'), [opKey(R)]);
    assert.deepEqual(snapshot(storage.data.draft), draftBefore, 'draft 가 다시 쓰임');
    storage.worker.kill();
  });
}
test('A2 writer fail-closed: 같은 blockerId 의 손상 entry → 덮어쓰지 않고 pending 보존', async () => {
  const probe = await storageWith();
  const id = U(probe).a2.buildBlocker(probe.data[opKey(R)], R, 1).entry.blockerId;
  const storage = await storageWith({ extraDraft: { unverifiableRequests: { [id]: { blockerId: id, broken: true } } } });
  await apply(storage, R);
  assert.deepEqual(snapshot(blockers(storage)[id]), { blockerId: id, broken: true });
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)]);
  storage.worker.kill();
});
test('A2 writer: 같은 auditId 유효 entry 가 이미 있으면(R2) 원래 at 그대로 재사용', async () => {
  const probe = await storageWith();
  const u = U(probe);
  const entry = u.a2.buildBlocker(probe.data[opKey(R)], R, 1).entry;
  // 기존 blocker 는 없고 audit 만 있는 상태 — auditId 는 blockerId·recordDigest 에 결속되므로 createdAt 이 같아야 같은 id. 여기서는 createdAt 을 맞추기 위해 시계 고정
  const storage = await storageWith();
  const audit = u.a2.buildAudit('request-unverifiable-blocked', entry.blockerId, entry.recordDigest, 42).entry;
  storage.data.draft.auditWarnings = { [audit.auditId]: snapshot(audit) };
  const w = storage.ensureWorker();
  require('node:vm').runInContext('Date.now = () => 1;', w.context); // worker realm 시계 고정(createdAt = 1 → 같은 recordDigest·auditId)
  await apply(storage, R);
  assert.equal(audits(storage)[audit.auditId].at, 42, '기존 at 재사용');
  assert.equal(Object.keys(audits(storage)).length, 1);
});

// ==== import 는 조건 ② 회차 — 이번에는 blocker 를 만들지 않고 pending 보존 ===================================
test('A2 writer: import 의 hashless done 재도착은 비-import blocker 를 만들지 않고 pending 보존(조건 ② rejection writer 후속)', async () => {
  const op = { type: 'import', source: 'popup', requestId: R, createdAt: '2026-11-28T00:00:00.000Z', mall: '11번가', baseSeq: 0, items: [{ name: '합성', quantity: 1, totalPrice: 1000 }] };
  const storage = await storageWith({ op });
  const doneBefore = snapshot(storage.data.draft.done[R]);
  const itemsBefore = snapshot(storage.data.draft.items);
  const response = await apply(storage, R);
  assert.equal(storage.data.draft.unverifiableRequests, undefined);
  // P-8 조건 ② rejection writer(cond3:54, 2026-12-03): 이전 기대 pending 원문 보존(draftOp:R 유지) → request-replay-unverifiable rejection 뒤 pending 정리,
  //  원문은 격리 기록(draftOpRejected:R, kind=code)에 보존, done[R]·품목 불변, 성공(applied) 아님.
  assert.equal(response.result.status, 'rejected');
  assert.equal(response.result.code, 'request-replay-unverifiable');
  assert.deepEqual(storage.keys('draftOp:'), []);
  const kept = storage.data[`draftOpRejected:${R}`];
  assert.equal(kept.kind, 'request-replay-unverifiable');
  assert.deepEqual(snapshot(kept.op), snapshot(op));
  assert.deepEqual(snapshot(storage.data.draft.done[R]), doneBefore);
  assert.deepEqual(snapshot(storage.data.draft.items), itemsBefore);
});

// ==== 해제 B: discard op ===========================================================================
async function blockedStorage() {
  const storage = await storageWith();
  await apply(storage, R);
  const [blockerId, entry] = Object.entries(blockers(storage))[0];
  return { storage, blockerId, recordDigest: entry.recordDigest };
}
test('A2 해제 B: {type:request-unverifiable-discard, blockerId, recordDigest} → 같은 W2 에서 blocker 제거·E2 audit·done applied, 원 done 불변', async () => {
  const { storage, blockerId, recordDigest } = await blockedStorage();
  const doneBefore = snapshot(storage.data.draft.done[R]);
  storage.data[opKey(R2)] = { type: 'request-unverifiable-discard', source: 'editor', requestId: R2, createdAt: '2026-11-29T00:00:00.000Z', blockerId, recordDigest };
  storage.worker.kill();
  const response = await apply(storage, R2);
  assert.equal(response.result.status, 'applied');
  assert.equal(blockers(storage)[blockerId], undefined);
  const e2 = Object.values(audits(storage)).filter(a => a.event === 'request-unverifiable-discarded');
  assert.equal(e2.length, 1);
  assert.equal(e2[0].subjectId, blockerId);
  assert.equal(e2[0].subjectDigest, recordDigest);
  assert.equal(storage.data.draft.done[R2].s, 'applied');
  assert.deepEqual(snapshot(storage.data.draft.done[R]), doneBefore);
  assert.equal(storage.keys('draftOp:').length, 0);
});
test('A2 해제 B: token 불일치(recordDigest 다름·blocker 없음) → blocker 유지, 적용 없음(stale)', async () => {
  const { storage, blockerId } = await blockedStorage();
  storage.data[opKey(R2)] = { type: 'request-unverifiable-discard', source: 'editor', requestId: R2, createdAt: '2026-11-29T00:00:00.000Z', blockerId, recordDigest: 's256:' + 'X'.repeat(43) };
  storage.worker.kill();
  const response = await apply(storage, R2);
  assert.equal(response.result.status, 'stale');
  assert.ok(blockers(storage)[blockerId], 'blocker 제거됨');
});

// ==== 해제 A: replacesUnverifiable 결속 새 요청 ========================================================
test('A2 해제 A: 같은 op type 새 requestId 요청에 {blockerId,recordDigest} 결속 → applied 와 같은 W2 에서 blocker 제거, opContent 에 포함', async () => {
  const { storage, blockerId, recordDigest } = await blockedStorage();
  const op = patchOp(R2, '다시 입력', { replacesUnverifiable: { blockerId, recordDigest } });
  const u = U(storage);
  assert.deepEqual(snapshot(u.opContent(op).replacesUnverifiable), { blockerId, recordDigest }, 'opContent 미포함');
  storage.data[opKey(R2)] = op;
  storage.worker.kill();
  const response = await apply(storage, R2);
  assert.equal(response.result.status, 'applied');
  assert.equal(blockers(storage)[blockerId], undefined);
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, '다시 입력');
});
test('A2 해제 A: token 불일치·다른 op type 이면 요청은 적용되어도 blocker 는 유지(거짓 해제 없음)', async () => {
  const { storage, blockerId } = await blockedStorage();
  storage.data[opKey(R2)] = patchOp(R2, '다시 입력', { replacesUnverifiable: { blockerId, recordDigest: 's256:' + 'Y'.repeat(43) } });
  storage.worker.kill();
  await apply(storage, R2);
  assert.ok(blockers(storage)[blockerId]);
});

// ==== Excel C1/C2 차단 ==============================================================================
test('A2 excelGate: blocker 있음·container 손상·audit 손상·무효 done pending 은 차단 사유, 정상 상태는 빈 목록', async () => {
  const { storage } = await blockedStorage();
  const u = U(storage);
  assert.ok(u.a2.excelGate(snapshot(storage.data)).includes('unverifiable-blocker'));
  const clean = await storageWith({ hasDone: false });
  delete clean.data[opKey(R)];
  assert.deepEqual([...u.a2.excelGate(snapshot(clean.data))], []);
  assert.ok(u.a2.excelGate({ draft: { unverifiableRequests: null } }).includes('unverifiable-corrupt'));
  assert.ok(u.a2.excelGate({ draft: { auditWarnings: { a: 1 } } }).includes('audit-corrupt'));
  const pendingInvalid = await storageWith();
  assert.ok(u.a2.excelGate(snapshot(pendingInvalid.data)).includes('unverifiable-pending'));
});
test('A2 Excel: blocker 가 있으면 편집기 Excel 생성(C1)을 막고 파일을 만들지 않는다', async () => {
  const { storage } = await blockedStorage();
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(page.calls.files.length, 0, 'Excel 생성됨');
  assert.ok(page.calls.alert.some(text => /확인되지 않은 저장 요청|Excel/.test(text)), page.calls.alert.join('|'));
});
