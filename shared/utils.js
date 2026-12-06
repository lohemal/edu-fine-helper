(function () {
  const won = value => `${Number(value || 0).toLocaleString('ko-KR')}원`;
  const SHIPPING_NAME = '배송비';
  const SHIPPING_STATUSES = ['paid', 'free', 'unknown'];
  const isShipping = item => Boolean(item && item.shipping && typeof item.shipping === 'object');
  // v1.2.0 Fix 1(사용자 승인 2026-12-05): v1.1.2 가 저장한 배송비 행 — 실제 v1.1.2 코드(태그 v1.1.2 shared/utils.js normalizeItem 9필드 고정,
  //  content/extractors/elevenst.js·gmarket.js shippingItems)가 만든 형태 전체를 요구한다: 키가 정확히 9개(id·selected·name·option·quantity·totalPrice·
  //  unitPrice·source·url — shipping·origin·provenance·excluded 등 그 밖 키 없음), name '배송비', option '', id = '11st-shipping-<시각>-<순번>'(11번가)
  //  또는 'gm-shipping-<시각>-<순번>'(G마켓, source 와 짝), url = 같은 쇼핑몰 도메인의 페이지 주소(장바구니 location.href)이며 상품 주소가 아님.
  //  이름만 '배송비'인 상품 행(v1.1.2 상품 id '11st-<시각>-<순번>'·상품 주소·origin)은 해당하지 않는다. 사용자가 고친 금액·수량은 허용(정수·0 이상).
  const LEGACY_V112_KEYS = ['id', 'selected', 'name', 'option', 'quantity', 'totalPrice', 'unitPrice', 'source', 'url'];
  const LEGACY_SHIPPING_MALLS = {
    '11번가': { id: /^11st-shipping-\d+-\d+$/, url: /^https:\/\/([a-z0-9-]+\.)*11st\.co\.kr\//i },
    'G마켓': { id: /^gm-shipping-\d+-\d+$/, url: /^https:\/\/([a-z0-9-]+\.)*gmarket\.(co\.kr|com)\//i }
  };
  const isLegacyShippingRow = item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const keys = Object.keys(item);
    if (keys.length !== LEGACY_V112_KEYS.length || !LEGACY_V112_KEYS.every(key => Object.prototype.hasOwnProperty.call(item, key))) return false;
    const mall = Object.prototype.hasOwnProperty.call(LEGACY_SHIPPING_MALLS, item.source) ? LEGACY_SHIPPING_MALLS[item.source] : null;
    if (!mall || typeof item.id !== 'string' || !mall.id.test(item.id) || typeof item.url !== 'string' || !mall.url.test(item.url) || legacyProductOf(item.url) !== null) return false;
    return item.name === SHIPPING_NAME && item.option === '' && typeof item.selected === 'boolean'
      && Number.isInteger(item.quantity) && item.quantity >= 1 && Number.isFinite(item.totalPrice) && item.totalPrice >= 0 && Number.isFinite(item.unitPrice) && item.unitPrice >= 0;
  };
  // L-SHIP-NAME(사용자 승인 2026-12-05): 정상 상품 식별 — origin 이 객체이고 origin.product 가 비어 있지 않은 문자열(조정자 대응의 상품 식별 기준 hasProduct 와 같음).
  const hasProductOrigin = item => Boolean(item && item.origin && typeof item.origin === 'object' && !Array.isArray(item.origin)
    && typeof item.origin.product === 'string' && item.origin.product !== '');
  // 배송비 행 종류 판별(신규 형식 shipping 객체 또는 v1.1.2 배송비 행) — 조정자 짝 종류 검사·편집기 짝 후보 공용
  const isShippingLike = item => isShipping(item) || isLegacyShippingRow(item);
  // P2-2c: 추출기가 만든 식별 메타데이터(origin·extracted·shipping.group, 설계 §13-4·§13-18)는 사용자가 편집하지 않으며
  // 정규화에서 그대로 보존한다(값을 만들거나 고치지 않음). 객체가 아니면 버린다.
  const metaCopy = value => (value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : undefined);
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
    const group = metaCopy(previous.group);
    if (group) shipping.group = group;
    return shipping;
  };

  // P2-1 규격·옵션
  //  - option     : Excel "규격" 열 값. v1.1.1 저장 데이터와 호환되도록 필드명을 유지한다.
  //                 필드가 없을 때(이전 형식·새 행)만 v1.1.1 기본값 EA 를 쓰고, 사용자가 입력하거나 비운 값은 그대로 둔다
  //                 (앞뒤 공백만 정리). 배송비 행은 규격이 없다.
  //  - optionText : 쇼핑몰 장바구니에 표시된 옵션 원문(색상·크기·용량 등). 규격·상품명과 섞지 않고 별도로 보존하며,
  //                 확인된 경우에만 둔다(없는 옵션을 만들지 않음). Excel 열은 추가하지 않는다.
  const DEFAULT_SPEC = 'EA';
  const normalizeSpec = (item, shippingRow) => {
    if (shippingRow) return '';
    if (item.option === undefined || item.option === null) return DEFAULT_SPEC;
    return String(item.option).trim();
  };
  const cleanOptionText = value => String(value ?? '').replace(/\s+/g, ' ').trim();

  const normalizeItem = (item = {}) => {
    const name = cleanName(item.name);
    // L-SHIP-NAME: 이름만으로 배송비를 정하지 않는다 — 이름이 '배송비'여도 정상 상품 식별(origin.product)이 있으면 일반 상품.
    //  origin 이 없거나 손상·불완전하면 기존대로 배송비 행(직접 추가·이전 형식·v1.1.2 배송비 행 호환, 손상 관측은 판독 모순으로 fail-closed)
    const shippingRow = name === SHIPPING_NAME && !hasProductOrigin(item);
    const totalPrice = Math.max(0, Math.round(Number(item.totalPrice) || 0));
    const rawQuantity = Math.floor(Number(item.quantity) || 0);
    // 추출기가 수량을 확인하지 못한 품목은 1로 대체하지 않고 unknown 으로 유지한다.
    // 사용자가 1 이상을 입력하면 그 값으로 확정된다.
    const quantityUnknown = !shippingRow && item.quantityStatus === 'unknown' && rawQuantity < 1;
    const quantity = quantityUnknown ? 0 : Math.max(1, rawQuantity || 1);
    const option = normalizeSpec(item, shippingRow);
    const optionText = shippingRow ? '' : cleanOptionText(item.optionText);
    const normalized = {
      id: item.id || crypto.randomUUID(),
      selected: item.selected !== false,
      name, option, quantity, totalPrice,
      unitPrice: quantity ? Math.round(totalPrice / quantity) : 0,
      source: item.source || '직접 추가',
      url: item.url || ''
    };
    if (optionText) normalized.optionText = optionText;
    if (quantityUnknown) normalized.quantityStatus = 'unknown';
    if (item.sellerKey) normalized.sellerKey = String(item.sellerKey);
    if (shippingRow) normalized.shipping = normalizeShipping(item, totalPrice);
    const origin = metaCopy(item.origin);
    const extracted = metaCopy(item.extracted);
    if (origin) normalized.origin = origin;
    if (extracted) normalized.extracted = extracted;
    // P2-2d3 2차(결정 ③ B·§13-17): Excel 제외 상태 { reason:'unchecked', since, requestId } — 조정자만 쓰고 정규화(편집기 저장 포함)에서 그대로 보존
    //  Codex M-D3P2-1: 손상 값도 버리지 않고 그대로 보존(버리면 조용히 활성 품목이 됨) — 정상 판별은 isExcludedRecord, 손상은 Excel 차단
    if (item.excluded !== undefined) normalized.excluded = JSON.parse(JSON.stringify(item.excluded ?? null));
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
    if (!items.filter(item => !isExcludedRecord(item.excluded)).length) errors.push('품목이 없습니다.');
    items.forEach((item, index) => {
      if (isExcludedRecord(item.excluded)) return; // §13-17: Excel 제외 품목은 출력하지 않으므로 출력 검사 대상 아님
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
      if (isSplitRow(item)) {
        // C-1(P0-3 사용자 승인): G마켓 상품은 Excel 에서 2행으로 나눠 금액을 맞춘다(수량합·금액합 = 장바구니). 확인용 경고만 남긴다.
        const [[q1, u1], [q2, u2]] = splitParts(item);
        const message = `총금액 ${won(item.totalPrice)} ÷ ${item.quantity}개가 나누어떨어지지 않습니다. Excel에서 2행으로 나눠 금액을 맞춤: ${won(u1)} × ${q1} + ${won(u2)} × ${q2} = ${won(item.totalPrice)}.`;
        warnings.push(`${row}: ${message}`);
        issues.push({ index, type: 'rounding', message, diff: 0, split: true });
      } else if (item.quantity >= 1 && item.totalPrice >= 1 && item.totalPrice % item.quantity !== 0) {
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

  // C-1(P0-3 사용자 승인): G마켓 상품의 총금액이 수량으로 나누어떨어지지 않을 때만 Excel 에서 같은 품명·규격 2행으로 나눈다.
  //  u = floor(총금액/수량), r = 총금액 % 수량 → [(수량−r)개 × u] + [r개 × (u+1)] — 수량합·금액합이 정확히 같다.
  //  저장 품목·편집기 행은 나누지 않는다. 11번가·직접 추가·배송비 행은 그대로(1행, 반올림 단가).
  const isSplitRow = item => item.source === 'G마켓' && !isShipping(item) && Number.isInteger(item.quantity) && item.quantity >= 1
    && Number.isInteger(item.totalPrice) && item.totalPrice >= 1 && item.totalPrice % item.quantity !== 0;
  const splitParts = item => {
    const u = Math.floor(item.totalPrice / item.quantity);
    const r = item.totalPrice % item.quantity;
    return [[item.quantity - r, u], [r, u + 1]];
  };
  // 에듀파인 업로드 행 (열 순서·형식은 v1.1.1 그대로: 내용 / 규격 / 단위 / 수량 / 예상단가)
  //  - 미확인(unknown)·무료(free) 배송비는 금액이 없으므로 행을 만들지 않는다 (0원으로 확정하지 않음).
  const exportRows = rawItems => {
    const items = (rawItems || []).map(normalizeItem).filter(item => !isExcludedRecord(item.excluded) && (!isShipping(item) || item.shipping.status === 'paid')); // §13-17: 제외 품목은 Excel 행에서 뺀다(5열 불변)
    return [
      ['내용', '규격', '단위', '수량', '예상단가'],
      ...items.flatMap(item => isSplitRow(item)
        ? splitParts(item).map(([quantity, unitPrice]) => [cleanName(item.name), item.option, '', quantity, unitPrice])
        : [[cleanName(item.name), item.option, '', item.quantity, item.unitPrice]])
    ];
  };

  // 다시 가져올 때 중복 판정 키. 일반 품목은 v1.1.1 규칙(품명+규격+총금액)을 유지하고,
  // P2-1: 쇼핑몰 옵션 원문이 있으면 키에 더해, 같은 이름·같은 금액의 서로 다른 옵션 상품을 하나로 합치지 않는다
  // (옵션이 없는 품목의 키는 v1.1.1 과 같다).
  // 배송비는 판매자(배송 그룹)별로 구분해 서로 다른 판매자의 동일 금액·미확인 배송비가 사라지지 않게 한다.
  const dedupKey = raw => {
    const item = normalizeItem(raw);
    const base = `${item.name}|${item.option}|${item.totalPrice}${item.optionText ? `|opt:${item.optionText}` : ''}`;
    return isShipping(item) ? `${base}|${item.source}|${item.sellerKey || ''}` : base;
  };

  // 가져오기 중복 판정 키(2026-12-04 사용자 승인 B, 계약 N1·N2·N4·N7 — §13 표 316~322행):
  //  N1 다른 쇼핑몰 품목은 합치지 않는다(키에 쇼핑몰 포함). 추출 식별 근거(origin.product)가 있으면 그 근거(판매자·상품·variant·줄·같은 줄 순번 occ)만으로
  //  판정한다(N2·N4: 품명·가격·규격은 식별 근거가 아님, N7: 같은 근거가 아니면 합치지 않음). origin 이 없는 품목(이전 버전 기록·배송비 행)은
  //  같은 쇼핑몰 안에서만 기존 키(dedupKey)를 쓴다(P1 호환). origin 있는 품목과 없는 품목은 서로 합치지 않는다.
  const importDedupKey = (raw, mall) => {
    const item = normalizeItem(raw);
    const source = mall !== undefined ? mall : item.source;
    const o = item.origin;
    if (!isShipping(item) && o && typeof o === 'object' && typeof o.product === 'string' && o.product) {
      return JSON.stringify(['origin', source, o.mall ?? null, o.seller ?? null, o.product, o.variant || null, o.line ?? null, o.occ ?? null]);
    }
    return JSON.stringify(['legacy', source, dedupKey(item)]);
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

  // P1-R10 3자 병합 (기준 base / 편집기 local / 외부 remote), 품목 id 기준.
  //  - 한쪽만 바뀌었으면 바뀐 쪽, 양쪽이 같게 바뀌었으면 그 값
  //  - 한쪽만 추가 → 추가, 한쪽 삭제 + 다른 쪽 변경 없음 → 삭제
  //  - 양쪽이 다르게 수정, 한쪽 삭제 + 다른 쪽 수정 → conflict (자동으로 어느 쪽도 버리지 않음, 사용자 선택 필요)
  //  비교는 정규화한 값(계산 필드 unitPrice 제외)으로 한다. id 가 없는 품목은 품명·옵션·총금액으로 대응시킨다.
  const mergeKey = item => item?.id ? `id:${item.id}` : `noid:${cleanName(item?.name)}|${item?.option || ''}|${Number(item?.totalPrice) || 0}`;
  const comparable = item => {
    const normalized = normalizeItem({ ...item, id: item.id || 'noid' });
    delete normalized.unitPrice;
    return JSON.stringify(normalized);
  };
  // P2C-C4: 사용자 편집 필드와 추출 식별 메타데이터(origin·extracted·shipping.group)를 나눠 비교한다.
  //  사용자 필드 판정은 P1 규칙 그대로, 메타데이터는 기준/로컬/원격 3자 비교(한쪽만 변경 → 그 변경 보존,
  //  양쪽이 다르게 변경 → 충돌로 보존). 삭제 판정은 메타데이터까지 포함한 전체 비교(comparable)를 유지해
  //  식별 정보 변경이 삭제로 조용히 사라지지 않게 한다.
  const userComparable = item => {
    const normalized = normalizeItem({ ...item, id: item.id || 'noid' });
    delete normalized.unitPrice;
    delete normalized.origin;
    delete normalized.extracted;
    if (normalized.shipping) delete normalized.shipping.group;
    return JSON.stringify(normalized);
  };
  // P2CR-C4A: 메타데이터는 필드(origin·extracted·shipping.group)마다 따로 3자 병합한다. 식별 메타데이터는 사용자가
  // 편집하지 않으므로 "없음"(오래된 창·v1.1.1 데이터)은 삭제 의사가 아니라 의견 없음으로 본다.
  //  양쪽에 있음: 같으면 그 값, 한쪽이 기준과 같으면 다른 쪽(변경 보존), 둘 다 기준과 다르면 충돌(임의 선택 금지)
  //  한쪽에만 있음: 그 값 / 양쪽에 없음: 기준 값(기준에도 없으면 없음)
  const META_FIELDS = [['origin', item => item?.origin], ['extracted', item => item?.extracted], ['group', item => item?.shipping?.group]];
  const metaValue = (item, get) => {
    const value = get(item);
    return value && typeof value === 'object' ? JSON.stringify(value) : undefined;
  };
  const mergeMetaField = (vb, vl, vr) => {
    if (vl !== undefined && vr !== undefined) {
      if (vl === vr || (vb !== undefined && vl === vb)) return { value: vr };
      if (vb !== undefined && vr === vb) return { value: vl };
      return { conflict: true };
    }
    if (vl !== undefined) return { value: vl };
    if (vr !== undefined) return { value: vr };
    return { value: vb };
  };
  // picked(사용자 필드 판정 결과)에 필드별 병합 메타데이터를 얹는다. 바뀌는 것이 없으면 picked 그대로(메타데이터 없는
  // P1 품목은 결과가 완전히 같음). 충돌 필드가 하나라도 있으면 null.
  const withMergedMeta = (picked, b, l, r) => {
    const merged = {};
    for (const [field, get] of META_FIELDS) {
      const result = mergeMetaField(b ? metaValue(b, get) : undefined, metaValue(l, get), metaValue(r, get));
      if (result.conflict) return null;
      merged[field] = result.value;
    }
    const unchanged = META_FIELDS.every(([field, get]) => merged[field] === metaValue(picked, get))
      && (merged.group === undefined || (picked.shipping && typeof picked.shipping === 'object'));
    if (unchanged) return picked;
    const out = { ...picked };
    for (const field of ['origin', 'extracted']) {
      if (merged[field] === undefined) delete out[field];
      else out[field] = JSON.parse(merged[field]);
    }
    if (out.shipping && typeof out.shipping === 'object') {
      out.shipping = { ...out.shipping };
      if (merged.group === undefined) delete out.shipping.group;
      else out.shipping.group = JSON.parse(merged.group);
    }
    return out;
  };
  function mergeItems(baseItems = [], localItems = [], remoteItems = []) {
    const index = list => new Map((list || []).map(item => [mergeKey(item), item]));
    const B = index(baseItems);
    const L = index(localItems);
    const R = index(remoteItems);
    const same = (a, b) => comparable(a) === comparable(b);
    const sameUser = (a, b) => userComparable(a) === userComparable(b);
    const decide = key => {
      const b = B.get(key);
      const l = L.get(key);
      const r = R.get(key);
      if (l && r) {
        const conflict = { conflict: { key, kind: b ? 'both-modified' : 'both-added', local: l, remote: r } };
        const picked = sameUser(l, r) || (b && sameUser(l, b)) ? r : b && sameUser(r, b) ? l : null;
        if (!picked) return conflict;
        const item = withMergedMeta(picked, b, l, r);
        return item ? { item } : conflict;
      }
      if (l) {
        if (!b) return { item: l };
        return same(l, b) ? { item: null } : { conflict: { key, kind: 'remote-deleted', local: l, remote: null } };
      }
      if (r) {
        if (!b) return { item: r };
        return same(r, b) ? { item: null } : { conflict: { key, kind: 'local-deleted', local: null, remote: r } };
      }
      return { item: null };
    };
    const order = [...R.keys(), ...[...L.keys()].filter(key => !R.has(key))];
    const entries = order.map(key => ({ key, ...decide(key) }));
    return { entries, conflicts: entries.filter(entry => entry.conflict).map(entry => entry.conflict) };
  }
  // choices: { [conflict.key]: 'local' | 'remote' } — 모든 충돌을 고르지 않으면 null
  function finalizeMerge(merge, choices = {}) {
    const items = [];
    for (const entry of merge.entries) {
      if (entry.conflict) {
        const choice = choices[entry.key];
        if (choice !== 'local' && choice !== 'remote') return null;
        const picked = choice === 'local' ? entry.conflict.local : entry.conflict.remote;
        if (picked) items.push(picked);
      } else if (entry.item) items.push(entry.item);
    }
    return items;
  }

  // ---- P2-2 B①: canonical encoder canon:v1 (docs/storage-design.md §14-3-10-1) -------------------------------
  // 요청 hash·충돌 세대·이관이 같은 문자열을 만들도록 하는 유일한 구현. 입력 도메인 밖 값은 CanonError(code) 로 거부한다.
  //  - 객체 키는 UTF-16 코드 단위 사전순, 값이 undefined 인 키는 생략, -0 → 0, 문자열은 정규화하지 않는다(NFC ≠ NFD).
  //  - 거부: 배열 undefined·빈 칸(array-hole), NaN·Infinity(non-finite-number), BigInt(bigint), 평범하지 않은 객체(non-plain-object),
  //    함수·심볼 값(unsupported-type), 심볼 키(symbol-key), 순환(cycle), 깊이 64 초과(too-deep, 최상위 값의 깊이 = 1),
  //    짝 없는 서로게이트(lone-surrogate).
  //  - 평범한 객체 = 프로토타입이 null 이거나 프로토타입의 프로토타입이 null(realm 이 달라도 같은 판정).
  const CANON_MAX_DEPTH = 64;
  class CanonError extends Error {
    constructor(code) { super(`canonical encoding refused: ${code}`); this.canonCode = code; }
  }
  const hasLoneSurrogate = text => {
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = text.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) { index++; continue; }
        return true;
      }
      if (code >= 0xdc00 && code <= 0xdfff) return true;
    }
    return false;
  };
  function canon(value) {
    const path = new Set();
    const encode = (current, depth) => {
      if (current === null) return 'null';
      switch (typeof current) {
        case 'boolean': return current ? 'true' : 'false';
        case 'number':
          if (!Number.isFinite(current)) throw new CanonError('non-finite-number');
          return Object.is(current, -0) ? '0' : JSON.stringify(current);
        case 'string':
          if (hasLoneSurrogate(current)) throw new CanonError('lone-surrogate');
          return JSON.stringify(current);
        case 'bigint': throw new CanonError('bigint');
        case 'object': break;
        default: throw new CanonError('unsupported-type'); // function·symbol·undefined
      }
      if (depth > CANON_MAX_DEPTH) throw new CanonError('too-deep');
      if (path.has(current)) throw new CanonError('cycle');
      path.add(current);
      let out;
      if (Array.isArray(current)) {
        const parts = [];
        for (let index = 0; index < current.length; index++) {
          if (!(index in current) || current[index] === undefined) throw new CanonError('array-hole');
          parts.push(encode(current[index], depth + 1));
        }
        out = `[${parts.join(',')}]`;
      } else {
        const proto = Object.getPrototypeOf(current);
        if (proto !== null && Object.getPrototypeOf(proto) !== null) throw new CanonError('non-plain-object');
        if (Object.getOwnPropertySymbols(current).length) throw new CanonError('symbol-key');
        const parts = [];
        for (const key of Object.keys(current).sort()) {
          if (current[key] === undefined) continue;
          if (hasLoneSurrogate(key)) throw new CanonError('lone-surrogate'); // B①-R(B1-N3): 키도 값과 같은 규칙
          parts.push(`${JSON.stringify(key)}:${encode(current[key], depth + 1)}`);
        }
        out = `{${parts.join(',')}}`;
      }
      path.delete(current);
      return out;
    };
    return encode(value, 1);
  }
  const utf8 = text => {
    const bytes = [];
    for (let index = 0; index < text.length; index++) {
      let code = text.charCodeAt(index);
      if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
        const next = text.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) { code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00); index++; }
      }
      if (code < 0x80) bytes.push(code);
      else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
      else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    }
    return new Uint8Array(bytes);
  };
  const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const base64url = bytes => {
    let out = '';
    for (let index = 0; index < bytes.length; index += 3) {
      const n = (bytes[index] << 16) | ((bytes[index + 1] ?? 0) << 8) | (bytes[index + 2] ?? 0);
      out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63];
      if (index + 1 < bytes.length) out += B64URL[(n >> 6) & 63];
      if (index + 2 < bytes.length) out += B64URL[n & 63];
    }
    return out;
  };
  // "s256:" + base64url(SHA-256(UTF-8(prefix + "\n" + canon(value)))) — prefix 는 op:v1·gen:v1 등 도메인 구분자
  // B①-R2(§14-7-5 C2): SHA-256 을 순수 JS(동기)로 계산한다 — 조정자와 store(응답 유실 회수)가 같은 함수로 같은 값을 얻는다.
  //  값은 표준 SHA-256 과 같으므로 이미 저장된 "s256:" 기록과 호환된다(crypto.subtle 사용 여부와 무관).
  const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function sha256(bytes) {
    const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const length = bytes.length;
    const padded = new Uint8Array(((length + 9 + 63) >> 6) << 6);
    padded.set(bytes);
    padded[length] = 0x80;
    const bits = length * 8;
    for (let index = 0; index < 8; index++) padded[padded.length - 1 - index] = Math.floor(bits / 2 ** (8 * index)) & 0xff;
    const w = new Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let offset = 0; offset < padded.length; offset += 64) {
      for (let t = 0; t < 16; t++) w[t] = (padded[offset + 4 * t] << 24) | (padded[offset + 4 * t + 1] << 16) | (padded[offset + 4 * t + 2] << 8) | padded[offset + 4 * t + 3];
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, hh] = h;
      for (let t = 0; t < 64; t++) {
        const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + SHA256_K[t] + w[t]) | 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    }
    const out = new Uint8Array(32);
    h.forEach((value, index) => { out[4 * index] = value >>> 24; out[4 * index + 1] = (value >>> 16) & 0xff; out[4 * index + 2] = (value >>> 8) & 0xff; out[4 * index + 3] = value & 0xff; });
    return out;
  }
  // "s256:" + base64url(SHA-256(UTF-8(prefix + "\n" + canon(value)))) — prefix 는 op:v1·gen:v1 등 도메인 구분자
  const canonDigestSync = (prefix, value) => `s256:${base64url(sha256(utf8(`${prefix}\n${canon(value)}`)))}`;
  async function canonDigest(prefix, value) {
    return canonDigestSync(prefix, value);
  }
  // ---- HEAD N-2b: 결과 상세 투영(K-1 current-only)·strict done 판정 — coordinator(S-1·S-3)와 store(응답 유실 회수) 공용 ----
  // 종결·적용 결과의 사용자 문구는 이 표만 권위(현재 HEAD 문구만 — 과거 문구 미허용). coordinator 는 이 표를 참조해 결과를 만든다.
  const TERMINAL_TEXT = Object.freeze({
    legacyUnsupported: '이전 버전 충돌 기록은 값을 적용하거나 검토를 종결할 수 없습니다(복구 필요 상태 유지, Excel 생성 차단).',
    resolveMetaConflict: '식별 메타데이터 충돌로 자동 해결할 수 없습니다(현재 값과 저장하려던 값의 식별 정보가 서로 다릅니다). 충돌은 그대로 열려 있습니다.',
    legacyReviewRequired: '이전 버전에서 만들어진 충돌 기록이라 자동으로 적용하지 않고 검토 대상으로 보관했습니다.',
    choiceMissing: '모든 충돌 품목의 선택이 필요합니다.',
    identityReject: '같은 번호의 관측 확인 기록이 이미 있어 덮어쓰지 않고, 이 가져오기 요청을 적용하지 않고 보관했습니다. 장바구니를 다시 가져와 주세요.',
    conflictKeyOccupied: '같은 번호의 기존 충돌 기록이 있어 새 충돌 기록으로 덮어쓰지 않고, 이 저장 요청을 적용하지 않고 보관했습니다. 필요한 변경은 편집기에서 다시 입력해 주세요.',
    backupKeyOccupied: '같은 해결 요청 번호의 기존 백업이 있어 덮어쓰지 않고, 이 해결 요청을 적용하지 않고 보관했습니다. 충돌은 열린 채로 남아 있습니다.',
    restoreMetaConflict: 'meta-conflict',
    restoreMessages: Object.freeze({
      'restore-request-invalid': '복구 요청 형식이 올바르지 않습니다(backupKey·itemIds·baseRevs·backupDigest 필요).',
      'backup-key-invalid': '복구할 백업 키 형식이 올바르지 않습니다.',
      'backup-missing': '복구할 백업이 없습니다.',
      'backup-invalid': '백업 기록이 손상되었거나 복구할 수 있는 해결 백업이 아닙니다.',
      'restore-item-missing': '복구할 품목이 백업이나 현재 목록에 없어 아무것도 복구하지 않았습니다.',
      'restore-base-missing': '백업에 해결 전 값이 없는 품목이 있어 아무것도 복구하지 않았습니다.'
    }),
    restoreReasons: Object.freeze({ 'restore-base-missing': 'restore-base-missing', 'tombstone-generation-mismatch': 'tombstone-generation-mismatch' })
  });
  // own data 판독(getter 미실행). 평범한 객체만(prototype null 또는 어느 realm 이든 그 realm 의 Object.prototype — 저장소 반환 realm 차이 허용).
  //  HEAD N-2b 정정(M-N2B-1·2): 허용 키 집합 밖 own key(심볼 포함)·accessor 가 하나라도 있으면 전체 거부(getter 미실행).
  const N2B_DETAIL_FIELDS = ['added', 'skipped', 'conflicts', 'conflictKey', 'importStatus', 'observation', 'unchanged', 'reviewId', 'kind', 'reason', 'error', 'recoveryNeeded', 'legacyReview', 'legacyState'];
  // proto 가 어떤 realm 의 Object.prototype 인가: 그 위가 null 이고, own data constructor 가 그 realm 의 내장 Object 함수이며 그 함수의 own data prototype 이 proto 자신.
  //  HEAD N-2b 정정(M-N2B-C1): 구조만 흉내 낸 사용자 정의 prototype 위조를 막기 위해 constructor 가 내장 Object 인지 확인한다
  //  (사용자 함수·bound·Proxy 는 내장 원문이 다르고, 내장 Object.prototype 은 바꿀 수 없어 가짜 proto 와 짝지을 수 없다).
  const NATIVE_OBJECT_SOURCE = 'function Object() { [native code] }';
  function isObjectPrototype(proto) {
    if (Object.getPrototypeOf(proto) !== null) return false;
    const ctor = Object.getOwnPropertyDescriptor(proto, 'constructor');
    if (!ctor || !('value' in ctor) || typeof ctor.value !== 'function') return false;
    if (Function.prototype.toString.call(ctor.value) !== NATIVE_OBJECT_SOURCE) return false;
    const back = Object.getOwnPropertyDescriptor(ctor.value, 'prototype');
    return !!back && 'value' in back && back.value === proto && Object.prototype.toString.call(proto) === '[object Object]';
  }
  // 전체 own key 가 문자열·허용 집합 안·data descriptor 인가(getter 미실행).
  function exactOwnKeys(value, allowed) {
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string' || !allowed.includes(key)) return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !('value' in descriptor)) return false;
    }
    return true;
  }
  // 배열 exact: 어떤 realm 이든 진짜 배열, own key 는 0..length-1 과 length 뿐, 모두 data(희소·초과 속성·accessor 거부). 원소 배열 반환 또는 null.
  function exactArray(value) {
    if (!Array.isArray(value)) return null;
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
    if (!lengthDescriptor || !('value' in lengthDescriptor)) return null;
    const length = lengthDescriptor.value;
    const keys = Reflect.ownKeys(value);
    if (keys.length !== length + 1) return null;
    const list = [];
    for (let index = 0; index < length; index++) {
      const d = Object.getOwnPropertyDescriptor(value, String(index));
      if (!d || !('value' in d)) return null;
      list.push(d.value);
    }
    return list;
  }
  function ownDataView(value, allowed) {
    try {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
      const proto = Object.getPrototypeOf(value);
      if (proto !== null && !isObjectPrototype(proto)) return null;
      if (allowed && !exactOwnKeys(value, allowed)) return null;
      return key => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor === undefined) return { present: false };
        if (!('value' in descriptor)) throw new Error('accessor');
        return { present: true, value: descriptor.value };
      };
    } catch (error) { return null; }
  }
  // P-8 조건 ②(dt:32, V24:40·60): 실패·ack 결속 필드 q·f·a 와 rejection 해석 필드 rv·rd 를 허용 목록에 추가(값 해석은 p8 검증기·ackValidity).
  const DONE_FIELDS = ['t', 'h', 'hv', 's', 'e', 'k', 'c', 'b', 'x', 'xs', 'capped', 'q', 'f', 'a', 'rv', 'rd'];
  // strict done(cond3:42): 평범한 객체, t 정수, hv===2, h 는 s256:+43 이고 요청 h 와 같음, s ∈ {applied, invalid, stale, rejected}.
  // 반환 { status, code?, k? } 또는 null(귀속 금지 — 호출자는 unverified). invalid+e missing-conflict → status 'missing-conflict'.
  function strictDoneStatus(done, h) {
    try {
      const read = ownDataView(done, DONE_FIELDS);
      if (!read) return null;
      // 부수 필드(c·b 문자열, x·xs·capped 평범한 객체)는 권위에 쓰지 않지만 형식이 어긋나면 손상으로 본다(fail-closed).
      for (const name of ['c', 'b']) { const r = read(name); if (r.present && (typeof r.value !== 'string' || !r.value)) return null; }
      for (const name of ['x', 'xs', 'capped']) { const r = read(name); if (r.present && !ownDataView(r.value)) return null; }
      const t = read('t'); if (!t.present || !Number.isInteger(t.value)) return null;
      const hv = read('hv'); if (!hv.present || hv.value !== 2) return null;
      const dh = read('h'); if (!dh.present || typeof dh.value !== 'string' || !/^s256:[A-Za-z0-9_-]{43}$/.test(dh.value) || typeof h !== 'string' || dh.value !== h) return null;
      const s = read('s'); if (!s.present || !['applied', 'invalid', 'stale', 'rejected'].includes(s.value)) return null;
      const e = read('e'); const code = e.present && typeof e.value === 'string' && e.value ? e.value : undefined;
      if (e.present && code === undefined) return null;
      const k = read('k'); const conflictKey = k.present && typeof k.value === 'string' && k.value ? k.value : undefined;
      if (k.present && conflictKey === undefined) return null;
      const status = s.value === 'invalid' && code === 'missing-conflict' ? 'missing-conflict' : s.value;
      return { status, ...(code !== undefined ? { code } : {}), ...(conflictKey !== undefined ? { k: conflictKey } : {}) };
    } catch (error) { return null; }
  }
  const IDENTITY_REJECT_CODES = ['identity-review-id-invalid', 'identity-plan-invalid', 'identity-pointer-corrupt', 'identity-detail-occupied'];
  // (opType, status, e) 별 허용 상세 정확 집합 후보(원자 설계 v3 §2.2·v3.1 §1 G1~G12). 반환: 허용 집합 배열(각 원소 = {필드: 기대값|검사함수}) 또는 null.
  function terminalRows(opType, status, e) {
    const T = TERMINAL_TEXT;
    const legacy = { error: T.legacyUnsupported, recoveryNeeded: true, legacyReview: true };
    if (status === 'invalid' && opType === 'import' && (e === 'import-fields-incomplete' || e === 'import-fields-invalid')) return [{}];
    if (status === 'rejected' && opType === 'import' && IDENTITY_REJECT_CODES.includes(e)) return [{ kind: e, reason: T.identityReject }];
    if (status === 'invalid' && e === 'legacy-unsupported' && ['legacy-apply', 'legacy-ack', 'resolve', 'restore-backup'].includes(opType)) return [legacy];
    if (status === 'invalid' && opType === 'restore-backup' && hasKey(T.restoreMessages, e)) return [{ error: T.restoreMessages[e] }];
    if (status === 'invalid' && opType === 'restore-backup' && e === 'meta-conflict') return [{ error: T.restoreMetaConflict }];
    if (status === 'stale' && opType === 'restore-backup' && (e === 'backup-changed' || e === 'stale-version')) return [{}];
    if (status === 'stale' && opType === 'resolve' && e === 'stale-version') return [{}];
    if (status === 'missing-conflict' && opType === 'resolve') return [{}, { recoveryNeeded: true }, { recoveryNeeded: true, legacyReview: true, legacyState: value => ['mismatch', 'duplicate', 'missing', 'damaged'].includes(value) }];
    if (status === 'invalid' && opType === 'resolve') {
      if (e === 'legacy-review-required') return [{ error: T.legacyReviewRequired }];
      if (e === 'choice-missing') return [{ error: T.choiceMissing }];
      if (e === 'meta-conflict') return [{ error: T.resolveMetaConflict }];
      if (hasKey(T.restoreReasons, e)) return [{ error: T.restoreReasons[e] }];
    }
    if (status === 'rejected' && e === 'conflict-key-occupied' && (opType === 'import' || opType === 'patch')) return [{ kind: e, reason: T.conflictKeyOccupied }];
    if (status === 'rejected' && e === 'backup-key-occupied' && opType === 'resolve') return [{ kind: e, reason: T.backupKeyOccupied }];
    return null;
  }
  const safeNonNegative = value => Number.isSafeInteger(value) && value >= 0;
  // 결과 상세 투영: cached(opResults[R]) 를 권위가 아니라 검증된 상세로만. 반환 { ok:true, details } / { ok:false }(상세 전체 폐기).
  //  status(권위)는 strict done 에서. code·status·requestId 는 투영하지 않는다(호출자가 done 으로 채움).
  //  HEAD N-2b 정정(M-N2B-2): 스키마 밖 own key 가 있으면 상세 전체 폐기. requestId 는 필수·일치, terminal code 는 필수·done e 와 일치.
  const APPLIED_FIELDS = ['status', 'requestId', 'conflictKey', 'conflicts', 'added', 'skipped', 'importStatus', 'observation', 'unchanged', 'reviewId', 'held', 'updated'];
  function resultDetails(cached, { opType, status, e, k, requestId }) {
    try {
      const read = ownDataView(cached, status === 'applied' ? APPLIED_FIELDS : ['status', 'requestId', 'code', ...N2B_DETAIL_FIELDS]);
      if (!read) return { ok: false };
      const st = read('status');
      if (!st.present || st.value !== status) return { ok: false };
      const rid = read('requestId');
      if (!rid.present || typeof requestId !== 'string' || rid.value !== requestId) return { ok: false };
      if (status !== 'applied') {
        const cc = read('code');
        if (!cc.present || typeof e !== 'string' || cc.value !== e) return { ok: false };
      }
      const fields = {};
      for (const name of N2B_DETAIL_FIELDS) { const r = read(name); if (r.present) fields[name] = r.value; }
      if (status === 'applied') {
        if (!['import', 'patch', 'resolve', 'restore-backup'].includes(opType)) return { ok: false };
        for (const name of ['kind', 'reason', 'error', 'recoveryNeeded', 'legacyReview', 'legacyState']) if (name in fields) return { ok: false };
        if (!safeNonNegative(fields.added) || !safeNonNegative(fields.skipped)) return { ok: false };
        const list = exactArray(fields.conflicts); // 원소·길이는 descriptor 로만 판독, 초과 속성·희소 거부
        if (!list || !list.every(entry => typeof entry === 'string' && entry)) return { ok: false };
        if (new Set(list).size !== list.length) return { ok: false };
        // L-N2B-1: 실제 작성기(coordinator applyOne)의 결속 — conflictKey 는 필수, done.k 와 같고(없으면 null), 충돌 목록이 있을 때만 키가 있다.
        if (!('conflictKey' in fields)) return { ok: false };
        const ck = fields.conflictKey;
        if (k !== undefined ? ck !== k : ck !== null) return { ok: false };
        if ((list.length > 0) !== (ck !== null)) return { ok: false };
        const extras = ['importStatus', 'observation', 'unchanged'].filter(name => name in fields);
        if (extras.length && opType !== 'import') return { ok: false };
        if (extras.length > 1) return { ok: false };
        if ('importStatus' in fields && fields.importStatus !== 'incomplete') return { ok: false };
        if ('unchanged' in fields && fields.unchanged !== true) return { ok: false };
        if ('observation' in fields && (fields.observation !== 'out-of-order' || fields.reviewId !== requestId)) return { ok: false };
        // P2-2d3 1차(Codex M-D3P1-2): 품목 대응 S1 표지 — reviewId(= 요청 id)·held(S1 에만 둔 새 품목 수)·updated(대응 갱신 수)가 함께 있을 때만, import 만, 다른 표지와 섞지 않음
        const marks = {};
        for (const name of ['held', 'updated']) { const r = read(name); if (r.present) marks[name] = r.value; }
        const reconcileMark = 'held' in marks || 'updated' in marks;
        if (reconcileMark) {
          if (opType !== 'import' || extras.length || !safeNonNegative(marks.held) || !safeNonNegative(marks.updated) || fields.reviewId !== requestId) return { ok: false };
        } else if ('reviewId' in fields && !('observation' in fields)) return { ok: false };
        const details = { added: fields.added, skipped: fields.skipped, conflicts: list };
        for (const name of ['importStatus', 'observation', 'unchanged', 'reviewId']) if (name in fields) details[name] = fields[name];
        if (reconcileMark) Object.assign(details, marks);
        return { ok: true, details };
      }
      const rows = terminalRows(opType, status, e);
      if (!rows) return { ok: false };
      const present = Object.keys(fields);
      for (const row of rows) {
        const names = Object.keys(row);
        if (present.length !== names.length || !names.every(name => name in fields)) continue;
        if (names.every(name => (typeof row[name] === 'function' ? row[name](fields[name]) : fields[name] === row[name]))) return { ok: true, details: { ...fields } };
      }
      return { ok: false };
    } catch (error) { return { ok: false }; }
  }
  // ---- P0-a: SRV1(storage-record:v1) 순수 codec ------------------------------------------------------
  // 명세: 원자 설계 v3.4 §2(SRV1 종료본) — 그대로 구현. canon:v1 의 alias 가 아니다(공유는 utf8·sha256·base64url 원시 함수뿐).
  //  문법: null "n" · true/false "t"/"f" · number "d"+L+":"+T(-0 → "0", 그 밖 String(x), 비유한 거부) · string "s"+L+":"+escape
  //   · array "a"+n+":"+원소들 · object "o"+k+":"+(key·값, key 는 UTF-16 code unit 오름차순). L = UTF-8 byte 수(10진).
  //  escape: 짝 없는 surrogate → "\\u"+소문자 4 hex, 백슬래시 → 두 글자(D-C1). -0 → 0(D-C2).
  //  수용: 같은 realm 의 Object.prototype/null prototype 객체·Array.prototype 배열(P-A), 모든 own key 가 enumerable string data,
  //   배열 own key 는 정확히 length·0..n-1, 경로상 컨테이너 수 ≤ 64, 경로 재진입(cycle) 없음(DAG 허용).
  //  오류 우선순위(컨테이너 진입마다): cycle → too-deep → read-error(prototype) → non-plain-* → read-error(ownKeys) → symbol-key →
  //   array-extra-key → array-hole → read-error(descriptor) → accessor → non-enumerable → 자식(index·정렬 key 순, 깊이 우선).
  //  순수·동기·결정적: 저장소·DOM·네트워크·시계·난수 접근 없음. getter 를 실행하지 않는다(descriptor 판독). Proxy trap 은 실행될 수 있다.
  //  no-throw: catch 가능한 JS 예외만 결과로 바꾼다(SRV1 규칙 위반 → 해당 code, 그 밖 → internal-error). fatal OOM·프로세스 종료·
  //   반환하지 않는 trap 은 보장 밖. 추가 node·byte 제한은 두지 않는다(P0-a 설계 v4 §4 임시 정책).
  const SRV1_ERROR_CODES = Object.freeze(['unsupported-type', 'non-finite-number', 'cycle', 'too-deep', 'read-error', 'non-plain-object', 'non-plain-array', 'symbol-key', 'array-extra-key', 'array-hole', 'accessor', 'non-enumerable', 'internal-error']);
  const SRV1_MAX_DEPTH = 64;
  const srv1Errors = new WeakSet();
  const srv1Fail = code => { const error = new Error(code); error.srv1Code = code; srv1Errors.add(error); return error; };
  const SRV1_INDEX_KEY = /^(0|[1-9][0-9]*)$/;
  // escape 된 문자열(짝 없는 surrogate 없음)의 UTF-8 byte 수
  const srv1Utf8Length = text => {
    let n = 0;
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (code < 0x80) n += 1;
      else if (code < 0x800) n += 2;
      else if (code >= 0xd800 && code <= 0xdbff) { n += 4; index++; }
      else n += 3;
    }
    return n;
  };
  const srv1Escape = text => {
    let out = '';
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = text.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) { out += text[index] + text[index + 1]; index++; continue; }
        out += '\\u' + code.toString(16).padStart(4, '0');
        continue;
      }
      if (code >= 0xdc00 && code <= 0xdfff) { out += '\\u' + code.toString(16).padStart(4, '0'); continue; }
      out += code === 0x5c ? '\\\\' : text[index];
    }
    return out;
  };
  const srv1Read = read => { try { return read(); } catch (error) { throw srv1Fail('read-error'); } };
  function srv1EncodeValue(value) {
    const path = new Set();
    const parts = [];
    const encode = (current, depth) => {
      if (current === null) { parts.push('n'); return; }
      switch (typeof current) {
        case 'boolean': parts.push(current ? 't' : 'f'); return;
        case 'number': {
          if (!Number.isFinite(current)) throw srv1Fail('non-finite-number');
          const text = Object.is(current, -0) ? '0' : String(current);
          parts.push('d' + srv1Utf8Length(text) + ':' + text);
          return;
        }
        case 'string': { const text = srv1Escape(current); parts.push('s' + srv1Utf8Length(text) + ':' + text); return; }
        case 'object': break;
        default: throw srv1Fail('unsupported-type'); // undefined·function·symbol·bigint
      }
      if (path.has(current)) throw srv1Fail('cycle');
      const level = depth + 1;
      if (level > SRV1_MAX_DEPTH) throw srv1Fail('too-deep');
      path.add(current);
      try {
        const [proto, isArray] = srv1Read(() => [Object.getPrototypeOf(current), Array.isArray(current)]);
        if (isArray ? proto !== Array.prototype : (proto !== Object.prototype && proto !== null)) throw srv1Fail(isArray ? 'non-plain-array' : 'non-plain-object');
        const keys = srv1Read(() => Reflect.ownKeys(current));
        if (keys.some(key => typeof key === 'symbol')) throw srv1Fail('symbol-key');
        let names;
        let length = 0;
        if (isArray) {
          const lengthDescriptor = srv1Read(() => Object.getOwnPropertyDescriptor(current, 'length'));
          length = lengthDescriptor.value;
          if (keys.some(key => key !== 'length' && !(SRV1_INDEX_KEY.test(key) && Number(key) < length))) throw srv1Fail('array-extra-key');
          if (keys.length !== length + 1) throw srv1Fail('array-hole');
          names = Array.from({ length }, (_, index) => String(index));
        } else {
          names = keys.slice().sort();
        }
        const descriptors = names.map(name => srv1Read(() => Object.getOwnPropertyDescriptor(current, name)));
        if (descriptors.some(descriptor => !('value' in descriptor))) throw srv1Fail('accessor');
        if (descriptors.some(descriptor => !descriptor.enumerable)) throw srv1Fail('non-enumerable');
        if (isArray) {
          parts.push('a' + length + ':');
          for (const descriptor of descriptors) encode(descriptor.value, level);
        } else {
          parts.push('o' + names.length + ':');
          names.forEach((name, index) => { encode(name, level); encode(descriptors[index].value, level); });
        }
      } finally {
        path.delete(current);
      }
    };
    encode(value, 0);
    return parts.join('');
  }
  const srv1Failure = error => Object.freeze({ ok: false, code: srv1Errors.has(error) ? error.srv1Code : 'internal-error' });
  const srv1 = Object.freeze({
    encode(value) {
      try { const text = srv1EncodeValue(value); return Object.freeze({ ok: true, text, byteLength: srv1Utf8Length(text) }); }
      catch (error) { return srv1Failure(error); }
    },
    bytes(value) {
      try { return Object.freeze({ ok: true, bytes: utf8(srv1EncodeValue(value)) }); }
      catch (error) { return srv1Failure(error); }
    },
    digest(value) {
      try { return Object.freeze({ ok: true, digest: `s256:${base64url(sha256(utf8(srv1EncodeValue(value))))}` }); }
      catch (error) { return srv1Failure(error); }
    },
    ERROR_CODES: SRV1_ERROR_CODES
  });
  // ---- P0 ID 순수 함수(cond3:48·:54·:56) — 저장소 쓰기·blocker 생성·삭제 없음. SRV1 v1.0.0(srv1.digest)만 재사용 ----
  //  sourceRequestDigest(rawOp): domain 은 rawOp.type(own data)으로 함수 안에서 결정(M-P0AP-1) — import → import-reject-source:v1,
  //   비-import 5종 → request-unverifiable-source:v1. 입력은 rawOp 에서 own key phase1 만 제외한 원문(CR-GAP12 계약 정밀화 — 처리 중 재기록 전후 같은 ID).
  //  blockerId({opType,sourceRequestId,sourceRequestDigest,reason}) / rejectionId({sourceRequestId,sourceRequestDigest,code}): 입력 exact-key·타입(M-P0AP-2).
  //  결과(동결): 성공 {ok:true,digest} 또는 {ok:true,id}, 실패 {ok:false,code} — code 는 'invalid-input' 또는 SRV1 실패 code 그대로(fail-closed, 임의 ID 대체 금지).
  //  입력 객체는 이 realm 의 평범한 객체만(P-A: SRV1 과 같은 realm), 값은 own data descriptor 로만 읽는다(getter 미실행).
  //  key↔requestId 결속(draftOp:<R>)·done 판정·import 여부 이외 정책 판단은 호출자 책임.
  const P0_PREFIXES = Object.freeze({ blocker: 'request-unverifiable:v1:', rejection: 'import-reject:v1:' });
  const P0_DOMAINS = Object.freeze({ nonImportSource: 'request-unverifiable-source:v1', importSource: 'import-reject-source:v1', blockerId: 'request-unverifiable-id:v1', rejectionId: 'import-reject-id:v1' });
  const P0_NON_IMPORT_TYPES = Object.freeze(['patch', 'resolve', 'legacy-apply', 'legacy-ack', 'restore-backup']);
  const P0_REJECT_CODES = Object.freeze(['request-unreadable', 'request-id-reused', 'request-expired', 'request-replay-unverifiable']);
  const P0_DIGEST = /^s256:[A-Za-z0-9_-]{43}$/;
  const p0Invalid = Object.freeze({ ok: false, code: 'invalid-input' });
  const p0Internal = Object.freeze({ ok: false, code: 'internal-error' });
  // 이 realm 의 평범한 객체(배열 아님)이고 own key 가 정확히 names 이며 모두 data descriptor 이면 값 묶음, 아니면 null.
  function p0ExactInput(value, names) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return null;
    const keys = Reflect.ownKeys(value);
    if (keys.length !== names.length || !keys.every(key => typeof key === 'string' && names.includes(key))) return null;
    const out = {};
    for (const name of names) {
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      if (!descriptor || !('value' in descriptor)) return null;
      out[name] = descriptor.value;
    }
    return out;
  }
  const p0SourceId = value => typeof value === 'string' && value !== '' && !value.startsWith(P0_PREFIXES.blocker) && !value.startsWith(P0_PREFIXES.rejection);
  const p0Id = (prefix, input) => { const r = srv1.digest(input); return r.ok ? Object.freeze({ ok: true, id: prefix + r.digest.slice(5) }) : r; };
  const p0ids = Object.freeze({
    sourceRequestDigest(rawOp) {
      try {
        if (rawOp === null || typeof rawOp !== 'object' || Array.isArray(rawOp)) return p0Invalid;
        const descriptor = Object.getOwnPropertyDescriptor(rawOp, 'type');
        if (!descriptor || !('value' in descriptor)) return p0Invalid;
        const type = descriptor.value;
        const domain = type === 'import' ? P0_DOMAINS.importSource : P0_NON_IMPORT_TYPES.includes(type) ? P0_DOMAINS.nonImportSource : null;
        if (!domain) return p0Invalid;
        // CR-GAP12(사용자 결정 (b)): own key phase1 하나만 제외(값 무관), 나머지 own key 는 descriptor 그대로 복사해 SRV1 검사를 유지.
        //  phase1 이 accessor 면 판독하지 않고 fail-closed. 입력 원문은 바꾸지 않는다.
        let op = rawOp;
        const phase1 = Object.getOwnPropertyDescriptor(rawOp, 'phase1');
        if (phase1) {
          if (!('value' in phase1)) return p0Invalid;
          const descriptors = Object.getOwnPropertyDescriptors(rawOp);
          delete descriptors.phase1;
          op = Object.create(Object.getPrototypeOf(rawOp), descriptors);
        }
        const r = srv1.digest({ domain, op });
        return r.ok ? Object.freeze({ ok: true, digest: r.digest }) : r;
      } catch (error) { return p0Internal; }
    },
    blockerId(input) {
      try {
        const v = p0ExactInput(input, ['opType', 'sourceRequestId', 'sourceRequestDigest', 'reason']);
        if (!v || !P0_NON_IMPORT_TYPES.includes(v.opType) || !p0SourceId(v.sourceRequestId)
          || typeof v.sourceRequestDigest !== 'string' || !P0_DIGEST.test(v.sourceRequestDigest) || v.reason !== 'request-replay-unverifiable') return p0Invalid;
        return p0Id(P0_PREFIXES.blocker, { domain: P0_DOMAINS.blockerId, opType: v.opType, sourceRequestId: v.sourceRequestId, sourceRequestDigest: v.sourceRequestDigest, reason: v.reason });
      } catch (error) { return p0Internal; }
    },
    rejectionId(input) {
      try {
        const v = p0ExactInput(input, ['sourceRequestId', 'sourceRequestDigest', 'code']);
        if (!v || !p0SourceId(v.sourceRequestId) || typeof v.sourceRequestDigest !== 'string' || !P0_DIGEST.test(v.sourceRequestDigest) || !P0_REJECT_CODES.includes(v.code)) return p0Invalid;
        return p0Id(P0_PREFIXES.rejection, { domain: P0_DOMAINS.rejectionId, sourceRequestId: v.sourceRequestId, sourceRequestDigest: v.sourceRequestDigest, code: v.code });
      } catch (error) { return p0Internal; }
    },
    PREFIXES: P0_PREFIXES,
    DOMAINS: P0_DOMAINS
  });
  // ---- A2 최소 schema(사용자 승인 2026-12-03) — 비-import request-scoped blocker·audit warning 의 생성·검증·Excel 차단 판정(순수) ----
  //  draft.unverifiableRequests[blockerId] = {blockerId,opType,sourceRequestId,sourceRequestDigest,reason,createdAt,rawOp,recordDigest}(cond3:48)
  //  draft.auditWarnings[auditId] = {auditId,event,subjectId,subjectDigest,at}, auditId = 'audit:v1:' + b64url(SHA-256(SRV1({domain:'audit-warning-id:v1',event,subjectId,subjectDigest})))
  //  부재 = 빈 상태, null·형식 손상 = 손상. createdAt·at = 0 이상 safe-integer epoch ms. 정밀화 기록: A2 정밀화(round15-n1/integ/a2-refinement.md).
  const A2_BLOCKER_FIELDS = Object.freeze(['blockerId', 'opType', 'sourceRequestId', 'sourceRequestDigest', 'reason', 'createdAt', 'rawOp', 'recordDigest']);
  const A2_AUDIT_FIELDS = Object.freeze(['auditId', 'event', 'subjectId', 'subjectDigest', 'at']);
  // E4 최소안 2·3(승인 2026-12-03): sourceDiscarded — subjectId = 비어 있지 않은 full sourceKey, subjectDigest = sourceRecordDigest. 이 event 를 모르는 이전 버전은
  //  audit 손상으로 보고 Excel 을 차단한다(fail-closed, 수용).
  const A2_EVENTS = Object.freeze({ blocked: 'request-unverifiable-blocked', discarded: 'request-unverifiable-discarded', importRejected: 'import-request-rejected', sourceDiscarded: 'import-quarantine-source-discarded' });
  const A2_REASON = 'request-replay-unverifiable';
  const A2_RECORD_DOMAIN = 'request-unverifiable-record:v1';
  const A2_AUDIT_DOMAIN = 'audit-warning-id:v1';
  const A2_BLOCKER_ID = /^request-unverifiable:v1:[A-Za-z0-9_-]{43}$/;
  const A2_REJECTION_ID = /^import-reject:v1:[A-Za-z0-9_-]{43}$/;
  const A2_AUDIT_ID = /^audit:v1:[A-Za-z0-9_-]{43}$/;
  const a2Epoch = value => Number.isSafeInteger(value) && value >= 0;
  // 저장소 판독 값을 이 realm 의 평범한 값으로 복사(어느 realm 이든 Object.prototype/null 객체·배열, data descriptor 만, 배열 구멍·초과 key 거부).
  //  저장소 값은 JSON 데이터이므로 정상 값은 그대로 복사되고, 그 밖(accessor·class 객체 등)은 null(판독 불가 — fail-closed).
  function a2RealmCopy(value, depth = 0) {
    if (depth > 64) return { ok: false };
    if (value === null || typeof value !== 'object') return { ok: true, value };
    if (Array.isArray(value)) {
      const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
      const length = lengthDescriptor && 'value' in lengthDescriptor ? lengthDescriptor.value : -1;
      if (!Number.isSafeInteger(length) || Reflect.ownKeys(value).length !== length + 1) return { ok: false };
      const out = [];
      for (let index = 0; index < length; index++) {
        const d = Object.getOwnPropertyDescriptor(value, String(index));
        if (!d || !('value' in d)) return { ok: false };
        const c = a2RealmCopy(d.value, depth + 1); if (!c.ok) return c;
        out.push(c.value);
      }
      return { ok: true, value: out };
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== null && !isObjectPrototype(proto)) return { ok: false };
    const out = {};
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') return { ok: false };
      const d = Object.getOwnPropertyDescriptor(value, key);
      if (!d || !('value' in d) || !d.enumerable) return { ok: false };
      const c = a2RealmCopy(d.value, depth + 1); if (!c.ok) return c;
      // own key "__proto__" 도 prototype 변경 없이 own data property 로 보존(exact-key 검사 우회 방지)
      Object.defineProperty(out, key, { value: c.value, enumerable: true, writable: true, configurable: true });
    }
    return { ok: true, value: out };
  }
  const a2RecordDigest = (fields, rawOp) => srv1.digest({ domain: A2_RECORD_DOMAIN, blockerId: fields.blockerId, opType: fields.opType, sourceRequestId: fields.sourceRequestId, sourceRequestDigest: fields.sourceRequestDigest, reason: fields.reason, createdAt: fields.createdAt, rawOp });
  function a2BuildBlocker(rawOp, sourceRequestId, createdAt) {
    try {
      if (!a2Epoch(createdAt) || typeof sourceRequestId !== 'string' || !sourceRequestId) return { ok: false, code: 'invalid-input' };
      const copy = a2RealmCopy(rawOp);
      if (!copy.ok || copy.value === null || typeof copy.value !== 'object' || Array.isArray(copy.value)) return { ok: false, code: 'invalid-input' };
      const raw = copy.value;
      if (!P0_NON_IMPORT_TYPES.includes(raw.type)) return { ok: false, code: 'invalid-input' };
      const srd = p0ids.sourceRequestDigest(raw);
      if (!srd.ok) return { ok: false, code: srd.code };
      const id = p0ids.blockerId({ opType: raw.type, sourceRequestId, sourceRequestDigest: srd.digest, reason: A2_REASON });
      if (!id.ok) return { ok: false, code: id.code };
      const fields = { blockerId: id.id, opType: raw.type, sourceRequestId, sourceRequestDigest: srd.digest, reason: A2_REASON, createdAt };
      const record = a2RecordDigest(fields, raw);
      if (!record.ok) return { ok: false, code: record.code };
      return { ok: true, entry: { ...fields, rawOp: raw, recordDigest: record.digest } };
    } catch (error) { return { ok: false, code: 'internal-error' }; }
  }
  // 저장된 entry 검증: exact 8필드·key===blockerId·enum·형식, sourceRequestDigest·blockerId·recordDigest 를 rawOp 에서 다시 계산해 일치.
  function a2BlockerEntryValid(key, entry) {
    try {
      const copy = a2RealmCopy(entry);
      if (!copy.ok || copy.value === null || typeof copy.value !== 'object' || Array.isArray(copy.value)) return false;
      const e = copy.value;
      const keys = Object.keys(e);
      if (keys.length !== A2_BLOCKER_FIELDS.length || !A2_BLOCKER_FIELDS.every(name => keys.includes(name))) return false;
      if (typeof key !== 'string' || !A2_BLOCKER_ID.test(key) || e.blockerId !== key) return false;
      if (!P0_NON_IMPORT_TYPES.includes(e.opType) || e.reason !== A2_REASON || !a2Epoch(e.createdAt)) return false;
      if (typeof e.sourceRequestId !== 'string' || !e.sourceRequestId || typeof e.recordDigest !== 'string' || !P0_DIGEST.test(e.recordDigest)) return false;
      if (e.rawOp === null || typeof e.rawOp !== 'object' || Array.isArray(e.rawOp) || e.rawOp.type !== e.opType) return false;
      const srd = p0ids.sourceRequestDigest(e.rawOp);
      if (!srd.ok || srd.digest !== e.sourceRequestDigest) return false;
      const id = p0ids.blockerId({ opType: e.opType, sourceRequestId: e.sourceRequestId, sourceRequestDigest: e.sourceRequestDigest, reason: e.reason });
      if (!id.ok || id.id !== key) return false;
      const record = a2RecordDigest(e, e.rawOp);
      return record.ok && record.digest === e.recordDigest;
    } catch (error) { return false; }
  }
  function a2AuditId(event, subjectId, subjectDigest) {
    const r = srv1.digest({ domain: A2_AUDIT_DOMAIN, event, subjectId, subjectDigest });
    return r.ok ? { ok: true, id: 'audit:v1:' + r.digest.slice(5) } : r;
  }
  const a2AuditShapeOk = (event, subjectId, subjectDigest) => (event === A2_EVENTS.blocked || event === A2_EVENTS.discarded ? typeof subjectId === 'string' && A2_BLOCKER_ID.test(subjectId)
    : event === A2_EVENTS.importRejected ? typeof subjectId === 'string' && A2_REJECTION_ID.test(subjectId)
      : event === A2_EVENTS.sourceDiscarded ? typeof subjectId === 'string' && subjectId !== '' : false) && typeof subjectDigest === 'string' && P0_DIGEST.test(subjectDigest);
  function a2BuildAudit(event, subjectId, subjectDigest, at) {
    try {
      if (!a2AuditShapeOk(event, subjectId, subjectDigest) || !a2Epoch(at)) return { ok: false, code: 'invalid-input' };
      const id = a2AuditId(event, subjectId, subjectDigest);
      if (!id.ok) return { ok: false, code: id.code };
      return { ok: true, entry: { auditId: id.id, event, subjectId, subjectDigest, at } };
    } catch (error) { return { ok: false, code: 'internal-error' }; }
  }
  function a2AuditEntryValid(key, entry) {
    try {
      const copy = a2RealmCopy(entry);
      if (!copy.ok || copy.value === null || typeof copy.value !== 'object' || Array.isArray(copy.value)) return false;
      const e = copy.value;
      const keys = Object.keys(e);
      if (keys.length !== A2_AUDIT_FIELDS.length || !A2_AUDIT_FIELDS.every(name => keys.includes(name))) return false;
      if (typeof key !== 'string' || !A2_AUDIT_ID.test(key) || e.auditId !== key || !a2Epoch(e.at) || !a2AuditShapeOk(e.event, e.subjectId, e.subjectDigest)) return false;
      const id = a2AuditId(e.event, e.subjectId, e.subjectDigest);
      return id.ok && id.id === key;
    } catch (error) { return false; }
  }
  // container 상태: draft 의 own property 기준. 부재 → absent, 평범한 객체이고 모든 entry 유효 → ok, 그 밖 → corrupt(entry 하나라도 손상 포함).
  function a2ContainerState(draft, field) {
    try {
      const d = Object.getOwnPropertyDescriptor(draft, field);
      if (!d) return { state: 'absent', entries: {} };
      if (!('value' in d)) return { state: 'corrupt' };
      const value = d.value;
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return { state: 'corrupt' };
      const proto = Object.getPrototypeOf(value);
      if (proto !== null && !isObjectPrototype(proto)) return { state: 'corrupt' };
      const valid = field === 'unverifiableRequests' ? a2BlockerEntryValid : field === 'auditWarnings' ? a2AuditEntryValid : null;
      if (!valid) return { state: 'corrupt' };
      const entries = {};
      for (const key of Reflect.ownKeys(value)) {
        if (typeof key !== 'string') return { state: 'corrupt' };
        const ed = Object.getOwnPropertyDescriptor(value, key);
        if (!ed || !('value' in ed) || !valid(key, ed.value)) return { state: 'corrupt' };
        entries[key] = ed.value;
      }
      return { state: 'ok', entries };
    } catch (error) { return { state: 'corrupt' }; }
  }
  // Excel C1/C2 차단 사유(빈 배열 = 이 조건으로는 허용). all = 저장소 전체 snapshot.
  //  unverifiable-blocker(유효 blocker 존재) · unverifiable-corrupt(container/entry 손상) · audit-corrupt(E-B) ·
  //  unverifiable-pending(무효 done·appliedOps-only 요청이 아직 대기) · quarantined-pending(격리 기록이 있는데 원문이 대기 — 해제 경로 전).
  function a2ExcelGate(all) {
    const reasons = new Set();
    try {
      const draft = all && Object.prototype.hasOwnProperty.call(all, 'draft') ? all.draft : undefined;
      if (draft !== null && typeof draft === 'object' && !Array.isArray(draft)) {
        const blockersState = a2ContainerState(draft, 'unverifiableRequests');
        if (blockersState.state === 'corrupt') reasons.add('unverifiable-corrupt');
        else if (Object.keys(blockersState.entries).length) reasons.add('unverifiable-blocker');
        if (a2ContainerState(draft, 'auditWarnings').state === 'corrupt') reasons.add('audit-corrupt');
      }
      const done = draft && typeof draft === 'object' && isPlainObject(draft.done) ? draft.done : null;
      const appliedOps = draft && Array.isArray(draft.appliedOps) ? draft.appliedOps : [];
      const keys = Object.keys(all || {});
      for (const key of keys) {
        if (!key.startsWith('draftOp:')) continue;
        const id = key.slice('draftOp:'.length);
        if (done && hasKey(done, id)) {
          const entry = done[id];
          if (!strictDoneStatus(entry, isPlainObject(entry) && typeof entry.h === 'string' ? entry.h : null)) reasons.add('unverifiable-pending');
        } else if (appliedOps.includes(id)) reasons.add('unverifiable-pending');
        if (keys.some(other => other === 'draftOpRejected:' + id || other.startsWith('draftOpRejected:' + id + ':'))) reasons.add('quarantined-pending');
        // variant: strict done 이 있는데 대기 요청의 hv2 digest 가 다름(같은 requestId·다른 내용) — 적용되지 않은 원문이 대기 중
        if (done && hasKey(done, id)) {
          const entry = done[id];
          const strict = strictDoneStatus(entry, isPlainObject(entry) && typeof entry.h === 'string' ? entry.h : null);
          if (strict) {
            let h = null;
            try { h = canonDigestSync('op:v1', opContent(all[key])); } catch (error) { h = null; }
            if (h !== entry.h) reasons.add('variant-pending');
          }
        }
      }
    } catch (error) { reasons.add('unverifiable-corrupt'); }
    return [...reasons];
  }
  const a2 = Object.freeze({
    BLOCKER_FIELDS: A2_BLOCKER_FIELDS, AUDIT_FIELDS: A2_AUDIT_FIELDS, EVENTS: A2_EVENTS, REASON: A2_REASON,
    realmCopy: a2RealmCopy, buildBlocker: a2BuildBlocker, blockerEntryValid: a2BlockerEntryValid,
    buildAudit: a2BuildAudit, auditEntryValid: a2AuditEntryValid, containerState: a2ContainerState, excelGate: a2ExcelGate
  });
  // hv 없음·hv:1 완료 기록 비교용 옛 요청 hash(7필드 32비트, P1). 조정자·store 공용.
  const legacyOpHash = op => {
    const text = JSON.stringify([op.type, op.mall ?? null, op.baseSeq ?? null, op.items ?? null, op.changes ?? null, op.conflictId ?? null, op.choices ?? null]);
    let hash = 5381;
    for (let index = 0; index < text.length; index++) hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0;
    return hash.toString(36);
  };
  // B①-R3(§14-7-7 R3-2): 검토 격리된 구형(P1-R2) 충돌 기록의 분류 — 조정자·store 공용. 후보를 고르지 않고 분류만 한다.
  //  B①-R4(§14-7-9 R4-2): 분류는 정보 표시·거부 사유 코드에만 쓴다(데이터 적용·차단 해제 판단에 쓰지 않음 — 구형 기록을 닫는 경로가 없다).
  //  all: 저장소 전체 객체, marker: draft.openLegacyReviews[conflictId].
  //  반환 { state: consistent|mismatch|duplicate|missing|damaged, count, keys, candidates:[{key,value}], digest, gen }
  const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  // 스냅샷(base·local·remote): items 배열, 각 품목은 객체 + 비어 있지 않은 문자열 id, 스냅샷 안에서 id 중복 없음
  const validSnapshot = box => isPlainObject(box) && Array.isArray(box.items)
    && box.items.every(item => isPlainObject(item) && typeof item.id === 'string' && item.id)
    && new Set(box.items.map(item => item.id)).size === box.items.length;
  const LEGACY_REVIEW_PREFIX = 'draftConflictReview:';
  const digestOrNull = (prefix, value) => { try { return canonDigestSync(prefix, value); } catch (error) { if (error?.canonCode) return null; throw error; } };
  function legacyCandidatesOf(all, conflictId, marker) {
    const own = LEGACY_REVIEW_PREFIX + conflictId;
    const candidates = Object.keys(all || {}).filter(key => key.startsWith(LEGACY_REVIEW_PREFIX)).sort()
      .filter(key => {
        const value = all[key];
        const related = key === own || key.startsWith(own + ':') || (isPlainObject(value) && (value.conflictId === conflictId || (isPlainObject(value.record) && value.record.id === conflictId)));
        return related && (!isPlainObject(value) || value.kind === 'legacy-p1r2'); // 일반 검토 기록(kind 없음, Excel 비차단)은 제외
      })
      .map(key => ({ key, value: all[key] }));
    const digest = digestOrNull('legacy-cand:v1', candidates.map(({ key, value }) => [key, value ?? null]));
    const gen = marker === undefined ? null : digestOrNull('legacy-mark:v1', marker ?? null);
    let state;
    if (!candidates.length) state = 'missing';
    else if (candidates.length > 1) state = 'duplicate';
    else {
      const entry = candidates[0].value;
      const record = isPlainObject(entry) ? entry.record : null;
      // B①-R4(R4-2, B1R3-N1): P1-R2 는 base·local·remote 전체 버전 기록 — 봉투·record 필수 필드와 세 스냅샷이 모두 온전해야 정합 형태
      const intact = isPlainObject(entry) && typeof entry.conflictId === 'string' && isPlainObject(record)
        && typeof record.id === 'string' && typeof record.createdAt === 'string' && typeof record.source === 'string'
        && ['base', 'local', 'remote'].every(name => validSnapshot(record[name])) && Boolean(digest);
      if (!intact) state = 'damaged';
      else if (entry.conflictId !== conflictId || record.id !== conflictId) state = 'mismatch';
      else state = 'consistent';
    }
    return { state, count: candidates.length, keys: candidates.map(candidate => candidate.key), candidates, digest, gen };
  }
  // B①-R5(§14-7-11 R5-4): 구형 후보 하나의 읽기 결과(표시 전용). 손상된 부분은 readable:false 로만 알리고 추정·복원하지 않는다.
  function legacyCandidateView({ key, value }) {
    const envelope = isPlainObject(value) ? value : null;
    const record = envelope && isPlainObject(envelope.record) ? envelope.record : null;
    const text = field => (record && typeof record[field] === 'string' ? record[field] : null);
    const snapshots = Object.fromEntries(['base', 'local', 'remote'].map(name => [name, record && validSnapshot(record[name]) ? { readable: true, items: record[name].items } : { readable: false }]));
    const complete = Boolean(record) && Object.values(snapshots).every(snapshot => snapshot.readable) && Boolean(text('id') && text('createdAt') && text('source'));
    return { key, conflictId: envelope && typeof envelope.conflictId === 'string' ? envelope.conflictId : null, recordId: text('id'), createdAt: text('createdAt'), source: text('source'), readable: Boolean(record), complete, snapshots };
  }
  // B①-R6(§14-7-13): 저장 키 존재·정상 일반 충돌 기록 판별(조정자·store 공용, 저장 형식 무관).
  //  키 존재는 값과 무관하게 own-property 로 본다(I1).
  const hasKey = (object, key) => object !== null && typeof object === 'object' && Object.prototype.hasOwnProperty.call(object, key);
  const CONFLICT_ENTRY_KINDS = ['both-modified', 'deleted-elsewhere', 'deleted-here', 'both-added', 'import-replace'];
  const optionalObject = value => value === undefined || value === null || isPlainObject(value);
  const optionalRev = value => value === undefined || value === null || Number.isFinite(value);
  // D-3: P1-R3 이후 실제 생성 경로(조정자 선기록 {id, createdAt, source, requestId, opType, items} + B① v·createdSeq·metaSchema·gen·gen0,
  //  ensureGen 의 mig, stale 갱신의 refreshedAt)가 쓰는 형식만 정상으로 본다. 하나라도 어긋나면 구형·판별 불능(원본 보존·격리·Q1).
  function isRegularConflictRecord(value, conflictId) {
    if (!isPlainObject(value) || typeof conflictId !== 'string' || !conflictId) return false;
    if (value.id !== conflictId || value.requestId !== conflictId) return false;
    if (typeof value.createdAt !== 'string' || typeof value.source !== 'string') return false;
    if (value.opType !== 'patch' && value.opType !== 'import') return false;
    if (!Array.isArray(value.items) || !value.items.length) return false;
    // P2-2d3 1차(§13-3·§13-8 S2): import-update 항목은 정해진 형식(isImportUpdateEntry)만 정상. 가져오기 기록(import) 또는 계획 B(사용자 승인 2026-12-04,
    //  §13-7 3)의 편집기 저장 기록(patch — 장바구니 값과의 같은 단위 충돌)에서만
    const entryOk = entry => (isPlainObject(entry) && entry.kind === 'import-update' ? (value.opType === 'import' || value.opType === 'patch') && isImportUpdateEntry(entry)
      : isPlainObject(entry) && typeof entry.itemId === 'string' && Boolean(entry.itemId) && CONFLICT_ENTRY_KINDS.includes(entry.kind)
      && optionalObject(entry.current) && optionalObject(entry.incoming) && optionalRev(entry.currentRev) && optionalRev(entry.baseRev));
    if (!value.items.every(entryOk)) return false;
    if (value.v !== undefined && value.v !== 2) return false;
    if (value.gen !== undefined && typeof value.gen !== 'string') return false;
    if (value.gen0 !== undefined && value.gen0 !== null && typeof value.gen0 !== 'string') return false;
    if (value.createdSeq !== undefined && !Number.isInteger(value.createdSeq)) return false;
    if (value.metaSchema !== undefined && value.metaSchema !== 1) return false;
    if (value.mig !== undefined && typeof value.mig !== 'string') return false;
    if (value.refreshedAt !== undefined && typeof value.refreshedAt !== 'string') return false;
    return true;
  }
  // P2-2d3 1차(§13-3·§13-8, 사용자 승인 2026-12-04): S2 항목 { itemId, kind:'import-update', fields:{ <공용 필드>:{ base, current, incoming } }, observed, currentRev }.
  //  공용 필드만(name·quantity·quantityStatus·totalPrice — 사용자 필드 option 은 S2 대상 아님). base 는 기준선이 없으면 null(결정 A, 승격 품목).
  //  observed = 이번 관측의 기준선 후보(extracted 형식). 허용 밖 키·값 형식이 하나라도 어긋나면 정상 기록이 아님(격리·Q1 경로).
  const IMPORT_UPDATE_FIELDS = {
    name: v => typeof v === 'string',
    quantity: v => Number.isInteger(v) && v >= 0,
    quantityStatus: v => v === '' || v === 'unknown',
    totalPrice: v => Number.isInteger(v) && v >= 0,
    shipping: v => SHIPPING_STATUSES.includes(v) // 배송비 행 상태(결정 ④ B·§14-7-26 7절 S2 필드 shipping)
  };
  const IMPORT_UPDATE_KEYS = ['itemId', 'kind', 'fields', 'observed', 'currentRev'];
  function isImportUpdateEntry(entry) {
    const keysOf = (object, fields) => Object.keys(object).length === fields.length && fields.every(field => hasKey(object, field));
    if (!isPlainObject(entry) || !keysOf(entry, IMPORT_UPDATE_KEYS) || entry.kind !== 'import-update') return false;
    if (typeof entry.itemId !== 'string' || !entry.itemId || !Number.isInteger(entry.currentRev)) return false;
    if (!isPlainObject(entry.fields)) return false;
    const names = Object.keys(entry.fields);
    if (!names.length || !names.every(name => hasKey(IMPORT_UPDATE_FIELDS, name))) return false;
    for (const name of names) {
      const field = entry.fields[name];
      const ok = IMPORT_UPDATE_FIELDS[name];
      if (!isPlainObject(field) || !keysOf(field, ['base', 'current', 'incoming'])) return false;
      if (!(field.base === null || ok(field.base)) || !ok(field.current) || !ok(field.incoming)) return false;
    }
    const observed = entry.observed;
    return isPlainObject(observed) && keysOf(observed, ['name', 'quantity', 'quantityStatus', 'totalPrice'])
      && Object.entries(observed).every(([name, value]) => IMPORT_UPDATE_FIELDS[name](value));
  }
  // B②(§14-7-15): 정상 해결 백업 판별 — {conflict:{id, items[]}, choices, requestId, resolvedAt?}. conflictId·requestId 가 주어지면 같아야 한다
  //  (결정적 키 draftBackup:<c>:<r> 는 둘 다, 옛 키 draftBackup:<c> 는 c 만). legacy-apply 백업·손상 값은 정상 아님(복구 대상 아님).
  function isRegularBackup(value, conflictId, requestId) {
    if (!isPlainObject(value) || !isPlainObject(value.conflict) || !isPlainObject(value.choices)) return false;
    if (typeof value.conflict.id !== 'string' || !value.conflict.id || (conflictId !== undefined && value.conflict.id !== conflictId)) return false;
    if (typeof value.requestId !== 'string' || !value.requestId || (requestId !== undefined && value.requestId !== requestId)) return false;
    if (value.resolvedAt !== undefined && value.resolvedAt !== null && typeof value.resolvedAt !== 'string') return false;
    if (!Array.isArray(value.conflict.items) || !value.conflict.items.length) return false;
    // B②-R(B2-N1): 같은 itemId 가 두 번 이상이면 값이 같아도 손상(첫/마지막 항목 임의 선택 금지)
    const itemIds = value.conflict.items.map(entry => entry?.itemId);
    if (new Set(itemIds).size !== itemIds.length) return false;
    return value.conflict.items.every(entry => (isPlainObject(entry) && entry.kind === 'import-update') ? isImportUpdateEntry(entry) : isPlainObject(entry) && typeof entry.itemId === 'string' && Boolean(entry.itemId) && CONFLICT_ENTRY_KINDS.includes(entry.kind)
      && optionalObject(entry.current) && optionalObject(entry.incoming)
      && (entry.current === undefined || entry.current === null || isRestorableItem(entry.current, entry.itemId)));
  }
  // B②-R(B2-N1, 사용자 결정 규칙 A 2026-11-19): 복구 원천(해결 직전 값)의 사용자 입력 필드를 저장된 원본 값 그대로 검사한다
  //  (기본값 보충·정규화로 손상 값을 정상으로 바꾸지 않는다). 근거: 모든 저장 경로(editor·popup·조정자 import 의 normalizeItem 출력,
  //  P1 fixture)가 항상 name·quantity·totalPrice 를 쓴다. option 은 없으면 이전 형식(EA)으로 정상. 출처·URL·식별 메타는 검사하지 않는다
  //  (복구 대상 아님 — 식별 메타는 기존 meta-conflict 비교).
  const optionalString = value => value === undefined || typeof value === 'string';
  const nonNegativeInt = value => Number.isInteger(value) && value >= 0;
  function isRestorableItem(item, itemId) {
    if (item.id !== undefined && item.id !== itemId) return false;
    if (typeof item.name !== 'string' || !nonNegativeInt(item.quantity) || !nonNegativeInt(item.totalPrice)) return false;
    if (item.option !== undefined && item.option !== null && typeof item.option !== 'string') return false;
    if (!optionalString(item.optionText) || !optionalString(item.quantityStatus)) return false;
    if (hasKey(item, 'shipping')) {
      const shipping = item.shipping;
      if (!isPlainObject(shipping) || !SHIPPING_STATUSES.includes(shipping.status)) return false;
      if (shipping.confirmedByUser !== undefined && typeof shipping.confirmedByUser !== 'boolean') return false;
      if (!optionalString(shipping.sellerKey) || !optionalString(shipping.evidence) || !optionalObject(shipping.group)) return false;
    }
    return true;
  }
  // B②(§14-7-15): S1 generation 상세 키 문법 draftIdentityReview:<reviewId>:<gen> — 접두 뒤 첫 ':' 앞이 reviewId(비어 있지 않음),
  //  나머지가 gen(비어 있지 않음, 's256:' 처럼 ':' 포함 가능). 값(id·gen 으로 다시 만든 키가 실제 키와 같음, creator 문자열,
  //  createdSeq 정수)이 모두 맞을 때만 정상 상세. 아니면 손상(정리 대상 아님·포인터면 Q1).
  const IDENTITY_PREFIX = 'draftIdentityReview:';
  function parseIdentityKey(key) {
    if (typeof key !== 'string' || !key.startsWith(IDENTITY_PREFIX)) return null;
    const rest = key.slice(IDENTITY_PREFIX.length);
    const cut = rest.indexOf(':');
    return cut > 0 && cut < rest.length - 1 ? { reviewId: rest.slice(0, cut), gen: rest.slice(cut + 1) } : null;
  }
  function isRegularIdentityDetail(value, key) {
    const parsed = parseIdentityKey(key);
    return Boolean(parsed) && isPlainObject(value) && value.id === parsed.reviewId && value.gen === parsed.gen
      && typeof value.creator === 'string' && Boolean(value.creator) && Number.isInteger(value.createdSeq);
  }
  // P2-2d3 1차(Codex M-D3P1-5, §14-7-26 6절·§13-8): S1 상세 묶음 목록 groups 의 정확 형식 — 비어 있지 않은 배열, 원소는 정확히
  //  { groupKey: 문자열, reason: §13-8 허용 사유, incoming: 배열, candidates: [{ itemId: 비어 있지 않은 문자열, current: 객체|null, currentRev: 정수|null }] }.
  //  하나라도 어긋나면 손상(조정자는 그 쇼핑몰 품목 대응을 보류 — 대응 관련 품목을 판독할 수 없음).
  const IDENTITY_GROUP_REASONS = ['multi-candidate', 'count-mismatch', 'order-unstable', 'partial-not-unique', 'legacy-unmatched', 'removal-unconfirmed', 'key-changed', 'shipping-group', 'observation-out-of-order', 'origin-product-missing'];
  function isIdentityGroups(groups) {
    const keysOf = (object, fields) => Object.keys(object).length === fields.length && fields.every(field => hasKey(object, field));
    if (!Array.isArray(groups) || !groups.length) return false;
    const ids = new Set();
    return groups.every(group => isPlainObject(group) && keysOf(group, ['groupKey', 'reason', 'incoming', 'candidates'])
      && typeof group.groupKey === 'string' && IDENTITY_GROUP_REASONS.includes(group.reason) && Array.isArray(group.incoming) && Array.isArray(group.candidates)
      // Codex M-D3P1-5 잔여: incoming 원소는 정규화 품목(평범한 객체·문자열 품명), 사유별로 의미상 빈 묶음 금지, candidate itemId 는 상세 전체에서 중복 없음
      && group.incoming.every(item => isPlainObject(item) && typeof item.name === 'string')
      && identityGroupNonEmpty(group)
      && group.candidates.every(c => isPlainObject(c) && keysOf(c, ['itemId', 'current', 'currentRev']) && typeof c.itemId === 'string' && Boolean(c.itemId)
        && (c.current === null || isPlainObject(c.current)) && (c.currentRev === null || Number.isInteger(c.currentRev)) && !ids.has(c.itemId) && Boolean(ids.add(c.itemId))));
  }
  // §14-7-26 3·4·6절 사유별 묶음 조건: 대응 모호·증거 부족(1·2·3차)은 기존 후보와 새 관측이 모두 있음, 부재·legacy·배송 그룹은 기존 후보가 있음,
  //  식별 근거 없는 새 관측·관측 순서 보류는 새 관측이 있음. 어느 쪽도 비어 있는 묶음은 손상(차단 대상이 없는 S1).
  const BOTH_REQUIRED = ['multi-candidate', 'count-mismatch', 'order-unstable', 'partial-not-unique', 'key-changed'];
  const CANDIDATES_REQUIRED = ['removal-unconfirmed', 'legacy-unmatched', 'shipping-group'];
  const INCOMING_REQUIRED = ['origin-product-missing', 'observation-out-of-order'];
  function identityGroupNonEmpty(group) {
    if (!group.candidates.length && !group.incoming.length) return false;
    if (BOTH_REQUIRED.includes(group.reason)) return group.candidates.length > 0 && group.incoming.length > 0;
    if (CANDIDATES_REQUIRED.includes(group.reason)) return group.candidates.length > 0;
    if (INCOMING_REQUIRED.includes(group.reason)) return group.incoming.length > 0;
    return true;
  }
  // Codex M-D3P2-1(§13-17): Excel 제외 상태 정확 형식 — { reason:'unchecked', since: 0 이상 정수, requestId: 비어 있지 않은 문자열 } 만 정상.
  //  그 밖(손상)은 정상 제외로 보지 않는다 — Excel 에서 조용히 빼지 않고 편집기 Excel 판정이 차단한다(fail-closed).
  function isExcludedRecord(value) {
    return isPlainObject(value) && Object.keys(value).length === 3 && hasKey(value, 'reason') && hasKey(value, 'since') && hasKey(value, 'requestId')
      && value.reason === 'unchecked' && Number.isInteger(value.since) && value.since >= 0 && typeof value.requestId === 'string' && Boolean(value.requestId);
  }
  // canonical 동일 비교(사본 중복 확인). canonical 계산이 안 되는 값은 JSON 문자열로 비교한다.
  function sameCanonical(a, b) {
    try { return canon(a) === canon(b); } catch (error) { if (!error?.canonCode) throw error; return JSON.stringify(a) === JSON.stringify(b); }
  }
  // 같은 requestId 변형의 격리 원문 보관 상한(저장소 전체 draftOpRejected:* 키 수, §14-3-3). 조정자는 이 수에 이르면 새 변형을
  // 원문 없이 요약만 기록하고, store 대기열 상태는 같은 기준으로 사용자에게 알린다(기존 기록은 지우지 않음).
  const QUARANTINE_BUDGET = 200;
  // 요청 hash(hv:2)·store 대기 요청 비교에 쓰는 요청 내용 필드(§14-3-10-2, L11). requestId·createdAt 은 제외.
  //  B③(§14-7-18): import 관측 요약 oh·ohv 를 끝에 추가 — 이 필드가 없는 기존 요청(시각·oh 없는 import 포함)의 hv:2 는 그대로다.
  //  B②(§14-7-15): restore-backup 의 backupKey·itemIds·baseRevs·backupDigest 를 끝에 추가 — 이 필드가 없는 기존 요청의 hv:2 는 그대로다(없는 필드는 opContent 에서 빠짐).
  //  A2(cond3:50): 해제 A 결속 replacesUnverifiable·해제 B discard 의 blockerId·recordDigest 를 끝에 추가 — 이 필드가 없는 기존 요청의 hv:2 는 그대로다.
  //  P-8 조건 ② D-8(a, 사용자 결정 2026-12-03): 복구·확인 op 의 결속 필드 statusRequestId·digestVersion·itemsDigest·entryId·sourceKey·sourceRecordDigest·sourceDigest 를 끝에 추가 — 없는 필드는 opContent 에서 빠지므로 기존 hv:2 불변.
  const OP_CONTENT_FIELDS = ['type', 'mall', 'baseSeq', 'items', 'changes', 'conflictId', 'choices', 'seen', 'complete', 'coverage', 'partial', 'reviewId', 'gen', 'seenGen', 'pairs', 'leftovers', 'apply', 'extractedAt', 'digest', 'confirm', 'backupKey', 'itemIds', 'baseRevs', 'backupDigest', 'oh', 'ohv', 'replacesUnverifiable', 'blockerId', 'recordDigest', 'statusRequestId', 'digestVersion', 'itemsDigest', 'entryId', 'sourceKey', 'sourceRecordDigest', 'sourceDigest', 'resolution', 'itemId', 'choice'];
  // ↑ M-81-2 excluded-repair(사용자 승인 2026-12-04): itemId·choice 끝 추가 — 기존 요청에는 없는 필드라 opContent 에서 빠지므로 기존 hv:2 hash 불변
  const opContent = op => Object.fromEntries(OP_CONTENT_FIELDS.filter(field => op?.[field] !== undefined).map(field => [field, op[field]]));

  // B④(§14-7-21): 관측 provenance·생성 기록·삭제 기록(tombstone) 판별 — 조정자·store 공용. 기본값 보충·추측 없이 원본 값 그대로 검사한다.
  const OBSERVATION_FIELDS = ['requestId', 'appliedSeq', 'extractedAt', 'clock', 'receivedAt', 'oh', 'ohv'];
  const isObservationProvenance = p => isPlainObject(p) && typeof p.requestId === 'string' && Boolean(p.requestId) && Number.isInteger(p.appliedSeq)
    && ['trusted', 'untrusted', 'unknown'].includes(p.clock) && typeof p.receivedAt === 'string';
  const observationOf = p => Object.fromEntries(OBSERVATION_FIELDS.filter(field => p[field] !== undefined).map(field => [field, p[field]]));
  // B④-R(B4-N2): 생성 기록은 계약의 (요청 종류, 생성 경로) 쌍만 — patch/editor-add, import/popup-import
  //  B④-R2(N3-b): 키는 정확히 CREATION_FIELDS — 허용 밖 필드가 있으면 생성 기록이 아님
  const CREATION_PAIRS = { patch: 'editor-add', import: 'popup-import' };
  const CREATION_FIELDS = ['requestId', 'opType', 'channel', 'createdSeq', 'metaSchema'];
  const exactKeys = (object, fields) => Object.keys(object).length === fields.length && fields.every(field => hasKey(object, field));
  const isCreationRecord = c => isPlainObject(c) && exactKeys(c, CREATION_FIELDS) && typeof c.requestId === 'string' && Boolean(c.requestId) && typeof c.opType === 'string'
    && typeof c.channel === 'string' && CREATION_PAIRS[c.opType] === c.channel && Number.isInteger(c.createdSeq) && c.metaSchema === 1;
  // B④-R2(§14-7-21 §12): 복원 증거 — 생성 기록을 승계한 복원 세대가 어느 삭제 기록(직전 세대)에서 되살아났는가. 형식 버전 1.
  const RESTORATION_FIELDS = ['requestId', 'restoredSeq', 'fromItemBorn', 'fromDeletedSeq', 'metaSchema'];
  const isRestorationRecord = r => isPlainObject(r) && exactKeys(r, RESTORATION_FIELDS) && typeof r.requestId === 'string' && Boolean(r.requestId)
    && Number.isInteger(r.restoredSeq) && Number.isInteger(r.fromItemBorn) && Number.isInteger(r.fromDeletedSeq) && r.metaSchema === 1;
  const TOMBSTONE_CAUSES = { 'editor-delete': 'patch', 'import-replace': 'import', 'resolve-delete': 'resolve' };
  // 삭제 기록 entry 의 metaSchema = 삭제 기록 형식 버전(관측 메타 스키마·충돌 레코드 metaSchema 와 별개).
  //  v1 = B④·B④-R 형식(읽기만), v2 = B④-R2 형식(restoration 키 추가 — 새 기록). 버전과 키 구성이 다르면 증거 아님.
  const TOMBSTONE_FIELDS = {
    1: ['itemBorn', 'deletedSeq', 'deletedBy', 'hadMeta', 'metaSchema', 'source', 'origin', 'extracted', 'group', 'creation', 'provenance'],
    2: ['itemBorn', 'deletedSeq', 'deletedBy', 'hadMeta', 'metaSchema', 'source', 'origin', 'extracted', 'group', 'creation', 'provenance', 'restoration']
  };
  const TOMBSTONE_SCHEMA = 2;
  const nullOrObject = value => value === null || isPlainObject(value);
  function isTombstoneEntry(t) {
    if (!isPlainObject(t) || !TOMBSTONE_FIELDS[t.metaSchema] || !exactKeys(t, TOMBSTONE_FIELDS[t.metaSchema])) return false;
    if (!Number.isInteger(t.itemBorn) || t.itemBorn < 0 || !Number.isInteger(t.deletedSeq) || t.deletedSeq < 1) return false;
    const by = t.deletedBy;
    if (!isPlainObject(by) || !exactKeys(by, ['requestId', 'opType', 'cause']) || typeof by.requestId !== 'string' || !by.requestId || TOMBSTONE_CAUSES[by.cause] === undefined || TOMBSTONE_CAUSES[by.cause] !== by.opType) return false;
    if (typeof t.hadMeta !== 'boolean' || typeof t.source !== 'string') return false;
    if (!nullOrObject(t.origin) || !nullOrObject(t.extracted) || !nullOrObject(t.group)) return false;
    if (t.creation !== null && !isCreationRecord(t.creation)) return false;
    const restoration = t.metaSchema === 2 ? t.restoration : null;
    if (restoration !== null && !isRestorationRecord(restoration)) return false;
    // B④-R2(N3-b·L1): 관측 provenance 는 관측 필드만(부분집합), appliedSeq 는 1 이상·삭제 세대 미만(하한을 itemBorn 으로 두지 않음 — 복원 품목은 이전 세대 관측을 승계)
    if (t.provenance !== null && (!isObservationProvenance(t.provenance) || !Object.keys(t.provenance).every(field => OBSERVATION_FIELDS.includes(field))
      || t.provenance.appliedSeq < 1 || t.provenance.appliedSeq >= t.deletedSeq)) return false;
    // B④-R(B4-N2): 필드 간 의미 일관성 — hadMeta 와 실제 식별 메타 존재 일치, 세대 순서(생성 < 삭제). 모순이면 entry 전체 불신(보정 없음).
    if (t.hadMeta !== (t.origin !== null || t.extracted !== null || t.group !== null)) return false;
    if (t.itemBorn >= t.deletedSeq) return false;
    // B④-R2(Q3·Q5): 생성 세대·복원 세대 — D(복원 증거만) 모순, C(생성 기록만) createdSeq = itemBorn,
    //  A(둘 다) restoredSeq = itemBorn 이고 createdSeq ≤ fromItemBorn < fromDeletedSeq < restoredSeq(같은 세대 불허). 계보 연결은 latestTombstoneOf.
    if (t.creation === null) return restoration === null;
    if (restoration === null) return t.creation.createdSeq === t.itemBorn;
    return restoration.restoredSeq === t.itemBorn && t.creation.createdSeq <= restoration.fromItemBorn
      && restoration.fromItemBorn < restoration.fromDeletedSeq && restoration.fromDeletedSeq < restoration.restoredSeq;
  }
  // B④-R2(§14-7-21 §12): 한 itemId 의 삭제 기록 목록에서 복원 증거로 쓸 최신 entry.
  //  none = 목록 없음·빈 배열(기록 없음), corrupt = 최신 entry 가 증거가 아님(손상·목록 문맥 모순·계보 끊김 — 기록 없음으로 취급 금지), 아니면 { tomb }.
  //  목록 문맥: 다른 entry 의 정수 삭제 세대 ≤ 최신 생성 세대(같은 seq 는 가져오기 교체의 같은 id 재사용으로 정상), 최신 삭제 세대 ≤ draft.seq.
  //  계보: 복원 증거가 가리키는 앞쪽 entry 가 정확히 하나이고 유효하며 생성 기록이 같아야 하고, 최초 세대(복원 증거 없음)까지 이어져야 한다.
  function latestTombstoneOf(list, maxSeq) {
    if (!Array.isArray(list) || !list.length) return { none: true };
    const last = list.length - 1;
    const tomb = list[last];
    if (!isTombstoneEntry(tomb) || !Number.isInteger(maxSeq) || tomb.deletedSeq > maxSeq) return { corrupt: true };
    if (list.slice(0, last).some(entry => isPlainObject(entry) && Number.isInteger(entry.deletedSeq) && entry.deletedSeq > tomb.itemBorn)) return { corrupt: true };
    let current = tomb;
    let index = last;
    while (current.metaSchema === 2 && current.restoration !== null) {
      const { fromItemBorn, fromDeletedSeq } = current.restoration;
      const matches = [];
      for (let i = 0; i < index; i++) if (isPlainObject(list[i]) && list[i].itemBorn === fromItemBorn && list[i].deletedSeq === fromDeletedSeq) matches.push(i);
      if (matches.length !== 1) return { corrupt: true };
      // B④-R3(B4R2-N1): 근거 기록은 직전 삭제 기록이어야 한다 — 위치상 사이에 다른 entry 가 있거나, 세대상 (근거 삭제 세대, 현재 생성 세대] 에
      //  다른 삭제 세대가 있으면(중간 기록의 생성 기록이 같든 다르든) 손상 계보. 복원 증거 없는 같은 세대 가져오기 교체는 위 목록 문맥 검사만 받는다.
      if (matches[0] !== index - 1) return { corrupt: true };
      const parent = list[matches[0]];
      if (list.some((entry, i) => i !== matches[0] && i !== index && isPlainObject(entry) && Number.isInteger(entry.deletedSeq)
        && entry.deletedSeq > parent.deletedSeq && entry.deletedSeq <= current.itemBorn)) return { corrupt: true };
      if (!isTombstoneEntry(parent) || !sameCanonical(parent.creation, current.creation)) return { corrupt: true };
      current = parent;
      index = matches[0];
    }
    return { tomb };
  }
  // metaTombstone 컨테이너 손상(D-2): 평범한 객체가 아니거나 값 중 배열이 아닌 것이 있음. 없음(undefined·null)은 손상 아님.
  // P2-2d3 d3-1(§14-7-26 2절): 가져오기 요청 seen — 배송비가 아니고 origin 이 있는 모든 추출 품목(선택·미선택)의 식별 필드 + 선택 여부.
  //  품명·수량·금액·옵션 원문·URL·사용자 입력은 넣지 않는다. 팝업(생산자)과 조정자(검증)가 같은 함수를 쓴다.
  const SEEN_FIELDS = ['product', 'variant', 'seller', 'line', 'occ'];
  const seenOf = items => (Array.isArray(items) ? items : []).filter(item => isPlainObject(item) && !item.shipping && isPlainObject(item.origin))
    .map(item => ({ origin: Object.fromEntries(SEEN_FIELDS.map(field => [field, item.origin[field] ?? null])), selected: item.selected !== false }));
  const seenValue = value => value === null || typeof value === 'string' || Number.isInteger(value);
  const isSeenEntry = entry => isPlainObject(entry) && exactKeys(entry, ['origin', 'selected']) && typeof entry.selected === 'boolean'
    && isPlainObject(entry.origin) && exactKeys(entry.origin, SEEN_FIELDS) && SEEN_FIELDS.every(field => seenValue(entry.origin[field]));
  // 요청 형식 6분류(§14-7-26 2절): legacy(① 이전 형식) / invalid(② 일부 누락 import-fields-incomplete, ③ 형식 오류 import-fields-invalid) /
  //  new + s3(④ complete=false 'incomplete', ⑤ 의미 모순 'contradiction') / new(⑥ complete=true). 모순 관측은 판정 근거로 쓰지 않는다.
  function importFormOf(op) {
    if (!['seen', 'complete', 'partial'].some(field => hasKey(op, field))) return { form: 'legacy' };
    if (!hasKey(op, 'seen') || !hasKey(op, 'complete') || (op.complete === false && !hasKey(op, 'partial'))) return { form: 'invalid', code: 'import-fields-incomplete' };
    if (!Array.isArray(op.seen) || !op.seen.every(isSeenEntry) || typeof op.complete !== 'boolean'
      || (hasKey(op, 'partial') && op.partial !== 'preview')) return { form: 'invalid', code: 'import-fields-invalid' };
    if (op.complete === false) return { form: 'new', s3: 'incomplete' };
    if (op.coverage?.complete !== true || hasKey(op, 'partial')) return { form: 'new', s3: 'contradiction' };
    const keyOf = origin => canon(SEEN_FIELDS.map(field => origin[field] ?? null));
    const selected = seenOf(op.items).map(entry => keyOf(entry.origin)).sort();
    const seenSelected = op.seen.filter(entry => entry.selected).map(entry => keyOf(entry.origin)).sort();
    if (selected.length !== seenSelected.length || selected.some((key, index) => key !== seenSelected[index])) return { form: 'new', s3: 'contradiction' };
    return { form: 'new', s3: null };
  }
  // ---- P2-2d3 1차(d3-2, 사용자 승인 2026-12-04) 품목 대응 순수 함수 — §13-6 1·2·3차, §13-15 교환 가능, §14-7-26 3절 계약 ----
  //  입력 existing[] = { id, origin:{product,variant,seller,line,occ}, user: 사용자 입력 서명|null, open, excluded }, incoming[] = { origin }.
  //  반환 { pairs:[{id,index}], reviews:[{reason,ids,indexes}], added:[index], missing:[id] } — 유일 대응 / 복수 후보(order-unstable·count-mismatch·
  //  partial-not-unique) / 증거 부족(key-changed) / 대응 없음. 복수 후보·증거 부족은 임의 대응하지 않는다. 저장·입력 변경 없음.
  //  쇼핑몰 무관(origin 필드만 본다). legacy·제외·배송비·origin 없는 새 품목은 호출자(조정자)가 범위에서 미리 뺀다.
  const presentId = value => value !== null && value !== undefined && value !== '';
  // 1차 묶음 키(§13-6): product·variant·seller(있음/없음과 값)·line(있음/없음과 값). occ 는 묶음 안 순번.
  const reconcileGroupKey = o => JSON.stringify([o.product, o.variant ?? '', presentId(o.seller) ? o.seller : null, presentId(o.line) ? o.line : null]);
  const sameBase = (a, b) => a.product === b.product && (a.variant ?? '') === (b.variant ?? '');
  // 2차 후보: 같은 product·variant 이고 seller·line 각각 (양쪽 같음 / 한쪽만 있음 / 양쪽 없음)
  const partialCandidate = (a, b) => sameBase(a, b)
    && ['seller', 'line'].every(f => (presentId(a[f]) && presentId(b[f]) && a[f] === b[f]) || !presentId(a[f]) || !presentId(b[f]));
  // 3차 값 변경 후보: 같은 product·variant 이고 seller 또는 line 이 양쪽에 있는데 값이 다름
  const keyChanged = (a, b) => sameBase(a, b) && ['seller', 'line'].some(f => presentId(a[f]) && presentId(b[f]) && a[f] !== b[f]);
  // §13-15 교환 가능: 열린 상태 없음 · 모두 활성 · 사용자 입력 서명이 모두 같음(없음 포함)
  const interchangeable = rows => rows.every(r => !r.open && !r.excluded) && new Set(rows.map(r => r.user ?? null)).size === 1;
  function connected(nodes, edges) {
    const parent = new Map(nodes.map(n => [n, n]));
    const find = n => { let r = n; while (parent.get(r) !== r) r = parent.get(r); while (parent.get(n) !== r) { const next = parent.get(n); parent.set(n, r); n = next; } return r; };
    for (const [a, b] of edges) parent.set(find(a), find(b));
    const groups = new Map();
    for (const n of nodes) { const r = find(n); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(n); }
    return [...groups.values()];
  }
  const occOf = o => (Number.isFinite(o?.occ) ? o.occ : Infinity);
  function reconcilePlan({ existing = [], incoming = [] } = {}) {
    const pairs = [];
    const reviews = [];
    const usedE = new Set();
    const usedI = new Set();
    const ex = existing.map((e, k) => ({ ...e, k }));
    const inc = incoming.map((x, index) => ({ origin: x.origin, index }));
    const eNode = e => `e:${e.k}`;
    const iNode = x => `i:${x.index}`;
    // 1차(정확): 묶음별 기존 n·새 m
    const groups = new Map();
    const groupOf = key => { if (!groups.has(key)) groups.set(key, { e: [], i: [] }); return groups.get(key); };
    for (const e of ex) groupOf(reconcileGroupKey(e.origin)).e.push(e);
    for (const x of inc) groupOf(reconcileGroupKey(x.origin)).i.push(x);
    for (const g of groups.values()) {
      const n = g.e.length;
      const m = g.i.length;
      if (!n || !m) continue;
      if (n === 1 && m === 1) { pairs.push({ id: g.e[0].id, index: g.i[0].index }); usedE.add(g.e[0].k); usedI.add(g.i[0].index); continue; }
      if (n === m && interchangeable(g.e)) {
        const es = [...g.e].sort((a, b) => (occOf(a.origin) - occOf(b.origin)) || (a.k - b.k));
        const is = [...g.i].sort((a, b) => (occOf(a.origin) - occOf(b.origin)) || (a.index - b.index));
        es.forEach((e, j) => { pairs.push({ id: e.id, index: is[j].index }); usedE.add(e.k); usedI.add(is[j].index); });
        continue;
      }
      reviews.push({ reason: n === m ? 'order-unstable' : 'count-mismatch', ids: g.e.map(e => e.id), indexes: g.i.map(x => x.index) });
      g.e.forEach(e => usedE.add(e.k)); g.i.forEach(x => usedI.add(x.index));
    }
    // 2차(부분): 남은 것끼리 후보 관계 — 서로 유일하면 대응, 아니면 연결 요소 전체 S1(partial-not-unique)
    const leftE = ex.filter(e => !usedE.has(e.k));
    const leftI = inc.filter(x => !usedI.has(x.index));
    const edges = [];
    for (const e of leftE) for (const x of leftI) if (reconcileGroupKey(e.origin) !== reconcileGroupKey(x.origin) && partialCandidate(e.origin, x.origin)) edges.push([eNode(e), iNode(x)]);
    const degree = new Map();
    for (const [a, b] of edges) { degree.set(a, (degree.get(a) || 0) + 1); degree.set(b, (degree.get(b) || 0) + 1); }
    const byNode = new Map([...ex.map(e => [eNode(e), e]), ...inc.map(x => [iNode(x), x])]);
    for (const comp of connected([...new Set(edges.flat())], edges)) {
      const es = comp.filter(n => n.startsWith('e:')).map(n => byNode.get(n));
      const is = comp.filter(n => n.startsWith('i:')).map(n => byNode.get(n));
      if (es.length === 1 && is.length === 1 && degree.get(eNode(es[0])) === 1 && degree.get(iNode(is[0])) === 1) pairs.push({ id: es[0].id, index: is[0].index });
      else reviews.push({ reason: 'partial-not-unique', ids: es.map(e => e.id), indexes: is.map(x => x.index) });
      es.forEach(e => usedE.add(e.k)); is.forEach(x => usedI.add(x.index));
    }
    // 3차(값 변경): 남은 것끼리 key-changed 연결 요소 → 증거 부족 S1(사용자 입력 유무 무관, Q4)
    const leftE3 = ex.filter(e => !usedE.has(e.k));
    const leftI3 = inc.filter(x => !usedI.has(x.index));
    const edges3 = [];
    for (const e of leftE3) for (const x of leftI3) if (keyChanged(e.origin, x.origin)) edges3.push([eNode(e), iNode(x)]);
    for (const comp of connected([...new Set(edges3.flat())], edges3)) {
      const es = comp.filter(n => n.startsWith('e:')).map(n => byNode.get(n));
      const is = comp.filter(n => n.startsWith('i:')).map(n => byNode.get(n));
      reviews.push({ reason: 'key-changed', ids: es.map(e => e.id), indexes: is.map(x => x.index) });
      es.forEach(e => usedE.add(e.k)); is.forEach(x => usedI.add(x.index));
    }
    return {
      pairs,
      reviews,
      added: inc.filter(x => !usedI.has(x.index)).map(x => x.index),
      missing: ex.filter(e => !usedE.has(e.k)).map(e => e.id)
    };
  }
  // 결정 ① B(§13-6·§13-11-1): 이전 버전 품목(origin 없음)의 URL 상품 번호 — 추출기 product 와 같은 표기(goodscode:<코드>, products:<번호>). 없으면 null.
  function legacyProductOf(url) {
    const text = typeof url === 'string' ? url : '';
    const elevenst = text.match(/11st\.co\.kr\/products\/(\d+)/i);
    if (elevenst) return `products:${elevenst[1]}`;
    const code = text.match(/[?&]goodscode=([A-Za-z0-9_-]+)/i);
    return code ? `goodscode:${code[1]}` : null;
  }
  const isCorruptTombstoneContainer =value => value !== undefined && value !== null && (!isPlainObject(value) || Object.values(value).some(list => !Array.isArray(list)));

  // B③(§14-7-18, 14-3-10-3) 관측 요약 oh:v1 — 추출 결과 하나(선택·미선택·배송 행 모두)와 고정 coverage 목록으로 만든다.
  //  행 레코드는 판독 근거(productEvidence·sellerEvidence·lineEvidence·confidence, 배송 그룹 sellerEvidence·memberEvidence — R4-N4)를 포함하고
  //  canon 문자열 정렬·개수 유지(DOM 순서 무관, 같은 행 1↔2 구별). extracted 가 없는 품목(이전 형식·합성)은 품목 값으로 대신한다.
  //  coverage 는 아래 목록의 필드만(배열은 원소 canon 정렬·개수 유지). 추출기가 새 근거 필드를 추가하면 oh:v2 로 올린다.
  const OH_VERSION = 1;
  const OH_COVERAGE_FIELDS = ['complete', 'rowEvidence', 'links', 'cards', 'roots', 'items', 'rowControls', 'rowContainers', 'nestedContainers', 'nestedCards', 'mergedCards', 'products', 'excluded', 'unread'];
  const sortedMultiset = list => list.map(value => [canon(value), value]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([, value]) => value);
  function ohRowOf(item) {
    const origin = isPlainObject(item?.origin) ? item.origin : {};
    const seen = isPlainObject(item?.extracted) ? item.extracted : item || {};
    const row = {
      product: origin.product, productEvidence: origin.productEvidence, variant: origin.variant,
      seller: origin.seller, sellerEvidence: origin.sellerEvidence, line: origin.line, lineEvidence: origin.lineEvidence, confidence: origin.confidence,
      name: seen.name, qty: seen.quantity, qtyStatus: seen.quantityStatus, price: seen.totalPrice, option: item?.optionText, selected: item?.selected !== false
    };
    if (item?.shipping && typeof item.shipping === 'object') {
      const group = isPlainObject(item.shipping.group) ? item.shipping.group : {};
      row.ship = { status: item.shipping.status, amount: item.totalPrice, group: { seller: group.seller, sellerEvidence: group.sellerEvidence, members: Array.isArray(group.members) ? group.members.filter(member => member !== undefined).map(String).sort() : group.members, memberEvidence: group.memberEvidence } };
    }
    return row;
  }
  function ohCoverageOf(coverage) {
    if (!isPlainObject(coverage)) return {};
    const out = {};
    for (const field of OH_COVERAGE_FIELDS) {
      const value = coverage[field];
      if (value === undefined) continue;
      out[field] = Array.isArray(value) ? sortedMultiset(value) : value;
    }
    return out;
  }
  // 추출 결과 → oh 입력 { mall, rows, coverage }. ohOf = canonDigest('oh:v1', 이 입력). 계산할 수 없으면 예외(fallback 없음).
  function ohInputOf(result) {
    const records = (result?.items || []).map(ohRowOf);
    const rows = [];
    for (const record of sortedMultiset(records)) {
      const last = rows[rows.length - 1];
      if (last && canon(last[0]) === canon(record)) last[1]++;
      else rows.push([record, 1]);
    }
    return { mall: result?.mall ?? '', rows, coverage: ohCoverageOf(result?.coverage) };
  }
  const ohOf = async result => canonDigest('oh:v1', ohInputOf(result));
  // 조정자 "같은 관측" 보강 판정용 선택 품목 값 투영(상품: origin·extracted, 배송: 상태·금액·group). 관측 정보가 없으면 null(같은 관측 아님).
  function observedProjection(items) {
    try {
      const out = [];
      for (const item of items || []) {
        if (item?.shipping && typeof item.shipping === 'object') {
          if (!isPlainObject(item.shipping.group)) return null;
          out.push(canon({ ship: true, status: item.shipping.status, amount: item.totalPrice, group: item.shipping.group }));
        } else {
          if (!isPlainObject(item?.origin) || !isPlainObject(item?.extracted)) return null;
          out.push(canon({ origin: item.origin, extracted: item.extracted }));
        }
      }
      return out.sort();
    } catch (error) { if (error?.canonCode) return null; throw error; }
  }

  // ---- P-8 조건 ② D-α 순수 함수 층(사용자 결정 2026-12-03 D-1~D-9) — 저장소 쓰기·조정자 writer 없음 ----
  //  근거: cond2 문구 2·3·5·보완 A·domain 분리, cond3:54·:56(rejection 7필드·done rv/rd)·:81(Excel), cond5(K1~K5 의미),
  //   복원 설계 V24 §1-2(K1~K5)·§2-1(원소)·§2-3(prune 보호)·§3(ack-items:v3 projector). 저장소 판독 값은 다른 realm 일 수 있어
  //   a2RealmCopy 로 이 realm 의 평범한 값으로 복사한 뒤 판정한다(accessor·class 객체 = 판독 불가, getter 미실행).
  const P8_MALLS = Object.freeze(['G마켓', '11번가', '(unknown)']);
  const P8_ACK_MALLS = Object.freeze(['G마켓', '11번가']); // (unknown) 은 확인으로 해제할 수 없다(V24 §4, cond2:45)
  const P8_STATES = Object.freeze(['incomplete', 'unsupported', 'incomplete-confirmed']);
  const P8_LEGACY_CODE = 'request-format-legacy';
  // D-1(a): state 별 exact-key. 공통 필수 state·requestId·seq·itemEffect.
  const P8_ELEMENT_SHAPES = Object.freeze({
    incomplete: { required: ['state', 'requestId', 'seq', 'itemEffect'], optional: ['at', 'reason', 'coverage', 'ack', 'recoveredFrom', 'request'] },
    legacy: { required: ['state', 'code', 'itemEffect', 'requestId', 'seq'], optional: ['at', 'ack'] },
    rejection: { required: ['state', 'code', 'itemEffect', 'requestId', 'sourceRequestId', 'sourceRequestDigest', 'seq'], optional: ['at', 'ack'] } // cond3:54·:56 7필드
  });
  const P8_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/; // 현 조정자 at(new Date().toISOString())
  const P8_UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/; // 보완 A canonical lowercase UUID v4
  const P8_BACKUP_KEY = /^draftQuarantineBackup:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/; // D-6
  const P8_ACK_FIELDS = Object.freeze(['requestId', 'at', 'seq', 'digestVersion', 'itemsDigest']); // D-3(a)
  const P8_ACK_VERSION = 'ack-items:v3';
  const P8_RECORD_VERSION = 'storage-record:v1+sha256';
  const P8_ENTRY_FIELDS = Object.freeze(['entryId', 'seq', 'at', 'sourceKey', 'kind', 'reason', 'origin', 'recordDigest', 'digestVersion', 'value']);
  const P8_REBUILD_FIELDS = Object.freeze(['entryId', 'seq', 'at', 'kind', 'reason', 'sourceDigest', 'backupKey', 'backupDigest', 'recordDigest', 'digestVersion']);
  const P8_INVALID_REASONS = Object.freeze(['not-plain-object', 'bad-state', 'bad-requestId', 'bad-seq', 'bad-itemEffect']);
  const P8_DOMAINS = Object.freeze({ entry: 'quarantine-entry:v1', rebuild: 'quarantine-rebuild:v1', source: 'quarantine-source:v1' }); // source: E4 최소안 1
  const P8_VALUE_MAX_BYTES = 16384; // 보완 B: storage-record:v1 UTF-8 byte 수 <= 16,384 이면 격리 이동 후보, 초과는 원위치(E4 대상 후보)
  const p8Obj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const p8Plain = p8Obj; // 복사본(이 realm)에만 쓴다
  const p8Has = (object, key) => Object.prototype.hasOwnProperty.call(object, key) && object[key] !== undefined;
  const p8Shape = (object, required, optional) => { const keys = Object.keys(object); return required.every(key => keys.includes(key)) && keys.every(key => required.includes(key) || optional.includes(key)); };
  const p8Digest = value => typeof value === 'string' && P0_DIGEST.test(value);
  // own data property 를 이 realm 값으로 복사. 부재 → present:false, accessor·복사 실패 → ok:false.
  function p8Own(object, key) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (!descriptor) return { ok: true, present: false };
    if (!('value' in descriptor)) return { ok: false };
    const copy = a2RealmCopy(descriptor.value);
    return copy.ok ? { ok: true, present: true, value: copy.value } : { ok: false };
  }
  // 원소 판정(복사본 입력). D-4(a) 첫 위반 하나만: not-plain-object → bad-state → bad-requestId → bad-seq → bad-itemEffect.
  function p8CheckCopied(mall, v) {
    if (typeof mall !== 'string' || !P8_MALLS.includes(mall)) return { ok: false, kind: 'unknown-key', reason: 'not-allowed-mall' };
    const bad = reason => ({ ok: false, kind: 'invalid-element', reason });
    if (!p8Plain(v)) return bad('not-plain-object');
    if (!p8Has(v, 'state') || !P8_STATES.includes(v.state)) return bad('bad-state');
    let variant = 'incomplete';
    if (v.state === 'unsupported') {
      if (v.code === P8_LEGACY_CODE) variant = 'legacy';
      else if (P0_REJECT_CODES.includes(v.code)) variant = 'rejection';
      else return bad('bad-state'); // code 누락·미승인 code
    }
    const shape = P8_ELEMENT_SHAPES[variant];
    if (!p8Shape(v, shape.required, shape.optional)) return bad('bad-state'); // incomplete 의 code 도 여기서 추가 key
    if (p8Has(v, 'at') && !(typeof v.at === 'string' && P8_ISO.test(v.at))) return bad('bad-state');
    if (p8Has(v, 'reason') && typeof v.reason !== 'string') return bad('bad-state');
    if (p8Has(v, 'coverage') && v.coverage !== null && !p8Plain(v.coverage)) return bad('bad-state');
    if (p8Has(v, 'request') && !p8Plain(v.request)) return bad('bad-state');
    if (variant === 'rejection') {
      if (typeof v.requestId !== 'string' || !A2_REJECTION_ID.test(v.requestId) || !p0SourceId(v.sourceRequestId) || !p8Digest(v.sourceRequestDigest)) return bad('bad-requestId');
      const id = p0ids.rejectionId({ sourceRequestId: v.sourceRequestId, sourceRequestDigest: v.sourceRequestDigest, code: v.code });
      if (!id.ok || id.id !== v.requestId) return bad('bad-requestId');
    } else if (!p0SourceId(v.requestId)) return bad('bad-requestId'); // 정상 요청 ID 에 예약 prefix 금지(cond3:54)
    if ('recoveredFrom' in v && !(typeof v.recoveredFrom === 'string' && v.recoveredFrom)) return bad('bad-requestId');
    if (!Number.isSafeInteger(v.seq) || v.seq < 1) return bad('bad-seq');
    if (v.itemEffect !== 0) return bad('bad-itemEffect');
    return { ok: true };
  }
  function p8ElementCheck(mall, value) {
    try {
      if (typeof mall !== 'string' || !P8_MALLS.includes(mall)) return { ok: false, kind: 'unknown-key', reason: 'not-allowed-mall' };
      const copy = a2RealmCopy(value);
      return p8CheckCopied(mall, copy.ok ? copy.value : null);
    } catch (error) { return { ok: false, kind: 'invalid-element', reason: 'not-plain-object' }; }
  }
  // importStatus 컨테이너: 부재·undefined·null → absent(coord:1456 현행), 비평범·판독 불가 → corrupt, 그 밖 원소별 분리.
  function p8StatusState(draft) {
    const absent = () => ({ state: 'absent', valid: {}, invalid: [] });
    const corrupt = () => ({ state: 'corrupt', valid: {}, invalid: [] });
    try {
      if (draft === undefined || draft === null) return absent();
      if (!p8Obj(draft)) return corrupt();
      const own = p8Own(draft, 'importStatus');
      if (!own.ok) return corrupt();
      if (!own.present || own.value === undefined || own.value === null) return absent();
      if (!p8Plain(own.value)) return corrupt();
      const valid = {};
      const invalid = [];
      for (const key of Object.keys(own.value)) {
        const r = p8CheckCopied(key, own.value[key]);
        if (r.ok) valid[key] = own.value[key];
        else invalid.push({ key, kind: r.kind, reason: r.reason });
      }
      return { state: 'ok', valid, invalid };
    } catch (error) { return corrupt(); }
  }
  // ack-items:v3 projector(V24 §3-2) — 원값만, normalizeItem·migrate 호출 없음. 위반이면 null.
  const p8Num = value => (value === undefined || value === null ? { ok: true, value: null }
    : typeof value === 'number' ? (Number.isFinite(value) ? { ok: true, value } : { ok: false })
      : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? { ok: true, value: Number(value) } : { ok: false });
  function p8Project(item, revs) {
    const get = key => (Object.prototype.hasOwnProperty.call(item, key) ? item[key] : undefined);
    const strNull = value => (value === undefined || value === null ? { ok: true, value: null } : typeof value === 'string' ? { ok: true, value } : { ok: false });
    const strUndef = value => (value === undefined ? { ok: true, value: null } : typeof value === 'string' ? { ok: true, value } : { ok: false });
    const name = strNull(get('name')), option = strNull(get('option')), url = strNull(get('url'));
    const quantity = p8Num(get('quantity')), totalPrice = p8Num(get('totalPrice'));
    const quantityStatus = strUndef(get('quantityStatus')), optionText = strUndef(get('optionText'));
    if (![name, option, url, quantity, totalPrice, quantityStatus, optionText].every(r => r.ok)) return null;
    const selectedRaw = get('selected');
    if (selectedRaw !== undefined && typeof selectedRaw !== 'boolean') return null;
    const excludedRaw = get('excluded');
    let excluded = null;
    if (excludedRaw !== undefined && excludedRaw !== null) {
      if (!p8Plain(excludedRaw) || !p8Shape(excludedRaw, ['reason', 'since', 'requestId'], []) || typeof excludedRaw.reason !== 'string'
        || !Number.isInteger(excludedRaw.since) || typeof excludedRaw.requestId !== 'string') return null;
      excluded = { reason: excludedRaw.reason, since: excludedRaw.since, requestId: excludedRaw.requestId };
    }
    const shippingRaw = get('shipping');
    let shipping = null;
    if (shippingRaw !== undefined) {
      if (!p8Plain(shippingRaw)) return null;
      const status = strUndef(shippingRaw.status);
      const confirmed = shippingRaw.confirmedByUser;
      if (!status.ok || (confirmed !== undefined && typeof confirmed !== 'boolean')) return null;
      shipping = { status: status.value, confirmedByUser: confirmed === undefined ? null : confirmed }; // sellerKey·evidence·group 제외(D-9)
    }
    const originRaw = get('origin');
    if (originRaw !== undefined && !p8Plain(originRaw)) return null;
    const id = item.id;
    const revRaw = Object.prototype.hasOwnProperty.call(revs, id) ? revs[id] : undefined;
    if (revRaw !== undefined && !Number.isInteger(revRaw)) return null; // F-7
    return { id, name: name.value, option: option.value, quantity: quantity.value, quantityStatus: quantityStatus.value, totalPrice: totalPrice.value,
      source: item.source, url: url.value, selected: selectedRaw === undefined ? null : selectedRaw, optionText: optionText.value, excluded, shipping,
      origin: originRaw === undefined ? null : originRaw, rev: revRaw === undefined ? null : revRaw };
  }
  const p8DigestFail = Object.freeze({ ok: false, digest: null });
  function p8AckItemsDigest(draft, mall) {
    try {
      if (!p8Obj(draft) || typeof mall !== 'string') return p8DigestFail;
      const own = p8Own(draft, 'items');
      if (!own.ok || !own.present || !Array.isArray(own.value)) return p8DigestFail; // F-1
      const items = own.value;
      const ids = new Set();
      for (const item of items) {
        if (!p8Plain(item)) return p8DigestFail; // F-2
        const id = Object.prototype.hasOwnProperty.call(item, 'id') ? item.id : undefined;
        if (typeof id !== 'string' || id.length < 1 || id.length > 256 || hasLoneSurrogate(id)) return p8DigestFail; // F-3
        if (ids.has(id)) return p8DigestFail; // F-4(전체 목록)
        ids.add(id);
      }
      const revsOwn = p8Own(draft, 'revs');
      if (!revsOwn.ok || !revsOwn.present || !p8Plain(revsOwn.value)) return p8DigestFail; // F-6
      const projected = [];
      for (const item of items) {
        if (typeof item.source !== 'string' || item.source !== mall) continue;
        const row = p8Project(item, revsOwn.value);
        if (!row) return p8DigestFail; // F-5·F-7
        projected.push(row);
      }
      projected.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)); // UTF-16 code unit 오름차순(행 순서 무관, D-9)
      let digest;
      try { digest = canonDigestSync(P8_ACK_VERSION, { mall, items: projected }); } catch (error) { return p8DigestFail; } // F-8
      return Object.freeze({ ok: true, digest });
    } catch (error) { return p8DigestFail; }
  }
  // K1(D-3): ack exact 5필드·형식.
  const p8AckShape = ack => p8Plain(ack) && p8Shape(ack, P8_ACK_FIELDS, []) && typeof ack.requestId === 'string' && ack.requestId !== ''
    && typeof ack.at === 'string' && Number.isInteger(ack.seq) && ack.digestVersion === P8_ACK_VERSION && typeof ack.itemsDigest === 'string';
  // draft.done[id] 의 복사본(done 이 평범한 객체가 아니거나 entry 판독 불가 → ok:false).
  function p8DoneEntry(draft, id) {
    const doneDescriptor = Object.getOwnPropertyDescriptor(draft, 'done');
    if (!doneDescriptor || !('value' in doneDescriptor)) return { ok: false };
    const done = doneDescriptor.value;
    if (!p8Obj(done)) return { ok: false };
    const proto = Object.getPrototypeOf(done);
    if (proto !== null && !isObjectPrototype(proto)) return { ok: false };
    const entry = p8Own(done, id);
    return entry.ok && entry.present && p8Plain(entry.value) ? { ok: true, value: entry.value } : { ok: false };
  }
  // K1~K4(V24 §1-2, cond5: K4 는 seq 순서만). rejection 원소는 done rv/rd 도 교차 확인(cond3:56).
  function p8AckK1toK4(draft, mall, el) {
    const ack = el.ack;
    if (!p8AckShape(ack)) return false; // K1
    const A = p8DoneEntry(draft, ack.requestId);
    if (!A.ok) return false;
    const a = A.value.a;
    if (A.value.s !== 'applied' || A.value.q !== ack.seq || !p8Plain(a) || a.m !== mall || a.r !== el.requestId || a.d !== ack.itemsDigest || a.v !== ack.digestVersion) return false; // K2
    const F = p8DoneEntry(draft, el.requestId);
    if (!F.ok) return false;
    const f = F.value.f;
    if (F.value.s !== 'applied' || F.value.q !== el.seq || !p8Plain(f) || f.m !== mall || f.k !== el.state) return false; // K3
    if (P0_REJECT_CODES.includes(el.code) && (F.value.rv !== 'import-reject:v1' || F.value.rd !== el.sourceRequestDigest)) return false; // K3(rejection)
    const seq = p8Own(draft, 'seq');
    if (!seq.ok || !seq.present || !Number.isInteger(seq.value) || !(ack.seq <= seq.value) || !(ack.seq > el.seq)) return false; // K4
    return true;
  }
  // ackValidity: 허용 쇼핑몰(G마켓·11번가)의 유효 incomplete·unsupported 원소에 ack 가 있을 때만 판정.
  //  K1~K4 중 하나라도 거짓 → ack-corrupt, K5 만 거짓 → ack-stale, 모두 참 → valid. ack 없음·대상 아님 → valid:false·reason none.
  function p8AckValidity(draft, mall) {
    try {
      if (!P8_ACK_MALLS.includes(mall)) return { valid: false, reason: 'none' };
      const st = p8StatusState(draft);
      if (st.state !== 'ok' || !Object.prototype.hasOwnProperty.call(st.valid, mall)) return { valid: false, reason: 'none' };
      const el = st.valid[mall];
      if ((el.state !== 'incomplete' && el.state !== 'unsupported') || !('ack' in el)) return { valid: false, reason: 'none' };
      if (!p8AckK1toK4(draft, mall, el)) return { valid: false, reason: 'ack-corrupt' };
      const digest = p8AckItemsDigest(draft, mall);
      if (!digest.ok || digest.digest !== el.ack.itemsDigest) return { valid: false, reason: 'ack-stale' }; // K5
      return { valid: true, reason: 'none' };
    } catch (error) { return { valid: false, reason: 'ack-corrupt' }; }
  }
  // prune 보호(V24 §2-3): 유효 원소의 requestId + K1 형식 ack.requestId(최대 6). 무효·격리·미지 key 는 늘리지 않는다.
  function p8RetainedFailureOps(draft) {
    const out = new Set();
    const st = p8StatusState(draft);
    if (st.state !== 'ok') return [];
    for (const mall of P8_MALLS) {
      if (!Object.prototype.hasOwnProperty.call(st.valid, mall)) continue;
      const el = st.valid[mall];
      out.add(el.requestId);
      if ('ack' in el && p8AckShape(el.ack)) out.add(el.ack.requestId);
    }
    return [...out];
  }
  // 격리 저장소(cond2 문구 2·3·보완 A·domain 분리, D-5·D-6): 부재 → absent(빈), 하나라도 위반 → corrupt.
  const P8_KIND_REASONS = Object.freeze({ 'unknown-key': ['not-allowed-mall'], 'invalid-element': P8_INVALID_REASONS });
  const p8OriginOk = origin => p8Plain(origin) && p8Shape(origin, [], ['requestId', 'seq', 'state'])
    && (!('requestId' in origin) || (typeof origin.requestId === 'string' && origin.requestId !== ''))
    && (!('seq' in origin) || Number.isSafeInteger(origin.seq)) && (!('state' in origin) || P8_STATES.includes(origin.state));
  function p8QuarantineState(draft) {
    const corrupt = () => ({ state: 'corrupt', entries: {} });
    try {
      if (draft === undefined || draft === null) return { state: 'absent', entries: {} };
      if (!p8Obj(draft)) return corrupt();
      const own = p8Own(draft, 'importStatusQuarantine');
      if (!own.ok) return corrupt();
      if (!own.present) return { state: 'absent', entries: {} };
      const q = own.value;
      if (!p8Plain(q) || !p8Shape(q, ['schemaVersion', 'nextSeq', 'entries'], [])) return corrupt();
      if (q.schemaVersion !== 1 || !Number.isSafeInteger(q.nextSeq) || q.nextSeq < 1 || !p8Plain(q.entries)) return corrupt();
      const seqs = new Set();
      for (const key of Object.keys(q.entries)) {
        const e = q.entries[key];
        if (!P8_UUID4.test(key) || !p8Plain(e) || e.entryId !== key) return corrupt();
        if (!Number.isSafeInteger(e.seq) || e.seq < 1 || e.seq >= q.nextSeq || seqs.has(e.seq)) return corrupt();
        seqs.add(e.seq);
        if (!Number.isSafeInteger(e.at) || e.at < 0 || e.digestVersion !== P8_RECORD_VERSION || !p8Digest(e.recordDigest)) return corrupt();
        let digest;
        if (e.kind === 'container-rebuild') {
          if (!p8Shape(e, P8_REBUILD_FIELDS, []) || e.reason !== 'corrupt-container' || typeof e.backupKey !== 'string' || !P8_BACKUP_KEY.test(e.backupKey)
            || !p8Digest(e.sourceDigest) || !p8Digest(e.backupDigest)) return corrupt();
          digest = srv1.digest({ domain: P8_DOMAINS.rebuild, kind: e.kind, reason: e.reason, sourceDigest: e.sourceDigest, backupKey: e.backupKey, backupDigest: e.backupDigest });
        } else {
          if (!p8Shape(e, P8_ENTRY_FIELDS, []) || typeof e.sourceKey !== 'string' || !Object.prototype.hasOwnProperty.call(P8_KIND_REASONS, e.kind)
            || !P8_KIND_REASONS[e.kind].includes(e.reason) || !p8OriginOk(e.origin)) return corrupt();
          digest = srv1.digest({ domain: P8_DOMAINS.entry, sourceKey: e.sourceKey, kind: e.kind, reason: e.reason, origin: e.origin, value: e.value });
        }
        if (!digest.ok || digest.digest !== e.recordDigest) return corrupt();
      }
      return { state: 'ok', entries: q.entries };
    } catch (error) { return corrupt(); }
  }
  // ---- E4 source discard(cond2 문구 4, E4 최소안 1·7, 승인 2026-12-03) ----
  //  sourceRecordDigest = 's256:'+43 = SHA-256(storage-record:v1({domain:'quarantine-source:v1', sourceKey, value})) — value 는 importStatus[sourceKey] 원값.
  //  빈·비문자열 sourceKey, 판독(realm 복사)·codec 실패 → ok:false(폐기 금지·차단 유지).
  function p8SourceRecordDigest(sourceKey, value) {
    try {
      if (typeof sourceKey !== 'string' || sourceKey === '') return p8DigestFail;
      const copy = a2RealmCopy(value);
      if (!copy.ok) return p8DigestFail;
      const r = srv1.digest({ domain: P8_DOMAINS.source, sourceKey, value: copy.value });
      return r.ok ? Object.freeze({ ok: true, digest: r.digest }) : p8DigestFail;
    } catch (error) { return p8DigestFail; }
  }
  // 격리 이동과 같은 측정식(보완 B): TextEncoder 로 storage-record:v1 텍스트의 UTF-8 byte 수, 없으면 srv1 byteLength. 인코딩 불가 → null.
  function p8ValueBytes(value) {
    const copy = a2RealmCopy(value);
    if (!copy.ok) return null;
    const encoded = srv1.encode(copy.value);
    if (!encoded.ok) return null;
    return typeof TextEncoder === 'function' ? new TextEncoder().encode(encoded.text).byteLength : encoded.byteLength;
  }
  // E4 대상 판정(E4 최소안 7): importStatus 가 판독 가능하고, sourceKey 가 무효 원소(미지 key·형식 위반)이며, 크기가 16,384 byte 초과이고 digest 계산 가능.
  //  ≤16KB 원소(빈 칸이 생기면 이동 대상 — 상한 초과분 포함)·digest 불가 원소·유효 원소는 대상 아님.
  //  "저장 한도(quota) 때문에 이동하지 못한 ≤16KB 원소"는 저장소에 그 실패를 증명할 기록이 없어 대상으로 인정하지 않는다(원본 보존 fail-closed — 정밀화 기록).
  function p8SourceDiscardCheck(draft, sourceKey) {
    try {
      if (typeof sourceKey !== 'string' || sourceKey === '') return { ok: false, reason: 'not-invalid' };
      const st = p8StatusState(draft);
      if (st.state !== 'ok') return { ok: false, reason: 'status-unreadable' };
      if (!st.invalid.some(entry => entry.key === sourceKey)) return { ok: false, reason: 'not-invalid' };
      const own = p8Own(draft, 'importStatus');
      if (!own.ok || !own.present || !p8Plain(own.value) || !Object.prototype.hasOwnProperty.call(own.value, sourceKey)) return { ok: false, reason: 'not-invalid' };
      const value = own.value[sourceKey];
      const bytes = p8ValueBytes(value);
      if (bytes === null) return { ok: false, reason: 'digest-unavailable' };
      if (bytes <= P8_VALUE_MAX_BYTES) return { ok: false, reason: 'movable', bytes };
      const digest = p8SourceRecordDigest(sourceKey, value);
      if (!digest.ok) return { ok: false, reason: 'digest-unavailable' };
      return { ok: true, digest: digest.digest, bytes };
    } catch (error) { return { ok: false, reason: 'status-unreadable' }; }
  }
  // Excel C1/C2 의 importActiveBlocker(cond2 문구 5, cond3:81, m4:105). 빈 배열 = 조건 ② 로는 차단 아님.
  //  Q3(승인 2026-12-03): 'import-incomplete-confirmed' 사유는 그대로 돌려주고, 편집기가 이 사유만 남은 경우에 한해 Excel 시도마다 재고지·1회 승인(§14-3-9)을 적용한다.
  //  D-2(a): incomplete-confirmed 는 형식상 유효하나 Q3 화면이 없어 차단.
  function p8ImportActiveBlocker(draft) {
    const reasons = new Set();
    try {
      if (draft === undefined || draft === null) return [];
      if (!p8Obj(draft)) return ['draft-unreadable'];
      const st = p8StatusState(draft);
      if (st.state === 'corrupt') reasons.add('import-status-corrupt');
      for (const entry of st.invalid) reasons.add(entry.kind === 'unknown-key' ? 'import-status-unknown-key' : 'import-status-invalid-element');
      for (const mall of Object.keys(st.valid)) {
        if (mall === '(unknown)') { reasons.add('import-status-unknown-mall'); continue; }
        if (st.valid[mall].state === 'incomplete-confirmed') { reasons.add('import-incomplete-confirmed'); continue; }
        const validity = p8AckValidity(draft, mall);
        if (validity.valid) continue;
        reasons.add(validity.reason === 'ack-corrupt' ? 'import-ack-corrupt' : validity.reason === 'ack-stale' ? 'import-ack-stale' : 'import-failure-unconfirmed');
      }
      const q = p8QuarantineState(draft);
      if (q.state === 'corrupt') reasons.add('quarantine-corrupt');
      else if (Object.keys(q.entries).length) reasons.add('quarantine-entries');
    } catch (error) { reasons.add('import-check-failed'); }
    return [...reasons];
  }
  const p8 = Object.freeze({
    MALLS: P8_MALLS, ACK_MALLS: P8_ACK_MALLS, STATES: P8_STATES, ACK_FIELDS: P8_ACK_FIELDS, ACK_VERSION: P8_ACK_VERSION, RECORD_VERSION: P8_RECORD_VERSION,
    ENTRY_FIELDS: P8_ENTRY_FIELDS, REBUILD_FIELDS: P8_REBUILD_FIELDS, INVALID_REASONS: P8_INVALID_REASONS, DOMAINS: P8_DOMAINS,
    elementCheck: p8ElementCheck, importStatusState: p8StatusState, ackItemsDigest: p8AckItemsDigest, ackValidity: p8AckValidity,
    quarantineState: p8QuarantineState, retainedFailureOps: p8RetainedFailureOps, importActiveBlocker: p8ImportActiveBlocker,
    VALUE_MAX_BYTES: P8_VALUE_MAX_BYTES, sourceRecordDigest: p8SourceRecordDigest, sourceDiscardCheck: p8SourceDiscardCheck
  });

  // 페이지(window)와 background service worker(self) 양쪽에서 사용한다(P1-R3).
  (typeof window !== 'undefined' ? window : self).HelperUtils = { won, normalizeItem, validate, inspect, exportRows, dedupKey, importDedupKey, groupProducts, isShipping, isLegacyShippingRow, isShippingLike, hasProductOrigin, mergeItems, finalizeMerge, canon, canonDigest, CanonError, OP_CONTENT_FIELDS, opContent, QUARANTINE_BUDGET, canonDigestSync, legacyOpHash, legacyCandidatesOf, legacyCandidateView, hasKey, isPlainObject, isRegularConflictRecord, sameCanonical, isRegularBackup, parseIdentityKey, isRegularIdentityDetail, IDENTITY_PREFIX, OH_VERSION, OH_COVERAGE_FIELDS, ohInputOf, ohOf, observedProjection, OBSERVATION_FIELDS, isObservationProvenance, observationOf, isCreationRecord, CREATION_FIELDS, isRestorationRecord, TOMBSTONE_SCHEMA, isTombstoneEntry, latestTombstoneOf, isCorruptTombstoneContainer, SEEN_FIELDS, seenOf, importFormOf, reconcilePlan, reconcileGroupKey, legacyProductOf, isImportUpdateEntry, isIdentityGroups, isExcludedRecord, TERMINAL_TEXT, strictDoneStatus, resultDetails, srv1, p0ids, a2, p8 };
})();
