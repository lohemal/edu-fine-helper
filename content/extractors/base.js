(function () {
  const money = value => {
    const matches = String(value ?? '').replace(/\s/g, '').match(/-?[\d,]+(?=원|₩|$)/g);
    return matches?.length ? Number(matches[matches.length - 1].replace(/,/g, '')) || 0 : 0;
  };
  const quantity = value => {
    const text = String(value ?? '');
    const match = text.match(/(?:수량\s*[:：]?\s*|quantity\s*[:：]?\s*|qty\s*[:：]?\s*)?(\d+)\s*(?:개|ea)?/i);
    return Math.max(1, Number(match?.[1]) || 1);
  };
  const text = (root, selectors) => {
    for (const selector of selectors) {
      const el = root.querySelector(selector);
      const value = el?.getAttribute('data-value') || el?.value || el?.textContent;
      if (String(value || '').trim()) return String(value).replace(/\s+/g, ' ').trim();
    }
    return '';
  };
  const visible = element => Boolean(element && (element.offsetWidth || element.offsetHeight || element.getClientRects().length));
  window.CartExtractorBase = { money, quantity, text, visible };
})();
