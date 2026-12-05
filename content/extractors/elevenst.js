(function () {
  const B = window.CartExtractorBase;
  const PRODUCT_LINKS = '.prd_name > a[href*="11st.co.kr/products/"],a[data-log-body][name][href*="11st.co.kr/products/"]';
  const UNVERIFIED_KEY = '11st-unverified';
  // 실제 11번가 호환(사용자 승인 설계, 2026-12-05 — G0-A DevTools 개수 확인):
  //  수량 입력란 = 행마다 1개(type tel, display:none 이라 화면 크기 0 — 행이 보이면 입력란이 렌더되지 않아도 허용). button.btn_count_modify 는 수량 근거가 아니다.
  const ROW_CONTROLS = 'input.input_count_modify,input[name^="qty_"]';
  // 행 금액 = 행 안의 금액 상자([id^=price_box_][id$=_sale_price]) 숫자만. 행 밖 판매자 합계(.total_price)는 쓰지 않는다.
  const ROW_PRICE_BOX = '[id^="price_box_"][id$="_sale_price"]';
  const PRICE_NUMBER = 'i.number,.number';
  const CHECKBOX = 'input[type="checkbox"]';
  const FEE = '[id^="delivery_fee_sum_"]';
  const SELLER_TOTAL = '.total_price';
  // P2CR-C1·G0(2026-12-04): 장바구니 행 컨테이너. 실제 = li.s_cart_prd(7행, 중첩 0), '.prd_item' 은 실제 0개 — 합성 fixture 호환으로 함께 둔다.
  //  행 = 상품 링크의 가장 가까운 행 컨테이너(작은 조상 추정 방식은 쓰지 않음 — 결함 B: 체크박스 없는 하위 영역을 행으로 잡아 선택 기본값 true).
  const ROW_CONTAINER = '.prd_item,li.s_cart_prd';
  const OPTION = ['.option_txt', '.prd_option', '[class*="option"]', '[class*="selected"]', '[class*="variant"]', '[class*="choice"]'];
  const all = (root, selector) => [...root.querySelectorAll(selector)];

  function logBody(element) {
    try { return JSON.parse(element?.getAttribute('data-log-body') || '{}'); }
    catch { return {}; }
  }
  const presentValue = value => value !== undefined && value !== null;
  // 행 판독: 상품 링크·수량 입력란(type hidden 아님)·금액 상자·체크박스가 각각 정확히 1개여야 한다. 하나라도 어긋나면 issues(→ unread, complete:false).
  //  수량 = 입력란 값(양의 정수). data-log-body.order_quantity 가 있으면 같아야 한다. 선택 = 행의 체크박스 하나의 checked(불명이면 판독 실패 — 기본값 true 없음).
  function readRow(row, links) {
    const issues = [];
    if (links.length !== 1) issues.push('한 행에 상품 링크가 하나가 아님');
    const inputs = all(row, ROW_CONTROLS);
    let count = null;
    if (inputs.length !== 1) issues.push('한 행에 수량 입력란이 하나가 아님');
    else if (String(inputs[0].getAttribute('type') || '').trim().toLowerCase() === 'hidden') issues.push('수량 입력란이 숨은 입력(hidden)');
    else {
      const raw = String(inputs[0].value ?? '').trim();
      count = /^[1-9]\d{0,4}$/.test(raw) ? Number(raw) : null;
      const logged = logBody(inputs[0]).order_quantity;
      if (count === null) issues.push('수량 값이 양의 정수가 아님');
      else if (presentValue(logged) && !(/^\d{1,5}$/.test(String(logged).trim()) && Number(String(logged).trim()) === count)) {
        issues.push('수량 값과 수량 기록이 다름');
        count = null;
      }
    }
    const boxes = all(row, CHECKBOX);
    const selected = boxes.length === 1 ? boxes[0].checked === true : null;
    if (selected === null) issues.push('선택 여부를 확인할 수 없음');
    const priceBoxes = all(row, ROW_PRICE_BOX);
    const totalPrice = priceBoxes.length === 1 ? B.money(priceBoxes[0].querySelector(PRICE_NUMBER)?.textContent) : 0;
    if (priceBoxes.length !== 1) issues.push('한 행에 금액 영역이 하나가 아님');
    // 장바구니 줄 번호(basket_sequence): 상품 링크 → 행의 수량 입력란 순. 없으면 null(추측하지 않음).
    const link = links[0];
    const linkSeq = logBody(link).basket_sequence;
    const inputSeq = inputs.length === 1 ? logBody(inputs[0]).basket_sequence : undefined;
    const sequence = linkSeq ? String(linkSeq) : inputSeq ? String(inputSeq) : null;
    return { row, link, links, count, selected, totalPrice, sequence, issues, controls: inputs.length, validQuantity: count !== null };
  }
  // P2-2c 식별 정보(§13-4). DOM 에서 읽은 값만 쓰고, 없으면 null + evidence 'none'.
  //  판매자: 검증된 판매자 식별값이 없으므로(행의 price_box 키는 행마다 다르고, 행 log 의 어떤 값도 배송비 요소 키와 맞지 않음 — G0-A) 항상 null.
  //  상품 대응은 product + variant + line 으로 한다.
  function originOf(item, link, sequence) {
    const href = String(link.href || '');
    const number = href.match(/11st\.co\.kr\/products\/(\d+)/)?.[1];
    const product = number ? { product: `products:${number}`, productEvidence: 'products-path' }
      : href ? { product: `url:${href.split('#')[0]}`, productEvidence: 'url' } : { product: null, productEvidence: 'none' };
    const line = sequence ? { line: `basket:${sequence}`, lineEvidence: 'basket_sequence' } : { line: null, lineEvidence: 'none' };
    const confidence = !product.product ? 'low' : line.line ? 'high' : 'medium';
    return { v: 1, mall: '11번가', seller: null, sellerEvidence: 'none', ...product, variant: item.optionText || '', ...line, occ: 0, confidence };
  }
  function productItem(entry, index) {
    const { row, link, count } = entry;
    const name = (link.getAttribute('name') || logBody(link).content_name || link.textContent || '')
      .replace(/^\s*상품명\s*[:：]\s*/i, '').replace(/\s+/g, ' ').trim();
    const totalPrice = entry.totalPrice;
    const item = {
      id: `11st-${Date.now()}-${index}`,
      selected: entry.selected === true,
      name,
      option: 'EA',
      quantity: count || 0,
      totalPrice,
      unitPrice: count ? Math.round(totalPrice / count) : 0,
      source: '11번가',
      url: link.href || location.href,
      sellerKey: UNVERIFIED_KEY
    };
    if (!count) item.quantityStatus = 'unknown';
    // P2-1: 옵션으로 표시된 글자만 읽는다(실제 11번가 옵션 표시 구조는 미검증 — 확인되지 않으면 비워 둠).
    const option = B.optionText(row, OPTION, { exclude: PRODUCT_LINKS });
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
  // 판매자(배송) 영역 판정 — 클래스 이름에 기대지 않고 구조로만(사용자 승인 설계 2026-12-05).
  //  유료 영역: 배송비 요소 [id^=delivery_fee_sum_] 마다 '행 컨테이너를 가진 가장 가까운 조상'. 아래를 모두 만족할 때만 인정:
  //   배송비 요소 정확히 1개(보임, 행 밖) · 행을 가진 ul 정확히 1개(영역의 모든 행의 가장 가까운 ul 이 그 하나) · 행 밖 판매자 합계(.total_price) 정확히 1개 ·
  //   다른 후보와 행 겹침·중첩 없음 · 같은 배송비 키를 가진 다른 후보 없음 · 영역의 모든 행이 정상 판독.
  //  무료 후보 영역: 인정된 유료 영역에 속하지 않는 행의 ul 에서 시작해, 그 ul 의 행만 가진 가장 큰 조상(부모는 행이 더 많음).
  //   배송비 요소 0 · 판매자 합계 1 · 행을 가진 ul 1 · 모든 행 정상 · 모든 상품에 줄 번호 · 같은 구성의 다른 무료 후보 없음 → 'unknown' 1행(무료·0원 자동 판정 없음).
  //  그 밖 행 = 판매자 미확인('unknown', 기존과 같음). 어느 영역도 다른 영역의 행·금액을 가져오지 않는다.
  function sectionsOf(rowEntries) {
    const validRows = new Set(rowEntries.filter(entry => entry.product && !entry.issues.length).map(entry => entry.row));
    const productOfRow = new Map(rowEntries.filter(entry => entry.product).map(entry => [entry.row, entry.product]));
    const rowsIn = node => all(node, ROW_CONTAINER);
    const rowUls = node => all(node, 'ul').filter(ul => ul.querySelector(ROW_CONTAINER));
    const sellerTotals = node => all(node, SELLER_TOTAL).filter(element => !element.closest(ROW_CONTAINER));
    // 행 목록 ul 판정(묶음 배송 중첩 목록 — 실제 G0-A 진단 7·8, 사용자 승인 2026-12-06): 실제 3상품 영역은
    //  ul.bundle-list > li.group_prd > ul > li.s_cart_prd 로 행을 가진 ul 이 바깥·안쪽 2개다. 아래를 모두 만족할 때만 '행 목록 하나'로 본다.
    //  ① rows 가 있고 모든 행의 가장 가까운 ul 이 같은 U ② node 안의 행을 가진 다른 ul 은 모두 U 의 조상이고 행 집합이 U 와 정확히 같음(객체 동일성)
    //  ③ U 의 행 집합 = rows(객체 동일성), node !== U, node.contains(U). 행이 다른 안쪽 ul 로 나뉘거나 바깥 ul 에 행이 더 있으면 거부.
    const sameRowSet = (a, b) => a.length === b.length && a.every(item => b.includes(item));
    const sameUl = (node, rows) => {
      if (!rows.length) return false;
      const U = rows[0].parentElement?.closest('ul');
      if (!U || !rows.every(row => row.parentElement?.closest('ul') === U)) return false;
      if (node === U || !node.contains(U)) return false;
      const uRows = all(U, ROW_CONTAINER);
      if (!sameRowSet(uRows, rows)) return false;
      return rowUls(node).every(ul => ul === U || (ul.contains(U) && sameRowSet(all(ul, ROW_CONTAINER), uRows)));
    };
    const candidates = [];
    for (const fee of all(document, FEE)) {
      let section = fee.parentElement;
      while (section && !section.querySelector(ROW_CONTAINER)) section = section.parentElement;
      if (!section) continue;
      const rows = rowsIn(section);
      const key = fee.id.slice('delivery_fee_sum_'.length);
      // 키가 미확인·무료 후보 묶음 키와 겹치면(배송비 요소 id 가 우연히 같은 글자) 묶음이 섞일 수 있어 인정하지 않는다
      const ok = Boolean(key) && key !== UNVERIFIED_KEY && !key.startsWith('section:') && B.visible(fee) && !fee.closest(ROW_CONTAINER) && all(section, FEE).length === 1
        && sameUl(section, rows) && sellerTotals(section).length === 1 && rows.every(row => validRows.has(row));
      if (ok) candidates.push({ fee, section, rows, key });
    }
    const conflicts = (a, b) => a.section.contains(b.section) || b.section.contains(a.section)
      || a.rows.some(row => b.rows.includes(row)) || a.key === b.key;
    const paid = candidates.filter(a => !candidates.some(b => b !== a && conflicts(a, b)));
    const covered = new Set(paid.flatMap(section => section.rows));
    const freeCandidates = [];
    const seenUls = new Set();
    for (const entry of rowEntries) {
      if (covered.has(entry.row)) continue;
      const ul = entry.row.parentElement?.closest('ul');
      if (!ul || seenUls.has(ul)) continue;
      seenUls.add(ul);
      const ulRows = rowsIn(ul);
      let section = ul;
      while (section.parentElement && rowsIn(section.parentElement).length === ulRows.length) section = section.parentElement;
      if (!section.parentElement || section === ul) continue;
      const products = ulRows.map(row => productOfRow.get(row));
      const ok = all(section, FEE).length === 0 && sellerTotals(section).length === 1 && sameUl(section, ulRows)
        && ulRows.every(row => validRows.has(row) && !covered.has(row)) && products.every(item => item && item.origin.line);
      if (!ok) continue;
      const members = products.map(item => B.memberKey(item.origin)).sort();
      const lines = products.map(item => item.origin.line).sort();
      freeCandidates.push({ section, rows: ulRows, members, marker: JSON.stringify(members), key: `section:${lines.join(',')}` });
    }
    const free = freeCandidates.filter(a => !freeCandidates.some(b => b !== a
      && (b.marker === a.marker || b.key === a.key || a.section.contains(b.section) || b.section.contains(a.section))));
    return { paid, free };
  }
  // 배송 그룹별 배송비 행. 유료 영역 = 그 영역 배송비 요소 글자를 기존 parseShipping 으로(무료 표시면 행 없음), 무료 후보 = 'unknown',
  //  판매자 미확인 = 'unknown'. 선택된 상품이 없는 그룹의 배송비 행은 선택 해제.
  //  group.seller 는 배송 그룹 표지이며 판매자 식별값이 아니다: 유료 'delivery_fee_sum:<키>'(키가 영구 판매자 id 라고 가정하지 않음 — 바뀌면 조정자 규칙상 S1),
  //  무료 후보 'section-members:<정렬 members JSON>'(구성이 바뀌면 다른 표지 → 자동 승계 없음).
  // 유료 배송비 금액 판독(사용자 승인 최소 수정 2026-12-05, 실제 G0-A·진단 6): 실제 배송비 요소는 dd 안 i.number 로 자기 글자가 숫자만("3,000")이고
  //  '원'은 바로 뒤 텍스트 노드다 — 요소 글자만 parseShipping 에 넘기면 '금액 없음'(unknown)이 된다. 아래를 모두 만족할 때만 원화 유료 배송비로 본다
  //  (영역 검증·배송비 요소 1개·보임은 sectionsOf 가 이미 보장): 자식 요소 없음 · 자기 글자 = 콤마 묶음 양의 정수 · 다음 형제(공백 텍스트 건너뜀)가 정확히 '원' 텍스트 ·
  //  부모 글자에 숫자 토큰 정확히 1개 · 무료·조건·할인·추가·정책 단어 없음(parseShipping 의 FREE·CONDITION·SURCHARGE·OTHER·NON_CHARGE 단어를 보수적으로 옮김) ·
  //  부모 글자 모양 '[배송비] 금액원'. 하나라도 어긋나면 null → 기존 parseShipping(요소 글자) 그대로(불확실하면 unknown, 0 을 무료로 바꾸지 않음).
  const FEE_DIGITS = /^(?:\d{1,3}(?:,\d{3})+|\d+)$/;
  const FEE_PARENT_SHAPE = /^(?:배송비)?\s*\d[\d,]*\s*원$/;
  const FEE_PARENT_WORDS = /무료|조건|이상|미만|초과|이하|부터|구매|결제|주문|남음|남았|까지|기준|추가|도서|산간|제주|반품|교환|할인|쿠폰|적립|합계|상품|금액|정책|예시|안내|예상|참고|만/;
  function separatedWonFee(fee) {
    if (!fee || fee.children.length) return null;
    const own = String(fee.textContent || '').trim();
    if (!FEE_DIGITS.test(own)) return null;
    const amount = Number(own.replace(/,/g, ''));
    if (!Number.isSafeInteger(amount) || amount <= 0) return null;
    let next = fee.nextSibling;
    while (next && next.nodeType === 3 && !String(next.nodeValue).trim()) next = next.nextSibling;
    if (!next || next.nodeType !== 3 || String(next.nodeValue).trim() !== '원') return null;
    const text = String(fee.parentElement?.textContent || '').replace(/\s+/g, ' ').trim();
    const numbers = text.match(/\d[\d,.]*/g) || [];
    if (numbers.length !== 1 || numbers[0] !== own) return null;
    if (FEE_PARENT_WORDS.test(text.replace(/^배송비/, '')) || !FEE_PARENT_SHAPE.test(text)) return null;
    return { status: 'paid', amount, evidence: 'delivery_fee_sum 숫자+원' };
  }
  function shippingItems(entries, sections) {
    const groups = [];
    const byKey = new Map();
    const sectionOf = new Map();
    for (const section of sections.paid) for (const row of section.rows) sectionOf.set(row, { kind: 'paid', section });
    for (const section of sections.free) for (const row of section.rows) sectionOf.set(row, { kind: 'free', section });
    for (const entry of entries) {
      const found = sectionOf.get(entry.row);
      const kind = found?.kind || 'unverified';
      const key = found ? found.section.key : UNVERIFIED_KEY;
      if (!byKey.has(key)) { byKey.set(key, { key, kind, section: found?.section, products: [] }); groups.push(byKey.get(key)); }
      byKey.get(key).products.push(entry.product);
    }
    return groups.map((g, index) => {
      for (const item of g.products) item.sellerKey = g.key;
      const members = g.products.map(item => B.memberKey(item.origin)).sort();
      let group;
      let parsed;
      if (g.kind === 'paid') {
        group = { v: 1, mall: '11번가', seller: `delivery_fee_sum:${g.key}`, sellerEvidence: 'delivery_fee_sum', members, memberEvidence: 'delivery_fee_sum' };
        parsed = separatedWonFee(g.section.fee) || B.parseShipping(String(g.section.fee.textContent || '').replace(/\s+/g, ' ').trim());
      } else if (g.kind === 'free') {
        group = { v: 1, mall: '11번가', seller: `section-members:${g.section.marker}`, sellerEvidence: 'section-members', members, memberEvidence: 'section-members' };
        parsed = { status: 'unknown', amount: 0, evidence: '배송비 표시 없음(무료 여부 미확인)' };
      } else {
        group = { v: 1, mall: '11번가', seller: null, sellerEvidence: 'none', members, memberEvidence: 'unverified' };
        parsed = { status: 'unknown', amount: 0, evidence: '판매자 영역을 찾지 못함' };
      }
      const selected = g.products.some(item => item.selected);
      const out = { sellerKey: g.key, status: parsed.status, amount: parsed.amount, selected };
      if (parsed.status !== 'free') out.item = shippingItem(g.key, parsed, selected, index, group);
      return out;
    });
  }

  // P2-2c 추출 완전성 근거(§13-5). 정책 판단은 하지 않는다.
  //  행 = 상품 링크의 가장 가까운 행 컨테이너. 행 판독 실패(링크·수량·금액·체크박스 개수, 수량 값·기록 불일치)·행 밖 상품 링크·숨김 행·중첩 행·
  //  링크 없는 행·행 밖의 보이는 수량 입력란·서로 다른 행의 줄 번호 중복 → unread(complete:false).
  //  rowEvidence 'quantity-controls' = 보이는 행 컨테이너가 있고 중첩·행 밖 링크가 없으며 모든 행에 올바른 수량 입력란이 정확히 1개.
  function coverageOf(rowEntries, outsideLinks, products) {
    const links = all(document, PRODUCT_LINKS).filter(B.visible);
    const unread = [];
    for (const entry of rowEntries) {
      if (!entry.product) unread.push({ reason: entry.candidate.name ? '가격을 읽지 못함' : '품명을 읽지 못함' });
      for (const reason of entry.issues) unread.push({ reason });
    }
    for (const link of outsideLinks) if (link) unread.push({ reason: '품목 영역으로 읽지 못한 링크' });
    for (const item of products) if (!item.origin.product) unread.push({ reason: '상품 식별값(상품 링크)을 읽지 못함' });
    for (const control of all(document, ROW_CONTROLS)) if (!control.closest(ROW_CONTAINER) && B.visible(control)) unread.push({ reason: '추출기가 인식하지 못한 장바구니 행' });
    // 숨김 행(fail-closed): 화면에 보이지 않는 행 컨테이너 안에 상품 링크가 있으면 조용히 빼지 않고 완전 판독을 막는다.
    for (const hidden of all(document, ROW_CONTAINER).filter(container => !B.visible(container))) {
      if (hidden.querySelector(PRODUCT_LINKS)) unread.push({ reason: '화면에 보이지 않는 장바구니 행' });
    }
    const allContainers = all(document, ROW_CONTAINER).filter(B.visible);
    const containers = allContainers.filter(container => !allContainers.some(other => other !== container && container.contains(other)));
    const nestedContainers = allContainers.length - containers.length;
    if (nestedContainers) unread.push({ reason: '행 컨테이너가 중첩되어 행 경계를 확인할 수 없음' });
    for (const container of containers) if (!rowEntries.some(entry => entry.row === container)) unread.push({ reason: '추출기가 인식하지 못한 장바구니 행' });
    const lines = rowEntries.map(entry => entry.sequence).filter(Boolean);
    const duplicateLines = lines.length - new Set(lines).size;
    if (duplicateLines) unread.push({ reason: '서로 다른 행의 줄 번호가 같음' });
    const rowControls = rowEntries.filter(entry => entry.controls === 1 && entry.validQuantity).length;
    const rowEvidence = containers.length > 0 && nestedContainers === 0 && outsideLinks.length === 0 && rowEntries.length > 0
      && rowEntries.every(entry => entry.controls === 1 && entry.validQuantity) ? 'quantity-controls' : 'insufficient';
    const mergedCards = duplicateLines + rowEntries.reduce((sum, entry) => sum + Math.max(0, entry.links.length - 1, entry.controls - 1), 0);
    const complete = links.length > 0 && unread.length === 0 && mergedCards === 0 && products.length > 0
      && rowEvidence === 'quantity-controls' && products.every(item => item.origin.confidence !== 'low');
    return {
      links: links.length, cards: containers.length, roots: rowEntries.length, items: products.length,
      excluded: [], unread, mergedCards, rowEvidence, rowControls, rowContainers: containers.length, nestedContainers, complete,
      products: products.map(item => ({ key: B.originKey(item.origin), selected: item.selected }))
    };
  }
  window.ShopExtractors = window.ShopExtractors || {};
  window.ShopExtractors.elevenst = {
    matches: host => /(^|\.)11st\.co\.kr$/i.test(host),
    extract() {
      // 행 = 상품 링크의 가장 가까운 행 컨테이너(보이는 행만 품목 — 숨김 행은 coverage 에서 차단). 행 밖 링크는 품목으로 만들지 않는다(차단).
      const byRow = new Map();
      const outsideLinks = [];
      for (const link of all(document, PRODUCT_LINKS)) {
        const row = link.closest(ROW_CONTAINER);
        if (!row) { if (B.visible(link)) outsideLinks.push(link); continue; }
        if (!byRow.has(row)) byRow.set(row, []);
        byRow.get(row).push(link);
      }
      const rowEntries = [...byRow.entries()].filter(([row]) => B.visible(row)).map(([row, links]) => readRow(row, links));
      rowEntries.forEach((entry, index) => {
        entry.candidate = productItem(entry, index);
        entry.product = entry.candidate.name && entry.candidate.totalPrice > 0 ? entry.candidate : null;
      });
      const productEntries = rowEntries.filter(entry => entry.product);
      const products = productEntries.map(entry => entry.product);
      B.assignOcc(products);
      const groups = shippingItems(productEntries, sectionsOf(rowEntries));
      const delivery = groups.map(group => group.item).filter(Boolean);
      return {
        mall: '11번가', pageUrl: location.href, extractedAt: new Date().toISOString(),
        items: [...products, ...delivery], detectedRoots: rowEntries.length,
        detectedLinks: document.querySelectorAll(PRODUCT_LINKS).length,
        namedItems: products.filter(item => item.name).length,
        pricedItems: products.filter(item => item.totalPrice > 0).length,
        shippingItems: delivery.length,
        shippingGroups: groups.map(({ sellerKey, status, amount, selected }) => ({ sellerKey, status, amount, selected })),
        coverage: coverageOf(rowEntries, outsideLinks, products)
      };
    }
  };
})();
