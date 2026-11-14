(function () {
  const B = window.CartExtractorBase;
  const ITEM_SELECTORS = [
    'li.cart--basket_item', '.box__item-container', '.cart_item', '.cart-list__item',
    '.box__item', '.box__item-info', '[data-goodscode]', '[data-montelena-goodscode]',
    '[class*="cart-item"]', '[class*="basket-item"]', 'tr[class*="cart"]'
  ];
  const PRODUCT_LINKS = 'a[href*="goodscode" i],a[href*="item.gmarket" i],a[href*="/Item?" i]';
  const NAME = ['.link__item', '.box__item-title a', '.item_name a', '.item-name a', '[class*="item-name"] a', '[class*="item_name"] a', PRODUCT_LINKS];
  const OPTION = ['.box__option', '.item_option', '.item-option', '[class*="option"] .text', '[class*="option"]'];
  const QTY = ['input.text__count', 'input[class*="count"]', 'input[name*="quantity"]', 'input[class*="quantity"]', 'input[class*="qty"]', 'select[name*="quantity"]', '[class*="quantity"] input', '[class*="count"] input', '[class*="quantity"]'];
  const TOTAL = ['.box__price-total .text__value', '.box__price-seller .text__value', '.item_price .price', '.item-price', '.price_end', '[class*="total-price"]', '[class*="price"] .text__value', '[class*="price"] strong', '[class*="price"]'];
  const QTY_CONTROLS = 'input.text__count,input[class*="count"],input[name*="quantity"],input[class*="quantity"],input[class*="qty"],select[name*="quantity"],[class*="quantity"] input,[class*="count"] input';

  function inferredRoot(anchor) {
    let node = anchor;
    let fallback = null;
    let singleOptionRoot = null;
    for (let depth = 0; node && depth < 12; depth++, node = node.parentElement) {
      if (!fallback && /^(LI|TR)$/i.test(node.tagName)) fallback = node;
      const text = node.innerText || node.textContent || '';
      const productUrls = new Set([...node.querySelectorAll?.(PRODUCT_LINKS) || []]
        .map(link => productKey(link.href)).filter(Boolean));
      const productCount = productUrls.size;
      const hasPrice = /\d[\d,]*\s*원/.test(text);
      const hasQuantity = Boolean(node.querySelector?.('input,select,[class*="quantity"],[class*="count"]'));
      const quantityCount = quantityControls(node).length;
      // 동일 상품 안에 옵션별 수량 입력란이 여러 개 있으면 첫 옵션 행에서
      // 멈추지 않고, 모든 옵션 행을 포함하는 가장 가까운 묶음 영역을 사용한다.
      if (productCount === 1 && hasPrice && quantityCount > 1) return node;
      if (!singleOptionRoot && productCount === 1 && hasPrice && hasQuantity) singleOptionRoot = node;
      if (!singleOptionRoot && productCount === 1 && hasPrice && text.trim().length > 15) singleOptionRoot = node;
    }
    return singleOptionRoot || fallback || anchor.parentElement;
  }
  function quantityControls(root) {
    return [...root.querySelectorAll?.(QTY_CONTROLS) || []]
      .filter((element, index, all) => B.visible(element) && all.indexOf(element) === index);
  }
  function productKey(url) {
    try {
      const parsed = new URL(url, location.href);
      const code = parsed.searchParams.get('goodscode') || parsed.searchParams.get('goodsCode');
      return code ? `goodscode:${code}` : parsed.href.split('#')[0];
    } catch { return String(url || '').split('#')[0]; }
  }
  function uniqueRoots() {
    const selected = [...document.querySelectorAll(ITEM_SELECTORS.join(','))];
    const anchors = [...document.querySelectorAll(PRODUCT_LINKS)].filter(a => /gmarket|goodscode|\/Item\?/i.test(a.href || ''));
    const inferred = anchors.map(inferredRoot).filter(Boolean);
    const candidates = [...inferred, ...selected].filter(B.visible);
    const byProduct = new Map();
    for (const root of candidates) {
      const anchor = root.matches?.(PRODUCT_LINKS) ? root : root.querySelector?.(PRODUCT_LINKS);
      const key = productKey(anchor?.href) || anchor?.textContent?.trim();
      if (!key) continue;
      if (!byProduct.has(key)) byProduct.set(key, root);
    }
    return [...byProduct.values()];
  }
  function checked(root) {
    const checkbox = root.querySelector('input[type="checkbox"]');
    return !checkbox || checkbox.checked;
  }
  function optionRow(root, control) {
    let node = control;
    for (let depth = 0; node && node !== root && depth < 8; depth++, node = node.parentElement) {
      const text = node.innerText || node.textContent || '';
      if (/\d[\d,]*\s*원/.test(text) && quantityControls(node).length === 1) return node;
    }
    return root;
  }
  function itemName(root) {
    const productAnchors = [...root.querySelectorAll(PRODUCT_LINKS)];
    const nameAnchor = productAnchors.find(anchor => anchor.textContent.trim().length >= 3);
    const rawName = B.text(root, NAME) || nameAnchor?.textContent.replace(/\s+/g, ' ').trim() || nameAnchor?.getAttribute('title') || '';
    return rawName.replace(/^\s*상품명\s*[:：]\s*/i, '').trim();
  }
  function extract(root, index, row = root, control = null, optionIndex = 0) {
    const name = itemName(root);
    const qtyRaw = control?.value || control?.getAttribute?.('data-value') || B.text(row, QTY);
    const quantity = B.quantity(qtyRaw || root.textContent);
    const priceRaw = B.text(row, TOTAL);
    let totalPrice = B.money(priceRaw);
    if (!totalPrice) {
      const prices = [...String(row.innerText || row.textContent).matchAll(/([\d,]+)\s*원/g)]
        .map(match => Number(match[1].replace(/,/g, ''))).filter(value => value > 0);
      totalPrice = prices.at(-1) || 0;
    }
    return {
      id: `gm-${Date.now()}-${index}-${optionIndex}`,
      selected: checked(root),
      name,
      option: 'EA',
      quantity,
      totalPrice,
      unitPrice: quantity ? Math.round(totalPrice / quantity) : 0,
      source: 'G마켓',
      url: root.querySelector(NAME.join(','))?.href || location.href
    };
  }
  function extractRoot(root, index) {
    const controls = quantityControls(root);
    if (controls.length <= 1) return [extract(root, index, root, controls[0], 0)];
    return controls.map((control, optionIndex) => {
      const row = optionRow(root, control);
      return extract(root, index, row, control, optionIndex);
    });
  }
  function shippingItems() {
    const rows = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode())) {
      const label = String(textNode.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (!/^배송비(?:$|\s|[|:：])/i.test(label)) continue;
      let node = textNode.parentElement;
      for (let depth = 0; node && depth < 7; depth++, node = node.parentElement) {
        const text = node.innerText || node.textContent || '';
        if (B.visible(node) && /\d[\d,]*\s*원/.test(text)) {
          rows.add(node);
          break;
        }
      }
    }
    const candidates = [...rows].map((row, index) => {
      const rowText = String(row.innerText || row.textContent);
      // 배송 조건 금액은 청구 배송비가 아니다.
      // 예: "50,000원 이상 구매 시 무료 무료배송" -> 0원
      //     "300,000원 이상 구매 시 무료 3,000원" -> 3,000원
      const withoutFreeThreshold = rowText.replace(
        /[\d,]+\s*원\s*이상\s*(?:구매|결제)?\s*시\s*무료(?:배송)?/gi,
        ' '
      );
      const prices = [...withoutFreeThreshold.matchAll(/([\d,]+)\s*원/g)]
        .map(match => Number(match[1].replace(/,/g, ''))).filter(value => value >= 0);
      const totalPrice = prices.at(-1) || 0;
      let selected = true;
      let group = row.parentElement;
      for (let depth = 0; group && depth < 8; depth++, group = group.parentElement) {
        const productLinks = group.querySelectorAll?.(PRODUCT_LINKS).length || 0;
        const checkboxes = [...group.querySelectorAll?.('input[type="checkbox"]') || []].filter(B.visible);
        if (productLinks > 0 && checkboxes.length > 0) {
          selected = checkboxes.some(checkbox => checkbox.checked);
          break;
        }
      }
      return { detailed: /(이상\s*(?:구매|결제)?\s*시\s*무료|조건부\s*무료|무료배송\s*조건)/.test(rowText), item: {
        id: `gm-shipping-${Date.now()}-${index}`,
        selected,
        name: '배송비',
        option: '',
        quantity: 1,
        totalPrice,
        unitPrice: totalPrice,
        source: 'G마켓',
        url: location.href
      }};
    });
    // 장바구니에는 실제 판매자별 배송비 외에도 상품 카드 하단 요약과
    // 오른쪽 전체 결제 요약이 반복 표시된다. 상세 배송 조건 행이 있으면
    // 그 행만 사용하여 요약 금액과 전체 배송비가 중복 품목이 되지 않게 한다.
    const preferred = candidates.some(candidate => candidate.detailed)
      ? candidates.filter(candidate => candidate.detailed)
      : candidates;
    return preferred.map(candidate => candidate.item).filter(item => item.totalPrice > 0);
  }
  function isRealProduct(item) {
    const compact = String(item.name || '').replace(/\s+/g, '');
    if (!compact) return false;
    const promotionOnly = /^(최저가|쿠폰적용가|할인적용가|할인가|쿠폰할인가|혜택가)/.test(compact);
    const priceLabelOnly = /^(판매가|상품금액|구매금액|총상품금액)/.test(compact);
    return !promotionOnly && !priceLabelOnly && item.totalPrice > 0;
  }
  window.ShopExtractors = window.ShopExtractors || {};
  window.ShopExtractors.gmarket = {
    matches: host => /(^|\.)gmarket\.(co\.kr|com)$/i.test(host),
    extract() {
      const roots = uniqueRoots();
      const candidates = roots.flatMap(extractRoot);
      const productItems = candidates.filter(isRealProduct);
      const deliveryItems = shippingItems();
      const items = [...productItems, ...deliveryItems];
      return {
        mall: 'G마켓', pageUrl: location.href, extractedAt: new Date().toISOString(), items,
        detectedRoots: roots.length, detectedLinks: document.querySelectorAll(PRODUCT_LINKS).length,
        namedItems: candidates.filter(item => item.name).length,
        pricedItems: candidates.filter(item => item.totalPrice > 0).length,
        shippingItems: deliveryItems.length
      };
    }
  };
})();
