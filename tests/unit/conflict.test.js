// P1-R10 / P1-R3 R10-2 — 저장 충돌 보존과 사용자 선택, 복수 충돌 기록.
// P1-R3 저장 구조 변경에 따른 기대값 수정:
//   겹치지 않는 변경(편집기는 11번가 품목 수정, 팝업은 G마켓 가져오기 등)은 background 단일 적용자가 품목 단위로
//   각각 적용하므로 더 이상 충돌 창이 뜨지 않는다. 이런 시나리오는 "두 변경이 모두 저장됨"으로 검증한다.
//   같은 품목을 양쪽에서 수정·삭제한 경우만 충돌 기록(draftConflict:*)으로 보존하고 사용자 선택을 받는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createStorage, openEditor, openPopup, startPipeline, extraction, product, GMARKET_IMPORT, conflictRecords, seedDraft, P1_ITEMS, sleep, waitFor
} = require('./helpers/editor-page');

const names = storage => (storage.data.draft?.items || []).map(item => item.name);
const itemOf = (storage, id) => storage.data.draft.items.find(item => item.id === id);
const field = (page, id, name) => page.rows()[page.draft().items.findIndex(item => item.id === id)].querySelector(`[data-field="${name}"]`);
const conflictOpen = page => page.$('conflictDialog').open === true;
const backups = storage => storage.keys('draftBackup:').map(key => storage.data[key]);
// P2-2d3 d3-0(E1·E2, 사용자 승인 2026-11-20): 가져오기는 기존 품목을 조용히 교체·삭제하지 않는다(§14-7-26). 완전 판독 근거(coverage.complete)가 있는
//  가져오기에서 origin 없는 기존 G마켓 품목(legacy)이 보조 대응되지 않으면 목록에 그대로 두고 S1(legacy-unmatched)에 둔다 — 그 쇼핑몰의 미대응 새 품목도 같은 S1 에(§13-6 결정 ① B).
const COMPLETE = { complete: true };
// P2 안전 통합(사용자 승인 2026-11-22): 시드의 G마켓 legacy 품목(보드마카)에 기대는 R10 가져오기 2건은 G마켓 가져오기만
//  파이프라인 드라이버(startPipeline: 팝업을 연 뒤 click() 시점에 요청 생성 — 기존 startImport 순서 재현)로. 단언·시드 그대로.
const openS1 = storage => Object.keys(storage.data.draft?.openIdentityReviews || {}).map(id => {
  const pointer = storage.data.draft.openIdentityReviews[id];
  return storage.data[`draftIdentityReview:${id}:${pointer?.gen}`];
}).filter(Boolean);
const s1Groups = review => (Array.isArray(review?.groups) ? review.groups : [review]);
const inS1 = (storage, reason, name) => openS1(storage).some(review => s1Groups(review).some(group => group?.reason === reason && JSON.stringify(group.incoming || []).includes(name)));
const legacyHeld = (storage, itemId) => openS1(storage).some(review => s1Groups(review).some(group => group?.reason === 'legacy-unmatched' && (group.candidates || []).some(c => c.itemId === itemId)));
function choose(page, value) {
  for (const input of page.window.document.querySelectorAll(`#conflictBody input[type=radio][value="${value}"]`)) {
    input.checked = true;
    input.dispatchEvent(new page.window.Event('change', { bubbles: true }));
  }
}
// 편집기 A 가 미저장 상태로 p2 를 고치는 사이 편집기 B 가 p2 를 다르게 고쳐 먼저 저장 → A 의 저장이 충돌
async function sameItemConflict() {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const a = await openEditor(storage);
  const b = await openEditor(storage);
  a.type(field(a, 'p2', 'name'), '편집기 A 이름');
  const bInput = field(b, 'p2', 'name');
  b.type(bInput, '편집기 B 이름');
  b.commit(bInput);
  await waitFor(() => conflictRecords(storage).length === 1 && conflictOpen(a), 3000);
  return { storage, a, b };
}

test('R10: 편집기 미저장 상태에서 팝업이 가져온 새 품목과 편집기 수정이 모두 저장된다 (충돌 없이)', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const editor = await openEditor(storage);
  editor.type(field(editor, 'p2', 'name'), '풀 대용량');
  const p1Before = JSON.parse(JSON.stringify(itemOf(storage, 'p1')));
  const p1RevBefore = storage.data.draft?.revs?.p1;
  const popup = startPipeline(storage, { ...GMARKET_IMPORT(), coverage: COMPLETE }); // d3: 완전 판독 근거가 있는 가져오기
  await popup.ready;
  popup.click();
  assert.match(await popup.done, /저장했습니다/);
  await waitFor(() => names(storage).includes('풀 대용량'));
  assert.ok(names(storage).includes('풀 대용량'));
  // d3(E1): origin 없는 기존 G마켓 품목(보드마카)은 조용히 교체·삭제하지 않고 그대로 두고 S1(legacy-unmatched) 로 보류
  assert.deepEqual(itemOf(storage, 'p1'), p1Before, '보드마카(legacy)가 교체·삭제·변경됨');
  assert.ok(legacyHeld(storage, 'p1'), '보드마카가 S1(legacy-unmatched) 후보로 보류되지 않음');
  // 새 품목은 같은 S1 에 보존(목록에 넣으면 같은 상품이 두 줄이 될 수 있음) — 사라지지 않음
  assert.ok(!names(storage).includes('팝업에서 새로 가져온 상품'), '대응되지 않은 새 품목이 확인 없이 목록에 들어감');
  assert.ok(inS1(storage, 'legacy-unmatched', '팝업에서 새로 가져온 상품'), '새로 가져온 품목이 목록·S1 어디에도 없음');
  assert.deepEqual(conflictRecords(storage), []);
  assert.equal(storage.data.draft.revs?.p1, p1RevBefore, '가져오기가 보드마카 rev 를 바꿈');
  await waitFor(() => editor.draft().items.some(item => item.name === '풀 대용량'));
  assert.deepEqual(editor.draft().items.map(item => item.name).sort(), names(storage).sort(), '편집기 화면 = 저장 데이터');
});

test('R10: 같은 품목을 양쪽에서 다르게 수정하면 먼저 저장된 값을 유지하고 다른 값은 충돌 기록에 보존한다', async () => {
  const { storage, a } = await sameItemConflict();
  assert.equal(itemOf(storage, 'p2').name, '편집기 B 이름');
  const [record] = conflictRecords(storage);
  assert.equal(record.items[0].itemId, 'p2');
  assert.equal(record.items[0].incoming.name, '편집기 A 이름');
  assert.equal(record.items[0].current.name, '편집기 B 이름');
  assert.match(a.$('conflictBody').textContent, /편집기 A 이름/);
  assert.match(a.$('conflictBody').textContent, /편집기 B 이름/);
});

for (const [choice, expected] of [['incoming', '편집기 A 이름'], ['current', '편집기 B 이름']]) {
  test(`R10: 같은 품목 충돌에서 "${choice}" 를 고르면 그 값이 저장되고 다른 값은 백업에 남는다`, async () => {
    const { storage, a } = await sameItemConflict();
    a.click(a.$('conflictApply'));
    await sleep(50);
    assert.ok(conflictOpen(a), '선택하지 않고 적용하면 어느 쪽도 버리지 않음');
    assert.equal(conflictRecords(storage).length, 1);
    choose(a, choice);
    a.click(a.$('conflictApply'));
    await waitFor(() => conflictRecords(storage).length === 0);
    assert.equal(itemOf(storage, 'p2').name, expected);
    const [backup] = backups(storage);
    assert.ok(backup, '충돌별 백업 없음');
    assert.equal(backup.conflict.items[0].incoming.name, '편집기 A 이름');
    assert.equal(backup.conflict.items[0].current.name, '편집기 B 이름');
    await waitFor(() => a.draft().items.find(item => item.id === 'p2')?.name === expected);
    assert.equal(a.draft().items.find(item => item.id === 'p2').name, expected, '편집기 화면 갱신');
  });
}

test('R10: 한쪽 삭제·다른 쪽 수정은 삭제를 적용하지 않은 채 충돌로 보존하고, 수정본 복원을 고를 수 있다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const a = await openEditor(storage);
  const b = await openEditor(storage);
  a.type(field(a, 'p2', 'name'), '풀 수정본');
  b.click(b.rows()[b.draft().items.findIndex(item => item.id === 'p2')].querySelector('.delete'));
  await waitFor(() => conflictRecords(storage).length === 1 && conflictOpen(a));
  const [record] = conflictRecords(storage);
  assert.equal(record.items[0].incoming.name, '풀 수정본');
  assert.equal(record.items[0].current, null);
  assert.match(a.$('conflictBody').textContent, /삭제/);
  choose(a, 'incoming');
  a.click(a.$('conflictApply'));
  await waitFor(() => conflictRecords(storage).length === 0);
  assert.equal(itemOf(storage, 'p2')?.name, '풀 수정본');
});

test('R10: 팝업이 읽은 뒤 편집기가 고친 품목은 다시 가져오기로 조용히 지우지 않고 충돌로 보존한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const editor = await openEditor(storage);
  const popup = startPipeline(storage, { ...GMARKET_IMPORT(), coverage: COMPLETE }); // d3: 완전 판독 근거가 있는 가져오기
  await popup.ready;
  storage.delays.push(150); // 팝업 요청 기록 쓰기 지연 → 그사이 편집기 수정이 먼저 적용
  popup.click();
  await sleep(20);
  const input = field(editor, 'p1', 'name');
  editor.type(input, '보드마카 (편집기 수정)');
  editor.commit(input);
  await popup.done;
  await waitFor(() => storage.keys('draftOp:').length === 0);
  // d3(E2): 그사이 수정된 legacy 품목은 지우지 않고 수정값 그대로 두며, 충돌 기록이 아니라 S1(legacy-unmatched) 로 보류한다
  assert.ok(names(storage).includes('보드마카 (편집기 수정)'), '그사이 수정된 품목을 지움');
  assert.equal(itemOf(storage, 'p1')?.name, '보드마카 (편집기 수정)', '편집기 수정값이 가져오기로 덮어써짐');
  assert.ok(legacyHeld(storage, 'p1'), '수정된 legacy 품목이 S1(legacy-unmatched) 로 보류되지 않음');
  assert.ok(inS1(storage, 'legacy-unmatched', '팝업에서 새로 가져온 상품') || names(storage).includes('팝업에서 새로 가져온 상품'), '새로 가져온 품목이 목록·S1 어디에도 없음');
  assert.ok(!names(storage).includes('팝업에서 새로 가져온 상품'), '대응되지 않은 새 품목이 확인 없이 목록에 들어감');
  assert.deepEqual(conflictRecords(storage), [], '조용한 교체를 막기 위한 import-replace 충돌 대신 S1 보류(§13-12-2)');
});

test('R10: 편집기 변경 일괄 적용 / 현재 값 일괄 유지 버튼', async () => {
  for (const [button, expected] of [['conflictUseIncoming', '편집기 A 이름'], ['conflictKeepCurrent', '편집기 B 이름']]) {
    const { storage, a } = await sameItemConflict();
    a.click(a.$(button));
    await waitFor(() => conflictRecords(storage).length === 0);
    assert.equal(itemOf(storage, 'p2').name, expected);
    assert.equal(backups(storage).length, 1);
  }
});

test('R10: 충돌 창을 닫거나 Esc 를 눌러도 기록은 남고, 해결 전 Excel 생성을 막는다', async () => {
  const { storage, a } = await sameItemConflict();
  a.pressEsc(a.$('conflictDialog'));
  await sleep(20);
  assert.equal(conflictOpen(a), false);
  assert.equal(a.$('conflictNotice').hidden, false);
  assert.match(a.$('conflictNotice').textContent, /1건/);
  a.click(a.$('exportBtn'));
  await sleep(50);
  assert.equal(a.calls.files.length, 0);
  assert.match(a.calls.alert.join('\n'), /충돌/);
  assert.equal(conflictRecords(storage).length, 1);
});

// ---- R10-2: 복수 충돌 기록 ----------------------------------------------------------
const item = (id, name, extra = {}) => ({ id, selected: true, name, option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '', ...extra });
const record = (id, createdAt, itemId, incomingName, currentName, currentRev) => ({
  id, createdAt, source: 'editor', requestId: id, opType: 'patch',
  items: [{ itemId, kind: 'both-modified', incoming: item(itemId, incomingName), current: item(itemId, currentName), currentRev }]
});
function twoConflictStorage() {
  return createStorage({
    draft: { items: [item('x', '현재 X'), item('y', '현재 Y'), item('z', 'Z')], updatedAt: '2026-11-14T00:00:00.000Z', seq: 5, revs: { x: 4, y: 5, z: 1 }, appliedOps: [], opResults: {} },
    'draftConflict:c1': record('c1', '2026-11-14T01:00:00.000Z', 'x', '보존된 X', '현재 X', 4),
    'draftConflict:c2': record('c2', '2026-11-14T02:00:00.000Z', 'y', '보존된 Y', '현재 Y', 5)
  });
}

test('R10-2: 충돌 기록 2건이 있으면 건수를 표시하고, 첫 번째만 해결해도 남은 1건을 계속 표시하며 Excel 을 막는다', async () => {
  const storage = twoConflictStorage();
  const editor = await openEditor(storage);
  assert.ok(conflictOpen(editor));
  assert.match(editor.$('conflictCount').textContent, /2건/);
  assert.match(editor.$('conflictBody').textContent, /보존된 X/, '오래된 충돌부터 표시');
  editor.click(editor.$('conflictKeepCurrent'));
  await waitFor(() => conflictRecords(storage).length === 1);
  await waitFor(() => /1건/.test(editor.$('conflictCount').textContent));
  assert.match(editor.$('conflictCount').textContent, /1건/);
  assert.match(editor.$('conflictBody').textContent, /보존된 Y/, '남은 충돌로 넘어감');
  assert.match(editor.$('conflictNotice').textContent, /1건/);
  editor.pressEsc(editor.$('conflictDialog'));
  await sleep(20);
  editor.click(editor.$('exportBtn'));
  await sleep(50);
  assert.equal(editor.calls.files.length, 0, '남은 충돌이 있는데 내보내기 허용');
  assert.match(editor.calls.alert.join('\n'), /1건/);
  editor.click(editor.$('conflictOpen'));
  editor.click(editor.$('conflictUseIncoming'));
  await waitFor(() => conflictRecords(storage).length === 0);
  assert.equal(itemOf(storage, 'x').name, '현재 X');
  assert.equal(itemOf(storage, 'y').name, '보존된 Y');
  await waitFor(() => editor.$('conflictNotice').hidden === true);
  editor.click(editor.$('exportBtn'));
  await waitFor(() => editor.calls.files.length === 1);
  assert.equal(editor.calls.files.length, 1, '모든 충돌 해결 후 내보내기 가능');
  const saved = backups(storage);
  assert.equal(saved.length, 2, '충돌별 백업이 각각 남아야 함(단일 키 덮어쓰기 금지)');
  assert.deepEqual(saved.map(entry => entry.conflict.id).sort(), ['c1', 'c2']);
});

test('R10-2: 일부 해결 후 새로고침하면 남은 충돌이 복원된다', async () => {
  const storage = twoConflictStorage();
  const editor = await openEditor(storage);
  editor.click(editor.$('conflictKeepCurrent'));
  await waitFor(() => conflictRecords(storage).length === 1);
  editor.close();
  const reopened = await openEditor(storage);
  assert.ok(conflictOpen(reopened));
  assert.match(reopened.$('conflictCount').textContent, /1건/);
  assert.match(reopened.$('conflictBody').textContent, /보존된 Y/);
});

test('R10-2: 충돌을 보는 동안 다른 창이 그 품목을 또 바꾸면 적용하지 않고 최신 값으로 다시 묻는다', async () => {
  const storage = twoConflictStorage();
  const editor = await openEditor(storage);
  const other = await openEditor(storage);
  other.click(other.$('conflictLater'));
  const input = field(other, 'x', 'name');
  other.type(input, '다른 창 최신 X');
  other.commit(input);
  await waitFor(() => itemOf(storage, 'x').name === '다른 창 최신 X');
  editor.click(editor.$('conflictUseIncoming'));
  await waitFor(() => /다시|최신/.test(editor.$('conflictSummary').textContent));
  assert.equal(itemOf(storage, 'x').name, '다른 창 최신 X', '최신 변경을 덮어씀');
  assert.equal(conflictRecords(storage).length, 2, '기록 유지');
  const updated = conflictRecords(storage).find(entry => entry.id === 'c1');
  assert.equal(updated.items[0].current.name, '다른 창 최신 X', '충돌 기록의 현재 값을 최신으로 갱신');
  assert.match(editor.$('conflictBody').textContent, /다른 창 최신 X/);
});

test('R10-2: 충돌 해결 저장이 실패하면 기록을 유지하고 실패를 표시하며, 다시 시도할 수 있다', async () => {
  const storage = twoConflictStorage();
  const editor = await openEditor(storage);
  storage.failures = 1;
  editor.click(editor.$('conflictKeepCurrent'));
  await waitFor(() => /실패/.test(editor.$('conflictSummary').textContent));
  assert.match(editor.$('conflictSummary').textContent, /실패/);
  assert.equal(conflictRecords(storage).length, 2);
  assert.equal(backups(storage).length, 0);
  editor.click(editor.$('conflictKeepCurrent'));
  await waitFor(() => conflictRecords(storage).length === 1);
  assert.equal(conflictRecords(storage).length, 1);
});

test('R10-2: 충돌 해결 중 새 충돌이 생겨도 건수에 반영되고 모두 해결해야 끝난다', async () => {
  const { storage, a, b } = await sameItemConflict();
  // 두 번째 충돌: B 가 p1 을 고쳐 저장하는 사이 A 도 p1 을 고침
  a.type(field(a, 'p1', 'name'), 'A 의 p1');
  const bInput = field(b, 'p1', 'name');
  b.type(bInput, 'B 의 p1');
  b.commit(bInput);
  await waitFor(() => conflictRecords(storage).length === 2, 3000);
  await waitFor(() => /2건/.test(a.$('conflictCount').textContent));
  assert.match(a.$('conflictCount').textContent, /2건/);
  a.click(a.$('conflictKeepCurrent'));
  await waitFor(() => conflictRecords(storage).length === 1);
  a.click(a.$('conflictKeepCurrent'));
  await waitFor(() => conflictRecords(storage).length === 0);
  assert.equal(backups(storage).length, 2);
  assert.equal(itemOf(storage, 'p1').name, 'B 의 p1');
  assert.equal(itemOf(storage, 'p2').name, '편집기 B 이름');
});
