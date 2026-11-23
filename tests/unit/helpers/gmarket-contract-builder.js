// G마켓 계약 v3.5 가상 장바구니 생성기 (gmarket-contract-v35.test.js 전용).
// 사용자 수동 실측(3~5차)에서 관측한 class 이름·계층만 재현한다. 상품명·가격·코드·id 값은 모두 합성값이며
// 실제 G마켓 DOM 전체를 대변하지 않는다(관측하지 않은 부분은 최소 구조).
//
// 계층: #cart_list > ol.basket_list_group > li.cart--basket > div.cart--basket_body > div.shipping--group
//       > ul.order--list > li.order--idx > div.item > div.item_info > dl.unit--item
//
// row:   { code, name, qty = 1, sale = null, regular = 1000, opts = null, soldout = null, id, cls = '', extra = '',
//          coupon = true, priceHtml = null, qtyHtml = null, linkHtml = null, nameHtml = null, descHtml = null }
//         opts   : [[이름 | null, 값], ...] — null 이면 옵션 영역 없음(case_nooption)
//         soldout: 상태 문구(문자열)면 case_soldout 줄(수량·가격 영역 없음), true 면 문구 strong 없음
// group: { rows, checked = true, buybox = false, checkHtml = null, extra = '' , itemExtra = '', orderExtra = '' }
// basket:{ lists: [[group, ...], ...] (ul.order--list 여러 개), header = '' }
let seq = 0;
const nextId = () => `syn-desc-${++seq}`;
function optionHtml(opts) {
  const li = opts.map(([name, value]) => `<li>${name === null ? '' : `<span class="option_name">${name}</span>`}<span class="option_value">${value}</span></li>`).join('');
  return `<div class="section item_option"><strong class="for_a11y">옵션선택 정보</strong><ul>${li}</ul></div>`;
}
function priceHtml(r) {
  if (r.priceHtml !== undefined && r.priceHtml !== null) return r.priceHtml;
  const fmt = v => Number(v).toLocaleString('ko-KR');
  if (r.sale !== null && r.sale !== undefined) {
    return `<div class="section item_price item_discount-price"><span class="format-price" role="deletion"><span class="box__format-amount"><strong class="text__value">${fmt(r.regular ?? 1000)}</strong>원</span></span>`
      + `<span class="box__sale-amount" role="insertion"><strong class="text__value">${fmt(r.sale)}</strong>원</span></div>`;
  }
  return `<div class="section item_price"><span class="format-price"><span class="box__format-amount"><strong class="text__value">${fmt(r.regular ?? 1000)}</strong>원</span></span></div>`;
}
function row(r) {
  const id = r.id === undefined ? nextId() : r.id;
  const desc = r.descHtml ?? `<dd class="unit--item_desc"${id === null ? '' : ` id="${id}"`}>${r.linkHtml ?? `<a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${r.code}">${r.nameHtml ?? `<span class="item_name">${r.name}</span>`}</a>`}</dd>`;
  if (r.soldout !== null && r.soldout !== undefined) {
    const strong = r.soldout === true ? '' : `<strong>${r.soldout}</strong>`;
    return `<dl class="unit--item case_soldout first${r.cls ? ` ${r.cls}` : ''}"><dt class="for_a11y">상품정보</dt>${desc}<div class="section item_soldout">${strong}</div>${r.extra || ''}</dl>`;
  }
  const opts = r.opts ? optionHtml(r.opts) : '';
  const nooption = r.opts ? '' : ' case_nooption';
  const qty = r.qtyHtml ?? `<div class="section item_qty"><input class="item_qty_count" type="text" value="${r.qty ?? 1}"></div>`;
  const coupon = r.coupon === false ? '' : '<div class="section item_coupon"><button type="button" class="button__coupon" aria-pressed="false">쿠폰</button></div>';
  return `<dl class="unit--item${nooption}${r.cls ? ` ${r.cls}` : ''}"><dt class="for_a11y">상품정보</dt>${desc}${opts}${qty}${priceHtml(r)}${coupon}${r.extra || ''}</dl>`;
}
function group(g) {
  const check = g.checkHtml ?? `<div class="item_check"><span class="input_custom"><input type="checkbox" class="input__checkbox sprite__cart" data-t-checked="${g.checked === false ? '0' : '1'}"></span></div>`;
  const buybox = g.buybox ? (typeof g.buybox === 'string' ? g.buybox : '<div class="section box__buybox"><div class="box__buybox-item"><span class="text__title">안내</span><a class="link__item-info" href="https://item.gmarket.co.kr/Item?goodscode=9999">다른 상품</a><div class="box__price"><strong class="text__price text__price-coupon">500</strong></div></div></div>') : '';
  return `<li class="order--idx"><div class="item">${check}<div class="item_img"></div><div class="item_info">${g.rows.map(row).join('')}</div>${g.itemExtra || ''}</div>${buybox}${g.orderExtra || ''}</li>`;
}
function basket(b) {
  const lists = b.lists.map(list => `<ul class="order--list">${list.map(group).join('')}</ul>`).join('');
  return `<li class="cart--basket"><div class="cart--basket_header">${b.header || '판매자'}</div><div class="cart--basket_body"><div class="shipping--group">${lists}${b.bodyExtra || ''}</div></div><div class="cart--basket_footer"></div></li>`;
}
// page: { baskets, guide = true, scopeExtra = '', outside = true, wrap = null }
function page(p) {
  const guide = p.guide === false ? '' : (typeof p.guide === 'string' ? p.guide : '<li class="text__signal-guide"><p>안내 문구</p></li>');
  const scope = `<ol class="basket_list_group">${p.baskets.map(basket).join('')}${guide}${p.scopeExtra || ''}</ol>`;
  const list = p.wrap ? p.wrap(scope) : `<div id="cart_list">${scope}</div>`;
  const outside = p.outside === false ? '' : '<ul class="module-list__grid"><li class="list-item"><div class="gic-box__title"><a href="https://item.gmarket.co.kr/Item?goodscode=7777">추천 상품</a></div><div class="gic-box__price-wrap"><strong class="text__value">3,000</strong></div><input class="item_qty_count" value="1"></li></ul>';
  return `<!doctype html><html lang="ko"><body>${list}${outside}</body></html>`;
}
module.exports = { page, row, group, basket };
