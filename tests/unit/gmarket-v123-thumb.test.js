// v1.2.3 G마켓 썸네일 링크 구조 수정 시험(2026-12-21) — 실제 진단 gm-diag-8 구조 반영.
//  실측: div.item > div.item_img > a(goodscode = 그 항목 줄 코드) > [span > [img], img], 글자 없음, 숨김(표시 여부 무관).
//  v1.2.2 는 a 안 요소가 img 하나일 때만 썸네일로 인정해, 이 구조의 링크를 '정해진 경로 밖의 상품 구조'로 보고 전체 가져오기를 막았다.
//  수정: 정확히 [span > [img], img] 만 추가 인정. 그 밖 구조·코드 불일치는 그대로 차단. 상품명·코드·가격은 합성값.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, productsOf, shippingOf } = require('./helpers/dom');
const { createStorage, openPopup, openEditor, waitFor } = require('./helpers/editor-page');
const { page, GM_URL } = require('./helpers/gmarket-real-cart');

const e = html => extract(html, { url: GM_URL });
const OUTSIDE = '정해진 경로 밖의 상품 구조';
const RECO = '<div class="section box__buybox"><div class="box__buybox-item"><span class="text__title"><strong>같은 상품 중 배송비 포함 최저가!</strong></span><a class="link__item-info" href="https://item.gmarket.co.kr/Item?goodscode=8801"><div class="box__item-image"><img src="data:," alt=""></div><div class="box__price"><strong class="text__price">23,310</strong>원</div></a></div><button class="button__cart"><span class="text">옵션선택</span></button></div>';
const href = code => `https://item.gmarket.co.kr/Item?goodscode=${code}`;
// 실측 구조(숨김 포함)와 기존 구조
const WRAPPED = (code, inner = '<span class="c4"><img class="image" src="data:," alt=""></span><img src="data:," alt="">') => `<a class="c3" href="${href(code)}" style="display:none">${inner}</a>`;
const SIMPLE = code => `<a class="link__thumb" href="${href(code)}"><img src="data:," alt=""></a>`;
// 묶음 6 · 주문 항목 6 · 줄 9(실측 개수). 썸네일: 묶음 0·1·2·4 = 실측 구조, 3·5 = 기존 구조. 묶음 0 에 추천 buybox + 제어 없는 주문 항목 자식 div.
//  체크: 묶음 0(줄 2)·묶음 3(줄 1)·묶음 5(줄 1) = 선택 4.
const SPECS = [
  { code: '4100', rows: [['빨강', 2, 12000], ['파랑', 1, 6500]], checked: true, thumb: 'wrapped', reco: true, fee: 3000 },
  { code: '4200', rows: [[null, 1, 8900]], checked: false, thumb: 'wrapped', fee: 2500 },
  { code: '4300', rows: [['A4', 3, 15000], ['A5', 1, 4800]], checked: false, thumb: 'wrapped', fee: null },
  { code: '4400', rows: [[null, 4, 10000]], checked: true, thumb: 'simple', fee: 3000 },
  { code: '4500', rows: [['소', 1, 7700], ['대', 2, 19800]], checked: false, thumb: 'wrapped', fee: 3500 },
  { code: '4600', rows: [[null, 1, 33000]], checked: true, thumb: 'simple', fee: null }
];
function cart(over = {}) {
  const baskets = SPECS.map((s, i) => {
    const rows = s.rows.map(([opt, qty, price]) => ({ code: s.code, name: `[합성] 상품 ${s.code}`, qty, price, opts: opt ? [['옵션', opt]] : null }));
    const img = over.img?.[i] ?? (s.thumb === 'wrapped' ? WRAPPED(s.code) : SIMPLE(s.code));
    return { orders: [{ rows, checked: s.checked, img, ...(s.reco ? { buybox: RECO, orderExtra: '' } : {}) }], fee: s.fee ? { kind: 'paid', amount: s.fee } : { kind: 'free', text: '무료배송' } };
  });
  // 실측: 묶음 0 주문 항목 첫 자식이 제어 없는 div(div.c1.c2)
  return page({ baskets, summary: null }).replace('<li class="order--idx"><div class="item">', '<li class="order--idx"><div class="c1 c2"></div><div class="item">');
}
const unreadOf = r => r.coverage.unread.map(u => u.reason);

test('V123-T1 (실측 재현) 썸네일 a > [span > img, img] 4개 + 기존 구조 2개, 9줄 중 4줄 선택 → complete, 선택 4, 품명·수량·금액 그대로', () => {
  const result = e(cart());
  assert.equal(result.coverage.complete, true, JSON.stringify(unreadOf(result)));
  const products = productsOf(result);
  assert.equal(products.length, 9);
  const sel = products.filter(i => i.selected).map(i => [i.origin.product, i.optionText || '', i.quantity, i.totalPrice]);
  assert.deepEqual(sel, [['goodscode:4100', '옵션: 빨강', 2, 12000], ['goodscode:4100', '옵션: 파랑', 1, 6500], ['goodscode:4400', '', 4, 10000], ['goodscode:4600', '', 1, 33000]]);
  assert.ok(products.every(i => i.name === `[합성] 상품 ${i.origin.product.slice(10)}`));
});

test('V123-T2 배송비: 선택 상품이 있는 유료 묶음(0·3) 3,000원씩, 무료 묶음(5) 행 없음, 미선택 묶음은 선택 안 됨', () => {
  const ships = shippingOf(e(cart()));
  assert.deepEqual(ships.filter(s => s.selected).map(s => [s.shipping.status, s.totalPrice]), [['paid', 3000], ['paid', 3000]]);
  assert.ok(ships.filter(s => !s.selected).every(s => s.shipping.status === 'paid'));
});

test('V123-T3 썸네일 코드가 그 항목 줄 코드와 다르거나 코드가 유효하지 않으면 그대로 차단(경로 밖)', () => {
  for (const img of [WRAPPED('9999'), WRAPPED('bad%20code')]) {
    const result = e(cart({ img: { 1: img } }));
    assert.equal(result.coverage.complete, false);
    assert.deepEqual(unreadOf(result), [OUTSIDE]);
  }
});

test('V123-T4 관찰되지 않은 썸네일 링크 구조는 모두 그대로 차단 — 순서 반대·요소 추가·span 안 img 2개·글자·i 태그·버튼·링크 2개', () => {
  const variants = {
    reversed: WRAPPED('4200', '<img src="data:," alt=""><span class="c4"><img class="image" src="data:," alt=""></span>'),
    extraEl: WRAPPED('4200', '<span class="c4"><img class="image" src="data:," alt=""></span><img src="data:," alt=""><i></i>'),
    spanTwoImg: WRAPPED('4200', '<span class="c4"><img src="data:," alt=""><img src="data:," alt=""></span><img src="data:," alt="">'),
    text: WRAPPED('4200', '<span class="c4"><img class="image" src="data:," alt=""></span><img src="data:," alt="">[합성] 글자'),
    spanText: WRAPPED('4200', '<span class="c4">글자<img class="image" src="data:," alt=""></span><img src="data:," alt="">'),
    divInsteadOfSpan: WRAPPED('4200', '<div class="c4"><img class="image" src="data:," alt=""></div><img src="data:," alt="">'),
    spanOnly: WRAPPED('4200', '<span class="c4"><img class="image" src="data:," alt=""></span>'),
    withButton: `${WRAPPED('4200')}<button type="button">x</button>`,
    twoLinks: `${WRAPPED('4200')}${SIMPLE('4200')}`
  };
  for (const [name, img] of Object.entries(variants)) {
    const result = e(cart({ img: { 1: img } }));
    assert.equal(result.coverage.complete, false, name);
    assert.deepEqual(unreadOf(result), [OUTSIDE], name);
  }
});

test('V123-T5 기존 v1.2.3 규칙 유지: 미선택 판독 불가 줄은 제외, 선택 판독 불가 줄은 차단(실측 썸네일 구조에서도)', () => {
  const unchecked = e(cart().replace('<span class="item_name">[합성] 상품 4200</span>', '<span class="item_name">[합성] 상품 4200</span></a><span class="c9">일시품절</span><a>'));
  // 위 치환은 미선택 묶음 1 줄의 품명 링크 뒤에 상태 문구를 넣는다
  assert.equal(unchecked.coverage.complete, true, JSON.stringify(unreadOf(unchecked)));
  assert.deepEqual(unchecked.coverage.excluded, [{ reason: 'unchecked-unread' }]);
  const checked = e(cart().replace('<span class="item_name">[합성] 상품 4400</span>', '<span class="item_name">[합성] 상품 4400</span></a><span class="c9">일시품절</span><a>'));
  assert.equal(checked.coverage.complete, false);
});

// ---------------------------------------------------------------- 실제 팝업 → 조정자 → 편집기·Excel
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0, 8000);
test('V123-T6 (실측 재현 경로) 팝업 가져오기 → 선택 4 상품 + 배송비 2 저장, Excel 행·수량·금액 합계 정확', async () => {
  const storage = createStorage({ draft: { items: [], updatedAt: '2026-12-21T00:00:00.000Z' } });
  const ex = e(cart());
  ex.extractedAt = new Date(Date.now() - 60000).toISOString();
  const popup = await openPopup(storage, { ok: true, ...ex }, { url: GM_URL });
  const text = await popup.importCart(8000);
  popup.close();
  await settle(storage);
  assert.match(text, /6개 품목을 저장했습니다/, text);
  const editor = await openEditor(storage);
  assert.equal(editor.$('grandTotal').textContent, `${(12000 + 6500 + 10000 + 33000 + 6000).toLocaleString('ko-KR')}원`);
  editor.click(editor.$('exportBtn'));
  await waitFor(() => editor.$('exportDialog').open || editor.calls.files.length > 0, 3000);
  if (editor.$('exportDialog').open) editor.click(editor.$('exportAnyway'));
  await waitFor(() => editor.calls.files.length > 0, 3000);
  const rows = editor.calls.files[0].rows.slice(1);
  editor.close();
  assert.equal(rows.reduce((s, r) => s + r[3] * r[4], 0), 12000 + 6500 + 10000 + 33000 + 6000, 'Excel 합계');
  assert.equal(rows.filter(r => r[0] !== '배송비').reduce((s, r) => s + r[3], 0), 2 + 1 + 4 + 1, 'Excel 상품 수량 합계');
  assert.deepEqual(rows.filter(r => r[0] === '배송비').map(r => [r[3], r[4]]), [[1, 3000], [1, 3000]]);
});
