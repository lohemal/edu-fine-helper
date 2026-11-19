// P1-R07 — 자동 저장 안정성 (실제 editor.js + shared/store.js, 저장소 지연·실패 주입)
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openEditor, seedDraft, P1_ITEMS, sleep, waitFor } = require('./helpers/editor-page');

const nameInput = (page, index) => page.row(index).querySelector('[data-field="name"]');
const savedNames = storage => storage.data.draft.items.map(item => item.name);

test('저장: 빠른 연속 입력은 마지막 값으로 저장되고 저장 상태가 구분된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  const input = nameInput(page, 0);
  for (const value of ['보', '보드', '보드마', '보드마카 검정']) page.type(input, value);
  assert.match(page.saveState(), /저장 (중|대기)/);
  await sleep(400);
  assert.equal(savedNames(storage)[0], '보드마카 검정');
  assert.equal(page.saveState(), '자동 저장됨');
  const draftWrites = storage.writes.filter(write => write.draft);
  assert.ok(draftWrites.length <= 2, `디바운스로 저장 횟수 제한 (실제 draft 쓰기 ${draftWrites.length})`);
});

test('저장: 앞선 저장이 지연돼도 저장은 한 번에 하나씩 순서대로 처리되어 최신 값이 남는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  storage.delays.push(200, 0, 0); // 첫 저장만 느림 → 직렬화가 없으면 두 번째 저장이 먼저 끝나고 첫 저장이 덮어씀
  const page = await openEditor(storage);
  const input = nameInput(page, 0);
  page.type(input, '첫 번째');
  page.commit(input);            // 즉시 저장 시작 (200ms 지연)
  await sleep(20);
  page.type(input, '두 번째');
  page.commit(input);            // 첫 저장 진행 중 요청
  await sleep(450);
  assert.equal(storage.maxDraftActive, 1, 'draft 쓰기가 동시에 진행됨');
  assert.equal(savedNames(storage)[0], '두 번째', '오래된 저장이 최신 값을 덮어씀');
  assert.deepEqual(storage.writes.filter(write => write.draft).map(write => write.draft.items[0].name), ['첫 번째', '두 번째']);
  assert.equal(page.saveState(), '자동 저장됨');
});

// 고정 대기 대신 조건 대기(마감 3초). 기대한 종결 상태가 마감 안에 오지 않으면 마지막 저장 상태 문구·저장소 값과 함께 실패한다.
//  재시도 직후에는 이전 '저장 실패' 문구가 잠시 남으므로 "종결 상태 아무거나"가 아니라 기대한 상태(+저장소 값)를 기다린다.
const SETTLE_MS = 3000;
async function waitSaveState(page, storage, label, check) {
  const reached = await waitFor(() => check(page.saveState(), savedNames(storage)[0]), SETTLE_MS);
  assert.ok(reached, `${label}: ${SETTLE_MS}ms 안에 기대한 저장 상태가 되지 않음(마지막 상태 '${page.saveState()}', 저장소 '${savedNames(storage)[0]}')`);
}

test('저장: 저장 실패를 감지해 안내하고, 다시 시도하면 저장된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  storage.failures = 1;
  const original = P1_ITEMS()[0].name;
  const page = await openEditor(storage);
  const input = nameInput(page, 0);
  page.type(input, '실패 후 재시도');
  page.commit(input);
  await waitSaveState(page, storage, '첫 저장(실패 주입)', state => /저장 실패/.test(state));
  assert.match(page.saveState(), /저장 실패/);
  assert.equal(savedNames(storage)[0], original, '실패한 저장의 값이 저장소에 들어감');
  assert.equal(page.beforeUnload(), true, '저장되지 않은 변경이 있으면 이탈 경고');
  page.click(page.$('saveState'));
  await waitSaveState(page, storage, '재시도', (state, saved) => state === '자동 저장됨' && saved === '실패 후 재시도');
  assert.equal(page.saveState(), '자동 저장됨');
  assert.equal(savedNames(storage)[0], '실패 후 재시도');
  assert.equal(page.beforeUnload(), false);
});

test('저장: 디바운스 중 탭이 숨겨지면 즉시 저장을 시작한다 (완료 보장은 브라우저에 달림)', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  page.type(nameInput(page, 0), '숨김 직전 입력');
  // 고정 대기 대신 조건 대기(마감 시각 있음). 기능 판정은 "요청 시작" 마감(150ms, 250ms 디바운스보다 충분히 짧음)이
  // 엄격히 맡는다 — 숨김 즉시 저장이 디바운스 후 저장으로 되돌아가면 여기서 실패한다.
  // 완료는 저장 지연(느린 환경)에 따른 오탐을 줄이려고 별도의 여유 있는 마감(2000ms)으로 확인한다(R-L1).
  const requested = () => storage.writes.some(write => Object.keys(write)
    .some(key => key.startsWith('draftOp:') && JSON.stringify(write[key]).includes('숨김 직전 입력')));
  const hiddenAt = Date.now();
  page.hide();
  const elapsedUntil = async (check, deadline) => {
    while (Date.now() - hiddenAt < deadline) {
      if (check()) return Date.now() - hiddenAt;
      await sleep(2);
    }
    return null;
  };
  const requestMs = await elapsedUntil(requested, 150);
  assert.notEqual(requestMs, null, '숨김 후 150ms 안에 저장 요청이 시작되지 않음(디바운스를 기다림)');
  const savedMs = await elapsedUntil(() => savedNames(storage)[0] === '숨김 직전 입력', 2000);
  assert.notEqual(savedMs, null, '숨김 후 시작된 저장이 2000ms 안에 완료되지 않음');
});

test('저장: 저장 완료 전 페이지를 떠나려 하면 beforeunload 경고, 저장 후에는 경고 없음', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  storage.delays.push(150);
  const page = await openEditor(storage);
  page.type(nameInput(page, 0), '이탈 테스트');
  assert.equal(page.beforeUnload(), true);
  await sleep(500);
  assert.equal(page.beforeUnload(), false);
});

test('저장: 새로고침 후 마지막 편집이 복원된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  const qty = page.row(2).querySelector('[data-field="quantity"]');
  page.type(qty, 5);
  page.commit(qty);
  await sleep(50);
  page.close();
  const reloaded = await openEditor(storage);
  assert.equal(reloaded.draft().items[2].quantity, 5);
});

test('저장: 편집기가 깨끗한 상태에서 다른 창(팝업)이 저장하면 편집기가 새 내용을 불러온다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  const imported = [...P1_ITEMS(), { id: 'n1', selected: true, name: '새로 가져온 상품', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '' }];
  await storage.set({ draft: { items: imported, updatedAt: '2026-11-14T10:00:00.000Z' } });
  await sleep(30);
  assert.ok(page.draft().items.some(item => item.id === 'n1'), '팝업에서 가져온 품목이 편집기에 반영되지 않음');
  // 이후 편집해도 가져온 품목이 사라지지 않는다
  page.type(nameInput(page, 0), '편집');
  await sleep(400);
  assert.ok(storage.data.draft.items.some(item => item.id === 'n1'), '편집기 저장이 팝업 가져오기를 덮어씀');
});

test('저장: 초기화는 진행 중인 저장보다 나중에 반영되어 지운 데이터가 되살아나지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  storage.delays.push(150, 0, 0);
  const page = await openEditor(storage);
  const input = nameInput(page, 0);
  page.type(input, '초기화 전 편집');
  page.commit(input);
  await sleep(10);
  page.click(page.$('clearBtn'));
  await sleep(400);
  assert.deepEqual(storage.data.draft?.items ?? [], []);
  assert.equal(page.draft().items.length, 0);
});
