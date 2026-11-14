(function () {
  const KEY = 'draft';
  const defaultDraft = () => ({
    items: [], updatedAt: new Date().toISOString()
  });
  const isPromotionRow = item => /^(최저가|쿠폰적용가|할인적용가|할인가|쿠폰할인가|혜택가|판매가|상품금액|구매금액|총상품금액)/
    .test(String(item?.name || '').replace(/\s+/g, ''));
  async function load() {
    const result = await chrome.storage.local.get(KEY);
    const draft = { ...defaultDraft(), ...(result[KEY] || {}) };
    draft.items = (draft.items || []).filter(item => !isPromotionRow(item));
    return draft;
  }
  async function save(draft) {
    const value = { ...draft, updatedAt: new Date().toISOString() };
    await chrome.storage.local.set({ [KEY]: value });
    return value;
  }
  async function clear() { await chrome.storage.local.remove(KEY); }
  window.DraftStore = { load, save, clear, defaultDraft };
})();
