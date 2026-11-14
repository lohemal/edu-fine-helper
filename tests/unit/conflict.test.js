// P1-R10 — 팝업·편집기·편집기 여러 창의 저장 충돌. 최종 저장 데이터의 무손실 여부를 확인한다.
// 실제 popup.js / editor.js / store.js 를 jsdom 에서 구동하며 chrome.storage.local 은 공유 메모리 저장소다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { ROOT } = require('./helpers/dom');
const { createStorage, openEditor, openPopup, GMARKET_IMPORT, conflictRecords, seedDraft, P1_ITEMS, sleep } = require('./helpers/editor-page');

const names = items => (items || []).map(item => item.name);
const draftNames = storage => names(storage.data.draft?.items);
const field = (page, id, name) => page.rows()[page.draft().items.findIndex(item => item.id === id)].querySelector(`[data-field="${name}"]`);
const conflictOpen = page => page.$('conflictDialog').open === true;
// 모든 버전(저장된 draft + 충돌 기록의 편집기/외부 버전)에 남아 있는 품목명
const everywhere = storage => new Set([
  ...draftNames(storage),
  ...conflictRecords(storage).flatMap(record => [...names(record.local?.items), ...names(record.remote?.items)])
]);
async function chooseAll(page, choice) {
  for (const input of page.window.document.querySelectorAll(`#conflictBody input[type=radio][value="${choice}"]`)) {
    input.checked = true;
    input.dispatchEvent(new page.window.Event('change', { bubbles: true }));
  }
}

test('R10: 편집기 미저장 상태에서 팝업이 가져온 새 품목은 편집기 자동 저장에 덮어써지지 않고, 병합 후 양쪽 변경이 모두 남는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const editor = await openEditor(storage);
  editor.type(field(editor, 'p2', 'name'), '풀 대용량');          // 디바운스 대기 중(미저장)
  const popup = await openPopup(storage, GMARKET_IMPORT());
  assert.match(await popup.importCart(), /저장했습니다/);
  await sleep(450);                                                 // 편집기 디바운스 저장 시점 경과
  assert.ok(draftNames(storage).includes('팝업에서 새로 가져온 상품'), '편집기 저장이 팝업 가져오기를 덮어씀');
  assert.ok(everywhere(storage).has('풀 대용량'), '편집기 변경이 어디에도 보존되지 않음');
  assert.ok(conflictOpen(editor), '충돌 안내가 표시되지 않음');
  editor.click(editor.$('conflictMerge'));
  await sleep(100);
  const final = draftNames(storage);
  assert.ok(final.includes('팝업에서 새로 가져온 상품'));
  assert.ok(final.includes('풀 대용량'));
  assert.ok(!final.includes('보드마카'), '팝업이 교체한 기존 G마켓 품목은 병합 후 제외');
  assert.equal(conflictRecords(storage).length, 0, '해결 후 충돌 기록 정리');
  assert.ok(storage.data.draftBackup, '해결 전 두 버전 백업 보관');
  assert.deepEqual(editor.draft().items.map(item => item.name), final, '편집기 화면도 병합 결과');
});

test('R10: 편집기 저장이 늦게 끝나 팝업 저장을 덮어써도(순서 역전) 팝업 품목을 충돌 기록에 보존하고 병합으로 복구한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  storage.delays.push(200);                                         // 편집기의 첫 draft 쓰기만 느림
  const editor = await openEditor(storage);
  const input = field(editor, 'p2', 'name');
  editor.type(input, '풀 대용량');
  editor.commit(input);                                             // 즉시 저장 시작(200ms)
  await sleep(20);
  const popup = await openPopup(storage, GMARKET_IMPORT());
  await popup.importCart();                                         // 편집기 쓰기보다 먼저 완료
  await sleep(400);
  assert.ok(everywhere(storage).has('팝업에서 새로 가져온 상품'), '팝업 품목이 조용히 소실됨');
  assert.ok(everywhere(storage).has('풀 대용량'));
  assert.ok(conflictOpen(editor));
  editor.click(editor.$('conflictMerge'));
  await sleep(100);
  assert.ok(draftNames(storage).includes('팝업에서 새로 가져온 상품'));
  assert.ok(draftNames(storage).includes('풀 대용량'));
});

test('R10: 같은 품목을 양쪽에서 다르게 수정하면 자동으로 버리지 않고 사용자가 고른 값으로 병합한다', async () => {
  for (const choice of ['local', 'remote']) {
    const storage = createStorage(seedDraft(P1_ITEMS()));
    const editor = await openEditor(storage);
    editor.type(field(editor, 'p2', 'name'), '편집기에서 바꾼 이름');
    const external = P1_ITEMS().map(item => item.id === 'p2' ? { ...item, name: '다른 창에서 바꾼 이름' } : item);
    await storage.set({ draft: { items: external, updatedAt: '2026-11-14T09:00:00.000Z' } });
    await sleep(350);
    assert.ok(conflictOpen(editor));
    assert.equal(draftNames(storage).filter(name => name === '다른 창에서 바꾼 이름').length, 1);
    editor.click(editor.$('conflictMerge'));
    await sleep(50);
    assert.ok(conflictOpen(editor), '선택 전 병합 적용 시 한쪽을 자동으로 버림');
    assert.match(editor.$('conflictBody').textContent, /편집기에서 바꾼 이름/);
    assert.match(editor.$('conflictBody').textContent, /다른 창에서 바꾼 이름/);
    await chooseAll(editor, choice);
    editor.click(editor.$('conflictMerge'));
    await sleep(100);
    const expected = choice === 'local' ? '편집기에서 바꾼 이름' : '다른 창에서 바꾼 이름';
    assert.equal(storage.data.draft.items.find(item => item.id === 'p2').name, expected);
    assert.equal(conflictRecords(storage).length, 0);
  }
});

test('R10: 한쪽 삭제·다른 쪽 수정은 충돌로 보고 사용자가 수정본 유지를 고를 수 있다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const editor = await openEditor(storage);
  editor.type(field(editor, 'p2', 'name'), '풀 수정본');
  const external = P1_ITEMS().filter(item => item.id !== 'p2');      // 다른 창에서 p2 삭제
  await storage.set({ draft: { items: external, updatedAt: '2026-11-14T09:00:00.000Z' } });
  await sleep(350);
  editor.click(editor.$('conflictMerge'));
  await sleep(50);
  assert.match(editor.$('conflictBody').textContent, /삭제/);
  await chooseAll(editor, 'local');
  editor.click(editor.$('conflictMerge'));
  await sleep(100);
  assert.equal(storage.data.draft.items.find(item => item.id === 'p2')?.name, '풀 수정본');
});

test('R10: 양쪽에서 서로 다른 품목을 추가하면 병합 결과에 둘 다 남는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  storage.delays.push(150);
  const editor = await openEditor(storage);
  editor.click(editor.$('addBtn'));                                 // 새 행 추가 → 즉시 저장(150ms)
  const added = editor.draft().items.at(-1).id;
  await sleep(10);
  const external = [...P1_ITEMS(), { id: 'ext-add', selected: true, name: '다른 창 추가 품목', option: 'EA', quantity: 1, totalPrice: 1000, source: '직접 추가', url: '' }];
  await storage.set({ draft: { items: external, updatedAt: '2026-11-14T09:00:00.000Z' } });
  await sleep(400);
  editor.click(editor.$('conflictMerge'));
  await sleep(100);
  const ids = storage.data.draft.items.map(item => item.id);
  assert.ok(ids.includes('ext-add'));
  assert.ok(ids.includes(added));
});

test('R10: 편집기 변경 유지 / 외부 변경 유지를 고르면 고른 쪽이 저장되고 다른 쪽은 백업에 남는다', async () => {
  for (const [button, kept, backedUp] of [['conflictKeepLocal', '풀 대용량', '팝업에서 새로 가져온 상품'], ['conflictKeepRemote', '팝업에서 새로 가져온 상품', '풀 대용량']]) {
    const storage = createStorage(seedDraft(P1_ITEMS()));
    const editor = await openEditor(storage);
    editor.type(field(editor, 'p2', 'name'), '풀 대용량');
    await (await openPopup(storage, GMARKET_IMPORT())).importCart();
    await sleep(350);
    editor.click(editor.$(button));
    await sleep(100);
    assert.ok(draftNames(storage).includes(kept));
    assert.ok(!draftNames(storage).includes(backedUp));
    const backup = JSON.stringify(storage.data.draftBackup);
    assert.ok(backup.includes(backedUp), '선택하지 않은 버전이 백업되지 않음');
    assert.equal(conflictRecords(storage).length, 0);
  }
});

test('R10: 충돌 창을 닫거나(나중에) Esc 를 눌러도 어느 쪽도 폐기되지 않고, 충돌 중 편집도 보존된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const editor = await openEditor(storage);
  editor.type(field(editor, 'p2', 'name'), '풀 대용량');
  await (await openPopup(storage, GMARKET_IMPORT())).importCart();
  await sleep(350);
  editor.pressEsc(editor.$('conflictDialog'));
  await sleep(20);
  assert.equal(conflictOpen(editor), false);
  assert.equal(editor.$('conflictNotice').hidden, false, '충돌 안내 배너 유지');
  const qty = field(editor, 'p2', 'quantity');
  editor.type(qty, 7);
  editor.commit(qty);
  await sleep(100);
  assert.ok(draftNames(storage).includes('팝업에서 새로 가져온 상품'), '충돌 중 편집기가 draft 를 덮어씀');
  const [record] = conflictRecords(storage);
  assert.equal(record.local.items.find(item => item.id === 'p2').quantity, 7, '충돌 중 편집이 충돌 기록에 저장되지 않음');
  editor.click(editor.$('exportBtn'));
  assert.match(editor.calls.alert.join('\n'), /충돌/, '충돌 해결 전 내보내기 안내');
});

test('R10: 충돌 후 편집기를 새로고침해도 두 버전과 충돌 안내가 복원되고 병합할 수 있다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const editor = await openEditor(storage);
  editor.type(field(editor, 'p2', 'name'), '풀 대용량');
  await (await openPopup(storage, GMARKET_IMPORT())).importCart();
  await sleep(350);
  editor.close();
  const reopened = await openEditor(storage);
  assert.ok(conflictOpen(reopened), '새로고침 후 충돌 안내 복원');
  assert.ok(reopened.draft().items.some(item => item.name === '풀 대용량'), '편집기 버전 복원');
  reopened.click(reopened.$('conflictMerge'));
  await sleep(100);
  assert.ok(draftNames(storage).includes('풀 대용량'));
  assert.ok(draftNames(storage).includes('팝업에서 새로 가져온 상품'));
});

test('R10: 저장 실패로 미저장 상태일 때 외부 변경이 와도 양쪽을 보존하고 재시도·병합으로 복구한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  storage.failures = 1;
  const editor = await openEditor(storage);
  const input = field(editor, 'p2', 'name');
  editor.type(input, '풀 대용량');
  editor.commit(input);
  await sleep(50);
  assert.match(editor.saveState(), /저장 실패/);
  await (await openPopup(storage, GMARKET_IMPORT())).importCart();
  await sleep(100);
  assert.ok(everywhere(storage).has('풀 대용량'));
  assert.ok(everywhere(storage).has('팝업에서 새로 가져온 상품'));
  editor.click(editor.$('conflictMerge'));
  await sleep(100);
  assert.ok(draftNames(storage).includes('풀 대용량'));
  assert.ok(draftNames(storage).includes('팝업에서 새로 가져온 상품'));
});

test('R10: 편집기 두 창이 동시에 서로 다른 품목을 저장해도 한쪽 변경이 조용히 사라지지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  storage.delays.push(150, 0);                                      // A 의 쓰기가 늦게 끝남
  const a = await openEditor(storage);
  const b = await openEditor(storage);
  const aName = field(a, 'p1', 'name');
  a.type(aName, 'A 창 수정');
  a.commit(aName);
  await sleep(10);
  const bName = field(b, 'p2', 'name');
  b.type(bName, 'B 창 수정');
  b.commit(bName);
  await sleep(400);
  assert.ok(everywhere(storage).has('A 창 수정'));
  assert.ok(everywhere(storage).has('B 창 수정'));
  assert.ok(conflictOpen(a) || conflictOpen(b), '충돌을 감지하지 못함');
  const resolver = conflictOpen(a) ? a : b;
  resolver.click(resolver.$('conflictMerge'));
  await sleep(150);
  assert.ok(draftNames(storage).includes('A 창 수정'));
  assert.ok(draftNames(storage).includes('B 창 수정'));
});

test('R10: 팝업 저장 경로는 읽은 뒤 다른 창이 먼저 저장하면 최신 데이터에 다시 적용한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const dom = new JSDOM('<body></body>', { url: 'https://extension.test/popup/popup.html', runScripts: 'outside-only' });
  dom.window.chrome = { storage: { local: { get: async key => ({ [key]: JSON.parse(JSON.stringify(storage.data[key] ?? null)) ?? undefined }), set: value => storage.set(value), remove: key => storage.remove(key) } } };
  dom.window.eval(fs.readFileSync(path.join(ROOT, 'shared/store.js'), 'utf8'));
  let calls = 0;
  await dom.window.DraftStore.update(async draft => {
    calls++;
    if (calls === 1) {
      // 첫 시도에서 읽은 직후 다른 창(편집기)이 먼저 저장
      await storage.set({ draft: { items: P1_ITEMS().map(item => item.id === 'p2' ? { ...item, name: '먼저 저장된 편집' } : item), updatedAt: '2026-11-14T09:00:00.000Z' } });
    }
    draft.items.push({ id: 'pop1', name: '팝업 추가', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓' });
    return draft;
  });
  assert.equal(calls, 2, '변경을 감지해 다시 적용해야 함');
  assert.ok(draftNames(storage).includes('먼저 저장된 편집'));
  assert.ok(draftNames(storage).includes('팝업 추가'));
});
