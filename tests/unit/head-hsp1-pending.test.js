// HEAD H-SP-1 — 검증되지 않은 완료 기록(hashless·hv1·형식 손상 done)을 근거로 pending 원문(draftOp:*)을 지우지 않는다(cond3:48).
// 사용자 결정 2026-12-03 "GAP-12·H-SP-1 우선 해결" §3: 권위 있는 완료(strict-valid done) 또는 승인된 blocker/rejection 기록이 확인되기 전 삭제 금지,
//  unverified 를 성공으로 처리하지 않음, 기존 격리·variant 기록이 pending 보존을 대체하지 않음, 임시 저장 형식·삭제 우회 경로 금지(A2 writer 미구현).
// 이번 범위: 조정자 S-1(종결 재전송)·S-3(applied 재전송)·variant 기록 경로에서 done 이 strict 가 아니면 쓰기·삭제 0, 결과는 missing(store 회수 → unverified).
// 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createStorage, seedDraft, P1_ITEMS, openPopup } = require('./helpers/editor-page');

const R = 'r1-hsp1test-0001';
const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const patchOp = name => ({ type: 'patch', source: 'editor', requestId: R, createdAt: '2026-11-28T00:00:00.000Z', baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name }, baseRev: 0 }] });
const snapshot = value => JSON.parse(JSON.stringify(value));

// done 을 (h, legacy) 로 만든다 — h: 현재 요청 hv2 digest, legacy: 옛 32비트 hash(legacyOpHash)
async function storageWith({ done, op = patchOp('N'), opResult, extra = {} }) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  const context = storage.ensureWorker().context;
  const h = await context.DraftCoordinator.hashOpV2(op);
  const legacy = context.HelperUtils.legacyOpHash(op);
  storage.data.draft.done = { ...(storage.data.draft.done || {}), [R]: done(h, legacy) };
  if (opResult !== undefined) storage.data.draft.opResults = { ...(storage.data.draft.opResults || {}), [R]: opResult };
  Object.assign(storage.data, extra);
  storage.data[opKey(R)] = op;
  storage.worker.kill();
  return storage;
}
// A2(2026-12-03 승인) 이후: 이 파일의 무효 done 요청은 비-import(patch)이므로 pending 은 request-scoped blocker+audit W2 가 readback 으로 확인된 뒤에만 정리된다.
//  이전 기대(pending 키 유지)는 A2 writer 가 없던 H-SP-1 단계 기준. 원문은 blocker.rawOp 에 byte 그대로 남아야 하고, 그 밖 불변식(done·품목·seq·격리)은 그대로.
function expectPreserved(storage, before, label) {
  const entries = Object.entries(storage.data.draft.unverifiableRequests || {});
  assert.equal(entries.length, 1, `${label}: blocker 없음 — 권위 기록 없이 pending 이 정리됨`);
  assert.deepEqual(snapshot(entries[0][1].rawOp), before.pending, `${label}: blocker 의 원문이 pending 원문과 다름`);
  assert.equal(entries[0][1].sourceRequestId, R);
  assert.equal(storage.keys('draftOp:').length, 0, `${label}: blocker 확인 뒤 pending 정리 안 됨`);
  assert.deepEqual(snapshot(storage.data.draft.done[R]), before.done, `${label}: done 변경(원 done 은 어느 경로에서도 수정 금지)`);
  assert.deepEqual(snapshot(storage.data.draft.items), before.items, `${label}: 품목 변경(재적용)`);
  assert.equal(storage.data.draft.seq, before.seq, `${label}: seq 변경`);
  assert.deepEqual(storage.keys('draftOpRejected:'), before.rejected, `${label}: 새 격리 기록 — 격리가 pending 보존을 대체하지 않음`);
}
const capture = storage => ({ pending: snapshot(storage.data[opKey(R)]), done: snapshot(storage.data.draft.done[R]), items: snapshot(storage.data.draft.items), seq: storage.data.draft.seq, rejected: storage.keys('draftOpRejected:') });

// ==== S-1: 종결 상태(stale·invalid·rejected) 재전송, done 이 strict 아님 ==============================
const NON_STRICT_TERMINAL = [
  ['hash 없음 stale', () => ({ t: 1, s: 'stale' })],
  ['h null stale', () => ({ t: 1, h: null, s: 'stale' })],
  ['hv1 stale(옛 hash 일치)', (h, legacy) => ({ t: 1, h: legacy, hv: 1, s: 'stale' })],
  ['hv 없음·옛 hash 일치 rejected', (h, legacy) => ({ t: 1, h: legacy, s: 'rejected', e: 'conflict-key-occupied' })],
  ['t 정수 아님(형식 손상)', h => ({ t: 'x', hv: 2, h, s: 'stale' })],
  ['h 형식 손상', () => ({ t: 1, hv: 2, h: 's256:short', s: 'invalid', e: 'choice-missing' })],
  ['허용 밖 필드', h => ({ t: 1, hv: 2, h, s: 'stale', evil: 1 })],
  ['done 값 null(항목은 있음)', () => null],
  ['done 값 0(항목은 있음)', () => 0]
];
for (const [label, done] of NON_STRICT_TERMINAL) {
  test(`H-SP-1 S-1: 무효 종결 done(${label}) 재전송 — pending 원문·done·품목 보존, 성공·종결 결과 귀속 없음(missing)`, async () => {
    const storage = await storageWith({ done });
    const before = capture(storage);
    const response = await apply(storage, R);
    assert.equal(response.result.status, 'missing');
    expectPreserved(storage, before, label);
  });
}

// ==== S-3: applied done 재전송, done 이 strict 아님 =====================================================
const NON_STRICT_APPLIED = [
  ['이관 t=0 h null applied', () => ({ t: 0, h: null, s: 'applied' })],
  ['hv1 applied(옛 hash 일치)', (h, legacy) => ({ t: 1, h: legacy, hv: 1, s: 'applied' })],
  ['hv 없음 applied(옛 hash 일치)', (h, legacy) => ({ t: 1, h: legacy, s: 'applied' })],
  ['hv2 applied·t 손상', h => ({ t: -0.5, hv: 2, h, s: 'applied' })],
  ['hv2 applied·k 비문자열', h => ({ t: 1, hv: 2, h, s: 'applied', k: 7 })]
];
for (const [label, done] of NON_STRICT_APPLIED) {
  test(`H-SP-1 S-3: 무효 applied done(${label}) 재전송 — duplicate 성공 아님, pending 원문·done·품목 보존`, async () => {
    const storage = await storageWith({ done, opResult: { status: 'applied', requestId: R, conflictKey: null, conflicts: [], added: 0, skipped: 0 } });
    const before = capture(storage);
    const response = await apply(storage, R);
    assert.ok(!['applied', 'duplicate'].includes(response.result.status), response.result.status);
    assert.equal(response.result.status, 'missing');
    expectPreserved(storage, before, label);
  });
}
test('H-SP-1 S-3: 무효 applied done 의 해결 증거(c)로 충돌 기록을 정리하지 않는다', async () => {
  const conflictKey = 'draftConflict:c-hsp1';
  const storage = await storageWith({ done: () => ({ t: 0, h: null, s: 'applied', c: 'c-hsp1' }), extra: { [conflictKey]: { id: 'c-hsp1', items: [], at: 't' } } });
  const before = capture(storage);
  const conflictBefore = snapshot(storage.data[conflictKey]);
  await apply(storage, R);
  assert.ok(storage.keys('draftConflict:').includes(conflictKey), '충돌 기록 삭제');
  assert.deepEqual(snapshot(storage.data[conflictKey]), conflictBefore, '충돌 기록 변경');
  // 이 fixture 의 비정상 충돌 기록은 기존 충돌 키 분류(검토 격리 표식)로 draft 를 쓸 수 있어 seq 는 비교하지 않는다(H-SP-1 과 무관한 기존 동작).
  // A2 이후: pending 은 blocker 기록(원문 보존) 확인 뒤 정리.
  const entries = Object.values(storage.data.draft.unverifiableRequests || {});
  assert.equal(entries.length, 1);
  assert.deepEqual(snapshot(entries[0].rawOp), before.pending);
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.deepEqual(snapshot(storage.data.draft.done[R]), before.done);
  assert.deepEqual(snapshot(storage.data.draft.items), before.items);
});

// ==== variant: 같은 requestId·다른 내용인데 done 이 strict 아님 ==========================================
const NON_STRICT_VARIANT = [
  ['hv1 applied(옛 hash 불일치)', () => ({ t: 1, h: 'zzzz', hv: 1, s: 'applied' })],
  ['hv 없음 applied(옛 hash 불일치)', () => ({ t: 1, h: 'zzzz', s: 'applied' })],
  ['hv2 applied·digest 형식 손상', () => ({ t: 1, hv: 2, h: 's256:not-a-digest', s: 'applied' })]
];
for (const [label, done] of NON_STRICT_VARIANT) {
  test(`H-SP-1 variant: 무효 done(${label}) 과 다른 내용 — done 에 variant 증거를 쓰지 않고 격리로 대체하지 않으며 pending 보존`, async () => {
    const storage = await storageWith({ done });
    const before = capture(storage);
    const response = await apply(storage, R);
    assert.ok(!['applied', 'duplicate'].includes(response.result.status), response.result.status);
    assert.equal(response.result.status, 'missing');
    expectPreserved(storage, before, label);
  });
}

// ==== 반복 처리: 보존된 pending 이 회차마다 쓰기를 만들지 않는다 ==========================================
test('H-SP-1 반복: 첫 회차에 blocker 를 기록한 뒤 이후 회차는 저장 상태를 다시 쓰지 않는다', async () => {
  const storage = await storageWith({ done: () => ({ t: 0, h: null, s: 'applied' }) });
  const before = capture(storage);
  await processAll(storage);
  const draftAfterFirst = snapshot(storage.data.draft);
  for (let i = 0; i < 2; i++) await processAll(storage);
  expectPreserved(storage, before, '반복');
  assert.deepEqual(snapshot(storage.data.draft), draftAfterFirst, 'draft 가 회차마다 다시 쓰임');
});

// ==== 대조: strict-valid done 은 기존대로 정리(회귀 없음) =================================================
test('H-SP-1 대조: strict 종결 done(stale) 재전송은 기존대로 pending 정리·stale 결과', async () => {
  const storage = await storageWith({ done: h => ({ t: 1, hv: 2, h, s: 'stale', e: 'stale-version' }) });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'stale');
  assert.equal(storage.keys('draftOp:').length, 0);
});
test('H-SP-1 대조: strict applied done 재전송은 기존대로 duplicate·pending 정리', async () => {
  const storage = await storageWith({ done: h => ({ t: 1, hv: 2, h, s: 'applied' }), opResult: { status: 'applied', requestId: R, conflictKey: null, conflicts: [], added: 0, skipped: 0 } });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'duplicate');
  assert.equal(storage.keys('draftOp:').length, 0);
});
test('H-SP-1 대조(잔여 경로 기록): strict hv2 done 과 digest 가 다른 변형은 기존 variant 처리(격리·pending 정리) — A2 rejection/blocker writer 후속', async () => {
  const storage = await storageWith({ done: () => ({ t: 1, hv: 2, h: 's256:' + 'Q'.repeat(43), s: 'applied' }) });
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'rejected');
  // 사용자 승인 2026-12-03 §3: variant 는 pending 을 지우지 않는다(이전 "현재 동작 기록" = 격리 후 삭제). 응답은 rejected 그대로.
  assert.equal(storage.keys('draftOp:').length, 1, 'variant pending 이 삭제됨');
});

// ==== HVLESS-LOST 종단(SAME·CHANGED) — 실제 popup 저장 흐름 ============================================
const UPGRADE = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'p2-2de-upgrade-v1.json'), 'utf8'));
async function lostResponsePopup(storage) {
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  const w = popup.window;
  const real = w.chrome.runtime.sendMessage;
  w.chrome.runtime.sendMessage = async message => {
    await real(message);
    if (message?.type === 'DRAFT_APPLY') throw new Error('The message port closed before a response was received.');
    return undefined;
  };
  return w.DraftStore;
}
for (const [label, mutate] of [['SAME(같은 내용)', op => op], ['CHANGED(다른 내용)', op => ({ ...op, items: [{ ...op.items[0], name: '다른 내용' }] })]]) {
  test(`H-SP-1 HVLESS-LOST ${label}: hv 없는 완료 기록 + 응답 유실 — unverified, pending 원문·done·품목·seq 보존, 격리로 대체하지 않음`, async () => {
    const fixture = UPGRADE();
    const storage = createStorage(fixture.storage);
    await processAll(storage);
    const id = fixture.ops.dup.requestId;
    const doneBefore = snapshot(storage.data.draft.done[id]);
    const itemsBefore = snapshot(storage.data.draft.items);
    const seqBefore = storage.data.draft.seq;
    const rejectedBefore = storage.keys('draftOpRejected:');
    const DS = await lostResponsePopup(storage);
    const op = mutate(fixture.ops.dup);
    const result = await DS.submit(op);
    // 응답 유실 — store 는 sourceRequestId 로 rejection 을 회수하지 않으므로 성공이 아닌 unverified 그대로(거짓 성공 없음)
    assert.equal(result.status, 'error');
    assert.equal(result.unverified, true);
    // P-8 조건 ② rejection writer(cond3:48·54, 2026-12-03): 이전 기대 pending 원문 유지·격리 기록 없음·seq 불변(writer 전 보존)
    //  → hashless done 의 import 는 request-replay-unverifiable rejection: 원문을 멱등 격리(kind = code)로 먼저 보존한 뒤 pending 정리,
    //  importStatus['(unknown)']·done[rejectionId] 한 W2(seq +1), done[sourceRequestId]·품목 불변.
    assert.deepEqual(storage.keys('draftOp:'), [], 'rejection 확인 뒤 pending 정리 안 됨');
    const added = storage.keys('draftOpRejected:').filter(key => !rejectedBefore.includes(key));
    assert.equal(added.length, 1, `원문 격리 기록 ${added.length}건`);
    assert.equal(storage.data[added[0]].kind, 'request-replay-unverifiable');
    assert.equal(storage.data[added[0]].op.requestId, id);
    assert.deepEqual(snapshot(storage.data[added[0]].op.items), snapshot(op.items), '격리 원문 내용 불일치');
    assert.deepEqual(snapshot(storage.data.draft.done[id]), doneBefore, 'done 변경');
    assert.deepEqual(snapshot(storage.data.draft.items), itemsBefore, '품목 변경');
    assert.equal(storage.data.draft.seq, seqBefore + 1);
    const status = storage.data.draft.importStatus['(unknown)'];
    assert.equal(status.state, 'unsupported');
    assert.equal(status.code, 'request-replay-unverifiable');
    assert.equal(status.itemEffect, 0);
    assert.equal(status.sourceRequestId, id);
    assert.equal(status.seq, seqBefore + 1);
    assert.equal(storage.data.draft.done[status.requestId]?.s, 'applied', 'rejection 완료 기록 없음');
  });
}

// ==== M-HSP1-1(c): resolve not-open·기록 없음 — terminal(missing-conflict) 기록 전 pending 선삭제 금지 ==================
const resolveOp = () => ({ type: 'resolve', source: 'editor', requestId: R, createdAt: '2026-11-28T00:00:00.000Z', conflictId: 'r1-hsp1cfx-1', choices: { p1: 'incoming' } });
async function resolveStorage() {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data[opKey(R)] = resolveOp();
  storage.worker.kill();
  return storage;
}
test('H-SP-1 M-HSP1-1(c): 열린 충돌 아님·기록 없음 resolve — 종결 기록(draft set)이 실패하면 pending 원문 보존', async () => {
  const storage = await resolveStorage();
  const before = snapshot(storage.data[opKey(R)]);
  storage.failWhen = value => Object.prototype.hasOwnProperty.call(value, 'draft');
  await apply(storage, R);
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)], '종결 기록 실패 전에 pending 삭제');
  assert.deepEqual(snapshot(storage.data[opKey(R)]), before);
  assert.equal(storage.data.draft.done?.[R], undefined, '실패한 종결 기록이 남음');
  // 정리: 실패 주입 해제·worker 종료(보존된 pending 의 재시도 타이머 취소 — 기존 시험들과 같은 방식)
  storage.failWhen = null;
  storage.worker.kill();
});
test('H-SP-1 M-HSP1-1(c) 대조: 같은 resolve 가 정상 저장되면 기존대로 missing-conflict 종결 후 pending 정리', async () => {
  const storage = await resolveStorage();
  const response = await apply(storage, R);
  assert.equal(response.result.status, 'missing-conflict');
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.equal(storage.data.draft.done[R].s, 'invalid');
});
