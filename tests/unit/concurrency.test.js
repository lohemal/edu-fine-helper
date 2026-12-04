// P1-R3 R10-1 — 팝업·편집기·background service worker 동시 저장과 생명주기.
// 실제 popup.js / editor.js / store.js / background.js 를 구동하고, 최종 draft·요청 키·적용 기록·충돌 기록을 확인한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createStorage, openEditor, openPopup, startPipeline, extraction, product, conflictRecords, seedDraft, P1_ITEMS, P1_ITEMS_D3, sleep, waitFor
} = require('./helpers/editor-page');

const names = storage => (storage.data.draft?.items || []).map(item => item.name);
const count = (storage, name) => names(storage).filter(value => value === name).length;
const pendingOps = storage => storage.keys('draftOp:');
const G = (id, name) => product(id, name, 'G마켓', { sellerKey: 'gm-group-1' });
const E = (id, name) => product(id, name, '11번가', { sellerKey: 's1' });
const ELEVENST_URL = { url: 'https://cart.11st.co.kr/cart/cart.tmall' };
// P2 안전 통합(사용자 승인 2026-11-22): 팝업의 G마켓 가져오기가 일시 중단되어도 원래 경로를 탄다.
//  - 시드(P1_ITEMS)의 G마켓 역할(교체 대상 보드마카·편집 대상 풀은 다른 쇼핑몰)에 기대는 테스트: G마켓 가져오기만 파이프라인 드라이버
//    (startPipeline: 팝업을 연 뒤 click() 시점에 요청 생성 — 기존 startImport 순서 재현). 단언·시드 그대로.
//  - 시드 역할과 무관한 팝업 저장 경로(재시도·닫기·여러 창·service worker·일시 오류) 테스트: 11번가 팝업으로 운반(E).
// P2-2d3 D3-Q1 시드 분리(사용자 승인 2026-12-04 (a)): 이전 버전 품목(origin 없음)에 기대지 않는 동시성·생명주기 시험 12건은 새 형식 시드 P1_ITEMS_D3
//  (P1_ITEMS 와 같은 품목·값 + 실제 추출기 형식 origin·extracted)를 쓴다 — 새 형식 가져오기에서 이전 버전 품목이 있으면 결정 ① B 로 새 품목이 S1 에 보류되기 때문.
//  단언·동시성 조작(지연·중단·재시도)은 그대로다. 이전 버전 호환 시험(v1.1.1 저장 데이터 등)·legacy 경로는 P1_ITEMS/자체 시드 그대로.
const field = (page, id, name) => page.rows()[page.draft().items.findIndex(item => item.id === id)].querySelector(`[data-field="${name}"]`);
// P2-2d3 d3-0(E3, 사용자 승인 2026-11-20): 같은 쇼핑몰 동시 가져오기 — 품목 대응은 이름이 아니라 origin(식별 근거)으로 한다(N7, §14-7-26).
//  fixture: 두 팝업의 "같은 상품"은 같은 origin, 각 팝업 전용 상품은 다른 origin, 이름만 같은 다른 origin 1건. 완전 판독 근거(coverage.complete) 포함.
//  가져오기 전 G마켓 품목(보드마카)은 origin 을 가진 다른 상품으로 두어(legacy 경로는 conflict.test.js E1·E2 가 검증) 부재 시 Q4 규칙만 본다.
const gOrigin = (product, extra = {}) => ({ v: 1, mall: 'G마켓', seller: 'attr:data-seller=A', sellerEvidence: 'attr', product: `goodscode:${product}`, productEvidence: 'goodscode', variant: '', line: null, lineEvidence: 'none', occ: 1, confidence: 'high', ...extra });
const GO = (id, name, product) => ({ ...G(id, name), origin: gOrigin(product), extracted: { name, quantity: 1, quantityStatus: '', totalPrice: 1000 } });
const openS1Reviews = storage => Object.keys(storage.data.draft?.openIdentityReviews || {}).map(id => storage.data[`draftIdentityReview:${id}:${storage.data.draft.openIdentityReviews[id]?.gen}`]).filter(Boolean);
const s1Groups = review => (Array.isArray(review?.groups) ? review.groups : [review]);

// ---- 팝업 간 저장 ------------------------------------------------------------------
test('팝업 A/B 가 동시에 서로 다른 쇼핑몰 품목을 가져와도 둘 다 남는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS_D3()));
  const a = startPipeline(storage, extraction('G마켓', [G('ga', 'A 팝업 G마켓 상품')]));
  await a.ready;
  const b = await openPopup(storage, extraction('11번가', [E('eb', 'B 팝업 11번가 상품')]), ELEVENST_URL);
  a.click(); b.startImport();
  const [ma, mb] = await Promise.all([a.done, b.settle()]);
  assert.match(ma, /저장했습니다/);
  assert.match(mb, /저장했습니다/);
  assert.equal(count(storage, 'A 팝업 G마켓 상품'), 1);
  assert.equal(count(storage, 'B 팝업 11번가 상품'), 1);
  assert.deepEqual(pendingOps(storage), [], '처리되지 않은 요청이 남음');
});

for (const [label, delays] of [['A 저장 지연·B 먼저 완료', [150, 0]], ['B 저장 지연·A 먼저 완료', [0, 150]]]) {
  test(`팝업 동시 저장 (${label}): 서로 다른 품목이 조용히 사라지지 않는다`, async () => {
    const storage = createStorage(seedDraft(P1_ITEMS_D3()));
    const a = startPipeline(storage, extraction('G마켓', [G('ga', 'A 상품')]));
    await a.ready;
    const b = await openPopup(storage, extraction('11번가', [E('eb', 'B 상품')]), ELEVENST_URL);
    storage.delays.push(...delays); // 각 팝업의 첫 쓰기(요청 기록) 지연
    a.click(); b.startImport();
    await Promise.all([a.done, b.settle()]);
    assert.ok(names(storage).includes('A 상품'), 'A 품목 소실');
    assert.ok(names(storage).includes('B 상품'), 'B 품목 소실');
    assert.equal(storage.maxDraftActive, 1, 'draft 쓰기가 동시에 진행됨(단일 작성자 아님)');
  });
}

test('같은 쇼핑몰을 두 팝업이 동시에 가져오면 각자 가져온 품목을 모두 보존하고 같은 품목은 한 번만 남긴다', async () => {
  // 출시 차단 시험 전제 보정(사용자 승인 2026-12-04, 6단계 B): 시드 G마켓 행(보드마카·배송비)에 이전 관측의 provenance(시각 없음 — clock unknown)를 둔다.
  //  출처 없는 시드 행이 남으면 첫 가져오기 뒤 같은 쇼핑몰에 출처 있는 행·없는 행이 섞여 두 번째 팝업 요청이 출처 혼재 규칙으로 올바르게 보류된다 —
  //  이 시험이 보려는 동시 제출·단일 작성자·부재 품목 보존 경로가 아니다. 단언 무변경.
  const seedProvenance = { requestId: 'seed-import', appliedSeq: 0, extractedAt: null, clock: 'unknown', receivedAt: '2026-11-01T00:00:00.000Z', oh: null, ohv: null };
  const seed = P1_ITEMS().map(item => (item.id === 'p1' ? { ...item, origin: gOrigin(9000), extracted: { name: item.name, quantity: item.quantity, quantityStatus: '', totalPrice: item.totalPrice }, provenance: { ...seedProvenance } }
    : item.source === 'G마켓' ? { ...item, provenance: { ...seedProvenance } } : item));
  const storage = createStorage(seedDraft(seed));
  const complete = items => ({ ...extraction('G마켓', items), coverage: { complete: true } });
  const a = startPipeline(storage, complete([GO('ga', '같은 상품', 9001), GO('ga2', 'A만 있는 상품', 9002), GO('ga3', '이름만 같은 상품', 9004)]));
  const b = startPipeline(storage, complete([GO('gb', '같은 상품', 9001), GO('gb2', 'B만 있는 상품', 9003), GO('gb3', '이름만 같은 상품', 9005)]));
  await Promise.all([a.ready, b.ready]);
  storage.delays.push(80, 0);
  a.click(); b.click();
  await Promise.all([a.done, b.done]);
  assert.equal(count(storage, '같은 상품'), 1, '같은 품목(같은 origin) 중복');
  assert.equal(count(storage, 'A만 있는 상품'), 1, 'A 가져오기 품목 소실(다른 팝업의 관측에 없다는 이유로 삭제·교체됨)');
  assert.equal(count(storage, 'B만 있는 상품'), 1, 'B 가져오기 품목 소실');
  assert.equal(count(storage, '이름만 같은 상품'), 2, '이름만 같은 다른 origin 품목을 하나로 합침(N7: 식별 근거 없는 합침 금지)');
  // d3(E3): 가져오기 전 G마켓 품목(보드마카)은 관측에 없다는 이유만으로 삭제·교체하지 않고 S1(removal-unconfirmed) 로 보류(Q4·결정 ③, G0 전)
  assert.equal(count(storage, '보드마카'), 1, '가져오기 전 G마켓 품목이 관측에 없다는 이유로 삭제·교체됨');
  assert.ok(openS1Reviews(storage).some(review => s1Groups(review).some(group => group?.reason === 'removal-unconfirmed' && (group.candidates || []).some(c => c.itemId === 'p1'))), '부재 품목이 S1(removal-unconfirmed) 로 보류되지 않음');
  assert.ok(names(storage).includes('풀'), '다른 쇼핑몰 품목 유지');
  assert.equal(storage.maxDraftActive, 1, 'draft 쓰기가 동시에 진행됨(단일 작성자 아님)');
});

test('같은 requestId 로 두 번 제출해도 한 번만 적용된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openPopup(storage, extraction('G마켓', []));
  const op = { type: 'import', requestId: 'dup-req-1', source: 'popup', mall: '11번가', baseSeq: 0, items: [E('dup', '중복 제출 상품')] };
  const [first, second] = await Promise.all([page.window.DraftStore.submit(op), page.window.DraftStore.submit({ ...op })]);
  const third = await page.window.DraftStore.submit({ ...op });
  assert.equal(count(storage, '중복 제출 상품'), 1);
  assert.ok(['applied', 'duplicate'].includes(first.status) && ['applied', 'duplicate'].includes(second.status));
  assert.equal(third.status, 'duplicate');
  assert.ok(storage.data.draft.appliedOps.includes('dup-req-1'));
  assert.deepEqual(pendingOps(storage), []);
});

test('요청 기록 저장이 실패하면 성공으로 표시하지 않고, 다시 시도하면 한 번만 저장된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS_D3()));
  const popup = await openPopup(storage, extraction('11번가', [E('ga', '재시도 상품')]), ELEVENST_URL);
  storage.failures = 1;
  const failed = await popup.importCart();
  assert.doesNotMatch(failed, /저장했습니다/);
  assert.match(failed, /실패|다시 시도/);
  assert.ok(!names(storage).includes('재시도 상품'));
  assert.match(await popup.importCart(), /저장했습니다/);
  assert.equal(count(storage, '재시도 상품'), 1);
});

test('저장 성공 직후 팝업을 닫아도 저장 결과가 유지된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS_D3()));
  const popup = await openPopup(storage, extraction('11번가', [E('ga', '닫기 전 저장 상품')]), ELEVENST_URL);
  assert.match(await popup.importCart(), /저장했습니다/);
  popup.close();
  await sleep(50);
  assert.equal(count(storage, '닫기 전 저장 상품'), 1);
  assert.deepEqual(pendingOps(storage), []);
});

// ---- 팝업·편집기 간 저장 -------------------------------------------------------------
test('편집기 미저장 상태에서 팝업 가져오기: 편집기 수정과 가져온 품목이 모두 남는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS_D3()));
  const editor = await openEditor(storage);
  editor.type(field(editor, 'p2', 'name'), '풀 대용량');
  const popup = startPipeline(storage, extraction('G마켓', [G('gn', '새로 가져온 상품')]));
  await popup.ready;
  popup.click();
  assert.match(await popup.done, /저장했습니다/);
  await waitFor(() => names(storage).includes('풀 대용량') && names(storage).includes('새로 가져온 상품'));
  assert.ok(names(storage).includes('풀 대용량'));
  assert.ok(names(storage).includes('새로 가져온 상품'));
  assert.deepEqual(conflictRecords(storage), [], '겹치지 않는 변경은 충돌 없이 반영');
  await waitFor(() => editor.draft().items.some(item => item.name === '새로 가져온 상품'));
  assert.ok(editor.draft().items.some(item => item.name === '새로 가져온 상품'), '편집기 화면에 가져온 품목 반영');
});

test('편집기 저장 중(지연) 팝업 저장: 둘 다 남는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS_D3()));
  const editor = await openEditor(storage);
  storage.delays.push(150); // 편집기 요청 기록 쓰기 지연
  const input = field(editor, 'p2', 'name');
  editor.type(input, '풀 대용량');
  editor.commit(input);
  await sleep(10);
  const popup = startPipeline(storage, extraction('G마켓', [G('gn', '새로 가져온 상품')]));
  await popup.ready;
  popup.click();
  await popup.done;
  await waitFor(() => names(storage).includes('풀 대용량'));
  assert.ok(names(storage).includes('풀 대용량'));
  assert.ok(names(storage).includes('새로 가져온 상품'));
});

test('팝업 저장 중(지연) 편집기 저장: 둘 다 남는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS_D3()));
  const editor = await openEditor(storage);
  const popup = startPipeline(storage, extraction('G마켓', [G('gn', '새로 가져온 상품')]));
  await popup.ready;
  storage.delays.push(150); // 팝업 요청 기록 쓰기 지연
  popup.click();
  await sleep(10);
  const input = field(editor, 'p2', 'name');
  editor.type(input, '풀 대용량');
  editor.commit(input);
  await popup.done;
  await waitFor(() => names(storage).includes('풀 대용량') && names(storage).includes('새로 가져온 상품'));
  assert.ok(names(storage).includes('풀 대용량'));
  assert.ok(names(storage).includes('새로 가져온 상품'));
});

test('여러 창(편집기 2개 + 팝업)에서 서로 다른 품목을 추가하면 모두 남는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS_D3()));
  const a = await openEditor(storage);
  const b = await openEditor(storage);
  const popup = await openPopup(storage, extraction('11번가', [E('gn', '팝업 추가')]), ELEVENST_URL);
  a.click(a.$('addBtn'));
  b.click(b.$('addBtn'));
  const aName = a.rows().at(-1).querySelector('[data-field="name"]');
  const bName = b.rows().at(-1).querySelector('[data-field="name"]');
  a.type(aName, 'A 창 추가'); a.commit(aName);
  b.type(bName, 'B 창 추가'); b.commit(bName);
  popup.startImport();
  await popup.settle();
  await waitFor(() => ['A 창 추가', 'B 창 추가', '팝업 추가'].every(name => names(storage).includes(name)));
  for (const name of ['A 창 추가', 'B 창 추가', '팝업 추가']) assert.equal(count(storage, name), 1, `${name} 소실/중복`);
});

// ---- 생명주기·복구 ------------------------------------------------------------------
test('service worker 가 draft 쓰기 전에 중단돼도 재시작 후 남은 요청을 한 번 적용한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS_D3()));
  const worker = storage.ensureWorker();
  await sleep(20);
  worker.setDelays.push(200); // worker 의 첫 쓰기(draft) 지연 중에 중단
  const popup = await openPopup(storage, extraction('11번가', [E('gn', '중단 전 요청 상품')]), ELEVENST_URL);
  popup.startImport();
  await sleep(60);
  worker.kill();
  const message = await popup.settle();
  assert.doesNotMatch(message, /저장했습니다/, '적용되지 않았는데 성공 표시');
  assert.equal(pendingOps(storage).length, 1, '요청 기록이 보존되어야 함');
  storage.ensureWorker(); // 재시작(다음 이벤트로 기동)
  await waitFor(() => names(storage).includes('중단 전 요청 상품'));
  assert.equal(count(storage, '중단 전 요청 상품'), 1);
  assert.deepEqual(pendingOps(storage), []);
  await waitFor(() => /저장했습니다|반영/.test(popup.message()));
  assert.match(popup.message(), /저장했습니다|반영/, '팝업이 열려 있으면 나중에 적용 완료를 표시');
});

test('service worker 가 draft 쓰기 직후·요청 정리 전에 중단돼도 재시작 후 중복 적용하지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS_D3()));
  const worker = storage.ensureWorker();
  await sleep(20);
  storage.afterSet = value => { if (value.draft && worker.alive) { storage.afterSet = null; worker.kill(); } };
  const popup = await openPopup(storage, extraction('11번가', [E('gn', '한 번만 적용될 상품')]), ELEVENST_URL);
  popup.startImport();
  await sleep(100);
  assert.equal(count(storage, '한 번만 적용될 상품'), 1);
  assert.equal(pendingOps(storage).length, 1, '요청 정리 전 중단 상태 재현');
  const seq = storage.data.draft.seq;
  storage.ensureWorker();
  await waitFor(() => pendingOps(storage).length === 0);
  assert.deepEqual(pendingOps(storage), []);
  assert.equal(count(storage, '한 번만 적용될 상품'), 1, '재시작 후 중복 적용');
  assert.equal(storage.data.draft.seq, seq, '같은 요청이 다시 순번을 올림');
});

test('저장 중 편집기 화면을 닫아도 이미 보낸 요청은 background 가 적용한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const worker = storage.ensureWorker();
  const editor = await openEditor(storage);
  worker.setDelays.push(150);
  const input = field(editor, 'p2', 'name');
  editor.type(input, '닫기 직전 수정');
  editor.commit(input);
  await sleep(40);
  editor.close();
  await waitFor(() => names(storage).includes('닫기 직전 수정'));
  assert.ok(names(storage).includes('닫기 직전 수정'));
  assert.deepEqual(pendingOps(storage), []);
});

test('여러 경로가 동시에 처리를 시작해도(메시지·변경 통지·재제출) 요청은 한 번만 적용된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openPopup(storage, extraction('G마켓', []));
  const op = { type: 'import', requestId: 'race-1', source: 'popup', mall: '11번가', baseSeq: 0, items: [E('r1', '경합 상품')] };
  await Promise.all([1, 2, 3].map(() => page.window.DraftStore.submit({ ...op })));
  await page.window.chrome.runtime.sendMessage({ type: 'DRAFT_PROCESS' });
  assert.equal(count(storage, '경합 상품'), 1);
  assert.equal(storage.data.draft.appliedOps.filter(id => id === 'race-1').length, 1);
});

test('worker 가 꺼져 있는 동안 쌓인 요청은 재시작 시 생성 순서대로 적용된다', async () => {
  const storage = createStorage({
    ...seedDraft(P1_ITEMS()),
    'draftOp:second': { type: 'import', requestId: 'second', source: 'popup', createdAt: '2026-11-14T10:00:02.000Z', mall: '11번가', baseSeq: 0, items: [E('s', '두 번째 요청')] },
    'draftOp:first': { type: 'import', requestId: 'first', source: 'popup', createdAt: '2026-11-14T10:00:01.000Z', mall: 'G마켓', baseSeq: 0, items: [G('f', '첫 번째 요청')] }
  });
  storage.ensureWorker();
  await waitFor(() => pendingOps(storage).length === 0);
  assert.deepEqual(storage.data.draft.appliedOps.slice(-2), ['first', 'second']);
  assert.ok(names(storage).includes('첫 번째 요청') && names(storage).includes('두 번째 요청'));
});

test('draft 쓰기의 일시적 저장소 오류는 background 가 재시도해 적용하고, 그 전에는 성공으로 표시하지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS_D3()));
  let failures = 2;
  storage.failWhen = value => Boolean(value.draft) && failures-- > 0;
  const popup = await openPopup(storage, extraction('11번가', [E('gn', '일시 오류 후 저장')]), ELEVENST_URL);
  const message = await popup.importCart(8000);
  assert.match(message, /저장했습니다/);
  assert.equal(count(storage, '일시 오류 후 저장'), 1);
  assert.deepEqual(pendingOps(storage), []);
});

test('v1.1.1 저장 데이터(순번·버전 필드 없음)에 요청을 적용해도 기존 품목과 사용자 수정값이 유지된다', async () => {
  const legacy = [
    { id: 'l1', selected: true, name: '상품명: A4 복사용지 80g', option: 'EA', quantity: 2, totalPrice: 24600, unitPrice: 12300, source: 'G마켓', url: '' },
    { id: 'l2', selected: true, name: '직접 추가 품목', option: 'EA', quantity: 3, totalPrice: 3000, unitPrice: 1000, source: '직접 추가', url: '' }
  ];
  const storage = createStorage(seedDraft(legacy));
  const popup = await openPopup(storage, extraction('11번가', [E('e1', '11번가 새 상품')]), ELEVENST_URL);
  assert.match(await popup.importCart(), /저장했습니다/);
  assert.ok(names(storage).includes('상품명: A4 복사용지 80g') || names(storage).includes('A4 복사용지 80g'));
  const kept = storage.data.draft.items.find(item => item.id === 'l2');
  assert.equal(kept.quantity, 3);
  assert.ok(names(storage).includes('11번가 새 상품'));
});
