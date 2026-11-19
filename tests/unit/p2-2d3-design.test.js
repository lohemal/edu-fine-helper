// P2-2d3 d3-0 — 재현·대조 테스트 (사용자 승인 2026-11-20, 계약 docs/storage-design.md §14-7-26)
// 재현 테스트는 현재 제품 코드(P1 교체·popup seen 없음)에서 실패가 정상이고, 대조 테스트는 지금도 통과해야 한다.
// 관측 간격은 B③ apply 경로(≥ 1,200ms)를 보장하도록 요청의 extractedAt 을 직접 정한다(실시간 대기 없음). 모든 DOM 은 합성(G0 미검증).
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract } = require('./helpers/dom');
const { createStorage, openPopup, seedDraft, waitFor } = require('./helpers/editor-page');

const clone = value => JSON.parse(JSON.stringify(value));
const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const gCard = ({ code, name, price = '3,000원', qty = 1, checked = true, inner = '' }) => `<li class="cart--basket_item"><input type="checkbox"${checked ? ' checked' : ''}>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${code}">${name}</a>${inner}<input class="text__count" value="${qty}">
    <div class="box__price-seller"><span class="text__value">${price}</span></div></li>`;
const gRows = ({ code, name, rows }) => `<li class="cart--basket_item"><input type="checkbox" checked>
    <a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${code}">${name}</a>
    ${rows.map(price => `<div class="box__option-item"><span class="text__option">색상: 빨강</span><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">${price}</span></div></div>`).join('')}</li>`;
const gSeller = (cards, seller = 'A') => `<div class="box__seller-group" data-seller="${seller}"><div class="box__seller-info"><span class="text__seller">판매자${seller}</span> <span class="text__delivery">배송비 2,500원</span></div><ul>${cards.join('')}</ul></div>`;
const gCart = sellers => page(`<div class="box__cart">${sellers.join('')}</div>`);

const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0);
async function storeClient(storage) { const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] }); return popup.window.DraftStore; }
const T0 = Date.now() - 3 * 3600000;
const SEEN_FIELDS = ['product', 'variant', 'seller', 'line', 'occ'];
// §14-7-26 2절 seen 원소: 식별 필드 + 선택 여부만(품명·금액·사용자 입력 없음). 배송비 행 제외.
const seenOf = ex => ex.items.filter(item => !item.shipping && item.origin).map(item => ({ origin: Object.fromEntries(SEEN_FIELDS.map(f => [f, item.origin[f] ?? null])), selected: item.selected !== false }));
// 계약 형식의 가져오기 요청(§14-7-26 2절)을 직접 만든다 — popup 구현(d3-1) 전에도 조정자 계약을 검증하기 위해
function importOp(ex, { at, tag, baseSeq = 0, mall = 'G마켓', complete }) {
  return {
    type: 'import', source: 'popup', mall, baseSeq, requestId: `r1-${at.toString(36)}-${tag}`, createdAt: new Date(at + 300).toISOString(),
    items: clone(ex.items.filter(item => item.selected)), coverage: clone(ex.coverage), extractedAt: new Date(at).toISOString(),
    seen: seenOf(ex), complete: complete ?? ex.coverage?.complete === true
  };
}
async function submit(storage, DS, op) { const result = await DS.submit(op); await settle(storage); return result; }
const products = (storage, mall = 'G마켓') => (storage.data.draft?.items || []).filter(item => !item.shipping && item.source === mall);
const openS1 = storage => Object.entries(storage.data.draft?.openIdentityReviews || {}).map(([id, pointer]) => ({ id, pointer, detail: storage.data[`draftIdentityReview:${id}:${pointer?.gen}`] }));
const groupsOf = detail => (Array.isArray(detail?.groups) ? detail.groups : detail ? [detail] : []);
const applied = (storage, requestId) => { const r = storage.data.draft.opResults?.[requestId]; return r?.status === 'applied' && !r.unchanged && r.observation === undefined; };
// 공통 스냅샷(사용자 데이터·상태 기록)
const snapshot = storage => clone({
  items: storage.data.draft?.items, revs: storage.data.draft?.revs, born: storage.data.draft?.born, seq: storage.data.draft?.seq,
  openConflicts: storage.data.draft?.openConflicts, openIdentityReviews: storage.data.draft?.openIdentityReviews, importStatus: storage.data.draft?.importStatus,
  keys: Object.keys(storage.data).filter(key => /^(draftConflict|draftIdentityReview|draftBackup|draftConflictReview):/.test(key)).sort()
});
// 첫 관측(apply) — 이후 두 번째 관측은 at = T0 + 1,500ms 이상
async function firstImport(html, tag = 'first') {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const op = importOp(extract(html), { at: T0, tag });
  assert.equal((await submit(storage, DS, op)).status, 'applied', '전제: 첫 관측 적용');
  return { storage, DS };
}

// ---- 대상 2·Q3·Q4: popup 요청 계약(seen·complete·같은 관측 스냅샷) — d3-1 popup 구현 대상 ----
async function popupOp(html, mall = 'G마켓') {
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, ...extract(html) });
  await popup.importCart();
  popup.close();
  const write = storage.writes.find(w => Object.keys(w).some(key => key.startsWith('draftOp:') && w[key]?.type === 'import'));
  return write && Object.entries(write).find(([key]) => key.startsWith('draftOp:'))[1];
}
test('P2DE-D3-POPUP-SEEN-SNAPSHOT (Q3·Q4·R10-I14): 팝업 가져오기 요청은 같은 관측에서 만든 seen(선택·미선택 전체의 식별 필드+선택 여부만)·items(선택 품목)·complete 를 담는다', async () => {
  const html = gCart([gSeller([gCard({ code: 9301, name: '[테스트] 가위' }), gCard({ code: 9302, name: '[테스트] 자', checked: false })])]);
  const ex = extract(html);
  const op = await popupOp(html);
  assert.ok(op, '전제: 가져오기 요청 기록');
  assert.ok(Array.isArray(op.seen), '요청에 seen 이 없음(체크 해제와 부재를 구분할 수 없음)');
  assert.deepEqual(op.seen, seenOf(ex), 'seen 이 같은 관측(추출 결과)의 식별 필드·선택 여부와 다름');
  for (const entry of op.seen) {
    assert.deepEqual(Object.keys(entry).sort(), ['origin', 'selected'], 'seen 원소에 허용 밖 필드');
    assert.deepEqual(Object.keys(entry.origin).sort(), [...SEEN_FIELDS].sort(), 'seen origin 에 허용 밖 필드(품명·금액 등)');
  }
  assert.ok(!JSON.stringify(op.seen).includes('[테스트]') && !JSON.stringify(op.seen).includes('3000'), 'seen 에 품명·금액이 들어감');
  assert.deepEqual(op.items.map(item => item.name), ex.items.filter(item => item.selected).map(item => item.name), 'items 는 선택 품목(같은 관측)');
  assert.equal(op.complete, ex.coverage?.complete === true, 'complete 가 coverage 완전 판독 근거와 다름');
});
test('P2DE-D3-POPUP-COMPLETE-NEEDS-EVIDENCE (Q4·G-R1): 완전 판독 근거(coverage.complete === true)가 없으면 complete 는 true 가 아니고 partial:preview 로 보낸다(G0 전 완전 판독 추정 금지)', async () => {
  const html = gCart([gSeller([gCard({ code: 9311, name: '[테스트] 풀' })])]);
  const storage = createStorage();
  const ex = extract(html);
  delete ex.coverage; // 판독 근거 없음
  const popup = await openPopup(storage, { ok: true, ...ex });
  await popup.importCart();
  popup.close();
  const write = storage.writes.find(w => Object.keys(w).some(key => key.startsWith('draftOp:') && w[key]?.type === 'import'));
  const op = write && Object.entries(write).find(([key]) => key.startsWith('draftOp:'))[1];
  assert.ok(op, '전제: 요청 기록');
  assert.equal(op.complete, false, `근거 없이 complete=${op.complete}`);
  assert.equal(op.partial, 'preview', '판독 근거가 없는데 미리보기(partial:preview) 요청이 아님');
});

// ---- 대상 1·7: 대응 품목의 id·사용자 입력·provenance(creation·restoration) 보존 (C01·C36) ----
test('P2DE-D3-RECONCILE-PROVENANCE-PRESERVE (C36·R10-I13): 1초 넘게 새로운 관측의 정확 대응 품목은 id·사용자 규격 유지, 장바구니 값 반영, creation·restoration 보존 + 관측 provenance 만 최신화', async () => {
  const { storage, DS } = await firstImport(gCart([gSeller([gCard({ code: 9321, name: '[테스트] 지우개' })])]));
  const [item] = products(storage);
  const draft = clone(storage.data.draft);
  const target = draft.items.find(entry => entry.id === item.id);
  target.option = 'BOX';
  target.provenance.restoration = { requestId: 'r1-d3-res', restoredSeq: draft.born[item.id], fromItemBorn: 0, fromDeletedSeq: 1, metaSchema: 1 };
  await storage.set({ draft });
  const creation = clone(target.provenance.creation);
  const op = importOp(extract(gCart([gSeller([gCard({ code: 9321, name: '[테스트] 지우개', price: '3,100원' })])])), { at: T0 + 1500, tag: 'second', baseSeq: storage.data.draft.seq });
  assert.equal((await submit(storage, DS, op)).status, 'applied');
  assert.ok(applied(storage, op.requestId), '전제: B③ apply 경로');
  const after = products(storage);
  assert.deepEqual(after.map(entry => ({ id: entry.id, option: entry.option, totalPrice: entry.totalPrice })), [{ id: item.id, option: 'BOX', totalPrice: 3100 }], '대응 품목 id·사용자 규격·장바구니 값');
  assert.deepEqual(clone(after[0].provenance.creation), creation, 'creation 이 바뀜(새 품목으로 교체됨)');
  assert.deepEqual(clone(after[0].provenance.restoration), clone(target.provenance.restoration), 'restoration 이 사라짐');
  assert.equal(after[0].provenance.requestId, op.requestId, '관측 provenance 가 새 관측으로 갱신되지 않음');
  assert.deepEqual(openS1(storage), [], '정확 대응인데 S1');
});

// ---- Q5: 한 요청의 여러 S1 묶음은 하나의 상세 기록 안 묶음 목록 ----
test('P2DE-D3-S1-GROUPS-ONE-RECORD (Q5): 한 가져오기에서 모호 묶음이 둘이면 S1 상세 하나·열린 표식 하나에 묶음 목록(묶음별 사유·관련 품목)으로 기록하고 어느 묶음도 일부 적용하지 않는다', async () => {
  const cart = (a, b) => gCart([gSeller([gRows({ code: 9331, name: '[테스트] 티셔츠', rows: a }), gRows({ code: 9332, name: '[테스트] 바지', rows: b })])]);
  const { storage, DS } = await firstImport(cart(['3,000원', '3,000원'], ['5,000원', '5,000원']));
  const before = snapshot(storage);
  const op = importOp(extract(cart(['3,000원'], ['5,000원'])), { at: T0 + 1500, tag: 'second', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.ok(applied(storage, op.requestId), '전제: B③ apply 경로');
  const s1 = openS1(storage);
  assert.equal(s1.length, 1, `S1 열린 표식 ${s1.length}개(요청당 하나여야 함)`);
  const groups = groupsOf(s1[0].detail);
  assert.equal(groups.length, 2, `묶음 ${groups.length}개`);
  assert.deepEqual(groups.map(group => group.reason), ['count-mismatch', 'count-mismatch']);
  const ids = groups.map(group => (group.candidates || []).map(c => c.itemId).sort());
  assert.equal(new Set(ids.flat()).size, 4, '묶음별 관련 품목이 구분되지 않음');
  assert.deepEqual(clone(storage.data.draft.items).map(item => item.id).sort(), before.items.map(item => item.id).sort(), '모호 묶음 품목이 일부 적용·삭제됨');
  assert.equal(storage.keys('draftIdentityReview:').length, 1, 'S1 상세 기록이 여러 개');
});

// ---- 대상 5(C09·C31·C32): 실제 S1 생성 경로의 phase1·포인터 실패·재시작 종단 ----
test('P2DE-D3-C09-S1-POINTER-FAIL-RESTART (C09·C31·C32): 일반 대응 S1 을 만들다 draft 쓰기가 실패하면 품목·포인터는 이전 그대로(미커밋 상세 비노출), 재처리 뒤 상세 1개·포인터 1개·효과 1회', async () => {
  const cart = n => gCart([gSeller([gRows({ code: 9341, name: '[테스트] 티셔츠', rows: Array(n).fill('3,000원') })])]);
  const { storage, DS } = await firstImport(cart(2));
  const before = snapshot(storage);
  let atFailure = null;
  // 실패 순간(이 처리의 draft set 이 거부되는 시점)의 저장 상태를 기록 — 상세·phase1 선기록은 있어도 포인터·품목 효과는 없어야 한다(SI1)
  storage.failWhen = value => {
    if (atFailure || !value.draft) return false;
    atFailure = { items: clone(storage.data.draft.items), pointers: clone(storage.data.draft.openIdentityReviews || {}), detailKeys: storage.keys('draftIdentityReview:') };
    return true;
  };
  const op = importOp(extract(cart(1)), { at: T0 + 1500, tag: 'second', baseSeq: storage.data.draft.seq });
  await DS.submit(op).catch(() => null);
  await waitFor(() => atFailure !== null, 3000);
  assert.ok(atFailure, '전제: draft 쓰기 실패 주입');
  assert.deepEqual(atFailure.items, before.items, '실패 순간 이미 품목 효과가 저장됨');
  assert.deepEqual(atFailure.pointers, before.openIdentityReviews || {}, '실패 순간 미커밋 S1 포인터가 저장됨');
  assert.equal(atFailure.detailKeys.length, 1, '실패 순간 S1 상세 선기록(phase1)이 없음 — 일반 대응 S1 이 planIdentityGeneration 경로를 타지 않음');
  storage.failWhen = null;
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  const s1 = openS1(storage);
  assert.equal(s1.length, 1, `재처리 뒤 열린 S1 ${s1.length}개`);
  assert.equal(groupsOf(s1[0].detail)[0]?.reason, 'count-mismatch', '일반 대응 S1(count-mismatch)이 아님');
  assert.equal(storage.keys('draftIdentityReview:').length, 1, '상세 키 중복');
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied', '재처리 뒤 완료 기록');
  assert.deepEqual(products(storage).map(item => item.id).sort(), before.items.filter(item => !item.shipping).map(item => item.id).sort(), '모호 묶음 품목이 바뀜');
});

// ---- 대상 7·C39: importStatus 손상은 D-2 전체 중단 ----
for (const [label, value] of [['ARRAY', []], ['STRING', 'incomplete']]) {
  test(`P2DE-D3-IMPORTSTATUS-CORRUPT [${label}] (C39·R10-I12): draft.importStatus 가 평범한 객체가 아니면 처리 회차 전체 중단(blocked corrupt-container), 원값·대기 요청 보존`, async () => {
    const storage = createStorage({ draft: { items: [], updatedAt: 't', importStatus: value } });
    const DS = await storeClient(storage);
    const op = importOp(extract(gCart([gSeller([gCard({ code: 9351, name: '[테스트] 풀' })])])), { at: T0, tag: 'corrupt' });
    await DS.submit(op).catch(() => null);
    await waitFor(() => storage.data.draftQueueStatus?.state === 'blocked', 2000);
    assert.equal(storage.data.draftQueueStatus?.state, 'blocked', `손상 importStatus 로도 처리됨(${JSON.stringify(storage.data.draftQueueStatus)})`);
    assert.deepEqual(clone(storage.data.draft.importStatus), value, '손상 원값이 바뀜');
    assert.ok(storage.data[`draftOp:${op.requestId}`], '대기 요청이 사라짐');
    assert.deepEqual(storage.data.draft.items, [], '품목 효과');
  });
}

// ---- 오탐 방지 대조(지금도 통과해야 함) ----
test('P2DE-D3-CONTROL-OTHER-MALL-AND-MANUAL 대조 (R10-I4): 11번가 가져오기는 G마켓·직접 추가 품목을 건드리지 않는다', async () => {
  const storage = createStorage(seedDraft([
    { id: 'g1', selected: true, name: '[테스트] G 품목', option: 'BOX', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '' },
    { id: 'm1', selected: true, name: '[테스트] 직접 추가', option: 'EA', quantity: 1, totalPrice: 500, source: '직접 추가', url: '' }
  ]));
  const DS = await storeClient(storage);
  const before = clone(storage.data.draft.items);
  const op = { type: 'import', source: 'popup', mall: '11번가', baseSeq: 0, requestId: `r1-${T0.toString(36)}-e`, createdAt: new Date(T0).toISOString(),
    items: [{ id: 'e1', selected: true, name: '[테스트] 11번가 품목', option: 'EA', quantity: 1, totalPrice: 700, source: '11번가', url: '' }] };
  assert.equal((await submit(storage, DS, op)).status, 'applied');
  for (const item of before) assert.deepEqual(clone(storage.data.draft.items.find(entry => entry.id === item.id)), item, `${item.id} 가 바뀜`);
});
test('P2DE-D3-SAME-CART-TWICE-ID-STABLE (C01·M6): 같은 장바구니를 1초 넘게 뒤에 다시 가져오면(관측 요약 oh 없음 → apply 경로) 새 id 로 교체하지 않고 id·값 그대로, S1 없음', async () => {
  const html = gCart([gSeller([gCard({ code: 9361, name: '[테스트] 연필' })])]);
  const { storage, DS } = await firstImport(html);
  const before = products(storage).map(item => ({ id: item.id, name: item.name, totalPrice: item.totalPrice, option: item.option }));
  const op = importOp(extract(html), { at: T0 + 1500, tag: 'again', baseSeq: storage.data.draft.seq });
  assert.equal((await submit(storage, DS, op)).status, 'applied');
  assert.ok(applied(storage, op.requestId), '전제: B③ apply 경로');
  assert.deepEqual(products(storage).map(item => ({ id: item.id, name: item.name, totalPrice: item.totalPrice, option: item.option })), before);
  assert.deepEqual(openS1(storage), []);
});
test('P2DE-D3-CONTROL-HV2-OLD-QUEUE 대조 (C37·R10-I17): 업그레이드 전 형식 가져오기 요청(seen·complete 없음)은 필드 보충·변형 없이 그대로 해시·처리된다', async () => {
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  const U = popup.window.HelperUtils;
  const op = { type: 'import', source: 'popup', mall: 'G마켓', baseSeq: 0, requestId: `r1-${T0.toString(36)}-old`, createdAt: new Date(T0).toISOString(),
    items: [{ id: 'o1', selected: true, name: '[테스트] 옛 요청', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '' }] };
  const h = U.canonDigestSync('op:v1', U.opContent(op));
  await storage.set({ [`draftOp:${op.requestId}`]: clone(op) });
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.h, h, '옛 형식 요청의 해시가 바뀜(필드 보충·변형)');
  const queued = storage.writes.find(w => w[`draftOp:${op.requestId}`] && w[`draftOp:${op.requestId}`].phase1)?.[`draftOp:${op.requestId}`];
  if (queued) for (const field of ['seen', 'complete', 'partial']) assert.equal(queued[field], undefined, `옛 요청에 ${field} 가 보충됨`);
});
test('P2DE-D3-CONTROL-MIXED-PROVENANCE-HOLD 대조 (Q6·C34): 출처 혼합 쇼핑몰은 기존 B③-R 대로 보류(S1)하고 출처를 추정해 만들거나 자동 복구하지 않는다', async () => {
  const html = gCart([gSeller([gCard({ code: 9371, name: '[테스트] 자' })])]);
  const { storage, DS } = await firstImport(html);
  const draft = clone(storage.data.draft);
  draft.items.push({ id: 'noprov', selected: true, name: '[테스트] 출처 없는 행', option: 'EA', quantity: 1, totalPrice: 900, source: 'G마켓', url: '' });
  await storage.set({ draft });
  const before = clone(storage.data.draft.items);
  const op = importOp(extract(gCart([gSeller([gCard({ code: 9371, name: '[테스트] 자', price: '3,300원' })])])), { at: T0 + 1500, tag: 'mixed', baseSeq: storage.data.draft.seq });
  await submit(storage, DS, op);
  assert.equal(storage.data.draft.opResults[op.requestId]?.observation, 'out-of-order', '출처 혼합인데 보류되지 않음');
  assert.deepEqual(clone(storage.data.draft.items), before, '보류인데 품목이 바뀜');
  assert.equal(storage.data.draft.items.find(item => item.id === 'noprov').provenance, undefined, '출처 없는 행에 provenance 를 추정해 만듦');
});
