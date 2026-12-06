// 실제 G마켓 장바구니 구조(사용자 읽기 전용 진단 gm-diag-1·2, 2026-12-06 — https://cart.gmarket.co.kr/ko/pc/cart/)를 반영한 합성 DOM 생성기.
//  상품명·코드·가격·판매자는 모두 합성값([합성] …). 익명화된 실제 class 토큰(c1~c7)은 의미 없는 자리표시로만 둔다(추출기는 기대지 않음).
//  계층: div#cart_list > ol.basket_list_group > li.cart--basket(판매자 묶음) > div.cart--basket_header·div.cart--basket_body·div.cart--basket_footer
//   body: wrapper(div.shipping--group 또는 이름 모를 div) > ul.order--list (+ 유료 묶음만 다음 형제 div.shipping--info)
//   ul.order--list > li.order--idx > div.item > div.item_check(체크박스 1) + div.item_img(썸네일 a[goodscode] > img 1) + div.item_info > dl.unit--item(옵션 줄마다 1)
//   (G1 실제 Chrome 진단 gm-diag-3.2·4.1: div.item 직속 자식 순서 [item_check, item_img, item_info], 썸네일 링크 goodscode = 그 항목 줄 goodscode, 화면에서 숨김)
//   footer: div.cart--basket--total > 상품금액 블록 · 아이콘 · div.discount · 아이콘 · div.delivery · 아이콘 · div.sub_total
//  페이지 주문 요약: li.benefit_item.list-item__delivery span.amount(배송비 합계).
let seq = 0;
const fmt = value => Number(value).toLocaleString('ko-KR');
const amountHtml = value => `<span class="box__format-amount"><strong class="text__value">${typeof value === 'number' ? fmt(value) : value}</strong><span class="text__unit">원</span></span>`;

// r = { code, name, qty, price(줄 합계 = 정가 표시), sale: { now, was } | null, opts: [[이름, 값], ...] | null, cls, soldout, hidden,
//       qtyValue(입력란 값 덮어쓰기), priceHtml(가격 영역 직접 지정), noName, noLink, extra(dl 안 추가 html), coupon(false 면 쿠폰 영역 없음) }
function row(r) {
  const id = `syn-desc-${++seq}`;
  const name = r.noName ? '' : `<span class="item_name">${r.name}</span>`;
  const desc = r.noLink ? `<dd class="unit--item_desc" id="${id}">${name}</dd>`
    : `<dd class="unit--item_desc" id="${id}"><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${r.code}">${name}</a></dd>`;
  const hide = r.hidden ? ' style="display:none"' : '';
  if (r.soldout) {
    return `<dl class="unit--item case_soldout c5"${hide}><dt class="for_a11y">상품정보</dt>${desc}<div class="section item_soldout"><strong>판매 종료</strong></div></dl>`;
  }
  const opts = r.opts ? `<div class="section item_option"><ul>${r.opts.map(([n, v]) => `<li>${n === null ? '' : `<span class="option_name">${n}</span>`}<span class="option_value">${v}</span></li>`).join('')}</ul></div>` : '';
  const qty = `<div class="section item_qty"><input class="item_qty_count" type="text" value="${r.qtyValue ?? r.qty ?? 1}"></div>`;
  const price = r.priceHtml ?? (r.sale
    ? `<div class="section item_price"><span class="format-price" role="deletion">${amountHtml(r.sale.was)}</span><span class="box__sale-amount" role="insertion"><strong class="text__value">${fmt(r.sale.now)}</strong><span class="text__unit">원</span></span></div>`
    : `<div class="section item_price"><span class="format-price">${amountHtml(r.price)}</span></div>`);
  // 쿠폰 영역은 모든 줄에 있다(실제). 쿠폰 금액(strong.text__value)은 가격이 아니다.
  const coupon = r.coupon === false ? '' : '<div class="section item_coupon"><button type="button" class="button__coupon" aria-pressed="false">쿠폰</button><span class="coupon_amount"><strong class="text__value">1,000</strong><span class="text__unit">원</span></span></div>';
  return `<dl class="unit--item${r.opts ? '' : ' case_nooption'} c5${r.cls ? ` ${r.cls}` : ''}"${hide}><dt class="for_a11y">상품정보</dt>${desc}${opts}${qty}${price}${coupon}${r.extra || ''}</dl>`;
}
// o = { rows, checked = true, buybox: false | true(무해) | 'controls' | html, orderExtra, itemExtra,
//       img(div.item_img 안 html 직접 지정 — 기본: 첫 줄 goodscode 썸네일 링크 1개, false 면 div.item_img 없음) }
const thumb = code => `<a class="link__thumb" href="https://item.gmarket.co.kr/Item?goodscode=${code}" style="width:0;height:0;overflow:hidden"><img src="data:," alt=""></a>`;
const HARMLESS_BUYBOX = '<div class="section box__buybox"><div class="box__buybox-item"><span class="text__title">[합성] 안내</span><div class="box__price"><strong class="text__price">500</strong>원</div><button type="button" class="button__buy">바로 구매</button></div></div>';
const CONTROL_BUYBOX = '<div class="section box__buybox"><div class="box__buybox-item"><span class="text__title">[합성] 함께 구매</span><input class="item_qty_count" type="text" value="1"><div class="box__price"><strong class="text__price">500</strong>원</div></div></div>';
function order(o) {
  const buybox = o.buybox === true ? HARMLESS_BUYBOX : o.buybox === 'controls' ? CONTROL_BUYBOX : (o.buybox || '');
  return `<li class="order--idx"><div class="item"><div class="item_check"><span class="input_custom"><input type="checkbox" class="input__checkbox"${o.checked === false ? '' : ' checked'}></span></div>`
    + `${o.img === false ? '' : `<div class="item_img">${o.img ?? thumb(o.rows[0]?.code)}</div>`}<div class="item_info">${o.rows.map(row).join('')}</div>${o.itemExtra || ''}</div>${buybox}${o.orderExtra || ''}</li>`;
}
// 묶음 footer 배송비 블록. fee = { kind: 'paid', amount, label = '배송비' } | { kind: 'free', label, text = '무료' } | { kind: 'none' } | { html }
function deliveryBlock(fee) {
  if (fee.html !== undefined) return fee.html;
  if (fee.kind === 'none') return '';
  if (fee.kind === 'free') return `<div class="c3 delivery"><span class="label">${fee.label || '배송비'}</span><strong class="price free">${fee.text || '무료'}</strong></div>`;
  return `<div class="c3 delivery"><span class="label">${fee.label || '배송비'}</span><span class="format-price">${amountHtml(fee.amount)}</span></div>`;
}
const icon = (cls, mark) => `<div class="c4"><i class="icon sprite__cart ${cls}"><span class="c2">${mark}</span></i></div>`;
// b = { orders, fee, info(본문 shipping--info 금액 — 기본: 유료면 fee 금액, 무료면 없음; null 이면 없음), extraInfo(두 번째 shipping--info 금액),
//       wrapper('group' 기본 | 'plain'), discount(음수 가능, 기본 0), products(상품금액 표시, 기본 = 줄 정가 합), extraDelivery(footer 배송비 블록 하나 더), extraList(두 번째 ul.order--list 주문들) }
function basket(b) {
  const fee = b.fee || { kind: 'free' };
  const infoAmount = b.info !== undefined ? b.info : fee.kind === 'paid' ? fee.amount : null;
  const info = amount => `<div class="shipping--info"><div class="delivery"><span class="text">배송비</span><span class="c1">${fmt(50000)}원 이상 무료</span><span class="format-price">${amountHtml(amount)}</span></div></div>`;
  const lists = `<ul class="order--list">${b.orders.map(order).join('')}</ul>${b.extraList ? `<ul class="order--list">${b.extraList.map(order).join('')}</ul>` : ''}`;
  const inner = `${lists}${infoAmount === null ? '' : info(infoAmount)}${b.extraInfo !== undefined ? info(b.extraInfo) : ''}`;
  const body = b.wrapper === 'plain' ? `<div class="c8">${inner}</div>` : `<div class="shipping--group">${inner}</div>`;
  const rows = b.orders.flatMap(o => o.rows).filter(r => !r.soldout);
  const productsAmount = b.products ?? rows.reduce((sum, r) => sum + (r.sale ? r.sale.was : r.price), 0);
  const saleTotal = rows.reduce((sum, r) => sum + (r.sale ? r.sale.now : r.price), 0);
  const discount = b.discount ?? saleTotal - productsAmount;
  const feeAmount = fee.kind === 'paid' ? fee.amount : 0;
  const footer = `<div class="cart--basket_footer"><span class="c2"></span><div class="cart--basket--total">`
    + `<div class="c3"><span class="label">상품금액</span><span class="format-price">${amountHtml(productsAmount)}</span></div>${icon('c5', '-')}`
    + `<div class="c3 discount"><span class="label">할인금액</span><span class="format-price discount"><span class="format-price">${amountHtml(discount)}<span class="box__discount--amount" style="display:none">${Math.abs(discount)}</span></span></span></div>${icon('c6', '+')}`
    + `${deliveryBlock(fee)}${b.extraDelivery ? deliveryBlock(b.extraDelivery) : ''}${icon('c7', '=')}`
    + `<div class="sub_total"><span class="label">주문금액</span><span class="format-price">${amountHtml(saleTotal + feeAmount)}</span></div></div></div>`;
  return `<li class="cart--basket c1 c2"><div class="cart--basket_header">[합성] 판매자</div><div class="cart--basket_body">${body}</div>${footer}</li>`;
}
// p = { baskets, summary(주문 요약 배송비 글자, null 이면 없음 — 기본: 유료 배송비 합), scopeExtra, outside(문서의 장바구니 밖 html) }
function page(p) {
  const paid = p.baskets.reduce((sum, b) => sum + (b.fee?.kind === 'paid' ? b.fee.amount : 0), 0);
  const summaryText = p.summary !== undefined ? p.summary : `${fmt(paid)}원`;
  const summary = summaryText === null ? '' : `<div class="box__order-summary"><ul><li class="benefit_item list-item__delivery"><span class="label">배송비</span><span class="amount">${summaryText}</span></li></ul></div>`;
  // 장바구니 밖 추천 상품(상품 링크·가격만 — 수량 입력란 없음): 범위 밖이라 읽지 않는다
  const recommend = '<ul class="module-list__grid"><li class="list-item"><a href="https://item.gmarket.co.kr/Item?goodscode=7777">[합성] 추천 상품</a><strong class="text__value">3,000</strong>원</li></ul>';
  return `<!doctype html><html lang="ko"><body><div id="cart_list"><ol class="basket_list_group">${p.baskets.map(basket).join('')}${p.scopeExtra || ''}</ol></div>${summary}${recommend}${p.outside || ''}</body></html>`;
}

// 표준 합성 장바구니 — 실제 표본과 같은 모양: 묶음 5 · 상품 5 · 줄 8, 배송비 3,500(묶음배송비)·3,500·무료·3,000·3,300(합 13,300),
//  묶음 주문금액 17,800 / 26,700 / 46,200 / 18,460 / 13,190(합 122,350), 상품금액(할인 전) 14,300 / 23,200 / 46,200 / 18,180 / 10,750.
const P = {
  g1r: { code: '1001', name: '[합성] 색연필 세트', qty: 1, price: 3500, opts: [['색상', '빨강']] },
  g1b: { code: '1001', name: '[합성] 색연필 세트', qty: 1, price: 5000, opts: [['색상', '파랑']] },
  g1g: { code: '1001', name: '[합성] 색연필 세트', qty: 1, price: 5800, opts: [['색상', '초록']] },
  g2a: { code: '1002', name: '[합성] 공책', qty: 2, price: 11600, opts: [['규격', 'A4']] },
  g2b: { code: '1002', name: '[합성] 공책', qty: 2, price: 11600, opts: [['규격', 'A5']] },
  g3: { code: '1003', name: '[합성] 복사용지', qty: 7, price: 46200, opts: [['평량', '80g']] },
  g4: { code: '1004', name: '[합성] 물풀', qty: 3, sale: { now: 15460, was: 18180 }, opts: null },
  g5: { code: '1005', name: '[합성] 투명 테이프', qty: 5, sale: { now: 9890, was: 10750 }, opts: [['폭', '18mm']] }
};
function standardBaskets(patch = {}) {
  const base = [
    { orders: [{ rows: [P.g1r, P.g1b, P.g1g] }], fee: { kind: 'paid', amount: 3500, label: '묶음배송비 적용 중' } }, // G1 실제 라벨
    { orders: [{ rows: [P.g2a, P.g2b] }], fee: { kind: 'paid', amount: 3500, label: '묶음배송비 적용 중' } },
    { orders: [{ rows: [P.g3] }], fee: { kind: 'free', text: '무료배송' }, wrapper: 'plain' }, // G1 실제 무료 문구
    { orders: [{ rows: [P.g4] }], fee: { kind: 'paid', amount: 3000 } },
    { orders: [{ rows: [P.g5] }], fee: { kind: 'paid', amount: 3300 } }
  ];
  return base.map((b, index) => ({ ...b, ...(patch[index] || {}) }));
}
const standardCart = (patch = {}, pageExtra = {}) => page({ baskets: standardBaskets(patch), ...pageExtra });
const GM_URL = 'https://cart.gmarket.co.kr/ko/pc/cart/';
module.exports = { thumb, row, order, basket, page, P, standardBaskets, standardCart, GM_URL, HARMLESS_BUYBOX, CONTROL_BUYBOX };
