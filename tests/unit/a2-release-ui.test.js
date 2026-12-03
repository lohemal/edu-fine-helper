// A2 blocker 해제 최소 UI(사용자 승인 2026-12-03 §3, cond3:48 (a)(b)·:50) — 기존 편집기 상태 영역·대화상자 패턴만 사용.
// 해제 B(폐기) 전체 type, 해제 A(다시 적용)는 patch 만. 원문 요약 표시·사용자 확인·제출 직전 blockerId·recordDigest 재검증·
// 응답 applied + 저장소 재조회로 blocker 제거 확인 전 성공 표시 금지·실패 시 blocker·원문 보존·다른 blocker 영향 없음.
// 합성 데이터만 사용한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, seedDraft, P1_ITEMS, openEditor, sleep, waitFor } = require('./helpers/editor-page');

const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const snapshot = value => JSON.parse(JSON.stringify(value));
const patch = (id, name) => ({ type: 'patch', source: 'editor', requestId: id, createdAt: '2026-11-28T00:00:00.000Z', baseSeq: 0, changes: [{ id: 'p1', item: { ...P1_ITEMS()[0], name }, baseRev: 0 }] });
const blockers = storage => storage.data.draft.unverifiableRequests || {};

async function blockedStorage(ids = ['r1-a2ui-0001']) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  for (const [index, id] of ids.entries()) {
    storage.data.draft.done = { ...(storage.data.draft.done || {}), [id]: { t: 0, h: null, s: 'applied' } };
    storage.data[opKey(id)] = patch(id, `확인 필요 ${index + 1}`);
    storage.worker.kill();
    await apply(storage, id);
  }
  storage.worker.kill();
  return storage;
}
const entryFor = (storage, sourceRequestId) => Object.entries(blockers(storage)).find(([, entry]) => entry.sourceRequestId === sourceRequestId);
async function openBlockers(page) {
  assert.equal(page.$('blockerNotice').hidden, false, '확인 필요 요청 안내 없음');
  page.click(page.$('blockerOpen'));
  assert.ok(await waitFor(() => page.$('blockerDialog').open && page.$('blockerBody').querySelectorAll('[data-blocker]').length > 0, 2000), '목록 창이 열리지 않음');
}
const row = (page, blockerId) => page.$('blockerBody').querySelector(`[data-blocker="${blockerId}"]`);

test('A2 UI: 상태 영역에 확인 필요 요청 수, 목록에 원문 요약(종류·원 요청 번호·바뀐 품목)·recordDigest 앞부분 표시', async () => {
  const storage = await blockedStorage();
  const page = await openEditor(storage);
  assert.ok(await waitFor(() => !page.$('blockerNotice').hidden, 2000));
  assert.match(page.$('blockerNotice').textContent, /확인 필요 요청 1건/);
  await openBlockers(page);
  const [blockerId, entry] = entryFor(storage, 'r1-a2ui-0001');
  const text = row(page, blockerId).textContent;
  assert.match(text, /patch|품목 수정/);
  assert.match(text, /r1-a2ui-0001/);
  assert.match(text, /확인 필요 1/);
  assert.ok(text.includes(entry.recordDigest.slice(5, 13)));
});
test('A2 UI 해제 B: 확인 후 폐기 → 응답 applied·재조회로 blocker 제거 확인 뒤에만 성공 표시, 다른 blocker 는 그대로', async () => {
  const storage = await blockedStorage(['r1-a2ui-0001', 'r1-a2ui-0002']);
  const page = await openEditor(storage);
  await openBlockers(page);
  const [target] = entryFor(storage, 'r1-a2ui-0001');
  const [other, otherEntry] = entryFor(storage, 'r1-a2ui-0002');
  page.click(row(page, target).querySelector('.blocker-discard'));
  assert.ok(await waitFor(() => /폐기했습니다/.test(page.$('blockerMessage').textContent), 4000), page.$('blockerMessage').textContent);
  assert.equal(blockers(storage)[target], undefined);
  assert.deepEqual(snapshot(blockers(storage)[other]), snapshot(otherEntry), '다른 blocker 변경');
  assert.ok(page.calls.confirm.some(text => /적용되지 않/.test(text)), '사용자 확인 없음');
});
test('A2 UI 해제 B: 확인 창에서 취소하면 요청을 보내지 않는다', async () => {
  const storage = await blockedStorage();
  const page = await openEditor(storage, { confirmAnswer: false });
  await openBlockers(page);
  const [target] = entryFor(storage, 'r1-a2ui-0001');
  page.click(row(page, target).querySelector('.blocker-discard'));
  await sleep(100);
  assert.ok(blockers(storage)[target]);
  assert.equal(storage.keys('draftOp:').length, 0, '취소했는데 요청을 보냄');
});
test('A2 UI 해제 B: 목록을 그린 뒤 blocker 가 바뀌거나 사라지면 제출 직전 재검증에서 멈추고 요청을 보내지 않는다', async () => {
  const storage = await blockedStorage();
  const page = await openEditor(storage);
  await openBlockers(page);
  const [target] = entryFor(storage, 'r1-a2ui-0001');
  const { [target]: removed, ...rest } = storage.data.draft.unverifiableRequests;
  storage.data.draft.unverifiableRequests = rest; // 다른 창이 이미 처리한 상황
  page.click(row(page, target).querySelector('.blocker-discard'));
  assert.ok(await waitFor(() => /다시 불러왔습니다|바뀌었/.test(page.$('blockerMessage').textContent), 2000), page.$('blockerMessage').textContent);
  assert.equal(storage.keys('draftOp:').length, 0, '재검증 실패인데 요청을 보냄');
  assert.doesNotMatch(page.$('blockerMessage').textContent, /폐기했습니다/);
});
test('A2 UI 해제 B: 저장 실패면 성공 표시 없이 blocker·원문 보존', async () => {
  const storage = await blockedStorage();
  const page = await openEditor(storage);
  await openBlockers(page);
  const [target, entry] = entryFor(storage, 'r1-a2ui-0001');
  storage.failWhen = value => Object.keys(value).some(key => key.startsWith('draftOp:'));
  page.click(row(page, target).querySelector('.blocker-discard'));
  assert.ok(await waitFor(() => page.$('blockerMessage').textContent.trim().length > 0, 4000));
  storage.failWhen = null;
  assert.doesNotMatch(page.$('blockerMessage').textContent, /폐기했습니다/);
  assert.deepEqual(snapshot(blockers(storage)[target]), snapshot(entry));
});
test('A2 UI 해제 A(patch): 현재 목록 기준 새 요청 + token 결속 → 적용·blocker 제거 확인 뒤 성공 표시', async () => {
  const storage = await blockedStorage();
  const page = await openEditor(storage);
  await openBlockers(page);
  const [target] = entryFor(storage, 'r1-a2ui-0001');
  const button = row(page, target).querySelector('.blocker-reapply');
  assert.ok(button, 'patch 에 다시 적용 버튼 없음');
  page.click(button);
  assert.ok(await waitFor(() => /다시 적용했습니다/.test(page.$('blockerMessage').textContent), 4000), page.$('blockerMessage').textContent);
  assert.equal(blockers(storage)[target], undefined);
  assert.equal(storage.data.draft.items.find(item => item.id === 'p1').name, '확인 필요 1');
});
test('A2 UI: blocker container 손상이면 해제 버튼 없이 복구 필요 안내', async () => {
  const storage = await blockedStorage();
  storage.data.draft.unverifiableRequests = null;
  const page = await openEditor(storage);
  assert.ok(await waitFor(() => !page.$('blockerNotice').hidden, 2000));
  assert.match(page.$('blockerNotice').textContent, /손상|복구/);
  assert.equal(page.$('blockerOpen').hidden, true);
});

// ==== Codex 검증(cb3c7d1) Medium 반영 ===============================================================
test('A2 UI 해제 A: 원 요청의 대상 품목(삭제형 포함)이 현재 목록에 하나라도 없으면 제출하지 않는다', async () => {
  // 삭제형 change(item:null)의 blocker 를 만든 뒤 대상 품목이 이미 목록에 없는 상태
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.done = { ...(storage.data.draft.done || {}), 'r1-a2ui-0001': { t: 0, h: null, s: 'applied' } };
  storage.data[opKey('r1-a2ui-0001')] = { type: 'patch', source: 'editor', requestId: 'r1-a2ui-0001', createdAt: '2026-11-28T00:00:00.000Z', baseSeq: 0, changes: [{ id: 'p1', item: null, baseRev: 0 }] };
  storage.worker.kill();
  await apply(storage, 'r1-a2ui-0001');
  storage.worker.kill();
  const [target, entry] = entryFor(storage, 'r1-a2ui-0001');
  storage.data.draft.items = storage.data.draft.items.filter(item => item.id !== 'p1'); // 대상 품목이 이미 없음
  const page = await openEditor(storage);
  await openBlockers(page);
  page.click(row(page, target).querySelector('.blocker-reapply'));
  assert.ok(await waitFor(() => /현재 목록에 없는 품목/.test(page.$('blockerMessage').textContent), 2000), page.$('blockerMessage').textContent);
  assert.equal(storage.keys('draftOp:').length, 0, '대상 부재인데 제출');
  assert.deepEqual(snapshot(blockers(storage)[target]), snapshot(entry));
});
test('A2 UI 해제 A: 재적용 구성용 저장소 조회가 실패하면 제출하지 않고 실패를 안내한다', async () => {
  const storage = await blockedStorage();
  const page = await openEditor(storage);
  await openBlockers(page);
  const [target, entry] = entryFor(storage, 'r1-a2ui-0001');
  const realGet = storage.get.bind(storage);
  let calls = 0;
  storage.get = key => { if (key === 'draft' && ++calls === 2) throw new Error('IO error: read failed'); return realGet(key); }; // 재검증(1회) 뒤 구성 조회(2회) 실패
  page.click(row(page, target).querySelector('.blocker-reapply'));
  assert.ok(await waitFor(() => /현재 목록을 확인하지 못해/.test(page.$('blockerMessage').textContent), 2000), page.$('blockerMessage').textContent);
  storage.get = realGet;
  assert.equal(storage.keys('draftOp:').length, 0);
  assert.deepEqual(snapshot(blockers(storage)[target]), snapshot(entry));
});
