// shared/utils.js — 정규화·검증·내보내기 행 생성 테스트
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadUtils } = require('./helpers/dom');

test('단가 반올림: 총금액 10,000원 ÷ 3개의 1원 차이를 감지하고 원래 총금액을 보존한다', () => {
  const U = loadUtils();
  const item = U.normalizeItem({ name: '풀', quantity: 3, totalPrice: 10000 });
  assert.equal(item.totalPrice, 10000, '원래 총금액 보존');
  assert.equal(item.unitPrice, 3333);
  const report = U.inspect([item]);
  const rounding = report.issues.find(issue => issue.type === 'rounding');
  assert.ok(rounding, '반올림 불일치 이슈가 있어야 함');
  assert.equal(rounding.diff, 1);
  assert.equal(report.errors.length, 0, '반올림 차이는 내보내기를 막지 않음');
  assert.ok(report.warnings.some(text => /1원/.test(text)), '사용자에게 차이 금액을 표시');
});

test('정상 금액(나누어떨어짐)에는 반올림 이슈가 없다', () => {
  const U = loadUtils();
  const report = U.inspect([U.normalizeItem({ name: '풀', quantity: 2, totalPrice: 10000 })]);
  assert.equal(report.issues.length, 0);
  assert.equal(report.errors.length, 0);
  assert.equal(report.warnings.length, 0);
});

test('수량 unknown 은 1로 대체되지 않고 내보내기 오류가 된다', () => {
  const U = loadUtils();
  const item = U.normalizeItem({ name: 'A4 복사용지', quantity: 0, quantityStatus: 'unknown', totalPrice: 24600 });
  assert.equal(item.quantityStatus, 'unknown');
  assert.notEqual(item.quantity, 1);
  const report = U.inspect([item]);
  assert.ok(report.errors.some(text => /수량/.test(text)), '수량 확인 오류');
  assert.ok(report.issues.some(issue => issue.type === 'quantity'));
  // 사용자가 수량을 입력하면 확정된다.
  const fixed = U.normalizeItem({ ...item, quantity: 4 });
  assert.equal(fixed.quantity, 4);
  assert.notEqual(fixed.quantityStatus, 'unknown');
  assert.equal(fixed.unitPrice, 6150);
});

test('배송비 unknown 은 0원 확정이 아니며, 경고만 발생하고 내보내기 오류가 아니다', () => {
  const U = loadUtils();
  const item = U.normalizeItem({ name: '배송비', quantity: 1, totalPrice: 0, source: 'G마켓', sellerKey: 'g1', shipping: { status: 'unknown', sellerKey: 'g1', evidence: '' } });
  assert.equal(item.shipping.status, 'unknown');
  assert.equal(item.sellerKey, 'g1');
  const report = U.inspect([item]);
  assert.equal(report.errors.length, 0);
  assert.ok(report.issues.some(issue => issue.type === 'shipping'));
  assert.ok(report.warnings.some(text => /배송비/.test(text)));
});

test('사용자가 입력한 배송비 금액은 정규화 과정에서 덮어쓰지 않는다', () => {
  const U = loadUtils();
  const confirmed = U.normalizeItem({ name: '배송비', quantity: 1, totalPrice: 3000, source: 'G마켓', shipping: { status: 'paid', sellerKey: 'g1', confirmedByUser: true } });
  assert.equal(confirmed.totalPrice, 3000);
  assert.equal(confirmed.shipping.status, 'paid');
  assert.equal(confirmed.shipping.confirmedByUser, true);
  const again = U.normalizeItem(confirmed);
  assert.deepEqual(again.shipping, confirmed.shipping);
});

test('v1.1.1 저장 데이터 호환: 배송비 상태 필드가 없는 기존 품목', () => {
  const U = loadUtils();
  const oldPaid = U.normalizeItem({ id: 'x', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: '' });
  assert.equal(oldPaid.shipping.status, 'paid', '금액이 있는 기존 배송비는 paid');
  assert.equal(oldPaid.totalPrice, 3000);
  const oldZero = U.normalizeItem({ name: '배송비', quantity: 1, totalPrice: 0 });
  assert.notEqual(oldZero.shipping.status, 'free', '금액이 없는 기존 배송비를 free 로 확정하면 안 됨');
  const oldProduct = U.normalizeItem({ id: 'p', name: '상품명: 풀', option: 'EA', quantity: 2, totalPrice: 2000, source: 'G마켓', url: 'https://example.test' });
  assert.equal(oldProduct.name, '풀');
  assert.equal(oldProduct.quantity, 2);
  assert.equal(oldProduct.unitPrice, 1000);
  assert.equal(oldProduct.shipping, undefined);
  assert.notEqual(oldProduct.quantityStatus, 'unknown');
});

test('exportRows: 에듀파인 열 순서를 유지하고, 미확인 배송비 행은 제외한다', () => {
  const U = loadUtils();
  const items = [
    U.normalizeItem({ name: '상품명: 풀', quantity: 2, totalPrice: 2000 }),
    U.normalizeItem({ name: '배송비', quantity: 1, totalPrice: 3000, shipping: { status: 'paid' } }),
    U.normalizeItem({ name: '배송비', quantity: 1, totalPrice: 0, shipping: { status: 'unknown', sellerKey: 'g2' } })
  ];
  const rows = U.exportRows(items);
  assert.deepEqual(rows[0], ['내용', '규격', '단위', '수량', '예상단가']);
  assert.deepEqual(rows[1], ['풀', 'EA', '', 2, 1000]);
  assert.deepEqual(rows[2], ['배송비', '', '', 1, 3000]);
  assert.equal(rows.length, 3, '미확인 배송비는 Excel 행으로 만들지 않음');
});

test('dedupKey: 서로 다른 판매자의 동일 금액·미확인 배송비는 중복으로 보지 않는다', () => {
  const U = loadUtils();
  const a = U.normalizeItem({ name: '배송비', totalPrice: 3000, source: 'G마켓', sellerKey: 'g1', shipping: { status: 'paid', sellerKey: 'g1' } });
  const b = U.normalizeItem({ name: '배송비', totalPrice: 3000, source: 'G마켓', sellerKey: 'g2', shipping: { status: 'paid', sellerKey: 'g2' } });
  assert.notEqual(U.dedupKey(a), U.dedupKey(b));
  const u1 = U.normalizeItem({ name: '배송비', totalPrice: 0, source: '11번가', sellerKey: 's1', shipping: { status: 'unknown', sellerKey: 's1' } });
  const u2 = U.normalizeItem({ name: '배송비', totalPrice: 0, source: '11번가', sellerKey: 's2', shipping: { status: 'unknown', sellerKey: 's2' } });
  assert.notEqual(U.dedupKey(u1), U.dedupKey(u2));
  // 일반 상품은 기존 규칙(품명+옵션+총금액) 유지
  const p1 = U.normalizeItem({ name: '풀', quantity: 1, totalPrice: 1000 });
  const p2 = U.normalizeItem({ name: '풀', quantity: 1, totalPrice: 1000, source: '11번가' });
  assert.equal(U.dedupKey(p1), U.dedupKey(p2));
});
