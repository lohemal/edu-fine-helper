// 출시 차단 M-SI2-1·M-SI2-2(Codex 483341b 검증, 사용자 승인 2026-12-04).
//  M-SI2-1: 식별 근거 없는 관측(origin-product-missing)은 배송 재판정을 건너뛰므로, 그 S1 이 기존 묶음 S1(배송 그룹 포함)을 SI2 로 갱신하면 배송 그룹 증거가 사라졌다
//   → origin-product-missing 은 같은 사유의 열린 review 만 갱신하고, 기존 배송 그룹·대응 묶음 S1 은 그대로 둔다(별도 review, Excel 차단 유지, 배송비 행 무변경).
//  M-SI2-2: 짝 지정은 같은 S1 묶음 안에서만(다른 묶음 짝 = identity-pairs-invalid, 효과 0). 편집기는 묶음별 구역·한국어 사유(내부 코드 비노출).
// 근거: storage-design §13-16 SI2·§14-7-26 6절, release-gate 2026-12-04-s1-discard-d3-gate §6-1. 합성 11번가 DOM 만. 관측 간격은 extractedAt 을 직접 정한다(B③ apply).
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST } = require('./helpers/dom');
const { createStorage, openPopup, openEditor, waitFor, sleep } = require('./helpers/editor-page');

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const eItem = ({ seq, product, name, price = '3,000', seller = 's1', option = '', qty = 1, checked = true }) => `<li class="prd_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='{"basket_sequence":"${seq}","content_name":"${name}"}'>${name}</a></div>
    ${option ? `<div class="prd_option"><span class="option_txt">${option}</span></div>` : ''}
    <input class="input_count_modify" name="qty_${seq}" value="${qty}" data-log-body='{"basket_sequence":"${seq}","order_quantity":"${qty}"}'>
    <div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div></li>`;
const eSeller = (items, seller = 's1', fee = '2,500원') => `<div class="seller_box"><ul>${items.join('')}</ul>${fee === null ? '' : `<div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">${fee}</span></div>`}</div>`;
const eCart = (...sellers) => page(sellers.join(''));

const MALL = '11번가';
const T0 = Date.now() - 3 * 3600000;
const at = k => T0 + k * 2000;
const SEEN_FIELDS = ['product', 'variant', 'seller', 'line', 'occ'];
const seenOf = items => items.filter(item => item.name !== '배송비' && item.origin)
  .map(item => ({ origin: Object.fromEntries(SEEN_FIELDS.map(f => [f, item.origin[f] ?? null])), selected: item.selected !== false }));
function cart(html, ids = []) {
  const ex = extract(html, ELEVENST);
  ex.items.filter(item => item.name !== '배송비').forEach((item, index) => { if (ids[index]) item.id = ids[index]; });
  return ex;
}
function importOp(ex, { k, tag, baseSeq }) {
  return {
    type: 'import', source: 'popup', mall: MALL, baseSeq, requestId: `r1-${at(k).toString(36)}-${tag}`, createdAt: new Date(at(k) + 300).toISOString(),
    items: clone(ex.items.filter(item => item.selected)), coverage: clone(ex.coverage), extractedAt: new Date(at(k)).toISOString(),
    seen: seenOf(ex.items), complete: ex.coverage?.complete === true
  };
}
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0, 8000);
async function client(storage) { const popup = await openPopup(storage, { ok: true, mall: MALL, items: [] }, { url: ELEVENST.url }); return popup.window.DraftStore; }
async function submit(storage, DS, op) { const result = await DS.submit(op); await settle(storage); return clone(result); }
const itemOf = (storage, id) => clone((storage.data.draft?.items || []).find(item => item.id === id));
const shippingRows = storage => (storage.data.draft?.items || []).filter(item => item.source === MALL && item.shipping);
const openS1 = storage => Object.entries(storage.data.draft?.openIdentityReviews || {}).map(([id, pointer]) => ({ id, pointer, detail: storage.data[`draftIdentityReview:${id}:${pointer?.gen}`] }));
const applyPath = (storage, op) => { const r = storage.data.draft.opResults?.[op.requestId]; return r?.status === 'applied' && !r.unchanged && r.observation === undefined && r.importStatus === undefined; };
async function edit(storage, DS, id, fields) {
  const { provenance, ...item } = itemOf(storage, id);
  const result = await submit(storage, DS, { type: 'patch', source: 'editor', changes: [{ id, baseRev: storage.data.draft.revs[id], item: { ...item, ...fields } }] });
  assert.equal(result.status, 'applied', `전제: 편집 저장 ${JSON.stringify(result)}`);
}
async function tokenOf(storage, reviewId) {
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  const key = `draftIdentityReview:${reviewId}:${gen}`;
  const u = storage.ensureWorker().context.HelperUtils;
  return { gen, key, recordDigest: u.srv1.digest(u.a2.realmCopy(storage.data[key]).value).digest };
}
async function resolve(storage, DS, reviewId, pairs, leftovers) {
  const token = await tokenOf(storage, reviewId);
  return submit(storage, DS, { type: 'identity-resolve', source: 'editor', reviewId, gen: token.gen, recordDigest: token.recordDigest, pairs, leftovers });
}
async function exportFiles(storage) {
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  const files = editor.calls.files;
  editor.close();
  return files;
}

// 장바구니: 판매자 s1(배송비 조건부 — 사용자 확정 3,000원) 상품 가·나·다(BOX)·라(BOX). second = 나 체크 해제 + 다·라 줄 번호 변경
const CART = (second = false) => eCart(eSeller([
  eItem({ seq: 4801, product: 9801, name: '[테스트] 묶음 가', price: '1,000' }),
  eItem({ seq: 4802, product: 9802, name: '[테스트] 묶음 나', price: '2,000', checked: !second }),
  eItem({ seq: second ? 4813 : 4803, product: 9803, name: '[테스트] 묶음 다', price: '3,000' }),
  eItem({ seq: second ? 4814 : 4804, product: 9804, name: '[테스트] 묶음 라', price: '4,000' })
], 's1', '조건부'));
// 묶음 S1 하나(배송 그룹 + 줄 번호 변경 2묶음, reason 'multi')
async function multiSetup() {
  const storage = createStorage();
  const DS = await client(storage);
  const first = importOp(cart(CART(), ['ga', 'na', 'da', 'ra']), { k: 0, tag: 'first', baseSeq: 0 });
  assert.equal((await submit(storage, DS, first)).status, 'applied');
  await edit(storage, DS, 'da', { option: 'BOX' });
  await edit(storage, DS, 'ra', { option: 'BOX' });
  const ship = shippingRows(storage)[0];
  await edit(storage, DS, ship.id, { totalPrice: 3000, shipping: { ...ship.shipping, status: 'paid', confirmedByUser: true } });
  const second = importOp(cart(CART(true), ['n1', 'n2', 'n3', 'n4']), { k: 1, tag: 'second', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, second);
  assert.ok(applyPath(storage, second), '전제: 두 번째 가져오기 대응 경로');
  const s1s = openS1(storage);
  assert.equal(s1s.length, 1, '전제: 열린 S1 하나');
  const reasons = s1s[0].detail.groups.map(group => group.reason).sort();
  assert.deepEqual(reasons, ['key-changed', 'key-changed', 'shipping-group'], `전제: 묶음 3개 ${JSON.stringify(reasons)}`);
  return { storage, DS, shipId: ship.id, review: s1s[0] };
}
// 식별 근거(origin.product) 없는 관측 — 실제 추출기 결과에 origin 없는 품목 하나를 더함(P2DE-D3-1-ORIGIN-PRODUCT-MISSING 과 같은 방식, seen 은 origin 있는 품목만)
function opmOp(storage, k, tag) {
  const op = importOp(cart(CART(true), ['o1', 'o2', 'o3', 'o4']), { k, tag, baseSeq: storage.data.draft.seq });
  op.items.push({ id: `noorigin-${tag}`, selected: true, name: '[테스트] 식별 없음', option: 'EA', optionText: '빨강', quantity: 2, totalPrice: 4000, source: MALL, url: '' });
  return op;
}
const pairsBy = (review, map) => {
  const pairs = {};
  review.detail.groups.flatMap(group => group.incoming).forEach((item, index) => { pairs[index] = map[item.name] ?? 'new'; });
  return pairs;
};

test('SI2F-OPM-KEEPS-SHIPPING: 식별 근거 없는 관측(origin-product-missing)은 기존 배송 그룹·묶음 S1 을 갱신·대체하지 않는다 — 그 S1 상세·포인터 그대로, 별도 S1 로 원문 보존, 배송비 행·사용자 금액 무변경(새 행 없음), Excel 차단', async () => {
  const { storage, DS, shipId, review } = await multiSetup();
  const before = clone(review.detail);
  const pointerBefore = clone(review.pointer);
  const itemsBefore = clone(storage.data.draft.items);
  const op = opmOp(storage, 2, 'opm');
  await submit(storage, DS, op);
  assert.equal(storage.data.draft.opResults[op.requestId]?.status, 'applied', '전제: 처리됨');
  assert.deepEqual(storage.data.draft.openIdentityReviews[review.id], pointerBefore, '기존 묶음 S1 포인터가 바뀜(SI2 갱신으로 배송 그룹 증거 소실)');
  assert.deepEqual(storage.data[`draftIdentityReview:${review.id}:${pointerBefore.gen}`], before, '기존 묶음 S1 상세가 바뀜');
  const opm = openS1(storage).filter(entry => entry.id !== review.id);
  assert.equal(opm.length, 1, '식별 근거 없는 관측이 별도 S1 로 보존되지 않음');
  assert.deepEqual(opm[0].detail.groups.map(group => group.reason), ['origin-product-missing']);
  assert.deepEqual(clone(storage.data.draft.items), itemsBefore, '목록이 바뀜');
  assert.deepEqual(shippingRows(storage).map(item => ({ id: item.id, totalPrice: item.totalPrice, confirmed: item.shipping.confirmedByUser })), [{ id: shipId, totalPrice: 3000, confirmed: true }]);
  assert.equal((await exportFiles(storage)).length, 0, '배송 모호성이 남았는데 Excel 생성');
  // 같은 사유의 관측이 다시 오면 그 origin-product-missing S1 만 갱신(묶음 S1 은 그대로, review 수 유지)
  const again = opmOp(storage, 3, 'opm2');
  await submit(storage, DS, again);
  assert.equal(openS1(storage).length, 2, 'S1 수가 늘거나 줄어듦');
  assert.deepEqual(storage.data[`draftIdentityReview:${review.id}:${pointerBefore.gen}`], before, '두 번째 관측에서 묶음 S1 상세가 바뀜');
  assert.ok(storage.data.draft.openIdentityReviews[opm[0].id], '같은 사유 S1 이 새 review 로 중복됨');
});

test('SI2F-RESOLVE-ONE: 묶음 S1 을 해결해도 식별 근거 없는 관측 S1 은 열린 채 남고(Excel 차단 유지), 배송비 행은 하나 — 해결한 배송 그룹은 사용자 금액 유지', async () => {
  const { storage, DS, shipId, review } = await multiSetup();
  await submit(storage, DS, opmOp(storage, 2, 'opm'));
  const result = await resolve(storage, DS, review.id, pairsBy(review, { 배송비: shipId, '[테스트] 묶음 다': 'da', '[테스트] 묶음 라': 'ra' }), {});
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const left = openS1(storage);
  assert.equal(left.length, 1, '다른 S1 이 함께 닫히거나 남은 S1 이 없음');
  assert.deepEqual(left[0].detail.groups.map(group => group.reason), ['origin-product-missing']);
  assert.deepEqual(shippingRows(storage).map(item => ({ id: item.id, totalPrice: item.totalPrice })), [{ id: shipId, totalPrice: 3000 }], '배송비 행 중복·금액 변경');
  assert.equal(itemOf(storage, 'da').option, 'BOX');
  assert.equal((await exportFiles(storage)).length, 0, '남은 S1 이 있는데 Excel 생성');
});

test('SI2F-PAIR-SAME-GROUP: 짝 지정은 같은 S1 묶음 안에서만 — 다른 묶음의 후보와 짝 지으면 identity-pairs-invalid, 목록·S1·백업 무변경', async () => {
  const { storage, DS, shipId, review } = await multiSetup();
  // 다(줄 번호 변경) 새 관측을 라 묶음의 후보 ra 와, 라 새 관측을 da 와 — 종류(상품)는 같지만 묶음이 다르다
  const cross = pairsBy(review, { 배송비: shipId, '[테스트] 묶음 다': 'ra', '[테스트] 묶음 라': 'da' });
  const before = clone(storage.data.draft.items);
  const pointer = clone(storage.data.draft.openIdentityReviews[review.id]);
  const result = await resolve(storage, DS, review.id, cross, {});
  assert.equal(result.status, 'invalid', `다른 묶음 짝 지정이 적용됨 ${JSON.stringify(result)}`);
  assert.equal(result.code, 'identity-pairs-invalid');
  assert.deepEqual(clone(storage.data.draft.items), before, '목록이 바뀜');
  assert.deepEqual(storage.data.draft.openIdentityReviews[review.id], pointer, 'S1 이 바뀜');
  assert.equal(storage.keys('draftBackup:').length, 0, '백업이 생김');
  // 같은 묶음 짝은 그대로 적용(같은 token — 거부는 효과·세대 변경 없음)
  assert.equal((await resolve(storage, DS, review.id, pairsBy(review, { 배송비: shipId, '[테스트] 묶음 다': 'da', '[테스트] 묶음 라': 'ra' }), {})).status, 'applied');
  assert.equal(itemOf(storage, 'da').option, 'BOX');
  assert.equal(itemOf(storage, 'ra').option, 'BOX');
});

test('SI2F-EDITOR-GROUPS: 편집기는 S1 묶음을 구역별로 나누어 한국어 사유를 보여 주고(내부 코드 multi·shipping-group·key-changed 비노출), 짝 선택지는 그 묶음의 후보만 보여 준다', async () => {
  const { storage, review } = await multiSetup();
  const editor = await openEditor(storage);
  assert.ok(await waitFor(() => editor.$('conflictDialog').open === true, 2000), '전제: 확인 창');
  const body = editor.$('conflictBody');
  const text = editor.$('conflictSummary').textContent + body.textContent;
  for (const code of ['multi', 'shipping-group', 'key-changed', 'removal-unconfirmed', 'legacy-unmatched', 'origin-product-missing']) assert.ok(!text.includes(code), `내부 코드 노출: ${code} — ${text}`);
  const sections = body.querySelectorAll('section[data-section="s1-group"]');
  assert.equal(sections.length, 3, `묶음 구역 수 ${sections.length}`);
  assert.ok([...sections].some(section => /배송비/.test(section.querySelector('h3')?.textContent || '')), '배송 묶음 사유 문구 없음');
  const total = review.detail.groups.flatMap(group => group.incoming).length;
  let offset = 0;
  for (const [groupIndex, group] of review.detail.groups.entries()) {
    const section = sections[groupIndex];
    const ids = group.candidates.map(c => c.itemId);
    const selects = [...section.querySelectorAll('select[data-pair]')];
    assert.deepEqual(selects.map(select => Number(select.dataset.pair)), group.incoming.map((item, index) => offset + index), '묶음 구역의 보류 품목 순번이 기록 순번과 다름');
    for (const select of selects) {
      const options = [...select.querySelectorAll('option')].map(option => option.value).filter(value => value && value !== 'new');
      assert.ok(options.every(value => ids.includes(value)), `다른 묶음 후보가 선택지에 있음: ${options} / ${ids}`);
      assert.ok(Number(select.dataset.pair) < total);
    }
    offset += group.incoming.length;
  }
  editor.close();
});
