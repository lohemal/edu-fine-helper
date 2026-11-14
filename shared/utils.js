(function () {
  const won = value => `${Number(value || 0).toLocaleString('ko-KR')}원`;
  const normalizeItem = (item = {}) => {
    const quantity = Math.max(1, Math.floor(Number(item.quantity) || 1));
    const totalPrice = Math.max(0, Math.round(Number(item.totalPrice) || 0));
    const name = String(item.name || '').replace(/^\s*상품명\s*[:：]\s*/i, '').trim();
    const option = name === '배송비' ? '' : 'EA';
    return { id: item.id || crypto.randomUUID(), selected: item.selected !== false, name, option, quantity, totalPrice, unitPrice: quantity ? Math.round(totalPrice / quantity) : 0, source: item.source || '직접 추가', url: item.url || '' };
  };
  const validate = draft => {
    const errors = [];
    if (!draft.items.length) errors.push('품목이 없습니다.');
    draft.items.forEach((raw, i) => {
      const item = normalizeItem(raw);
      if (!item.name) errors.push(`${i + 1}행: 품명을 입력하세요.`);
      if (item.quantity < 1) errors.push(`${i + 1}행: 수량은 1 이상이어야 합니다.`);
      if (item.totalPrice < 1) errors.push(`${i + 1}행: 총금액을 입력하세요.`);
      if (item.totalPrice % item.quantity !== 0) errors.push(`${i + 1}행: 총금액이 수량으로 나누어떨어지지 않아 단가를 반올림했습니다.`);
    });
    return errors;
  };
  window.HelperUtils = { won, normalizeItem, validate };
})();
