// 개발용: 확장 프로그램 밖(일반 브라우저 탭)에서 chrome.storage / chrome.runtime 을 흉내 낸다. 배포 파일에 포함하지 않는다.
//  - chrome.storage.local → localStorage 한 키(전 탭 공유), onChanged → 같은 탭 직접 통지 + 다른 탭 'storage' 이벤트
//  - chrome.runtime.sendMessage → BroadcastChannel 로 background-harness.html 탭에 전달하고 응답을 기다린다.
//    background 탭이 없으면 1.5초 뒤 "Receiving end does not exist" 로 실패한다(service worker 중단 모의).
(function () {
  const KEY = 'edu-fine-helper-harness';
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const write = value => localStorage.setItem(KEY, JSON.stringify(value));
  const listeners = new Set();
  const notify = (before, after) => {
    const changes = {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changes[key] = { oldValue: before[key], newValue: after[key] };
    }
    if (Object.keys(changes).length) setTimeout(() => listeners.forEach(fn => fn(changes, 'local')), 0);
  };
  const commit = next => { const before = read(); write(next); notify(before, next); };
  window.addEventListener('storage', event => {
    if (event.key !== KEY) return;
    const parse = value => { try { return JSON.parse(value || '{}'); } catch { return {}; } };
    notify(parse(event.oldValue), parse(event.newValue));
  });
  const channel = new BroadcastChannel('edu-fine-helper-background');
  const waiting = new Map();
  channel.addEventListener('message', event => {
    const { replyTo, response } = event.data || {};
    if (replyTo && waiting.has(replyTo)) { waiting.get(replyTo)(response); waiting.delete(replyTo); }
  });
  const messageListeners = [];
  window.chrome = window.chrome || {};
  window.chrome.storage = {
    local: {
      get: async key => { const all = read(); if (key === null || key === undefined) return all; return key in all ? { [key]: all[key] } : {}; },
      set: async value => commit({ ...read(), ...value }),
      remove: async keys => { const all = read(); for (const key of [].concat(keys)) delete all[key]; commit(all); }
    },
    onChanged: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) }
  };
  window.chrome.runtime = {
    sendMessage: message => new Promise((resolve, reject) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error('Could not establish connection. Receiving end does not exist.')); }, 1500);
      waiting.set(id, response => { clearTimeout(timer); resolve(response); });
      channel.postMessage({ id, message });
    }),
    onMessage: { addListener: fn => messageListeners.push(fn) },
    onStartup: { addListener: () => {} },
    onInstalled: { addListener: () => {} },
    getURL: path => new URL(`../${path}`, location.href).href
  };
  window.chrome.tabs = { create: () => {} };
  // background-harness.html 에서만 사용: 다른 탭의 메시지를 onMessage 리스너로 전달하고 응답을 돌려준다.
  window.__serveBackground = () => channel.addEventListener('message', event => {
    const { id, message } = event.data || {};
    if (!id || !message) return;
    for (const fn of messageListeners) {
      if (fn(message, {}, response => channel.postMessage({ replyTo: id, response })) === true) return;
    }
  });
  window.__harnessStore = { read, write, KEY };
})();
