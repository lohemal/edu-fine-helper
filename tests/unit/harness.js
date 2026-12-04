// v1.1.2 핫픽스 검증용 개발 전용 하네스 (배포 ZIP 에 포함하지 않음).
// 배포본(d0c2af3) 구조 그대로 popup/editor 페이지를 jsdom 에서 구동한다.
//  - tree('base') : 실제 배포본 커밋 d0c2af3 의 파일(git show)
//  - tree('work') : 현재 작업 트리(핫픽스)
// 같은 합성 입력을 두 트리에 넣어 결과(저장 바이트·메시지·Excel)를 비교하는 차등 검증에 쓴다.
// 시각(Date)과 crypto.randomUUID 는 고정해 결과가 결정적이도록 한다.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');
const BASE_REF = 'd0c2af3';
const FIXED_NOW = Date.parse('2026-11-22T03:00:00.000Z');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

const cache = new Map();
function tree(name) {
  return file => {
    const key = `${name}:${file}`;
    if (!cache.has(key)) {
      cache.set(key, name === 'base'
        ? execFileSync('git', ['-C', ROOT, '-c', 'core.autocrlf=false', 'show', `${BASE_REF}:${file}`], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
        : fs.readFileSync(path.join(ROOT, file), 'utf8'));
    }
    return cache.get(key);
  };
}

// ---- chrome.storage.local 모의 (호출 수·쓰기 기록) ------------------------------------
function createStorage(initial = {}) {
  const storage = {
    data: clone(initial),
    calls: { get: 0, set: 0, remove: 0 },
    writes: [],
    getGate: null,   // { promise } 이면 get 이 그 약속을 기다린다(거부되면 get 도 거부)
    async get(key) {
      storage.calls.get++;
      if (storage.getGate) await storage.getGate.promise;
      if (key === null || key === undefined) return clone(storage.data);
      const keys = Array.isArray(key) ? key : [key];
      return Object.fromEntries(keys.filter(k => k in storage.data).map(k => [k, clone(storage.data[k])]));
    },
    async set(value) {
      storage.calls.set++;
      for (const [k, v] of Object.entries(value)) storage.data[k] = clone(v);
      storage.writes.push(clone(value));
    },
    async remove(keys) {
      storage.calls.remove++;
      for (const k of Array.isArray(keys) ? keys : [keys]) delete storage.data[k];
    },
    bytes: () => JSON.stringify(storage.data),
    resetCalls() { storage.calls = { get: 0, set: 0, remove: 0 }; }
  };
  return storage;
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  promise.catch(() => {});
  return { promise, resolve, reject };
}

// 페이지 공통: 고정 시각·UUID, 스크립트 태그 제거 후 지정 파일을 순서대로 평가
function makePage(read, htmlFile, url) {
  const html = read(htmlFile).replace(/<script[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  window.eval(`(() => {
    const RealDate = Date; const FIXED = ${FIXED_NOW};
    class FixedDate extends RealDate { constructor(...a) { a.length ? super(...a) : super(FIXED); } static now() { return FIXED; } }
    window.Date = FixedDate;
    let n = 0; window.crypto.randomUUID = () => '00000000-0000-4000-8000-' + String(++n).padStart(12, '0');
  })()`);
  return window;
}

// ---- 팝업 ----------------------------------------------------------------------------
// opts.tab: 활성 탭({id,url}) 또는 함수(→ 약속). opts.extraction: content script 응답.
// opts.sendMessageError: 모든 tabs.sendMessage 가 이 오류로 실패. opts.sendMessageFailOnce: 첫 호출만 실패(추출기 주입 후 재시도 성공 경로).
async function openPopup(read, storage, { tab, extraction, sendMessageError, sendMessageFailOnce } = {}) {
  const window = makePage(read, 'popup/popup.html', 'https://extension.test/popup/popup.html');
  const calls = { tabsQuery: 0, tabsSendMessage: 0, executeScript: 0, runtimeSendMessage: 0 };
  const query = deferred();
  if (tab !== undefined && typeof tab !== 'function') query.resolve([tab]);
  window.chrome = {
    storage: { local: { get: k => storage.get(k), set: v => storage.set(v), remove: k => storage.remove(k) } },
    tabs: {
      query: () => { calls.tabsQuery++; return typeof tab === 'function' ? tab() : query.promise; },
      sendMessage: async () => {
        calls.tabsSendMessage++;
        if (sendMessageError) throw new Error(sendMessageError);
        if (sendMessageFailOnce && calls.tabsSendMessage === 1) throw new Error(sendMessageFailOnce);
        return clone(extraction);
      }
    },
    scripting: { executeScript: async () => { calls.executeScript++; } },
    runtime: { sendMessage: async () => { calls.runtimeSendMessage++; return { ok: true }; } }
  };
  for (const file of ['shared/store.js', 'shared/utils.js', 'popup/popup.js']) window.eval(read(file));
  const $ = id => window.document.getElementById(id);
  const page = {
    window, $, calls, query,
    disabledAtLoad: $('extractBtn').disabled,
    message: () => $('message').textContent,
    messageClass: () => $('message').className,
    async settle(timeout = 3000) {
      const started = Date.now();
      while (/읽는 중|연결하는 중/.test($('message').textContent) && Date.now() - started < timeout) await sleep(5);
      await sleep(20);
      return $('message').textContent;
    },
    async click() {
      $('extractBtn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      return page.settle();
    },
    // 버튼이 비활성이어도 이벤트가 직접 호출되는 경우(코드 수준 방어 확인)
    async forceClick() {
      $('extractBtn').disabled = false;
      $('extractBtn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      await sleep(40);
      return page.settle();
    },
    view: () => ({ siteStatus: $('siteStatus').textContent, btnText: $('extractBtn').textContent, disabled: $('extractBtn').disabled, itemCount: $('itemCount').textContent, total: $('total').textContent, message: $('message').textContent, messageClass: $('message').className })
  };
  await sleep(30);
  return page;
}

// ---- 편집기 ----------------------------------------------------------------------------
async function openEditor(read, storage) {
  const window = makePage(read, 'editor/editor.html', 'https://extension.test/editor/editor.html');
  const calls = { alert: [], confirm: [], files: [] };
  window.alert = message => { calls.alert.push(String(message)); };
  window.confirm = message => { calls.confirm.push(String(message)); return true; };
  window.chrome = { storage: { local: { get: k => storage.get(k), set: v => storage.set(v), remove: k => storage.remove(k) } } };
  window.eval(read('vendor/xlsx.full.min.js'));
  window.XLSX.writeFile = (workbook, name) => {
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const formats = Object.keys(sheet).filter(k => !k.startsWith('!')).sort().map(k => [k, sheet[k].z ?? null, sheet[k].t, sheet[k].v]);
    calls.files.push({ name, sheetName, cols: clone(sheet['!cols']), rows: JSON.parse(JSON.stringify(window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }))), formats });
  };
  for (const file of ['shared/store.js', 'shared/utils.js', 'editor/editor.js']) window.eval(read(file));
  await sleep(40);
  const $ = id => window.document.getElementById(id);
  const rows = () => [...window.document.querySelectorAll('#rows tr')];
  return {
    window, $, calls, rows,
    rowByName: name => rows().find(tr => tr.querySelector('[data-field="name"]').value === name),
    type(input, value) { input.value = String(value); input.dispatchEvent(new window.Event('input', { bubbles: true })); },
    click(el) { el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); },
    async flush() { await sleep(400); },
    noticeText: () => $('gmarketNotice')?.textContent ?? null,
    noticeHidden: () => $('gmarketNotice') ? $('gmarketNotice').hidden : null
  };
}

// 배포본 형식(v1.1.1) 합성 저장 데이터
const SEED = () => ({
  draft: {
    updatedAt: '2026-11-01T00:00:00.000Z',
    items: [
      { id: 'g1', selected: true, name: '합성 G마켓 상품', option: 'EA', quantity: 2, totalPrice: 18000, unitPrice: 9000, source: 'G마켓', url: 'https://item.gmarket.co.kr/Item?goodscode=1' },
      { id: 'gs', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: 'https://cart.gmarket.co.kr/ko/cart' },
      { id: 'e1', selected: true, name: '합성 11번가 상품', option: 'EA', quantity: 2, totalPrice: 6000, unitPrice: 3000, source: '11번가', url: 'https://www.11st.co.kr/products/1' },
      { id: 'm1', selected: true, name: '합성 직접 추가', option: 'EA', quantity: 1, totalPrice: 5000, unitPrice: 5000, source: '직접 추가', url: '' },
      { id: 'x1', selected: true, name: '합성 공백 출처', option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, source: 'G마켓 ', url: '' },
      { id: 'x2', selected: true, name: '합성 영문 출처', option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, source: 'Gmarket', url: 'https://item.gmarket.co.kr/Item?goodscode=2' },
      { id: 'x3', selected: true, name: '합성 출처 없음', option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, url: '' }
    ]
  }
});
const extraction = (mall, items, extra = {}) => ({ ok: true, mall, pageUrl: 'https://example.test/', extractedAt: '2026-11-22T03:00:00.000Z', detectedLinks: items.length, detectedRoots: items.length, namedItems: items.length, pricedItems: items.length, items, ...extra });
const item = (id, name, source, extra = {}) => ({ id, selected: true, name, option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, source, url: '', ...extra });
const TABS = {
  gmarket: { id: 7, url: 'https://cart.gmarket.co.kr/ko/cart' },
  gmarketCom: { id: 7, url: 'https://cart.gmarket.com/ko/cart' },
  gmarketRoot: { id: 7, url: 'https://gmarket.co.kr/' },
  elevenst: { id: 8, url: 'https://cart.11st.co.kr/cart/cart.tmall' },
  other: { id: 9, url: 'https://example.com/cart' }
};

module.exports = { ROOT, BASE_REF, tree, createStorage, deferred, openPopup, openEditor, SEED, extraction, item, TABS, sleep, clone };
