// P2-2b — 상품 식별·규격 보존·옵션 누락 재현 테스트 (Codex P2-1R 최종 검증 지적: SPEC-R1·DEDUP·OPT-R1·OPT-R2)
// 기대값은 docs/storage-design.md §13 의 불변식(N1~N10)을 근거로 한다. 수정 전(P2-2a 시점)에는 실패하는 것이 정상이다.
//  - 저장 경로는 실제 추출기(합성 DOM) → 실제 팝업 → background 조정자 → 편집기로 구동한다.
//    식별 정보의 필드 이름에 기대지 않도록 추출 결과를 그대로 팝업에 넘긴다(품목 id 만 시나리오에 맞게 지정).
//  - 모든 DOM 은 합성 DOM 이다. 실제 G마켓·11번가 운영 DOM 은 확인하지 못했다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST } = require('./helpers/dom');
const { createStorage, openEditor, openPopup, importViaPipeline, conflictRecords, seedDraft, sleep, waitFor } = require('./helpers/editor-page');

const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const ELEVENST_URL = ELEVENST.url;

// ---- 합성 장바구니 ------------------------------------------------------------------------
// G마켓 상품 카드. inner 는 카드 안 옵션 영역. inner 에 %QTY% 가 있으면 수량 입력란을 그 자리에 넣는다.
function gCard({ code, name, price = '3,000원', qty = 1, checked = true, inner = '' }) {
  const qtyHtml = `<input class="text__count" value="${qty}">`;
  const body = inner.includes('%QTY%') ? inner.replace('%QTY%', qtyHtml) : `${inner}${qtyHtml}`;
  return `<li class="cart--basket_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${code}">${name}</a>
    ${body}
    <div class="box__price-seller"><span class="text__value">${price}</span></div></li>`;
}
function gSeller(cards, seller = 'A') {
  return `<div class="box__seller-group" data-seller="${seller}"><div class="box__seller-info"><span class="text__seller">판매자${seller}</span> <span class="text__delivery">배송비 2,500원</span></div><ul>${cards.join('')}</ul></div>`;
}
const gCart = sellers => page(`<div class="box__cart">${sellers.join('')}</div>`);
const gOpt = text => `<div class="box__option"><span class="text__option">${text}</span></div>`;

// 11번가 상품 줄. seller 가 없으면 price_box 영역 없이 금액만 표시(판매자 키 없음).
function eItem({ seq, product, name, price = '3,000', seller = 's1', checked = true, inner = '' }) {
  const qtyHtml = `<input class="input_count_modify" name="qty_${seq}" value="1" data-log-body='{"basket_sequence":"${seq}","order_quantity":"1"}'>`;
  const body = inner.includes('%QTY%') ? inner.replace('%QTY%', qtyHtml) : `${inner}${qtyHtml}`;
  const priceHtml = seller ? `<div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div>` : `<div class="total_price"><i class="number">${price}</i>원</div>`;
  return `<li class="prd_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='{"basket_sequence":"${seq}","content_name":"${name}"}'>${name}</a></div>
    ${body}
    ${priceHtml}</li>`;
}
function eSeller(items, seller = 's1') {
  return `<div class="seller_box"><ul>${items.join('')}</ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">2,500원</span></div></div>`;
}
const eCart = sellers => page(sellers.join(''));
const eOpt = text => `<div class="prd_option"><span class="option_txt">${text}</span></div>`;

// ---- 저장 경로 ------------------------------------------------------------------------------
const isShippingRow = item => item.name === '배송비';
const productsOf = result => result.items.filter(item => !isShippingRow(item));
// 추출 결과를 content script 응답 형식으로 만든다. ids 를 주면 상품 품목의 추출 id 를 순서대로 바꾼다.
function cartOf(html, mall, ids) {
  const result = extract(html, mall === '11번가' ? ELEVENST : undefined);
  if (ids) result.items.filter(item => !isShippingRow(item)).forEach((item, index) => { if (ids[index]) item.id = ids[index]; });
  return { ok: true, ...result };
}
const popupOf = (storage, html, { mall = 'G마켓', ids } = {}) =>
  openPopup(storage, cartOf(html, mall, ids), mall === '11번가' ? { url: ELEVENST_URL } : undefined);
// P2 안전 통합(사용자 승인 2026-11-22): G마켓 고유 기능 종단 테스트용 — 팝업 화면의 쇼핑몰 정책 검사만 건너뛰고
//  제품 코드 그대로의 요청 생성(buildImportOp)·조정자·저장 경로로 가져온다(importCart 와 같은 인자·반환).
async function importCartPipeline(storage, html, { mall = 'G마켓', ids } = {}) {
  const message = await importViaPipeline(storage, cartOf(html, mall, ids), mall === '11번가' ? { url: ELEVENST_URL } : {});
  await waitFor(() => storage.keys('draftOp:').length === 0);
  return message;
}
async function importCart(storage, html, options) {
  const popup = await popupOf(storage, html, options);
  const message = await popup.importCart();
  popup.close();
  await waitFor(() => storage.keys('draftOp:').length === 0);
  return message;
}
// ---- P2-2d3 d3-0 E4(사용자 승인 2026-11-20): 의도 밖 PASS 보강 — 두 번째 관측이 B③ apply 경로(관측 간격 ≥ 1.2초)를 실제로 타는지 확인 ----
//  관측 간격은 고정 대기가 아니라 저장된 첫 관측 시각(provenance.extractedAt)을 기준으로 조건 대기(최대 3초)한다.
//  apply 경로 = 그 가져오기의 결과가 applied 이고 unchanged·out-of-order(hold) 가 아님. 변경 없음·S1 보류로 통과하면 해결로 세지 않는다.
const E4_GAP_MS = 1200;
async function e4Gap(storage) {
  const times = (storage.data.draft?.items || []).map(item => Date.parse(item.provenance?.extractedAt)).filter(Number.isFinite);
  assert.ok(times.length, 'E4 전제: 첫 관측 시각(provenance.extractedAt)이 저장됨');
  const target = Math.max(...times) + E4_GAP_MS + 50;
  assert.ok(await waitFor(() => Date.now() >= target, 3000), 'E4: 관측 간격 대기 실패');
  return new Set(Object.keys(storage.data.draft?.done || {}));
}
function e4Applied(storage, doneBefore, label) {
  const added = Object.keys(storage.data.draft?.done || {}).filter(id => !doneBefore.has(id));
  const imports = added.filter(id => storage.writes.some(write => write && write['draftOp:' + id]?.type === 'import'));
  assert.equal(imports.length, 1, `${label}: 두 번째 가져오기 완료 기록 ${imports.length}건`);
  const result = storage.data.draft.opResults?.[imports[0]];
  assert.equal(result?.status, 'applied', `${label}: 두 번째 가져오기 결과 ${JSON.stringify(result)}`);
  assert.ok(!result.unchanged && result.observation === undefined, `${label}: B③ apply 경로가 아님(unchanged·out-of-order) — 대응(reconcile) 경로 미실행`);
  return result;
}

const productsIn = (storage, source) => (storage.data.draft?.items || []).filter(item => !item.shipping && (!source || item.source === source));
const pick = item => item && { id: item.id, option: item.option, optionText: item.optionText };
const field = (editor, id, name) => editor.rows()[editor.draft().items.findIndex(item => item.id === id)].querySelector(`[data-field="${name}"]`);
const backups = storage => storage.keys('draftBackup:');
async function setSpec(storage, id, spec) {
  const editor = await openEditor(storage);
  const input = field(editor, id, 'option');
  editor.type(input, spec);
  editor.commit(input);
  const saved = await waitFor(() => storage.data.draft.items.find(item => item.id === id)?.option === spec && editor.saveState() === '자동 저장됨', 3000);
  assert.ok(saved, `편집기 규격 "${spec}" 저장 확인`);
  editor.close();
}

// ---- SPEC-R1: 다시 가져오기에서 사용자 규격·품목 id 소실 (N5·N6) -------------------------------------
test('SPEC-R1 G마켓: 규격 BOX 저장 후 같은 상품을 다시 가져와도 규격 BOX·기존 id(old-id)·옵션 RED 가 유지된다', async () => {
  const storage = createStorage();
  const html = gCart([gSeller([gCard({ code: 9101, name: '[테스트] 학급 티셔츠', inner: gOpt('RED') })])]);
  await importCartPipeline(storage, html, { ids: ['old-id'] });
  assert.deepEqual(pick(productsIn(storage, 'G마켓')[0]), { id: 'old-id', option: 'EA', optionText: 'RED' }, '첫 가져오기');
  await setSpec(storage, 'old-id', 'BOX');
  const doneBefore = await e4Gap(storage);
  await importCartPipeline(storage, gCart([gSeller([gCard({ code: 9101, name: '[테스트] 학급 티셔츠', price: '3,100원', inner: gOpt('RED') })])]), { ids: ['new-id'] }); // E4: 가격을 바꿔 대응 경로 실행
  e4Applied(storage, doneBefore, 'SPEC-R1 G마켓');
  const products = productsIn(storage, 'G마켓');
  assert.deepEqual(products.map(pick), [{ id: 'old-id', option: 'BOX', optionText: 'RED' }], '같은 원본 상품은 기존 id·사용자 규격 유지');
  assert.equal(products[0].totalPrice, 3100, 'E4: 장바구니 값(가격 3,100원)이 대응 품목에 반영되지 않음');
  assert.deepEqual(conflictRecords(storage), [], '정상 순서(편집 저장 완료 후 가져오기)에서는 충돌 없음');
});

test('SPEC-R1 G마켓: 사용자가 규격을 비운 경우(빈 규격)도 다시 가져오기 후 빈 규격·기존 id 가 유지된다 (EA 로 되살리지 않음)', async () => {
  const storage = createStorage();
  const html = gCart([gSeller([gCard({ code: 9102, name: '[테스트] 물풀', inner: gOpt('용량 500ml') })])]);
  await importCartPipeline(storage, html, { ids: ['old-id'] });
  await setSpec(storage, 'old-id', '');
  const doneBefore = await e4Gap(storage);
  await importCartPipeline(storage, gCart([gSeller([gCard({ code: 9102, name: '[테스트] 물풀', price: '3,100원', inner: gOpt('용량 500ml') })])]), { ids: ['new-id'] });
  e4Applied(storage, doneBefore, 'SPEC-R1 G마켓 빈 규격');
  assert.deepEqual(productsIn(storage, 'G마켓').map(pick), [{ id: 'old-id', option: '', optionText: '용량 500ml' }]);
  assert.equal(productsIn(storage, 'G마켓')[0].totalPrice, 3100, 'E4: 장바구니 값(가격)이 반영되지 않음');
});

test('SPEC-R1 11번가: 규격 BOX 저장 후 같은 장바구니 줄을 다시 가져와도 규격 BOX·기존 id 가 유지된다', async () => {
  const storage = createStorage();
  const html = eCart([eSeller([eItem({ seq: 501, product: 7501, name: '[테스트] 색연필', inner: eOpt('24색 세트') })])]);
  await importCart(storage, html, { mall: '11번가', ids: ['old-id'] });
  await setSpec(storage, 'old-id', 'BOX');
  const doneBefore = await e4Gap(storage);
  await importCart(storage, eCart([eSeller([eItem({ seq: 501, product: 7501, name: '[테스트] 색연필', price: '3,100', inner: eOpt('24색 세트') })])]), { mall: '11번가', ids: ['new-id'] });
  e4Applied(storage, doneBefore, 'SPEC-R1 11번가');
  assert.deepEqual(productsIn(storage, '11번가').map(pick), [{ id: 'old-id', option: 'BOX', optionText: '24색 세트' }]);
  assert.equal(productsIn(storage, '11번가')[0].totalPrice, 3100, 'E4: 장바구니 값(가격)이 반영되지 않음');
});

test('SPEC-R1/DEDUP G마켓: 팝업이 읽은 뒤 편집기가 규격만 바꾼 같은 원본 상품을 다시 가져와도 두 줄로 늘지 않고 규격 BOX·기존 id 유지 (N4·N5·N6)', async () => {
  const storage = createStorage();
  const html = gCart([gSeller([gCard({ code: 9103, name: '[테스트] 보드마카', inner: gOpt('검정') })])]);
  await importCartPipeline(storage, html, { ids: ['old-id'] });
  const editor = await openEditor(storage);
  const doneBefore = await e4Gap(storage);
  // P2 안전 통합: 팝업 버튼 대신 파이프라인 드라이버로 같은 시점(요청 생성 직전 지연 등록 → 20ms 뒤 편집기 수정)을 재현한다.
  let clicked;
  const started = new Promise(resolve => { clicked = resolve; });
  const imported = importViaPipeline(storage, cartOf(gCart([gSeller([gCard({ code: 9103, name: '[테스트] 보드마카', price: '3,100원', inner: gOpt('검정') })])]), 'G마켓', ['new-id']), {
    onOpen: () => { storage.delays.push(150); clicked(); } // 팝업 요청 기록 쓰기 지연 → 그사이 편집기 규격 수정이 먼저 적용
  });
  await started;
  await sleep(20);
  const input = field(editor, 'old-id', 'option');
  editor.type(input, 'BOX');
  editor.commit(input);
  await imported;
  await waitFor(() => storage.keys('draftOp:').length === 0);
  e4Applied(storage, doneBefore, 'SPEC-R1/DEDUP');
  const products = productsIn(storage, 'G마켓');
  assert.equal(products.length, 1, `같은 원본 상품이 ${products.length}줄: ${JSON.stringify(products.map(pick))}`);
  assert.deepEqual(pick(products[0]), { id: 'old-id', option: 'BOX', optionText: '검정' });
  assert.equal(products[0].totalPrice, 3100, 'E4: 장바구니 값(가격)이 반영되지 않음');
});

// ---- DEDUP: 출처·판매자·상품 번호 없이 품명|규격|금액으로 합침 (N1·N2·N7) ------------------------------
for (const order of [['G마켓', '11번가'], ['11번가', 'G마켓']]) {
  test(`DEDUP: ${order.join(' → ')} 순서로 같은 이름·가격·규격 상품을 가져오면 두 쇼핑몰 품목이 모두 남는다 (N1)`, async () => {
    const storage = createStorage();
    const carts = {
      'G마켓': gCart([gSeller([gCard({ code: 9201, name: '[테스트] 물풀' })])]),
      '11번가': eCart([eSeller([eItem({ seq: 601, product: 7601, name: '[테스트] 물풀' })])])
    };
    // P2 안전 통합: G마켓 가져오기만 파이프라인 드라이버로(11번가는 팝업 경로 그대로), 순서는 그대로
    for (const mall of order) await (mall === 'G마켓' ? importCartPipeline(storage, carts[mall], { mall }) : importCart(storage, carts[mall], { mall }));
    assert.deepEqual(productsIn(storage).map(item => item.source).sort(), ['11번가', 'G마켓'].sort());
  });
}

test('DEDUP G마켓: 같은 쇼핑몰의 다른 판매자(A·B)가 파는 같은 이름·가격 상품은 둘 다 가져온다 (N2)', async () => {
  const storage = createStorage();
  const html = gCart([
    gSeller([gCard({ code: 9301, name: '[테스트] A4 복사용지' })], 'A'),
    gSeller([gCard({ code: 9302, name: '[테스트] A4 복사용지' })], 'B')
  ]);
  assert.equal(productsOf(cartOf(html, 'G마켓')).length, 2, '추출 단계에서는 2개');
  await importCartPipeline(storage, html);
  assert.equal(productsIn(storage, 'G마켓').length, 2, '판매자 B 품목이 중복으로 제외됨');
});

test('DEDUP 11번가: 같은 쇼핑몰의 다른 판매자(s1·s2)가 파는 같은 이름·가격 상품은 둘 다 가져온다 (N2)', async () => {
  const storage = createStorage();
  const html = eCart([
    eSeller([eItem({ seq: 701, product: 7701, name: '[테스트] A4 복사용지', seller: 's1' })], 's1'),
    eSeller([eItem({ seq: 702, product: 7702, name: '[테스트] A4 복사용지', seller: 's2' })], 's2')
  ]);
  assert.equal(productsOf(cartOf(html, '11번가')).length, 2, '추출 단계에서는 2개');
  await importCart(storage, html, { mall: '11번가' });
  assert.equal(productsIn(storage, '11번가').length, 2, '판매자 s2 품목이 중복으로 제외됨');
});

test('DEDUP 회귀 G마켓: 같은 판매자·같은 상품의 다른 옵션(같은 가격)은 둘 다 남는다 (N3)', async () => {
  const storage = createStorage();
  const html = gCart([gSeller([`<li class="cart--basket_item"><input type="checkbox" checked>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=9401">[테스트] 티셔츠</a>
    <div class="box__option-item"><span class="text__option">색상: 빨강</span><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">3,000원</span></div></div>
    <div class="box__option-item"><span class="text__option">색상: 파랑</span><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">3,000원</span></div></div>
  </li>`])]);
  await importCartPipeline(storage, html);
  assert.deepEqual(productsIn(storage, 'G마켓').map(item => item.optionText), ['색상: 빨강', '색상: 파랑']);
});

test('DEDUP 회귀 11번가: 같은 판매자·같은 상품의 다른 옵션(장바구니 줄 2개)은 둘 다 남는다 (N3)', async () => {
  const storage = createStorage();
  const html = eCart([eSeller([
    eItem({ seq: 801, product: 7801, name: '[테스트] 티셔츠', inner: eOpt('색상: 빨강') }),
    eItem({ seq: 802, product: 7801, name: '[테스트] 티셔츠', inner: eOpt('색상: 파랑') })
  ])]);
  await importCart(storage, html, { mall: '11번가' });
  assert.deepEqual(productsIn(storage, '11번가').map(item => item.optionText), ['색상: 빨강', '색상: 파랑']);
});

test('DEDUP G마켓: 판매자 키가 없는 품목끼리는 이름·가격·규격이 같아도 합치지 않는다 (N2·N7)', async () => {
  const storage = createStorage();
  // 판매자 묶음·배송비 표시가 없어 두 상품 모두 판매자 미확인(gm-unverified)
  const html = page(`<ul>${gCard({ code: 9501, name: '[테스트] 지우개' })}${gCard({ code: 9502, name: '[테스트] 지우개' })}</ul>`);
  const extracted = productsOf(cartOf(html, 'G마켓'));
  assert.deepEqual(extracted.map(item => item.sellerKey), ['gm-unverified', 'gm-unverified'], '전제: 판매자 키 없음');
  await importCartPipeline(storage, html);
  assert.equal(productsIn(storage, 'G마켓').length, 2, '서로 다른 상품 번호가 이름·가격으로 합쳐짐');
});

test('DEDUP 11번가: 판매자 키가 없는 품목끼리는 이름·가격·규격이 같아도 합치지 않는다 (N2·N7)', async () => {
  const storage = createStorage();
  const html = eCart([`<div class="seller_box"><ul>${eItem({ seq: 901, product: 7901, name: '[테스트] 지우개', seller: '' })}${eItem({ seq: 902, product: 7902, name: '[테스트] 지우개', seller: '' })}</ul></div>`]);
  const extracted = productsOf(cartOf(html, '11번가'));
  // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): 금액은 행 금액 상자만 — 이 DOM(금액이 행 .total_price 뿐)은 판독 불완전 → 품목 0·가져오기 S3·저장 0.
  //  원래 목적(이름·가격이 같은 서로 다른 줄을 합치지 않음)은 실제 금액 상자가 있는 SUPP-4 가 확인한다.
  assert.deepEqual(extracted.map(item => item.sellerKey), [], '금액 상자 없는 행을 품목으로 만듦');
  assert.equal(cartOf(html, '11번가').coverage.complete, false, '판독 불완전인데 complete');
  await importCart(storage, html, { mall: '11번가' });
  assert.equal(productsIn(storage, '11번가').length, 0, '판독 불완전 가져오기가 목록을 바꿈(S3 아님)');
});

// ---- OPT-R1: 수량 입력란을 포함한 옵션 영역의 옵션 값 누락 ---------------------------------------------
const gOption = html => productsOf(cartOf(html, 'G마켓'))[0];
const eOption = html => productsOf(cartOf(html, '11번가'))[0];

test('OPT-R1 G마켓: 옵션 영역 안에 수량 입력란이 있어도 옵션 값 "색상: 빨강"을 읽는다', () => {
  const item = gOption(gCart([gSeller([gCard({ code: 9601, name: '[테스트] 상품', inner: '<div class="box__option"><span>색상: 빨강</span>%QTY%</div>' })])]));
  assert.equal(item.optionText, '색상: 빨강');
  assert.equal(item.quantity, 1, '수량은 그대로');
});

test('OPT-R1 G마켓: 옵션 글자와 수량 입력란이 같은 옵션 요소에 직접 있어도 입력란을 뺀 옵션 값을 읽는다', () => {
  const item = gOption(gCart([gSeller([gCard({ code: 9602, name: '[테스트] 상품', qty: 2, inner: '<div class="box__option">색상: 빨강 <button>-</button>%QTY%<button>+</button></div>' })])]));
  assert.equal(item.optionText, '색상: 빨강');
  assert.equal(item.quantity, 2);
});

test('OPT-R1 G마켓: 옵션별 행의 옵션 영역에 수량 입력란이 있으면 옵션이 비어 같은 이름·가격 품목이 하나로 합쳐진다 → 둘 다 남아야 함', async () => {
  const row = color => `<div class="box__row"><div class="box__option"><span>색상: ${color}</span><input class="text__count" value="1"></div><div class="box__price-seller"><span class="text__value">3,000원</span></div></div>`;
  const html = gCart([gSeller([`<li class="cart--basket_item"><input type="checkbox" checked>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=9603">[테스트] 티셔츠</a>${row('빨강')}${row('파랑')}</li>`])]);
  const storage = createStorage();
  await importCartPipeline(storage, html);
  assert.equal(productsIn(storage, 'G마켓').length, 2, '옵션별 품목이 하나로 합쳐짐');
  assert.deepEqual(productsIn(storage, 'G마켓').map(item => item.optionText), ['색상: 빨강', '색상: 파랑'], '저장된 옵션');
});

test('OPT-R1 11번가: 옵션 영역 안에 수량 입력란이 있어도 옵션 값 "색상: 빨강"을 읽는다', () => {
  const item = eOption(eCart([eSeller([eItem({ seq: 1001, product: 8001, name: '[테스트] 상품', inner: '<div class="prd_option"><span>색상: 빨강</span>%QTY%</div>' })])]));
  assert.equal(item.optionText, '색상: 빨강');
  assert.equal(item.quantity, 1);
});

// ---- OPT-R2: option 단어가 없는 의미상 옵션 값 ----------------------------------------------------------
test('OPT-R2 G마켓: option 클래스가 없는 선택값 영역 <div class="selected_value">색상: 빨강</div> 을 옵션으로 읽는다', () => {
  const item = gOption(gCart([gSeller([gCard({ code: 9701, name: '[테스트] 상품', inner: '<div class="selected_value">색상: 빨강</div>' })])]));
  assert.equal(item.optionText, '색상: 빨강');
});

test('OPT-R2 11번가: option 클래스가 없는 선택값 영역 <div class="selected_value">색상: 빨강</div> 을 옵션으로 읽는다', () => {
  const item = eOption(eCart([eSeller([eItem({ seq: 1101, product: 8101, name: '[테스트] 상품', inner: '<div class="selected_value">색상: 빨강</div>' })])]));
  assert.equal(item.optionText, '색상: 빨강');
});

// ---- 회귀 방지 ---------------------------------------------------------------------------------------
// Q2 정합성 정리(P2-2d/e 사전 설계): 결정 ③ B·Q4 — 체크 해제 상품은 삭제하지 않고 Excel 제외 상태로 보존한다.
test('P2-2 회귀(결정 ③ B·Q4): 다시 가져오면 체크 해제한 G마켓 상품은 삭제되지 않고 Excel 제외(unchecked) 상태로 남고, 직접 추가 품목과 11번가 품목은 유지된다', async () => {
  const storage = createStorage(seedDraft([
    { id: 'manual', selected: true, name: '직접 추가 연필', option: 'EA', quantity: 1, totalPrice: 500, source: '직접 추가', url: '' },
    { id: 'e1', selected: true, name: '[테스트] 11번가 풀', option: 'EA', quantity: 1, totalPrice: 1000, source: '11번가', sellerKey: 's1', url: '' }
  ]));
  const cart = checkedB => gCart([gSeller([
    gCard({ code: 9801, name: '[테스트] 상품 A' }),
    gCard({ code: 9802, name: '[테스트] 상품 B', checked: checkedB })
  ])]);
  await importCartPipeline(storage, cart(true));
  assert.deepEqual(productsIn(storage, 'G마켓').map(item => item.name), ['[테스트] 상품 A', '[테스트] 상품 B']);
  // 출시 차단 시험 전제 보정(사용자 승인 2026-12-04, 6단계 B — 관측 간격): 1초 동률 구간 안의 연속 가져오기는 제품이 올바르게 보류(관측 순서 S1)한다 —
  //  기존 E4 방식(직전 관측 + 1.2초 뒤 가져오기 + apply 경로 단언)으로 대응 경로를 실제로 타게 한다(기존 단언 무변경)
  const doneBefore = await e4Gap(storage);
  await importCartPipeline(storage, cart(false));
  e4Applied(storage, doneBefore, '결정 ③ B·Q4 체크 해제');
  assert.deepEqual(productsIn(storage, 'G마켓').filter(item => !item.excluded).map(item => item.name), ['[테스트] 상품 A'], '활성 품목은 상품 A 뿐');
  const b = productsIn(storage, 'G마켓').find(item => item.name === '[테스트] 상품 B');
  assert.equal(b?.excluded?.reason, 'unchecked', '체크 해제한 상품 B 가 Excel 제외 상태로 보존되지 않음');
  assert.ok(productsIn(storage).some(item => item.id === 'manual'), '직접 추가 품목 유지');
  assert.ok(productsIn(storage).some(item => item.id === 'e1'), '다른 쇼핑몰 품목 유지');
  assert.deepEqual(conflictRecords(storage), []);
  assert.deepEqual(backups(storage), []);
});

test('P2-2 회귀: 같은 장바구니를 그대로 다시 가져와도 품목이 늘지 않는다 (G마켓·11번가)', async () => {
  const storage = createStorage();
  const g = gCart([gSeller([gCard({ code: 9901, name: '[테스트] 가위' }), gCard({ code: 9902, name: '[테스트] 자' })])]);
  const e = eCart([eSeller([eItem({ seq: 1201, product: 8201, name: '[테스트] 칼' })])]);
  for (let round = 0; round < 2; round++) {
    await importCartPipeline(storage, g);
    await importCart(storage, e, { mall: '11번가' });
  }
  assert.equal(productsIn(storage, 'G마켓').length, 2);
  assert.equal(productsIn(storage, '11번가').length, 1);
  assert.equal(storage.data.draft.items.filter(item => item.shipping).length, 2, '배송비 행도 쇼핑몰마다 1개');
});

// 기존 P2-1R 오탐 방지 사례 (OPT-R1/R2 보완 후에도 유지되어야 함)
const FALSE_POSITIVES = [
  // [이름, G마켓 카드 안 마크업, 11번가 줄 안 마크업]
  ['수량 변경 영역만 (option 클래스 + 수량 입력란)', '<div class="box__option-area"><span>수량</span><button>-</button>%QTY%<button>+</button></div>', '<div class="btn_option_wrap"><span>수량변경</span>%QTY%</div>'],
  ['옵션 영역 안 안내 문장만', '<div class="box__option">옵션 변경 시 가격이 달라질 수 있습니다</div>', '<div class="prd_option">옵션 변경 시 가격이 달라질 수 있습니다</div>'],
  ['옵션: 없음', '<div class="box__option">옵션: 없음</div>', '<div class="prd_option">옵션 : 없음</div>'],
  ['배송 옵션 영역만', '<div class="box__delivery-option">오늘출발</div>', '<div class="delivery_option">오늘출발 마감 14시</div>'],
  ['선택값 영역의 안내 문장', '<div class="selected_value">옵션을 선택해 주세요</div>', '<div class="selected_value">옵션을 선택해 주세요</div>'],
  ['선택 금액 표시', '<div class="selected_price">3,000원</div>', '<div class="selected_price">3,000원</div>']
];
for (const [name, gHtml, eHtml] of FALSE_POSITIVES) {
  test(`P2-2 회귀 G마켓 오탐 방지: ${name} → 옵션 없음`, () => {
    assert.equal(gOption(gCart([gSeller([gCard({ code: 9950, name: '[테스트] 상품', inner: gHtml })])])).optionText, undefined);
  });
  test(`P2-2 회귀 11번가 오탐 방지: ${name} → 옵션 없음`, () => {
    assert.equal(eOption(eCart([eSeller([eItem({ seq: 1301, product: 8301, name: '[테스트] 상품', inner: eHtml })])])).optionText, undefined);
  });
}
