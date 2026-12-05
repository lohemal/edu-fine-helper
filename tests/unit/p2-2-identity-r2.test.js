// P2-2b-R2 — Codex P2-2ab-R 재검증(docs/verification/2026-11-16-p2-2ab-r-codex.md) R-H1·R-M1·R-M2 와
// 사용자 확정 결정 ①~⑤(D1~D5, 2026-11-16), S1/S2/S3/Excel 제외 상태 구분, 정상 갱신(M11·M13) 재현 테스트.
// 기대값은 docs/storage-design.md §13(13-11 확정 규칙, 13-15~13-20, M1~M15)을 근거로 한다.
// 수정 전(P2-2a-R2 시점)에는 재현 테스트가 실패하는 것이 정상이다. 모든 DOM 은 합성 DOM 이며 운영 DOM 은 미검증이다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST } = require('./helpers/dom');
const { createStorage, openEditor, openPopup, importViaPipeline, conflictRecords, seedDraft, sleep, waitFor } = require('./helpers/editor-page');

const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;

// ---- 합성 장바구니 ------------------------------------------------------------------------
function gCard({ code, name, price = '3,000원', qty = 1, checked = true, priceHtml }) {
  return `<li class="cart--basket_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${code}">${name}</a>
    <input class="text__count" value="${qty}">
    ${priceHtml ?? `<div class="box__price-seller"><span class="text__value">${price}</span></div>`}</li>`;
}
// 한 카드 안의 옵션별 행(행마다 수량·가격)
function gRowsCard({ code, name, rows, checked = true }) {
  return `<li class="cart--basket_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${code}">${name}</a>
    ${rows.map(row => `<div class="box__option-item"><span class="text__option">${row.option}</span><input class="text__count" value="${row.qty ?? 1}"><div class="box__price-seller"><span class="text__value">${row.price ?? '3,000원'}</span></div></div>`).join('')}
  </li>`;
}
function gSeller(cards, seller = 'A', fee = '배송비 2,500원') {
  const info = fee === null ? '' : ` <span class="text__delivery">${fee}</span>`;
  return `<div class="box__seller-group" data-seller="${seller}"><div class="box__seller-info"><span class="text__seller">판매자${seller}</span>${info}</div><ul>${cards.join('')}</ul></div>`;
}
const gCart = sellers => page(`<div class="box__cart">${sellers.join('')}</div>`);
function eItem({ seq, product, name, price = '3,000', seller = 's1', inner = '' }) {
  return `<li class="prd_item"><input type="checkbox" checked>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}" data-log-body='{"basket_sequence":"${seq}","content_name":"${name}"}'>${name}</a></div>
    ${inner}
    <input class="input_count_modify" name="qty_${seq}" value="1" data-log-body='{"basket_sequence":"${seq}","order_quantity":"1"}'>
    <div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div></li>`;
}
function eSeller(items, seller = 's1') {
  return `<div class="seller_box"><ul>${items.join('')}</ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">2,500원</span></div></div>`;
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
const activeIn = (storage, source) => productsIn(storage, source).filter(item => !item.excluded);
const shippingIn = (storage, source) => (storage.data.draft?.items || []).filter(item => item.shipping && item.source === source);
const itemOf = (storage, id) => storage.data.draft.items.find(item => item.id === id);
const field = (editor, id, name) => editor.rows()[editor.draft().items.findIndex(item => item.id === id)].querySelector(`[data-field="${name}"]`);
const reviewKeys = storage => storage.keys('draftIdentityReview:');
const reviews = storage => reviewKeys(storage).map(key => storage.data[key]);
const openReviews = storage => Object.keys(storage.data.draft?.openIdentityReviews || {});
const openConflicts = storage => Object.keys(storage.data.draft?.openConflicts || {});
const importState = (storage, mall = 'G마켓') => storage.data.draft?.importStatus?.[mall]?.state;
const recordsText = storage => JSON.stringify(Object.entries(storage.data)
  .filter(([key]) => /^(draftBackup|draftIdentityReview|draftConflict|draftConflictReview|draftOpRejected):/.test(key))
  .map(([, value]) => value));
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
// 편집기에서 Excel 만들기를 눌러 파일이 만들어지는지(차단 여부) 확인한다.
async function exportFiles(storage) {
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  const files = editor.calls.files;
  editor.close();
  return files;
}
// 시험 전제 보정(6단계 B, D3 체크 해제 BOX): 미확인 배송비 경고 창(#exportDialog)이 열리면 [그대로 내보내기]로 확인한다 — 경고 확인은 Excel 차단(S1·S2)과 별개의
//  사용자 확인 단계이며, 시험이 보려는 것은 제외 품목이 Excel 행에서 빠지는지다(행 단언 무변경). 경고 창이 없으면 exportFiles 와 같다.
async function exportFilesConfirmed(storage) {
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  if (editor.$('exportDialog').open) { editor.click(editor.$('exportAnyway')); await sleep(300); }
  const files = editor.calls.files;
  editor.close();
  return files;
}
async function client(storage) {
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  return popup.window.DraftStore;
}
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0);

// 같은 상품·같은 옵션 행 묶음 (G마켓, 줄 번호 없음)
const twin = rows => gCart([gSeller([gRowsCard({ code: 9101, name: '[테스트] 티셔츠', rows })])]);
const RED = (qty = 1, price = '3,000원') => ({ option: '색상: 빨강', qty, price });

// ---- R-H1: 안정적 줄 근거 없는 순번 승계 금지 (M12, 13-15) --------------------------------------------
test('R-H1 G마켓: 같은 상품·옵션 2행(사용자 규격 BOX/SET·수량 다름)의 순서가 바뀌면 순번으로 승계하지 않고 S1, 두 행 값 그대로, Excel 차단', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, twin([RED(1, '3,000원'), RED(2, '6,000원')]), { ids: ['row-a', 'row-b'] });
  assert.equal(productsIn(storage, 'G마켓').length, 2, '전제: 두 행 저장');
  await setField(storage, 'row-a', 'option', 'BOX');
  await setField(storage, 'row-b', 'option', 'SET');
  await importCartPipeline(storage, twin([RED(2, '6,000원'), RED(1, '3,000원')]), { ids: ['new-1', 'new-2'] }); // DOM 순서 교환
  const rows = activeIn(storage, 'G마켓').map(item => ({ id: item.id, option: item.option, quantity: item.quantity })).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(rows, [{ id: 'row-a', option: 'BOX', quantity: 1 }, { id: 'row-b', option: 'SET', quantity: 2 }], '사용자 규격이 다른 수량 행으로 옮겨지거나 바뀜');
  assert.equal(openReviews(storage).length, 1, 'S1(order-unstable) 없음');
  assert.equal((await exportFiles(storage)).length, 0, 'S1 이 남았는데 Excel 생성');
});

test('R-H1 대조 11번가: 같은 상품·옵션 2줄이 basket_sequence 로 구분되면 순서가 바뀌어도 줄 번호로 대응해 BOX/SET 유지, S1 없음', async () => {
  const storage = createStorage();
  const cart = order => eCart([eSeller(order.map(([seq, price]) => eItem({ seq, product: 7101, name: '[테스트] 티셔츠', price, inner: eOpt('색상: 빨강') })))]);
  await importCart(storage, cart([[901, '3,000'], [902, '6,000']]), { mall: '11번가', ids: ['line-1', 'line-2'] });
  await setField(storage, 'line-1', 'option', 'BOX');
  await setField(storage, 'line-2', 'option', 'SET');
  const doneBefore = await e4Gap(storage);
  await importCart(storage, cart([[902, '6,500'], [901, '3,500']]), { mall: '11번가', ids: ['n1', 'n2'] }); // E4: 가격을 바꿔 대응 경로 실행
  e4Applied(storage, doneBefore, 'R-H1 대조 11번가');
  const rows = activeIn(storage, '11번가').map(item => ({ id: item.id, option: item.option, totalPrice: item.totalPrice })).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(rows, [{ id: 'line-1', option: 'BOX', totalPrice: 3500 }, { id: 'line-2', option: 'SET', totalPrice: 6500 }]);
  assert.deepEqual(openReviews(storage), []);
});

test('R-H1/M11 G마켓: 사용자 입력이 없는 같은 2행은 순서·값이 바뀌어도 확인 없이 갱신된다(교환 가능, id 유지)', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, twin([RED(1, '3,000원'), RED(2, '6,000원')]), { ids: ['row-a', 'row-b'] });
  await gapImport(storage, twin([RED(3, '9,000원'), RED(1, '3,000원')]), { ids: ['n1', 'n2'] }, 'R-H1/M11');
  const active = activeIn(storage, 'G마켓');
  assert.deepEqual(active.map(item => item.id).sort(), ['row-a', 'row-b'], 'id 유지');
  assert.deepEqual(active.map(item => item.totalPrice).sort((a, b) => a - b), [3000, 9000], '장바구니 값 반영');
  assert.deepEqual(openReviews(storage), [], '사용자 입력 없는 중복 행은 막지 않음(M11)');
  assert.deepEqual(conflictRecords(storage), []);
});

// ---- R-M1: S1 생애 (13-16 SI2·SI4·SI6) ------------------------------------------------------------------
test('R-M1 SI4: 2→1 로 생긴 S1 은 장바구니가 원래 2행으로 돌아오면 자동 폐기되어 Excel 차단이 풀린다', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, twin([RED(), RED()]), { ids: ['row-a', 'row-b'] });
  await gapImport(storage, twin([RED()]), undefined, 'R-M1 SI4 2→1');
  assert.equal(openReviews(storage).length, 1, '전제: 2→1 로 S1(count-mismatch) 생성');
  await gapImport(storage, twin([RED(), RED()]), undefined, 'R-M1 SI4 1→2');
  assert.deepEqual(openReviews(storage), [], '대응이 다시 명확해졌는데 이전 S1 이 남음');
  assert.deepEqual(activeIn(storage, 'G마켓').map(item => item.id).sort(), ['row-a', 'row-b']);
  assert.equal((await exportFiles(storage)).length, 1, 'S1 폐기 후에도 Excel 차단');
});

test('R-M1 SI6: 사용자가 해결한 S1 은 같은 장바구니를 다시 가져와도 재발하지 않는다', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, twin([RED(), RED()]), { ids: ['row-a', 'row-b'] });
  await gapImport(storage, twin([RED()]), undefined, 'R-M1 SI6 2→1');
  const [reviewId] = openReviews(storage);
  assert.ok(reviewId, '전제: S1 생성');
  const DS = await client(storage);
  // 시험 전제 보정(6단계 B, R-M1 SI6): 짝 지정 요청은 token(gen·recordDigest) 필수(Codex M-F41-1) — 편집기와 같은 방식으로 최신 포인터의 token 을 싣는다(단언 무변경)
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  const u = storage.ensureWorker().context.HelperUtils;
  const recordDigest = u.srv1.digest(u.a2.realmCopy(storage.data[`draftIdentityReview:${reviewId}:${gen}`]).value).digest;
  const result = await DS.submit({ type: 'identity-resolve', source: 'editor', reviewId, gen, recordDigest, pairs: { 0: 'row-a' }, leftovers: { 'row-b': 'exclude' } });
  assert.ok(['applied', 'duplicate'].includes(result.status), `해결 요청 상태 ${result.status}`);
  await settle(storage);
  assert.deepEqual(openReviews(storage), []);
  await gapImport(storage, twin([RED()]), undefined, 'R-M1 SI6 같은 장바구니');
  assert.deepEqual(openReviews(storage), [], '해결한 S1 이 같은 장바구니에서 다시 생김');
  assert.equal(itemOf(storage, 'row-b')?.excluded?.reason !== undefined, true, '해결에서 고른 제외 상태 유지');
  assert.equal(itemOf(storage, 'row-a')?.excluded, undefined);
});

test('R-M1 SI2: 같은 묶음에서 S1 이 계속되는 가져오기를 반복해도 열린 review 와 상세 기록은 하나다', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, twin([RED(), RED()]), { ids: ['row-a', 'row-b'] });
  await gapImport(storage, twin([RED()]), undefined, 'R-M1 SI2 1회');
  await gapImport(storage, twin([RED()]), undefined, 'R-M1 SI2 2회');
  assert.equal(openReviews(storage).length, 1, '열린 review 수');
  assert.equal(reviewKeys(storage).length, 1, '상세 기록 수(중복 review)');
});

// ---- R-M2: line·seller 값 변경 (13-6 3차) -----------------------------------------------------------------
test('R-M2 11번가: basket_sequence 값이 바뀐 같은 상품(사용자 규격 BOX)은 조용히 교체하지 않고 S1', async () => {
  const storage = createStorage();
  await importCart(storage, eCart([eSeller([eItem({ seq: 1001, product: 7201, name: '[테스트] 색연필', inner: eOpt('24색') })])]), { mall: '11번가', ids: ['old-id'] });
  await setField(storage, 'old-id', 'option', 'BOX');
  const doneBefore = await e4Gap(storage);
  await importCart(storage, eCart([eSeller([eItem({ seq: 1002, product: 7201, name: '[테스트] 색연필', inner: eOpt('24색') })])]), { mall: '11번가', ids: ['new-id'] });
  e4Applied(storage, doneBefore, 'R-M2 line');
  assert.equal(reviews(storage).find(review => review?.reason === 'key-changed') !== undefined, true, 'E4: S1 사유가 key-changed 가 아님');
  assert.deepEqual(activeIn(storage, '11번가').map(item => ({ id: item.id, option: item.option })), [{ id: 'old-id', option: 'BOX' }], '기존 BOX 품목이 제외·교체되거나 새 품목이 함께 들어감');
  assert.equal(openReviews(storage).length, 1, 'S1(key-changed) 없음');
});

test('R-M2 11번가: 판매자 키 값이 바뀐 같은 상품·같은 줄(사용자 규격 BOX)도 조용히 교체하지 않고 S1', async () => {
  const storage = createStorage();
  await importCart(storage, eCart([eSeller([eItem({ seq: 1011, product: 7211, name: '[테스트] 색연필', seller: 's1' })], 's1')]), { mall: '11번가', ids: ['old-id'] });
  await setField(storage, 'old-id', 'option', 'BOX');
  const doneBefore = await e4Gap(storage);
  await importCart(storage, eCart([eSeller([eItem({ seq: 1011, product: 7211, name: '[테스트] 색연필', seller: 's2' })], 's2')]), { mall: '11번가', ids: ['new-id'] });
  // B/C군 기대값 변경(사용자 조건부 승인 2026-12-05, 보완 시험 elevenst-identity-supp 선행): 판매자 키는 식별 키가 아니다 — 같은 상품·같은 줄은 같은 품목(정확 대응, 이 DOM 에서는 관측 동일 → unchanged).
  //  조용한 교체 금지(BOX 유지·새 품목 없음)는 그대로, 'seller 변경 = S1' 은 설계상 없음(줄 번호 변경 S1 은 R-M2 line·Q4, 키 변경 배송비 보류는 SUPP-3·REKEY).
  {
    const added = Object.keys(storage.data.draft?.done || {}).filter(id => !doneBefore.has(id)).filter(id => storage.writes.some(write => write && write['draftOp:' + id]?.type === 'import'));
    assert.equal(added.length, 1, 'R-M2 seller: 두 번째 가져오기 완료 기록');
    assert.equal(storage.data.draft.opResults?.[added[0]]?.status, 'applied', 'R-M2 seller: 두 번째 가져오기 결과');
  }
  assert.equal(reviews(storage).find(review => review?.reason === 'key-changed'), undefined, '같은 상품·같은 줄인데 key-changed S1');
  assert.deepEqual(activeIn(storage, '11번가').map(item => ({ id: item.id, option: item.option })), [{ id: 'old-id', option: 'BOX' }]);
  assert.equal(openReviews(storage).length, 0, '같은 상품·같은 줄인데 S1');
});

// Q2 정합성 정리(P2-2d/e 사전 설계): Codex R2 검증 #9 INVALID 해소 — Q4 에 따라 식별키 변경은 원인 불확실이므로
// 사용자 입력 유무와 무관하게 삭제·다른 상품 매칭 없이 별도 검토(S1 key-changed)로 둔다.
test('R-M2·Q4 11번가: 사용자 입력이 없어도 줄 번호(식별키) 변경은 기존 행을 지우거나 제외하지 않고 새 행과 매칭하지 않으며 S1(key-changed)', async () => {
  const storage = createStorage();
  await importCart(storage, eCart([eSeller([eItem({ seq: 1021, product: 7221, name: '[테스트] 색연필' })])]), { mall: '11번가', ids: ['old-id'] });
  const doneBefore = await e4Gap(storage);
  await importCart(storage, eCart([eSeller([eItem({ seq: 1022, product: 7221, name: '[테스트] 색연필' })])]), { mall: '11번가', ids: ['new-id'] });
  e4Applied(storage, doneBefore, 'R-M2·Q4');
  assert.equal(reviews(storage).find(review => review?.reason === 'key-changed') !== undefined, true, 'E4: S1 사유가 key-changed 가 아님');
  assert.ok(itemOf(storage, 'old-id') && !itemOf(storage, 'old-id').excluded, '기존 행이 삭제·제외됨(Q4: 원인 불확실 시 삭제 금지)');
  assert.deepEqual(activeIn(storage, '11번가').map(item => item.id), ['old-id'], '새 행이 목록에 들어가거나 기존 행과 매칭됨');
  assert.equal(openReviews(storage).length, 1, 'S1(key-changed) 없음');
});

// ---- D1 (결정 ① B): legacy 미대응 보존 + S1 + Excel 차단 ---------------------------------------------------
test('D1 legacy: 보조 대응이 안 되는(URL 없음) v1.1.1 BOX 품목은 목록에 그대로 남고 S1(legacy-unmatched), Excel 차단', async () => {
  const storage = createStorage(seedDraft([
    { id: 'legacy-1', selected: true, name: '[테스트] 학급 티셔츠', option: 'BOX', quantity: 1, totalPrice: 3000, source: 'G마켓', url: '' }
  ]));
  await importCartPipeline(storage, gCart([gSeller([gCard({ code: 9201, name: '[테스트] 학급 티셔츠' })])]));
  const legacy = itemOf(storage, 'legacy-1');
  assert.ok(legacy && !legacy.excluded && legacy.option === 'BOX', 'legacy BOX 품목이 활성 상태로 남지 않음');
  assert.equal(activeIn(storage, 'G마켓').length, 1, '미대응 새 품목이 목록에 들어가 같은 상품이 두 줄');
  assert.ok(reviews(storage).some(record => record?.reason === 'legacy-unmatched'), 'S1(legacy-unmatched) 없음');
  assert.equal((await exportFiles(storage)).length, 0, 'legacy 미대응이 남았는데 Excel 생성');
});

test('D1 legacy: URL 상품 번호·옵션이 1:1 로 맞으면 정상 승격(id·BOX 유지, origin 생성), S1 없음, Excel 허용', async () => {
  const storage = createStorage(seedDraft([
    { id: 'legacy-2', selected: true, name: '[테스트] 물풀', option: 'BOX', quantity: 1, totalPrice: 3000, source: 'G마켓', url: 'https://item.gmarket.co.kr/Item?goodscode=9202' }
  ]));
  await importCartPipeline(storage, gCart([gSeller([gCard({ code: 9202, name: '[테스트] 물풀' })])]));
  assert.deepEqual(activeIn(storage, 'G마켓').map(item => ({ id: item.id, option: item.option })), [{ id: 'legacy-2', option: 'BOX' }]);
  assert.ok(itemOf(storage, 'legacy-2').origin, '승격된 품목에 origin 없음');
  assert.deepEqual(openReviews(storage), []);
  assert.equal((await exportFiles(storage)).length, 1);
});

// ---- D2 (결정 ② A): 필드별 S2 + Excel 차단 --------------------------------------------------------------
const one = ({ qty = 1, price = '3,000원' } = {}) => gCart([gSeller([gCard({ code: 9301, name: '[테스트] 풀', qty, price })])]);
async function s2Setup() {
  const storage = createStorage();
  await importCartPipeline(storage, one(), { ids: ['old-id'] });
  await setField(storage, 'old-id', 'quantity', 4);
  await gapImport(storage, one({ qty: 3, price: '9,000원' }), { ids: ['new-id'] }, 'D2 S2 생성');
  return storage;
}
test('D2: 사용자 수량 4·장바구니 수량 3 → 필드별 S2(import-update, base 1/current 4/incoming 3), 비충돌 필드(총금액) 자동 반영, Excel 차단', async () => {
  const storage = await s2Setup();
  const [record] = conflictRecords(storage);
  assert.ok(record, 'S2 기록 없음');
  const entry = record.items.find(item => item.itemId === 'old-id');
  assert.equal(entry?.kind, 'import-update');
  assert.deepEqual(entry?.fields?.quantity, { base: 1, current: 4, incoming: 3 });
  assert.deepEqual(activeIn(storage, 'G마켓').map(item => ({ id: item.id, quantity: item.quantity, totalPrice: item.totalPrice })), [{ id: 'old-id', quantity: 4, totalPrice: 9000 }], '충돌 필드는 사용자 값, 비충돌 필드는 장바구니 값');
  assert.deepEqual(openReviews(storage), [], 'S2 를 S1 로 섞음');
  assert.notEqual(importState(storage), 'incomplete', 'S2 를 S3 로 섞음');
  assert.equal((await exportFiles(storage)).length, 0, 'S2 가 남았는데 Excel 생성');
});

test('D2: S2 를 current(사용자 값)로 해결하면 기준선이 장바구니 값(3)으로 갱신되어 같은 장바구니 재가져오기에서 충돌이 반복되지 않는다', async () => {
  const storage = await s2Setup();
  const [record] = conflictRecords(storage);
  assert.ok(record, '전제: S2 기록');
  const DS = await client(storage);
  await DS.submit({ type: 'resolve', source: 'editor', conflictId: record.id, choices: { 'old-id': { quantity: 'current' } } });
  await settle(storage);
  assert.deepEqual(openConflicts(storage), []);
  assert.equal(itemOf(storage, 'old-id').quantity, 4);
  assert.equal(itemOf(storage, 'old-id').extracted?.quantity, 3, '기준선(extracted) 미갱신');
  // 시험 전제 보정(6단계 B, D2): 수량은 같은 장바구니(3)로 두고 가격만 바꿔 실제 대응(apply) 경로를 타게 한다 — 값이 같으면 변경 없음(unchanged)으로 끝나 수량 충돌 재발 여부를 보지 못한다
  await gapImport(storage, one({ qty: 3, price: '9,300원' }), undefined, 'D2 current 해결 뒤 재가져오기');
  assert.deepEqual(openConflicts(storage), [], '같은 장바구니에서 충돌 반복');
  assert.equal((await exportFiles(storage)).length, 1);
});

test('D2: S2 를 incoming(장바구니 값)으로 해결하면 수량 3·기준선 3', async () => {
  const storage = await s2Setup();
  const [record] = conflictRecords(storage);
  assert.ok(record, '전제: S2 기록');
  const DS = await client(storage);
  await DS.submit({ type: 'resolve', source: 'editor', conflictId: record.id, choices: { 'old-id': { quantity: 'incoming' } } });
  await settle(storage);
  assert.equal(itemOf(storage, 'old-id').quantity, 3);
  assert.equal(itemOf(storage, 'old-id').extracted?.quantity, 3);
  assert.deepEqual(openConflicts(storage), []);
});

// ---- D3 (결정 ③ B): 체크 해제 → Excel 제외, 재선택 복원, 명시 삭제 ----------------------------------------
const pair = checkedB => gCart([gSeller([gCard({ code: 9401, name: '[테스트] 가위' }), gCard({ code: 9402, name: '[테스트] 자', checked: checkedB, price: '2,000원' })])]);
async function d3Setup() {
  const storage = createStorage();
  await importCartPipeline(storage, pair(true), { ids: ['scissors', 'ruler'] });
  await setField(storage, 'ruler', 'option', 'BOX');
  await gapImport(storage, pair(false), { ids: ['n1'] }, 'D3 체크 해제');
  return storage;
}
test('D3: 체크 해제한 BOX 품목은 삭제되지 않고 Excel 제외(unchecked) 상태로 남으며 Excel 행에서 빠진다', async () => {
  const storage = await d3Setup();
  const ruler = itemOf(storage, 'ruler');
  assert.ok(ruler, '체크 해제한 품목이 삭제됨');
  assert.equal(ruler.excluded?.reason, 'unchecked');
  assert.equal(ruler.option, 'BOX');
  const files = await exportFilesConfirmed(storage);
  assert.equal(files.length, 1, '제외 상태 자체는 Excel 차단 사유가 아님');
  assert.deepEqual(files[0].rows, [['내용', '규격', '단위', '수량', '예상단가'], ['[테스트] 가위', 'EA', '', 1, 3000]], '제외 품목이 Excel 에 들어감');
});

test('D3: 체크 해제했던 상품을 다시 선택해 가져오면 같은 id·규격 BOX 로 복원된다', async () => {
  const storage = await d3Setup();
  assert.equal(itemOf(storage, 'ruler')?.excluded?.reason, 'unchecked', '전제: 제외 상태');
  await gapImport(storage, pair(true), { ids: ['n1', 'n2'] }, 'D3 재선택');
  const ruler = itemOf(storage, 'ruler');
  assert.equal(ruler?.excluded, undefined, '복원되지 않음');
  assert.equal(ruler?.option, 'BOX');
  assert.equal(activeIn(storage, 'G마켓').length, 2, '복원 대신 새 품목이 추가됨');
});

test('D3: Excel 제외 품목은 다시 가져와도 지워지지 않고, 사용자의 명시 삭제로만 지워진다', async () => {
  const storage = await d3Setup();
  assert.equal(itemOf(storage, 'ruler')?.excluded?.reason, 'unchecked', '전제: 제외 상태');
  await gapImport(storage, pair(false), { ids: ['n1'] }, 'D3 재가져오기');
  assert.ok(itemOf(storage, 'ruler'), '두 번째 가져오기에서 제외 품목이 삭제됨');
  const editor = await openEditor(storage);
  const index = editor.draft().items.findIndex(item => item.id === 'ruler');
  editor.click(editor.row(index).querySelector('.delete'));
  assert.ok(await waitFor(() => !itemOf(storage, 'ruler'), 3000), '명시 삭제가 반영되지 않음');
  editor.close();
});

// ---- D4 (결정 ④ B): 배송비 사용자 입력 보존, 다른 그룹 자동 승계 금지 -------------------------------------
const noFee = (sellers) => gCart(sellers.map(([seller, cards]) => gSeller(cards, seller, null)));
async function userShipping(storage, html, amount) {
  await importCartPipeline(storage, html);
  const [ship] = shippingIn(storage, 'G마켓');
  assert.equal(ship?.shipping.status, 'unknown', '전제: 미확인 배송비 행');
  await setField(storage, ship.id, 'totalPrice', amount);
  return ship.id;
}
test('D4: 같은 배송 그룹을 다시 가져오면 사용자가 입력한 배송비 3,000원이 같은 행(id)에 그대로 유지된다', async () => {
  const storage = createStorage();
  const html = noFee([['A', [gCard({ code: 9501, name: '[테스트] 지우개' })]]]);
  const shipId = await userShipping(storage, html, 3000);
  const doneBefore = await e4Gap(storage);
  await importCartPipeline(storage, html);
  e4Applied(storage, doneBefore, 'D4 같은 그룹');
  const ships = shippingIn(storage, 'G마켓').filter(item => !item.excluded);
  assert.deepEqual(ships.map(item => ({ id: item.id, totalPrice: item.totalPrice })), [{ id: shipId, totalPrice: 3000 }]);
});

test('D4 반례: 판매자 A 그룹에 입력한 3,000원을 판매자 B 의 새 배송 그룹에 자동 승계하지 않는다(과다 청구 방지), A 의 입력은 보존', async () => {
  const storage = createStorage();
  const aId = await userShipping(storage, noFee([['A', [gCard({ code: 9511, name: '[테스트] A 상품' })]]]), 3000);
  const doneBefore = await e4Gap(storage);
  await importCartPipeline(storage, noFee([['B', [gCard({ code: 9512, name: '[테스트] B 상품' })]]]));
  e4Applied(storage, doneBefore, 'D4 반례');
  const others = shippingIn(storage, 'G마켓').filter(item => item.id !== aId && !item.excluded);
  assert.ok(others.every(item => item.totalPrice !== 3000), '판매자 A 의 3,000원이 B 그룹의 새 배송비 행에 승계됨');
  const aRow = itemOf(storage, aId);
  assert.ok(!aRow || aRow.excluded || !JSON.stringify(aRow.shipping?.group || {}).includes('data-seller=B'), '판매자 A 의 배송비 행(id)이 B 그룹으로 재사용됨');
  const kept = aRow?.totalPrice === 3000 || /"totalPrice":3000/.test(recordsText(storage));
  assert.ok(kept, '판매자 A 의 사용자 입력 3,000원이 사라짐');
});

test('D4: 배송 그룹 구성(상품)이 바뀌어 대응이 불확실하면 사용자 3,000원 행을 보존하고 S1(shipping-group), Excel 차단', async () => {
  const storage = createStorage();
  const shipId = await userShipping(storage, noFee([['A', [gCard({ code: 9521, name: '[테스트] X' })]]]), 3000);
  await gapImport(storage, noFee([['A', [gCard({ code: 9521, name: '[테스트] X' }), gCard({ code: 9522, name: '[테스트] Y' })]]]), undefined, 'D4 구성 변경');
  assert.equal(itemOf(storage, shipId)?.totalPrice, 3000, '이전 사용자 입력 배송비 행이 보존되지 않음');
  assert.ok(reviews(storage).some(record => record?.reason === 'shipping-group'), 'S1(shipping-group) 없음');
  assert.equal((await exportFiles(storage)).length, 0, '배송 그룹 S1 이 남았는데 Excel 생성');
});

// ---- D5 (결정 ⑤ B): 일부 판독 실패 → 기본 미적용·미리보기, 명시 확인 후 제한 적용 ----------------------------
const partialCart = ({ priceA = '3,000원', unreadableB = false } = {}) => gCart([gSeller([
  gCard({ code: 9601, name: '[테스트] 상품 A', price: priceA }),
  gCard({ code: 9602, name: '[테스트] 상품 B', priceHtml: unreadableB ? '<div class="box__info">가격 정보를 불러오는 중</div>' : undefined })
])]);
async function d5Setup() {
  const storage = createStorage();
  await importCartPipeline(storage, partialCart(), { ids: ['item-a', 'item-b'] });
  await setField(storage, 'item-b', 'option', 'BOX');
  return storage;
}
test('D5: 일부 판독 실패면 적용하지 않는다 — 읽은 상품 A 의 가격 변경도 미반영, B 그대로, S3(incomplete), 팝업 미리보기 안내, Excel 차단', async () => {
  const storage = await d5Setup();
  const message = await importCartPipeline(storage, partialCart({ priceA: '3,500원', unreadableB: true }));
  assert.match(message, /적용하지 않/, `팝업 안내: ${message}`);
  assert.equal(itemOf(storage, 'item-a').totalPrice, 3000, '확인 전인데 A 가격이 반영됨');
  assert.ok(itemOf(storage, 'item-b') && !itemOf(storage, 'item-b').excluded, 'B 가 제외·삭제됨');
  assert.equal(importState(storage), 'incomplete');
  assert.equal((await exportFiles(storage)).length, 0, '미확인 S3 인데 Excel 생성');
});

// P2 안전 통합(판단 사례): 명시 확인은 팝업 화면(#confirmPartialBtn) 동작이고 S3 확인 흐름은 쇼핑몰 공통이라
//  G마켓 차단 중에도 원래 단언에 도달하도록 11번가 일부 판독 실패 장바구니로 같은 상황(A 가격 변경·B 가격 판독 실패)을 만든다.
//  G마켓 추출기의 일부 판독 실패 판정 자체는 위 D5·아래 D5/SI9 가 드라이버로 계속 검증한다.
const ePartialCart = ({ priceA = '3,000', unreadableB = false } = {}) => eCart([eSeller([
  eItem({ seq: 961, product: 79601, name: '[테스트] 상품 A', price: priceA }),
  eItem({ seq: 962, product: 79602, name: '[테스트] 상품 B', price: unreadableB ? '' : '3,000' })
])]);
test('D5: 명시 확인 후에는 읽은 상품만 제한 적용 — A 가격 반영, B(사용자 BOX)는 제외·삭제·덮어쓰기 없음, incomplete-confirmed, 경고 이력', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, ePartialCart(), { mall: '11번가', ids: ['item-a', 'item-b'] });
  await setField(storage, 'item-b', 'option', 'BOX');
  const popup = await popupOf(storage, ePartialCart({ priceA: '3,500', unreadableB: true }), { mall: '11번가' });
  await popup.importCart();
  const confirmButton = popup.$('confirmPartialBtn');
  assert.ok(confirmButton, '미리보기 확인 버튼(#confirmPartialBtn) 없음');
  confirmButton.dispatchEvent(new popup.window.MouseEvent('click', { bubbles: true }));
  await popup.settle();
  popup.close();
  await settle(storage);
  assert.equal(itemOf(storage, 'item-a').totalPrice, 3500);
  const b = itemOf(storage, 'item-b');
  assert.ok(b && !b.excluded && b.option === 'BOX', '확인 후에도 미확인 상품 B 를 제외·삭제하거나 사용자 규격을 덮어씀');
  assert.equal(importState(storage), 'incomplete-confirmed');
  assert.ok((storage.data.draft.importWarnings || []).length >= 1, 'S3 경고 이력 없음');
});

test('D5/SI9: 같은 쇼핑몰의 완전 추출이 오면 S3 상태가 해제되고 Excel 이 허용된다', async () => {
  const storage = await d5Setup();
  await importCartPipeline(storage, partialCart({ unreadableB: true }));
  assert.equal(importState(storage), 'incomplete', '전제: S3');
  await importCartPipeline(storage, partialCart());
  assert.equal(importState(storage), undefined);
  assert.equal((await exportFiles(storage)).length, 1);
});

// ---- 정상 갱신 (M11·M13) ----------------------------------------------------------------------------------
test('M11: 사용자 편집 없는 가격·수량 변경은 확인 없이 반영되고 id 유지, S1·S2·S3 없음', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, one(), { ids: ['old-id'] });
  await gapImport(storage, one({ qty: 2, price: '6,000원' }), { ids: ['new-id'] }, 'M11');
  assert.deepEqual(activeIn(storage, 'G마켓').map(item => ({ id: item.id, quantity: item.quantity, totalPrice: item.totalPrice })), [{ id: 'old-id', quantity: 2, totalPrice: 6000 }]);
  assert.deepEqual(openReviews(storage), []);
  assert.deepEqual(openConflicts(storage), []);
  assert.equal(importState(storage), undefined);
});

test('M13: 완전 판독에서 체크 해제한(사용자 입력 없는) 상품도 삭제 대신 Excel 제외(unchecked)로 바뀐다', async () => {
  const storage = createStorage();
  await importCartPipeline(storage, pair(true), { ids: ['scissors', 'ruler'] });
  await gapImport(storage, pair(false), { ids: ['n1'] }, 'M13');
  assert.equal(itemOf(storage, 'ruler')?.excluded?.reason, 'unchecked');
  assert.deepEqual(activeIn(storage, 'G마켓').map(item => item.id), ['scissors']);
});

// ---- S1/S2/S3/제외 상태 구분 (13-3, 13-20) -----------------------------------------------------------------
test('S-STATE: 한 번의 가져오기에서 S1(모호 묶음)·S2(수량 충돌)·Excel 제외(체크 해제)가 각자 다른 곳에 기록되고 Excel 은 차단된다', async () => {
  const storage = createStorage();
  const cart = ({ twinRows, qtyY, checkedZ }) => gCart([gSeller([
    gRowsCard({ code: 9701, name: '[테스트] 티셔츠', rows: twinRows }),
    gCard({ code: 9702, name: '[테스트] 풀', qty: qtyY, price: `${(3000 * qtyY).toLocaleString('ko-KR')}원` }),
    gCard({ code: 9703, name: '[테스트] 자', checked: checkedZ, price: '2,000원' })
  ])]);
  await importCartPipeline(storage, cart({ twinRows: [RED(), RED()], qtyY: 1, checkedZ: true }), { ids: ['x1', 'x2', 'y', 'z'] });
  await setField(storage, 'y', 'quantity', 4);
  await gapImport(storage, cart({ twinRows: [RED()], qtyY: 3, checkedZ: false }), undefined, 'S-STATE');
  assert.equal(openReviews(storage).length, 1, 'S1: 열린 식별 확인');
  const s2 = conflictRecords(storage).flatMap(record => record.items || []).filter(entry => entry.kind === 'import-update');
  assert.deepEqual(s2.map(entry => entry.itemId), ['y'], 'S2: y 의 필드 충돌만');
  assert.equal(itemOf(storage, 'z')?.excluded?.reason, 'unchecked', '제외: z');
  assert.notEqual(importState(storage), 'incomplete', '완전 추출인데 S3');
  assert.equal((await exportFiles(storage)).length, 0, 'S1·S2 가 남았는데 Excel 생성');
});
