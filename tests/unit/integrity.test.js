// P1-R6 R12 — 열린 충돌 표식(draft.openConflicts)은 있는데 상세 기록(draftConflict:<id>)이 없는 경우.
// 실제 미해결 충돌이 화면에서 숨겨져 Excel 이 만들어지는 경로가 없어야 한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openEditor, openPopup, extraction, P1_ITEMS, sleep, waitFor } = require('./helpers/editor-page');

const ITEMS = () => P1_ITEMS().filter(item => !item.shipping); // 배송비 경고 없이 바로 내보낼 수 있는 품목
const record = (id, name, itemId = 'p2') => ({
  id, createdAt: '2026-11-14T01:00:00.000Z', source: 'editor', requestId: id, opType: 'patch',
  items: [{ itemId, kind: 'both-modified', incoming: { ...ITEMS().find(item => item.id === itemId), name }, current: ITEMS().find(item => item.id === itemId), currentRev: 0 }]
});
const draftWith = extra => ({ items: ITEMS(), updatedAt: '2026-11-14T00:00:00.000Z', seq: 5, revs: {}, done: {}, resolved: {}, appliedOps: [], opResults: {}, ...extra });
const open = (...ids) => Object.fromEntries(ids.map((id, index) => [id, { t: 1_763_000_000_000 + index }]));
async function client(storage) {
  return (await openPopup(storage, extraction('G마켓', []))).window.DraftStore;
}
async function exportAttempt(editor) {
  if (editor.$('conflictDialog').open) editor.pressEsc(editor.$('conflictDialog'));
  await sleep(20);
  editor.calls.alert.length = 0;
  editor.click(editor.$('exportBtn'));
  await sleep(60);
  return { files: editor.calls.files.length, alert: editor.calls.alert.join('\n') };
}

test('R12-1: 열린 표식 1건·상세 기록 없음 → 무결성 오류 1건으로 반환·표시되고 Excel 이 막히며 표식은 남는다', async () => {
  const storage = createStorage({ draft: draftWith({ openConflicts: open('lost-c1') }) });
  const DS = await client(storage);
  const list = await DS.listConflicts();
  assert.equal(list.length, 1, '상세 기록 없는 미해결 충돌이 숨겨짐');
  assert.equal(list[0].id, 'lost-c1');
  assert.equal(list[0].missing, true, '상세 기록 누락을 식별할 수 없음');
  const editor = await openEditor(storage);
  assert.match(editor.$('conflictCount').textContent, /1건/);
  assert.match(editor.$('conflictSummary').textContent, /상세 기록/);
  assert.equal(editor.$('conflictNotice').hidden, false);
  const attempt = await exportAttempt(editor);
  assert.equal(attempt.files, 0, '상세 기록 누락 상태에서 Excel 생성');
  assert.match(attempt.alert, /누락/);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  assert.ok(storage.data.draft.openConflicts['lost-c1'], '열린 표식 자동 삭제');
});

test('R12-2: 열린 표식 2건 중 상세 기록 1건 누락 → 2건으로 표시하고 Excel 차단', async () => {
  const storage = createStorage({ draft: draftWith({ openConflicts: open('c-ok', 'c-lost') }), 'draftConflict:c-ok': record('c-ok', '보존된 값') });
  const DS = await client(storage);
  const list = await DS.listConflicts();
  assert.deepEqual(JSON.parse(JSON.stringify(list.map(entry => [entry.id, Boolean(entry.missing)]))).sort(), [['c-lost', true], ['c-ok', false]]); // jsdom 배열 → 값 비교
  const editor = await openEditor(storage);
  assert.match(editor.$('conflictCount').textContent, /2건/);
  const attempt = await exportAttempt(editor);
  assert.equal(attempt.files, 0);
  assert.match(attempt.alert, /2건/);
});

test('R12-3: 열린 표식과 상세 기록이 모두 있으면 정상 미해결 충돌 1건', async () => {
  const storage = createStorage({ draft: draftWith({ openConflicts: open('c-ok') }), 'draftConflict:c-ok': record('c-ok', '보존된 값') });
  const DS = await client(storage);
  const list = await DS.listConflicts();
  assert.equal(list.length, 1);
  assert.ok(!list[0].missing);
  assert.equal(list[0].items[0].incoming.name, '보존된 값');
});

test('R12-4: 열린 표식이 없는 이전 데이터에 상세 기록만 있으면 기존처럼 미해결로 표시한다', async () => {
  const storage = createStorage({ draft: { items: ITEMS(), updatedAt: '2026-11-01T00:00:00.000Z' }, 'draftConflict:legacy': record('legacy', '이전 데이터 값') });
  const DS = await client(storage);
  const list = await DS.listConflicts();
  assert.equal(list.length, 1);
  assert.ok(!list[0].missing);
});

test('R12-5: 열린 표식 없이 해결 증거가 있는 과거 상세 기록은 미해결이 아니며 정리된다', async () => {
  const storage = createStorage({ draft: draftWith({ openConflicts: {}, resolved: { past: { r: 'r1-x-y', at: '2026-11-14T00:00:00.000Z' } } }), 'draftConflict:past': record('past', '과거 값') });
  const DS = await client(storage);
  assert.equal((await DS.listConflicts()).length, 0);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  assert.ok(await waitFor(() => !storage.data['draftConflict:past']));
});

test('R12-6: 열린 표식만 있는 상태에서 Excel 생성 시도는 누락 안내와 함께 막힌다', async () => {
  const storage = createStorage({ draft: draftWith({ openConflicts: open('lost-c1') }) });
  const editor = await openEditor(storage);
  const attempt = await exportAttempt(editor);
  assert.equal(attempt.files, 0);
  assert.match(attempt.alert, /상세 기록/);
  assert.match(attempt.alert, /누락/);
});

test('R12-7: 열린 표식만 있는 상태에서 새로고침해도 계속 표시·차단된다', async () => {
  const storage = createStorage({ draft: draftWith({ openConflicts: open('lost-c1') }) });
  const first = await openEditor(storage);
  first.close();
  const reopened = await openEditor(storage);
  assert.ok(reopened.$('conflictDialog').open, '새로고침 후 누락 충돌 안내가 사라짐');
  assert.match(reopened.$('conflictCount').textContent, /1건/);
  assert.equal((await exportAttempt(reopened)).files, 0);
});

test('R12-8: worker 중단·재시작 뒤에도 열린 표식은 유지되고 누락이 계속 보고된다', async () => {
  const storage = createStorage({ draft: draftWith({ openConflicts: open('lost-c1') }) });
  const DS = await client(storage);
  const worker = storage.ensureWorker();
  await worker.deliver({ type: 'DRAFT_PROCESS' });
  worker.kill();
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  assert.ok(storage.data.draft.openConflicts['lost-c1']);
  const list = await DS.listConflicts();
  assert.equal(list.length, 1);
  assert.equal(list[0].missing, true);
});

test('R12-9: 상세 기록이 없는 충돌에서 해결 버튼을 눌러도 해결 처리하지 않고 사유를 안내한다', async () => {
  const storage = createStorage({ draft: draftWith({ openConflicts: open('lost-c1') }) });
  const editor = await openEditor(storage);
  const before = JSON.stringify(storage.data.draft.items);
  for (const id of ['conflictKeepCurrent', 'conflictUseIncoming', 'conflictApply']) {
    editor.click(editor.$(id));
    await sleep(80);
  }
  assert.ok(storage.data.draft.openConflicts['lost-c1'], '상세 기록 없이 해결 처리됨');
  assert.equal(JSON.stringify(storage.data.draft.items), before, '목록 데이터가 바뀜');
  assert.equal(storage.keys('draftBackup:').length, 0);
  assert.match(editor.$('conflictSummary').textContent, /상세 기록/);
  assert.equal((await exportAttempt(editor)).files, 0);
});

test('R12-10: 상세 기록이 복구되면 정상 충돌로 바뀌고 해결 후 Excel 이 허용된다', async () => {
  const storage = createStorage({ draft: draftWith({ openConflicts: open('lost-c1') }) });
  const editor = await openEditor(storage);
  assert.equal((await exportAttempt(editor)).files, 0);
  await storage.set({ 'draftConflict:lost-c1': record('lost-c1', '복구된 값') });
  assert.ok(await waitFor(() => /복구된 값/.test(editor.$('conflictBody').textContent)), '복구된 상세 기록이 표시되지 않음');
  editor.click(editor.$('conflictOpen'));
  editor.click(editor.$('conflictKeepCurrent'));
  assert.ok(await waitFor(() => !storage.data.draft.openConflicts?.['lost-c1'] && !storage.data['draftConflict:lost-c1'], 5000), '정상 해결되지 않음');
  assert.equal(storage.keys('draftBackup:').length, 1);
  await waitFor(() => editor.$('conflictNotice').hidden);
  const attempt = await exportAttempt(editor);
  assert.equal(attempt.files, 1, '해결 후 Excel 이 허용되지 않음');
});

test('R12-11: 충돌 상태 조회가 실패하면 Excel 생성을 막고 조회 실패를 안내한다', async () => {
  const storage = createStorage({ draft: draftWith({ openConflicts: {} }) });
  const editor = await openEditor(storage);
  const original = editor.window.chrome.storage.local.get;
  editor.window.chrome.storage.local.get = async () => { throw new Error('IO error: storage unavailable'); };
  const attempt = await exportAttempt(editor);
  editor.window.chrome.storage.local.get = original;
  assert.equal(attempt.files, 0, '충돌 상태를 확인하지 못했는데 Excel 생성');
  assert.match(attempt.alert, /확인하지 못/);
  // 조회가 다시 되면 정상 내보내기
  assert.equal((await exportAttempt(editor)).files, 1);
});

test('R12: 상세 기록이 있는 정상 충돌과 없는 충돌이 섞여 있어도 정상 충돌은 기존처럼 해결할 수 있다', async () => {
  const storage = createStorage({ draft: draftWith({ openConflicts: open('c-ok', 'c-lost') }), 'draftConflict:c-ok': record('c-ok', '보존된 값') });
  const editor = await openEditor(storage);
  // 오래된 순(c-ok 먼저)으로 표시
  assert.match(editor.$('conflictBody').textContent, /보존된 값/);
  editor.click(editor.$('conflictUseIncoming'));
  assert.ok(await waitFor(() => !storage.data.draft.openConflicts?.['c-ok'], 5000));
  assert.equal(storage.data.draft.items.find(item => item.id === 'p2').name, '보존된 값');
  assert.ok(storage.data.draft.openConflicts['c-lost'], '누락 충돌 표식이 함께 사라짐');
  await waitFor(() => /1건/.test(editor.$('conflictCount').textContent));
  assert.match(editor.$('conflictSummary').textContent, /상세 기록/);
  assert.equal((await exportAttempt(editor)).files, 0);
});
