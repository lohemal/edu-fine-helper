// 실제 11번가 장바구니 구조(G0-A 사용자 DevTools 개수 확인, 2026-12-05)를 반영한 합성 DOM 생성기 — 실제 상품명·가격·판매자·키 없음.
//  확인된 구조(개수만): 상품 행 = li.s_cart_prd 7(중첩 0, .prd_item 0). 각 행 = 상품 링크 1 · 수량 입력란 1(type tel, display:none, 값 양의 정수,
//   data-log-body.order_quantity 있음 — 상품 링크 log 에는 order_quantity 없음) · button.btn_count_modify 1 · 체크박스 1 · 행 금액 상자 1
//   ([id^=price_box_][id$=_sale_price], 행마다 다른 키) · 행 .total_price 1.
//  판매자 영역: 유료 4 = div.c_order_cart_list(각 ul 1 · 행 1·1·3·1 · 행 밖 [id^=delivery_fee_sum_] 1 · 행 밖 판매자 합계 .total_price 1),
//   무료 후보 1 = .b_order_cart_wrap(행 1 · 배송비 요소 0 · 판매자 합계 1 · '무료' 글자).
//  jsdom 표시 흉내(helpers/dom.js): display:none 요소(와 그 자손)는 offsetWidth/Height 0, getClientRects 0 → 실제처럼 수량 입력란이 '보이지 않음'.
//  tests/fixtures 무변경(읽기 전용) — 이 파일은 새 합성 생성기다.
const page = body => `<!doctype html><html lang="ko"><body><div id="cartWrap">${body}</div></body></html>`;

// 행 하나. o = { seq, product, name, price, qty, checked, option, rowKey, hidden,
//  omit: { checkbox, link, price, qty, seq }, qtyValue(입력란 값 덮어쓰기), logQty(order_quantity 덮어쓰기, null = 기록 없음),
//  qtyType('tel' 기본), extraCheckbox, extraQty, extraLink, extraPriceBox, visibleQty(입력란을 보이게) }
function row(o) {
  const qty = o.qty ?? 1;
  const seqAttr = o.omit?.seq ? '' : `"basket_sequence":"${o.seq}",`;
  const qtyLog = JSON.stringify({ ...(o.omit?.seq ? {} : { basket_sequence: String(o.seq) }), ...(o.logQty === null ? {} : { order_quantity: String(o.logQty ?? qty) }) });
  const value = o.qtyValue ?? String(qty);
  const qtyInput = extra => `<input type="${o.qtyType ?? 'tel'}" class="input_count_modify" name="qty_${o.seq}${extra}" value="${value}"${o.visibleQty ? '' : ' style="display:none"'} data-log-body='${qtyLog}'>`;
  const link = (n = '') => `<div class="prd_name"><a href="https://www.11st.co.kr/products/${o.product}${n}" name="${o.name}${n}" data-log-body='{${seqAttr}"content_name":"${o.name}${n}","content_no":"${o.product}"}'>${o.name}${n}</a></div>`;
  const rowKey = o.rowKey ?? `${o.seq}77`;
  const priceBox = (k = rowKey) => `<div id="price_box_${k}_sale_price" class="price_box"><span class="sale"><i class="number">${o.price}</i>원</span></div>`;
  return `<li class="s_cart_prd"${o.hidden ? ' style="display:none"' : ''}><div class="c_order_prd_row"><div class="c_order_prd">
      ${o.omit?.checkbox ? '' : `<span class="c_checkbox"><input type="checkbox"${o.checked === false ? '' : ' checked'}></span>`}
      ${o.extraCheckbox ? '<span class="c_checkbox2"><input type="checkbox" checked></span>' : ''}
      ${o.omit?.link ? `<div class="prd_name">${o.name}</div>` : link()}
      ${o.extraLink ? link('9') : ''}
      ${o.option ? `<div class="prd_option"><span class="option_txt">${o.option}</span></div>` : ''}
      <div class="c_order_count3">${o.omit?.qty ? '' : qtyInput('')}${o.extraQty ? qtyInput('_b') : ''}<button type="button" class="btn_count_modify" data-log-body='{${seqAttr}"order_quantity":"${qty + 5}"}'>${qty + 5}</button></div>
      ${o.omit?.price ? '' : priceBox()}${o.extraPriceBox ? priceBox(`${rowKey}9`) : ''}
      <div class="total_price"><i class="number">${o.price}</i>원</div>${o.rowFeeText ? `<div class="row_delivery"><span>${o.rowFeeText}</span></div>` : ''}
    </div></div></li>`;
}
const sellerTotal = amount => `<div class="c_order_sum"><span class="txt">판매자 합계</span><span class="total_price"><i class="number">${amount}</i>원</span></div>`;
// 묶음 배송 중첩 목록 변형(실제 G0-A 진단 8, 2026-12-06): ul.bundle-list.bundle-list--single > li.group_prd > ul > li.s_cart_prd.
//  levels = 행을 감싼 ul 단계 수(2 = 실제 구조, 3 이상 = 순수 중첩). extra = { outerRow(바깥 ul 에 직접 둔 추가 행), split(행을 두 안쪽 ul 로 나눔) }. 행마다 배송비 문구(id 없음).
function nestedList(rows, levels, extra = {}) {
  const withText = rows.map(r => ({ rowFeeText: '배송비 3,500원', ...r }));
  let inner = extra.split ? `<li class="group_prd"><ul>${withText.slice(0, 1).map(row).join('')}</ul></li><li class="group_prd"><ul>${withText.slice(1).map(row).join('')}</ul></li>`
    : `<li class="group_prd"><ul>${withText.map(row).join('')}</ul></li>`;
  for (let level = 2; level < levels; level++) inner = `<li class="group_prd"><ul class="bundle-list">${inner}</ul></li>`;
  return `<ul class="bundle-list bundle-list--single">${inner}${extra.outerRow ? row(extra.outerRow) : ''}</ul>`;
}
// 유료 판매자 영역. s = { key, fee, rows, extraFee, extraUl(두 번째 ul 행 목록), totals(판매자 합계 수, 기본 1), feeInsideUl, hiddenFee }
function paid(s) {
  const totals = s.totals ?? 1;
  const hide = s.hiddenFee ? ' style="display:none"' : '';
  // 새 변형(G0-A 진단 6, 2026-12-05): 실제 배송비 요소 = dd 안의 i.number(숫자만) + 바로 뒤 텍스트 '원'. s.separated 면 이 형태, s.feeDd(key) 면 dd 안쪽을 직접 지정.
  //  기존 변형('<span id=delivery_fee_sum_K>3,000원</span>')은 그대로 둔다(기존 시험 의미 유지).
  const fee = s.feeDd ? `<dl class="c_order_delivery"><dt>배송비</dt><dd>${s.feeDd(s.key)}</dd></dl>`
    : s.separated ? `<dl class="c_order_delivery"><dt>배송비</dt><dd><i class="number" id="delivery_fee_sum_${s.key}"${hide}>${String(s.fee).replace(/원$/, '')}</i>원</dd></dl>`
    : `<div class="c_order_delivery"><span>배송비</span> <span id="delivery_fee_sum_${s.key}"${hide}>${s.fee}</span></div>`;
  return `<div class="c_order_cart_list"><div class="c_order_seller"><strong>판매자</strong></div>
    ${s.nested ? nestedList(s.rows, s.nested, s.nestedExtra) : `<ul>${s.rows.map(row).join('')}${s.feeInsideUl ? `<li class="fee_row">${fee}</li>` : ''}</ul>`}
    ${s.extraUl ? `<ul>${s.extraUl.map(row).join('')}</ul>` : ''}
    ${s.feeInsideUl ? '' : fee}
    ${s.extraFee ? `<div class="c_order_delivery2"><span id="delivery_fee_sum_${s.key}x">${s.extraFee}</span></div>` : ''}
    ${Array.from({ length: totals }, () => sellerTotal('99,000')).join('')}
  </div>`;
}
// 무료 후보 영역. s = { rows, totals(기본 1), fee(있으면 배송비 요소 추가) }
function free(s) {
  const totals = s.totals ?? 1;
  return `<div class="b_order_cart_wrap"><div class="c_order_seller"><strong>판매자</strong></div>
    ${s.nested ? nestedList(s.rows, s.nested) : `<ul>${s.rows.map(row).join('')}</ul>`}
    <div class="c_order_delivery"><span>배송비</span> <span class="free">무료배송</span></div>
    ${s.fee ? `<span id="delivery_fee_sum_${s.fee.key}">${s.fee.text}</span>` : ''}
    ${Array.from({ length: totals }, () => sellerTotal('88,000')).join('')}
  </div>`;
}
const sectionHtml = s => (s.kind === 'free' ? free(s) : s.kind === 'raw' ? s.html : paid(s));
const cartHtml = sections => page(`${sections.map(sectionHtml).join('')}<div class="c_order_total"><span id="totalOrderPrice" class="total_price"><i class="number">200,000</i>원</span></div>`);

// 표준 합성 장바구니: 유료 4(행 1·1·3·1) + 무료 후보 1(행 1) = 상품 7·판매자 5
const R = {
  p1: { seq: 101, product: 9101, name: '[합성] 상품가', price: '1,100', qty: 1 },
  p2: { seq: 201, product: 9201, name: '[합성] 상품나', price: '4,400', qty: 2 },
  p3: { seq: 301, product: 9301, name: '[합성] 상품다', price: '3,100', qty: 1 },
  p4: { seq: 302, product: 9302, name: '[합성] 상품라', price: '9,600', qty: 3, checked: false },
  p5: { seq: 303, product: 9303, name: '[합성] 상품마', price: '3,300', qty: 1 },
  p6: { seq: 401, product: 9401, name: '[합성] 상품바', price: '4,100', qty: 1 },
  p7: { seq: 501, product: 9501, name: '[합성] 상품사', price: '5,100', qty: 1 }
};
const FEES = { A: 'fa01', B: 'fb02', C: 'fc03', D: 'fd04' };
function standardSections(over = {}) {
  const r = { ...R, ...(over.rows || {}) };
  return [
    { kind: 'paid', key: FEES.A, fee: '3,000원', rows: [r.p1], ...(over.A || {}) },
    { kind: 'paid', key: FEES.B, fee: '2,500원', rows: [r.p2], ...(over.B || {}) },
    { kind: 'paid', key: FEES.C, fee: '3,500원', rows: [r.p3, r.p4, r.p5], ...(over.C || {}) },
    { kind: 'paid', key: FEES.D, fee: '4,000원', rows: [r.p6], ...(over.D || {}) },
    { kind: 'free', rows: [r.p7], ...(over.F || {}) }
  ];
}
const standardCart = (over = {}) => cartHtml(standardSections(over));
// 실제 배송비 표시 변형: 유료 4 영역 모두 dd > i.number(숫자) + '원'. over 는 standardSections 와 같다(영역별 over 가 separated 보다 우선).
const separatedSections = (over = {}) => standardSections(over).map(s => (s.kind === 'paid' ? { separated: true, ...s, ...(over[Object.keys(FEES).find(k => FEES[k] === s.key)] || {}) } : s));
const separatedCart = (over = {}) => cartHtml(separatedSections(over));

module.exports = { row, paid, free, nestedList, cartHtml, standardSections, standardCart, separatedSections, separatedCart, R, FEES, page, sellerTotal };

// 실제 사이트 판매자 주문 합계 구조(G0-A: 판매자 영역마다 행 밖·영역 안 .total_price 1개)를 옛 합성 판매자 영역에 더하는 시험 전제 보정용(2026-12-05 사용자 승인 A군).
//  금액은 합성 값이며 추출기는 판매자 합계를 금액으로 쓰지 않는다(영역 판정 근거로만 개수를 센다).
const SELLER_TOTAL_HTML = '<div class="seller_sum"><span class="total_price"><i class="number">99,999</i>원</span></div>';
// 읽기 전용 fixture(tests/fixtures/elevenst-*.html) 원문을 바꾸지 않고, 메모리에서 각 판매자 배송비 영역(div.delivery) 바로 뒤에 판매자 합계를 넣는다.
const withSellerTotals = html => html.replace(/(<div class="delivery">[\s\S]*?<\/div>)/g, `$1${SELLER_TOTAL_HTML}`);
module.exports.SELLER_TOTAL_HTML = SELLER_TOTAL_HTML;
module.exports.withSellerTotals = withSellerTotals;
