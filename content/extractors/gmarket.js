(function () {
  const B = window.CartExtractorBase;
  const ITEM_SELECTORS = [
    'li.cart--basket_item', '.box__item-container', '.cart_item', '.cart-list__item',
    '.box__item', '.box__item-info', '[data-goodscode]', '[data-montelena-goodscode]',
    '[class*="cart-item"]', '[class*="basket-item"]', 'tr[class*="cart"]'
  ];
  const PRODUCT_LINKS = 'a[href*="goodscode" i],a[href*="item.gmarket" i],a[href*="/Item?" i]';
  const NAME = ['.link__item', '.box__item-title a', '.item_name a', '.item-name a', '[class*="item-name"] a', '[class*="item_name"] a', PRODUCT_LINKS];
  const OPTION = ['.box__option', '.item_option', '.item-option', '[class*="option"] .text', '[class*="option"]', '[class*="selected"]', '[class*="variant"]', '[class*="choice"]'];
  const QTY = ['input.text__count', 'input[class*="count"]', 'input[name*="quantity"]', 'input[class*="quantity"]', 'input[class*="qty"]', 'select[name*="quantity"]', '[class*="quantity"] input', '[class*="count"] input', '[class*="quantity"]'];
  const TOTAL = ['.box__price-total .text__value', '.box__price-seller .text__value', '.item_price .price', '.item-price', '.price_end', '[class*="total-price"]', '[class*="price"] .text__value', '[class*="price"] strong', '[class*="price"]'];
  const QTY_CONTROLS = 'input.text__count,input[class*="count"],input[name*="quantity"],input[class*="quantity"],input[class*="qty"],select[name*="quantity"],[class*="quantity"] input,[class*="count"] input';
  const UNVERIFIED_KEY = 'gm-unverified';
  // P2-2c: 상품 카드 경계. 상품 링크 또는 수량 입력란을 가진 가장 안쪽 카드형 요소(ITEM_SELECTORS·LI·TR)를 카드 하나로 본다.
  // P2C-C1: 상품 링크 형식을 인식하지 못한 카드도 수량 입력란으로 행을 세어, 다른 카드와 합치거나 놓치지 않는다.
  const CARD = [...ITEM_SELECTORS, 'li', 'tr'].join(',');
  function innermostCards(node) {
    const all = [...(node.matches?.(CARD) ? [node] : []), ...(node.querySelectorAll?.(CARD) || [])]
      .filter(card => card.querySelector?.(PRODUCT_LINKS) || card.matches?.(PRODUCT_LINKS) || card.querySelector?.(QTY_CONTROLS));
    return all.filter(card => !all.some(other => other !== card && card.contains(other)));
  }
  const cardOf = (link, cards) => cards.find(card => card.contains(link)) || null;
  // P2CR2-C1-NEST: 알려진 카드 클래스(ITEM_SELECTORS 의 클래스 선택자) 요소 안에 같은 클래스 요소가 있으면 카드가 중첩된 것이다.
  // 어느 것이 실제 행인지 확인할 수 없으므로 행 경계 근거가 부족하다고 본다(일반 li·tr 목록은 대상 아님).
  const CARD_CLASSES = ITEM_SELECTORS.map(selector => selector.match(/^[a-z]*\.([\w-]+)$/i)?.[1]).filter(Boolean);
  function nestedCardCount(root) {
    let count = 0;
    for (const cls of CARD_CLASSES) {
      for (const card of root.querySelectorAll(`.${cls}`)) if (B.visible(card) && card.querySelector(`.${cls}`)) count++;
    }
    return count;
  }

  function inferredRoot(anchor) {
    let node = anchor;
    let fallback = null;
    let singleOptionRoot = null;
    for (let depth = 0; node && depth < 12; depth++, node = node.parentElement) {
      // P2-2c(NEW-H1): 상품 카드 두 개 이상을 감싸는 영역으로는 올라가지 않는다(같은 goodscode 카드가 합쳐져 품명이 섞임).
      if (node !== anchor && innermostCards(node).length > 1) break;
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
    // P2-2c(NEW-H1): 같은 상품 키라도 서로 겹치지 않는 영역(다른 카드)은 따로 둔다. 같은 카드를 가리키는 겹치는 후보만 합친다.
    const byProduct = new Map();
    const kept = [];
    for (const root of candidates) {
      const anchor = root.matches?.(PRODUCT_LINKS) ? root : root.querySelector?.(PRODUCT_LINKS);
      const key = productKey(anchor?.href) || anchor?.textContent?.trim();
      if (!key) continue;
      const same = byProduct.get(key) || [];
      if (same.some(other => other === root || other.contains(root) || root.contains(other))) continue;
      same.push(root);
      byProduct.set(key, same);
      kept.push(root);
    }
    return kept;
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
  function extract(root, index, row = root, control = null, optionIndex = 0, optionScope = row) {
    const name = itemName(root);
    // 수량은 입력란 값 → 명확한 수량 표시 순으로만 읽는다.
    // 상품명·가격의 숫자로 추정하지 않으며 확인되지 않으면 unknown 으로 남긴다.
    const qtyRaw = control?.value || control?.getAttribute?.('data-value') || B.text(row, QTY);
    const quantity = B.quantity(qtyRaw);
    const priceRaw = B.text(row, TOTAL);
    let totalPrice = B.money(priceRaw);
    if (!totalPrice) {
      const prices = [...String(row.innerText || row.textContent).matchAll(/([\d,]+)\s*원/g)]
        .map(match => Number(match[1].replace(/,/g, ''))).filter(value => value > 0);
      totalPrice = prices.at(-1) || 0;
    }
    const item = {
      id: `gm-${Date.now()}-${index}-${optionIndex}`,
      selected: checked(root),
      name,
      option: 'EA',
      quantity: quantity || 0,
      totalPrice,
      unitPrice: quantity ? Math.round(totalPrice / quantity) : 0,
      source: 'G마켓',
      url: root.querySelector(NAME.join(','))?.href || location.href,
      rootId: index
    };
    item.productHref = root.querySelector(PRODUCT_LINKS)?.href || '';
    if (!quantity) item.quantityStatus = 'unknown';
    // P2-1: 옵션 원문은 이 품목의 행(옵션별 행 또는 상품 영역)에 옵션으로 표시된 글자만 읽는다.
    // 옵션별 행을 찾지 못해 상품 전체 영역을 쓰는 경우(optionScope = null)에는 다른 옵션의 글자가 섞이므로 읽지 않는다.
    const option = optionScope ? B.optionText(optionScope, OPTION, { exclude: PRODUCT_LINKS }) : '';
    if (option) item.optionText = option;
    return item;
  }
  function extractRoot(root, index) {
    const controls = quantityControls(root);
    if (controls.length <= 1) return [extract(root, index, root, controls[0], 0, root)];
    return controls.map((control, optionIndex) => {
      const row = optionRow(root, control);
      return extract(root, index, row, control, optionIndex, row === root ? null : row);
    });
  }

  // ---- 배송비 ---------------------------------------------------------------
  // 1) "배송비"/"무료배송"/"묶음배송" 라벨 텍스트 노드에서 출발해 금액 또는 "무료"가
  //    처음 나타나는 가장 가까운 조상 요소를 배송비 행으로 본다.
  //    라벨이 문장 중간에 오는 경우("5만원 이상 구매 시 무료 / 배송비 2,500원")도 인식한다.
  const SHIPPING_LABEL = /(?:^|[\s|/·,(])(?:묶음\s*)?배송비(?:$|[\s|:：(])|무료\s*배송|배송\s*무료|조건부\s*무료|묶음\s*배송|원\s*(?:이상|초과)[^\d]{0,12}무료/i;
  function shippingRows() {
    const rows = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode())) {
      const label = String(textNode.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (!SHIPPING_LABEL.test(label)) continue;
      let node = textNode.parentElement;
      for (let depth = 0; node && node !== document.body && depth < 7; depth++, node = node.parentElement) {
        if (!B.visible(node)) break;
        // 상품 링크를 포함하는 영역(상품 카드·판매자 묶음 전체)은 배송비 행이 아니다.
        // 금액 없는 "묶음배송" 표시에서 올라가다 상품 가격까지 섞인 영역을 행으로 잡지 않게 한다.
        if (node.matches?.(PRODUCT_LINKS) || node.querySelector?.(PRODUCT_LINKS)) break;
        const text = node.innerText || node.textContent || '';
        if (/\d[\d,]*\s*원/.test(text) || /무료/.test(text)) { rows.add(node); break; }
      }
    }
    return [...rows];
  }
  // 2) 각 행이 어느 상품(들)을 담당하는지: 행을 포함하는 가장 가까운 "상품 영역을 포함하는" 조상의
  //    하위 상품 집합(coverage). 상품 카드 안의 행(inside)과 판매자/전체 영역의 행(outside)을 구분한다.
  //    상품은 배열 위치가 아니라 안정 식별자(entry.id = uniqueRoots() 기준 원본 인덱스)로만 가리킨다.
  //    가격 0원·프로모션 행이 제외되면 entries 의 배열 위치와 id 가 달라지므로 둘을 섞으면 안 된다.
  function describeRow(row, entries) {
    const insideEntry = entries.find(entry => entry.root.contains(row));
    let group = row;
    while (group && !entries.some(entry => group.contains(entry.root))) group = group.parentElement;
    const coverage = group ? entries.filter(entry => group.contains(entry.root)).map(entry => entry.id) : [];
    let groupDepth = 0;
    for (let node = group; node; node = node.parentElement) groupDepth++;
    const text = String(row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim();
    const parsed = B.parseShipping(text);
    return { row, text, inside: insideEntry ? insideEntry.id : null, coverage, key: coverage.join(','), groupDepth, parsed };
  }
  const isSubset = (a, b) => a.length < b.length && a.every(value => b.includes(value));
  function betterRow(a, b) {
    // 같은 상품 집합을 담당하는 행이 여러 개면: 판정이 확실한 행 > 더 안쪽(판매자 영역) 행
    const score = entry => (entry.parsed.status !== 'unknown' ? 1000 : 0) + entry.groupDepth;
    return score(b) > score(a) ? b : a;
  }
  // P1-R08 / P1-R4: 같은 상품 집합을 담당하는 행들에서 배송 정책 문구와 청구액 표시를 판정한다.
  //  - 정책 문구(조건금액·조건부 무료·지역 추가요금·정책/예시/안내/기준/예상/참고 문맥)가 하나라도 있으면
  //    그 배송 그룹의 청구액은 확정하지 않는다(unknown). "선택상품 N개 · 배송비 합계" 같은 표시도 정책 예시에
  //    똑같이 나타날 수 있고(Codex 반례), 실제 G마켓 DOM 에서 청구액 영역을 구분할 근거를 확보하지 못했기 때문이다.
  //    CSS 클래스명·id·선택 수 일치 같은 추측 근거는 쓰지 않는다.
  //  - 갱신 중(aria-busy="true") 영역 안의 금액은 갱신 전 값일 수 있으므로 unknown.
  //  - 정책 문구가 없으면 기존처럼 가장 확실한 행(조건 없는 "배송비 3,000원", "배송비 무료" 등)을 사용한다.
  const isBusy = row => {
    for (let node = row; node && node !== document.body; node = node.parentElement) {
      if (node.getAttribute?.('aria-busy') === 'true') return true;
    }
    return false;
  };
  function resolveRows(rows) {
    const pick = list => list.reduce((a, b) => betterRow(a, b));
    const marked = rows.map(row => !row.parsed.policy && row.parsed.status !== 'unknown' && isBusy(row.row)
      ? { ...row, parsed: { status: 'unknown', amount: 0, evidence: '배송비 표시가 갱신 중(aria-busy)이라 갱신 전 값일 수 있음' } }
      : row);
    const policies = marked.filter(row => row.parsed.policy);
    if (!policies.length) return pick(marked);
    const known = marked.filter(row => !row.parsed.policy && row.parsed.status !== 'unknown');
    if (!known.length) return pick(policies);
    const plain = pick(known);
    return { ...plain, parsed: { status: 'unknown', amount: 0, policy: true, evidence: `정책 문구가 함께 있어 청구액 미확인: ${plain.parsed.evidence}`.slice(0, 80) } };
  }
  function resolveByKey(rows, keyOf, coverageOf, byId) {
    const lists = new Map();
    for (const row of rows) {
      const key = keyOf(row);
      if (!lists.has(key)) lists.set(key, []);
      lists.get(key).push(row);
    }
    return [...lists.values()].map(list => ({ ...resolveRows(list), texts: list.map(row => row.text).join(' ') }));
  }
  // 카드 하단 배송비(P1-R04)
  //  상품 카드마다 배송비가 표시될 때, 그 금액이 상품별인지 판매자(묶음) 단위인지를 판단할 근거를 찾는다.
  //   - 판매자 근거: 카드 바깥 조상의 판매자/배송그룹 data 속성, 또는 seller/shop/bundle 클래스 묶음 요소
  //     (장바구니 전체를 감싸는 요소는 판매자 근거로 보지 않는다)
  //   - 묶음 근거: 카드 행 또는 판매자 묶음의 상품 외 문구에 "묶음배송"
  //   - 개별 근거: 모든 카드 행에 "개별배송"/"상품별 배송비"
  //  같은 판매자 + 묶음 근거 + 같은 금액 → 1회 계산. 개별 근거 → 카드별로 각각.
  //  그 외(판매자 구분 불가, 묶음/개별 불명, 금액 불일치)는 금액이 같아도 합치지 않고 unknown 1건으로 묶는다.
  const SELLER_ATTR = /^data-(?:seller|shop|store|minishop|bundle|delivery-?group|ship-?group)/i;
  const SELLER_CLASS = /seller|shop|store|bundle|delivery[-_]?group|ship[-_]?group/i;
  // "묶음배송 불가/안됨/제외"는 묶음 근거가 아니라 개별배송 근거다.
  const BUNDLE_TEXT = /묶음\s*배송(?!\s*(?:불가|안\s*됨|제외|미적용))|합\s*배송/;
  const PER_ITEM_TEXT = /개별\s*배송|상품별\s*배송|묶음\s*배송\s*(?:불가|안\s*됨|제외|미적용)/;
  const won = value => `${Number(value).toLocaleString('ko-KR')}원`;
  function sellerAnchor(entry, entries) {
    for (let node = entry.root.parentElement; node && node !== document.body; node = node.parentElement) {
      const attr = [...(node.attributes || [])].find(item => SELLER_ATTR.test(item.name) && item.value.trim());
      if (attr) return { key: `attr:${attr.name}=${attr.value.trim()}`, node };
      const className = typeof node.className === 'string' ? node.className : '';
      if (SELLER_CLASS.test(className)) {
        const wrapsAll = entries.length > 1 && entries.every(other => node.contains(other.root));
        return wrapsAll ? null : { key: node, node };
      }
    }
    return null;
  }
  function ownText(node, entries) {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let out = '';
    let textNode;
    while ((textNode = walker.nextNode())) {
      if (!entries.some(entry => entry.root.contains(textNode))) out += ` ${textNode.nodeValue}`;
    }
    return out;
  }
  const fromRow = (row, coverage) => ({ coverage, status: row.parsed.status, amount: row.parsed.amount, evidence: row.parsed.evidence });
  function cardGroups(cardRows, entries, byId) {
    const buckets = new Map();
    for (const row of cardRows) {
      const anchor = sellerAnchor(byId.get(row.inside), entries);
      const key = anchor ? anchor.key : 'no-seller';
      if (!buckets.has(key)) buckets.set(key, { anchor, rows: [] });
      buckets.get(key).rows.push(row);
    }
    const groups = [];
    for (const { anchor, rows: bucketRows } of buckets.values()) {
      // P1-R09: 개별배송 상품을 먼저 각각의 배송 그룹으로 분리하고, 남은 상품에만 묶음배송 규칙을 적용한다.
      // 같은 판매자라도 개별배송과 묶음배송을 합치지 않는다.
      const perItem = bucketRows.filter(row => PER_ITEM_TEXT.test(row.text));
      perItem.forEach(row => groups.push({ ...fromRow(row, [row.inside]), perItem: true }));
      const rows = bucketRows.filter(row => !perItem.includes(row));
      if (!rows.length) continue;
      const ids = rows.map(row => row.inside);
      const bundle = Boolean(anchor) && (rows.some(row => BUNDLE_TEXT.test(row.text)) || BUNDLE_TEXT.test(ownText(anchor.node, entries)));
      if (rows.length === 1) { groups.push({ ...fromRow(rows[0], ids), bundle }); continue; }
      const parsed = rows.map(row => row.parsed);
      if (parsed.every(item => item.status === 'free')) {
        groups.push({ coverage: ids, status: 'free', amount: 0, evidence: `카드 ${rows.length}개 모두 무료배송 표시` });
        continue;
      }
      const amounts = [...new Set(parsed.map(item => item.amount))];
      if (bundle && parsed.every(item => item.status === 'paid') && amounts.length === 1) {
        groups.push({ coverage: ids, status: 'paid', amount: amounts[0], bundle: true, evidence: `묶음배송: 카드 ${rows.length}개 ${won(amounts[0])} → 1회` });
        continue;
      }
      const shown = parsed.map(item => item.status === 'paid' ? won(item.amount) : item.status === 'free' ? '무료' : '미확인').join(', ');
      const reason = !anchor ? '판매자 구분 불가' : bundle ? '묶음배송 금액 불일치' : '묶음·개별 배송 여부 불명';
      groups.push({ coverage: ids, status: 'unknown', amount: 0, evidence: `${reason} — 카드별 ${shown}`.slice(0, 80) });
    }
    return groups;
  }
  // P1-R11: 배송비 표시가 담당하는 상품 중 일부만 선택된 경우의 적용 범위 확인.
  //  표시 금액이 선택 상품만 반영한 값인지 DOM 으로 확인할 수 없으므로(동적 재계산 여부 미검증),
  //  - 같은 판매자 + 묶음배송 근거가 있는 1회 배송비는 선택 상품 수와 무관하므로 유지
  //  - 그 밖의 유료 금액(전체 합계, 판매자 구분 불가, 묶음 근거 없음)은 unknown 으로 바꾼다.
  //  무료·미확인은 그대로 둔다(일부만 선택해도 무료 표시를 유료로 바꿀 근거가 없음).
  function applySelectionScope(group, entries, byId) {
    const selected = group.coverage.filter(id => byId.get(id).selected);
    if (!selected.length || selected.length === group.coverage.length || group.status !== 'paid') return group;
    const anchors = group.coverage.map(id => sellerAnchor(byId.get(id), entries));
    const keys = new Set(anchors.map(anchor => anchor ? anchor.key : null));
    const singleSeller = keys.size === 1 && !keys.has(null);
    const bundle = singleSeller && (group.bundle || BUNDLE_TEXT.test(group.rowText || '') || BUNDLE_TEXT.test(ownText(anchors[0].node, entries)));
    if (bundle) return { ...group, evidence: `${group.evidence} · 묶음배송 1회(일부 상품만 선택)`.slice(0, 80) };
    return {
      ...group, status: 'unknown', amount: 0,
      evidence: `일부 상품만 선택(${selected.length}/${group.coverage.length}) — 표시 배송비 ${won(group.amount)}가 선택 상품 기준인지 확인 불가`.slice(0, 80)
    };
  }
  // 3) 판매자 그룹별 배송비 결정
  //   - 같은 coverage 행은 하나로 합침(판매자 영역 행 + 전체 요약 행 중복 제거)
  //   - 다른 행의 coverage 를 완전히 포함하는 행은 전체 결제 요약으로 보고 제외
  //   - outside 행으로 연결되지 않은 상품만 카드 하단(inside) 행을 사용 → cardGroups 로 판매자 단위 판정
  //   - 어느 행으로도 연결되지 않은 선택 상품은 unknown(확인 필요)으로 보고
  function shippingGroups(entries) {
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    const anySelected = ids => ids.some(id => byId.get(id).selected);
    const described = shippingRows().map(row => describeRow(row, entries)).filter(entry => entry.coverage.length);
    const outsideRows = resolveByKey(described.filter(item => item.inside === null), entry => entry.key, entry => entry.coverage, byId);
    const kept = outsideRows.filter(entry => !outsideRows.some(other => other !== entry && isSubset(other.coverage, entry.coverage)));
    const covered = new Set(kept.flatMap(entry => entry.coverage));
    const cardRows = resolveByKey(described.filter(item => item.inside !== null && !covered.has(item.inside)), entry => entry.inside, entry => [entry.inside], byId);
    cardRows.forEach(row => covered.add(row.inside));
    const groups = [...kept.map(entry => ({ ...fromRow(entry, entry.coverage), rowText: entry.texts, memberEvidence: 'seller-row' })), ...cardGroups(cardRows, entries, byId).map(group => ({ ...group, memberEvidence: 'card-row' }))]
      .map(group => applySelectionScope(group, entries, byId))
      .map((group, index) => ({ ...group, sellerKey: `gm-group-${index + 1}`, selected: anySelected(group.coverage) }));
    const uncovered = entries.filter(entry => !covered.has(entry.id)).map(entry => entry.id);
    if (uncovered.length) {
      groups.push({
        sellerKey: UNVERIFIED_KEY, coverage: uncovered, status: 'unknown', amount: 0,
        evidence: '배송비 표시를 찾지 못함', selected: anySelected(uncovered), memberEvidence: 'unverified'
      });
    }
    return groups;
  }
  function shippingItem(group, index) {
    const amount = group.status === 'paid' ? group.amount : 0;
    return {
      id: `gm-shipping-${Date.now()}-${index}`,
      selected: group.selected,
      name: '배송비',
      option: '',
      quantity: 1,
      totalPrice: amount,
      unitPrice: amount,
      source: 'G마켓',
      url: location.href,
      sellerKey: group.sellerKey,
      shipping: { status: group.status, sellerKey: group.sellerKey, evidence: group.evidence, group: group.identity }
    };
  }
  function isRealProduct(item) {
    const compact = String(item.name || '').replace(/\s+/g, '');
    if (!compact) return false;
    const promotionOnly = /^(최저가|쿠폰적용가|할인적용가|할인가|쿠폰할인가|혜택가)/.test(compact);
    const priceLabelOnly = /^(판매가|상품금액|구매금액|총상품금액)/.test(compact);
    return !promotionOnly && !priceLabelOnly && item.totalPrice > 0;
  }
  // P2-2c 추출 완전성 근거(§13-5). 정책 판단(적용·차단)은 하지 않고 근거만 낸다.
  //  links: 보이는 상품 링크 수 / cards: 상품 링크를 가진 가장 안쪽 카드 수 / roots: 품목을 만든 영역 수 / items: 상품 품목 수
  //  excluded: 명시 규칙으로 뺀 영역(가격·혜택 문구) / unread: 품명·가격·카드 경계를 읽지 못한 것
  //  mergedCards: 한 영역에 들어간 카드 수 - 1 의 합 / products: 선택 여부와 무관한 모든 상품의 originKey·선택 여부
  //  rowEvidence(P2C-C1): 행 수를 상품 링크와 독립적으로 셀 근거. 화면의 수량 입력란이 있고 모든 품목 영역에 수량 입력란이
  //    있으면 'quantity-controls', 아니면 'insufficient'(완전 판독으로 보지 않음). 어느 품목 영역에도 속하지 않는
  //    수량 입력란은 추출기가 인식하지 못한 장바구니 행이다(unread).
  function gmarketCoverage(roots, candidates, productItems) {
    const links = [...document.querySelectorAll(PRODUCT_LINKS)].filter(a => /gmarket|goodscode|\/Item\?/i.test(a.href || '') && B.visible(a));
    const cards = innermostCards(document.body).filter(B.visible);
    const excluded = [];
    const unread = [];
    for (const link of links) if (!cardOf(link, cards)) unread.push({ reason: '상품 카드 경계를 찾지 못함' });
    for (const card of cards) if (!roots.some(root => root.contains(card) || card.contains(root))) unread.push({ reason: '품목 영역으로 읽지 못한 카드' });
    // 상품 식별값(상품 링크)을 읽지 못한 품목도 '식별값을 읽지 못한 영역'(§13-5)이다.
    for (const item of productItems) if (!item.origin.product) unread.push({ reason: '상품 식별값(상품 링크)을 읽지 못함' });
    const rowControls = quantityControls(document.body);
    for (const control of rowControls) if (!roots.some(root => root.contains(control))) unread.push({ reason: '추출기가 인식하지 못한 장바구니 행' });
    const nestedCards = nestedCardCount(document.body);
    if (nestedCards) unread.push({ reason: '상품 카드가 중첩되어 행 경계를 확인할 수 없음' });
    const rowEvidence = nestedCards === 0 && rowControls.length > 0 && roots.every(root => quantityControls(root).length > 0) ? 'quantity-controls' : 'insufficient';
    const mergedCards = roots.reduce((sum, root) => sum + Math.max(0, cards.filter(card => root.contains(card)).length - 1), 0);
    for (const item of candidates) {
      if (isRealProduct(item)) continue;
      const compact = String(item.name || '').replace(/\s+/g, '');
      if (compact && /^(최저가|쿠폰적용가|할인적용가|할인가|쿠폰할인가|혜택가|판매가|상품금액|구매금액|총상품금액)/.test(compact)) excluded.push({ reason: '가격·혜택 문구 영역' });
      else unread.push({ reason: compact ? '가격을 읽지 못함' : '품명을 읽지 못함' });
    }
    const complete = links.length > 0 && unread.length === 0 && mergedCards === 0 && productItems.length > 0
      && rowEvidence === 'quantity-controls' && productItems.every(item => item.origin.confidence !== 'low');
    return {
      links: links.length, cards: cards.length, roots: roots.length, items: productItems.length,
      excluded, unread, mergedCards, rowEvidence, rowControls: rowControls.length, nestedCards, complete,
      products: productItems.map(item => ({ key: B.originKey(item.origin), selected: item.selected }))
    };
  }
  window.ShopExtractors = window.ShopExtractors || {};
  window.ShopExtractors.gmarket = {
    matches: host => /(^|\.)gmarket\.(co\.kr|com)$/i.test(host),
    extract() {
      const roots = uniqueRoots();
      const candidates = roots.flatMap(extractRoot);
      const productItems = candidates.filter(isRealProduct);
      // 실제 상품이 남은 장바구니 영역만 배송비 판정에 사용한다. id 는 원본 인덱스(안정 식별자).
      const entries = [...new Set(productItems.map(item => item.rootId))]
        .map(id => ({ id, root: roots[id], selected: checked(roots[id]) }));
      const groups = shippingGroups(entries);
      const sellerKeyById = new Map(groups.flatMap(group => group.coverage.map(id => [id, group.sellerKey])));
      // P2-2c 식별 정보(§13-4): 판매자 근거는 sellerAnchor() 의 속성값만. 배송 그룹 순번(gm-group-N)은 쓰지 않는다.
      const allEntries = roots.map(root => ({ root }));
      const sellerOf = id => {
        const anchor = sellerAnchor({ root: roots[id] }, allEntries);
        if (anchor && typeof anchor.key === 'string') return { seller: anchor.key, sellerEvidence: 'attr' };
        return { seller: null, sellerEvidence: anchor ? 'class' : 'none' };
      };
      productItems.forEach(item => {
        item.sellerKey = sellerKeyById.get(item.rootId) || UNVERIFIED_KEY;
        const key = item.productHref ? productKey(item.productHref) : '';
        const product = !key ? { product: null, productEvidence: 'none' }
          : key.startsWith('goodscode:') ? { product: key, productEvidence: 'goodscode' } : { product: `url:${key}`, productEvidence: 'url' };
        item.origin = {
          v: 1, mall: 'G마켓', ...sellerOf(item.rootId), ...product,
          variant: item.optionText || '', line: null, lineEvidence: 'none', occ: 0,
          confidence: product.productEvidence === 'goodscode' ? 'high' : product.productEvidence === 'url' ? 'medium' : 'low'
        };
        item.extracted = B.extractedOf(item);
      });
      candidates.forEach(item => { delete item.productHref; });
      B.assignOcc(productItems);
      // 배송 그룹 식별 근거(§13-18): 판매자 속성이 담당 상품 모두에서 같을 때만 seller, 구성 상품 origin 키, 근거 종류.
      groups.forEach(group => {
        const members = productItems.filter(item => group.coverage.includes(item.rootId));
        const sellers = [...new Set(group.coverage.map(id => sellerOf(id).seller))];
        const seller = group.memberEvidence !== 'unverified' && sellers.length === 1 && sellers[0] ? sellers[0] : null;
        group.identity = {
          v: 1, mall: 'G마켓', seller, sellerEvidence: seller ? 'attr' : 'none',
          members: members.map(item => B.memberKey(item.origin)).sort(),
          memberEvidence: group.memberEvidence
        };
      });
      const coverage = gmarketCoverage(roots, candidates, productItems);
      candidates.forEach(item => { delete item.rootId; });
      // 무료배송은 품목으로 만들지 않고, 유료(paid)·확인 필요(unknown)만 품목으로 만든다.
      const deliveryItems = groups.filter(group => group.status !== 'free').map(shippingItem);
      const items = [...productItems, ...deliveryItems];
      return {
        mall: 'G마켓', pageUrl: location.href, extractedAt: new Date().toISOString(), items,
        detectedRoots: roots.length, detectedLinks: document.querySelectorAll(PRODUCT_LINKS).length,
        namedItems: candidates.filter(item => item.name).length,
        pricedItems: candidates.filter(item => item.totalPrice > 0).length,
        shippingItems: deliveryItems.length,
        shippingGroups: groups.map(({ sellerKey, status, amount, selected, coverage }) => ({ sellerKey, status, amount, selected, products: coverage.length })),
        coverage
      };
    }
  };
})();
