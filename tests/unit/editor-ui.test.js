// P1-R05/R06 — 편집기 UI (jsdom 에서 실제 editor.html/editor.js 구동)
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openEditor, seedDraft, P1_ITEMS, sleep, waitFor } = require('./helpers/editor-page');

const shippingRowIndex = (page, id) => page.draft().items.findIndex(item => item.id === id);
const button = (tr, selector) => tr.querySelector(selector);
const WARNING_TEXT = '배송비를 확인하지 못한 항목이 있습니다. 실제 장바구니의 배송비를 확인해 주세요.';

test('UI: 미확인 배송비에 금액을 직접 입력하면 사용자 확인 유료배송으로 저장된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  const tr = page.row(shippingRowIndex(page, 's1'));
  const input = tr.querySelector('[data-field="totalPrice"]');
  page.type(input, 3000);
  page.commit(input);
  // B①-R2(N9): 저장은 background 조정자를 거쳐 비동기로 끝난다 — 고정 50ms 대기는 전체 병렬 실행 부하에서 저장 전에 단언해 비결정 실패.
  //  저장 완료(저장소 반영)를 조건으로 기다린 뒤 같은 단언을 한다(기대값 동일).
  await waitFor(() => storage.data.draft.items.find(item => item.id === 's1')?.totalPrice === 3000, 3000);
  const saved = storage.data.draft.items.find(item => item.id === 's1');
  assert.equal(saved.totalPrice, 3000);
  assert.equal(saved.shipping.status, 'paid');
  assert.equal(saved.shipping.confirmedByUser, true);
  assert.match(page.row(shippingRowIndex(page, 's1')).textContent, /배송비 확인됨/);
});

test('R05: 무료배송 확인은 행을 삭제하지 않고 free + confirmedByUser 로 기록하며 새로고침 후에도 유지된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  const before = page.draft().items.length;
  page.click(button(page.row(shippingRowIndex(page, 's1')), '.free'));
  await sleep(350);
  assert.equal(page.draft().items.length, before, '배송비 행이 삭제되면 안 됨');
  const saved = storage.data.draft.items.find(item => item.id === 's1');
  assert.ok(saved, '저장소에 확인 기록 유지');
  assert.equal(saved.shipping.status, 'free');
  assert.equal(saved.shipping.confirmedByUser, true);
  assert.equal(saved.totalPrice, 0);
  assert.equal(saved.sellerKey, 'gm-group-1', '배송 그룹 연결 유지');
  page.close();

  const reloaded = await openEditor(storage);
  const tr = reloaded.row(shippingRowIndex(reloaded, 's1'));
  assert.match(tr.textContent, /무료배송 확인됨/);
  assert.equal(reloaded.draft().items.find(item => item.id === 's1').shipping.status, 'free');
  assert.doesNotMatch(reloaded.validation(), /1행|2행: G마켓 배송비/, '확인된 무료배송은 경고 없음');
  // Excel 에는 무료배송 행을 출력하지 않는다 (11번가 미확인은 남아 있으므로 확인 창 경유)
  reloaded.click(reloaded.$('exportBtn'));
  await sleep(30); // P1-R3: 내보내기 전 충돌 기록 조회(비동기) 대기
  reloaded.click(reloaded.$('exportAnyway'));
  await sleep(30); // A2 C2: 확인 창 진행 직전 저장소 재확인(비동기) 대기 — 1회 단언은 그대로
  assert.equal(reloaded.calls.files.length, 1);
  assert.deepEqual(reloaded.calls.files[0].rows.map(row => row[0]), ['내용', '보드마카', '풀']);
});

test('R05: 무료배송 확인을 취소하면 다시 미확인 상태가 된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  page.click(button(page.row(shippingRowIndex(page, 's1')), '.free'));
  page.click(button(page.row(shippingRowIndex(page, 's1')), '.unconfirm'));
  await sleep(350);
  const saved = storage.data.draft.items.find(item => item.id === 's1');
  assert.equal(saved.shipping.status, 'unknown');
  assert.ok(!saved.shipping.confirmedByUser);
});

test('R06: 관련 상품이 있는 미확인 배송비는 일반 삭제로 지울 수 없고 누락 위험을 안내한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  const tr = page.row(shippingRowIndex(page, 's1'));
  const del = button(tr, '.delete');
  if (del) page.click(del);
  await sleep(350);
  assert.ok(page.draft().items.some(item => item.id === 's1'), '미확인 배송비가 삭제됨 — 경고 우회');
  assert.ok(storage.data.draft === undefined || storage.data.draft.items.some(item => item.id === 's1'));
  assert.match(page.validation(), /G마켓 배송비를 확인하지 못했습니다/);
  if (del) assert.match(page.calls.alert.join('\n'), /누락/);
});

test('R06: 관련 상품이 모두 삭제된 미확인 배송비는 누락 안내 확인 후 삭제할 수 있다', async () => {
  const items = P1_ITEMS().filter(item => item.id !== 'p1');
  const storage = createStorage(seedDraft(items));
  const page = await openEditor(storage);
  page.click(button(page.row(shippingRowIndex(page, 's1')), '.delete'));
  assert.match(page.calls.confirm.join('\n'), /누락/);
  assert.ok(!page.draft().items.some(item => item.id === 's1'));
});

test('A안: 미확인 배송비가 있으면 확인 창이 뜨고, 명시적 진행 시에만 1회 내보내며 unknown 상태는 바뀌지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  await sleep(30); // P1-R3: 내보내기 전 충돌 기록 조회(비동기) 대기
  const dialog = page.$('exportDialog');
  assert.equal(dialog.open, true);
  assert.match(dialog.textContent, new RegExp(WARNING_TEXT.replace(/[.]/g, '\\.')));
  assert.match(dialog.textContent, /Excel에 포함되지 않습니다/);
  assert.equal(page.calls.files.length, 0);
  page.click(page.$('exportAnyway'));
  page.click(page.$('exportAnyway'));
  await sleep(30); // A2 C2: 확인 창 진행 직전 저장소 재확인(비동기) 대기 — 1회 단언은 그대로
  assert.equal(page.calls.files.length, 1, '반복 클릭에도 1회만 내보냄');
  assert.deepEqual(page.calls.files[0].rows.map(row => row[0]), ['내용', '보드마카', '풀'], '미확인 배송비는 Excel 에서 제외');
  await sleep(350);
  assert.deepEqual(page.draft().items.filter(item => item.shipping).map(item => item.shipping.status), ['unknown', 'unknown']);
});

test('A안: 돌아가기·Esc 로 확인 창을 닫으면 내보내지 않고, 닫힌 뒤의 진행 버튼 이벤트도 무시한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  await sleep(30); // P1-R3: 내보내기 전 충돌 기록 조회(비동기) 대기
  page.click(page.$('exportBack'));
  assert.equal(page.$('exportDialog').open, false);
  page.click(page.$('exportBtn'));
  await sleep(30); // P1-R3: 내보내기 전 충돌 기록 조회(비동기) 대기
  page.pressEsc(page.$('exportDialog'));
  assert.equal(page.$('exportDialog').open, false);
  page.click(page.$('exportAnyway')); // 창은 닫혔지만 close 이벤트가 오기 전에 진행 버튼 이벤트가 전달되어도
  await sleep(10);
  page.click(page.$('exportAnyway')); // close 이벤트 이후에도
  assert.equal(page.calls.files.length, 0);
});

test('경고 없는 상태에서 Excel 버튼을 빠르게 두 번 눌러도 1회만 내보낸다', async () => {
  const items = P1_ITEMS().filter(item => !item.shipping);
  const storage = createStorage(seedDraft(items));
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  page.click(page.$('exportBtn'));
  await sleep(30); // P1-R3: 내보내기 전 충돌 기록 조회(비동기) 대기
  assert.equal(page.calls.files.length, 1);
  assert.deepEqual(page.calls.files[0].rows[0], ['내용', '규격', '단위', '수량', '예상단가']);
});

test('v1.1.1 저장 데이터를 그대로 불러오고 Excel 을 같은 형식으로 만든다', async () => {
  const legacy = [
    { id: 'l1', selected: true, name: '상품명: A4 복사용지 80g', option: 'EA', quantity: 2, totalPrice: 24600, unitPrice: 12300, source: 'G마켓', url: '' },
    { id: 'l2', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: '' }
  ];
  const storage = createStorage(seedDraft(legacy));
  const page = await openEditor(storage);
  assert.match(page.validation(), /Excel로 내보낼 수 있습니다/);
  page.click(page.$('exportBtn'));
  await sleep(30); // P1-R3: 내보내기 전 충돌 기록 조회(비동기) 대기
  assert.deepEqual(page.calls.files[0].rows, [['내용', '규격', '단위', '수량', '예상단가'], ['A4 복사용지 80g', 'EA', '', 2, 12300], ['배송비', '', '', 1, 3000]]);
  assert.equal(page.calls.files[0].sheet, '품목내역');
});
