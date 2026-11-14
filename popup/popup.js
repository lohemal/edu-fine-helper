const $ = id => document.getElementById(id);
let currentTab;

async function refresh() {
  const draft = await DraftStore.load();
  $('itemCount').textContent = `${draft.items.length}개`;
  $('total').textContent = HelperUtils.won(draft.items.reduce((sum, item) => sum + Number(item.totalPrice || 0), 0));
}
async function init() {
  [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = currentTab?.url || '';
  const mall = /^https:\/\/([^.]+\.)?gmarket\.(co\.kr|com)\//i.test(url) ? 'G마켓'
    : /^https:\/\/([^.]+\.)?11st\.co\.kr\//i.test(url) ? '11번가' : '';
  $('siteStatus').textContent = mall ? `${mall} 페이지가 확인되었습니다.` : 'G마켓 또는 11번가 장바구니에서 실행해 주세요.';
  $('extractBtn').textContent = mall ? `${mall} 장바구니 가져오기` : '장바구니 가져오기';
  $('extractBtn').disabled = !mall;
  await refresh();
}
function message(text, error = false) { $('message').textContent = text; $('message').className = error ? 'error' : ''; }
async function requestCart(tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_CART' });
  } catch (error) {
    const disconnected = /Receiving end does not exist|Could not establish connection/i.test(error.message || '');
    if (!disconnected) throw error;
    message('확장 프로그램을 장바구니에 연결하는 중…');
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/extractors/base.js', 'content/extractors/gmarket.js', 'content/extractors/elevenst.js', 'content/content.js']
    });
    return chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_CART' });
  }
}
$('extractBtn').addEventListener('click', async () => {
  message('장바구니 상품을 읽는 중…');
  try {
    const result = await requestCart(currentTab.id);
    if (!result?.ok) throw new Error(result?.error || '장바구니를 읽지 못했습니다. 페이지를 새로고침해 주세요.');
    const chosen = result.items.filter(item => item.selected).map(HelperUtils.normalizeItem);
    if (!chosen.length) {
      const valid = result.items || [];
      if (valid.length && valid.every(item => !item.selected)) {
        throw new Error(`추출 가능한 상품 ${valid.length}개를 찾았지만 선택된 상품이 없습니다. 장바구니 체크박스를 확인해 주세요.`);
      }
      throw new Error(`상품을 찾지 못했습니다. 링크 ${result.detectedLinks || 0} · 영역 ${result.detectedRoots || 0} · 품명 ${result.namedItems || 0} · 가격 ${result.pricedItems || 0}`);
    }
    const draft = await DraftStore.load();
    // 다시 가져오면 해당 쇼핑몰 품목을 현재 장바구니의 체크 상태로 교체한다.
    // 사용자가 편집기에서 직접 추가한 품목과 다른 쇼핑몰 품목은 유지한다.
    if (result.mall) {
      draft.items = draft.items.filter(item => item.source !== result.mall);
    }
    const keys = new Set(draft.items.map(item => `${item.name}|${item.option}|${item.totalPrice}`));
    const fresh = chosen.filter(item => !keys.has(`${item.name}|${item.option}|${item.totalPrice}`));
    draft.items.push(...fresh);
    await DraftStore.save(draft);
    await refresh();
    message(`${fresh.length}개 품목을 저장했습니다${chosen.length !== fresh.length ? ` (중복 ${chosen.length - fresh.length}개 제외)` : ''}.`);
  } catch (error) { message(error.message, true); }
});
$('editorBtn').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'OPEN_EDITOR' }));
init();
