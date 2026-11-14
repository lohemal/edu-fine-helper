const $ = id => document.getElementById(id);
let currentTab;

function reviewSummary(items) {
  const report = HelperUtils.inspect(items);
  const shipping = report.issues.filter(issue => issue.type === 'shipping').length;
  const quantity = report.issues.filter(issue => issue.type === 'quantity').length;
  const rounding = report.issues.filter(issue => issue.type === 'rounding').length;
  const parts = [];
  if (shipping) parts.push(`배송비 미확인 ${shipping}건`);
  if (quantity) parts.push(`수량 미확인 ${quantity}건`);
  if (rounding) parts.push(`단가 반올림 차이 ${rounding}건`);
  return parts.length ? `확인 필요: ${parts.join(' · ')} — 편집기에서 확인해 주세요.` : '';
}
async function refresh() {
  const draft = await DraftStore.load();
  $('itemCount').textContent = `${draft.items.length}개`;
  $('total').textContent = HelperUtils.won(draft.items.reduce((sum, item) => sum + Number(item.totalPrice || 0), 0));
  $('review').textContent = draft.items.length ? reviewSummary(draft.items) : '';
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
    const products = chosen.filter(item => !HelperUtils.isShipping(item));
    if (!products.length) {
      const valid = (result.items || []).filter(item => !item.shipping);
      if (valid.length && valid.every(item => !item.selected)) {
        throw new Error(`추출 가능한 상품 ${valid.length}개를 찾았지만 선택된 상품이 없습니다. 장바구니 체크박스를 확인해 주세요.`);
      }
      throw new Error(`상품을 찾지 못했습니다. 링크 ${result.detectedLinks || 0} · 영역 ${result.detectedRoots || 0} · 품명 ${result.namedItems || 0} · 가격 ${result.pricedItems || 0}`);
    }
    // P1-R10: 읽기-수정-쓰기를 DraftStore.update 로 처리한다. 쓰기 직전에 다시 읽어
    // 그사이 편집기 등 다른 창이 저장했으면 최신 데이터에 같은 가져오기를 다시 적용한다.
    let fresh = [];
    await DraftStore.update(draft => {
      // 다시 가져오면 해당 쇼핑몰 품목을 현재 장바구니의 체크 상태로 교체한다.
      // 사용자가 편집기에서 직접 추가한 품목과 다른 쇼핑몰 품목은 유지한다.
      if (result.mall) {
        draft.items = draft.items.filter(item => item.source !== result.mall);
      }
      const keys = new Set(draft.items.map(HelperUtils.dedupKey));
      fresh = chosen.filter(item => !keys.has(HelperUtils.dedupKey(item)));
      draft.items.push(...fresh);
      return draft;
    });
    await refresh();
    // 확인 필요 건수는 refresh() 가 #review 영역에 표시한다.
    message(`${fresh.length}개 품목을 저장했습니다${chosen.length !== fresh.length ? ` (중복 ${chosen.length - fresh.length}개 제외)` : ''}.`);
  } catch (error) { message(error.message, true); }
});
$('editorBtn').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'OPEN_EDITOR' }));
init();
