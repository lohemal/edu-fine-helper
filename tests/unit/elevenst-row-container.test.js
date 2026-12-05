// 11번가 실제 행 컨테이너(li.s_cart_prd) — G0 사용자 점검(2026-12-04) 근거의 재현·대조 시험.
//  G0 확인값(개수만): li.s_cart_prd 7 · 그 안 상품 링크 7 · 그 안 금액 요소 7 · 수량 입력란 7 · 상품 링크(name·data-log-body) 7 · 줄 번호 링크 10 ·
//   .prd_item 0 · div.c_order_count3 7(수량 하위 영역 — 안에 상품 링크·금액 없음) · 판매자 5 · 하위 상품 목록·품절 없음.
//  실제 DOM 구조 확인: li.s_cart_prd > div.c_order_prd_row > div.c_order_prd > (상품명·옵션·수량 영역). 아래 DOM 은 이 근거만 반영한 합성 DOM 이다
//  (상품명·가격·판매자 키는 합성 값, 실제 장바구니 데이터 미사용). 실제 11번가 DOM 전체 동작은 미검증.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, extractFixture, ELEVENST } = require('./helpers/dom');
const { createStorage, openPopup, openEditor, seedDraft, sleep } = require('./helpers/editor-page');

const page = body => `<!doctype html><html lang="ko"><body><div class="s_cart">${body}</div></body></html>`;
const productsOf = result => result.items.filter(item => item.name !== '배송비');
const e = html => extract(html, ELEVENST);

// 실제 구조를 반영한 합성 행. extraAnchor: 상품 링크가 아닌 줄 번호 링크(삭제 등) — 줄 번호 링크 10 vs 상품 7 재현용.
function row({ seq, product, name, price, seller, extraAnchor = false, qty = 1, omit = {}, hidden = false, cls = 's_cart_prd' }) {
  return `<li class="${cls}"${hidden ? ' style="display:none"' : ''}><div class="c_order_prd_row"><div class="c_order_prd">
      <input type="checkbox" checked>
      ${omit.link ? `<div class="prd_name">${name}</div>` : `<div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='{"basket_sequence":"${seq}","content_name":"${name}"}'>${name}</a></div>`}
      <div class="c_order_count3">${omit.qty ? '' : `<input class="input_count_modify" name="qty_${seq}" value="${qty}" data-log-body='{"basket_sequence":"${seq}","order_quantity":"${qty}"}'>`}</div>
      ${omit.price ? '' : `<div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div>`}
      ${extraAnchor ? `<a href="#" class="btn_del" data-log-body='{"basket_sequence":"${seq}"}'>삭제</a>` : ''}
    </div></div></li>`;
}
const seller = (key, rows, fee = '2,500원') => `<div class="s_cart_seller"><ul>${rows.join('')}</ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${key}">${fee}</span></div></div>`;
// 시험 전제 보정(2026-12-05 사용자 승인 A군): 실제 11번가처럼 판매자 영역마다 행 밖 판매자 합계(.total_price) 1개 — 기대값·안전 단언 무변경 — cart() 전용(seller() 를 직접 쓰는 다른 시험은 무변경)
const sellerT = (key, rows, fee = '2,500원') => `<div class="s_cart_seller"><ul>${rows.join('')}</ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${key}">${fee}</span></div><div class="seller_sum"><span class="total_price"><i class="number">99,999</i>원</span></div></div>`;
// 판매자 5 · 상품 7 · 줄 번호 링크 10(상품 링크 7 + 비상품 3)
const ROWS = [
  { seq: 11, product: 9101, name: '[합성] 연필', price: '1,100', seller: 'sa', extraAnchor: true },
  { seq: 12, product: 9102, name: '[합성] 지우개', price: '1,200', seller: 'sa' },
  { seq: 21, product: 9201, name: '[합성] 공책', price: '2,100', seller: 'sb', extraAnchor: true },
  { seq: 31, product: 9301, name: '[합성] 풀', price: '3,100', seller: 'sc' },
  { seq: 32, product: 9302, name: '[합성] 가위', price: '3,200', seller: 'sc', extraAnchor: true },
  { seq: 41, product: 9401, name: '[합성] 자', price: '4,100', seller: 'sd' },
  { seq: 51, product: 9501, name: '[합성] 색종이', price: '5,100', seller: 'se' }
];
const cart = (rows = ROWS, wrap = list => list) => page(wrap(['sa', 'sb', 'sc', 'sd', 'se']
  .map(key => sellerT(key, rows.filter(r => r.seller === key).map(row)))).join(''));

test('ROW-11ST 정상: li.s_cart_prd 7행 — 7품목 독립 판독, 행 근거 quantity-controls, complete:true', () => {
  const result = e(cart());
  const products = productsOf(result);
  assert.equal(products.length, 7);
  assert.equal(result.coverage.rowContainers, 7, '행 컨테이너 수');
  assert.equal(result.coverage.rowEvidence, 'quantity-controls');
  assert.equal(result.coverage.mergedCards, 0);
  assert.deepEqual(result.coverage.unread, []);
  assert.equal(result.coverage.complete, true);
});
test('ROW-11ST 결속: 품목마다 자기 행의 링크·수량·금액·판매자·줄 번호(서로 섞이지 않음)', () => {
  const products = productsOf(e(cart()));
  for (const spec of ROWS) {
    const item = products.find(p => p.origin.product === `products:${spec.product}`);
    assert.ok(item, `${spec.name} 없음`);
    assert.equal(item.name, spec.name);
    assert.equal(item.totalPrice, Number(spec.price.replace(/,/g, '')), `${spec.name} 금액 결속`);
    assert.equal(item.quantity, 1);
    assert.equal(item.sellerKey, spec.seller, `${spec.name} 판매자 결속`);
    assert.equal(item.origin.line, `basket:${spec.seq}`, `${spec.name} 줄 번호`);
  }
  assert.equal(new Set(products.map(p => p.origin.line)).size, 7, '줄 번호 중복');
});
test('ROW-11ST 판매자 5·상품 7: 판매자 묶음을 행으로 보지 않고, 판매자 키 5개·배송비 묶음 5개', () => {
  const result = e(cart());
  assert.equal(new Set(productsOf(result).map(p => p.sellerKey)).size, 5);
  assert.equal(result.shippingGroups.length, 5);
  assert.equal(result.coverage.rowContainers, 7, '판매자 묶음이 행으로 세어짐');
});
test('ROW-11ST 줄 번호 링크 10(상품 7 + 비상품 3)은 품목 중복·누락을 만들지 않는다', () => {
  const html = cart();
  assert.equal((html.match(/basket_sequence/g) || []).length >= 10, true, '전제: 줄 번호 표기 다수');
  const result = e(html);
  assert.equal(productsOf(result).length, 7);
  assert.equal(result.coverage.complete, true);
});
test('ROW-11ST 줄 번호 충돌: 서로 다른 두 행이 같은 basket_sequence 면 완전 판독 아님(병합으로 조용히 누락 금지)', () => {
  const rows = ROWS.map((r, i) => (i === 1 ? { ...r, seq: 11 } : r));
  const result = e(cart(rows));
  assert.equal(result.coverage.complete, false);
});
for (const [label, omit] of [['링크 누락', { link: true }], ['수량 누락', { qty: true }], ['금액 누락', { price: true }]]) {
  test(`ROW-11ST 일부 누락(${label}): 한 행이 불완전하면 complete:false`, () => {
    const rows = ROWS.map((r, i) => (i === 3 ? { ...r, omit } : r));
    const result = e(cart(rows));
    assert.equal(result.coverage.complete, false, JSON.stringify(result.coverage.unread));
  });
}
test('ROW-11ST 중첩: 행 컨테이너 안에 행 컨테이너가 있으면 complete:false', () => {
  const nested = page(seller('sa', [`<li class="s_cart_prd"><ul>${row(ROWS[0])}${row(ROWS[1])}</ul></li>`]) + ['sb', 'sc', 'sd', 'se'].map(key => seller(key, ROWS.filter(r => r.seller === key).map(row))).join(''));
  const result = e(nested);
  assert.equal(result.coverage.complete, false);
});
test('ROW-11ST 숨김 행: 상품 링크가 든 숨김 행이 있으면 complete:false(숨김 행을 조용히 빼지 않음)', () => {
  const rows = [...ROWS, { seq: 61, product: 9601, name: '[합성] 숨김', price: '6,100', seller: 'se', hidden: true }];
  const result = e(cart(rows));
  assert.equal(result.coverage.complete, false, JSON.stringify(result.coverage.unread));
});
test('ROW-11ST 수량 하위 영역만 행으로 오인 금지: 행 컨테이너가 품목 영역을 감싸지 않으면(수량 칸만 감쌈) complete:false', () => {
  // 행 컨테이너 class 가 수량 영역에만 붙은 구조(G0 에서 c_order_count3 가 그런 영역이었음)
  const html = page(['sa', 'sb', 'sc', 'sd', 'se'].map(key => seller(key, ROWS.filter(r => r.seller === key).map(r => row(r)
    .replace('<li class="s_cart_prd">', '<li class="row_x">').replace('<div class="c_order_count3">', '<div class="c_order_count3"><div class="prd_item">').replace(/(<input class="input_count_modify"[^>]*>)/, '$1</div>')))).join(''));
  const result = e(html);
  // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): 행 = 링크의 가장 가까운 행 컨테이너 — 수량 칸만 감싼 .prd_item 은 링크를 품지 않아 행이 아니고 링크는 행 밖 → 품목 0
  assert.equal(productsOf(result).length, 0, '행 밖 링크를 품목으로 만듦');
  assert.ok(result.coverage.unread.some(entry => entry.reason === '품목 영역으로 읽지 못한 링크'), '행 밖 링크 unread 없음');
  assert.equal(result.coverage.rowEvidence, 'insufficient');
  assert.equal(result.coverage.complete, false, '수량 칸만 감싼 컨테이너로 완전 판독 허용');
});
test('ROW-11ST 기존 .prd_item 합성 fixture 호환: E03 는 기존과 같이 complete:true', () => {
  const result = extractFixture('elevenst-E03-multi-seller.html', ELEVENST);
  assert.equal(result.coverage.complete, true);
  assert.equal(result.coverage.rowEvidence, 'quantity-controls');
});
test('ROW-11ST S3·Excel: 일부 판독(수량 누락 행)은 S3 로 목록 무변경·Excel 차단, 정상 판독은 품목 저장', async () => {
  const broken = e(cart(ROWS.map((r, i) => (i === 2 ? { ...r, omit: { qty: true } } : r))));
  assert.equal(broken.coverage.complete, false, '전제');
  const storage = createStorage(seedDraft([]));
  const popup = await openPopup(storage, { ok: true, ...broken }, ELEVENST);
  await popup.importCart();
  assert.equal(storage.data.draft.importStatus?.['11번가']?.state, 'incomplete', 'S3 아님');
  assert.equal((storage.data.draft.items || []).length, 0, 'S3 인데 목록이 바뀜');
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, 'S3 인데 Excel 생성');
  editor.close();
  const okStorage = createStorage(seedDraft([]));
  const okPopup = await openPopup(okStorage, { ok: true, ...e(cart()) }, ELEVENST);
  await okPopup.importCart();
  assert.equal(okStorage.data.draft.importStatus?.['11번가'], undefined, '정상 판독인데 S3');
  assert.equal(productsOf({ items: okStorage.data.draft.items }).length, 7, '정상 판독 품목 저장');
});
