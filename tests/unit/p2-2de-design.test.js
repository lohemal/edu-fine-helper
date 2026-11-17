// P2-2d/e 사전 통합 설계(docs/storage-design.md §14) 재현 테스트 — 식별 메타데이터 생명주기.
// 기대값은 §14 공통 불변식 L1~L12 와 확정 결정(①~⑤, Q1~Q4)에만 근거한다. 현재 코드(설계 전)에서 실패하는 것이 정상인
// 재현 테스트와, 정상 재시도·P1 동작 보존을 확인하는 대조 테스트를 함께 둔다. 모든 DOM 은 합성 DOM 이다(G0 미검증).
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract } = require('./helpers/dom');
const { createStorage, openEditor, openPopup, seedDraft, sleep, waitFor } = require('./helpers/editor-page');

const meta = seller => ({ v: 1, mall: 'G마켓', seller, sellerEvidence: seller ? 'attr' : 'none', product: 'goodscode:1', productEvidence: 'goodscode', variant: '', line: null, lineEvidence: 'none', occ: 1, confidence: 'high' });
const EXT = { name: '풀', quantity: 1, quantityStatus: '', totalPrice: 1000 };
const plain = (extra = {}) => ({ id: 'a', name: '풀', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '', ...extra });
const withM = (extra = {}) => plain({ origin: meta(null), extracted: { ...EXT }, ...extra });
const itemIn = (storage, id = 'a') => storage.data.draft?.items.find(entry => entry.id === id) || null;
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0);
async function storeClient(storage) {
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  return popup.window.DraftStore;
}
async function patch(DS, storage, change, requestId) {
  const result = await DS.submit({ type: 'patch', source: 'editor', changes: [change], ...(requestId ? { requestId } : {}) });
  await settle(storage);
  return result;
}
async function resolve(DS, storage, conflictId, choices, requestId) {
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices, ...(requestId ? { requestId } : {}) });
  await settle(storage);
  return result;
}
// 현재 BOX(+메타) vs 오래된 다른 창 저장 → 충돌
async function conflictCase({ seed = withM(), first = withM({ option: 'BOX' }), second }) {
  const storage = createStorage(seedDraft([seed]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: first, baseRev: 0 });
  const conflict = await patch(DS, storage, { id: 'a', item: second, baseRev: 0 });
  assert.equal(storage.keys('draftConflict:').length, 1, '전제: 충돌 기록');
  return { storage, DS, conflictId: conflict.requestId };
}

// ---- 14-3-1 P2CR2-C4B-DEL: 삭제된 상품 복원의 메타데이터 ------------------------------------------------------
test('P2DE-C4B-DEL: 메타데이터 품목을 다른 창이 삭제한 뒤 오래된 무메타 창 수정(deleted-elsewhere)을 복원하면 식별 메타데이터가 삭제 기록에서 복원된다', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: null, baseRev: 0 });                 // 창 A: 삭제
  const conflict = await patch(DS, storage, { id: 'a', item: plain({ option: 'SET' }), baseRev: 0 }); // 창 B: 낡은 무메타 수정
  const [record] = storage.keys('draftConflict:').map(key => storage.data[key]);
  assert.equal(record?.items[0].kind, 'deleted-elsewhere', '전제: deleted-elsewhere');
  const result = await resolve(DS, storage, conflict.requestId, { a: 'incoming' });
  assert.equal(result.status, 'applied');
  const restored = itemIn(storage);
  assert.equal(restored?.option, 'SET');
  assert.deepEqual(restored?.origin, meta(null), '복원 품목의 origin 소실(L2·L8)');
  assert.deepEqual(restored?.extracted, EXT, '복원 품목의 extracted 소실(L2·L8)');
});

test('P2DE-C4B-DEL 대조(P1·L10): 메타데이터 없는 품목의 deleted-elsewhere 복원은 incoming 그대로(기존 동작)', async () => {
  const storage = createStorage(seedDraft([plain()]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: null, baseRev: 0 });
  const conflict = await patch(DS, storage, { id: 'a', item: plain({ option: 'SET' }), baseRev: 0 });
  assert.equal((await resolve(DS, storage, conflict.requestId, { a: 'incoming' })).status, 'applied');
  assert.deepEqual(itemIn(storage), plain({ option: 'SET' }));
});

// ---- 14-3-2 P2CR2-LEGACY-META: 구형(P1-R2) 충돌 기록 ------------------------------------------------------------
test('P2DE-LEGACY-META: 구형 충돌 기록을 편집기 버전으로 적용해도 같은 ID 품목의 현재 식별 메타데이터는 남고, 교체 전 현재 목록이 백업된다', async () => {
  const legacy = { id: 'L1', createdAt: '2026-11-01T00:00:00.000Z', source: 'editor', base: { items: [plain()] }, local: { items: [plain({ option: 'SET' })] }, remote: { items: [plain()] } };
  const storage = createStorage({
    draft: { items: [withM({ option: 'BOX' })], updatedAt: '2026-11-14T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { L1: { t: 1 } } },
    'draftConflict:L1': legacy
  });
  const DS = await storeClient(storage);
  const result = await resolve(DS, storage, 'L1', { all: 'incoming' });
  assert.equal(result.status, 'applied');
  const item = itemIn(storage);
  assert.equal(item?.option, 'SET', '편집기 버전 사용자 값 적용');
  assert.deepEqual(item?.origin, meta(null), '구형 기록 적용으로 현재 origin 소실(L2·L12)');
  const backups = JSON.stringify(storage.keys('draftBackup:').map(key => storage.data[key]));
  assert.match(backups, /"option":"BOX"/, '교체 전 현재 목록 백업 없음(L12)');
});

// ---- 14-3-3 P2CR2-INVALID-IDEMP: 종결 결과 멱등 -----------------------------------------------------------------
test('P2DE-IDEMP-INVALID: 메타데이터 상이로 거부된 해결 요청은 완료 기록에 invalid(사유 코드)로 종결되고, 같은 requestId 재전송은 재평가 없이 같은 결과', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET', origin: meta('attr:data-seller=B') }) });
  const requestId = DS.newRequestId();
  const first = await resolve(DS, storage, conflictId, { a: 'incoming' }, requestId);
  assert.equal(first.status, 'invalid');
  assert.equal(storage.data.draft.done?.[requestId]?.s, 'invalid', '거부가 완료 기록에 종결되지 않음(L7)');
  assert.equal(storage.data.draft.done?.[requestId]?.e, 'meta-conflict', '사유 코드 없음(14-3-4)');
  const again = await resolve(DS, storage, conflictId, { a: 'incoming' }, requestId);
  assert.equal(again.status, 'invalid');
  assert.ok(storage.data.draft.openConflicts?.[conflictId], '충돌은 열린 채');
});

test('P2DE-IDEMP-INVALID 대조: 거부 후 새 requestId 로 current 를 고르면 정상 해결된다(정상 재시도 비차단)', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET', origin: meta('attr:data-seller=B') }) });
  assert.equal((await resolve(DS, storage, conflictId, { a: 'incoming' })).status, 'invalid');
  assert.equal((await resolve(DS, storage, conflictId, { a: 'current' })).status, 'applied');
  assert.equal(itemIn(storage).option, 'BOX');
  assert.equal(storage.keys('draftConflict:').length, 0);
});

test('P2DE-IDEMP-STALE: stale 로 끝난 해결 요청을 같은 requestId 로 재전송해도 갱신된 기록에 옛 선택이 적용되지 않는다', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET' }) });
  await patch(DS, storage, { id: 'a', item: withM({ option: 'BOX2' }), baseRev: storage.data.draft.revs.a }); // 충돌 뒤 현재 값 변경
  const requestId = DS.newRequestId();
  assert.equal((await resolve(DS, storage, conflictId, { a: 'incoming' }, requestId)).status, 'stale');
  const again = await resolve(DS, storage, conflictId, { a: 'incoming' }, requestId);
  assert.equal(itemIn(storage).option, 'BOX2', '같은 requestId 재전송이 갱신된 기록에 옛 선택(SET)을 적용함(L7)');
  assert.equal(again.status, 'stale');
});

test('P2DE-IDEMP-STALE 대조: stale 뒤 새 requestId 로 다시 고르면 적용된다', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET' }) });
  await patch(DS, storage, { id: 'a', item: withM({ option: 'BOX2' }), baseRev: storage.data.draft.revs.a });
  assert.equal((await resolve(DS, storage, conflictId, { a: 'incoming' })).status, 'stale');
  assert.equal((await resolve(DS, storage, conflictId, { a: 'incoming' })).status, 'applied');
  assert.equal(itemIn(storage).option, 'SET');
});

// ---- 14-3-10 판독 근거 서명·내용 키 -----------------------------------------------------------------------------
test('P2DE-HASH-COVERAGE: 같은 requestId 로 coverage 만 다른 가져오기 요청은 같은 내용으로 보지 않는다(보관·rejected)', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const op = { type: 'import', source: 'popup', mall: 'G마켓', baseSeq: 0, requestId: DS.newRequestId(), items: [plain({ id: 'x' })], coverage: { complete: true, items: 1 } };
  assert.ok(['applied', 'duplicate'].includes((await DS.submit(op)).status));
  assert.equal((await DS.submit({ ...op, coverage: { complete: false, items: 1, unread: [{ reason: '가격을 읽지 못함' }] } })).status, 'rejected');
});

// ---- 14-3-4 편집기 거부 사유 안내 ---------------------------------------------------------------------------------
test('P2DE-EDITOR-REASON: 메타데이터 상이로 해결이 거부되면 편집기는 "모든 품목의 값을 선택" 대신 식별 정보 사유와 현재 값 선택 안내를 보여 준다', async () => {
  const { storage } = await conflictCase({ second: withM({ option: 'SET', origin: meta('attr:data-seller=B') }) });
  const editor = await openEditor(storage);
  assert.ok(await waitFor(() => editor.$('conflictDialog').open === true, 2000), '전제: 충돌 창');
  for (const input of editor.window.document.querySelectorAll('#conflictBody input[type=radio][value="incoming"]')) input.checked = true;
  editor.click(editor.$('conflictApply'));
  await waitFor(() => /식별|선택해 주세요/.test(editor.$('conflictSummary').textContent), 3000);
  const text = editor.$('conflictSummary').textContent;
  assert.match(text, /식별 정보/, `거부 사유 미표시: ${text}`);
  assert.doesNotMatch(text, /모든 품목의 값을 선택해 주세요/);
  editor.close();
});

// ---- 14-3-6 편집 중 메타데이터-only 변경의 rebase(baseItem) ---------------------------------------------------------
test('P2DE-REBASE: 편집기 저장에 baseItem 이 있으면, 그사이 다른 창이 식별 메타데이터만 바꿨어도 규격 편집은 충돌 없이 적용되고 새 메타데이터가 남는다', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: withM({ origin: meta('attr:data-seller=A') }), baseRev: 0 }); // 메타데이터-only 변경
  await patch(DS, storage, { id: 'a', item: withM({ option: 'BOX' }), baseRev: 0, baseItem: withM() });   // 낡은 편집(기준 포함)
  assert.equal(storage.keys('draftConflict:').length, 0, '메타데이터-only 변경과 규격 편집이 충돌이 됨');
  assert.equal(itemIn(storage).option, 'BOX');
  assert.equal(itemIn(storage).origin.seller, 'attr:data-seller=A');
});

// ---- 14-3-8 R2-M1 배송비 사용자 입력 vs 장바구니 확정 상태 --------------------------------------------------------
const page = body => `<!doctype html><html lang="ko"><body>${body}</body></html>`;
const shipCart = fee => page(`<div class="box__cart"><div class="box__seller-group" data-seller="A"><div class="box__seller-info"><span class="text__delivery">${fee}</span></div><ul>
  <li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=501">[테스트] 지우개</a><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">3,000원</span></div></li>
</ul></div></div>`);
async function importHtml(storage, html) {
  const popup = await openPopup(storage, { ok: true, ...extract(html) });
  await popup.importCart();
  popup.close();
  await settle(storage);
}
test('P2DE-R2M1: 사용자가 무료배송을 확인한 배송비 행에 장바구니가 유료 3,000원을 확정 표시하면 S2 필드 충돌로 남고 사용자 확인을 덮어쓰지 않으며 Excel 을 막는다', async () => {
  const storage = createStorage();
  await importHtml(storage, shipCart('조건부 무료배송 (5만원 이상)'));
  const ship = storage.data.draft.items.find(item => item.shipping);
  assert.equal(ship?.shipping.status, 'unknown', '전제: 미확인 배송비');
  const editor = await openEditor(storage);
  const index = editor.draft().items.findIndex(item => item.id === ship.id);
  editor.click(editor.row(index).querySelector('.free'));
  assert.ok(await waitFor(() => storage.data.draft.items.find(item => item.id === ship.id)?.shipping.confirmedByUser === true, 3000), '전제: 무료배송 확인 저장');
  editor.close();
  await importHtml(storage, shipCart('배송비 3,000원'));
  const s2 = storage.keys('draftConflict:').flatMap(key => storage.data[key].items || []).filter(entry => entry.kind === 'import-update' && entry.itemId === ship.id);
  assert.equal(s2.length, 1, '무료 확인 vs 장바구니 유료 확정이 S2 로 기록되지 않음(14-3-8)');
  assert.equal(storage.data.draft.items.find(item => item.id === ship.id)?.shipping.confirmedByUser, true, '사용자 무료배송 확인이 덮어써짐');
});

// ---- 14-3-12 Q3: S3 2단계 승인 -------------------------------------------------------------------------------------
const twoCards = unreadableB => page(`<div class="box__cart"><div class="box__seller-group" data-seller="A"><div class="box__seller-info"><span class="text__delivery">배송비 2,500원</span></div><ul>
  <li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=601">[테스트] A</a><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">3,000원</span></div></li>
  <li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=602">[테스트] B</a><input class="text__count" value="1">${unreadableB ? '<div class="box__info">가격 정보를 불러오는 중</div>' : '<div class="box__price-seller"><span class="text__value">2,000원</span></div>'}</li>
</ul></div></div>`);
test('P2DE-Q3-EXCEL: 1차 승인(제한 적용) 뒤에도 Excel 생성 직전마다 일부 미확인을 다시 알리고 그 생성 1회 승인을 받는다', async () => {
  const storage = createStorage();
  await importHtml(storage, twoCards(false));
  const popup = await openPopup(storage, { ok: true, ...extract(twoCards(true)) });
  await popup.importCart();
  const confirmButton = popup.$('confirmPartialBtn');
  assert.ok(confirmButton, '전제: 1차 승인 버튼(§13-19)');
  confirmButton.dispatchEvent(new popup.window.MouseEvent('click', { bubbles: true }));
  await popup.settle();
  popup.close();
  await settle(storage);
  let answer = false;
  const editor = await openEditor(storage, { confirmAnswer: message => (/일부/.test(message) ? answer : true) });
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, '2차 승인 거절인데 Excel 생성');
  assert.ok(editor.calls.confirm.some(message => /일부/.test(message)), '2차 재고지 없음');
  answer = true;
  await sleep(1600);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 1);
  editor.close();
});

// ---- 14-3-7 R2-H1: S1 상세 generation 저장 --------------------------------------------------------------------------
const twin = rows => page(`<div class="box__cart"><div class="box__seller-group" data-seller="A"><div class="box__seller-info"><span class="text__delivery">배송비 2,500원</span></div><ul>
  <li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=701">[테스트] 티셔츠</a>
  ${Array.from({ length: rows }, () => '<div class="box__option-item"><span class="text__option">색상: 빨강</span><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">3,000원</span></div></div>').join('')}</li>
</ul></div></div>`);
test('P2DE-R2H1: S1 상세 기록은 generation 키로 저장되고 draft 열린 표식이 그 generation 을 가리킨다(미커밋 상세 비노출)', async () => {
  const storage = createStorage();
  await importHtml(storage, twin(2));
  await importHtml(storage, twin(1));
  const [reviewId] = Object.keys(storage.data.draft.openIdentityReviews || {});
  assert.ok(reviewId, '전제: S1 생성');
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  assert.ok(gen !== undefined, '열린 표식에 generation 없음');
  assert.ok(storage.data[`draftIdentityReview:${reviewId}:${gen}`], 'generation 상세 키 없음');
});
