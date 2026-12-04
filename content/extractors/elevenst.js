(function () {
  const B = window.CartExtractorBase;
  const PRODUCT_LINKS = '.prd_name > a[href*="11st.co.kr/products/"],a[data-log-body][name][href*="11st.co.kr/products/"]';
  const QTY = 'input.input_count_modify,input[name^="qty_"],button.btn_count_modify';
  const PRICE = '[id^="price_box_"][id$="_sale_price"] i.number,[id^="price_box_"][id$="_sale_price"] .number,.total_price i.number';
  const UNVERIFIED_KEY = '11st-unverified';
  // P2C-C1: 장바구니 행을 상품 링크와 독립적으로 세는 근거(행마다 하나인 수량 입력란). 버튼만 있는 행은 셀 수 없다.
  const ROW_CONTROLS = 'input.input_count_modify,input[name^="qty_"]';
  // P2CR-C1: 장바구니 행 컨테이너. 상품 링크·수량 입력란이 없는 판독 실패 행도 세기 위해 행 자체를 독립 근거로 센다.
  // G0 사용자 점검(2026-12-04): 실제 11번가 장바구니의 상품 한 줄 = li.s_cart_prd(7행 — 안에 상품 링크 7·금액 7, 중첩 0). '.prd_item' 은 실제 0개 —
  //  합성 fixture 호환으로 함께 둔다(두 선택자 모두 같은 규칙으로 각 행을 검증). div.c_order_count3 는 수량 하위 영역이라 행이 아니다(G0 C·D=0).
  const ROW_CONTAINER = '.prd_item,li.s_cart_prd';
  const OPTION = ['.option_txt', '.prd_option', '[class*="option"]', '[class*="selected"]', '[class*="variant"]', '[class*="choice"]'];

  function logBody(element) {
    try { return JSON.parse(element?.getAttribute('data-log-body') || '{}'); }
    catch { return {}; }
  }
  // 장바구니 줄 번호(basket_sequence). 상품 링크 → 같은 영역의 수량 요소 순으로 읽고, 없으면 null(추측하지 않음).
  function basketSequence(link, root = inferredRoot(link)) {
    const data = logBody(link);
    if (data.basket_sequence) return String(data.basket_sequence);
    const qtyData = logBody(root?.querySelector(QTY));
    return qtyData.basket_sequence ? String(qtyData.basket_sequence) : null;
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
  // 장바구니 줄 단위로 고유화한다. 줄 번호가 있으면 줄 번호로, 없으면 링크가 속한 영역 요소로 구분한다
  // (P2-2c: 같은 상품 링크 주소라도 다른 줄·다른 판매자 영역이면 합치지 않음).
  function uniqueRoots() {
    const byLine = new Map();
    for (const link of document.querySelectorAll(PRODUCT_LINKS)) {
      const root = inferredRoot(link);
      const sequence = basketSequence(link, root);
      const key = sequence ? `basket:${sequence}` : root;
      if (!byLine.has(key)) byLine.set(key, { root, link, sequence });
    }
    const entries = [...byLine.values()];
    // 같은 영역을 줄 번호 있는 링크와 없는 링크가 함께 가리키면 한 줄로 본다.
    return entries.filter((entry, index) => B.visible(entry.root)
      && !entries.some((other, j) => j < index && other.root === entry.root));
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
  // P2-2c 식별 정보(§13-4). DOM 에서 읽은 값만 쓰고, 없으면 null + evidence 'none'.
  function originOf(item, link, sequence) {
    const href = String(link.href || '');
    const number = href.match(/11st\.co\.kr\/products\/(\d+)/)?.[1];
    const product = number ? { product: `products:${number}`, productEvidence: 'products-path' }
      : href ? { product: `url:${href.split('#')[0]}`, productEvidence: 'url' } : { product: null, productEvidence: 'none' };
    const seller = item.sellerKey && item.sellerKey !== UNVERIFIED_KEY ? { seller: `price_box:${item.sellerKey}`, sellerEvidence: 'price_box' } : { seller: null, sellerEvidence: 'none' };
    const line = sequence ? { line: `basket:${sequence}`, lineEvidence: 'basket_sequence' } : { line: null, lineEvidence: 'none' };
    const confidence = !product.product ? 'low' : line.line ? 'high' : 'medium';
    return { v: 1, mall: '11번가', ...seller, ...product, variant: item.optionText || '', ...line, occ: 0, confidence };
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
    item.origin = originOf(item, link, entry.sequence);
    item.extracted = B.extractedOf(item);
    return item;
  }
  function shippingItem(key, parsed, selectedFlag, index, group) {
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
      shipping: { status: parsed.status, sellerKey: key, evidence: parsed.evidence, group }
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
      // P2-2c 배송 그룹 식별 근거(§13-18): 판매자 키 + 그 판매자 상품 origin 키 + 근거 종류.
      const hasFeeElement = key !== UNVERIFIED_KEY && feeElements.some(element => element.id === `delivery_fee_sum_${key}`);
      const group = {
        v: 1, mall: '11번가',
        seller: key === UNVERIFIED_KEY ? null : `price_box:${key}`,
        sellerEvidence: key === UNVERIFIED_KEY ? 'none' : hasFeeElement ? 'delivery_fee_sum' : 'price_box',
        members: products.filter(item => item.sellerKey === key).map(item => B.memberKey(item.origin)).sort(),
        memberEvidence: key === UNVERIFIED_KEY ? 'unverified' : hasFeeElement ? 'delivery_fee_sum' : 'no-fee-element'
      };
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
      groups[groups.length - 1].item = shippingItem(key, parsed, sellerSelected, index, group);
    });
    return groups;
  }

  // P2-2c 추출 완전성 근거(§13-5). 정책 판단은 하지 않는다.
  //  P2C-C1: cards 는 품목 영역(roots)을 재사용하지 않고 화면의 수량 입력란 수로 독립 계수한다.
  //   - 어느 품목 영역에도 속하지 않는 수량 입력란 = 추출기가 인식하지 못한 장바구니 행 → unread
  //   - 수량 입력란이 없거나 수량 입력란 없는 품목 영역이 있으면 행 수 근거 부족(rowEvidence 'insufficient') → complete=false
  //  mergedCards = 한 영역에 줄 번호 또는 수량 입력란이 둘 이상 섞인 경우의 수
  //  P2CR-C1: cards 는 행 컨테이너(ROW_CONTAINER) 수. 품목 영역이 없는 행 컨테이너 → unread(인식하지 못한 행).
  //   행 컨테이너가 없거나 행 컨테이너 밖에서 읽힌 품목 영역이 있으면 컨테이너 경계를 신뢰할 수 없어 rowEvidence 'insufficient'.
  //  P2CR2-C1-NEST: 행 컨테이너 안에 다른 행 컨테이너가 있으면(중첩 행·행 클래스가 붙은 판매자 묶음 등) 어느 것이 실제 행인지
  //   확인할 수 없으므로 rowEvidence 'insufficient'(unread 사유 기록) — 신뢰할 수 있는 행 경계 없이 완전 판독을 허용하지 않는다.
  function coverageOf(roots, candidates, products) {
    const links = [...document.querySelectorAll(PRODUCT_LINKS)].filter(B.visible);
    const unread = candidates.filter(item => !(item.name && item.totalPrice > 0))
      .map(item => ({ reason: item.name ? '가격을 읽지 못함' : '품명을 읽지 못함' }));
    for (const link of links) if (!roots.some(entry => entry.root.contains(link))) unread.push({ reason: '품목 영역으로 읽지 못한 링크' });
    for (const item of products) if (!item.origin.product) unread.push({ reason: '상품 식별값(상품 링크)을 읽지 못함' });
    const rowControls = [...document.querySelectorAll(ROW_CONTROLS)].filter(B.visible);
    for (const control of rowControls) if (!roots.some(entry => entry.root.contains(control))) unread.push({ reason: '추출기가 인식하지 못한 장바구니 행' });
    // 숨김 행(fail-closed): 화면에 보이지 않는 행 컨테이너 안에 상품 링크가 있으면 조용히 빼지 않고 완전 판독을 막는다.
    for (const hidden of [...document.querySelectorAll(ROW_CONTAINER)].filter(container => !B.visible(container))) {
      if (hidden.querySelector(PRODUCT_LINKS)) unread.push({ reason: '화면에 보이지 않는 장바구니 행' });
    }
    const allContainers = [...document.querySelectorAll(ROW_CONTAINER)].filter(B.visible);
    const containers = allContainers.filter(container => !allContainers.some(other => other !== container && container.contains(other)));
    const nestedContainers = allContainers.length - containers.length;
    if (nestedContainers) unread.push({ reason: '행 컨테이너가 중첩되어 행 경계를 확인할 수 없음' });
    // 행 결속(2026-12-04): 행 컨테이너가 품목 영역(링크·수량·금액)을 감쌀 때만 그 행의 근거로 본다. 품목 영역이 컨테이너를 감싸는 경우
    //  (예: 수량 칸만 감싼 요소)는 행 경계가 아니므로 근거로 보지 않는다 → 그 품목은 행 밖으로 판정되어 complete:false.
    const overlaps = (container, entry) => container.contains(entry.root);
    let containerMerged = 0;
    for (const container of containers) {
      const inside = roots.filter(entry => overlaps(container, entry)).length;
      if (!inside) unread.push({ reason: '추출기가 인식하지 못한 장바구니 행' });
      containerMerged += Math.max(0, inside - 1);
    }
    const containerEvidence = containers.length > 0 && nestedContainers === 0 && roots.every(entry => containers.some(container => overlaps(container, entry)));
    const rowEvidence = containerEvidence && rowControls.length > 0 && roots.every(entry => entry.root.querySelector(ROW_CONTROLS)) ? 'quantity-controls' : 'insufficient';
    const mergedCards = containerMerged + roots.reduce((sum, entry) => {
      const sequences = new Set([...entry.root.querySelectorAll(PRODUCT_LINKS)].map(link => basketSequence(link, entry.root)).filter(Boolean));
      const controls = entry.root.querySelectorAll(ROW_CONTROLS).length;
      return sum + Math.max(0, sequences.size - 1, controls - 1);
    }, 0);
    const complete = links.length > 0 && unread.length === 0 && mergedCards === 0 && products.length > 0
      && rowEvidence === 'quantity-controls' && products.every(item => item.origin.confidence !== 'low');
    return {
      links: links.length, cards: containers.length, roots: roots.length, items: products.length,
      excluded: [], unread, mergedCards, rowEvidence, rowControls: rowControls.length, rowContainers: containers.length, nestedContainers, complete,
      products: products.map(item => ({ key: B.originKey(item.origin), selected: item.selected }))
    };
  }
  window.ShopExtractors = window.ShopExtractors || {};
  window.ShopExtractors.elevenst = {
    matches: host => /(^|\.)11st\.co\.kr$/i.test(host),
    extract() {
      const roots = uniqueRoots();
      const candidates = roots.map(productItem);
      const products = candidates.filter(item => item.name && item.totalPrice > 0);
      B.assignOcc(products);
      const groups = shippingItems(products);
      const delivery = groups.map(group => group.item).filter(Boolean);
      return {
        mall: '11번가', pageUrl: location.href, extractedAt: new Date().toISOString(),
        items: [...products, ...delivery], detectedRoots: roots.length,
        detectedLinks: document.querySelectorAll(PRODUCT_LINKS).length,
        namedItems: products.filter(item => item.name).length,
        pricedItems: products.filter(item => item.totalPrice > 0).length,
        shippingItems: delivery.length,
        shippingGroups: groups.map(({ sellerKey, status, amount, selected }) => ({ sellerKey, status, amount, selected })),
        coverage: coverageOf(roots, candidates, products)
      };
    }
  };
})();
