// G마켓 장바구니 합성 DOM 생성기 (경계 테스트용).
// 실제 G마켓 DOM 구조를 재현한 것이 아니며, 추출기의 판정 규칙을 검증하기 위한 최소 구조다.
//
// item:   { code, name, qty = 1, price, checked = true, card = null }
//          price: 숫자(원) — 0 이면 "0원"(가격 없음 → 추출 제외 대상)
//          card : 상품 카드 하단 배송비 문구 (예: '배송비 3,000원')
// seller: { items, header = null, attrs = '', wrap = true, label = null }
//          header: 판매자 영역 배송비 문구 (예: '배송비 3,000원'), null 이면 판매자 배송비 행 없음
//          label : 금액 없는 판매자 영역 문구 (예: '묶음배송')
//          wrap  : false 면 판매자 묶음 요소 없이 상품만 나열 (판매자 구분 근거 없음)
const won = value => `${Number(value).toLocaleString('ko-KR')}원`;
function item(i) {
  return `<li class="cart--basket_item"><input type="checkbox"${i.checked === false ? '' : ' checked'}>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${i.code}">${i.name}</a>
    ${i.qty === null ? '' : `<input class="text__count" value="${i.qty ?? 1}">`}
    <div class="box__price-seller"><span class="text__value">${won(i.price)}</span></div>
    ${i.card ? `<div class="box__item-delivery">${i.card}</div>` : ''}
  </li>`;
}
function seller(s) {
  const list = `<ul>${s.items.map(item).join('')}</ul>`;
  if (s.wrap === false) return list;
  // headerHtml: 판매자 영역 배송 표시를 HTML 로 직접 지정 (정책 문구와 청구액 요소를 분리한 구조 등)
  const info = s.headerHtml ?? [s.label ? `<span class="text__label">${s.label}</span>` : '', s.header !== null && s.header !== undefined ? `<span class="text__delivery">${s.header}</span>` : ''].join(' ');
  return `<div class="box__seller-group"${s.attrs ? ` ${s.attrs}` : ''}><div class="box__seller-info"><span class="text__seller">판매자</span> ${info}</div>${list}</div>`;
}
function cart({ sellers, aside = null }) {
  return `<!doctype html><html lang="ko"><body><div class="box__cart">${sellers.map(seller).join('\n')}</div>${aside ? `<aside class="box__order-summary"><dl><dt>배송비</dt><dd>${aside}</dd></dl></aside>` : ''}</body></html>`;
}
module.exports = { cart };
