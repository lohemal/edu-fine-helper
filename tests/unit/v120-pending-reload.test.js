// v1.2.0 Fix 2(사용자 승인 2026-12-05, Low): 파일만 교체하고 다시 로드(↻)하지 않으면 이전 v1.1.2 service worker 가 계속 실행되어
//  첫 가져오기가 "아직 처리되지 않았습니다"에서 기다린다(데이터 손실 없음 — 격리 Chrome 변형 A: pendingOps 1). 대기 안내 두 곳(팝업·편집기 대기열)에
//  chrome://extensions 다시 로드(↻) 안내를 덧붙이고, "요청은 보관되어 다시 로드 뒤 자동 처리됩니다"는 아래 시험이 확인하는 두 성질
//  (① 처리하지 않는 worker 아래에서 대기 요청(draftOp) 보존 ② 새 worker 기동(다시 로드 — background.js 최상위·onInstalled·onStartup 의 processPending)이 그 요청을 1회 처리)에 근거한다.
//  자동 감지·저장 형식·background 로직 변경 없음.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openPopup, openEditor, seedDraft, waitFor, sleep, extraction, product } = require('./helpers/editor-page');

const ELEVENST = { url: 'https://cart.11st.co.kr/cart/cartList' };
const RELOAD = /이 상태가 계속되면 chrome:\/\/extensions에서 해당 확장 프로그램의 다시 로드\(↻\)를 눌러 주세요\./;
const KEPT = /요청은 보관되어 다시 로드 뒤 자동 처리됩니다/;
const pendingOps = storage => storage.keys('draftOp:');

test('PEND-POPUP: 팝업 가져오기가 처리되지 않고 기다리면 대기 안내에 다시 로드(↻) 안내와 보관·자동 처리 안내가 붙는다', async () => {
  const storage = createStorage(seedDraft([]));
  const popup = await openPopup(storage, extraction('11번가', [product('a', '[테스트] 연필', '11번가')]), ELEVENST);
  popup.window.chrome.runtime.sendMessage = async () => null; // 처리하지 않는 이전 worker(응답 없음)
  storage.worker = { alive: false }; // 이전 worker 는 draftOp 를 처리하지 않는다
  storage.ensureWorker = () => ({ alive: false, deliver: async () => null });
  const message = await popup.importCart();
  assert.match(message, /아직 처리되지 않았습니다/, `전제: 대기 ${message}`);
  assert.match(message, RELOAD, '다시 로드 안내 없음');
  assert.match(message, KEPT, '보관·자동 처리 안내 없음');
  popup.close?.();
});

test('PEND-EDITOR: 편집기 대기열 안내(반영을 기다리는 저장 요청)에도 다시 로드(↻) 안내가 붙는다', async () => {
  const storage = createStorage(seedDraft([{ id: 'a', name: '[테스트] 연필', option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, source: '직접 추가', url: '', selected: true }]));
  const editor = await openEditor(storage);
  editor.window.chrome.runtime.sendMessage = async () => null;
  storage.ensureWorker = () => ({ alive: false, deliver: async () => null });
  if (storage.worker) storage.worker.kill?.();
  const field = editor.rows()[0].querySelector('[data-field="name"]');
  editor.type(field, '[테스트] 연필 2');
  editor.commit(field);
  assert.ok(await waitFor(() => /저장 확인 대기/.test(editor.saveState()), 6000), `전제: 저장 확인 대기 ${editor.saveState()}`);
  // 대기열 상태 갱신(저장소 변경 시 조회되는 queueStatus 결과)을 그대로 표시 함수에 넣는다 — 대기 요청 1건
  editor.window.showQueueStatus({ state: 'ok', kind: '', reason: '', since: '', pending: 1, quarantined: 0, review: 0, legacyReviewOpen: 0, quarantineLimited: false, quarantinedErrors: 0, quarantinedReasons: [] });
  assert.ok(!editor.$('queueNotice').hidden && /반영을 기다리는 저장 요청 1건/.test(editor.$('queueNotice').textContent), `대기 안내 없음: ${editor.$('queueNotice').textContent}`);
  assert.match(editor.$('queueNotice').textContent, RELOAD, '편집기 대기 안내에 다시 로드 안내 없음');
  assert.match(editor.$('queueNotice').textContent, KEPT);
  editor.close();
});

test('PEND-RELOAD: 처리하지 않는 worker 아래에서 대기 요청은 저장소에 보존되고, 다시 로드(새 worker 기동·onInstalled)가 그 요청을 1회 처리한다', async () => {
  const storage = createStorage(seedDraft([]));
  const popup = await openPopup(storage, extraction('11번가', [product('a', '[테스트] 연필', '11번가')]), ELEVENST);
  popup.window.chrome.runtime.sendMessage = async () => null;
  const realEnsure = storage.ensureWorker;
  storage.ensureWorker = () => ({ alive: false, deliver: async () => null });
  if (storage.worker) storage.worker.kill?.();
  storage.worker = null;
  await popup.importCart();
  await sleep(200);
  assert.equal(pendingOps(storage).length, 1, '대기 요청이 보존되지 않음');
  const requestId = storage.data[pendingOps(storage)[0]].requestId;
  assert.equal(storage.data.draft.done?.[requestId], undefined, '전제: 아직 처리 안 됨');
  // 다시 로드(↻): 새 background.js 가 기동(최상위 processPending)하고 onInstalled 가 온다
  storage.ensureWorker = realEnsure;
  const worker = storage.ensureWorker();
  for (const fn of worker.listeners.installed) fn({ reason: 'update' });
  assert.ok(await waitFor(() => pendingOps(storage).length === 0 && storage.data.draft.done?.[requestId]?.s === 'applied', 4000), '다시 로드 뒤 자동 처리되지 않음');
  assert.equal(storage.data.draft.items.filter(item => item.name === '[테스트] 연필').length, 1, '중복 처리');
  for (const fn of worker.listeners.startup) fn();
  await sleep(200);
  assert.equal(storage.data.draft.items.filter(item => item.name === '[테스트] 연필').length, 1, 'onStartup 재처리로 중복');
  popup.close?.();
});
