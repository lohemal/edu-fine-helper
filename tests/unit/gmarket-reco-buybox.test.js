// G마켓 주문 항목 직속 추천 buybox("같은 상품 중 배송비 포함 최저가!") — 학교 PC 실측(gm-diag-5.3, 2026-12-07, 사용자 승인 결정 1·2) 재현·반례 시험.
//  실측 구조(묶음 5·25·30·39·52 공통, 익명 class 는 기대지 않음):
//   li.order--idx > [div.item, div.section.box__buybox]
//   div.section.box__buybox > div.box__buybox-item > [span.text__title > strong, a.link__item-info(goodscode) > [div.box__item-image, div.box__price]]
//                           > button.button__cart > span.text ('옵션선택' | '장바구니 담기'(추가 익명 class))
//  v1.2.1 은 추천 링크(goodscode)를 장바구니 제어로 보아 그 주문 항목 전체를 unread → 가져오기 전체 incomplete(실제 원인).
//  기대: 알려진 추천 구조와 정확히 같을 때만 그 영역을 상품이 아닌 영역으로 무시, 그 밖(위치·제어·링크·버튼·구조 차이)은 기존처럼 unread.
//  버튼 type 속성은 실측으로 확인되지 않아 조건에 쓰지 않는다(추출기는 클릭하지 않음 — 판정은 문구·선택 상태 속성·구조로만).
//  상품명·코드·가격은 합성값.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, productsOf, shippingOf } = require('./helpers/dom');
const { createStorage, openPopup, openEditor, waitFor } = require('./helpers/editor-page');
const { standardCart, page, P, GM_URL } = require('./helpers/gmarket-real-cart');

const e = html => extract(html, { url: GM_URL });
const unreadOf = result => JSON.stringify(result.coverage.unread);

// 실측 구조 그대로의 합성 추천 영역. opt 로 반례를 만든다.
function reco(opt = {}) {
  const code = opt.code ?? '8801';
  const title = opt.title ?? '<strong>같은 상품 중 배송비 포함 최저가!</strong>';
  const price = opt.price ?? '<strong class="text__price">23,310</strong>원';
  const link = opt.link ?? `<a class="link__item-info" href="https://item.gmarket.co.kr/Item?goodscode=${code}"><div class="box__item-image"><img src="data:," alt=""></div><div class="box__price">${price}</div>${opt.inLink || ''}</a>`;
  const button = opt.button ?? (opt.cart
    ? '<button class="button__cart c11"><span class="text">장바구니 담기</span></button>'
    : '<button class="button__cart"><span class="text">옵션선택</span></button>');
  return `<div class="${opt.boxClass ?? 'section box__buybox'}"><div class="box__buybox-item"><span class="text__title">${title}</span>${link}${opt.inItem || ''}</div>${button}${opt.inBox || ''}</div>`;
}
const withReco = (html, opt) => standardCart({ 3: { orders: [{ rows: [P.g4], buybox: html ?? reco(opt) }] } });

// ---------------------------------------------------------------- R1·R2 기본
test('RB-R1 선택 상품 주문 항목에 실측 추천 buybox(옵션선택·장바구니 담기, 가격 strong 두 형태) → complete, 그 상품 selected:true 포함, 추천 상품은 품목 아님', () => {
  for (const [tag, opt] of [['옵션선택', {}], ['장바구니 담기', { cart: true }], ['가격 text__value', { price: '<strong class="text__value">23,310원</strong>' }]]) {
    const result = e(withReco(null, opt));
    assert.equal(result.coverage.complete, true, `${tag}: ${unreadOf(result)}`);
    const products = productsOf(result);
    assert.equal(products.length, 8, tag);
    const glue = products.find(item => item.origin.product === 'goodscode:1004');
    assert.deepEqual([glue.selected, glue.totalPrice, glue.quantity], [true, 15460, 3], tag);
    assert.ok(!products.some(item => item.origin.product === 'goodscode:8801' || item.totalPrice === 23310), `${tag}: 추천 상품이 품목이 됨`);
    assert.deepEqual(shippingOf(result).map(item => [item.shipping.status, item.totalPrice]), [['paid', 3500], ['paid', 3500], ['paid', 3000], ['paid', 3300]], tag);
  }
});

test('RB-R2 미선택 상품 주문 항목에 실측 추천 buybox → complete, 그 상품 selected:false 로 판독(삭제·누락 없음)', () => {
  for (const opt of [{}, { cart: true }]) {
    const result = e(standardCart({ 3: { orders: [{ rows: [P.g4], buybox: reco(opt), checked: false }] } }));
    assert.equal(result.coverage.complete, true, unreadOf(result));
    const glue = productsOf(result).find(item => item.origin.product === 'goodscode:1004');
    assert.ok(glue, '미선택 상품 누락');
    assert.equal(glue.selected, false);
    assert.equal(productsOf(result).length, 8);
  }
});

// ---------------------------------------------------------------- R3·R4 학교 PC 재현(묶음 52, 줄 79, 추천 5곳)
// 선택: 묶음 1(2줄, 무료) · 묶음 5(추천, 45,310, 유료 3,000) · 묶음 10(유료 3,000) · 묶음 15(무료) → 상품 5행 319,200 + 배송비 2행 6,000 = 325,200
//  나머지 묶음은 체크 해제. 추천: 묶음 5·39·52 옵션선택, 25·30 장바구니 담기.
function schoolCart() {
  const RECO = { 5: {}, 25: { cart: true }, 30: { cart: true }, 39: {}, 52: {} };
  const baskets = [];
  let rowsLeft = 79;
  for (let n = 1; n <= 52; n++) {
    const code = String(2000 + n);
    let rows;
    let checked = false;
    let fee = { kind: 'free' };
    if (n === 1) { rows = [{ code, name: `[합성] 선택 ${n}`, qty: 1, price: 100000, opts: [['색상', '빨강']] }, { code, name: `[합성] 선택 ${n}`, qty: 1, price: 73890, opts: [['색상', '파랑']] }]; checked = true; }
    else if (n === 5) { rows = [{ code, name: '[합성] 추천 있는 선택 상품', qty: 1, price: 45310, opts: null }]; checked = true; fee = { kind: 'paid', amount: 3000 }; }
    else if (n === 10) { rows = [{ code, name: `[합성] 선택 ${n}`, qty: 1, price: 60000, opts: null }]; checked = true; fee = { kind: 'paid', amount: 3000 }; }
    else if (n === 15) { rows = [{ code, name: `[합성] 선택 ${n}`, qty: 1, price: 40000, opts: null }]; checked = true; }
    else {
      const count = n <= 30 ? 2 : 1; // 남은 줄 수를 79 에 맞춘다
      rows = Array.from({ length: count }, (_, k) => ({ code, name: `[합성] 미선택 ${n}`, qty: 1, price: 1000 * n + k, opts: count > 1 ? [['구분', `${k + 1}`]] : null }));
      if (n % 7 === 0) fee = { kind: 'paid', amount: 2500 };
    }
    rowsLeft -= rows.length;
    baskets.push({ orders: [{ rows, checked, buybox: RECO[n] ? reco({ ...RECO[n], code: String(8800 + n) }) : false }], fee });
  }
  assert.equal(rowsLeft, 0, '합성 장바구니 줄 수 79');
  return page({ baskets });
}

test('RB-R3 학교 PC 재현: 묶음 52·줄 79·추천 5곳(선택 1·미선택 4) → unread 0, 선택 상품 5행 319,200 + 유료 배송비 2행 6,000 = 325,200', () => {
  const result = e(schoolCart());
  assert.equal(result.coverage.complete, true, unreadOf(result));
  assert.deepEqual(result.coverage.unread, []);
  const products = productsOf(result);
  assert.equal(products.length, 79, '줄 79 모두 판독');
  const selected = products.filter(item => item.selected);
  assert.equal(selected.length, 5);
  assert.equal(selected.reduce((sum, item) => sum + item.totalPrice, 0), 319200);
  assert.ok(selected.some(item => item.totalPrice === 45310), '추천 buybox 가 있는 선택 상품(45,310) 누락');
  assert.ok(!products.some(item => /^goodscode:88\d\d$/.test(item.origin.product) || item.totalPrice === 23310), '추천 상품이 품목이 됨');
  const fees = shippingOf(result).filter(item => item.selected);
  assert.deepEqual(fees.map(item => [item.shipping.status, item.totalPrice]), [['paid', 3000], ['paid', 3000]]);
  assert.equal(selected.reduce((s, i) => s + i.totalPrice, 0) + fees.reduce((s, i) => s + i.totalPrice, 0), 325200);
});

const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0, 8000);
test('RB-R4 학교 PC 재현 장바구니를 실제 팝업으로 가져오기 → 저장, 실패 기록 없음, 선택 7행·Excel 7행·합계 325,200', async () => {
  const storage = createStorage({ draft: { items: [], updatedAt: '2026-12-07T00:00:00.000Z' } });
  const ex = e(schoolCart());
  ex.extractedAt = new Date(Date.now() - 60000).toISOString();
  const popup = await openPopup(storage, { ok: true, ...ex }, { url: GM_URL });
  const text = await popup.importCart(8000);
  popup.close();
  await settle(storage);
  assert.doesNotMatch(text, /적용하지 않았습니다|저장되지 않음/, text);
  const draft = storage.data.draft;
  assert.deepEqual(draft.importWarnings || [], [], '실패 기록이 생김');
  const items = (draft.items || []).filter(item => item.source === 'G마켓');
  const selected = items.filter(item => item.selected !== false);
  assert.equal(selected.length, 7, `선택 행 ${selected.length}`);
  assert.equal(selected.reduce((sum, item) => sum + item.totalPrice, 0), 325200);
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await waitFor(() => editor.$('exportDialog').open || editor.calls.files.length > 0, 3000);
  if (editor.$('exportDialog').open) editor.click(editor.$('exportAnyway'));
  await waitFor(() => editor.calls.files.length > 0, 3000);
  const rows = editor.calls.files[0].rows.slice(1);
  editor.close();
  assert.equal(rows.length, 7, 'Excel 행: 상품 5 + 유료 배송비 2');
  assert.equal(rows.reduce((sum, r) => sum + r[3] * r[4], 0), 325200);
});

// ---------------------------------------------------------------- 반례: 알려진 추천 구조가 아니면 기존처럼 그 주문 항목 unread
const BAD = {
  // 위치
  'div.item 안': () => standardCart({ 3: { orders: [{ rows: [P.g4], itemExtra: reco() }] } }),
  '감싼 요소 안': () => withReco(`<div class="c9">${reco()}</div>`),
    'div.item 앞': () => { const h = withReco(null, {}).replace(reco(), ''); const at = h.lastIndexOf('<li class="order--idx">', h.indexOf('goodscode=1004')) + '<li class="order--idx">'.length; return h.slice(0, at) + reco() + h.slice(at); },
  '한 주문에 2개': () => withReco(reco() + reco({ cart: true })),
  // 주문용 제어 혼입
  '수량 입력란': () => withReco(null, { inItem: '<input class="item_qty_count" type="text" value="1">' }),
  '체크박스': () => withReco(null, { inBox: '<input type="checkbox">' }),
  'role=checkbox': () => withReco(null, { inItem: '<span role="checkbox" aria-checked="false"></span>' }),
  'aria-pressed 버튼': () => withReco(null, { button: '<button class="button__cart" aria-pressed="false"><span class="text">옵션선택</span></button>' }),
  'select': () => withReco(null, { inItem: '<select><option>1</option></select>' }),
  'dl.unit--item': () => withReco(null, { inItem: '<dl class="unit--item"><dd class="unit--item_desc"></dd></dl>' }),
  'dd.unit--item_desc': () => withReco(null, { inLink: '<dd class="unit--item_desc"></dd>' }),
  'div.item_check': () => withReco(null, { inItem: '<div class="item_check"></div>' }),
  'span.item_name': () => withReco(null, { inLink: '<span class="item_name">[합성] 추천</span>' }),
  // 링크
  '상품 링크 2개': () => withReco(null, { inItem: '<a href="https://item.gmarket.co.kr/Item?goodscode=8802">[합성]</a>' }),
  '링크 클래스 다름': () => withReco(null, { link: '<a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=8801"><div class="box__item-image"></div><div class="box__price"></div></a>' }),
  // 버튼·구조
  '허용 안 된 버튼 문구': () => withReco(null, { button: '<button class="button__cart"><span class="text">바로 구매</span></button>' }),
  '버튼 2개': () => withReco(null, { inBox: '<button class="button__cart"><span class="text">옵션선택</span></button>' }),
  '버튼 없음': () => withReco(null, { button: '' }),
  '버튼 클래스 다름': () => withReco(null, { button: '<button class="button__buy"><span class="text">옵션선택</span></button>' }),
  '제목 문구 다름': () => withReco(null, { title: '<strong>[합성] 함께 사면 좋은 상품</strong>' }),
  '제목 strong 없음': () => withReco(null, { title: '같은 상품 중 배송비 포함 최저가!' }),
  'buybox 클래스 section 없음': () => withReco(null, { boxClass: 'box__buybox' }),
  '추천 영역에 처음 보는 자식': () => withReco(null, { inBox: '<div class="c12"><a href="https://item.gmarket.co.kr/Item?goodscode=8803">[합성]</a></div>' }),
  '링크 안 자식 추가': () => withReco(null, { inLink: '<div class="c13"></div>' })
};
test('RB-C 반례: 위치·주문용 제어·링크·버튼·구조가 실측과 다르면 그 주문 항목 unread(complete:false), 그 줄·추천 상품 모두 품목 아님', () => {
  for (const [tag, make] of Object.entries(BAD)) {
    const html = make();
    assert.ok(html.includes('box__buybox') || tag === 'div.item 안', `${tag}: 반례 생성 실패`);
    const result = e(html);
    assert.equal(result.coverage.complete, false, `${tag}: complete 가 됨`);
    assert.ok(result.coverage.unread.some(u => u.reason === '장바구니 제어가 든 buybox 영역이 있는 주문 항목'), `${tag}: 추천 구조 판정이 아닌 다른 사유로만 막힘 ${unreadOf(result)}`);
    assert.ok(!productsOf(result).some(item => /^goodscode:88\d\d$/.test(item.origin.product)), `${tag}: 추천 상품이 품목이 됨`);
    assert.ok(!productsOf(result).some(item => item.origin.product === 'goodscode:1004' && item.selected), `${tag}: unread 주문의 줄이 선택 품목이 됨`);
  }
});

test('RB-C2 추천 링크가 실제 줄과 같은 상품 코드여도 중복 품목·썸네일 혼동 없음(추천 영역 안 링크는 상품으로 읽지 않음)', () => {
  const result = e(withReco(null, { code: '1004' }));
  assert.equal(result.coverage.complete, true, unreadOf(result));
  assert.equal(productsOf(result).filter(item => item.origin.product === 'goodscode:1004').length, 1);
  assert.equal(productsOf(result).length, 8);
});

test('RB-C3 기존 규칙 4 유지: 단순 상품 링크 buybox·제어 buybox 는 incomplete, 장바구니 제어가 없는 buybox(상품 코드 없는 링크 포함)는 지금처럼 무시', () => {
  const noCode = e(withReco(null, { link: '<a class="link__item-info" href="https://item.gmarket.co.kr/Item"><div class="box__item-image"></div><div class="box__price"></div></a>' }));
  assert.equal(noCode.coverage.complete, true, unreadOf(noCode));
  assert.equal(productsOf(noCode).length, 8);
  const link = e(withReco('<div class="section box__buybox"><a href="https://item.gmarket.co.kr/Item?goodscode=9999">[합성] 다른 상품</a></div>'));
  assert.equal(link.coverage.complete, false);
  const controls = e(standardCart({ 3: { orders: [{ rows: [P.g4], buybox: 'controls' }] } }));
  assert.equal(controls.coverage.complete, false);
});

// ---------------------------------------------------------------- RB-N 실제 주문 항목 구조 [안내 영역, div.item, 추천 buybox] (개발 계정 실제 Chrome gm-diag-5.3, 2026-12-07)
//  실측: li.order--idx 직속 자식 [div(익명 class, 금액·'이상' 문구, 제어·링크 없음), div.item, div.section.box__buybox].
//  수정(b516574)은 이미 통과 — 정상 장바구니를 막는 엄격화(직속 자식 전체 일치 등)를 막는 회귀 고정. 추출기 코드 변경 없음.
const NOTICE = '<div class="c4 c5"><span class="c6">[합성] 2개 이상</span> <span class="c7">구매 시 개당 1,000원 할인 (최대 3,000원)</span></div>';
function noticeOrder(notice, tail = '') {
  const html = withReco(reco() + tail);
  const head = '<li class="order--idx">';
  const at = html.lastIndexOf(head, html.indexOf('goodscode=1004')) + head.length;
  return notice ? html.slice(0, at) + notice + html.slice(at) : html;
}
test('RB-N [안내 영역(금액·이상 문구, 제어 없음), 상품, 추천] 정상 → complete, 상품 선택 판독, 추천 제외; 안내 영역에 버튼·상품 링크 → incomplete', () => {
  const ok = e(noticeOrder(NOTICE));
  assert.equal(ok.coverage.complete, true, unreadOf(ok));
  const products = productsOf(ok);
  assert.equal(products.length, 8);
  const glue = products.find(item => item.origin.product === 'goodscode:1004');
  assert.deepEqual([glue.selected, glue.totalPrice, glue.quantity], [true, 15460, 3]);
  assert.ok(!products.some(item => item.origin.product === 'goodscode:8801' || item.totalPrice === 23310 || item.totalPrice === 1000), '추천·안내 금액이 품목이 됨');
  // [상품, 추천, 안내] 순서도 정상
  const after = e(noticeOrder('', NOTICE));
  assert.equal(after.coverage.complete, true, unreadOf(after));
  assert.equal(productsOf(after).length, 8);
  // 안내 영역에 주문 제어가 섞이면 기존 규칙대로 그 주문 항목 unread
  for (const [tag, notice] of [
    ['버튼', '<div class="c4 c5">[합성] 2개 이상 구매 시 할인 <button type="button">쿠폰 받기</button></div>'],
    ['상품 링크', '<div class="c4 c5"><a href="https://item.gmarket.co.kr/Item?goodscode=8809">[합성] 2개 이상 구매 시 할인</a></div>'],
    ['수량 입력란', '<div class="c4 c5">[합성] 2개 이상 <input class="item_qty_count" type="text" value="1"></div>']
  ]) {
    const bad = e(noticeOrder(notice));
    assert.equal(bad.coverage.complete, false, `${tag}: complete 가 됨`);
    assert.ok(bad.coverage.unread.some(u => u.reason === '주문 항목 안에 처음 보는 제어 영역'), `${tag}: ${unreadOf(bad)}`);
    assert.ok(!productsOf(bad).some(item => item.origin.product === 'goodscode:1004' && item.selected), `${tag}: unread 주문의 줄이 선택 품목이 됨`);
  }
});
