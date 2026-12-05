// jsdom/vm 에서 실제 확장 프로그램 코드를 구동하는 하네스.
//  - 페이지: editor/editor.html + editor.js, popup/popup.html + popup.js (+ shared/*.js, vendor SheetJS)
//  - background service worker: background.js 를 Node vm 컨텍스트에서 실행 (importScripts 지원)
//  - chrome.storage.local: 모든 페이지·worker 가 공유하는 메모리 저장소. 지연·실패·쓰기 직후 훅을 주입할 수 있다.
//  - chrome.runtime.sendMessage: 실행 중인 worker 로 전달. worker 가 없으면 Chrome 처럼 새로 시작한다.
//  - worker.kill(): service worker 중단을 모의한다. 이후 그 worker 의 저장소 호출·응답은 영원히 끝나지 않는다.
// 한계: 실제 Chrome·Edge 의 service worker 수명주기·탭 종료·storage 백엔드 동작을 그대로 재현하지 않는다.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto } = require('crypto');
const { JSDOM } = require('jsdom');
const { ROOT, plain } = require('./dom');

const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const never = () => new Promise(() => {});
const XLSX_SOURCE = fs.readFileSync(path.join(ROOT, 'vendor/xlsx.full.min.js'), 'utf8');

// ---- 공유 저장소 ------------------------------------------------------------------------
function createStorage(initial = {}) {
  const storage = {
    data: clone(initial),
    writes: [],          // 완료된 set 호출 기록 (순서 확인용)
    active: 0,           // 동시에 진행 중인 set 수
    maxActive: 0,
    draftActive: 0,      // 동시에 진행 중인 draft 키 쓰기 수
    maxDraftActive: 0,
    delays: [],          // 다음 set 호출들의 지연(ms) 큐 (호출 순서대로 소비)
    failures: 0,         // 다음 N번의 set 을 실패시킴
    failWhen: null,      // (value) => true 이면 그 set 을 실패시킴 (한 번 쓰고 비우려면 직접 null 로)
    afterSet: null,      // (value) => void — 쓰기가 반영된 직후 호출 (worker 중단 지점 주입용)
    listeners: new Set(),
    worker: null,
    workerStarts: 0,
    async set(value) {
      const touchesDraft = Object.prototype.hasOwnProperty.call(value, 'draft');
      storage.active++;
      storage.maxActive = Math.max(storage.maxActive, storage.active);
      if (touchesDraft) { storage.draftActive++; storage.maxDraftActive = Math.max(storage.maxDraftActive, storage.draftActive); }
      try {
        await sleep(storage.delays.length ? storage.delays.shift() : 0);
        if (storage.failures > 0) { storage.failures--; throw new Error('QUOTA_BYTES quota exceeded'); }
        if (storage.failWhen && storage.failWhen(value)) throw new Error('IO error: storage temporarily unavailable');
        const changes = {};
        for (const [key, newValue] of Object.entries(value)) {
          changes[key] = { oldValue: clone(storage.data[key]), newValue: clone(newValue) };
          storage.data[key] = clone(newValue);
        }
        // 쓰기 기록은 참조로 남긴다(쓰는 쪽은 쓰기 후 그 객체를 고치지 않음). 대량 처리 테스트의 메모리·시간 절약.
        storage.writes.push(value);
        storage.afterSet?.(value);
        for (const listener of [...storage.listeners]) listener(clone(changes), 'local');
      } finally {
        storage.active--;
        if (touchesDraft) storage.draftActive--;
      }
    },
    failRemove: null,    // (key) => true 이면 그 키 삭제를 실패시킴 (정리 실패 주입용)
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      if (storage.failRemove && list.some(key => storage.failRemove(key))) throw new Error('IO error: remove failed');
      const changes = {};
      for (const key of list) {
        if (!(key in storage.data)) continue;
        changes[key] = { oldValue: clone(storage.data[key]) };
        delete storage.data[key];
      }
      if (Object.keys(changes).length) for (const listener of [...storage.listeners]) listener(clone(changes), 'local');
    },
    get(key) {
      if (key === null || key === undefined) return clone(storage.data);
      if (Array.isArray(key)) return Object.fromEntries(key.filter(k => k in storage.data).map(k => [k, clone(storage.data[k])]));
      return key in storage.data ? { [key]: clone(storage.data[key]) } : {};
    },
    // 실행 중인 worker 를 돌려주거나 새로 시작한다(Chrome 의 이벤트 기반 기동과 같음).
    ensureWorker() {
      if (!storage.worker || !storage.worker.alive) storage.worker = startWorker(storage);
      return storage.worker;
    },
    keys: prefix => Object.keys(storage.data).filter(key => key.startsWith(prefix))
  };
  return storage;
}

// ---- background service worker 모의 ------------------------------------------------------
function startWorker(storage) {
  storage.workerStarts++;
  const worker = { alive: true, listeners: { message: [], changed: [], startup: [], installed: [] }, pending: new Set(), setDelays: [] };
  const guard = promise => promise.then(value => worker.alive ? value : never(), error => worker.alive ? Promise.reject(error) : never());
  const chrome = {
    storage: {
      local: {
        get: key => guard(Promise.resolve(storage.get(key))),
        set: async value => {
          const delay = worker.setDelays.length ? worker.setDelays.shift() : 0;
          if (delay) await sleep(delay);
          if (!worker.alive) return never();
          return guard(storage.set(value));
        },
        remove: keys => worker.alive ? guard(storage.remove(keys)) : never()
      },
      onChanged: { addListener: fn => { worker.listeners.changed.push(fn); storage.listeners.add(worker.changedBridge); } }
    },
    runtime: {
      onMessage: { addListener: fn => worker.listeners.message.push(fn) },
      onStartup: { addListener: fn => worker.listeners.startup.push(fn) },
      onInstalled: { addListener: fn => worker.listeners.installed.push(fn) },
      getURL: p => `chrome-extension://test/${p}`
    },
    tabs: { create: () => {} }
  };
  worker.changedBridge = (changes, area) => { if (worker.alive) worker.listeners.changed.forEach(fn => fn(changes, area)); };
  // HS-1: worker 소유 타이머. 모든 handle 을 이 worker 에 등록하고 kill() 이 전부 취소한다(MV3 worker 종료 시 타이머 소멸 모의).
  //  storage.virtualDelays 에 든 지연만 이 worker 의 가상 큐로 보내고(시험이 fire() 로 실행), 그 밖은 실제 타이머로 위임한다.
  //  clearTimeout 은 handle 의 종류(실제·가상)로 올바른 쪽을 취소한다. virtualDelays 를 쓰지 않는 기존 시험은 실제 타이머 그대로다.
  worker.timers = new Map();
  worker.virtual = {
    queue: [],
    pending: () => worker.virtual.queue.length,
    fire: () => {
      const entry = worker.virtual.queue.shift();
      if (!entry) return false;
      worker.timers.delete(entry.handle);
      if (worker.alive) entry.fn(...entry.args);
      return true;
    }
  };
  const workerSetTimeout = (fn, ms = 0, ...args) => {
    const handle = { workerTimer: true };
    if (!worker.alive) return handle; // 죽은 worker 는 새 예약을 만들지 않는다
    if ((storage.virtualDelays || []).includes(ms)) {
      worker.virtual.queue.push({ handle, fn, args, ms });
      worker.timers.set(handle, { kind: 'virtual' });
    } else {
      const id = setTimeout(() => { worker.timers.delete(handle); if (worker.alive) fn(...args); }, ms);
      worker.timers.set(handle, { kind: 'real', id });
    }
    return handle;
  };
  const workerClearTimeout = handle => {
    const timer = worker.timers.get(handle);
    if (!timer) return;
    worker.timers.delete(handle);
    if (timer.kind === 'real') clearTimeout(timer.id);
    else worker.virtual.queue = worker.virtual.queue.filter(entry => entry.handle !== handle);
  };
  // HS-1: worker 별 logger 관찰 — storage.onLog 가 있으면 먼저 부르고(시험이 throw 를 주입할 수 있음) 실제 console 로 넘긴다.
  const workerConsole = {};
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    workerConsole[level] = (...args) => { storage.onLog?.(level, args); if (!storage.quietLogs) console[level](...args); };
  }
  // M1-B: 시험이 worker 기동 시 logger(console) 자체를 바꿀 수 있게 한다(메서드 getter·Proxy trap·함수 아닌 메서드 주입용).
  const contextConsole = typeof storage.makeConsole === 'function' ? storage.makeConsole(workerConsole) : workerConsole;
  const context = vm.createContext({
    chrome, console: contextConsole, setTimeout: workerSetTimeout, clearTimeout: workerClearTimeout, crypto: webcrypto, structuredClone,
    importScripts: (...files) => files.forEach(file => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file }))
  });
  context.self = context;
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'), context, { filename: 'background.js' });
  worker.context = context;
  worker.deliver = message => new Promise((resolve, reject) => {
    if (!worker.alive) return reject(new Error('Could not establish connection. Receiving end does not exist.'));
    const entry = { resolve, reject };
    worker.pending.add(entry);
    let async = false;
    const sendResponse = response => { worker.pending.delete(entry); if (worker.alive) resolve(clone(response)); };
    for (const fn of worker.listeners.message) if (fn(clone(message), {}, sendResponse) === true) async = true;
    if (!async) { worker.pending.delete(entry); resolve(undefined); }
  });
  worker.kill = () => {
    worker.alive = false;
    for (const handle of [...worker.timers.keys()]) workerClearTimeout(handle);
    storage.listeners.delete(worker.changedBridge);
    for (const entry of worker.pending) entry.reject(new Error('The message port closed before a response was received.'));
    worker.pending.clear();
  };
  return worker;
}

function chromeStub(storage, own) {
  return {
    storage: {
      local: {
        get: async key => storage.get(key),
        set: value => storage.set(value),
        remove: key => storage.remove(key)
      },
      onChanged: { addListener: fn => { storage.listeners.add(fn); own.add(fn); }, removeListener: fn => { storage.listeners.delete(fn); own.delete(fn); } }
    },
    runtime: { sendMessage: async message => storage.ensureWorker().deliver(message) }
  };
}

function polyfillDialog(window) {
  const proto = window.HTMLDialogElement?.prototype;
  if (!proto) return;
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
  await sleep(30); // init() 비동기 로드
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
    // (이미 시작한 저장 요청은 background 가 이어서 처리한다)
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
    // 가져오기 버튼을 누르고 처리가 끝날 때까지(메시지가 진행 중 문구에서 바뀔 때까지) 기다린다.
    async importCart(timeout = 4000) {
      $('extractBtn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      const started = Date.now();
      while (/읽는 중|연결하는 중|저장하는 중/.test($('message').textContent) && Date.now() - started < timeout) await sleep(5);
      return $('message').textContent;
    },
    // 버튼만 누르고 기다리지 않는다(동시 실행용)
    startImport() { $('extractBtn').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); },
    async settle(timeout = 4000) {
      const started = Date.now();
      while (/읽는 중|연결하는 중|저장하는 중/.test($('message').textContent) && Date.now() - started < timeout) await sleep(5);
      return $('message').textContent;
    },
    close() { for (const fn of ownListeners) storage.listeners.delete(fn); }
  };
}
// P2 안전 통합(사용자 승인 2026-11-22): 가져오기 파이프라인 드라이버.
//  G마켓 고유 기능 종단 테스트(유형 A)가 팝업 화면의 쇼핑몰 정책 검사(MALL_IMPORT_POLICY)만 건너뛰고
//  제품 코드 그대로의 요청 생성(popup.js buildImportOp) → DraftStore.submit(background 조정자) → 저장 경로를 타게 한다.
//  - 팝업 페이지 안 함수만 쓴다(테스트 하네스 밖 사용자 경로·메시지 API 를 만들지 않음).
//  - 반환 문구는 팝업 클릭 처리와 같은 분기(terminalMessage / 저장 실패 / 대기)다. 팝업 열기 기본값(openPopup)은 바꾸지 않는다.
//  - onOpen: 팝업을 연 뒤 요청 생성 직전(팝업에서 버튼을 누르는 시점)에 부르고, 돌려준 값(Promise 면 풀릴 때)까지 기다린다
//    — 기존 popupOf+startImport 경합·동시 테스트의 시점(누르는 순서) 재현용.
async function importViaPipeline(storage, extraction, { url, onOpen } = {}) {
  const popup = await openPopup(storage, extraction, url ? { url } : undefined);
  const w = popup.window;
  let text;
  if (onOpen) await onOpen();
  try {
    const before = await w.DraftStore.readRaw();
    const op = await w.buildImportOp(clone(extraction), before);
    const request = { ...op, requestId: w.DraftStore.newRequestId(), createdAt: new Date().toISOString() };
    let applied;
    try {
      applied = await w.DraftStore.submit(request);
    } catch (error) {
      throw new Error(`저장 실패: 가져온 품목을 저장하지 못했습니다(${error.message}). 다시 시도해 주세요.`);
    }
    const settled = w.terminalMessage(applied);
    text = settled ? settled.text : applied.status === 'error'
      ? `저장 실패: 백그라운드에서 적용하지 못했습니다(${applied.error || '저장소 오류'}). 요청은 보관되어 자동으로 다시 시도합니다. 다시 시도 버튼을 눌러도 중복 저장되지 않습니다.`
      : '아직 처리되지 않았습니다 — 요청은 보관되었고 백그라운드 처리를 기다리는 중입니다. 다시 시도해도 중복 저장되지 않습니다. 이 상태가 계속되면 chrome://extensions에서 해당 확장 프로그램의 다시 로드(↻)를 눌러 주세요. 요청은 보관되어 다시 로드 뒤 자동 처리됩니다.';
  } catch (error) {
    text = error.message;
  }
  popup.close();
  return text;
}
// P2 안전 통합: 동시·경합 테스트용 드라이버 — 팝업을 연 뒤 click() 을 부를 때까지 요청 생성을 멈춘다(ready: 팝업 열림).
//  기존 "팝업 열기 → (지연 등록) → startImport()" 순서를 그대로 재현한다. done 은 importViaPipeline 과 같은 문구.
function startPipeline(storage, extraction, options = {}) {
  let opened, go;
  const ready = new Promise(resolve => { opened = resolve; });
  const gate = new Promise(resolve => { go = resolve; });
  const done = importViaPipeline(storage, extraction, { ...options, onOpen: () => { opened(); return gate; } });
  return { ready, click: () => go(), done };
}
// P2-2d3 d3-1(E10, 사용자 승인 2026-11-20): 정상 합성 추출 결과에 실제 추출기 coverage 구조의 최소 완전 판독 근거를 붙인다
//  (content/extractors/gmarket.js·elevenst.js 의 coverage 필드와 같은 이름). origin 은 붙이지 않는다. { coverage: null } 이면 coverage 없음.
const syntheticCoverage = items => {
  const products = items.filter(item => !item.shipping).length;
  return { links: products, cards: products, roots: products, items: products, excluded: [], unread: [], mergedCards: 0, rowEvidence: 'quantity-controls', rowControls: products, nestedCards: 0, complete: products > 0, products: [] };
};
// P2-2d3 D3-Q1(사용자 승인 2026-12-04 (a), E10 정정): 새 형식 완전 판독 요청은 상품 품목마다 식별 근거(origin.product)가 있어야 한다 —
//  실제 추출기가 그렇다(상품 링크가 없으면 confidence low → coverage.complete false). 합성 상품 품목에 origin 이 없으면 실제 추출기 originOf 형식
//  (elevenst.js: products:<번호>·price_box:<판매자키>, gmarket.js: goodscode:<코드>)의 origin 과 extractedOf 형식의 extracted 를 붙인다.
//  상품 번호는 품명에서 결정적으로 만든다(같은 품명 = 같은 상품 링크), 줄 번호(line)는 없음, occ 는 같은 묶음 안 순서. 배송비 행·이미 origin 이 있는 품목은 그대로.
//  { origin: false } 이면 붙이지 않는다(식별 근거 없는 관측 재현용).
const syntheticNumber = text => { let h = 2166136261; for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return String(9000000 + (h % 1000000)); };
function syntheticOrigin(mall, item) {
  const number = syntheticNumber(item.name);
  const variant = String(item.optionText || '').replace(/\s+/g, ' ').trim();
  if (mall === '11번가') {
    const seller = item.sellerKey && item.sellerKey !== '11st-unverified' ? { seller: `price_box:${item.sellerKey}`, sellerEvidence: 'price_box' } : { seller: null, sellerEvidence: 'none' };
    return { v: 1, mall, ...seller, product: `products:${number}`, productEvidence: 'products-path', variant, line: null, lineEvidence: 'none', occ: 0, confidence: 'medium' };
  }
  return { v: 1, mall, seller: null, sellerEvidence: 'none', product: `goodscode:${number}`, productEvidence: 'goodscode', variant, line: null, lineEvidence: 'none', occ: 0, confidence: 'high' };
}
function withSyntheticOrigin(mall, items) {
  const counts = new Map();
  return items.map(item => {
    if (!item || item.shipping || item.name === '배송비' || item.origin) return item;
    const origin = syntheticOrigin(mall, item);
    const key = JSON.stringify([origin.seller, origin.product, origin.variant, origin.line]);
    counts.set(key, (counts.get(key) || 0) + 1);
    origin.occ = counts.get(key);
    return { ...item, origin, extracted: { name: item.name, quantity: item.quantity, quantityStatus: item.quantityStatus || '', totalPrice: item.totalPrice } };
  });
}
const extraction = (mall, items, { coverage = syntheticCoverage(items), origin = true } = {}) => {
  const list = origin ? withSyntheticOrigin(mall, items) : items;
  return { ok: true, mall, detectedLinks: list.length, detectedRoots: list.length, namedItems: list.length, pricedItems: list.length, items: list, ...(coverage ? { coverage } : {}) };
};
const product = (id, name, source, extra = {}) => ({ id, selected: true, name, option: 'EA', quantity: 1, totalPrice: 1000, source, url: '', ...extra });
// 장바구니 다시 가져오기 결과 (G마켓 품목을 새 품목으로 교체)
const GMARKET_IMPORT = () => extraction('G마켓', [
  product('g-new', '팝업에서 새로 가져온 상품', 'G마켓', { quantity: 2, totalPrice: 7000, sellerKey: 'gm-group-1' }),
  { id: 'g-ship', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 2500, source: 'G마켓', sellerKey: 'gm-group-1', shipping: { status: 'paid', sellerKey: 'gm-group-1', evidence: '배송비 2,500원' }, url: '' }
]);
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
// P2-2d3 D3-Q1 시드 분리(사용자 승인 2026-12-04 (a)): P1_ITEMS 와 같은 품목·값에 실제 추출기 originOf 형식의 origin·extracted 를 붙인 새 형식 시드.
//  이전 버전 품목(origin 없음)에 기대지 않는 동시성·생명주기 시험용 — 이전 버전 호환·legacy 경로 시험(conflict E1·E2 등)은 P1_ITEMS 그대로.
//  상품 번호는 extraction() 합성 origin 과 같은 규칙(품명 → 결정적 번호)이라 같은 품명의 가져오기와 같은 상품으로 대응된다. 배송비 행은 그대로.
const P1_ITEMS_D3 = () => {
  const items = P1_ITEMS();
  const byMall = {};
  for (const item of items) (byMall[item.source] = byMall[item.source] || []).push(item);
  const withOrigin = new Map();
  for (const [mall, list] of Object.entries(byMall)) for (const item of withSyntheticOrigin(mall, list)) withOrigin.set(item.id, item);
  return items.map(item => withOrigin.get(item.id));
};
// 조건이 만족될 때까지 기다린다 (최대 timeout)
async function waitFor(check, timeout = 3000, step = 10) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await check()) return true;
    await sleep(step);
  }
  return false;
}

module.exports = { createStorage, startWorker, openEditor, openPopup, importViaPipeline, startPipeline, extraction, product, GMARKET_IMPORT, conflictRecords, seedDraft, P1_ITEMS, P1_ITEMS_D3, sleep, clone, waitFor };
