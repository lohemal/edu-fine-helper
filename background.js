chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'OPEN_EDITOR') {
    chrome.tabs.create({ url: chrome.runtime.getURL('editor/editor.html') });
    sendResponse({ ok: true });
  }
});
