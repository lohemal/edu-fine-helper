// 실제 Chrome 실측(2026-12-03, M6) 후속: 처리 중 같은 pending key(draftOp:<id>)가 다른 내용으로 덮이면, 일반 적용·종결 경로의
//  무조건 pending 삭제(safeRemove)가 덮인 새 원문을 흔적 없이 지운다(실측 150회 중 140회). 이미 승인된 pending 삭제 보호 원칙
//  (A2 removePendingIfSame — 처리한 원문과 현재 pending 이 같을 때만 삭제)을 남은 경로에 적용하는지 확인한다.
//  합성 데이터만. 한계: vm 모의 저장소 — 덮어쓰기 시점을 draft 완료 쓰기 직후로 결정적으로 주입한다(get→remove 사이 경쟁 자체는 남음).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, seedDraft, P1_ITEMS } = require('./helpers/editor-page');

const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const CREATED = '2026-12-03T00:00:00.000Z';
const nameOf = op => op?.changes?.[0]?.item?.name;
// B 원문이 어디엔가 남아 있는지: pending · 격리(draftOpRejected) · 확인 필요 blocker · 적용 결과
function traceOf(storage, id, B) {
  const same = value => JSON.stringify(value) === JSON.stringify(B);
  if (same(storage.data[opKey(id)])) return 'pending';
  if (Object.entries(storage.data).some(([key, value]) => key.startsWith('draftOpRejected:') && same(value?.op))) return 'quarantined';
  if (Object.values(storage.data.draft?.unverifiableRequests || {}).some(entry => same(entry?.rawOp))) return 'blocker';
  if ((storage.data.draft?.items || []).some(item => item.name === nameOf(B))) return 'applied';
  return null;
}
async function base() {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  return storage;
}
// draft 에 이 요청의 완료 기록이 처음 쓰인 직후 pending 을 B 로 덮는다(다른 창의 같은 번호 다른 내용 쓰기 모의).
function overwriteAfterDone(storage, id, B) {
  let fired = false;
  storage.afterSet = value => {
    if (fired || !Object.prototype.hasOwnProperty.call(value, 'draft') || !value.draft?.done?.[id]) return;
    fired = true;
    storage.data[opKey(id)] = JSON.parse(JSON.stringify(B));
  };
  return () => fired;
}
function patchPair(storage, id, extra = {}) {
  const item = storage.data.draft.items[0];
  const rev = storage.data.draft.revs?.[item.id] ?? 0;
  const base = { type: 'patch', source: 'editor', requestId: id, createdAt: CREATED, baseSeq: storage.data.draft.seq, ...extra };
  return {
    A: { ...base, changes: [{ id: item.id, baseRev: rev, item: { ...item, name: '처리한 내용 A' } }] },
    B: { ...base, changes: [{ id: item.id, baseRev: rev, item: { ...item, name: '덮어쓴 내용 B' } }] }
  };
}

test('PENDING-GUARD 적용 경로: 처리 중 pending 이 다른 내용으로 덮이면 지우지 않고 보존 → 다음 회차에 변형으로 원문 보존', async () => {
  const storage = await base();
  const { A, B } = patchPair(storage, 'r1-pg-apply-01');
  storage.data[opKey(A.requestId)] = A;
  const fired = overwriteAfterDone(storage, A.requestId, B);
  const result = (await apply(storage, A.requestId)).result;
  storage.afterSet = null;
  assert.ok(fired(), '전제: 완료 기록 쓰기 직후 덮어쓰기 주입');
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.equal(storage.data.draft.items[0].name, '처리한 내용 A');
  assert.ok(traceOf(storage, A.requestId, B), '덮어쓴 원문 B 가 흔적 없이 사라짐');
  await processAll(storage);
  assert.ok(['pending', 'quarantined', 'blocker'].includes(traceOf(storage, A.requestId, B)), `다음 회차 뒤 B 흔적: ${traceOf(storage, A.requestId, B)}`);
  assert.equal(storage.data.draft.items[0].name, '처리한 내용 A', 'B 가 같은 번호로 적용됨');
});
test('PENDING-GUARD 종결 경로(stale baseRev 충돌 등): 처리 중 덮인 다른 내용 pending 을 지우지 않는다', async () => {
  const storage = await base();
  const item = storage.data.draft.items[0];
  const id = 'r1-pg-term-01';
  // 존재하지 않는 품목 patch → 종결(효과 없음) 경로
  const A = { type: 'patch', source: 'editor', requestId: id, createdAt: CREATED, baseSeq: 0, changes: [{ id: 'no-such-item', baseRev: 0, item: { ...item, id: 'no-such-item', name: '없는 품목 A' } }] };
  const B = { ...A, changes: [{ id: 'no-such-item', baseRev: 0, item: { ...item, id: 'no-such-item', name: '없는 품목 B' } }] };
  storage.data[opKey(id)] = A;
  const fired = overwriteAfterDone(storage, id, B);
  await apply(storage, id);
  storage.afterSet = null;
  assert.ok(fired(), '전제: 완료 기록 쓰기 직후 덮어쓰기 주입');
  assert.ok(traceOf(storage, id, B), '종결 경로에서 덮어쓴 원문 B 가 흔적 없이 사라짐');
});
test('PENDING-GUARD import 적용 경로: 처리 중 덮인 다른 내용 import pending 을 지우지 않는다', async () => {
  const storage = await base();
  const id = 'r1-pg-imp-01';
  const A = { type: 'import', source: 'popup', mall: '11번가', baseSeq: storage.data.draft.seq, requestId: id, createdAt: CREATED, items: [{ name: '가져온 A', quantity: 1, totalPrice: 1000 }] };
  const B = { ...A, items: [{ name: '가져온 B', quantity: 1, totalPrice: 2000 }] };
  storage.data[opKey(id)] = A;
  const fired = overwriteAfterDone(storage, id, B);
  await apply(storage, id);
  storage.afterSet = null;
  assert.ok(fired(), '전제: 완료 기록 쓰기 직후 덮어쓰기 주입');
  assert.ok(traceOf(storage, id, B) || Object.values(storage.data.draft.importStatus || {}).some(el => el?.sourceRequestId === id), 'import 원문 B 가 흔적 없이 사라짐');
});
test('PENDING-GUARD 대조: 덮어쓰기가 없으면 기존처럼 적용 뒤 pending 정리(남지 않음)', async () => {
  const storage = await base();
  const { A } = patchPair(storage, 'r1-pg-ctrl-01');
  storage.data[opKey(A.requestId)] = A;
  const result = (await apply(storage, A.requestId)).result;
  assert.equal(result.status, 'applied');
  assert.deepEqual(storage.keys(opKey(A.requestId)), []);
});
