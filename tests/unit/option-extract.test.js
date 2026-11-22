// P2-1R — 쇼핑몰 옵션 추출 정확성 (Codex P2-1 재검증 지적: option 클래스 오탐·추가금 잔여 기호·"옵션: 없음")
// 모든 DOM 은 합성 DOM 이다. 실제 G마켓·11번가 운영 DOM 은 확인하지 못했다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST } = require('./helpers/dom');
const {
  createStorage, openEditor, openPopup, extraction, product, seedDraft, waitFor, importViaPipeline
} = require('./helpers/editor-page');

const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const productsOf = result => result.items.filter(item => item.name !== '배송비');
// G마켓 상품 카드 1개(수량 입력란 1개). inner 는 카드 안 옵션·안내 영역, qtyInside 이면 수량 입력란을 inner 안에 직접 넣는다.
let seq = 0;
function gmarket(inner, { checked = true, price = '3,000원', qtyInside = false, outside = '' } = {}) {
  seq++;
  const qty = '<input class="text__count" value="1">';
  return page(`${outside}<div class="box__cart"><div class="box__seller-group"><div class="box__seller-info"><span class="text__seller">판매자</span> <span class="text__delivery">배송비 2,500원</span></div><ul>
    <li class="cart--basket_item"><input type="checkbox" ${checked ? 'checked' : ''}>
      <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${50000 + seq}">[테스트] 상품</a>
      ${inner}${qtyInside ? '' : qty}
      <div class="box__price-seller"><span class="text__value">${price}</span></div>
    </li></ul></div></div>`);
}
function elevenst(inner, { checked = true, outside = '' } = {}) {
  seq++;
  return page(`${outside}<div class="seller_box"><ul><li class="prd_item"><input type="checkbox" ${checked ? 'checked' : ''}>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${60000 + seq}" name="[테스트] 상품" data-log-body='{"basket_sequence":"${seq}","content_name":"[테스트] 상품"}'>[테스트] 상품</a></div>
    ${inner}
    <input class="input_count_modify" name="qty_${seq}" value="1" data-log-body='{"basket_sequence":"${seq}","order_quantity":"1"}'>
    <div id="price_box_s1_sale_price"><i class="number">3,000</i>원</div>
  </li></ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_s1">2,500원</span></div></div>`);
}
const gOption = html => productsOf(extract(html))[0].optionText;
const eOption = html => productsOf(extract(html, ELEVENST))[0].optionText;

const CASES = [
  // [이름, G마켓 카드 안 마크업, 11번가 카드 안 마크업, 기대 optionText(없으면 undefined)]
  ['실제 옵션만', '<div class="box__option"><span class="text__option">색상: 빨강</span></div>', '<div class="prd_option"><span class="option_txt">옵션 : 색상: 빨강</span></div>', '색상: 빨강'],
  ['크기 옵션', '<div class="box__option">크기: 대형</div>', '<p class="option_txt">크기: 대형</p>', '크기: 대형'],
  ['색상+크기 (요소 2개)', '<div class="box__option"><span class="text__option">색상: 빨강</span><span class="text__option">크기: 대형</span></div>', '<div class="prd_option"><span class="option_txt">색상: 빨강</span><span class="option_txt">크기: 대형</span></div>', '색상: 빨강 / 크기: 대형'],
  ['색상+크기 (한 문자열)', '<div class="box__option">색상: 빨강 / 크기: 대형</div>', '<div class="prd_option">색상: 빨강 / 크기: 대형</div>', '색상: 빨강 / 크기: 대형'],
  ['안내 문구만 (option 클래스 + notice)', '<p class="text__option-notice">옵션 변경 시 가격이 달라질 수 있습니다</p>', '<p class="option_notice">옵션 변경 시 가격이 달라질 수 있습니다</p>', undefined],
  ['안내 문구만 (옵션 영역 안 안내 문장)', '<div class="box__option">옵션 변경 시 가격이 달라질 수 있습니다</div>', '<div class="prd_option">옵션 변경 시 가격이 달라질 수 있습니다</div>', undefined],
  ['옵션 선택 안내 제목', '<div class="box__option">옵션 선택 안내</div>', '<div class="prd_option">옵션 선택 안내</div>', undefined],
  ['옵션 + 안내 문구 혼합 (형제 요소)', '<div class="box__option"><span class="text__option">색상: 빨강</span></div><p class="text__option-notice">옵션 변경 시 가격이 달라질 수 있습니다</p>', '<div class="prd_option"><span class="option_txt">색상: 빨강</span></div><p class="option_notice">옵션 변경 시 가격이 달라질 수 있습니다</p>', '색상: 빨강'],
  ['옵션 + 안내 문구 혼합 (같은 옵션 영역 안)', '<div class="box__option">색상: 빨강<p class="text__notice">옵션 변경 시 가격이 달라질 수 있습니다</p></div>', '<div class="prd_option">색상: 빨강<p class="txt_guide">옵션 변경 시 가격이 달라질 수 있습니다</p></div>', '색상: 빨강'],
  ['수량 변경 버튼 영역 (option 클래스)', '<div class="box__option"><span class="text__option">색상: 빨강</span></div><div class="box__option-area"><span>수량</span><button>-</button><input class="text__count" value="1"><button>+</button></div>', '<div class="prd_option"><span class="option_txt">색상: 빨강</span></div><div class="btn_option_wrap"><span>수량변경</span></div>', '색상: 빨강', { qtyInside: true }],
  ['수량 변경 영역만', '<div class="box__option-area"><span>수량</span><button>-</button><input class="text__count" value="1"><button>+</button></div>', '<div class="btn_option_wrap"><span>수량변경</span></div>', undefined, { qtyInside: true }],
  ['배송 안내 포함', '<div class="box__option"><span class="text__option">색상: 빨강</span></div><div class="box__delivery-option">오늘출발</div><div class="box__option">배송 안내</div>', '<div class="prd_option"><span class="option_txt">색상: 빨강</span></div><div class="delivery_option">오늘출발 마감 14시</div>', '색상: 빨강'],
  ['배송 옵션 영역만', '<div class="box__delivery-option">오늘출발</div>', '<div class="delivery_option">오늘출발 마감 14시</div>', undefined],
  ['추가금 (공백 + 괄호)', '<div class="box__option">색상: 빨강 (+1,000원)</div>', '<div class="prd_option">색상: 빨강 (+1,000원)</div>', '색상: 빨강'],
  ['추가금 (붙은 괄호)', '<div class="box__option">색상: 빨강(+1,000원)</div>', '<div class="prd_option">색상: 빨강(+1,000원)</div>', '색상: 빨강'],
  ['추가금 (괄호 없음·음수)', '<div class="box__option">용량 500ml -500원</div>', '<div class="prd_option">색상: 빨강 +500원</div>', { g: '용량 500ml', e: '색상: 빨강' }],
  ['옵션: 없음', '<div class="box__option">옵션: 없음</div>', '<div class="prd_option">옵션 : 없음</div>', undefined],
  ['선택 옵션 없음', '<div class="box__option">선택 옵션 없음</div>', '<div class="prd_option">선택옵션 없음</div>', undefined],
  ['숨겨진 옵션 요소', '<div class="box__option" style="display:none">색상: 숨김</div>', '<div class="prd_option" hidden>색상: 숨김</div>', undefined],
  ['옵션 안 숨겨진 하위 글자', '<div class="box__option">색상: 빨강<span style="display:none">(품절 임박)</span></div>', '<div class="prd_option">색상: 빨강<span hidden>(품절 임박)</span></div>', '색상: 빨강'],
  ['상품 카드 밖 옵션 안내', '', '', undefined, { outside: '<div class="box__option">옵션 변경은 상품 상세에서 가능합니다</div><div class="option_txt">색상: 카드 밖</div>' }],
  ['의미를 확정할 수 없는 문자열은 가공하지 않음', '<div class="box__option">RED-L-2EA</div>', '<div class="prd_option">RED-L-2EA</div>', 'RED-L-2EA']
];

for (const [name, gHtml, eHtml, expected, opts = {}] of CASES) {
  const gExpected = expected && typeof expected === 'object' ? expected.g : expected;
  const eExpected = expected && typeof expected === 'object' ? expected.e : expected;
  test(`P2-1R G마켓: ${name} (합성 DOM)`, () => {
    assert.equal(gOption(gmarket(gHtml, opts)), gExpected);
  });
  test(`P2-1R 11번가: ${name} (합성 DOM)`, () => {
    assert.equal(eOption(elevenst(eHtml, opts)), eExpected);
  });
}

test('P2-1R: 옵션 추출이 상품명·규격·수량·가격·배송비 판정을 바꾸지 않는다', () => {
  const result = extract(gmarket('<div class="box__option">색상: 빨강 (+1,000원)</div><p class="text__option-notice">옵션 변경 시 가격이 달라질 수 있습니다</p>'));
  const [item] = productsOf(result);
  assert.equal(item.name, '[테스트] 상품');
  assert.equal(item.option, 'EA');
  assert.equal(item.quantity, 1);
  assert.equal(item.totalPrice, 3000);
  assert.deepEqual(result.items.filter(entry => entry.name === '배송비').map(entry => entry.shipping.status), ['paid']);
});

test('P2-1R: 미선택 상품의 옵션도 그 품목에만 붙는다 (선택 여부와 무관하게 정확히 추출)', () => {
  const [item] = productsOf(extract(gmarket('<div class="box__option">색상: 파랑</div>', { checked: false })));
  assert.equal(item.selected, false);
  assert.equal(item.optionText, '색상: 파랑');
});

test('P2-1R G마켓: 옵션별 행 여러 개 — 행마다 옵션, 안내·수량 글자 없음, 같은 가격도 구분', () => {
  const html = page(`<div class="box__cart"><div class="box__seller-group"><div class="box__seller-info"><span class="text__delivery">배송비 2,500원</span></div><ul>
    <li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=777">[테스트] 티셔츠</a>
      <div class="box__option-item"><span class="text__option">색상: 빨강 / 크기: L (+1,000원)</span><span>수량</span><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">3,000원</span></div></div>
      <div class="box__option-item"><span class="text__option">색상: 파랑 / 크기: L (+1,000원)</span><span>수량</span><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">3,000원</span></div></div>
      <p class="text__option-notice">옵션 변경 시 가격이 달라질 수 있습니다</p>
    </li></ul></div></div>`);
  const products = productsOf(extract(html));
  assert.deepEqual(products.map(item => item.optionText), ['색상: 빨강 / 크기: L', '색상: 파랑 / 크기: L']);
  assert.deepEqual(products.map(item => item.totalPrice), [3000, 3000]);
});

test('P2-1R G마켓: 옵션 행 자체가 옵션 영역이면 행 안의 "수량" 라벨은 옵션에 넣지 않는다', () => {
  const html = page(`<ul><li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=778">[테스트] 카드</a>
      <div class="option-row"><span>색상 | 트리</span><span>수량</span><input class="text__count" value="1"><strong class="price">1,650원</strong></div>
      <div class="option-row"><span>색상 | 산타</span><span>수량</span><input class="text__count" value="2"><strong class="price">3,300원</strong></div></li></ul>`);
  assert.deepEqual(productsOf(extract(html)).map(item => item.optionText), ['색상 | 트리', '색상 | 산타']);
});

test('P2-1R: 같은 가격의 다른 옵션 품목은 팝업 가져오기 후에도 둘 다 남고, 새로고침 후 옵션·규격이 유지된다', async () => {
  const storage = createStorage();
  // P2 안전 통합: G마켓 고유 기능 — 정책 검사만 건너뛰는 파이프라인 드라이버(요청 생성·조정자·저장은 제품 코드)
  const imported = importViaPipeline(storage, extraction('G마켓', [
    product('r', '티셔츠', 'G마켓', { optionText: '색상: 빨강', totalPrice: 3000 }),
    product('b', '티셔츠', 'G마켓', { optionText: '색상: 파랑', totalPrice: 3000 })
  ]));
  assert.match(await imported, /2개 품목을 저장했습니다/);
  const editor = await openEditor(storage);
  const input = editor.rows()[0].querySelector('[data-field="option"]');
  editor.type(input, '1벌');
  editor.commit(input);
  await waitFor(() => storage.data.draft.items[0].option === '1벌', 2000);
  editor.close();
  const reopened = await openEditor(storage);
  const hints = [...reopened.window.document.querySelectorAll('.option-hint')].map(el => el.textContent);
  assert.deepEqual(hints, ['쇼핑몰 옵션: 색상: 빨강', '쇼핑몰 옵션: 색상: 파랑']);
  assert.deepEqual(storage.data.draft.items.map(item => item.optionText), ['색상: 빨강', '색상: 파랑'], '규격 수정이 옵션 원문을 바꾸지 않음');
  reopened.click(reopened.$('exportBtn'));
  await waitFor(() => reopened.calls.files.length === 1);
  assert.deepEqual(reopened.calls.files[0].rows, [
    ['내용', '규격', '단위', '수량', '예상단가'],
    ['티셔츠', '1벌', '', 1, 3000],
    ['티셔츠', 'EA', '', 1, 3000]
  ], 'Excel 규격 셀은 사용자 규격, 옵션 원문은 Excel 에 넣지 않음(5열 유지)');
});

test('P2-1R: 저장된 옵션 원문은 다시 정규화해도 바뀌지 않는다 (정리는 추출 시점에만)', async () => {
  const storage = createStorage(seedDraft([product('t', '티셔츠', 'G마켓', { optionText: '색상: 빨강 (+1,000원)', totalPrice: 3000 })]));
  const editor = await openEditor(storage);
  assert.equal(editor.draft().items[0].optionText, '색상: 빨강 (+1,000원)', '이전 단계에서 저장된 원문을 임의로 다시 가공하지 않음');
});
