// jsdom 에서 실제 editor/editor.html + editor.js + shared/*.js + vendor SheetJS 를 구동하는 하네스.
// chrome.storage.local 은 페이지 간에 공유되는 메모리 저장소로 대체하며, 지연·실패를 주입할 수 있다.
// 한계: 실제 브라우저의 탭 종료·확장 프로그램 수명주기는 재현하지 못한다.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { ROOT, plain } = require('./dom');

const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const XLSX_SOURCE = fs.readFileSync(path.join(ROOT, 'vendor/xlsx.full.min.js'), 'utf8');

// 여러 편집기 페이지(새로고침·다른 탭)가 함께 쓰는 저장소
function createStorage(initial = {}) {
  const storage = {
    data: clone(initial),
    writes: [],          // 완료된 set 호출 기록 (순서 확인용)
    active: 0,           // 동시에 진행 중인 set 수
    maxActive: 0,
    delays: [],          // 다음 set 호출들의 지연(ms) 큐
    failures: 0,         // 다음 N번의 set 을 실패시킴
    listeners: new Set(),
    async set(value) {
      storage.active++;
      storage.maxActive = Math.max(storage.maxActive, storage.active);
      try {
        await sleep(storage.delays.length ? storage.delays.shift() : 0);
        if (storage.failures > 0) { storage.failures--; throw new Error('QUOTA_BYTES quota exceeded'); }
        const changes = {};
        for (const [key, newValue] of Object.entries(value)) {
          changes[key] = { oldValue: clone(storage.data[key]), newValue: clone(newValue) };
          storage.data[key] = clone(newValue);
        }
        storage.writes.push(clone(value));
        for (const listener of storage.listeners) listener(clone(changes), 'local');
      } finally { storage.active--; }
    },
    async remove(key) {
      const changes = { [key]: { oldValue: clone(storage.data[key]) } };
      delete storage.data[key];
      for (const listener of storage.listeners) listener(changes, 'local');
    }
  };
  return storage;
}

function chromeStub(storage, own) {
  return {
    storage: {
      local: {
        get: async key => key ? { [key]: clone(storage.data[key]) } : clone(storage.data),
        set: value => storage.set(value),
        remove: key => storage.remove(key)
      },
      onChanged: { addListener: fn => { storage.listeners.add(fn); own.add(fn); }, removeListener: fn => { storage.listeners.delete(fn); own.delete(fn); } }
    },
    runtime: { sendMessage: () => {} }
  };
}

function polyfillDialog(window) {
  const proto = window.HTMLDialogElement?.prototype;
  if (!proto) return;
  if (!proto.showModal || /not implemented/i.test(String(proto.showModal))) {
    proto.showModal = function () { this.open = true; };
  }
  proto.showModal = function () { this.setAttribute('open', ''); };
  // Chromium 과 같이 close 이벤트는 비동기(다음 작업)로 전달한다.
  // 동기로 보내면 "창이 닫혔지만 close 이벤트 전" 구간의 결함을 놓친다(브라우저 검증에서 발견).
  proto.close = function (value) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    if (value !== undefined) this.returnValue = value;
    setTimeout(() => this.dispatchEvent(new window.Event('close')), 0);
  };
  Object.defineProperty(proto, 'open', { configurable: true, get() { return this.hasAttribute('open'); }, set(v) { if (v) this.setAttribute('open', ''); else this.removeAttribute('open'); } });
}

async function openEditor(storage, { confirmAnswer = true } = {}) {
  const html = fs.readFileSync(path.join(ROOT, 'editor/editor.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { url: 'https://extension.test/editor/editor.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  polyfillDialog(window);
  const calls = { alert: [], confirm: [], files: [] };
  window.alert = message => { calls.alert.push(String(message)); };
  window.confirm = message => { calls.confirm.push(String(message)); return typeof confirmAnswer === 'function' ? confirmAnswer(message) : confirmAnswer; };
  const ownListeners = new Set();
  window.chrome = chromeStub(storage, ownListeners);
  window.eval(XLSX_SOURCE);
  window.XLSX.writeFile = (workbook, name) => {
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    calls.files.push({ name, sheet: workbook.SheetNames[0], rows: plain(window.XLSX.utils.sheet_to_json(sheet, { header: 1 })) });
  };
  for (const file of ['shared/store.js', 'shared/utils.js', 'editor/editor.js']) {
    let source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    // 테스트 전용: editor.js 의 최상위 let draft 를 읽기 위한 접근자 (배포 코드에는 없음)
    if (file === 'editor/editor.js') source += '\n;window.__readDraft = () => draft;';
    window.eval(source);
  }
  await sleep(20); // init() 비동기 로드
  const $ = id => window.document.getElementById(id);
  const rows = () => [...window.document.querySelectorAll('#rows tr')];
  const page = {
    window, calls, $, rows,
    row: index => rows()[index],
    draft: () => plain(window.__readDraft()),
    saveState: () => $('saveState').textContent.trim(),
    validation: () => $('validation').textContent,
    type(input, value) {
      input.value = String(value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    },
    commit(input) { input.dispatchEvent(new window.Event('change', { bubbles: true })); },
    click(element) { element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); },
    pressEsc(dialog) {
      const event = new window.Event('cancel', { cancelable: true });
      dialog.dispatchEvent(event);
      if (!event.defaultPrevented) dialog.close();
    },
    hide() {
      Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      window.document.dispatchEvent(new window.Event('visibilitychange'));
    },
    beforeUnload() {
      const event = new window.Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    },
    // 페이지 종료: pagehide 를 보내고 이 페이지의 저장소 리스너를 떼어낸다.
    // (진행 중인 비동기 저장은 실제 브라우저처럼 계속 진행될 수 있다)
    close() {
      window.dispatchEvent(new window.Event('pagehide'));
      for (const fn of ownListeners) storage.listeners.delete(fn);
    }
  };
  return page;
}

// 실제 popup/popup.html + popup.js 구동. 장바구니 추출 결과(extraction)를 content script 응답으로 돌려준다.
async function openPopup(storage, extraction, { url = 'https://cart.gmarket.co.kr/ko/cart' } = {}) {
  const html = fs.readFileSync(path.join(ROOT, 'popup/popup.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { url: 'https://extension.test/popup/popup.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const ownListeners = new Set();
  const chrome = chromeStub(storage, ownListeners);
  chrome.tabs = { query: async () => [{ id: 1, url }], sendMessage: async () => clone(extraction) };
  chrome.scripting = { executeScript: async () => {} };
  window.chrome = chrome;
  for (const file of ['shared/store.js', 'shared/utils.js', 'popup/popup.js']) {
    window.eval(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  }
  await sleep(20);
  const $ = id => window.document.getElementById(id);
  return {
    window, $,
    message: () => $('message').textContent,
    // 가져오기 버튼을 누르고 처리가 끝날 때까지(메시지가 '읽는 중'에서 바뀔 때까지) 기다린다.
    async importCart(timeout = 2000) {
      $('extractBtn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      const started = Date.now();
      while (/읽는 중|연결하는 중/.test($('message').textContent) && Date.now() - started < timeout) await sleep(5);
      return $('message').textContent;
    },
    close() { for (const fn of ownListeners) storage.listeners.delete(fn); }
  };
}
// 장바구니 다시 가져오기 결과 (G마켓 품목을 새 품목으로 교체)
const GMARKET_IMPORT = () => ({
  ok: true, mall: 'G마켓', detectedLinks: 1, detectedRoots: 1, namedItems: 1, pricedItems: 1,
  items: [
    { id: 'g-new', selected: true, name: '팝업에서 새로 가져온 상품', option: 'EA', quantity: 2, totalPrice: 7000, source: 'G마켓', sellerKey: 'gm-group-1', url: '' },
    { id: 'g-ship', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 2500, source: 'G마켓', sellerKey: 'gm-group-1', shipping: { status: 'paid', sellerKey: 'gm-group-1', evidence: '배송비 2,500원' }, url: '' }
  ]
});
// 외부 저장소의 모든 편집 충돌 기록
const conflictRecords = storage => Object.entries(storage.data).filter(([key]) => key.startsWith('draftConflict:')).map(([, value]) => value);

// 시드 데이터
const seedDraft = items => ({ draft: { items, updatedAt: '2026-11-01T00:00:00.000Z' } });
const P1_ITEMS = () => [
  { id: 'p1', selected: true, name: '보드마카', option: 'EA', quantity: 1, totalPrice: 8900, source: 'G마켓', sellerKey: 'gm-group-1', url: '' },
  { id: 's1', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 0, source: 'G마켓', sellerKey: 'gm-group-1', shipping: { status: 'unknown', sellerKey: 'gm-group-1', evidence: '조건부 무료배송만 표시' }, url: '' },
  { id: 'p2', selected: true, name: '풀', option: 'EA', quantity: 2, totalPrice: 6000, source: '11번가', sellerKey: 's77', url: '' },
  { id: 's2', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 0, source: '11번가', sellerKey: 's77', shipping: { status: 'unknown', sellerKey: 's77', evidence: '배송비 영역 없음' }, url: '' }
];

module.exports = { createStorage, openEditor, openPopup, GMARKET_IMPORT, conflictRecords, seedDraft, P1_ITEMS, sleep, clone };
