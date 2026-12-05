// P2-2b-R — Codex P2-2ab 검증(docs/verification/2026-11-16-p2-2ab-codex.md) 누락 재현 사례 1~10·NEW-L1·회귀 #4 보강.
// 기대값은 docs/storage-design.md §13 의 공통 안전 최소선(M1~M11)·확정 불변식(N1~N10)·확정 규칙(13-3~13-10)만 근거로 한다.
// 사용자 결정 대기 쟁점 ①~⑤에 따라 달라지는 동작은 여기서 고정하지 않는다(§13-12 "결정 후 추가할 테스트").
// 수정 전(P2-2a-R 시점)에는 재현 테스트가 실패하는 것이 정상이다. 모든 DOM 은 합성 DOM 이며 운영 DOM 은 미검증이다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, loadUtils, ELEVENST } = require('./helpers/dom');
const { createStorage, openEditor, openPopup, importViaPipeline, conflictRecords, seedDraft, sleep, waitFor } = require('./helpers/editor-page');

const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;

// ---- 합성 장바구니 ------------------------------------------------------------------------
// G마켓 상품 카드. qty 가 null 이면 수량 입력란 없음.
function gCard({ code, name, price = '3,000원', qty = 1, checked = true, inner = '', priceHtml }) {
  const qtyHtml = qty === null ? '' : `<input class="text__count" value="${qty}">`;
  const priceBlock = priceHtml ?? `<div class="box__price-seller"><span class="text__value">${price}</span></div>`;
  return `<li class="cart--basket_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${code}">${name}</a>
    ${inner}${qtyHtml}
    ${priceBlock}</li>`;
}
// 한 카드 안의 옵션별 행(행마다 수량·가격)
function gRowsCard({ code, name, rows }) {
  return `<li class="cart--basket_item"><input type="checkbox" checked>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${code}">${name}</a>
    ${rows.map(row => `<div class="box__option-item"><span class="text__option">${row.option}</span><input class="text__count" value="${row.qty ?? 1}"><div class="box__price-seller"><span class="text__value">${row.price ?? '3,000원'}</span></div></div>`).join('')}
  </li>`;
}
function gSeller(cards, seller = 'A', fee = '배송비 2,500원') {
  const info = fee === null ? '' : ` <span class="text__delivery">${fee}</span>`;
  return `<div class="box__seller-group" data-seller="${seller}"><div class="box__seller-info"><span class="text__seller">판매자${seller}</span>${info}</div><ul>${cards.join('')}</ul></div>`;
}
const gCart = sellers => page(`<div class="box__cart">${sellers.join('')}</div>`);
const gOpt = text => `<div class="box__option"><span class="text__option">${text}</span></div>`;

// 11번가 상품 줄. seq 가 null 이면 장바구니 줄 번호(basket_sequence) 없음.
function eItem({ seq, product, name, price = '3,000', seller = 's1', inner = '', qtyName }) {
  const log = seq === null ? `{"content_name":"${name}"}` : `{"basket_sequence":"${seq}","content_name":"${name}"}`;
  const qtyLog = seq === null ? '{"order_quantity":"1"}' : `{"basket_sequence":"${seq}","order_quantity":"1"}`;
  return `<li class="prd_item"><input type="checkbox" checked>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='${log}'>${name}</a></div>
    ${inner}
    <input class="input_count_modify" name="qty_${qtyName ?? seq ?? product}" value="1" data-log-body='${qtyLog}'>
    <div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div></li>`;
}
// 시험 전제 보정(2026-12-05 사용자 승인 A군): 실제 11번가처럼 판매자 영역마다 행 밖 판매자 합계(.total_price) 1개 — 기대값·안전 단언 무변경
function eSeller(items, seller = 's1') {
  return `<div class="seller_box"><ul>${items.join('')}</ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">2,500원</span></div><div class="seller_sum"><span class="total_price"><i class="number">99,999</i>원</span></div></div>`;
}
const eCart = sellers => page(sellers.join(''));
const eOpt = text => `<div class="prd_option"><span class="option_txt">${text}</span></div>`;

// ---- 저장 경로 ------------------------------------------------------------------------------
const isShippingRow = item => item.name === '배송비';
const productsOf = result => result.items.filter(item => !isShippingRow(item));
function cartOf(html, mall, ids) {
  const result = extract(html, mall === '11번가' ? ELEVENST : undefined);
  if (ids) productsOf(result).forEach((item, index) => { if (ids[index]) item.id = ids[index]; });
  return { ok: true, ...result };
}
const popupOf = (storage, html, { mall = 'G마켓', ids } = {}) =>
  openPopup(storage, cartOf(html, mall, ids), mall === '11번가' ? { url: ELEVENST.url } : undefined);
// P2 안전 통합(사용자 승인 2026-11-22): G마켓 고유 기능 종단 테스트용 — 팝업 화면의 쇼핑몰 정책 검사만 건너뛰고
//  제품 코드 그대로의 요청 생성(buildImportOp)·조정자·저장 경로로 가져온다(importCart 와 같은 인자·반환).
async function importCartPipeline(storage, html, { mall = 'G마켓', ids } = {}) {
  const message = await importViaPipeline(storage, cartOf(html, mall, ids), mall === '11번가' ? { url: ELEVENST.url } : {});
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
// 출시 차단 시험 전제 보정(사용자 승인 2026-12-04, 6단계 B — 관측 간격): 두 번째 이후 가져오기를 신뢰 시계 1초 동률 구간 안에서 연달아 제출하면
//  제품은 순서를 판정할 수 없어 올바르게 보류(S1 observation-out-of-order)한다 — 시험이 보려던 대응(reconcile) 경로가 아니다.
//  기존 E4 방식 그대로: 직전 관측 + 1.2초 뒤에 가져오고, 그 가져오기가 실제 apply 경로였는지 단언한다(단언 추가, 기존 단언 무변경).
async function gapImport(storage, html, options, label) {
  const doneBefore = await e4Gap(storage);
  const message = await importCartPipeline(storage, html, options);
  e4Applied(storage, doneBefore, label);
  return message;
}

const productsIn = (storage, source) => (storage.data.draft?.items || []).filter(item => !item.shipping && (!source || item.source === source));
const shippingIn = (storage, source) => (storage.data.draft?.items || []).filter(item => item.shipping && item.source === source);
const pick = item => item && { id: item.id, option: item.option, optionText: item.optionText };
const field = (editor, id, name) => editor.rows()[editor.draft().items.findIndex(item => item.id === id)].querySelector(`[data-field="${name}"]`);
const itemOf = (storage, id) => storage.data.draft.items.find(item => item.id === id);
// 복원 가능한 기록(백업·식별 확인·충돌·보관) 전체의 JSON — M1 "값이 목록 또는 복원 기록에 남는다" 검사용
const recordsText = storage => JSON.stringify(Object.entries(storage.data)
  .filter(([key]) => /^(draftBackup|draftIdentityReview|draftConflict|draftConflictReview|draftOpRejected):/.test(key))
  .map(([, value]) => value));
const identityReviews = storage => storage.keys('draftIdentityReview:');
async function setField(storage, id, name, value) {
  const editor = await openEditor(storage);
  const input = field(editor, id, name);
  editor.type(input, value);
  editor.commit(input);
  const expected = name === 'option' || name === 'name' ? String(value) : Number(value);
  const saved = await waitFor(() => itemOf(storage, id)?.[name] === expected && editor.saveState() === '자동 저장됨', 3000);
  assert.ok(saved, `편집기 ${name}="${value}" 저장 확인`);
  editor.close();
}
const ORIGIN = { v: 1, mall: 'G마켓', seller: 'attr:data-seller=A', sellerEvidence: 'attr', product: 'goodscode:9001', variant: '색상: 빨강', line: '', occ: 1, confidence: 'high' };
const EXTRACTED = { name: '[테스트] 메타 상품', quantity: 1, quantityStatus: '', totalPrice: 3000 };
const metaItem = (extra = {}) => ({ id: 'meta-1', selected: true, name: '[테스트] 메타 상품', option: 'EA', optionText: '색상: 빨강', quantity: 1, totalPrice: 3000, source: 'G마켓', url: 'https://item.gmarket.co.kr/Item?goodscode=9001', sellerKey: 'gm-group-1', origin: { ...ORIGIN }, extracted: { ...EXTRACTED }, ...extra });

// ---- 누락 1: legacy(origin 없음) 첫 재가져오기 (NEW-H4, 쟁점 ① 공통 부분·M1) --------------------------
test('MISS-1/NEW-H4 G마켓 legacy: URL 상품 번호·옵션이 1:1 로 맞는 v1.1.1 품목은 첫 재가져오기에서 id·규격 BOX 유지 (쟁점 ① 두 선택지 공통 보조 대응)', async () => {
  const storage = createStorage(seedDraft([
    { id: 'legacy-1', selected: true, name: '[테스트] 학급 티셔츠', option: 'BOX', optionText: 'RED', quantity: 1, totalPrice: 3000, source: 'G마켓', sellerKey: 'gm-group-1', url: 'https://item.gmarket.co.kr/Item?goodscode=9101' }
  ]));
  await importCartPipeline(storage, gCart([gSeller([gCard({ code: 9101, name: '[테스트] 학급 티셔츠', inner: gOpt('RED') })])]), { ids: ['new-id'] });
  assert.deepEqual(productsIn(storage, 'G마켓').map(pick), [{ id: 'legacy-1', option: 'BOX', optionText: 'RED' }]);
});

test('MISS-1/M1 G마켓 legacy: 보조 대응이 안 되는(URL 없음) 규격 BOX 품목도 재가져오기 후 BOX 값이 목록 또는 복원 기록에 남는다', async () => {
  const storage = createStorage(seedDraft([
    { id: 'legacy-2', selected: true, name: '[테스트] 학급 티셔츠', option: 'BOX', quantity: 1, totalPrice: 3000, source: 'G마켓', url: '' }
  ]));
  await importCartPipeline(storage, gCart([gSeller([gCard({ code: 9102, name: '[테스트] 학급 티셔츠' })])]));
  const inList = (storage.data.draft.items || []).some(item => item.option === 'BOX');
  assert.ok(inList || /"option":"BOX"/.test(recordsText(storage)), '사용자 규격 BOX 가 목록·백업·검토 기록 어디에도 없음(조용한 삭제)');
});

// ---- 누락 2 / NEW-L1: 판매자만 다른 같은 상품 (N2) -------------------------------------------------
test('NEW-L1/NEW-H1/R-L2 G마켓: 같은 goodscode 를 판매자 A·B 묶음이 각각 표시하면(이름·가격 같음) 두 품목으로 추출·저장', async () => {
  const html = gCart([
    gSeller([gCard({ code: 9201, name: '[테스트] A4 복사용지' })], 'A'),
    gSeller([gCard({ code: 9201, name: '[테스트] A4 복사용지' })], 'B')
  ]);
  const extracted = productsOf(cartOf(html, 'G마켓'));
  assert.equal(extracted.length, 2, '추출 단계에서 판매자 B 카드가 합쳐짐');
  // R-L2: 판매자 근거(sellerAnchor 의 data-seller 속성, §13-4)가 A/B 로 다르게 추출되어야 한다 — 판매자를 무시하고
  // 순번(occ)만으로 나눈 구현은 여기서 실패한다.
  assert.deepEqual(extracted.map(item => item.origin?.seller), ['attr:data-seller=A', 'attr:data-seller=B'], 'R-L2: 추출 단계 판매자 근거');
  const storage = createStorage();
  await importCartPipeline(storage, html);
  assert.equal(productsIn(storage, 'G마켓').length, 2, '저장 단계');
  assert.deepEqual(productsIn(storage, 'G마켓').map(item => item.origin?.seller), ['attr:data-seller=A', 'attr:data-seller=B'], 'R-L2: 저장 단계 판매자 근거');
});

test('NEW-L1 11번가: 같은 상품 번호·장바구니 줄 번호 없음, 판매자(s1·s2)만 다른 두 줄 → 두 품목으로 추출·저장', async () => {
  const html = eCart([
    eSeller([eItem({ seq: null, product: 7201, name: '[테스트] A4 복사용지', seller: 's1', qtyName: 'a' })], 's1'),
    eSeller([eItem({ seq: null, product: 7201, name: '[테스트] A4 복사용지', seller: 's2', qtyName: 'b' })], 's2')
  ]);
  const extracted = productsOf(cartOf(html, '11번가'));
  assert.deepEqual(extracted.map(item => item.sellerKey), ['s1', 's2'], '추출 단계에서 판매자 s2 줄이 합쳐짐');
  const storage = createStorage();
  await importCart(storage, html, { mall: '11번가' });
  assert.equal(productsIn(storage, '11번가').length, 2, '저장 단계');
});

// ---- 누락 3 / NEW-H3: import 선적용 → 오래된 편집기 patch 후적용 ------------------------------------
test('MISS-3/NEW-H3 G마켓: 가져오기(가격 3,500원)가 먼저 적용된 뒤 오래된 편집기 규격 저장이 도착해도 규격 BOX·최신 가격·id 가 모두 남는다', async () => {
  const storage = createStorage();
  const cart = price => gCart([gSeller([gCard({ code: 9301, name: '[테스트] 보드마카', price, inner: gOpt('검정') })])]);
  await importCartPipeline(storage, cart('3,000원'), { ids: ['old-id'] });
  const editor = await openEditor(storage);
  // 편집기의 규격 저장 요청 기록 쓰기를 한 번 실패시켜 편집기를 "이전 기준(baseRev)으로 고친 상태"로 남긴다.
  storage.failWhen = value => Object.keys(value).some(key => key.startsWith('draftOp:') && JSON.stringify(value[key]).includes('"BOX"'));
  const input = field(editor, 'old-id', 'option');
  editor.type(input, 'BOX');
  editor.commit(input);
  assert.ok(await waitFor(() => /저장 실패/.test(editor.saveState()), 2000), '전제: 편집기 저장 실패');
  await gapImport(storage, cart('3,500원'), { ids: ['new-id'] }, 'MISS-3 가져오기 선적용'); // 가져오기 선적용 — 시험 전제 보정(6단계, 관측 간격·apply 경로 단언)
  storage.failWhen = null;
  editor.click(editor.$('saveState'));                              // 오래된 편집기 요청 후적용
  await waitFor(() => storage.keys('draftOp:').length === 0 && editor.saveState() === '자동 저장됨', 3000);
  await sleep(400); // 편집기의 후속 저장(있다면)까지 반영
  await waitFor(() => storage.keys('draftOp:').length === 0, 3000);
  const products = productsIn(storage, 'G마켓');
  assert.deepEqual(products.map(item => ({ ...pick(item), totalPrice: item.totalPrice })), [{ id: 'old-id', option: 'BOX', optionText: '검정', totalPrice: 3500 }]);
  assert.deepEqual(conflictRecords(storage), [], '사용자는 규격만, 장바구니는 가격만 바꿨으므로 충돌 아님(M11)');
  editor.close();
});

// ---- 누락 4: N7/N9/complete ------------------------------------------------------------------------
const twinRows = (rows, code = 9401) => gCart([gSeller([gRowsCard({ code, name: '[테스트] 티셔츠', rows })])]);

test('MISS-4/NEW-H2 G마켓: 한 장바구니의 같은 상품·같은 옵션 줄 2개는 둘 다 저장된다 (N9)', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, twinRows([{ option: '색상: 빨강' }, { option: '색상: 빨강' }]));
  assert.equal(productsIn(storage, 'G마켓').length, 2);
});

// Q2 정합성 정리(P2-2d/e 사전 설계): R-H1·M12 — 안정적 줄 근거 없이 사용자 입력(EA/BOX)이 다른 두 행은 순번으로
// 승계하지 않고 S1(order-unstable)로 둔다(두 행 값 그대로, 자동 대응 없음).
test('MISS-4/NEW-H2·R-H1 G마켓: 같은 상품·같은 옵션 줄 2개(사용자 규격 EA/BOX 상이)를 다시 가져오면 순번으로 승계하지 않고 S1, 두 행 id·규격 그대로', async () => {
  const storage = createStorage();
  const html = twinRows([{ option: '색상: 빨강', qty: 1 }, { option: '색상: 빨강', qty: 2, price: '6,000원' }]);
  await importCartPipeline(storage, html, { ids: ['row-a', 'row-b'] });
  assert.equal(productsIn(storage, 'G마켓').length, 2, '전제: 첫 가져오기에서 두 줄');
  await setField(storage, 'row-b', 'option', 'BOX');
  // 시험 전제 보정(6단계 B, NEW-H2·R-H1): 같은 장바구니 값이면 변경 없음(unchanged)으로 끝나 대응 판정을 보지 못한다 — 두 줄 가격만 바꾸고(줄 수·옵션·순서 그대로) apply 경로를 단언
  await gapImport(storage, twinRows([{ option: '색상: 빨강', qty: 1, price: '3,100원' }, { option: '색상: 빨강', qty: 2, price: '6,100원' }]), { ids: ['new-a', 'new-b'] }, 'NEW-H2·R-H1');
  assert.deepEqual(productsIn(storage, 'G마켓').map(item => ({ id: item.id, option: item.option })), [{ id: 'row-a', option: 'EA' }, { id: 'row-b', option: 'BOX' }]);
  assert.equal(identityReviews(storage).length, 1, 'S1(order-unstable) 없음');
});

test('MISS-4/S1 G마켓: 같은 묶음 줄 수가 2→1 로 바뀌면(어느 줄인지 모름) 기존 두 품목을 지우지 않고 식별 확인(S1) 기록 — 충돌(S2)·불완전(S3)과 구분', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, twinRows([{ option: '색상: 빨강' }, { option: '색상: 빨강' }]), { ids: ['row-a', 'row-b'] });
  await importCartPipeline(storage, twinRows([{ option: '색상: 빨강' }]), { ids: ['new-a'] });
  assert.deepEqual(productsIn(storage, 'G마켓').map(item => item.id).sort(), ['row-a', 'row-b'], '모호한 묶음의 기존 품목을 지우거나 바꿈(M4)');
  assert.equal(identityReviews(storage).length, 1, 'S1 기록(draftIdentityReview:*) 없음');
  assert.equal(Object.keys(storage.data.draft.openIdentityReviews || {}).length, 1, 'S1 열린 표식 없음');
  assert.deepEqual(conflictRecords(storage), [], 'S1 을 저장 충돌(S2)로 섞음');
  assert.notEqual(storage.data.draft.importStatus?.['G마켓']?.state, 'incomplete', 'S1 을 불완전 추출(S3)로 섞음');
});

test('MISS-4/S1 G마켓: 식별 확인(S1)이 남아 있으면 Excel 을 만들지 않는다', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, twinRows([{ option: '색상: 빨강' }, { option: '색상: 빨강' }]), { ids: ['row-a', 'row-b'] });
  await importCartPipeline(storage, twinRows([{ option: '색상: 빨강' }]));
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, '어느 품목이 맞는지 모르는 상태에서 Excel 생성');
  editor.close();
});

test('MISS-4/M3/S3 G마켓: 한 상품의 가격을 읽지 못한 불완전 추출에서는 기존 품목을 지우지 않고 S3 상태만 기록 — S1·S2 와 구분', async () => {
  const storage = createStorage();
  const cards = unreadable => gCart([gSeller([
    gCard({ code: 9501, name: '[테스트] 상품 A' }),
    gCard({ code: 9502, name: '[테스트] 상품 B', priceHtml: unreadable ? '<div class="box__info">가격 정보를 불러오는 중</div>' : undefined })
  ])]);
  await importCartPipeline(storage, cards(false), { ids: ['item-a', 'item-b'] });
  const second = cartOf(cards(true), 'G마켓');
  assert.equal(productsOf(second).length, 1, '전제: 두 번째 추출에서 상품 B 를 읽지 못함');
  await importCartPipeline(storage, cards(true));
  assert.ok(productsIn(storage, 'G마켓').some(item => item.id === 'item-b'), '불완전 추출에서 읽지 못한 기존 품목 B 를 삭제(M3)');
  assert.equal(storage.data.draft.importStatus?.['G마켓']?.state, 'incomplete', 'S3 상태(importStatus) 없음');
  assert.deepEqual(identityReviews(storage), [], 'S3 를 식별 확인(S1)으로 섞음');
  assert.deepEqual(conflictRecords(storage), [], 'S3 를 저장 충돌(S2)로 섞음');
});

// WEAK #11 보강(P2-2b-R2): 결정 ③ B(M13) 이후 "제거"는 삭제가 아니라 Excel 제외 상태 전환이다.
// Q2 정합성 정리(P2-2d/e 사전 설계): Q4 — 보존(Excel 제외)은 체크 해제만.
// 설계-R(확정 정책 Q4, 2026-11-17): 추출 결과에 없다는 사실만으로는 삭제로 확정하지 않는다. "실제 삭제의 충분한 근거"의 DOM 측면은
// G0 미확정이므로 합성 DOM 의 단순 부재는 삭제 근거가 아니다 → 사라진 상품은 보존하고 S1(removal-unconfirmed) 검토로 남긴다(§14-3-12).
test('MISS-4/M11·M13·Q4 회귀(WEAK #11 보강): 완전 판독에서 장바구니 추출 결과에 없을 뿐인 상품은 삭제되지 않고 보존되며(검토 S1), 남은 상품은 id·메타데이터 유지, S2·S3 없음', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, gCart([gSeller([gCard({ code: 9511, name: '[테스트] 남는 상품' }), gCard({ code: 9512, name: '[테스트] 지운 상품' })])]), { ids: ['keep', 'gone'] });
  await gapImport(storage, gCart([gSeller([gCard({ code: 9511, name: '[테스트] 남는 상품' })])]), { ids: ['new-keep'] }, 'MISS-4 Q4');
  const active = productsIn(storage, 'G마켓').filter(item => !item.excluded);
  // 시험 전제 보정(6단계 B, Q4): 추출 결과에 없을 뿐인 상품은 삭제·Excel 제외 없이 활성으로 보존(S1 검토)된다 — 활성 목록에 남는 것이 Q4 와 같은 의미(아래 단언들과 일치)
  assert.deepEqual(active.map(item => item.id), ['keep', 'gone'], '남은 상품의 id 유지');
  assert.ok(active[0].origin && active[0].extracted, '남은 상품의 origin·extracted');
  assert.ok(itemOf(storage, 'gone'), 'Q4: 단순 부재만으로 삭제함(충분한 근거 없음)');
  assert.ok(identityReviews(storage).some(key => JSON.stringify(storage.data[key]).includes('removal-unconfirmed')), 'Q4: 원인 불확실한 부재가 검토(S1 removal-unconfirmed)로 보존되지 않음');
  assert.deepEqual(conflictRecords(storage), []);
  assert.equal(storage.data.draft.importStatus?.['G마켓'], undefined, 'S3 상태 없음');
});

// WEAK #12 보강(P2-2b-R2): 기존 품목 id 유지, 새 품목의 origin·extracted 생성, 상태 정리까지 확인.
test('MISS-4/M11 회귀(WEAK #12 보강): 다시 가져오기에서 새로 담은 상품은 확인 없이 추가되고(origin·extracted 생성), 기존 상품 id 는 유지, S1·S2·S3 없음', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, gCart([gSeller([gCard({ code: 9521, name: '[테스트] 기존 상품' })])]), { ids: ['old'] });
  await gapImport(storage, gCart([gSeller([gCard({ code: 9521, name: '[테스트] 기존 상품' }), gCard({ code: 9522, name: '[테스트] 새 상품' })])]), { ids: ['old-again', 'fresh'] }, 'MISS-4 WEAK#12');
  assert.deepEqual(productsIn(storage, 'G마켓').map(item => ({ id: item.id, name: item.name })), [{ id: 'old', name: '[테스트] 기존 상품' }, { id: 'fresh', name: '[테스트] 새 상품' }]);
  const fresh = itemOf(storage, 'fresh');
  assert.ok(fresh.origin && fresh.extracted, '새 품목의 origin·extracted');
  assert.deepEqual(conflictRecords(storage), []);
  assert.deepEqual(identityReviews(storage), []);
  assert.equal(storage.data.draft.importStatus?.['G마켓'], undefined, 'S3 상태 없음');
});

// ---- 누락 5: 식별 메타데이터 보존 (M7) ------------------------------------------------------------
test('MISS-5/M7 normalizeItem 은 origin·extracted 를 그대로 보존한다', () => {
  const U = loadUtils();
  const normalized = U.normalizeItem(metaItem());
  assert.deepEqual(normalized.origin, ORIGIN);
  assert.deepEqual(normalized.extracted, EXTRACTED);
});

test('MISS-5/M7 편집기에서 품명을 고쳐 저장해도 origin·extracted 가 남는다', async () => {
  const storage = createStorage(seedDraft([metaItem()]));
  await setField(storage, 'meta-1', 'name', '[테스트] 고친 품명');
  assert.deepEqual(itemOf(storage, 'meta-1').origin, ORIGIN);
  assert.deepEqual(itemOf(storage, 'meta-1').extracted, EXTRACTED);
});

// ---- 누락 6 / NEW-H1: 같은 goodscode 카드 2개 --------------------------------------------------------
test('MISS-6/NEW-H1 G마켓: 같은 goodscode 카드 2개(수량 입력란 없음)는 두 품목으로, 각자 품명으로 추출된다', () => {
  const html = gCart([gSeller([
    gCard({ code: 9601, name: '[테스트] 카드 1호', qty: null }),
    gCard({ code: 9601, name: '[테스트] 카드 2호', qty: null })
  ])]);
  assert.deepEqual(productsOf(cartOf(html, 'G마켓')).map(item => item.name), ['[테스트] 카드 1호', '[테스트] 카드 2호']);
});

test('MISS-6/NEW-H1 G마켓: 같은 goodscode 카드 2개(각자 수량 입력란)의 품명이 서로 섞이지 않는다', () => {
  const html = gCart([gSeller([
    gCard({ code: 9602, name: '[테스트] 카드 1호' }),
    gCard({ code: 9602, name: '[테스트] 카드 2호', qty: 2, price: '6,000원' })
  ])]);
  assert.deepEqual(productsOf(cartOf(html, 'G마켓')).map(item => item.name), ['[테스트] 카드 1호', '[테스트] 카드 2호']);
});

// ---- 누락 7: 공용 필드 3자 비교 (M2·M6·M11) ----------------------------------------------------------
const one = ({ qty = 1, price = '3,000원' } = {}) => gCart([gSeller([gCard({ code: 9701, name: '[테스트] 풀', qty, price })])]);

test('MISS-7/M11 G마켓: 장바구니 값만 바뀐 재가져오기(수량 1→2, 가격 3,000→6,000원)는 확인 없이 반영되고 id·사용자 규격 유지', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, one(), { ids: ['old-id'] });
  await setField(storage, 'old-id', 'option', 'BOX');
  await gapImport(storage, one({ qty: 2, price: '6,000원' }), { ids: ['new-id'] }, 'MISS-7/M11');
  assert.deepEqual(productsIn(storage, 'G마켓').map(item => ({ id: item.id, option: item.option, quantity: item.quantity, totalPrice: item.totalPrice })),
    [{ id: 'old-id', option: 'BOX', quantity: 2, totalPrice: 6000 }]);
  assert.deepEqual(conflictRecords(storage), []);
  assert.deepEqual(identityReviews(storage), []);
});

test('MISS-7 G마켓: 사용자가 품명만 고치고 장바구니는 그대로면 다시 가져와도 고친 품명이 유지된다', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, one(), { ids: ['old-id'] });
  await setField(storage, 'old-id', 'name', '물풀 (교무실용)');
  const doneBefore = await e4Gap(storage);
  await importCartPipeline(storage, one({ price: '3,100원' }), { ids: ['new-id'] }); // E4: 장바구니 값(가격)을 실제로 바꿔 대응 경로 실행
  e4Applied(storage, doneBefore, 'MISS-7 품명');
  assert.deepEqual(productsIn(storage, 'G마켓').map(item => ({ id: item.id, name: item.name, totalPrice: item.totalPrice })), [{ id: 'old-id', name: '물풀 (교무실용)', totalPrice: 3100 }]);
});

test('MISS-7 G마켓: 사용자와 장바구니가 수량을 같은 값(2)으로 바꾸면 충돌 없이 그 값이다', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, one(), { ids: ['old-id'] });
  await setField(storage, 'old-id', 'quantity', 2);
  const doneBefore = await e4Gap(storage);
  await importCartPipeline(storage, one({ qty: 2, price: '6,000원' }), { ids: ['new-id'] });
  e4Applied(storage, doneBefore, 'MISS-7 같은 값');
  assert.deepEqual(productsIn(storage, 'G마켓').map(item => ({ id: item.id, quantity: item.quantity })), [{ id: 'old-id', quantity: 2 }]);
  assert.deepEqual(conflictRecords(storage), []);
});

test('MISS-7/M2 G마켓: 사용자 수량 4·장바구니 수량 3 으로 서로 다르게 바뀌어도 한 줄로 남고 두 값 모두 목록 또는 기록에 보존된다 (처리 방식은 쟁점 ②)', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, one(), { ids: ['old-id'] });
  await setField(storage, 'old-id', 'quantity', 4);
  const doneBefore = await e4Gap(storage);
  await importCartPipeline(storage, one({ qty: 3, price: '9,000원' }), { ids: ['new-id'] });
  e4Applied(storage, doneBefore, 'MISS-7/M2');
  const products = productsIn(storage, 'G마켓');
  assert.deepEqual(products.map(item => item.id), ['old-id'], '같은 원본 상품은 한 줄, 기존 id');
  const everywhere = JSON.stringify(products) + recordsText(storage);
  assert.match(everywhere, /"quantity":4/, '사용자 수량 4 가 사라짐');
  assert.match(everywhere, /"quantity":3/, '장바구니 수량 3 이 사라짐');
});

// ---- 누락 8: 식별키 안정성·요청 내용 비교 ------------------------------------------------------------
test('MISS-8 G마켓: 판매자 묶음 순서가 바뀌어(gm-group 번호 변경) 다시 가져와도 id·규격이 유지된다', async () => {
  const storage = createStorage();
  const sellerA = gSeller([gCard({ code: 9801, name: '[테스트] 가위' })], 'A');
  const sellerB = gSeller([gCard({ code: 9802, name: '[테스트] 자' })], 'B');
  await importCartPipeline(storage, gCart([sellerA, sellerB]), { ids: ['scissors', 'ruler'] });
  await setField(storage, 'scissors', 'option', 'BOX');
  const reordered = gCart([sellerB, gSeller([gCard({ code: 9801, name: '[테스트] 가위', price: '3,100원' })], 'A')]); // E4: 가격을 바꿔 대응 경로 실행
  const before = itemOf(storage, 'scissors').sellerKey;
  const after = productsOf(cartOf(reordered, 'G마켓')).find(item => item.name === '[테스트] 가위').sellerKey;
  assert.notEqual(before, after, `전제: 배송 그룹 번호가 바뀜 (${before} → ${after})`);
  const doneBefore = await e4Gap(storage);
  await importCartPipeline(storage, reordered, { ids: ['new-ruler', 'new-scissors'] });
  e4Applied(storage, doneBefore, 'MISS-8 판매자 순서');
  const scissors = productsIn(storage, 'G마켓').find(item => item.name === '[테스트] 가위');
  assert.deepEqual(pick(scissors), { id: 'scissors', option: 'BOX', optionText: undefined });
  assert.equal(scissors.totalPrice, 3100, 'E4: 장바구니 값(가격)이 반영되지 않음');
});

test('MISS-8/NEW-M1 11번가: 기존 품목에는 장바구니 줄 번호가 있고 새 추출에는 없을 때(서로 유일한 후보) 같은 품목으로 대응해 id·규격 유지', async () => {
  const storage = createStorage();
  await importCart(storage, eCart([eSeller([eItem({ seq: 801, product: 7801, name: '[테스트] 색연필', inner: eOpt('24색') })])]), { mall: '11번가', ids: ['old-id'] });
  await setField(storage, 'old-id', 'option', 'BOX');
  const doneBefore = await e4Gap(storage);
  await importCart(storage, eCart([eSeller([eItem({ seq: null, product: 7801, name: '[테스트] 색연필', inner: eOpt('24색'), qtyName: 'x' })])]), { mall: '11번가', ids: ['new-id'] });
  e4Applied(storage, doneBefore, 'MISS-8/NEW-M1 서로 유일');
  assert.deepEqual(productsIn(storage, '11번가').map(pick), [{ id: 'old-id', option: 'BOX', optionText: '24색' }]);
});

test('MISS-8/NEW-M1 11번가: 줄 번호가 다른 기존 두 줄이 줄 번호 없는 새 줄 하나의 후보이면(비추이) 자동 대응하지 않고 둘 다 보존 + 식별 확인(S1)', async () => {
  const storage = createStorage();
  await importCart(storage, eCart([eSeller([
    eItem({ seq: 811, product: 7811, name: '[테스트] 색연필', inner: eOpt('24색') }),
    eItem({ seq: 812, product: 7811, name: '[테스트] 색연필', inner: eOpt('24색') })
  ])]), { mall: '11번가', ids: ['line-1', 'line-2'] });
  assert.equal(productsIn(storage, '11번가').length, 2, '전제: 줄 번호가 다른 두 줄 저장');
  await importCart(storage, eCart([eSeller([eItem({ seq: null, product: 7811, name: '[테스트] 색연필', inner: eOpt('24색'), qtyName: 'x' })])]), { mall: '11번가' });
  assert.deepEqual(productsIn(storage, '11번가').map(item => item.id).sort(), ['line-1', 'line-2']);
  assert.equal(identityReviews(storage).length, 1, 'S1 기록 없음');
});

async function storeClient(storage) {
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  return popup.window.DraftStore;
}
test('MISS-8/NEW-M3: 같은 requestId 로 complete·seen 만 다른 가져오기 요청은 다시 적용하지 않고 보관(rejected)한다', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  // d3-1-R(D31-N1, 사용자 승인 2026-11-20): 첫 요청이 S3·invalid 가 아니라 실제 적용 경로(§14-7-26 2절 ⑥)로 들어가도록 이 fixture 안에서만
  //  품목에 계약 형식 origin, seen 에 같은 origin 을 selected:true, 실제 추출기 형식의 완전 판독 근거(coverage.complete:true)를 둔다.
  const origin = { v: 1, mall: 'G마켓', seller: null, sellerEvidence: 'none', product: 'goodscode:1', productEvidence: 'goodscode', variant: '', line: null, lineEvidence: 'none', occ: 1, confidence: 'high' };
  const coverage = { links: 1, cards: 1, roots: 1, items: 1, excluded: [], unread: [], mergedCards: 0, rowEvidence: 'quantity-controls', rowControls: 1, nestedCards: 0, complete: true, products: [{ key: 'goodscode:1||-|-', selected: true }] };
  const op = { type: 'import', source: 'popup', mall: 'G마켓', baseSeq: 0, requestId: DS.newRequestId(), items: [{ id: 'x', selected: true, name: '[테스트] 상품', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '', origin }], coverage, seen: [{ origin: { product: 'goodscode:1', variant: '', seller: null, line: null, occ: 1 }, selected: true }], complete: true };
  const first = await DS.submit(op);
  assert.ok(['applied', 'duplicate'].includes(first.status));
  // 실제 적용 경로: 결과·완료 기록에 S3(importStatus incomplete)·invalid 표지가 없고, 품목이 draft 에 추가되며 S3 보류 상태가 남지 않는다
  await waitFor(() => storage.keys('draftOp:').length === 0);
  const result = storage.data.draft.opResults[op.requestId];
  assert.equal(result?.status, 'applied', `첫 요청 결과 ${JSON.stringify(result)}`);
  assert.equal(result.importStatus, undefined, '첫 요청이 S3(불완전·모순) 경로로 처리됨');
  assert.ok(!result.unchanged && result.observation === undefined, '첫 요청이 적용 경로가 아님(unchanged·out-of-order)');
  assert.equal(result.added, 1, '첫 요청 품목이 적용되지 않음');
  assert.equal(storage.data.draft.importStatus?.['G마켓'], undefined, 'S3 보류 상태가 남음');
  const added = storage.data.draft.items.filter(item => item.source === 'G마켓' && !item.shipping);
  assert.deepEqual(added.map(item => ({ name: item.name, option: item.option, totalPrice: item.totalPrice, product: item.origin?.product })), [{ name: '[테스트] 상품', option: 'EA', totalPrice: 1000, product: 'goodscode:1' }], '품목이 draft 에 반영되지 않음');
  const done = JSON.parse(JSON.stringify(storage.data.draft.done[op.requestId]));
  const items = JSON.parse(JSON.stringify(storage.data.draft.items));
  const v1 = await DS.submit({ ...op, complete: false });
  const v2 = await DS.submit({ ...op, seen: [] });
  assert.equal(v1.status, 'rejected', 'complete 차이를 같은 내용으로 봄');
  assert.equal(v2.status, 'rejected', 'seen 차이를 같은 내용으로 봄');
  // P-8 조건 ② rejection writer(cond3:54 P2, 2026-12-03): 이전 기대 두 변형이 done.x 에 각각 다른 해시로 격리(conflicting-duplicate)
  //  → import 변형은 request-id-reused rejection. 내용마다 다른 rejectionId·원문 격리(kind request-id-reused) 1건씩, 원래 완료 기록 전체·품목 불변.
  const after = JSON.parse(JSON.stringify(storage.data.draft.done[op.requestId]));
  assert.deepEqual(after, done, '원래 완료 기록(t·h·hv·s)이 바뀜(변형 증거 기록 포함)');
  for (const v of [v1, v2]) {
    assert.equal(v.code, 'request-id-reused', `변형 거부 사유 ${v.code}`);
    assert.equal(v.sourceRequestId, op.requestId);
    assert.equal(storage.data.draft.done[v.rejectionId]?.rv, 'import-reject:v1', 'rejection 완료 기록 없음');
  }
  assert.notEqual(v1.rejectionId, v2.rejectionId, '두 변형이 각각 다른 rejection 으로 기록되지 않음');
  const quarantined = storage.keys('draftOpRejected:').map(key => storage.data[key]).filter(record => record.op?.requestId === op.requestId);
  assert.equal(quarantined.length, 2, '두 변형 원문이 각각 격리 보존되지 않음');
  assert.ok(quarantined.every(record => record.kind === 'request-id-reused'));
  assert.deepEqual(storage.keys('draftOp:'), [], 'rejection 확인 뒤 pending 정리 안 됨');
  assert.deepEqual(JSON.parse(JSON.stringify(storage.data.draft.items)), items, '변형 요청으로 품목·사용자 입력이 바뀜');
});

test('MISS-8/NEW-M3 회귀: 같은 requestId 로 편집기 변경의 baseItem 만 다른 요청은 다시 적용하지 않고 보관(rejected)한다', async () => {
  const storage = createStorage(seedDraft([metaItem()]));
  const DS = await storeClient(storage);
  const op = { type: 'patch', source: 'editor', baseSeq: 0, requestId: DS.newRequestId(), changes: [{ id: 'meta-1', item: metaItem({ option: 'BOX' }), baseRev: 0, baseItem: metaItem() }] };
  assert.ok(['applied', 'duplicate'].includes((await DS.submit(op)).status));
  assert.equal((await DS.submit({ ...op, changes: [{ ...op.changes[0], baseItem: metaItem({ name: '다른 기준' }) }] })).status, 'rejected');
});

// ---- 누락 9: 배송비 사용자 입력 (M1, 범위는 쟁점 ④) --------------------------------------------------
// 판매자 배송비 표시가 없어 배송비가 미확인(unknown)으로 들어오는 장바구니
const noFeeCart = () => gCart([gSeller([gCard({ code: 9901, name: '[테스트] 지우개' })], 'A', null)]);

test('MISS-9/M1 G마켓: 사용자가 미확인 배송비에 입력한 3,000원은 다시 가져오기 후 목록 또는 복원 기록에 남는다', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, noFeeCart());
  const [ship] = shippingIn(storage, 'G마켓');
  assert.equal(ship?.shipping.status, 'unknown', '전제: 미확인 배송비 행');
  await setField(storage, ship.id, 'totalPrice', 3000);
  const doneBefore = await e4Gap(storage);
  await importCartPipeline(storage, noFeeCart());
  e4Applied(storage, doneBefore, 'MISS-9 3,000');
  const inList = shippingIn(storage, 'G마켓').some(item => item.totalPrice === 3000);
  assert.ok(inList || /"totalPrice":3000/.test(recordsText(storage)), '사용자가 입력한 배송비 3,000원이 목록·기록 어디에도 없음');
  // E4(Q2): 같은 배송 그룹(구성원·판매자 정확 대응)이면 같은 행(id)에 사용자 금액 그대로
  assert.deepEqual(shippingIn(storage, 'G마켓').filter(item => !item.excluded).map(item => ({ id: item.id, totalPrice: item.totalPrice })), [{ id: ship.id, totalPrice: 3000 }], 'E4: 같은 배송 그룹의 사용자 배송비가 같은 행에 승계되지 않음');
});

test('MISS-9/M1 G마켓: 사용자의 무료배송 확인(confirmedByUser)은 다시 가져오기 후 목록 또는 복원 기록에 남는다', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, noFeeCart());
  const [ship] = shippingIn(storage, 'G마켓');
  const editor = await openEditor(storage);
  const index = editor.draft().items.findIndex(item => item.id === ship.id);
  editor.click(editor.row(index).querySelector('.free'));
  assert.ok(await waitFor(() => itemOf(storage, ship.id)?.shipping?.confirmedByUser === true && editor.saveState() === '자동 저장됨', 3000), '전제: 무료배송 확인 저장');
  editor.close();
  const doneBefore = await e4Gap(storage);
  await importCartPipeline(storage, noFeeCart());
  e4Applied(storage, doneBefore, 'MISS-9 무료 확인');
  const inList = shippingIn(storage, 'G마켓').some(item => item.shipping.confirmedByUser === true);
  assert.ok(inList || /"confirmedByUser":true/.test(recordsText(storage)), '무료배송 확인이 목록·기록 어디에도 없음');
  // E4(Q2): 같은 배송 그룹이면 같은 행(id)에 무료 확인 그대로
  assert.deepEqual(shippingIn(storage, 'G마켓').filter(item => !item.excluded).map(item => ({ id: item.id, confirmedByUser: item.shipping.confirmedByUser })), [{ id: ship.id, confirmedByUser: true }], 'E4: 같은 배송 그룹의 무료 확인이 같은 행에 승계되지 않음');
});

// ---- 누락 10: XLSX 5열 (M9) ---------------------------------------------------------------------------
test('MISS-10/M9: origin·extracted 가 있는 품목도 Excel 행은 5열(내용/규격/단위/수량/예상단가)이다', () => {
  const U = loadUtils();
  assert.deepEqual(U.exportRows([metaItem({ option: 'BOX' })]), [
    ['내용', '규격', '단위', '수량', '예상단가'],
    ['[테스트] 메타 상품', 'BOX', '', 1, 3000]
  ]);
});

test('MISS-10/M9: 편집기 Excel 파일도 메타데이터 품목에서 5열만 만든다', async () => {
  const storage = createStorage(seedDraft([metaItem({ option: 'BOX' })]));
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await waitFor(() => editor.calls.files.length === 1);
  assert.deepEqual(editor.calls.files[0].rows, [
    ['내용', '규격', '단위', '수량', '예상단가'],
    ['[테스트] 메타 상품', 'BOX', '', 1, 3000]
  ]);
  editor.close();
});

// ---- 회귀 #4 보강 (Codex WEAK): 같은 장바구니 2회 → id·규격 유지 + 장바구니 값 갱신 ----------------------
test('회귀#4-R/M6·M11 G마켓: 같은 장바구니를 두 번 가져오면 id·사용자 규격이 유지되고 바뀐 장바구니 가격은 반영된다', async () => {
  const storage = createStorage();
  const cart = priceB => gCart([gSeller([gCard({ code: 9951, name: '[테스트] 가위' }), gCard({ code: 9952, name: '[테스트] 자', price: priceB })])]);
  await importCartPipeline(storage, cart('3,000원'), { ids: ['scissors', 'ruler'] });
  await setField(storage, 'scissors', 'option', 'BOX');
  await gapImport(storage, cart('4,000원'), { ids: ['new-1', 'new-2'] }, '회귀#4-R');
  assert.deepEqual(productsIn(storage, 'G마켓').map(item => ({ id: item.id, option: item.option, totalPrice: item.totalPrice })), [
    { id: 'scissors', option: 'BOX', totalPrice: 3000 },
    { id: 'ruler', option: 'EA', totalPrice: 4000 }
  ]);
});
