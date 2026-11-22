// P2-1 — 규격(Excel 규격 열)·쇼핑몰 옵션 정보 보존
//  - 저장 필드 option : Excel "규격" 열 값 (v1.1.1 호환을 위해 필드명 유지). 사용자 입력을 덮어쓰지 않는다.
//  - 저장 필드 optionText : 쇼핑몰 장바구니에 표시된 옵션 원문(색상·크기·용량 등). 규격·상품명과 별도로 보존한다.
//  - Excel 단위 열은 v1.1.1 과 같이 비워 둔다(규격과 단위를 섞지 않음).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadUtils, extractFixture, productsOf, ELEVENST } = require('./helpers/dom');
const {
  createStorage, openEditor, openPopup, extraction, product, conflictRecords, seedDraft, P1_ITEMS, sleep, waitFor, importViaPipeline
} = require('./helpers/editor-page');

const itemOf = (storage, id) => storage.data.draft.items.find(item => item.id === id);
const field = (page, id, name) => page.rows()[page.draft().items.findIndex(item => item.id === id)].querySelector(`[data-field="${name}"]`);
const conflictOpen = page => page.$('conflictDialog').open === true;
const backups = storage => storage.keys('draftBackup:').map(key => storage.data[key]);

// ---- 정규화·내보내기 (shared/utils.js) ------------------------------------------------
test('P2-1: 사용자가 입력한 규격 "박스"를 정규화 과정에서 EA 로 덮어쓰지 않는다', () => {
  const U = loadUtils();
  const item = U.normalizeItem({ id: 'a', name: '풀', option: '박스', quantity: 1, totalPrice: 1000 });
  assert.equal(item.option, '박스');
  assert.equal(U.normalizeItem(item).option, '박스', '다시 정규화해도 유지');
});

for (const spec of ['1박스(12개입)', 'A4', '500ml', '12개입', '80g / 2500매', '500']) {
  test(`P2-1: 숫자가 포함된 규격 "${spec}" 이 Excel 규격 열에 그대로 들어간다 (단위 열은 비움)`, () => {
    const U = loadUtils();
    const rows = U.exportRows([U.normalizeItem({ name: '시험 품목', option: spec, quantity: 2, totalPrice: 2000 })]);
    assert.deepEqual(rows[0], ['내용', '규격', '단위', '수량', '예상단가']);
    assert.equal(rows[1][1], spec, '규격 열');
    assert.equal(typeof rows[1][1], 'string', '규격은 문자열로 기록');
    assert.equal(rows[1][2], '', '단위 열에 규격·EA 를 넣지 않음');
  });
}

test('P2-1: 규격 비어 있음 정책 — 필드가 없으면 v1.1.1 기본값 EA, 사용자가 지운 빈 값은 빈 값으로 유지, 앞뒤 공백만 정리', () => {
  const U = loadUtils();
  assert.equal(U.normalizeItem({ name: '새 품목', quantity: 1, totalPrice: 1000 }).option, 'EA', '필드 없음 → 기본값 EA');
  assert.equal(U.normalizeItem({ name: '새 품목', option: null, quantity: 1, totalPrice: 1000 }).option, 'EA');
  assert.equal(U.normalizeItem({ name: '새 품목', option: '', quantity: 1, totalPrice: 1000 }).option, '', '사용자가 비운 규격을 EA 로 되살리지 않음');
  assert.equal(U.normalizeItem({ name: '새 품목', option: '   ', quantity: 1, totalPrice: 1000 }).option, '');
  assert.equal(U.normalizeItem({ name: '새 품목', option: '  1박스  ', quantity: 1, totalPrice: 1000 }).option, '1박스');
  const rows = U.exportRows([U.normalizeItem({ name: '새 품목', option: '', quantity: 1, totalPrice: 1000 })]);
  assert.equal(rows[1][1], '', '빈 규격은 Excel 규격 칸을 비움');
  // 배송비 행은 규격을 갖지 않는다(v1.1.1 과 동일).
  assert.equal(U.normalizeItem({ name: '배송비', option: '박스', quantity: 1, totalPrice: 3000, shipping: { status: 'paid' } }).option, '');
});

test('P2-1: 기존 v1.1.1 데이터(규격 EA)는 그대로 유지되고 Excel 출력도 v1.1.1 과 같다', () => {
  const U = loadUtils();
  const legacy = [
    { id: 'x', selected: true, name: '상품명: A4 복사용지', option: 'EA', quantity: 2, totalPrice: 24600, unitPrice: 12300, source: 'G마켓', url: '' },
    { id: 'y', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: '' }
  ];
  const normalized = legacy.map(U.normalizeItem);
  assert.equal(normalized[0].option, 'EA');
  assert.equal(normalized[0].optionText, undefined, '없는 옵션 정보를 만들지 않음');
  assert.deepEqual(U.exportRows(legacy), [
    ['내용', '규격', '단위', '수량', '예상단가'],
    ['A4 복사용지', 'EA', '', 2, 12300],
    ['배송비', '', '', 1, 3000]
  ]);
});

test('P2-1: 상품명의 숫자(A4·80g)로 규격·옵션을 추정해 만들지 않는다', () => {
  const U = loadUtils();
  const item = U.normalizeItem({ name: 'A4 복사용지 80g 500매', quantity: 1, totalPrice: 5000 });
  assert.equal(item.option, 'EA');
  assert.equal(item.optionText, undefined);
  assert.equal(item.name, 'A4 복사용지 80g 500매', '상품명 유지');
});

test('P2-1: 쇼핑몰 옵션 원문(optionText)은 상품명·규격과 별도 필드로 보존된다', () => {
  const U = loadUtils();
  const item = U.normalizeItem({ name: '학급 티셔츠', option: 'EA', optionText: '  색상: 빨강 /  크기: L ', quantity: 1, totalPrice: 3000 });
  assert.equal(item.optionText, '색상: 빨강 / 크기: L');
  assert.equal(item.name, '학급 티셔츠');
  assert.equal(item.option, 'EA', '옵션 원문을 규격으로 옮기지 않음');
  assert.equal(U.normalizeItem({ name: '배송비', optionText: '색상', totalPrice: 0, shipping: { status: 'unknown' } }).optionText, undefined, '배송비 행에는 옵션 없음');
});

test('P2-1: 같은 상품명·같은 금액이라도 옵션이 다르면 중복으로 판정하지 않는다 (옵션 없는 품목의 기존 키는 유지)', () => {
  const U = loadUtils();
  const red = U.normalizeItem({ name: '티셔츠', optionText: '색상: 빨강', quantity: 1, totalPrice: 3000 });
  const blue = U.normalizeItem({ name: '티셔츠', optionText: '색상: 파랑', quantity: 1, totalPrice: 3000 });
  assert.notEqual(U.dedupKey(red), U.dedupKey(blue));
  assert.equal(U.dedupKey(red), U.dedupKey({ ...red, id: 'other' }), '같은 옵션은 같은 키');
  assert.equal(U.dedupKey({ name: '풀', quantity: 1, totalPrice: 1000 }), '풀|EA|1000', 'v1.1.1 키 형식 유지');
  // 규격만 다른 품목도 서로 다른 품목
  assert.notEqual(U.dedupKey({ name: '풀', option: '박스', totalPrice: 1000 }), U.dedupKey({ name: '풀', option: 'EA', totalPrice: 1000 }));
});

// ---- 추출기 (content/extractors) -----------------------------------------------------
test('P2-1: G마켓 옵션별 행에서 옵션 원문을 읽어 품목마다 보존한다 (상품명·규격과 분리)', () => {
  const products = productsOf(extractFixture('../gmarket-multi-option.html'));
  assert.deepEqual(products.map(item => item.optionText), ['색상 | 트리', '색상 | 산타', '색상 | 루돌프']);
  assert.ok(products.every(item => !/트리|산타|루돌프/.test(item.name)), '상품명에 옵션을 섞지 않음');
  assert.ok(products.every(item => item.option === 'EA'), '옵션을 규격으로 추정하지 않음');
});

test('P2-1: 기존 v1.1.1 fixture 의 옵션 표시("옵션: 80g / 2500매")를 읽고 라벨은 제외한다', () => {
  const [item] = productsOf(extractFixture('../extractor-fixture.html'));
  assert.equal(item.optionText, '80g / 2500매');
  assert.equal(item.option, 'EA');
});

test('P2-1: 같은 가격의 서로 다른 옵션·옵션변경 버튼·옵션 없는 상품 (합성 DOM)', () => {
  const products = productsOf(extractFixture('gmarket-P21-options.html'));
  assert.equal(products.length, 4);
  const shirts = products.filter(item => /티셔츠/.test(item.name));
  assert.deepEqual(shirts.map(item => item.optionText), ['색상: 빨강 / 크기: L', '색상: 파랑 / 크기: L']);
  assert.deepEqual(shirts.map(item => item.totalPrice), [3000, 3000]);
  const glue = products.find(item => /물풀/.test(item.name));
  assert.equal(glue.optionText, '용량 500ml', '"선택옵션:" 라벨과 "옵션변경" 버튼 문구 제외');
  const paper = products.find(item => /복사용지/.test(item.name));
  assert.equal(paper.optionText, undefined, '옵션이 없는 상품에 옵션을 만들지 않음');
  assert.equal(paper.option, 'EA');
});

test('P2-1: 옵션 표시가 없는 기존 fixture 상품에는 옵션 정보가 생기지 않는다', () => {
  for (const name of ['gmarket-G02-mixed-sellers.html', 'gmarket-G05-free-and-bundle.html']) {
    assert.ok(productsOf(extractFixture(name)).every(item => item.optionText === undefined), name);
  }
  assert.ok(productsOf(extractFixture('elevenst-E01-underscore-key.html', ELEVENST)).every(item => item.optionText === undefined));
});

test('P2-1: 11번가 옵션 표시를 읽고, 옵션 없는 상품은 비워 둔다 (합성 DOM)', () => {
  const products = productsOf(extractFixture('elevenst-P21-option.html', ELEVENST));
  assert.equal(products.find(item => /색연필/.test(item.name)).optionText, '24색 세트');
  assert.equal(products.find(item => /지우개/.test(item.name)).optionText, undefined);
});

// ---- 팝업 → background 저장 -----------------------------------------------------------
test('P2-1: 팝업 가져오기에서 같은 이름·같은 금액의 다른 옵션 상품을 하나로 합치지 않는다', async () => {
  const storage = createStorage();
  // P2 안전 통합: G마켓 고유 기능 — 정책 검사만 건너뛰는 파이프라인 드라이버(요청 생성·조정자·저장은 제품 코드)
  const imported = importViaPipeline(storage, extraction('G마켓', [
    product('r', '티셔츠', 'G마켓', { optionText: '색상: 빨강', totalPrice: 3000 }),
    product('b', '티셔츠', 'G마켓', { optionText: '색상: 파랑', totalPrice: 3000 })
  ]));
  assert.match(await imported, /2개 품목을 저장했습니다/);
  assert.deepEqual(storage.data.draft.items.map(item => item.optionText), ['색상: 빨강', '색상: 파랑']);
});

// ---- 편집기 (editor.js + store.js + background) --------------------------------------
test('P2-1: 편집기에서 규격 "박스" 입력 → 자동 저장 → 저장소·화면 모두 유지', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  page.type(field(page, 'p1', 'option'), '박스');
  await waitFor(() => page.saveState() === '자동 저장됨' && itemOf(storage, 'p1').option === '박스', 2000);
  assert.equal(itemOf(storage, 'p1').option, '박스', '디바운스 자동 저장');
  assert.equal(field(page, 'p1', 'option').value, '박스');
  assert.equal(page.saveState(), '자동 저장됨');
});

test('P2-1: "1박스(12개입)" 저장 후 새로고침(편집기 재실행)해도 규격이 유지된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  const input = field(page, 'p2', 'option');
  page.type(input, '1박스(12개입)');
  page.commit(input);
  await waitFor(() => itemOf(storage, 'p2').option === '1박스(12개입)', 2000);
  page.close();
  const reopened = await openEditor(storage);
  assert.equal(field(reopened, 'p2', 'option').value, '1박스(12개입)');
  assert.equal(reopened.draft().items.find(item => item.id === 'p2').option, '1박스(12개입)');
});

test('P2-1: Excel 규격 셀에 사용자가 입력한 규격이 들어간다', async () => {
  const storage = createStorage(seedDraft([
    product('a', '물풀', '직접 추가', { option: 'EA', quantity: 2, totalPrice: 2000 }),
    product('b', '복사용지', '직접 추가', { option: 'EA', quantity: 1, totalPrice: 5000 })
  ]));
  const page = await openEditor(storage);
  for (const [id, spec] of [['a', '500ml'], ['b', 'A4']]) {
    const input = field(page, id, 'option');
    page.type(input, spec);
    page.commit(input);
  }
  await waitFor(() => itemOf(storage, 'b').option === 'A4', 2000);
  page.click(page.$('exportBtn'));
  await waitFor(() => page.calls.files.length === 1);
  const [file] = page.calls.files;
  assert.equal(file.sheet, '품목내역');
  assert.deepEqual(file.rows, [
    ['내용', '규격', '단위', '수량', '예상단가'],
    ['물풀', '500ml', '', 2, 1000],
    ['복사용지', 'A4', '', 1, 5000]
  ]);
});

test('P2-1: 편집기는 쇼핑몰 옵션을 품목 아래에 표시하고, 규격 열 제목은 "규격"이다', async () => {
  const storage = createStorage(seedDraft([product('t', '티셔츠', 'G마켓', { optionText: '색상: 빨강 / 크기: L', totalPrice: 3000 })]));
  const page = await openEditor(storage);
  const headers = [...page.window.document.querySelectorAll('thead th')].map(th => th.textContent.trim());
  assert.ok(headers.includes('규격'), `열 제목: ${headers.join(',')}`);
  assert.match(page.row(0).textContent, /색상: 빨강 \/ 크기: L/);
  assert.equal(field(page, 't', 'option').value, 'EA', '옵션을 규격 칸에 자동으로 넣지 않음');
  assert.equal(field(page, 't', 'name').value, '티셔츠');
});

test('P2-1: 두 편집기에서 서로 다른 품목의 규격을 동시에 고치면 둘 다 저장된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const a = await openEditor(storage);
  const b = await openEditor(storage);
  const aInput = field(a, 'p1', 'option');
  const bInput = field(b, 'p2', 'option');
  a.type(aInput, '박스');
  b.type(bInput, '세트');
  a.commit(aInput);
  b.commit(bInput);
  await waitFor(() => itemOf(storage, 'p1').option === '박스' && itemOf(storage, 'p2').option === '세트', 3000);
  assert.equal(itemOf(storage, 'p1').option, '박스');
  assert.equal(itemOf(storage, 'p2').option, '세트');
  assert.deepEqual(conflictRecords(storage), []);
  await waitFor(() => a.draft().items.find(item => item.id === 'p2')?.option === '세트' && b.draft().items.find(item => item.id === 'p1')?.option === '박스');
  assert.equal(field(a, 'p2', 'option').value, '세트', '다른 창 변경 반영');
  assert.equal(field(b, 'p1', 'option').value, '박스', '다른 창 변경 반영');
});

test('P2-1: 다른 창의 변경을 반영할 때 이 창에서 저장한 규격을 되돌리지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const a = await openEditor(storage);
  const b = await openEditor(storage);
  const aInput = field(a, 'p1', 'option');
  a.type(aInput, '1박스(12개입)');
  a.commit(aInput);
  await waitFor(() => itemOf(storage, 'p1').option === '1박스(12개입)', 2000);
  const bName = field(b, 'p2', 'name');
  b.type(bName, '풀 대용량');
  b.commit(bName);
  await waitFor(() => itemOf(storage, 'p2').name === '풀 대용량', 2000);
  await sleep(100);
  assert.equal(itemOf(storage, 'p1').option, '1박스(12개입)', '다른 창 저장이 규격을 되돌림');
  assert.equal(field(a, 'p1', 'option').value, '1박스(12개입)');
  assert.equal(field(b, 'p1', 'option').value, '1박스(12개입)');
});

test('P2-1: 같은 품목의 규격을 두 창에서 다르게 고치면 충돌로 보존하고, 충돌 창에 두 규격을 모두 보여 준 뒤 고른 값을 저장한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const a = await openEditor(storage);
  const b = await openEditor(storage);
  a.type(field(a, 'p1', 'option'), '박스');   // 저장 대기(디바운스)
  const bInput = field(b, 'p1', 'option');
  b.type(bInput, '세트');
  b.commit(bInput);                           // 먼저 저장
  await waitFor(() => conflictRecords(storage).length === 1 && conflictOpen(a), 3000);
  const [record] = conflictRecords(storage);
  assert.equal(record.items[0].incoming.option, '박스');
  assert.equal(record.items[0].current.option, '세트');
  const body = a.$('conflictBody').textContent;
  assert.match(body, /규격 박스/, '충돌 창에 이 창의 규격 표시');
  assert.match(body, /규격 세트/, '충돌 창에 현재 규격 표시');
  // 어느 쪽도 고르지 않으면 버리지 않음 → "박스" 선택
  for (const input of a.window.document.querySelectorAll('#conflictBody input[type=radio][value="incoming"]')) input.checked = true;
  a.click(a.$('conflictApply'));
  await waitFor(() => conflictRecords(storage).length === 0, 3000);
  assert.equal(itemOf(storage, 'p1').option, '박스');
  const [backup] = backups(storage);
  assert.equal(backup.conflict.items[0].current.option, '세트', '고르지 않은 규격은 백업에 남음');
  await waitFor(() => field(b, 'p1', 'option').value === '박스');
  assert.equal(field(b, 'p1', 'option').value, '박스', '다른 창에도 해결 결과 반영');
  a.close(); b.close();
  const reopened = await openEditor(storage);
  assert.equal(field(reopened, 'p1', 'option').value, '박스', '새로고침 후에도 유지');
});

test('P2-1: 상세보기에 규격과 쇼핑몰 옵션을 구분해 표시한다', async () => {
  const storage = createStorage(seedDraft([product('t', '티셔츠', 'G마켓', { option: '1벌', optionText: '색상: 빨강', totalPrice: 3000 })]));
  const page = await openEditor(storage);
  page.click(page.row(0).querySelector('.detail'));
  const text = page.$('detail').textContent;
  assert.match(text, /규격1벌/);
  assert.match(text, /쇼핑몰 옵션색상: 빨강/);
});
