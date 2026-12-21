// P2 안전 정책(사용자 승인 2026-11-23) — 팝업 쇼핑몰별 가져오기 정책 표(MALL_IMPORT_POLICY), 팝업 초기화 경계, 기존 G마켓 행 경고(표시 전용).
//  - 팝업: G마켓은 정책 'blocked' — 장바구니 읽기·추출기 주입·저장소 읽기·쓰기·요청 제출 전에 고정 안내만 표시(빈 성공 금지).
//  - 가져오기 버튼은 비활성으로 시작해 탭 확인과 저장 목록 요약 불러오기가 모두 끝난 뒤에만 활성화. 미완료·실패·비지원 페이지는 거부.
//  - 편집기: 출처(source)가 정확히 'G마켓' 인 기존 행에만 상단 안내와 행별 'G마켓 값 재확인' 표시. 저장 데이터는 바꾸지 않는다.
//  - 기존 테스트의 파이프라인 드라이버(테스트 전용)는 정책 검사를 건너뛰는 경로 그대로 유지한다.
//  - v1.1.2 호환: 실제 v1.1.1(d0c2af3)·v1.1.2(b51263b) 코드가 만든 저장 스냅샷(tests/fixtures/v112-storage-snapshot.json)을 그대로 연다.
// 이 파일의 테스트는 기존 1,199건·동치 21건과 별도로 집계한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { extract, ELEVENST, ROOT } = require('./helpers/dom');
const { createStorage, openEditor, openPopup, importViaPipeline, extraction, product, seedDraft, sleep, waitFor } = require('./helpers/editor-page');

const ELEVENST_URL = { url: ELEVENST.url };
const GMARKET_URLS = ['https://cart.gmarket.co.kr/ko/cart', 'https://cart.gmarket.com/ko/cart', 'https://gmarket.co.kr/'];
const SUCCESS = /저장했습니다|저장하는 중|가져온 품목|변경 사항이 없습니다/;
const BLOCK_TEXT = /G마켓 장바구니 가져오기는 오류 점검을 위해 일시 중단되었습니다/;
const NOT_READY = /현재 페이지를 확인하지 못해 가져오지 않았습니다/; // 초기화 전·실패·비지원 페이지 거부 안내
const bytes = storage => JSON.stringify(storage.data);
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0);

// 편집기가 다시 정규화해도 바뀌지 않는 형태의 기존 저장 품목(v1.1.x 형식: origin 없음)
const SAVED_ITEMS = () => [
  { id: 'g1', selected: true, name: '할인 보드마카', option: 'EA', quantity: 2, totalPrice: 18000, unitPrice: 9000, source: 'G마켓', url: 'https://item.gmarket.co.kr/Item?goodscode=1', sellerKey: 'gm-group-1' },
  { id: 'gs', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: 'https://cart.gmarket.co.kr/ko/cart', sellerKey: 'gm-group-1', shipping: { status: 'paid', sellerKey: 'gm-group-1', evidence: '배송비 3,000원' } },
  { id: 'e1', selected: true, name: '풀', option: 'EA', quantity: 2, totalPrice: 6000, unitPrice: 3000, source: '11번가', url: 'https://www.11st.co.kr/products/1', sellerKey: 's77' },
  { id: 'm1', selected: true, name: '직접 입력 품목', option: 'EA', quantity: 1, totalPrice: 5000, unitPrice: 5000, source: '직접 추가', url: '' },
  { id: 'u1', selected: true, name: '출처 불명 품목', option: 'EA', quantity: 1, totalPrice: 4000, unitPrice: 4000, source: '알 수 없음', url: 'https://item.gmarket.co.kr/Item?goodscode=9' }
];

// 팝업의 확장 API 호출을 기록한다(장바구니 읽기·추출기 주입·background 제출·저장소 읽기).
function spy(popup) {
  const calls = { tabsSendMessage: 0, executeScript: 0, runtimeSendMessage: 0, readRaw: 0, storageGet: 0 };
  const chrome = popup.window.chrome;
  const readRaw = popup.window.DraftStore.readRaw;
  popup.window.DraftStore.readRaw = async (...args) => { calls.readRaw++; return readRaw(...args); };
  const storageGet = chrome.storage.local.get;
  chrome.storage.local.get = async (...args) => { calls.storageGet++; return storageGet(...args); };
  const sendMessage = chrome.tabs.sendMessage;
  chrome.tabs.sendMessage = async (...args) => { calls.tabsSendMessage++; return sendMessage(...args); };
  const executeScript = chrome.scripting.executeScript;
  chrome.scripting.executeScript = async (...args) => { calls.executeScript++; return executeScript(...args); };
  const runtimeSend = chrome.runtime.sendMessage;
  chrome.runtime.sendMessage = async (...args) => { calls.runtimeSendMessage++; return runtimeSend(...args); };
  return calls;
}
const importCalls = calls => calls.tabsSendMessage + calls.executeScript + calls.runtimeSendMessage + calls.readRaw;

// ---- A. 정책 표 ---------------------------------------------------------------------------------------------
test('P2 안전 정책: 팝업에 쇼핑몰별 가져오기 정책 표가 하나 있고 값은 G마켓 enabled(2026-12-06 재개, 구 blocked)·11번가 enabled 이며 바꿀 수 없다', async () => {
  const popup = await openPopupPending(createStorage(), extraction('11번가', []), { exposePolicy: true });
  const policy = popup.window.__mallImportPolicy;
  assert.deepEqual(Object.keys(policy).sort(), ['11번가', 'G마켓'].sort());
  assert.equal(policy['G마켓'].import, 'enabled');
  assert.equal(policy['11번가'].import, 'enabled');
  assert.ok(Object.isFrozen(policy) && Object.values(policy).every(Object.isFrozen), '정책 표가 실행 중 바뀔 수 있음');
  popup.close();
});

test('P2 안전 정책: 정책 표는 popup.js 한 곳에서만 정의되고, 다른 제품 파일에는 쇼핑몰 가져오기 차단 분기가 없다', () => {
  const productFiles = ['popup/popup.js', 'popup/popup.html', 'background.js', 'shared/store.js', 'shared/utils.js', 'shared/coordinator.js', 'editor/editor.js', 'content/content.js', 'manifest.json'];
  const sources = Object.fromEntries(productFiles.filter(file => fs.existsSync(path.join(ROOT, file))).map(file => [file, fs.readFileSync(path.join(ROOT, file), 'utf8')]));
  const defs = Object.entries(sources).flatMap(([file, src]) => (src.match(/MALL_IMPORT_POLICY\s*=/g) || []).map(() => file));
  assert.deepEqual(defs, ['popup/popup.js'], `정책 표 정의 위치: ${defs.join(', ')}`);
  // (조정자의 저장 상태 state:'blocked' 는 쇼핑몰 정책과 무관한 기존 값이라 import 정책 표기만 찾는다)
  for (const [file, src] of Object.entries(sources)) if (file !== 'popup/popup.js') assert.doesNotMatch(src, /MALL_IMPORT_POLICY|import:\s*'blocked'/, `${file} 에 정책 분기`);
  assert.doesNotMatch(sources['popup/popup.js'], /BLOCKED_MALL/, '정책 표 밖의 별도 차단 상수');
});

// ---- A. G마켓 가져오기 재개(2026-12-06 사용자 승인 규칙 — 실제 장바구니 판독; 구 사전 차단) --------------------------------
//  차단 자체에 대한 단언(장바구니 읽기·저장소 접근 0, 고정 안내)만 재개 기대값으로 바꾸고, 빈 성공 금지·기존 G마켓 상품 행 보존·요청 누적 없음은 그대로 확인한다.
for (const url of GMARKET_URLS) {
  test(`P2 안전 정책(G마켓 재개, 구 사전 차단): G마켓 탭(${url})에서 가져오기를 누르면 고정 차단 안내 없이 장바구니를 읽어 요청을 제출하고, 기존 G마켓 상품 행은 조용히 바꾸지 않는다`, async () => {
    const storage = createStorage(seedDraft(SAVED_ITEMS()));
    const g1Before = JSON.stringify(storage.data.draft.items.find(item => item.id === 'g1'));
    const popup = await openPopup(storage, extraction('G마켓', [product('gn', '새 G마켓 상품', 'G마켓')]), { url });
    const calls = spy(popup);
    const text = await popup.importCart();
    await settle(storage);
    assert.equal(calls.tabsSendMessage, 1, '장바구니 읽기(tabs.sendMessage)');
    assert.equal(calls.executeScript, 0, '추출기 주입(연결된 content script 응답이면 주입 없음)');
    assert.ok(calls.runtimeSendMessage >= 1, '요청 제출(runtime.sendMessage)');
    assert.ok(calls.readRaw >= 1, '가져오기 직전 목록 버전 읽기(DraftStore.readRaw)');
    assert.doesNotMatch(text, BLOCK_TEXT);
    assert.equal(JSON.stringify(storage.data.draft.items.find(item => item.id === 'g1')), g1Before, '기존 G마켓 상품 행이 조용히 바뀌거나 삭제됨');
    assert.deepEqual(storage.keys('draftOp:'), [], '가져오기 요청 키가 남음');
    popup.close();
  });
}

test('P2 안전 정책(G마켓 재개, 구 일시 중단 표시): G마켓 페이지를 열면 일시 중단 상태 없이 G마켓 페이지 확인을 보여 주고, 버튼은 초기화 완료 뒤 활성이다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const popup = await openPopup(storage, extraction('G마켓', []));
  assert.match(popup.$('siteStatus').textContent, /G마켓 페이지가 확인되었습니다/);
  assert.equal(popup.$('extractBtn').textContent, 'G마켓 장바구니 가져오기');
  assert.equal(popup.$('extractBtn').disabled, false);
  popup.close();
});

test('P2 안전 정책(G마켓 재개): G마켓 추출 결과가 빈 목록이어도 빈 성공을 만들지 않고(요청 제출 없음) 기존 G마켓 품목을 지우지 않는다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const before = bytes(storage);
  const popup = await openPopup(storage, extraction('G마켓', []));
  const calls = spy(popup);
  const text = await popup.importCart();
  await sleep(100);
  assert.equal(calls.tabsSendMessage, 1, '장바구니 읽기');
  assert.equal(calls.executeScript + calls.runtimeSendMessage, 0, '빈 추출인데 요청 제출');
  assert.doesNotMatch(text, SUCCESS);
  assert.doesNotMatch(text, /0개 품목/);
  assert.match(text, /상품을 찾지 못했습니다/, '빈 추출은 상품 없음 안내');
  assert.equal(bytes(storage), before);
  assert.deepEqual(storage.data.draft.items.filter(item => item.source === 'G마켓').map(item => item.id), ['g1', 'gs']);
  popup.close();
});

test('P2 안전 정책(G마켓 재개): 같은 G마켓 팝업에서 여러 번 눌러도 차단 안내 없이 매번 장바구니를 읽고, 요청이 쌓이거나 새 품목이 중복 저장되지 않는다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const popup = await openPopup(storage, extraction('G마켓', [product('gn', '새 G마켓 상품', 'G마켓')]));
  const calls = spy(popup);
  for (let i = 0; i < 3; i++) { assert.doesNotMatch(await popup.importCart(), BLOCK_TEXT); await settle(storage); }
  assert.equal(calls.tabsSendMessage, 3);
  assert.deepEqual(storage.keys('draftOp:'), [], '요청 키가 쌓임');
  assert.ok(storage.data.draft.items.filter(item => item.name === '새 G마켓 상품').length <= 1, '새 품목 중복 저장');
  popup.close();
});

// ---- A. 11번가 정상 가져오기(대조) ------------------------------------------------------------------------------
test('P2 안전 정책 대조: 11번가 탭 가져오기는 실제 추출기 결과를 기존과 같이 저장하고, 기존 G마켓·직접 추가 품목은 그대로 둔다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const keep = ids => JSON.stringify(storage.data.draft.items.filter(item => ids.includes(item.id)));
  const kept = keep(['g1', 'gs', 'm1', 'u1']);
  const ex = { ok: true, ...extract(fs.readFileSync(path.join(ROOT, 'tests/fixtures/elevenst-E03-multi-seller.html'), 'utf8'), ELEVENST) };
  const popup = await openPopup(storage, ex, ELEVENST_URL);
  const calls = spy(popup);
  assert.doesNotMatch(popup.$('siteStatus').textContent, /중단/);
  const text = await popup.importCart();
  await settle(storage);
  assert.doesNotMatch(text, BLOCK_TEXT);
  assert.equal(calls.tabsSendMessage, 1, '장바구니 읽기 1회');
  assert.ok(calls.runtimeSendMessage >= 1, '요청 제출 없음');
  assert.ok(storage.writes.some(write => Object.keys(write).some(key => key.startsWith('draftOp:'))), '가져오기 요청 기록 없음');
  assert.equal(keep(['g1', 'gs', 'm1', 'u1']), kept, '기존 G마켓·직접 추가·출처 불명 품목이 바뀜');
  popup.close();
});

// ---- B. 팝업 초기화 경계 ---------------------------------------------------------------------------------------
// 공통 헬퍼(openPopup)는 탭 조회가 즉시 끝나므로, 탭 조회·저장소 초기화 완료 시점을 테스트가 정하는 팝업을 따로 연다.
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  promise.catch(() => {});
  return { promise, resolve, reject };
}
// exposePolicy: 테스트 전용 — popup.js 의 최상위 const 정책 표를 읽는 접근자를 붙인다(배포 코드에는 없음, editor-page 의 __readDraft 와 같은 방식).
async function openPopupPending(storage, extractionValue, { storageGate = null, exposePolicy = false } = {}) {
  const html = fs.readFileSync(path.join(ROOT, 'popup/popup.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { url: 'https://extension.test/popup/popup.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const query = deferred();
  const calls = { tabsQuery: 0, tabsSendMessage: 0, executeScript: 0, runtimeSendMessage: 0, readRaw: 0, storageGet: 0 };
  const own = new Set();
  window.chrome = {
    storage: {
      local: {
        get: async key => { calls.storageGet++; if (storageGate) await storageGate.promise; return storage.get(key); },
        set: value => storage.set(value),
        remove: key => storage.remove(key)
      },
      onChanged: { addListener: fn => { storage.listeners.add(fn); own.add(fn); }, removeListener: fn => { storage.listeners.delete(fn); own.delete(fn); } }
    },
    runtime: { sendMessage: async message => { calls.runtimeSendMessage++; return storage.ensureWorker().deliver(message); } },
    tabs: {
      query: () => { calls.tabsQuery++; return query.promise; },
      sendMessage: async () => { calls.tabsSendMessage++; return JSON.parse(JSON.stringify(extractionValue)); }
    },
    scripting: { executeScript: async () => { calls.executeScript++; } }
  };
  for (const file of ['shared/store.js', 'shared/utils.js', 'popup/popup.js']) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    window.eval(file === 'popup/popup.js' && exposePolicy ? `${source}\n;window.__mallImportPolicy = MALL_IMPORT_POLICY;` : source);
  }
  const readRaw = window.DraftStore.readRaw;
  window.DraftStore.readRaw = async (...args) => { calls.readRaw++; return readRaw(...args); };
  const disabledAtLoad = window.document.getElementById('extractBtn').disabled;
  await sleep(20);
  const $ = id => window.document.getElementById(id);
  return {
    window, $, calls, query, disabledAtLoad,
    // 버튼이 비활성이어도 이벤트가 직접 호출되는 경우(코드 수준 방어 확인)
    async forceClick() {
      $('extractBtn').disabled = false;
      $('extractBtn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      await sleep(60);
      return $('message').textContent;
    },
    async settle(timeout = 4000) {
      const started = Date.now();
      while (/읽는 중|연결하는 중|저장하는 중/.test($('message').textContent) && Date.now() - started < timeout) await sleep(5);
      return $('message').textContent;
    },
    close() { for (const fn of own) storage.listeners.delete(fn); window.close(); }
  };
}

test('P2 안전 정책 초기화: 가져오기 버튼은 비활성으로 시작하고 탭 확인만으로는 활성화되지 않으며 저장 목록 요약까지 끝나야 활성화된다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const gate = deferred();
  const popup = await openPopupPending(storage, extraction('11번가', []), { storageGate: gate });
  assert.equal(popup.disabledAtLoad, true, '팝업을 연 직후 버튼 활성');
  assert.equal(popup.$('extractBtn').disabled, true, '탭 확인 전 버튼 활성');
  popup.query.resolve([{ id: 1, url: ELEVENST_URL.url }]);
  await sleep(40);
  assert.equal(popup.$('extractBtn').disabled, true, '저장 목록 요약 전에 버튼 활성');
  gate.resolve();
  await sleep(40);
  assert.equal(popup.$('extractBtn').disabled, false, '초기화 완료 뒤에도 비활성');
  popup.close();
});

for (const [label, url] of [['G마켓', GMARKET_URLS[0]], ['11번가', ELEVENST_URL.url]]) {
  test(`P2 안전 정책 초기화: 탭 확인 전(${label})에 가져오기가 직접 호출돼도 저장소 읽기·쓰기·장바구니 읽기 없이 거부하고, 확인 뒤 늦게 실행되지 않는다`, async () => {
    const storage = createStorage(seedDraft(SAVED_ITEMS()));
    const before = bytes(storage);
    const popup = await openPopupPending(storage, extraction(label, [product('n1', `${label} 새 상품`, label, { sellerKey: 's1' })]));
    const text = await popup.forceClick();
    assert.match(text, NOT_READY, `초기화 미완료·실패 안내가 아님: ${text}`);
    assert.equal(importCalls(popup.calls), 0, `초기화 전 가져오기 경로 진입: ${JSON.stringify(popup.calls)}`);
    assert.equal(popup.calls.storageGet, 0, '초기화 전 저장소 읽기');
    assert.doesNotMatch(text, SUCCESS);
    assert.doesNotMatch(text, /읽는 중/);
    assert.equal(popup.$('message').className, 'error');
    popup.query.resolve([{ id: 1, url }]);
    await sleep(60);
    assert.equal(importCalls(popup.calls), 0, '앞선 클릭이 초기화 뒤 늦게 실행됨');
    assert.equal(bytes(storage), before);
    assert.equal(storage.writes.length, 0);
    popup.close();
  });
}

for (const [label, url] of [['11번가', ELEVENST_URL.url], ['G마켓', GMARKET_URLS[0]]]) {
  test(`P2 안전 정책 초기화: 탭 확인 뒤 저장 목록 요약이 끝나기 전(${label})에는 직접 호출돼도 readRaw·장바구니 읽기·제출이 없고 완료 뒤 늦게 실행되지 않는다`, async () => {
    const storage = createStorage(seedDraft(SAVED_ITEMS()));
    const before = bytes(storage);
    const gate = deferred();
    const popup = await openPopupPending(storage, extraction(label, [product('n1', `${label} 새 상품`, label, { sellerKey: 's1' })]), { storageGate: gate });
    popup.query.resolve([{ id: 1, url }]);
    await sleep(40);
    assert.equal(popup.$('extractBtn').disabled, true);
    const text = await popup.forceClick();
    assert.match(text, NOT_READY, `초기화 미완료·실패 안내가 아님: ${text}`);
    assert.equal(importCalls(popup.calls), 0, `초기화 완료 전 가져오기 경로 진입: ${JSON.stringify(popup.calls)}`);
    assert.doesNotMatch(text, SUCCESS);
    gate.resolve();
    await sleep(60);
    assert.equal(importCalls(popup.calls), 0, '앞선 클릭이 초기화 뒤 늦게 실행됨');
    assert.equal(bytes(storage), before);
    assert.equal(storage.writes.length, 0);
    popup.close();
  });
}

for (const [label, url] of [['11번가', ELEVENST_URL.url], ['G마켓', GMARKET_URLS[0]]]) {
  test(`P2 안전 정책 초기화: 저장 목록 요약 불러오기가 실패하면(${label}) 버튼을 비활성으로 두고 안내하며, 직접 호출돼도 거부한다`, async () => {
    const storage = createStorage(seedDraft(SAVED_ITEMS()));
    const before = bytes(storage);
    const gate = deferred();
    const popup = await openPopupPending(storage, extraction(label, [product('n1', `${label} 새 상품`, label)]), { storageGate: gate });
    gate.reject(new Error('injected init storage failure'));
    popup.query.resolve([{ id: 1, url }]);
    await sleep(60);
    assert.equal(popup.$('extractBtn').disabled, true, '초기화 실패 뒤 버튼 활성');
    assert.match(popup.$('siteStatus').textContent, /불러오지 못했습니다/);
    const text = await popup.forceClick();
    assert.match(text, NOT_READY, `초기화 미완료·실패 안내가 아님: ${text}`);
    assert.equal(importCalls(popup.calls), 0, `초기화 실패 뒤 가져오기 경로 진입: ${JSON.stringify(popup.calls)}`);
    assert.doesNotMatch(text, SUCCESS);
    assert.equal(bytes(storage), before);
    assert.equal(storage.writes.length, 0);
    popup.close();
  });
}

for (const [label, outcome] of [
  ['탭 조회 실패', query => query.reject(new Error('No tab with id'))],
  ['탭 없음', query => query.resolve([])],
  ['탭 id 없음', query => query.resolve([{ url: ELEVENST_URL.url }])],
  ['지원하지 않는 페이지', query => query.resolve([{ id: 3, url: 'https://example.com/cart' }])]
]) {
  test(`P2 안전 정책 초기화: ${label}이면 버튼을 비활성으로 두고 안내하며, 직접 호출돼도 저장소 읽기·장바구니 읽기·제출 없이 거부한다`, async () => {
    const storage = createStorage(seedDraft(SAVED_ITEMS()));
    const before = bytes(storage);
    const popup = await openPopupPending(storage, extraction('11번가', [product('en', '새 11번가 상품', '11번가')]));
    outcome(popup.query);
    await sleep(40);
    assert.equal(popup.$('extractBtn').disabled, true, `${label}: 버튼 활성`);
    assert.ok(popup.$('siteStatus').textContent.trim() && !/확인하는 중/.test(popup.$('siteStatus').textContent), '상태 안내 없음');
    const readsAfterInit = popup.calls.storageGet;
    const text = await popup.forceClick();
    assert.match(text, NOT_READY, `초기화 미완료·실패 안내가 아님: ${text}`);
    assert.equal(importCalls(popup.calls), 0, `가져오기 경로 진입: ${JSON.stringify(popup.calls)}`);
    assert.equal(popup.calls.storageGet, readsAfterInit, '거부 클릭에서 저장소 읽기');
    assert.doesNotMatch(text, SUCCESS);
    assert.equal(bytes(storage), before);
    assert.equal(storage.writes.length, 0);
    popup.close();
  });
}

test('P2 안전 정책 초기화: 초기화가 끝난 뒤에는 11번가 가져오기가 정상 동작하고 G마켓도(재개 — 구 차단 안내) 가져오기 경로로 진행한다(초기화 방어가 기존 동작을 바꾸지 않음)', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const st = await openPopupPending(storage, extraction('11번가', [product('en', '새 11번가 상품', '11번가', { sellerKey: 's1' })]));
  st.query.resolve([{ id: 2, url: ELEVENST_URL.url }]);
  await sleep(40);
  st.$('extractBtn').dispatchEvent(new st.window.MouseEvent('click', { bubbles: true }));
  assert.doesNotMatch(await st.settle(), BLOCK_TEXT);
  assert.equal(st.calls.tabsSendMessage, 1);
  assert.ok(st.calls.runtimeSendMessage >= 1);
  st.close();
  await settle(storage);

  const gm = await openPopupPending(storage, extraction('G마켓', [product('gn', '새 G마켓 상품', 'G마켓')]));
  gm.query.resolve([{ id: 1, url: GMARKET_URLS[0] }]);
  await sleep(40);
  gm.$('extractBtn').dispatchEvent(new gm.window.MouseEvent('click', { bubbles: true }));
  assert.doesNotMatch(await gm.settle(), BLOCK_TEXT);
  assert.equal(gm.calls.tabsSendMessage, 1, 'G마켓 장바구니 읽기');
  assert.ok(gm.calls.runtimeSendMessage >= 1, 'G마켓 요청 제출');
  await settle(storage);
  gm.close();
});

// ---- C. 기존 G마켓 행 경고 -------------------------------------------------------------------------------------
const rowOf = (page, id) => page.rows()[page.draft().items.findIndex(item => item.id === id)];
const GMARKET_BADGE = /G마켓 값 재확인/;

test('P2 안전 정책 경고: 출처가 G마켓인 기존 행에만 행별 재확인 표시가 붙고, 상단 안내는 금액·옵션·품목 수 재확인·기존 Excel 대조·옵션 복원 불가를 알린다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const page = await openEditor(storage);
  for (const id of ['g1', 'gs']) assert.match(rowOf(page, id).querySelector('.badges').textContent, GMARKET_BADGE, `${id} 표시 누락`);
  for (const id of ['e1', 'm1', 'u1']) assert.doesNotMatch(rowOf(page, id).textContent, GMARKET_BADGE, `${id} 에 표시가 붙음`);
  const notice = page.$('gmarketNotice');
  assert.ok(notice, '기존 G마켓 행 안내 영역 없음');
  assert.equal(notice.hidden, false);
  const text = notice.textContent;
  assert.match(text, /'G마켓 값 재확인' 표시가 있는 G마켓 행이 2개/);
  // P0-4(L-GM-P03-2): G마켓 재개 — '일시 중단' 문구 대신 현재 가져오기 상태(실제 장바구니 구조만 판독)와 이전 버전 행 재확인 경고를 구분해 안내
  for (const word of [/할인 적용 금액/, /옵션/, /품목 수/, /G마켓 장바구니 또는 주문 내역/]) assert.match(text, word);
  assert.doesNotMatch(text, /일시 중단/, '편집기 안내에 일시 중단 문구 잔존');
  assert.match(text, /G마켓 가져오기는 확인된 실제 장바구니 구조만 읽습니다/, '현재 가져오기 상태 안내 없음');
  assert.match(text, /이전 버전\(v1\.1\.2 이하\)에서 가져온 G마켓 행/, '이전 버전 행 경고 구분 없음');
  assert.match(text, /이미 만든 Excel 파일에는 출처 정보가 없/, '기존 Excel 파일 별도 대조 안내 없음');
  assert.match(text, /복원할 수 없습니다/, '옵션 복원 불가 한계 안내 없음');
  page.close();
});

test('P2 안전 정책 경고: 출처가 정확히 G마켓이 아닌 값(공백 포함·영문·출처 없음·주소만 G마켓)에는 표시가 없고 출처값을 고치지 않는다', async () => {
  const similar = [
    { id: 'x1', selected: true, name: '공백 출처', option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, source: 'G마켓 ', url: '' },
    { id: 'x2', selected: true, name: '영문 출처', option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, source: 'Gmarket', url: 'https://item.gmarket.co.kr/Item?goodscode=2' },
    { id: 'x3', selected: true, name: '출처 없음', option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, url: 'https://item.gmarket.co.kr/Item?goodscode=3' }
  ];
  const storage = createStorage(seedDraft(similar));
  const before = bytes(storage);
  const page = await openEditor(storage);
  await sleep(400);
  assert.equal(page.$('gmarketNotice').hidden, true);
  assert.doesNotMatch(page.$('rows').textContent, GMARKET_BADGE);
  assert.equal(bytes(storage), before, '출처값 자동 보정·저장 발생');
  page.close();
});

test('P2 안전 정책 경고: G마켓 행이 없으면 안내·표시가 없다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS().filter(item => item.source !== 'G마켓')));
  const page = await openEditor(storage);
  assert.equal(page.$('gmarketNotice').hidden, true);
  assert.doesNotMatch(page.$('rows').textContent, GMARKET_BADGE);
  page.close();
});

test('P2 안전 정책 경고: 편집기를 열고 경고를 표시해도 저장소는 바이트 단위로 그대로이고 쓰기·요청이 없다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const before = bytes(storage);
  const page = await openEditor(storage);
  await sleep(400); // 자동 저장 디바운스보다 길게
  assert.match(page.$('gmarketNotice').textContent, /G마켓/);
  assert.equal(bytes(storage), before);
  assert.equal(storage.writes.length, 0);
  assert.deepEqual(storage.keys('draftOp:'), []);
  page.close();
});

test('P2 안전 정책 경고: G마켓 행 편집은 기존과 같이 저장되고 표시는 유지되며, G마켓 행을 모두 지우면 안내가 사라진다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const page = await openEditor(storage);
  const input = rowOf(page, 'g1').querySelector('[data-field="totalPrice"]');
  page.type(input, 16000);
  page.commit(input);
  await waitFor(() => storage.data.draft.items.find(item => item.id === 'g1')?.totalPrice === 16000);
  const saved = storage.data.draft.items.find(item => item.id === 'g1');
  assert.equal(saved.totalPrice, 16000);
  assert.equal(saved.source, 'G마켓');
  assert.match(rowOf(page, 'g1').querySelector('.badges').textContent, GMARKET_BADGE);
  page.close();

  const storage2 = createStorage(seedDraft(SAVED_ITEMS().filter(item => item.id !== 'gs')));
  const page2 = await openEditor(storage2);
  page2.click(rowOf(page2, 'g1').querySelector('.delete'));
  await waitFor(() => !storage2.data.draft.items.some(item => item.source === 'G마켓'));
  await sleep(50);
  assert.equal(page2.$('gmarketNotice').hidden, true);
  page2.close();
});

// ---- 기존 테스트 드라이버 경로 유지 ----------------------------------------------------------------------------
test('P2 안전 정책: 테스트 전용 파이프라인 드라이버는 정책 검사를 건너뛰는 기존 경로 그대로 G마켓 추출 결과를 조정자로 보낸다(제품 경로에는 없음)', async () => {
  const storage = createStorage();
  const ex = { ok: true, ...extract(fs.readFileSync(path.join(ROOT, 'tests/fixtures/gmarket-G02-mixed-sellers.html'), 'utf8')) };
  const text = await importViaPipeline(storage, ex);
  await settle(storage);
  assert.match(text, /품목을 저장했습니다/, `드라이버 결과: ${text}`);
  assert.ok(storage.data.draft.items.some(item => item.source === 'G마켓'));
  for (const file of ['popup/popup.js', 'background.js', 'shared/store.js', 'shared/utils.js', 'shared/coordinator.js', 'editor/editor.js', 'content/content.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /importViaPipeline|startPipeline/, `${file} 에 테스트 드라이버 노출`);
  }
});

// ---- v1.1.2 실제 저장 데이터 호환 --------------------------------------------------------------------------------
const V112 = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/v112-storage-snapshot.json'), 'utf8')).storage;

test('P2 안전 정책 호환: v1.1.2 가 만든 저장 데이터를 편집기로 열면 모든 행을 그대로 보여 주고, G마켓 행에만 표시하며, 저장소를 바꾸지 않는다', async () => {
  const storage = createStorage(V112());
  const before = bytes(storage);
  const saved = V112().draft.items;
  const page = await openEditor(storage);
  await sleep(400);
  assert.deepEqual(page.draft().items.map(item => [item.id, item.name, item.quantity, item.totalPrice, item.source]), saved.map(item => [item.id, item.name, item.quantity, item.totalPrice, item.source]), '행 내용이 바뀌거나 빠짐');
  const gm = saved.filter(item => item.source === 'G마켓');
  assert.ok(gm.length >= 1, '전제: v1.1.2 데이터에 G마켓 행');
  for (const item of saved) {
    const has = GMARKET_BADGE.test(rowOf(page, item.id).querySelector('.badges').textContent);
    assert.equal(has, item.source === 'G마켓', `${item.name}(${item.source}) 표시 ${has}`);
  }
  assert.match(page.$('gmarketNotice').textContent, new RegExp(`표시가 있는 G마켓 행이 ${gm.length}개`));
  assert.equal(bytes(storage), before, 'v1.1.2 저장 데이터가 편집기 열기만으로 바뀜');
  assert.equal(storage.writes.length, 0);
  page.close();
});

test('P2 안전 정책 호환(G마켓 재개, 구 차단): v1.1.2 저장 데이터에서 G마켓 탭 가져오기는 차단 안내 없이 진행하고, 기존 G마켓·직접 추가 등 저장 행은 삭제·값 변경 없이 그대로다', async () => {
  const storage = createStorage(V112());
  const kept = JSON.stringify(V112().draft.items);
  const popup = await openPopup(storage, extraction('G마켓', [product('gn', '새 G마켓 상품', 'G마켓')]));
  assert.equal(popup.$('itemCount').textContent, `${V112().draft.items.length}개`, '저장 품목 수 요약');
  const calls = spy(popup);
  assert.doesNotMatch(await popup.importCart(), BLOCK_TEXT);
  await settle(storage);
  assert.equal(calls.tabsSendMessage, 1, '장바구니 읽기');
  const ids = new Set(V112().draft.items.map(item => item.id));
  assert.equal(JSON.stringify(storage.data.draft.items.filter(item => ids.has(item.id)).map(({ provenance, ...item }) => item)), kept, '기존 v1.1.2 행이 삭제되거나 값이 바뀜');
  popup.close();
});

test('P2 안전 정책 호환: v1.1.2 저장 데이터에서 11번가 가져오기를 해도 기존 G마켓·직접 추가 행은 그대로 남는다(삭제·값 변경 없음)', async () => {
  const storage = createStorage(V112());
  const others = () => JSON.stringify(storage.data.draft.items.filter(item => item.source !== '11번가'));
  const kept = others();
  const ex = { ok: true, ...extract(fs.readFileSync(path.join(ROOT, 'tests/fixtures/elevenst-E03-multi-seller.html'), 'utf8'), ELEVENST) };
  const popup = await openPopup(storage, ex, ELEVENST_URL);
  const text = await popup.importCart();
  popup.close();
  await settle(storage);
  assert.doesNotMatch(text, BLOCK_TEXT);
  assert.equal(others(), kept, 'G마켓·직접 추가 행이 바뀌거나 삭제됨');
});
