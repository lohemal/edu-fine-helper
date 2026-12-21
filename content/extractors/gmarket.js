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
  // ==== G마켓 계약 v3.5 추출(첫 구현) ==========================================================================
  // 근거: gmarket-contract-design-v3.md (우선순위 §11 v3.5 > §10 > §9 > §8 > §7 > 본문), 사용자 수동 실측 3~5차.
  // 범위: 이 파일 안에서만 동작하는 별도 함수 extractContract(). 기존 extract()·content.js·팝업(G마켓 차단)·
  //       조정자·저장 형식·Excel 에 연결하지 않는다(저장 경로 미적용). 가상 장바구니 DOM 으로만 검증한다.
  // 원칙: 관측으로 확인된 구조만 성공 경로로 쓰고, 그 밖은 모두 판독 불가(unread) → 전체 S3(fail-closed).
  const GC = {
    scope: 'ol.basket_list_group',
    link: 'a[href*="goodscode" i]',
    qty: 'input.item_qty_count',
    // 장바구니 전용 제어(§9 ②): 보조 영역 안에 생기면 S3
    cartControls: 'input.item_qty_count,div.item_check input[type="checkbox"],dl.unit--item',
    // 상품 행 구조(§8 C1 "허용 경로 밖 상품 구조 = 0"): 미분류 영역이 이것 자체이거나 포함하면 S3(Codex H1)
    structure: 'dl.unit--item,div.item,li.order--idx,ul.order--list,input.item_qty_count,div.item_check input[type="checkbox"],dd.unit--item_desc',
    // "제어"(§10 미분류 자식 규칙): 상품 링크와 함께 이것이 있으면 S3
    anyControl: 'input,select,textarea,button,[role="checkbox"],[role="switch"],[role="radio"],[aria-pressed],[aria-checked],[aria-selected]',
    // 묶음 안 선택 요소(C6): 묶음 체크박스와 정확한 쿠폰 예외를 뺀 나머지가 있으면 그 묶음 unread
    selectLike: '[role="checkbox"],[role="switch"],[role="radio"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[aria-checked],[aria-selected],[aria-pressed],input[type="checkbox"],input[type="radio"]'
  };
  // C7(§7·§8·§10): 확인된 두 문구만 제외. 공백 정규화 후 정확히 일치해야 한다.
  const GC_STATUS = new Map([
    ['판매 종료', 'soldout'],
    ['옵션 정보/재고가 변경되어 주문할 수 없습니다. 다시 장바구니에 담아주세요.', 'unorderable-option-changed']
  ]);
  // 구매 가능 줄에 나타나면 안 되는 상태 표현(품절·일시품절 등은 구조 미확인 → unread)
  const GC_STATE_WORDS = /품절|판매\s*종료|판매\s*중지|주문할\s*수\s*없|주문\s*불가|구매\s*불가/;
  const GC_KNOWN_CASE = new Set(['case_soldout', 'case_nooption']);
  const GC_REASONS = {
    scope: '장바구니 범위(ol.basket_list_group)를 하나로 확인하지 못함',
    'no-rows': '상품 줄을 찾지 못함',
    'unknown-scope-child': '장바구니 목록 안에 처음 보는 상품 영역',
    'guide-control': '안내 항목 안에 장바구니 제어',
    'outside-path': '정해진 경로 밖의 상품 구조',
    'order-item': '주문 항목 구조를 확인하지 못함',
    'unknown-order-child': '주문 항목 안에 처음 보는 제어 영역',
    buybox: '기능이 확인되지 않은 buybox 영역이 있는 주문 항목',
    'buybox-position': '알려진 위치가 아닌 buybox 영역',
    'hidden-row': '숨겨진 상품 줄',
    checkbox: '선택 체크박스를 확인하지 못함',
    'selection-control': '체크박스 외 선택 요소',
    'row-id': '줄 보조 지문(id)을 확인하지 못함',
    'unknown-row-state': '확인되지 않은 상품 상태',
    'soldout-contradiction': '판매 종료 줄에 수량·가격 영역',
    name: '상품명을 읽지 못함',
    product: '상품 코드를 읽지 못함',
    option: '옵션을 읽지 못함',
    'option-delimiter': '옵션 글자에 구분자가 있어 식별이 모호함',
    'option-mixed': '이름 있는 옵션과 이름 없는 옵션이 섞임',
    quantity: '수량을 읽지 못함',
    'quantity-2plus': '수량 2 이상(가격 의미 미확정)',
    price: '가격을 읽지 못함',
    'no-items': '가져올 수 있는 상품이 없음',
    unstable: '장바구니가 바뀌는 중이라 읽지 않음',
    exception: '장바구니 분석 중 오류'
  };
  const gcNorm = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const gcKids = (element, selector) => [...element.children].filter(child => child.matches(selector));
  // 숨김 판정(C12: CSS 숨김·복제 구별 불가 → fail-closed). 계약 §12 의 표시 정책:
  //  ① 속성 숨김(hidden·aria-hidden="true"): element 부터 stop 직전까지
  //  ② 자손이 되돌릴 수 없는 CSS 숨김: element 와 문서 끝까지 모든 조상의 계산값 display:none · content-visibility:hidden · opacity:0
  //     (content-visibility:hidden 은 자기 내용을, opacity 는 곱해져 자손 전체를 숨긴다 — Codex impl4 Medium)
  //  ③ visibility 는 상속·재정의되므로 element 자신의 계산값(cascade 결과)만 본다(Codex impl4 Low: 자식 visible 재정의 과잉 차단 방지)
  //  ④ 박스 크기 0(B.visible)
  //  그 밖(화면 밖 배치·clip-path·transform 축소·글자색 등)은 일반적으로 열거할 수 없어 잔여 위험으로 계약에 명시한다.
  const gcContentVisibility = style => String((typeof style.getPropertyValue === 'function' ? style.getPropertyValue('content-visibility') : '') || style.contentVisibility || '');
  const gcCssHiddenOne = node => {
    const style = getComputedStyle(node);
    const contentVisibility = gcContentVisibility(style);
    return style.display === 'none' || contentVisibility.trim() === 'hidden' || (style.opacity !== '' && Number.parseFloat(style.opacity) === 0);
  };
  const gcHidden = (element, stop) => {
    for (let node = element; node && node !== stop; node = node.parentElement) {
      if (node.hidden || node.getAttribute?.('aria-hidden') === 'true') return true;
    }
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      if (gcCssHiddenOne(node)) return true;
    }
    const visibility = getComputedStyle(element).visibility;
    if (visibility === 'hidden' || visibility === 'collapse') return true;
    return !B.visible(element);
  };
  // 표시 상태 지문(C12 재표본): 범위와 각 행의 보임 여부·계산된 display/visibility/content-visibility/opacity.
  // DOM 변화 없이 CSS 로 바뀌는 경우(미디어 쿼리·CSSOM 등) 대비 — 표본 사이에 끝나는 변화는 원리상 놓칠 수 있다(잔여 위험).
  const gcVisual = root => [root, ...root.querySelectorAll('dl.unit--item')].map(node => {
    const style = getComputedStyle(node);
    return `${B.visible(node) ? 1 : 0}${style.display}|${style.visibility}|${gcContentVisibility(style)}|${style.opacity}`;
  }).join(',');
  function gcGoodscode(href) {
    try {
      const url = new URL(href, location.href);
      for (const [key, value] of url.searchParams) if (key.toLowerCase() === 'goodscode') return /^[A-Za-z0-9_-]+$/.test(value) ? value : null;
    } catch { /* 형식 오류는 null */ }
    return null;
  }
  // 가격 숫자: "1,234" 형식만(단위 "원"은 strong 밖). 0 이하·그 밖 형식은 null.
  const gcPrice = text => {
    const value = gcNorm(text);
    if (!/^\d{1,3}(?:,\d{3})*$|^\d+$/.test(value)) return null;
    const number = Number(value.replace(/,/g, ''));
    return number > 0 && Number.isSafeInteger(number) ? number : null;
  };
  // C6(§9): 정확한 쿠폰 예외 — 직속 관계·button 태그·부모 div.section.item_coupon·button.button__coupon·aria-pressed 모두,
  // 그리고 다른 선택 의미(role·aria-checked·aria-selected)가 없을 때만.
  const gcExactCoupon = element => element.matches('button.button__coupon[aria-pressed]')
    && Boolean(element.parentElement?.matches('div.section.item_coupon'))
    && (!element.hasAttribute('role') || element.getAttribute('role').trim().toLowerCase() === 'button')
    && !element.hasAttribute('aria-checked') && !element.hasAttribute('aria-selected');
  // 미분류 영역 판정: 자기 자신 또는 자손이 상품 링크·제어·상품 구조이면 true
  const gcHasAny = (element, selector) => element.matches(selector) || Boolean(element.querySelector(selector));

  // C5(§8·§9): 옵션. 반환 { text } 또는 { reason }.
  function gcOptions(dl) {
    const areas = [...dl.querySelectorAll('.item_option')];
    const nooption = dl.classList.contains('case_nooption');
    if (!areas.length) return { text: '' };
    if (areas.length > 1 || nooption) return { reason: 'option' };
    const area = areas[0];
    if (!area.matches('div.section.item_option')) return { reason: 'option' };
    const items = [...area.querySelectorAll(':scope > ul > li')];
    if (!items.length) return { reason: 'option' };
    // 값·이름 요소는 모두 이 li 들의 직속이어야 한다(다른 위치의 값 = 구조 미확인).
    const allValues = area.querySelectorAll('span.option_value').length;
    const allNames = area.querySelectorAll('span.option_name').length;
    let directValues = 0;
    let directNames = 0;
    const pairs = [];
    for (const li of items) {
      const values = gcKids(li, 'span.option_value');
      const names = gcKids(li, 'span.option_name');
      directValues += values.length;
      directNames += names.length;
      if (values.length !== 1 || names.length > 1) return { reason: 'option' };
      // 숨김 복제 금지(for_a11y 안내 외). li 안의 숨김 요소가 하나라도 있으면 판독하지 않는다.
      if ([li, ...li.querySelectorAll('*')].some(node => gcHidden(node, area))) return { reason: 'option' };
      const value = gcNorm(values[0].textContent);
      const name = names.length ? gcNorm(names[0].textContent) : null;
      if (!value || name === '') return { reason: 'option' };
      // C5(§9): 첫 구현은 표시 문자열을 식별(variant)에도 쓰므로 구분자(":"·" / ")가 있으면 fail-closed.
      if ([value, name].some(part => part !== null && (part.includes(':') || part.includes(' / ')))) return { reason: 'option-delimiter' };
      pairs.push([name, value]);
    }
    if (directValues !== allValues || directNames !== allNames) return { reason: 'option' };
    const named = pairs.filter(([name]) => name !== null).length;
    if (named && named !== pairs.length) return { reason: 'option-mixed' };
    return { text: pairs.map(([name, value]) => (name === null ? value : `${name}: ${value}`)).join(' / ') };
  }
  // C2(§1·§8): 가격. 할인 후(insertion) 정확히 1 → 그 값, 없고 deletion 밖 정가 정확히 1 → 그 값, 그 밖 unread.
  function gcPriceOf(dl) {
    const sections = [...dl.querySelectorAll('div.section.item_price')];
    if (sections.length !== 1) return { reason: 'price' };
    const section = sections[0];
    // §8 C2: 이 줄의 쿠폰 영역(div.section.item_coupon) 안 금액은 가격 후보·제3 가격 판정에서 구조로 제외(Codex M1)
    // 쿠폰 영역과 가격 영역이 서로 포함하거나 같은 노드면 구조 모순 → unread (Codex impl2 High: 쿠폰 금액을 가격으로 승격 금지)
    if (section.closest('div.section.item_coupon') || section.querySelector('div.section.item_coupon')) return { reason: 'price' };
    const inCoupon = strong => { const area = strong.closest('div.section.item_coupon'); return Boolean(area) && dl.contains(area); };
    const strongs = [...dl.querySelectorAll('strong.text__value')].filter(strong => !inCoupon(strong));
    if (strongs.some(strong => !section.contains(strong))) return { reason: 'price' };
    const deleted = strong => { const del = strong.closest('[role="deletion"]'); return Boolean(del) && section.contains(del); };
    const insertion = strongs.filter(strong => !deleted(strong) && strong.matches('.box__sale-amount[role="insertion"] strong.text__value'));
    const regular = strongs.filter(strong => !deleted(strong) && !insertion.includes(strong) && strong.matches('.box__format-amount strong.text__value'));
    const third = strongs.filter(strong => !deleted(strong) && !insertion.includes(strong) && !regular.includes(strong));
    if (third.length) return { reason: 'price' };
    let chosen = null;
    if (insertion.length === 1 && regular.length === 0) chosen = insertion[0];
    else if (insertion.length === 0 && regular.length === 1) chosen = regular[0];
    if (!chosen) return { reason: 'price' };
    const value = gcPrice(chosen.textContent);
    return value === null ? { reason: 'price' } : { value };
  }
  // 구매 가능 줄(C2·C3·C5·C7·C8): 모든 필드를 같은 dl 에서 읽는다. 반환 { fields } 또는 { reason }.
  function gcPurchasable(dl) {
    if (dl.querySelector('div.section.item_soldout')) return { reason: 'unknown-row-state' };
    const stateText = [...dl.querySelectorAll('*')]
      .filter(node => node.children.length === 0 && !node.closest('span.item_name') && !node.closest('.item_option'))
      .map(node => node.textContent).join(' ');
    if (GC_STATE_WORDS.test(stateText)) return { reason: 'unknown-row-state' };
    const names = [...dl.querySelectorAll('span.item_name')];
    if (names.length !== 1 || !gcNorm(names[0].textContent)) return { reason: 'name' };
    const links = [...dl.querySelectorAll(GC.link)];
    const codes = [...new Set(links.map(link => gcGoodscode(link.getAttribute('href'))))];
    if (!links.length || codes.length !== 1 || !codes[0]) return { reason: 'product' };
    const option = gcOptions(dl);
    if (option.reason) return option;
    const qtys = [...dl.querySelectorAll(GC.qty)];
    if (qtys.length !== 1) return { reason: 'quantity' };
    const raw = String(qtys[0].value ?? '');
    if (!/^\d{1,5}$/.test(raw) || Number(raw) < 1) return { reason: 'quantity' };
    const quantity = Number(raw);
    if (quantity >= 2) return { reason: 'quantity-2plus' }; // P-2 (가)
    const price = gcPriceOf(dl);
    if (price.reason) return price;
    return { fields: { name: gcNorm(names[0].textContent), code: codes[0], href: links[0].href, optionText: option.text, quantity, totalPrice: price.value } };
  }
  // 줄 상태 선판정(C7 §10 처리 순서 ①②). 반환 { status } | { reason } | null(구매 가능 줄).
  function gcRowState(dl) {
    if ([...dl.classList].some(token => /^case_/.test(token) && !GC_KNOWN_CASE.has(token))) return { reason: 'unknown-row-state' };
    if (!dl.classList.contains('case_soldout')) return null;
    if (dl.querySelector(GC.qty) || dl.querySelector('div.section.item_price')) return { reason: 'soldout-contradiction' };
    const areas = gcKids(dl, 'div.section.item_soldout');
    const strongs = areas.length === 1 ? gcKids(areas[0], 'strong') : [];
    if (strongs.length !== 1) return { reason: 'unknown-row-state' };
    const status = GC_STATUS.get(gcNorm(strongs[0].textContent));
    return status ? { status } : { reason: 'unknown-row-state' };
  }

  // 한 번의 동기 수집(C12 ① — 중간 await 없음). 장부(C8)는 DOM 노드 참조 + 내부 Symbol 토큰(스냅샷 밖으로 나가지 않음).
  function gcSnapshot() {
    const fatal = [];
    const rows = [];
    const scopes = [...document.querySelectorAll(GC.scope)];
    const scope = scopes.length === 1 && scopes[0].closest('#cart_list') ? scopes[0] : null;
    if (!scope) return { scope: null, fatal: ['scope'], rows, fp: `scope:${scopes.length}` };
    // C1(§10): 범위 직접 자식 = 판매자 묶음 + 안내 항목(text__signal-guide) + 그 밖(링크·제어 있으면 S3, 없으면 무시)
    const auxiliary = [];
    const baskets = [];
    for (const child of scope.children) {
      if (child.matches('li.cart--basket')) baskets.push(child);
      else if (child.matches('li.text__signal-guide')) {
        auxiliary.push(child);
        if (gcHasAny(child, GC.cartControls) || gcHasAny(child, GC.structure)) fatal.push('guide-control');
      } else {
        auxiliary.push(child);
        if (gcHasAny(child, GC.link) || gcHasAny(child, GC.anyControl) || gcHasAny(child, GC.cartControls) || gcHasAny(child, GC.structure)) fatal.push('unknown-scope-child');
      }
    }
    const allowed = { lists: new Set(), orders: new Set(), items: new Set(), rows: new Set(), checkboxes: new Set(), buyboxes: new Set() };
    for (const basket of baskets) {
      for (const body of gcKids(basket, 'div.cart--basket_body')) {
        // 배송 wrapper class 는 고정하지 않는다(§8 C1). 여러 ul.order--list 전수 순회(N1).
        for (const list of body.querySelectorAll('ul.order--list')) {
          if (list.parentElement?.closest('ul.order--list')) continue;
          allowed.lists.add(list);
          for (const order of gcKids(list, 'li.order--idx')) {
            allowed.orders.add(order);
            const items = gcKids(order, 'div.item');
            const buyboxes = gcKids(order, 'div.section.box__buybox');
            buyboxes.forEach(box => allowed.buyboxes.add(box));
            const others = [...order.children].filter(child => !items.includes(child) && !buyboxes.includes(child));
            if (others.some(child => gcHasAny(child, GC.link) || gcHasAny(child, GC.anyControl) || gcHasAny(child, GC.cartControls) || gcHasAny(child, GC.structure))) fatal.push('unknown-order-child');
            // §11 v3.5: 기능 확인 전 buybox 가 있으면 그 주문 항목의 모든 줄 unread(존재 자체로 닫음). div.item 0·2+ 도 unread.
            const orderReason = buyboxes.length ? 'buybox' : items.length !== 1 ? 'order-item' : null;
            for (const item of items) {
              allowed.items.add(item);
              const infos = gcKids(item, 'div.item_info');
              const dls = infos.flatMap(info => gcKids(info, 'dl.unit--item'));
              dls.forEach(dl => allowed.rows.add(dl));
              // C6: 묶음(div.item) 체크박스 = div.item > div.item_check 안 정확히 1, disabled 아님, 다른 선택 요소 없음
              const checks = gcKids(item, 'div.item_check');
              const boxes = checks.length === 1 ? [...checks[0].querySelectorAll('input[type="checkbox"]')] : [];
              boxes.forEach(box => allowed.checkboxes.add(box));
              // 구조 사유(buybox·div.item 수·div.item_info 수)는 줄 상태보다 우선 — 그 항목 모든 줄 unread(§11).
              const structReason = orderReason || (infos.length !== 1 ? 'order-item' : null);
              // 선택 사유(체크박스·선택 요소)는 구매 가능 줄에만 적용 — 알려진 판매 종료·주문 불가 줄은 상태 우선(§10 C7, Codex M2).
              let selectReason = null;
              if (boxes.length !== 1 || boxes[0].disabled) selectReason = 'checkbox';
              else if ([...item.querySelectorAll(GC.selectLike)].some(node => node !== boxes[0] && !gcExactCoupon(node))) selectReason = 'selection-control';
              const checked = boxes.length === 1 ? boxes[0].checked === true : null;
              for (const dl of dls) rows.push({ node: dl, token: Symbol('gm-row'), item, structReason, selectReason, checked });
            }
          }
        }
      }
    }
    // 허용 경로 밖 상품 구조(§8 C1·§9 ③) → S3. 안내 항목·미분류 자식·buybox 는 위에서 각자의 규칙으로 판정했다.
    const inAux = node => auxiliary.some(aux => aux.contains(node)) || [...allowed.buyboxes].some(box => box.contains(node));
    const outside = (selector, ok) => [...scope.querySelectorAll(selector)].some(node => !inAux(node) && !ok(node));
    const inRow = node => [...allowed.rows].some(dl => dl.contains(node));
    if (outside('dl.unit--item', node => allowed.rows.has(node))
      || outside('div.item', node => allowed.items.has(node))
      || outside('li.order--idx', node => allowed.orders.has(node))
      || outside('ul.order--list', node => allowed.lists.has(node))
      || outside(GC.qty, inRow)
      || outside(GC.link, inRow)
      || outside('div.item_check input[type="checkbox"]', node => allowed.checkboxes.has(node))) fatal.push('outside-path');
    if ([...scope.querySelectorAll('.box__buybox')].some(node => !inAux(node))) fatal.push('buybox-position');
    if (!rows.length) fatal.push('no-rows');
    // 줄 보조 지문(C8 §8·§9): dd.unit--item_desc[id] 정확히 1, 스냅샷 안 빈 값·중복 금지. 저장·스냅샷 간 동일성 근거로 쓰지 않는다.
    const idOf = new Map();
    const idCount = new Map();
    for (const row of rows) {
      const descs = gcKids(row.node, 'dd.unit--item_desc');
      const id = descs.length === 1 ? descs[0].id : '';
      idOf.set(row.token, id);
      if (id) idCount.set(id, (idCount.get(id) || 0) + 1);
    }
    for (const row of rows) {
      const id = idOf.get(row.token);
      let reason = row.structReason;
      let status = null;
      let fields = null;
      if (!reason && (!id || idCount.get(id) !== 1)) reason = 'row-id';
      // 속성 숨김 검사 범위 = 행 ~ 범위 요소(ol.basket_list_group) 자신까지 포함(§12 사용자 승인 2026-11-24)
      if (!reason && gcHidden(row.node, scope.parentElement)) reason = 'hidden-row';
      if (!reason) {
        const state = gcRowState(row.node);
        if (state?.reason) reason = state.reason;
        else if (state?.status) status = state.status;
        else if (row.selectReason) reason = row.selectReason;
        else {
          const read = gcPurchasable(row.node);
          if (read.reason) reason = read.reason;
          else { fields = read.fields; status = row.checked ? 'saved' : 'unchecked'; }
        }
      }
      Object.assign(row, { id, status: reason ? 'unread' : status, reason, fields });
    }
    // 지문(C12): 구조 요약 + 줄별 핵심 필드(코드·옵션·수량·가격·체크·상태). 줄 id 는 보조 지문으로만 포함한다.
    const fp = JSON.stringify({
      children: [...scope.children].map(child => child.className), fatal,
      lists: allowed.lists.size, orders: allowed.orders.size, items: allowed.items.size, buyboxes: allowed.buyboxes.size,
      rows: rows.map(row => [row.id, row.node.className, row.status, row.reason, row.fields, row.checked])
    });
    return { scope, fatal, rows, fp };
  }
  // 속성 재표본(C12 ②): 수량 value·체크 checked 프로퍼티는 mutation 으로 보이지 않으므로 직접 읽어 비교한다.
  const gcProps = root => [...root.querySelectorAll('input')].map(input => `${input.type}|${input.value}|${input.checked}`).join('\n')
    + (root.nodeType === 1 && root !== document.documentElement ? `\n${gcVisual(root)}` : '');

  function gcResult(snap, extra) {
    const reasons = [...snap.fatal, ...snap.rows.filter(row => row.status === 'unread').map(row => row.reason)];
    const ledger = { total: snap.rows.length, saved: 0, unchecked: 0, soldout: 0, 'unorderable-option-changed': 0, unread: 0 };
    snap.rows.forEach(row => { ledger[row.status] += 1; });
    const readable = snap.rows.filter(row => row.status === 'saved' || row.status === 'unchecked');
    if (extra.reason) reasons.push(extra.reason);
    if (!reasons.length && !readable.length) reasons.push('no-items');
    const count = new Map();
    reasons.forEach(reason => count.set(reason, (count.get(reason) || 0) + 1));
    const summary = [...count].map(([reason, n]) => ({ reason, count: n, message: GC_REASONS[reason] || reason }));
    const base = { mall: 'G마켓', pageUrl: location.href, extractedAt: new Date().toISOString() };
    const contract = { v: '3.5', state: reasons.length ? 's3' : 'ok', reasons: summary, ledger, attempts: extra.attempts, maxAttempts: extra.maxAttempts };
    const excluded = snap.rows.filter(row => ['unchecked', 'soldout', 'unorderable-option-changed'].includes(row.status)).map(row => ({ reason: row.status }));
    if (reasons.length) {
      // C11: S3 — 품목을 내보내지 않는다(부분 적용 금지). 사유·장부만.
      return {
        ...base, items: [], contract,
        coverage: { links: 0, cards: 0, roots: snap.rows.length, items: 0, excluded, unread: reasons.map(reason => ({ reason: GC_REASONS[reason] || reason })), mergedCards: 0, rowEvidence: 'contract-v3.5', rowControls: 0, nestedCards: 0, complete: false, products: [] }
      };
    }
    const now = Date.now();
    const productItems = readable.map((row, index) => {
      const f = row.fields;
      const item = {
        id: `gm-${now}-${index}-0`, selected: row.status === 'saved', name: f.name, option: 'EA',
        quantity: f.quantity, totalPrice: f.totalPrice, unitPrice: f.totalPrice, source: 'G마켓', url: f.href,
        sellerKey: UNVERIFIED_KEY
      };
      if (f.optionText) item.optionText = f.optionText;
      item.origin = {
        v: 1, mall: 'G마켓', seller: null, sellerEvidence: 'none', product: `goodscode:${f.code}`, productEvidence: 'goodscode',
        variant: f.optionText, line: null, lineEvidence: 'none', occ: 0, confidence: 'high'
      };
      item.extracted = B.extractedOf(item);
      return item;
    });
    B.assignOcc(productItems);
    // C9: 배송비는 확정하지 않는다(기존 unknown 동작). 담당 상품 전체를 미확인 1건으로.
    const shipping = {
      id: `gm-shipping-${now}-0`, selected: productItems.some(item => item.selected), name: '배송비', option: '', quantity: 1,
      totalPrice: 0, unitPrice: 0, source: 'G마켓', url: location.href, sellerKey: UNVERIFIED_KEY,
      shipping: {
        status: 'unknown', sellerKey: UNVERIFIED_KEY, evidence: 'G마켓 배송비 구조 미확인(계약 C9)',
        group: { v: 1, mall: 'G마켓', seller: null, sellerEvidence: 'none', members: productItems.map(item => B.memberKey(item.origin)).sort(), memberEvidence: 'unverified' }
      }
    };
    return {
      ...base, items: [...productItems, shipping], contract,
      detectedRoots: snap.rows.length, shippingItems: 1,
      shippingGroups: [{ sellerKey: UNVERIFIED_KEY, status: 'unknown', amount: 0, selected: shipping.selected, products: productItems.length }],
      coverage: {
        links: readable.length, cards: new Set(readable.map(row => row.item)).size, roots: snap.rows.length, items: productItems.length,
        excluded, unread: [], mergedCards: 0, rowEvidence: 'contract-v3.5', rowControls: readable.length, nestedCards: 0, complete: true,
        products: productItems.map(item => ({ key: B.originKey(item.origin), selected: item.selected }))
      }
    };
  }
  // C12: 시도마다 처음부터 다시 수집 → 정숙 구간(기본 300ms) 동안 MutationObserver + input/change/click + 속성 재표본
  //      → 앞뒤 스냅샷 지문이 같고 변화가 없으면 성공. 최초 1회 + 재시도 2회(총 3회) 후에도 불안정하면 S3.
  async function extractContract(options = {}) {
    // 정숙 구간은 300ms 미만으로 줄일 수 없다(계약 불변, Codex L2). 재표본 간격은 50ms 보다 길게 할 수 없다.
    const quietMs = Number.isFinite(options.quietMs) && options.quietMs > 300 ? options.quietMs : 300;
    const sampleMs = Number.isFinite(options.sampleMs) && options.sampleMs > 0 && options.sampleMs < 50 ? options.sampleMs : 50;
    const maxAttempts = 3;
    let last = null;
    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const first = gcSnapshot();
        const root = first.scope || document.documentElement;
        const props = gcProps(root);
        let changed = false;
        const mark = () => { changed = true; };
        // 문서 전체의 모든 변화를 센다. 장바구니 밖 변화도 CSS(외부 style·형제·:has 등)로 장바구니 표시를 바꿀 수 있고
        // 그 영향 여부를 일반적으로 판정할 수 없으므로 거르지 않는다(Codex impl3 — 이전 L3 필터는 fail-open).
        // 대가: 장바구니 밖이 계속 바뀌는 페이지에서는 재시도 후 S3(사용성 잔여).
        const observer = new MutationObserver(mark);
        observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
        const events = ['input', 'change', 'click'];
        events.forEach(type => root.addEventListener(type, mark, true));
        // 반응형 배치 변경(창 크기)도 변화로 본다(C12 반응형 복제 미확인)
        window.addEventListener('resize', mark, true);
        // 재표본 중 오류는 삼키지 않고 변화로 본다(타이머 콜백 예외가 조용히 사라지는 fail-open 방지)
        const sampler = setInterval(() => { try { if (gcProps(root) !== props) changed = true; } catch { changed = true; } }, sampleMs);
        try {
          await new Promise(resolve => setTimeout(resolve, quietMs));
          if (gcProps(root) !== props) changed = true;
          if (observer.takeRecords().length) changed = true;
        } finally {
          clearInterval(sampler);
          observer.disconnect();
          events.forEach(type => root.removeEventListener(type, mark, true));
          window.removeEventListener('resize', mark, true);
        }
        const second = gcSnapshot();
        last = second;
        if (!changed && second.fp === first.fp && second.scope === first.scope && gcProps(root) === props) {
          return gcResult(second, { attempts: attempt, maxAttempts });
        }
      }
      return gcResult(last, { attempts: maxAttempts, maxAttempts, reason: 'unstable' });
    } catch {
      return gcResult({ scope: null, fatal: ['exception'], rows: [], fp: '' }, { attempts: 0, maxAttempts });
    }
  }

  // ==== 실제 장바구니 판독(G마켓 가져오기 재개, 사용자 승인 규칙 2026-12-06) =====================================================
  // 근거: 사용자 실제 장바구니 읽기 전용 진단 2회(gm-diag-1·2, https://cart.gmarket.co.kr/ko/pc/cart/). 확인된 경로만 성공 경로로 쓰고
  //  그 밖은 판독 불가(unread → coverage.complete false → 앱이 아무것도 적용하지 않음). extract() 는 동기 함수 그대로다.
  //  경로: #cart_list ol.basket_list_group(정확히 1) > li.cart--basket(판매자 묶음) > div.cart--basket_body > (배송 wrapper) > ul.order--list
  //   > li.order--idx > div.item > div.item_check(체크박스 1, 항목 단위) + div.item_info > dl.unit--item(옵션 줄마다 1 — 줄마다 품목 1).
  //  줄 금액 = 그 줄의 합계(수량 × 단가) 그대로. 할인가(insertion) 우선, 없으면 정가(box__format-amount). 할인 전 가격(deletion)·쿠폰 영역 금액은 쓰지 않는다.
  //  배송비 = 묶음 footer div.cart--basket--total 의 배송비 블록만. 본문 div.shipping--info 는 금액 대조에만 쓴다(이중 계산 없음).
  const RC_MARKERS = 'ol.basket_list_group,li.cart--basket,div.cart--basket_body,ul.order--list,li.order--idx,dl.unit--item,input.item_qty_count';
  // buybox 안에 이것이 있으면 장바구니 제어가 든 영역 → 그 주문 항목 unread(규칙 4). 없으면 무시(상품으로 읽지 않음).
  const RC_BUYBOX_CONTROLS = 'input.item_qty_count,input[type="checkbox"],[role="checkbox"],dl.unit--item,dd.unit--item_desc,div.item_check,a[href*="goodscode" i]';
  // 규칙 4 보완(학교 PC 실측 gm-diag-5.3, 사용자 승인 2026-12-07): 주문 항목 직속 추천 영역("같은 상품 중 배송비 포함 최저가")이
  //  아래 실측 구조와 정확히 같을 때만 상품이 아닌 영역으로 무시한다(추천 링크는 상품·썸네일로 읽지 않음). 하나라도 다르면 기존 규칙 4 그대로.
  //  li.order--idx > [div.item 1개, 그 뒤 div.section.box__buybox 1개]
  //  div.section.box__buybox > [div.box__buybox-item > [span.text__title > [strong](글자 '같은 상품 중 배송비 포함'로 시작),
  //                                                   a.link__item-info(goodscode) > [div.box__item-image, div.box__price]],
  //                            button.button__cart > [span.text]('옵션선택' | '장바구니 담기')]
  //  영역 안 링크 1·버튼 1뿐, 입력·선택·선택 상태 속성·상품 줄 구조 없음. 버튼 type 은 실측 미확인이라 조건에 쓰지 않는다(추출기는 클릭하지 않음).
  const RC_RECO_FORBIDDEN = 'input,select,textarea,form,iframe,[role],[aria-pressed],[aria-checked],[aria-selected],[contenteditable],dl,dt,dd,ul,ol,li,div.item,div.item_check,div.item_img,div.item_info,span.item_name,.box__buybox';
  const RC_RECO_BUTTONS = new Set(['옵션선택', '장바구니 담기']);
  const rcIs = (node, tag, cls) => Boolean(node) && node.tagName === tag && node.classList.contains(cls);
  const rcKidsAre = (node, specs) => node.children.length === specs.length && specs.every(([tag, cls], i) => (cls ? rcIs(node.children[i], tag, cls) : node.children[i].tagName === tag));
  function rcRecoBuybox(box, order, items) {
    if (box.parentElement !== order || items.length !== 1 || !(items[0].compareDocumentPosition(box) & 4)) return false; // 4 = FOLLOWING
    if (box.tagName !== 'DIV' || !box.classList.contains('section') || !box.classList.contains('box__buybox')) return false;
    if (box.querySelector(RC_RECO_FORBIDDEN) || box.querySelectorAll('a').length !== 1 || box.querySelectorAll('button').length !== 1) return false;
    if (!rcKidsAre(box, [['DIV', 'box__buybox-item'], ['BUTTON', 'button__cart']])) return false;
    const [body, button] = box.children;
    if (!rcKidsAre(body, [['SPAN', 'text__title'], ['A', 'link__item-info']])) return false;
    const [title, link] = body.children;
    if (!rcKidsAre(title, [['STRONG']]) || !gcNorm(title.textContent).startsWith('같은 상품 중 배송비 포함')) return false;
    if (!link.matches(GC.link) || !rcKidsAre(link, [['DIV', 'box__item-image'], ['DIV', 'box__price']])) return false;
    return rcKidsAre(button, [['SPAN', 'text']]) && button.children[0].children.length === 0 && RC_RECO_BUTTONS.has(gcNorm(button.textContent));
  }
  // G1 실제 Chrome 진단(gm-diag-3.2·4.1): footer 라벨 '묶음배송비 적용 중'. G1 보완(Codex Low): gcNorm(앞뒤·연속 공백 정규화) 후 정확 일치만 —
  //  내부 공백 제거 비교·부분 일치 없음.
  const RC_FEE_LABELS = new Set(['배송비', '묶음배송비', '묶음배송비 적용 중']);
  // G1: 무료 표시 글자는 '무료' 또는 '무료배송' 정확 일치만.
  const RC_FREE_TEXTS = new Set(['무료', '무료배송']);
  // G1: 항목 썸네일 보조 링크(div.item 직속 div.item_img > a[goodscode] > img). 아래를 모두 만족할 때만 그 링크를 경로 밖 판정에서 제외한다
  //  (표시 여부는 조건 아님, 상품으로 읽지 않음): item_img 의 요소 자식은 a 하나, a 안 요소는 img 하나·글자 없음, item_img 안 제어·금액·상품 요소 없음,
  //  a 의 goodscode = 그 항목 모든 줄 링크 goodscode(한 종류). item_img 가 항목에 여러 개이거나 직속이 아니면 예외 없음(기존 outside-path).
  const RC_THUMB_FORBIDDEN = 'input,select,textarea,button,[role],[aria-pressed],[aria-checked],[aria-selected],dl,dt,dd,strong.text__value,span.item_name,span.text__unit,div.item_check,div.item_info';
  function rcThumbLink(area, dls) {
    const links = [...area.querySelectorAll('a')];
    if (links.length !== 1 || area.children.length !== 1 || links[0].parentElement !== area || !links[0].matches(GC.link)) return null;
    const link = links[0];
    const inner = [...link.querySelectorAll('*')];
    // v1.2.3(실측 gm-diag-8, 사용자 승인 2026-12-21): a 안 요소가 img 하나, 또는 정확히 [span > [img], img] 순서의 3개뿐일 때만(클래스·표시 여부는 조건 아님)
    const single = inner.length === 1 && inner[0].tagName === 'IMG';
    const wrapped = inner.length === 3 && rcKidsAre(link, [['SPAN'], ['IMG']]) && rcKidsAre(link.children[0], [['IMG']]);
    if ((!single && !wrapped) || gcNorm(link.textContent) !== '') return null;
    if (area.querySelector(RC_THUMB_FORBIDDEN)) return null;
    const code = gcGoodscode(link.getAttribute('href'));
    const rowCodes = [...new Set(dls.flatMap(dl => [...dl.querySelectorAll(GC.link)]).map(node => gcGoodscode(node.getAttribute('href'))))];
    return code && rowCodes.length === 1 && rowCodes[0] === code ? link : null;
  }
  const RC_REASONS = {
    ...GC_REASONS,
    basket: '판매자 묶음 구조(본문)를 확인하지 못함',
    buybox: '장바구니 제어가 든 buybox 영역이 있는 주문 항목',
    quantity: '수량을 읽지 못함(양의 정수 입력란 1개가 아님)',
    price: '가격을 읽지 못함(후보 가격이 없거나 여러 개)'
  };
  // P0-3(M-GM-P0-1): 요소와 stop 직전까지의 조상이 hidden 속성·aria-hidden="true"·display:none·visibility:hidden 이 아니어야 '보임'.
  const rcShown = (element, stop) => {
    for (let node = element; node && node.nodeType === 1 && node !== stop; node = node.parentElement) {
      if (node.hidden || node.getAttribute('aria-hidden') === 'true') return false;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    }
    return true;
  };
  // P0-4(M-GM-P03-1): 가격 전용 엄격 표시 판정 — 가격 strong·'원' 단위·그 조상(stop 직전까지)에만 쓴다(체크박스·수량칸은 rcShown 그대로).
  //  rcShown 조건 + 계산 스타일 opacity ≤ 0, content-visibility:hidden, 명확한 0×0 clipping
  //  (width·height 0px 이면서 overflow hidden/clip, clip rect 0 크기). 판정 가능한 스타일 범위만 —
  //  실제 레이아웃 geometry(getClientRects·0×0 rect)는 쓰지 않는다(레이아웃 없는 환경과 구분할 확실한 근거가 없어 미적용).
  //  P0-5(M-GM-P04-1, 사용자 고정 허용 범위): clip-path·filter 는 none(빈 값) 이외 거부, transform 은 rcTransformOk, scale 속성은 rcScaleOk.
  const RC_ZERO_CLIP = /^rect\(\s*(0(px)?\s*,?\s*){4}\)$/;
  const rcNone = value => value === '' || value === 'none';
  const rcNum = text => (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?%?$/i.test(text) ? Number.parseFloat(text) : Number.NaN);
  const rcScaleArgsOk = args => args.length > 0 && args.every(arg => { const n = rcNum(arg); return Number.isFinite(n) && n !== 0; });
  // transform: none·빈 값 허용. matrix(6)·matrix3d(16)(Chrome 계산 형식)는 행렬식(matrix3d 는 전체 4×4)이 정확 연산으로 0 이 아닐 때만 허용.
  //  원문 함수 목록(jsdom)은 함수 단위로 — translate 계열은 인자 개수(translate 1~2, X/Y/Z 1, 3d 3)·문법(유한 숫자+CSS 길이 단위 또는 0) 확인 후 허용,
  //  scale 계열은 인자 개수(scale 1~2, X/Y/Z 1, 3d 3) 확인·0(0%)·파싱 실패 거부, 그 밖(rotate·skew 등)·파싱 실패는 해석 불가로 거부. 하나라도 거부면 거부.
  //  P0-5 보완(M-GM-P05-1): 원문 scale3d(1,1,0) 과 계산형 matrix3d(…, m33 0, …) 이 같은 판정(거부)이 되게 한다.
  const RC_LENGTH = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?(px|%|em|rem|ex|ch|cap|ic|lh|rlh|vw|vh|vi|vb|vmin|vmax|svw|svh|lvw|lvh|dvw|dvh|cm|mm|q|in|pt|pc)$/i;
  const rcLengthOk = arg => arg === '0' || (RC_LENGTH.test(arg) && Number.isFinite(Number.parseFloat(arg)));
  const RC_ARITY = { translate: [1, 2], translatex: [1, 1], translatey: [1, 1], translatez: [1, 1], translate3d: [3, 3], scale: [1, 2], scalex: [1, 1], scaley: [1, 1], scalez: [1, 1], scale3d: [3, 3] };
  // P0-5 마지막 보완(M-GM-P05S-1): matrix/matrix3d 행렬식은 정확 연산. 인자를 엄격한 십진 문법(부호·정수부/소수부·선택적 e 지수, |지수| ≤ 308)으로
  //  파싱해 공통 10^k 스케일의 BigInt 정수로 바꾸고 Bareiss(분수 없는 정확 소거, 피벗 0 이면 행 교환, 열 전부 0 이면 0)로 계산한다.
  //  형식 불일치·지수 상한 초과는 해석 불가(null). 행렬식은 전치와 무관하므로 CSS 열 우선 순서 그대로 쓴다.
  const RC_DECIMAL = /^([+-]?)(\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;
  const RC_EXP_MAX = 308;
  const rcDecimal = text => {
    const m = RC_DECIMAL.exec(text);
    if (!m || (!m[2] && !m[3])) return null;
    const exp = m[4] === undefined ? 0 : Number(m[4]);
    if (!Number.isSafeInteger(exp) || Math.abs(exp) > RC_EXP_MAX) return null;
    const frac = m[3] || '';
    const mant = BigInt((m[2] || '0') + frac);
    return { mant: m[1] === '-' ? -mant : mant, exp: exp - frac.length };
  };
  const rcExactDet = (args, n) => {
    const decs = args.map(rcDecimal);
    if (decs.some(dec => dec === null)) return null;
    const minExp = Math.min(...decs.map(dec => dec.exp));
    const ints = decs.map(dec => dec.mant * 10n ** BigInt(dec.exp - minExp));
    // matrix(a,b,c,d,e,f) 는 2×2 [a b; c d], matrix3d 는 4×4(16개 전체).
    const a = n === 2 ? [[ints[0], ints[1]], [ints[2], ints[3]]] : [0, 1, 2, 3].map(r => [0, 1, 2, 3].map(c => ints[r * 4 + c]));
    let sign = 1n;
    let prev = 1n;
    for (let k = 0; k < n - 1; k++) {
      if (a[k][k] === 0n) {
        const r = a.findIndex((row, i) => i > k && row[k] !== 0n);
        if (r < 0) return 0n;
        [a[k], a[r]] = [a[r], a[k]];
        sign = -sign;
      }
      for (let i = k + 1; i < n; i++) {
        for (let j = k + 1; j < n; j++) a[i][j] = (a[i][j] * a[k][k] - a[i][k] * a[k][j]) / prev;
      }
      prev = a[k][k];
    }
    return sign * a[n - 1][n - 1];
  };
  const rcTransformOk = value => {
    if (rcNone(value)) return true;
    const re = /\s*([a-zA-Z0-9]+)\(([^()]*)\)\s*/y;
    let index = 0;
    let count = 0;
    while (index < value.length) {
      re.lastIndex = index;
      const m = re.exec(value);
      if (!m) return false;
      index = re.lastIndex;
      count += 1;
      const name = m[1].toLowerCase();
      const args = m[2].split(/[\s,]+/).filter(Boolean);
      if (name === 'matrix' || name === 'matrix3d') {
        if (args.length !== (name === 'matrix' ? 6 : 16)) return false;
        const det = rcExactDet(args, name === 'matrix' ? 2 : 4); // e·f(이동) 인자도 rcExactDet 의 문법·지수 검사를 받는다
        if (det === null || det === 0n) return false;
      } else if (RC_ARITY[name]) {
        const [min, max] = RC_ARITY[name];
        if (args.length < min || args.length > max || m[2].split(',').length !== args.length) return false;
        if (name.startsWith('translate') ? !args.every(rcLengthOk) : !rcScaleArgsOk(args)) return false;
      } else return false;
    }
    return count > 0;
  };
  const rcScaleOk = value => rcNone(value) || rcScaleArgsOk(value.split(/\s+/).filter(Boolean));
  const rcPriceShown = (element, stop) => {
    if (!rcShown(element, stop)) return false;
    for (let node = element; node && node.nodeType === 1 && node !== stop; node = node.parentElement) {
      const style = getComputedStyle(node);
      const opacity = String(style.opacity ?? '').trim();
      if (opacity !== '' && Number.isFinite(Number.parseFloat(opacity)) && Number.parseFloat(opacity) <= 0) return false;
      if (gcContentVisibility(style).trim() === 'hidden') return false;
      const overflow = String(style.overflow || '').trim().split(/\s+/);
      if (style.width === '0px' && style.height === '0px' && overflow.length && overflow.every(value => value === 'hidden' || value === 'clip')) return false;
      const clipPath = String((typeof style.getPropertyValue === 'function' ? style.getPropertyValue('clip-path') : '') || style.clipPath || '').trim();
      if (!rcNone(clipPath)) return false;
      const prop = name => String((typeof style.getPropertyValue === 'function' ? style.getPropertyValue(name) : '') || style[name] || '').trim();
      if (!rcNone(prop('filter'))) return false;
      if (!rcTransformOk(prop('transform'))) return false;
      if (!rcScaleOk(prop('scale'))) return false;
      if (RC_ZERO_CLIP.test(String(style.clip || '').trim())) return false;
    }
    return true;
  };
  // P0-3(M-GM-P0-1): 상품 가격은 정확한 가격 영역에서만. div.section.item_price(줄에 정확히 1) 안
  //  할인가 상자(.box__sale-amount[role="insertion"]) 또는 정가 상자(.box__format-amount) 의 strong.text__value, 할인 전(deletion)·쿠폰 영역 제외.
  //  후보와 그 조상(가격 영역 포함)이 모두 보이고, 같은 금액 상자 안 span.text__unit 이 정확히 1개·'원'·보임이어야 한다.
  //  숨은 후보가 하나라도 있거나(숨김 + 별도 표시 가격), 상자 밖·역할 없는 금액이 있으면 unread.
  function rcPriceOf(dl) {
    const sections = [...dl.querySelectorAll('div.section.item_price')];
    if (sections.length !== 1) return { reason: 'price' };
    const section = sections[0];
    if (section.closest('div.section.item_coupon') || section.querySelector('div.section.item_coupon')) return { reason: 'price' };
    const inCoupon = strong => { const area = strong.closest('div.section.item_coupon'); return Boolean(area) && dl.contains(area); };
    const strongs = [...dl.querySelectorAll('strong.text__value')].filter(strong => !inCoupon(strong));
    if (strongs.some(strong => !section.contains(strong))) return { reason: 'price' };
    const deleted = strong => { const del = strong.closest('[role="deletion"]'); return Boolean(del) && section.contains(del); };
    const within = (strong, selector) => { const box = strong.closest(selector); return box && section.contains(box) ? box : null; };
    const live = strongs.filter(strong => !deleted(strong));
    const insertion = live.filter(strong => within(strong, '.box__sale-amount[role="insertion"]'));
    const regular = live.filter(strong => !insertion.includes(strong) && within(strong, '.box__format-amount'));
    if (live.some(strong => !insertion.includes(strong) && !regular.includes(strong))) return { reason: 'price' };
    if (live.some(strong => !rcPriceShown(strong, dl))) return { reason: 'price' };
    let chosen = null;
    if (insertion.length === 1 && regular.length === 0) chosen = insertion[0];
    else if (insertion.length === 0 && regular.length === 1) chosen = regular[0];
    if (!chosen) return { reason: 'price' };
    const box = insertion.length ? within(chosen, '.box__sale-amount[role="insertion"]') : within(chosen, '.box__format-amount');
    const units = [...box.querySelectorAll('span.text__unit')];
    if (units.length !== 1 || gcNorm(units[0].textContent) !== '원' || !rcPriceShown(units[0], dl)) return { reason: 'price' };
    // P0-4(L-GM-P03-1): '원' 단위는 가격 strong 의 바로 다음 요소 형제여야 한다(앞·사이 요소·하위 wrapper 안이면 unread).
    if (chosen.nextElementSibling !== units[0]) return { reason: 'price' };
    const value = gcPrice(chosen.textContent);
    return value === null ? { reason: 'price' } : { value };
  }
  // 줄 판독(규칙 1·2·5): 품명·상품 코드·옵션·수량·가격을 모두 같은 dl 에서 읽는다. 반환 { fields } 또는 { reason }.
  function rcReadRow(dl) {
    if (dl.querySelector('input[type="checkbox"],[role="checkbox"]')) return { reason: 'selection-control' };
    const stateText = [...dl.querySelectorAll('*')]
      .filter(node => node.children.length === 0 && !node.closest('span.item_name') && !node.closest('.item_option'))
      .map(node => node.textContent).join(' ');
    if (GC_STATE_WORDS.test(stateText)) return { reason: 'unknown-row-state' };
    const names = [...dl.querySelectorAll('span.item_name')];
    if (names.length !== 1 || !gcNorm(names[0].textContent) || !names[0].closest(GC.link)) return { reason: 'name' };
    const links = [...dl.querySelectorAll(GC.link)];
    const codes = [...new Set(links.map(link => gcGoodscode(link.getAttribute('href'))))];
    if (!links.length || codes.length !== 1 || !codes[0]) return { reason: 'product' };
    const option = gcOptions(dl);
    if (option.reason) return option;
    const qtys = [...dl.querySelectorAll(GC.qty)];
    if (qtys.length !== 1 || String(qtys[0].getAttribute('type') || '').trim().toLowerCase() === 'hidden') return { reason: 'quantity' };
    if (qtys[0].disabled || !rcShown(qtys[0], dl)) return { reason: 'quantity' };
    const raw = String(qtys[0].value ?? '').trim();
    if (!/^[1-9]\d{0,4}$/.test(raw)) return { reason: 'quantity' };
    const price = rcPriceOf(dl);
    if (price.reason) return price;
    return { fields: { name: gcNorm(names[0].textContent), code: codes[0], href: links[0].href, optionText: option.text, quantity: Number(raw), totalPrice: price.value } };
  }
  // 배송비 블록 하나(footer div.delivery): 라벨 '배송비'·'묶음배송비' 정확히 1 + (무료 strong.price.free '무료' 하나) 또는
  //  (span.format-price > span.box__format-amount > strong.text__value 숫자 + 바로 뒤 span.text__unit '원', 블록 글자 = 라벨+금액+원 뿐). 그 밖 unknown.
  const rcUnknown = evidence => ({ status: 'unknown', amount: 0, evidence });
  function rcFeeBlock(block) {
    const labels = gcKids(block, 'span.label');
    if (labels.length !== 1 || !RC_FEE_LABELS.has(gcNorm(labels[0].textContent))) return rcUnknown('배송비 라벨을 확인하지 못함');
    const frees = [...block.querySelectorAll('strong.price.free')];
    const values = [...block.querySelectorAll('strong.text__value')];
    if (frees.length) {
      // G1 보완(Codex Medium): 무료는 실제 구조(블록 요소 자식이 정확히 [span.label, strong.price.free], 라벨·무료 strong 안 요소 없음)이고
      //  블록 전체 글자(gcNorm)가 '라벨 + 무료 문구'('무료'·'무료배송')뿐일 때만 확정. 추가 wrapper·다른 위치·금액/안내 글자·추가 요소·숨은 글자 → unknown.
      const free = frees[0];
      const kids = [...block.children];
      const label = gcNorm(labels[0].textContent);
      const text = gcNorm(free.textContent);
      const whole = gcNorm(block.textContent);
      if (frees.length === 1 && values.length === 0 && kids.length === 2 && kids[0] === labels[0] && kids[1] === free && free.children.length === 0
        && labels[0].children.length === 0 && RC_FREE_TEXTS.has(text) && (whole === `${label}${text}` || whole === `${label} ${text}`)) {
        return { status: 'free', amount: 0, evidence: `${label} 무료` };
      }
      return rcUnknown('무료 배송비 표시 구조를 확인하지 못함');
    }
    if (frees.length || values.length !== 1) return rcUnknown('배송비 금액 표시가 없거나 여러 개');
    const strong = values[0];
    const amountBox = strong.parentElement;
    const formatPrice = amountBox?.parentElement;
    if (strong.closest('[role="deletion"],del,s') || !amountBox?.matches('span.box__format-amount') || !formatPrice?.matches('span.format-price') || formatPrice.parentElement !== block) return rcUnknown('배송비 금액 위치를 확인하지 못함');
    const unit = strong.nextElementSibling;
    if (!unit?.matches('span.text__unit') || gcNorm(unit.textContent) !== '원') return rcUnknown('배송비 금액 단위(원)를 확인하지 못함');
    const amount = gcPrice(strong.textContent);
    if (amount === null) return rcUnknown('배송비 금액이 양의 정수가 아님');
    const compact = value => String(value ?? '').replace(/\s+/g, '');
    if (compact(block.textContent) !== `${compact(labels[0].textContent)}${compact(strong.textContent)}원`) return rcUnknown('배송비 블록에 다른 글자가 있음');
    return { status: 'paid', amount, evidence: `${gcNorm(labels[0].textContent)} ${amount.toLocaleString('ko-KR')}원` };
  }
  // 묶음 하나의 배송비(규칙 3): footer 배송비 블록만 금액 근거. 블록 없음·여러 개·모호, 본문 배송 그룹 여러 개(shipping--info·shipping--group·ul.order--list 2개 이상),
  //  본문 shipping--info 금액이 footer 와 다름 → unknown(0원을 무료로 확정하지 않음). 무료(strong.price.free) → free(품목 없음).
  function rcBasketFee(entry) {
    if (entry.footers.length !== 1) return rcUnknown('묶음 합계 영역을 하나로 확인하지 못함');
    const totals = [...entry.footers[0].querySelectorAll('div.cart--basket--total')];
    if (totals.length !== 1) return rcUnknown('묶음 합계 영역을 하나로 확인하지 못함');
    const blocks = [...totals[0].querySelectorAll('.delivery')];
    if (blocks.length !== 1 || !blocks[0].matches('div') || blocks[0].parentElement !== totals[0]) return rcUnknown('묶음 합계의 배송비 블록이 없거나 여러 개');
    const footer = rcFeeBlock(blocks[0]);
    if (footer.status === 'unknown') return footer;
    const infos = [...entry.body.querySelectorAll('div.shipping--info')];
    if (infos.length > 1 || entry.body.querySelectorAll('div.shipping--group').length > 1 || entry.lists > 1) return rcUnknown('묶음 안에 배송 그룹이 여러 개');
    if (infos.length === 1) {
      const shown = [...infos[0].querySelectorAll('strong.text__value')].filter(strong => !strong.closest('[role="deletion"],del,s'));
      const amount = shown.length === 1 ? gcPrice(shown[0].textContent) : shown.length === 0 ? 0 : null;
      if (amount === null || amount !== footer.amount) return rcUnknown('배송비 안내 금액과 묶음 합계 배송비가 다름');
    }
    return footer;
  }
  // 페이지 주문 요약 배송비(선택 안전장치): li.list-item__delivery span.amount 정확히 1, 'N원'·'무료'만 읽는다(그 밖 null = 대조 생략).
  function rcSummaryFee() {
    const nodes = [...document.querySelectorAll('li.list-item__delivery span.amount')];
    if (nodes.length !== 1) return null;
    const text = gcNorm(nodes[0].textContent).replace(/\s/g, '');
    if (text === '무료') return 0;
    const match = text.match(/^(\d{1,3}(?:,\d{3})*|\d+)원$/);
    return match ? Number(match[1].replace(/,/g, '')) : null;
  }
  function extractReal() {
    const unread = [];
    const excluded = [];
    const rows = [];
    const entries = [];
    const allowed = { rows: new Set(), checkboxes: new Set(), orders: new Set(), items: new Set(), lists: new Set(), thumbs: new Set() };
    const ignored = [];
    const scopes = [...document.querySelectorAll(GC.scope)];
    const scope = scopes.length === 1 && scopes[0].closest('#cart_list') ? scopes[0] : null;
    const hasControls = node => gcHasAny(node, GC.link) || gcHasAny(node, GC.anyControl) || gcHasAny(node, GC.cartControls) || gcHasAny(node, GC.structure);
    if (!scope) unread.push('scope');
    for (const child of scope ? scope.children : []) {
      if (child.matches('li.cart--basket')) { entries.push({ node: child }); continue; }
      ignored.push(child);
      if (hasControls(child)) unread.push('unknown-scope-child');
    }
    for (const entry of entries) {
      const bodies = gcKids(entry.node, 'div.cart--basket_body');
      Object.assign(entry, { body: bodies[0] || null, footers: gcKids(entry.node, 'div.cart--basket_footer'), lists: 0, products: [], failed: bodies.length !== 1 });
      if (bodies.length !== 1) { unread.push('basket'); ignored.push(entry.node); continue; }
      const lists = [...entry.body.querySelectorAll('ul.order--list')].filter(list => !list.parentElement?.closest('ul.order--list'));
      entry.lists = lists.length;
      for (const list of lists) {
        allowed.lists.add(list);
        for (const order of gcKids(list, 'li.order--idx')) {
          allowed.orders.add(order);
          const items = gcKids(order, 'div.item');
          const buyboxes = [...order.querySelectorAll('.box__buybox')];
          ignored.push(...buyboxes);
          const inBuybox = node => buyboxes.some(box => box.contains(node));
          const others = [...order.children].filter(child => !items.includes(child) && !buyboxes.includes(child));
          // 규칙 4: buybox 존재만으로 거부하지 않는다 — 장바구니 제어가 든 buybox 만 그 주문 항목 unread
          //  (실측 추천 구조와 정확히 같은 직속 buybox 1개는 제어 검사에서 뺀다 — rcRecoBuybox)
          const reco = buyboxes.length === 1 && rcRecoBuybox(buyboxes[0], order, items);
          const orderReason = !reco && buyboxes.some(box => box.querySelector(RC_BUYBOX_CONTROLS)) ? 'buybox'
            : items.length !== 1 ? 'order-item' : others.some(hasControls) ? 'unknown-order-child' : null;
          if (orderReason) { unread.push(orderReason); entry.failed = true; }
          for (const item of items) {
            allowed.items.add(item);
            const infos = gcKids(item, 'div.item_info');
            const dls = infos.flatMap(info => gcKids(info, 'dl.unit--item')).filter(dl => !inBuybox(dl));
            dls.forEach(dl => allowed.rows.add(dl));
            const thumbAreas = gcKids(item, 'div.item_img'); // G1: 썸네일 보조 링크(항목마다 item_img 1개일 때만)
            const thumb = thumbAreas.length === 1 ? rcThumbLink(thumbAreas[0], dls) : null;
            if (thumb) allowed.thumbs.add(thumb);
            const checks = gcKids(item, 'div.item_check');
            const boxes = checks.length === 1 ? [...checks[0].querySelectorAll('input[type="checkbox"]')] : [];
            boxes.forEach(box => allowed.checkboxes.add(box));
            if (orderReason) continue;
            if (infos.length !== 1 || !dls.length) { unread.push('order-item'); entry.failed = true; continue; }
            let selectReason = null;
            if (boxes.length !== 1 || boxes[0].disabled || !rcShown(boxes[0], item)) selectReason = 'checkbox';
            else if ([...item.querySelectorAll(GC.selectLike)].some(node => node !== boxes[0] && !gcExactCoupon(node) && !inBuybox(node))) selectReason = 'selection-control';
            for (const dl of dls) rows.push({ dl, entry, selectReason, checked: boxes.length === 1 ? boxes[0].checked === true : null });
          }
        }
      }
    }
    // 허용 경로 밖 상품 구조(규칙 5): 줄·수량 입력란은 문서 전체, 상품 링크·체크박스·주문 구조는 장바구니 범위 안. 무시한 영역(안내·buybox) 안은 각자 규칙으로 판정했다.
    const inIgnored = node => ignored.some(area => area.contains(node));
    const inRow = node => Boolean(node.closest('dl.unit--item')) && allowed.rows.has(node.closest('dl.unit--item'));
    const outside = (root, selector, ok) => [...root.querySelectorAll(selector)].some(node => !inIgnored(node) && !ok(node));
    if (outside(document, 'dl.unit--item', node => allowed.rows.has(node))
      || outside(document, GC.qty, inRow)
      || (scope && (outside(scope, GC.link, node => inRow(node) || allowed.thumbs.has(node))
        || outside(scope, 'div.item', node => allowed.items.has(node))
        || outside(scope, 'li.order--idx', node => allowed.orders.has(node))
        || outside(scope, 'ul.order--list', node => allowed.lists.has(node))
        || outside(scope, 'div.item_check input[type="checkbox"]', node => allowed.checkboxes.has(node))))) unread.push('outside-path');
    const now = Date.now();
    const products = [];
    for (const row of rows) {
      let reason = null;
      if (gcHidden(row.dl, scope.parentElement)) reason = 'hidden-row';
      else if ([...row.dl.classList].some(token => /^case_/.test(token) && !GC_KNOWN_CASE.has(token))) reason = 'unknown-row-state';
      else if (row.dl.classList.contains('case_soldout') || row.dl.querySelector('div.section.item_soldout')) { excluded.push({ reason: 'soldout' }); continue; }
      else if (row.selectReason) reason = row.selectReason;
      const read = reason ? null : rcReadRow(row.dl);
      if (read?.reason) reason = read.reason;
      // v1.2.3: 체크 해제가 확실한 줄(항목 체크박스 정확히 1·사용 가능·보임·다른 선택 요소 없음 = selectReason 없음, checked false)은
      //  줄 내용을 읽지 못해도 가져오기 대상이 아니므로 전체를 막지 않고 제외 기록만 남긴다(품목·배송비 계산에 쓰지 않음).
      //  선택 여부를 확인할 수 없는 줄(checkbox·selection-control)·체크된 줄·주문 항목/묶음/범위 구조 사유는 그대로 전체 unread.
      if (reason && !row.selectReason && row.checked === false && reason !== 'selection-control' && reason !== 'checkbox') { excluded.push({ reason: 'unchecked-unread' }); continue; }
      if (reason) { unread.push(reason); row.entry.failed = true; continue; }
      const f = read.fields;
      const item = {
        id: `gm-${now}-${products.length}`, selected: row.checked === true, name: f.name, option: f.optionText || 'EA',
        quantity: f.quantity, totalPrice: f.totalPrice, unitPrice: Math.round(f.totalPrice / f.quantity), source: 'G마켓', url: f.href,
        sellerKey: UNVERIFIED_KEY
      };
      if (f.optionText) item.optionText = f.optionText;
      // origin.line 은 null(줄 보조 id dd.unit--item_desc 는 저장·회차 간 동일성 근거가 아님). 같은 상품·같은 옵션 줄은 occ 로 구분.
      item.origin = { v: 1, mall: 'G마켓', seller: null, sellerEvidence: 'none', product: `goodscode:${f.code}`, productEvidence: 'goodscode', variant: f.optionText, line: null, lineEvidence: 'none', occ: 0, confidence: 'high' };
      item.extracted = B.extractedOf(item);
      products.push(item);
      row.entry.products.push(item);
    }
    B.assignOcc(products);
    // 배송 그룹 = 판매자 묶음(li.cart--basket) 하나. 묶음 표지(group.seller) = 'basket-members:<정렬 members JSON>' — 판매자 식별값이 아니라
    //  같은 장바구니 구성을 다시 가져오면 같은 값이 되는 표지(조정자 exact 승계: seller·members 동일). 구성이 바뀌면 다른 표지 → 자동 승계 없음(S1).
    const groups = entries.filter(entry => entry.products.length).map(entry => {
      const members = entry.products.map(item => B.memberKey(item.origin)).sort();
      const marker = JSON.stringify(members);
      const key = `basket:${marker}`;
      entry.products.forEach(item => { item.sellerKey = key; });
      const parsed = entry.failed ? rcUnknown('묶음 안에 읽지 못한 줄이 있음') : rcBasketFee(entry);
      return { key, members, parsed, selected: entry.products.some(item => item.selected) };
    });
    // 선택 안전장치: 모든 상품이 선택되고 모든 묶음 배송비가 확인된 경우에만 페이지 요약 배송비와 유료 합계를 대조 — 다르면 G마켓 배송비 전부 unknown.
    const summary = rcSummaryFee();
    if (summary !== null && products.length && products.every(item => item.selected) && groups.every(g => g.parsed.status !== 'unknown')) {
      const paid = groups.reduce((sum, g) => sum + (g.parsed.status === 'paid' ? g.parsed.amount : 0), 0);
      if (paid !== summary) groups.forEach(g => { g.parsed = rcUnknown('주문 요약 배송비 합계와 묶음 배송비 합계가 다름'); });
    }
    const delivery = groups.filter(g => g.parsed.status !== 'free').map((g, index) => ({
      id: `gm-shipping-${now}-${index}`, selected: g.selected, name: '배송비', option: '', quantity: 1,
      totalPrice: g.parsed.status === 'paid' ? g.parsed.amount : 0, unitPrice: g.parsed.status === 'paid' ? g.parsed.amount : 0,
      source: 'G마켓', url: location.href, sellerKey: g.key,
      shipping: {
        status: g.parsed.status, sellerKey: g.key, evidence: g.parsed.evidence,
        group: { v: 1, mall: 'G마켓', seller: `basket-members:${JSON.stringify(g.members)}`, sellerEvidence: 'basket-members', members: g.members, memberEvidence: 'basket' }
      }
    }));
    const rowControls = products.length;
    const complete = unread.length === 0 && products.length > 0 && products.every(item => item.origin.confidence === 'high');
    return {
      mall: 'G마켓', pageUrl: location.href, extractedAt: new Date().toISOString(),
      items: [...products, ...delivery], detectedRoots: rows.length,
      detectedLinks: scope ? scope.querySelectorAll(GC.link).length : 0,
      namedItems: products.length, pricedItems: products.length, shippingItems: delivery.length,
      shippingGroups: groups.map(g => ({ sellerKey: g.key, status: g.parsed.status, amount: g.parsed.amount, selected: g.selected, products: g.members.length })),
      coverage: {
        links: products.length, cards: allowed.items.size, roots: rows.length, items: products.length, excluded,
        unread: unread.map(reason => ({ reason: RC_REASONS[reason] || reason })), mergedCards: 0,
        rowEvidence: rows.length > 0 && rowControls + excluded.length === rows.length ? 'quantity-controls' : 'insufficient',
        rowControls, nestedCards: 0, complete,
        products: products.map(item => ({ key: B.originKey(item.origin), selected: item.selected }))
      }
    };
  }

  window.ShopExtractors = window.ShopExtractors || {};
  window.ShopExtractors.gmarket = {
    matches: host => /(^|\.)gmarket\.(co\.kr|com)$/i.test(host),
    // 계약 v3.5 첫 구현(가상 DOM 검증 전용). content.js·저장 경로에 연결하지 않는다.
    extractContract,
    // P0-3(H-GM-P0-1): 제품 extract() 는 항상 실제 장바구니 구조 판독만 한다. 표지 없음·구조 불명 → items 0·complete:false(unread 사유 기록).
    extract() {
      return extractReal();
    },
    // 시험 전용: 이전 합성 구조 fixture 로 과거 휴리스틱 판독 규칙을 검증하는 기존 시험만 tests/unit/helpers/dom.js 가 부른다.
    //  content.js·팝업 등 제품 경로는 extract() 만 부르며 이 함수에 도달하지 않는다(GMR-8b 고정).
    extractLegacyForTests() {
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
