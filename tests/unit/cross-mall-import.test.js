// v1.1.2 보완(2026-11-22 승인) — 서로 다른 쇼핑몰(G마켓·11번가) 가져오기 요청의 background 동시 처리.
// 팝업 UI 의 G마켓 가져오기는 C안으로 차단되었지만(gmarket-block.test.js), background 의 공통 가져오기 계약은
// 쇼핑몰과 무관하게 유지된다(예: 업데이트 전에 기록돼 남아 있던 G마켓 요청). 여기서는 팝업 UI 를 거치지 않고
// DraftStore.submit 으로 두 쇼핑몰의 import 요청을 실제로 동시에 전달해 단일 작성자·멱등성·충돌 보존·데이터 보존을 확인한다.
// 합성 데이터만 사용하며 브라우저·쇼핑몰에 접속하지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createStorage, openEditor, openPopup, extraction, product, conflictRecords, seedDraft, P1_ITEMS, waitFor
} = require('./helpers/editor-page');

const ELEVENST_URL = { url: 'https://cart.11st.co.kr/cart/cart.tmall' };
const names = storage => (storage.data.draft?.items || []).map(item => item.name);
const count = (storage, name) => names(storage).filter(value => value === name).length;
const pendingOps = storage => storage.keys('draftOp:');
const field = (page, id, name) => page.rows()[page.draft().items.findIndex(item => item.id === id)].querySelector(`[data-field="${name}"]`);
// 시드 P1_ITEMS: G마켓 그룹(p1 보드마카 + s1 배송비, gm-group-1) / 11번가 그룹(p2 풀 + s2 배송비, s77)
const G = (id, name) => product(id, name, 'G마켓', { sellerKey: 'gm-group-1' });
const E = (id, name) => product(id, name, '11번가', { sellerKey: 's77' });
// 어느 가져오기에도 속하지 않는 직접 추가 품목 — 두 쇼핑몰 교체가 겹쳐도 남아야 한다.
const DIRECT = { id: 'm-direct', selected: true, name: '직접 추가 유지 품목', option: 'EA', quantity: 1, totalPrice: 5000, source: '직접 추가', url: '' };
const SEED = () => seedDraft([...P1_ITEMS(), { ...DIRECT }]);
const importOp = (requestId, mall, items, baseSeq = 0) => ({ type: 'import', requestId, source: 'popup', mall, baseSeq, items, createdAt: new Date().toISOString() });

// 요청을 보낼 페이지(DraftStore). 팝업 UI 버튼은 누르지 않는다.
const sender = storage => openPopup(storage, extraction('11번가', []), ELEVENST_URL);

for (const [label, delays] of [['G마켓 요청 기록 지연·11번가 먼저', [150, 0]], ['11번가 요청 기록 지연·G마켓 먼저', [0, 150]]]) {
  test(`쇼핑몰 간 동시 가져오기 (${label}): 두 쇼핑몰 품목이 모두 남고 각자 자기 쇼핑몰 기존 품목만 교체한다`, async () => {
    const storage = createStorage(SEED());
    const a = await sender(storage);
    const b = await sender(storage);
    storage.delays.push(...delays); // 각 요청의 첫 쓰기(요청 기록) 지연
    const [ra, rb] = await Promise.all([
      a.window.DraftStore.submit(importOp('cm-g', 'G마켓', [G('gn', 'G마켓 동시 상품')])),
      b.window.DraftStore.submit(importOp('cm-e', '11번가', [E('en', '11번가 동시 상품')]))
    ]);
    assert.ok(['applied', 'duplicate'].includes(ra.status), `G마켓 요청 상태 ${ra.status}`);
    assert.ok(['applied', 'duplicate'].includes(rb.status), `11번가 요청 상태 ${rb.status}`);
    await waitFor(() => pendingOps(storage).length === 0);
    assert.equal(count(storage, 'G마켓 동시 상품'), 1, 'G마켓 품목 소실/중복');
    assert.equal(count(storage, '11번가 동시 상품'), 1, '11번가 품목 소실/중복');
    assert.ok(!names(storage).includes('보드마카'), 'G마켓 기존 품목 교체 안 됨');
    assert.ok(!names(storage).includes('풀'), '11번가 기존 품목 교체 안 됨');
    assert.equal(count(storage, DIRECT.name), 1, '가져오기와 무관한 직접 추가 품목이 지워짐');
    const sources = storage.data.draft.items.map(item => `${item.source}:${item.name}`);
    assert.ok(sources.includes('G마켓:G마켓 동시 상품') && sources.includes('11번가:11번가 동시 상품'), '출처가 섞임');
    assert.equal(storage.maxDraftActive, 1, 'draft 쓰기가 동시에 진행됨(단일 작성자 아님)');
    assert.deepEqual(conflictRecords(storage), [], '서로 다른 쇼핑몰 교체가 충돌로 기록됨');
    assert.deepEqual(pendingOps(storage), []);
    assert.ok(storage.data.draft.appliedOps.includes('cm-g') && storage.data.draft.appliedOps.includes('cm-e'));
  });
}

test('쇼핑몰 간 동시 가져오기: 같은 requestId 를 동시에·다시 제출해도 쇼핑몰마다 한 번만 적용된다', async () => {
  const storage = createStorage(SEED());
  const a = await sender(storage);
  const b = await sender(storage);
  const g = importOp('cm-dup-g', 'G마켓', [G('gn', 'G마켓 멱등 상품')]);
  const e = importOp('cm-dup-e', '11번가', [E('en', '11번가 멱등 상품')]);
  await Promise.all([
    a.window.DraftStore.submit({ ...g }), b.window.DraftStore.submit({ ...e }),
    b.window.DraftStore.submit({ ...g }), a.window.DraftStore.submit({ ...e })
  ]);
  await waitFor(() => pendingOps(storage).length === 0);
  const seq = storage.data.draft.seq;
  const [rg, re] = await Promise.all([a.window.DraftStore.submit({ ...g }), b.window.DraftStore.submit({ ...e })]);
  assert.equal(rg.status, 'duplicate');
  assert.equal(re.status, 'duplicate');
  assert.equal(count(storage, 'G마켓 멱등 상품'), 1);
  assert.equal(count(storage, '11번가 멱등 상품'), 1);
  assert.equal(count(storage, DIRECT.name), 1, '가져오기와 무관한 직접 추가 품목이 지워짐');
  assert.equal(storage.data.draft.appliedOps.filter(id => id === 'cm-dup-g').length, 1);
  assert.equal(storage.data.draft.appliedOps.filter(id => id === 'cm-dup-e').length, 1);
  assert.equal(storage.data.draft.seq, seq, '중복 제출이 순번을 올림');
  assert.deepEqual(pendingOps(storage), []);
});

test('쇼핑몰 간 동시 가져오기: 읽은 뒤 편집된 G마켓 품목은 충돌로 보존되고, 동시에 온 11번가 교체는 충돌 없이 적용된다', async () => {
  const storage = createStorage(SEED());
  const editor = await openEditor(storage);
  const input = field(editor, 'p1', 'name');
  editor.type(input, '보드마카 (편집기 수정)');
  editor.commit(input);
  await waitFor(() => names(storage).includes('보드마카 (편집기 수정)'));
  // 두 요청 모두 편집 전 목록(baseSeq 0)을 읽고 만들어졌다.
  const a = await sender(storage);
  const b = await sender(storage);
  storage.delays.push(80, 0);
  await Promise.all([
    a.window.DraftStore.submit(importOp('cm-c-g', 'G마켓', [G('gn', 'G마켓 새 상품')])),
    b.window.DraftStore.submit(importOp('cm-c-e', '11번가', [E('en', '11번가 새 상품')]))
  ]);
  await waitFor(() => pendingOps(storage).length === 0 && conflictRecords(storage).length === 1);
  assert.ok(names(storage).includes('보드마카 (편집기 수정)'), '그사이 편집된 G마켓 품목을 지움');
  assert.ok(names(storage).includes('G마켓 새 상품'));
  assert.ok(names(storage).includes('11번가 새 상품'));
  assert.ok(!names(storage).includes('풀'), '11번가 기존 품목 교체 안 됨');
  assert.equal(count(storage, DIRECT.name), 1, '가져오기와 무관한 직접 추가 품목이 지워짐');
  const records = conflictRecords(storage);
  assert.equal(records.length, 1, '충돌 기록 수');
  assert.equal(records[0].items.length, 1);
  assert.equal(records[0].items[0].kind, 'import-replace');
  assert.equal(records[0].items[0].itemId, 'p1', '11번가 품목이 충돌로 잘못 기록됨');
  assert.equal(storage.maxDraftActive, 1);
  editor.close();
});
