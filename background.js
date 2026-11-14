// background service worker
//  - 편집기 열기
//  - P1-R3: 품의 목록(draft)의 유일한 작성자. 팝업·편집기가 저장소에 남긴 요청(draftOp:*)을 순서대로 적용한다.
//    (설계: docs/storage-design.md)
importScripts('shared/utils.js', 'shared/coordinator.js');

const coordinator = DraftCoordinator.create(chrome.storage.local);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'OPEN_EDITOR') {
    chrome.tabs.create({ url: chrome.runtime.getURL('editor/editor.html') });
    sendResponse({ ok: true });
    return;
  }
  if (message?.type === 'DRAFT_APPLY') {
    // 응답은 draft 쓰기가 끝난 뒤에만 보낸다(영속화 확인 후 성공).
    coordinator.process(message.requestId)
      .then(result => sendResponse({ ok: true, result }))
      .catch(error => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  if (message?.type === 'DRAFT_REQUEUE') {
    // 사용자 복구: 오류로 격리된 요청을 같은 requestId 로 다시 대기열에 넣고 처리한다(중복 적용 없음).
    coordinator.requeue().then(count => sendResponse({ ok: true, requeued: count }), error => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  if (message?.type === 'DRAFT_PROCESS') {
    coordinator.processPending().then(() => sendResponse({ ok: true }), error => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }
});

// 요청 키가 새로 쓰이면(요청자가 메시지를 보내기 전에 닫혀도) 처리를 시작한다.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (Object.keys(changes).some(key => key.startsWith(DraftCoordinator.OP_PREFIX) && changes[key].newValue)) coordinator.processPending();
});
chrome.runtime.onStartup?.addListener(() => coordinator.processPending());
chrome.runtime.onInstalled?.addListener(() => coordinator.processPending());
// service worker 가 (재)시작될 때마다 중단 전에 남은 요청을 이어서 처리한다.
coordinator.processPending();
