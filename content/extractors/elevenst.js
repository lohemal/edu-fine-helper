(function () {
  const B = window.CartExtractorBase;
  const PRODUCT_LINKS = '.prd_name > a[href*="11st.co.kr/products/"],a[data-log-body][name][href*="11st.co.kr/products/"]';
  const QTY = 'input.input_count_modify,input[name^="qty_"],button.btn_count_modify';
  const PRICE = '[id^="price_box_"][id$="_sale_price"] i.number,[id^="price_box_"][id$="_sale_price"] .number,.total_price i.number';
  const UNVERIFIED_KEY = '11st-unverified';
  const OPTION = ['.option_txt', '.prd_option', '[class*="option"]'];

  function logBody(element) {
    try { return JSON.parse(element?.getAttribute('data-log-body') || '{}'); }
    catch { return {}; }
  }
  function basketKey(link) {
    const data = logBody(link);
    if (data.basket_sequence) return `basket:${data.basket_sequence}`;
    const root = inferredRoot(link);
    const quantity = root?.querySelector(QTY);
    const qtyData = logBody(quantity);
    return qtyData.basket_sequence ? `basket:${qtyData.basket_sequence}` : (link.href || link.textContent.trim());
  }
  function inferredRoot(link) {
    let node = link;
    let fallback = link.parentElement;
    for (let depth = 0; node && depth < 12; depth++, node = node.parentElement) {
      const links = node.querySelectorAll?.(PRODUCT_LINKS).length || 0;
      const hasQuantity = Boolean(node.querySelector?.(QTY));
      const hasPrice = Boolean(node.querySelector?.(PRICE));
      if (links === 1 && hasQuantity && hasPrice) return node;
      if (links === 1) fallback = node;
    }
    return fallback;
  }
  function uniqueRoots() {
    const byBasket = new Map();
    for (const link of document.querySelectorAll(PRODUCT_LINKS)) {
      const key = basketKey(link);
      if (!byBasket.has(key)) byBasket.set(key, { root: inferredRoot(link), link });
    }
    return [...byBasket.values()].filter(entry => B.visible(entry.root));
  }
  // 수량은 data-log-body.order_quantity → 입력란 값 순으로 사용하고, 확인되지 않으면 null.
  function quantity(root) {
    const control = root.querySelector(QTY);
    const data = logBody(control);
    return B.quantity(data.order_quantity) ?? B.quantity(control?.value) ?? B.quantity(control?.getAttribute?.('data-value')) ?? null;
  }
  function selected(root) {
    const checkbox = root.querySelector('input[type="checkbox"]');
    if (checkbox) return checkbox.checked;
    const button = root.querySelector('[role="checkbox"],[aria-checked]');
    return button ? button.getAttribute('aria-checked') === 'true' : true;
  }
  // price_box_<판매자키>_sale_price 에서 판매자 키 전체를 읽는다.
  // 키에 밑줄이 포함되어도(seller_123) 잘리지 않도록 접두·접미사만 제거한다.
  function sellerKeyFromId(id) {
    const value = String(id || '');
    return value.match(/^price_box_(.+)_sale_price$/)?.[1] || value.match(/^price_box_(.+)$/)?.[1] || '';
  }
  function sellerKey(root) {
    const priceBox = root.querySelector('[id^="price_box_"]');
    return sellerKeyFromId(priceBox?.id);
  }
  function productItem(entry, index) {
    const { root, link } = entry;
    const name = (link.getAttribute('name') || logBody(link).content_name || link.textContent || '')
      .replace(/^\s*상품명\s*[:：]\s*/i, '').replace(/\s+/g, ' ').trim();
    const count = quantity(root);
    const totalPrice = B.money(root.querySelector(PRICE)?.textContent);
    const item = {
      id: `11st-${Date.now()}-${index}`,
      selected: selected(root),
      name,
      option: 'EA',
      quantity: count || 0,
      totalPrice,
      unitPrice: count ? Math.round(totalPrice / count) : 0,
      source: '11번가',
      url: link.href || location.href,
      sellerKey: sellerKey(root) || UNVERIFIED_KEY
    };
    if (!count) item.quantityStatus = 'unknown';
    // P2-1: 옵션으로 표시된 글자만 읽는다(실제 11번가 옵션 표시 구조는 미검증 — 확인되지 않으면 비워 둠).
    const option = B.optionText(root, OPTION, { exclude: PRODUCT_LINKS });
    if (option) item.optionText = option;
    return item;
  }
  function shippingItem(key, parsed, selectedFlag, index) {
    return {
      id: `11st-shipping-${Date.now()}-${index}`,
      selected: selectedFlag,
      name: '배송비',
      option: '',
      quantity: 1,
      totalPrice: parsed.status === 'paid' ? parsed.amount : 0,
      unitPrice: parsed.status === 'paid' ? parsed.amount : 0,
      source: '11번가',
      url: location.href,
      sellerKey: key,
      shipping: { status: parsed.status, sellerKey: key, evidence: parsed.evidence }
    };
  }
  // 판매자별로 delivery_fee_sum_<판매자키> 요소를 찾아 상태를 판정한다.
  //  - 요소가 없거나 해석할 수 없으면 unknown (무료로 간주하지 않음)
  //  - 선택된 상품이 없는 판매자는 제외
  //  - 전체 합계(delivery_fee_sum_total 등 상품과 연결되지 않는 키)는 사용하지 않음
  function shippingItems(products) {
    const groups = [];
    const keys = [...new Set(products.map(item => item.sellerKey))];
    const feeElements = [...document.querySelectorAll('[id^="delivery_fee_sum_"]')].filter(B.visible);
    keys.forEach((key, index) => {
      const sellerSelected = products.some(item => item.sellerKey === key && item.selected);
      let parsed;
      if (key === UNVERIFIED_KEY) {
        parsed = { status: 'unknown', amount: 0, evidence: '판매자 영역을 찾지 못함' };
      } else {
        const matched = feeElements.filter(element => element.id === `delivery_fee_sum_${key}`);
        const texts = [...new Set(matched.map(element => String(element.textContent || '').replace(/\s+/g, ' ').trim()))];
        if (!matched.length) parsed = { status: 'unknown', amount: 0, evidence: '배송비 영역 없음' };
        else if (texts.length > 1) parsed = { status: 'unknown', amount: 0, evidence: `배송비 표시가 서로 다름: ${texts.join(' / ').slice(0, 60)}` };
        else parsed = B.parseShipping(texts[0]);
      }
      groups.push({ sellerKey: key, status: parsed.status, amount: parsed.amount, selected: sellerSelected });
      if (parsed.status === 'free') return;
      groups[groups.length - 1].item = shippingItem(key, parsed, sellerSelected, index);
    });
    return groups;
  }

  window.ShopExtractors = window.ShopExtractors || {};
  window.ShopExtractors.elevenst = {
    matches: host => /(^|\.)11st\.co\.kr$/i.test(host),
    extract() {
      const roots = uniqueRoots();
      const products = roots.map(productItem).filter(item => item.name && item.totalPrice > 0);
      const groups = shippingItems(products);
      const delivery = groups.map(group => group.item).filter(Boolean);
      return {
        mall: '11번가', pageUrl: location.href, extractedAt: new Date().toISOString(),
        items: [...products, ...delivery], detectedRoots: roots.length,
        detectedLinks: document.querySelectorAll(PRODUCT_LINKS).length,
        namedItems: products.filter(item => item.name).length,
        pricedItems: products.filter(item => item.totalPrice > 0).length,
        shippingItems: delivery.length,
        shippingGroups: groups.map(({ sellerKey, status, amount, selected }) => ({ sellerKey, status, amount, selected }))
      };
    }
  };
})();
