// P2-2d/e 사전 통합 설계(docs/storage-design.md §14, 설계-R) 재현 테스트 — 식별 메타데이터 생명주기.
// 기대값은 §14 공통 불변식 L1~L12 와 확정 결정(①~⑤, Q1~Q4, 사용자 확정 정책 2026-11-17 ①~④·Q1·Q4)에만 근거한다.
// 설계-R: Codex 설계 검증의 INVALID 2건(구형 기록 A안 전제, stale 뒤 새 requestId 옛 선택 허용)을 확정 정책 기준으로 교체했다. 현재 코드(설계 전)에서 실패하는 것이 정상인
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

// ---- 14-3-2 정책 ②: 구형(P1-R2) 충돌 기록은 자동 적용하지 않고 검토 격리 ------------------------------------------
test('P2DE-POLICY2-LEGACY-ISOLATE: 구형 충돌 기록의 "편집기 버전 적용"은 자동 적용되지 않고(legacy-review-required) 현재 품목·식별 메타데이터·기록이 모두 보존된다', async () => {
  const legacy = { id: 'L1', createdAt: '2026-11-01T00:00:00.000Z', source: 'editor', base: { items: [plain()] }, local: { items: [plain({ option: 'SET' })] }, remote: { items: [plain()] } };
  const storage = createStorage({
    draft: { items: [withM({ option: 'BOX' })], updatedAt: '2026-11-14T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { L1: { t: 1 } } },
    'draftConflict:L1': legacy
  });
  const DS = await storeClient(storage);
  const result = await resolve(DS, storage, 'L1', { all: 'incoming' });
  assert.notEqual(result.status, 'applied', '구형 기록이 자동 적용됨(정책 ②)');
  const item = itemIn(storage);
  assert.equal(item?.option, 'BOX', '현재 사용자 값이 구형 기록으로 바뀜');
  assert.deepEqual(item?.origin, meta(null), '현재 식별 메타데이터가 덮어써짐');
  const preserved = storage.data['draftConflict:L1'] || storage.keys('draftConflictReview:').map(key => storage.data[key]).find(entry => JSON.stringify(entry).includes('"option":"SET"'));
  assert.ok(preserved, '구형 기록이 보존되지 않음(정책 ②)');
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

// ---- 14-3-3 DE-H1·DE-M1: 충돌 세대(gen) — 새 requestId 만으로는 사용자 재확인의 증거가 아니다 ----------------------
async function staleCase() {
  const c = await conflictCase({ second: withM({ option: 'SET' }) });
  await patch(c.DS, c.storage, { id: 'a', item: withM({ option: 'BOX2' }), baseRev: c.storage.data.draft.revs.a }); // 충돌 뒤 현재 값 변경
  assert.equal((await resolve(c.DS, c.storage, c.conflictId, { a: 'incoming' })).status, 'stale', '전제: stale');
  return c;
}
test('P2DE-H1-STALE-NEWID-OLDGEN: stale 뒤 갱신된 기록을 보지 않은(옛 세대 seenGen) 새 requestId 의 옛 선택은 적용되지 않는다', async () => {
  const { storage, DS, conflictId } = await staleCase();
  const record = storage.data[`draftConflict:${conflictId}`];
  assert.ok(record?.gen && record?.gen0 && record.gen !== record.gen0, '충돌 기록에 세대(gen/gen0) 없음 또는 stale 갱신 때 세대가 바뀌지 않음(14-3-3)');
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, seenGen: record.gen0 });
  await settle(storage);
  assert.equal(result.status, 'stale');
  assert.equal(itemIn(storage).option, 'BOX2', '갱신된 현재값을 보지 않은 옛 선택(SET)이 적용됨(DE-H1)');
});

test('P2DE-H1-STALE-NEWID-NOGEN: stale 로 갱신된 기록에 세대 정보 없이 보낸 새 requestId 의 옛 선택도 적용되지 않는다', async () => {
  const { storage, DS, conflictId } = await staleCase();
  const result = await resolve(DS, storage, conflictId, { a: 'incoming' });
  assert.equal(result.status, 'stale');
  assert.equal(itemIn(storage).option, 'BOX2', 'seenGen 없는 새 요청이 갱신된 기록에 옛 선택을 적용함(DE-H1)');
});

test('P2DE-H1-STALE-NEWID-CURRENTGEN 대조: 갱신된 기록의 현재 세대를 본 새 requestId 는 정상 적용된다(정상 재시도 비차단)', async () => {
  const { storage, DS, conflictId } = await staleCase();
  const record = storage.data[`draftConflict:${conflictId}`];
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, seenGen: record?.gen });
  await settle(storage);
  assert.equal(result.status, 'applied');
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
  // 설계-R(WEAK 보강): S2 가 남아 있으면 Excel 차단(Q1)
  const exporter = await openEditor(storage);
  exporter.click(exporter.$('exportBtn'));
  await sleep(300);
  assert.equal(exporter.calls.files.length, 0, 'S2 가 남았는데 Excel 생성(Q1)');
  exporter.close();
});

test('P2DE-R2M1 금액 X→Y: 사용자가 입력한 배송비 3,000원과 장바구니 확정 2,500원이 다르면 S2(totalPrice), 사용자 금액은 덮어쓰지 않는다', async () => {
  const storage = createStorage();
  await importHtml(storage, shipCart('조건부 무료배송 (5만원 이상)'));
  const ship = storage.data.draft.items.find(item => item.shipping);
  const editor = await openEditor(storage);
  const index = editor.draft().items.findIndex(item => item.id === ship.id);
  const input = editor.row(index).querySelector('[data-field="totalPrice"]');
  editor.type(input, '3000');
  editor.commit(input);
  assert.ok(await waitFor(() => storage.data.draft.items.find(item => item.id === ship.id)?.totalPrice === 3000, 3000), '전제: 사용자 금액 저장');
  editor.close();
  await importHtml(storage, shipCart('배송비 2,500원'));
  const s2 = storage.keys('draftConflict:').flatMap(key => storage.data[key].items || []).filter(entry => entry.kind === 'import-update' && entry.itemId === ship.id);
  assert.equal(s2.length, 1, '사용자 금액 vs 장바구니 확정 금액 차이가 S2 로 기록되지 않음');
  assert.equal(storage.data.draft.items.find(item => item.id === ship.id)?.totalPrice, 3000, '사용자 금액이 덮어써짐');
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
  // 설계-R(WEAK 보강, DE-M3): 승인은 그 시도에만 소비 — 다음 시도는 다시 묻는다
  const asked = editor.calls.confirm.filter(message => /일부/.test(message)).length;
  await sleep(1600);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.ok(editor.calls.confirm.filter(message => /일부/.test(message)).length > asked, '세 번째 시도에서 다시 묻지 않음(승인 재사용)');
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

test('P2DE-R2H1-FAILURE: S1 이 있는 묶음을 다시 가져오다 draft 쓰기가 실패해도 열린 표식은 이전 generation 을 가리키고(미커밋 비노출), 재시도 뒤 상세 키가 중복되지 않는다', async () => {
  const storage = createStorage();
  await importHtml(storage, twin(2));
  await importHtml(storage, twin(1));
  const [reviewId] = Object.keys(storage.data.draft.openIdentityReviews || {});
  assert.ok(reviewId, '전제: S1 생성');
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  let failed = false;
  storage.failWhen = value => { if (!failed && value.draft) { failed = true; return true; } return false; };
  await importHtml(storage, twin(3));
  assert.equal(storage.data.draft.openIdentityReviews[reviewId]?.gen, gen, 'draft 쓰기 실패 뒤 열린 표식이 미커밋 generation 으로 바뀜');
  storage.failWhen = null;
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  const keys = storage.keys(`draftIdentityReview:${reviewId}:`);
  const pointed = storage.data.draft.openIdentityReviews[reviewId]?.gen;
  assert.ok(keys.includes(`draftIdentityReview:${reviewId}:${pointed}`));
  assert.ok(keys.length <= 2, `generation 상세 키 중복: ${keys.join(', ')}`);
});

// ---- 14-3-6 DE-H4: 관측 순서 vs 적용 순서 -----------------------------------------------------------------------------
const rid = (ms, tag) => `r1-${ms.toString(36)}-${tag}`;
const sellerCart = (seller, price) => page(`<div class="box__cart"><div class="box__seller-group" data-seller="${seller}"><div class="box__seller-info"><span class="text__delivery">배송비 2,500원</span></div><ul>
  <li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=901">[테스트] 볼펜</a><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">${price}</span></div></li>
</ul></div></div>`);
test('P2DE-H4-OBSERVATION-ORDER: 더 최근에 관측된 가져오기(3,500원) 뒤에 늦게 도착한 오래된 관측(3,000원)은 최신 값·관측 메타데이터(extracted)를 덮어쓰지 않는다', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const opOf = (html, ms, tag) => {
    const result = extract(html);
    return { type: 'import', source: 'popup', mall: 'G마켓', baseSeq: 0, requestId: rid(ms, tag), extractedAt: new Date(ms).toISOString(), items: result.items.filter(item => item.selected), coverage: result.coverage };
  };
  const t = Date.now();
  await DS.submit(opOf(sellerCart('A', '3,500원'), t, 'newer'));      // 최신 관측이 먼저 적용
  await settle(storage);
  await DS.submit(opOf(sellerCart('A', '3,000원'), t - 60000, 'older')); // 1분 전 관측이 늦게 도착(적용 seq 는 더 큼)
  await settle(storage);
  const products = storage.data.draft.items.filter(item => !item.shipping);
  assert.equal(products.length, 1, '같은 상품(같은 판매자·goodscode)이 관측 순서와 무관하게 두 행으로 남음 — 현재 가져오기는 추가 전용(갱신 경로 없음, P2-2d 구현 대상)');
  assert.equal(products[0].totalPrice, 3500, '오래된 관측의 값(3,000원)이 최신 관측(3,500원)을 덮어씀(DE-H4)');
  assert.equal(products[0].extracted?.totalPrice, 3500, '오래된 관측의 관측 메타데이터(extracted)가 최신 관측을 덮어씀(DE-H4)');
});

// ---- 14-3-7 DE-M2: 결정적 키·재시도 중복 없음 ----------------------------------------------------------------------
test('P2DE-M2-RESOLVE-RETRY-NODUP: 해결 요청의 draft 쓰기가 한 번 실패한 뒤 재시도되어도 백업·충돌 키가 중복되지 않고 한 번만 해결된다', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET' }) });
  let failed = false;
  storage.failWhen = value => { if (!failed && value.draft) { failed = true; return true; } return false; };
  const requestId = DS.newRequestId();
  await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, requestId });
  storage.failWhen = null;
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await waitFor(() => storage.keys('draftOp:').length === 0 && !storage.data.draft.openConflicts?.[conflictId], 8000);
  assert.ok(failed, '전제: 실패 주입');
  assert.equal(itemIn(storage).option, 'SET');
  assert.equal(storage.keys('draftBackup:').length, 1, `백업 중복: ${storage.keys('draftBackup:').join(', ')}`);
  assert.equal(storage.data.draft.done?.[requestId]?.s, 'applied', '해결 완료 기록이 applied 로 종결되지 않음(14-3-3)');
});

// ---- 14-3-3 조건 6: rejected 재전송은 재격리하지 않는다 ---------------------------------------------------------------
test('P2DE-REJECTED-NO-DUP-QUARANTINE: 같은 requestId 로 다른 내용을 두 번 보내도 보관(격리) 기록은 하나이고 두 번째는 저장된 rejected 결과', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const op = { type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, requestId: DS.newRequestId(), items: [plain({ id: 'x', source: '직접 추가' })] };
  assert.ok(['applied', 'duplicate'].includes((await DS.submit(op)).status));
  const changed = { ...op, items: [plain({ id: 'y', name: '다른 내용', source: '직접 추가' })] };
  assert.equal((await DS.submit(changed)).status, 'rejected');
  assert.equal((await DS.submit(changed)).status, 'rejected');
  assert.equal(storage.keys('draftOpRejected:').length, 1, `같은 거부 요청이 중복 격리됨: ${storage.keys('draftOpRejected:').join(', ')}`);
});

// ---- 14-3-1 정책 ①: 신뢰 기록 없는 무메타 복원 거부, 세대 검증 ---------------------------------------------------------
test('P2DE-POLICY1-NO-PROOF: 기준·삭제 기록이 없는 v2 충돌의 무메타 incoming 은 단순 필드 부재만으로 복원하지 않는다(restore-base-missing)', async () => {
  const record = { v: 2, id: 'C9', createdAt: new Date().toISOString(), source: 'editor', requestId: 'C9', gen: 'g1', gen0: 'g1', items: [{ itemId: 'a', kind: 'deleted-elsewhere', incoming: plain({ option: 'SET' }), current: null, currentRev: null }] };
  const storage = createStorage({
    draft: { items: [], updatedAt: '2026-11-17T00:00:00.000Z', seq: 5, revs: {}, born: {}, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { C9: { t: Date.now() } }, metaEpoch: 1 },
    'draftConflict:C9': record
  });
  const DS = await storeClient(storage);
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'C9', choices: { a: 'incoming' }, seenGen: 'g1' });
  await settle(storage);
  assert.equal(result.status, 'invalid', `근거 없이 복원됨: ${result.status}`);
  assert.equal(itemIn(storage), null, '무메타 품목이 복원됨(정책 ①)');
  assert.ok(storage.data.draft.openConflicts?.C9, '충돌이 닫힘');
});

test('P2DE-POLICY1-GENERATION-MISMATCH: 같은 ID 가 삭제 뒤 다시 생성·삭제된 경우, 옛 세대를 본 수정의 복원에 다른 세대의 삭제 기록 메타데이터를 붙이지 않는다', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: null, baseRev: 0 });                                      // 1세대 삭제
  await patch(DS, storage, { id: 'a', item: withM({ origin: meta('attr:data-seller=Z') }), baseRev: null }); // 같은 ID 2세대 생성
  await patch(DS, storage, { id: 'a', item: null, baseRev: storage.data.draft.revs.a });              // 2세대 삭제
  const conflict = await patch(DS, storage, { id: 'a', item: plain({ option: 'SET' }), baseRev: 0 }); // 1세대를 본 낡은 수정
  assert.equal(storage.keys('draftConflict:').length, 1, '전제: deleted-elsewhere 충돌');
  const result = await resolve(DS, storage, conflict.requestId, { a: 'incoming' });
  const restored = itemIn(storage);
  assert.ok(!(restored && restored.origin?.seller === 'attr:data-seller=Z'), '다른 세대(2세대)의 메타데이터를 붙여 복원함');
  assert.ok(result.status === 'invalid' || restored?.origin?.seller === null, `세대 검증 없이 복원: ${result.status}`);
});

test('P2DE-C4B-DEL-SHIPPING: 배송비 행(shipping.group 포함)을 다른 창이 삭제한 뒤 오래된 무그룹 창 수정을 복원하면 배송 그룹 근거가 삭제 기록에서 복원된다', async () => {
  const group = { v: 1, mall: 'G마켓', seller: 'attr:data-seller=A', sellerEvidence: 'attr', members: ['goodscode:1|-|-'], memberEvidence: 'seller-row' };
  const ship = (extra = {}, withGroup = true) => ({ id: 's', name: '배송비', option: '', quantity: 1, totalPrice: 3000, source: 'G마켓', url: '', sellerKey: 'gm-group-1', shipping: { status: 'paid', sellerKey: 'gm-group-1', evidence: '배송비 3,000원', ...(withGroup ? { group } : {}) }, ...extra });
  const storage = createStorage(seedDraft([ship()]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 's', item: null, baseRev: 0 });
  const conflict = await patch(DS, storage, { id: 's', item: ship({ totalPrice: 2500 }, false), baseRev: 0 });
  assert.equal((await resolve(DS, storage, conflict.requestId, { s: 'incoming' })).status, 'applied');
  assert.deepEqual(itemIn(storage, 's')?.shipping?.group, group, '배송 그룹 근거 소실');
});

// ---- 14-3-5 정책 ④: 삭제 기록 자동 삭제 없음 ----------------------------------------------------------------------------
test('P2DE-POLICY4-NO-EVICTION: 메타데이터 품목 305개를 삭제해도 삭제 기록(metaTombstone)이 하나도 자동 삭제되지 않는다', async () => {
  const items = Array.from({ length: 305 }, (_, i) => withM({ id: `m${i}`, origin: { ...meta(null), product: `goodscode:${i}` } }));
  const storage = createStorage(seedDraft(items));
  const DS = await storeClient(storage);
  await DS.submit({ type: 'patch', source: 'editor', changes: items.map(item => ({ id: item.id, item: null, baseRev: 0 })) });
  await settle(storage);
  assert.equal(storage.data.draft.items.length, 0, '전제: 모두 삭제');
  assert.equal(Object.keys(storage.data.draft.metaTombstone || {}).length, 305, '삭제 기록이 없거나 자동 삭제됨(정책 ④)');
});

// ---- Q1: Excel 제외 품목 관련 미해결 상태도 전체 차단 ----------------------------------------------------------------------
test('P2DE-Q1-EXCLUDED-S1: Excel 제외(체크 해제) 품목에만 관련된 미해결 S1 이 있어도 정상 Excel 생성은 전체 차단된다', async () => {
  const storage = createStorage({
    draft: { items: [plain({ id: 'keep' }), withM({ id: 'off', excluded: { reason: 'unchecked', since: 1, requestId: 'r' } })], updatedAt: '2026-11-17T00:00:00.000Z', seq: 2, revs: {}, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openIdentityReviews: { R1: { gen: 'g1', mall: 'G마켓', groupKeys: ['x'], createdSeq: 2 } } },
    'draftIdentityReview:R1:g1': { id: 'R1', mall: 'G마켓', reason: 'count-mismatch', incoming: [], candidates: [{ itemId: 'off', current: withM({ id: 'off' }), currentRev: 0 }] }
  });
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, '제외 품목 관련 S1 이 남았는데 Excel 생성(Q1)');
  editor.close();
});

test('P2DE-Q1-EXCLUDED-S2 대조: Excel 제외 품목에만 관련된 미해결 저장 충돌(S2 류)도 Excel 을 막는다(현재 동작 유지)', async () => {
  const record = { id: 'C1', createdAt: '2026-11-17T00:00:00.000Z', source: 'editor', requestId: 'C1', items: [{ itemId: 'off', kind: 'both-modified', incoming: plain({ id: 'off', option: 'SET' }), current: plain({ id: 'off', option: 'BOX' }), currentRev: 1 }] };
  const storage = createStorage({
    draft: { items: [plain({ id: 'keep' }), plain({ id: 'off', option: 'BOX', excluded: { reason: 'unchecked', since: 1, requestId: 'r' } })], updatedAt: '2026-11-17T00:00:00.000Z', seq: 2, revs: { off: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { C1: { t: 1 } } },
    'draftConflict:C1': record
  });
  const editor = await openEditor(storage);
  if (editor.$('conflictDialog').open) editor.pressEsc(editor.$('conflictDialog'));
  await sleep(50);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0);
  editor.close();
});
