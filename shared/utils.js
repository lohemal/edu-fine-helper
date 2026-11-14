(function () {
  const won = value => `${Number(value || 0).toLocaleString('ko-KR')}원`;
  const SHIPPING_NAME = '배송비';
  const SHIPPING_STATUSES = ['paid', 'free', 'unknown'];
  const isShipping = item => Boolean(item && item.shipping && typeof item.shipping === 'object');
  const cleanName = value => String(value || '').replace(/^\s*상품명\s*[:：]\s*/i, '').trim();

  // 배송비 상태 모델 { status: 'paid'|'free'|'unknown', sellerKey, evidence, confirmedByUser? }
  //  - 금액이 있으면 paid. 금액이 없으면 명시적 free 가 아닌 한 unknown (0원 확정 금지).
  //  - v1.1.1 데이터(상태 필드 없음): 금액이 있으면 paid, 없으면 unknown — free 로 임의 확정하지 않는다.
  //  - 사용자가 입력한 금액(totalPrice)은 여기서 바꾸지 않는다.
  const normalizeShipping = (item, totalPrice) => {
    const previous = item.shipping && typeof item.shipping === 'object' ? item.shipping : {};
    const previousStatus = SHIPPING_STATUSES.includes(previous.status) ? previous.status : null;
    const status = totalPrice > 0 ? 'paid' : (previousStatus === 'free' ? 'free' : 'unknown');
    const shipping = {
      status,
      sellerKey: String(previous.sellerKey || item.sellerKey || ''),
      evidence: String(previous.evidence || '').slice(0, 80)
    };
    if (previous.confirmedByUser) shipping.confirmedByUser = true;
    return shipping;
  };

  const normalizeItem = (item = {}) => {
    const name = cleanName(item.name);
    const shippingRow = name === SHIPPING_NAME;
    const totalPrice = Math.max(0, Math.round(Number(item.totalPrice) || 0));
    const rawQuantity = Math.floor(Number(item.quantity) || 0);
    // 추출기가 수량을 확인하지 못한 품목은 1로 대체하지 않고 unknown 으로 유지한다.
    // 사용자가 1 이상을 입력하면 그 값으로 확정된다.
    const quantityUnknown = !shippingRow && item.quantityStatus === 'unknown' && rawQuantity < 1;
    const quantity = quantityUnknown ? 0 : Math.max(1, rawQuantity || 1);
    const option = shippingRow ? '' : 'EA';
    const normalized = {
      id: item.id || crypto.randomUUID(),
      selected: item.selected !== false,
      name, option, quantity, totalPrice,
      unitPrice: quantity ? Math.round(totalPrice / quantity) : 0,
      source: item.source || '직접 추가',
      url: item.url || ''
    };
    if (quantityUnknown) normalized.quantityStatus = 'unknown';
    if (item.sellerKey) normalized.sellerKey = String(item.sellerKey);
    if (shippingRow) normalized.shipping = normalizeShipping(item, totalPrice);
    return normalized;
  };

  // 품목 검사 결과
  //  errors   : 내보내기를 막는 문제 (품명 없음, 수량 미확인, 총금액 없음)
  //  warnings : 사용자 확인이 필요하지만 명시적 확인 후 내보낼 수 있는 문제 (배송비 미확인, 단가 반올림 차이)
  //  issues   : 행별 구조화 정보 { index, type: 'quantity'|'shipping'|'rounding'|'total', message, diff? }
  const inspect = rawItems => {
    const items = (rawItems || []).map(normalizeItem);
    const errors = [];
    const warnings = [];
    const issues = [];
    if (!items.length) errors.push('품목이 없습니다.');
    items.forEach((item, index) => {
      const row = `${index + 1}행`;
      if (!item.name) errors.push(`${row}: 품명을 입력하세요.`);
      if (isShipping(item)) {
        if (item.shipping.status === 'unknown') {
          const message = `${item.source} 배송비를 확인하지 못했습니다. 실제 장바구니의 배송비를 확인해 금액을 입력하거나 무료배송으로 확인하세요.`;
          warnings.push(`${row}: ${message}`);
          issues.push({ index, type: 'shipping', message });
        }
        return;
      }
      if (item.quantityStatus === 'unknown') {
        const message = '수량을 확인할 수 없습니다. 장바구니에서 수량을 확인해 입력하세요.';
        errors.push(`${row}: ${message}`);
        issues.push({ index, type: 'quantity', message });
      } else if (item.quantity < 1) {
        errors.push(`${row}: 수량은 1 이상이어야 합니다.`);
      }
      if (item.totalPrice < 1) errors.push(`${row}: 총금액을 입력하세요.`);
      if (item.quantity >= 1 && item.totalPrice >= 1 && item.totalPrice % item.quantity !== 0) {
        const computed = item.unitPrice * item.quantity;
        const diff = Math.abs(item.totalPrice - computed);
        const message = `총금액 ${won(item.totalPrice)} ÷ ${item.quantity}개가 나누어떨어지지 않습니다. 반올림 단가 ${won(item.unitPrice)} × ${item.quantity} = ${won(computed)} (${won(diff)} 차이). 금액 또는 수량을 확인하세요.`;
        warnings.push(`${row}: ${message}`);
        issues.push({ index, type: 'rounding', message, diff });
      }
    });
    return { errors, warnings, issues };
  };
  const validate = draft => inspect(draft.items).errors;

  // 에듀파인 업로드 행 (열 순서·형식은 v1.1.1 그대로: 내용 / 규격 / 단위 / 수량 / 예상단가)
  //  - 미확인(unknown)·무료(free) 배송비는 금액이 없으므로 행을 만들지 않는다 (0원으로 확정하지 않음).
  const exportRows = rawItems => {
    const items = (rawItems || []).map(normalizeItem).filter(item => !isShipping(item) || item.shipping.status === 'paid');
    return [
      ['내용', '규격', '단위', '수량', '예상단가'],
      ...items.map(item => [cleanName(item.name), item.option, '', item.quantity, item.unitPrice])
    ];
  };

  // 다시 가져올 때 중복 판정 키. 일반 품목은 v1.1.1 규칙(품명+옵션+총금액)을 유지하고,
  // 배송비는 판매자(배송 그룹)별로 구분해 서로 다른 판매자의 동일 금액·미확인 배송비가 사라지지 않게 한다.
  const dedupKey = raw => {
    const item = normalizeItem(raw);
    const base = `${item.name}|${item.option}|${item.totalPrice}`;
    return isShipping(item) ? `${base}|${item.source}|${item.sellerKey || ''}` : base;
  };

  // 배송비 행과 같은 배송 그룹(출처 + 판매자 키)에 속한 상품명 목록 — 사용자가 어느 장바구니 그룹을
  // 확인해야 하는지 표시할 때 사용한다. 별도로 저장하지 않고 현재 품목에서 계산한다.
  const groupProducts = (rawItems, shippingItem) => {
    const key = shippingItem?.sellerKey || shippingItem?.shipping?.sellerKey || '';
    if (!key) return [];
    return (rawItems || []).map(normalizeItem)
      .filter(item => !isShipping(item) && item.source === shippingItem.source && item.sellerKey === key)
      .map(item => item.name);
  };

  window.HelperUtils = { won, normalizeItem, validate, inspect, exportRows, dedupKey, groupProducts, isShipping };
})();
