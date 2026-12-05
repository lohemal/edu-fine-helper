// P2-2c-R2 — Codex P2-2c-R 검증(docs/verification/2026-11-17-p2-2c-r-codex.md) High 결함 재현·대조 테스트.
//  P2CR-C1 : 11번가 장바구니 행 컨테이너(상품 링크·수량 입력란 없는 행 포함)를 추출 성공 행과 독립적으로 세지 않아 complete 오판.
//  P2CR-C4A: mergeItems 가 식별 메타데이터 "없음"(오래된 창)을 삭제 의사로 해석해 origin·extracted·shipping.group 을 지움.
//  P2CR-C4B: 충돌 해결에서 incoming(오래된 무메타 값)을 고르면 applyResolve 가 품목 전체를 대입해 메타데이터가 지워짐.
// 모든 DOM 은 합성 DOM 이다. 운영 G마켓·11번가 DOM 은 미검증(G0).
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, extractFixture, loadUtils, ELEVENST } = require('./helpers/dom');
const { createStorage, openPopup, seedDraft, waitFor } = require('./helpers/editor-page');

const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const productsOf = result => result.items.filter(item => item.name !== '배송비');
const e = html => extract(html, ELEVENST);
const g = html => extract(html);

function eRow({ seq, product, name, price = '3,000', seller = 's1', tag = 'li', cls = 'prd_item' }) {
  return `<${tag} class="${cls}"><input type="checkbox" checked>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='{"basket_sequence":"${seq}","content_name":"${name}"}'>${name}</a></div>
    <input class="input_count_modify" name="qty_${seq}" value="1" data-log-body='{"basket_sequence":"${seq}","order_quantity":"1"}'>
    <div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div></${tag}>`;
}
const eSeller = (rows, seller = 's1') => `<div class="seller_box"><ul>${rows.join('')}</ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">2,500원</span></div></div>`;

// ---- P2CR-C1: 행 컨테이너 독립 계수 -------------------------------------------------------------------------
test('P2CR-C1 11번가: 정상 .prd_item + 상품 링크·수량 입력란 없는 .prd_item("불러오는 중") → 완전 판독 아님', () => {
  const result = e(page(eSeller([
    eRow({ seq: 1, product: 1, name: '[테스트] A' }),
    '<li class="prd_item"><input type="checkbox" checked><div class="prd_name">[테스트] B 상품 정보를 불러오는 중</div></li>'
  ])));
  assert.deepEqual(productsOf(result).map(item => item.name), ['[테스트] A'], '전제: A 만 추출');
  assert.equal(result.coverage.complete, false, `미인식 행이 있는데 complete=true: ${JSON.stringify(result.coverage)}`);
  assert.ok(result.coverage.unread.some(entry => entry.reason === '추출기가 인식하지 못한 장바구니 행'), 'unread 사유 없음');
  assert.equal(result.coverage.cards, 2, '행 컨테이너를 독립 계수하지 않음');
});

test('P2CR-C1 11번가: 알려진 행 컨테이너(.prd_item)를 찾지 못하는 구조는 행 수 근거 부족 — 완전 판독 아님', () => {
  const result = e(page(`<div class="seller_box"><div class="cart_row_v2">${eRow({ seq: 2, product: 2, name: '[테스트] A', tag: 'div', cls: 'row_unknown' })}</div></div>`));
  // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): 행 밖 링크는 품목으로 만들지 않음(행 = 링크의 가장 가까운 행 컨테이너)
  assert.equal(productsOf(result).length, 0, '행 밖 링크를 품목으로 만듦');
  assert.equal(result.coverage.rowEvidence, 'insufficient');
  assert.equal(result.coverage.complete, false);
});

test('P2CR-C1 11번가: 행 컨테이너 밖에서 읽힌 품목 영역이 있으면 컨테이너 경계를 신뢰할 수 없어 근거 부족', () => {
  const result = e(page(eSeller([eRow({ seq: 3, product: 3, name: '[테스트] A' })]) + `<div class="seller_box">${eRow({ seq: 4, product: 4, name: '[테스트] B', tag: 'div', cls: 'row_unknown' })}</div>`));
  // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): 행 안 상품 1개만 품목, 행 밖 링크는 품목 아님
  assert.equal(productsOf(result).length, 1, '행 밖 링크를 품목으로 만듦');
  assert.equal(result.coverage.rowEvidence, 'insufficient');
  assert.equal(result.coverage.complete, false);
});

test('P2CR-C1 11번가 대조: 정상 행만 있으면 행 컨테이너 수 = 품목 영역 수, complete=true (기존 fixture 4종 포함)', () => {
  const synthetic = e(page(eSeller([eRow({ seq: 5, product: 5, name: '[테스트] A' }), eRow({ seq: 6, product: 6, name: '[테스트] B' })])));
  assert.equal(synthetic.coverage.complete, true, JSON.stringify(synthetic.coverage));
  assert.equal(synthetic.coverage.cards, 2);
  for (const name of ['elevenst-E01-underscore-key.html', 'elevenst-E02-missing-delivery.html', 'elevenst-E03-multi-seller.html', 'elevenst-P21-option.html']) {
    const c = extractFixture(name, ELEVENST).coverage;
    assert.equal(c.complete, true, `${name}: ${JSON.stringify(c)}`);
    assert.equal(c.cards, c.roots, name);
  }
});

test('P2CR-C1 11번가: 수량 입력란 없이 다른 링크 형식(/product/)만 있는 행은 완전 판독 아님(재현) — 가격 판독 실패 행(대조)도 계속 아님', () => {
  const priceFail = e(page(eSeller([eRow({ seq: 7, product: 7, name: '[테스트] A' }), eRow({ seq: 8, product: 8, name: '[테스트] B', price: '' })])));
  assert.equal(priceFail.coverage.complete, false);
  const otherLink = e(page(eSeller([eRow({ seq: 9, product: 9, name: '[테스트] A' }),
    '<li class="prd_item"><input type="checkbox" checked><div class="prd_name"><a href="https://www.11st.co.kr/product/10" name="[테스트] B">[테스트] B</a></div><div id="price_box_s1_sale_price"><i class="number">3,000</i>원</div></li>'])));
  assert.equal(otherLink.coverage.complete, false);
});

test('P2CR-C1 G마켓 대조: 알려진 카드(.cart--basket_item)에 상품 링크·수량 입력란이 없는 판독 실패 카드가 있으면 완전 판독 아님', () => {
  const result = g(page(`<div class="box__cart"><div class="box__seller-group" data-seller="A"><div class="box__seller-info"><span class="text__delivery">배송비 2,500원</span></div><ul>
    <li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=1">[테스트] A</a><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">3,000원</span></div></li>
    <li class="cart--basket_item"><input type="checkbox" checked><span>[테스트] B 상품 정보를 불러오는 중</span></li>
  </ul></div></div>`));
  assert.equal(result.coverage.complete, false, JSON.stringify(result.coverage));
});

// ---- P2CR-C4A: 메타데이터 부재 ≠ 삭제 --------------------------------------------------------------------------
const meta = seller => ({ v: 1, mall: 'G마켓', seller, sellerEvidence: seller ? 'attr' : 'none', product: 'goodscode:1', productEvidence: 'goodscode', variant: '', line: null, lineEvidence: 'none', occ: 1, confidence: 'high' });
const EXT = { name: '풀', quantity: 1, quantityStatus: '', totalPrice: 1000 };
const EXT2 = { name: '풀', quantity: 2, quantityStatus: '', totalPrice: 2000 };
const plain = (extra = {}) => ({ id: 'a', name: '풀', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '', ...extra });
const withM = (extra = {}) => plain({ origin: meta(null), extracted: { ...EXT }, ...extra });
const GROUP = { v: 1, mall: 'G마켓', seller: null, sellerEvidence: 'none', members: ['goodscode:1|-|-'], memberEvidence: 'seller-row' };
const ship = (extra = {}, group = GROUP) => ({ id: 's', name: '배송비', option: '', quantity: 1, totalPrice: 3000, source: 'G마켓', url: '', sellerKey: 'gm-group-1', shipping: { status: 'paid', sellerKey: 'gm-group-1', evidence: '배송비 3,000원', ...(group ? { group } : {}) }, ...extra });

test('P2CR-C4A mergeItems: 기준·원격에 메타데이터가 있고 오래된 로컬(무메타)이 규격만 고치면 충돌 없이 규격 BOX + 메타데이터 보존', () => {
  const U = loadUtils();
  const merge = U.mergeItems([withM()], [plain({ option: 'BOX' })], [withM()]);
  assert.deepEqual(merge.conflicts, []);
  const item = merge.entries[0].item;
  assert.equal(item.option, 'BOX');
  assert.deepEqual(item.origin, meta(null), '무메타 로컬 때문에 origin 이 지워짐');
  assert.deepEqual(item.extracted, EXT, '무메타 로컬 때문에 extracted 가 지워짐');
});

test('P2CR-C4A mergeItems: 원격이 메타데이터를 바꾸고(seller A) 오래된 로컬(무메타)이 규격을 고치면 원격의 새 메타데이터 보존', () => {
  const U = loadUtils();
  const merge = U.mergeItems([withM()], [plain({ option: 'BOX' })], [withM({ origin: meta('attr:data-seller=A'), extracted: EXT2 })]);
  assert.deepEqual(merge.conflicts, []);
  assert.equal(merge.entries[0].item.option, 'BOX');
  assert.equal(merge.entries[0].item.origin.seller, 'attr:data-seller=A');
  assert.deepEqual(merge.entries[0].item.extracted, EXT2);
});

test('P2CR-C4A mergeItems: 원격(무메타)이 규격을 고치고 로컬에만 메타데이터가 있어도 메타데이터 보존(방향 대칭)', () => {
  const U = loadUtils();
  const merge = U.mergeItems([withM()], [withM()], [plain({ option: 'SET' })]);
  assert.deepEqual(merge.conflicts, []);
  assert.equal(merge.entries[0].item.option, 'SET');
  assert.deepEqual(merge.entries[0].item.origin, meta(null));
});

test('P2CR-C4A mergeItems: 배송비 금액 수정(오래된 무그룹 창) + 기준·원격의 shipping.group → 그룹 보존', () => {
  const U = loadUtils();
  const merge = U.mergeItems([ship()], [ship({ totalPrice: 2500 }, null)], [ship()]);
  assert.deepEqual(merge.conflicts, []);
  assert.equal(merge.entries[0].item.totalPrice, 2500);
  assert.deepEqual(merge.entries[0].item.shipping.group, GROUP, '무그룹 로컬 때문에 shipping.group 이 지워짐');
});

test('P2CR-C4A mergeItems: 필드 단위 병합 — 로컬은 origin, 원격은 extracted 를 바꾸면 둘 다 반영(충돌 아님)', () => {
  const U = loadUtils();
  const merge = U.mergeItems([withM()], [withM({ origin: meta('attr:data-seller=A') })], [withM({ extracted: EXT2 })]);
  assert.deepEqual(merge.conflicts, []);
  assert.equal(merge.entries[0].item.origin.seller, 'attr:data-seller=A');
  assert.deepEqual(merge.entries[0].item.extracted, EXT2);
});

test('P2CR-C4A mergeItems 대조: 양쪽이 같은 필드를 서로 다른 값으로 바꾸면 임의 선택 없이 충돌, 두 값 모두 기록', () => {
  const U = loadUtils();
  const merge = U.mergeItems([withM()], [withM({ option: 'BOX', origin: meta('attr:data-seller=A') })], [withM({ origin: meta('attr:data-seller=B') })]);
  assert.equal(merge.conflicts.length, 1);
  assert.equal(merge.conflicts[0].local.origin.seller, 'attr:data-seller=A');
  assert.equal(merge.conflicts[0].remote.origin.seller, 'attr:data-seller=B');
});

test('P2CR-C4A mergeItems 대조: 기준에 없고 양쪽이 서로 다른 메타데이터를 가지면(both-added) 충돌', () => {
  const U = loadUtils();
  const merge = U.mergeItems([], [withM({ origin: meta('attr:data-seller=A') })], [withM({ origin: meta('attr:data-seller=B') })]);
  assert.equal(merge.conflicts[0]?.kind, 'both-added');
});

test('P2CR-C4A mergeItems 대조(P1 불변): 메타데이터 없는 품목의 모든 분기 결과가 원래 품목 그대로', () => {
  const U = loadUtils();
  // [기준, 로컬, 원격, 기대(P1 규칙: 로컬 무변경→원격, 원격 무변경→로컬, 같은 값 수렴→원격)]
  const cases = [
    [[plain()], [plain()], [plain()], 'remote'],
    [[plain()], [plain({ option: 'BOX' })], [plain()], 'local'],
    [[plain()], [plain()], [plain({ option: 'SET' })], 'remote'],
    [[plain()], [plain({ option: 'BOX' })], [plain({ option: 'BOX' })], 'remote'],
    [[], [plain({ option: 'BOX' })], [plain({ option: 'BOX' })], 'remote']
  ];
  for (const [b, l, r, side] of cases) {
    const merge = U.mergeItems(b, l, r);
    assert.deepEqual(merge.conflicts, []);
    assert.deepEqual(merge.entries[0].item, side === 'local' ? l[0] : r[0], '메타데이터 없는 품목에 필드가 생기거나 바뀜');
    assert.ok(!('origin' in merge.entries[0].item) && !('extracted' in merge.entries[0].item));
  }
});

// ---- P2CR-C4B: incoming 해결 시 메타데이터 (applyResolve 수정은 승인 후) ------------------------------------------
async function storeClient(storage) {
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  return popup.window.DraftStore;
}
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0);
test('P2CR-C4B 조정자: 현재 값(BOX + origin·extracted) vs 오래된 무메타 incoming(SET) 충돌에서 incoming 을 고르면 규격 SET 과 식별 메타데이터가 모두 남는다', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: withM({ option: 'BOX' }), baseRev: 0 }] });
  await settle(storage);
  const conflict = await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: plain({ option: 'SET' }), baseRev: 0 }] });
  await settle(storage);
  assert.equal(storage.keys('draftConflict:').length, 1, '전제: 충돌 기록');
  const resolved = await DS.submit({ type: 'resolve', source: 'editor', conflictId: conflict.requestId, choices: { a: 'incoming' } });
  await settle(storage);
  assert.equal(resolved.status, 'applied', `전제: stale 아님(${resolved.status})`);
  const item = storage.data.draft.items.find(entry => entry.id === 'a');
  assert.equal(item.option, 'SET');
  assert.deepEqual(item.origin, meta(null), 'incoming 해결로 origin 이 지워짐');
  assert.deepEqual(item.extracted, EXT, 'incoming 해결로 extracted 가 지워짐');
});

// ---- P2CR-C4B 필수 테스트(사용자 승인 A′안: 한쪽에만 있으면 보존, 양쪽이 서로 다르면 자동 해결 거부) ----------------
// 충돌을 만든다: 기준 seed → 창1 이 firstItem 으로 저장(rev1) → 창2 가 낡은 baseRev 0 으로 secondItem 저장 → 충돌.
async function conflictOf({ seed = withM(), firstItem, secondItem, deleteFirst = false }) {
  const storage = createStorage(seedDraft([seed]));
  const DS = await storeClient(storage);
  if (deleteFirst) await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: seed.id, item: null, baseRev: 0 }] });
  else await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: seed.id, item: firstItem, baseRev: 0 }] });
  await settle(storage);
  const conflict = await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: seed.id, item: secondItem, baseRev: 0 }] });
  await settle(storage);
  assert.equal(storage.keys('draftConflict:').length, 1, '전제: 충돌 기록');
  const resolve = async choice => {
    const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: conflict.requestId, choices: { [seed.id]: choice } });
    await settle(storage);
    return result;
  };
  return { storage, DS, conflictId: conflict.requestId, resolve };
}
const itemIn = (storage, id = 'a') => storage.data.draft.items.find(entry => entry.id === id) || null;
// 거부 전후 비교용 스냅샷: draft(품목·revs·openConflicts·완료 기록 등 전체), 충돌 상세, 백업
const snapshot = storage => JSON.stringify({
  draft: storage.data.draft,
  conflicts: storage.keys('draftConflict:').sort().map(key => [key, storage.data[key]]),
  backups: storage.keys('draftBackup:').sort().map(key => [key, storage.data[key]])
});

test('P2CR-C4B 필수2: incoming 에만 메타데이터가 있으면 incoming 선택 시 그 메타데이터 보존', async () => {
  const { storage, resolve } = await conflictOf({ seed: plain(), firstItem: plain({ option: 'BOX' }), secondItem: withM({ option: 'SET' }) });
  const result = await resolve('incoming');
  assert.equal(result.status, 'applied');
  assert.equal(itemIn(storage).option, 'SET');
  assert.deepEqual(itemIn(storage).origin, meta(null));
  assert.deepEqual(itemIn(storage).extracted, EXT);
});

test('P2CR-C4B 필수3: 양쪽 메타데이터가 같으면 incoming 선택 시 그 값 보존', async () => {
  const { storage, resolve } = await conflictOf({ firstItem: withM({ option: 'BOX' }), secondItem: withM({ option: 'SET' }) });
  assert.equal((await resolve('incoming')).status, 'applied');
  assert.equal(itemIn(storage).option, 'SET');
  assert.deepEqual(itemIn(storage).origin, meta(null));
});

// P2-2 B①(설계 L7·§14-3-3, 2026-11-17 사용자 승인 A안): 거부된 해결 요청은 그 requestId 의 완료 기록(done 1개·opResults 1개)으로 종결된다.
//  그 두 항목만 새로 생기는 것을 허용하고, 나머지 draft(다른 requestId 의 done·opResults 포함)·충돌 상세·백업은 바이트 단위로 같아야 한다.
const snapshotExcept = (storage, requestId) => {
  const draft = JSON.parse(JSON.stringify(storage.data.draft));
  if (draft.done) delete draft.done[requestId];
  if (draft.opResults) delete draft.opResults[requestId];
  return JSON.stringify({
    draft,
    conflicts: storage.keys('draftConflict:').sort().map(key => [key, storage.data[key]]),
    backups: storage.keys('draftBackup:').sort().map(key => [key, storage.data[key]])
  });
};
async function assertRefusalRecorded({ storage, DS, conflictId, itemId, before, result }) {
  const id = result.requestId;
  const prior = JSON.parse(before).draft;
  assert.ok(id && !prior.done?.[id] && !prior.opResults?.[id], '전제: 거부된 요청은 새 requestId');
  assert.ok(Object.keys(prior.done || {}).length >= 1, '전제: 다른 요청의 완료 기록이 미리 있음');
  assert.equal(snapshotExcept(storage, id), before, '거부된 요청 자신의 완료 기록 외의 저장 내용이 바뀜(다른 완료 기록·품목·메타데이터·revs·seq·열린 충돌·충돌 상세·백업)');
  const done = storage.data.draft.done[id];
  assert.equal(done?.s, 'invalid', '거부 완료 기록 상태');
  assert.equal(done?.e, 'meta-conflict', '거부 사유 코드');
  assert.equal(storage.data.draft.opResults?.[id]?.requestId, id, '거부 결과가 그 requestId 에 연결되지 않음');
  assert.equal(storage.data.draft.opResults[id].status, 'invalid');
  // 같은 requestId 재전송: 저장된 거부 결과 재사용, 상태 변경·중복 기록 없음
  const afterFirst = snapshot(storage);
  const counts = [Object.keys(storage.data.draft.done).length, Object.keys(storage.data.draft.opResults).length];
  const again = await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { [itemId]: 'incoming' }, requestId: id });
  await settle(storage);
  assert.equal(again.status, 'invalid', `재전송 결과: ${again.status}`);
  assert.equal(snapshot(storage), afterFirst, '같은 requestId 재전송이 저장 내용을 바꿈');
  assert.deepEqual([Object.keys(storage.data.draft.done).length, Object.keys(storage.data.draft.opResults).length], counts, '재전송이 완료 기록을 중복 추가함');
  assert.deepEqual(storage.keys('draftOp:'), [], '재전송 요청이 대기열에 정체');
}

test('P2CR-C4B 필수4: 양쪽에 서로 다른 메타데이터(origin)가 있으면 자동 해결 거부 — 품목·열린 충돌·충돌 상세·백업·완료 기록 무변경, 요청은 정체되지 않음', async () => {
  const { storage, DS, resolve, conflictId } = await conflictOf({ firstItem: withM({ option: 'BOX' }), secondItem: withM({ option: 'SET', origin: meta('attr:data-seller=B') }) });
  const before = snapshot(storage);
  const result = await resolve('incoming');
  assert.equal(result.status, 'invalid', `자동 해결됨: ${result.status}`);
  assert.match(result.error || '', /식별 메타데이터/, '거부 사유 구분 불가');
  await assertRefusalRecorded({ storage, DS, conflictId, itemId: 'a', before, result });
  assert.ok(storage.data.draft.openConflicts?.[conflictId], '충돌이 열린 상태가 아님');
  assert.deepEqual(storage.keys('draftOp:'), [], '해결 요청이 대기열에 정체');
});

test('P2CR-C4B 필수5: 일부 필드만 다르면(origin 같고 extracted 다름) 자동 해결 거부·무변경', async () => {
  const { storage, DS, resolve, conflictId } = await conflictOf({ firstItem: withM({ option: 'BOX' }), secondItem: withM({ option: 'SET', extracted: EXT2 }) });
  const before = snapshot(storage);
  const result = await resolve('incoming');
  assert.equal(result.status, 'invalid');
  await assertRefusalRecorded({ storage, DS, conflictId, itemId: 'a', before, result });
});

test('P2CR-C4B 필수5: 배송비 행의 shipping.group 만 다르면 자동 해결 거부·무변경', async () => {
  const group2 = { ...GROUP, members: ['goodscode:1|-|-', 'goodscode:2|-|-'] };
  const { storage, DS, resolve, conflictId } = await conflictOf({ seed: ship(), firstItem: ship({ totalPrice: 2500 }), secondItem: ship({ totalPrice: 2000 }, group2) });
  const before = snapshot(storage);
  const result = await resolve('incoming');
  assert.equal(result.status, 'invalid');
  await assertRefusalRecorded({ storage, DS, conflictId, itemId: 's', before, result });
});

test('P2CR-C4B 필수5 대조: 배송비 행에서 incoming 에 group 이 없으면(부재) 현재 group 보존하고 해결', async () => {
  const { storage, resolve } = await conflictOf({ seed: ship(), firstItem: ship({ totalPrice: 2500 }), secondItem: ship({ totalPrice: 2000 }, null) });
  assert.equal((await resolve('incoming')).status, 'applied');
  assert.equal(itemIn(storage, 's').totalPrice, 2000);
  assert.deepEqual(itemIn(storage, 's').shipping.group, GROUP);
});

test('P2CR-C4B 필수6: 충돌 뒤 현재 메타데이터가 바뀐 낡은 해결 요청은 기존처럼 stale(적용 안 함, 최신 메타데이터 유지)', async () => {
  const { storage, DS, resolve } = await conflictOf({ firstItem: withM({ option: 'BOX' }), secondItem: plain({ option: 'SET' }) });
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: withM({ option: 'BOX', origin: meta('attr:data-seller=A') }), baseRev: storage.data.draft.revs.a }] });
  await settle(storage);
  const result = await resolve('incoming');
  assert.equal(result.status, 'stale');
  assert.equal(itemIn(storage).option, 'BOX');
  assert.equal(itemIn(storage).origin.seller, 'attr:data-seller=A');
});

test('P2CR-C4B 필수7: deleted-here(incoming=삭제) 해결 — incoming 선택은 삭제, current 선택은 유지(기존 동작)', async () => {
  const del = await conflictOf({ firstItem: withM({ option: 'BOX' }), secondItem: null });
  assert.equal((await del.resolve('incoming')).status, 'applied');
  assert.equal(itemIn(del.storage), null);
  const keep = await conflictOf({ firstItem: withM({ option: 'BOX' }), secondItem: null });
  assert.equal((await keep.resolve('current')).status, 'applied');
  assert.equal(itemIn(keep.storage).option, 'BOX');
  assert.deepEqual(itemIn(keep.storage).origin, meta(null));
});

test('P2CR-C4B 필수7: deleted-elsewhere(current 없음) 해결 — incoming 선택은 incoming 그대로 다시 추가(기존 동작)', async () => {
  const { storage, resolve } = await conflictOf({ deleteFirst: true, secondItem: withM({ option: 'SET' }) });
  assert.equal((await resolve('incoming')).status, 'applied');
  assert.deepEqual(itemIn(storage), withM({ option: 'SET' }));
});

test('P2CR-C4B 필수8: 메타데이터 없는 P1 품목의 incoming/current 해결 결과는 기존과 완전히 같다', async () => {
  const incoming = await conflictOf({ seed: plain(), firstItem: plain({ option: 'BOX' }), secondItem: plain({ option: 'SET' }) });
  assert.equal((await incoming.resolve('incoming')).status, 'applied');
  assert.deepEqual(itemIn(incoming.storage), plain({ option: 'SET' }), 'incoming 값과 다름');
  const current = await conflictOf({ seed: plain(), firstItem: plain({ option: 'BOX' }), secondItem: plain({ option: 'SET' }) });
  assert.equal((await current.resolve('current')).status, 'applied');
  assert.deepEqual(itemIn(current.storage), plain({ option: 'BOX' }));
});
