// v1.2.3 G마켓 실사용 오류 수정 시험(2026-12-21) — 상품이 많은 장바구니(115줄)에서 일부만 체크하고 가져올 때,
//  체크하지 않은 줄 하나를 읽지 못하면(예: 확인되지 않은 상태 문구) v1.2.2 는 장바구니 전체를 incomplete(0개 저장)로 처리했다.
//  수정: 체크 해제가 확실한 줄(항목 체크박스 1개·사용 가능·보임·다른 선택 요소 없음, checked false)은 읽지 못해도 제외 기록만 남기고 막지 않는다.
//  체크된 줄·선택 여부를 확인할 수 없는 줄·주문 항목/묶음/범위 구조 사유는 그대로 전체 incomplete.
//  상품명·코드·가격은 합성값.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, productsOf, shippingOf, loadPage } = require('./helpers/dom');
const { createStorage, openPopup, openEditor, waitFor } = require('./helpers/editor-page');
const { page, GM_URL } = require('./helpers/gmarket-real-cart');

const e = html => extract(html, { url: GM_URL });
const STATE_WORD = '<div class="section item_state"><span class="text">일시품절</span></div>';
// 115줄 = 묶음 23 × 주문 항목 5(줄 1). n(1~115) 번째 줄: 코드 3000+n, 가격 1000+n×10, 짝수 n 은 할인가(was = now + 500).
//  opts.checked(n) → 체크 여부, opts.rowPatch(n) → row 덮어쓰기, opts.orderPatch(n) → 주문 항목 덮어쓰기, 묶음 fee 기본 유료 3,000(4번째 묶음마다 무료)
function bigCart(opts = {}) {
  const checked = opts.checked || (n => n % 10 === 0);
  const baskets = [];
  let n = 0;
  for (let b = 0; b < 23; b++) {
    const orders = [];
    for (let k = 0; k < 5; k++) {
      n++;
      const price = 1000 + n * 10;
      const r = { code: String(3000 + n), name: `[합성] 상품 ${n}`, qty: (n % 3) + 1, ...(n % 2 ? { price } : { sale: { now: price, was: price + 500 } }), opts: n % 4 ? null : [['색상', `색${n}`]], ...(opts.rowPatch ? opts.rowPatch(n) : {}) };
      orders.push({ rows: [r], checked: checked(n), ...(opts.orderPatch ? opts.orderPatch(n) : {}) });
    }
    baskets.push({ orders, fee: b % 4 === 3 ? { kind: 'free', text: '무료배송' } : { kind: 'paid', amount: 3000 } });
  }
  const paid = baskets.reduce((s, x) => s + (x.fee.kind === 'paid' ? x.fee.amount : 0), 0);
  return page({ baskets, summary: opts.summary === undefined ? `${paid.toLocaleString('ko-KR')}원` : opts.summary });
}
const priceOf = n => 1000 + n * 10;
const selectedNs = result => productsOf(result).filter(i => i.selected).map(i => Number(i.origin.product.replace('goodscode:', '')) - 3000);

// ---------------------------------------------------------------- 추출기
test('V123-1 115줄·일부(11) 체크·모두 판독 가능 → complete, 선택 11·미선택 104, 값(품명·수량·할인가) 그대로', () => {
  const result = e(bigCart());
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage.unread));
  const products = productsOf(result);
  assert.equal(products.length, 115);
  assert.deepEqual(selectedNs(result), [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110]);
  for (const item of products) {
    const n = Number(item.origin.product.replace('goodscode:', '')) - 3000;
    assert.deepEqual([item.name, item.quantity, item.totalPrice], [`[합성] 상품 ${n}`, (n % 3) + 1, priceOf(n)], `줄 ${n}`);
  }
});

test('V123-2 (실사용 재현) 체크 안 된 줄 1개에 확인되지 않은 상태 문구 → v1.2.2 는 incomplete, v1.2.3 은 그 줄만 제외하고 complete', () => {
  const result = e(bigCart({ rowPatch: n => (n === 57 ? { extra: STATE_WORD } : {}) }));
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage.unread));
  assert.deepEqual(result.coverage.unread, []);
  assert.deepEqual(result.coverage.excluded, [{ reason: 'unchecked-unread' }]);
  assert.equal(productsOf(result).length, 114, '읽지 못한 미선택 줄은 품목으로 만들지 않음');
  assert.ok(!productsOf(result).some(i => i.origin.product === 'goodscode:3057'));
  assert.deepEqual(selectedNs(result), [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110]);
  assert.equal(result.coverage.rowEvidence, 'quantity-controls', '줄 수 = 품목 + 제외');
});

test('V123-3 같은 상태 문구가 체크된 줄에 있으면 그대로 전체 incomplete(부분 적용 없음)', () => {
  const result = e(bigCart({ rowPatch: n => (n === 60 ? { extra: STATE_WORD } : {}) }));
  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.unread.length, 1);
});

test('V123-4 체크 안 된 줄의 여러 판독 불가 유형(알 수 없는 case_·가격·수량·품명·숨김) → 모두 제외, complete', () => {
  const bad = {
    3: { cls: 'case_unknownstate' },
    13: { priceHtml: '<div class="section item_price"></div>' },
    23: { qtyValue: '' },
    33: { noName: true },
    43: { hidden: true }
  };
  const result = e(bigCart({ rowPatch: n => bad[n] || {} }));
  assert.equal(result.coverage.complete, true, JSON.stringify(result.coverage.unread));
  assert.equal(result.coverage.excluded.filter(x => x.reason === 'unchecked-unread').length, 5);
  assert.equal(productsOf(result).length, 110);
  assert.equal(productsOf(result).filter(i => i.selected).length, 11);
});

test('V123-5 선택 여부를 확인할 수 없는 줄은 미선택처럼 보여도 그대로 전체 incomplete — 줄 안 체크박스, 체크박스 비활성, 체크박스 없음', () => {
  const inRow = e(bigCart({ rowPatch: n => (n === 57 ? { extra: '<input type="checkbox">' } : {}) }));
  assert.equal(inRow.coverage.complete, false, '줄 안 체크박스(selection-control)');
  const disabled = e(bigCart({ orderPatch: n => (n === 57 ? { itemExtra: '' } : {}) }).replace(/(<li class="order--idx"><div class="item"><div class="item_check"><span class="input_custom"><input type="checkbox" class="input__checkbox")>(<\/span><\/div><div class="item_img"><a class="link__thumb" href="https:\/\/item\.gmarket\.co\.kr\/Item\?goodscode=3057")/, '$1 disabled>$2'));
  assert.equal(disabled.coverage.complete, false, '비활성 체크박스(checkbox)');
});

test('V123-6 주문 항목 구조 사유(장바구니 제어가 든 buybox)는 미선택 항목이어도 그대로 전체 incomplete(변경 없음)', () => {
  const result = e(bigCart({ orderPatch: n => (n === 57 ? { buybox: 'controls' } : {}) }));
  assert.equal(result.coverage.complete, false);
});

test('V123-7 전체 선택(115) → complete, 115 모두 선택, 유료 배송비 행 = 유료 묶음 수, 주문 요약 대조 통과', () => {
  const result = e(bigCart({ checked: () => true }));
  assert.equal(result.coverage.complete, true);
  assert.equal(productsOf(result).filter(i => i.selected).length, 115);
  const ships = shippingOf(result);
  assert.equal(ships.length, 18, '무료 묶음 5개는 행 없음');
  assert.ok(ships.every(s => s.shipping.status === 'paid' && s.totalPrice === 3000));
});

test('V123-8 선택 0 → complete, 선택 품목 0(팝업이 "선택된 상품이 없습니다" 안내), 미선택 읽지 못한 줄이 있어도 같음', () => {
  for (const patch of [() => ({}), n => (n === 57 ? { extra: STATE_WORD } : {})]) {
    const result = e(bigCart({ checked: () => false, rowPatch: patch }));
    assert.equal(result.coverage.complete, true);
    assert.equal(productsOf(result).filter(i => i.selected).length, 0);
  }
});

test('V123-9 추출은 장바구니를 바꾸지 않는다 — 수량 입력값·체크 상태·DOM 그대로', () => {
  const window = loadPage(bigCart({ rowPatch: n => (n === 57 ? { extra: STATE_WORD } : {}) }), { url: GM_URL });
  const doc = window.document;
  const before = [doc.body.innerHTML, [...doc.querySelectorAll('input')].map(i => `${i.value}|${i.checked}`).join(',')];
  Object.values(window.ShopExtractors).find(x => x.matches(window.location.hostname)).extract();
  assert.deepEqual([doc.body.innerHTML, [...doc.querySelectorAll('input')].map(i => `${i.value}|${i.checked}`).join(',')], before);
});

test('V123-10 배송비: 읽지 못한 미선택 줄이 있는 묶음도 선택 상품이 있으면 묶음 footer 금액(3,000) 그대로, 판독 실패 묶음 표시 없음', () => {
  // 48(미선택·읽지 못함)과 50(선택)은 같은 유료 묶음(46~50)
  const result = e(bigCart({ rowPatch: n => (n === 48 ? { extra: STATE_WORD } : {}) }));
  const group = result.shippingGroups.find(g => g.selected && g.products === 4);
  assert.ok(group, JSON.stringify(result.shippingGroups.filter(g => g.selected)));
  assert.deepEqual([group.status, group.amount], ['paid', 3000]);
  const selectedShips = shippingOf(result).filter(s => s.selected);
  assert.equal(selectedShips.length, 6, '선택 상품이 있는 유료 묶음 6개(선택 상품이 있는 무료 묶음 5개는 행 없음)');
  assert.ok(selectedShips.every(s => s.shipping.status === 'paid' && s.totalPrice === 3000));
});

// ---------------------------------------------------------------- 실제 팝업 → 조정자 → 편집기·Excel
const MALL = 'G마켓';
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0, 8000);
async function popupImport(storage, html) {
  const ex = e(html);
  ex.extractedAt = new Date(Date.now() - 60000).toISOString();
  const popup = await openPopup(storage, { ok: true, ...ex }, { url: GM_URL });
  const text = await popup.importCart(8000);
  popup.close();
  await settle(storage);
  return text;
}
async function excel(storage) {
  const editor = await openEditor(storage);
  const grandTotal = editor.$('grandTotal').textContent;
  editor.click(editor.$('exportBtn'));
  await waitFor(() => editor.$('exportDialog').open || editor.calls.files.length > 0, 3000);
  if (editor.$('exportDialog').open) editor.click(editor.$('exportAnyway'));
  await waitFor(() => editor.calls.files.length > 0, 3000);
  const files = editor.calls.files.slice();
  editor.close();
  return { files, grandTotal };
}

test('V123-E1 (실사용 재현 경로) 115줄·11 선택·미선택 읽지 못한 줄 1 → 팝업 가져오기 저장, 선택 11 상품 + 배송비, Excel 행·합계 정확', async () => {
  const storage = createStorage({ draft: { items: [], updatedAt: '2026-12-21T00:00:00.000Z' } });
  const text = await popupImport(storage, bigCart({ rowPatch: n => (n === 57 ? { extra: STATE_WORD } : {}) }));
  assert.doesNotMatch(text, /적용하지 않았습니다|저장되지 않음/, text);
  const items = storage.data.draft.items.filter(i => i.source === MALL);
  const products = items.filter(i => !i.shipping && i.selected !== false && !i.excluded);
  assert.deepEqual(products.map(i => i.name).sort(), [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110].map(n => `[합성] 상품 ${n}`).sort());
  assert.ok(!storage.data.draft.importStatus?.[MALL] || storage.data.draft.importStatus[MALL].state !== 'incomplete', 'incomplete 기록 없음');
  const { files, grandTotal } = await excel(storage);
  assert.equal(files.length, 1);
  const rows = files[0].rows.slice(1);
  const productRows = rows.filter(r => r[0] !== '배송비');
  const expectSum = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110].reduce((s, n) => s + priceOf(n), 0);
  assert.equal(productRows.reduce((s, r) => s + r[3] * r[4], 0), expectSum, 'Excel 상품 금액 합계(나누어떨어지지 않는 품목은 2행 분할로 정확)');
  assert.equal(productRows.reduce((s, r) => s + r[3], 0), [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110].reduce((s, n) => s + (n % 3) + 1, 0), 'Excel 수량 합계');
  const shipRows = rows.filter(r => r[0] === '배송비');
  assert.equal(shipRows.length, 6, '선택 상품이 있는 유료 묶음 6개');
  assert.ok(shipRows.every(r => r[3] === 1 && r[4] === 3000));
  assert.equal(grandTotal, `${(expectSum + 6 * 3000).toLocaleString('ko-KR')}원`, '편집기 합계 = Excel 합계');
});

test('V123-E2 체크된 줄을 읽지 못하면 v1.2.2 와 같이 아무것도 저장하지 않음(incomplete 기록)', async () => {
  const storage = createStorage({ draft: { items: [], updatedAt: '2026-12-21T00:00:00.000Z' } });
  const text = await popupImport(storage, bigCart({ rowPatch: n => (n === 60 ? { extra: STATE_WORD } : {}) }));
  assert.match(text, /적용하지 않았습니다/, text);
  assert.equal(storage.data.draft.items.length, 0);
  assert.equal(storage.data.draft.importStatus?.[MALL]?.state, 'incomplete');
});

test('V123-E3 (Codex L1) 이전에 저장한 품목의 줄이 다음 가져오기에서 체크 해제 + 판독 불가 → 그 품목은 삭제·변경 없이 removal-unconfirmed 확인(S1)으로 보존', async () => {
  const storage = createStorage({ draft: { items: [], updatedAt: '2026-12-21T00:00:00.000Z' } });
  const base = Date.now() - 10 * 60000;
  const importAt = async (html, k) => {
    const ex = e(html);
    ex.extractedAt = new Date(base + k * 2000).toISOString();
    const popup = await openPopup(storage, { ok: true, ...ex }, { url: GM_URL });
    const text = await popup.importCart(8000);
    popup.close();
    await settle(storage);
    return text;
  };
  const first = await importAt(bigCart({ checked: n => n === 57 || n === 60 }), 1);
  assert.match(first, /저장했습니다/, first);
  const target = storage.data.draft.items.find(i => i.source === MALL && !i.shipping && i.origin?.product === 'goodscode:3057');
  assert.ok(target, '전제: 57번 품목 저장');
  const before = JSON.parse(JSON.stringify(target));
  await importAt(bigCart({ checked: n => n === 60, rowPatch: n => (n === 57 ? { extra: STATE_WORD } : {}) }), 2);
  const after = storage.data.draft.items.find(i => i.id === target.id);
  assert.ok(after, '삭제 없음');
  assert.deepEqual([after.name, after.quantity, after.totalPrice], [before.name, before.quantity, before.totalPrice], '값 변경 없음');
  assert.notEqual(storage.data.draft.importStatus?.[MALL]?.state, 'incomplete', '두 번째 가져오기는 incomplete 아님');
  const groups = Object.entries(storage.data.draft.openIdentityReviews || {}).flatMap(([id, p]) => {
    const d = storage.data[`draftIdentityReview:${id}:${p?.gen}`] || {};
    return d.groups || [d];
  });
  const removal = groups.filter(g => g.reason === 'removal-unconfirmed');
  assert.equal(removal.length, 1, JSON.stringify(groups.map(g => g.reason)));
  assert.ok(removal[0].candidates.some(c => (c.itemId ?? c.id) === target.id), '57번 품목이 확인 대상');
});
