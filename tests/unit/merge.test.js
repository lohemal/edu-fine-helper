// P1-R10 — HelperUtils.mergeItems / finalizeMerge (품목 id 기준 3자 병합) 단위 테스트
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadUtils } = require('./helpers/dom');

const U = loadUtils();
const item = (id, name, extra = {}) => ({ id, name, option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', ...extra });
const base = [item('a', '풀'), item('b', '가위'), item('c', '자')];

test('병합: 한쪽만 바뀐 품목은 바뀐 쪽, 양쪽 추가는 모두 포함, 충돌 없음', () => {
  const local = [item('a', '풀 수정'), item('b', '가위'), item('c', '자'), item('L', '편집기 추가')];
  const remote = [item('a', '풀'), item('b', '가위', { quantity: 3 }), item('c', '자'), item('R', '외부 추가')];
  const merge = U.mergeItems(base, local, remote);
  assert.equal(merge.conflicts.length, 0);
  const items = U.finalizeMerge(merge, {});
  assert.deepEqual(items.map(entry => entry.name), ['풀 수정', '가위', '자', '외부 추가', '편집기 추가']);
  assert.equal(items.find(entry => entry.id === 'b').quantity, 3);
});

test('병합: 한쪽 삭제 + 다른 쪽 변경 없음 → 삭제, 한쪽 삭제 + 다른 쪽 수정 → 충돌', () => {
  const local = [item('a', '풀'), item('b', '가위 수정')];          // c 삭제, b 수정
  const remote = [item('a', '풀'), item('c', '자')];                 // b 삭제
  const merge = U.mergeItems(base, local, remote);
  assert.deepEqual(merge.conflicts.map(conflict => [conflict.key, conflict.kind]), [['id:b', 'remote-deleted']]);
  assert.equal(U.finalizeMerge(merge, {}), null, '선택 전에는 결과를 만들지 않음');
  assert.deepEqual(U.finalizeMerge(merge, { 'id:b': 'local' }).map(entry => entry.name), ['풀', '가위 수정']);
  assert.deepEqual(U.finalizeMerge(merge, { 'id:b': 'remote' }).map(entry => entry.name), ['풀']);
});

test('병합: 같은 품목을 양쪽에서 다르게 바꾸면 충돌, 같게 바꾸면 그대로', () => {
  const local = [item('a', '풀 A'), item('b', '가위 같음'), item('c', '자')];
  const remote = [item('a', '풀 B'), item('b', '가위 같음'), item('c', '자')];
  const merge = U.mergeItems(base, local, remote);
  assert.deepEqual(merge.conflicts.map(conflict => conflict.kind), ['both-modified']);
  assert.deepEqual(U.finalizeMerge(merge, { 'id:a': 'remote' }).map(entry => entry.name), ['풀 B', '가위 같음', '자']);
});

test('병합: 정규화 차이(계산 단가·상품명 접두어)만 있는 품목은 변경으로 보지 않는다 (v1.1.1 데이터)', () => {
  const legacyBase = [{ id: 'a', name: '상품명: 풀', option: 'EA', quantity: 2, totalPrice: 2000, unitPrice: 1000, source: 'G마켓', url: '' }];
  const local = [U.normalizeItem(legacyBase[0])];
  const remote = [{ ...legacyBase[0], quantity: 4 }];
  const merge = U.mergeItems(legacyBase, local, remote);
  assert.equal(merge.conflicts.length, 0);
  assert.equal(U.finalizeMerge(merge, {})[0].quantity, 4);
});

test('병합: 배송비 확인 상태(무료배송 확인)도 변경으로 비교한다', () => {
  const ship = extra => item('s', '배송비', { option: '', totalPrice: 0, shipping: { status: 'unknown', sellerKey: 'g1' }, ...extra });
  const local = [ship({ shipping: { status: 'free', sellerKey: 'g1', confirmedByUser: true } })];
  const remote = [ship({ totalPrice: 3000, shipping: { status: 'paid', sellerKey: 'g1' } })];
  const merge = U.mergeItems([ship()], local, remote);
  assert.deepEqual(merge.conflicts.map(conflict => conflict.kind), ['both-modified']);
});
