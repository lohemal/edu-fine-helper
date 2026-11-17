(function () {
  const won = value => `${Number(value || 0).toLocaleString('ko-KR')}원`;
  const SHIPPING_NAME = '배송비';
  const SHIPPING_STATUSES = ['paid', 'free', 'unknown'];
  const isShipping = item => Boolean(item && item.shipping && typeof item.shipping === 'object');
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
    const shippingRow = name === SHIPPING_NAME;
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

  // 다시 가져올 때 중복 판정 키. 일반 품목은 v1.1.1 규칙(품명+규격+총금액)을 유지하고,
  // P2-1: 쇼핑몰 옵션 원문이 있으면 키에 더해, 같은 이름·같은 금액의 서로 다른 옵션 상품을 하나로 합치지 않는다
  // (옵션이 없는 품목의 키는 v1.1.1 과 같다).
  // 배송비는 판매자(배송 그룹)별로 구분해 서로 다른 판매자의 동일 금액·미확인 배송비가 사라지지 않게 한다.
  const dedupKey = raw => {
    const item = normalizeItem(raw);
    const base = `${item.name}|${item.option}|${item.totalPrice}${item.optionText ? `|opt:${item.optionText}` : ''}`;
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
  async function canonDigest(prefix, value) {
    const bytes = utf8(`${prefix}\n${canon(value)}`);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return `s256:${base64url(new Uint8Array(digest))}`;
  }
  // 같은 requestId 변형의 격리 원문 보관 상한(저장소 전체 draftOpRejected:* 키 수, §14-3-3). 조정자는 이 수에 이르면 새 변형을
  // 원문 없이 요약만 기록하고, store 대기열 상태는 같은 기준으로 사용자에게 알린다(기존 기록은 지우지 않음).
  const QUARANTINE_BUDGET = 200;
  // 요청 hash(hv:2)·store 대기 요청 비교에 쓰는 요청 내용 필드(§14-3-10-2, L11). requestId·createdAt 은 제외.
  const OP_CONTENT_FIELDS = ['type', 'mall', 'baseSeq', 'items', 'changes', 'conflictId', 'choices', 'seen', 'complete', 'coverage', 'partial', 'reviewId', 'gen', 'seenGen', 'pairs', 'leftovers', 'apply', 'extractedAt'];
  const opContent = op => Object.fromEntries(OP_CONTENT_FIELDS.filter(field => op?.[field] !== undefined).map(field => [field, op[field]]));

  // 페이지(window)와 background service worker(self) 양쪽에서 사용한다(P1-R3).
  (typeof window !== 'undefined' ? window : self).HelperUtils = { won, normalizeItem, validate, inspect, exportRows, dedupKey, groupProducts, isShipping, mergeItems, finalizeMerge, canon, canonDigest, CanonError, OP_CONTENT_FIELDS, opContent, QUARANTINE_BUDGET };
})();
