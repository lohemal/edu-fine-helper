// P2-2c-R — Codex P2-2c 검증(docs/verification/2026-11-16-p2-2c-codex.md) 결함 P2C-C1~C5 재현·대조 테스트.
//  C1: 11번가(및 G마켓) coverage 가 추출기가 놓친 장바구니 행을 모른 채 complete=true — 행 수를 독립 근거로 센다.
//  C2: QTY_PIECE 정규식 오타로 수량 표시("2개")가 옵션에 섞임 — 근거 있는 수량 영역에서만 수량 표현 제거.
//  C3: variant·choice 단어만으로 추천·기능 문구를 옵션으로 채택 — 값 역할 근거가 있을 때만 옵션.
//  C4: origin/extracted 가 사용자 편집 비교에 자동 포함되어 메타데이터-only 원격 변경이 충돌이 됨 — 비교 분리 + 메타데이터 보존.
//  C5: 배송 그룹 members 가 집합이라 같은 상품 복수 행 개수를 잃음 — 개수를 보존(정렬된 다중집합).
// 모든 DOM 은 합성 DOM 이다. 운영 G마켓·11번가 DOM 은 미검증(G0).
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, extractFixture, loadUtils, ELEVENST } = require('./helpers/dom');
const { createStorage, openPopup, seedDraft, waitFor } = require('./helpers/editor-page');

const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const isShippingRow = item => item.name === '배송비';
const productsOf = result => result.items.filter(item => !isShippingRow(item));
const shippingOf = result => result.items.filter(isShippingRow);
const g = html => extract(html);
const e = html => extract(html, ELEVENST);

function gCard({ code, href, name, price = '3,000원', qty = 1, inner = '' }) {
  const link = href || `https://item.gmarket.co.kr/Item?goodscode=${code}`;
  const qtyHtml = qty === null ? '' : `<input class="text__count" value="${qty}">`;
  return `<li class="cart--basket_item"><input type="checkbox" checked>
    <a class="link__item" href="${link}">${name}</a>
    ${inner.includes('%QTY%') ? inner.replace('%QTY%', qtyHtml) : `${inner}${qtyHtml}`}
    <div class="box__price-seller"><span class="text__value">${price}</span></div></li>`;
}
function gRowsCard({ code, name, rows }) {
  return `<li class="cart--basket_item"><input type="checkbox" checked>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${code}">${name}</a>
    ${rows.map(row => `<div class="box__option-item"><span class="text__option">${row.option}</span><input class="text__count" value="${row.qty ?? 1}"><div class="box__price-seller"><span class="text__value">${row.price ?? '3,000원'}</span></div></div>`).join('')}
  </li>`;
}
const gSeller = (cards, seller = 'A') => `<div class="box__seller-group" data-seller="${seller}"><div class="box__seller-info"><span class="text__seller">판매자</span> <span class="text__delivery">배송비 2,500원</span></div><ul>${cards.join('')}</ul></div>`;
const gCart = sellers => page(`<div class="box__cart">${sellers.join('')}</div>`);

function eRow({ seq = null, href, product, name, price = '3,000', seller = 's1', inner = '', qty = 'input', qtyName }) {
  const link = href || `https://www.11st.co.kr/products/${product}`;
  const log = seq === null ? `{"content_name":"${name}"}` : `{"basket_sequence":"${seq}","content_name":"${name}"}`;
  const qtyLog = seq === null ? '{"order_quantity":"1"}' : `{"basket_sequence":"${seq}","order_quantity":"1"}`;
  const qtyHtml = qty === 'input' ? `<input class="input_count_modify" name="qty_${qtyName ?? seq ?? product}" value="1" data-log-body='${qtyLog}'>`
    : qty === 'button' ? `<button class="btn_count_modify" data-log-body='${qtyLog}'>수량 1</button>` : '';
  return `<li class="prd_item"><input type="checkbox" checked>
    <div class="prd_name"><a href="${link}" name="${name}" data-log-body='${log}'>${name}</a></div>
    ${inner}${qtyHtml}
    <div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div></li>`;
}
const eSeller = (rows, seller = 's1') => `<div class="seller_box"><ul>${rows.join('')}</ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">2,500원</span></div></div>`;
const eCart = sellers => page(sellers.join(''));

// ---- P2C-C1: 장바구니 행 수의 독립 계수 ---------------------------------------------------------------------
test('P2C-C1 11번가: 정상 /products/1 행 + 추출기가 인식하지 못한 /product/2 행 → 완전 판독 아님(unread)', () => {
  const result = e(eCart([eSeller([
    eRow({ seq: 1, product: 1, name: '[테스트] A' }),
    eRow({ seq: 2, href: 'https://www.11st.co.kr/product/2', name: '[테스트] B' })
  ])]));
  assert.deepEqual(productsOf(result).map(item => item.name), ['[테스트] A'], '전제: A 만 추출');
  assert.equal(result.coverage.complete, false, '인식하지 못한 행이 있는데 complete=true');
  assert.ok(result.coverage.unread.length >= 1, 'unread 없음');
  assert.ok(result.coverage.cards >= 2, `독립 계수한 행 수가 2 이상이어야 함(실제 ${result.coverage.cards})`);
});

test('P2C-C1 11번가: 상품 링크 형식이 다른 행(모바일 주소)도 독립 계수되어 unread', () => {
  const result = e(eCart([eSeller([
    eRow({ seq: 11, product: 11, name: '[테스트] A' }),
    eRow({ seq: 12, href: 'https://m.11st.co.kr/MW/Product/productBasicInfo.tmall?prdNo=12', name: '[테스트] B' })
  ])]));
  assert.equal(result.coverage.complete, false);
  assert.ok(result.coverage.unread.length >= 1);
});

test('P2C-C1 11번가: 가격을 읽지 못한 행은 unread 로 남고 complete=false (대조)', () => {
  const result = e(eCart([eSeller([
    eRow({ seq: 21, product: 21, name: '[테스트] A' }),
    eRow({ seq: 22, product: 22, name: '[테스트] B', price: '' })
  ])]));
  assert.equal(result.coverage.complete, false);
  assert.ok(result.coverage.unread.length >= 1);
});

test('P2C-C1 11번가: 행 수를 셀 독립 근거(수량 입력란)가 없으면 완전 판독으로 보지 않는다(근거 부족 표기)', () => {
  const result = e(eCart([eSeller([eRow({ seq: 31, product: 31, name: '[테스트] A', qty: 'button' })])]));
  assert.equal(productsOf(result).length, 1, '전제: 상품은 추출됨');
  assert.equal(result.coverage.complete, false, '행 수 근거가 없는데 complete=true');
  assert.equal(result.coverage.rowEvidence, 'insufficient');
});

test('P2C-C1 11번가 대조: 기존 fixture 3종(E01·E02·E03)과 옵션 fixture 는 행 수 근거가 있어 complete=true 를 유지한다', () => {
  for (const name of ['elevenst-E01-underscore-key.html', 'elevenst-E02-missing-delivery.html', 'elevenst-E03-multi-seller.html', 'elevenst-P21-option.html']) {
    const c = extractFixture(name, ELEVENST).coverage;
    assert.equal(c.complete, true, `${name}: ${JSON.stringify({ cards: c.cards, roots: c.roots, unread: c.unread })}`);
    assert.equal(c.rowEvidence, 'quantity-controls', name);
    assert.equal(c.cards, c.roots, name);
  }
});

test('P2C-C1 G마켓: 정상 카드 + 인식하지 못한 상품 링크 형식의 카드(수량 입력란 있음) → complete=false', () => {
  const result = g(gCart([gSeller([
    gCard({ code: 9001, name: '[테스트] A' }),
    gCard({ href: 'https://link.gmarket.co.kr/goods/9002', name: '[테스트] B' })
  ])]));
  const names = productsOf(result).map(item => item.name);
  assert.equal(names.filter(name => name === '[테스트] A').length, 1, `인식하지 못한 카드가 A 의 품명으로 섞임: ${names.join(', ')}`);
  assert.equal(result.coverage.complete, false, '인식하지 못한 카드가 있는데 complete=true');
  assert.ok(result.coverage.unread.length >= 1);
});

test('P2C-C1 G마켓: 수량 입력란이 없는 카드만 있으면 행 수 근거 부족으로 완전 판독 아님', () => {
  const result = g(gCart([gSeller([gCard({ code: 9011, name: '[테스트] 수량 표시 없음', qty: null })])]));
  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.rowEvidence, 'insufficient');
});

test('P2C-C1 G마켓 대조: 수량 입력란이 있는 기존 fixture 는 complete=true 를 유지한다', () => {
  for (const name of ['gmarket-G01-threshold.html', 'gmarket-G02-mixed-sellers.html', 'gmarket-G03-partial-select.html', 'gmarket-P21-options.html', '../gmarket-multi-option.html']) {
    const c = extractFixture(name).coverage;
    assert.equal(c.complete, true, `${name}: ${JSON.stringify({ links: c.links, cards: c.cards, roots: c.roots, unread: c.unread, rowEvidence: c.rowEvidence })}`);
    assert.equal(c.rowEvidence, 'quantity-controls', name);
  }
});

// ---- P2C-C2: 수량 표현 제거 범위 -----------------------------------------------------------------------------
const gOpt = inner => productsOf(g(gCart([gSeller([gCard({ code: 9101, name: '[테스트] 상품', inner })])])))[0].optionText;

test('P2C-C2 G마켓: 옵션 영역의 수량 표시 "2개"(수량 입력란과 같은 영역)는 옵션에 섞이지 않는다', () => {
  assert.equal(gOpt('<div class="box__option"><span>색상: 빨강</span><span>2개</span>%QTY%</div>'), '색상: 빨강');
  assert.equal(gOpt('<div class="box__option"><span>색상: 빨강</span><span>2 개</span>%QTY%</div>'), '색상: 빨강', '공백 있는 수량 표시');
});

test('P2C-C2 대조: 옵션 값 자체의 숫자+단위(용량 500ml, 2개입 세트)는 보존된다', () => {
  assert.equal(gOpt('<div class="box__option"><span>용량 500ml</span>%QTY%</div>'), '용량 500ml');
  assert.equal(gOpt('<div class="box__option"><span>2개입 세트</span>%QTY%</div>'), '2개입 세트');
  assert.equal(gOpt('<div class="box__option"><span>구성: 3개</span>%QTY%</div>'), '구성: 3개', '라벨이 있는 구성 수량은 옵션 값');
});

test('P2C-C2 대조: 수량 입력란이 없는 옵션 영역에서는 숫자+단위를 지우지 않는다(근거 있는 수량 영역만)', () => {
  const [item] = productsOf(g(gCart([gSeller([gCard({ code: 9102, name: '[테스트] 상품', inner: '<div class="box__option"><span>색상: 빨강</span><span>2개</span></div>' })])])));
  assert.equal(item.optionText, '색상: 빨강 2개', '수량 근거 없는 영역의 "2개"를 지움');
});

// ---- P2C-C3: variant·choice 오탐 -------------------------------------------------------------------------------
const eOpt = inner => productsOf(e(eCart([eSeller([eRow({ seq: 201, product: 201, name: '[테스트] 상품', inner })])])))[0].optionText;

for (const [label, html] of [
  ['variant 단독 "추천 상품"', '<div class="variant">추천 상품</div>'],
  ['choice 단독 "배송 변경 수량 세트"', '<div class="choice">배송 변경 수량 세트</div>'],
  ['선택지 목록(값 여러 개)', '<ul class="variant_value"><li>빨강</li><li>파랑</li></ul>'],
  ['다른 상품 링크를 담은 추천 영역', '<div class="choice_value"><a href="https://item.gmarket.co.kr/Item?goodscode=1">함께 사면 좋은 상품</a></div>']
]) {
  test(`P2C-C3 G마켓 오탐: ${label} → 옵션 아님`, () => { assert.equal(gOpt(html), undefined); });
  test(`P2C-C3 11번가 오탐: ${label} → 옵션 아님`, () => { assert.equal(eOpt(html), undefined); });
}

for (const [label, html, expected] of [
  ['selected_value', '<div class="selected_value">색상: 빨강</div>', '색상: 빨강'],
  ['variant_text', '<div class="variant_text">크기: L</div>', '크기: L'],
  ['choice_value', '<span class="choice_value">색상: 파랑</span>', '색상: 파랑'],
  ['variant 묶음 안의 값 요소', '<dl class="variant"><dt>색상</dt><dd class="variant_value">빨강</dd></dl>', '빨강']
]) {
  test(`P2C-C3 G마켓 대조: ${label} 선택값은 옵션으로 읽는다`, () => { assert.equal(gOpt(html), expected); });
  test(`P2C-C3 11번가 대조: ${label} 선택값은 옵션으로 읽는다`, () => { assert.equal(eOpt(html), expected); });
}

// ---- P2C-C4: 식별 메타데이터와 사용자 편집 비교 분리 -----------------------------------------------------------
const meta = (seller = null) => ({ v: 1, mall: 'G마켓', seller, sellerEvidence: seller ? 'attr' : 'none', product: 'goodscode:1', productEvidence: 'goodscode', variant: '', line: null, lineEvidence: 'none', occ: 1, confidence: 'high' });
const base = (extra = {}) => ({ id: 'a', name: '풀', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '', origin: meta(), extracted: { name: '풀', quantity: 1, quantityStatus: '', totalPrice: 1000 }, ...extra });

test('P2C-C4 mergeItems: 원격의 메타데이터-only 변경 + 로컬 규격 편집 → 충돌 아님, 규격 BOX 와 원격 origin 이 함께 남는다', () => {
  const U = loadUtils();
  const remoteOrigin = meta('attr:data-seller=A');
  const merge = U.mergeItems([base()], [base({ option: 'BOX' })], [base({ origin: remoteOrigin })]);
  assert.deepEqual(merge.conflicts, [], 'P1 에서는 충돌이 아니던 경우가 충돌이 됨');
  const [entry] = merge.entries;
  assert.equal(entry.item.option, 'BOX', '로컬 규격 편집 소실');
  assert.deepEqual(entry.item.origin, remoteOrigin, '원격의 새 식별 정보가 병합 결과에서 사라짐');
});

test('P2C-C4 mergeItems: 원격의 메타데이터-only 변경 + 로컬 변경 없음 → 원격 값(새 origin) 채택', () => {
  const U = loadUtils();
  const remoteOrigin = meta('attr:data-seller=A');
  const merge = U.mergeItems([base()], [base()], [base({ origin: remoteOrigin })]);
  assert.deepEqual(merge.conflicts, []);
  assert.deepEqual(merge.entries[0].item.origin, remoteOrigin);
});

test('P2C-C4 mergeItems: 양쪽이 식별 정보를 서로 다르게 바꾸면 같은 상품으로 간주해 한쪽을 버리지 않는다(충돌로 보존)', () => {
  const U = loadUtils();
  const merge = U.mergeItems([base()], [base({ origin: meta('attr:data-seller=A') })], [base({ origin: meta('attr:data-seller=B') })]);
  assert.equal(merge.conflicts.length, 1, '식별 정보가 다른데 조용히 한쪽을 채택');
});

test('P2C-C4 mergeItems 대조(P1): 사용자 필드를 양쪽이 다르게 바꾸면 여전히 충돌', () => {
  const U = loadUtils();
  const merge = U.mergeItems([base()], [base({ option: 'BOX' })], [base({ option: 'SET' })]);
  assert.equal(merge.conflicts.length, 1);
});

async function storeClient(storage) {
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  return popup.window.DraftStore;
}
test('P2C-C4 조정자: 원격이 식별 정보만 바꾼 뒤, 같은 규격 값으로 수렴하는 오래된 편집기 저장은 충돌이 아니고 새 origin 이 남는다', async () => {
  const storage = createStorage(seedDraft([base()]));
  const DS = await storeClient(storage);
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ option: 'BOX' }), baseRev: 0 }] });
  await waitFor(() => storage.keys('draftOp:').length === 0);
  const rev1 = storage.data.draft.revs.a;
  const remoteOrigin = meta('attr:data-seller=A');
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ option: 'BOX', origin: remoteOrigin }), baseRev: rev1 }] });
  await waitFor(() => storage.keys('draftOp:').length === 0);
  // 다른 창: 규격을 BOX 로 고쳤던(이전 기준 rev1) 오래된 저장 — 사용자 값은 현재와 같다.
  const result = await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ option: 'BOX' }), baseRev: rev1 }] });
  await waitFor(() => storage.keys('draftOp:').length === 0);
  assert.deepEqual(result.conflicts || [], [], '사용자 값이 같은데 식별 정보 차이만으로 충돌');
  assert.equal(storage.keys('draftConflict:').length, 0);
  const item = storage.data.draft.items.find(entry => entry.id === 'a');
  assert.equal(item.option, 'BOX');
  assert.deepEqual(item.origin, remoteOrigin, '새 origin 이 오래된 저장으로 되돌아감');
});

test('P2C-C4 정규화: normalizeItem 은 식별 정보를 계속 보존한다(폐기 금지)', () => {
  const U = loadUtils();
  const item = U.normalizeItem(base({ origin: meta('attr:data-seller=A') }));
  assert.equal(item.origin.seller, 'attr:data-seller=A');
  assert.equal(item.extracted.totalPrice, 1000);
});

// ---- P2C-C5: 배송 그룹 members 개수 보존 -------------------------------------------------------------------------
test('P2C-C5 G마켓: 같은 상품·같은 옵션 행 2개가 있는 배송 그룹의 members 는 개수(2)를 보존한다', () => {
  const result = g(gCart([gSeller([gRowsCard({ code: 9301, name: '[테스트] 티셔츠', rows: [{ option: '색상: 빨강' }, { option: '색상: 빨강' }] }), gCard({ code: 9302, name: '[테스트] 풀' })])]));
  const [ship] = shippingOf(result);
  assert.deepEqual(ship.shipping.group.members, ['goodscode:9301|색상: 빨강|-', 'goodscode:9301|색상: 빨강|-', 'goodscode:9302|-|-']);
});

test('P2C-C5 11번가: 줄 번호 없는 같은 상품 2줄의 배송 그룹 members 는 개수(2)를 보존한다', () => {
  const result = e(eCart([eSeller([eRow({ product: 301, name: '[테스트] 펜', qtyName: 'a' }), eRow({ product: 301, name: '[테스트] 펜', qtyName: 'b' })])]));
  assert.equal(productsOf(result).length, 2, '전제: 두 줄');
  const [ship] = shippingOf(result);
  assert.deepEqual(ship.shipping.group.members, ['products:301|-|-', 'products:301|-|-']);
});

test('P2C-C5 대조: members 에 순번(occ)·임의 값을 넣지 않는다', () => {
  const result = g(gCart([gSeller([gRowsCard({ code: 9311, name: '[테스트] 티셔츠', rows: [{ option: '색상: 빨강' }, { option: '색상: 빨강' }] })])]));
  const [ship] = shippingOf(result);
  assert.ok(ship.shipping.group.members.every(member => member === 'goodscode:9311|색상: 빨강|-'), JSON.stringify(ship.shipping.group.members));
});

// ---- P2C-C4 필수 반례(사용자 승인 조건 3, 1~6) ---------------------------------------------------------------
// 근거: 사용자 편집 필드와 추출 식별 메타데이터(origin·extracted·shipping.group)를 구분하고, 메타데이터는 3자 비교로
// 병합(한쪽만 변경 → 보존, 양쪽이 다르게 변경 → 충돌 보존, 삭제와 식별 변경 동시 → 조용히 폐기하지 않음).
const ship = (extra = {}) => ({ id: 's', name: '배송비', option: '', quantity: 1, totalPrice: 3000, source: 'G마켓', url: '', sellerKey: 'gm-group-1', shipping: { status: 'paid', sellerKey: 'gm-group-1', evidence: '배송비 3,000원', group: { v: 1, mall: 'G마켓', seller: null, sellerEvidence: 'none', members: ['goodscode:1|-|-'], memberEvidence: 'seller-row' } }, ...extra });
const withGroup = (item, members) => ({ ...item, shipping: { ...item.shipping, group: { ...item.shipping.group, members } } });
const metaB = meta('attr:data-seller=B');
const metaA = meta('attr:data-seller=A');

test('P2C-C4 반례1 mergeItems: 사용자 규격 수정 + 다른 창 extracted 변경 → 충돌 없음, 규격·새 extracted 모두 보존', () => {
  const U = loadUtils();
  const extracted = { name: '풀', quantity: 2, quantityStatus: '', totalPrice: 2000 };
  const merge = U.mergeItems([base()], [base({ option: 'BOX' })], [base({ extracted })]);
  assert.deepEqual(merge.conflicts, []);
  assert.equal(merge.entries[0].item.option, 'BOX');
  assert.deepEqual(merge.entries[0].item.extracted, extracted);
});

test('P2C-C4 반례1 mergeItems: 배송비 금액 수정 + 다른 창 배송 그룹 근거(shipping.group) 변경 → 충돌 없음, 금액·새 그룹 모두 보존', () => {
  const U = loadUtils();
  const merge = U.mergeItems([ship()], [ship({ totalPrice: 2500 })], [withGroup(ship(), ['goodscode:1|-|-', 'goodscode:2|-|-'])]);
  assert.deepEqual(merge.conflicts, []);
  assert.equal(merge.entries[0].item.totalPrice, 2500);
  assert.deepEqual(merge.entries[0].item.shipping.group.members, ['goodscode:1|-|-', 'goodscode:2|-|-']);
});

test('P2C-C4 반례2 mergeItems: 두 창이 식별 메타데이터를 서로 다르게 바꾸면 충돌로 보존하고 두 값이 모두 남는다', () => {
  const U = loadUtils();
  const merge = U.mergeItems([base()], [base({ option: 'BOX', origin: metaA })], [base({ origin: metaB })]);
  assert.equal(merge.conflicts.length, 1, '어느 한쪽을 자동 선택함');
  assert.deepEqual(merge.conflicts[0].local.origin, metaA);
  assert.deepEqual(merge.conflicts[0].remote.origin, metaB);
  assert.equal(merge.conflicts[0].local.option, 'BOX', '로컬 사용자 편집값도 충돌 기록에 남음');
});

test('P2C-C4 반례3 mergeItems: 한쪽 삭제 + 다른 쪽 식별 메타데이터 변경 → 조용히 폐기하지 않고 충돌로 보존(양방향)', () => {
  const U = loadUtils();
  const localDeleted = U.mergeItems([base()], [], [base({ origin: metaB })]);
  assert.equal(localDeleted.conflicts.length, 1);
  assert.equal(localDeleted.conflicts[0].kind, 'local-deleted');
  assert.deepEqual(localDeleted.conflicts[0].remote.origin, metaB);
  const remoteDeleted = U.mergeItems([base()], [base({ origin: metaA })], []);
  assert.equal(remoteDeleted.conflicts.length, 1);
  assert.equal(remoteDeleted.conflicts[0].kind, 'remote-deleted');
});

async function settleOps(storage) { await waitFor(() => storage.keys('draftOp:').length === 0); }
const itemA = storage => storage.data.draft.items.find(entry => entry.id === 'a');
const conflictCount = storage => storage.keys('draftConflict:').length;

test('P2C-C4 반례4 조정자: 같은 사용자 편집값으로 수렴하는 오래된 저장은 충돌이 아니고, 최신 식별 메타데이터(origin·extracted)가 유지된다', async () => {
  const storage = createStorage(seedDraft([base({ option: 'BOX' })]));
  const DS = await storeClient(storage);
  const extracted = { name: '풀', quantity: 1, quantityStatus: '', totalPrice: 1200 };
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ option: 'BOX', origin: metaB, extracted }), baseRev: 0 }] });
  await settleOps(storage);
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ option: 'BOX' }), baseRev: 0 }] });
  await settleOps(storage);
  assert.equal(conflictCount(storage), 0);
  assert.deepEqual(itemA(storage).origin, metaB);
  assert.deepEqual(itemA(storage).extracted, extracted);
});

test('P2C-C4 반례5 조정자: 낡은 baseRev 의 다른 사용자 편집은 기존처럼 충돌(both-modified)이고, 최신 메타데이터는 오래된 값으로 되돌아가지 않는다', async () => {
  const storage = createStorage(seedDraft([base()]));
  const DS = await storeClient(storage);
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ origin: metaB }), baseRev: 0 }] });
  await settleOps(storage);
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ option: 'SET' }), baseRev: 0 }] });
  await settleOps(storage);
  assert.equal(conflictCount(storage), 1, '낡은 baseRev 의 다른 값은 충돌로 보존');
  const [record] = storage.keys('draftConflict:').map(key => storage.data[key]);
  assert.equal(record.items[0].kind, 'both-modified');
  assert.equal(itemA(storage).option, 'EA');
  assert.deepEqual(itemA(storage).origin, metaB, '최신 origin 이 낡은 요청으로 되돌아감');
});

test('P2C-C4 반례5 조정자: 충돌 기록 뒤 식별 메타데이터가 바뀌면 낡은 resolve 는 stale 로 적용되지 않고 최신 메타데이터 유지', async () => {
  const storage = createStorage(seedDraft([base()]));
  const DS = await storeClient(storage);
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ option: 'BOX' }), baseRev: 0 }] });
  await settleOps(storage);
  const conflict = await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ option: 'SET' }), baseRev: 0 }] });
  await settleOps(storage);
  assert.equal(conflictCount(storage), 1, '전제: 충돌 기록');
  const rev = storage.data.draft.revs.a;
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ option: 'BOX', origin: metaB }), baseRev: rev }] });
  await settleOps(storage);
  const resolved = await DS.submit({ type: 'resolve', source: 'editor', conflictId: conflict.requestId, choices: { a: 'incoming' } });
  await settleOps(storage);
  assert.equal(resolved.status, 'stale', `낡은 resolve 가 적용됨: ${resolved.status}`);
  assert.equal(itemA(storage).option, 'BOX');
  assert.deepEqual(itemA(storage).origin, metaB);
  assert.equal(conflictCount(storage), 1, '충돌 기록은 남음(최신으로 갱신)');
});

test('P2C-C4 현 단계 범위: 편집 중 다른 창이 식별 메타데이터만 바꾸면(조정자 rev 변경) 편집 저장은 기존처럼 충돌로 보존된다 — 두 값 모두 남음(P2-2d 필드 rebase 대상)', async () => {
  const storage = createStorage(seedDraft([base()]));
  const DS = await storeClient(storage);
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ origin: metaB }), baseRev: 0 }] });
  await settleOps(storage);
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: base({ option: 'BOX' }), baseRev: 0 }] });
  await settleOps(storage);
  const [record] = storage.keys('draftConflict:').map(key => storage.data[key]);
  assert.equal(record?.items[0].incoming.option, 'BOX', '사용자 규격이 충돌 기록에 남음');
  assert.deepEqual(itemA(storage).origin, metaB, '새 메타데이터가 목록에 남음');
});

for (const [label, make] of [['메타데이터 없는 P1 품목', extra => ({ id: 'a', name: '풀', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '', ...extra })], ['메타데이터 있는 품목', extra => base(extra)]]) {
  test(`P2C-C4 반례6 mergeItems P1 동작 유지(${label}): 사용자 필드 양쪽 변경 충돌, 삭제 대 수정 충돌, 양쪽 추가 충돌`, () => {
    const U = loadUtils();
    assert.equal(U.mergeItems([make()], [make({ option: 'BOX' })], [make({ option: 'SET' })]).conflicts[0]?.kind, 'both-modified');
    assert.equal(U.mergeItems([make()], [make({ option: 'BOX' })], []).conflicts[0]?.kind, 'remote-deleted');
    assert.equal(U.mergeItems([make()], [], [make({ option: 'SET' })]).conflicts[0]?.kind, 'local-deleted');
    assert.equal(U.mergeItems([], [make({ option: 'BOX' })], [make({ option: 'SET' })]).conflicts[0]?.kind, 'both-added');
    assert.deepEqual(U.mergeItems([make()], [make()], []).conflicts, [], '변경 없는 로컬 + 원격 삭제 → 삭제');
    assert.deepEqual(U.mergeItems([make()], [make({ option: 'BOX' })], [make()]).entries[0].item.option, 'BOX', '로컬만 변경 → 로컬');
  });

  test(`P2C-C4 반례6 조정자 P1 동작 유지(${label}): both-modified·deleted-elsewhere·deleted-here·both-added`, async () => {
    const storage = createStorage(seedDraft([make()]));
    const DS = await storeClient(storage);
    const kinds = [];
    const run = async change => {
      const result = await DS.submit({ type: 'patch', source: 'editor', changes: [change] });
      await settleOps(storage);
      return result;
    };
    await run({ id: 'a', item: make({ option: 'BOX' }), baseRev: 0 });
    await run({ id: 'a', item: make({ option: 'SET' }), baseRev: 0 });       // both-modified
    await run({ id: 'a', item: null, baseRev: 0 });                          // deleted-here (낡은 기준으로 삭제)
    const rev = storage.data.draft.revs.a;
    await run({ id: 'a', item: null, baseRev: rev });                        // 삭제 적용
    await run({ id: 'a', item: make({ option: 'SET' }), baseRev: rev });     // deleted-elsewhere
    await run({ id: 'a', item: make({ option: 'NEW' }), baseRev: null });    // 새로 추가(현재 없음) → 적용
    await run({ id: 'a', item: make({ option: 'OTHER' }), baseRev: null });  // both-added
    for (const key of storage.keys('draftConflict:')) kinds.push(...storage.data[key].items.map(entry => entry.kind));
    assert.deepEqual(kinds.sort(), ['both-added', 'both-modified', 'deleted-elsewhere', 'deleted-here']);
  });
}
