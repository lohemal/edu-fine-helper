chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'EXTRACT_CART') return;
  const extractor = Object.values(window.ShopExtractors || {}).find(item => item.matches(location.hostname));
  if (!extractor) return sendResponse({ ok: false, error: '지원하지 않는 쇼핑몰입니다.' });
  try {
    const result = extractor.extract();
    sendResponse({ ok: true, ...result });
  } catch (error) {
    sendResponse({ ok: false, error: `장바구니 분석 중 오류: ${error.message}` });
  }
  return true;
});
