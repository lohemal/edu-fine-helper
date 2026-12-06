// v1.1.2 C안 — G마켓 장바구니 가져오기 임시 차단 + 기존 G마켓 저장 행 경고(읽기 전용).
//  - 팝업: G마켓 탭이면 추출기 요청·주입 전에 고정 안내와 함께 중단한다(빈 성공 금지, 저장소 무변경).
//  - 편집기: 출처(source)가 'G마켓' 인 기존 행에만 재확인 경고를 표시한다. 저장·편집·Excel 동작은 바꾸지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openEditor, openPopup, extraction, product, seedDraft, sleep, waitFor } = require('./helpers/editor-page');

const ELEVENST_URL = { url: 'https://cart.11st.co.kr/cart/cart.tmall' };
const GMARKET_URLS = ['https://cart.gmarket.co.kr/ko/cart', 'https://cart.gmarket.com/ko/cart', 'https://gmarket.co.kr/'];
const SUCCESS = /저장했습니다|저장하는 중|가져온 품목/;

// 편집기가 다시 정규화해도 바뀌지 않는 형태(normalizeItem 결과)의 기존 저장 품목
const SAVED_ITEMS = () => [
  { id: 'g1', selected: true, name: '할인 보드마카', option: 'EA', quantity: 2, totalPrice: 18000, unitPrice: 9000, source: 'G마켓', url: 'https://item.gmarket.co.kr/Item?goodscode=1', sellerKey: 'gm-group-1' },
  { id: 'gs', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: 'https://cart.gmarket.co.kr/ko/cart', sellerKey: 'gm-group-1', shipping: { status: 'paid', sellerKey: 'gm-group-1', evidence: '배송비 3,000원' } },
  { id: 'e1', selected: true, name: '풀', option: 'EA', quantity: 2, totalPrice: 6000, unitPrice: 3000, source: '11번가', url: 'https://www.11st.co.kr/products/1', sellerKey: 's77' },
  { id: 'm1', selected: true, name: '직접 입력 품목', option: 'EA', quantity: 1, totalPrice: 5000, unitPrice: 5000, source: '직접 추가', url: '' },
  // 출처 불명: 출처 표기가 G마켓이 아니면 주소가 G마켓이어도 경고 대상이 아니다(출처를 신뢰성 있게 확인할 수 없음).
  { id: 'u1', selected: true, name: '출처 불명 품목', option: 'EA', quantity: 1, totalPrice: 4000, unitPrice: 4000, source: '알 수 없음', url: 'https://item.gmarket.co.kr/Item?goodscode=9' }
];
const bytes = storage => JSON.stringify(storage.data);
// v1.2.0 통합(C 조정, 2026-12-05): 후보의 P2-2d3 결정 ① B(§13-6, 사용자 승인)에서는 식별 근거(origin)가 없는 이전 버전 11번가 품목이
//  있으면 새 형식 11번가 가져오기의 새 품목이 확인(S1)으로 보류된다. 이 파일의 "11번가 가져오기는 정상 저장" 대조 시험 3건만
//  기존 11번가 품목(e1 '풀')에 실제 추출기 형식 origin 을 붙인 시드를 쓴다 — 시드 분리 선례 D3-Q1 (a)(사용자 승인 2026-12-04, helpers P1_ITEMS_D3)와 같은 방식.
//  나머지 시험(G마켓 차단·경고·초기화 경계)은 이전 버전 형식 SAVED_ITEMS 그대로다.
const SAVED_ITEMS_D3 = () => SAVED_ITEMS().map(item => (item.id === 'e1' ? extraction('11번가', [item]).items[0] : item));

// 팝업의 확장 API 호출을 기록한다(추출기 요청·주입, background 제출, 저장소 읽기).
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

// ---- 팝업: G마켓 가져오기 재개(2026-12-06 사용자 승인 규칙 — 실제 장바구니 판독) ----------------------------------
//  v1.1.2 C안의 차단 단언(추출 요청·저장소 접근 0, 일시 중단 안내)은 G마켓 재개로 바뀌었다. 차단 자체에 대한 단언만 재개 기대값으로 바꾸고,
//  안전 성질(빈 추출은 빈 성공 없음·기존 G마켓 상품 행 보존·반복 클릭에 요청이 쌓이지 않음)은 그대로 확인한다.
const settleOps = storage => waitFor(() => storage.keys('draftOp:').length === 0, 8000);
for (const url of GMARKET_URLS) {
  test(`G마켓 재개(구 C안 차단): G마켓 탭(${url})에서 가져오기를 누르면 일시 중단 안내 없이 장바구니를 읽어 요청을 제출하고, 기존 G마켓 상품 행은 조용히 바꾸지 않는다`, async () => {
    const storage = createStorage(seedDraft(SAVED_ITEMS()));
    const g1Before = JSON.stringify(storage.data.draft.items.find(item => item.id === 'g1'));
    const popup = await openPopup(storage, extraction('G마켓', [product('gn', '새 G마켓 상품', 'G마켓')]), { url });
    const calls = spy(popup);
    const text = await popup.importCart();
    await settleOps(storage);
    assert.equal(calls.tabsSendMessage, 1, '장바구니 추출 요청(requestCart)');
    assert.equal(calls.executeScript, 0, '추출기 주입(연결된 content script 응답이면 주입 없음)');
    assert.ok(calls.runtimeSendMessage >= 1, 'background 제출(DraftStore.submit)');
    assert.doesNotMatch(text, /일시 중단/);
    assert.equal(JSON.stringify(storage.data.draft.items.find(item => item.id === 'g1')), g1Before, '기존 G마켓 상품 행이 조용히 바뀌거나 삭제됨');
    popup.close();
  });
}

test('G마켓 재개(구 C안 차단): G마켓 페이지를 열면 일시 중단 안내 없이 G마켓 페이지 확인을 보여 준다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const popup = await openPopup(storage, extraction('G마켓', []));
  assert.match(popup.$('siteStatus').textContent, /G마켓 페이지가 확인되었습니다/);
  assert.doesNotMatch(popup.$('siteStatus').textContent, /일시 중단/);
  popup.close();
});

test('G마켓 재개(구 C안 차단): G마켓 추출 결과가 빈 목록이어도 빈 성공을 만들지 않고(요청 제출 없음) 기존 G마켓 품목을 지우지 않는다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const before = bytes(storage);
  const popup = await openPopup(storage, extraction('G마켓', []));
  const calls = spy(popup);
  const text = await popup.importCart();
  await sleep(100);
  assert.equal(calls.tabsSendMessage, 1, '장바구니 추출 요청');
  assert.equal(calls.executeScript + calls.runtimeSendMessage, 0, '빈 추출인데 요청 제출');
  assert.doesNotMatch(text, SUCCESS);
  assert.doesNotMatch(text, /0개 품목/);
  assert.match(text, /상품을 찾지 못했습니다/, '빈 추출은 상품 없음 안내');
  assert.equal(bytes(storage), before);
  assert.deepEqual(storage.data.draft.items.filter(item => item.source === 'G마켓').map(item => item.id), ['g1', 'gs']);
  popup.close();
});

test('G마켓 재개(구 C안 차단): 같은 G마켓 팝업에서 여러 번 눌러도 일시 중단 안내 없이 매번 장바구니를 읽고, 요청이 쌓이거나 새 품목이 중복 저장되지 않는다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const popup = await openPopup(storage, extraction('G마켓', [product('gn', '새 G마켓 상품', 'G마켓')]));
  const calls = spy(popup);
  for (let i = 0; i < 3; i++) { assert.doesNotMatch(await popup.importCart(), /일시 중단/); await settleOps(storage); }
  assert.equal(calls.tabsSendMessage, 3);
  assert.deepEqual(storage.keys('draftOp:'), [], '요청 키가 쌓임');
  assert.ok(storage.data.draft.items.filter(item => item.name === '새 G마켓 상품').length <= 1, '새 품목 중복 저장');
  popup.close();
});

// ---- 팝업: 11번가 대조 --------------------------------------------------------------
test('C안 대조: 11번가 탭 가져오기는 기존과 같이 추출·저장하고 기존 G마켓 품목은 유지한다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS_D3())); // v1.2.0 통합 C 조정: 위 SAVED_ITEMS_D3 설명
  const pulBefore = JSON.stringify(storage.data.draft.items.find(item => item.id === 'e1'));
  const popup = await openPopup(storage, extraction('11번가', [product('en', '새 11번가 상품', '11번가', { sellerKey: 's1' })]), ELEVENST_URL);
  const calls = spy(popup);
  assert.doesNotMatch(popup.$('siteStatus').textContent, /중단/);
  const text = await popup.importCart();
  assert.match(text, /1개 품목을 저장했습니다/);
  assert.equal(calls.tabsSendMessage, 1);
  const names = storage.data.draft.items.map(item => item.name);
  assert.ok(names.includes('새 11번가 상품'), '11번가 품목 저장');
  // v1.2.0 통합 C 조정: v1.1.2 의 "기존 11번가 품목은 교체(기존 동작)" 단언은 후보의 승인된 d3 규칙(§14-7-26: 가져오기는 기존 품목을
  //  조용히 교체·삭제하지 않는다)과 모순 — 장바구니에 없는 기존 11번가 품목은 지우지 않고 그대로 보관되는 것을 단언한다.
  assert.equal(JSON.stringify(storage.data.draft.items.find(item => item.id === 'e1')), pulBefore, '기존 11번가 품목이 조용히 교체·삭제·변경됨');
  assert.ok(names.includes('할인 보드마카') && names.includes('직접 입력 품목'), 'G마켓·직접 추가 품목 유지');
  popup.close();
});

// ---- 편집기: 기존 G마켓 행 경고 ------------------------------------------------------
const rowOf = (page, id) => page.rows()[page.draft().items.findIndex(item => item.id === id)];
const GMARKET_BADGE = /G마켓 값 재확인/;

test('C안 경고: 출처가 G마켓인 기존 행에만 재확인 표시가 붙고 안내에 원본 대조 방법이 있다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const page = await openEditor(storage);
  for (const id of ['g1', 'gs']) assert.match(rowOf(page, id).querySelector('.badges').textContent, GMARKET_BADGE, `${id} 경고 누락`);
  for (const id of ['e1', 'm1', 'u1']) assert.doesNotMatch(rowOf(page, id).textContent, GMARKET_BADGE, `${id} 에 경고가 붙음`);
  const notice = page.$('gmarketNotice');
  assert.ok(notice, '기존 G마켓 행 안내 영역 없음');
  assert.equal(notice.hidden, false);
  const text = notice.textContent;
  assert.match(text, /2개/, 'G마켓 행 수');
  for (const word of [/금액/, /옵션/, /품목 수/, /장바구니/, /주문 내역/]) assert.match(text, word);
  // 보완(2026-11-22 승인): 옵션 EA 저장 가능성, 편집기에서 옵션 복원·수정 불가, 기존 Excel 파일 출처 부재와 원본 대조
  // v1.2.0 통합 C 조정: 후보는 P2-1(54289fa)에서 규격 칸을 편집 가능하게 했다 — "수정할 수 없습니다"는 더 이상 사실이 아니므로
  //  원래 쇼핑몰 옵션의 "복원할 수 없습니다"만 단언한다(후보 문구 editor/editor.js showGmarketNotice, p2-safety-gmarket-block 경고 시험과 같은 기준).
  for (const word of [/'EA'/, /할인/, /복원할 수 없습니다/, /이미 만든 Excel 파일/, /출처 정보가 없/]) assert.match(text, word);
  assert.doesNotMatch(text, /옵션을 (고쳐|수정해) 주세요/, '옵션을 편집기에서 고칠 수 있다고 안내함');
  page.close();
});

test('C안 경고: 출처가 정확히 G마켓이 아닌 값(공백 포함·영문 표기·출처 없음)에는 경고가 없고 출처값을 고치지 않는다', async () => {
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

test('C안 경고: G마켓 행이 없으면 안내·표시가 없다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS().filter(item => item.source !== 'G마켓')));
  const page = await openEditor(storage);
  assert.equal(page.$('gmarketNotice').hidden, true);
  assert.doesNotMatch(page.$('rows').textContent, GMARKET_BADGE);
  page.close();
});

test('C안 경고: 경고 표시는 저장소를 바꾸지 않는다(편집기 열기 전후 바이트 동일, 쓰기 없음)', async () => {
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

test('C안 경고: G마켓 행 편집은 기존과 같이 저장되고 경고는 유지되며, G마켓 행을 모두 지우면 안내가 사라진다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const page = await openEditor(storage);
  const input = rowOf(page, 'g1').querySelector('[data-field="totalPrice"]');
  page.type(input, 16000);
  page.commit(input);
  await sleep(100);
  const saved = storage.data.draft.items.find(item => item.id === 'g1');
  assert.equal(saved.totalPrice, 16000);
  assert.equal(saved.unitPrice, 8000);
  assert.equal(saved.source, 'G마켓');
  assert.match(rowOf(page, 'g1').querySelector('.badges').textContent, GMARKET_BADGE);
  page.close();

  const storage2 = createStorage(seedDraft(SAVED_ITEMS().filter(item => item.id !== 'gs')));
  const page2 = await openEditor(storage2);
  page2.click(rowOf(page2, 'g1').querySelector('.delete'));
  await sleep(100);
  assert.ok(!storage2.data.draft.items.some(item => item.source === 'G마켓'));
  assert.equal(page2.$('gmarketNotice').hidden, true);
  page2.close();
});

test('C안 경고: Excel 내보내기 결과·흐름은 경고와 무관하게 그대로다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  await sleep(100);
  assert.deepEqual(page.calls.alert, []);
  assert.deepEqual(page.calls.confirm, []);
  assert.equal(page.calls.files.length, 1, '확인 창 없이 바로 내보내야 함(기존 흐름)');
  const file = page.calls.files[0];
  assert.equal(file.sheet, '품목내역');
  assert.deepEqual(file.rows, [
    ['내용', '규격', '단위', '수량', '예상단가'],
    ['할인 보드마카', 'EA', '', 2, 9000],
    ['배송비', '', '', 1, 3000],
    ['풀', 'EA', '', 2, 3000],
    ['직접 입력 품목', 'EA', '', 1, 5000],
    ['출처 불명 품목', 'EA', '', 1, 4000]
  ]);
  page.close();
});

// ---- 팝업: 초기화 전·초기화 실패 경계 (보완, 2026-11-22 승인) -------------------------------
// 공통 헬퍼(openPopup)는 탭 조회가 즉시 끝나므로, 탭 조회 완료 시점을 테스트가 정하는 팝업을 여기서만 따로 연다.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { ROOT } = require('./helpers/dom');

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
// storageGate: 지정하면 팝업 초기화 중 저장소 읽기가 그 약속(deferred)이 끝날 때까지 멈추거나 거부된다.
async function openPopupPending(storage, extractionValue, { storageGate = null } = {}) {
  const html = fs.readFileSync(path.join(ROOT, 'popup/popup.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { url: 'https://extension.test/popup/popup.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const query = deferred();
  const calls = { tabsQuery: 0, tabsSendMessage: 0, executeScript: 0, runtimeSendMessage: 0, readRaw: 0, storageGet: 0 };
  window.chrome = {
    storage: {
      local: {
        get: async key => { calls.storageGet++; if (storageGate) await storageGate.promise; return storage.get(key); },
        set: value => storage.set(value),
        remove: key => storage.remove(key)
      },
      onChanged: { addListener: fn => storage.listeners.add(fn), removeListener: fn => storage.listeners.delete(fn) }
    },
    runtime: { sendMessage: async message => { calls.runtimeSendMessage++; return storage.ensureWorker().deliver(message); } },
    tabs: {
      query: () => { calls.tabsQuery++; return query.promise; },
      sendMessage: async () => { calls.tabsSendMessage++; return JSON.parse(JSON.stringify(extractionValue)); }
    },
    scripting: { executeScript: async () => { calls.executeScript++; } }
  };
  for (const file of ['shared/store.js', 'shared/utils.js', 'popup/popup.js']) window.eval(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const readRaw = window.DraftStore.readRaw;
  window.DraftStore.readRaw = async (...args) => { calls.readRaw++; return readRaw(...args); };
  await sleep(20);
  const $ = id => window.document.getElementById(id);
  return {
    window, $, calls, query,
    // 버튼이 비활성이어도 이벤트가 직접 호출되는 경우를 흉내 낸다(코드 수준 방어 확인).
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
    close() { window.close(); }
  };
}
const importCalls = calls => calls.tabsSendMessage + calls.executeScript + calls.runtimeSendMessage + calls.readRaw;

test('보완: 팝업을 열 때 가져오기 버튼은 탭 확인이 끝나기 전까지 비활성이다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const popup = await openPopupPending(storage, extraction('11번가', []));
  assert.equal(popup.calls.tabsQuery, 1);
  assert.equal(popup.$('extractBtn').disabled, true, '초기화 전 버튼 활성');
  popup.query.resolve([{ id: 1, url: ELEVENST_URL.url }]);
  await sleep(30);
  assert.equal(popup.$('extractBtn').disabled, false, '11번가 확인 후 활성화');
  popup.close();
});

for (const [label, url] of [['G마켓', GMARKET_URLS[0]], ['11번가', ELEVENST_URL.url]]) {
  test(`보완: 탭 확인 전(${label})에 가져오기가 직접 호출돼도 저장소 읽기·추출·저장 요청 없이 거부한다`, async () => {
    const storage = createStorage(seedDraft(SAVED_ITEMS()));
    const before = bytes(storage);
    const popup = await openPopupPending(storage, extraction(label, [product('n1', `${label} 새 상품`, label, { sellerKey: 's1' })]));
    const text = await popup.forceClick();
    assert.equal(importCalls(popup.calls), 0, `초기화 전 가져오기 경로 진입: ${JSON.stringify(popup.calls)}`);
    assert.equal(popup.calls.storageGet, 0, '초기화 전 저장소 읽기');
    assert.doesNotMatch(text, SUCCESS);
    assert.doesNotMatch(text, /읽는 중/);
    assert.equal(popup.$('message').className, 'error');
    // 그 뒤 탭 확인이 끝나도 앞선 클릭이 늦게 실행되지 않는다.
    popup.query.resolve([{ id: 1, url }]);
    await sleep(60);
    assert.equal(popup.calls.tabsSendMessage + popup.calls.executeScript + popup.calls.runtimeSendMessage + popup.calls.readRaw, 0);
    assert.equal(bytes(storage), before);
    assert.equal(storage.writes.length, 0);
    popup.close();
  });
}

test('보완: 탭 확인이 끝난 뒤 G마켓(재개 — 구 차단 안내)·11번가 모두 가져오기 경로로 진행 (초기화 방어가 기존 동작을 바꾸지 않음)', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS_D3())); // v1.2.0 통합 C 조정: SAVED_ITEMS_D3 설명 참고
  const gm = await openPopupPending(storage, extraction('G마켓', [product('gn', '새 G마켓 상품', 'G마켓')]));
  gm.query.resolve([{ id: 1, url: GMARKET_URLS[0] }]);
  await sleep(30);
  assert.equal(gm.$('extractBtn').disabled, false, 'G마켓 버튼 활성');
  gm.$('extractBtn').dispatchEvent(new gm.window.MouseEvent('click', { bubbles: true }));
  assert.doesNotMatch(await gm.settle(), /일시 중단/);
  assert.equal(gm.calls.tabsSendMessage, 1, 'G마켓 장바구니 읽기');
  await waitFor(() => storage.keys('draftOp:').length === 0, 8000);
  gm.close();

  const st = await openPopupPending(storage, extraction('11번가', [product('en', '새 11번가 상품', '11번가', { sellerKey: 's1' })]));
  st.query.resolve([{ id: 2, url: ELEVENST_URL.url }]);
  await sleep(30);
  st.$('extractBtn').dispatchEvent(new st.window.MouseEvent('click', { bubbles: true }));
  assert.match(await st.settle(), /1개 품목을 저장했습니다/);
  assert.equal(st.calls.tabsSendMessage, 1);
  st.close();
});

for (const [label, outcome] of [
  ['탭 조회 실패', query => query.reject(new Error('No tab with id'))],
  ['탭 없음', query => query.resolve([])],
  ['탭 id 없음', query => query.resolve([{ url: ELEVENST_URL.url }])],
  ['지원하지 않는 페이지', query => query.resolve([{ id: 3, url: 'https://example.com/cart' }])]
]) {
  test(`보완: ${label}이면 버튼을 비활성으로 두고, 직접 호출돼도 저장소 읽기·추출·저장 요청 없이 거부한다`, async () => {
    const storage = createStorage(seedDraft(SAVED_ITEMS()));
    const before = bytes(storage);
    const popup = await openPopupPending(storage, extraction('11번가', [product('en', '새 11번가 상품', '11번가')]));
    outcome(popup.query);
    await sleep(40);
    assert.equal(popup.$('extractBtn').disabled, true, `${label}: 버튼 활성`);
    assert.ok(popup.$('siteStatus').textContent.trim(), '상태 안내 없음');
    const text = await popup.forceClick();
    assert.equal(importCalls(popup.calls), 0, `가져오기 경로 진입: ${JSON.stringify(popup.calls)}`);
    assert.doesNotMatch(text, SUCCESS);
    assert.doesNotMatch(text, /읽는 중/);
    assert.equal(bytes(storage), before);
    assert.equal(storage.writes.length, 0);
    popup.close();
  });
}

// ---- 팝업: 저장소 초기화(요약 불러오기) 지연·실패 경계 (Codex 재검증 Medium, 2026-11-22 승인 범위 1번) ----
for (const [label, url] of [['11번가', ELEVENST_URL.url], ['G마켓', GMARKET_URLS[0]]]) {
  test(`보완: 탭 확인 뒤 저장소 초기화가 끝나기 전(${label})에는 버튼이 비활성이고 직접 호출돼도 readRaw·추출·저장 요청이 없다`, async () => {
    const storage = createStorage(seedDraft(SAVED_ITEMS()));
    const before = bytes(storage);
    const gate = deferred();
    const popup = await openPopupPending(storage, extraction(label, [product('n1', `${label} 새 상품`, label, { sellerKey: 's1' })]), { storageGate: gate });
    popup.query.resolve([{ id: 1, url }]);
    await sleep(40);
    assert.equal(popup.$('extractBtn').disabled, true, '저장소 초기화 전에 버튼 활성');
    const text = await popup.forceClick();
    assert.equal(importCalls(popup.calls), 0, `초기화 완료 전 가져오기 경로 진입: ${JSON.stringify(popup.calls)}`);
    assert.doesNotMatch(text, SUCCESS);
    assert.doesNotMatch(text, /읽는 중/);
    gate.resolve();
    await sleep(60);
    assert.equal(importCalls(popup.calls), 0, '앞선 클릭이 초기화 뒤 늦게 실행됨');
    assert.equal(popup.$('extractBtn').disabled, false, '초기화 완료 후에도 비활성');
    assert.equal(bytes(storage), before);
    assert.equal(storage.writes.length, 0);
    popup.close();
  });
}

test('보완: 저장소 초기화가 끝난 뒤에는 11번가 가져오기가 정상 동작하고 G마켓도(재개 — 구 차단 안내) 장바구니를 읽는다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS_D3())); // v1.2.0 통합 C 조정: SAVED_ITEMS_D3 설명 참고
  const gate = deferred();
  const st = await openPopupPending(storage, extraction('11번가', [product('en', '새 11번가 상품', '11번가', { sellerKey: 's1' })]), { storageGate: gate });
  st.query.resolve([{ id: 2, url: ELEVENST_URL.url }]);
  await sleep(20);
  gate.resolve();
  await sleep(40);
  st.$('extractBtn').dispatchEvent(new st.window.MouseEvent('click', { bubbles: true }));
  assert.match(await st.settle(), /1개 품목을 저장했습니다/);
  st.close();

  const gate2 = deferred();
  const gm = await openPopupPending(storage, extraction('G마켓', []), { storageGate: gate2 });
  gm.query.resolve([{ id: 1, url: GMARKET_URLS[0] }]);
  await sleep(20);
  gate2.resolve();
  await sleep(40);
  gm.$('extractBtn').dispatchEvent(new gm.window.MouseEvent('click', { bubbles: true }));
  const text = await gm.settle();
  assert.doesNotMatch(text, /일시 중단/);
  assert.match(text, /상품을 찾지 못했습니다/, '빈 추출은 상품 없음 안내(빈 성공 없음)');
  assert.equal(gm.calls.tabsSendMessage, 1, 'G마켓 장바구니 읽기');
  assert.equal(gm.calls.runtimeSendMessage, 0, '빈 추출인데 요청 제출');
  gm.close();
});

for (const [label, url] of [['11번가', ELEVENST_URL.url], ['G마켓', GMARKET_URLS[0]]]) {
  test(`보완: 저장소 초기화가 실패하면(${label}) 버튼을 비활성으로 두고 안내하며, 직접 호출돼도 readRaw·추출·저장 요청이 없다`, async () => {
    const storage = createStorage(seedDraft(SAVED_ITEMS()));
    const before = bytes(storage);
    const gate = deferred();
    const popup = await openPopupPending(storage, extraction(label, [product('n1', `${label} 새 상품`, label)]), { storageGate: gate });
    gate.reject(new Error('injected init storage failure'));
    gate.promise.catch(() => {});
    popup.query.resolve([{ id: 1, url }]);
    await sleep(60);
    assert.equal(popup.$('extractBtn').disabled, true, '초기화 실패 후 버튼 활성');
    assert.match(popup.$('siteStatus').textContent, /불러오지 못했습니다/);
    const text = await popup.forceClick();
    assert.equal(importCalls(popup.calls), 0, `초기화 실패 후 가져오기 경로 진입: ${JSON.stringify(popup.calls)}`);
    assert.doesNotMatch(text, SUCCESS);
    assert.doesNotMatch(text, /읽는 중/);
    assert.equal(bytes(storage), before);
    assert.equal(storage.writes.length, 0);
    popup.close();
  });
}
