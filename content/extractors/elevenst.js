(function () {
  const B = window.CartExtractorBase;
  const PRODUCT_LINKS = '.prd_name > a[href*="11st.co.kr/products/"],a[data-log-body][name][href*="11st.co.kr/products/"]';
  const QTY = 'input.input_count_modify,input[name^="qty_"],button.btn_count_modify';
  const PRICE = '[id^="price_box_"][id$="_sale_price"] i.number,[id^="price_box_"][id$="_sale_price"] .number,.total_price i.number';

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
  function quantity(root) {
    const control = root.querySelector(QTY);
    const data = logBody(control);
    return B.quantity(data.order_quantity || control?.value || control?.textContent);
  }
  function selected(root) {
    const checkbox = root.querySelector('input[type="checkbox"]');
    if (checkbox) return checkbox.checked;
    const button = root.querySelector('[role="checkbox"],[aria-checked]');
    return button ? button.getAttribute('aria-checked') === 'true' : true;
  }
  function sellerKey(root) {
    const priceBox = root.querySelector('[id^="price_box_"]');
    return priceBox?.id.match(/^price_box_([^_]+)_/)?.[1] || '';
  }
  function productItem(entry, index) {
    const { root, link } = entry;
    const name = (link.getAttribute('name') || logBody(link).content_name || link.textContent || '')
      .replace(/^\s*상품명\s*[:：]\s*/i, '').replace(/\s+/g, ' ').trim();
    const count = quantity(root);
    const totalPrice = B.money(root.querySelector(PRICE)?.textContent);
    return {
      id: `11st-${Date.now()}-${index}`,
      selected: selected(root),
      name,
      option: 'EA',
      quantity: count,
      totalPrice,
      unitPrice: count ? Math.round(totalPrice / count) : 0,
      source: '11번가',
      url: link.href || location.href,
      sellerKey: sellerKey(root)
    };
  }
  function shippingItems(products) {
    return [...document.querySelectorAll('[id^="delivery_fee_sum_"]')]
      .filter(B.visible)
      .map((element, index) => {
        const key = element.id.replace(/^delivery_fee_sum_/, '');
        const totalPrice = B.money(element.textContent);
        const sellerSelected = products.some(item => item.sellerKey === key && item.selected);
        return {
          id: `11st-shipping-${Date.now()}-${index}`,
          selected: sellerSelected,
          name: '배송비',
          option: '',
          quantity: 1,
          totalPrice,
          unitPrice: totalPrice,
          source: '11번가',
          url: location.href
        };
      }).filter(item => item.selected && item.totalPrice > 0);
  }

  window.ShopExtractors = window.ShopExtractors || {};
  window.ShopExtractors.elevenst = {
    matches: host => /(^|\.)11st\.co\.kr$/i.test(host),
    extract() {
      const roots = uniqueRoots();
      const products = roots.map(productItem).filter(item => item.name && item.totalPrice > 0);
      const delivery = shippingItems(products);
      return {
        mall: '11번가', pageUrl: location.href, extractedAt: new Date().toISOString(),
        items: [...products, ...delivery], detectedRoots: roots.length,
        detectedLinks: document.querySelectorAll(PRODUCT_LINKS).length,
        namedItems: products.filter(item => item.name).length,
        pricedItems: products.filter(item => item.totalPrice > 0).length,
        shippingItems: delivery.length
      };
    }
  };
})();
