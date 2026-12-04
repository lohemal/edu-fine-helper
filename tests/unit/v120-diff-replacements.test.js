// v1.2.0 통합 감사(2026-12-05) — hotfix-v112.test.js 에서 뺀 차등 시험 9건 중, 후보에 같은 조건·같은 성질의 대체 시험이 없거나
//  더 약했던 안전 성질만 후보 경로(helpers/editor-page: 실제 background.js·조정자 구동)로 확인한다.
//  입력은 원 시험(태그 v1.1.2 tests/unit/hotfix-v112.test.js)과 같은 합성 v1.1.1 형식 시드·같은 조작이다.
//  "배포본과 저장 바이트 동일"은 후보의 승인된 저장 형식·경로 변경 때문에 성립하지 않으므로 단언하지 않고,
//  원 시험이 그 바이트 비교로 함께 지키던 사용자 관찰 결과(저장된 값·화면 합계·검증·Excel 행·확인 창)를 직접 단언한다.
//  대응표: docs/release-gate/2026-12-05-v112-integration-map.md 9절.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openEditor, openPopup, extraction, sleep, waitFor } = require('./helpers/editor-page');

const ELEVENST_URL = { url: 'https://cart.11st.co.kr/cart/cart.tmall' };
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0);
// 원 시험의 SEED(tests/unit/harness.js — 배포본 v1.1.1 형식)와 같은 값
const SEED = () => ({
  draft: {
    updatedAt: '2026-11-01T00:00:00.000Z',
    items: [
      { id: 'g1', selected: true, name: '합성 G마켓 상품', option: 'EA', quantity: 2, totalPrice: 18000, unitPrice: 9000, source: 'G마켓', url: 'https://item.gmarket.co.kr/Item?goodscode=1' },
      { id: 'gs', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: 'https://cart.gmarket.co.kr/ko/cart' },
      { id: 'e1', selected: true, name: '합성 11번가 상품', option: 'EA', quantity: 2, totalPrice: 6000, unitPrice: 3000, source: '11번가', url: 'https://www.11st.co.kr/products/1' },
      { id: 'm1', selected: true, name: '합성 직접 추가', option: 'EA', quantity: 1, totalPrice: 5000, unitPrice: 5000, source: '직접 추가', url: '' },
      { id: 'x1', selected: true, name: '합성 공백 출처', option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, source: 'G마켓 ', url: '' },
      { id: 'x2', selected: true, name: '합성 영문 출처', option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, source: 'Gmarket', url: 'https://item.gmarket.co.kr/Item?goodscode=2' },
      { id: 'x3', selected: true, name: '합성 출처 없음', option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, url: '' }
    ]
  }
});
const item = (id, name, source, extra = {}) => ({ id, selected: true, name, option: 'EA', quantity: 1, totalPrice: 1000, unitPrice: 1000, source, url: '', ...extra });
// 원 시험 ELEVENST_CASES['새 품목·중복 제외·기존 11번가 교체'] 와 같은 장바구니(합성 origin 은 helpers 가 실제 추출기 형식으로 붙임)
const ELEVENST_IMPORT = () => extraction('11번가', [
  item('e-n1', '새 11번가 상품', '11번가', { quantity: 3, totalPrice: 9000 }),
  item('e-n2', '합성 직접 추가', '11번가', { totalPrice: 5000 }),
  item('e-n3', '선택 안 한 상품', '11번가', { selected: false }),
  { id: 'e-ship', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 2500, source: '11번가', url: '' }
]);
const byId = (storage, id) => storage.data.draft.items.find(it => it.id === id);
const rowByName = (page, name) => page.rows().find(tr => tr.querySelector('[data-field="name"]').value === name);

// ---- 팝업(원 시험 v1.1.2:219 '새 품목·중복 제외·기존 11번가 교체', v1.1.2:243 '빈 저장소') -----------------------------
test('감사 D2: 기존 목록에서 11번가 가져오기 — 체크 해제 상품은 넣지 않고, 같은 키 품목을 두 번째 행으로 조용히 넣지 않으며, 기존 행은 하나도 지우거나 바꾸지 않는다', async () => {
  const seed = SEED();
  const storage = createStorage(seed);
  const popup = await openPopup(storage, ELEVENST_IMPORT(), ELEVENST_URL);
  const text = await popup.importCart();
  await settle(storage);
  const items = storage.data.draft.items;
  for (const before of seed.draft.items) assert.deepEqual(byId(storage, before.id) && Object.fromEntries(Object.keys(before).map(k => [k, byId(storage, before.id)[k]])), before, `기존 행 ${before.id} 가 지워지거나 바뀜`);
  assert.ok(!items.some(it => it.name === '선택 안 한 상품'), '체크 해제 상품이 목록에 들어감');
  assert.equal(items.filter(it => it.name === '합성 직접 추가').length, 1, '같은 키(품명+규격+총금액) 품목이 확인 없이 두 번째 행으로 들어감');
  assert.equal(items.filter(it => it.name === '새 11번가 상품').length <= 1, true);
  assert.doesNotMatch(text, /일시 중단|저장되지 않음/);
  popup.close();
});

test('감사 D4: 빈 저장소에서 11번가 가져오기 — 배포본과 같은 문구·같은 품목(상품 2·유료 배송비 1)을 저장하고 체크 해제 상품은 저장하지 않는다', async () => {
  const storage = createStorage({});
  const popup = await openPopup(storage, ELEVENST_IMPORT(), ELEVENST_URL);
  const text = await popup.importCart();
  await settle(storage);
  assert.equal(text, '3개 품목을 저장했습니다.');
  const view = storage.data.draft.items.map(it => [it.name, it.source, it.quantity, it.totalPrice, it.unitPrice]);
  assert.deepEqual(view, [['새 11번가 상품', '11번가', 3, 9000, 3000], ['합성 직접 추가', '11번가', 1, 5000, 5000], ['배송비', '11번가', 1, 2500, 2500]]);
  assert.equal(storage.data.draft.items.find(it => it.name === '배송비').shipping?.status, 'paid');
  assert.ok(!storage.data.draft.items.some(it => it.name === '선택 안 한 상품'), '체크 해제 상품이 저장됨');
  popup.close();
});

// ---- 편집기(원 시험 v1.1.2:258-286 EDITOR_CASES) ----------------------------------------------------------------
test('감사 D5: 편집기 행 편집 — G마켓 품명·11번가 수량/총금액·직접 추가 규격을 고치면 그 값이 저장되고 단가·합계가 다시 계산되며 출처는 그대로다', async () => {
  const storage = createStorage(SEED());
  const page = await openEditor(storage);
  const edit = (name, field, value) => { const input = rowByName(page, name).querySelector(`[data-field="${field}"]`); page.type(input, value); page.commit(input); };
  edit('합성 G마켓 상품', 'name', '합성 G마켓 상품 수정');
  edit('합성 11번가 상품', 'quantity', 3);
  edit('합성 11번가 상품', 'totalPrice', 9000);
  edit('합성 직접 추가', 'option', '빨강');
  await waitFor(() => byId(storage, 'e1').totalPrice === 9000 && byId(storage, 'm1').option === '빨강' && byId(storage, 'g1').name === '합성 G마켓 상품 수정');
  await settle(storage);
  assert.deepEqual([byId(storage, 'g1').name, byId(storage, 'g1').source], ['합성 G마켓 상품 수정', 'G마켓']);
  assert.deepEqual([byId(storage, 'e1').quantity, byId(storage, 'e1').totalPrice, byId(storage, 'e1').unitPrice, byId(storage, 'e1').source], [3, 9000, 3000, '11번가']);
  assert.equal(byId(storage, 'm1').option, '빨강'); // P2-1(승인): 규격 편집 저장 — 배포본은 EA 로 되돌렸음
  assert.equal(storage.data.draft.items.length, 7, '편집이 행 수를 바꿈');
  assert.equal(page.$('grandTotal').textContent, '38,000원'); // 18000+3000+9000+5000+1000×3
  assert.equal(page.$('count').textContent, '7');
  page.close();
});

test('감사 D6: 편집기 직접 추가 — 새 행에 입력한 품명·총금액이 출처 "직접 추가"로 저장되고 기존 행은 그대로다', async () => {
  const seed = SEED();
  const storage = createStorage(seed);
  const page = await openEditor(storage);
  page.click(page.$('addBtn'));
  await sleep(50);
  const row = page.rows().at(-1);
  const name = row.querySelector('[data-field="name"]'); page.type(name, '새 직접 품목'); page.commit(name);
  const total = row.querySelector('[data-field="totalPrice"]'); page.type(total, 4000); page.commit(total);
  await waitFor(() => storage.data.draft.items.some(it => it.name === '새 직접 품목' && it.totalPrice === 4000));
  await settle(storage);
  const added = storage.data.draft.items.filter(it => it.name === '새 직접 품목');
  assert.equal(added.length, 1);
  assert.deepEqual([added[0].source, added[0].quantity, added[0].totalPrice, added[0].unitPrice], ['직접 추가', 1, 4000, 4000]);
  for (const before of seed.draft.items) assert.equal(byId(storage, before.id)?.name, before.name, `기존 행 ${before.id} 가 바뀌거나 사라짐`);
  assert.equal(page.$('count').textContent, '8');
  page.close();
});

test('감사 D7: 편집기 삭제 — 누른 G마켓 상품 행만 저장소에서 지우고 나머지 행은 값까지 그대로다', async () => {
  const seed = SEED();
  const storage = createStorage(seed);
  const page = await openEditor(storage);
  page.click(rowByName(page, '합성 G마켓 상품').querySelector('.delete'));
  await waitFor(() => !byId(storage, 'g1'));
  await settle(storage);
  assert.equal(byId(storage, 'g1'), undefined, '삭제한 행이 남음');
  for (const before of seed.draft.items.filter(it => it.id !== 'g1')) assert.deepEqual(Object.fromEntries(Object.keys(before).map(k => [k, byId(storage, before.id)?.[k]])), before, `${before.id} 가 바뀜`);
  assert.equal(page.$('count').textContent, '6');
  page.close();
});

test('감사 D8: 편집기 초기화 — "모든 품목을 삭제할까요?" 확인을 먼저 묻고, 거절하면 아무것도 지우지 않으며, 승인하면 목록을 비운다', async () => {
  const storage = createStorage(SEED());
  const before = JSON.stringify(storage.data.draft.items);
  const no = await openEditor(storage, { confirmAnswer: false });
  no.click(no.$('clearBtn'));
  await sleep(200);
  assert.deepEqual(no.calls.confirm, ['모든 품목을 삭제할까요?']);
  assert.equal(JSON.stringify(storage.data.draft.items), before, '확인을 거절했는데 품목이 바뀜');
  no.close();
  const yes = await openEditor(storage, { confirmAnswer: true });
  yes.click(yes.$('clearBtn'));
  await waitFor(() => (storage.data.draft?.items ?? []).length === 0);
  assert.deepEqual(yes.calls.confirm, ['모든 품목을 삭제할까요?']);
  assert.deepEqual(storage.data.draft?.items ?? [], []);
  yes.close();
});

test('감사 D9: 편집 후 Excel — 방금 고친 총금액(16000)이 저장된 뒤의 값으로 Excel 행(예상단가 8000)이 만들어진다', async () => {
  const storage = createStorage(SEED());
  const page = await openEditor(storage);
  const input = rowByName(page, '합성 G마켓 상품').querySelector('[data-field="totalPrice"]');
  page.type(input, 16000);
  page.commit(input);
  await waitFor(() => byId(storage, 'g1').totalPrice === 16000);
  await settle(storage);
  await sleep(50);
  page.click(page.$('exportBtn'));
  await waitFor(() => page.calls.files.length > 0 || page.$('exportDialog').open);
  if (!page.calls.files.length && page.$('exportDialog').open) page.click(page.$('exportAnyway'));
  await waitFor(() => page.calls.files.length > 0);
  assert.equal(page.calls.files.length, 1);
  const rows = page.calls.files[0].rows;
  assert.deepEqual(rows[0], ['내용', '규격', '단위', '수량', '예상단가']);
  assert.deepEqual(rows.find(r => r[0] === '합성 G마켓 상품'), ['합성 G마켓 상품', 'EA', '', 2, 8000]);
  page.close();
});
