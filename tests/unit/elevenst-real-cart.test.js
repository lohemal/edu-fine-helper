// 11번가 실제 장바구니 호환 수정(사용자 승인 설계, 2026-12-05) — G0-A DevTools 개수 확인 구조를 반영한 합성 DOM 시험.
//  결함 A: 수량 입력란(display:none)이 보이지 않아 행 근거 'insufficient' → 전체 S3. 결함 B: 행이 아닌 하위 영역을 품목 영역으로 잡아 체크박스를 못 보고
//  선택=true 기본값. 결함 C: 행마다 다른 price_box 키를 판매자 키로 써 판매자 7·배송비 7건 'unknown'.
//  승인 설계: 행 = 상품 링크의 가장 가까운 행 컨테이너(li.s_cart_prd), 행마다 링크·수량 입력란·금액 상자·체크박스 정확히 1개(아니면 판독 실패 → complete:false),
//  유료 판매자 영역 = 배송비 요소의 가장 가까운 '행을 가진 조상'(배송비 1·행 ul 1·판매자 합계 1·겹침/중첩 없음·모든 행 정상) → 배송 그룹 1개
//  (group.seller 'delivery_fee_sum:<키>'), 무료 후보 영역 → 'unknown' 1행(group.seller 'section-members:<정렬 members JSON>'), 그 밖 → 판매자 미확인 'unknown'.
//  상품 origin.seller = null(검증된 판매자 식별값 없음). 실제 상품명·가격·판매자 없음(합성 값), tests/fixtures 무변경.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST, shippingOf, productsOf } = require('./helpers/dom');
const { createStorage, openPopup, waitFor } = require('./helpers/editor-page');
const { cartHtml, standardSections, standardCart, R, FEES, row } = require('./helpers/elevenst-real-cart');

const e = html => extract(html, ELEVENST);
const byProduct = (result, product) => productsOf(result).find(item => item.origin?.product === `products:${product}`);
const shipBySeller = (result, seller) => shippingOf(result).filter(item => item.shipping?.group?.seller === seller);
const paidSeller = key => `delivery_fee_sum:${key}`;
const memberOf = spec => `products:${spec.product}|${spec.option || '-'}|basket:${spec.seq}`;
const freeSeller = specs => `section-members:${JSON.stringify(specs.map(memberOf).sort())}`;
const withRow = (name, patch) => ({ rows: { [name]: { ...R[name], ...patch } } });

// ---------------------------------------------------------------- 1. 행 판독
test('REAL11-1 정상: 상품 7 정확 판독 — 수량(숨은 tel 입력란)·행 금액·체크 상태, 판매자 합계·주문 합계 미혼입, complete:true', () => {
  const result = e(standardCart());
  const products = productsOf(result);
  assert.equal(products.length, 7, '상품 수');
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage.unread));
  assert.equal(result.coverage.rowEvidence, 'quantity-controls', '결함 A: 숨은 수량 입력란으로 행 근거 부족');
  assert.equal(result.coverage.rowControls, 7);
  assert.equal(result.coverage.rowContainers, 7);
  assert.equal(result.coverage.mergedCards, 0);
  assert.deepEqual(result.coverage.unread, []);
  for (const spec of Object.values(R)) {
    const item = byProduct(result, spec.product);
    assert.ok(item, `${spec.name} 없음`);
    assert.equal(item.name, spec.name);
    assert.equal(item.quantity, spec.qty, `${spec.name} 수량(버튼 log order_quantity 를 쓰면 안 됨)`);
    assert.equal(item.totalPrice, Number(spec.price.replace(/,/g, '')), `${spec.name} 금액`);
    assert.equal(item.selected, spec.checked !== false, `${spec.name} 체크 상태(결함 B)`);
    assert.equal(item.origin.line, `basket:${spec.seq}`);
    assert.equal(item.origin.seller, null, 'origin.seller 는 null(검증된 판매자 식별값 없음)');
    assert.equal(item.origin.sellerEvidence, 'none');
    assert.equal(item.quantityStatus, undefined);
  }
  for (const amount of [99000, 88000, 200000]) assert.ok(!result.items.some(item => item.totalPrice === amount), `합계 ${amount} 혼입`);
  assert.equal(new Set(products.map(item => item.origin.line)).size, 7);
});

// ---------------------------------------------------------------- 2. 선택
test('REAL11-2 선택: 체크 해제 행은 선택 안 됨, 체크박스 없음·2개 → 판독 실패(complete:false, 기본값 true 금지)', () => {
  const unchecked = e(standardCart(withRow('p1', { checked: false })));
  assert.equal(byProduct(unchecked, 9101).selected, false);
  assert.equal(unchecked.coverage.complete, true);
  for (const [label, patch] of [['체크박스 없음', { omit: { checkbox: true } }], ['체크박스 2개', { extraCheckbox: true }]]) {
    const result = e(standardCart(withRow('p6', patch)));
    assert.equal(result.coverage.complete, false, `${label}: 완전 판독 허용`);
    assert.ok(result.coverage.unread.length > 0, `${label}: unread 없음`);
    const item = byProduct(result, 9401);
    assert.ok(!item || item.selected !== true, `${label}: 선택 여부 불명인데 선택됨`);
  }
});

// ---------------------------------------------------------------- 3. 수량
test('REAL11-3 수량: 빈 값·0·글자·기록과 불일치·type=hidden·입력란 2개·입력란 없음 → 판독 실패, 버튼은 수량 근거가 아님', () => {
  const cases = [
    ['빈 값', { qtyValue: '' }], ['0', { qtyValue: '0', logQty: '0' }], ['글자', { qtyValue: 'abc' }], ['음수', { qtyValue: '-1', logQty: '-1' }],
    ['기록과 불일치', { qtyValue: '2', logQty: '1' }], ['type=hidden', { qtyType: 'hidden' }], ['입력란 2개', { extraQty: true }],
    ['입력란 없음(버튼만)', { omit: { qty: true } }], ['소수', { qtyValue: '1.5', logQty: '1.5' }]
  ];
  for (const [label, patch] of cases) {
    const result = e(standardCart(withRow('p2', patch)));
    assert.equal(result.coverage.complete, false, `${label}: 완전 판독 허용 ${JSON.stringify(result.coverage.unread)}`);
    const item = byProduct(result, 9201);
    assert.ok(!item || item.quantity !== 7, `${label}: 버튼 log 수량(7)을 씀`);
  }
  const noLog = e(standardCart(withRow('p2', { logQty: null })));
  assert.equal(noLog.coverage.complete, true, '수량 기록이 없으면 입력란 값만으로 판독');
  assert.equal(byProduct(noLog, 9201).quantity, 2);
  const shown = e(standardCart(withRow('p2', { visibleQty: true })));
  assert.equal(shown.coverage.complete, true, '보이는 입력란도 허용');
});

// ---------------------------------------------------------------- 4. 기존 안전 차단
test('REAL11-4 기존 차단 유지: 상품 링크가 든 숨김 행·중첩 행·행 밖 상품 링크·링크 2개 행·금액 상자 없음/2개 → complete:false', () => {
  const hidden = e(cartHtml([...standardSections(), { kind: 'paid', key: 'fe05', fee: '2,000원', rows: [{ seq: 601, product: 9601, name: '[합성] 숨김', price: '6,100', hidden: true }] }]));
  assert.equal(hidden.coverage.complete, false, '숨김 행');
  const nestedRow = `<li class="s_cart_prd"><ul>${row(R.p3)}${row(R.p5)}</ul></li>`;
  const nested = e(cartHtml([...standardSections().filter(s => s.key !== FEES.C), { kind: 'raw', html: `<div class="c_order_cart_list"><ul>${nestedRow}</ul><span id="delivery_fee_sum_${FEES.C}">3,500원</span><span class="total_price">1</span></div>` }]));
  assert.equal(nested.coverage.complete, false, '중첩 행');
  const outside = e(cartHtml([...standardSections(), { kind: 'raw', html: '<div class="ad"><div class="prd_name"><a href="https://www.11st.co.kr/products/9701" name="[합성] 행 밖" data-log-body=\'{"basket_sequence":"701"}\'>[합성] 행 밖</a></div></div>' }]));
  assert.equal(outside.coverage.complete, false, '행 밖 링크');
  for (const [label, patch] of [['링크 2개', { extraLink: true }], ['금액 상자 없음', { omit: { price: true } }], ['금액 상자 2개', { extraPriceBox: true }], ['링크 없음', { omit: { link: true } }]]) {
    assert.equal(e(standardCart(withRow('p6', patch))).coverage.complete, false, label);
  }
  const dupLine = e(standardCart(withRow('p2', { seq: 101 })));
  assert.equal(dupLine.coverage.complete, false, '서로 다른 행의 줄 번호 중복');
});

// ---------------------------------------------------------------- 5. 유료 판매자 영역
test('REAL11-5 유료 영역 4개 → 유료 배송비 4행(영역별 금액), 3상품 영역은 배송비 1행·구성 3(중복 없음), 판매자 키는 배송비 요소 키', () => {
  const result = e(standardCart());
  const expected = [[FEES.A, 3000, [R.p1]], [FEES.B, 2500, [R.p2]], [FEES.C, 3500, [R.p3, R.p4, R.p5]], [FEES.D, 4000, [R.p6]]];
  for (const [key, amount, specs] of expected) {
    const rows = shipBySeller(result, paidSeller(key));
    assert.equal(rows.length, 1, `${key}: 배송비 행 수`);
    const [ship] = rows;
    assert.equal(ship.shipping.status, 'paid');
    assert.equal(ship.totalPrice, amount);
    assert.equal(ship.sellerKey, key);
    assert.equal(ship.shipping.group.sellerEvidence, 'delivery_fee_sum');
    assert.deepEqual(ship.shipping.group.members, specs.map(memberOf).sort());
    assert.equal(ship.selected, true);
    for (const spec of specs) assert.equal(byProduct(result, spec.product).sellerKey, key, `${spec.name} 판매자 키`);
  }
  assert.equal(shippingOf(result).length, 5, '배송비 행 = 유료 4 + 무료 후보 1');
  assert.equal(result.shippingGroups.length, 5);
  for (const ship of shippingOf(result)) {
    for (const spec of Object.values(R)) assert.ok(!ship.shipping.evidence.includes(spec.name), '근거 문구에 상품명');
  }
  // 영역 안 모든 상품 체크 해제 → 그 배송비 행 선택 안 됨
  const off = e(standardCart(withRow('p1', { checked: false })));
  assert.equal(shipBySeller(off, paidSeller(FEES.A))[0].selected, false);
});

// ---------------------------------------------------------------- 6. 무료 후보 영역
test('REAL11-6 무료 후보 → unknown 1행(무료·0원 자동 판정 없음), 구성 표지 seller, 다른 영역과 결속 없음', () => {
  const result = e(standardCart());
  const rows = shipBySeller(result, freeSeller([R.p7]));
  assert.equal(rows.length, 1);
  const [ship] = rows;
  assert.equal(ship.shipping.status, 'unknown', '무료 후보를 무료로 자동 판정');
  assert.notEqual(ship.shipping.status, 'free');
  assert.equal(ship.totalPrice, 0);
  assert.equal(ship.shipping.group.sellerEvidence, 'section-members');
  assert.deepEqual(ship.shipping.group.members, [memberOf(R.p7)]);
  assert.ok(!ship.shipping.evidence.includes(R.p7.name));
  const item = byProduct(result, 9501);
  assert.equal(item.sellerKey, ship.sellerKey, '무료 후보 상품·배송비 행 같은 묶음');
  assert.ok(!Object.values(FEES).includes(item.sellerKey), '다른 영역 키와 결속');
  assert.equal(result.shippingGroups.find(g => g.sellerKey === ship.sellerKey).status, 'unknown');
  // 같은 구성(줄 번호 없음)의 무료 후보 영역 2개 → 둘 다 미확인(구성 표지 결속 금지)
  const noSeq = { ...R.p7, omit: { seq: true } };
  const twin = e(cartHtml([...standardSections().filter(s => s.kind !== 'free'), { kind: 'free', rows: [noSeq] }, { kind: 'free', rows: [{ ...noSeq, name: '[합성] 상품사2' }] }]));
  assert.ok(!shippingOf(twin).some(s => String(s.shipping.group.seller || '').startsWith('section-members:')), '줄 번호 없는 같은 구성 영역에 구성 표지');
  // 줄 번호가 없는 무료 후보 1개도 구성 표지를 만들지 않는다(재가져오기에서 다른 영역과 결속 가능성 차단)
  const one = e(cartHtml([...standardSections().filter(s => s.kind !== 'free'), { kind: 'free', rows: [noSeq] }]));
  assert.ok(!shippingOf(one).some(s => String(s.shipping.group.seller || '').startsWith('section-members:')));
  assert.ok(shippingOf(one).some(s => s.shipping.group.seller === null && s.shipping.status === 'unknown'));
});

// ---------------------------------------------------------------- 7. 영역 위반
test('REAL11-7 영역 위반(배송비 2·ul 2·판매자 합계 0/2·배송비 행 안·숨은 배송비·중첩/겹침) → 그 영역 상품은 판매자 미확인·unknown, 다른 영역과 교차 결속 없음', () => {
  const extraRow = { seq: 311, product: 9311, name: '[합성] 상품차', price: '1,000', qty: 1 };
  const cases = [
    ['배송비 2', { C: { extraFee: '1,000원' } }],
    ['ul 2', { C: { extraUl: [extraRow] } }],
    ['판매자 합계 2', { C: { totals: 2 } }],
    ['판매자 합계 0', { C: { totals: 0 } }],
    ['배송비 요소가 ul 안', { C: { feeInsideUl: true } }],
    ['숨은 배송비 요소', { C: { hiddenFee: true } }]
  ];
  for (const [label, over] of cases) {
    const result = e(standardCart(over));
    const cMembers = [R.p3, R.p4, R.p5];
    assert.equal(shipBySeller(result, paidSeller(FEES.C)).length, 0, `${label}: 위반 영역에 유료 배송 그룹`);
    for (const spec of cMembers) {
      const item = byProduct(result, spec.product);
      assert.ok(item, `${label}: ${spec.name} 없음`);
      assert.equal(item.sellerKey, '11st-unverified', `${label}: ${spec.name} 판매자 미확인 아님`);
    }
    const unverified = shippingOf(result).filter(s => s.shipping.group.seller === null);
    assert.equal(unverified.length, 1, `${label}: 미확인 배송비 행 수`);
    assert.equal(unverified[0].shipping.status, 'unknown');
    assert.equal(unverified[0].totalPrice, 0);
    for (const key of [FEES.A, FEES.B, FEES.D]) {
      const ship = shipBySeller(result, paidSeller(key));
      assert.equal(ship.length, 1, `${label}: 정상 영역 ${key} 영향`);
      assert.ok(!cMembers.some(spec => ship[0].shipping.group.members.includes(memberOf(spec))), `${label}: 교차 결속`);
    }
    assert.ok(!shippingOf(result).some(s => s.totalPrice === 1000), `${label}: 두 번째 배송비 금액 사용`);
  }
  // 중첩·겹침: 바깥 영역(B)이 다른 영역(A)을 감싸면 바깥 영역은 배송비 요소 2개를 가지므로 거부 — B 상품은 미확인, B 금액을 A·B 어디에도 붙이지 않음.
  //  안쪽 A 는 자기 배송비·ul·판매자 합계를 정확히 1개씩 가진 영역이라 그대로 인정(바깥 영역 거부가 A 를 넓히지 않음).
  const inner = standardSections().find(s => s.key === FEES.A);
  const nestedHtml = cartHtml([{ kind: 'raw', html: `<div class="outer_seller"><ul>${row(R.p2)}</ul><span id="delivery_fee_sum_${FEES.B}">2,500원</span><span class="total_price">1</span>${require('./helpers/elevenst-real-cart').paid(inner)}</div>` },
    ...standardSections().filter(s => s.key !== FEES.A && s.key !== FEES.B)]);
  const nested = e(nestedHtml);
  assert.equal(shipBySeller(nested, paidSeller(FEES.B)).length, 0, '중첩 바깥 영역 결속');
  assert.equal(byProduct(nested, 9201).sellerKey, '11st-unverified');
  assert.deepEqual(shipBySeller(nested, paidSeller(FEES.A)).map(s => [s.totalPrice, s.shipping.group.members]), [[3000, [memberOf(R.p1)]]], '안쪽 영역에 바깥 상품·금액 혼입');
  assert.ok(!shippingOf(nested).some(s => s.totalPrice === 2500), '바깥 영역 금액 사용');
  assert.equal(shipBySeller(nested, paidSeller(FEES.C)).length, 1, '무관 영역 영향');
  // 같은 배송비 키를 가진 영역 2개 → 둘 다 거부(같은 표지로 두 영역 결속 금지)
  const dupKey = e(standardCart({ B: { key: FEES.A } }));
  assert.equal(shipBySeller(dupKey, paidSeller(FEES.A)).length, 0, '같은 키 두 영역');
  // 배송비 요소 키가 미확인 묶음 키와 같은 글자면 그 영역은 인정하지 않는다(묶음 섞임 방지)
  const clash = e(standardCart({ A: { key: '11st-unverified' }, C: { totals: 2 } }));
  assert.ok(!shippingOf(clash).some(s => s.shipping.status === 'paid' && s.shipping.group.members.includes(memberOf(R.p3))), '미확인 묶음에 유료 금액');
  assert.equal(shippingOf(clash).filter(s => s.sellerKey === '11st-unverified').length, 1);
  assert.equal(shippingOf(clash).find(s => s.sellerKey === '11st-unverified').shipping.status, 'unknown');
  // 영역 안 행 하나가 판독 실패 → 그 영역은 거부(완전 판독도 아님)
  const bad = e(standardCart(withRow('p4', { qtyValue: '' })));
  assert.equal(bad.coverage.complete, false);
  assert.equal(shipBySeller(bad, paidSeller(FEES.C)).length, 0, '판독 실패 행이 있는 영역에 유료 그룹');
});

// ---------------------------------------------------------------- 8. 조정자 통합
const MALL = '11번가';
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const T0 = Date.now() - 3 * 3600000;
let kSeq = 1;
const SEEN_FIELDS = ['product', 'variant', 'seller', 'line', 'occ'];
const seenOf = items => items.filter(item => item.name !== '배송비' && item.origin)
  .map(item => ({ origin: Object.fromEntries(SEEN_FIELDS.map(f => [f, item.origin[f] ?? null])), selected: item.selected !== false }));
function importOp(ex, { tag, baseSeq, oh }) {
  const k = kSeq++;
  return {
    type: 'import', source: 'popup', mall: MALL, baseSeq, requestId: `r1-${(T0 + k * 2000).toString(36)}-${tag}`, createdAt: new Date(T0 + k * 2000 + 300).toISOString(),
    items: clone(ex.items.filter(item => item.selected)), coverage: clone(ex.coverage), extractedAt: new Date(T0 + k * 2000).toISOString(),
    seen: seenOf(ex.items), complete: ex.coverage?.complete === true, oh
  };
}
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0, 8000);
async function client(storage) { const popup = await openPopup(storage, { ok: true, mall: MALL, items: [] }, { url: ELEVENST.url }); return popup.window.DraftStore; }
async function submit(storage, DS, op) { const result = await DS.submit(op); await settle(storage); return clone(result); }
const itemOf = (storage, id) => clone((storage.data.draft?.items || []).find(item => item.id === id));
const openS1 = storage => Object.entries(storage.data.draft?.openIdentityReviews || {}).map(([id, pointer]) => ({ id, pointer, detail: storage.data[`draftIdentityReview:${id}:${pointer?.gen}`] }));
const s1Groups = storage => openS1(storage).flatMap(entry => (entry.detail.groups || [entry.detail]).map(group => ({ reviewId: entry.id, ...group })));
const openConflictIds = storage => Object.keys(storage.data.draft?.openConflicts || {});
const conflictRecords = storage => storage.keys('draftConflict:').map(key => storage.data[key]);
const shipsOf = storage => (storage.data.draft.items || []).filter(item => item.source === MALL && item.shipping);
const productsIn = storage => (storage.data.draft.items || []).filter(item => item.source === MALL && !item.shipping && item.name !== '배송비');
const shipOfSeller = (storage, seller) => shipsOf(storage).filter(item => item.shipping?.group?.seller === seller);
const seedOf = items => ({ draft: { items, updatedAt: '2026-12-05T00:01:25.881Z' } });
async function excelRows(storage) {
  const { openEditor } = require('./helpers/editor-page');
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await new Promise(r => setTimeout(r, 300));
  const files = editor.calls.files.slice();
  editor.close();
  return files;
}
async function importCart(storage, DS, html, tag, oh = `oh-${tag}`) {
  const ex = e(html);
  assert.equal(ex.coverage.complete, true, `전제: ${tag} 완전 판독 ${JSON.stringify(ex.coverage.unread)}`);
  const op = importOp(ex, { tag, baseSeq: storage.data.draft?.seq || 0, oh });
  const result = await submit(storage, DS, op);
  assert.equal(result.status, 'applied', `전제: ${tag} ${JSON.stringify(result).slice(0, 200)}`);
  return op;
}
async function edit(storage, DS, id, fields) {
  const { provenance, ...item } = itemOf(storage, id);
  const result = await submit(storage, DS, { type: 'patch', source: 'editor', changes: [{ id, baseRev: storage.data.draft.revs[id], item: { ...item, ...fields } }] });
  assert.equal(result.status, 'applied', `전제: 편집 저장 ${JSON.stringify(result)}`);
}
const resolveS2 = (storage, DS, record, choices) => submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices, seenGen: record.gen });
async function fresh() {
  const storage = createStorage(seedOf([]));
  const DS = await client(storage);
  await importCart(storage, DS, standardCart(), 'first');
  assert.equal(shipsOf(storage).length, 5, '전제: 배송비 5행');
  assert.equal(productsIn(storage).length, 6, '전제: 선택 상품 6(체크 해제 1)');
  return { storage, DS };
}
const productIds = storage => productsIn(storage).map(item => item.id).sort();

test('REAL11-8a 유료 배송비를 사용자가 고친 뒤 같은 장바구니 — S1 없음·자동 덮어쓰기 없음(첫 회는 기존 M-SHIP-REPEAT 결정 A의 기준 없는 S2), [현재 목록 값] 뒤 재가져오기 S1·S2 없음·값 유지', async () => {
  const { storage, DS } = await fresh();
  const [ship] = shipOfSeller(storage, paidSeller(FEES.A));
  await edit(storage, DS, ship.id, { totalPrice: 3300, shipping: { ...ship.shipping, status: 'paid', confirmedByUser: true } });
  const ids = productIds(storage);
  await importCart(storage, DS, standardCart(), 'again1');
  assert.deepEqual(s1Groups(storage), [], 'S1 발생');
  assert.equal(itemOf(storage, ship.id).totalPrice, 3300, '사용자 값 덮어씀');
  const records = conflictRecords(storage);
  assert.equal(records.length, 1, '기존 설계(기준 없는 첫 S2) 아님');
  assert.deepEqual(records[0].items[0].fields.totalPrice, { base: null, current: 3300, incoming: 3000 });
  assert.equal((await resolveS2(storage, DS, records[0], { [ship.id]: { totalPrice: 'current' } })).status, 'applied');
  for (const tag of ['again2', 'again3']) {
    await importCart(storage, DS, standardCart(), tag);
    assert.deepEqual(s1Groups(storage), [], `${tag}: S1`);
    assert.deepEqual(openConflictIds(storage), [], `${tag}: S2`);
    assert.equal(itemOf(storage, ship.id).totalPrice, 3300, `${tag}: 값`);
  }
  assert.deepEqual(productIds(storage), ids, '상품 id 변경(재대응 실패)');
  assert.equal(shipsOf(storage).length, 5, '배송비 행 중복');
  // 사용자 확인 값이 장바구니와 같으면 첫 회부터 S1·S2 없음
  const ctx = await fresh();
  const [shipB] = shipOfSeller(ctx.storage, paidSeller(FEES.B));
  await edit(ctx.storage, ctx.DS, shipB.id, { shipping: { ...shipB.shipping, status: 'paid', confirmedByUser: true } });
  await importCart(ctx.storage, ctx.DS, standardCart(), 'same');
  assert.deepEqual([s1Groups(ctx.storage), openConflictIds(ctx.storage)], [[], []]);
  assert.equal(itemOf(ctx.storage, shipB.id).shipping.confirmedByUser, true);
});

test('REAL11-8b 무료 후보 행을 사용자가 무료로 확인한 뒤 같은 장바구니 — S1·S2 없음, 무료 확인 유지, Excel 미포함', async () => {
  const { storage, DS } = await fresh();
  const [ship] = shipOfSeller(storage, freeSeller([R.p7]));
  assert.equal(ship.shipping.status, 'unknown', '전제');
  await edit(storage, DS, ship.id, { totalPrice: 0, shipping: { ...ship.shipping, status: 'free', confirmedByUser: true } });
  for (const tag of ['again1', 'again2']) {
    await importCart(storage, DS, standardCart(), tag);
    assert.deepEqual(s1Groups(storage), [], `${tag}: S1`);
    assert.deepEqual(openConflictIds(storage), [], `${tag}: S2`);
    const after = itemOf(storage, ship.id);
    assert.deepEqual([after.totalPrice, after.shipping.status, after.shipping.confirmedByUser], [0, 'free', true], `${tag}: 무료 확인 유지`);
  }
  assert.equal(shipsOf(storage).length, 5);
});

test('REAL11-8c DOM 순서 변경(영역 순서·영역 안 행 순서) — 같은 배송 그룹·같은 상품 대응, S1·S2 없음', async () => {
  const { storage, DS } = await fresh();
  const [shipA] = shipOfSeller(storage, paidSeller(FEES.A));
  const [shipC] = shipOfSeller(storage, paidSeller(FEES.C));
  const [shipF] = shipOfSeller(storage, freeSeller([R.p7]));
  await edit(storage, DS, shipA.id, { shipping: { ...shipA.shipping, status: 'paid', confirmedByUser: true } });
  await edit(storage, DS, shipC.id, { shipping: { ...shipC.shipping, status: 'paid', confirmedByUser: true } });
  await edit(storage, DS, shipF.id, { totalPrice: 0, shipping: { ...shipF.shipping, status: 'free', confirmedByUser: true } });
  const ids = productIds(storage);
  const sections = standardSections();
  sections.find(s => s.key === FEES.C).rows.reverse();
  await importCart(storage, DS, cartHtml(sections.reverse()), 'reordered');
  assert.deepEqual(s1Groups(storage), [], 'S1');
  assert.deepEqual(openConflictIds(storage), [], 'S2');
  assert.deepEqual(productIds(storage), ids, '상품 대응');
  for (const id of [shipA.id, shipC.id, shipF.id]) assert.equal(itemOf(storage, id).shipping.confirmedByUser, true, `${id} 승계`);
  assert.equal(shipsOf(storage).length, 5);
});

test('REAL11-8d 배송비 요소 키 변경 — 자동 승계 없음(이전 확정 행 무변경), S1, Excel 차단; 새 키 행은 활성 추가 없이 같은 S1 에 보류(H-SHIP-REKEY-DUP-1 수정)', async () => {
  const { storage, DS } = await fresh();
  const [shipA] = shipOfSeller(storage, paidSeller(FEES.A));
  await edit(storage, DS, shipA.id, { totalPrice: 3300, shipping: { ...shipA.shipping, status: 'paid', confirmedByUser: true } });
  const before = itemOf(storage, shipA.id);
  await importCart(storage, DS, standardCart({ A: { key: 'fa99' } }), 'rekey');
  assert.deepEqual(itemOf(storage, shipA.id), before, '키가 바뀐 그룹으로 자동 승계');
  const groups = s1Groups(storage);
  assert.ok(groups.some(g => g.candidates.some(c => c.itemId === shipA.id)), `S1 없음 ${JSON.stringify(groups.map(g => g.reason))}`);
  assert.deepEqual(openConflictIds(storage), [], 'S2(자동 비교) 발생');
  assert.equal((await excelRows(storage)).length, 0, 'S1 미해결인데 Excel');
  // H-SHIP-REKEY-DUP-1 수정(사용자 승인 (b) 2026-12-05) 뒤: 새 키 배송비 행은 목록에 바로 들어가지 않고 이전 확정 행과 같은 shipping-group S1 에 보류된다
  //  (수정 전 관찰 '새 키 행 1개 활성 추가'는 p 유지 시 이중 청구 경로였음 — 상세 시험은 elevenst-ship-rekey.test.js).
  assert.equal(shipOfSeller(storage, paidSeller('fa99')).length, 0, '새 키 행이 활성 추가됨');
  assert.ok(groups.some(g => g.reason === 'shipping-group' && g.candidates.some(c => c.itemId === shipA.id) && g.incoming.some(i => i.shipping?.group?.seller === paidSeller('fa99') && i.shipping.confirmedByUser !== true)), '새 키 행 보류(사용자 확정 없이)');
});

test('REAL11-8e 상품 옵션(variant) 변경 — 조용한 변경 없음: 이전 품목 보존 + S1, 확정 배송비 그룹 구성 변화는 shipping-group S1, Excel 차단', async () => {
  const { storage, DS } = await fresh();
  const [shipA] = shipOfSeller(storage, paidSeller(FEES.A));
  await edit(storage, DS, shipA.id, { shipping: { ...shipA.shipping, status: 'paid', confirmedByUser: true } });
  const old = productsIn(storage).find(item => item.origin.product === 'products:9101');
  await importCart(storage, DS, standardCart(withRow('p1', { option: '옵션 : 합성색' })), 'variant');
  assert.deepEqual(itemOf(storage, old.id), old, '이전 품목이 조용히 바뀜');
  const groups = s1Groups(storage);
  assert.ok(groups.some(g => g.candidates.some(c => c.itemId === old.id)), `이전 품목 S1 없음 ${JSON.stringify(groups.map(g => g.reason))}`);
  assert.ok(groups.some(g => g.reason === 'shipping-group' && g.candidates.some(c => c.itemId === shipA.id)) || groups.some(g => g.candidates.some(c => c.itemId === shipA.id)), '확정 배송비 S1 없음');
  assert.equal(itemOf(storage, shipA.id).shipping.group.members[0], memberOf(R.p1), '배송비 그룹이 조용히 바뀜');
  assert.equal((await excelRows(storage)).length, 0, 'S1 미해결인데 Excel');
});

test('REAL11-8f 같은 구성 표지의 잘못된 결속 없음 — 무료 확인 행의 상품이 유료 영역으로 옮겨지고 무료 후보 영역 구성이 바뀌면 승계 없이 S1', async () => {
  const { storage, DS } = await fresh();
  const [shipF] = shipOfSeller(storage, freeSeller([R.p7]));
  await edit(storage, DS, shipF.id, { totalPrice: 0, shipping: { ...shipF.shipping, status: 'free', confirmedByUser: true } });
  const before = itemOf(storage, shipF.id);
  const p8 = { seq: 601, product: 9601, name: '[합성] 상품아', price: '6,100', qty: 1 };
  const sections = standardSections();
  sections.find(s => s.key === FEES.D).rows.push(R.p7);
  sections.find(s => s.kind === 'free').rows = [p8];
  await importCart(storage, DS, cartHtml(sections), 'moved');
  assert.deepEqual(itemOf(storage, shipF.id), before, '다른 영역으로 무료 확인 승계');
  assert.ok(s1Groups(storage).some(g => g.candidates.some(c => c.itemId === shipF.id)), 'S1 없음');
  assert.equal((await excelRows(storage)).length, 0);
  // 다른 회차, 같은 장바구니 줄(줄 번호)·같은 상품이 DOM 의 다른 무료 영역 위치에 있으면 같은 구성 → 승계(같은 장바구니 줄의 같은 배송 묶음)
  const ctx = await fresh();
  const [f2] = shipOfSeller(ctx.storage, freeSeller([R.p7]));
  await edit(ctx.storage, ctx.DS, f2.id, { totalPrice: 0, shipping: { ...f2.shipping, status: 'free', confirmedByUser: true } });
  const moved = standardSections();
  const freeSection = moved.pop();
  moved.unshift(freeSection);
  await importCart(ctx.storage, ctx.DS, cartHtml(moved), 'free-first');
  assert.deepEqual([s1Groups(ctx.storage), openConflictIds(ctx.storage)], [[], []]);
  assert.equal(itemOf(ctx.storage, f2.id).shipping.status, 'free');
});

test('REAL11-8g origin.seller null 상품 대응 — 같은 장바구니 재가져오기에서 체크 해제 품목은 Excel 제외(seen 일치), 다시 체크하면 복원, 같은 상품 다른 줄은 섞이지 않음', async () => {
  const { storage, DS } = await fresh();
  const target = productsIn(storage).find(item => item.origin.product === 'products:9201');
  await importCart(storage, DS, standardCart(withRow('p2', { checked: false })), 'uncheck');
  assert.equal(itemOf(storage, target.id).excluded?.reason, 'unchecked', 'seen(seller null) 대응 실패');
  assert.deepEqual(s1Groups(storage), []);
  await importCart(storage, DS, standardCart(), 'recheck');
  assert.equal(itemOf(storage, target.id).excluded, undefined, '복원 실패');
  assert.deepEqual(s1Groups(storage), []);
  // 같은 상품 번호·다른 줄 번호 두 행 → 서로 다른 품목
  const twin = { ...R.p6, seq: 402 };
  const sections = standardSections();
  sections.find(s => s.key === FEES.D).rows.push(twin);
  await importCart(storage, DS, cartHtml(sections), 'twin');
  assert.equal(productsIn(storage).filter(item => item.origin.product === 'products:9401').length, 2);
  assert.deepEqual(s1Groups(storage).filter(g => g.reason !== 'shipping-group'), []);
});

// ---------------------------------------------------------------- 9. v1.1.2 → v1.2.0 업데이트
const T = 1796428879907;
const prod = (n, product, name, price) => ({ id: `11st-${T}-${n}`, name, option: 'EA', quantity: 1, selected: true, source: MALL, totalPrice: price, unitPrice: price, url: `https://www.11st.co.kr/products/${product}` });
const ship = (n, price) => ({ id: `11st-shipping-${T}-${n}`, name: '배송비', option: '', quantity: 1, selected: true, source: MALL, totalPrice: price, unitPrice: price, url: 'https://cart.11st.co.kr/cart/synthetic-cart' });
async function tokenOf(storage, reviewId) {
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  const key = `draftIdentityReview:${reviewId}:${gen}`;
  const u = storage.ensureWorker().context.HelperUtils;
  return { gen, recordDigest: u.srv1.digest(u.a2.realmCopy(storage.data[key]).value).digest };
}
async function resolve(storage, DS, reviewId, pairs, leftovers) {
  const token = await tokenOf(storage, reviewId);
  return submit(storage, DS, { type: 'identity-resolve', source: 'editor', reviewId, gen: token.gen, recordDigest: token.recordDigest, pairs, leftovers });
}

test('REAL11-9 v1.1.2 → v1.2.0 업데이트(실제 구조): 상품 legacy S1, 이전 배송비 행 + 새 배송비 5행 → 모호 → 결정 A 만 허용', async () => {
  const legacyShips = [ship(0, 3000), ship(1, 2500), ship(2, 3500), ship(3, 4000)];
  const legacyGone = prod(9, 9999, '[합성] 장바구니에 없는 이전 품목', 7000);
  const seed = seedOf([prod(0, 9101, '[합성] 상품가', 1100), legacyGone, ...legacyShips]);
  const storage = createStorage(seed);
  const DS = await client(storage);
  await importCart(storage, DS, standardCart(), 'upgrade');
  const [s1] = openS1(storage);
  assert.ok(s1, 'S1 없음');
  const groups = s1.detail.groups;
  assert.ok(groups.some(g => g.reason === 'legacy-unmatched' && g.candidates.some(c => c.itemId === legacyGone.id)), `상품 legacy S1 없음 ${JSON.stringify(groups.map(g => g.reason))}`);
  const shipGroup = groups.find(g => g.reason === 'shipping-group');
  assert.ok(shipGroup, '배송비 S1 없음');
  assert.deepEqual(shipGroup.candidates.map(c => c.itemId).sort(), legacyShips.map(s => s.id).sort());
  assert.equal(shipGroup.incoming.filter(i => i.name === '배송비').length, 5, '새 배송비 5행 보류');
  assert.equal(shipsOf(storage).length, 0, '새 배송비 행이 바로 추가됨');
  for (const l of legacyShips) assert.deepEqual(itemOf(storage, l.id), l, '이전 배송비 행 변경');
  assert.equal((await excelRows(storage)).length, 0, 'S1 미해결인데 Excel');
  const flat = groups.flatMap(g => g.incoming);
  const shipIdx = flat.map((item, index) => [item, index]).filter(([item]) => item.name === '배송비').map(([, index]) => index);
  const allNew = Object.fromEntries(flat.map((item, index) => [index, 'new']));
  const candidateIds = groups.flatMap(g => g.candidates.map(c => c.itemId));
  const leftovers = choice => Object.fromEntries(candidateIds.map(id => [id, legacyShips.some(l => l.id === id) ? choice : 'keep']));
  const before = clone(storage.data.draft.items);
  // 모호(이전 4 · 새 5): 짝 지정·유지는 거부
  for (const [label, pairs, left] of [
    ['짝', { ...allNew, [shipIdx[0]]: legacyShips[0].id }, Object.fromEntries(Object.entries(leftovers('delete')).filter(([id]) => id !== legacyShips[0].id))],
    ['유지', allNew, leftovers('keep')]
  ]) {
    const r = await resolve(storage, DS, s1.id, pairs, left);
    assert.equal(r.status, 'invalid', `${label} 허용: ${JSON.stringify(r).slice(0, 200)}`);
    assert.deepEqual(storage.data.draft.items, before, `${label}: 거부인데 목록 변경`);
  }
  const r = await resolve(storage, DS, s1.id, allNew, leftovers('delete'));
  assert.equal(r.status, 'applied', `A: ${JSON.stringify(r).slice(0, 300)}`);
  for (const l of legacyShips) assert.equal(itemOf(storage, l.id), undefined, 'A 뒤 이전 배송비 행이 남음');
  assert.equal(shipsOf(storage).length, 5, 'A 뒤 새 배송비 행 수');
  assert.deepEqual(shipsOf(storage).filter(s => s.shipping.status === 'paid').map(s => s.totalPrice).sort((a, b) => a - b), [2500, 3000, 3500, 4000]);
  assert.equal(shipsOf(storage).filter(s => s.shipping.status === 'unknown').length, 1, '무료 후보 unknown 1');
  // A 뒤 같은 장바구니 다시 가져오기 — 재질문·중복 없음
  await importCart(storage, DS, standardCart(), 'after-a');
  assert.ok(!s1Groups(storage).some(g => g.reason === 'shipping-group'), '배송비 S1 재발');
  assert.equal(shipsOf(storage).length, 5);
});

// ---------------------------------------------------------------- 10. 결정 3(사용자 승인 2026-12-05) — 유료 배송비 사용자 수정 뒤 재가져오기
//  첫 재가져오기에서 기준 없는(base:null) S2 정확히 1건 → [현재 목록 값] 선택 → 같은 장바구니 2회 이상 재가져오기에서 S1·S2 없음, 사용자 값 유지,
//  Excel: 유료 영역 배송비는 사용자 값 반영, 무료 후보 unknown 행은 제외.
test('REAL11-10 결정 3: 유료 배송비 사용자 수정 → 첫 재가져오기 S2 1회(base null) → [현재 목록 값] → 같은 장바구니 3회 S1·S2 없음·값 유지·Excel 금액 정확', async () => {
  const { storage, DS } = await fresh();
  const [shipA] = shipOfSeller(storage, paidSeller(FEES.A));
  const [shipF] = shipOfSeller(storage, freeSeller([R.p7]));
  assert.equal(shipF.shipping.status, 'unknown', '전제: 무료 후보 unknown');
  await edit(storage, DS, shipA.id, { totalPrice: 3300, shipping: { ...shipA.shipping, status: 'paid', confirmedByUser: true } });
  assert.deepEqual(openConflictIds(storage), [], '전제: 편집 직후 S2 없음');
  await importCart(storage, DS, standardCart(), 'first-again');
  const records = conflictRecords(storage);
  assert.equal(records.length, 1, '첫 재가져오기 S2 기록 수');
  assert.equal(openConflictIds(storage).length, 1, '열린 S2 수');
  assert.equal(records[0].items.length, 1, 'S2 항목 수');
  assert.equal(records[0].items[0].itemId, shipA.id, 'S2 대상');
  assert.deepEqual(records[0].items[0].fields.totalPrice, { base: null, current: 3300, incoming: 3000 }, 'base:null S2');
  assert.deepEqual(s1Groups(storage), [], '첫 재가져오기 S1');
  assert.equal(itemOf(storage, shipA.id).totalPrice, 3300, '고르기 전에 덮어씀');
  assert.equal((await excelRows(storage)).length, 0, 'S2 미해결인데 Excel');
  assert.equal((await resolveS2(storage, DS, records[0], { [shipA.id]: { totalPrice: 'current' } })).status, 'applied');
  assert.deepEqual(openConflictIds(storage), [], '해결 뒤 S2 남음');
  for (const tag of ['repeat1', 'repeat2', 'repeat3']) {
    await importCart(storage, DS, standardCart(), tag);
    assert.deepEqual(openConflictIds(storage), [], `${tag}: S2 재발`);
    assert.deepEqual(s1Groups(storage), [], `${tag}: S1`);
    const after = itemOf(storage, shipA.id);
    assert.deepEqual([after.totalPrice, after.shipping.status, after.shipping.confirmedByUser], [3300, 'paid', true], `${tag}: 사용자 값`);
    assert.equal(after.extracted?.totalPrice, 3000, `${tag}: 관측 기준선`);
  }
  assert.equal(shipsOf(storage).length, 5, '배송비 행 중복');
  // 무료 후보 unknown 행이 있으므로 편집기는 미확인 배송비 확인 창을 띄운다 — 경고(1건) 확인 뒤 [그대로 내보내기]
  const { openEditor } = require('./helpers/editor-page');
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await waitFor(() => editor.$('exportDialog').open, 3000);
  assert.equal(editor.$('exportDialog').open, true, '미확인 배송비 확인 창 없음');
  assert.match(editor.$('exportBody').textContent, /미확인 배송비 1건/, '미확인 배송비 경고 건수');
  editor.click(editor.$('exportAnyway'));
  await waitFor(() => editor.calls.files.length > 0, 3000);
  const files = editor.calls.files.slice();
  editor.close();
  assert.equal(files.length, 1, 'Excel 생성 안 됨');
  const shipRows = files[0].rows.filter(row => row[0] === '배송비').map(row => row[4]).sort((a, b) => a - b);
  assert.deepEqual(shipRows, [2500, 3300, 3500, 4000], 'Excel 배송비: 유료 영역 4(사용자 값 3,300 반영), 무료 후보 unknown 제외');
  const productRows = files[0].rows.filter(row => row[0] !== '배송비' && row[0] !== '내용');
  assert.equal(productRows.length, 6, 'Excel 상품 행(체크 해제 1 제외)');
});
