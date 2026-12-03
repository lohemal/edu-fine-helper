// A2 pending 삭제 보호·비-import variant(사용자 승인 2026-12-03 "A+B+C 안전성 보완 및 D 구현 착수" §2·§3).
// §2: blocker W2 성공(효과 권위)과 pending 삭제 권위를 분리 — 삭제 직전 현재 pending 을 다시 읽어 처리한 원문과 SRV1 digest 가 같을 때만 삭제.
//  불일치·판독 불가·조회 실패면 삭제하지 않고, 바뀐 요청을 덮어쓰거나 원래 요청으로 되돌리지 않는다.
//  보장 범위: 조회와 삭제 사이의 경쟁은 chrome.storage 에 조건부 삭제가 없어 남는다(완전한 경쟁 해결 아님 — 아래 시험은 고정된 합성 시나리오만).
// §3: strict-valid done 이 있는데 새 요청 내용이 다르면(variant) 적용·성공 응답·pending 삭제 없음, Excel 차단, 재처리마다 쓰기 없음.
// 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, seedDraft, P1_ITEMS } = require('./helpers/editor-page');

const R = 'r1-a2guard-0001';
const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const patchOp = (name, extra = {}) => ({ type: 'patch', source: 'editor', requestId: R, createdAt: '2026-11-28T00:00:00.000Z', baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name }, baseRev: 0 }], ...extra });
const snapshot = value => JSON.parse(JSON.stringify(value));
const blockers = storage => storage.data.draft.unverifiableRequests || {};
const U = storage => storage.ensureWorker().context.HelperUtils;

async function unverifiableStorage(op = patchOp('원래')) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.done = { ...(storage.data.draft.done || {}), [R]: { t: 0, h: null, s: 'applied' } };
  storage.data[opKey(R)] = op;
  storage.worker.kill();
  return storage;
}
// blocker W2(draft 에 unverifiableRequests 가 처음 들어가는 set) 직후 1회 실행
// 교체된 원문이 사라지지 않았는지: pending 으로 남아 있거나, 다음 회차에서 그 원문 자체의 blocker(rawOp)로 보존됐어야 한다.
const replacementPreserved = (storage, replacement) => {
  const pending = storage.data[opKey(R)];
  if (pending !== undefined && JSON.stringify(snapshot(pending)) === JSON.stringify(snapshot(replacement))) return 'pending';
  return Object.values(blockers(storage)).some(entry => JSON.stringify(snapshot(entry.rawOp)) === JSON.stringify(snapshot(replacement))) ? 'blocker' : null;
};
const afterBlockerW2 = (storage, fn) => {
  let fired = false;
  storage.afterSet = value => { if (!fired && value.draft?.unverifiableRequests && Object.keys(value.draft.unverifiableRequests).length) { fired = true; fn(); } };
};

// ==== §2 pending 삭제 보호 ==========================================================================
test('A2 삭제 보호 #1: 처리한 원문과 같은 pending 은 blocker W2·readback 뒤 정상 삭제', async () => {
  const storage = await unverifiableStorage();
  await apply(storage, R);
  assert.equal(Object.keys(blockers(storage)).length, 1);
  assert.equal(storage.keys('draftOp:').length, 0);
});
test('A2 삭제 보호 #2: W2 직후 다른 내용으로 교체된 pending 은 삭제하지 않고(덮어쓰기·복원 없음) blocker 는 원래 원문 기준', async () => {
  const storage = await unverifiableStorage();
  const replacement = patchOp('교체된 내용');
  afterBlockerW2(storage, () => { storage.data[opKey(R)] = snapshot(replacement); });
  await apply(storage, R);
  storage.afterSet = null;
  // 처리한 원문(원래)과 다르므로 이 회차의 삭제 대상이 아니다. 교체 원문은 그대로 남거나 이후 회차에서 자기 blocker 로 보존된 뒤에만 정리된다.
  assert.ok(replacementPreserved(storage, replacement), '교체된 pending 원문이 사라짐(덮어쓰기·삭제)');
  assert.ok(Object.values(blockers(storage)).some(entry => entry.rawOp.changes[0].item.name === '원래'), '원래 원문 blocker 가 없음·바뀜');
  assert.ok(!Object.values(blockers(storage)).some(entry => entry.rawOp.changes[0].item.name === '원래' && entry.rawOp.createdAt !== '2026-11-28T00:00:00.000Z'));
  storage.worker.kill();
});
test('A2 삭제 보호 #3: 삭제 직전 pending 조회가 실패하면 삭제하지 않는다', async () => {
  const storage = await unverifiableStorage();
  const before = snapshot(storage.data[opKey(R)]);
  const realGet = storage.get.bind(storage);
  afterBlockerW2(storage, () => {
    storage.get = key => { if (key === opKey(R) || (Array.isArray(key) && key.includes(opKey(R)))) throw new Error('IO error: read failed'); return realGet(key); };
  });
  await apply(storage, R);
  storage.get = realGet;
  storage.afterSet = null;
  assert.equal(Object.keys(blockers(storage)).length, 1, 'W2 권위(blocker)는 유지');
  assert.deepEqual(snapshot(storage.data[opKey(R)]), before, '조회 실패인데 pending 삭제');
  storage.worker.kill();
});
test('A2 삭제 보호 #4: 같은 requestId·같은 요청 내용(hv2)이어도 원문이 다르면(createdAt 다름) 삭제하지 않는다', async () => {
  const storage = await unverifiableStorage();
  const sameContentOtherRaw = patchOp('원래', { createdAt: '2026-11-28T00:00:01.000Z' });
  afterBlockerW2(storage, () => { storage.data[opKey(R)] = snapshot(sameContentOtherRaw); });
  await apply(storage, R);
  storage.afterSet = null;
  assert.ok(replacementPreserved(storage, sameContentOtherRaw), '원문이 다른 pending 이 삭제됨');
  storage.worker.kill();
});
test('A2 삭제 보호 #5: W2 성공 뒤 pending 삭제가 실패하고 재시작·재처리되면 새 blocker·audit 없이(R0) 같은 원문 pending 만 정리', async () => {
  const storage = await unverifiableStorage();
  storage.failRemove = key => key === opKey(R); // 첫 회차 동안 pending 삭제가 계속 실패(회차 안 재시도 포함)
  await apply(storage, R);
  assert.equal(storage.keys('draftOp:').length, 1, '전제: 삭제 실패로 pending 남음');
  const after = snapshot({ b: storage.data.draft.unverifiableRequests, a: storage.data.draft.auditWarnings });
  storage.failRemove = null;
  storage.worker.kill(); // 재시작
  await processAll(storage);
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.deepEqual(snapshot({ b: storage.data.draft.unverifiableRequests, a: storage.data.draft.auditWarnings }), after, 'blocker·audit 가 다시 쓰임');
});

// ==== §3 비-import variant ==========================================================================
async function variantStorage(op) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.done = { ...(storage.data.draft.done || {}), [R]: { t: 1, hv: 2, h: 's256:' + 'Q'.repeat(43), s: 'applied' } };
  storage.data[opKey(R)] = op;
  storage.worker.kill();
  return storage;
}
test('A2 variant: strict done·다른 내용 patch — 적용·성공 응답 없음, 원 done 의 판정 필드 불변, pending 원문 보존, Excel 차단', async () => {
  const storage = await variantStorage(patchOp('다른 내용'));
  const doneBefore = snapshot(storage.data.draft.done[R]);
  const itemsBefore = snapshot(storage.data.draft.items);
  const before = snapshot(storage.data[opKey(R)]);
  const response = await apply(storage, R);
  assert.ok(!['applied', 'duplicate'].includes(response.result.status), response.result.status);
  const doneAfter = storage.data.draft.done[R];
  for (const field of ['t', 'hv', 'h', 's']) assert.deepEqual(doneAfter[field], doneBefore[field], `done.${field} 변경`);
  assert.deepEqual(snapshot(storage.data.draft.items), itemsBefore);
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)]);
  assert.deepEqual(snapshot(storage.data[opKey(R)]), before);
  assert.ok(U(storage).a2.excelGate(snapshot(storage.data)).some(reason => reason === 'variant-pending' || reason === 'quarantined-pending'));
  storage.worker.kill();
});
test('A2 variant: 보존된 variant pending 을 여러 회차 처리해도 저장 상태를 다시 쓰지 않는다', async () => {
  const storage = await variantStorage(patchOp('다른 내용'));
  await apply(storage, R);
  const after = snapshot({ draft: storage.data.draft, rejected: storage.keys('draftOpRejected:') });
  for (let i = 0; i < 3; i++) await processAll(storage);
  assert.deepEqual(snapshot({ draft: storage.data.draft, rejected: storage.keys('draftOpRejected:') }), after);
  storage.worker.kill();
});
test('A2 variant: 격리 원문 상한으로 요약만 남는(xs·capped) 경우에도 pending 보존·Excel 차단', async () => {
  const storage = await variantStorage(patchOp('요약만'));
  storage.data.draft.done[R].capped = { at: 't', rn: 1 };
  await apply(storage, R);
  assert.deepEqual(storage.keys('draftOp:'), [opKey(R)]);
  assert.ok(U(storage).a2.excelGate(snapshot(storage.data)).includes('variant-pending'));
  storage.worker.kill();
});
