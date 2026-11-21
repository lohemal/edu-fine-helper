// v1.1.2 C안 — G마켓 장바구니 가져오기 임시 차단 + 기존 G마켓 저장 행 경고(읽기 전용).
//  - 팝업: G마켓 탭이면 추출기 요청·주입 전에 고정 안내와 함께 중단한다(빈 성공 금지, 저장소 무변경).
//  - 편집기: 출처(source)가 'G마켓' 인 기존 행에만 재확인 경고를 표시한다. 저장·편집·Excel 동작은 바꾸지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openEditor, openPopup, extraction, product, seedDraft, sleep } = require('./helpers/editor-page');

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

// 팝업의 확장 API 호출을 기록한다(추출기 요청·주입, background 제출).
function spy(popup) {
  const calls = { tabsSendMessage: 0, executeScript: 0, runtimeSendMessage: 0 };
  const chrome = popup.window.chrome;
  const sendMessage = chrome.tabs.sendMessage;
  chrome.tabs.sendMessage = async (...args) => { calls.tabsSendMessage++; return sendMessage(...args); };
  const executeScript = chrome.scripting.executeScript;
  chrome.scripting.executeScript = async (...args) => { calls.executeScript++; return executeScript(...args); };
  const runtimeSend = chrome.runtime.sendMessage;
  chrome.runtime.sendMessage = async (...args) => { calls.runtimeSendMessage++; return runtimeSend(...args); };
  return calls;
}

// ---- 팝업: G마켓 차단 ----------------------------------------------------------------
for (const url of GMARKET_URLS) {
  test(`C안: G마켓 탭(${url})에서 가져오기를 누르면 추출기 요청·주입 없이 안내만 표시하고 저장소는 바이트 단위로 그대로다`, async () => {
    const storage = createStorage(seedDraft(SAVED_ITEMS()));
    const before = bytes(storage);
    const popup = await openPopup(storage, extraction('G마켓', [product('gn', '새 G마켓 상품', 'G마켓')]), { url });
    const calls = spy(popup);
    const text = await popup.importCart();
    await sleep(100);
    assert.equal(calls.tabsSendMessage, 0, '장바구니 추출 요청(requestCart)이 호출됨');
    assert.equal(calls.executeScript, 0, '추출기 주입(executeScript)이 호출됨');
    assert.equal(calls.runtimeSendMessage, 0, 'background 제출(DraftStore.submit)이 호출됨');
    assert.match(text, /G마켓/);
    assert.match(text, /일시 중단/);
    assert.match(text, /기존에 저장된 품목/);
    assert.match(text, /11번가/);
    assert.doesNotMatch(text, SUCCESS);
    assert.equal(popup.$('message').className, 'error', '안내는 성공 문구가 아닌 경고 형식');
    assert.equal(bytes(storage), before, 'chrome.storage 내용이 바뀜');
    assert.equal(storage.writes.length, 0, '저장소 쓰기 발생');
    assert.deepEqual(storage.keys('draftOp:'), [], 'import 요청 키 생성');
    assert.equal(storage.workerStarts, 0, 'background 가 기동됨(가져오기 경로 진입)');
    popup.close();
  });
}

test('C안: G마켓 페이지를 열면 가져오기 전에 일시 중단 안내를 먼저 보여 준다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const popup = await openPopup(storage, extraction('G마켓', []));
  assert.match(popup.$('siteStatus').textContent, /G마켓/);
  assert.match(popup.$('siteStatus').textContent, /일시 중단/);
  popup.close();
});

test('C안: G마켓 추출 결과가 빈 목록이어도 빈 성공을 만들지 않고 기존 G마켓 품목을 지우지 않는다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const before = bytes(storage);
  const popup = await openPopup(storage, extraction('G마켓', []));
  const calls = spy(popup);
  const text = await popup.importCart();
  await sleep(100);
  assert.equal(calls.tabsSendMessage + calls.executeScript + calls.runtimeSendMessage, 0);
  assert.doesNotMatch(text, SUCCESS);
  assert.doesNotMatch(text, /0개 품목/);
  assert.doesNotMatch(text, /상품을 찾지 못했습니다/, '추출을 시도한 결과가 아니라 차단 안내여야 함');
  assert.equal(bytes(storage), before);
  assert.deepEqual(storage.data.draft.items.filter(item => item.source === 'G마켓').map(item => item.id), ['g1', 'gs']);
  popup.close();
});

test('C안: 같은 G마켓 팝업에서 여러 번 눌러도 매번 차단되고 요청이 쌓이지 않는다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const before = bytes(storage);
  const popup = await openPopup(storage, extraction('G마켓', [product('gn', '새 G마켓 상품', 'G마켓')]));
  const calls = spy(popup);
  for (let i = 0; i < 3; i++) assert.match(await popup.importCart(), /일시 중단/);
  await sleep(100);
  assert.equal(calls.tabsSendMessage + calls.executeScript + calls.runtimeSendMessage, 0);
  assert.equal(bytes(storage), before);
  popup.close();
});

// ---- 팝업: 11번가 대조 --------------------------------------------------------------
test('C안 대조: 11번가 탭 가져오기는 기존과 같이 추출·저장하고 기존 G마켓 품목은 유지한다', async () => {
  const storage = createStorage(seedDraft(SAVED_ITEMS()));
  const popup = await openPopup(storage, extraction('11번가', [product('en', '새 11번가 상품', '11번가', { sellerKey: 's1' })]), ELEVENST_URL);
  const calls = spy(popup);
  assert.doesNotMatch(popup.$('siteStatus').textContent, /중단/);
  const text = await popup.importCart();
  assert.match(text, /1개 품목을 저장했습니다/);
  assert.equal(calls.tabsSendMessage, 1);
  const names = storage.data.draft.items.map(item => item.name);
  assert.ok(names.includes('새 11번가 상품'), '11번가 품목 저장');
  assert.ok(!names.includes('풀'), '기존 11번가 품목은 교체(기존 동작)');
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
