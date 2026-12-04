// P2-2d/e 사전 통합 설계(docs/storage-design.md §14, 설계-R) 재현 테스트 — 식별 메타데이터 생명주기.
// 기대값은 §14 공통 불변식 L1~L12 와 확정 결정(①~⑤, Q1~Q4, 사용자 확정 정책 2026-11-17 ①~④·Q1·Q4)에만 근거한다.
// 설계-R4: Codex 설계-R3 검증(2026-11-17-p2-2de-design-r3-codex.md) R3-N1~N6·WEAK 4건과 사용자 결정 ②(Excel 생성 중 변경 → 취소 후 재확인)를
// 반영했다(§14-0-9). snapshot isolation 을 고정하던 export ticket 테스트 2건은 사용자 결정 ②와 반대 기대라 삭제·교체했다(더 엄격한 기대).
// 설계-R3: Codex 설계-R2 검증(2026-11-17-p2-2de-design-r2-codex.md)의 WEAK 5건(#28·#30·#36·#37·#50)을 보강하고
// R2-N1~N6·기술 조건 1~5·정책 결정 ③ 재현 테스트를 추가했다(§14-0-7). 기대값을 완화한 테스트는 없다.
// 설계-R2: Codex 설계-R 검증(2026-11-17-p2-2de-design-r-codex.md)의 WEAK 4건(#15·#18·#20·#22)을 강한 단언으로 보강하고
// DER-H1~H3·M1~M4·결정 ①~④·기술 조건 5·7 재현 테스트를 추가했다(§14-0-5).
// 설계-R: Codex 설계 검증의 INVALID 2건(구형 기록 A안 전제, stale 뒤 새 requestId 옛 선택 허용)을 확정 정책 기준으로 교체했다. 현재 코드(설계 전)에서 실패하는 것이 정상인
// 재현 테스트와, 정상 재시도·P1 동작 보존을 확인하는 대조 테스트를 함께 둔다. 모든 DOM 은 합성 DOM 이다(G0 미검증).
const test = require('node:test');
const assert = require('node:assert/strict');
const { extract, ELEVENST } = require('./helpers/dom');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createStorage, openEditor, openPopup, importViaPipeline, seedDraft, sleep, waitFor } = require('./helpers/editor-page');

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

test('P2DE-H1-STALE-NEWID-CURRENTGEN: 갱신된 기록의 현재 세대(gen)를 실은 새 requestId 는 정상 적용된다 — gen·gen0 존재와 갱신을 먼저 단언(설계-R2 WEAK #15)', async () => {
  const { storage, DS, conflictId } = await staleCase();
  const record = storage.data[`draftConflict:${conflictId}`];
  assert.ok(typeof record?.gen === 'string' && record.gen.length > 0, '충돌 기록에 gen 없음(undefined === undefined 로 통과하던 약점)');
  assert.ok(typeof record?.gen0 === 'string' && record.gen0 !== record.gen, 'stale 갱신 뒤 gen 이 바뀌지 않음(gen0 와 같음)');
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, seenGen: record.gen });
  await settle(storage);
  assert.equal(result.status, 'applied');
  assert.equal(itemIn(storage).option, 'SET');
});

test('P2DE-H1-NOGEN-UNREFRESHED 대조(P1): 한 번도 갱신되지 않은 충돌은 세대 정보 없는 resolve 도 기존처럼 적용된다', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET' }) });
  const result = await resolve(DS, storage, conflictId, { a: 'incoming' });
  assert.equal(result.status, 'applied');
  assert.equal(itemIn(storage).option, 'SET');
  assert.ok(!storage.data.draft.openConflicts?.[conflictId]);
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
// P2 안전 통합(사용자 승인 2026-11-22): options 를 주면(ELEVENST) 그 쇼핑몰 주소로 추출·팝업을 연다(기본값은 그대로 G마켓).
async function importHtml(storage, html, options) {
  const popup = await openPopup(storage, { ok: true, ...extract(html, options) }, options);
  await popup.importCart();
  popup.close();
  await settle(storage);
}
// P2 안전 통합: G마켓 고유 기능 테스트용 — 팝업 화면의 쇼핑몰 정책 검사만 건너뛰고 제품 코드 그대로의 요청 생성·조정자·저장 경로.
async function importHtmlPipeline(storage, html) {
  await importViaPipeline(storage, { ok: true, ...extract(html) });
  await settle(storage);
}
// ---- P2 안전 통합(사용자 승인 2026-11-22): 팝업 공통 기능 테스트의 11번가 운반용 장바구니 ----
//  G마켓 빌더(sellerCart·twoProducts·twoCards)와 같은 상품 수·가격·선택 상태를 11번가 합성 DOM 으로 만든다.
//  lineless: basket_sequence 없이(lineEvidence none) — G마켓 빌더처럼 line 근거가 없는 상태가 필요한 테스트용.
const eRowHtml = ({ seq, product, name, price, seller, lineless }) => `<li class="prd_item"><input type="checkbox" checked>
    <div class="prd_name"><a href="https://www.11st.co.kr/products/${product}" name="${name}"${lineless ? '' : ` data-log-body='{"basket_sequence":"${seq}","content_name":"${name}"}'`}>${name}</a></div>
    <input class="input_count_modify" name="qty_${seq}" value="1"${lineless ? '' : ` data-log-body='{"basket_sequence":"${seq}","order_quantity":"1"}'`}>
    <div id="price_box_${seller}_sale_price"><i class="number">${price}</i>원</div></li>`;
const eCartHtml = (seller, rows, { lineless = false } = {}) => page(`<div class="seller_box"><ul>${rows.map((row, index) => eRowHtml({ seq: 9000 + index, seller, lineless, ...row })).join('')}</ul><div class="delivery"><span>배송비</span> <span id="delivery_fee_sum_${seller}">2,500원</span></div></div>`);
// G마켓 sellerCart 와 같은 상품 1개·가격·배송비 2,500원
const sellerCartE = (seller, price) => eCartHtml(seller, [{ product: 901, name: '[테스트] 볼펜', price: price.replace(/원$/, '') }]);
// ---- P2-2d3 d3-0 E4(사용자 승인 2026-11-20): 의도 밖 PASS 보강 — 두 번째 관측이 B③ apply 경로(관측 간격 ≥ 1.2초)를 실제로 타는지 확인 ----
//  관측 간격은 고정 대기가 아니라 저장된 첫 관측 시각(provenance.extractedAt)을 기준으로 조건 대기(최대 3초)한다.
//  apply 경로 = 그 가져오기의 결과가 applied 이고 unchanged·out-of-order(hold) 가 아님. 변경 없음·S1 보류로 통과하면 해결로 세지 않는다.
const E4_GAP_MS = 1200;
async function e4Gap(storage) {
  const times = (storage.data.draft?.items || []).map(item => Date.parse(item.provenance?.extractedAt)).filter(Number.isFinite);
  assert.ok(times.length, 'E4 전제: 첫 관측 시각(provenance.extractedAt)이 저장됨');
  const target = Math.max(...times) + E4_GAP_MS + 50;
  assert.ok(await waitFor(() => Date.now() >= target, 3000), 'E4: 관측 간격 대기 실패');
  return new Set(Object.keys(storage.data.draft?.done || {}));
}
function e4Applied(storage, doneBefore, label) {
  const added = Object.keys(storage.data.draft?.done || {}).filter(id => !doneBefore.has(id));
  const imports = added.filter(id => storage.writes.some(write => write && write['draftOp:' + id]?.type === 'import'));
  assert.equal(imports.length, 1, `${label}: 두 번째 가져오기 완료 기록 ${imports.length}건`);
  const result = storage.data.draft.opResults?.[imports[0]];
  assert.equal(result?.status, 'applied', `${label}: 두 번째 가져오기 결과 ${JSON.stringify(result)}`);
  assert.ok(!result.unchanged && result.observation === undefined, `${label}: B③ apply 경로가 아님(unchanged·out-of-order) — 대응(reconcile) 경로 미실행`);
  return result;
}
// 출시 차단 시험 전제 보정(사용자 승인 2026-12-04, 6단계 B — 관측 간격): 1초 동률 구간 안의 연속 가져오기는 제품이 올바르게 보류(관측 순서 S1)한다 —
//  기존 E4 방식(직전 관측 + 1.2초 뒤 가져오기 + apply 경로 단언)으로 대응 경로를 실제로 타게 한다(기존 단언 무변경).
async function gapImportHtmlPipeline(storage, html, label) {
  const doneBefore = await e4Gap(storage);
  await importHtmlPipeline(storage, html);
  e4Applied(storage, doneBefore, label);
}

test('P2DE-R2M1: 사용자가 무료배송을 확인한 배송비 행에 장바구니가 유료 3,000원을 확정 표시하면 S2 필드 충돌로 남고 사용자 확인을 덮어쓰지 않으며 Excel 을 막는다', async () => {
  const storage = createStorage();
  await importHtmlPipeline(storage, shipCart('조건부 무료배송 (5만원 이상)'));
  const ship = storage.data.draft.items.find(item => item.shipping);
  assert.equal(ship?.shipping.status, 'unknown', '전제: 미확인 배송비');
  const editor = await openEditor(storage);
  const index = editor.draft().items.findIndex(item => item.id === ship.id);
  editor.click(editor.row(index).querySelector('.free'));
  assert.ok(await waitFor(() => storage.data.draft.items.find(item => item.id === ship.id)?.shipping.confirmedByUser === true, 3000), '전제: 무료배송 확인 저장');
  editor.close();
  await gapImportHtmlPipeline(storage, shipCart('배송비 3,000원'), 'R2M1 무료 확인 vs 유료');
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
  await importHtmlPipeline(storage, shipCart('조건부 무료배송 (5만원 이상)'));
  const ship = storage.data.draft.items.find(item => item.shipping);
  const editor = await openEditor(storage);
  const index = editor.draft().items.findIndex(item => item.id === ship.id);
  const input = editor.row(index).querySelector('[data-field="totalPrice"]');
  editor.type(input, '3000');
  editor.commit(input);
  assert.ok(await waitFor(() => storage.data.draft.items.find(item => item.id === ship.id)?.totalPrice === 3000, 3000), '전제: 사용자 금액 저장');
  editor.close();
  await gapImportHtmlPipeline(storage, shipCart('배송비 2,500원'), 'R2M1 금액 X→Y');
  const s2 = storage.keys('draftConflict:').flatMap(key => storage.data[key].items || []).filter(entry => entry.kind === 'import-update' && entry.itemId === ship.id);
  assert.equal(s2.length, 1, '사용자 금액 vs 장바구니 확정 금액 차이가 S2 로 기록되지 않음');
  assert.equal(storage.data.draft.items.find(item => item.id === ship.id)?.totalPrice, 3000, '사용자 금액이 덮어써짐');
});

// ---- 14-3-12 Q3: S3 2단계 승인 -------------------------------------------------------------------------------------
// P2 안전 통합: 11번가 운반용 — B 의 가격을 읽지 못하면(빈 가격) 일부 판독 실패
const twoCardsE = unreadableB => eCartHtml('A', [{ product: 601, name: '[테스트] A', price: '3,000' }, { product: 602, name: '[테스트] B', price: unreadableB ? '' : '2,000' }]);
const twoCards = unreadableB => page(`<div class="box__cart"><div class="box__seller-group" data-seller="A"><div class="box__seller-info"><span class="text__delivery">배송비 2,500원</span></div><ul>
  <li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=601">[테스트] A</a><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">3,000원</span></div></li>
  <li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=602">[테스트] B</a><input class="text__count" value="1">${unreadableB ? '<div class="box__info">가격 정보를 불러오는 중</div>' : '<div class="box__price-seller"><span class="text__value">2,000원</span></div>'}</li>
</ul></div></div>`);
test('P2DE-Q3-EXCEL: 1차 승인(제한 적용) 뒤에도 Excel 생성 직전마다 일부 미확인을 다시 알리고 그 생성 1회 승인을 받는다', async () => {
  const storage = createStorage();
  await importHtml(storage, twoCardsE(false), ELEVENST);
  const popup = await openPopup(storage, { ok: true, ...extract(twoCardsE(true), ELEVENST) }, ELEVENST);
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
  await importHtmlPipeline(storage, twin(2));
  const doneBefore = await e4Gap(storage);
  await importHtmlPipeline(storage, twin(1));
  e4Applied(storage, doneBefore, 'R2H1');
  const [reviewId] = Object.keys(storage.data.draft.openIdentityReviews || {});
  assert.ok(reviewId, '전제: S1 생성');
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  assert.ok(gen !== undefined, '열린 표식에 generation 없음');
  assert.ok(storage.data[`draftIdentityReview:${reviewId}:${gen}`], 'generation 상세 키 없음');
  assert.equal(storage.data[`draftIdentityReview:${reviewId}:${gen}`]?.reason, 'count-mismatch', 'E4: S1 사유가 count-mismatch 가 아님(관측 순서 보류 등 다른 경로)');
});

test('P2DE-R2H1-FAILURE: S1 이 있는 묶음을 다시 가져오다 draft 쓰기가 실패해도 열린 표식은 이전 generation 을 가리키고(미커밋 비노출), 재시도 뒤 상세 키가 중복되지 않는다', async () => {
  const storage = createStorage();
  await importHtmlPipeline(storage, twin(2));
  const doneBefore = await e4Gap(storage);
  await importHtmlPipeline(storage, twin(1));
  e4Applied(storage, doneBefore, 'R2H1-FAILURE');
  const [reviewId] = Object.keys(storage.data.draft.openIdentityReviews || {});
  assert.ok(reviewId, '전제: S1 생성');
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  // 실패 주입 정정(사용자 승인 2026-12-04, SI2 선행): 일반 요청 경로는 저장소 오류를 같은 처리 안에서 재시도(applyWithRetry)하므로 1회 실패로는
  //  "쓰기 실패" 상태가 되지 않는다(재시도 성공 = 정상 커밋). S1-DISCARD 시험과 같이 자동 재시도가 모두 끝나 회차가 blocked 가 될 때까지
  //  draft 쓰기를 계속 실패시킨다 — 의도(쓰기 실패 시 열린 표식은 이전 generation·미커밋 상세 비노출, 나중 재시도에서 상세 키 중복 없음)·단언 불변.
  let failed = false;
  storage.failWhen = value => { if (value.draft) { failed = true; return true; } return false; };
  await e4Gap(storage);
  await importHtmlPipeline(storage, twin(3));
  await waitFor(() => failed && storage.data.draftQueueStatus?.state === 'blocked', 8000);
  assert.equal(storage.data.draft.openIdentityReviews[reviewId]?.gen, gen, 'draft 쓰기 실패 뒤 열린 표식이 미커밋 generation 으로 바뀜');
  storage.failWhen = null;
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  const keys = storage.keys(`draftIdentityReview:${reviewId}:`);
  const pointed = storage.data.draft.openIdentityReviews[reviewId]?.gen;
  assert.ok(keys.includes(`draftIdentityReview:${reviewId}:${pointed}`));
  assert.ok(keys.length <= 2, `generation 상세 키 중복: ${keys.join(', ')}`);
  assert.equal(storage.data[`draftIdentityReview:${reviewId}:${pointed}`]?.reason, 'count-mismatch', 'E4: S1 사유가 count-mismatch 가 아님');
});

// ---- 14-3-6 DE-H4: 관측 순서 vs 적용 순서 -----------------------------------------------------------------------------
const rid = (ms, tag) => `r1-${ms.toString(36)}-${tag}`;
const sellerCart = (seller, price) => page(`<div class="box__cart"><div class="box__seller-group" data-seller="${seller}"><div class="box__seller-info"><span class="text__delivery">배송비 2,500원</span></div><ul>
  <li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=901">[테스트] 볼펜</a><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">${price}</span></div></li>
</ul></div></div>`);
test('P2DE-H4-OBSERVATION-ORDER-POPUP: 실제 추출기로 먼저 읽은(오래된) 장바구니를 나중에 가져와도 더 최근 관측의 값·관측 메타데이터를 덮어쓰지 않고 S1(observation-out-of-order)·Excel 차단 (설계-R2 WEAK #18)', async () => {
  const older = extract(sellerCart('A', '3,000원'));
  await sleep(1200); // 동률 폭(1초)보다 큰 실제 시각 차이
  const newer = extract(sellerCart('A', '3,500원'));
  assert.ok(Date.parse(newer.extractedAt) - Date.parse(older.extractedAt) > 1000, '전제: 실측 추출 시각 차이');
  const storage = createStorage();
  // P2 안전 통합: 팝업 버튼 대신 파이프라인 드라이버(같은 buildImportOp·조정자 경로)로 두 관측을 보낸다
  await importViaPipeline(storage, { ok: true, ...newer });
  await settle(storage);
  await importViaPipeline(storage, { ok: true, ...older }); // 오래된 관측이 늦게 도착
  await settle(storage);
  const products = storage.data.draft.items.filter(item => !item.shipping);
  assert.equal(products.length, 1, '같은 상품이 두 행으로 남음(관측 순서 판정·갱신 경로 없음, P2-2d 구현 대상)');
  assert.equal(products[0].totalPrice, 3500, '오래된 관측(3,000원)이 최신 관측(3,500원)을 덮어씀');
  assert.equal(products[0].extracted?.totalPrice, 3500, '오래된 관측의 extracted 가 최신 관측을 덮어씀');
  assert.equal(products[0].provenance?.extractedAt, newer.extractedAt, '최신 관측 시각이 provenance 에 남지 않음');
  const reviews = storage.keys('draftIdentityReview:').map(key => storage.data[key]);
  assert.ok(reviews.some(record => record?.reason === 'observation-out-of-order'), 'S1(observation-out-of-order) 없음');
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, 'S1 이 있는데 Excel 생성(Q1)');
  editor.close();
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
  assert.deepEqual(storage.keys('draftBackup:'), [`draftBackup:${conflictId}:${requestId}`], `백업 키가 결정적 키(14-3-7) 하나가 아님: ${storage.keys('draftBackup:').join(', ')}`);
  assert.equal(storage.data.draft.done?.[requestId]?.s, 'applied', '해결 완료 기록이 applied 로 종결되지 않음(14-3-3)');
});

// ---- 14-3-3 조건 6: rejected 재전송은 재격리하지 않는다 ---------------------------------------------------------------
test('P2DE-REJECTED-NO-DUP-QUARANTINE: 같은 requestId 로 다른 내용을 두 번 보내도 보관(격리) 기록은 하나이고 두 번째는 저장된 rejected 결과', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const op = { type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, requestId: DS.newRequestId(), items: [plain({ id: 'x', source: '직접 추가' })] };
  assert.ok(['applied', 'duplicate'].includes((await DS.submit(op)).status));
  // P-8 조건 ② rejection writer(cond3:54 P2, 2026-12-03): 이전 기대 done.x 변형 증거로 두 번째도 저장된 rejected(격리 1건) → request-id-reused rejection.
  //  rejection 은 raw 원문 지문(createdAt 포함)에 결속되므로, "같은 원문 재전송"이 되도록 createdAt 을 고정한다(미지정이면 store 가 제출마다 새 시각을 넣어
  //  다른 원문 = 별도 rejection). 같은 원문 재전송은 같은 rejectionId·새 쓰기 없음, 원문 격리 1건, done[sourceRequestId]·품목 불변.
  const changed = { ...op, createdAt: '2026-11-28T00:00:00.000Z', items: [plain({ id: 'y', name: '다른 내용', source: '직접 추가' })] };
  const doneBefore = clone(storage.data.draft.done[op.requestId]);
  const itemsBefore = clone(storage.data.draft.items);
  const first = await DS.submit(changed);
  assert.equal(first.status, 'rejected');
  assert.equal(first.code, 'request-id-reused');
  const draftAfterFirst = clone(storage.data.draft);
  const second = await DS.submit(changed);
  assert.equal(second.status, 'rejected');
  assert.equal(second.rejectionId, first.rejectionId, '같은 원문 재전송이 새 rejection 을 만듦');
  assert.deepEqual(clone(storage.data.draft), draftAfterFirst, '같은 원문 재전송이 draft 를 다시 씀');
  assert.equal(storage.keys('draftOpRejected:').length, 1, `같은 거부 요청이 중복 격리됨: ${storage.keys('draftOpRejected:').join(', ')}`);
  assert.equal(storage.data[storage.keys('draftOpRejected:')[0]].kind, 'request-id-reused');
  assert.deepEqual(clone(storage.data.draft.done[op.requestId]), doneBefore, 'done[sourceRequestId] 변경');
  assert.deepEqual(clone(storage.data.draft.items), itemsBefore, '품목 변경');
  assert.deepEqual(storage.keys('draftOp:'), []);
});

// ---- 14-3-1 정책 ①: 신뢰 기록 없는 무메타 복원 거부, 세대 검증 ---------------------------------------------------------
test('P2DE-POLICY1-NO-PROOF: 기준·삭제 기록이 없는 v2 충돌의 무메타 incoming 은 단순 필드 부재만으로 복원하지 않는다(restore-base-missing)', async () => {
  const record = { v: 2, id: 'C9', createdAt: new Date().toISOString(), source: 'editor', requestId: 'C9', opType: 'patch', gen: 'g1', gen0: 'g1', items: [{ itemId: 'a', kind: 'deleted-elsewhere', incoming: plain({ option: 'SET' }), current: null, currentRev: null }] };
  const storage = createStorage({
    draft: { items: [], updatedAt: '2026-11-17T00:00:00.000Z', seq: 5, revs: {}, born: {}, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { C9: { t: Date.now() } }, schema: { metaSchema: 1, migratedSeq: 1 } },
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
  assert.equal(result.status, 'invalid', `세대 검증 없이 복원 처리됨: ${result.status}`);
  assert.equal(result.error, 'tombstone-generation-mismatch', `사유 코드: ${result.error}`);
  assert.equal(itemIn(storage), null, '세대가 다른 삭제 뒤의 낡은 수정이 자동 복원됨(정책 ①)');
  assert.ok(storage.data.draft.openConflicts?.[conflict.requestId], '충돌이 닫힘(사용자 결정 필요)');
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
  const record = { id: 'C1', createdAt: '2026-11-17T00:00:00.000Z', source: 'editor', requestId: 'C1', opType: 'patch', items: [{ itemId: 'off', kind: 'both-modified', incoming: plain({ id: 'off', option: 'SET' }), current: plain({ id: 'off', option: 'BOX' }), currentRev: 1 }] };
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

// ======================= 설계-R2 (Codex 설계-R 검증 DER-*, 결정 ①~④, 기술 조건 5·7) =======================
const opsWritten = storage => storage.writes.flatMap(value => Object.entries(value).filter(([key]) => key.startsWith('draftOp:')).map(([, op]) => op));
const clone = value => JSON.parse(JSON.stringify(value));

// ---- DER-H1 / 결정 ②: 무버전 기록은 무메타 증거가 아니다 ------------------------------------------------------------
test('P2DE-DER-H1-LEGACY-NOMETA-ISOLATE: 버전 표시 없는 P1 충돌 기록의 무메타 incoming 은 metaEpoch 같은 업그레이드 표지가 있어도 자동 복원되지 않는다(restore-base-missing)', async () => {
  const record = { id: 'P1', createdAt: '2026-11-01T00:00:00.000Z', source: 'editor', requestId: 'P1', opType: 'patch', items: [{ itemId: 'gone', kind: 'deleted-elsewhere', incoming: plain({ id: 'gone', option: 'SET' }), current: null, currentRev: null }] };
  const storage = createStorage({
    draft: { items: [withM({ id: 'keep' })], updatedAt: '2026-11-17T00:00:00.000Z', seq: 20, revs: { keep: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { P1: { t: 1 } }, metaEpoch: 15 },
    'draftConflict:P1': record
  });
  const DS = await storeClient(storage);
  const result = await resolve(DS, storage, 'P1', { gone: 'incoming' });
  assert.equal(result.status, 'invalid', `무버전 기록을 무메타 증거로 신뢰해 복원함: ${result.status}`);
  assert.equal(result.error, 'restore-base-missing');
  assert.equal(itemIn(storage, 'gone'), null);
  // 설계-R3(WEAK #28): 무버전 itemized 기록은 격리가 아니라 v:2 이관 대상(14-3-13) — 원문·열림·종결 기록·이관 표지를 모두 단언
  const kept = storage.data['draftConflict:P1'];
  assert.ok(kept, '기록이 보존되지 않음');
  assert.deepEqual(clone(kept.items), clone(record.items), '기록 항목 원문이 바뀜');
  assert.ok(storage.data.draft.openConflicts?.P1, '충돌이 닫힘(사용자 결정 필요)');
  assert.equal(kept.v, 2, 'v:2 이관 표지 없음');
  assert.ok(typeof kept.gen === 'string' && kept.gen0 === kept.gen, '갱신 이력 없는 기록의 gen0 = gen 아님');
  assert.deepEqual(clone(storage.data.draft.done?.[result.requestId] ? { s: storage.data.draft.done[result.requestId].s, e: storage.data.draft.done[result.requestId].e } : null), { s: 'invalid', e: 'restore-base-missing' }, '완료 기록에 invalid·사유 종결 없음');
});

// ---- DER-H2 / DER-M1: 관측 시각·요청 hash·popup 경로 ------------------------------------------------------------------
test('P2DE-H2-SAME-ID-NEW-EXTRACTEDAT: 같은 requestId 에 관측 시각만 다른 op 는 duplicate 가 아니라 rejected 이고 원본 applied 결과는 유지된다', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const ex = extract(sellerCart('A', '3,000원'));
  const op = { type: 'import', source: 'popup', mall: 'G마켓', baseSeq: 0, requestId: DS.newRequestId(), extractedAt: ex.extractedAt, items: ex.items.filter(item => item.selected), coverage: ex.coverage };
  assert.equal((await DS.submit(op)).status, 'applied');
  const again = await DS.submit({ ...op, extractedAt: new Date(Date.parse(ex.extractedAt) + 60000).toISOString() });
  assert.equal(again.status, 'rejected', `시각만 다른 같은 requestId 가 ${again.status}`);
  assert.equal(storage.data.draft.done[op.requestId].s, 'applied', '원본 결과가 바뀜');
});

test('P2DE-H2-RECLICK-SAME-STATE: 같은 장바구니를 다시 가져오면(직전 완료) 새 requestId 의 변화 없는 새 관측 — unchanged, provenance 최신 관측 시각, oh 동일, 값·S1·S2·격리 없음 (설계-R3 R2-N6·WEAK #30)', async () => {
  const ex1 = extract(sellerCartE('A', '3,000원'), ELEVENST);
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, ...ex1 }, ELEVENST);
  await popup.importCart();
  await settle(storage);
  const before = clone(storage.data.draft.items.map(item => [item.id, item.name, item.quantity, item.totalPrice]));
  const oh1 = storage.data.draft.items.find(item => !item.shipping)?.provenance?.oh;
  await sleep(10);
  const ex2 = extract(sellerCartE('A', '3,000원'), ELEVENST);
  assert.notEqual(ex2.extractedAt, ex1.extractedAt, '전제: 재추출 시각');
  popup.window.chrome.tabs.sendMessage = async () => clone({ ok: true, ...ex2 });
  await popup.importCart();
  popup.close();
  await settle(storage);
  const ops = opsWritten(storage);
  assert.equal(ops.length, 2);
  assert.notEqual(ops[0].requestId, ops[1].requestId, '완료 뒤 재클릭이 새 requestId 가 아님');
  assert.equal(storage.data.draft.opResults?.[ops[1].requestId]?.unchanged, true, '두 번째 요청이 unchanged 로 기록되지 않음');
  const product = storage.data.draft.items.find(item => !item.shipping);
  assert.equal(product?.provenance?.extractedAt, ex2.extractedAt, 'provenance 가 최신 관측 시각으로 갱신되지 않음');
  assert.ok(typeof oh1 === 'string' && product.provenance.oh === oh1, '같은 상태인데 oh 가 없거나 다름');
  assert.deepEqual(clone(storage.data.draft.items.map(item => [item.id, item.name, item.quantity, item.totalPrice])), before);
  assert.deepEqual(storage.keys('draftOpRejected:'), []);
  assert.deepEqual(storage.keys('draftIdentityReview:'), []);
  assert.deepEqual(storage.keys('draftConflict:'), []);
});

test('P2DE-H2-RECLICK-COVERAGE-CHANGED: 직전 저장이 실패한 뒤 판독 근거(coverage)만 바뀐 장바구니로 다시 누르면 이전 op 를 재사용하지 않는다(popup 재사용 판정 = 관측 요약 oh)', async () => {
  const ex = extract(sellerCartE('A', '3,000원'), ELEVENST);
  assert.equal(ex.coverage?.complete, true, '전제: 완전 판독');
  const incomplete = clone(ex);
  incomplete.coverage = { ...incomplete.coverage, complete: false, unread: [{ reason: '테스트: 일부 미판독' }] };
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, ...incomplete }, ELEVENST);
  storage.failures = 1; // 첫 요청 기록 실패 → 미완료
  await popup.importCart();
  assert.equal(opsWritten(storage).length, 0, '전제: 첫 요청이 기록되지 않음');
  popup.window.chrome.tabs.sendMessage = async () => clone({ ok: true, ...ex });
  await popup.importCart();
  popup.close();
  await settle(storage);
  const ops = opsWritten(storage);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].coverage?.complete, true, '판독 근거가 바뀌었는데 이전 op(불완전 coverage)를 재사용함');
});

test('P2DE-M1-POPUP-EXTRACTEDAT: 실제 popup 경로에서 추출기 extractedAt 이 요청(op)과 품목 provenance 에 그대로 전달된다', async () => {
  const ex = extract(sellerCartE('A', '3,000원'), ELEVENST);
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, ...ex }, ELEVENST);
  await popup.importCart();
  popup.close();
  await settle(storage);
  const ops = opsWritten(storage);
  assert.ok(ops.length >= 1, '전제: 요청 기록');
  assert.equal(ops[0].extractedAt, ex.extractedAt, 'popup op 에 extractedAt 없음(popup.js:74)');
  const product = storage.data.draft.items.find(item => !item.shipping);
  assert.equal(product?.provenance?.extractedAt, ex.extractedAt, '품목 provenance 에 관측 시각 없음');
});

test('P2DE-M1-RETRY-FROZEN-EXTRACTEDAT: 저장 실패 뒤 같은 장바구니로 다시 누르면 같은 op(첫 추출의 extractedAt)를 다시 보낸다 — 재추출 시각으로 바꾸지 않음', async () => {
  const ex1 = extract(sellerCartE('A', '3,000원'), ELEVENST);
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, ...ex1 }, ELEVENST);
  storage.failures = 1;
  await popup.importCart();
  assert.equal(opsWritten(storage).length, 0, '전제: 첫 요청 기록 실패');
  await sleep(10);
  const ex2 = extract(sellerCartE('A', '3,000원'), ELEVENST);
  assert.notEqual(ex2.extractedAt, ex1.extractedAt, '전제: 재추출 시각이 다름');
  popup.window.chrome.tabs.sendMessage = async () => clone({ ok: true, ...ex2 });
  await popup.importCart();
  popup.close();
  await settle(storage);
  const ops = opsWritten(storage);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].extractedAt, ex1.extractedAt, '재시도 op 의 extractedAt 이 첫 추출 시각이 아님');
});

// ---- DER-M2: 같은 requestId·복수 hash ---------------------------------------------------------------------------------
test('P2DE-M2-APPLIED-THEN-VARIANTS: applied 원본 뒤 같은 requestId 의 다른 내용 변형은 변형마다 한 번만 격리되고, 원본 재전송은 원본 결과(applied)를 돌려준다', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const op = { type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, requestId: DS.newRequestId(), items: [plain({ id: 'x', source: '직접 추가' })] };
  assert.equal((await DS.submit(op)).status, 'applied');
  // P-8 조건 ② rejection writer(cond3:54 P2, 2026-12-03): 이전 기대 변형별 격리 1회 + done.x 변형 증거 2건 → 변형마다 request-id-reused rejection
  //  (원문 격리 1건·rejectionId 1개), 같은 원문 재전송은 같은 rejectionId·무쓰기, done[sourceRequestId] 는 전체 불변(x 없음).
  //  rejection 은 raw 원문(createdAt 포함)에 결속되므로 변형 재전송이 "같은 원문"이 되도록 createdAt 을 고정한다.
  const doneBefore = clone(storage.data.draft.done[op.requestId]);
  const v1 = { ...op, createdAt: '2026-11-28T00:00:01.000Z', items: [plain({ id: 'y', name: '변형1', source: '직접 추가' })] };
  const v2 = { ...op, createdAt: '2026-11-28T00:00:02.000Z', items: [plain({ id: 'z', name: '변형2', source: '직접 추가' })] };
  const r1 = await DS.submit(v1);
  const r1again = await DS.submit(v1);
  const r2 = await DS.submit(v2);
  for (const r of [r1, r1again, r2]) { assert.equal(r.status, 'rejected'); assert.equal(r.code, 'request-id-reused'); }
  assert.equal(r1again.rejectionId, r1.rejectionId, '같은 변형 재전송이 새 rejection 을 만듦');
  assert.notEqual(r2.rejectionId, r1.rejectionId, '다른 변형이 같은 rejection 으로 기록됨');
  const original = await DS.submit(op);
  assert.equal(original.status, 'duplicate');
  assert.equal(original.original, 'applied');
  assert.equal(storage.keys('draftOpRejected:').length, 2, `변형별 1회 격리가 아님: ${storage.keys('draftOpRejected:').join(', ')}`);
  assert.ok(storage.keys('draftOpRejected:').every(key => storage.data[key].kind === 'request-id-reused'));
  const done = storage.data.draft.done[op.requestId];
  assert.equal(done.s, 'applied', '원본 결과가 바뀜');
  assert.deepEqual(clone(done), doneBefore, '원본 완료 기록이 바뀜(변형 증거 기록 포함)');
  for (const r of [r1, r2]) assert.equal(storage.data.draft.done[r.rejectionId]?.rv, 'import-reject:v1', 'rejection 완료 기록 없음');
  assert.ok(!storage.data.draft.items.some(item => item.name === '변형1' || item.name === '변형2'), '변형이 적용됨');
});

// ---- DER-M3: 업그레이드 fixture ---------------------------------------------------------------------------------------
const UPGRADE = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'p2-2de-upgrade-v1.json'), 'utf8'));
async function upgraded() {
  const fixture = UPGRADE();
  const storage = createStorage(fixture.storage);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await sleep(50);
  return { fixture, storage, DS: await storeClient(storage) };
}
test('P2DE-UPG-GEN-MIGRATION: 업그레이드 뒤 itemized 충돌 기록은 v:2·gen 을 갖고, 갱신 이력 없는 기록은 gen0 = gen, 갱신 이력(refreshedAt) 있는 기록은 gen0 = null', async () => {
  const { storage } = await upgraded();
  const c1 = storage.data['draftConflict:C1'];
  const c2 = storage.data['draftConflict:C2'];
  assert.equal(c1?.v, 2, 'C1 이관 안 됨');
  assert.ok(typeof c1.gen === 'string' && c1.gen0 === c1.gen, 'C1 gen/gen0');
  assert.equal(c2?.v, 2, 'C2 이관 안 됨');
  assert.ok(typeof c2.gen === 'string' && c2.gen0 === null, 'C2(갱신 이력) gen0 는 null 이어야 함');
});
test('P2DE-UPG-DONE-NO-HV 대조(P1): hv 없는 기존 완료 기록의 같은 요청 재전송은 duplicate(재적용·격리 없음)', async () => {
  const { fixture, storage, DS } = await upgraded();
  const result = await DS.submit(fixture.ops.dup);
  await settle(storage);
  // HEAD H-SP-1(2026-12-03, 사용자 확인 필요 — A7e(c) 승인은 HVLESS-LOST 한정): hv 없는 done 은 유효 완료 증거가 아니므로 duplicate 성공으로
  //  보지 않고(unverified) pending 원문을 보존한다. 이전 기대값 'duplicate'(P1 호환 대조). 재적용·격리 없음·done 불변 단언은 그대로 유지.
  assert.ok(!['applied', 'duplicate'].includes(result.status), result.status);
  // P-8 조건 ② rejection writer(cond3:48·54, 2026-12-03): 이전 기대 error·unverified·pending 보존·격리 없음 → hashless done 의 import 는
  //  request-replay-unverifiable rejection(원문 격리 kind = code 1건 선보존 뒤 pending 정리). 재적용 없음·done 불변 단언은 그대로.
  assert.equal(result.status, 'rejected');
  assert.equal(result.code, 'request-replay-unverifiable');
  const dupId = fixture.ops.dup.requestId;
  assert.equal(result.sourceRequestId, dupId);
  assert.equal(result.itemEffect, 0);
  assert.deepEqual(storage.keys('draftOp:'), [], 'rejection 확인 뒤 pending 정리 안 됨');
  assert.deepEqual(clone(storage.data.draft.done[dupId]), fixture.storage.draft.done[dupId], 'hv 없는 기존 완료 기록이 다시 쓰임(hv 추가·h 재계산)');
  const kept = storage.keys('draftOpRejected:').map(key => storage.data[key]);
  assert.equal(kept.length, 1, '원문 격리 보존 1건이 아님');
  assert.equal(kept[0].kind, 'request-replay-unverifiable');
  assert.deepEqual(clone(kept[0].op), clone(fixture.ops.dup), '격리 원문 불일치');
  assert.equal(storage.data.draft.items.filter(item => item.id === 'b').length, 1);
});
test('P2DE-UPG-QUEUED-RESOLVE-UNREFRESHED 대조(P1): 갱신 이력 없는 이관 기록은 세대 정보 없는 resolve 도 기존처럼 적용된다', async () => {
  const { storage, DS } = await upgraded();
  const migrated = storage.data['draftConflict:C1'];
  assert.ok(migrated?.v === 2 && typeof migrated.gen === 'string' && migrated.gen0 === migrated.gen, '전제: C1 이 v:2·gen0 = gen 으로 이관되지 않음(WEAK #37)');
  const result = await resolve(DS, storage, 'C1', { a: 'incoming' });
  assert.equal(result.status, 'applied');
  assert.equal(itemIn(storage, 'a').option, 'SET');
});
test('P2DE-UPG-QUEUED-RESOLVE-REFRESHED: 갱신 이력(refreshedAt) 있는 업그레이드 전 기록에 세대 정보 없는 resolve 는 stale(옛 선택 미적용)', async () => {
  const { storage, DS } = await upgraded();
  const result = await resolve(DS, storage, 'C2', { c: 'incoming' });
  assert.equal(result.status, 'stale', `갱신 이력 기록에 세대 없는 요청이 ${result.status}`);
  assert.equal(itemIn(storage, 'c').option, 'BOX');
});
test('P2DE-UPG-LEGACY-ISOLATE: 업그레이드 뒤 legacy(P1-R2) 기록은 검토 격리(draftConflictReview + openLegacyReviews)로 옮겨지고 내용이 보존된다', async () => {
  const { fixture, storage } = await upgraded();
  const isolated = storage.data['draftConflictReview:L1'];
  assert.ok(isolated, 'legacy 기록이 격리되지 않음');
  assert.ok(JSON.stringify(isolated).includes(JSON.stringify(fixture.storage['draftConflict:L1'].local)), '원본 legacy 내용 보존 안 됨');
  assert.ok(storage.data.draft.openLegacyReviews?.L1, '열린 legacy 검토 표식 없음');
  assert.ok(!storage.data.draft.openConflicts?.L1, '일반 충돌 표식이 남음');
});
test('P2DE-UPG-V1-NOMETA-REFUSED: 업그레이드 전 무버전 deleted-elsewhere 기록의 무메타 incoming 은 자동 복원되지 않는다(결정 ②)', async () => {
  const { storage, DS } = await upgraded();
  const result = await resolve(DS, storage, 'D1', { gone: 'incoming' });
  assert.equal(result.status, 'invalid', `무버전 기록으로 복원: ${result.status}`);
  assert.equal(result.error, 'restore-base-missing');
  assert.equal(itemIn(storage, 'gone'), null);
});

// ---- DER-M4: 시계 신뢰·동률·미래 시각 (시계 경계는 실측으로 만들 수 없어 extractedAt·requestId 를 직접 지정) ----------
async function clockCase(second) {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const t = Date.now();
  const opOf = (price, requestMs, extractedMs, tag) => {
    const ex = extract(sellerCart('A', price));
    return { type: 'import', source: 'popup', mall: 'G마켓', baseSeq: 0, requestId: rid(requestMs, tag), createdAt: new Date(requestMs).toISOString(), extractedAt: new Date(extractedMs).toISOString(), items: ex.items.filter(item => item.selected), coverage: ex.coverage };
  };
  await DS.submit(opOf('3,500원', t, t - 500, 'first'));
  await settle(storage);
  await DS.submit(second(opOf, t));
  await settle(storage);
  return storage;
}
const assertNotOverwrittenWithS1 = (storage, label) => {
  const products = storage.data.draft.items.filter(item => !item.shipping);
  assert.equal(products.length, 1, `${label}: 같은 상품이 두 행`);
  assert.equal(products[0].totalPrice, 3500, `${label}: 순서를 판정할 수 없는 관측이 값을 덮어씀`);
  const reviews = storage.keys('draftIdentityReview:').map(key => storage.data[key]);
  assert.ok(reviews.some(record => record?.reason === 'observation-out-of-order'), `${label}: S1(observation-out-of-order) 없음`);
};
test('P2DE-M4-TIE: 관측 시각이 같은(동률) 두 관측의 값이 다르면 임의로 고르지 않고 S1', async () => {
  const storage = await clockCase((opOf, t) => opOf('3,000원', t + 5, t - 500, 'tie'));
  assertNotOverwrittenWithS1(storage, '동률');
});
test('P2DE-M4-FUTURE: 미래 시각(요청 시각이 처리 시각보다 1시간 앞섬) 관측은 신뢰하지 않고, 신뢰 관측과 값이 다르면 S1', async () => {
  const storage = await clockCase((opOf, t) => opOf('3,000원', t + 3600000, t + 3600000 - 500, 'future'));
  assertNotOverwrittenWithS1(storage, '미래 시각');
});

// ---- DER-H3 / 결정 ③: 단순 부재는 삭제·제외가 아니다 ---------------------------------------------------------------
const twoProductsE = (codes, options) => eCartHtml('A', codes.map(code => ({ product: code, name: `[테스트] 상품${code}`, price: '3,000' })), options); // P2 안전 통합: 11번가 운반용
const twoProducts = codes => page(`<div class="box__cart"><div class="box__seller-group" data-seller="A"><div class="box__seller-info"><span class="text__delivery">배송비 2,500원</span></div><ul>
${codes.map(code => `  <li class="cart--basket_item"><input type="checkbox" checked><a class="link__item" href="https://item.gmarket.co.kr/Item?goodscode=${code}">[테스트] 상품${code}</a><input class="text__count" value="1"><div class="box__price-seller"><span class="text__value">3,000원</span></div></li>`).join('\n')}
</ul></div></div>`);
test('P2DE-DEC3-REMOVAL-UNCONFIRMED-EXCEL: 완전 판독에서 장바구니 결과에 없을 뿐인 상품은 삭제·Excel 제외 없이 S1(removal-unconfirmed)로 남고 정상 Excel 이 차단된다(결정 ③)', async () => {
  const storage = createStorage();
  await importHtmlPipeline(storage, twoProducts([951, 952]));
  await gapImportHtmlPipeline(storage, twoProducts([951]), 'DEC3 부재');
  const gone = storage.data.draft.items.find(item => item.name === '[테스트] 상품952');
  assert.ok(gone, '단순 부재로 삭제됨(Q4)');
  assert.equal(gone.excluded, undefined, '단순 부재로 Excel 제외됨(§13-20 (5) 정리 전 규칙)');
  const reviews = storage.keys('draftIdentityReview:').map(key => storage.data[key]);
  assert.ok(reviews.some(record => record?.reason === 'removal-unconfirmed'), 'S1(removal-unconfirmed) 없음');
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, 'removal-unconfirmed 가 남았는데 Excel 생성');
  editor.close();
});

// ---- 결정 ④: legacy 검토의 명시 적용은 사용자 필드만 → B①-R3(§14-7-7 R3-1, 사용자 승인 2026-11-18): 정책 ④ 폐기 ----------------
//  legacy-apply 는 사용자 필드도 적용하지 않는다(확정 거부 legacy-unsupported). 최신 식별 메타데이터·사용자 값·기록 보존 단언은 그대로.
test('P2DE-DEC4-LEGACY-USER-FIELDS-ONLY: legacy 검토 품목 적용(정책 ④ 폐기)은 사용자 편집 필드도 바꾸지 않고(legacy-unsupported) 최신 식별 메타데이터는 그대로, 메타데이터 필드 적용 요청도 거부', async () => {
  const legacy = { id: 'L1', createdAt: '2026-11-01T00:00:00.000Z', source: 'editor', base: { items: [plain()] }, local: { items: [plain({ option: 'SET' })] }, remote: { items: [plain()] } };
  const current = withM({ option: 'BOX', origin: meta('attr:data-seller=A') });
  const storage = createStorage({
    draft: { items: [current], updatedAt: '2026-11-14T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { L1: { t: 1 } } },
    'draftConflict:L1': legacy
  });
  const DS = await storeClient(storage);
  const applied = await DS.submit({ type: 'legacy-apply', source: 'editor', reviewId: 'L1', apply: { a: ['option'] } });
  await settle(storage);
  assert.equal(applied.status, 'invalid', `폐기된 legacy 명시 적용 요청이 ${applied.status}`);
  assert.equal(applied.code, 'legacy-unsupported');
  assert.equal(itemIn(storage).option, 'BOX', '폐기된 legacy 적용으로 사용자 값이 바뀜');
  assert.deepEqual(itemIn(storage).origin, current.origin, '최신 식별 메타데이터가 바뀜');
  assert.deepEqual(itemIn(storage).extracted, current.extracted);
  const metaApply = await DS.submit({ type: 'legacy-apply', source: 'editor', reviewId: 'L1', apply: { a: ['origin'] } });
  await settle(storage);
  assert.equal(metaApply.status, 'invalid');
  assert.deepEqual(itemIn(storage).origin, current.origin);
  assert.ok(storage.data['draftConflict:L1'] || storage.data['draftConflictReview:L1'], 'legacy 기록이 보존되지 않음');
});

// ---- 기술 조건 5: 원자 저장 실패 주입 ---------------------------------------------------------------------------------
const backupKeyOf = (conflictId, requestId) => `draftBackup:${conflictId}:${requestId}`;
async function finishResolve(storage, conflictId) {
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  return waitFor(() => storage.keys('draftOp:').length === 0 && !storage.data.draft.openConflicts?.[conflictId], 8000);
}
test('P2DE-FAIL-PHASE1-WRITE: 해결의 선기록(백업) 쓰기가 실패한 뒤 재처리되면 결정적 백업 키 하나·효과 1회', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET' }) });
  let failed = false;
  storage.failWhen = value => { if (!failed && Object.keys(value).some(key => key.startsWith('draftBackup:'))) { failed = true; return true; } return false; };
  const requestId = DS.newRequestId();
  await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, requestId }, { timeout: 500 });
  storage.failWhen = null;
  await finishResolve(storage, conflictId);
  assert.ok(failed, '전제: 선기록 실패 주입');
  assert.equal(itemIn(storage).option, 'SET');
  assert.deepEqual(storage.keys('draftBackup:'), [backupKeyOf(conflictId, requestId)]);
  assert.equal(storage.data.draft.done?.[requestId]?.s, 'applied');
});
test('P2DE-FAIL-PHASE1-QUOTA: 선기록이 저장 용량 부족(QUOTA)으로 실패해도 효과·포인터가 노출되지 않고, 재처리 뒤 결정적 백업 키 하나·효과 1회', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET' }) });
  // 선기록(백업 키) 쓰기 한 번을 QUOTA 오류로 실패시킨다. 실패 시점에 draft 효과가 없었는지 기록한다.
  const realSet = storage.set.bind(storage);
  let quotaHit = false, exposedAtFailure = null;
  storage.set = async value => {
    if (!quotaHit && Object.keys(value).some(key => key.startsWith('draftBackup:'))) {
      quotaHit = true;
      exposedAtFailure = itemIn(storage)?.option === 'SET';
      throw new Error('QUOTA_BYTES quota exceeded');
    }
    return realSet(value);
  };
  const requestId = DS.newRequestId();
  await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, requestId }, { timeout: 500 });
  storage.set = realSet;
  await finishResolve(storage, conflictId);
  assert.ok(quotaHit, '전제: 선기록 QUOTA 실패 주입');
  assert.equal(exposedAtFailure, false, '선기록 실패 시점에 효과가 이미 노출됨');
  assert.equal(itemIn(storage).option, 'SET');
  assert.deepEqual(storage.keys('draftBackup:'), [backupKeyOf(conflictId, requestId)]);
});
test('P2DE-FAIL-RESTART-BETWEEN: 선기록 직후 worker 가 중단돼도 재시작 뒤 효과 1회·결정적 백업 키 하나', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET' }) });
  let killed = false;
  storage.afterSet = value => { if (!killed && Object.keys(value).some(key => key.startsWith('draftBackup:'))) { killed = true; storage.worker.kill(); } };
  const requestId = DS.newRequestId();
  await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, requestId }, { timeout: 500 });
  storage.afterSet = null;
  assert.ok(killed, '전제: 선기록 뒤 중단');
  await finishResolve(storage, conflictId);
  assert.equal(itemIn(storage).option, 'SET');
  assert.deepEqual(storage.keys('draftBackup:'), [backupKeyOf(conflictId, requestId)]);
  assert.equal(storage.data.draft.done?.[requestId]?.s, 'applied');
});
test('P2DE-FAIL-STALE-REFRESH-CRASH: stale 갱신 기록을 쓴 뒤 draft 쓰기가 실패해도 재처리는 같은 gen 으로 다시 stale 종결(적용 없음)', async () => {
  const c = await conflictCase({ second: withM({ option: 'SET' }) });
  await patch(c.DS, c.storage, { id: 'a', item: withM({ option: 'BOX2' }), baseRev: c.storage.data.draft.revs.a });
  let failed = false;
  c.storage.failWhen = value => { if (!failed && value.draft) { failed = true; return true; } return false; };
  const requestId = c.DS.newRequestId();
  await c.DS.submit({ type: 'resolve', source: 'editor', conflictId: c.conflictId, choices: { a: 'incoming' }, requestId }, { timeout: 500 });
  c.storage.failWhen = null;
  await c.storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(c.storage);
  const gen1 = c.storage.data[`draftConflict:${c.conflictId}`]?.gen;
  assert.ok(typeof gen1 === 'string', '갱신 기록에 gen 없음');
  const again = await c.DS.submit({ type: 'resolve', source: 'editor', conflictId: c.conflictId, choices: { a: 'incoming' }, requestId });
  await settle(c.storage);
  assert.equal(again.status, 'stale');
  assert.equal(c.storage.data[`draftConflict:${c.conflictId}`]?.gen, gen1, '재처리에서 gen 이 달라짐(결정적 아님)');
  assert.equal(itemIn(c.storage).option, 'BOX2');
  assert.equal(c.storage.data.draft.done?.[requestId]?.s, 'stale', 'stale 종결 기록 없음');
});
test('P2DE-FAIL-CLEANUP 대조(P1 I2): 해결 뒤 충돌 키 정리가 실패해도 충돌은 닫히고, 다음 처리에서 남은 키가 정리된다', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET' }) });
  let failedOnce = false;
  storage.failRemove = key => { if (!failedOnce && key === `draftConflict:${conflictId}`) { failedOnce = true; return true; } return false; };
  const result = await resolve(DS, storage, conflictId, { a: 'incoming' });
  storage.failRemove = null;
  assert.equal(result.status, 'applied');
  assert.ok(!storage.data.draft.openConflicts?.[conflictId], '충돌 표식이 남음');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  assert.ok(await waitFor(() => !storage.data[`draftConflict:${conflictId}`], 4000), '남은 충돌 키가 정리되지 않음');
});

// ---- 기술 조건 7: Q3 검증 snapshot ------------------------------------------------------------------------------------
test('P2DE-Q3-SNAPSHOT-RACE: 2차 승인 직후 다른 창이 목록을 바꾸면 그 시도는 파일 없이 끝나고, 다음 시도에서 다시 묻고 최신 목록으로 생성한다', async () => {
  // 출시 차단 시험 전제 보정(사용자 승인 2026-12-04, 6단계 B): importStatus 원소를 D-1 형식({state, requestId, seq, itemEffect:0} — p8 원소 검사)으로 정정.
  //  옛 형식({state, gen, requestId})은 D-1 이전 형태라 손상 원소로 판정되어 Q3 재고지 분기 대신 차단으로 끝난다(시험이 보려는 경로 아님).
  const draft = { items: [plain({ id: 'a' }), plain({ id: 'b', name: '지우개' })], updatedAt: '2026-11-17T00:00:00.000Z', seq: 4, revs: {}, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, importStatus: { 'G마켓': { state: 'incomplete-confirmed', requestId: 'r', seq: 4, itemEffect: 0 } } };
  const storage = createStorage({ draft });
  let mutated = false;
  const editor = await openEditor(storage, { confirmAnswer: message => {
    if (/일부/.test(message) && !mutated) {
      mutated = true;
      const next = clone(storage.data.draft);
      next.items.push(plain({ id: 'c', name: '다른 창에서 추가' }));
      next.seq += 1;
      // 시험 전제 보정(6단계 B): 다른 창의 저장이 승인 응답 직후 이미 커밋된 상태 — storage.set 은 비동기(다음 틱 반영)라 편집기의 재판독보다 늦게 반영될 수 있다.
      //  commitOtherWindow 와 같이 커밋을 동기로 반영하고(알림은 기존대로 set 으로) 재판독이 바뀐 목록을 보게 한다.
      storage.data.draft = clone(next);
      storage.set({ draft: next });
    }
    return true;
  } });
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.ok(mutated, 'incomplete-confirmed 인데 Excel 직전 재고지(일부 미확인)가 없음');
  assert.equal(editor.calls.files.length, 0, '승인 직후 목록이 바뀌었는데 그 시도에서 파일 생성(검증 snapshot 불일치)');
  await sleep(1600);
  const asked = editor.calls.confirm.filter(message => /일부/.test(message)).length;
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.ok(editor.calls.confirm.filter(message => /일부/.test(message)).length > asked, '다음 시도에서 다시 묻지 않음');
  assert.equal(editor.calls.files.length, 1);
  assert.ok(JSON.stringify(editor.calls.files[0].rows).includes('다른 창에서 추가'), '최신 snapshot 으로 생성되지 않음');
  editor.close();
});

// ======================= 설계-R3 (Codex 설계-R2 검증 R2-N1~N6, 기술 조건 1~5, 정책 결정 ③) =======================
// ---- R2-N1: 요청 hash 충돌·정규형 ----------------------------------------------------------------------------------
// 현행 hashOp(32비트)에서 아래 두 op 의 hash 는 같은 'hu8xc4' 다(설계-R3 작성 시 탐색으로 찾은 합성 반례, 품명만 다름).
const collideOp = (requestId, name) => ({ type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, requestId, items: [{ id: 'x', name, option: 'EA', quantity: 1, totalPrice: 1000, source: '직접 추가', url: '' }] });
test('P2DE-N1-HASH-COLLISION: 같은 requestId 로 품명만 다른 두 op 는(옛 32비트 hash 가 같아도) duplicate 가 아니라 rejected·격리', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  assert.equal((await DS.submit(collideOp(requestId, 'collide-3v'))).status, 'applied');
  const second = await DS.submit(collideOp(requestId, 'collide-50'));
  assert.equal(second.status, 'rejected', `hash 충돌로 다른 내용이 ${second.status} 처리됨(R2-N1)`);
  assert.equal(storage.keys('draftOpRejected:').length, 1);
  assert.ok(String(storage.data.draft.done[requestId].h).startsWith('s256:'), '새 완료 기록이 SHA-256(hv:2) 형식이 아님');
  assert.equal(storage.data.draft.done[requestId].hv, 2);
});
test('P2DE-N1-CANON-KEY-ORDER: 객체 키 순서만 다른 같은 op 재전송은 같은 내용(duplicate) — canon:v1 정규형', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  const op = collideOp(requestId, '정규형 품목');
  assert.equal((await DS.submit(op)).status, 'applied');
  const [item] = op.items;
  const reordered = { requestId, items: [{ url: item.url, source: item.source, totalPrice: item.totalPrice, quantity: item.quantity, option: item.option, name: item.name, id: item.id }], baseSeq: 0, mall: '직접 추가', source: 'popup', type: 'import' };
  const again = await DS.submit(reordered);
  assert.equal(again.status, 'duplicate', `키 순서만 다른 같은 op 가 ${again.status}`);
  assert.deepEqual(storage.keys('draftOpRejected:'), []);
});

// ---- R2-N2: Excel snapshot isolation (조정자 export ticket) -------------------------------------------------------------
// 사용자 결정 ②(14-3-9): 승인 뒤 C1(생성 직전)·C2(제공 직전) 에 저장소를 직접 다시 읽어 변경을 확인한다.
// 하네스: 편집기 클릭 이후 draft 를 읽는 저장소 호출을 세고, 지정한 회차의 읽기가 끝난 직후 다른 창의 커밋을 흉내 낸다(직접 반영).
const exportDraft = extra => ({ items: [plain({ id: 'a' }), plain({ id: 'b', name: '지우개' })], updatedAt: '2026-11-17T00:00:00.000Z', seq: 4, revs: {}, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, ...extra });
const touchesDraft = key => key === null || key === undefined || key === 'draft' || (Array.isArray(key) && key.includes('draft'));
function commitOtherWindow(storage, name) {
  const next = clone(storage.data.draft);
  next.items.push(plain({ id: `late-${next.seq}`, name }));
  next.seq += 1;
  storage.data.draft = next; // 다른 창의 저장이 커밋된 상태(알림 없이 — onChanged 에 의존하지 않는 확인을 검증)
}
function armDraftReads(storage, onRead) {
  const realGet = storage.get.bind(storage);
  const state = { armed: false, reads: 0 };
  storage.get = key => {
    const value = realGet(key);
    if (state.armed && touchesDraft(key)) { state.reads++; onRead(state.reads); }
    return value;
  };
  return state;
}
const pageText = editor => editor.calls.alert.join('\n') + '\n' + editor.window.document.body.textContent;
test('P2DE-EXPORT-RECHECK-C2-DETECT: 승인 뒤 생성 직전 확인(C1)과 제공 직전 확인(C2) 사이에 다른 창 저장이 커밋되면 그 시도는 파일을 제공하지 않고 재확인, 확인 뒤 바뀐 내용으로 생성(사용자 결정 ②)', async () => {
  const storage = createStorage({ draft: exportDraft() });
  const state = armDraftReads(storage, n => { if (n === 1) commitOtherWindow(storage, 'C1 뒤 다른 창 추가'); });
  const editor = await openEditor(storage, { confirmAnswer: () => true });
  state.armed = true;
  editor.click(editor.$('exportBtn'));
  await sleep(600);
  assert.ok(state.reads >= 2, `승인 뒤 저장소 재확인이 ${state.reads}회 — 생성 직전·제공 직전 확인 없음`);
  assert.ok(editor.calls.confirm.some(message => /바뀌었/.test(message)), '변경 감지 후 재확인을 묻지 않음');
  assert.ok(editor.calls.files.length <= 1);
  const rows = JSON.stringify(editor.calls.files.map(file => file.rows));
  assert.ok(!editor.calls.files.length || rows.includes('C1 뒤 다른 창 추가'), '변경 전(승인 시점) 내용의 파일이 제공됨');
  assert.equal(editor.calls.files.length, 1, '재확인 뒤 바뀐 내용으로 생성되지 않음');
  assert.deepEqual(storage.keys('draftExport:'), [], 'export 임시 키가 저장소에 남음(R3-N4)');
  assert.equal(storage.data.draft.exportTickets, undefined);
  editor.close();
});
test('P2DE-EXPORT-RESIDUAL-AFTER-C2-WARN: 제공 직전 확인(C2) 읽기 직후 커밋된 변경은 막을 수 없어 파일은 제공되지만 사후 확인(C3)이 "변경 전 목록" 경고를 보이고, 다음 Excel 은 변경을 포함한다(W1 — 보장하지 않음을 고정)', async () => {
  const storage = createStorage({ draft: exportDraft() });
  let committedAt = 0;
  const state = armDraftReads(storage, n => { if (n === 2 && !committedAt) { committedAt = n; commitOtherWindow(storage, 'C2 직후 다른 창 추가'); } });
  const editor = await openEditor(storage, { confirmAnswer: () => true });
  state.armed = true;
  editor.click(editor.$('exportBtn'));
  await sleep(600);
  assert.ok(committedAt === 2, `전제: 승인 뒤 두 번째 저장소 확인(C2)이 없음(읽기 ${state.reads}회)`);
  assert.equal(editor.calls.files.length, 1, 'C2 이후 변경은 막을 수 없는데 파일이 제공되지 않음(설계는 W1 을 보장하지 않음)');
  assert.ok(!JSON.stringify(editor.calls.files[0].rows).includes('C2 직후 다른 창 추가'));
  assert.match(pageText(editor), /변경 전/, '제공 직후 변경 경고(C3) 없음');
  state.armed = false;
  await sleep(1600);
  editor.click(editor.$('exportBtn'));
  await sleep(600);
  assert.equal(editor.calls.files.length, 2);
  assert.ok(JSON.stringify(editor.calls.files[1].rows).includes('C2 직후 다른 창 추가'), '다음 Excel 이 변경을 포함하지 않음');
  editor.close();
});
test('P2DE-EXPORT-RECHECK-LIMIT: 확인할 때마다 목록이 바뀌면 재확인 상한(3회) 뒤 Excel 을 만들지 않고 중단 안내', async () => {
  const storage = createStorage({ draft: exportDraft() });
  const state = armDraftReads(storage, n => { if (n < 40) commitOtherWindow(storage, `계속 바뀌는 품목 ${n}`); });
  const editor = await openEditor(storage, { confirmAnswer: () => true });
  state.armed = true;
  editor.click(editor.$('exportBtn'));
  await sleep(1500);
  const rechecks = editor.calls.confirm.filter(message => /바뀌었/.test(message)).length;
  assert.equal(editor.calls.files.length, 0, '계속 바뀌는데 파일 제공');
  assert.ok(rechecks >= 1 && rechecks <= 3, `재확인 횟수 ${rechecks} — 상한(3) 밖`);
  assert.match(pageText(editor), /계속 바뀌/, '상한 초과 중단 안내 없음');
  editor.close();
});
test('P2DE-Q3-EXPORT-CHANGE-REAPPROVE: S3 2차 승인 뒤 변경이 감지되면 그 승인은 무효 — 파일 없이 2차 승인을 다시 묻고, 다시 승인하면 바뀐 내용으로 생성', async () => {
  // 출시 차단 시험 전제 보정(사용자 승인 2026-12-04, 6단계 B): importStatus 원소를 D-1 형식({state, requestId, seq, itemEffect:0})으로 정정(옛 {state, gen, requestId} 는 손상 원소로 차단됨)
  const storage = createStorage({ draft: exportDraft({ importStatus: { 'G마켓': { state: 'incomplete-confirmed', requestId: 'r', seq: 4, itemEffect: 0 } } }) });
  let approvals = 0, mutated = false;
  const state = armDraftReads(storage, () => { if (approvals === 1 && !mutated) { mutated = true; commitOtherWindow(storage, '2차 승인 뒤 추가'); } });
  const editor = await openEditor(storage, { confirmAnswer: message => { if (/일부/.test(message)) approvals++; return true; } });
  state.armed = true;
  editor.click(editor.$('exportBtn'));
  await sleep(800);
  assert.ok(approvals >= 1, 'incomplete-confirmed 인데 2차 승인(일부 미확인 재고지)을 묻지 않음');
  assert.ok(mutated, '전제: 2차 승인 뒤 변경');
  assert.ok(approvals >= 2, '변경 뒤 2차 승인을 다시 묻지 않음(승인 재사용)');
  assert.equal(editor.calls.files.length, 1);
  assert.ok(JSON.stringify(editor.calls.files[0].rows).includes('2차 승인 뒤 추가'), '바뀐 내용으로 생성되지 않음');
  editor.close();
});

// ---- R2-N3: oh:v1 명세 (popup 재사용 판정으로 관찰) ------------------------------------------------------------------
async function reuseCase(first, second, popupOptions) { // P2 안전 통합: popupOptions(ELEVENST)로 팝업 주소 지정, 기본값 그대로
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, ...first }, popupOptions);
  storage.failures = 1; // 첫 요청 기록 실패 → 미완료
  await popup.importCart();
  assert.equal(opsWritten(storage).length, 0, '전제: 첫 요청 미기록');
  popup.window.chrome.tabs.sendMessage = async () => clone({ ok: true, ...second });
  await popup.importCart();
  popup.close();
  await settle(storage);
  const ops = opsWritten(storage);
  assert.equal(ops.length, 1);
  return ops[0];
}
const withUnread = (ex, reasons) => { const out = clone(ex); out.coverage = { ...out.coverage, unread: reasons.map(reason => ({ reason })) }; return out; };
test('P2DE-N3-OH-ORDER-INSENSITIVE: 행 순서·unread 순서만 다른 같은 장바구니는 같은 oh — 미완료 재클릭은 이전 op(첫 순서)를 재사용', async () => {
  const base = extract(twoProductsE([961, 962]), ELEVENST);
  const first = withUnread(base, ['사유 가', '사유 나']);
  const second = withUnread(base, ['사유 나', '사유 가']);
  second.items = [...second.items].reverse();
  const op = await reuseCase(first, second, ELEVENST);
  assert.deepEqual(clone(op.items.map(item => item.name)), first.items.filter(item => item.selected).map(item => item.name), 'DOM 순서만 바뀐 같은 상태에서 이전 op 를 재사용하지 않음(oh 정렬)');
});
test('P2DE-N3-OH-MULTIPLICITY 대조: 같은 상품 행 수가 다르면(1 → 2) 다른 상태 — 새 op', async () => {
  const one = extract(twoProductsE([963]), ELEVENST);
  const two = extract(twoProductsE([963, 963]), ELEVENST);
  assert.equal(two.items.filter(item => !item.shipping).length, 2, '전제: 같은 상품 2행');
  const op = await reuseCase(one, two, ELEVENST);
  assert.equal(op.items.filter(item => !item.shipping).length, 2, '행 수가 바뀌었는데 이전 op 를 재사용함');
});
test('P2DE-N3-OH-COVERAGE-SENSITIVE: 품목은 같고 unread 사유가 하나 늘면 다른 oh — 새 op', async () => {
  const base = extract(twoProductsE([964]), ELEVENST);
  const op = await reuseCase(withUnread(base, ['사유 가']), withUnread(base, ['사유 가', '사유 나']), ELEVENST);
  assert.equal(op.coverage?.unread?.length, 2, '판독 근거가 바뀌었는데 이전 op 를 재사용함');
});

// ---- R2-N4: 같은 requestId 변형 stress ------------------------------------------------------------------------------
test('P2DE-N4-VARIANT-STRESS: 원문 상한(8) 뒤 A→B→A 재전송에서 A 는 같은 변형(서로 다른 변형 수 불변, 수신 횟수만 증가), 상한 안 변형 재전송도 재격리 없음 (R3-N2·WEAK #58)', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  const op = collideOp(requestId, '원본');
  assert.equal((await DS.submit(op)).status, 'applied');
  const doneBefore = clone(storage.data.draft.done[requestId]);
  const itemsBefore = clone(storage.data.draft.items);
  for (let n = 0; n < 8; n++) assert.equal((await DS.submit(collideOp(requestId, `변형-${n}`))).status, 'rejected');
  // A2 §7(사용자 승인 2026-12-03): import variant 는 원문 격리(<id>:<h>)가 확인된 경우에만 pending 을 정리하고, 원문 상한(8) 뒤 요약만 남는 변형(xs·capped)은
  //  원문이 어디에도 없으므로 pending 을 보존한다(Excel variant-pending 차단). 그 뒤 같은 requestId 의 다른 내용은 store 의 덮어쓰기 방지로 거절된다.
  //  이전 기대(요약 변형도 pending 정리 → 이후 변형의 xs·capped 계수 누적)는 조건 ② rejection writer(D) 전까지 도달하지 않는다.
  // P-8 조건 ② rejection writer(cond3:54 P2, 2026-12-03): 이전 기대 원문 상한(8) 뒤 초과-A 는 xs 요약·pending 보존, 초과-B 는 store 덮어쓰기 거절,
  //  done.x 8·xs 1, variant-pending 차단 → import 변형에는 x·xs·capped 계수가 없고 변형(raw 원문)마다 request-id-reused rejection(원문 격리 1건 선보존 뒤
  //  pending 정리). A→B→A 에서 A 재전송(같은 raw — createdAt 고정)은 같은 rejectionId·새 쓰기 없음. done[requestId]·품목 불변.
  assert.equal(storage.keys('draftOp:').length, 0, '원문 격리된 변형 8건은 pending 정리');
  const fixedA = { ...collideOp(requestId, '초과-A'), createdAt: '2026-11-28T00:00:01.000Z' };
  const fixedB = { ...collideOp(requestId, '초과-B'), createdAt: '2026-11-28T00:00:02.000Z' };
  const rA = await DS.submit(fixedA);
  const rB = await DS.submit(fixedB);
  const draftAfterB = clone(storage.data.draft);
  const rA2 = await DS.submit(fixedA);
  for (const r of [rA, rB, rA2]) { assert.equal(r.status, 'rejected'); assert.equal(r.code, 'request-id-reused'); }
  assert.notEqual(rA.rejectionId, rB.rejectionId, '서로 다른 변형이 같은 rejection');
  assert.equal(rA2.rejectionId, rA.rejectionId, 'A 재전송이 새 rejection 을 만듦');
  assert.deepEqual(clone(storage.data.draft), draftAfterB, 'A 재전송이 draft 를 다시 씀');
  assert.equal(storage.keys('draftOp:').length, 0);
  const done = storage.data.draft.done[requestId];
  assert.equal(done.s, 'applied', '원본 결과가 바뀜');
  assert.deepEqual(clone(done), doneBefore, '원본 완료 기록이 바뀜(x·xs·capped 계수 포함)');
  assert.equal(storage.keys('draftOpRejected:').length, 10, `변형 원문 격리 수가 10(서로 다른 raw 수)이 아님: ${storage.keys('draftOpRejected:').length}`);
  assert.ok(storage.keys('draftOpRejected:').every(key => storage.data[key].kind === 'request-id-reused'));
  assert.deepEqual(clone(storage.data.draft.items), itemsBefore, '변형이 품목을 바꿈');
});
test('P2DE-N4-VARIANT-CAPPED: 원문 8 + digest 64 가 모두 차면 requestId 를 변형 종결(capped)로 두고, 이후 새 변형은 variant-capped·수신 횟수만, 이미 본 digest 변형은 그대로 같은 변형', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  assert.equal((await DS.submit(collideOp(requestId, '원본'))).status, 'applied');
  // A2 §7(사용자 승인 2026-12-03): import variant 는 원문 격리(<id>:<h>)가 확인된 경우에만 pending 을 정리하고, 원문 상한(8) 뒤 요약만 남는 변형(xs·capped)은
  //  원문이 어디에도 없으므로 pending 을 보존한다(Excel variant-pending 차단). 그 뒤 같은 requestId 의 다른 내용은 store 의 덮어쓰기 방지로 거절된다.
  //  이전 기대(요약 변형도 pending 정리 → 이후 변형의 xs·capped 계수 누적)는 조건 ② rejection writer(D) 전까지 도달하지 않는다.
  //  capped 단계(원문 8 + digest 64)는 store 경로로 도달하지 않으므로, 이미 capped 인 기록에서 새 변형이 pending 보존·무쓰기인지 직접 고정한다.
  for (let n = 0; n < 8; n++) assert.equal((await DS.submit(collideOp(requestId, `v-${n}`))).status, 'rejected');
  const draftNow = clone(storage.data.draft);
  draftNow.done[requestId].capped = { at: 't', rn: 1 };
  draftNow.done[requestId].xs = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`s256:${String(i).padStart(43, 'A')}`, { at: 't', n: 1 }]));
  await storage.set({ draft: draftNow });
  const doneCapped = clone(storage.data.draft.done[requestId]);
  const fresh = await DS.submit(collideOp(requestId, 'v-new-1'));
  assert.equal(fresh.status, 'rejected');
  // P-8 조건 ② rejection writer(cond3:54 P2, 2026-12-03): 이전 기대 kind variant-capped·pending 보존(원문 없음) → capped·xs 와 무관하게
  //  request-id-reused rejection: 새 변형 원문을 격리(1건 추가)로 먼저 보존한 뒤 pending 정리, capped·xs 를 포함한 done[requestId] 는 불변, 재처리 무쓰기.
  assert.equal(fresh.code, 'request-id-reused', `종결 뒤 새 변형 code: ${fresh.code}`);
  assert.equal(fresh.kind, undefined);
  assert.equal(storage.keys('draftOp:').length, 0, 'rejection 확인 뒤 pending 정리 안 됨');
  const before = clone(storage.data.draft);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  assert.deepEqual(clone(storage.data.draft), before, '재처리가 draft 를 다시 씀');
  const done = storage.data.draft.done[requestId];
  assert.deepEqual(clone(done), doneCapped, 'capped 완료 기록이 바뀜');
  assert.equal(done.capped?.rn, 1, '재처리로 rn 증가');
  assert.equal(storage.keys('draftOpRejected:').length, 9, '새 변형 원문 격리 1건 추가가 아님');
  assert.ok(storage.keys('draftOpRejected:').some(key => storage.data[key].kind === 'request-id-reused' && storage.data[key].op.items[0].name === 'v-new-1'), '새 변형 원문 격리 없음');
  assert.equal(done.s, 'applied');
});

// ---- R2-N5: orphan·restore-backup·phase-2·혼합 done·clock 경계 -----------------------------------------------------
test('P2DE-N5-ORPHAN-S1-CLEANUP: 열린 표식이 가리키지 않고 생성 요청이 종결된 S1 generation 상세는 정리되고, 가리키는 상세는 남는다', async () => {
  const detail = (gen, creator) => ({ id: 'R1', mall: 'G마켓', reason: 'count-mismatch', gen, creator, createdSeq: 3, incoming: [], candidates: [] });
  const storage = createStorage({
    draft: { items: [plain()], updatedAt: '2026-11-17T00:00:00.000Z', seq: 6, revs: { a: 1 }, done: { 'r1-old-creator': { t: 1, h: null, s: 'applied' } }, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openIdentityReviews: { R1: { gen: 'g2', mall: 'G마켓', createdSeq: 5 } } },
    'draftIdentityReview:R1:g1': detail('g1', 'r1-old-creator'),
    'draftIdentityReview:R1:g2': detail('g2', 'r1-new-creator')
  });
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  assert.ok(await waitFor(() => !storage.data['draftIdentityReview:R1:g1'], 2000), 'orphan generation 상세가 정리되지 않음');
  assert.ok(storage.data['draftIdentityReview:R1:g2'], '권위 포인터가 가리키는 상세가 지워짐');
});
const backupSeed = (currentOrigin, backupOrigin) => {
  const backed = withM({ option: 'BOX', origin: backupOrigin });
  return createStorage({
    draft: { items: [withM({ option: 'SET', origin: currentOrigin })], updatedAt: '2026-11-17T00:00:00.000Z', seq: 6, revs: { a: 5 }, done: {}, resolved: { C1: { r: 'R1', at: '2026-11-17T00:00:00.000Z' } }, appliedOps: [], opResults: {}, openConflicts: {} },
    'draftBackup:C1:R1': { conflict: { id: 'C1', items: [{ itemId: 'a', kind: 'both-modified', current: backed, incoming: withM({ option: 'SET', origin: currentOrigin }), currentRev: 3 }] }, choices: { a: 'incoming' }, resolvedAt: '2026-11-17T00:00:00.000Z', requestId: 'R1' }
  });
};
test('P2DE-N5-RESTORE-BACKUP-META-CONFLICT: 백업 복구 때 현재 품목과 백업 품목의 식별 메타데이터가 다르면 자동 선택하지 않고 meta-conflict, 백업 보존', async () => {
  const storage = backupSeed(meta('attr:data-seller=B'), meta('attr:data-seller=A'));
  const DS = await storeClient(storage);
  // B②(사용자 승인 E2): restore-backup 요청은 보여 준 시점의 품목 rev 와 백업 digest 를 싣는다(단언·기대 무변경)
  const result = await DS.submit({ type: 'restore-backup', source: 'editor', backupKey: 'draftBackup:C1:R1', itemIds: ['a'], baseRevs: { a: 5 }, backupDigest: await backupDigestOf(storage, 'draftBackup:C1:R1') });
  await settle(storage);
  assert.equal(result.status, 'invalid', `restore-backup 이 ${result.status}`);
  assert.equal(result.error, 'meta-conflict');
  assert.equal(itemIn(storage).option, 'SET');
  assert.equal(itemIn(storage).origin.seller, 'attr:data-seller=B');
  assert.ok(storage.data['draftBackup:C1:R1'], '백업이 지워짐');
});
test('P2DE-N5-RESTORE-BACKUP-RETRY: 메타데이터가 같은 백업 복구의 draft 쓰기가 한 번 실패해도 재처리로 사용자 필드가 한 번 복구되고 백업은 남는다', async () => {
  const storage = backupSeed(meta('attr:data-seller=A'), meta('attr:data-seller=A'));
  const DS = await storeClient(storage);
  let failed = false;
  storage.failWhen = value => { if (!failed && value.draft) { failed = true; return true; } return false; };
  const requestId = DS.newRequestId();
  // B②(사용자 승인 E2): baseRevs·backupDigest 추가(단언·기대 무변경)
  await DS.submit({ type: 'restore-backup', source: 'editor', backupKey: 'draftBackup:C1:R1', itemIds: ['a'], baseRevs: { a: 5 }, backupDigest: await backupDigestOf(storage, 'draftBackup:C1:R1'), requestId }, { timeout: 500 });
  storage.failWhen = null;
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done?.[requestId]?.s, 'applied', `복구 요청이 applied 로 종결되지 않음: ${JSON.stringify(storage.data.draft.done?.[requestId])}`);
  assert.equal(itemIn(storage).option, 'BOX', '사용자 필드가 백업 값으로 복구되지 않음');
  assert.ok(storage.data['draftBackup:C1:R1'], '백업이 지워짐');
});
test('P2DE-N5-PHASE2-INTERRUPT 대조(P1 I1·I2): draft 쓰기 직후 worker 가 중단돼도 재시작 뒤 재적용 없이 정리만 한다', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET' }) });
  let killed = false;
  storage.afterSet = value => { if (!killed && value.draft && value.draft.resolved?.[conflictId]) { killed = true; storage.worker.kill(); } };
  const requestId = DS.newRequestId();
  await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, requestId }, { timeout: 500 });
  storage.afterSet = null;
  assert.ok(killed, '전제: draft 쓰기 직후 중단');
  const seqAfter = storage.data.draft.seq;
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await waitFor(() => storage.keys('draftOp:').length === 0, 4000);
  assert.equal(itemIn(storage).option, 'SET');
  assert.equal(storage.data.draft.seq, seqAfter, '재시작 뒤 재적용됨');
  assert.equal(storage.data.draft.done?.[requestId]?.s, 'applied');
  assert.ok(!storage.data.draft.openConflicts?.[conflictId]);
});
test('P2DE-N5-DONE-1001-MIXED 대조(P1 I2·I3): 상태가 섞인 완료 기록 1,001건은 원본 시각 순으로 1건 정리되고(변형 포함 항목도 함께), 정리된 요청 재전송은 expired', async () => {
  const base = Date.parse('2026-11-10T00:00:00.000Z');
  const states = ['applied', 'invalid', 'stale', 'rejected'];
  const done = {};
  const ids = [];
  for (let n = 0; n < 1000; n++) {
    const id = `r1-${(base + n * 1000).toString(36)}-mixed${n}`;
    ids.push(id);
    done[id] = { t: base + n * 1000, h: null, s: states[n % 4], ...(n === 0 ? { x: { h1: { s: 'rejected', kind: 'conflicting-duplicate', k: 'draftOpRejected:k1', hv: 2, at: 'x' } } } : {}) };
  }
  const storage = createStorage({ draft: { items: [], updatedAt: '2026-11-17T00:00:00.000Z', seq: 1000, revs: {}, done, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, doneWatermark: null } });
  const DS = await storeClient(storage);
  assert.equal((await DS.submit({ type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 1000, items: [plain({ id: 'new', source: '직접 추가' })] })).status, 'applied');
  assert.equal(Object.keys(storage.data.draft.done).length, 1000);
  assert.equal(storage.data.draft.done[ids[0]], undefined, '가장 오래된(변형 포함) 항목이 정리되지 않음');
  assert.ok(storage.data.draft.doneWatermark >= base);
  const expired = await DS.submit({ type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, requestId: ids[0], items: [plain({ id: 'old', source: '직접 추가' })] });
  assert.equal(expired.status, 'rejected');
  // P-8 조건 ② rejection writer(cond3:54 P3, 2026-12-03): 이전 기대 kind 'expired'(격리 후 삭제) → code 'request-expired' rejection(7필드 응답, 원문 격리 보존)
  assert.equal(expired.code, 'request-expired');
  assert.equal(expired.sourceRequestId, ids[0]);
  assert.ok(storage.keys('draftOpRejected:').some(key => storage.data[key].op?.requestId === ids[0]), '만료 요청 원문 격리 보존 없음');
});

// clock 경계: 실측으로 정확 경계를 만들 수 없어 requestId 시각·extractedAt 을 직접 지정한다(CLOCK_CONFIG 기본값 기준, 14-3-6).
async function clockPair(second) {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const t = Date.now() - 3 * 3600000;
  const mk = (price, requestMs, extracted, tag, baseSeq) => {
    const ex = extract(sellerCart('A', price));
    return { type: 'import', source: 'popup', mall: 'G마켓', baseSeq, requestId: rid(requestMs, tag), createdAt: new Date(requestMs).toISOString(), extractedAt: typeof extracted === 'number' ? new Date(extracted).toISOString() : extracted, items: ex.items.filter(item => item.selected), coverage: ex.coverage };
  };
  await DS.submit(mk('3,500원', t, t - 500, 'first', 0));
  await settle(storage);
  await DS.submit(second((requestMs, extracted, tag) => mk('3,000원', requestMs, extracted, tag, storage.data.draft.seq), t));
  await settle(storage);
  return storage;
}
const assertUpdatedNoS1 = (storage, label) => {
  const products = storage.data.draft.items.filter(item => !item.shipping);
  assert.equal(products.length, 1, `${label}: 같은 상품이 두 행`);
  assert.equal(products[0].totalPrice, 3000, `${label}: 신뢰할 수 있는 더 새 관측이 반영되지 않음(정상 갱신 차단)`);
  assert.ok(!storage.keys('draftIdentityReview:').some(key => storage.data[key]?.reason === 'observation-out-of-order'), `${label}: 판정 가능한데 S1`);
};
test('P2DE-N5-CLOCK-TIE-1000: 관측 시각 차이가 정확히 tieMs(1,000ms)면 동률 — 값이 다르면 S1·덮어쓰기 없음', async () => {
  assertNotOverwrittenWithS1(await clockPair((mk, t) => mk(t + 1000, t + 500, 'tie1000')), 'Δ=1000ms');
});
test('P2DE-N5-CLOCK-TIE-1001 대조: 관측 시각 차이 1,001ms 이고 더 새로우면 정상 갱신(S1 없음)', async () => {
  assertUpdatedNoS1(await clockPair((mk, t) => mk(t + 1001, t + 501, 'tie1001')), 'Δ=1001ms');
});
test('P2DE-N5-CLOCK-AFTER-2000 대조: extractedAt 이 요청 시각보다 정확히 2,000ms 뒤면 신뢰(정상 갱신)', async () => {
  assertUpdatedNoS1(await clockPair((mk, t) => mk(t + 5000, t + 7000, 'after2000')), 'extract−request=2000ms');
});
test('P2DE-N5-CLOCK-AFTER-2001: extractedAt 이 요청 시각보다 2,001ms 뒤면 불신 — S1·덮어쓰기 없음', async () => {
  assertNotOverwrittenWithS1(await clockPair((mk, t) => mk(t + 5000, t + 7001, 'after2001')), 'extract−request=2001ms');
});
test('P2DE-N5-CLOCK-BEFORE-600000 대조: extractedAt 이 요청 시각보다 정확히 10분 앞이면 신뢰(정상 갱신)', async () => {
  assertUpdatedNoS1(await clockPair((mk, t) => mk(t + 700000, t + 100000, 'before600000')), 'request−extract=600000ms');
});
test('P2DE-N5-CLOCK-BEFORE-600001: extractedAt 이 요청 시각보다 10분+1ms 앞이면 불신 — S1·덮어쓰기 없음', async () => {
  assertNotOverwrittenWithS1(await clockPair((mk, t) => mk(t + 700000, t + 99999, 'before600001')), 'request−extract=600001ms');
});
test('P2DE-N5-CLOCK-FUTURE-WITHIN 대조: 요청 시각이 처리 시각보다 5분−5초 앞이면 신뢰(처리 시각은 실측이라 ±5초 여유)', async () => {
  assertUpdatedNoS1(await clockPair(mk => { const r = Date.now() + 300000 - 5000; return mk(r, r - 500, 'futurewithin'); }), '미래 5분 이내');
});
test('P2DE-N5-CLOCK-FUTURE-BEYOND: 요청 시각이 처리 시각보다 5분+5초 앞이면 불신 — S1·덮어쓰기 없음', async () => {
  assertNotOverwrittenWithS1(await clockPair(mk => { const r = Date.now() + 300000 + 5000; return mk(r, r - 500, 'futurebeyond'); }), '미래 5분 초과');
});
test('P2DE-N5-CLOCK-INVALID-ISO: extractedAt 형식 오류는 unknown — 신뢰 관측과 값이 다르면 S1·덮어쓰기 없음', async () => {
  assertNotOverwrittenWithS1(await clockPair((mk, t) => mk(t + 5000, 'not-a-date', 'invalidiso')), 'invalid ISO');
});
test('P2DE-N5-CLOCK-SLEEP-RESUME: 절전·종료로 늦게 처리된 오래된 고정 op(1시간 전 추출)는 최신 관측을 덮지 않고 S1', async () => {
  assertNotOverwrittenWithS1(await clockPair((mk, t) => mk(t - 3600000, t - 3600500, 'sleepresume')), '오래된 고정 op');
});
const setWorkerClock = (storage, fixedMs) => vm.runInContext(`(() => { const Real = Date; class Fixed extends Real { constructor(...args) { super(...(args.length ? args : [${fixedMs}])); } static now() { return ${fixedMs}; } } globalThis.Date = Fixed; })()`, storage.ensureWorker().context);
test('P2DE-N5-CLOCK-ROLLBACK-RESTART: worker 재시작 뒤 조정자 시계가 60초 역행하면 그 뒤 관측은 역행 전 관측과 순서 판정 불가 — S1·덮어쓰기 없음, rollbackSeq 기록', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const t1 = Date.now();
  setWorkerClock(storage, t1);
  const mk = (price, requestMs, extractedMs, tag, baseSeq) => {
    const ex = extract(sellerCart('A', price));
    return { type: 'import', source: 'popup', mall: 'G마켓', baseSeq, requestId: rid(requestMs, tag), createdAt: new Date(requestMs).toISOString(), extractedAt: new Date(extractedMs).toISOString(), items: ex.items.filter(item => item.selected), coverage: ex.coverage };
  };
  await DS.submit(mk('3,500원', t1 - 1000, t1 - 1500, 'beforeRollback', 0));
  await settle(storage);
  storage.worker.kill();
  setWorkerClock(storage, t1 - 60000); // 새 worker(재시작) 의 시계가 60초 역행
  await DS.submit(mk('3,000원', t1 + 500, t1, 'afterRollback', storage.data.draft.seq));
  await settle(storage);
  assertNotOverwrittenWithS1(storage, '시계 역행');
  assert.ok(Number.isFinite(storage.data.draft.clockMark?.rollbackSeq), 'clockMark.rollbackSeq 미기록');
});

// ---- 정책 결정 ③: 직접 추가 품목의 증거 ---------------------------------------------------------------------------------
test('P2DE-POL3-MANUAL-CREATION-PROOF: 편집기 직접 추가 품목은 조정자 생성 기록(provenance.creation)·완료 기록을 갖고, 삭제 때 tombstone 에 생성 기록이 복사되며, 그 근거로 낡은 수정 복원이 허용된다 (R3-N6·WEAK #75)', async () => {
  const storage = createStorage(seedDraft([]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'm', item: plain({ id: 'm', name: '직접 입력 품목', source: '직접 추가' }), baseRev: null });
  const creation = itemIn(storage, 'm')?.provenance?.creation;
  assert.ok(creation, '직접 추가 품목에 조정자 생성 기록(provenance.creation) 없음');
  assert.equal(creation.channel, 'editor-add', '생성 채널이 요청 종류(editor-add)가 아님');
  assert.ok(Number.isFinite(creation.createdSeq) && creation.metaSchema >= 1, 'createdSeq·metaSchema 없음');
  assert.equal(storage.data.draft.done?.[creation.requestId]?.s, 'applied', '생성 요청의 완료 기록 없음');
  const rev = storage.data.draft.revs.m;
  await patch(DS, storage, { id: 'm', item: null, baseRev: rev });
  const tombstones = storage.data.draft.metaTombstone?.m || [];
  const last = tombstones[tombstones.length - 1];
  assert.ok(last, '삭제 기록(metaTombstone) 없음');
  assert.deepEqual(clone(last.creation), clone(creation), 'tombstone 에 생성 기록이 복사되지 않음');
  assert.equal(last.hadMeta, false);
  const conflict = await patch(DS, storage, { id: 'm', item: plain({ id: 'm', name: '직접 입력 품목', option: 'SET', source: '직접 추가' }), baseRev: rev });
  assert.equal(storage.keys('draftConflict:').length, 1, '전제: deleted-elsewhere 충돌');
  const result = await resolve(DS, storage, conflict.requestId, { m: 'incoming' });
  assert.equal(result.status, 'applied');
  assert.equal(itemIn(storage, 'm')?.option, 'SET');
});
test('P2DE-POL3-SOURCE-FIELD-NOT-PROOF: 생성 기록 없이 source "직접 추가" 표시만 있는 무버전 삭제 충돌은 자동 복원하지 않는다(restore-base-missing)', async () => {
  const record = { id: 'M1', createdAt: '2026-11-01T00:00:00.000Z', source: 'editor', requestId: 'M1', opType: 'patch', items: [{ itemId: 'm', kind: 'deleted-elsewhere', incoming: plain({ id: 'm', name: '직접 입력 품목', source: '직접 추가' }), current: null, currentRev: null }] };
  const storage = createStorage({ draft: { items: [], updatedAt: '2026-11-17T00:00:00.000Z', seq: 9, revs: {}, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { M1: { t: 1 } } }, 'draftConflict:M1': record });
  const DS = await storeClient(storage);
  const result = await resolve(DS, storage, 'M1', { m: 'incoming' });
  assert.equal(result.status, 'invalid', `source 표시만으로 복원: ${result.status}`);
  assert.equal(result.error, 'restore-base-missing');
  assert.equal(itemIn(storage, 'm'), null);
  assert.ok(storage.data.draft.openConflicts?.M1);
});

// ======================= 설계-R4 (R3-N3 canonical 입력 도메인, R3-N1 oh 행 근거) =======================
test('P2DE-N3-CANON-DOMAIN-REJECT: canonical 입력 도메인 밖 값(배열 빈 칸·NaN·Infinity·BigInt·Date·짝 없는 서로게이트·순환)은 요청을 기록하기 전에 invalid-payload:<code> 로 거부', async () => {
  const storage = createStorage(seedDraft([plain({ id: 'keep' })]));
  const DS = await storeClient(storage);
  const before = clone(storage.data.draft.items);
  const cases = [
    ['array-hole', op => { op.items.push(undefined); }],
    ['non-finite-number', op => { op.items[0].totalPrice = NaN; }],
    ['non-finite-number', op => { op.items[0].totalPrice = Infinity; }],
    ['bigint', op => { op.items[0].quantity = 1n; }],
    ['non-plain-object', op => { op.extractedAt = new Date(); }],
    ['lone-surrogate', op => { op.items[0].name = '\uD800품목'; }],
    ['cycle', op => { op.items[0].self = op.items[0]; }]
  ];
  for (const [code, mutate] of cases) {
    const requestId = DS.newRequestId();
    const op = collideOp(requestId, '도메인');
    mutate(op);
    const result = await DS.submit(op).catch(error => ({ status: 'thrown', error: String(error?.message || error) }));
    assert.equal(result.status, 'error', `${code}: ${JSON.stringify(result).slice(0, 120)}`);
    assert.equal(result.error, `invalid-payload:${code}`, `${code}: 오류 코드`);
    assert.equal(opsWritten(storage).filter(written => written.requestId === requestId).length, 0, `${code}: 요청이 기록됨`);
  }
  await settle(storage);
  assert.deepEqual(clone(storage.data.draft.items), before, '거부된 요청이 목록을 바꿈');
});
test('P2DE-N3-CANON-EQUIV 대조: undefined 속성 추가·-0 만 다른 같은 op 재전송은 같은 내용(duplicate)', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  assert.equal((await DS.submit(collideOp(requestId, '동치'))).status, 'applied');
  const same = collideOp(requestId, '동치');
  same.items[0].note = undefined;
  same.baseSeq = -0;
  assert.equal((await DS.submit(same)).status, 'duplicate');
  assert.deepEqual(storage.keys('draftOpRejected:'), []);
});
test('P2DE-N3-CANON-NFC-DISTINCT 대조: 유니코드 정규화는 하지 않는다 — NFC 와 NFD 품명은 다른 내용(rejected)', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  assert.equal((await DS.submit(collideOp(requestId, 'Caf\u00e9'))).status, 'applied');
  assert.equal((await DS.submit(collideOp(requestId, 'Cafe\u0301'))).status, 'rejected');
});
test('P2DE-N3-OH-EVIDENCE-SENSITIVE: 식별값은 같고 판독 근거 강도만 약해진(productEvidence goodscode→url, confidence high→low) 재판독은 다른 oh — 미완료 재클릭이 이전 op 를 재사용하지 않음 (R3-N1)', async () => {
  // P2 안전 통합(사용자 예외 승인 2026-11-22, 결정 ① 가안): 11번가 팝업 운반 — 전제 단언의 강한 근거 값만 11번가 어휘(products-path)로
  const strong = extract(twoProductsE([965]), ELEVENST);
  const product = strong.items.find(item => !item.shipping);
  assert.equal(product.origin.productEvidence, 'products-path', '전제: 강한 근거');
  const weak = clone(strong);
  for (const item of weak.items) if (!item.shipping && item.origin) { item.origin.productEvidence = 'url'; item.origin.confidence = 'low'; }
  const op = await reuseCase(strong, weak, ELEVENST);
  assert.equal(op.items.find(item => !item.shipping)?.origin?.confidence, 'low', '근거가 약해졌는데 이전 op(강한 근거)를 재사용함');
});

// ======================= B① 착수 전 R4-N3 (Codex 설계-R4 검증 §11): 진짜 희소 배열·추가 producer 거부 =======================
// 계약(§14-3-10-1 입력 도메인 표): 배열 원소 undefined·빈 칸(희소) → 거부 array-hole, 심볼 키 → symbol-key,
// 함수·심볼 값 → unsupported-type, 깊이 64 초과 → too-deep. 깊이는 요청 객체 자신을 1 로 센다.
async function expectProducerReject(storage, DS, op, code, label) {
  const result = await DS.submit(op).catch(error => ({ status: 'thrown', error: String(error?.message || error) }));
  assert.equal(result.status, 'error', `${label}: ${JSON.stringify(result).slice(0, 120)}`);
  assert.equal(result.error, `invalid-payload:${code}`, `${label}: 오류 코드`);
  assert.equal(opsWritten(storage).filter(written => written.requestId === op.requestId).length, 0, `${label}: 요청이 기록됨`);
}
test('P2DE-N3-CANON-SPARSE-HOLE: 진짜 희소 배열(new Array 빈 칸·delete 로 만든 빈 칸)과 명시적 undefined 원소를 구분해 만들어도 모두 기록 전 array-hole 로 거부', async () => {
  const storage = createStorage(seedDraft([plain({ id: 'keep' })]));
  const DS = await storeClient(storage);
  const before = clone(storage.data.draft.items);
  const item = name => ({ id: name, name, option: 'EA', quantity: 1, totalPrice: 1000, source: '직접 추가', url: '' });
  const holeByLength = new Array(2);
  holeByLength[0] = item('h1');
  assert.ok(!(1 in holeByLength) && holeByLength.length === 2, '전제: new Array 빈 칸');
  const holeByDelete = [item('d1'), item('d2')];
  delete holeByDelete[1];
  assert.ok(!(1 in holeByDelete) && holeByDelete.length === 2, '전제: delete 빈 칸');
  const explicitUndefined = [item('u1'), undefined];
  assert.ok(1 in explicitUndefined, '전제: 명시적 undefined 원소(빈 칸 아님)');
  for (const [label, items] of [['new Array 빈 칸', holeByLength], ['delete 빈 칸', holeByDelete], ['명시적 undefined', explicitUndefined]]) {
    const op = { type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, requestId: DS.newRequestId(), items };
    await expectProducerReject(storage, DS, op, 'array-hole', label);
  }
  await settle(storage);
  assert.deepEqual(clone(storage.data.draft.items), before, '거부된 요청이 목록을 바꿈');
});
const deepChain = levels => { let node = { v: 1 }; for (let n = 1; n < levels; n++) node = { n: node }; return node; };
test('P2DE-N3-CANON-PRODUCER-REJECT-MORE: 심볼 키·함수 값·심볼 값·깊이 65 요청은 기록 전 거부(symbol-key·unsupported-type·too-deep)', async () => {
  const storage = createStorage(seedDraft([plain({ id: 'keep' })]));
  const DS = await storeClient(storage);
  const base = () => collideOp(DS.newRequestId(), '거부 대상');
  const symbolKey = base(); symbolKey.items[0][Symbol('k')] = 1;
  await expectProducerReject(storage, DS, symbolKey, 'symbol-key', '심볼 키');
  const fnValue = base(); fnValue.items[0].fn = () => 1;
  await expectProducerReject(storage, DS, fnValue, 'unsupported-type', '함수 값');
  const symValue = base(); symValue.items[0].tag = Symbol('v');
  await expectProducerReject(storage, DS, symValue, 'unsupported-type', '심볼 값');
  const deep = base(); deep.items[0].deep = deepChain(62); // 요청(1)→items(2)→품목(3)→체인 62단 = 깊이 65
  await expectProducerReject(storage, DS, deep, 'too-deep', '깊이 65');
});
test('P2DE-N3-CANON-DEPTH-64 대조: 깊이가 정확히 64 인 요청은 거부되지 않는다', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const op = collideOp(DS.newRequestId(), '깊이 64');
  op.items[0].deep = deepChain(61); // 깊이 64
  const result = await DS.submit(op);
  assert.equal(result.status, 'applied', `깊이 64 가 거부됨: ${JSON.stringify(result).slice(0, 120)}`);
});

// ======================= B① 승인 변경 회귀·정책 테스트 (2026-11-17 사용자 승인: listConflicts·gen 전달) =======================
const legacyRecord = () => ({ id: 'L1', createdAt: '2026-11-01T00:00:00.000Z', source: 'editor', base: { items: [plain()] }, local: { items: [plain({ option: 'SET' })] }, remote: { items: [plain()] } });
async function legacyStorage() {
  const current = withM({ option: 'BOX', origin: meta('attr:data-seller=A') });
  const storage = createStorage({
    draft: { items: [current], updatedAt: '2026-11-14T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { L1: { t: 1 } } },
    'draftConflict:L1': legacyRecord()
  });
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' }); // 처리 시작 이관: 검토 격리
  await waitFor(() => storage.data.draft.openLegacyReviews?.L1, 2000);
  return { storage, current };
}
test('P2DE-B1-LEGACY-LIST-AND-BLOCK: 검토 격리된 구형 기록은 listConflicts 에 legacyReview 표식으로 일반 충돌과 구분되어 나오고, 미해결이면 Excel 이 차단된다(Q1)', async () => {
  const { storage } = await legacyStorage();
  assert.ok(storage.data['draftConflictReview:L1'], '전제: 검토 격리');
  const DS = await storeClient(storage);
  const list = await DS.listConflicts();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'L1');
  assert.equal(list[0].legacyReview, true, 'legacyReview 표식 없음');
  assert.ok(!Array.isArray(list[0].items) && list[0].local?.items?.[0]?.option === 'SET', '구형 기록 내용(local)이 그대로 나오지 않음');
  const editor = await openEditor(storage);
  if (editor.$('conflictDialog').open) editor.pressEsc(editor.$('conflictDialog'));
  await sleep(20);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, '격리된 미해결 구형 기록이 있는데 Excel 생성');
  editor.close();
});
test('P2DE-B1-LEGACY-INCOMING-REFUSED-EDITOR: 편집기에서 구형 기록의 "편집기 버전 적용"은 legacy-review-required 로 거부되고, 기존 고정 안내 문구를 그대로 보이며, 품목·식별 메타데이터·기록이 보존된다', async () => {
  const { storage, current } = await legacyStorage();
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictDialog').open, 2000);
  editor.click(editor.$('conflictUseIncoming'));
  await waitFor(() => Object.values(storage.data.draft.done || {}).some(entry => entry.s === 'invalid'), 3000);
  const done = Object.values(storage.data.draft.done).find(entry => entry.s === 'invalid');
  // B①-R3(§14-7-7 R3-1): 사유 코드 legacy-review-required → legacy-unsupported, 안내는 구형 기록 전용 문구(정리 절차 안내)
  assert.equal(done?.e, 'legacy-unsupported', '사유 코드');
  assert.match(editor.$('conflictSummary').textContent, /값은 적용하거나 자동으로 해결할 수 없습니다/, '구형 기록 거부 안내 없음');
  assert.deepEqual(clone(itemIn(storage)), clone(current), '현재 품목·식별 메타데이터가 바뀜');
  assert.ok(storage.data['draftConflictReview:L1'], '구형 기록이 보존되지 않음');
  assert.ok(storage.data.draft.openLegacyReviews?.L1, '검토가 자동으로 닫힘');
  editor.close();
});
// B①-R3(§14-7-7 R3-1): "현재 유지"(all:'current')로 구형 검토가 닫히던 동작 폐기 — 확정 거부(legacy-unsupported), 표식·Q1 차단 유지.
//  검토 종결은 정리 패널의 명시 확인(legacy-ack, P2DE-B1R3-ACK-*)으로만. 기록·품목 보존 단언은 그대로.
test('P2DE-B1-LEGACY-KEEP-CURRENT-CLOSES: 구형 기록의 "현재 유지"는 검토를 닫지 않는다(B①-R3 폐기) — 거부(legacy-unsupported), 기록·열린 표식·품목 그대로', async () => {
  const { storage, current } = await legacyStorage();
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictDialog').open, 2000);
  editor.click(editor.$('conflictKeepCurrent'));
  assert.ok(await waitFor(() => Object.values(storage.data.draft.done || {}).some(entry => entry.e === 'legacy-unsupported'), 3000), '현재 유지 요청이 확정 거부되지 않음');
  assert.ok(storage.data.draft.openLegacyReviews?.L1, '"현재 유지"로 검토가 닫힘(정책 폐기)');
  assert.deepEqual(clone(itemIn(storage)), clone(current));
  assert.ok(storage.data['draftConflictReview:L1'], '기록이 지워짐');
  editor.close();
});
test('P2DE-B1-GEN-MISMATCH-PRESERVES: 오래된 seenGen 의 해결은 보정 없이 거부(stale) — 충돌 기록·품목 무변경, 백업 없음, 충돌 열림', async () => {
  const { storage, DS, conflictId } = await staleCase();
  const recordBefore = clone(storage.data[`draftConflict:${conflictId}`]);
  const itemBefore = clone(itemIn(storage));
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, seenGen: recordBefore.gen0 });
  await settle(storage);
  assert.equal(result.status, 'stale');
  assert.deepEqual(clone(storage.data[`draftConflict:${conflictId}`]), recordBefore, '충돌 기록이 바뀜(세대 보정 금지)');
  assert.deepEqual(clone(itemIn(storage)), itemBefore);
  assert.deepEqual(storage.keys('draftBackup:'), []);
  assert.ok(storage.data.draft.openConflicts?.[conflictId]);
});
const p1Record = extra => ({ id: 'c1', createdAt: '2026-11-14T01:00:00.000Z', source: 'editor', requestId: 'c1', opType: 'patch', items: [{ itemId: 'x', kind: 'both-modified', incoming: plain({ id: 'x', name: '보존된 X' }), current: plain({ id: 'x', name: '현재 X' }), currentRev: 4 }], ...extra });
const p1Storage = extra => createStorage({
  draft: { items: [plain({ id: 'x', name: '현재 X' })], updatedAt: '2026-11-14T00:00:00.000Z', seq: 5, revs: { x: 4 }, appliedOps: [], opResults: {} },
  'draftConflict:c1': p1Record(extra)
});
test('P2DE-B1-P1-GENLESS-EDITOR-RESOLVE 대조(P1): 세대 없는 기존(P1) 충돌 기록도 편집기에서 정상 해결된다 — 갱신 이력 없는 기록은 내용에서 계산한 gen0 = gen 으로 이관', async () => {
  const storage = p1Storage();
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictDialog').open, 2000);
  editor.click(editor.$('conflictUseIncoming'));
  assert.ok(await waitFor(() => itemIn(storage, 'x')?.name === '보존된 X', 3000), 'P1 충돌을 편집기에서 해결하지 못함');
  assert.ok(!storage.data['draftConflict:c1'], '해결 뒤 충돌 기록이 남음');
  editor.close();
});
test('P2DE-B1-P1-REFRESHED-GENLESS: 갱신 이력(refreshedAt) 있는 세대 없는 기록 — 세대 정보 없는 요청은 보정 없이 stale, 편집기가 표시한(이관된) 기록의 gen 을 실은 해결은 적용', async () => {
  const storage = p1Storage({ refreshedAt: '2026-11-14T02:00:00.000Z' });
  const DS = await storeClient(storage);
  const noGen = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'c1', choices: { x: 'incoming' } });
  await settle(storage);
  assert.equal(noGen.status, 'stale', `세대 정보 없는 요청이 ${noGen.status}`);
  assert.equal(itemIn(storage, 'x').name, '현재 X');
  const migrated = storage.data['draftConflict:c1'];
  assert.ok(migrated?.v === 2 && typeof migrated.gen === 'string' && migrated.gen0 === null, '전제: 갱신 이력 기록 이관(gen0 = null)');
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictDialog').open, 2000);
  editor.click(editor.$('conflictUseIncoming'));
  assert.ok(await waitFor(() => itemIn(storage, 'x')?.name === '보존된 X', 3000), '편집기가 표시한 세대로 해결하지 못함');
  editor.close();
});


// ======================= B①-R (Codex B① 검증 B1-N1~N4·QUARANTINE_BUDGET, 2026-11-18 승인) =======================
// ---- B1-N1: 상세 기록이 없는 검토 격리 구형 충돌은 어떤 해결도 거부(R12 missing 과 일관), 표식·Q1 차단 유지 ----------
function missingLegacyStorage() {
  const current = withM({ option: 'BOX', origin: meta('attr:data-seller=A') });
  const storage = createStorage({
    draft: { items: [current], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openLegacyReviews: { L1: { t: 1, at: '2026-11-17T00:00:00.000Z' } } }
  });
  return { storage, current };
}
for (const choice of ['current', 'incoming']) {
  test(`P2DE-B1R-N1-MISSING-LEGACY-${choice.toUpperCase()}: 상세 기록(draftConflictReview) 없는 검토 격리 구형 충돌에 all:'${choice}' 해결은 missing-conflict(recoveryNeeded)로 거부 — 표식·Q1 차단·품목 유지`, async () => {
    const { storage, current } = missingLegacyStorage();
    const DS = await storeClient(storage);
    const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'L1', choices: { all: choice } });
    await settle(storage);
    assert.equal(result.status, 'missing-conflict', `상세 없는 구형 검토가 ${result.status} 처리됨`);
    assert.equal(result.recoveryNeeded, true);
    assert.ok(storage.data.draft.openLegacyReviews?.L1, '상세 없이 검토 표식이 닫힘');
    assert.equal(storage.data.draft.resolved?.L1, undefined, '상세 없이 해결 증거가 남음');
    assert.deepEqual(clone(itemIn(storage)), clone(current), '품목·식별 메타데이터가 바뀜');
    const list = await DS.listConflicts();
    assert.equal(list.length, 1);
    assert.ok(list[0].legacyReview && list[0].missing, '미해결(상세 누락) 목록에서 사라짐');
    const editor = await openEditor(storage);
    if (editor.$('conflictDialog').open) editor.pressEsc(editor.$('conflictDialog'));
    await sleep(20);
    editor.click(editor.$('exportBtn'));
    await sleep(300);
    assert.equal(editor.calls.files.length, 0, '상세 누락 구형 검토가 있는데 Excel 생성(Q1)');
    editor.close();
  });
}
test('P2DE-B1R-N1-MISSING-LEGACY-APPLY 대조: 상세 없는 검토의 legacy-apply 도 적용하지 않고 표식·품목 유지', async () => {
  const { storage, current } = missingLegacyStorage();
  const DS = await storeClient(storage);
  const result = await DS.submit({ type: 'legacy-apply', source: 'editor', reviewId: 'L1', apply: { a: ['option'] } });
  await settle(storage);
  assert.notEqual(result.status, 'applied');
  assert.ok(storage.data.draft.openLegacyReviews?.L1);
  assert.deepEqual(clone(itemIn(storage)), clone(current));
});

// ---- B1-N2: runtime 응답 유실 뒤에도 영속 종결 결과를 한 번만 회수 --------------------------------------------------
// 조정자는 정상 처리·영속하고, 요청자에게 가는 응답만 사라진 상황(port closed)을 만든다.
async function popupWithLostResponse(storage) {
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  const w = popup.window;
  const real = w.chrome.runtime.sendMessage;
  let lost = 0;
  w.chrome.runtime.sendMessage = async message => {
    await real(message);
    if (message?.type === 'DRAFT_APPLY') { lost++; throw new Error('The message port closed before a response was received.'); }
    return undefined;
  };
  return { DS: w.DraftStore, lost: () => lost };
}
test('P2DE-B1R-N2-SUBMIT-LOST-INVALID: 해결 거부(invalid) 응답이 유실돼도 submit 은 pending 이 아니라 저장된 invalid(meta-conflict)를 돌려주고, 같은 requestId 재전송은 같은 결과(완료 기록 불변)', async () => {
  const { storage, conflictId } = await conflictCase({ second: withM({ option: 'SET', origin: meta('attr:data-seller=B') }) });
  const { DS, lost } = await popupWithLostResponse(storage);
  const requestId = DS.newRequestId();
  const first = await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, requestId });
  assert.ok(lost() >= 1, '전제: 응답 유실');
  assert.equal(storage.data.draft.done?.[requestId]?.s, 'invalid', '전제: 조정자가 invalid 를 영속');
  assert.equal(first.status, 'invalid', `응답 유실 뒤 결과: ${first.status}`);
  assert.equal(first.code, 'meta-conflict');
  const doneBefore = clone(storage.data.draft.done);
  const again = await DS.submit({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, requestId });
  assert.equal(again.status, 'invalid');
  assert.deepEqual(clone(storage.data.draft.done), doneBefore, '같은 결과 재회수가 완료 기록을 바꿈');
  assert.ok(storage.data.draft.openConflicts?.[conflictId]);
});
test('P2DE-B1R-N2-SUBMIT-LOST-STALE: stale 응답이 유실돼도 submit 은 저장된 stale 을 돌려준다(옛 선택 미적용)', async () => {
  const c = await conflictCase({ second: withM({ option: 'SET' }) });
  await patch(c.DS, c.storage, { id: 'a', item: withM({ option: 'BOX2' }), baseRev: c.storage.data.draft.revs.a });
  const { DS } = await popupWithLostResponse(c.storage);
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: c.conflictId, choices: { a: 'incoming' } });
  assert.equal(result.status, 'stale', `응답 유실 뒤 결과: ${result.status}`);
  assert.equal(itemIn(c.storage).option, 'BOX2');
});
test('P2DE-B1R-N2-WATCH-TERMINAL-ONCE: watchApplied 는 저장소에만 남은 종결 결과(rejected·invalid-payload)를 한 번만 전달한다', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  const calls = [];
  DS.watchApplied(requestId, result => calls.push(result.status));
  // 요청자 검사를 거치지 않은(구버전·외부) 요청 기록 → 조정자가 invalid-payload 로 종결(객체 키 lone surrogate — B1-N3)
  // P-8 조건 ② rejection writer(cond3:54, 2026-12-03): 이전 기대 lone surrogate 원문(SRV1 부호화 가능) → §5 경로였으나 이제 request-unreadable rejection 으로
  //  종결된다. §5(done 없음·pending 보존·unverified 1회 통지) watcher 검증을 유지하려고 SRV1 부호화도 실패하는 원문(items 안 깊이 64 초과 중첩)으로 바꾼다.
  let tooDeep = 1;
  for (let i = 0; i < 70; i++) tooDeep = { d: tooDeep };
  await storage.set({ [`draftOp:${requestId}`]: { type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, requestId, items: [{ id: 'x', name: 'x', extra: tooDeep }] } });
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  await storage.set({ unrelated: 1 });
  await storage.set({ draft: { ...clone(storage.data.draft || {}), updatedAt: 'later' } });
  await sleep(50);
  // H-SP-1 잔여·사용자 §5(2026-12-03): 판독 불가 요청은 ID·done 을 만들지 않고 pending 원문 보존(status error 응답) — 저장소에 종결 결과가 없으므로
  //  A2 §4(2026-12-03): 대신 같은 requestId 의 판독 불가 격리 기록이 생기면 watchApplied 가 기존 unverified 형식(error)으로 1회 통지한다(성공 아님).
  assert.equal(storage.data.draft?.done?.[requestId], undefined, '판독 불가 요청에 done 을 만듦');
  assert.deepEqual(storage.keys('draftOp:'), [`draftOp:${requestId}`], 'pending 원문 삭제');
  assert.deepEqual(calls, ['error'], `watchApplied 전달: ${JSON.stringify(calls)}`);
});
test('P2DE-B1R-N2-EDITOR-INFLIGHT-TERMINAL: 편집기 저장 응답이 유실되고 나중에 종결(rejected) 결과만 저장되면 진행 중 상태가 정리되고(대기 표시 해제·오류 표시), 같은 편집을 새 요청으로 다시 보내지 않는다', async () => {
  const storage = createStorage(seedDraft([plain()]));
  const editor = await openEditor(storage);
  editor.window.chrome.runtime.sendMessage = async () => { throw new Error('The message port closed before a response was received.'); };
  const written = [];
  storage.afterSet = value => {
    for (const [key, op] of Object.entries(value)) {
      if (!key.startsWith('draftOp:') || written.includes(op.requestId)) continue;
      written.push(op.requestId);
      setTimeout(async () => { // 조정자가 종결(rejected)을 영속한 상황을 흉내 낸다(편집기로 가는 응답은 유실)
        const draft = clone(storage.data.draft);
        draft.done = { ...(draft.done || {}), [op.requestId]: { t: Date.now(), h: null, hv: 2, s: 'rejected', e: 'invalid-payload:test' } };
        draft.opResults = { ...(draft.opResults || {}), [op.requestId]: { status: 'rejected', kind: 'invalid-payload', reason: 'test-rejected', requestId: op.requestId } };
        await storage.remove(key);
        await storage.set({ draft });
      }, 700);
    }
  };
  const input = editor.row(0).querySelector('[data-field="option"]');
  editor.type(input, 'SET');
  editor.commit(input);
  assert.ok(await waitFor(() => /저장 확인 대기/.test(editor.$('saveState').textContent), 2000), `전제: 응답 유실로 대기 상태(${editor.$('saveState').textContent})`);
  assert.ok(await waitFor(() => !/저장 확인 대기|저장 중/.test(editor.$('saveState').textContent), 3000), `영속 종결 결과를 받은 뒤에도 진행 중: ${editor.$('saveState').textContent}`);
  assert.match(editor.$('saveState').textContent, /저장 실패/, '종결(rejected)이 오류로 표시되지 않음');
  await sleep(400);
  assert.equal(written.length, 1, `같은 편집이 새 요청으로 다시 전송됨: ${written.length}`);
  storage.afterSet = null;
  editor.close();
});
test('P2DE-B1R-N2-RESTART-STORED 대조: worker 재시작 뒤 같은 requestId 재전송은 저장된 종결 결과(invalid)를 그대로 돌려준다', async () => {
  const { storage, DS, conflictId } = await conflictCase({ second: withM({ option: 'SET', origin: meta('attr:data-seller=B') }) });
  const requestId = DS.newRequestId();
  assert.equal((await resolve(DS, storage, conflictId, { a: 'incoming' }, requestId)).status, 'invalid');
  storage.worker.kill();
  const again = await resolve(DS, storage, conflictId, { a: 'incoming' }, requestId);
  assert.equal(again.status, 'invalid');
  assert.equal(again.code, 'meta-conflict');
});

// ---- B1-N3: 객체 키의 짝 없는 서로게이트도 거부 ---------------------------------------------------------------------
test('P2DE-B1R-N3-KEY-LONE-SURROGATE: 객체 키의 짝 없는 서로게이트는 값과 같은 규칙으로 기록 전 invalid-payload:lone-surrogate', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const op = collideOp(DS.newRequestId(), '키 검사');
  op.items[0]['\uD800key'] = 1;
  const result = await DS.submit(op);
  assert.equal(result.status, 'error', `결과: ${result.status}`);
  assert.equal(result.error, 'invalid-payload:lone-surrogate');
  assert.equal(opsWritten(storage).filter(written => written.requestId === op.requestId).length, 0);
});
test('P2DE-B1R-N3-KEY-SURROGATE-PAIR 대조: 짝이 맞는 서로게이트 키는 허용', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const op = collideOp(DS.newRequestId(), '키 대조');
  op.items[0]['😀key'] = 1;
  assert.equal((await DS.submit(op)).status, 'applied');
});

// ---- B1-N4: 대기열 안내가 실제 Q1 차단과 일치 --------------------------------------------------------------------------
test('P2DE-B1R-N4-QUEUE-NOTICE-LEGACY: 열린 구형 검토가 있을 때 대기열 안내는 "Excel 은 막지 않음"이라고 하지 않고 Excel 차단을 알리며, 실제로 Excel 이 차단된다', async () => {
  const { storage } = await legacyStorage();
  const editor = await openEditor(storage);
  if (editor.$('conflictDialog').open) editor.pressEsc(editor.$('conflictDialog'));
  await sleep(500);
  const notice = editor.$('queueNotice').textContent;
  assert.ok(!/Excel 은 막지 않음/.test(notice), `안내가 차단 상태와 반대: ${notice}`);
  assert.match(notice, /Excel/, '열린 구형 검토의 Excel 차단 안내 없음');
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0);
  editor.close();
});

// ---- QUARANTINE_BUDGET: 격리 원문 보관 상한 도달 알림(무삭제) ---------------------------------------------------------
test('P2DE-B1R-QUARANTINE-BUDGET-NOTICE: 격리 원문 키가 상한(200)에 도달하면 새 변형은 요약만 남기고 대기열 상태·편집기 안내로 알리며, 기존 격리 기록은 하나도 지우지 않는다', async () => {
  const seeded = {};
  for (let n = 0; n < 200; n++) seeded[`draftOpRejected:seed-${n}`] = { op: { requestId: `seed-${n}` }, kind: 'conflicting-duplicate', reason: '기존 보관', at: '2026-11-17T00:00:00.000Z' };
  const storage = createStorage({ ...seedDraft([]), ...seeded });
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  assert.equal((await DS.submit(collideOp(requestId, '원본'))).status, 'applied');
  const variant = await DS.submit(collideOp(requestId, '변형'));
  // P-8 조건 ② rejection writer(cond3:54, 2026-12-03): 이전 기대 rejected·variant-limit(요약만 남기고 pending 삭제) → 원문을 격리할 예산이 없으면
  //  rejection 을 쓰지 않고 대기 요청 원문을 보존(status error, 성공 아님). 기존 격리 기록·상한 안내는 그대로.
  assert.notEqual(variant.status, 'applied');
  assert.equal(variant.status, 'error');
  assert.deepEqual(storage.keys('draftOp:'), [`draftOp:${requestId}`], '예산 초과인데 원문 pending 삭제');
  assert.equal(storage.keys('draftOpRejected:').length, 200, '기존 격리 기록 수가 바뀜(삭제·추가)');
  for (let n = 0; n < 200; n++) assert.equal(storage.data[`draftOpRejected:seed-${n}`]?.reason, '기존 보관');
  const status = await DS.queueStatus();
  assert.equal(status.quarantineLimited, true, '대기열 상태에 보관 상한 도달 표시 없음');
  const editor = await openEditor(storage);
  await sleep(500);
  assert.match(editor.$('queueNotice').textContent, /보관 한도/, '편집기 안내에 보관 상한 알림 없음');
  editor.close();
});

// ======================= B①-R2 (Codex B①-R 검증 §12·§13, 계약 §14-7-5) =======================
// ---- B1R-N1: 구형 검토 기록 유효성(C1) — 손상·부분 기록도 missing, 어떤 해결도 거부 ------------------------------
const damagedLegacy = {
  '봉투만(record 없음)': { conflictId: 'L1', kind: 'legacy-p1r2', reason: 'x', at: 't' },
  'record null': { conflictId: 'L1', kind: 'legacy-p1r2', record: null },
  'local.items 없음(일부 손상)': { conflictId: 'L1', kind: 'legacy-p1r2', record: { id: 'L1', base: { items: [] }, local: {}, remote: { items: [] } } },
  'local 품목에 id 없음': { conflictId: 'L1', kind: 'legacy-p1r2', record: { id: 'L1', local: { items: [{ name: '풀' }] } } },
  'base 손상': { conflictId: 'L1', kind: 'legacy-p1r2', record: { id: 'L1', base: 'broken', local: { items: [{ id: 'a', name: '풀' }] } } },
  '상세 키 누락(표식만)': null
};
function damagedLegacyStorage(entry) {
  const current = withM({ option: 'BOX', origin: meta('attr:data-seller=A') });
  const data = { draft: { items: [current], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openLegacyReviews: { L1: { t: 1, at: '2026-11-17T00:00:00.000Z' } } } };
  if (entry) data['draftConflictReview:L1'] = entry;
  return { storage: createStorage(data), current };
}
async function assertLegacyStillBlocked(storage, current, label) {
  assert.ok(storage.data.draft.openLegacyReviews?.L1, `${label}: 검토 표식이 닫힘`);
  assert.equal(storage.data.draft.resolved?.L1, undefined, `${label}: 해결 증거가 남음`);
  assert.deepEqual(clone(itemIn(storage)), clone(current), `${label}: 품목·식별 메타데이터가 바뀜`);
  const DS = await storeClient(storage);
  const list = await DS.listConflicts();
  assert.equal(list.length, 1, `${label}: 미해결 목록에서 사라짐`);
  assert.ok(list[0].legacyReview && list[0].missing, `${label}: 상세 누락(missing)으로 표시되지 않음`);
  const editor = await openEditor(storage);
  if (editor.$('conflictDialog').open) editor.pressEsc(editor.$('conflictDialog'));
  await sleep(20);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, `${label}: Excel 생성(Q1 우회)`);
  editor.close();
}
for (const [label, entry] of Object.entries(damagedLegacy)) {
  for (const choice of ['current', 'incoming']) {
    test(`P2DE-B1R2-N1-LEGACY-${choice.toUpperCase()} [${label}]: 유효하지 않은 구형 검토 기록에 all:'${choice}' 는 missing-conflict·recoveryNeeded, 표식·목록·Q1 차단·데이터 유지`, async () => {
      const { storage, current } = damagedLegacyStorage(entry);
      const DS = await storeClient(storage);
      const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'L1', choices: { all: choice } });
      await settle(storage);
      assert.equal(result.status, 'missing-conflict', `${label}: ${result.status}`);
      assert.equal(result.recoveryNeeded, true);
      await assertLegacyStillBlocked(storage, current, label);
    });
  }
}
test('P2DE-B1R2-N1-LEGACY-APPLY-DAMAGED: 봉투만 있는 손상 기록의 legacy-apply 도 적용 없음 — 표식·목록(missing)·Q1 차단·데이터 유지 (WEAK 보강)', async () => {
  const { storage, current } = damagedLegacyStorage(damagedLegacy['봉투만(record 없음)']);
  const DS = await storeClient(storage);
  const result = await DS.submit({ type: 'legacy-apply', source: 'editor', reviewId: 'L1', apply: { a: ['option'] } });
  await settle(storage);
  assert.notEqual(result.status, 'applied');
  await assertLegacyStillBlocked(storage, current, 'legacy-apply 손상 봉투');
});

// ---- B1R-N5: missing-conflict 도 종결 결과로 영속(C3) — 응답 유실·재시도 후 pending 고착 없음 ---------------------
test('P2DE-B1R2-N5-MISSING-LEGACY-LOST: 상세 없는 구형 검토 해결의 응답이 유실돼도 저장된 missing-conflict 를 회수하고, 같은 requestId 재전송도 같은 결과', async () => {
  const { storage } = damagedLegacyStorage(null);
  const { DS } = await popupWithLostResponse(storage);
  const requestId = DS.newRequestId();
  const first = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'L1', choices: { all: 'current' }, requestId });
  assert.equal(first.status, 'missing-conflict', `응답 유실 뒤: ${first.status}`);
  assert.equal(storage.data.draft.done?.[requestId]?.s, 'invalid', 'missing-conflict 종결 기록 없음');
  assert.equal(storage.data.draft.done?.[requestId]?.e, 'missing-conflict');
  const again = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'L1', choices: { all: 'current' }, requestId });
  assert.equal(again.status, 'missing-conflict');
  assert.ok(storage.data.draft.openLegacyReviews?.L1);
});
test('P2DE-B1R2-N5-MISSING-R12-LOST: 상세 기록 없는 일반 열린 충돌(R12) 해결의 응답이 유실돼도 missing-conflict 를 회수(pending 아님), 표식 유지', async () => {
  const storage = createStorage({ draft: { items: [plain()], updatedAt: '2026-11-18T00:00:00.000Z', seq: 2, revs: { a: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { C1: { t: 1 } } } });
  const { DS } = await popupWithLostResponse(storage);
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'C1', choices: { a: 'incoming' } });
  assert.equal(result.status, 'missing-conflict', `응답 유실 뒤: ${result.status}`);
  assert.ok(storage.data.draft.openConflicts?.C1, '열린 표식이 사라짐');
});

// ---- B1R-N3·N6: 응답 유실 회수의 내용 동일성(C2·C4) -----------------------------------------------------------
test('P2DE-B1R2-N3-VARIANT-LOST: 같은 requestId 로 다른 내용을 보냈는데 응답이 유실되면 원본 applied 가 아니라 rejected 로 회수(저장 성공 오인 금지)', async () => {
  const storage = createStorage();
  const DS0 = await storeClient(storage);
  const requestId = DS0.newRequestId();
  assert.equal((await DS0.submit(collideOp(requestId, 'A 내용'))).status, 'applied');
  const { DS } = await popupWithLostResponse(storage);
  const result = await DS.submit(collideOp(requestId, 'B 내용'));
  // HEAD N-2b RB-5(원자 설계 v3 §1, 사용자 결정): hashless·hv1·형식 손상·digest 불일치(variant 증거 포함)는 응답 유실 회수에서 귀속하지 않고 unverified — 이전 기대값 rejected(variant 증거 회수). 원본 applied 로 회수되지 않는다는 핵심 단언은 유지.
  assert.ok(!['applied', 'duplicate'].includes(result.status), `변형이 ${result.status} 로 회수됨`);
  assert.equal(result.status, 'error');
  assert.equal(result.unverified, true);
  assert.equal(storage.data.draft.items.find(item => item.id === 'x')?.name, 'A 내용');
});
test('P2DE-B1R2-N6-EXACT-DUPLICATE-LOST: 이미 적용된 요청을 같은 내용으로 다시 보냈는데 응답이 유실되면 직접 응답과 같게 duplicate(original applied)', async () => {
  const storage = createStorage();
  const DS0 = await storeClient(storage);
  const requestId = DS0.newRequestId();
  assert.equal((await DS0.submit(collideOp(requestId, '같은 내용'))).status, 'applied');
  const direct = await DS0.submit(collideOp(requestId, '같은 내용'));
  assert.equal(direct.status, 'duplicate', '전제: 직접 응답은 duplicate');
  const { DS } = await popupWithLostResponse(storage);
  const lost = await DS.submit(collideOp(requestId, '같은 내용'));
  assert.equal(lost.status, 'duplicate', `응답 유실 뒤: ${lost.status}`);
  assert.equal(lost.original, 'applied');
});
test('P2DE-B1R2-N3-UNVERIFIABLE-LOST: 완료 기록에 내용 hash 가 없어(이관 t=0) 동일성을 검증할 수 없으면 응답 유실 회수를 성공으로 보지 않는다', async () => {
  const requestId = `r1-${Date.now().toString(36)}-unverifiable`;
  const storage = createStorage({ draft: { items: [], updatedAt: '2026-11-18T00:00:00.000Z', seq: 1, revs: {}, done: { [requestId]: { t: 0, h: null, s: 'applied' } }, resolved: {}, appliedOps: [requestId], opResults: {}, openConflicts: {} } });
  const { DS } = await popupWithLostResponse(storage);
  const result = await DS.submit(collideOp(requestId, '검증 불가'));
  assert.ok(!['applied', 'duplicate'].includes(result.status), `검증 불가인데 ${result.status}`);
  assert.equal(result.unverified, true);
});
test('P2DE-B1R2-N3-HVLESS-LOST: hv 없는 기존 완료 기록 — 같은 내용 재전송은 duplicate, 다른 내용은 rejected 로 응답 유실 회수(옛 hash 비교)', async () => {
  const fixture = UPGRADE();
  const storage = createStorage(fixture.storage);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  const { DS } = await popupWithLostResponse(storage);
  // HEAD N-2b RB-5(원자 설계 v3 §1, 사용자 결정): hashless·hv1·형식 손상·digest 불일치(variant 증거 포함)는 응답 유실 회수에서 귀속하지 않고 unverified — 이전 기대값 duplicate·rejected(옛 hash 비교 회수)
  const same = await DS.submit(fixture.ops.dup);
  assert.equal(same.status, 'error', `같은 내용: ${same.status}`);
  assert.equal(same.unverified, true);
  // HEAD H-SP-1(2026-12-03): 무효 done 이면 SAME 의 pending 원문이 보존된다 — 같은 requestId·다른 내용 제출은 store 의 기존
  //  덮어쓰기 방지로 거절되고(성공·데이터 변경 없음) pending 은 SAME 원문 그대로. 이전 기대값(N-2b): CHANGED 도 error·unverified 응답.
  // P-8 조건 ② rejection writer(cond3:48·54, 2026-12-03): 이전 기대 SAME pending 보존·CHANGED 는 store 덮어쓰기 방지로 거절
  //  → hashless done 의 import 는 request-replay-unverifiable rejection(원문 격리 선보존 뒤 pending 정리). 그래서 CHANGED 도 제출되어
  //  내용별로 다른 rejectionId 의 rejection 이 되고(응답 유실 → unverified, 거짓 성공 없음), done[dupId]·품목은 불변.
  const dupId = fixture.ops.dup.requestId;
  const doneBefore = clone(storage.data.draft.done[dupId]);
  const itemsBefore = clone(storage.data.draft.items);
  const changedOp = { ...fixture.ops.dup, items: [{ ...fixture.ops.dup.items[0], name: '다른 내용' }] };
  const changed = await DS.submit(changedOp);
  assert.equal(changed.status, 'error', `다른 내용: ${changed.status}`);
  assert.equal(changed.unverified, true);
  assert.deepEqual(storage.keys('draftOp:'), [], 'rejection 확인 뒤 pending 정리 안 됨');
  const kept = storage.keys('draftOpRejected:').map(key => storage.data[key]).filter(record => record.op?.requestId === dupId);
  assert.deepEqual(kept.map(record => record.kind), ['request-replay-unverifiable', 'request-replay-unverifiable'], 'SAME·CHANGED 원문 격리 보존');
  assert.deepEqual(kept.map(record => record.op.items[0].name).sort(), [fixture.ops.dup.items[0].name, '다른 내용'].sort());
  const rejections = Object.values(storage.data.draft.done).filter(entry => entry?.rv === 'import-reject:v1');
  assert.equal(new Set(rejections.map(entry => entry.rd)).size, 2, '내용별 rejection 이 각각 기록되지 않음');
  assert.deepEqual(clone(storage.data.draft.done[dupId]), doneBefore, 'done[sourceRequestId] 변경');
  assert.deepEqual(clone(storage.data.draft.items), itemsBefore, '품목 변경');
});

// ---- B1R-N2: watchApplied 감시 등록 전·중·후(C5) — 정확히 1회 ------------------------------------------------------
async function popupDropResponse(storage) {
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  const w = popup.window;
  w.chrome.runtime.sendMessage = async () => { throw new Error('Could not establish connection.'); }; // 조정자에 전달조차 안 됨
  return { DS: w.DraftStore, w };
}
async function pendingInvalidResolve() {
  const c = await conflictCase({ second: withM({ option: 'SET', origin: meta('attr:data-seller=B') }) });
  const { DS, w } = await popupDropResponse(c.storage);
  c.storage.worker?.kill(); // 저장소 변경 통지로 곧바로 처리되지 않게(나중에 원하는 시점에 처리)
  const pending = await DS.submit({ type: 'resolve', source: 'editor', conflictId: c.conflictId, choices: { a: 'incoming' } });
  assert.equal(pending.status, 'pending', '전제: 처리 전 pending');
  const process = async () => { await c.storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' }); await settle(c.storage); };
  return { ...c, DS, w, requestId: pending.requestId, process };
}
test('P2DE-B1R2-N2-WATCH-BEFORE: 종결 결과가 감시 등록 전에 저장돼 있어도 watchApplied 가 1회 통지(lost wakeup 없음, WEAK 보강)', async () => {
  const { DS, requestId, process } = await pendingInvalidResolve();
  await process();
  const calls = [];
  DS.watchApplied(requestId, result => calls.push(result.status));
  await sleep(150);
  assert.deepEqual(calls, ['invalid'], `통지: ${JSON.stringify(calls)}`);
});
test('P2DE-B1R2-N2-WATCH-AFTER: 감시 등록 뒤 저장되면 1회 통지, 이후 저장소 변경에도 추가 통지 없음', async () => {
  const { DS, storage, requestId, process } = await pendingInvalidResolve();
  const calls = [];
  DS.watchApplied(requestId, result => calls.push(result.status));
  await process();
  await storage.set({ draft: { ...clone(storage.data.draft), updatedAt: 'later' } });
  await sleep(150);
  assert.deepEqual(calls, ['invalid'], `통지: ${JSON.stringify(calls)}`);
});
for (const mode of ['초기 조회는 저장 전 값', '초기 조회도 저장 후 값']) {
  test(`P2DE-B1R2-N2-WATCH-DURING [${mode}]: 감시 등록 중(초기 조회와 겹쳐) 저장돼도 정확히 1회 통지`, async () => {
    const { DS, w, requestId, process } = await pendingInvalidResolve();
    const realGet = w.chrome.storage.local.get;
    let armed = true;
    w.chrome.storage.local.get = async key => {
      if (!armed) return realGet(key);
      armed = false;
      if (mode === '초기 조회는 저장 전 값') { const before = await realGet(key); await process(); return before; }
      await process();
      return realGet(key);
    };
    const calls = [];
    DS.watchApplied(requestId, result => calls.push(result.status));
    await sleep(300);
    w.chrome.storage.local.get = realGet;
    assert.deepEqual(calls, ['invalid'], `통지: ${JSON.stringify(calls)}`);
  });
}

// ---- B1R-N4: popup 지연 수신이 직접 응답과 같은 분기(C6) ---------------------------------------------------------
test('P2DE-B1R2-N4-POPUP-DELAYED-REJECTED: popup 가져오기가 대기 중일 때 나중에 저장된 거부(같은 requestId 변형)는 "저장했습니다"가 아니라 저장되지 않음으로 표시', async () => {
  const storage = createStorage();
  const ex = extract(sellerCartE('A', '3,000원'), ELEVENST);
  const popup = await openPopup(storage, { ok: true, ...ex }, ELEVENST);
  popup.window.chrome.runtime.sendMessage = async () => null; // 응답 없음 → pending, 지연 감시
  storage.afterSet = value => {
    for (const [key, op] of Object.entries(value)) {
      if (!key.startsWith('draftOp:')) continue;
      storage.afterSet = null;
      // 같은 requestId 의 다른 원본이 이미 적용된 상태를 만든 뒤(지연 처리) 조정자가 이 요청을 변형으로 거부하게 한다
      setTimeout(async () => {
        const draft = clone(storage.data.draft || { items: [] });
        draft.done = { ...(draft.done || {}), [op.requestId]: { t: Date.now(), h: 's256:other-original-content-digest-placeholder00', hv: 2, s: 'applied' } };
        draft.opResults = { ...(draft.opResults || {}), [op.requestId]: { status: 'applied', requestId: op.requestId, added: 0, skipped: 0 } };
        await storage.set({ draft });
        await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
      }, 400);
    }
  };
  await popup.importCart();
  assert.match(popup.message(), /아직 처리되지 않았습니다/, '전제: 대기');
  assert.ok(await waitFor(() => !/아직 처리되지 않았습니다/.test(popup.message()), 3000), '지연 결과를 받지 못함');
  assert.ok(!/저장했습니다/.test(popup.message()), `거부를 저장 성공으로 표시: ${popup.message()}`);
  // HEAD N-2b RB-5(원자 설계 v3 §1, 사용자 결정): hashless·hv1·형식 손상·digest 불일치(variant 증거 포함)는 응답 유실 회수에서 귀속하지 않고 unverified — 이전 기대값 "저장되지 않음"(variant rejected 회수). 저장 성공으로 표시하지 않는다는 핵심 단언(위)은 유지.
  assert.match(popup.message(), /저장 결과를 확인하지 못했습니다/);
  popup.close();
});
test('P2DE-B1R2-N4-POPUP-DELAYED-UNVERIFIED: 지연 수신 결과의 내용 동일성을 검증할 수 없으면 popup 은 저장 성공으로 표시하지 않는다', async () => {
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, ...extract(sellerCartE('A', '3,000원'), ELEVENST) }, ELEVENST);
  popup.window.chrome.runtime.sendMessage = async () => null;
  storage.afterSet = value => {
    for (const [key, op] of Object.entries(value)) {
      if (!key.startsWith('draftOp:')) continue;
      storage.afterSet = null;
      setTimeout(async () => {
        const draft = clone(storage.data.draft || { items: [] });
        draft.done = { ...(draft.done || {}), [op.requestId]: { t: Date.now(), h: null, hv: 2, s: 'rejected', e: 'invalid-payload:x' } };
        draft.opResults = { ...(draft.opResults || {}), [op.requestId]: { status: 'rejected', kind: 'invalid-payload', reason: '테스트', requestId: op.requestId } };
        await storage.remove(key);
        await storage.set({ draft });
      }, 400);
    }
  };
  await popup.importCart();
  assert.ok(await waitFor(() => !/아직 처리되지 않았습니다/.test(popup.message()), 3000), '지연 결과를 받지 못함');
  assert.ok(!/저장했습니다/.test(popup.message()), `검증 불가 결과를 저장 성공으로 표시: ${popup.message()}`);
  popup.close();
});

// ---- B1R-N7: 구형 검토 안내 즉시 갱신(C6) ------------------------------------------------------------------------
test('P2DE-B1R2-N7-LEGACY-NOTICE-LIVE: 열린 편집기에서 draft 의 openLegacyReviews 표식만 생기거나 닫혀도(다른 키 변경 없음) 대기열 안내가 곧바로 맞게 바뀐다 (WEAK 보강)', async () => {
  const legacy = { conflictId: 'L1', kind: 'legacy-p1r2', record: { id: 'L1', base: { items: [plain()] }, local: { items: [plain({ option: 'SET' })] }, remote: { items: [plain()] } }, reason: 'x', at: 't' };
  const storage = createStorage({ ...seedDraft([withM({ option: 'BOX' })]), 'draftConflictReview:L1': legacy });
  const editor = await openEditor(storage);
  await sleep(200);
  assert.ok(!/이전 버전 충돌 기록/.test(editor.$('queueNotice').textContent), '전제: 열린 구형 검토 없음');
  const opened = clone(storage.data.draft);
  opened.openLegacyReviews = { L1: { t: 1, at: 't' } };
  await storage.set({ draft: opened }); // 표식만 생김(검토 기록 키 변경 없음)
  assert.ok(await waitFor(() => /이전 버전 충돌 기록 1건/.test(editor.$('queueNotice').textContent), 1500), `표식 생김 뒤 안내가 갱신되지 않음: ${editor.$('queueNotice').textContent}`);
  const closed = clone(storage.data.draft);
  closed.openLegacyReviews = {};
  await storage.set({ draft: closed }); // 표식만 닫힘
  assert.ok(await waitFor(() => !/이전 버전 충돌 기록/.test(editor.$('queueNotice').textContent), 1500), `표식 닫힘 뒤에도 차단 안내가 남음: ${editor.$('queueNotice').textContent}`);
  editor.close();
});

// ---- B1R-N8: 편집기 missing-conflict 안내 분기 순서 ---------------------------------------------------------------
test('P2DE-B1R2-N8-EDITOR-MISSING-MESSAGE: 편집기가 표시한 충돌의 상세 기록이 해결 직전에 사라지면 성공(빈 안내)이 아니라 "충돌 기록을 찾을 수 없어" 안내', async () => {
  const { storage, conflictId } = await conflictCase({ second: withM({ option: 'SET' }) });
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictDialog').open, 2000);
  await storage.remove(`draftConflict:${conflictId}`);
  editor.click(editor.$('conflictUseIncoming'));
  assert.ok(await waitFor(() => /충돌 기록을 찾을 수 없어/.test(editor.$('conflictSummary').textContent), 3000), `안내: ${editor.$('conflictSummary').textContent}`);
  assert.ok(storage.data.draft.openConflicts?.[conflictId], '표식이 사라짐');
  editor.close();
});

// ======================= B①-R3 (Codex B①-R2 검증 B1R2-N1~N7·WEAK, 사용자 승인 설계 2026-11-18, 계약 §14-7-7) =======================
// ---- R3-1·R3-2: 구형 기록 분류 매트릭스 × 요청(current·incoming·legacy-apply) — 모두 적용 없음·표식·Q1 유지 ----------------
const r3Record = (extra = {}) => ({ id: 'L1', createdAt: '2026-11-01T00:00:00.000Z', source: 'editor', base: { items: [plain()] }, local: { items: [plain({ option: 'SET' })] }, remote: { items: [plain()] }, ...extra });
const r3Envelope = (record = r3Record(), extra = {}) => ({ conflictId: 'L1', kind: 'legacy-p1r2', record, reason: '이전 버전 기록', at: '2026-11-14T00:00:00.000Z', ...extra });
const R3_CASES = {
  consistent: { 'draftConflictReview:L1': r3Envelope() },
  mismatch: { 'draftConflictReview:L1': r3Envelope(r3Record({ id: 'OTHER' })) },
  duplicate: { 'draftConflictReview:L1': r3Envelope(r3Record({ local: { items: [plain({ option: 'OLD' })] } })), 'draftConflictReview:L1:2': r3Envelope(r3Record({ local: { items: [plain({ option: 'NEW' })] } })) },
  missing: {},
  damaged: { 'draftConflictReview:L1': r3Envelope(null) }
};
function r3Storage(state) {
  const current = withM({ option: 'BOX', origin: meta('attr:data-seller=A') });
  const storage = createStorage({
    draft: { items: [current], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openLegacyReviews: { L1: { t: 1, at: '2026-11-14T00:00:00.000Z' } } },
    ...clone(R3_CASES[state])
  });
  return { storage, current };
}
const reviewSnapshot = storage => clone(Object.fromEntries(storage.keys('draftConflictReview:').map(key => [key, storage.data[key]])));
async function assertR3Blocked(storage, current, reviewsBefore, label) {
  assert.ok(storage.data.draft.openLegacyReviews?.L1, `${label}: 검토 표식이 닫힘`);
  assert.equal(storage.data.draft.resolved?.L1, undefined, `${label}: 해결 증거가 남음`);
  assert.deepEqual(clone(itemIn(storage)), clone(current), `${label}: 품목·식별 메타데이터가 바뀜`);
  assert.deepEqual(reviewSnapshot(storage), reviewsBefore, `${label}: 원본 구형 기록이 바뀌거나 지워짐`);
  assert.deepEqual(storage.keys('draftBackup:'), [], `${label}: 적용 백업이 생김(값 적용)`);
  const editor = await openEditor(storage);
  if (editor.$('conflictDialog').open) editor.pressEsc(editor.$('conflictDialog'));
  await sleep(20);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, `${label}: Excel 생성(Q1 우회)`);
  editor.close();
}
const R3_REQUESTS = {
  current: { type: 'resolve', source: 'editor', conflictId: 'L1', choices: { all: 'current' } },
  incoming: { type: 'resolve', source: 'editor', conflictId: 'L1', choices: { all: 'incoming' } },
  'legacy-apply': { type: 'legacy-apply', source: 'editor', reviewId: 'L1', apply: { a: ['option'] } }
};
for (const state of Object.keys(R3_CASES)) {
  for (const [name, request] of Object.entries(R3_REQUESTS)) {
    test(`P2DE-B1R3-CLASSIFY-${state.toUpperCase()}-${name.toUpperCase()}: 구형 기록 분류 ${state} 는 목록에 그대로 분류되고, ${name} 요청은 적용·해결 없이 거부 — 표식·원본·품목·Q1 차단 유지`, async () => {
      const { storage, current } = r3Storage(state);
      const reviewsBefore = reviewSnapshot(storage);
      const DS = await storeClient(storage);
      const list = await DS.listConflicts();
      assert.equal(list.length, 1, '미해결 목록에서 사라짐');
      assert.equal(list[0].legacyReview, true);
      assert.equal(list[0].legacyState, state, `분류: ${list[0].legacyState}`);
      assert.equal(list[0].candidateCount, { consistent: 1, mismatch: 1, duplicate: 2, missing: 0, damaged: 1 }[state], '후보 수');
      assert.equal(Boolean(list[0].missing), state !== 'consistent', '정합이 아닌데 복구 필요로 표시되지 않음(또는 그 반대)');
      const result = await DS.submit(clone(request));
      await settle(storage);
      assert.ok(!['applied', 'duplicate'].includes(result.status), `${state}·${name}: ${result.status}`);
      if (name === 'legacy-apply' || state === 'consistent') {
        assert.equal(result.status, 'invalid');
        assert.equal(result.code, 'legacy-unsupported', `사유 코드: ${result.code}`);
      } else {
        assert.equal(result.status, 'missing-conflict');
        assert.equal(result.recoveryNeeded, true);
      }
      assert.equal(storage.data.draft.done?.[result.requestId]?.s, 'invalid', '확정된 거부(종결)로 기록되지 않음');
      await assertR3Blocked(storage, current, reviewsBefore, `${state}·${name}`);
    });
  }
}

// ---- R3-3: legacy-ack(적용 없는 검토 종결) → B①-R4(§14-7-9 R4-1, 사용자 최종 정책 2026-11-18): 수동 종결 폐기 -------------------
//  아래 14건은 이름을 유지하고 기대값만 바꿨다(14-7-9 R4-5): 정리 패널은 정보 표시 전용(체크·문구·종결 버튼 없음),
//  legacy-ack 는 확인·digest·gen·분류와 무관하게 legacy-unsupported 로 거부, 감사 기록 없음, 표식·Q1 차단 유지.
const ACK_PHRASE = '현재 데이터 유지';
async function ackRequest(DS, extra = {}) {
  const [entry] = await DS.listConflicts();
  return { type: 'legacy-ack', source: 'editor', reviewId: 'L1', digest: entry?.digest, gen: entry?.gen, confirm: { keepCurrent: true, phrase: ACK_PHRASE }, ...extra };
}
const auditKeys = storage => storage.keys('draftLegacyAudit:');
const assertNoLegacyControls = (editor, label) => {
  const dialog = editor.$('conflictDialog');
  assert.equal(dialog.querySelectorAll('input').length, 0, `${label}: 체크박스·확인 문구 입력 요소가 있음`);
  assert.equal(dialog.querySelector('#legacyAck'), null, `${label}: 종결 버튼이 있음`);
  for (const id of ['conflictKeepCurrent', 'conflictUseIncoming', 'conflictApply']) assert.equal(editor.$(id).hidden, true, `${label}: ${id} 가 보임`);
};
test('P2DE-B1R3-ACK-CONSISTENT-EDITOR: 정합 기록 패널은 정보 표시 전용(B①-R4) — 체크·문구·종결 버튼 없음, 종결·감사 없음, 원본 보존, Excel 차단 유지', async () => {
  const { storage, current } = r3Storage('consistent');
  const reviewsBefore = reviewSnapshot(storage);
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictDialog').open, 2000);
  const panel = editor.$('conflictDialog').textContent;
  assert.match(panel, /후보 기록 1건/, '후보 수 표시 없음');
  assert.match(panel, /정합/, '분류 표시 없음');
  assert.match(panel, /2026-11-01/, '구형 기록 생성 시각 표시 없음');
  assert.match(panel, /내용의 정확성은 확인되지 않음/, '구조 정합과 내용 정확성을 구분하는 안내 없음');
  assertNoLegacyControls(editor, '정합');
  await sleep(300);
  assert.ok(storage.data.draft.openLegacyReviews?.L1, '검토가 종결됨');
  assert.deepEqual(clone(itemIn(storage)), clone(current));
  assert.deepEqual(reviewSnapshot(storage), reviewsBefore);
  assert.equal(auditKeys(storage).length, 0, '감사 기록이 생김');
  if (editor.$('conflictDialog').open) editor.pressEsc(editor.$('conflictDialog'));
  await sleep(20);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, '구형 기록이 있는데 Excel 생성');
  editor.close();
});
for (const label of ['체크 누락', '문구 누락', '문구 불일치']) {
  test(`P2DE-B1R3-ACK-CONFIRM-MISSING-EDITOR [${label}]: 정리 패널에 확인 입력 요소·종결 버튼 자체가 없어(B①-R4) 어떤 입력으로도 종결되지 않는다`, async () => {
    const { storage } = r3Storage('consistent');
    const editor = await openEditor(storage);
    await waitFor(() => editor.$('conflictDialog').open, 2000);
    assertNoLegacyControls(editor, label);
    await sleep(300);
    assert.ok(storage.data.draft.openLegacyReviews?.L1, '검토가 종결됨');
    assert.equal(auditKeys(storage).length, 0);
    editor.close();
  });
}
test('P2DE-B1R3-ACK-CONFIRM-MISSING-COORDINATOR: legacy-ack 는 확인 정보 유무와 무관하게 조정자가 거부(B①-R4 legacy-unsupported) — 감사 기록 없음·차단 유지', async () => {
  const { storage, current } = r3Storage('consistent');
  const reviewsBefore = reviewSnapshot(storage);
  const DS = await storeClient(storage);
  for (const confirm of [undefined, { keepCurrent: true }, { keepCurrent: false, phrase: ACK_PHRASE }, { keepCurrent: true, phrase: '확인' }, { keepCurrent: true, phrase: ACK_PHRASE }]) {
    const result = await DS.submit(await ackRequest(DS, { confirm }));
    await settle(storage);
    assert.equal(result.status, 'invalid', `확인 ${JSON.stringify(confirm)}: ${result.status}`);
    assert.equal(result.code, 'legacy-unsupported');
  }
  assert.equal(auditKeys(storage).length, 0, '감사 기록이 생김');
  await assertR3Blocked(storage, current, reviewsBefore, '확인 유무 무관 거부');
});
test('P2DE-B1R3-ACK-DIGEST-MISMATCH: digest 가 틀리든(위조·표시 뒤 후보 추가) 맞든 legacy-ack 는 거부(B①-R4 legacy-unsupported)', async () => {
  const { storage, current } = r3Storage('consistent');
  const DS = await storeClient(storage);
  const wrong = await DS.submit(await ackRequest(DS, { digest: 's256:0000000000000000000000000000000000000000000000000000000000000000' }));
  await settle(storage);
  assert.equal(wrong.status, 'invalid');
  assert.equal(wrong.code, 'legacy-unsupported');
  const shown = await ackRequest(DS);
  await storage.set({ 'draftConflictReview:L1:2': r3Envelope(r3Record({ local: { items: [plain({ option: 'NEW' })] } })) });
  const raced = await DS.submit(shown);
  await settle(storage);
  assert.equal(raced.status, 'invalid', `표시 뒤 후보 변경인데 ${raced.status}`);
  assert.equal(raced.code, 'legacy-unsupported');
  assert.equal(auditKeys(storage).length, 0);
  await assertR3Blocked(storage, current, reviewSnapshot(storage), 'digest');
});
test('P2DE-B1R3-ACK-GEN-MISMATCH: 표식 gen 이 틀리든(재생성·위조) 맞든 legacy-ack 는 거부(B①-R4 legacy-unsupported)', async () => {
  const { storage, current } = r3Storage('consistent');
  const reviewsBefore = reviewSnapshot(storage);
  const DS = await storeClient(storage);
  const shown = await ackRequest(DS);
  const draft = clone(storage.data.draft);
  draft.openLegacyReviews.L1 = { t: 1, at: '2026-11-18T09:00:00.000Z' };
  await storage.set({ draft });
  const result = await DS.submit(shown);
  await settle(storage);
  assert.equal(result.status, 'invalid', `세대 불일치인데 ${result.status}`);
  assert.equal(result.code, 'legacy-unsupported');
  const forged = await DS.submit(await ackRequest(DS, { gen: 's256:1111111111111111111111111111111111111111111111111111111111111111' }));
  await settle(storage);
  assert.equal(forged.code, 'legacy-unsupported');
  assert.equal(auditKeys(storage).length, 0);
  await assertR3Blocked(storage, current, reviewsBefore, 'gen');
});
for (const state of ['mismatch', 'duplicate', 'missing', 'damaged']) {
  test(`P2DE-B1R3-ACK-UNRECOVERABLE-${state.toUpperCase()}: 정합이 아닌 구형 기록의 legacy-ack 도 거부(B①-R4 legacy-unsupported) — 감사 기록 없음·Excel 차단 유지`, async () => {
    const { storage, current } = r3Storage(state);
    const reviewsBefore = reviewSnapshot(storage);
    const DS = await storeClient(storage);
    const result = await DS.submit(await ackRequest(DS));
    await settle(storage);
    assert.equal(result.status, 'invalid', `${state}: ${result.status}`);
    assert.equal(result.code, 'legacy-unsupported');
    assert.equal(auditKeys(storage).length, 0, '감사 기록이 생김');
    await assertR3Blocked(storage, current, reviewsBefore, `${state} 거부`);
  });
}
test('P2DE-B1R3-ACK-UNRECOVERABLE-EDITOR: 비정합 기록 패널은 후보 수·Excel 차단 이유·정보 불완전 안내만 보이고 조작 요소가 없다(B①-R4)', async () => {
  const { storage } = r3Storage('duplicate');
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictDialog').open, 2000);
  assert.match(editor.$('conflictDialog').textContent, /후보 기록 2건/);
  assert.match(editor.$('conflictDialog').textContent, /Excel 생성이 차단/);
  assert.match(editor.$('conflictDialog').textContent, /불완전하거나 서로 맞지 않아/);
  assertNoLegacyControls(editor, '중복');
  await sleep(200);
  assert.ok(storage.data.draft.openLegacyReviews?.L1);
  assert.equal(auditKeys(storage).length, 0);
  editor.close();
});
test('P2DE-B1R3-ACK-AUDIT-THEN-DRAFT-FAIL: legacy-ack 처리 중 draft 쓰기 실패·재시도에도 결과는 거부 종결 1회(B①-R4) — 감사 없음, 표식 유지', async () => {
  const { storage, current } = r3Storage('consistent');
  const DS = await storeClient(storage);
  const request = await ackRequest(DS, { requestId: DS.newRequestId() });
  let failures = 0;
  storage.failWhen = value => { if (failures < 2 && 'draft' in value) { failures++; return true; } return false; };
  await DS.submit(request, { timeout: 300 });
  storage.failWhen = null;
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  assert.ok(await waitFor(() => storage.data.draft.done?.[request.requestId], 8000), '재시도 뒤에도 거부 종결이 기록되지 않음');
  assert.ok(failures >= 1, '전제: draft 쓰기 실패 주입');
  assert.equal(storage.data.draft.done[request.requestId].s, 'invalid');
  assert.equal(storage.data.draft.done[request.requestId].e, 'legacy-unsupported');
  assert.ok(storage.data.draft.openLegacyReviews?.L1, '표식이 닫힘');
  assert.equal(auditKeys(storage).length, 0);
  assert.deepEqual(clone(itemIn(storage)), clone(current));
  const again = await DS.submit(request);
  assert.equal(again.status, 'invalid', `같은 요청 재전송: ${again.status}`);
  assert.equal(again.code, 'legacy-unsupported');
});
test('P2DE-B1R3-ACK-AUDIT-THEN-RESTART: legacy-ack 처리 전 worker 가 중단돼도 표식·요청 키 유지, 재시작 뒤 거부 종결(B①-R4) — 감사 없음', async () => {
  const { storage } = r3Storage('consistent');
  const { DS } = await popupDropResponse(storage); // 요청 키만 기록되고 조정자에 전달되지 않음(처리 전 중단)
  const request = await ackRequest(DS, { requestId: DS.newRequestId() });
  await DS.submit(request, { timeout: 300 });
  await sleep(100);
  assert.ok(storage.data.draft.openLegacyReviews?.L1, '중단 시점에 차단이 해제됨');
  assert.ok(storage.data[`draftOp:${request.requestId}`], '전제: 처리 전 중단(요청 키 남음)');
  assert.equal((await DS.listConflicts()).length, 1, 'Q1 차단 목록이 비었음');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  assert.ok(await waitFor(() => storage.data.draft.done?.[request.requestId], 3000), '재시작 뒤 처리되지 않음');
  assert.equal(storage.data.draft.done[request.requestId].e, 'legacy-unsupported');
  assert.ok(storage.data.draft.openLegacyReviews?.L1, '재시작 뒤 표식이 닫힘');
  assert.equal(auditKeys(storage).length, 0);
});

// ---- R3-4: 응답 유실 회수 C4-5 단일 규칙(B1R2-N3·N4·WEAK) ---------------------------------------------------------
function hashlessStorage(requestId, entry) {
  return createStorage({ draft: { items: [], updatedAt: '2026-11-18T00:00:00.000Z', seq: 1, revs: {}, done: { [requestId]: { t: 0, h: null, ...entry } }, resolved: {}, appliedOps: entry.s === 'applied' ? [requestId] : [], opResults: entry.s === 'applied' ? {} : { [requestId]: { status: entry.s, error: '옛 요청 오류', code: entry.e, requestId } }, openConflicts: {} } });
}
test('P2DE-B1R3-N3-HASHLESS-FAILURE-LOST: hash 없는 구형 실패 기록에 다른 내용을 같은 requestId 로 보내고 응답이 유실되면 옛 실패가 아니라 unverified', async () => {
  const requestId = `r1-${Date.now().toString(36)}-hashless-fail`;
  const storage = hashlessStorage(requestId, { s: 'invalid', e: 'old-reason' });
  const { DS } = await popupWithLostResponse(storage);
  const result = await DS.submit(collideOp(requestId, '새 내용'));
  assert.equal(result.status, 'error', `옛 실패를 새 요청 결과로 귀속: ${result.status}/${result.code}`);
  assert.equal(result.unverified, true);
  assert.notEqual(result.code, 'old-reason');
  assert.deepEqual(storage.data.draft.items, [], '새 내용이 적용됨');
});
test('P2DE-B1R3-N3-HASHLESS-FAILURE-DIRECT: hash 없는 구형 실패 기록에 대한 직접 응답도 unverified 로 바꾼다(옛 실패 사유 귀속 금지)', async () => {
  const requestId = `r1-${Date.now().toString(36)}-hashless-direct`;
  const storage = hashlessStorage(requestId, { s: 'invalid', e: 'old-reason' });
  const DS = await storeClient(storage);
  const result = await DS.submit(collideOp(requestId, '새 내용'));
  assert.equal(result.status, 'error', `직접 응답: ${result.status}/${result.code}`);
  assert.equal(result.unverified, true);
});
test('P2DE-B1R3-WEAK-POPUP-HASHLESS-APPLIED-DIRECT: hash 없는 적용 기록(h:null,s:applied)과 같은 requestId 의 popup 가져오기 직접 응답은 저장 성공으로 표시하지 않는다', async () => {
  const requestId = `r1-${Date.now().toString(36)}-hashless-popup`;
  const storage = hashlessStorage(requestId, { s: 'applied' });
  const popup = await openPopup(storage, { ok: true, ...extract(sellerCartE('A', '3,000원'), ELEVENST) }, ELEVENST);
  popup.window.DraftStore.newRequestId = () => requestId;
  await popup.importCart();
  assert.ok(!/저장했습니다/.test(popup.message()), `검증 불가를 성공으로 표시: ${popup.message()}`);
  assert.match(popup.message(), /확인하지 못했습니다/);
  popup.close();
});
test('P2DE-B1R3-WEAK-POPUP-HASHLESS-APPLIED-DELAYED: 지연 수신한 hash 없는 적용 기록(h:null,s:applied)도 popup 은 저장 성공으로 표시하지 않는다', async () => {
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, ...extract(sellerCartE('A', '3,000원'), ELEVENST) }, ELEVENST);
  popup.window.chrome.runtime.sendMessage = async () => null;
  storage.afterSet = value => {
    for (const [key, op] of Object.entries(value)) {
      if (!key.startsWith('draftOp:')) continue;
      storage.afterSet = null;
      setTimeout(async () => {
        const draft = clone(storage.data.draft || { items: [] });
        draft.done = { ...(draft.done || {}), [op.requestId]: { t: Date.now(), h: null, s: 'applied' } };
        draft.appliedOps = [...(draft.appliedOps || []), op.requestId];
        draft.opResults = { ...(draft.opResults || {}), [op.requestId]: { status: 'applied', requestId: op.requestId, added: 1, skipped: 0 } };
        await storage.remove(key);
        await storage.set({ draft });
      }, 400);
    }
  };
  await popup.importCart();
  assert.ok(await waitFor(() => !/아직 처리되지 않았습니다/.test(popup.message()), 3000), '지연 결과를 받지 못함');
  assert.ok(!/저장했습니다/.test(popup.message()), `검증 불가를 성공으로 표시: ${popup.message()}`);
  assert.match(popup.message(), /확인하지 못했습니다/);
  popup.close();
});

// ---- R3-5: watchApplied 해제 뒤 callback 없음(B1R2-N5)·보낸 요청 기억 상한 200(B1R2-N7) --------------------------
test('P2DE-B1R3-N5-WATCH-UNSUBSCRIBE: watchApplied 해제 뒤 끝난 초기 조회는 callback 을 부르지 않는다', async () => {
  const { DS, w, requestId, process } = await pendingInvalidResolve();
  await process();
  const realGet = w.chrome.storage.local.get;
  w.chrome.storage.local.get = async key => { await sleep(100); return realGet(key); };
  const calls = [];
  const stop = DS.watchApplied(requestId, result => calls.push(result.status));
  stop();
  await sleep(300);
  w.chrome.storage.local.get = realGet;
  assert.deepEqual(calls, [], `해제 뒤 callback 호출: ${JSON.stringify(calls)}`);
});
test('P2DE-B1R3-N7-SUBMITTED-BOUND-200: 보낸 요청 기억은 정확히 200건 — 201번째를 보내면 가장 오래된 1건만 잊는다(잊은 요청은 unverified)', async () => {
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  const w = popup.window;
  w.chrome.runtime.sendMessage = async () => null;
  const DS = w.DraftStore;
  const ops = [];
  for (let n = 0; n < 201; n++) {
    const op = collideOp(DS.newRequestId(), `기억 ${n}`);
    ops.push(op);
    assert.equal((await DS.submit(op, { timeout: 0, confirmWait: 0 })).status, 'pending');
  }
  const U = w.HelperUtils;
  const draft = clone(storage.data.draft || { items: [], seq: 0, revs: {}, done: {}, resolved: {}, appliedOps: [], opResults: {} });
  draft.done = draft.done || {};
  draft.opResults = draft.opResults || {};
  for (const op of [ops[0], ops[1]]) {
    draft.done[op.requestId] = { t: Date.now(), h: U.canonDigestSync('op:v1', U.opContent(op)), hv: 2, s: 'applied' };
    draft.opResults[op.requestId] = { status: 'applied', requestId: op.requestId, conflictKey: null, conflicts: [], added: 1, skipped: 0 }; // HEAD N-2b RB-3: 실제 생성기(coordinator.js recordDone 결과)와 같은 필드 — 이전 fixture 는 conflicts 누락
  }
  await storage.set({ draft });
  const seen = {};
  DS.watchApplied(ops[0].requestId, result => { seen.first = result; });
  DS.watchApplied(ops[1].requestId, result => { seen.second = result; });
  await sleep(200);
  assert.equal(seen.second?.status, 'applied', `200번째 이내 요청을 잊음: ${seen.second?.status}`);
  assert.equal(seen.first?.status, 'error', `201번째 제출 뒤에도 가장 오래된 요청을 기억(상한 201): ${seen.first?.status}`);
  assert.equal(seen.first?.unverified, true);
  popup.close();
});

// ---- R3-6: popup 재실행은 실제 저장 상태를 새로 읽고 과거 성공 안내를 보여 주지 않는다(B1R2-N6 — 한계 기록의 근거) -------
test('P2DE-B1R3-N6-POPUP-REOPEN-FRESH: 가져오기 성공 뒤 popup 을 닫고 저장소가 바뀐 다음 다시 열면 현재 품목 수를 새로 읽고 이전 "저장했습니다" 안내는 없다', async () => {
  const storage = createStorage();
  const first = await openPopup(storage, { ok: true, ...extract(sellerCartE('A', '3,000원'), ELEVENST) }, ELEVENST);
  await first.importCart();
  assert.match(first.message(), /저장했습니다/, '전제: 가져오기 성공');
  first.close();
  const draft = clone(storage.data.draft);
  draft.items = [];
  await storage.set({ draft });
  const again = await openPopup(storage, { ok: true, mall: '11번가', items: [] }, ELEVENST); // P2 안전 통합: 같은 11번가 탭에서 다시 연다
  await sleep(50);
  assert.ok(!/저장했습니다/.test(again.message()), `다시 연 popup 이 과거 성공 안내를 표시: ${again.message()}`);
  assert.equal(again.$('itemCount').textContent, '0개', '다시 연 popup 이 현재 저장 상태를 읽지 않음');
  again.close();
});

// ======================= B①-R4 (사용자 최종 정책 2026-11-18, Codex B①-R3 검증 B1R3-N1~N3·WEAK 4, 계약 §14-7-9) =======================
// ---- R4-1·R4-2: 모든 종결 경로 × 분류(부분 손상 변형 포함) — 거부·데이터 무변경·recoveryNeeded·Q1 유지 ----------------------
const r4Without = field => { const record = r3Record(); delete record[field]; return r3Envelope(record); };
const R4_STATES = {
  consistent: { expected: 'consistent', data: { 'draftConflictReview:L1': r3Envelope() } },
  mismatch: { expected: 'mismatch', data: { 'draftConflictReview:L1': r3Envelope(r3Record({ id: 'OTHER' })) } },
  duplicate: { expected: 'duplicate', data: { 'draftConflictReview:L1': r3Envelope(), 'draftConflictReview:L1:2': r3Envelope(r3Record({ local: { items: [plain({ option: 'NEW' })] } })) } },
  missing: { expected: 'missing', data: {} },
  'damaged-null': { expected: 'damaged', data: { 'draftConflictReview:L1': r3Envelope(null) } },
  'no-base': { expected: 'damaged', data: { 'draftConflictReview:L1': r4Without('base') } },
  'no-remote': { expected: 'damaged', data: { 'draftConflictReview:L1': r4Without('remote') } },
  'no-createdAt': { expected: 'damaged', data: { 'draftConflictReview:L1': r4Without('createdAt') } },
  'no-source': { expected: 'damaged', data: { 'draftConflictReview:L1': r4Without('source') } },
  'empty-item-id': { expected: 'damaged', data: { 'draftConflictReview:L1': r3Envelope(r3Record({ local: { items: [plain({ id: '' })] } })) } },
  'duplicate-item-id': { expected: 'damaged', data: { 'draftConflictReview:L1': r3Envelope(r3Record({ local: { items: [plain(), plain({ name: '같은 id 다른 품목' })] } })) } },
  'remote-item-broken': { expected: 'damaged', data: { 'draftConflictReview:L1': r3Envelope(r3Record({ remote: { items: [{ name: '풀' }] } })) } },
  'base-items-not-array': { expected: 'damaged', data: { 'draftConflictReview:L1': r3Envelope(r3Record({ base: { items: 'broken' } })) } }
};
function r4Storage(state) {
  const current = withM({ option: 'BOX', origin: meta('attr:data-seller=A') });
  const storage = createStorage({
    draft: { items: [current], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openLegacyReviews: { L1: { t: 1, at: '2026-11-14T00:00:00.000Z' } } },
    ...clone(R4_STATES[state].data)
  });
  return { storage, current };
}
// 화면을 거치지 않고 "올바른" 종결 요청을 직접 만든다(현재 저장소의 digest·gen + 완전한 확인)
async function forgedAck(w, storage) {
  const all = clone(storage.data);
  const cls = w.HelperUtils.legacyCandidatesOf(all, 'L1', all.draft.openLegacyReviews.L1);
  return { type: 'legacy-ack', source: 'editor', reviewId: 'L1', digest: cls.digest, gen: cls.gen, confirm: { keepCurrent: true, phrase: '현재 데이터 유지' } };
}
const R4_PATHS = {
  current: async ({ DS }) => DS.submit({ type: 'resolve', source: 'editor', conflictId: 'L1', choices: { all: 'current' } }),
  incoming: async ({ DS }) => DS.submit({ type: 'resolve', source: 'editor', conflictId: 'L1', choices: { all: 'incoming' } }),
  choices: async ({ DS }) => DS.submit({ type: 'resolve', source: 'editor', conflictId: 'L1', choices: { a: 'current' } }),
  'legacy-apply': async ({ DS }) => DS.submit({ type: 'legacy-apply', source: 'editor', reviewId: 'L1', apply: { a: ['option'] } }),
  'legacy-ack-store': async ({ DS, w, storage }) => DS.submit(await forgedAck(w, storage)),
  'legacy-ack-coordinator': async ({ w, storage }) => {
    const requestId = `r1-${Date.now().toString(36)}-direct${Math.random().toString(36).slice(2, 7)}`;
    await storage.set({ [`draftOp:${requestId}`]: { ...(await forgedAck(w, storage)), requestId, createdAt: new Date().toISOString() } });
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await settle(storage);
    return { ...(storage.data.draft.opResults?.[requestId] || { status: 'none' }), requestId };
  }
};
for (const [state, { expected }] of Object.entries(R4_STATES)) {
  for (const [path, run] of Object.entries(R4_PATHS)) {
    test(`P2DE-B1R4-CLOSE-${path.toUpperCase()} [${state}]: 구형 기록은 어떤 종결 경로로도 닫히지 않는다 — 확정 거부·recoveryNeeded, 표식·원본·품목·Q1 목록 유지, 감사 없음`, async () => {
      const { storage, current } = r4Storage(state);
      const reviewsBefore = reviewSnapshot(storage);
      const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
      const DS = popup.window.DraftStore;
      const result = await run({ DS, w: popup.window, storage });
      await settle(storage);
      assert.ok(!['applied', 'duplicate', 'none'].includes(result.status), `${state}·${path}: ${result.status}`);
      assert.equal(storage.data.draft.done?.[result.requestId]?.s, 'invalid', '확정 거부(종결 invalid)로 기록되지 않음');
      const expectedCode = path.startsWith('legacy-') || expected === 'consistent' ? 'legacy-unsupported' : 'missing-conflict';
      assert.equal(result.code, expectedCode, `사유 코드: ${result.code}`);
      assert.equal(result.recoveryNeeded, true, 'recoveryNeeded 아님');
      assert.ok(storage.data.draft.openLegacyReviews?.L1, '검토 표식이 닫힘');
      assert.equal(storage.data.draft.resolved?.L1, undefined, '해결 증거가 남음');
      assert.deepEqual(clone(itemIn(storage)), clone(current), '품목·식별 메타데이터가 바뀜');
      assert.deepEqual(reviewSnapshot(storage), reviewsBefore, '검토 기록이 바뀌거나 지워짐');
      assert.deepEqual(storage.keys('draftLegacyAudit:'), [], '감사(종결) 기록이 생김');
      assert.deepEqual(storage.keys('draftBackup:'), [], '적용 백업이 생김');
      const list = await DS.listConflicts();
      assert.equal(list.length, 1, 'Q1 차단 목록에서 사라짐(또는 중복)');
      assert.equal(list[0].legacyState, expected, `분류: ${list[0].legacyState}`);
      assert.equal(list[0].recoveryNeeded, true, '목록 항목이 recoveryNeeded 가 아님');
      popup.close();
    });
  }
}
test('P2DE-B1R4-N1-PARTIAL-DAMAGED-EXCEL: base·remote·생성 시각·source 가 빠진 부분 손상 기록은 정합이 아니고, 올바른 digest·gen 의 종결 요청을 보내도 Excel 이 차단된다', async () => {
  const record = { id: 'L1', local: { items: [plain({ option: 'SET' })] } };
  const storage = createStorage({
    draft: { items: [withM({ option: 'BOX' })], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openLegacyReviews: { L1: { t: 1, at: 't' } } },
    'draftConflictReview:L1': r3Envelope(record)
  });
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  const result = await popup.window.DraftStore.submit(await forgedAck(popup.window, storage));
  await settle(storage);
  assert.notEqual(result.status, 'applied', '부분 손상 기록이 종결됨(Q1 우회)');
  assert.equal((await popup.window.DraftStore.listConflicts())[0]?.legacyState, 'damaged');
  popup.close();
  const editor = await openEditor(storage);
  if (editor.$('conflictDialog').open) editor.pressEsc(editor.$('conflictDialog'));
  await sleep(20);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, '부분 손상 구형 기록이 있는데 Excel 생성');
  editor.close();
});

// ---- R4-3: 원본 draftConflict 바이트 불변(격리·재시작·거부·반복 감지)과 원본·사본 공존 시 중복 없음 -----------------------
function r4OriginalStorage(extraDraft = {}) {
  const current = withM({ option: 'BOX', origin: meta('attr:data-seller=A') });
  const storage = createStorage({
    draft: { items: [current], updatedAt: '2026-11-14T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { L1: { t: 1 } }, ...extraDraft },
    'draftConflict:L1': r3Record()
  });
  return { storage, current, original: JSON.stringify(storage.data['draftConflict:L1']) };
}
async function assertSingleLegacy(storage, original, label) {
  assert.equal(JSON.stringify(storage.data['draftConflict:L1']), original, `${label}: 원본 draftConflict:L1 이 지워지거나 바뀜`);
  assert.equal(storage.keys('draftConflictReview:').length, 1, `${label}: 검토 사본이 중복 생성됨`);
  assert.ok(storage.data.draft.openLegacyReviews?.L1, `${label}: 구형 검토 표식 없음`);
  assert.ok(!storage.data.draft.openConflicts?.L1, `${label}: 일반 열린 충돌로 이중 등록됨`);
  assert.deepEqual(storage.keys('draftLegacyAudit:'), [], `${label}: 감사 기록이 생김`);
  const DS = await storeClient(storage);
  const list = await DS.listConflicts();
  assert.equal(list.length, 1, `${label}: 목록 ${list.length}건(중복 표시 또는 사라짐)`);
  assert.equal(list[0].legacyReview, true, `${label}: 구형 검토가 아닌 일반 충돌로 표시됨`);
}
async function processOnce(storage) {
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
}
test('P2DE-B1R4-ORIGINAL-ISOLATE: 처리 시작 격리는 원본 draftConflict 를 지우지 않는다(바이트 동일), 사본 1개·표식 이동', async () => {
  const { storage, original } = r4OriginalStorage();
  await processOnce(storage);
  assert.ok(await waitFor(() => storage.data.draft.openLegacyReviews?.L1, 2000), '전제: 격리');
  await assertSingleLegacy(storage, original, '격리 직후');
});
test('P2DE-B1R4-ORIGINAL-RESTART: 격리 뒤 worker 재시작·반복 처리에도 원본 바이트 동일, 이중 등록·중복 사본 없음', async () => {
  const { storage, original } = r4OriginalStorage();
  await processOnce(storage);
  for (let n = 0; n < 3; n++) { storage.worker.kill(); await processOnce(storage); }
  await assertSingleLegacy(storage, original, '재시작 3회 뒤');
});
test('P2DE-B1R4-ORIGINAL-REJECTIONS: 구형 기록 해결·적용·종결 요청이 모두 거부되는 동안 원본 바이트 동일', async () => {
  const { storage, original, current } = r4OriginalStorage();
  await processOnce(storage);
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  for (const run of Object.values(R4_PATHS)) {
    const result = await run({ DS: popup.window.DraftStore, w: popup.window, storage });
    await settle(storage);
    assert.ok(!['applied', 'duplicate'].includes(result.status), `거부되지 않음: ${result.status}`);
  }
  popup.close();
  assert.deepEqual(clone(itemIn(storage)), clone(current));
  await assertSingleLegacy(storage, original, '거부 뒤');
});
test('P2DE-B1R4-ORIGINAL-RESOLVE-TIME: 처리 시작 격리가 실패해 resolve 시점에 처음 감지·격리돼도 원본 바이트 동일, 반복 감지에도 사본 1개', async () => {
  const { storage, original } = r4OriginalStorage();
  let failed = 0;
  storage.failWhen = value => { if (failed < 1 && Object.keys(value).some(key => key.startsWith('draftConflictReview:'))) { failed++; const error = new Error('IO'); return true; } return false; };
  const DS = await storeClient(storage);
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'L1', choices: { all: 'current' } });
  await settle(storage);
  storage.failWhen = null;
  assert.ok(failed >= 1, '전제: 처리 시작 격리 실패 주입');
  assert.ok(!['applied', 'duplicate'].includes(result.status), `resolve 시점 감지 기록이 해결됨: ${result.status}`);
  for (let n = 0; n < 3; n++) await processOnce(storage);
  await assertSingleLegacy(storage, original, 'resolve 시점 격리·반복 감지 뒤');
});
test('P2DE-B1R4-COEXIST-NO-OPEN-LIST: 원본·검토 사본·표식이 공존하고 열린 목록이 없는 이전 형식 draft 에서도 일반 충돌로 이중 집계하지 않는다(처리 전·후)', async () => {
  const current = withM({ option: 'BOX' });
  const storage = createStorage({
    draft: { items: [current], updatedAt: '2026-11-14T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openLegacyReviews: { L1: { t: 1, at: 't' } } },
    'draftConflict:L1': r3Record(),
    'draftConflictReview:L1': r3Envelope()
  });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  const DS = await storeClient(storage);
  const before = await DS.listConflicts();
  assert.equal(before.length, 1, `처리 전 목록 ${before.length}건(원본이 일반 충돌로 집계)`);
  await processOnce(storage);
  await assertSingleLegacy(storage, original, '열린 목록 없는 draft 처리 뒤');
});

// ---- R4-4: 정리 패널 = 정보 표시 전용(전체 품목·불완전 안내·조작 요소 없음) -------------------------------------------
const many = n => Array.from({ length: n }, (_, index) => plain({ id: `p${index}`, name: `구형상품${index}` }));
test('P2DE-B1R4-PANEL-FULL-LIST: 정합 형태 구형 기록 패널은 7개 품목을 모두 보여 주고(절단 없음) 건수·분류·Excel 차단 이유·개발 초기화 문서를 안내하며 조작 요소가 없다', async () => {
  const record = r3Record({ base: { items: many(7) }, local: { items: many(7).map(item => ({ ...item, option: 'SET' })) }, remote: { items: many(7) } });
  const storage = createStorage({
    draft: { items: [withM({ option: 'BOX' })], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openLegacyReviews: { L1: { t: 1, at: 't' } } },
    'draftConflictReview:L1': r3Envelope(record)
  });
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictDialog').open, 2000);
  const text = editor.$('conflictDialog').textContent;
  for (let index = 0; index < 7; index++) assert.ok(text.includes(`구형상품${index}`), `품목 ${index} 가 표시되지 않음(절단)`);
  assert.match(text, /전체 품목 목록/);
  assert.match(text, /구형 충돌 기록 1건/, '구형 기록 건수 표시 없음');
  assert.match(text, /정합/, '분류 표시 없음');
  assert.match(text, /Excel 생성이 차단/, 'Excel 차단 이유 없음');
  assert.match(text, /docs\/dev-legacy-reset\.md/, '개발 초기화 문서 안내 없음');
  const dialog = editor.$('conflictDialog');
  assert.equal(dialog.querySelectorAll('input').length, 0, '체크박스·확인 문구 입력 요소가 남음');
  assert.equal(dialog.querySelector('#legacyAck'), null, '종결 버튼이 남음');
  for (const id of ['conflictKeepCurrent', 'conflictUseIncoming', 'conflictApply']) assert.equal(editor.$(id).hidden, true, `${id} 버튼이 보임`);
  editor.close();
});
test('P2DE-B1R4-PANEL-INCOMPLETE: 손상·불완전 구형 기록 패널은 "전체 품목 목록"이라고 하지 않고 정보가 불완전함을 안내하며 조작 요소가 없다', async () => {
  const { storage } = r4Storage('no-base');
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictDialog').open, 2000);
  const text = editor.$('conflictDialog').textContent;
  assert.ok(!/전체 품목 목록/.test(text), '불완전 기록을 전체 목록이라고 표시');
  assert.match(text, /불완전/, '정보 불완전 안내 없음');
  assert.equal(editor.$('conflictDialog').querySelectorAll('input').length, 0);
  assert.equal(editor.$('conflictDialog').querySelector('#legacyAck'), null);
  editor.close();
});

// ======================= B①-R5 (Codex B①-R4 검증 B1R4-N1·N2·WEAK 2, 설계 §14-7-11) =======================
// ---- R5-2·R5-3: 같은 id 의 새 충돌 기록이 기존 키·구형 검토를 덮어쓰지 않는다(patch·import) --------------------------
const R5_STATES = {
  'legacy-original-only': { marker: true, data: { 'draftConflict:L1': r3Record() } },
  'legacy-original+copy': { marker: true, data: { 'draftConflict:L1': r3Record(), 'draftConflictReview:L1': r3Envelope() } },
  'legacy-copy-only': { marker: true, data: { 'draftConflictReview:L1': r3Envelope() } },
  'foreign-record': { marker: false, data: { 'draftConflict:L1': r3Record() } },
  'resolved-id': { marker: false, resolved: true, data: {} }
};
function r5Storage(state) {
  const spec = R5_STATES[state];
  const current = withM({ option: 'BOX', origin: meta('attr:data-seller=A') });
  const storage = createStorage({
    draft: { items: [current], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: spec.resolved ? { L1: { r: 'r-old', at: '2026-11-10T00:00:00.000Z' } } : {}, appliedOps: [], opResults: {}, openConflicts: {}, ...(spec.marker ? { openLegacyReviews: { L1: { t: 1, at: '2026-11-14T00:00:00.000Z' } } } : {}) },
    ...clone(spec.data)
  });
  return { storage, current };
}
// 같은 requestId 'L1' 로 새 충돌을 만드는 요청: 낡은 편집(patch, baseRev 0 < rev 3) / 다시 가져오기(import, baseSeq 1 < rev 3)
const R5_REQUESTS = {
  patch: () => ({ type: 'patch', source: 'editor', requestId: 'L1', createdAt: '2026-11-18T01:00:00.000Z', baseSeq: 0, changes: [{ id: 'a', item: withM({ option: '사용자가 입력한 규격' }), baseRev: 0 }] }),
  import: () => ({ type: 'import', source: 'popup', requestId: 'L1', createdAt: '2026-11-18T01:00:00.000Z', mall: 'G마켓', baseSeq: 1, items: [plain({ id: 'n', name: '새로 가져온 상품' })] })
};
const storeSnapshot = (storage, prefixes) => clone(Object.fromEntries(Object.keys(storage.data).filter(key => prefixes.some(prefix => key.startsWith(prefix))).sort().map(key => [key, storage.data[key]])));
const R5_PROTECTED = ['draftConflict:', 'draftConflictReview:', 'draftBackup:'];
const rejectedOps = (storage, requestId) => storage.keys('draftOpRejected:').map(key => storage.data[key]).filter(entry => entry?.op?.requestId === requestId);
async function assertOccupiedRefusal(storage, current, before, request, result, label) {
  assert.equal(result.status, 'rejected', `${label}: ${result.status}`);
  assert.equal(result.code, 'conflict-key-occupied', `${label}: 사유 코드 ${result.code}`);
  assert.equal(storage.data.draft.done?.L1?.s, 'rejected', `${label}: 종결 기록 없음(응답 유실 시 회수 불가)`);
  assert.equal(storage.data.draft.done?.L1?.e, 'conflict-key-occupied');
  if (label.startsWith('foreign-record')) {
    // B①-R6(사용자 승인 2026-11-18, B1R5-T1 복원): 표식 없는 구형 원본도 원래 보존 계약 — 원본 키·바이트, legacy 사본 1, 표식, 새 itemized 없음.
    const original = JSON.stringify(before['draftConflict:L1']);
    assert.ok(Object.prototype.hasOwnProperty.call(storage.data, 'draftConflict:L1'), `${label}: (1) 원본 키 draftConflict:L1 이 사라짐`);
    assert.equal(JSON.stringify(storage.data['draftConflict:L1']), original, `${label}: (2)(12) 원본 바이트가 바뀜(새 itemized 로 덮였거나 변경)`);
    const copies = storage.keys('draftConflictReview:').map(key => storage.data[key]).filter(entry => entry?.conflictId === 'L1' || entry?.record?.id === 'L1');
    assert.equal(copies.length, 1, `${label}: (3) L1 검토 사본 ${copies.length}개`);
    assert.equal(copies[0].kind, 'legacy-p1r2', `${label}: (3) 사본이 구형(legacy-p1r2) 격리가 아님 — Excel 을 막지 않는 일반 검토로 이동`);
    assert.equal(JSON.stringify(copies[0].record), original, `${label}: (3) 사본 record 가 원본과 다름`);
    assert.ok(storage.data.draft.openLegacyReviews?.L1, `${label}: (4) openLegacyReviews.L1 없음`);
    assert.ok(!storage.data.draft.openConflicts?.L1, `${label}: (4) openConflicts.L1 이 있음`);
    assert.ok(!(storage.data.draft.appliedOps || []).includes('L1'), `${label}: (8) appliedOps 에 L1`);
    assert.equal(storage.data.draft.opResults?.L1?.status, 'rejected', `${label}: (8) opResults.L1 거부 사유 보존 안 됨`);
    assert.equal(storage.data.draft.opResults?.L1?.code, 'conflict-key-occupied');
  } else assert.deepEqual(storeSnapshot(storage, R5_PROTECTED), before, `${label}: 기존 충돌 원본·검토 사본·백업이 바뀜`);
  assert.ok(!storage.data.draft.openConflicts?.L1, `${label}: 같은 id 로 새 충돌이 열림(이중 등록)`);
  assert.deepEqual(clone(itemIn(storage)), clone(current), `${label}: 현재 품목·식별 메타데이터가 바뀜`);
  const kept = rejectedOps(storage, 'L1');
  assert.equal(kept.length, 1, `${label}: 새 요청 원문(사용자 입력값) 보관 ${kept.length}건`);
  assert.deepEqual(clone(kept[0].op.changes ?? kept[0].op.items), clone(request.changes ?? request.items), `${label}: 보관된 사용자 입력값이 다름`);
}
for (const state of Object.keys(R5_STATES)) {
  for (const [kind, make] of Object.entries(R5_REQUESTS)) {
    test(`P2DE-B1R5-OCCUPIED-${kind.toUpperCase()} [${state}]: 같은 id 의 기존 충돌 키·구형 검토가 있으면 새 충돌 기록이 덮어쓰지 않고 확정 거부(conflict-key-occupied) — 원본·사본 불변, 사용자 입력값 보관, Q1 유지`, async () => {
      const { storage, current } = r5Storage(state);
      const before = storeSnapshot(storage, R5_PROTECTED);
      const draftBefore = clone(storage.data.draft);
      const DS = await storeClient(storage);
      const request = make();
      const result = await DS.submit(clone(request));
      await settle(storage);
      await assertOccupiedRefusal(storage, current, before, request, result, `${state}·${kind}`);
      if (R5_STATES[state].marker) {
        assert.ok(storage.data.draft.openLegacyReviews?.L1, '구형 검토 표식이 사라짐');
        const list = await DS.listConflicts();
        assert.equal(list.length, 1, `Q1 목록 ${list.length}건`);
        assert.equal(list[0].legacyReview, true);
      }
      if (state === 'foreign-record') await assertForeignRecordContract(storage, current, before, draftBefore, request, kind);
    });
  }
}
// B①-R6(승인된 단언 복원): foreign-record 의 Q1·재전송·응답 유실·재시작·불변·실패 주입 단언(Codex 반례 §6 5·6·7·9·10·11·13)
async function assertForeignRecordContract(storage, current, before, draftBefore, request, kind) {
  const label = `foreign-record·${kind}`;
  const original = JSON.stringify(before['draftConflict:L1']);
  const DS = await storeClient(storage);
  const list = await DS.listConflicts();
  assert.equal(list.length, 1, `${label}: (5) 충돌 목록 ${list.length}건`);
  assert.ok(list[0].legacyReview && list[0].recoveryNeeded, `${label}: (5) legacyReview·recoveryNeeded 아님`);
  const editor = await openEditor(storage);
  if (editor.$('conflictDialog').open) editor.pressEsc(editor.$('conflictDialog'));
  await sleep(20);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, `${label}: (6) Excel 생성(Q1 우회)`);
  editor.close();
  // (11) 현재 품목·revs·seq·사용자 값·식별 메타데이터 불변
  assert.deepEqual(clone(storage.data.draft.items), clone(draftBefore.items), `${label}: (11) 품목이 바뀜`);
  assert.deepEqual(clone(storage.data.draft.revs), clone(draftBefore.revs), `${label}: (11) revs 가 바뀜`);
  assert.equal(storage.data.draft.seq, draftBefore.seq, `${label}: (11) seq 가 바뀜`);
  assert.deepEqual(clone(itemIn(storage)), clone(current));
  // (10) 같은 요청 재전송·응답 유실 회수·worker 재시작 뒤에도 그대로, 사본·원문이 늘지 않음
  const snapshot = () => JSON.stringify({ original: storage.data['draftConflict:L1'], copies: storeSnapshot(storage, ['draftConflictReview:']), kept: rejectedOps(storage, 'L1'), done: storage.data.draft.done?.L1, marker: Boolean(storage.data.draft.openLegacyReviews?.L1), open: Boolean(storage.data.draft.openConflicts?.L1) });
  const stable = snapshot();
  const again = await DS.submit(clone(request));
  await settle(storage);
  assert.equal(again.status, 'rejected', `${label}: (10) 재전송 ${again.status}`);
  const { DS: lostDS } = await popupWithLostResponse(storage);
  const lost = await lostDS.submit(clone(request));
  assert.equal(lost.status, 'rejected', `${label}: (10) 응답 유실 회수 ${lost.status}`);
  storage.worker?.kill();
  await processOnce(storage);
  await processOnce(storage);
  assert.equal(snapshot(), stable, `${label}: (10) 재전송·응답 유실·재시작 뒤 상태가 바뀜(사본·원문 증가 등)`);
  assert.equal(JSON.stringify(storage.data['draftConflict:L1']), original);
  // (13) 검토 사본 쓰기 실패·표식(draft) 쓰기 실패를 각각 주입 — 어느 시점에도 원본이 사라지거나 Q1 이 0 이 되지 않는다
  for (const point of ['copy', 'marker']) {
    const fresh = r5Storage('foreign-record').storage;
    let failed = false;
    fresh.failWhen = value => {
      if (failed) return false;
      const hit = point === 'copy' ? Object.keys(value).some(key => key.startsWith('draftConflictReview:')) : Boolean(value.draft?.openLegacyReviews?.L1);
      if (hit) failed = true;
      return hit;
    };
    await processOnce(fresh);
    assert.ok(failed, `${label}: (13) 전제: ${point} 쓰기 실패 주입`);
    assert.equal(JSON.stringify(fresh.data['draftConflict:L1']), original, `${label}: (13) ${point} 실패 뒤 원본이 사라지거나 바뀜`);
    const freshDS = await storeClient(fresh);
    assert.ok((await freshDS.listConflicts()).length >= 1, `${label}: (13) ${point} 실패 뒤 Q1 목록 0건`);
    fresh.failWhen = null;
    await processOnce(fresh);
    assert.equal(JSON.stringify(fresh.data['draftConflict:L1']), original);
    assert.ok(fresh.data.draft.openLegacyReviews?.L1, `${label}: (13) ${point} 실패 뒤 재처리에서 표식이 복구되지 않음`);
    assert.equal((await freshDS.listConflicts()).length, 1);
  }
}
test('P2DE-B1R5-OCCUPIED-RESEND: 거부된 같은 요청 재전송은 저장된 결과(rejected)를 돌려주고 원문 보관을 늘리지 않는다', async () => {
  const { storage } = r5Storage('legacy-original-only');
  const DS = await storeClient(storage);
  const request = R5_REQUESTS.patch();
  assert.equal((await DS.submit(clone(request))).status, 'rejected');
  await settle(storage);
  const doneBefore = clone(storage.data.draft.done.L1);
  const again = await DS.submit(clone(request));
  await settle(storage);
  assert.equal(again.status, 'rejected', `재전송: ${again.status}`);
  assert.equal(again.code, 'conflict-key-occupied');
  assert.deepEqual(clone(storage.data.draft.done.L1), doneBefore, '완료 기록이 바뀜');
  assert.equal(rejectedOps(storage, 'L1').length, 1, '재전송이 원문 보관을 늘림');
});
test('P2DE-B1R5-OCCUPIED-LOST-RESPONSE: 응답이 유실돼도 저장된 거부(conflict-key-occupied)를 회수한다', async () => {
  const { storage } = r5Storage('legacy-original+copy');
  const { DS } = await popupWithLostResponse(storage);
  const result = await DS.submit(R5_REQUESTS.import());
  assert.equal(result.status, 'rejected', `응답 유실 뒤: ${result.status}`);
  assert.equal(result.code, 'conflict-key-occupied');
});
test('P2DE-B1R5-OCCUPIED-RESTART: 원문 보관 직후 worker 가 중단돼도 원본 불변·요청 키 유지, 재시작 뒤 같은 거부로 종결(원문 보관 1건)', async () => {
  const { storage, current } = r5Storage('legacy-original-only');
  const before = storeSnapshot(storage, R5_PROTECTED);
  const DS = await storeClient(storage);
  const request = R5_REQUESTS.patch();
  storage.afterSet = value => {
    if (Object.keys(value).some(key => key.startsWith('draftOpRejected:'))) { storage.afterSet = null; storage.worker.kill(); }
  };
  await DS.submit(clone(request), { timeout: 300 });
  await sleep(100);
  assert.ok(storage.data['draftOp:L1'], '전제: 처리 중 중단(요청 키 남음)');
  assert.deepEqual(storeSnapshot(storage, R5_PROTECTED), before, '중단 시점에 원본이 바뀜');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  const result = { ...storage.data.draft.opResults?.L1, requestId: 'L1' };
  await assertOccupiedRefusal(storage, current, before, request, { ...result, code: result.code }, '재시작 뒤');
});
test('P2DE-B1R5-OWN-RETRY 대조: 일반 충돌 선기록 뒤 draft 쓰기 전에 중단된 같은 요청의 재처리는 지금처럼 자기 충돌 키를 다시 써서 적용된다(B② 복구 경로 유지)', async () => {
  const current = withM({ option: 'BOX' });
  const storage = createStorage({ draft: { items: [current], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {} } });
  const DS = await storeClient(storage);
  const request = { ...R5_REQUESTS.patch(), requestId: 'R1' };
  // B①-R6(사용자 승인 2026-11-18): 동일 기록 재사용 시 충돌 키에 다시 쓰지 않는다 — 충돌 키 쓰기 횟수를 센다
  const conflictWrites = [];
  const realSet = storage.set.bind(storage);
  storage.set = value => { if (Object.prototype.hasOwnProperty.call(value, 'draftConflict:R1')) conflictWrites.push(JSON.stringify(value['draftConflict:R1'])); return realSet(value); };
  storage.afterSet = value => {
    if (Object.keys(value).some(key => key.startsWith('draftConflict:'))) { storage.afterSet = null; storage.worker.kill(); }
  };
  await DS.submit(clone(request), { timeout: 300 });
  await sleep(100);
  assert.ok(storage.data['draftConflict:R1'] && !storage.data.draft.openConflicts?.R1, '전제: 선기록 뒤 draft 쓰기 전 중단');
  const firstBytes = JSON.stringify(storage.data['draftConflict:R1']);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  assert.equal(storage.data.draft.done?.R1?.s, 'applied', `자기 충돌 키 재처리: ${storage.data.draft.done?.R1?.s}`);
  assert.ok(storage.data.draft.openConflicts?.R1, '충돌이 열리지 않음');
  assert.equal(storage.keys('draftOpRejected:').length, 0);
  assert.equal(conflictWrites.length, 1, `재처리가 같은 충돌 키를 다시 씀(쓰기 ${conflictWrites.length}회)`);
  assert.equal(JSON.stringify(storage.data['draftConflict:R1']), firstBytes, '충돌 기록 바이트가 바뀜');
});
test('P2DE-B1R5-INTERLEAVE: 여러 창의 요청이 한 처리 회차에 섞여도(구형 격리·같은 id 새 충돌·다른 가져오기) 원본 불변, 같은 id 는 거부, 다른 요청은 적용', async () => {
  const current = withM({ option: 'BOX', origin: meta('attr:data-seller=A') });
  const storage = createStorage({
    draft: { items: [current], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { L1: { t: 1 } } },
    'draftConflict:L1': r3Record(), // 아직 격리 전인 열린 구형 기록
    'draftOp:L1': { ...R5_REQUESTS.patch() },
    'draftOp:r1-other': { type: 'import', source: 'popup', requestId: 'r1-other', createdAt: '2026-11-18T01:00:01.000Z', mall: '11번가', baseSeq: 3, items: [plain({ id: 'z', name: '다른 창 상품', source: '11번가' })] }
  });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  let failedIsolation = false;
  storage.failWhen = value => { if (!failedIsolation && Object.keys(value).some(key => key.startsWith('draftConflictReview:'))) { failedIsolation = true; return true; } return false; };
  await processOnce(storage);
  storage.failWhen = null;
  await processOnce(storage);
  assert.ok(failedIsolation, '전제: 처리 시작 격리 실패 주입(구형 기록이 열린 일반 충돌로 남은 채 같은 id 요청 처리)');
  assert.equal(JSON.stringify(storage.data['draftConflict:L1']), original, '원본 구형 기록이 덮어써짐');
  assert.equal(storage.data.draft.done?.L1?.s, 'rejected', `같은 id 요청: ${storage.data.draft.done?.L1?.s}`);
  assert.equal(storage.data.draft.done?.['r1-other']?.s, 'applied', '다른 창 요청이 적용되지 않음');
  assert.ok(storage.data.draft.openLegacyReviews?.L1, '구형 검토 표식 없음');
  assert.equal(rejectedOps(storage, 'L1').length, 1);
});

// ---- R5-4: 정보 패널 후보별 표시(불일치·중복·부분 손상) ----------------------------------------------------------
const named = (prefix, n = 3) => Array.from({ length: n }, (_, index) => plain({ id: `${prefix}${index}`, name: `${prefix}상품${index}` }));
const r5Record = (prefix, extra = {}) => r3Record({ base: { items: named(`${prefix}B`) }, local: { items: named(`${prefix}L`) }, remote: { items: named(`${prefix}R`) }, ...extra });
async function legacyPanelText(entries) {
  const storage = createStorage({
    draft: { items: [withM({ option: 'BOX' })], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openLegacyReviews: { L1: { t: 1, at: 't' } } },
    ...entries
  });
  const editor = await openEditor(storage);
  await waitFor(() => editor.$('conflictDialog').open, 2000);
  const text = editor.$('conflictDialog').textContent;
  assert.equal(editor.$('conflictDialog').querySelectorAll('input').length, 0, '조작 요소가 생김');
  editor.close();
  return text;
}
const allNames = prefix => ['B', 'L', 'R'].flatMap(part => [0, 1, 2].map(index => `${prefix}${part}상품${index}`));
test('P2DE-B1R5-PANEL-MISMATCH: ID 가 다르지만 구조가 온전한 후보도 base·local·remote 품목을 모두 보여 주고 ID 불일치·정확성 미확인·정보 전용·Excel 차단을 안내한다', async () => {
  const text = await legacyPanelText({ 'draftConflictReview:L1': r3Envelope(r5Record('M', { id: 'OTHER' })) });
  for (const name of allNames('M')) assert.ok(text.includes(name), `불일치 후보 품목 ${name} 미표시`);
  assert.match(text, /ID 불일치|기록 번호가 서로 다름/);
  assert.match(text, /OTHER/, '후보의 기록 번호 미표시');
  assert.match(text, /정확성은 확인되지 않/);
  assert.match(text, /적용하거나 검토를 종결하는 기능은 제공하지 않습니다/);
  assert.match(text, /Excel 생성이 차단/);
});
test('P2DE-B1R5-PANEL-DUPLICATE: 구조가 온전한 중복 후보 둘을 각각 구분해(키 표시) 모든 품목을 보여 주고 중복임을 안내한다', async () => {
  const text = await legacyPanelText({ 'draftConflictReview:L1': r3Envelope(r5Record('X')), 'draftConflictReview:L1:2': r3Envelope(r5Record('Y')) });
  for (const name of [...allNames('X'), ...allNames('Y')]) assert.ok(text.includes(name), `중복 후보 품목 ${name} 미표시`);
  assert.match(text, /draftConflictReview:L1:2/, '후보 구분(키) 미표시');
  assert.match(text, /후보 기록 2건/);
  assert.match(text, /중복/);
});
test('P2DE-B1R5-PANEL-PARTIAL: 일부 스냅샷이 손상된 후보는 읽을 수 있는 품목만 보이고 손상 부분은 "읽을 수 없음"으로 표시하며 "전체 품목 목록"이라고 하지 않는다', async () => {
  const text = await legacyPanelText({ 'draftConflictReview:L1': r3Envelope(r5Record('P', { base: { items: 'broken' }, remote: { items: [{ name: 'id 없는 품목' }] } })) });
  for (const name of [0, 1, 2].map(index => `PL상품${index}`)) assert.ok(text.includes(name), `읽을 수 있는 local 품목 ${name} 미표시`);
  assert.match(text, /읽을 수 없음/, '손상 스냅샷 표시 없음');
  assert.ok(!text.includes('id 없는 품목'), '손상 스냅샷 내용을 추정해 표시');
  assert.ok(!/전체 품목 목록/.test(text), '부분 손상 후보를 전체 목록이라고 표시');
});
test('P2DE-B1R5-PANEL-UNREADABLE: record 자체가 없는 후보는 품목을 추정하지 않고 읽을 수 없음으로 표시한다', async () => {
  const text = await legacyPanelText({ 'draftConflictReview:L1': r3Envelope(null) });
  assert.match(text, /읽을 수 없음/);
  assert.match(text, /draftConflictReview:L1/);
});

// ======================= B①-R6 (Codex 반례 45건·B1R5-N1·N2, 사용자 결정 D-1~D-4, 계약 §14-7-13) =======================
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const r6Current = () => withM({ option: 'BOX', origin: meta('attr:data-seller=A') });
function r6Storage({ draft = {}, data = {} } = {}) {
  const current = r6Current();
  const storage = createStorage({
    draft: { items: [current], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, ...draft },
    ...clone(data)
  });
  return { storage, current };
}
// 정상 일반 충돌 기록(실제 생성 경로 형식)
const regRecord = (id, extra = {}) => ({ id, createdAt: '2026-11-18T00:30:00.000Z', source: 'editor', requestId: id, opType: 'patch', items: [{ itemId: 'a', kind: 'both-modified', incoming: plain({ option: '다른 요청 값' }), current: plain(), currentRev: 2 }], ...extra });
// 같은 requestId 로 새 충돌을 만드는 낡은 편집(rev 3 vs baseRev 0)
const r6Patch = (requestId, extra = {}) => ({ type: 'patch', source: 'editor', requestId, createdAt: '2026-11-18T01:00:00.000Z', changes: [{ id: 'a', item: withM({ option: '사용자 입력 규격' }), baseRev: 0 }], ...extra });
const r6Import = requestId => ({ type: 'import', source: 'popup', requestId, createdAt: '2026-11-18T01:00:00.000Z', mall: 'G마켓', baseSeq: 1, items: [plain({ id: 'n', name: '새로 가져온 상품' })] });
function countKeyWrites(storage, key) {
  const writes = [];
  const realSet = storage.set.bind(storage);
  storage.set = value => { if (hasOwn(value, key)) writes.push(JSON.stringify(value[key])); return realSet(value); };
  const realRemove = storage.remove.bind(storage);
  storage.remove = keys => { if ([].concat(keys).includes(key)) writes.push('<removed>'); return realRemove(keys); };
  return writes;
}
async function listCount(storage) { return (await (await storeClient(storage)).listConflicts()).length; }
async function excelBlocked(storage, label) {
  const editor = await openEditor(storage);
  if (editor.$('conflictDialog').open) editor.pressEsc(editor.$('conflictDialog'));
  await sleep(20);
  editor.click(editor.$('exportBtn'));
  await sleep(300);
  assert.equal(editor.calls.files.length, 0, `${label}: Excel 생성(Q1 우회)`);
  editor.close();
}
const legacyCopies = (storage, id) => storage.keys('draftConflictReview:').map(key => storage.data[key]).filter(entry => entry?.conflictId === id && entry?.kind === 'legacy-p1r2');
// 구형·판별 불능 원본 보존 계약: 키·바이트, legacy 사본 1(record 동일), 표식, 일반 열린 충돌 아님, Q1(목록 recoveryNeeded)
async function assertPreservedLegacy(storage, id, originalJson, label) {
  assert.ok(hasOwn(storage.data, `draftConflict:${id}`), `${label}: 원본 키가 사라짐`);
  assert.equal(JSON.stringify(storage.data[`draftConflict:${id}`]), originalJson, `${label}: 원본 바이트가 바뀜`);
  const copies = legacyCopies(storage, id);
  assert.equal(copies.length, 1, `${label}: 구형 사본 ${copies.length}개`);
  assert.equal(JSON.stringify(copies[0].record ?? null), originalJson, `${label}: 사본 record 가 원본과 다름`);
  assert.ok(storage.data.draft.openLegacyReviews?.[id], `${label}: 구형 검토 표식 없음`);
  assert.ok(!storage.data.draft.openConflicts?.[id], `${label}: 일반 열린 충돌로 등록됨`);
  const list = await (await storeClient(storage)).listConflicts();
  const entry = list.find(item => item.id === id);
  assert.ok(entry?.legacyReview && entry?.recoveryNeeded, `${label}: 목록에 recoveryNeeded 구형 항목 없음(Q1)`);
  assert.equal(list.filter(item => item.id === id).length, 1, `${label}: 같은 id 중복 표시`);
}
// 같은 id·type 의 진짜 phase-1 선기록 뒤 중단 상태를 만든다(실제 생성 기록 확보)
async function phase1Crash(request) {
  const { storage, current } = r6Storage();
  const DS = await storeClient(storage);
  storage.afterSet = value => { if (Object.keys(value).some(key => key.startsWith('draftConflict:'))) { storage.afterSet = null; storage.worker.kill(); } };
  await DS.submit(clone(request), { timeout: 300 });
  await sleep(100);
  assert.ok(hasOwn(storage.data, `draftConflict:${request.requestId}`) && !storage.data.draft.openConflicts?.[request.requestId], '전제: 선기록 뒤 중단');
  return { storage, current, record: clone(storage.data[`draftConflict:${request.requestId}`]) };
}

// ---- A. 저장 키 소유권 --------------------------------------------------------------------------------
test('P2DE-B1R6-OWNER-SAME-ID-TYPE-DIFFERENT-CONTENT (A01): 같은 id·opType 의 다른 내용 정상 기록이 있으면 덮어쓰지 않고 거부 — 충돌 키 쓰기 0, 원문 보관, 새 충돌 미개방', async () => {
  const { storage } = r6Storage({ data: { 'draftConflict:R1': regRecord('R1') } });
  const original = JSON.stringify(storage.data['draftConflict:R1']);
  const writes = countKeyWrites(storage, 'draftConflict:R1');
  const DS = await storeClient(storage);
  const request = r6Patch('R1');
  const result = await DS.submit(clone(request));
  await settle(storage);
  assert.equal(result.status, 'rejected', `결과 ${result.status}`);
  assert.equal(result.code, 'conflict-key-occupied');
  assert.ok(!writes.some(value => value !== '<removed>' && value !== original), `기존 기록을 다른 값으로 덮어씀: ${writes.length}회`);
  assert.ok(!storage.data.draft.openConflicts?.R1, '같은 id 새 충돌이 열림');
  assert.equal(rejectedOps(storage, 'R1').length, 1);
  assert.deepEqual(clone(rejectedOps(storage, 'R1')[0].op.changes), clone(request.changes));
  // 이후 정상 일반 고아 기록 규칙(D-3 승인 P1 규칙)으로 옮겨지더라도 내용은 바이트 그대로
  const kept = JSON.stringify(storage.data['draftConflict:R1']) === original || storage.keys('draftConflictReview:').some(key => JSON.stringify(storage.data[key]?.record) === original);
  assert.ok(kept, '기존 기록 내용 소실');
});
test('P2DE-B1R6-OWNER-EQUAL-BYTES-NO-CREATOR (A02): 재계산 기록과 바이트까지 같은 기존 정상 기록 — 키를 다시 쓰지 않고(쓰기 0) 재처리 동일성 확인으로만 진행', async () => {
  const request = r6Patch('R3');
  const { storage, record } = await phase1Crash(request);
  const writes = countKeyWrites(storage, 'draftConflict:R3');
  await processOnce(storage);
  assert.equal(writes.length, 0, `같은 기록을 다시 씀(${writes.length}회)`);
  assert.equal(JSON.stringify(storage.data['draftConflict:R3']), JSON.stringify(record));
  assert.equal(storage.data.draft.done?.R3?.s, 'applied');
});
test('P2DE-B1R6-OWNER-HV2-WITHOUT-RECORD-PROOF (A03): done(hv:2) 이 있는 요청 재전송은 완료 기록으로만 답하고 기존 충돌 키를 쓰지 않는다', async () => {
  const request = r6Patch('R4');
  const popup = await openPopup(createStorage(), { ok: true, mall: 'G마켓', items: [] });
  const h = popup.window.HelperUtils.canonDigestSync('op:v1', popup.window.HelperUtils.opContent(request));
  popup.close();
  const { storage } = r6Storage({ draft: { done: { R4: { t: Date.parse(request.createdAt), h, hv: 2, s: 'applied' } }, appliedOps: ['R4'], opResults: { R4: { status: 'applied', requestId: 'R4' } } }, data: { 'draftConflict:R4': regRecord('R4') } });
  const writes = countKeyWrites(storage, 'draftConflict:R4');
  const DS = await storeClient(storage);
  const result = await DS.submit(clone(request));
  await settle(storage);
  assert.equal(result.status, 'duplicate', `결과 ${result.status}`);
  assert.equal(writes.filter(value => value !== '<removed>').length, 0, '완료된 요청 재전송이 충돌 키를 씀');
});
for (const [label, value] of Object.entries({ NULL: null, FALSE: false, ZERO: 0, EMPTY: '' })) {
  test(`P2DE-B1R6-OWNER-KEY-PRESENT-${label} (A04): 값이 ${JSON.stringify(value)} 인 충돌 키도 점유 — 덮어쓰지 않고 거부, 원값 보존·구형 격리·Q1`, async () => {
    const { storage } = r6Storage({ data: { 'draftConflict:R2': value } });
    const DS = await storeClient(storage);
    const result = await DS.submit(r6Patch('R2'));
    await settle(storage);
    assert.equal(result.status, 'rejected', `결과 ${result.status}`);
    assert.equal(result.code, 'conflict-key-occupied');
    await assertPreservedLegacy(storage, 'R2', JSON.stringify(value), `값 ${label}`);
  });
}
for (const [label, value] of Object.entries({ OBJECT: {}, ARRAY: [1], STRING: 'x' })) {
  test(`P2DE-B1R6-OWNER-DAMAGED-TRUTHY [${label}] (A05): 손상 값 키는 점유 — 거부·원문 보관·원값 보존·Q1`, async () => {
    const { storage } = r6Storage({ data: { 'draftConflict:R5': value } });
    const DS = await storeClient(storage);
    const result = await DS.submit(r6Import('R5'));
    await settle(storage);
    assert.equal(result.status, 'rejected', `결과 ${result.status}`);
    assert.equal(rejectedOps(storage, 'R5').length, 1);
    await assertPreservedLegacy(storage, 'R5', JSON.stringify(value), `손상 ${label}`);
  });
}
test('P2DE-B1R6-OWNER-EXACT-PHASE1-RETRY-NO-REWRITE (A06): 진짜 선기록 뒤 중단 재처리는 효과 1회·충돌 키 쓰기 1회(재작성 없음)', async () => {
  const request = r6Patch('R8');
  const { storage, record } = await phase1Crash(request);
  const writes = countKeyWrites(storage, 'draftConflict:R8');
  await processOnce(storage);
  assert.equal(writes.length, 0, `재처리가 충돌 키를 다시 씀(${writes.length}회)`);
  assert.equal(JSON.stringify(storage.data['draftConflict:R8']), JSON.stringify(record));
  assert.equal(storage.data.draft.done?.R8?.s, 'applied');
  assert.ok(storage.data.draft.openConflicts?.R8);
  assert.equal(itemIn(storage).option, 'BOX', '충돌인데 값이 적용됨');
});
for (const [label, first, second] of [['PATCH-IMPORT', r6Patch('R9'), r6Import('R9')], ['IMPORT-PATCH', r6Import('R9'), r6Patch('R9')]]) {
  test(`P2DE-B1R6-OWNER-CROSS-${label} (A07): 같은 id 의 다른 요청 종류 선기록은 재처리로 인정하지 않고 거부, 기존 기록 바이트 불변`, async () => {
    const { storage, record } = await phase1Crash(first);
    await storage.set({ 'draftOp:R9': clone(second) });
    const writes = countKeyWrites(storage, 'draftConflict:R9');
    await processOnce(storage);
    assert.equal(storage.data.draft.done?.R9?.s, 'rejected', `결과 ${storage.data.draft.done?.R9?.s}`);
    assert.equal(writes.filter(value => value !== '<removed>' && value !== JSON.stringify(record)).length, 0, '기존 기록을 덮어씀');
    assert.equal(rejectedOps(storage, 'R9').length, 1);
  });
}
for (const [label, mutate] of Object.entries({
  SOURCE: op => ({ ...op, source: 'popup' }),
  CREATEDAT: op => ({ ...op, createdAt: '2026-11-18T02:00:00.000Z' }),
  ITEMS: op => ({ ...op, changes: [{ ...op.changes[0], item: withM({ option: '다른 값' }) }] }),
  BASEREV: op => ({ ...op, changes: [{ ...op.changes[0], baseRev: 1 }] })
})) {
  test(`P2DE-B1R6-OWNER-SAME-ID-TYPE-MUTATION-MATRIX [${label}] (A08): 같은 id·opType 이라도 요청 내용이 다르면 기존 선기록을 쓰지 않고 거부`, async () => {
    const request = r6Patch('RM');
    const { storage, record } = await phase1Crash(request);
    await storage.set({ 'draftOp:RM': mutate(clone(request)) });
    const writes = countKeyWrites(storage, 'draftConflict:RM');
    await processOnce(storage);
    assert.equal(storage.data.draft.done?.RM?.s, 'rejected', `결과 ${storage.data.draft.done?.RM?.s}`);
    assert.equal(writes.filter(value => value !== '<removed>' && value !== JSON.stringify(record)).length, 0, '기존 기록을 덮어씀');
  });
}
for (const marker of ['open', 'resolved']) {
  for (const [keyLabel, data] of Object.entries({ ABSENT: {}, NULL: { 'draftConflict:RK': null }, REGULAR: { 'draftConflict:RK': regRecord('RK', { v: 2, gen: 'g-rk', gen0: 'g-rk', createdSeq: 1, metaSchema: 1 }) } })) { // 세대가 이미 있어 이관 쓰기 없음 — 점유 판정만 본다
    test(`P2DE-B1R6-OWNER-MARKER-MATRIX [${marker}·${keyLabel}] (A09): 같은 id 표식이 있으면 키 상태와 무관하게 새 충돌 거부, 키 쓰기 없음`, async () => {
      const draft = marker === 'open' ? { openConflicts: { RK: { t: 1 } } } : { resolved: { RK: { r: 'r-old', at: 't' } } };
      const { storage } = r6Storage({ draft, data });
      const before = hasOwn(storage.data, 'draftConflict:RK') ? JSON.stringify(storage.data['draftConflict:RK']) : '<absent>';
      const writes = countKeyWrites(storage, 'draftConflict:RK');
      const DS = await storeClient(storage);
      const result = await DS.submit(r6Patch('RK'));
      await settle(storage);
      assert.equal(result.status, 'rejected', `결과 ${result.status}`);
      assert.equal(result.code, 'conflict-key-occupied');
      assert.equal(writes.filter(value => value !== '<removed>' && value !== before).length, 0, '충돌 키를 새 값으로 씀');
      if (keyLabel === 'NULL') assert.ok(hasOwn(storage.data, 'draftConflict:RK') && storage.data['draftConflict:RK'] === null, 'null 원값이 사라짐');
    });
  }
}
test('P2DE-B1R6-DONE-HV2-REPLAY-WITH-OCCUPIED-KEY (A10): hv:2 완료 기록이 있는 같은 요청 재전송은 duplicate, 점유 키 쓰기 없음', async () => {
  const request = r6Patch('RD');
  const popup = await openPopup(createStorage(), { ok: true, mall: 'G마켓', items: [] });
  const h = popup.window.HelperUtils.canonDigestSync('op:v1', popup.window.HelperUtils.opContent(request));
  popup.close();
  const { storage } = r6Storage({ draft: { done: { RD: { t: Date.parse(request.createdAt), h, hv: 2, s: 'applied', c: undefined } }, appliedOps: ['RD'] }, data: { 'draftConflict:RD': regRecord('RD') } });
  const original = JSON.stringify(storage.data['draftConflict:RD']);
  const writes = countKeyWrites(storage, 'draftConflict:RD');
  const DS = await storeClient(storage);
  assert.equal((await DS.submit(clone(request))).status, 'duplicate');
  await settle(storage);
  assert.equal(writes.filter(value => value !== '<removed>' && value !== original).length, 0);
});
test('P2DE-B1R6-DONE-NO-H-REPLAY-WITH-OCCUPIED-KEY (A10): hash 없는 완료 기록 + 점유 키 — 다른 내용 재전송은 검증 불가(unverified), 점유 키 쓰기 없음', async () => {
  const { storage } = r6Storage({ draft: { done: { RN: { t: 0, h: null, s: 'applied' } }, appliedOps: ['RN'] }, data: { 'draftConflict:RN': regRecord('RN') } });
  const original = JSON.stringify(storage.data['draftConflict:RN']);
  const writes = countKeyWrites(storage, 'draftConflict:RN');
  const DS = await storeClient(storage);
  const result = await DS.submit(r6Patch('RN'));
  await settle(storage);
  assert.equal(result.status, 'error', `결과 ${result.status}`);
  assert.equal(result.unverified, true);
  assert.equal(writes.filter(value => value !== '<removed>' && value !== original).length, 0);
});
test('P2DE-B1R6-OPKEY-SAME-ID-CONCURRENT-WRITERS (A11): 다른 창이 같은 requestId 로 요청 키를 덮으면 덮인 쪽은 재시도 가능한 오류(성공 표시 없음), 재시도는 새 requestId 로 적용되고 두 원문 모두 소실되지 않는다', async () => {
  const storage = createStorage(seedDraft([plain()]));
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  const DS = popup.window.DraftStore;
  const mine = collideOp('RX', '내 입력');
  const theirs = collideOp('RX', '다른 창 입력');
  storage.afterSet = value => {
    if (hasOwn(value, 'draftOp:RX') && value['draftOp:RX'].items[0].name === '내 입력') { storage.afterSet = null; storage.data['draftOp:RX'] = clone({ ...theirs, createdAt: new Date().toISOString() }); }
  };
  const first = await DS.submit(clone(mine));
  assert.equal(first.status, 'error', `덮인 요청 결과 ${first.status}`);
  assert.equal(first.code, 'request-overwritten');
  assert.equal(first.retryable, true);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  const retry = await DS.submit(clone(mine));
  await settle(storage);
  assert.equal(retry.status, 'applied', `재시도 결과 ${retry.status}`);
  assert.equal(retry.reissuedFrom, 'RX', '재시도가 새 requestId 로 바뀌지 않음');
  assert.notEqual(retry.requestId, 'RX');
  const names = storage.data.draft.items.map(item => item.name);
  assert.ok(names.includes('내 입력') && names.includes('다른 창 입력'), `두 원문 중 소실: ${names.join(',')}`);
  const again = await DS.submit(clone(mine));
  assert.equal(again.requestId, retry.requestId, '같은 원래 요청의 재시도가 같은 새 ID 로 이어지지 않음');
  assert.equal(again.status, 'duplicate');
  popup.close();
});
test('P2DE-B1R6-OWNER-EXACT-DUP-LOST-RESPONSE-CONTROL (A12): 정확한 중복 재전송의 응답 유실 회수는 duplicate, 효과 1회', async () => {
  const storage = createStorage();
  const DS0 = await storeClient(storage);
  const requestId = DS0.newRequestId();
  assert.equal((await DS0.submit(collideOp(requestId, '같은 내용'))).status, 'applied');
  const { DS } = await popupWithLostResponse(storage);
  const lost = await DS.submit(collideOp(requestId, '같은 내용'));
  assert.equal(lost.status, 'duplicate');
  assert.equal(storage.data.draft.items.filter(item => item.name === '같은 내용').length, 1);
});

// ---- B. 구형 기록 감지·격리 ----------------------------------------------------------------------------
test('P2DE-B1R6-LEGACY-ORIGINAL-NO-OPEN-FIELD-CONTROL (B01): 열린 목록 필드가 없는 draft 의 구형 원본 — 보존·사본 1·표식 1·Q1 1', async () => {
  const storage = createStorage({ draft: { items: [r6Current()], updatedAt: '2026-11-18T00:00:00.000Z', seq: 3, revs: { a: 3 } }, 'draftConflict:L1': r3Record() });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  await processOnce(storage);
  await assertPreservedLegacy(storage, 'L1', original, '열린 목록 없음');
});
test('P2DE-B1R6-LEGACY-ORIGINAL-EMPTY-OPEN (B02): openConflicts:{} 인 표식 없는 구형 원본 — 일반 검토로 옮기지 않고 원본 보존·legacy 사본·표식·Q1', async () => {
  const { storage } = r6Storage({ data: { 'draftConflict:L1': r3Record() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  await processOnce(storage);
  await assertPreservedLegacy(storage, 'L1', original, '빈 열린 목록');
});
test('P2DE-B1R6-LEGACY-COPY-ONLY-REPAIR (B03): 표식·원본 없이 legacy 사본만 — 처리 전에도 Q1, 처리하면 표식만 복구(사본 불변)', async () => {
  const { storage } = r6Storage({ data: { 'draftConflictReview:L1': r3Envelope() } });
  const copyBefore = JSON.stringify(storage.data['draftConflictReview:L1']);
  assert.ok(await listCount(storage) >= 1, '처리 전 Q1 목록 0건');
  await processOnce(storage);
  assert.ok(storage.data.draft.openLegacyReviews?.L1, '표식이 복구되지 않음');
  assert.equal(JSON.stringify(storage.data['draftConflictReview:L1']), copyBefore);
  assert.equal(storage.keys('draftConflictReview:').length, 1);
  assert.equal(await listCount(storage), 1);
});
test('P2DE-B1R6-LEGACY-ORIGINAL-COPY-NO-MARKER (B04): 원본+사본, 표식 없음 — 둘 다 보존, 표식만 복구, 사본 추가 없음', async () => {
  const { storage } = r6Storage({ data: { 'draftConflict:L1': r3Record(), 'draftConflictReview:L1': r3Envelope() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  await processOnce(storage);
  await assertPreservedLegacy(storage, 'L1', original, '원본+사본');
});
test('P2DE-B1R6-LEGACY-COMPLETE-REPEAT-CONTROL (B05): 원본+사본+표식 반복 처리·재시작 — 셋 다 불변, 중복 없음, Q1 1', async () => {
  const { storage } = r6Storage({ draft: { openLegacyReviews: { L1: { t: 1, at: 't' } } }, data: { 'draftConflict:L1': r3Record(), 'draftConflictReview:L1': r3Envelope() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  for (let n = 0; n < 3; n++) { storage.worker?.kill(); await processOnce(storage); }
  await assertPreservedLegacy(storage, 'L1', original, '반복');
  assert.deepEqual(clone(storage.data.draft.openLegacyReviews.L1), { t: 1, at: 't' }, '표식이 바뀜');
});
test('P2DE-B1R6-LEGACY-ID-MISMATCH-PRESERVE (B06): ID 불일치 사본은 표식 복구 때 고르지 않고 보존, 적용·종결 금지, Q1', async () => {
  const { storage, current } = r6Storage({ data: { 'draftConflictReview:L1': r3Envelope(r3Record({ id: 'OTHER' })) } });
  const before = reviewSnapshot(storage);
  await processOnce(storage);
  assert.ok(storage.data.draft.openLegacyReviews?.L1);
  const DS = await storeClient(storage);
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'L1', choices: { all: 'incoming' } });
  await settle(storage);
  assert.ok(!['applied', 'duplicate'].includes(result.status));
  assert.deepEqual(reviewSnapshot(storage), before);
  assert.deepEqual(clone(itemIn(storage)), clone(current));
  const [entry] = await DS.listConflicts();
  assert.equal(entry.legacyState, 'mismatch');
});
test('P2DE-B1R6-LEGACY-DUPLICATE-REPAIR-NO-CHOICE (B07): 같은 id 사본 2개·표식 없음 — 표식 1개만 복구, 사본 2개 그대로, 새 사본 없음', async () => {
  const { storage } = r6Storage({ data: { 'draftConflictReview:L1': r3Envelope(), 'draftConflictReview:L1:2': r3Envelope(r3Record({ local: { items: [plain({ option: 'NEW' })] } })) } });
  const before = reviewSnapshot(storage);
  await processOnce(storage);
  assert.ok(storage.data.draft.openLegacyReviews?.L1);
  assert.deepEqual(reviewSnapshot(storage), before);
  const [entry] = await (await storeClient(storage)).listConflicts();
  assert.equal(entry.legacyState, 'duplicate');
});
test('P2DE-B1R6-LEGACY-PARTIAL-DAMAGED-MARKER-REPAIR (B08): 부분 손상 사본의 표식 복구는 손상을 정합으로 바꾸지 않음', async () => {
  const record = r3Record(); delete record.base;
  const { storage } = r6Storage({ data: { 'draftConflictReview:L1': r3Envelope(record) } });
  await processOnce(storage);
  const [entry] = await (await storeClient(storage)).listConflicts();
  assert.equal(entry.legacyState, 'damaged');
  assert.ok(entry.recoveryNeeded);
});
test('P2DE-B1R6-LEGACY-ISOLATE-FAIL-AFTER-COPY (B09): 격리의 사본·표식은 한 번에 — 표식(draft) 쓰기 실패 시 사본만 남는 중간 상태 없음, 원본·Q1 유지, 재처리로 사본 1·표식 1', async () => {
  const { storage } = r6Storage({ draft: { openConflicts: { L1: { t: 1 } } }, data: { 'draftConflict:L1': r3Record() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  let failed = false;
  let atFailure = null; // B①-R6(사용자 승인 2026-11-18): 검증 시점을 실패 주입 순간으로 — worker 시작 시 자동 처리 회차가 뒤이어 격리를 완성하므로
  storage.failWhen = value => {
    if (!failed && value.draft?.openLegacyReviews?.L1) { failed = true; atFailure = clone(storage.data); return true; }
    return false;
  };
  await processOnce(storage);
  storage.failWhen = null;
  assert.ok(failed, '전제: 표식 쓰기 실패 주입');
  const copiesAtFailure = Object.values(atFailure).filter(entry => entry?.conflictId === 'L1' && entry?.kind === 'legacy-p1r2').length;
  const markerAtFailure = Boolean(atFailure.draft?.openLegacyReviews?.L1);
  assert.equal(markerAtFailure, copiesAtFailure === 1, '실패 순간 사본과 표식 중 하나만 반영됨(원자성 위반)');
  assert.equal(copiesAtFailure, 0, '실패 순간 실패한 묶음의 사본이 남음');
  assert.equal(markerAtFailure, false, '실패 순간 표식이 남음');
  assert.equal(JSON.stringify(atFailure['draftConflict:L1']), original, '실패 순간 원본 바이트가 바뀜');
  assert.ok(await listCount(createStorage(clone(atFailure))) >= 1, '실패 순간 상태에서 Q1 0건');
  assert.equal(Boolean(storage.data.draft.openLegacyReviews?.L1), legacyCopies(storage, 'L1').length === 1, '사본과 표식 중 하나만 반영됨(원자성 위반)');
  assert.equal(JSON.stringify(storage.data['draftConflict:L1']), original);
  assert.ok(await listCount(storage) >= 1, '중간 상태에서 Q1 0건');
  await processOnce(storage);
  await assertPreservedLegacy(storage, 'L1', original, '재처리 뒤');
});
test('P2DE-B1R6-LEGACY-ISOLATE-FAIL-COPY-WRITE (B10): 사본 쓰기 실패 — 원본·열린 표식 불변, Q1 유지, 다음 처리에서 1회 완성', async () => {
  const { storage } = r6Storage({ draft: { openConflicts: { L1: { t: 1 } } }, data: { 'draftConflict:L1': r3Record() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  let failed = false;
  storage.failWhen = value => { if (!failed && Object.keys(value).some(key => key.startsWith('draftConflictReview:'))) { failed = true; return true; } return false; };
  await processOnce(storage);
  storage.failWhen = null;
  assert.ok(failed);
  assert.equal(JSON.stringify(storage.data['draftConflict:L1']), original);
  assert.ok(await listCount(storage) >= 1);
  await processOnce(storage);
  await assertPreservedLegacy(storage, 'L1', original, '재처리 뒤');
});
test('P2DE-B1R6-LEGACY-COPY-CANONICAL-EQUALITY (B11): 키 순서만 다른 같은 내용의 사본이 있으면 새 사본을 만들지 않는다', async () => {
  const record = r3Record();
  const reordered = Object.fromEntries(Object.entries(record).reverse());
  const { storage } = r6Storage({ draft: { openConflicts: { L1: { t: 1 } } }, data: { 'draftConflict:L1': record, 'draftConflictReview:L1': r3Envelope(reordered) } });
  await processOnce(storage);
  assert.equal(storage.keys('draftConflictReview:').length, 1, `사본 ${storage.keys('draftConflictReview:').length}개(중복)`);
  assert.ok(storage.data.draft.openLegacyReviews?.L1);
});
for (const [label, value] of Object.entries({ NULL: null, FALSE: false, ZERO: 0, EMPTY: '' })) {
  test(`P2DE-B1R6-LEGACY-FALSY-ORIGINAL-MATRIX [${label}] (B12): 값이 ${JSON.stringify(value)} 인 원본 키 — 보존·구형 격리·Q1`, async () => {
    const { storage } = r6Storage({ data: { 'draftConflict:L1': value } });
    assert.ok(await listCount(storage) >= 1, '처리 전 Q1 0건');
    await processOnce(storage);
    await assertPreservedLegacy(storage, 'L1', JSON.stringify(value), `falsy ${label}`);
  });
}
for (const [label, container] of Object.entries({ ARRAY: ['L1'], STRING: 'L1' })) {
  test(`P2DE-B1R6-Q1-CORRUPT-OPEN-LEGACY-CONTAINER [${label}] (B13·D10): openLegacyReviews 컨테이너 손상 — 쓰기 중단(blocked corrupt-container), 원값·요청 보존, Q1`, async () => {
    const { storage } = r6Storage({ draft: { openLegacyReviews: container }, data: { 'draftConflictReview:L1': r3Envelope() } });
    const draftBefore = JSON.stringify(storage.data.draft);
    assert.ok(await listCount(storage) >= 1, '손상 컨테이너인데 Q1 0건');
    await storage.set({ 'draftOp:r1-pend': { type: 'import', source: 'popup', requestId: 'r1-pend', createdAt: new Date().toISOString(), mall: '직접 추가', baseSeq: 3, items: [plain({ id: 'z', name: '대기 요청' })] } });
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await sleep(200);
    assert.equal(JSON.stringify(storage.data.draft), draftBefore, 'draft 가 바뀜(손상 컨테이너 덮어쓰기·재구성)');
    assert.ok(storage.data['draftOp:r1-pend'], '대기 요청이 사라짐');
    const status = await (await storeClient(storage)).queueStatus();
    assert.equal(status.state, 'blocked');
    assert.equal(status.kind, 'corrupt-container');
    assert.ok(await listCount(storage) >= 1);
  });
}

// ---- C. 데이터 보존 ----------------------------------------------------------------------------------
test('P2DE-B1R6-REJECT-FAIL-AFTER-QUARANTINE (C01): 원문 보관 뒤 종결 draft 쓰기 실패 → 재시도 — 원문 1·종결 1·원본·품목 불변', async () => {
  const { storage, current } = r6Storage({ draft: { openLegacyReviews: { L1: { t: 1, at: 't' } } }, data: { 'draftConflict:L1': r3Record() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  let failed = false;
  storage.failWhen = value => { if (!failed && value.draft?.done?.L1) { failed = true; return true; } return false; };
  const DS = await storeClient(storage);
  await DS.submit(r6Patch('L1'), { timeout: 300 });
  storage.failWhen = null;
  await processOnce(storage);
  assert.ok(failed);
  assert.equal(storage.data.draft.done?.L1?.e, 'conflict-key-occupied');
  assert.equal(rejectedOps(storage, 'L1').length, 1);
  assert.equal(JSON.stringify(storage.data['draftConflict:L1']), original);
  assert.deepEqual(clone(itemIn(storage)), clone(current));
});
test('P2DE-B1R6-REJECT-QUARANTINE-QUOTA (C02): 원문 보관 쓰기가 계속 실패하면 요청 키 유지·blocked, 원본 불변, 입력 유실 없음', async () => {
  const { storage } = r6Storage({ draft: { openLegacyReviews: { L1: { t: 1, at: 't' } } }, data: { 'draftConflict:L1': r3Record() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  storage.failWhen = value => Object.keys(value).some(key => key.startsWith('draftOpRejected:'));
  const DS = await storeClient(storage);
  await DS.submit(r6Patch('L1'), { timeout: 300 });
  assert.ok(await waitFor(async () => (await DS.queueStatus()).state === 'blocked', 15000), 'blocked 안내 없음');
  assert.ok(storage.data['draftOp:L1'], '요청 키(입력)가 사라짐');
  assert.equal(storage.data.draft.done?.L1, undefined);
  assert.equal(JSON.stringify(storage.data['draftConflict:L1']), original);
  storage.failWhen = null;
});
test('P2DE-B1R6-LEGACY-FOREIGN-PRESERVE-ALL-FIELDS (C03): 표식 없는 구형 원본 + 같은 id 새 요청 — 원본 키·사용자 local 값·현재 식별 메타데이터 보존, 표식·Q1', async () => {
  const { storage, current } = r6Storage({ data: { 'draftConflict:L1': r3Record() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  const DS = await storeClient(storage);
  assert.equal((await DS.submit(r6Patch('L1'))).status, 'rejected');
  await settle(storage);
  await assertPreservedLegacy(storage, 'L1', original, '표식 없는 구형');
  assert.equal(JSON.parse(original).local.items[0].option, 'SET');
  assert.deepEqual(clone(itemIn(storage)), clone(current));
  await excelBlocked(storage, 'C03');
});
test('P2DE-B1R6-REJECT-PRESERVES-USER-AND-META-CONTROL (C04): 표식 있는 구형 + 같은 id 가져오기 거부 — 품목·메타·원문 불변', async () => {
  const { storage, current } = r6Storage({ draft: { openLegacyReviews: { L1: { t: 1, at: 't' } } }, data: { 'draftConflict:L1': r3Record() } });
  const DS = await storeClient(storage);
  const request = r6Import('L1');
  assert.equal((await DS.submit(clone(request))).status, 'rejected');
  await settle(storage);
  assert.deepEqual(clone(itemIn(storage)), clone(current));
  assert.deepEqual(clone(rejectedOps(storage, 'L1')[0].op.items), clone(request.items));
});
test('P2DE-B1R6-OCCUPIED-QUARANTINE-BUDGET-200-QUOTA (C05): 보관 원문이 200건이어도 점유 거부 원문은 보관하고 기존 원문을 지우지 않는다', async () => {
  const seeded = {};
  for (let n = 0; n < 200; n++) seeded[`draftOpRejected:seed-${n}`] = { op: { requestId: `seed-${n}` }, kind: 'conflicting-duplicate', reason: '기존 보관', at: 't' };
  const { storage } = r6Storage({ draft: { openLegacyReviews: { L1: { t: 1, at: 't' } } }, data: { 'draftConflict:L1': r3Record(), ...seeded } });
  const DS = await storeClient(storage);
  assert.equal((await DS.submit(r6Patch('L1'))).status, 'rejected');
  await settle(storage);
  assert.equal(rejectedOps(storage, 'L1').length, 1, '점유 거부 원문이 보관되지 않음');
  for (let n = 0; n < 200; n++) assert.equal(storage.data[`draftOpRejected:seed-${n}`]?.reason, '기존 보관');
});
test('P2DE-B1R6-MIXED-LEGACY-ITEMIZED-SAME-ID (C06): 같은 id 가 일반 열린 충돌·구형 표식 양쪽에 있으면 병합·대체 없이 보존, 해결 거부, Q1', async () => {
  const { storage, current } = r6Storage({ draft: { openConflicts: { L1: { t: 1 } }, openLegacyReviews: { L1: { t: 1, at: 't' } } }, data: { 'draftConflict:L1': regRecord('L1'), 'draftConflictReview:L1': r3Envelope() } });
  const before = storeSnapshot(storage, ['draftConflict:', 'draftConflictReview:']);
  const DS = await storeClient(storage);
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'L1', choices: { a: 'incoming' } });
  await settle(storage);
  assert.ok(!['applied', 'duplicate'].includes(result.status), `해결됨: ${result.status}`);
  assert.deepEqual(storeSnapshot(storage, ['draftConflict:', 'draftConflictReview:']), before);
  assert.deepEqual(clone(itemIn(storage)), clone(current));
  assert.ok((await DS.listConflicts()).some(entry => entry.id === 'L1' && entry.recoveryNeeded));
});
test('P2DE-B1R6-STALE-REFRESH-EXTERNAL-CHANGE (C07, 범위 확인): stale 갱신 쓰기는 해결 대상인 열린 정상 기록 키에만 일어나고 다른 키(구형 원본)는 건드리지 않는다', async () => {
  const c = await conflictCase({ second: withM({ option: 'SET' }) });
  await c.storage.set({ 'draftConflict:L9': r3Record({ id: 'L9' }) });
  const legacyBefore = JSON.stringify(c.storage.data['draftConflict:L9']);
  await patch(c.DS, c.storage, { id: 'a', item: withM({ option: 'BOX2' }), baseRev: c.storage.data.draft.revs.a });
  assert.equal((await resolve(c.DS, c.storage, c.conflictId, { a: 'incoming' })).status, 'stale');
  assert.equal(JSON.stringify(c.storage.data['draftConflict:L9']), legacyBefore, '다른 키가 바뀜');
});
test('P2DE-B1R6-ENSURE-GEN-OWNERSHIP-AND-RACE (C08): 세대 이관은 정상 기록에만 — 판별 불능 열린 기록은 쓰지 않고 구형 격리·Q1', async () => {
  const bad = regRecord('X2', { requestId: 'OTHER' });
  const { storage } = r6Storage({ draft: { openConflicts: { X1: { t: 1 }, X2: { t: 2 } } }, data: { 'draftConflict:X1': regRecord('X1'), 'draftConflict:X2': bad } });
  const badJson = JSON.stringify(bad);
  await processOnce(storage);
  assert.equal(typeof storage.data['draftConflict:X1'].gen, 'string', '정상 기록 세대 이관 안 됨');
  await assertPreservedLegacy(storage, 'X2', badJson, '판별 불능 열린 기록');
});

// ---- D. Q1 Excel 차단 --------------------------------------------------------------------------------
test('P2DE-B1R6-Q1-LEGACY-ORIGINAL-EMPTY-OPEN (D01): 표식 없는 구형 원본(빈 열린 목록) — 처리 전·후 모두 Q1, Excel 차단', async () => {
  const { storage } = r6Storage({ data: { 'draftConflict:L1': r3Record() } });
  assert.ok(await listCount(storage) >= 1, '처리 전 Q1 0건');
  await processOnce(storage);
  assert.equal(await listCount(storage), 1);
  await excelBlocked(storage, 'D01');
});
test('P2DE-B1R6-Q1-LEGACY-COPY-WITHOUT-MARKER (D02): 표식 없는 legacy 사본만 — 조정자 처리 전 편집기 Excel 차단', async () => {
  const { storage } = r6Storage({ data: { 'draftConflictReview:L1': r3Envelope() } });
  assert.ok(await listCount(storage) >= 1);
  await excelBlocked(storage, 'D02');
});
test('P2DE-B1R6-Q1-LEGACY-MARKER-ONLY-CONTROL (D03): 표식만 — missing·recoveryNeeded 1건', async () => {
  const { storage } = r6Storage({ draft: { openLegacyReviews: { L1: { t: 1, at: 't' } } } });
  const list = await (await storeClient(storage)).listConflicts();
  assert.equal(list.length, 1);
  assert.ok(list[0].missing && list[0].recoveryNeeded);
});
test('P2DE-B1R6-Q1-ISOLATE-INTERRUPT-BETWEEN-COPY-MARKER (D04): 원본+사본만 남고 표식이 없는 중단 상태 — 조정자 처리 전에도 Q1', async () => {
  const { storage } = r6Storage({ data: { 'draftConflict:L1': r3Record(), 'draftConflictReview:L1': r3Envelope() } });
  const list = await (await storeClient(storage)).listConflicts();
  assert.equal(list.filter(entry => entry.id === 'L1').length, 1, `L1 항목 ${list.filter(entry => entry.id === 'L1').length}건`);
  assert.ok(list[0].recoveryNeeded);
  await excelBlocked(storage, 'D04');
});
test('P2DE-B1R6-Q1-DIRECT-RESOLVE-UNMARKED-LEGACY (D05): 표식 없는 구형 원본에 직접 해결 요청 — 원본 보존·구형 격리·영속 거부·Q1', async () => {
  const { storage, current } = r6Storage({ data: { 'draftConflict:L1': r3Record() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  const DS = await storeClient(storage);
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'L1', choices: { all: 'current' } });
  await settle(storage);
  assert.ok(!['applied', 'duplicate'].includes(result.status), `결과 ${result.status}`);
  assert.equal(storage.data.draft.done?.[result.requestId]?.s, 'invalid', '영속 종결 아님');
  await assertPreservedLegacy(storage, 'L1', original, '직접 해결');
  assert.deepEqual(clone(itemIn(storage)), clone(current));
});
test('P2DE-B1R6-Q1-LEGACY-WITH-RESOLVED-EVIDENCE (D06): 해결 증거(resolved)가 있어도 구형 원본은 보존·Q1', async () => {
  const { storage } = r6Storage({ draft: { resolved: { L1: { r: 'r-old', at: 't' } } }, data: { 'draftConflict:L1': r3Record() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  await processOnce(storage);
  await assertPreservedLegacy(storage, 'L1', original, '해결 증거');
});
test('P2DE-B1R6-Q1-DONE-C-CLEANUP-LEGACY (D07): done[R].c 정리 재전송이 구형 원본을 지우지 않는다', async () => {
  const request = { type: 'resolve', source: 'editor', requestId: 'RC', createdAt: '2026-11-18T01:00:00.000Z', conflictId: 'L1', choices: { all: 'current' } };
  const popup = await openPopup(createStorage(), { ok: true, mall: 'G마켓', items: [] });
  const h = popup.window.HelperUtils.canonDigestSync('op:v1', popup.window.HelperUtils.opContent(request));
  popup.close();
  const { storage } = r6Storage({ draft: { done: { RC: { t: Date.parse(request.createdAt), h, hv: 2, s: 'applied', c: 'L1' } }, appliedOps: ['RC'] }, data: { 'draftConflict:L1': r3Record() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  const DS = await storeClient(storage);
  await DS.submit(clone(request));
  await settle(storage);
  await processOnce(storage);
  await assertPreservedLegacy(storage, 'L1', original, 'done.c 정리');
});
test('P2DE-B1R6-Q1-FOREIGN-RESTART-REPAIR (D08): 표식 없는 구형 원본 — 재시작·반복 감지에도 사본 1·표식 1·Q1 1', async () => {
  const { storage } = r6Storage({ data: { 'draftConflict:L1': r3Record() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  for (let n = 0; n < 3; n++) { storage.worker?.kill(); await processOnce(storage); }
  await assertPreservedLegacy(storage, 'L1', original, '재시작 반복');
});
// OBJECT: 평범한 객체가 아닌 손상 값(저장소 JSON 에서는 배열·문자열 등으로만 나타난다)
for (const [label, container] of Object.entries({ ARRAY: [], OBJECT: 'corrupt' })) {
  test(`P2DE-B1R6-Q1-CORRUPT-OPEN-CONFLICTS-${label} (D09): openConflicts 컨테이너 손상 — 쓰기 중단(blocked corrupt-container), 원본·원값 보존, Q1`, async () => {
    const { storage } = r6Storage({ draft: { openConflicts: container }, data: { 'draftConflict:L1': r3Record() } });
    const draftBefore = JSON.stringify(storage.data.draft);
    const original = JSON.stringify(storage.data['draftConflict:L1']);
    assert.ok(await listCount(storage) >= 1, '손상 컨테이너인데 Q1 0건');
    await storage.set({ 'draftOp:r1-pend': { type: 'import', source: 'popup', requestId: 'r1-pend', createdAt: new Date().toISOString(), mall: '직접 추가', baseSeq: 3, items: [plain({ id: 'z', name: '대기 요청' })] } });
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await sleep(200);
    assert.equal(JSON.stringify(storage.data.draft), draftBefore, 'draft 가 바뀜');
    assert.equal(JSON.stringify(storage.data['draftConflict:L1']), original);
    assert.ok(storage.data['draftOp:r1-pend']);
    assert.equal((await (await storeClient(storage)).queueStatus()).kind, 'corrupt-container');
    await excelBlocked(storage, `D09 ${label}`);
  });
}
test('P2DE-B1R6-Q1-LEGACY-MARKER-BEATS-RESOLVED-CONTROL (D11): 표식과 해결 증거가 함께 있으면 표식 우선 — 원본·Q1 유지', async () => {
  const { storage } = r6Storage({ draft: { resolved: { L1: { r: 'r-old', at: 't' } }, openLegacyReviews: { L1: { t: 1, at: 't' } } }, data: { 'draftConflict:L1': r3Record(), 'draftConflictReview:L1': r3Envelope() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  await processOnce(storage);
  await assertPreservedLegacy(storage, 'L1', original, '표식+해결 증거');
});
test('P2DE-B1R6-Q1-DIRECT-REQUEST-MARKED-LEGACY-CONTROL (D12): 표식 있는 구형 + 같은 id 편집 요청 — 거부·원문 보관·Q1', async () => {
  const { storage } = r6Storage({ draft: { openLegacyReviews: { L1: { t: 1, at: 't' } } }, data: { 'draftConflict:L1': r3Record(), 'draftConflictReview:L1': r3Envelope() } });
  const original = JSON.stringify(storage.data['draftConflict:L1']);
  const DS = await storeClient(storage);
  assert.equal((await DS.submit(r6Patch('L1'))).status, 'rejected');
  await settle(storage);
  assert.equal(rejectedOps(storage, 'L1').length, 1);
  await assertPreservedLegacy(storage, 'L1', original, '표식 있는 구형');
  await excelBlocked(storage, 'D12');
});

// ---- D-3 엄격 판별 반례(사용자 지정): 필수 구조가 어긋난 itemized 기록은 정상 기록으로 자동 처리하지 않는다 ------------------
const STRICT_CASES = {
  'NO-OPTYPE': rec => { delete rec.opType; },
  'BAD-OPTYPE': rec => { rec.opType = 'resolve'; },
  'NO-REQUESTID': rec => { delete rec.requestId; },
  'REQUESTID-MISMATCH': rec => { rec.requestId = 'OTHER'; },
  'EMPTY-ITEMS': rec => { rec.items = []; },
  'BROKEN-ITEMS': rec => { rec.items = 'broken'; },
  'BAD-ITEMID': rec => { rec.items[0].itemId = ''; },
  'BAD-KIND': rec => { rec.items[0].kind = 'weird'; }
};
for (const [label, damage] of Object.entries(STRICT_CASES)) {
  test(`P2DE-B1R6-STRICT-${label}: 필수 구조가 어긋난 충돌 기록(${label})은 정상 고아 기록 규칙을 타지 않고 원본 보존·구형 격리·recoveryNeeded·Q1`, async () => {
    const record = regRecord('S1');
    damage(record);
    const { storage } = r6Storage({ draft: { resolved: { S1: { r: 'r-old', at: 't' } } }, data: { 'draftConflict:S1': record } });
    const original = JSON.stringify(record);
    assert.ok(await listCount(storage) >= 1, '처리 전 Q1 0건');
    await processOnce(storage);
    await assertPreservedLegacy(storage, 'S1', original, label);
  });
}
test('P2DE-B1R6-STRICT-OPEN-RESOLVE-REFUSED: 열린 충돌이지만 필수 구조가 어긋난 기록에 대한 해결 요청은 적용하지 않고 원본 보존·Q1', async () => {
  const record = regRecord('S2'); delete record.opType;
  const { storage, current } = r6Storage({ draft: { openConflicts: { S2: { t: 1 } } }, data: { 'draftConflict:S2': record } });
  const original = JSON.stringify(record);
  const DS = await storeClient(storage);
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'S2', choices: { a: 'incoming' } });
  await settle(storage);
  assert.ok(!['applied', 'duplicate'].includes(result.status), `해결됨: ${result.status}`);
  assert.deepEqual(clone(itemIn(storage)), clone(current));
  await assertPreservedLegacy(storage, 'S2', original, '열린 판별 불능 기록');
});

// ---- B①-R6 (c) 1단계 표지(phase1)·C안·요청 ID 규칙 (사용자 결정 2026-11-18, 계약 §14-7-13 D-1·D-4) -----------------------
async function opHash(op) {
  const popup = await openPopup(createStorage(), { ok: true, mall: 'G마켓', items: [] });
  const h = popup.window.HelperUtils.canonDigestSync('op:v1', popup.window.HelperUtils.opContent(op));
  popup.close();
  return h;
}
// 1단계 뒤 중단 상태에서 같은 id 의 다른 원문으로 대기 요청 키를 바꿔 처리 → 기존 기록 재사용 금지(거부), 기존 바이트 불변
async function assertNoReuseForDifferentRequest(original, mutated, label) {
  const { storage, record } = await phase1Crash(original);
  const id = original.requestId;
  storage.data[`draftOp:${id}`] = clone(mutated);
  const writes = countKeyWrites(storage, `draftConflict:${id}`);
  await processOnce(storage);
  assert.equal(storage.data.draft.done?.[id]?.s, 'rejected', `${label}: ${storage.data.draft.done?.[id]?.s}(다른 요청을 기존 기록의 생성 요청으로 간주)`);
  assert.equal(storage.data.draft.done?.[id]?.e, 'conflict-key-occupied');
  assert.equal(writes.filter(value => value !== '<removed>' && value !== JSON.stringify(record)).length, 0, `${label}: 기존 기록을 덮어씀`);
  assert.ok(!storage.data.draft.openConflicts?.[id], `${label}: 다른 요청으로 충돌이 열림`);
  assert.equal(rejectedOps(storage, id).length, 1, `${label}: 새 요청 원문 보관 없음`);
  return storage;
}
test('P2DE-B1R6-PHASE1-DIFFERENT-APPLIED-CHANGE: 충돌 항목은 같고 바로 적용되는 변경만 다른 같은 id 요청은 기존 기록을 재사용하지 않는다(변경 미적용)', async () => {
  const base = changes => ({ ...r6Patch('RP'), changes });
  const storage = await assertNoReuseForDifferentRequest(
    base([{ id: 'a', item: withM({ option: '사용자 입력 규격' }), baseRev: 0 }, { id: 'b', item: plain({ id: 'b', name: '원래 요청이 바꾼 b' }), baseRev: null }]),
    base([{ id: 'a', item: withM({ option: '사용자 입력 규격' }), baseRev: 0 }, { id: 'b', item: plain({ id: 'b', name: '변형 요청이 바꾼 b' }), baseRev: null }]), '바로 적용 변경 차이');
  assert.ok(!storage.data.draft.items.some(item => item.name === '변형 요청이 바꾼 b'), '변형 요청의 변경이 적용됨');
});
test('P2DE-B1R6-PHASE1-DIFFERENT-IMPORT-ITEMS: 충돌 항목은 같고 가져온 품목만 다른 같은 id 가져오기는 기존 기록을 재사용하지 않는다(새 품목 미추가)', async () => {
  const imp = items => ({ ...r6Import('RI'), items });
  const storage = await assertNoReuseForDifferentRequest(imp([plain({ id: 'n1', name: '원래 장바구니 상품' })]), imp([plain({ id: 'n2', name: '변형 장바구니 상품' })]), '가져온 품목 차이');
  assert.ok(!storage.data.draft.items.some(item => item.name === '변형 장바구니 상품'), '변형 요청의 품목이 추가됨');
});
test('P2DE-B1R6-PHASE1-WRITTEN-ATOMIC: 1단계 기록은 충돌 기록과 대기 요청 키의 phase1 표지(hv:2, 생성 원문 hash)를 한 번에 쓴다', async () => {
  const request = r6Patch('RA');
  const { storage, record } = await phase1Crash(request);
  const pending = storage.data['draftOp:RA'];
  assert.deepEqual(clone(pending?.phase1), { hv: 2, h: await opHash(request) }, `표지: ${JSON.stringify(pending?.phase1)}`);
  assert.equal(record.requestId, 'RA');
});
for (const [label, mutate] of Object.entries({
  MISSING: op => { delete op.phase1; },
  HASH: op => { op.phase1 = { hv: 2, h: 's256:0000000000000000000000000000000000000000000' }; },
  DAMAGED: op => { op.phase1 = 'broken'; },
  HV: op => { op.phase1 = { ...op.phase1, hv: 1 }; }
})) {
  test(`P2DE-B1R6-PHASE1-${label}: phase1 표지가 ${label === 'MISSING' ? '없으면' : label === 'HASH' ? '원문 hash 와 다르면' : '손상되면'} 기존 충돌 기록을 재사용하지 않고 거부 — 기록 바이트·원문·사용자 데이터 보존`, async () => {
    const request = r6Patch('RF');
    const { storage, record, current } = await phase1Crash(request);
    const pending = clone(storage.data['draftOp:RF']);
    mutate(pending);
    storage.data['draftOp:RF'] = pending;
    const writes = countKeyWrites(storage, 'draftConflict:RF');
    await processOnce(storage);
    assert.equal(storage.data.draft.done?.RF?.s, 'rejected', `결과 ${storage.data.draft.done?.RF?.s}`);
    assert.equal(writes.filter(value => value !== '<removed>' && value !== JSON.stringify(record)).length, 0);
    assert.equal(rejectedOps(storage, 'RF').length, 1, '원문 보관 없음');
    assert.deepEqual(clone(rejectedOps(storage, 'RF')[0].op.changes), clone(request.changes));
    assert.deepEqual(clone(itemIn(storage)), clone(current));
  });
}
test('P2DE-B1R6-PHASE1-RESTART: 1단계 저장 성공 뒤 service worker 재시작 — 표지로 같은 요청임을 확인해 기록을 다시 쓰지 않고(쓰기 0) 효과 1회', async () => {
  const request = r6Patch('RR');
  const { storage, record } = await phase1Crash(request);
  assert.ok(storage.data['draftOp:RR']?.phase1, '전제: 표지 기록');
  const writes = countKeyWrites(storage, 'draftConflict:RR');
  storage.worker?.kill();
  await processOnce(storage);
  await processOnce(storage);
  assert.equal(writes.length, 0, `재시작 뒤 충돌 키 쓰기 ${writes.length}회`);
  assert.equal(JSON.stringify(storage.data['draftConflict:RR']), JSON.stringify(record));
  assert.equal(storage.data.draft.done?.RR?.s, 'applied');
  assert.equal(storage.data.draft.appliedOps.filter(id => id === 'RR').length, 1);
});
test('P2DE-B1R6-PHASE1-WRITE-FAIL-NO-PARTIAL: 1단계 저장이 실패하면 충돌 기록과 표지가 함께 없고, 재처리로 한 번에 기록된다', async () => {
  const { storage } = r6Storage();
  let failed = false;
  let atFailure = null;
  storage.failWhen = value => { if (!failed && hasOwn(value, 'draftConflict:RW')) { failed = true; atFailure = clone(storage.data); return true; } return false; };
  const DS = await storeClient(storage);
  await DS.submit(r6Patch('RW'), { timeout: 300 });
  storage.failWhen = null;
  await processOnce(storage);
  assert.ok(failed, '전제: 1단계 저장 실패 주입');
  assert.ok(!hasOwn(atFailure, 'draftConflict:RW'), '실패 순간 충돌 기록이 남음');
  assert.ok(!atFailure['draftOp:RW']?.phase1, '실패 순간 표지만 남음(부분 반영)');
  assert.equal(storage.data.draft.done?.RW?.s, 'applied');
  assert.ok(storage.data.draft.openConflicts?.RW);
});
test('P2DE-B1R6-PHASE1-SAME-ID-OTHER-REQUEST-AFTER-PHASE1: 1단계 뒤 같은 id 의 다른 내용 제출은 기존 대기 원문(표지 포함)을 덮지 않고 재시도 가능 오류, 기존 요청은 이어서 적용', async () => {
  const request = r6Patch('RO');
  const { storage, record } = await phase1Crash(request);
  const pendingBefore = JSON.stringify(storage.data['draftOp:RO']);
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  popup.window.chrome.runtime.sendMessage = async () => null;
  // B①-R6(사용자 승인 2026-11-18 A안): 같은 번호·다른 내용 대기 중 제출은 재시도 가능한 예외(code request-id-busy, retryable true)
  let thrown = null;
  let resolved = null;
  try { resolved = await popup.window.DraftStore.submit({ ...r6Patch('RO'), changes: [{ id: 'a', item: withM({ option: '다른 창 값' }), baseRev: 0 }] }, { timeout: 0, confirmWait: 0 }); }
  catch (error) { thrown = error; }
  popup.close();
  assert.ok(thrown, `예외가 발생하지 않음(결과 ${resolved?.status})`);
  assert.equal(thrown.code, 'request-id-busy');
  assert.equal(thrown.retryable, true);
  assert.equal(JSON.stringify(storage.data['draftOp:RO']), pendingBefore, '기존 대기 원문(표지)이 덮임');
  await processOnce(storage);
  assert.equal(storage.data.draft.done?.RO?.s, 'applied');
  assert.equal(storage.data.draft.done.RO.h, await opHash(request), '완료 기록이 기존 요청 원문의 결과가 아님');
  assert.ok(!storage.data.draft.done.RO.x, 'done.x 변형 기록이 생김(예외로 거부한 요청이 기록됨)');
  assert.equal(JSON.stringify(storage.data['draftConflict:RO']), JSON.stringify(record));
  assert.ok(!JSON.stringify(storage.data.draft.items).includes('다른 창 값'), '예외로 거부한 요청이 적용됨');
});
test('P2DE-B1R6-SAME-PAGE-SEQUENTIAL-DIFFERENT-CONTENT: 같은 페이지에서 같은 id·다른 내용을 순차 제출하면 기존 요청 키를 덮지 않고 재시도 가능 오류(성공 표시 없음)', async () => {
  const storage = createStorage(seedDraft([plain()]));
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  popup.window.chrome.runtime.sendMessage = async () => null;
  const DS = popup.window.DraftStore;
  const first = collideOp('RS', '첫 내용');
  assert.equal((await DS.submit(clone(first), { timeout: 0, confirmWait: 0 })).status, 'pending');
  const keyBefore = JSON.stringify(storage.data['draftOp:RS']);
  // B①-R6(사용자 승인 2026-11-18 A안): 재시도 가능한 예외(code request-id-busy, retryable true)
  let thrown = null;
  let resolved = null;
  try { resolved = await DS.submit(collideOp('RS', '둘째 내용'), { timeout: 0, confirmWait: 0 }); }
  catch (error) { thrown = error; }
  assert.ok(thrown, `예외가 발생하지 않음(결과 ${resolved?.status})`);
  assert.equal(thrown.code, 'request-id-busy');
  assert.equal(thrown.retryable, true);
  assert.equal(JSON.stringify(storage.data['draftOp:RS']), keyBefore, '기존 요청 키가 덮임');
  assert.equal(storage.data['draftOp:RS'].items[0].name, '첫 내용', '기존 요청 원문이 바뀜');
  const same = await DS.submit(clone(first), { timeout: 0, confirmWait: 0 });
  assert.equal(same.status, 'pending', '같은 내용 재시도가 거부됨');
  assert.equal(JSON.stringify(storage.data['draftOp:RS']), keyBefore);
  popup.close();
  await processOnce(storage);
  assert.equal(storage.data.draft.done?.RS?.s, 'applied');
  assert.equal(storage.data.draft.done.RS.h, await opHash(first), '완료 기록이 기존 요청 원문의 결과가 아님');
  assert.ok(!storage.data.draft.done.RS.x, 'done.x 변형 기록이 생김');
  const names = storage.data.draft.items.map(item => item.name);
  assert.ok(names.includes('첫 내용') && !names.includes('둘째 내용'), `예외로 거부한 요청이 적용됨: ${names.join(',')}`);
});
test('P2DE-B1R6-OVERWRITE-DETECTED-DONE-X-CONSISTENT: 쓰기 뒤 재읽기 불일치를 탐지한 요청은 완료 기록을 남기지 않고 성공으로 보고되지 않으며, 같은 id 로 다시 오면 변형(done.x)으로만 기록된다', async () => {
  const storage = createStorage(seedDraft([plain()]));
  const popup = await openPopup(storage, { ok: true, mall: 'G마켓', items: [] });
  const mine = collideOp('RY', '내 입력');
  const theirs = collideOp('RY', '다른 창 입력');
  storage.afterSet = value => {
    if (hasOwn(value, 'draftOp:RY') && value['draftOp:RY'].items[0].name === '내 입력') { storage.afterSet = null; storage.data['draftOp:RY'] = clone({ ...theirs, createdAt: new Date().toISOString() }); }
  };
  const first = await popup.window.DraftStore.submit(clone(mine));
  popup.close();
  assert.equal(first.status, 'error');
  assert.equal(first.code, 'request-overwritten');
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
  await settle(storage);
  const doneTheirs = clone(storage.data.draft.done.RY);
  assert.equal(doneTheirs.s, 'applied', '덮은 쪽 원문이 정상 처리되지 않음');
  assert.equal(doneTheirs.h, await opHash(theirs), '완료 기록이 탐지된(덮인) 요청의 결과로 기록됨');
  // 탐지 정보를 기억하지 않는 다른 페이지가 덮인 원문을 같은 id 로 다시 보내면 변형으로만 기록되고 적용되지 않는다
  const other = await storeClient(storage);
  const again = await other.submit(clone(mine));
  await settle(storage);
  assert.equal(again.status, 'rejected', `재전송 결과 ${again.status}`);
  // P-8 조건 ② rejection writer(cond3:54, 2026-12-03): import 의 같은 requestId·다른 내용은 변형 기록(done.x) 대신 request-id-reused rejection — 이전 기대 done.x 기록 → rejection 기록(done[sourceRequestId] 불변).
  assert.equal(again.code, 'request-id-reused');
  assert.deepEqual(clone(storage.data.draft.done.RY), doneTheirs, '원본 완료 기록이 바뀜');
  assert.ok(storage.data.draft.done[again.rejectionId], 'rejection 완료 기록 없음');
  assert.ok(!storage.data.draft.items.some(item => item.name === '내 입력'), '덮인 원문이 적용됨');
});
test('P2DE-B1R6-REQUESTID-UUID-UNAVAILABLE: crypto.randomUUID 를 쓸 수 없으면 약한 난수로 대체하지 않고 요청 생성이 실패한다 — 저장소 무변경, popup 은 저장 실패 안내', async () => {
  const storage = createStorage(seedDraft([plain()]));
  const before = JSON.stringify(storage.data);
  const popup = await openPopup(storage, { ok: true, ...extract(sellerCartE('A', '3,000원'), ELEVENST) }, ELEVENST);
  Object.defineProperty(popup.window.crypto, 'randomUUID', { value: undefined, configurable: true });
  assert.throws(() => popup.window.DraftStore.newRequestId(), error => error.code === 'request-id-unavailable', '약한 난수로 대체됨');
  await popup.importCart();
  assert.match(popup.message(), /저장 실패|요청 번호/, `안내: ${popup.message()}`);
  assert.ok(!/저장했습니다/.test(popup.message()));
  assert.equal(JSON.stringify(storage.data), before, '저장소가 바뀜');
  const submitted = await popup.window.DraftStore.submit({ type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, items: [plain({ id: 'q' })] }).then(() => 'resolved', error => error.code);
  assert.equal(submitted, 'request-id-unavailable');
  assert.equal(JSON.stringify(storage.data), before);
  popup.close();
});
test('P2DE-B1R6-REQUESTID-UUID-UNAVAILABLE-EDITOR: 편집기에서 요청 번호를 만들 수 없으면 편집 내용은 남고 저장 실패로 표시되며 저장소는 바뀌지 않는다', async () => {
  const storage = createStorage(seedDraft([plain()]));
  const editor = await openEditor(storage);
  Object.defineProperty(editor.window.crypto, 'randomUUID', { value: undefined, configurable: true });
  const before = JSON.stringify(storage.data.draft);
  const input = editor.row(0).querySelector('[data-field="option"]');
  editor.type(input, 'SET');
  editor.commit(input);
  assert.ok(await waitFor(() => /저장 실패/.test(editor.$('saveState').textContent), 2000), `상태: ${editor.$('saveState').textContent}`);
  assert.equal(JSON.stringify(storage.data.draft), before, '저장소가 바뀜');
  assert.deepEqual(storage.keys('draftOp:'), []);
  assert.equal(input.value, 'SET', '편집 내용이 사라짐');
  editor.close();
});
test('P2DE-B1R6-REQUESTID-LEGACY-FORMAT-READ: 이전 형식 요청 ID(r1-시각-36진 난수, 시각 없는 ID)는 그대로 읽히고 시각 해석·처리가 바뀌지 않는다', async () => {
  const storage = createStorage(seedDraft([]));
  const DS = await storeClient(storage);
  const time = Date.parse('2026-11-18T03:00:00.000Z');
  const oldId = `r1-${time.toString(36)}-k3j9x2a`;
  assert.equal((await DS.submit(collideOp(oldId, '옛 형식 ID'))).status, 'applied');
  assert.equal(storage.data.draft.done[oldId].t, time, '옛 형식 ID 의 시각 해석이 바뀜');
  const plainId = 'legacy-request-1';
  assert.equal((await DS.submit({ ...collideOp(plainId, '시각 없는 ID'), createdAt: '2026-11-18T04:00:00.000Z', items: [plain({ id: 'y', name: '시각 없는 ID', source: '직접 추가' })] })).status, 'applied');
  assert.equal(storage.data.draft.done[plainId].t, Date.parse('2026-11-18T04:00:00.000Z'));
  assert.match(DS.newRequestId(), /^r1-[0-9a-z]+-[0-9a-f-]{36}$/, '새 ID 형식');
});

// ======================= B② 원자 기록·복구 (계약 §14-7-15, Codex B② 반례 44건·R7-I1~I18) =======================
async function b2Utils() {
  const popup = await openPopup(createStorage(), { ok: true, mall: 'G마켓', items: [] });
  const U = popup.window.HelperUtils;
  popup.close();
  return U;
}
async function backupDigestOf(storage, key) {
  return (await b2Utils()).canonDigestSync('backup:v1', clone(storage.data[key]));
}
// 공통 snapshot(Codex §5): 품목·rev·seq·완료 기록·열린 표식·사용자 필드·식별 메타·구형/백업/S1/대기 원문 bytes
function b2Snapshot(storage) {
  const d = storage.data.draft || {};
  const pick = prefix => Object.fromEntries(Object.keys(storage.data).filter(key => key.startsWith(prefix)).sort().map(key => [key, storage.data[key]]));
  return clone({
    items: d.items, revs: d.revs, seq: d.seq, done: d.done, opResults: d.opResults,
    openConflicts: d.openConflicts, openLegacyReviews: d.openLegacyReviews, openIdentityReviews: d.openIdentityReviews,
    conflicts: pick('draftConflict:'), reviews: pick('draftConflictReview:'), backups: pick('draftBackup:'),
    identity: pick('draftIdentityReview:'), ops: pick('draftOp:'), rejected: pick('draftOpRejected:')
  });
}
const without = (snap, ...fields) => { const copy = clone(snap); for (const field of fields) delete copy[field]; return copy; };
function trackSets(storage, predicate) {
  const hits = [];
  const realSet = storage.set.bind(storage);
  storage.set = value => { if (predicate(value)) hits.push(clone(value)); return realSet(value); };
  return hits;
}
const hasBackupKey = value => Object.keys(value).some(key => key.startsWith('draftBackup:'));
async function resolveCase() {
  const c = await conflictCase({ second: withM({ option: 'SET' }) });
  return { ...c, requestId: c.DS.newRequestId() };
}
const resolveOp = (conflictId, requestId, extra = {}) => ({ type: 'resolve', source: 'editor', conflictId, choices: { a: 'incoming' }, requestId, ...extra });

// ---- A. 선기록 → draft → 정리 -----------------------------------------------------------------------
test('P2DE-B2-PREWRITE-IO (A01): 백업 선기록 IO 실패 순간 효과·포인터·완료 기록이 없고 대기 원문이 남으며, 재처리로 결정적 키 하나·효과 1회', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  const before = b2Snapshot(storage);
  let atFailure = null;
  storage.failWhen = value => { if (!atFailure && hasBackupKey(value)) { atFailure = b2Snapshot(storage); return true; } return false; };
  await DS.submit(resolveOp(conflictId, requestId), { timeout: 500 });
  storage.failWhen = null;
  await finishResolve(storage, conflictId);
  assert.ok(atFailure, '전제: 선기록 실패 주입');
  assert.deepEqual(without(atFailure, 'ops'), without(before, 'ops'), '실패 순간 품목·rev·seq·완료 기록·표식이 바뀜');
  assert.ok(atFailure.ops[`draftOp:${requestId}`], '실패 순간 대기 원문이 없음');
  assert.deepEqual(storage.keys('draftBackup:'), [backupKeyOf(conflictId, requestId)]);
  assert.equal(itemIn(storage).option, 'SET');
  assert.equal(storage.data.draft.done[requestId].s, 'applied');
});
test('P2DE-B2-PREWRITE-QUOTA-SNAPSHOT (A02): 선기록 QUOTA 가 계속되면 효과 없이 대기열 blocked·원문 보존·Q1 유지, 풀린 뒤 결정적 키 하나', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  const before = b2Snapshot(storage);
  storage.failWhen = value => hasBackupKey(value);
  await DS.submit(resolveOp(conflictId, requestId), { timeout: 300 });
  assert.ok(await waitFor(async () => (await DS.queueStatus()).state === 'blocked', 15000), 'blocked 안내 없음');
  const during = b2Snapshot(storage);
  assert.deepEqual(without(during, 'ops'), without(before, 'ops'), 'QUOTA 중 효과가 노출됨');
  assert.equal(during.ops[`draftOp:${requestId}`]?.requestId, requestId, '대기 원문이 사라짐');
  assert.equal((await DS.listConflicts()).length, 1, 'QUOTA 중 Q1 목록이 바뀜');
  storage.failWhen = null;
  await finishResolve(storage, conflictId);
  assert.deepEqual(storage.keys('draftBackup:'), [backupKeyOf(conflictId, requestId)]);
});
test('P2DE-B2-BACKUP-BYTES-STABLE-RESTART (A03): 백업 선기록 직후 중단 → 재시작 재처리는 같은 백업 bytes 를 다시 쓰지 않는다(쓰기 1회)·효과 1회', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  const writes = trackSets(storage, hasBackupKey);
  let killed = false;
  storage.afterSet = value => { if (!killed && hasBackupKey(value)) { killed = true; storage.worker.kill(); } };
  await DS.submit(resolveOp(conflictId, requestId), { timeout: 500 });
  storage.afterSet = null;
  assert.ok(killed);
  const first = JSON.stringify(storage.data[backupKeyOf(conflictId, requestId)]);
  await finishResolve(storage, conflictId);
  assert.equal(writes.length, 1, `백업 쓰기 ${writes.length}회`);
  assert.equal(JSON.stringify(storage.data[backupKeyOf(conflictId, requestId)]), first, '백업 bytes 가 바뀜');
  assert.equal(storage.data.draft.done[requestId].s, 'applied');
  assert.equal(storage.data.draft.done[requestId].b, backupKeyOf(conflictId, requestId), '완료 기록의 백업 포인터(b) 없음');
});
test('P2DE-B2-RESOLVE-DRAFT-FAIL-BACKUP-STABLE (A04): 백업 뒤 draft 쓰기 1회 실패 → 재시도에도 백업 쓰기 1회·bytes 불변·seq·rev 1회 증가', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  const seqBefore = storage.data.draft.seq;
  const writes = trackSets(storage, hasBackupKey);
  let failed = false;
  storage.failWhen = value => { if (!failed && value.draft && hasOwn(storage.data, backupKeyOf(conflictId, requestId))) { failed = true; return true; } return false; };
  await DS.submit(resolveOp(conflictId, requestId), { timeout: 500 });
  storage.failWhen = null;
  await finishResolve(storage, conflictId);
  assert.ok(failed, '전제: 백업 뒤 draft 실패');
  assert.equal(writes.length, 1, `백업 쓰기 ${writes.length}회`);
  assert.equal(storage.data.draft.seq, seqBefore + 1, 'seq 가 1 이 아니게 증가');
  assert.equal(storage.data.draft.revs.a, seqBefore + 1);
});
test('P2DE-B2-BACKUP-FALLBACK-OCCUPIED (A05): 옛 백업 키(draftBackup:<c>)와 결정적 키가 다른 내용으로 선점돼 있으면 둘 다 그대로, 새 해결은 거부·원문 보관', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  const other = { conflict: { id: conflictId, items: [{ itemId: 'a', kind: 'both-modified', current: plain(), incoming: plain({ option: 'X' }) }] }, choices: { a: 'current' }, resolvedAt: 't', requestId: 'r-other' };
  await storage.set({ [`draftBackup:${conflictId}`]: other, [backupKeyOf(conflictId, requestId)]: { ...other, requestId } });
  const before = b2Snapshot(storage);
  const result = await DS.submit(resolveOp(conflictId, requestId));
  await settle(storage);
  assert.equal(result.status, 'rejected', `결과 ${result.status}`);
  assert.equal(result.code, 'backup-key-occupied');
  assert.deepEqual(b2Snapshot(storage).backups, before.backups, '선점된 백업이 바뀜');
  assert.deepEqual(clone(storage.data.draft.items), before.items, '효과가 반영됨');
  assert.ok(storage.data.draft.openConflicts?.[conflictId], '충돌이 닫힘');
  assert.equal(rejectedOps(storage, requestId).length, 1);
});
for (const [label, value] of Object.entries({ NULL: null, FALSE: false, ZERO: 0, EMPTY: '' })) {
  test(`P2DE-B2-BACKUP-FALSY-MATRIX [${label}] (A06): 결정적 백업 키 값이 ${JSON.stringify(value)} 여도 점유 — 보존·효과 없음·거부`, async () => {
    const { storage, DS, conflictId, requestId } = await resolveCase();
    await storage.set({ [backupKeyOf(conflictId, requestId)]: value });
    const itemsBefore = clone(storage.data.draft.items);
    const result = await DS.submit(resolveOp(conflictId, requestId));
    await settle(storage);
    assert.equal(result.status, 'rejected', `결과 ${result.status}`);
    assert.ok(hasOwn(storage.data, backupKeyOf(conflictId, requestId)) && storage.data[backupKeyOf(conflictId, requestId)] === value, '원값이 바뀜');
    assert.deepEqual(clone(storage.data.draft.items), itemsBefore);
  });
}
test('P2DE-B2-BACKUP-SAME-ID-DIFFERENT-BYTES (A07): 같은 requestId 결정적 키에 다른 bytes 의 정상 백업이 있으면 기존 보존·거부', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  const record = clone(storage.data[`draftConflict:${conflictId}`]);
  const foreign = { conflict: record, choices: { a: 'current' }, resolvedAt: 'x', requestId };
  await storage.set({ [backupKeyOf(conflictId, requestId)]: foreign });
  const result = await DS.submit(resolveOp(conflictId, requestId));
  await settle(storage);
  assert.equal(result.status, 'rejected');
  assert.equal(JSON.stringify(storage.data[backupKeyOf(conflictId, requestId)]), JSON.stringify(foreign));
});
test('P2DE-B2-PHASE2-INTERRUPT-SNAPSHOT (A08): draft 쓰기 직후 중단 → 재시작은 재적용 없이 정리만, 백업 bytes·seq·식별 메타 불변', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  let killed = false;
  storage.afterSet = value => { if (!killed && value.draft?.resolved?.[conflictId]) { killed = true; storage.worker.kill(); } };
  await DS.submit(resolveOp(conflictId, requestId), { timeout: 500 });
  storage.afterSet = null;
  const at = b2Snapshot(storage);
  await processOnce(storage);
  const after = b2Snapshot(storage);
  assert.deepEqual(after.backups, at.backups);
  assert.equal(after.seq, at.seq);
  assert.deepEqual(after.items, at.items);
  assert.deepEqual(after.ops, {});
});
test('P2DE-B2-CLEANUP-CONFLICT-FAIL-SNAPSHOT (A09): 충돌 키 정리 실패 뒤에도 구형 원본·백업 bytes·Q1 불변, 다음 처리에서 정상 키만 정리', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  await storage.set({ 'draftConflict:L9': r3Record({ id: 'L9' }) });
  await processOnce(storage);
  const legacy = JSON.stringify(storage.data['draftConflict:L9']);
  let failedOnce = false;
  storage.failRemove = key => { if (!failedOnce && key === `draftConflict:${conflictId}`) { failedOnce = true; return true; } return false; };
  assert.equal((await resolve(DS, storage, conflictId, { a: 'incoming' }, requestId)).status, 'applied');
  storage.failRemove = null;
  const backups = b2Snapshot(storage).backups;
  await processOnce(storage);
  assert.ok(!hasOwn(storage.data, `draftConflict:${conflictId}`), '정상 충돌 키가 정리되지 않음');
  assert.equal(JSON.stringify(storage.data['draftConflict:L9']), legacy, '구형 원본이 바뀜');
  assert.deepEqual(b2Snapshot(storage).backups, backups);
  assert.equal((await DS.listConflicts()).length, 1, 'Q1(구형) 목록이 바뀜');
});
test('P2DE-B2-CLEANUP-OP-FAIL-AFTER-CONFLICT (A10): 요청 키 정리 실패 → 다음 처리는 완료 기록으로 재적용 없이 요청 키만 정리', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  let failedOnce = false;
  storage.failRemove = key => { if (!failedOnce && key === `draftOp:${requestId}`) { failedOnce = true; return true; } return false; };
  await DS.submit(resolveOp(conflictId, requestId), { timeout: 500 });
  storage.failRemove = null;
  const at = b2Snapshot(storage);
  await processOnce(storage);
  const after = b2Snapshot(storage);
  assert.equal(after.seq, at.seq);
  assert.deepEqual(after.items, at.items);
  assert.ok(!hasOwn(storage.data, `draftOp:${requestId}`));
});
test('P2DE-B2-PHASE2-QUOTA-PERSISTENT (A11): draft 쓰기 QUOTA 가 계속되면 백업 1·대기 원문 1·완료 기록 없음, 뒤 요청은 적용되지 않음', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  storage.failWhen = value => Boolean(value.draft);
  await DS.submit(resolveOp(conflictId, requestId), { timeout: 300 });
  await storage.set({ 'draftOp:r1-zzzzzzzzz-later': { type: 'import', source: 'popup', requestId: 'r1-zzzzzzzzz-later', createdAt: new Date(Date.now() + 1000).toISOString(), mall: '직접 추가', baseSeq: 0, items: [plain({ id: 'later', name: '뒤 요청', source: '직접 추가' })] } });
  assert.ok(await waitFor(async () => (await DS.queueStatus()).state === 'blocked', 15000));
  assert.equal(storage.keys('draftBackup:').length, 1);
  assert.ok(storage.data[`draftOp:${requestId}`]);
  assert.equal(storage.data.draft.done?.[requestId], undefined);
  assert.ok(!storage.data.draft.items.some(item => item.name === '뒤 요청'), '순서를 어기고 뒤 요청이 적용됨');
  storage.failWhen = null;
});
test('P2DE-B2-SET-ATOMIC-CONTRACT (A12): 백업과 phase1 표지는 한 set — 그 set 이 실패하면 둘 다 없다(실제 MV3 런타임 미검증)', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  const sets = trackSets(storage, hasBackupKey);
  let atFailure = null;
  storage.failWhen = value => { if (!atFailure && hasBackupKey(value)) { atFailure = clone(storage.data); return true; } return false; };
  await DS.submit(resolveOp(conflictId, requestId), { timeout: 300 });
  storage.failWhen = null;
  await finishResolve(storage, conflictId);
  assert.ok(atFailure);
  assert.ok(!atFailure[`draftOp:${requestId}`]?.phase1 && !hasOwn(atFailure, backupKeyOf(conflictId, requestId)), '실패한 묶음의 일부가 남음');
  const ok = sets.find(value => hasOwn(value, backupKeyOf(conflictId, requestId)));
  assert.ok(ok?.[`draftOp:${requestId}`]?.phase1, '백업과 phase1 표지가 같은 set 이 아님');
});

// ---- B. 결정적 백업과 restore-backup ------------------------------------------------------------------
function restoreSeed({ current = withM({ option: 'SET', origin: meta('attr:data-seller=A') }), backed = withM({ option: 'BOX', origin: meta('attr:data-seller=A') }), key = 'draftBackup:C1:R1', backup, extraDraft = {}, extra = {} } = {}) {
  return createStorage({
    draft: { items: [current], updatedAt: '2026-11-17T00:00:00.000Z', seq: 6, revs: { a: 5 }, done: {}, resolved: { C1: { r: 'R1', at: 't' } }, appliedOps: [], opResults: {}, openConflicts: {}, ...extraDraft },
    [key]: backup ?? { conflict: { id: 'C1', items: [{ itemId: 'a', kind: 'both-modified', current: backed, incoming: current, currentRev: 3 }] }, choices: { a: 'incoming' }, resolvedAt: 't', requestId: 'R1' },
    ...extra
  });
}
async function restoreRequest(storage, overrides = {}) {
  const key = overrides.backupKey ?? 'draftBackup:C1:R1';
  return { type: 'restore-backup', source: 'editor', backupKey: key, itemIds: ['a'], baseRevs: { a: storage.data.draft.revs.a }, backupDigest: hasOwn(storage.data, key) ? await backupDigestOf(storage, key) : 's256:none', ...overrides };
}
async function assertRestoreRefused(storage, request, status, code, label) {
  const before = b2Snapshot(storage);
  const DS = await storeClient(storage);
  const result = await DS.submit(request);
  await settle(storage);
  assert.equal(result.status, status, `${label}: ${result.status}`);
  assert.ok(result.code === code || result.error === code, `${label}: 사유 ${result.code}/${result.error}`);
  const after = b2Snapshot(storage);
  assert.deepEqual(after.items, before.items, `${label}: 품목이 바뀜`);
  assert.deepEqual(after.revs, before.revs);
  assert.equal(after.seq, before.seq);
  assert.deepEqual(after.backups, before.backups, `${label}: 백업이 바뀜`);
}
for (const [label, mutate] of Object.entries({
  ORIGIN: backed => { backed.origin = meta('attr:data-seller=B'); },
  EXTRACTED: backed => { backed.extracted = { ...backed.extracted, name: '다른 관측' }; },
  GROUP: backed => { backed.shipping = { status: 'paid', group: { v: 1, mall: 'G마켓', seller: 'B', members: [] } }; }
})) {
  test(`P2DE-B2-RESTORE-META-FIELD-MATRIX [${label}] (B02): 식별 메타데이터(${label})가 다르면 meta-conflict, 품목·rev·seq·백업 불변`, async () => {
    const backed = withM({ option: 'BOX', origin: meta('attr:data-seller=A') });
    mutate(backed);
    const storage = restoreSeed({ backed });
    await assertRestoreRefused(storage, await restoreRequest(storage), 'invalid', 'meta-conflict', label);
  });
}
test('P2DE-B2-RESTORE-ONCE-SNAPSHOT (B03): 복구는 사용자 필드만 한 번(rev·seq 1회), 식별 메타 유지, 백업 bytes 불변, 재전송 duplicate', async () => {
  const storage = restoreSeed();
  const DS = await storeClient(storage);
  const backupBefore = JSON.stringify(storage.data['draftBackup:C1:R1']);
  const request = { ...(await restoreRequest(storage)), requestId: DS.newRequestId() };
  assert.equal((await DS.submit(clone(request))).status, 'applied');
  await settle(storage);
  assert.equal(itemIn(storage).option, 'BOX');
  assert.equal(itemIn(storage).origin.seller, 'attr:data-seller=A');
  assert.equal(storage.data.draft.seq, 7);
  assert.equal(storage.data.draft.revs.a, 7);
  assert.equal(JSON.stringify(storage.data['draftBackup:C1:R1']), backupBefore);
  assert.equal((await DS.submit(clone(request))).status, 'duplicate');
  assert.equal(storage.data.draft.seq, 7);
});
test('P2DE-B2-RESTORE-MIXED-ITEMIDS (B04): 있는 품목과 없는 품목이 섞이면 전체 거부(부분 적용 없음)', async () => {
  const storage = restoreSeed();
  await assertRestoreRefused(storage, await restoreRequest(storage, { itemIds: ['a', 'zz'], baseRevs: { a: 5, zz: 1 } }), 'invalid', 'restore-item-missing', '혼합');
});
test('P2DE-B2-RESTORE-DUPLICATE-ITEMID (B05): 같은 품목이 중복되면 한 번만 복구(rev·seq 1회)', async () => {
  const storage = restoreSeed();
  const DS = await storeClient(storage);
  assert.equal((await DS.submit(await restoreRequest(storage, { itemIds: ['a', 'a'] }))).status, 'applied');
  await settle(storage);
  assert.equal(storage.data.draft.seq, 7);
  assert.equal(itemIn(storage).option, 'BOX');
});
test('P2DE-B2-RESTORE-FOREIGN-KEY-MATRIX (B06): 다른 접두·추가 구분자·충돌/요청 불일치·폐기된 legacy-apply 백업 키는 거부, 아무것도 바뀌지 않음', async () => {
  const base = restoreSeed();
  const valid = clone(base.data['draftBackup:C1:R1']);
  const cases = [
    ['다른 접두', 'draftConflict:C1', valid, 'backup-key-invalid'],
    ['빈 c', 'draftBackup:', valid, 'backup-key-invalid'],
    ['추가 구분자', 'draftBackup:C1:R1:x', valid, 'backup-key-invalid'],
    ['충돌 불일치', 'draftBackup:C2:R1', valid, 'backup-invalid'],
    ['요청 불일치', 'draftBackup:C1:R9', valid, 'backup-invalid'],
    ['legacy-apply 백업', 'draftBackup:C1:R7', { legacyApply: true, reviewId: 'C1', apply: {}, before: [], appliedAt: 't', requestId: 'R7' }, 'backup-invalid']
  ];
  for (const [label, key, value, code] of cases) {
    const storage = restoreSeed({ extra: { [key]: value } });
    await assertRestoreRefused(storage, await restoreRequest(storage, { backupKey: key }), 'invalid', code, label);
  }
});
test('P2DE-B2-RESTORE-CORRUPT-BACKUP-MATRIX (B07): 백업 값이 null·배열·필수 누락·항목 손상이면 backup-invalid, bytes 보존', async () => {
  for (const [label, value] of Object.entries({ NULL: null, ARRAY: [1], NO_CONFLICT: { choices: {}, requestId: 'R1' }, BAD_ITEM: { conflict: { id: 'C1', items: [{ kind: 'weird' }] }, choices: {}, requestId: 'R1' } })) {
    const storage = restoreSeed();
    await storage.set({ 'draftBackup:C1:R1': value }); // null 도 그대로 쓴다(restoreSeed 의 ?? 기본값 회피)
    await assertRestoreRefused(storage, await restoreRequest(storage), 'invalid', 'backup-invalid', label);
  }
});
test('P2DE-B2-RESTORE-CURRENT-EDITED (B08): 요청 당시 rev 와 현재 rev 가 다르면(그사이 편집) stale, 최신 사용자 값 보존', async () => {
  const storage = restoreSeed();
  await assertRestoreRefused(storage, await restoreRequest(storage, { baseRevs: { a: 4 } }), 'stale', 'stale-version', '편집됨');
  assert.equal(itemIn(storage).option, 'SET');
});
test('P2DE-B2-RESTORE-BACKUP-RACE (B09): 제출 뒤 백업이 지워지면 backup-missing, 다른 bytes 로 바뀌면 backup-changed — 품목 불변', async () => {
  const gone = restoreSeed();
  const request = await restoreRequest(gone);
  await gone.remove('draftBackup:C1:R1');
  await assertRestoreRefused(gone, request, 'invalid', 'backup-missing', '삭제');
  const changed = restoreSeed();
  const request2 = await restoreRequest(changed);
  const value = clone(changed.data['draftBackup:C1:R1']);
  value.resolvedAt = 'changed';
  await changed.set({ 'draftBackup:C1:R1': value });
  await assertRestoreRefused(changed, request2, 'stale', 'backup-changed', '교체');
});
test('P2DE-B2-RESTORE-LOST-RESPONSE (B10): 복구 응답이 유실돼도 완료 기록으로 회수, 재전송은 duplicate, seq 1회', async () => {
  const storage = restoreSeed();
  const { DS } = await popupWithLostResponse(storage);
  const request = { ...(await restoreRequest(storage)), requestId: DS.newRequestId() };
  assert.equal((await DS.submit(clone(request))).status, 'applied');
  assert.equal((await DS.submit(clone(request))).status, 'duplicate');
  assert.equal(storage.data.draft.seq, 7);
});
test('P2DE-B2-RESTORE-REQUEST-INVALID: baseRevs·backupDigest·itemIds 가 없거나 틀리면 restore-request-invalid', async () => {
  for (const [label, overrides] of Object.entries({ NO_BASEREVS: { baseRevs: undefined }, NO_DIGEST: { backupDigest: undefined }, EMPTY_ITEMS: { itemIds: [] }, BASEREV_MISSING_ITEM: { baseRevs: {} } })) {
    const storage = restoreSeed();
    const request = await restoreRequest(storage, overrides);
    for (const [key, value] of Object.entries(overrides)) if (value === undefined) delete request[key];
    await assertRestoreRefused(storage, request, 'invalid', 'restore-request-invalid', label);
  }
});
test('P2DE-B2-RESTORE-CANNOT-BYPASS-LEGACY-Q1 (D09): 열린 구형 검토와 같은 충돌 id 의 백업 복구는 legacy-unsupported, 표식·Q1 유지', async () => {
  const storage = restoreSeed({ extraDraft: { openLegacyReviews: { C1: { t: 1, at: 't' } } }, extra: { 'draftConflictReview:C1': r3Envelope(r3Record({ id: 'C1' }), { conflictId: 'C1' }) } });
  await assertRestoreRefused(storage, await restoreRequest(storage), 'invalid', 'legacy-unsupported', '구형');
  assert.ok(storage.data.draft.openLegacyReviews.C1);
  assert.ok(await listCount(storage) >= 1);
});
test('P2DE-B2-BACKUP-LEGACY-KEY-COEXIST: 옛 형식 백업(draftBackup:<c>)이 있어도 새 해결은 결정적 키에 쓰고 옛 키는 그대로이며, 옛 형식 키도 복구에 읽힌다', async () => {
  const { storage, DS, conflictId, requestId } = await resolveCase();
  const old = { conflict: { id: 'C0', items: [{ itemId: 'a', kind: 'both-modified', current: withM({ option: 'OLD' }), incoming: withM() }] }, choices: { a: 'incoming' }, resolvedAt: '2026-11-01T00:00:00.000Z', requestId: 'R0' };
  await storage.set({ 'draftBackup:C0': old });
  assert.equal((await resolve(DS, storage, conflictId, { a: 'incoming' }, requestId)).status, 'applied');
  assert.deepEqual(storage.keys('draftBackup:').sort(), ['draftBackup:C0', backupKeyOf(conflictId, requestId)].sort());
  assert.equal(JSON.stringify(storage.data['draftBackup:C0']), JSON.stringify(old), '옛 키가 바뀜');
  const legacyKey = restoreSeed({ key: 'draftBackup:C1' });
  const DS2 = await storeClient(legacyKey);
  const result = await DS2.submit(await restoreRequest(legacyKey, { backupKey: 'draftBackup:C1' }));
  await settle(legacyKey);
  assert.equal(result.status, 'applied', `옛 형식 키 복구: ${result.status}`);
  assert.equal(itemIn(legacyKey).option, 'BOX');
});
test('P2DE-B2-HASH-UNCHANGED-EXISTING-OPS: restore-backup 필드 추가 뒤에도 기존 요청 종류의 hv:2 는 B②-이전 값과 같다(고정 값)', async () => {
  const U = await b2Utils();
  const fixed = [
    [{ type: 'import', source: 'popup', requestId: 'r1-x-1', createdAt: '2026-11-19T00:00:00.000Z', mall: 'G마켓', baseSeq: 3, extractedAt: '2026-11-19T00:00:00.000Z', items: [{ id: 'a', name: '풀', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '' }], coverage: { complete: true } }, 's256:licfqAeBjhrWUzswcao92YOtISOsd1WtzPFmh_iBqVg'],
    [{ type: 'patch', source: 'editor', requestId: 'r1-x-2', baseSeq: 3, changes: [{ id: 'a', item: { id: 'a', name: '풀', option: 'SET', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '' }, baseRev: 3 }] }, 's256:MC6IXhBWg6fKQeH7YYzn3k8fvot7VAPFoUYy5fVLK9I'],
    [{ type: 'resolve', source: 'editor', requestId: 'r1-x-3', conflictId: 'C1', choices: { a: 'incoming' }, seenGen: 's256:abc' }, 's256:91j8Fm18DXOwoT-V8bByVusi4qYIDk7kwoFPFtE7uw0'],
    [{ type: 'legacy-ack', source: 'editor', requestId: 'r1-x-4', reviewId: 'L1', digest: 's256:d', gen: 's256:g', confirm: { keepCurrent: true, phrase: '현재 데이터 유지' } }, 's256:fEJex0E1x4-Id0CX9KNFz5yqRk38qWV_SrhrM08K8YU']
  ];
  for (const [op, expected] of fixed) assert.equal(U.canonDigestSync('op:v1', U.opContent(op)), expected, `${op.type} hv:2 가 바뀜`);
  const before = ['type', 'mall', 'baseSeq', 'items', 'changes', 'conflictId', 'choices', 'seen', 'complete', 'coverage', 'partial', 'reviewId', 'gen', 'seenGen', 'pairs', 'leftovers', 'apply', 'extractedAt', 'digest', 'confirm'];
  for (const field of before) assert.ok(U.OP_CONTENT_FIELDS.includes(field), `기존 hash 필드 ${field} 가 빠짐`);
});

// ---- C. S1 generation 쓰기 계획·orphan 정리 ------------------------------------------------------------
function s1Context(storage) {
  // 계획 함수는 순수 함수 — worker 의 자동 처리가 대기 요청을 적용해 draft.seq(→ createdSeq·gen)를 바꾸지 않도록 곧바로 멈춘다
  const worker = storage.ensureWorker();
  worker.kill();
  return { C: worker.context.DraftCoordinator, U: worker.context.HelperUtils };
}
const s1Op = (requestId = 'r1-mh0abc00-s1creator') => ({ type: 'import', source: 'popup', requestId, createdAt: '2026-11-19T00:00:00.000Z', mall: 'G마켓', baseSeq: 3, items: [plain({ id: 'n' })] });
function s1Plan(storage, op = s1Op(), body = { mall: 'G마켓', reason: 'count-mismatch', incoming: [], candidates: [] }, reviewId = op.requestId) {
  const { C, U } = s1Context(storage);
  const all = clone(storage.data);
  const h = U.canonDigestSync('op:v1', U.opContent(op));
  return C.planIdentityGeneration({ all, draft: all.draft, op, h, reviewId, body });
}
const s1Detail = (id, gen, creator, extra = {}) => ({ id, mall: 'G마켓', reason: 'count-mismatch', gen, creator, createdSeq: 3, incoming: [], candidates: [], ...extra });
test('P2DE-B2-S1-WRITER-POINTER-FAIL (C01): 쓰기 계획은 상세 키와 phase1 표지를 1단계 묶음으로, 포인터는 2단계로 — 포인터 쓰기 전 중단이면 대기 요청이 있는 동안 상세 보존·Q1 무변화', async () => {
  const storage = createStorage(seedDraft([plain()]));
  const op = s1Op();
  await storage.set({ [`draftOp:${op.requestId}`]: op });
  const plan = s1Plan(storage, op);
  assert.equal(plan.ok, true, JSON.stringify(plan));
  const keys = Object.keys(plan.writes);
  assert.ok(keys.includes(`draftIdentityReview:${op.requestId}:${plan.pointer.gen}`) && keys.includes(`draftOp:${op.requestId}`), `1단계 묶음: ${keys}`);
  assert.deepEqual(clone(plan.writes[`draftOp:${op.requestId}`].phase1)?.hv, 2);
  storage.worker.kill();
  await storage.set(plan.writes);
  // 2단계(포인터를 담는 draft 쓰기)가 계속 실패 → 생성 요청이 대기 중으로 남는 동안 미커밋 상세는 보존돼야 한다
  storage.failWhen = value => Boolean(value.draft);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' }).catch(() => {});
  await sleep(150);
  storage.failWhen = null;
  assert.ok(storage.data[`draftIdentityReview:${op.requestId}:${plan.pointer.gen}`], '미커밋 상세가 생성 요청 종결 전에 지워짐');
  assert.equal(await listCount(storage), 0, '포인터 없는 미커밋 상세가 Q1 을 바꿈');
});
test('P2DE-B2-S1-WRITER-RETRY-DETERMINISTIC-GEN (C03): 같은 요청의 재계획은 같은 키·gen·bytes, 1단계 기록 뒤 재계획은 다시 쓰지 않음(reuse)', async () => {
  const storage = createStorage(seedDraft([plain()]));
  const op = s1Op();
  await storage.set({ [`draftOp:${op.requestId}`]: op });
  const first = s1Plan(storage, op);
  const second = s1Plan(storage, op);
  assert.deepEqual(clone(second), clone(first));
  storage.worker.kill();
  await storage.set(first.writes);
  const third = s1Plan(storage, op);
  assert.equal(third.ok, true);
  assert.equal(third.reuse, true, '1단계 기록 뒤 재사용 아님');
  assert.deepEqual(clone(third.writes), {});
  assert.equal(third.pointer.gen, first.pointer.gen);
});
test('P2DE-B2-S1-WRITER-KEY-OCCUPIED (C04): 같은 키에 다른 creator·bytes·falsy 값이 있으면 쓰지 않고 identity-detail-occupied', async () => {
  const storage = createStorage(seedDraft([plain()]));
  const op = s1Op();
  await storage.set({ [`draftOp:${op.requestId}`]: op });
  const key = Object.keys(s1Plan(storage, op).writes).find(item => item.startsWith('draftIdentityReview:'));
  for (const value of [null, 0, { ...s1Detail(op.requestId, key.split(':').slice(2).join(':'), 'r1-other') }]) {
    await storage.set({ [key]: value });
    const plan = s1Plan(storage, op);
    assert.equal(plan.ok, false, `값 ${JSON.stringify(value)} 인데 쓰기 허용`);
    assert.equal(plan.code, 'identity-detail-occupied');
  }
});
test('P2DE-B2-S1-KEY-GRAMMAR (C08): reviewId 에 구분자가 있으면 계획 거부, 값으로 다시 만든 키가 실제 키와 다른 상세는 정리 대상에서 제외(보존)', async () => {
  const storage = createStorage({ draft: { items: [plain()], updatedAt: 't', seq: 6, revs: { a: 1 }, done: { 'r1-old-creator': { t: 1, h: null, s: 'applied' } }, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openIdentityReviews: {} }, 'draftIdentityReview:R1:x:g1': s1Detail('R1', 'g1', 'r1-old-creator') });
  const plan = s1Plan(storage, s1Op(), undefined, 'bad:id');
  assert.equal(plan.ok, false);
  await processOnce(storage);
  assert.ok(storage.data['draftIdentityReview:R1:x:g1'], '키와 값이 맞지 않는 상세가 지워짐');
});
test('P2DE-B2-S1-POINTER-MISSING-DETAIL (C02): 포인터가 가리키는 상세가 없거나 손상이면 recoveryNeeded 로 Excel 차단', async () => {
  for (const [label, extra] of Object.entries({ MISSING: {}, DAMAGED: { 'draftIdentityReview:R1:g9': { id: 'R1' } } })) {
    const storage = createStorage({ draft: { items: [plain()], updatedAt: 't', seq: 6, revs: { a: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openIdentityReviews: { R1: { gen: 'g9', createdSeq: 5 } } }, ...extra });
    const list = await (await storeClient(storage)).listConflicts();
    assert.ok(list.some(entry => entry.recoveryNeeded), `${label}: recoveryNeeded 항목 없음`);
    await excelBlocked(storage, label);
  }
});
for (const [label, container] of Object.entries({ ARRAY: [], STRING: 'x', ENTRY: { R1: 'broken' } })) {
  test(`P2DE-B2-S1-CORRUPT-CONTAINER-MATRIX [${label}] (C07): openIdentityReviews 손상 — ${label === 'ENTRY' ? '그 reviewId 상세 보존·Q1' : '쓰기 중단(blocked)·원값 보존·Q1'}`, async () => {
    const storage = createStorage({ draft: { items: [plain()], updatedAt: 't', seq: 6, revs: { a: 1 }, done: { 'r1-old-creator': { t: 1, h: null, s: 'applied' } }, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openIdentityReviews: container }, 'draftIdentityReview:R1:g1': s1Detail('R1', 'g1', 'r1-old-creator') });
    const draftBefore = JSON.stringify(storage.data.draft);
    assert.ok(await listCount(storage) >= 1, 'Q1 0건');
    await processOnce(storage);
    assert.ok(storage.data['draftIdentityReview:R1:g1'], '손상 상태에서 상세가 지워짐');
    if (label !== 'ENTRY') {
      assert.equal(JSON.stringify(storage.data.draft), draftBefore, '손상 컨테이너가 바뀜');
      assert.equal((await (await storeClient(storage)).queueStatus()).kind, 'corrupt-container');
    }
  });
}
test('P2DE-B2-S1-ORPHAN-SNAPSHOT (C05): orphan 정리는 그 상세만 지우고 다른 접두 bytes·Q1 은 그대로', async () => {
  const storage = createStorage({
    draft: { items: [plain()], updatedAt: 't', seq: 6, revs: { a: 1 }, done: { 'r1-old-creator': { t: 1, h: null, s: 'applied' } }, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openLegacyReviews: { L1: { t: 1, at: 't' } }, openIdentityReviews: { R1: { gen: 'g2', createdSeq: 5 } } },
    'draftIdentityReview:R1:g1': s1Detail('R1', 'g1', 'r1-old-creator'), 'draftIdentityReview:R1:g2': s1Detail('R1', 'g2', 'r1-new-creator'),
    'draftConflict:L1': r3Record(), 'draftConflictReview:L1': r3Envelope(), 'draftBackup:C1:R1': { conflict: { id: 'C1', items: [] }, choices: {}, requestId: 'R1' }, 'draftOpRejected:k': { op: { requestId: 'q' }, kind: 'x' }
  });
  const before = b2Snapshot(storage);
  const q1Before = await listCount(storage);
  await processOnce(storage);
  const after = b2Snapshot(storage);
  assert.ok(!storage.data['draftIdentityReview:R1:g1'], 'orphan 이 정리되지 않음');
  assert.ok(storage.data['draftIdentityReview:R1:g2']);
  for (const field of ['conflicts', 'reviews', 'backups', 'rejected']) assert.deepEqual(after[field], before[field], `${field} 가 바뀜`);
  assert.equal(await listCount(storage), q1Before);
});
for (const [label, setup, expectRemoved] of [
  ['NO-DONE', () => ({}), false],
  ['PENDING-OP', () => ({ 'draftOp:r1-mh0abc00-c': { type: 'import', requestId: 'r1-mh0abc00-c', createdAt: 't', mall: '직접 추가', baseSeq: 0, items: [] } }), false],
  ['QUARANTINED', () => ({ 'draftOpRejected:r1-mh0abc00-c': { op: { requestId: 'r1-mh0abc00-c' }, kind: 'error', reason: 'x' } }), false],
  ['WATERMARK-PRUNED', () => ({ __draft: { doneWatermark: Date.parse('2030-01-01T00:00:00.000Z') } }), true],
  ['NON-R1-ID-WATERMARK', () => ({ __draft: { doneWatermark: Date.parse('2030-01-01T00:00:00.000Z') }, __creator: 'creator-without-time' }), false],
  ['DONE-VARIANT', () => ({ __draft: { done: { 'r1-mh0abc00-c': { t: 1, h: 's256:x', hv: 2, s: 'applied', x: { y: { s: 'rejected' } } } } } }), true]
]) {
  test(`P2DE-B2-S1-ORPHAN-CREATOR-STATE-MATRIX [${label}] (C06): 생성 요청 종결을 확정할 수 있을 때만 orphan 상세를 지운다(그 밖 보존)`, async () => {
    const extra = setup();
    const creator = extra.__creator || 'r1-mh0abc00-c';
    const draft = { items: [plain()], updatedAt: 't', seq: 9, revs: { a: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openIdentityReviews: {}, doneWatermark: null, ...(extra.__draft || {}) };
    const data = Object.fromEntries(Object.entries(extra).filter(([key]) => !key.startsWith('__')));
    const storage = createStorage({ draft, 'draftIdentityReview:R1:g1': s1Detail('R1', 'g1', creator), ...data });
    // 대기 요청이 처리되지 않게 draft 쓰기를 막아 "생성 요청 대기 중" 상태를 유지한다(정리는 remove 라 영향 없음)
    if (data['draftOp:r1-mh0abc00-c']) storage.failWhen = value => Boolean(value.draft);
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' }).catch(() => {});
    await sleep(150);
    storage.failWhen = null;
    assert.equal(!storage.data['draftIdentityReview:R1:g1'], expectRemoved, `${label}: 정리 ${!storage.data['draftIdentityReview:R1:g1']}`);
  });
}
test('P2DE-B2-S1-CLEANUP-CREATE-ORDER (C09): 같은 처리 회차에 생성 요청이 대기 중이면 그 요청의 미커밋 상세는 정리하지 않는다', async () => {
  const op = s1Op('r1-mh0abc01-maker');
  const storage = createStorage({ draft: { items: [plain()], updatedAt: 't', seq: 3, revs: { a: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openIdentityReviews: {} }, [`draftOp:${op.requestId}`]: op, [`draftIdentityReview:${op.requestId}:g1`]: s1Detail(op.requestId, 'g1', op.requestId) });
  const detail = JSON.stringify(storage.data[`draftIdentityReview:${op.requestId}:g1`]);
  const writes = countKeyWrites(storage, `draftIdentityReview:${op.requestId}:g1`);
  // 생성 요청을 대기 중으로 붙잡는다(draft 쓰기 차단) — 종결 뒤 다음 회차의 정리는 규칙상 정당하므로 여기서 보지 않는다
  storage.failWhen = value => Boolean(value.draft);
  await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' }).catch(() => {});
  await sleep(150);
  storage.failWhen = null;
  assert.ok(!writes.includes('<removed>'), '대기 중 생성 요청의 상세가 정리됨');
  assert.equal(JSON.stringify(storage.data[`draftIdentityReview:${op.requestId}:g1`]), detail);
});
test('P2DE-B2-S1-ORPHAN-Q1-SEMANTICS (C10): 포인터 없는 orphan 상세는 Excel 차단 근거가 아니며, 생성 요청 미종결이면 보존된다', async () => {
  const storage = createStorage({ draft: { items: [plain()], updatedAt: 't', seq: 3, revs: { a: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openIdentityReviews: {} }, 'draftIdentityReview:R1:g1': s1Detail('R1', 'g1', 'r1-mh0abc02-open') });
  assert.equal(await listCount(storage), 0, 'orphan 상세가 Q1 을 막음');
  await processOnce(storage);
  assert.ok(storage.data['draftIdentityReview:R1:g1'], '미종결 생성 요청의 상세가 지워짐');
});
test('P2DE-B2-ORPHAN-CLEANUP-PREFIX-SCOPE (D10): 정리는 draftIdentityReview: 접두 상세만 — 비슷한 이름·다른 접두 키는 그대로', async () => {
  const lookalike = { id: 'R1', gen: 'g1', creator: 'r1-old-creator', createdSeq: 3 };
  const storage = createStorage({ draft: { items: [plain()], updatedAt: 't', seq: 6, revs: { a: 1 }, done: { 'r1-old-creator': { t: 1, h: null, s: 'applied' } }, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openIdentityReviews: {} },
    'draftIdentityReviewX:R1:g1': lookalike, 'draftConflictReview:R1:g1': lookalike, 'draftBackup:R1:g1': lookalike, 'draftOpRejected:R1:g1': lookalike });
  const before = JSON.stringify(Object.keys(storage.data).sort().map(key => [key, storage.data[key]]).filter(([key]) => key !== 'draft' && key !== 'draftQueueStatus'));
  await processOnce(storage);
  assert.equal(JSON.stringify(Object.keys(storage.data).sort().map(key => [key, storage.data[key]]).filter(([key]) => key !== 'draft' && key !== 'draftQueueStatus')), before);
});
test('P2DE-B2-CORRUPT-CONTAINER-BLOCKS-ALL-CLEANUP (D08): 열린 목록 컨테이너가 손상이면 orphan 정리도 하지 않는다', async () => {
  const storage = createStorage({ draft: { items: [plain()], updatedAt: 't', seq: 6, revs: { a: 1 }, done: { 'r1-old-creator': { t: 1, h: null, s: 'applied' } }, resolved: {}, appliedOps: [], opResults: {}, openConflicts: [], openIdentityReviews: {} }, 'draftIdentityReview:R1:g1': s1Detail('R1', 'g1', 'r1-old-creator') });
  await processOnce(storage);
  assert.ok(storage.data['draftIdentityReview:R1:g1'], '손상 상태에서 정리됨');
});
test('P2DE-B2-DONE-PRUNE-PROTECTS-S1-BACKUP-CREATOR (D05): 생성 요청 완료 기록이 정리돼도 watermark 로 종결을 판정하고(정리), 정리된 해결의 백업은 완료 기록 없이도 복구된다', async () => {
  const storage = createStorage({ draft: { items: [plain()], updatedAt: 't', seq: 6, revs: { a: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, openIdentityReviews: {}, doneWatermark: Date.parse('2030-01-01T00:00:00.000Z') }, 'draftIdentityReview:R1:g1': s1Detail('R1', 'g1', 'r1-mh0abc03-pruned') });
  await processOnce(storage);
  assert.ok(!storage.data['draftIdentityReview:R1:g1'], 'watermark 로 종결된 생성 요청의 orphan 이 남음');
  const restore = restoreSeed({ extraDraft: { doneWatermark: Date.parse('2026-11-17T00:00:00.000Z') } });
  const DS = await storeClient(restore);
  assert.equal((await DS.submit(await restoreRequest(restore))).status, 'applied');
});

// ---- D. stale·완료 기록·재시도 대조 ---------------------------------------------------------------------
test('P2DE-B2-STALE-REFRESH-CRASH-SNAPSHOT (D01): stale 갱신 뒤 draft 실패 → 같은 gen 으로 stale 종결, 품목 미적용·백업 없음', async () => {
  const c = await conflictCase({ second: withM({ option: 'SET' }) });
  await patch(c.DS, c.storage, { id: 'a', item: withM({ option: 'BOX2' }), baseRev: c.storage.data.draft.revs.a });
  const genWrites = countKeyWrites(c.storage, `draftConflict:${c.conflictId}`);
  let failed = false;
  c.storage.failWhen = value => { if (!failed && value.draft) { failed = true; return true; } return false; };
  const requestId = c.DS.newRequestId();
  await c.DS.submit(resolveOp(c.conflictId, requestId), { timeout: 500 });
  c.storage.failWhen = null;
  await processOnce(c.storage);
  assert.equal(c.storage.data.draft.done[requestId].s, 'stale');
  assert.equal(itemIn(c.storage).option, 'BOX2');
  assert.deepEqual(c.storage.keys('draftBackup:'), []);
  assert.ok(new Set(genWrites.filter(value => value !== '<removed>')).size <= 1, '재처리에서 다른 gen 으로 다시 씀');
});
test('P2DE-B2-STALE-REFRESH-WRITE-FAIL (D02): stale 갱신 기록 쓰기 실패 → 재시도로 같은 gen·stale, 품목 미적용', async () => {
  const c = await conflictCase({ second: withM({ option: 'SET' }) });
  await patch(c.DS, c.storage, { id: 'a', item: withM({ option: 'BOX2' }), baseRev: c.storage.data.draft.revs.a });
  let failed = false;
  c.storage.failWhen = value => { if (!failed && hasOwn(value, `draftConflict:${c.conflictId}`)) { failed = true; return true; } return false; };
  const requestId = c.DS.newRequestId();
  await c.DS.submit(resolveOp(c.conflictId, requestId), { timeout: 500 });
  c.storage.failWhen = null;
  await processOnce(c.storage);
  assert.ok(failed);
  assert.equal(c.storage.data.draft.done[requestId].s, 'stale');
  assert.equal(itemIn(c.storage).option, 'BOX2');
});
test('P2DE-B2-VARIANT-LOST-RESPONSE-CONTROL (D06): 같은 requestId 다른 내용의 응답 유실은 원본 applied 가 아니라 rejected 로 회수', async () => {
  const storage = createStorage();
  const DS0 = await storeClient(storage);
  const requestId = DS0.newRequestId();
  assert.equal((await DS0.submit(collideOp(requestId, 'A'))).status, 'applied');
  const { DS } = await popupWithLostResponse(storage);
  // HEAD N-2b RB-5(원자 설계 v3 §1, 사용자 결정): hashless·hv1·형식 손상·digest 불일치(variant 증거 포함)는 응답 유실 회수에서 귀속하지 않고 unverified — 이전 기대값 rejected
  const variant = await DS.submit(collideOp(requestId, 'B'));
  assert.ok(!['applied', 'duplicate'].includes(variant.status));
  assert.equal(variant.status, 'error');
  assert.equal(variant.unverified, true);
});
test('P2DE-B2-RESOLVE-LOST-RESPONSE-REOPEN (D11): 해결 응답 유실 뒤 다른 페이지는 결과를 성공으로 단정하지 않는다(검증 불가)', async () => {
  const { storage, conflictId, requestId } = await resolveCase();
  const { DS } = await popupWithLostResponse(storage);
  assert.equal((await DS.submit(resolveOp(conflictId, requestId))).status, 'applied');
  const reopened = await storeClient(storage);
  const seen = [];
  reopened.watchApplied(requestId, result => seen.push(result));
  await sleep(150);
  assert.equal(seen[0]?.status, 'error');
  assert.equal(seen[0]?.unverified, true);
});
test('P2DE-B2-REQUEUE-INTERRUPT (D12): 재대기 중 격리 키 제거가 실패해도 효과는 1회', async () => {
  const storage = createStorage(seedDraft([]));
  const op = collideOp('r1-mh0abc04-requeue', '재대기 상품');
  await storage.set({ 'draftOpRejected:r1-mh0abc04-requeue': { op, kind: 'error', reason: '일시 오류', at: 't' } });
  let failedOnce = false;
  storage.failRemove = key => { if (!failedOnce && key.startsWith('draftOpRejected:')) { failedOnce = true; return true; } return false; };
  await storage.ensureWorker().deliver({ type: 'DRAFT_REQUEUE' }).catch(() => {});
  storage.failRemove = null;
  await settle(storage);
  await storage.ensureWorker().deliver({ type: 'DRAFT_REQUEUE' }).catch(() => {});
  await settle(storage);
  assert.equal(storage.data.draft.items.filter(item => item.name === '재대기 상품').length, 1, '효과가 1회가 아님');
});


// ======================= B②-R: B2-N1 손상 백업 전체 거부·정상 백업 회귀 대조 (Codex B② 보고서 §7) =======================
// 공통: 현재 목록 a(·b)와 백업 항목(entry.current = 해결 직전 값). 식별 메타(origin·extracted)는 현재와 같게 맞춰 메타 충돌이 아닌 백업 검증만 보게 한다.
const N1_ORIGIN = meta('attr:data-seller=A');
const n1Current = (extra = {}) => withM({ option: 'SET', origin: N1_ORIGIN, ...extra });
const n1Backed = (fields, extra = {}) => ({ id: 'a', source: 'G마켓', url: '', origin: N1_ORIGIN, extracted: { ...EXT }, ...fields, ...extra });
const n1Ship = (extra = {}) => ({ id: 's', name: '배송비', option: '', quantity: 1, totalPrice: 3000, source: 'G마켓', url: '', shipping: { status: 'paid', sellerKey: 'A', evidence: '' }, ...extra });
function n1Seed({ items = [n1Current()], entries, revs = { a: 5 } } = {}) {
  return createStorage({
    draft: { items, updatedAt: '2026-11-17T00:00:00.000Z', seq: 6, revs, done: {}, resolved: { C1: { r: 'R1', at: 't' } }, appliedOps: [], opResults: {}, openConflicts: {} },
    'draftBackup:C1:R1': { conflict: { id: 'C1', items: entries }, choices: Object.fromEntries(entries.map(entry => [entry?.itemId, 'incoming'])), resolvedAt: 't', requestId: 'R1' }
  });
}
const n1Entry = (itemId, current, incoming = current) => ({ itemId, kind: 'both-modified', current, incoming, currentRev: 3 });
const N1_VALID = { name: '풀', option: 'BOX', quantity: 1, totalPrice: 1000 };
async function n1AssertRejected(storage, itemIds, label) {
  const before = b2Snapshot(storage);
  const backupBytes = JSON.stringify(storage.data['draftBackup:C1:R1']);
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  const request = { type: 'restore-backup', source: 'editor', backupKey: 'draftBackup:C1:R1', itemIds, baseRevs: Object.fromEntries(itemIds.map(id => [id, storage.data.draft.revs[id] ?? 0])), backupDigest: await backupDigestOf(storage, 'draftBackup:C1:R1'), requestId };
  const result = await DS.submit(request);
  await settle(storage);
  const after = b2Snapshot(storage);
  assert.notEqual(result.status, 'applied', `${label}: 손상 백업 복구가 applied`);                         // (1)(8)
  assert.equal(result.status, 'invalid', `${label}: 상태 ${result.status}`);
  assert.equal(result.code, 'backup-invalid', `${label}: 사유 ${result.code}/${result.error}`);             // (2)
  assert.deepEqual(after.items, before.items, `${label}: 품목이 바뀜(부분 적용)`);                           // (3)(7)
  assert.deepEqual(after.revs, before.revs, `${label}: rev 가 바뀜`);                                       // (4)
  assert.equal(after.seq, before.seq, `${label}: seq 가 바뀜`);                                             // (5)
  assert.equal(JSON.stringify(storage.data['draftBackup:C1:R1']), backupBytes, `${label}: 백업 bytes 가 바뀜`); // (6)
  assert.equal(storage.data.draft.done[requestId]?.s, 'invalid', `${label}: 완료 기록 ${JSON.stringify(storage.data.draft.done[requestId])}`); // (8)
  assert.notEqual(storage.data.draft.opResults[requestId]?.status, 'applied', `${label}: opResults 가 applied`);
  assert.ok(!storage.data.draft.appliedOps.includes(requestId), `${label}: appliedOps 에 기록됨`);
}
for (const [label, entries, itemIds = ['a'], items] of [
  ['EMPTY_CURRENT', [n1Entry('a', {})]],
  ['EMPTY_CURRENT_P1_NO_META', [n1Entry('a', {})], ['a'], [{ id: 'a', name: '원본', option: 'BOX', quantity: 3, totalPrice: 9000, source: '직접 추가', url: '' }]], // Codex B2-N1 반례 1 그대로
  ['MISSING_NAME', [n1Entry('a', n1Backed({ option: 'BOX', quantity: 1, totalPrice: 1000 }))]],
  ['MISSING_QUANTITY', [n1Entry('a', n1Backed({ name: '풀', option: 'BOX', totalPrice: 1000 }))]],
  ['MISSING_TOTALPRICE', [n1Entry('a', n1Backed({ name: '풀', option: 'BOX', quantity: 1 }))]],
  ['TYPE_NAME_NUMBER', [n1Entry('a', n1Backed({ ...N1_VALID, name: 123 }))]],
  ['TYPE_OPTION_NUMBER', [n1Entry('a', n1Backed({ ...N1_VALID, option: 7 }))]],
  ['TYPE_QUANTITY_STRING', [n1Entry('a', n1Backed({ ...N1_VALID, quantity: '3' }))]],
  ['TYPE_TOTALPRICE_STRING', [n1Entry('a', n1Backed({ ...N1_VALID, totalPrice: '1000' }))]],
  ['TYPE_OPTIONTEXT_OBJECT', [n1Entry('a', n1Backed({ ...N1_VALID, optionText: { v: 1 } }))]],
  ['TYPE_QUANTITYSTATUS_NUMBER', [n1Entry('a', n1Backed({ ...N1_VALID, quantityStatus: 1 }))]],
  ['NUMBER_QUANTITY_NEGATIVE', [n1Entry('a', n1Backed({ ...N1_VALID, quantity: -1 }))]],
  ['NUMBER_QUANTITY_FRACTION', [n1Entry('a', n1Backed({ ...N1_VALID, quantity: 1.5 }))]],
  ['NUMBER_TOTALPRICE_NEGATIVE', [n1Entry('a', n1Backed({ ...N1_VALID, totalPrice: -100 }))]],
  ['ITEM_ID_MISMATCH', [n1Entry('a', n1Backed({ ...N1_VALID, id: 'zz' }))]],
  ['SHIPPING_NOT_OBJECT', [n1Entry('s', { ...n1Ship(), shipping: [] })], ['s'], [n1Ship()]],
  ['SHIPPING_STATUS_UNKNOWN_VALUE', [n1Entry('s', n1Ship({ shipping: { status: 'bogus', sellerKey: 'A', evidence: '' } }))], ['s'], [n1Ship()]],
  ['SHIPPING_CONFIRMED_NOT_BOOLEAN', [n1Entry('s', n1Ship({ shipping: { status: 'free', sellerKey: 'A', evidence: '', confirmedByUser: 'yes' } }))], ['s'], [n1Ship()]],
  ['SHIPPING_MISSING_STATUS', [n1Entry('s', n1Ship({ shipping: { sellerKey: 'A', evidence: '' } }))], ['s'], [n1Ship()]],
  ['DUPLICATE_ITEMID_DIFFERENT', [n1Entry('a', n1Backed({ ...N1_VALID, option: 'FIRST' })), n1Entry('a', n1Backed({ ...N1_VALID, option: 'SECOND' }))]],
  ['DUPLICATE_ITEMID_SAME', [n1Entry('a', n1Backed(N1_VALID)), n1Entry('a', n1Backed(N1_VALID))]],
  ['PARTIAL_TARGETED', [n1Entry('a', n1Backed(N1_VALID)), n1Entry('b', {})], ['a', 'b'], [n1Current(), n1Current({ id: 'b' })]],
  ['PARTIAL_UNTARGETED', [n1Entry('a', n1Backed(N1_VALID)), n1Entry('b', {})], ['a'], [n1Current(), n1Current({ id: 'b' })]]
]) {
  test(`P2DE-B2-RESTORE-CORRUPT-BACKUP-MATRIX-N1 [${label}] (B2-N1): 손상·불명확한 백업은 전체 backup-invalid — 품목·rev·seq·백업 bytes 불변, 부분 적용·applied 기록 없음`, async () => {
    const revs = Object.fromEntries((items || [n1Current()]).map(item => [item.id, 5]));
    const storage = n1Seed({ items: items || [n1Current()], entries, revs });
    await n1AssertRejected(storage, itemIds, label);
  });
}
// 정상 백업 회귀 대조: 기존 스키마가 정상으로 허용하는 값(0·빈 문자열·선택 필드 없음·quantityStatus ''·배송비 확인 false 등)은 계속 복구된다(오탐 거부 금지)
for (const [label, backed, itemId = 'a', current, check] of [
  ['ZERO_QUANTITY_UNKNOWN', n1Backed({ name: '풀', option: 'BOX', quantity: 0, quantityStatus: 'unknown', totalPrice: 0 }), 'a', undefined, item => item.quantity === 0 && item.quantityStatus === 'unknown' && item.totalPrice === 0],
  ['EMPTY_STRINGS', n1Backed({ name: '', option: '', quantity: 1, totalPrice: 0 }), 'a', undefined, item => item.name === '' && item.option === ''],
  ['OPTIONAL_FIELDS_ABSENT', n1Backed({ name: '풀', quantity: 2, totalPrice: 2000 }), 'a', undefined, item => item.quantity === 2 && !('option' in item) && !('optionText' in item)],
  ['QUANTITYSTATUS_EMPTY_STRING', n1Backed({ ...N1_VALID, quantityStatus: '' }), 'a', undefined, item => item.quantityStatus === ''],
  ['OPTIONTEXT_PRESENT', n1Backed({ ...N1_VALID, optionText: '80g / 2500매' }), 'a', undefined, item => item.optionText === '80g / 2500매'],
  ['SHIPPING_UNKNOWN_CONFIRMED_FALSE', n1Ship({ totalPrice: 0, shipping: { status: 'unknown', sellerKey: 'A', evidence: '', confirmedByUser: false } }), 's', n1Ship(), item => item.shipping.status === 'unknown' && item.shipping.confirmedByUser === false && item.totalPrice === 0],
  ['SHIPPING_FREE_CONFIRMED_TRUE', n1Ship({ totalPrice: 0, shipping: { status: 'free', sellerKey: 'A', evidence: '', confirmedByUser: true } }), 's', n1Ship(), item => item.shipping.status === 'free' && item.shipping.confirmedByUser === true],
  ['P1_PLAIN_NO_META', { id: 'a', name: '원본', option: 'BOX', quantity: 3, totalPrice: 9000, source: '직접 추가', url: '' }, 'a', { id: 'a', name: '바뀐', option: 'SET', quantity: 1, totalPrice: 1000, source: '직접 추가', url: '' }, item => item.name === '원본' && item.quantity === 3 && item.totalPrice === 9000]
]) {
  test(`P2DE-B2-RESTORE-VALID-BACKUP-CONTROL [${label}] (B2-N1 대조): 기존 스키마가 허용하는 값의 백업은 계속 applied`, async () => {
    const cur = current || n1Current();
    const storage = n1Seed({ items: [cur], entries: [n1Entry(itemId, backed, cur)], revs: { [itemId]: 5 } });
    const DS = await storeClient(storage);
    const backupBytes = JSON.stringify(storage.data['draftBackup:C1:R1']);
    const result = await DS.submit({ type: 'restore-backup', source: 'editor', backupKey: 'draftBackup:C1:R1', itemIds: [itemId], baseRevs: { [itemId]: 5 }, backupDigest: await backupDigestOf(storage, 'draftBackup:C1:R1') });
    await settle(storage);
    assert.equal(result.status, 'applied', `${label}: ${result.status}/${result.code}`);
    const restored = storage.data.draft.items.find(item => item.id === itemId);
    assert.ok(check(restored), `${label}: 복구 값 ${JSON.stringify(restored)}`);
    assert.equal(storage.data.draft.seq, 7);
    assert.equal(JSON.stringify(storage.data['draftBackup:C1:R1']), backupBytes);
  });
}

// 규격(option) 복구 세 경우 구분(사용자 결정 2026-11-19 3항): 백업 원본의 option 없음 / null / 빈 문자열.
//  §14-7-15 "원본에 없는 필드는 지운다" — 각 경우 복구 뒤 option 상태와 기존 정규화 해석(normalizeSpec: 없음·null → EA, '' → ''),
//  Excel 규격 열, 그리고 name·quantity·totalPrice(백업 값)·origin·extracted·shipping(현재 값) 이 의도대로인지 확인한다.
for (const [label, optionField, expectOption, expectSpec] of [
  ['OPTION_ABSENT', {}, undefined, 'EA'],
  ['OPTION_NULL', { option: null }, null, 'EA'],
  ['OPTION_EMPTY_STRING', { option: '' }, '', '']
]) {
  test(`P2DE-B2-RESTORE-VALID-BACKUP-CONTROL [${label}] (B2-N1 대조·규격 복구): 복구 뒤 option ${expectOption === undefined ? '필드 없음' : JSON.stringify(expectOption)}, 규격 해석 ${JSON.stringify(expectSpec)}, 다른 사용자 필드·식별 메타 의도대로`, async () => {
    const cur = n1Current();
    const backed = n1Backed({ name: '복구 품명', quantity: 2, totalPrice: 2000, ...optionField });
    const storage = n1Seed({ items: [cur], entries: [n1Entry('a', backed, cur)], revs: { a: 5 } });
    const DS = await storeClient(storage);
    const result = await DS.submit({ type: 'restore-backup', source: 'editor', backupKey: 'draftBackup:C1:R1', itemIds: ['a'], baseRevs: { a: 5 }, backupDigest: await backupDigestOf(storage, 'draftBackup:C1:R1') });
    await settle(storage);
    assert.equal(result.status, 'applied', `${label}: ${result.status}/${result.code}`);
    const item = clone(itemIn(storage));
    if (expectOption === undefined) assert.ok(!hasOwn(item, 'option'), `${label}: option 필드가 남음 ${JSON.stringify(item.option)}`);
    else assert.equal(item.option, expectOption, `${label}: option`);
    const U = await b2Utils();
    assert.equal(U.normalizeItem(item).option, expectSpec, `${label}: 정규화 규격 해석`);
    assert.equal(U.exportRows([item])[1][1], expectSpec, `${label}: Excel 규격 열`);
    assert.equal(item.name, '복구 품명');
    assert.equal(item.quantity, 2);
    assert.equal(item.totalPrice, 2000);
    assert.deepEqual(item.origin, clone(cur.origin), `${label}: origin 이 바뀜`);
    assert.deepEqual(item.extracted, clone(cur.extracted), `${label}: extracted 가 바뀜`);
    assert.equal(item.shipping, undefined, `${label}: shipping 이 생김`);
    assert.equal(storage.data.draft.seq, 7);
  });
}


// ======================= B③ 관측 시각·순서 안전 실패·oh:v1 (§14-7-18, Codex B③ 반례 56건·R8-I1~I20, Claude X1~X3) =======================
const b3Oh = async ex => { const U = await b2Utils(); return typeof U.ohOf === 'function' ? U.ohOf(ex) : undefined; };
async function b3Op(ex, { requestMs, extractedMs, tag, baseSeq = 0, oh = true, mall = 'G마켓' }) {
  const op = { type: 'import', source: 'popup', mall, baseSeq, requestId: rid(requestMs, tag), createdAt: new Date(requestMs).toISOString(), items: clone(ex.items.filter(item => item.selected)), coverage: clone(ex.coverage) };
  if (extractedMs !== undefined) op.extractedAt = typeof extractedMs === 'number' ? new Date(extractedMs).toISOString() : extractedMs;
  if (oh) { const value = await b3Oh(ex); if (value !== undefined) { op.oh = value; op.ohv = 1; } }
  return op;
}
const b3Products = storage => (storage.data.draft?.items || []).filter(item => !item.shipping);
const b3Reviews = storage => storage.keys('draftIdentityReview:').map(key => storage.data[key]).filter(value => value?.reason === 'observation-out-of-order');
// 첫 관측(apply) 뒤 두 번째 관측을 보낸다. second(ctx) 는 { ex, extractedMs, requestMs, tag, oh } 를 돌려준다.
async function b3Pair(first, second) {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const t = Date.now() - 3 * 3600000;
  const firstOp = await b3Op(first.ex, { requestMs: t, extractedMs: first.extractedMs ?? (t - 500), tag: 'first', oh: first.oh !== false });
  if (first.noTime) delete firstOp.extractedAt;
  assert.equal((await DS.submit(firstOp)).status, 'applied', '전제: 첫 관측 적용');
  await settle(storage);
  const before = b2Snapshot(storage);
  const spec = second(t);
  const secondOp = await b3Op(spec.ex, { requestMs: spec.requestMs, extractedMs: spec.extractedMs, tag: spec.tag, baseSeq: storage.data.draft.seq, oh: spec.oh !== false });
  if (spec.noTime) delete secondOp.extractedAt;
  const result = await DS.submit(secondOp);
  await settle(storage);
  return { storage, DS, firstOp, secondOp, result, before, t };
}
const B3_CART_3000 = () => extract(sellerCart('A', '3,000원'));
const B3_CART_3500 = () => extract(sellerCart('A', '3,500원'));
// P2 안전 통합: 11번가 운반용(B3_CART_*E). G마켓 B3_CART_* 와 같은 상품 1개·가격·배송비 2,500원.
const B3_CART_3000E = () => extract(sellerCartE('A', '3,000원'), ELEVENST);
const B3_CART_3500E = () => extract(sellerCartE('A', '3,500원'), ELEVENST);
const assertHeld = (ctx, label) => {
  const { storage, before, secondOp } = ctx;
  assert.deepEqual(clone(storage.data.draft.items), clone(before.items), `${label}: 보류인데 품목이 바뀜`);
  assert.deepEqual(clone(storage.data.draft.revs), clone(before.revs), `${label}: rev 가 바뀜`);
  const pointer = storage.data.draft.openIdentityReviews?.[secondOp.requestId];
  assert.ok(pointer && typeof pointer.gen === 'string', `${label}: S1 포인터 없음`);
  const detail = storage.data[`draftIdentityReview:${secondOp.requestId}:${pointer.gen}`];
  assert.equal(detail?.reason, 'observation-out-of-order', `${label}: S1 상세 없음`);
  assert.equal(storage.data.draft.done[secondOp.requestId]?.s, 'applied');
  assert.equal(storage.data.draft.opResults[secondOp.requestId]?.observation, 'out-of-order', `${label}: 결과에 보류 표시 없음`);
  assert.notEqual(storage.data.draft.opResults[secondOp.requestId]?.unchanged, true);
};
const assertUnchanged = (ctx, label, { advanced }) => {
  const { storage, before, firstOp, secondOp } = ctx;
  assert.deepEqual(clone(storage.data.draft.items.map(({ provenance, ...rest }) => rest)), clone(before.items.map(({ provenance, ...rest }) => rest)), `${label}: 값·id 가 바뀜`);
  assert.deepEqual(clone(storage.data.draft.revs), clone(before.revs), `${label}: rev 가 바뀜`);
  assert.equal(storage.data.draft.seq, before.seq + 1, `${label}: seq 가 1 이 아니게 증가`);
  assert.equal(storage.data.draft.opResults[secondOp.requestId]?.unchanged, true, `${label}: unchanged 표시 없음`);
  assert.equal(b3Reviews(storage).length, 0, `${label}: 같은 관측인데 S1`);
  const expected = advanced ? secondOp.requestId : firstOp.requestId;
  for (const item of storage.data.draft.items.filter(entry => entry.source === 'G마켓')) {
    assert.equal(item.provenance?.requestId, expected, `${label}: provenance 가 ${advanced ? '전진하지 않음' : '약화·변경됨'}`);
  }
};

// ---- A. popup oh·재사용 (R4-N4 포함) ---------------------------------------------------------------------------------
test('P2DE-B3-OH-SELLER-EVIDENCE (A09·R4-N4): 판매자 값은 같고 sellerEvidence 만 바뀐 재판독은 다른 oh — 미완료 재클릭이 이전 op 를 재사용하지 않음', async () => {
  const strong = extract(twoProductsE([971]), ELEVENST);
  const weak = clone(strong);
  for (const item of weak.items) if (!item.shipping && item.origin) item.origin.sellerEvidence = 'class';
  weak.extractedAt = new Date(Date.parse(strong.extractedAt) + 5).toISOString();
  const op = await reuseCase(strong, weak, ELEVENST);
  assert.equal(op.items.find(item => !item.shipping)?.origin?.sellerEvidence, 'class', '근거가 바뀌었는데 이전 op 재사용');
  assert.equal(op.extractedAt, weak.extractedAt);
});
test('P2DE-B3-OH-LINE-EVIDENCE (A10·R4-N4): line 값은 같고 lineEvidence 만 바뀐 재판독은 다른 oh — 새 op', async () => {
  const base = extract(twoProductsE([972], { lineless: true }), ELEVENST);
  const changed = clone(base);
  for (const item of changed.items) if (!item.shipping && item.origin) item.origin.lineEvidence = 'basket_sequence';
  changed.extractedAt = new Date(Date.parse(base.extractedAt) + 5).toISOString();
  const op = await reuseCase(base, changed, ELEVENST);
  assert.equal(op.items.find(item => !item.shipping)?.origin?.lineEvidence, 'basket_sequence', '근거가 바뀌었는데 이전 op 재사용');
});
for (const field of ['sellerEvidence', 'memberEvidence']) {
  test(`P2DE-B3-OH-SHIPPING-EVIDENCE [${field}] (A11·A12·R4-N4): 배송 그룹 ${field} 만 바뀐 재판독은 다른 oh — 새 op`, async () => {
    const base = B3_CART_3000E();
    const changed = clone(base);
    const ship = changed.items.find(item => item.shipping);
    assert.ok(ship?.shipping?.group, '전제: 배송 그룹 근거');
    ship.shipping.group[field] = `${ship.shipping.group[field]}-changed`;
    changed.extractedAt = new Date(Date.parse(base.extractedAt) + 5).toISOString();
    const op = await reuseCase(base, changed, ELEVENST);
    assert.equal(op.items.find(item => item.shipping)?.shipping?.group?.[field], ship.shipping.group[field], `${field} 가 바뀌었는데 이전 op 재사용`);
  });
}
test('P2DE-B3-OH-EVIDENCE-SAME 대조: 값·근거가 같은 재추출은 같은 oh — 미완료 재클릭이 첫 op(첫 extractedAt)를 재사용', async () => {
  const first = B3_CART_3000E();
  const second = clone(first);
  second.extractedAt = new Date(Date.parse(first.extractedAt) + 5).toISOString();
  const op = await reuseCase(first, second, ELEVENST);
  assert.equal(op.extractedAt, first.extractedAt, '같은 관측인데 새 op');
});
test('P2DE-B3-OH-UNSELECTED-ROW (A13): 미선택 행의 값만 바뀌어도 다른 oh — 새 op, 적용 뒤 미선택 품목은 추가·제외·삭제되지 않음', async () => {
  const base = extract(twoProductsE([973, 974]), ELEVENST);
  const unselected = base.items.find(item => !item.shipping && item.name.includes('974'));
  unselected.selected = false;
  const changed = clone(base);
  const row = changed.items.find(item => !item.shipping && item.name.includes('974'));
  row.totalPrice = 9999;
  if (row.extracted) row.extracted.totalPrice = 9999;
  changed.extractedAt = new Date(Date.parse(base.extractedAt) + 5).toISOString();
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, ...base }, ELEVENST);
  storage.failures = 1;
  await popup.importCart();
  popup.window.chrome.tabs.sendMessage = async () => clone({ ok: true, ...changed });
  await popup.importCart();
  popup.close();
  await settle(storage);
  const ops = opsWritten(storage);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].extractedAt, changed.extractedAt, '미선택 행이 바뀌었는데 이전 op 재사용');
  assert.ok(!storage.data.draft.items.some(item => item.name.includes('974')), '미선택 품목이 목록에 들어감');
  assert.ok(!storage.data.draft.items.some(item => item.excluded), '관측 변화만으로 제외 표시');
});
test('P2DE-B3-OH-SHIPPING-MULTIPLICITY 대조: 같은 배송 행 1 ↔ 2 는 다른 관측 — 새 op', async () => {
  const one = B3_CART_3000E();
  const two = clone(one);
  two.items.push(clone(two.items.find(item => item.shipping)));
  two.extractedAt = new Date(Date.parse(one.extractedAt) + 5).toISOString();
  const op = await reuseCase(one, two, ELEVENST);
  assert.equal(op.items.filter(item => item.shipping).length, 2, '배송 행 수가 바뀌었는데 이전 op 재사용');
});
test('P2DE-B3-OH-COVERAGE-ARRAY-ORDER 대조 (A14): coverage 배열(products) 원소 순서만 다르면 같은 oh — 첫 op 재사용', async () => {
  const first = extract(twoProductsE([975, 976]), ELEVENST);
  assert.ok(Array.isArray(first.coverage?.products) && first.coverage.products.length >= 2, '전제: coverage.products');
  const second = clone(first);
  second.coverage.products = [...second.coverage.products].reverse();
  second.extractedAt = new Date(Date.parse(first.extractedAt) + 5).toISOString();
  const op = await reuseCase(first, second, ELEVENST);
  assert.equal(op.extractedAt, first.extractedAt, '배열 순서만 다른데 새 op');
});
test('P2DE-B3-OH-WHITELIST-GUARD (A15·R8-I20): 두 추출기의 실제 coverage 키가 모두 oh:v1 whitelist 안에 있다(추출기가 근거를 추가하면 oh:v2 필요)', async () => {
  const { extractFixture, ELEVENST } = require('./helpers/dom');
  const U = await b2Utils();
  assert.ok(Array.isArray(U.OH_COVERAGE_FIELDS), 'OH_COVERAGE_FIELDS 없음');
  for (const result of [extractFixture('gmarket-G02-mixed-sellers.html'), extractFixture('elevenst-E03-multi-seller.html', ELEVENST), B3_CART_3000()]) {
    for (const key of Object.keys(result.coverage || {})) assert.ok(U.OH_COVERAGE_FIELDS.includes(key), `oh:v1 whitelist 밖 coverage 키: ${key}`);
  }
});
test('P2DE-B3-OH-ERROR-FAIL-CLOSED (A16): oh 계산이 실패하면 요청을 만들지 않고 오류를 표시한다(fallback 없음), 다음 정상 클릭은 정상 저장', async () => {
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, ...B3_CART_3000E() }, ELEVENST);
  const real = popup.window.HelperUtils.canonDigest;
  popup.window.HelperUtils.canonDigest = async () => { throw new Error('digest unavailable'); };
  const text = await popup.importCart();
  assert.equal(opsWritten(storage).length, 0, 'oh 계산 실패인데 요청이 기록됨');
  assert.ok(/실패|오류/.test(text) && !/저장했습니다/.test(text), `오류 문구 아님: ${text}`);
  popup.window.HelperUtils.canonDigest = real;
  await popup.importCart();
  popup.close();
  await settle(storage);
  assert.equal(opsWritten(storage).length, 1);
  assert.equal(b3Products(storage).length, 1);
});
async function inversionCase({ laterFails }) {
  const storage = createStorage();
  const exA = B3_CART_3000E(); // P2 안전 통합: 11번가 운반
  const exB = clone(B3_CART_3500E());
  const popup = await openPopup(storage, { ok: true, ...exA }, ELEVENST);
  const real = popup.window.HelperUtils.canonDigest;
  let calls = 0;
  popup.window.HelperUtils.canonDigest = async (prefix, value) => {
    if (prefix === 'oh:v1' && calls++ === 0) await sleep(300); // 첫 클릭(A)의 관측 해시만 늦게 끝난다
    return real(prefix, value);
  };
  popup.startImport(); // A
  await sleep(60);
  popup.window.chrome.tabs.sendMessage = laterFails ? async () => { throw new Error('탭 응답 없음'); } : async () => clone({ ok: true, ...exB });
  popup.startImport(); // B
  await sleep(600);
  await popup.settle();
  const text = popup.window.document.getElementById('message').textContent;
  popup.close();
  await settle(storage);
  return { storage, exA, exB, text };
}
test('P2DE-B3-POPUP-ASYNC-INVERSION (A17·Q8): 먼저 시작한 관측 해시가 나중 클릭보다 늦게 끝나면 그 결과는 폐기 — 요청은 나중 클릭(B) 하나', async () => {
  const { storage, exB } = await inversionCase({ laterFails: false });
  const ops = opsWritten(storage);
  assert.equal(ops.length, 1, `요청 ${ops.length}건`);
  assert.equal(ops[0].extractedAt, exB.extractedAt, '폐기돼야 할 앞선 클릭(A)의 요청이 저장됨');
  assert.equal(b3Products(storage)[0]?.totalPrice, 3500);
});
test('P2DE-B3-POPUP-ASYNC-INVERSION-LATER-FAILS (Q8): 나중 클릭이 실패해도 폐기된 앞선 결과를 자동 제출하지 않는다', async () => {
  const { storage, text } = await inversionCase({ laterFails: true });
  assert.equal(opsWritten(storage).length, 0, '폐기된 앞선 결과가 제출됨');
  assert.ok(!/저장했습니다/.test(text), `저장 성공 문구: ${text}`);
});
test('P2DE-B3-SAME-SNAPSHOT (Q1): popup op 의 oh·extractedAt·items 는 같은 추출 결과(관측 스냅샷) 하나에서 만들어진다', async () => {
  const ex = B3_CART_3000E();
  const storage = createStorage();
  const popup = await openPopup(storage, { ok: true, ...ex }, ELEVENST);
  await popup.importCart();
  popup.close();
  await settle(storage);
  const [op] = opsWritten(storage);
  assert.equal(op.extractedAt, ex.extractedAt);
  assert.equal(op.oh, await b3Oh(ex), 'op oh 가 같은 추출 결과의 oh 가 아님');
  assert.equal(op.ohv, 1);
  assert.deepEqual(clone(op.items.map(item => item.name)), ex.items.filter(item => item.selected).map(item => item.name));
});

// ---- hash(Q1) -------------------------------------------------------------------------------------------------------
test('P2DE-B3-HV2-COMPAT (D01·D03·Q1): oh·ohv 는 OP_CONTENT_FIELDS 끝에 추가 — 기존 필드·순서·시각 없는 import hash 불변, 새 op 는 고정 hash, 같은 requestId 다른 oh 는 rejected', async () => {
  const U = await b2Utils();
  const before = ['type', 'mall', 'baseSeq', 'items', 'changes', 'conflictId', 'choices', 'seen', 'complete', 'coverage', 'partial', 'reviewId', 'gen', 'seenGen', 'pairs', 'leftovers', 'apply', 'extractedAt', 'digest', 'confirm', 'backupKey', 'itemIds', 'baseRevs', 'backupDigest'];
  assert.deepEqual(clone(U.OP_CONTENT_FIELDS.slice(0, before.length)), before, '기존 hash 필드·순서가 바뀜');
  // A2(cond3:50): 해제 결속 필드(replacesUnverifiable·blockerId·recordDigest)가 oh·ohv 뒤에 추가됨 — 없는 필드는 opContent 에서 빠지므로 기존 hash 불변. 이전 기대값 ['oh','ohv'].
  // P-8 조건 ② D-8(a, 사용자 결정 2026-12-03): 복구·확인 op 결속 필드 7개가 recordDigest 뒤에 추가됨 — 없는 필드는 opContent 에서 빠지므로 아래 기존 import hash 단언은 그대로 통과(기존 hash 불변). 이전 기대값 ['oh','ohv','replacesUnverifiable','blockerId','recordDigest'].
  assert.deepEqual(clone(U.OP_CONTENT_FIELDS.slice(before.length)), ['oh', 'ohv', 'replacesUnverifiable', 'blockerId', 'recordDigest', 'statusRequestId', 'digestVersion', 'itemsDigest', 'entryId', 'sourceKey', 'sourceRecordDigest', 'sourceDigest', 'resolution', 'itemId', 'choice']); // 기대 변경(2026-12-04 승인): S1 수동 폐기 resolution 끝 추가 / 기대 변경(2026-12-04 승인, M-81-2 excluded-repair): itemId·choice 끝 추가 — 없는 필드는 opContent 에서 빠지므로 기존 hash 불변
  const legacy = { type: 'import', source: 'popup', requestId: 'r1-x-1', createdAt: '2026-11-19T00:00:00.000Z', mall: 'G마켓', baseSeq: 3, extractedAt: '2026-11-19T00:00:00.000Z', items: [{ id: 'a', name: '풀', option: 'EA', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '' }], coverage: { complete: true } };
  assert.equal(U.canonDigestSync('op:v1', U.opContent(legacy)), 's256:licfqAeBjhrWUzswcao92YOtISOsd1WtzPFmh_iBqVg', 'oh 없는 기존 import 의 hv:2 가 바뀜');
  const withOh = { ...legacy, oh: 's256:abc', ohv: 1 };
  const h1 = U.canonDigestSync('op:v1', U.opContent(withOh));
  assert.notEqual(h1, 's256:licfqAeBjhrWUzswcao92YOtISOsd1WtzPFmh_iBqVg');
  assert.equal(U.canonDigestSync('op:v1', U.opContent(clone(withOh))), h1, '같은 고정 op 의 hash 가 다름');
  const storage = createStorage();
  const DS = await storeClient(storage);
  const op = await b3Op(B3_CART_3000(), { requestMs: Date.now() - 1000, extractedMs: Date.now() - 1500, tag: 'hv2' });
  assert.equal((await DS.submit(clone(op))).status, 'applied');
  assert.equal((await DS.submit(clone(op))).status, 'duplicate', '같은 고정 op 재전송이 duplicate 아님');
  assert.equal((await DS.submit({ ...clone(op), oh: 's256:other' })).status, 'rejected', '같은 requestId·다른 oh 가 rejected 아님');
});

// ---- B. 판정·적용 ----------------------------------------------------------------------------------------------------
test('P2DE-B3-NEWER-SAME-VALUE (A03·B18·R8-I5): 신뢰 가능한 더 새 같은 관측 → applied·unchanged, 값·id·rev 불변, seq+1, provenance 전진', async () => {
  const ex = B3_CART_3000();
  const ctx = await b3Pair({ ex }, t => ({ ex, requestMs: t + 5000, extractedMs: t + 4000, tag: 'newersame' }));
  assertUnchanged(ctx, '더 새 같은 관측', { advanced: true });
  const prov = b3Products(ctx.storage)[0].provenance;
  assert.equal(prov.extractedAt, ctx.secondOp.extractedAt);
  assert.equal(prov.clock, 'trusted');
  assert.equal(prov.appliedSeq, ctx.storage.data.draft.seq);
  assert.equal(prov.oh, ctx.secondOp.oh);
  assert.equal(prov.ohv, 1);
});
for (const [label, spec] of Object.entries({
  OLDER: t => ({ requestMs: t + 5000, extractedMs: t - 5000 }),
  TIE: t => ({ requestMs: t + 5000, extractedMs: t - 800 }),
  UNTRUSTED: t => ({ requestMs: t + 5000, extractedMs: t + 9000 }),
  UNKNOWN: t => ({ requestMs: t + 5000, noTime: true })
})) {
  test(`P2DE-B3-OLDER-SAME-VALUE [${label}] (B16·B17·R8-I8): 오래됨·판정 불가 같은 관측 → unchanged, 신뢰 provenance 유지(약화·후퇴 없음)`, async () => {
    const ex = B3_CART_3000();
    const ctx = await b3Pair({ ex }, t => ({ ex, tag: `same${label.toLowerCase()}`, ...spec(t) }));
    assertUnchanged(ctx, label, { advanced: false });
    assert.equal(b3Products(ctx.storage)[0].provenance.clock, 'trusted');
  });
}
test('P2DE-B3-UNCHANGED-REQUIRES-OH (Q1): oh 가 없거나 ohv 가 다르면 값이 같아도 unchanged 로 보지 않는다(판정 불가 → 보류)', async () => {
  for (const [label, mutate] of Object.entries({ NO_OH: op => { delete op.oh; delete op.ohv; }, OHV_2: op => { op.ohv = 2; } })) {
    const storage = createStorage();
    const DS = await storeClient(storage);
    const t = Date.now() - 3 * 3600000;
    const ex = B3_CART_3000();
    assert.equal((await DS.submit(await b3Op(ex, { requestMs: t, extractedMs: t - 500, tag: 'base' }))).status, 'applied');
    await settle(storage);
    const op = await b3Op(ex, { requestMs: t + 5000, extractedMs: t - 300, tag: `nooh${label}`, baseSeq: storage.data.draft.seq });
    mutate(op);
    await DS.submit(op);
    await settle(storage);
    assert.notEqual(storage.data.draft.opResults[op.requestId]?.unchanged, true, `${label}: 관측 정보 없이 unchanged`);
    assert.equal(b3Products(storage)[0].totalPrice, 3000);
  }
});
for (const [label, setup, expectHold] of [
  ['CUR_TRUSTED_INC_NOTIME_DIFF', { first: {}, second: { noTime: true, oh: false } }, true],
  ['CUR_UNKNOWN_INC_TRUSTED_DIFF', { first: { noTime: true }, second: {} }, true],
  ['CUR_UNKNOWN_INC_NOTIME_DIFF', { first: { noTime: true }, second: { noTime: true } }, false]
]) {
  test(`P2DE-B3-LEGACY-NO-TIME [${label}] (B12·Q4·R8-I15): 관측 시각 없는 쪽이 있으면 ${expectHold ? '판정 불가 → 보류(S1), 값 보존' : '둘 다 시각 없음 → P1 교체, provenance clock unknown'}`, async () => {
    const ctx = await b3Pair({ ex: B3_CART_3500(), ...setup.first }, t => ({ ex: B3_CART_3000(), requestMs: t + 5000, extractedMs: t + 4000, tag: label.toLowerCase().replace(/_/g, ''), ...setup.second }));
    if (expectHold) {
      assertHeld(ctx, label);
      assert.equal(b3Products(ctx.storage)[0].totalPrice, 3500);
    } else {
      assert.equal(b3Products(ctx.storage).length, 1);
      assert.equal(b3Products(ctx.storage)[0].totalPrice, 3000, 'P1 교체가 안 됨');
      assert.equal(b3Products(ctx.storage)[0].provenance?.clock, 'unknown');
      assert.equal(b3Reviews(ctx.storage).length, 0);
    }
  });
}
test('P2DE-B3-LEGACY-NO-PROVENANCE-P1 대조 (L10): provenance 없는 현재 품목 + 새 관측 → P1 교체 규칙 그대로, 추가 품목에 provenance', async () => {
  const storage = createStorage({ draft: { items: [plain({ id: 'old', name: '[테스트] 볼펜', source: 'G마켓', totalPrice: 3500 })], updatedAt: 't', seq: 1, revs: { old: 1 }, born: { old: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {} } });
  const DS = await storeClient(storage);
  const t = Date.now() - 3 * 3600000;
  const op = await b3Op(B3_CART_3000(), { requestMs: t, extractedMs: t - 500, tag: 'p1', baseSeq: 1 });
  assert.equal((await DS.submit(op)).status, 'applied');
  await settle(storage);
  assert.ok(!itemIn(storage, 'old'), 'P1 교체(rev ≤ baseSeq 제거)가 안 됨');
  assert.equal(b3Products(storage)[0]?.provenance?.requestId, op.requestId);
  assert.equal(b3Reviews(storage).length, 0);
});
for (const [label, tag, spec] of [
  ['TIE-1001', 'ctie1001', (mk, t) => mk(t + 1001, t + 501, 'ctie1001')],
  ['AFTER-2000', 'cafter2000', (mk, t) => mk(t + 5000, t + 7000, 'cafter2000')],
  ['BEFORE-600000', 'cbefore600000', (mk, t) => mk(t + 700000, t + 100000, 'cbefore600000')],
  ['FUTURE-WITHIN', 'cfuturewithin', mk => { const r = Date.now() + 300000 - 5000; return mk(r, r - 500, 'cfuturewithin'); }]
]) {
  test(`P2DE-B3-CONTROL-PROVENANCE [${label}] (B04·B06·B08·B10): 정확 경계 안 신뢰 관측의 정상 갱신 — provenance·clockMark 기록, S1·격리·충돌 없음`, async () => {
    const storage = await clockPair(spec);
    const product = b3Products(storage)[0];
    assert.equal(product?.totalPrice, 3000);
    assert.ok(product.provenance?.requestId?.endsWith(`-${tag}`), `provenance.requestId ${product.provenance?.requestId}`);
    assert.equal(product.provenance.clock, 'trusted');
    assert.equal(product.provenance.appliedSeq, storage.data.draft.seq);
    assert.ok(typeof storage.data.draft.clockMark?.lastReceivedAt === 'string', 'clockMark 없음');
    assert.equal(b3Reviews(storage).length, 0);
    assert.deepEqual(storage.keys('draftOpRejected:'), []);
    assert.deepEqual(storage.keys('draftConflict:'), []);
  });
}
test('P2DE-B3-TWO-POPUPS-REVERSE (B19·D07): 서로 다른 popup·requestId, 추출 순서와 도착 순서가 반대면 최신 값 유지·보류(S1)·provenance 최신', async () => {
  const older = B3_CART_3000E();
  await sleep(1200);
  const newer = B3_CART_3500E();
  const storage = createStorage();
  for (const ex of [newer, older]) {
    const popup = await openPopup(storage, { ok: true, ...ex }, ELEVENST);
    await popup.importCart();
    popup.close();
    await settle(storage);
  }
  // 보류 S1 의 1단계는 같은 요청 키에 phase1 표지를 한 번 더 쓴다(B② 계약) — 쓰기 횟수가 아니라 요청 원문으로 센다
  const writes = opsWritten(storage);
  const originals = writes.filter(op => op.phase1 === undefined);
  const markers = writes.filter(op => op.phase1 !== undefined);
  const ids = [...new Set(writes.map(op => op.requestId))];
  assert.equal(ids.length, 2, `서로 다른 요청 id ${ids.length}개`);
  assert.equal(originals.length, 2, `요청 원문 ${originals.length}건(세 번째 요청 생성)`);
  assert.equal(markers.length, 1, `추가 쓰기 ${markers.length}건 — phase1 표지 갱신 1회가 아님`);
  assert.equal(markers[0].requestId, ids[1], 'phase1 표지가 늦게 온 요청이 아닌 곳에 쓰임');
  const { phase1, ...markerRest } = clone(markers[0]);
  assert.deepEqual(markerRest, clone(originals.find(op => op.requestId === ids[1])), 'phase1 갱신이 요청 원문(phase1 제외)을 바꿈');
  assert.deepEqual(clone(originals.map(op => op.extractedAt)), [newer.extractedAt, older.extractedAt], '제출된 요청이 두 추출 결과와 다름(앞선 계산 결과 오제출)');
  assert.equal(b3Products(storage).length, 1);
  assert.equal(b3Products(storage)[0].totalPrice, 3500);
  assert.equal(b3Products(storage)[0].provenance?.extractedAt, newer.extractedAt);
  assert.ok(storage.data.draft.openIdentityReviews?.[ids[1]], '늦게 온 오래된 관측의 S1 포인터 없음');
});
test('P2DE-B3-MULTIROW-ATOMIC (C06·R8-I13·Q7): 여러 행 중 한 행만 다른 오래된 관측 → 모든 행 그대로(부분 적용 없음), S1 하나에 incoming 전체·candidates 전체', async () => {
  const base = extract(twoProducts([981, 982, 983]));
  const stale = clone(base);
  const row = stale.items.find(item => item.name.includes('982'));
  row.totalPrice = 2000;
  if (row.extracted) row.extracted.totalPrice = 2000;
  const ctx = await b3Pair({ ex: base }, t => ({ ex: stale, requestMs: t + 5000, extractedMs: t - 5000, tag: 'multirow' }));
  assertHeld(ctx, '여러 행');
  const [detail] = b3Reviews(ctx.storage);
  assert.equal(detail.incoming.length, stale.items.filter(item => item.selected).length);
  assert.equal(detail.candidates.length, ctx.before.items.filter(item => item.source === 'G마켓').length);
  assert.equal(b3Reviews(ctx.storage).length, 1, 'S1 이 행마다 생김');
});
test('P2DE-B3-OTHER-MALL-ISOLATION (Q7): 한 쇼핑몰의 보류·적용은 다른 쇼핑몰 품목(provenance 포함)을 바꾸지 않는다', async () => {
  const other = plain({ id: 'e1', name: '11번가 상품', source: '11번가', provenance: { requestId: 'r1-x-e', appliedSeq: 1, extractedAt: '2026-11-19T00:00:00.000Z', clock: 'trusted', receivedAt: '2026-11-19T00:00:01.000Z', oh: 's256:e', ohv: 1 } });
  const storage = createStorage({ draft: { items: [other], updatedAt: 't', seq: 1, revs: { e1: 1 }, born: { e1: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {} } });
  const DS = await storeClient(storage);
  const t = Date.now() - 3 * 3600000;
  await DS.submit(await b3Op(B3_CART_3500(), { requestMs: t, extractedMs: t - 500, tag: 'gnew', baseSeq: 1 }));
  await settle(storage);
  await DS.submit(await b3Op(B3_CART_3000(), { requestMs: t + 5000, extractedMs: t - 5000, tag: 'gold', baseSeq: storage.data.draft.seq }));
  await settle(storage);
  assert.deepEqual(clone(itemIn(storage, 'e1')), clone(other), '다른 쇼핑몰 품목이 바뀜');
  assert.equal(storage.data.draft.revs.e1, 1);
  assert.equal(b3Products(storage).filter(item => item.source === 'G마켓')[0].totalPrice, 3500);
});

// ---- 시계(Q5) ---------------------------------------------------------------------------------------------------------
async function b3ClockImports(steps) {
  // steps: [{ clockMs, price }] — 단계마다 worker 를 다시 시작하고 그 시계로 처리한다
  const storage = createStorage();
  const DS = await storeClient(storage);
  const marks = [];
  for (const [index, step] of steps.entries()) {
    if (storage.worker) storage.worker.kill();
    setWorkerClock(storage, step.clockMs);
    const op = await b3Op(extract(sellerCart('A', step.price || '3,000원')), { requestMs: step.clockMs - 1000, extractedMs: step.clockMs - 1500, tag: `clk${index}`, baseSeq: storage.data.draft?.seq || 0 });
    await DS.submit(op);
    await settle(storage);
    marks.push(clone(storage.data.draft.clockMark));
  }
  return { storage, marks };
}
test('P2DE-B3-CLOCK-SLOW-DRIFT (B15·Q5): 0.6초씩 두 번 역행 — 고수위는 낮추지 않고, 누적 1.2초 역행 회차에 rollbackSeq 기록', async () => {
  const T = Date.now() - 3600000;
  const { storage, marks } = await b3ClockImports([{ clockMs: T }, { clockMs: T - 600 }, { clockMs: T - 1200 }]);
  assert.equal(marks[0]?.lastReceivedAt, new Date(T).toISOString(), 'clockMark 고수위 기록 없음');
  assert.equal(marks[1]?.lastReceivedAt, new Date(T).toISOString(), '0.6초 역행에서 고수위가 낮아짐');
  assert.ok(!Number.isFinite(marks[1]?.rollbackSeq), '1초 이하 역행을 역행으로 기록');
  assert.equal(marks[2]?.lastReceivedAt, new Date(T).toISOString(), '역행 감지 때 고수위가 낮아짐(누적 역행 은닉)');
  assert.equal(marks[2]?.rollbackSeq, storage.data.draft.seq, '누적 1.2초 역행이 감지되지 않음');
});
test('P2DE-B3-CLOCK-ROLLBACK-MONOTONIC (Q5): 역행 감지 뒤에도 rollbackSeq 는 줄지 않고, 시계가 고수위를 따라잡으면 역행 상태가 끝난다', async () => {
  const T = Date.now() - 3600000;
  const { marks } = await b3ClockImports([{ clockMs: T }, { clockMs: T - 60000 }, { clockMs: T - 59000 }, { clockMs: T + 1000 }]);
  assert.ok(marks[1].rollbackSeq < marks[2].rollbackSeq, '역행 중 처리마다 rollbackSeq 가 올라가지 않음');
  assert.equal(marks[3].rollbackSeq, marks[2].rollbackSeq, '역행이 끝난 뒤 rollbackSeq 가 바뀜');
  assert.equal(marks[3].lastReceivedAt, new Date(T + 1000).toISOString());
});
test('P2DE-B3-CLOCKMARK-NO-ITEM-CHANGE (Q5): clockMark 갱신은 품목·provenance 를 바꾸지 않는다(같은 관측 + 역행)', async () => {
  const T = Date.now() - 3600000;
  const { storage } = await b3ClockImports([{ clockMs: T }]);
  const items = clone(storage.data.draft.items);
  storage.worker.kill();
  setWorkerClock(storage, T - 60000);
  const DS = await storeClient(storage);
  const op = await b3Op(extract(sellerCart('A', '3,000원')), { requestMs: T - 61000, extractedMs: T - 61500, tag: 'rbsame', baseSeq: storage.data.draft.seq });
  await DS.submit(op);
  await settle(storage);
  assert.deepEqual(clone(storage.data.draft.items), items, '역행 중 같은 관측이 품목·provenance 를 바꿈');
  assert.ok(Number.isFinite(storage.data.draft.clockMark?.rollbackSeq));
});
test('P2DE-B3-CLOCKMARK-ATOMIC [SET-FAIL] (D05·R8-I10): 효과 draft 쓰기 실패 순간 clockMark·효과·완료 기록은 모두 이전 값, 재시도 뒤 함께 반영', async () => {
  const ctxStorage = createStorage();
  const DS = await storeClient(ctxStorage);
  const t = Date.now() - 3 * 3600000;
  await DS.submit(await b3Op(B3_CART_3000(), { requestMs: t, extractedMs: t - 500, tag: 'cmbase' }));
  await settle(ctxStorage);
  const before = b2Snapshot(ctxStorage);
  const markBefore = clone(ctxStorage.data.draft.clockMark ?? null);
  const op = await b3Op(B3_CART_3500(), { requestMs: t + 5000, extractedMs: t + 4000, tag: 'cmfail', baseSeq: ctxStorage.data.draft.seq });
  let atFailure = null;
  ctxStorage.failWhen = value => { if (!atFailure && value.draft) { atFailure = clone(ctxStorage.data.draft); return true; } return false; };
  await DS.submit(op, { timeout: 500 });
  ctxStorage.failWhen = null;
  await processOnce(ctxStorage);
  assert.ok(atFailure, '전제: 실패 주입');
  assert.deepEqual(clone(atFailure.clockMark ?? null), markBefore, '실패 순간 clockMark 가 바뀜');
  assert.deepEqual(clone(atFailure.items), clone(before.items));
  assert.equal(atFailure.done[op.requestId], undefined);
  assert.equal(ctxStorage.data.draft.done[op.requestId]?.s, 'applied');
  assert.equal(b3Products(ctxStorage)[0].provenance.requestId, op.requestId);
  assert.ok(Date.parse(ctxStorage.data.draft.clockMark?.lastReceivedAt) >= Date.parse(markBefore?.lastReceivedAt), '재시도 뒤 clockMark 반영 없음');
});
test('P2DE-B3-CLOCKMARK-ATOMIC [ROLLBACK-SAME-SET] (D05): 역행 감지 회차의 rollbackSeq·S1 포인터·완료 기록이 한 draft set 에 함께 들어간다', async () => {
  const T = Date.now() - 3600000;
  const storage = createStorage();
  const DS = await storeClient(storage);
  setWorkerClock(storage, T);
  await DS.submit(await b3Op(B3_CART_3500(), { requestMs: T - 1000, extractedMs: T - 1500, tag: 'rbfirst' }));
  await settle(storage);
  storage.worker.kill();
  setWorkerClock(storage, T - 60000);
  const sets = trackSets(storage, value => Boolean(value.draft));
  const op = await b3Op(B3_CART_3000(), { requestMs: T + 500, extractedMs: T, tag: 'rbsecond', baseSeq: storage.data.draft.seq });
  await DS.submit(op);
  await settle(storage);
  const final = sets.find(value => value.draft.done?.[op.requestId]);
  assert.ok(final, '완료 기록 set 없음');
  assert.ok(Number.isFinite(final.draft.clockMark?.rollbackSeq), '완료 기록과 같은 set 에 rollbackSeq 없음');
  assert.ok(final.draft.openIdentityReviews?.[op.requestId], '완료 기록과 같은 set 에 S1 포인터 없음');
});

// ---- C. S1 원자 기록 ---------------------------------------------------------------------------------------------------
async function b3HoldCase(t0 = Date.now() - 3 * 3600000, { fixedClock } = {}) {
  const storage = createStorage();
  if (fixedClock !== undefined) setWorkerClock(storage, fixedClock);
  const DS = await storeClient(storage);
  const first = await b3Op(B3_CART_3500(), { requestMs: t0, extractedMs: t0 - 500, tag: 'hnew' });
  first.items.forEach((item, index) => { item.id = `h-${index}`; });
  assert.equal((await DS.submit(first)).status, 'applied');
  await settle(storage);
  const op = await b3Op(B3_CART_3000(), { requestMs: t0 + 5000, extractedMs: t0 - 5000, tag: 'hold', baseSeq: storage.data.draft.seq });
  op.items.forEach((item, index) => { item.id = `o-${index}`; });
  op.createdAt = new Date(t0 + 5000).toISOString();
  return { storage, DS, op };
}
test('P2DE-B3-S1-POINTER-COMMITTED (C01·C09): 보류 → 상세 1(reviewId = 요청 id)·포인터 gen 일치·완료 applied·결과 보류 표시·품목·rev 불변', async () => {
  const { storage, DS, op } = await b3HoldCase();
  const before = b2Snapshot(storage);
  await DS.submit(op);
  await settle(storage);
  const pointer = storage.data.draft.openIdentityReviews?.[op.requestId];
  assert.ok(pointer, '포인터 없음(reviewId 가 요청 id 가 아님)');
  const keys = storage.keys(`draftIdentityReview:${op.requestId}:`);
  assert.deepEqual(keys, [`draftIdentityReview:${op.requestId}:${pointer.gen}`]);
  const detail = storage.data[keys[0]];
  assert.equal(detail.creator, op.requestId);
  assert.equal(detail.mall, 'G마켓');
  assert.deepEqual(clone(storage.data.draft.items), clone(before.items));
  assert.deepEqual(clone(storage.data.draft.revs), clone(before.revs));
  assert.equal(storage.data.draft.opResults[op.requestId].reviewId, op.requestId);
});
test('P2DE-B3-S1-PHASE1-FAIL (C02·R8-I12): 상세+phase1 set 실패 순간 둘 다 없고 품목·clockMark·Q1·대기 원문 bytes 불변, 재시도 뒤 정상 보류', async () => {
  const { storage, DS, op } = await b3HoldCase();
  const before = b2Snapshot(storage);
  const markBefore = clone(storage.data.draft.clockMark ?? null);
  const q1Before = await listCount(storage);
  let atFailure = null;
  storage.failWhen = value => { if (!atFailure && Object.keys(value).some(key => key.startsWith('draftIdentityReview:'))) { atFailure = { data: clone(storage.data), q1: null }; return true; } return false; };
  await DS.submit(op, { timeout: 500 });
  storage.failWhen = null;
  await processOnce(storage);
  assert.ok(atFailure, '전제: 상세 선기록 실패 주입');
  assert.ok(!Object.keys(atFailure.data).some(key => key.startsWith('draftIdentityReview:')), '실패한 set 의 상세가 남음');
  assert.equal(atFailure.data[`draftOp:${op.requestId}`]?.phase1, undefined, '실패한 set 의 phase1 표지가 남음');
  assert.deepEqual(clone(atFailure.data.draft.items), clone(before.items));
  assert.deepEqual(clone(atFailure.data.draft.clockMark ?? null), markBefore, '실패 순간 clockMark 가 바뀜');
  // 기대 변경(2026-12-04 사용자 승인 A — P2-2e2 정상 S1 Excel 차단): "실패 순간 Q1 불변"은 실패 순간 저장소 snapshot 으로 판정하고,
  //  재시도 뒤 정상 보류 S1 은 Q1 목록에 들어가 Excel 을 막아야 한다(이전 단언 "정상 S1 은 P2-2e2 전 Excel 비차단"은 승인으로 대체).
  assert.equal((await DS.listConflicts(clone(atFailure.data))).length, q1Before, '실패 순간 Q1 목록이 바뀜');
  assert.ok(storage.data.draft.openIdentityReviews?.[op.requestId], '재시도 뒤 보류 S1 없음');
  assert.equal(await listCount(storage), q1Before + 1, '재시도 뒤 정상 S1 이 Q1 목록에 없음(Excel 비차단)');
});
test('P2DE-B3-S1-PHASE2-FAIL-RESTART (C03·R8-I11): 상세 선기록 직후 중단 → 재시작 재처리는 같은 상세를 다시 쓰지 않고(쓰기 1회) 포인터 1·완료 1', async () => {
  const { storage, DS, op } = await b3HoldCase();
  const detailWrites = trackSets(storage, value => Object.keys(value).some(key => key.startsWith('draftIdentityReview:')));
  let killed = false;
  storage.afterSet = value => { if (!killed && Object.keys(value).some(key => key.startsWith('draftIdentityReview:'))) { killed = true; storage.worker.kill(); } };
  await DS.submit(op, { timeout: 500 });
  storage.afterSet = null;
  assert.ok(killed, '전제: 중단 주입');
  assert.equal(storage.data.draft.openIdentityReviews?.[op.requestId], undefined, '중단 순간 포인터가 있음');
  await processOnce(storage);
  assert.equal(detailWrites.length, 1, `상세 쓰기 ${detailWrites.length}회`);
  assert.equal(storage.keys(`draftIdentityReview:${op.requestId}:`).length, 1);
  assert.ok(storage.data.draft.openIdentityReviews?.[op.requestId]);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
});
for (const [label, value] of Object.entries({ NULL: null, ZERO: 0, OTHER_BYTES: { id: 'x', gen: 'y', creator: 'z', createdSeq: 1 } })) {
  test(`P2DE-B3-S1-DETAIL-OCCUPIED [${label}] (C04): 결정적 S1 상세 키가 점유돼 있으면 덮지 않고 rejected(identity-detail-occupied) — 품목·clockMark 불변`, async () => {
    const T = Date.now() - 3 * 3600000;
    const probe = await b3HoldCase(T, { fixedClock: T + 10000 });
    await probe.DS.submit(clone(probe.op));
    await settle(probe.storage);
    const pointer = probe.storage.data.draft.openIdentityReviews?.[probe.op.requestId];
    assert.ok(pointer, '전제: 같은 입력의 결정적 키 확인');
    const key = `draftIdentityReview:${probe.op.requestId}:${pointer.gen}`;
    const { storage, DS, op } = await b3HoldCase(T, { fixedClock: T + 10000 });
    await storage.set({ [key]: value });
    const before = b2Snapshot(storage);
    const markBefore = clone(storage.data.draft.clockMark ?? null);
    const result = await DS.submit(op);
    await settle(storage);
    assert.equal(result.status, 'rejected', `결과 ${result.status}`);
    assert.equal(result.code, 'identity-detail-occupied');
    assert.equal(JSON.stringify(storage.data[key]), JSON.stringify(value), '점유 값이 바뀜');
    assert.deepEqual(clone(storage.data.draft.items), clone(before.items));
    assert.deepEqual(clone(storage.data.draft.clockMark ?? null), markBefore, 'clockMark 가 바뀜');
    assert.equal(storage.data.draft.openIdentityReviews?.[op.requestId], undefined);
  });
}
for (const [label, container] of Object.entries({ ARRAY: [], STRING: 'x' })) {
  test(`P2DE-B3-S1-CORRUPT-CONTAINER [${label}] 대조 (C05): openIdentityReviews 손상이면 처리 중단(blocked)·import 효과 0·원문 대기`, async () => {
    const { storage, op } = await b3HoldCase();
    const draft = clone(storage.data.draft);
    draft.openIdentityReviews = container;
    await storage.set({ draft, [`draftOp:${op.requestId}`]: op });
    const items = clone(storage.data.draft.items);
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await sleep(150);
    assert.deepEqual(clone(storage.data.draft.items), items);
    assert.ok(storage.data[`draftOp:${op.requestId}`], '대기 원문이 사라짐');
    assert.equal((await (await storeClient(storage)).queueStatus()).kind, 'corrupt-container');
  });
}
test('P2DE-B3-S1-POINTER-MISSING-AFTER-IMPORT (C07): 보류 S1 의 상세가 사라지면 Q1 recoveryNeeded·Excel 차단(B② fail-closed)', async () => {
  const { storage, DS, op } = await b3HoldCase();
  await DS.submit(op);
  await settle(storage);
  const pointer = storage.data.draft.openIdentityReviews?.[op.requestId];
  assert.ok(pointer, '전제: 보류 S1');
  await storage.remove(`draftIdentityReview:${op.requestId}:${pointer.gen}`);
  assert.ok((await (await storeClient(storage)).listConflicts()).some(entry => entry.recoveryNeeded), 'recoveryNeeded 없음');
  await excelBlocked(storage, '상세 없는 S1 포인터');
});
test('P2DE-B3-S1-ORPHAN-SAME-ROUND (C08 — B② C09 판정 아님): 보류 S1 을 만든 뒤 다음 처리 회차의 orphan 정리가 그 상세를 지우지 않는다', async () => {
  const { storage, DS, op } = await b3HoldCase();
  await DS.submit(op);
  await settle(storage);
  const keys = storage.keys(`draftIdentityReview:${op.requestId}:`);
  assert.equal(keys.length, 1, '전제: 보류 S1');
  await processOnce(storage);
  await processOnce(storage);
  assert.deepEqual(storage.keys(`draftIdentityReview:${op.requestId}:`), keys, '포인터가 가리키는 상세가 정리됨');
});
test('P2DE-B3-S1-NO-AUTO-CLOSE (Q6): 더 새 관측이 와도 열린 관측 순서 S1 의 포인터·상세는 지워지거나 덮이지 않는다', async () => {
  const { storage, DS, op } = await b3HoldCase();
  await DS.submit(op);
  await settle(storage);
  const pointer = clone(storage.data.draft.openIdentityReviews?.[op.requestId]);
  assert.ok(pointer, '전제: 보류 S1');
  const key = `draftIdentityReview:${op.requestId}:${pointer.gen}`;
  const detail = JSON.stringify(storage.data[key]);
  const t = Date.parse(op.createdAt);
  await DS.submit(await b3Op(extract(sellerCart('A', '4,000원')), { requestMs: t + 10000, extractedMs: t + 9000, tag: 'newest', baseSeq: storage.data.draft.seq }));
  await settle(storage);
  assert.equal(b3Products(storage)[0].totalPrice, 4000, '전제: 더 새 관측 적용');
  assert.deepEqual(clone(storage.data.draft.openIdentityReviews?.[op.requestId]), pointer, 'S1 포인터가 바뀜(자동 종료)');
  assert.equal(JSON.stringify(storage.data[key]), detail, 'S1 상세가 바뀜');
});

// ---- X1: 편집 경로 provenance 보존 ---------------------------------------------------------------------------------------
async function b3Imported() {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const t = Date.now() - 3 * 3600000;
  await DS.submit(await b3Op(B3_CART_3000(), { requestMs: t, extractedMs: t - 500, tag: 'x1' }));
  await settle(storage);
  const product = b3Products(storage)[0];
  const ship = storage.data.draft.items.find(item => item.shipping);
  assert.ok(product?.provenance && ship?.provenance, '전제: 가져온 품목 provenance');
  return { storage, DS, product, ship };
}
const b3Edit = async (DS, storage, id, change) => {
  const current = clone(itemIn(storage, id));
  const U = await b2Utils();
  const edited = U.normalizeItem(change(clone(current))); // 편집기와 같이 normalizeItem 사본(provenance 없음)을 보낸다
  return patch(DS, storage, { id, item: edited, baseRev: storage.data.draft.revs[id] });
};
for (const [label, target, change, check] of [
  ['NAME', 'product', item => ({ ...item, name: '바꾼 품명' }), item => item.name === '바꾼 품명'],
  ['QUANTITY', 'product', item => ({ ...item, quantity: 4 }), item => item.quantity === 4],
  ['TOTALPRICE', 'product', item => ({ ...item, totalPrice: 12000 }), item => item.totalPrice === 12000],
  ['OPTION', 'product', item => ({ ...item, option: 'BOX' }), item => item.option === 'BOX'],
  ['SHIPPING_STATUS', 'ship', item => ({ ...item, totalPrice: 0, shipping: { ...item.shipping, status: 'free', confirmedByUser: true } }), item => item.shipping.status === 'free' && item.shipping.confirmedByUser === true],
  ['MULTI', 'product', item => ({ ...item, name: '여러 필드', quantity: 2, totalPrice: 7000, option: 'SET' }), item => item.name === '여러 필드' && item.quantity === 2 && item.totalPrice === 7000 && item.option === 'SET']
]) {
  test(`P2DE-B3-PATCH-PRESERVES-PROVENANCE [${label}] (X1·Q9): 편집기 수정(provenance 없는 normalizeItem 사본)은 사용자 값을 적용하고 기존 provenance 를 보존한다`, async () => {
    const ctx = await b3Imported();
    const id = ctx[target].id;
    const prov = clone(itemIn(ctx.storage, id).provenance);
    assert.equal((await b3Edit(ctx.DS, ctx.storage, id, change)).status, 'applied');
    const item = itemIn(ctx.storage, id);
    assert.ok(check(item), `${label}: 사용자 편집값이 적용되지 않음 ${JSON.stringify(item)}`);
    assert.deepEqual(clone(item.provenance), prov, `${label}: provenance 가 사라지거나 바뀜`);
  });
}
test('P2DE-B3-PATCH-PRESERVES-PROVENANCE [REPEAT] (X1): 같은 품목을 세 번 편집해도 provenance 보존·마지막 편집값', async () => {
  const ctx = await b3Imported();
  const prov = clone(ctx.product.provenance);
  for (const name of ['하나', '둘', '셋']) assert.equal((await b3Edit(ctx.DS, ctx.storage, ctx.product.id, item => ({ ...item, name }))).status, 'applied');
  assert.equal(itemIn(ctx.storage, ctx.product.id).name, '셋');
  assert.deepEqual(clone(itemIn(ctx.storage, ctx.product.id).provenance), prov);
});
test('P2DE-B3-PATCH-PRESERVES-PROVENANCE [EDIT-THEN-OLDER] (X1·R8-I6): 편집 뒤 늦게 온 오래된 관측도 provenance 로 막힌다(편집이 순서 판정을 우회하지 않음)', async () => {
  const ctx = await b3Imported();
  await b3Edit(ctx.DS, ctx.storage, ctx.product.id, item => ({ ...item, name: '사용자 품명' }));
  const t = Date.parse(ctx.product.provenance.extractedAt);
  const old = await b3Op(B3_CART_3500(), { requestMs: t + 5000, extractedMs: t - 60000, tag: 'x1old', baseSeq: ctx.storage.data.draft.seq });
  await ctx.DS.submit(old);
  await settle(ctx.storage);
  assert.equal(itemIn(ctx.storage, ctx.product.id)?.name, '사용자 품명', '편집 뒤 오래된 관측이 품목을 바꿈');
  assert.ok(ctx.storage.data.draft.openIdentityReviews?.[old.requestId], '보류 S1 없음');
});
test('P2DE-B3-RESOLVE-PRESERVES-PROVENANCE (X1): 충돌을 incoming 으로 해결해도 현재 품목 provenance 를 유지한다', async () => {
  const ctx = await b3Imported();
  const id = ctx.product.id;
  const prov = clone(ctx.product.provenance);
  const baseRev = ctx.storage.data.draft.revs[id];
  await b3Edit(ctx.DS, ctx.storage, id, item => ({ ...item, option: 'BOX' }));
  const U = await b2Utils();
  const stale = U.normalizeItem({ ...clone(ctx.product), option: 'SET' });
  const conflict = await patch(ctx.DS, ctx.storage, { id, item: stale, baseRev });
  assert.ok(conflict.conflictKey, '전제: 충돌');
  assert.equal((await resolve(ctx.DS, ctx.storage, conflict.requestId, { [id]: 'incoming' })).status, 'applied');
  assert.equal(itemIn(ctx.storage, id).option, 'SET');
  assert.deepEqual(clone(itemIn(ctx.storage, id).provenance), prov, 'resolve 가 provenance 를 지우거나 바꿈');
});
// B④(사용자 승인 Q6 2026-11-19): 편집기 추가 품목은 조정자 생성 기록(provenance.creation, E-M)을 갖지만 관측 provenance 는 없다.
//  전: provenance === undefined. 후: (a) creation 존재(조정자 값) (b) 관측 필드 없음 (c) 보낸 사본의 위조 값 무시.
test('P2DE-B3-EDITOR-ADD-NO-PROVENANCE 대조: 편집기 신규 추가 품목은 관측 provenance 가 없다(생성 기록만, 보낸 사본의 값은 무시)', async () => {
  const storage = createStorage(seedDraft([]));
  const DS = await storeClient(storage);
  const added = await patch(DS, storage, { id: 'm', item: plain({ id: 'm', source: '직접 추가', provenance: { requestId: 'forged' } }), baseRev: null });
  const prov = clone(itemIn(storage, 'm')?.provenance);
  assert.ok(prov?.creation && prov.creation.channel === 'editor-add' && prov.creation.requestId === added.requestId, '(a) 조정자 생성 기록 없음');
  for (const field of ['requestId', 'appliedSeq', 'extractedAt', 'clock', 'receivedAt', 'oh', 'ohv']) assert.ok(!(field in prov), `(b) 관측 provenance 필드 ${field} 가 있음`);
  assert.ok(!JSON.stringify(prov).includes('forged'), '(c) 편집기 사본의 provenance 를 받아들임');
});

// ---- P1 경계·G0 ---------------------------------------------------------------------------------------------------------
test('P2DE-B3-P1-USER-FIELDS (B20·C10): provenance 없는 v1 품목을 사용자가 고친 뒤(rev > baseSeq) 가져오면 현행 P1 결과 그대로 — 사용자 값 보존·추가 품목에 provenance', async () => {
  const storage = createStorage({ draft: { items: [plain({ id: 'v1', name: '[테스트] 볼펜', source: 'G마켓', option: '사용자 규격' })], updatedAt: 't', seq: 5, revs: { v1: 5 }, born: { v1: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {} } });
  const DS = await storeClient(storage);
  const t = Date.now() - 3 * 3600000;
  const op = await b3Op(B3_CART_3000(), { requestMs: t, extractedMs: t - 500, tag: 'v1edit', baseSeq: 4 });
  assert.equal((await DS.submit(op)).status, 'applied');
  await settle(storage);
  assert.equal(itemIn(storage, 'v1')?.option, '사용자 규격', '사용자 편집값이 덮임');
  assert.equal(itemIn(storage, 'v1')?.provenance, undefined, '사용자가 고친 v1 품목에 관측 provenance 를 붙임');
  assert.ok(storage.keys('draftConflict:').length >= 1, '현행 P1 import-replace 보존이 사라짐');
  assert.ok(b3Products(storage).some(item => item.provenance?.requestId === op.requestId), '추가 품목 provenance 없음');
});
test('P2DE-B3-G0-NO-POLICY (D08·R8-I19): 신뢰 가능한 새 관측의 적용 결과는 시각 없는 P1 교체와 같다 — 관측 변화만으로 제외·배송 승계 등 새 효과 없음', async () => {
  const run = async withTime => {
    const storage = createStorage();
    const DS = await storeClient(storage);
    const t = Date.now() - 3 * 3600000;
    const first = await b3Op(extract(twoProducts([991, 992])), { requestMs: t, extractedMs: withTime ? t - 500 : undefined, tag: 'g0a', oh: withTime });
    first.items.forEach(item => { item.id = `${item.name}`; });
    await DS.submit(first);
    await settle(storage);
    const reduced = extract(twoProducts([991]));
    reduced.coverage = { ...reduced.coverage, complete: !reduced.coverage?.complete };
    const second = await b3Op(reduced, { requestMs: t + 5000, extractedMs: withTime ? t + 4000 : undefined, tag: 'g0b', baseSeq: storage.data.draft.seq, oh: withTime });
    second.items.forEach(item => { item.id = `${item.name}`; });
    await DS.submit(second);
    await settle(storage);
    return clone(storage.data.draft.items).map(({ provenance, ...rest }) => rest);
  };
  const timed = await run(true);
  assert.deepEqual(timed, await run(false), '관측 판정 적용 결과가 P1 교체와 다름');
  assert.ok(!timed.some(item => item.excluded), '제외 표시가 생김');
});

// ---- popup 문구(Q3) -----------------------------------------------------------------------------------------------------
test('P2DE-B3-POPUP-MESSAGES (Q3): 저장 성공·변경 없음·보류·오류 문구가 서로 구분되고, 저장되지 않은 결과는 저장 성공으로 표시하지 않는다', async () => {
  const older = B3_CART_3000E();
  await sleep(1200);
  const newer = B3_CART_3500E();
  const storage = createStorage();
  const saved = await openPopup(storage, { ok: true, ...newer }, ELEVENST);
  const savedText = await saved.importCart();
  await settle(storage);
  saved.window.chrome.tabs.sendMessage = async () => clone({ ok: true, ...newer, extractedAt: new Date(Date.parse(newer.extractedAt) + 5).toISOString() });
  const sameText = await saved.importCart();
  saved.close();
  await settle(storage);
  const held = await openPopup(storage, { ok: true, ...older }, ELEVENST);
  const heldText = await held.importCart();
  held.close();
  await settle(storage);
  const failing = await openPopup(storage, { ok: true, ...newer }, ELEVENST);
  storage.failures = 1;
  const errorText = await failing.importCart();
  failing.close();
  assert.ok(/저장했습니다/.test(savedText), `저장 성공: ${savedText}`);
  assert.ok(/변경 사항이 없습니다/.test(sameText) && !/저장했습니다/.test(sameText), `변경 없음: ${sameText}`);
  assert.ok(/저장하지 않음/.test(heldText) && /확인 대상/.test(heldText) && !/저장했습니다/.test(heldText), `보류: ${heldText}`);
  assert.ok(/저장 실패/.test(errorText) && !/저장했습니다/.test(errorText), `오류: ${errorText}`);
});


// R2(사용자 승인 2026-11-19): 관측 순서 판정 불가로 보류(S1 observation-out-of-order)된 경우에만 재시도·자동 해제 없음 안내를 표시한다.
const B3_HOLD_GUIDANCE = '관측 순서를 확인할 수 없어 품목을 저장하지 않았습니다. 잠시 뒤 다시 가져올 수 있지만, 기존 보류 기록은 자동으로 해제되지 않습니다.';
test('P2DE-B3-POPUP-HOLD-GUIDANCE (R2): 관측 순서 보류에서만 재시도·자동 해제 없음 안내 — 저장 성공·변경 없음·오류에서는 표시하지 않는다', async () => {
  const older = B3_CART_3000E();
  await sleep(1200);
  const newer = B3_CART_3500E();
  const storage = createStorage();
  const saved = await openPopup(storage, { ok: true, ...newer }, ELEVENST);
  const savedText = await saved.importCart();
  await settle(storage);
  saved.window.chrome.tabs.sendMessage = async () => clone({ ok: true, ...newer, extractedAt: new Date(Date.parse(newer.extractedAt) + 5).toISOString() });
  const sameText = await saved.importCart();
  saved.close();
  await settle(storage);
  const held = await openPopup(storage, { ok: true, ...older }, ELEVENST);
  const heldText = await held.importCart();
  held.close();
  await settle(storage);
  const failing = await openPopup(storage, { ok: true, ...newer }, ELEVENST);
  storage.failures = 1;
  const errorText = await failing.importCart();
  failing.close();
  assert.ok(heldText.includes(B3_HOLD_GUIDANCE), `보류 안내 없음: ${heldText}`);
  assert.ok(!/저장했습니다/.test(heldText), `보류인데 저장 성공 문구: ${heldText}`);
  for (const [label, text] of [['저장 성공', savedText], ['변경 없음', sameText], ['오류', errorText]]) {
    assert.ok(!text.includes('관측 순서를 확인할 수 없어') && !text.includes('자동으로 해제되지 않습니다'), `${label} 상태에 보류 안내가 표시됨: ${text}`);
  }
  assert.ok(/저장했습니다/.test(savedText) && /변경 사항이 없습니다/.test(sameText) && /저장 실패/.test(errorText), '전제: 상태별 문구');
});


// ======================= B③-R: B3-N1 같은 쇼핑몰 provenance 혼재 — 출처 없는 기존 품목 삭제 방지 (Codex B③ 보고서 §12) =======================
// 현재 쇼핑몰 품목에 provenance 가 있는 행(관측에서 온 행)과 없는 행(사용자 직접·업그레이드 전 행)이 섞이면, 새 관측이 출처 없는 행을
// 포함하는지(품목 대응)는 P2-2d3 없이 증명할 수 없다 → 요청 전체 보류(S1). 허용되는 변경: seq·draft.updatedAt·done·opResults·
// clockMark·openIdentityReviews 포인터·S1 상세(draftIdentityReview:*). 품목 데이터·사용자 입력·provenance·rev·born 은 불변.
async function n1Mixed({ extra = [] } = {}) {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const t = Date.now() - 3 * 3600000;
  const first = await b3Op(B3_CART_3000(), { requestMs: t, extractedMs: t - 500, tag: 'n1first' });
  first.items.forEach((item, index) => { item.id = `obs-${index}`; });
  assert.equal((await DS.submit(first)).status, 'applied');
  await settle(storage);
  // 출처 없는 같은 쇼핑몰 행(사용자 직접 입력·업그레이드 전 행) — rev ≤ 다음 요청의 baseSeq 라 P1 교체 대상
  const draft = clone(storage.data.draft);
  const seq = draft.seq;
  for (const item of [plain({ id: 'p2', name: '사용자 직접 행', source: 'G마켓', option: '사용자 규격', totalPrice: 4200 }), ...extra]) {
    draft.items.push(item);
    draft.revs[item.id] = seq;
    draft.born = { ...(draft.born || {}), [item.id]: seq };
  }
  await storage.set({ draft });
  return { storage, DS, t };
}
function n1Allowed(before, after) {
  // 허용 목록 밖 draft 필드는 그대로여야 한다
  const strip = draft => { const { seq, updatedAt, done, opResults, clockMark, openIdentityReviews, appliedOps, ...rest } = clone(draft); return rest; };
  return JSON.stringify(strip(before)) === JSON.stringify(strip(after));
}
async function n1AssertHeld(ctx, op, label) {
  const beforeDraft = clone(ctx.storage.data.draft);
  const beforeKeys = Object.keys(ctx.storage.data).filter(key => !key.startsWith('draftIdentityReview:') && key !== 'draft' && key !== 'draftQueueStatus' && !key.startsWith('draftOp:')).sort();
  const result = await ctx.DS.submit(op);
  await settle(ctx.storage);
  const after = ctx.storage.data.draft;
  assert.notEqual(storage_status(result), 'applied-effect', `${label}: 효과 적용(applied)으로 처리됨 — 출처 없는 행 ${itemIn(ctx.storage, 'p2') ? '남음' : '삭제됨'}`);
  assert.deepEqual(clone(after.items), clone(beforeDraft.items), `${label}: 품목 데이터가 바뀜(삭제·사용자 입력·provenance)`);
  assert.deepEqual(clone(after.revs), clone(beforeDraft.revs), `${label}: rev 가 바뀜`);
  assert.ok(itemIn(ctx.storage, 'p2'), `${label}: 출처 없는 기존 품목이 삭제됨`);
  assert.ok(n1Allowed(beforeDraft, after), `${label}: S1 허용 목록 밖 draft 필드가 바뀜`);
  assert.deepEqual(Object.keys(ctx.storage.data).filter(key => !key.startsWith('draftIdentityReview:') && key !== 'draft' && key !== 'draftQueueStatus' && !key.startsWith('draftOp:')).sort(), beforeKeys, `${label}: S1 밖 저장 키가 바뀜`);
  assert.equal(after.opResults[op.requestId]?.observation, 'out-of-order', `${label}: 보류 표시 없음(잘못된 적용 기록)`);
  assert.notEqual(after.opResults[op.requestId]?.unchanged, true);
  assert.equal(after.done[op.requestId]?.s, 'applied', `${label}: 보류 S1 의 완료 기록`);
  const pointer = after.openIdentityReviews?.[op.requestId];
  assert.ok(pointer && ctx.storage.data[`draftIdentityReview:${op.requestId}:${pointer.gen}`]?.reason === 'observation-out-of-order', `${label}: S1 보류 기록 없음`);
  assert.ok(Number.isFinite(Date.parse(after.clockMark?.lastReceivedAt)), `${label}: clockMark 갱신 없음`);
}
const storage_status = result => (result.status === 'applied' && !result.observation && !result.unchanged ? 'applied-effect' : result.status);
test('P2DE-B3R-N1-MIXED-NEWER-MISSING (B3-N1): provenance 혼재 + 출처 없는 행이 빠진 더 새 관측 → 적용(출처 없는 행 삭제) 대신 전체 보류(S1), 품목·사용자 입력·rev·provenance 불변', async () => {
  const ctx = await n1Mixed();
  const op = await b3Op(B3_CART_3500(), { requestMs: ctx.t + 5000, extractedMs: ctx.t + 4500, tag: 'n1newer', baseSeq: ctx.storage.data.draft.seq });
  await n1AssertHeld(ctx, op, '혼재 + 누락 + 값 변경');
});
test('P2DE-B3R-N1-CONTROL-MIXED-SAME-OBSERVATION (대조 2): provenance 혼재 + 관측 있는 행과 같은 관측(출처 없는 행만 빠짐) → unchanged 아님, 전체 보류(출처 없는 행의 관측 정보가 없어 같은 관측을 증명할 수 없음)', async () => {
  const ctx = await n1Mixed();
  const op = await b3Op(B3_CART_3000(), { requestMs: ctx.t + 5000, extractedMs: ctx.t + 4500, tag: 'n1same', baseSeq: ctx.storage.data.draft.seq });
  await n1AssertHeld(ctx, op, '혼재 + 같은 관측');
});
test('P2DE-B3R-N1-CONTROL-MIXED-INCLUDES-ALL (대조 5): provenance 혼재 + 새 관측에 출처 없는 행과 같은 이름의 상품까지 포함 → 품목 대응 없이 안전을 증명할 수 없으므로 전체 보류', async () => {
  const ctx = await n1Mixed();
  const ex = B3_CART_3000();
  ex.items.push({ ...clone(ex.items.find(item => !item.shipping)), id: 'x-p2', name: '사용자 직접 행', totalPrice: 4200, extracted: { name: '사용자 직접 행', quantity: 1, quantityStatus: '', totalPrice: 4200 }, origin: { ...clone(ex.items.find(item => !item.shipping).origin), product: 'goodscode:p2' } });
  const op = await b3Op(ex, { requestMs: ctx.t + 5000, extractedMs: ctx.t + 4500, tag: 'n1incl', baseSeq: ctx.storage.data.draft.seq });
  await n1AssertHeld(ctx, op, '혼재 + 모두 포함');
});
test('P2DE-B3R-N1-CONTROL-MIXED-OLDER (대조 1 보강): provenance 혼재 + 더 오래된 관측 → 기존과 같이 전체 보류(판정 경로와 무관하게 출처 없는 행 보존)', async () => {
  const ctx = await n1Mixed();
  const op = await b3Op(B3_CART_3500(), { requestMs: ctx.t + 5000, extractedMs: ctx.t - 5000, tag: 'n1older', baseSeq: ctx.storage.data.draft.seq });
  await n1AssertHeld(ctx, op, '혼재 + 오래됨');
});
test('P2DE-B3R-N1-CONTROL-ALL-NO-PROVENANCE (대조 3): 그 쇼핑몰 품목이 모두 provenance 없음 → 기존 P1 호환 교체(apply) 유지', async () => {
  const storage = createStorage({ draft: { items: [plain({ id: 'old1', name: '[테스트] 볼펜', source: 'G마켓', totalPrice: 3500 }), plain({ id: 'old2', name: '사용자 직접 행', source: 'G마켓' })], updatedAt: 't', seq: 2, revs: { old1: 1, old2: 2 }, born: { old1: 1, old2: 2 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {} } });
  const DS = await storeClient(storage);
  const t = Date.now() - 3 * 3600000;
  const op = await b3Op(B3_CART_3000(), { requestMs: t, extractedMs: t - 500, tag: 'n1p1', baseSeq: 2 });
  assert.equal((await DS.submit(op)).status, 'applied');
  await settle(storage);
  assert.ok(!itemIn(storage, 'old1') && !itemIn(storage, 'old2'), 'P1 교체가 바뀜');
  assert.equal(storage.data.draft.opResults[op.requestId].observation, undefined);
  assert.ok(b3Products(storage).every(item => item.provenance?.requestId === op.requestId));
});
test('P2DE-B3R-N1-CONTROL-ALL-PROVENANCE (대조 4): 그 쇼핑몰 품목이 모두 provenance 있음 → 기존 B③ 판정 유지(더 새 다른 관측 apply, 오래된 관측 보류)', async () => {
  const ex = B3_CART_3000();
  const newer = await b3Pair({ ex }, t => ({ ex: B3_CART_3500(), requestMs: t + 5000, extractedMs: t + 4500, tag: 'n1allnew' }));
  assert.equal(newer.result.status, 'applied');
  assert.equal(newer.storage.data.draft.opResults[newer.secondOp.requestId].observation, undefined);
  assert.equal(b3Products(newer.storage)[0].totalPrice, 3500);
  const older = await b3Pair({ ex }, t => ({ ex: B3_CART_3500(), requestMs: t + 5000, extractedMs: t - 5000, tag: 'n1allold' }));
  assertHeld(older, '모두 provenance + 오래됨');
});
test('P2DE-B3R-N1-CONTROL-MIXED-BOTH-NO-TIME (대조 3 보강, 사용자 결정 Q3): provenance 혼재면 기존 provenance 가 모두 시각 없음(unknown)이고 새 관측도 시각 없음이어도 P1 교체 대신 전체 보류(혼합 검사가 P1 호환 분기보다 먼저)', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const t = Date.now() - 3 * 3600000;
  const first = await b3Op(B3_CART_3000(), { requestMs: t, tag: 'n1legacy', oh: false });
  assert.equal((await DS.submit(first)).status, 'applied');
  await settle(storage);
  const draft = clone(storage.data.draft);
  draft.items.push(plain({ id: 'p2', name: '사용자 직접 행', source: 'G마켓' }));
  draft.revs.p2 = draft.seq;
  await storage.set({ draft });
  const op = await b3Op(B3_CART_3500(), { requestMs: t + 5000, tag: 'n1legacy2', baseSeq: storage.data.draft.seq, oh: false });
  await n1AssertHeld({ storage, DS }, op, '혼재 + 둘 다 시각 없음');
});


// ======================= B④ 삭제 증거·생성 기록·검증 가능한 복원·provenance 승계 B′ (§14-7-21, Codex B④ 반례 50건·Y1~Y4) =======================
const B4_OBS_FIELDS = ['requestId', 'appliedSeq', 'extractedAt', 'clock', 'receivedAt', 'oh', 'ohv'];
const b4Tombs = (storage, id) => clone(storage.data.draft?.metaTombstone?.[id] || []);
const b4Last = (storage, id) => { const list = b4Tombs(storage, id); return list[list.length - 1]; };
function b4Snapshot(storage) {
  const d = clone(storage.data.draft || {});
  const pick = prefix => Object.fromEntries(Object.keys(storage.data).filter(key => key.startsWith(prefix)).sort().map(key => [key, clone(storage.data[key])]));
  return { items: d.items, revs: d.revs, born: d.born, seq: d.seq, metaTombstone: d.metaTombstone, openConflicts: d.openConflicts, openIdentityReviews: d.openIdentityReviews, conflicts: pick('draftConflict:'), backups: pick('draftBackup:'), reviews: pick('draftConflictReview:') };
}
const withProduct = (product, extra = {}) => withM({ origin: { ...meta(null), product }, ...extra });
// 삭제 → 낡은 편집 → deleted-elsewhere 충돌 (편집기 삭제 원인)
async function b4DeletedElsewhere({ seed = withM(), stale = plain({ option: 'SET' }) } = {}) {
  const storage = createStorage(seedDraft([seed]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: seed.id, item: null, baseRev: 0 });
  const conflict = await patch(DS, storage, { id: seed.id, item: stale, baseRev: 0 });
  return { storage, DS, conflict };
}
async function b4AssertRefused(storage, DS, conflictId, choices, code, label) {
  const before = b4Snapshot(storage);
  const q1 = await listCount(storage);
  const result = await resolve(DS, storage, conflictId, choices);
  assert.equal(result.status, 'invalid', `${label}: ${result.status}`);
  assert.equal(result.code, code, `${label}: 사유 ${result.code}/${result.error}`);
  const after = b4Snapshot(storage);
  for (const field of ['items', 'revs', 'born', 'metaTombstone', 'conflicts', 'backups', 'reviews']) assert.deepEqual(after[field], before[field], `${label}: ${field} 가 바뀜`);
  assert.ok(storage.data.draft.openConflicts?.[conflictId], `${label}: 충돌이 닫힘`);
  assert.equal(await listCount(storage), q1, `${label}: Q1 이 바뀜`);
  return result;
}

// ---- A. 삭제 증거(세 경로·원자성·손상·세대) ------------------------------------------------------------------------
test('P2DE-B4-TOMBSTONE-PATCH-ATOMIC (B4-01·B4-05·R9-I1): 편집기 삭제·tombstone·완료 기록은 한 draft set — 쓰기 실패 순간 셋 다 없고 재시도 뒤 함께 반영', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  const sets = trackSets(storage, value => Boolean(value.draft));
  let atFailure = null;
  storage.failWhen = value => { if (!atFailure && value.draft) { atFailure = clone(storage.data.draft); return true; } return false; };
  const result = await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: null, baseRev: 0 }] }, { timeout: 500 });
  storage.failWhen = null;
  await processOnce(storage);
  assert.ok(atFailure, '전제: draft 쓰기 실패 주입');
  assert.ok(atFailure.items.some(item => item.id === 'a'), '실패 순간 품목이 이미 삭제됨');
  assert.equal(atFailure.metaTombstone?.a, undefined, '실패 순간 tombstone 만 남음');
  const final = sets.find(value => value.draft.done?.[result.requestId]);
  assert.ok(final, '완료 기록 set 없음');
  assert.ok(!final.draft.items.some(item => item.id === 'a') && final.draft.metaTombstone?.a?.length === 1, '삭제·tombstone·완료 기록이 한 set 이 아님');
  const t = b4Last(storage, 'a');
  assert.deepEqual(clone(t.deletedBy), { requestId: result.requestId, opType: 'patch', cause: 'editor-delete' });
  assert.equal(t.hadMeta, true);
  assert.deepEqual(clone(t.origin), meta(null));
});
test('P2DE-B4-TOMBSTONE-IMPORT-REMOVE (B4-03·B4-44): 가져오기 교체 제거도 tombstone(cause import-replace, 관측 provenance 포함) — 실제 삭제 판정·S1 은 만들지 않음', async () => {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const t = Date.now() - 3 * 3600000;
  const first = await b3Op(extract(twoProducts([601, 602])), { requestMs: t, extractedMs: t - 500, tag: 'b4imp1' });
  first.items.forEach(item => { item.id = item.name; });
  await DS.submit(first);
  await settle(storage);
  const gone = clone(itemIn(storage, '[테스트] 상품601'));
  const second = await b3Op(extract(twoProducts([602])), { requestMs: t + 5000, extractedMs: t + 4500, tag: 'b4imp2', baseSeq: storage.data.draft.seq });
  second.items.forEach(item => { item.id = item.name; });
  await DS.submit(second);
  await settle(storage);
  assert.equal(itemIn(storage, '[테스트] 상품601'), null, '전제: P1 교체 제거');
  const tomb = b4Last(storage, '[테스트] 상품601');
  assert.ok(tomb, '가져오기 교체 제거에 tombstone 없음');
  assert.equal(tomb.deletedBy.cause, 'import-replace');
  assert.equal(tomb.deletedBy.opType, 'import');
  assert.equal(tomb.source, 'G마켓');
  assert.equal(tomb.provenance?.requestId, gone.provenance.requestId, '관측 provenance 가 보존되지 않음');
  assert.deepEqual(storage.keys('draftIdentityReview:'), [], 'tombstone 기록이 S1 을 만듦');
});
test('P2DE-B4-TOMBSTONE-RESOLVE-DELETE (B4-04): 충돌을 incoming=삭제로 해결하면 tombstone(cause resolve-delete)', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: withM({ option: 'BOX' }), baseRev: 0 });
  const conflict = await patch(DS, storage, { id: 'a', item: null, baseRev: 0 }); // deleted-here
  assert.equal((await resolve(DS, storage, conflict.requestId, { a: 'incoming' })).status, 'applied');
  assert.equal(itemIn(storage), null);
  assert.equal(b4Last(storage, 'a')?.deletedBy?.cause, 'resolve-delete');
  assert.equal(b4Last(storage, 'a')?.deletedBy?.opType, 'resolve');
});
for (const [label, container] of Object.entries({ ARRAY: [], STRING: 'x', ENTRY_NOT_ARRAY: { a: { itemBorn: 0 } } })) {
  test(`P2DE-B4-TOMBSTONE-CONTAINER-CORRUPT-MATRIX [${label}] (B4-07·R9-I3): metaTombstone 손상 → 처리 중단(blocked)·원값·대기 요청 보존·Q1 recoveryNeeded`, async () => {
    const storage = createStorage({ draft: { items: [withM()], updatedAt: 't', seq: 1, revs: { a: 1 }, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: {}, metaTombstone: container } });
    const op = { type: 'patch', source: 'editor', requestId: 'r1-b4corrupt-1', createdAt: new Date().toISOString(), changes: [{ id: 'a', item: null, baseRev: 1 }] };
    await storage.set({ [`draftOp:${op.requestId}`]: op });
    const before = JSON.stringify(storage.data.draft);
    await storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
    await sleep(150);
    assert.equal(JSON.stringify(storage.data.draft), before, '손상 컨테이너가 있는데 draft 를 씀');
    assert.ok(storage.data[`draftOp:${op.requestId}`], '대기 요청이 사라짐');
    assert.equal((await (await storeClient(storage)).queueStatus()).kind, 'corrupt-container');
    assert.ok((await (await storeClient(storage)).listConflicts()).some(entry => entry.recoveryNeeded), 'Q1 recoveryNeeded 없음');
  });
}
test('P2DE-B4-TOMBSTONE-REPEAT-GENERATIONS (B4-08·R9-I2·I22): 같은 ID 삭제→재추가 3세대 — 세대별 append, 이전 entry bytes 불변', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  const snapshots = [];
  for (let gen = 0; gen < 3; gen++) {
    if (gen) await patch(DS, storage, { id: 'a', item: withProduct(`goodscode:g${gen}`), baseRev: null });
    await patch(DS, storage, { id: 'a', item: null, baseRev: storage.data.draft.revs?.a ?? 0 });
    snapshots.push(JSON.stringify(b4Tombs(storage, 'a')));
  }
  const list = b4Tombs(storage, 'a');
  assert.equal(list.length, 3, `세대 수 ${list.length}`);
  assert.equal(JSON.stringify(list.slice(0, 1)), JSON.stringify(JSON.parse(snapshots[0])), '1세대 entry 가 바뀜');
  assert.equal(JSON.stringify(list.slice(0, 2)), JSON.stringify(JSON.parse(snapshots[1])), '2세대 entry 가 바뀜');
  assert.ok(list[1].itemBorn > list[0].deletedSeq - 1 && list[2].itemBorn >= list[1].deletedSeq, '세대 범위가 겹침');
});
test('P2DE-B4-UPGRADE-BORN-ZERO (B4-09): born 없는 업그레이드 전 품목의 삭제 기록은 itemBorn 0·metaSchema 2(조정자 기록, B④-R2 삭제 기록 형식)로 남는다', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: null, baseRev: 0 });
  const t = b4Last(storage, 'a');
  assert.equal(t?.itemBorn, 0);
  assert.equal(t?.metaSchema, 2);
  assert.equal(t?.restoration, null, '복원 증거 없는 정상 삭제 기록은 restoration null');
  assert.ok(Number.isInteger(t?.deletedSeq) && t.deletedSeq > 0);
});
test('P2DE-B4-QUOTA-FAIL-CLOSED (B4-10·R9-I21): tombstone 포함 draft 쓰기가 계속 QUOTA 면 삭제·tombstone·완료 기록 모두 없음, 요청 대기·blocked', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  storage.failWhen = value => Boolean(value.draft);
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: null, baseRev: 0 }] }, { timeout: 300 });
  assert.ok(await waitFor(async () => (await DS.queueStatus()).state === 'blocked', 15000));
  assert.ok(itemIn(storage), '품목이 삭제됨');
  assert.equal(storage.data.draft.metaTombstone, undefined, 'tombstone 만 기록됨');
  assert.equal(storage.keys('draftOp:').length, 1);
  storage.failWhen = null;
});
test('P2DE-B4-NO-EVICTION-SIZE-METRICS (B4-06·B4-47·Q7 측정): 305개 삭제 + 같은 ID 3세대 — 자동 정리 0, 건수·bytes 기록', async () => {
  const items = Array.from({ length: 305 }, (_, i) => withProduct(`goodscode:${i}`, { id: `m${i}` }));
  const storage = createStorage(seedDraft(items));
  const DS = await storeClient(storage);
  await DS.submit({ type: 'patch', source: 'editor', changes: items.map(item => ({ id: item.id, item: null, baseRev: 0 })) });
  await settle(storage);
  const tombs = storage.data.draft.metaTombstone || {};
  const entries = Object.values(tombs).reduce((sum, list) => sum + list.length, 0);
  const bytes = JSON.stringify(tombs).length;
  const draftBytes = JSON.stringify(storage.data.draft).length;
  console.log(`[B4-METRICS] tombstone itemIds=${Object.keys(tombs).length} entries=${entries} bytes=${bytes} draftBytes=${draftBytes} ratio=${(bytes / draftBytes).toFixed(3)} perEntry=${Math.round(bytes / Math.max(entries, 1))}`);
  assert.equal(entries, 305, '자동 정리 또는 누락');
  assert.ok(bytes > 0);
});
test('P2DE-B4-PRIVACY-SCHEMA (B4-46·Q7): tombstone entry 는 계약 whitelist 필드만 — 사용자 입력·url·품목 전체 없음', async () => {
  const storage = createStorage(seedDraft([withM({ name: '비공개 메모 품명', url: 'https://item.example/secret' })]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: null, baseRev: 0 });
  const t = b4Last(storage, 'a');
  assert.deepEqual(Object.keys(t).sort(), ['creation', 'deletedBy', 'deletedSeq', 'extracted', 'group', 'hadMeta', 'itemBorn', 'metaSchema', 'origin', 'provenance', 'restoration', 'source'].sort());
  assert.equal(t.restoration, null, '복원 증거가 없는 삭제에 restoration 이 생김');
  const text = JSON.stringify(t);
  assert.ok(!text.includes('https://item.example/secret') && !text.includes('"option"') && !text.includes('"totalPrice":1000,"source"'), 'url·사용자 필드가 tombstone 에 들어감');
});

// ---- B. 복원 사전 검증 -------------------------------------------------------------------------------------------
test('P2DE-B4-CONFLICT-RECORD-EVIDENCE (B4-20): deleted-elsewhere 충돌 항목에 조정자가 요청 baseRev(정수)를 기록', async () => {
  const { storage } = await b4DeletedElsewhere();
  const [record] = storage.keys('draftConflict:').map(key => storage.data[key]);
  assert.equal(record.items[0].kind, 'deleted-elsewhere');
  assert.equal(record.items[0].baseRev, 0, 'baseRev 기록 없음');
});
test('P2DE-B4-IDENTITY-MISMATCH-PRODUCT (B4-17·B4-35·Codex probe): 상품 A 를 지운 뒤 같은 ID 에 상품 B 를 담은 낡은 수정 → meta-conflict 전체 거부, provenance·메타 복사 없음', async () => {
  const { storage, DS, conflict } = await b4DeletedElsewhere({ seed: withProduct('goodscode:A'), stale: withProduct('goodscode:B', { option: 'SET' }) });
  await b4AssertRefused(storage, DS, conflict.requestId, { a: 'incoming' }, 'meta-conflict', '상품 A/B');
  assert.equal(itemIn(storage), null);
});
for (const [label, mutate] of [
  ['SELLER', item => { item.origin.seller = 'attr:data-seller=OTHER'; }],
  ['LINE', item => { item.origin.line = 'basket:999'; item.origin.lineEvidence = 'basket_sequence'; }],
  ['EXTRACTED', item => { item.extracted = { ...item.extracted, name: '다른 관측 품명' }; }],
  ['SOURCE', item => { item.source = '11번가'; }]
]) {
  test(`P2DE-B4-IDENTITY-MISMATCH-MATRIX [${label}] (B4-19·B4-41): 식별 메타·source 한 축이라도 tombstone 과 다르면 meta-conflict 전체 거부`, async () => {
    const stale = withM({ option: 'SET' });
    mutate(stale);
    const { storage, DS, conflict } = await b4DeletedElsewhere({ stale });
    await b4AssertRefused(storage, DS, conflict.requestId, { a: 'incoming' }, 'meta-conflict', label);
  });
}
test('P2DE-B4-IDENTITY-MISMATCH-MATRIX [GROUP] (B4-24): 배송 행의 shipping.group 이 tombstone 과 다르면 meta-conflict', async () => {
  const group = { v: 1, mall: 'G마켓', seller: 'attr:data-seller=A', sellerEvidence: 'attr', members: ['goodscode:1|-|-'], memberEvidence: 'seller-row' };
  const ship = g => ({ id: 's', name: '배송비', option: '', quantity: 1, totalPrice: 3000, source: 'G마켓', url: '', shipping: { status: 'paid', sellerKey: 'k', evidence: 'e', group: g } });
  const { storage, DS, conflict } = await b4DeletedElsewhere({ seed: ship(group), stale: ship({ ...group, sellerEvidence: 'none', seller: null }) });
  await b4AssertRefused(storage, DS, conflict.requestId, { s: 'incoming' }, 'meta-conflict', 'group');
});
test('P2DE-B4-INCOMING-META-CONFLICT (B4-18): 원래 무메타(hadMeta false) 품목의 복원 incoming 에 식별 메타가 있으면 meta-conflict', async () => {
  const { storage, DS, conflict } = await b4DeletedElsewhere({ seed: plain(), stale: withM({ option: 'SET' }) });
  await b4AssertRefused(storage, DS, conflict.requestId, { a: 'incoming' }, 'meta-conflict', '무메타 원본 + 메타 incoming');
});
test('P2DE-B4-INCOMING-META-ABSENT-CONTROL (B4-40·R9-I15): 무메타 incoming + 세대 일치 tombstone → 메타는 tombstone, 사용자 필드는 incoming', async () => {
  const { storage, DS, conflict } = await b4DeletedElsewhere({ stale: plain({ option: 'SET', name: '사용자 품명', quantity: 3, totalPrice: 9000 }) });
  assert.equal((await resolve(DS, storage, conflict.requestId, { a: 'incoming' })).status, 'applied');
  const item = itemIn(storage);
  assert.deepEqual([item.name, item.option, item.quantity, item.totalPrice], ['사용자 품명', 'SET', 3, 9000]);
  assert.deepEqual(item.origin, meta(null));
  assert.deepEqual(item.extracted, EXT);
});
test('P2DE-B4-TOMBSTONE-ENTRY-STRICT (B4-22): 필수 필드가 빠진 tombstone entry 는 무메타 증거가 아니다(restore-base-missing, 기본값 보충 없음)', async () => {
  const record = { v: 2, id: 'CX', createdAt: '2026-11-19T00:00:00.000Z', source: 'editor', requestId: 'CX', opType: 'patch', gen: 'g1', gen0: 'g1', items: [{ itemId: 'a', kind: 'deleted-elsewhere', incoming: plain({ option: 'SET' }), current: null, currentRev: null, baseRev: 0 }] };
  const storage = createStorage({ draft: { items: [], updatedAt: 't', seq: 5, revs: {}, born: {}, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { CX: { t: 1 } }, metaTombstone: { a: [{ itemBorn: 0, deletedSeq: 2, hadMeta: false, source: 'G마켓' }] } }, 'draftConflict:CX': record });
  const DS = await storeClient(storage);
  await b4AssertRefused(storage, DS, 'CX', { a: 'incoming' }, 'restore-base-missing', '손상 entry');
});
test('P2DE-B4-LATEST-GENERATION-NO-INHERIT (B4-21·B4-39): 최신 세대가 아닌 tombstone 은 쓰지 않는다 — 메타 incoming 은 L2 로 복원되더라도 provenance·creation 승계 없음', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: null, baseRev: 0 });
  await patch(DS, storage, { id: 'a', item: withM(), baseRev: null });
  await patch(DS, storage, { id: 'a', item: null, baseRev: storage.data.draft.revs.a });
  const conflict = await patch(DS, storage, { id: 'a', item: withM({ option: 'SET' }), baseRev: 0 });
  assert.equal((await resolve(DS, storage, conflict.requestId, { a: 'incoming' })).status, 'applied');
  assert.equal(itemIn(storage)?.provenance, undefined, '세대가 다른 tombstone 의 creation/provenance 를 승계');
});
test('P2DE-B4-MULTI-RESOLVE-ALL-OR-NOTHING (B4-23·B4-50·R9-I14): 두 품목 중 하나라도 검증 실패면 아무것도 복원하지 않는다', async () => {
  const storage = createStorage(seedDraft([withProduct('goodscode:1'), withProduct('goodscode:2', { id: 'b' })]));
  const DS = await storeClient(storage);
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: null, baseRev: 0 }, { id: 'b', item: null, baseRev: 0 }] });
  await settle(storage);
  const conflict = await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: plain({ option: 'SET' }), baseRev: 0 }, { id: 'b', item: withProduct('goodscode:OTHER', { id: 'b' }), baseRev: 0 }] });
  await settle(storage);
  await b4AssertRefused(storage, DS, conflict.requestId, { a: 'incoming', b: 'incoming' }, 'meta-conflict', '두 품목');
  assert.equal(itemIn(storage, 'a'), null, '유효한 품목만 부분 복원됨');
});
test('P2DE-B4-Q1-INVALID-RETRY (B4-48·B4-49·R9-I16): 복원 거부 응답 유실 뒤 같은 requestId 재전송은 같은 invalid, 충돌·Q1 유지', async () => {
  const { storage, conflict } = await b4DeletedElsewhere({ seed: withProduct('goodscode:A'), stale: withProduct('goodscode:B') });
  const { DS } = await popupWithLostResponse(storage);
  const requestId = DS.newRequestId();
  const op = { type: 'resolve', source: 'editor', conflictId: conflict.requestId, choices: { a: 'incoming' }, requestId };
  const first = await DS.submit(clone(op));
  await settle(storage);
  const again = await DS.submit(clone(op));
  assert.equal(first.status, 'invalid');
  assert.equal(again.status, 'invalid');
  assert.equal(storage.data.draft.done[requestId].e, 'meta-conflict');
  assert.ok(storage.data.draft.openConflicts?.[conflict.requestId]);
});
test('P2DE-B4-STALE-PRIORITY-CONTROL 대조 (B4-25): 충돌 뒤 같은 ID 가 다시 생기면 기존 stale 우선순위 그대로', async () => {
  const { storage, DS, conflict } = await b4DeletedElsewhere();
  await patch(DS, storage, { id: 'a', item: withM({ option: 'NEW' }), baseRev: null });
  assert.equal((await resolve(DS, storage, conflict.requestId, { a: 'incoming' })).status, 'stale');
  assert.equal(itemIn(storage).option, 'NEW');
});
test('P2DE-B4-OTHER-MALL-ISOLATION (B4-41): 복원·거부가 다른 쇼핑몰 품목·provenance·rev 를 바꾸지 않는다', async () => {
  const other = plain({ id: 'e1', source: '11번가', provenance: { requestId: 'r1-x-e', appliedSeq: 1, extractedAt: null, clock: 'unknown', receivedAt: 't', oh: null, ohv: null } });
  const storage = createStorage(seedDraft([withProduct('goodscode:A'), other]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: null, baseRev: 0 });
  const conflict = await patch(DS, storage, { id: 'a', item: withProduct('goodscode:B'), baseRev: 0 });
  await resolve(DS, storage, conflict.requestId, { a: 'incoming' });
  assert.deepEqual(clone(itemIn(storage, 'e1')), clone(other));
  assert.equal(storage.data.draft.revs.e1 ?? 0, 0);
});

// ---- C. 생성 기록·provenance 승계(B′)·Y1 ---------------------------------------------------------------------------
async function b4Imported(codes = [701]) {
  const storage = createStorage();
  const DS = await storeClient(storage);
  const t = Date.now() - 3 * 3600000;
  const op = await b3Op(extract(twoProducts(codes)), { requestMs: t, extractedMs: t - 500, tag: 'b4src' });
  op.items.forEach(item => { item.id = item.name; });
  await DS.submit(op);
  await settle(storage);
  return { storage, DS, t };
}
const b4StaleCopy = async (item, change) => (await b2Utils()).normalizeItem({ ...clone(item), ...change });
for (const cause of ['EDITOR-DELETE', 'RESOLVE-DELETE']) {
  test(`P2DE-B4-PATH2-PROVENANCE-TRANSFER [${cause}] (B4-34·B′): 사용자 동작으로 지워진 관측 품목을 되살리면 검증 뒤 원래 관측 provenance 를 그대로 승계 — 다음 가져오기가 혼재 보류되지 않음`, async () => {
    const { storage, DS, t } = await b4Imported();
    const id = '[테스트] 상품701';
    const original = clone(itemIn(storage, id));
    const baseRev = storage.data.draft.revs[id];
    if (cause === 'EDITOR-DELETE') await patch(DS, storage, { id, item: null, baseRev });
    else {
      await patch(DS, storage, { id, item: await b4StaleCopy(original, { option: 'BOX' }), baseRev });
      const del = await patch(DS, storage, { id, item: null, baseRev }); // deleted-here
      assert.equal((await resolve(DS, storage, del.requestId, { [id]: 'incoming' })).status, 'applied');
    }
    assert.equal(b4Last(storage, id)?.deletedBy?.cause, cause === 'EDITOR-DELETE' ? 'editor-delete' : 'resolve-delete');
    const conflict = await patch(DS, storage, { id, item: await b4StaleCopy(original, { option: 'SET' }), baseRev });
    assert.equal((await resolve(DS, storage, conflict.requestId, { [id]: 'incoming' })).status, 'applied');
    const restored = clone(itemIn(storage, id));
    assert.equal(restored.option, 'SET');
    for (const field of B4_OBS_FIELDS) assert.deepEqual(restored.provenance?.[field], original.provenance[field], `관측 provenance.${field} 가 승계되지 않음`);
    const next = await b3Op(extract(twoProducts([701])), { requestMs: t + 9000, extractedMs: t + 8500, tag: 'b4next', baseSeq: storage.data.draft.seq });
    next.items.forEach(item => { item.id = item.name; });
    await DS.submit(next);
    await settle(storage);
    assert.notEqual(storage.data.draft.opResults[next.requestId]?.observation, 'out-of-order', '승계했는데 다음 가져오기가 혼재 보류');
  });
}
test('P2DE-B4-PATH2-IMPORT-CAUSE-NO-TRANSFER (Y1·B′ 필수): 가져오기 교체로 지워진 품목을 되살리면 관측 provenance 를 승계하지 않는다 — 다음 가져오기가 되살린 품목(사용자 입력)을 S1 없이 다시 지우지 않음', async () => {
  const { storage, DS, t } = await b4Imported([601, 602]);
  const id = '[테스트] 상품601';
  const original = clone(itemIn(storage, id));
  const baseRev = storage.data.draft.revs[id];
  const second = await b3Op(extract(twoProducts([602])), { requestMs: t + 5000, extractedMs: t + 4500, tag: 'b4y1a', baseSeq: storage.data.draft.seq });
  second.items.forEach(item => { item.id = item.name; });
  await DS.submit(second);
  await settle(storage);
  assert.equal(b4Last(storage, id)?.deletedBy?.cause, 'import-replace', '전제: 가져오기 교체 삭제 기록');
  const conflict = await patch(DS, storage, { id, item: await b4StaleCopy(original, { option: '사용자 규격', quantity: 7 }), baseRev });
  assert.equal((await resolve(DS, storage, conflict.requestId, { [id]: 'incoming' })).status, 'applied');
  const restored = clone(itemIn(storage, id));
  assert.equal(restored?.option, '사용자 규격');
  assert.ok(!B4_OBS_FIELDS.some(field => restored.provenance && field in restored.provenance), '가져오기 교체 원인인데 관측 provenance 를 승계(Y1)');
  const third = await b3Op(extract(twoProducts([602])), { requestMs: t + 9000, extractedMs: t + 8500, tag: 'b4y1b', baseSeq: storage.data.draft.seq });
  third.items.forEach(item => { item.id = item.name; });
  await DS.submit(third);
  await settle(storage);
  const kept = itemIn(storage, id);
  assert.ok(kept, '되살린 품목이 다음 가져오기에서 S1 없이 다시 삭제됨(Y1 사용자 데이터 손실)');
  assert.equal(kept.option, '사용자 규격');
  assert.equal(kept.quantity, 7);
  assert.equal(storage.data.draft.opResults[third.requestId]?.observation, 'out-of-order', '혼재 보류가 아님');
});
test('P2DE-B4-CREATION-RECORDS (B4-16·B4-38·R9-I7): 편집기 추가(editor-add)·가져오기 추가(popup-import) 품목에 조정자 생성 기록 — 품목과 같은 draft set', async () => {
  const storage = createStorage(seedDraft([]));
  const DS = await storeClient(storage);
  const sets = trackSets(storage, value => Boolean(value.draft));
  const added = await patch(DS, storage, { id: 'm', item: plain({ id: 'm', source: '직접 추가' }), baseRev: null });
  const creation = clone(itemIn(storage, 'm').provenance?.creation);
  assert.deepEqual(creation, { requestId: added.requestId, opType: 'patch', channel: 'editor-add', createdSeq: storage.data.draft.seq, metaSchema: 1 });
  assert.ok(sets.some(value => value.draft.items.some(item => item.id === 'm' && item.provenance?.creation) && value.draft.done?.[added.requestId]), '생성 기록과 품목·완료 기록이 같은 set 이 아님');
  const t = Date.now() - 3 * 3600000;
  const op = await b3Op(B3_CART_3000(), { requestMs: t, extractedMs: t - 500, tag: 'b4cr' });
  await DS.submit(op);
  await settle(storage);
  const importedList = b3Products(storage).filter(item => item.source === 'G마켓'); // 편집기 추가 품목(직접 추가)과 구분
  assert.equal(importedList.length, 1, `가져오기 생성 품목이 정확히 하나가 아님: ${importedList.length}`);
  const imported = importedList[0];
  assert.equal(imported.provenance?.creation?.channel, 'popup-import');
  assert.equal(imported.provenance?.creation?.requestId, op.requestId);
});
test('P2DE-B4-FORGED-CREATION-IGNORED (B4-27): 요청자가 보낸 provenance.creation 은 무시하고 조정자 값만 기록', async () => {
  const storage = createStorage(seedDraft([]));
  const DS = await storeClient(storage);
  const added = await patch(DS, storage, { id: 'm', item: plain({ id: 'm', provenance: { creation: { requestId: 'forged', opType: 'patch', channel: 'editor-add', createdSeq: 1, metaSchema: 1 }, requestId: 'forged-obs' } }), baseRev: null });
  const prov = clone(itemIn(storage, 'm').provenance);
  assert.equal(prov.creation.requestId, added.requestId);
  assert.ok(!('requestId' in prov), '위조 관측 필드가 남음');
});
test('P2DE-B4-CREATION-AFTER-DONE-PRUNE (B4-26): 생성 요청 완료 기록이 정리돼도 세대 일치 tombstone 의 creation 이 권위 증거 — 복원 허용', async () => {
  const storage = createStorage(seedDraft([]));
  const DS = await storeClient(storage);
  const added = await patch(DS, storage, { id: 'm', item: plain({ id: 'm', source: '직접 추가' }), baseRev: null });
  const draft = clone(storage.data.draft);
  delete draft.done[added.requestId];
  await storage.set({ draft });
  const rev = storage.data.draft.revs.m;
  await patch(DS, storage, { id: 'm', item: null, baseRev: rev });
  const conflict = await patch(DS, storage, { id: 'm', item: plain({ id: 'm', source: '직접 추가', option: 'SET' }), baseRev: rev });
  assert.equal((await resolve(DS, storage, conflict.requestId, { m: 'incoming' })).status, 'applied');
  assert.equal(itemIn(storage, 'm')?.provenance?.creation?.requestId, added.requestId, 'creation 이 승계되지 않음');
});
test('P2DE-B4-CREATION-ONLY-NOT-OBSERVATION (B4-36·R9-I10·Q5): 생성 기록만 있는 같은 쇼핑몰 행은 관측 출처 행이 아니다 — 혼재로 판정되어 보류', async () => {
  const { storage, DS, t } = await b4Imported();
  await patch(DS, storage, { id: 'manual', item: plain({ id: 'manual', name: '쇼핑몰 출처로 저장된 직접 행', source: 'G마켓' }), baseRev: null });
  assert.ok(itemIn(storage, 'manual')?.provenance?.creation, '전제: 생성 기록');
  const next = await b3Op(extract(twoProducts([701])), { requestMs: t + 9000, extractedMs: t + 8500, tag: 'b4cronly', baseSeq: storage.data.draft.seq });
  next.items.forEach(item => { item.id = item.name; });
  await DS.submit(next);
  await settle(storage);
  assert.equal(storage.data.draft.opResults[next.requestId]?.observation, 'out-of-order', 'creation-only 행을 관측 행으로 셈(혼재 아님으로 판정)');
  assert.ok(itemIn(storage, 'manual'), '생성 기록만 있는 행이 삭제됨');
});
test('P2DE-B4-UNCHANGED-PRESERVES-CREATION (B4-37·R9-I11·Q5): B③ unchanged 로 관측 provenance 가 전진해도 생성 기록은 그대로', async () => {
  const { storage, DS, t } = await b4Imported();
  const id = '[테스트] 상품701';
  const creation = clone(itemIn(storage, id).provenance.creation);
  const same = await b3Op(extract(twoProducts([701])), { requestMs: t + 9000, extractedMs: t + 8500, tag: 'b4same', baseSeq: storage.data.draft.seq });
  same.items.forEach(item => { item.id = item.name; });
  await DS.submit(same);
  await settle(storage);
  assert.equal(storage.data.draft.opResults[same.requestId]?.unchanged, true, '전제: unchanged');
  assert.equal(itemIn(storage, id).provenance.requestId, same.requestId, '전제: 관측 전진');
  assert.deepEqual(clone(itemIn(storage, id).provenance.creation), creation, 'unchanged 전진이 생성 기록을 지움');
});
test('P2DE-B4-MANIFEST-VERSION-NOT-PROOF 대조 (B4-28): 조정자는 manifest version 을 증거로 읽지 않는다', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'shared', 'coordinator.js'), 'utf8');
  assert.ok(!/manifest|getManifest/.test(source));
});

// ---- REBASE·hash·phase1·백업 ---------------------------------------------------------------------------------------
test('P2DE-B4-BASEITEM-PRODUCER (B4-29·Q3): 편집기 동기화 요청이 기준 원문(baseItem)을 싣는다', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const editor = await openEditor(storage);
  const input = editor.row(0).querySelector('[data-field="option"]');
  editor.type(input, 'BOX');
  editor.commit(input);
  assert.ok(await waitFor(() => opsWritten(storage).some(op => op.type === 'patch'), 3000), '전제: 편집 저장 요청');
  const op = opsWritten(storage).find(item => item.type === 'patch');
  assert.deepEqual(clone(op.changes[0].baseItem), clone(withM()), 'baseItem 이 기준 원문이 아님');
  editor.close();
});
test('P2DE-B4-REBASE-UNVERIFIED-BASEITEM (Q3): baseItem 이 현재와 사용자 필드·상품이 다르면 rebase 하지 않고 기존 충돌 규칙', async () => {
  for (const [label, remote, baseItem] of [
    ['USER-FIELD', withM({ option: 'REMOTE' }), withM()],
    ['PRODUCT', withProduct('goodscode:Z'), withProduct('goodscode:Y')]
  ]) {
    const storage = createStorage(seedDraft([withM()]));
    const DS = await storeClient(storage);
    await patch(DS, storage, { id: 'a', item: remote, baseRev: 0 });
    await patch(DS, storage, { id: 'a', item: withM({ option: 'BOX' }), baseRev: 0, baseItem });
    assert.equal(storage.keys('draftConflict:').length, 1, `${label}: 검증되지 않은 baseItem 으로 rebase`);
  }
});
test('P2DE-B4-BASEITEM-LEGACY-HASH (B4-30·hv:2): baseItem 없는 기존 patch 의 hv:2 고정값 불변, 같은 requestId 에 baseItem 만 다른 요청은 rejected', async () => {
  const U = await b2Utils();
  const legacy = { type: 'patch', source: 'editor', requestId: 'r1-x-2', baseSeq: 3, changes: [{ id: 'a', item: { id: 'a', name: '풀', option: 'SET', quantity: 1, totalPrice: 1000, source: 'G마켓', url: '' }, baseRev: 3 }] };
  assert.equal(U.canonDigestSync('op:v1', U.opContent(legacy)), 's256:MC6IXhBWg6fKQeH7YYzn3k8fvot7VAPFoUYy5fVLK9I');
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  const requestId = DS.newRequestId();
  const op = { type: 'patch', source: 'editor', requestId, changes: [{ id: 'a', item: withM({ option: 'BOX' }), baseRev: 0, baseItem: withM() }] };
  assert.equal((await DS.submit(clone(op))).status, 'applied');
  assert.equal((await DS.submit(clone(op))).status, 'duplicate');
  assert.equal((await DS.submit({ ...clone(op), changes: [{ ...op.changes[0], baseItem: withM({ name: '다른 기준' }) }] })).status, 'rejected');
});
test('P2DE-B4-PHASE1-RECORD-DETERMINISTIC (B4-32): baseRev 가 든 새 충돌 기록은 phase1 뒤 중단·재처리에도 같은 bytes(재기록 0)', async () => {
  const storage = createStorage(seedDraft([withM()]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: null, baseRev: 0 });
  const writes = [];
  const realSet = storage.set.bind(storage);
  storage.set = value => { for (const key of Object.keys(value)) if (key.startsWith('draftConflict:')) writes.push(JSON.stringify(value[key])); return realSet(value); };
  let killed = false;
  storage.afterSet = value => { if (!killed && Object.keys(value).some(key => key.startsWith('draftConflict:'))) { killed = true; storage.worker.kill(); } };
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'a', item: plain({ option: 'SET' }), baseRev: 0 }] }, { timeout: 500 });
  storage.afterSet = null;
  await processOnce(storage);
  assert.ok(killed);
  assert.equal(writes.length, 1, `충돌 기록 쓰기 ${writes.length}회`);
  assert.equal(storage.keys('draftConflict:').length, 1);
});
test('P2DE-B4-BACKUP-COMPAT (B4-33·R9-I18): 복원 해결 백업은 결정적 키·충돌 기록 원문, restore-backup 은 tombstone 을 소비·변경하지 않는다', async () => {
  const { storage, DS, conflict } = await b4DeletedElsewhere();
  const tombBefore = JSON.stringify(storage.data.draft.metaTombstone);
  const result = await resolve(DS, storage, conflict.requestId, { a: 'incoming' });
  const key = `draftBackup:${conflict.requestId}:${result.requestId}`;
  assert.ok(storage.data[key], '결정적 백업 키 없음');
  assert.equal(storage.data[key].conflict.items[0].baseRev, 0);
  assert.equal(JSON.stringify(storage.data.draft.metaTombstone), tombBefore, '복원이 tombstone 을 바꿈');
});


// ======================= B④-R: B4-N1 배송 컨테이너 없는 복원·B4-N2 삭제 기록 의미 모순 (Codex B④ 보고서 §4) =======================
const B4R_GROUP = { v: 1, mall: 'G마켓', seller: 'attr:data-seller=A', sellerEvidence: 'attr', members: ['goodscode:1|-|-'], memberEvidence: 'seller-row' };
const b4rShip = (extra = {}) => ({ id: 's', name: '배송비', option: '', quantity: 1, totalPrice: 3000, source: 'G마켓', url: '', sellerKey: 'k', shipping: { status: 'paid', sellerKey: 'k', evidence: '배송비 3,000원', group: clone(B4R_GROUP) }, ...extra });
// 거부 공통: 품목·사용자 입력·rev·born·seq·삭제 기록·백업·충돌 기록(현재 형식 gen 있음 → 이관 없음, 바이트 불변)·열린 충돌·Q1 불변, invalid 종결(applied 기록 없음)
async function b4rAssertRefused(storage, DS, conflictId, choices, code, label) {
  const before = b4Snapshot(storage);
  const seq = storage.data.draft.seq;
  const q1 = await listCount(storage);
  const result = await resolve(DS, storage, conflictId, choices);
  assert.equal(result.status, 'invalid', `${label}: ${result.status}`);
  assert.equal(result.code, code, `${label}: 사유 ${result.code}/${result.error}`);
  const after = b4Snapshot(storage);
  for (const field of ['items', 'revs', 'born', 'metaTombstone', 'conflicts', 'backups', 'reviews']) assert.deepEqual(after[field], before[field], `${label}: ${field} 가 바뀜`);
  assert.equal(storage.data.draft.seq, seq, `${label}: seq 가 바뀜`);
  assert.ok(storage.data.draft.openConflicts?.[conflictId], `${label}: 충돌이 닫힘`);
  assert.equal(await listCount(storage), q1, `${label}: Q1 이 바뀜`);
  assert.equal(storage.data.draft.done[result.requestId]?.s, 'invalid', `${label}: 완료 기록이 invalid 가 아님`);
  assert.ok(!storage.data.draft.appliedOps.includes(result.requestId), `${label}: applied 로 기록됨`);
  assert.equal(storage.data.draft.opResults[result.requestId]?.status, 'invalid');
}
// 편집기 경로: 배송 행 삭제 → 배송 객체가 없는/깨진 낡은 사본 저장 → deleted-elsewhere
async function b4rShipCase(staleShipping) {
  const storage = createStorage(seedDraft([b4rShip()]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 's', item: null, baseRev: 0 });
  const stale = b4rShip({ totalPrice: 2500 });
  if (staleShipping === 'ABSENT') delete stale.shipping;
  else stale.shipping = staleShipping;
  const conflict = await patch(DS, storage, { id: 's', item: stale, baseRev: 0 });
  const [record] = storage.keys('draftConflict:').map(key => storage.data[key]);
  assert.equal(record?.items?.[0]?.kind, 'deleted-elsewhere', '전제: deleted-elsewhere');
  assert.ok(typeof record.gen === 'string', '전제: 현재 형식(gen 있음) 충돌 기록');
  return { storage, DS, conflict };
}
for (const [label, shipping] of [['ABSENT', 'ABSENT'], ['NULL', null], ['ARRAY', []], ['STRING', 'paid']]) {
  test(`P2DE-B4R-N1-SHIPPING-CONTAINER [${label}] (B4-N1): 삭제 기록에 배송 그룹이 있는데 incoming 배송 객체가 ${label} 이면 복원 전체 거부(restore-base-missing) — 배송 객체 생성·기본값 없음, 모두 불변`, async () => {
    const { storage, DS, conflict } = await b4rShipCase(shipping);
    await b4rAssertRefused(storage, DS, conflict.requestId, { s: 'incoming' }, 'restore-base-missing', label);
    assert.equal(itemIn(storage, 's'), null, `${label}: 배송 행이 복원됨`);
  });
}
test('P2DE-B4R-N1-SHIPPING-CONTAINER-CONTROL 대조: incoming 에 배송 객체가 있고 group 만 없으면 기존처럼 group 을 삭제 기록에서 복원(applied)', async () => {
  const { storage, DS, conflict } = await b4rShipCase({ status: 'paid', sellerKey: 'k', evidence: '배송비 2,500원' });
  assert.equal((await resolve(DS, storage, conflict.requestId, { s: 'incoming' })).status, 'applied');
  assert.deepEqual(clone(itemIn(storage, 's').shipping.group), B4R_GROUP);
  assert.equal(itemIn(storage, 's').totalPrice, 2500);
});

// 삭제 기록 fixture(현재 형식 충돌 기록 — gen 있음, baseRev 0)
const B4R_TOMB = (extra = {}) => ({ itemBorn: 0, deletedSeq: 2, deletedBy: { requestId: 'r1-b4r-del', opType: 'patch', cause: 'editor-delete' }, hadMeta: true, metaSchema: 1, source: 'G마켓', origin: meta(null), extracted: { ...EXT }, group: null, creation: null, provenance: null, ...extra });
function b4rFixture(tombs, entries) {
  const record = { v: 2, id: 'CR', createdAt: '2026-11-19T00:00:00.000Z', source: 'editor', requestId: 'CR', opType: 'patch', gen: 'g1', gen0: 'g1', items: entries };
  return createStorage({ draft: { items: [], updatedAt: 't', seq: 5, revs: {}, born: {}, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { CR: { t: 1 } }, metaTombstone: tombs }, 'draftConflict:CR': record });
}
const b4rEntry = (itemId, incoming) => ({ itemId, kind: 'deleted-elsewhere', incoming, current: null, currentRev: null, baseRev: 0 });
for (const [label, tomb] of [
  ['HADMETA-FALSE-WITH-ORIGIN', B4R_TOMB({ hadMeta: false })],
  ['HADMETA-FALSE-WITH-GROUP', B4R_TOMB({ hadMeta: false, origin: null, extracted: null, group: clone(B4R_GROUP) })],
  ['HADMETA-TRUE-WITHOUT-META', B4R_TOMB({ hadMeta: true, origin: null, extracted: null, group: null })],
  ['CREATION-PATCH-POPUP-IMPORT', B4R_TOMB({ creation: { requestId: 'r1-b4r-c', opType: 'patch', channel: 'popup-import', createdSeq: 1, metaSchema: 1 } })],
  ['CREATION-IMPORT-EDITOR-ADD', B4R_TOMB({ creation: { requestId: 'r1-b4r-c', opType: 'import', channel: 'editor-add', createdSeq: 1, metaSchema: 1 } })],
  ['CREATION-RESOLVE-EDITOR-ADD', B4R_TOMB({ creation: { requestId: 'r1-b4r-c', opType: 'resolve', channel: 'editor-add', createdSeq: 1, metaSchema: 1 } })],
  ['CREATION-UNKNOWN-CHANNEL', B4R_TOMB({ creation: { requestId: 'r1-b4r-c', opType: 'patch', channel: 'restore', createdSeq: 1, metaSchema: 1 } })],
  ['GENERATION-BORN-AFTER-DELETE', B4R_TOMB({ itemBorn: 3, deletedSeq: 2 })]
]) {
  test(`P2DE-B4R-N2-TOMBSTONE-SEMANTIC [${label}] (B4-N2): 의미가 모순된 삭제 기록은 복원 증거가 아니다 — 자동 보정 없이 전체 거부(restore-base-missing), 모두 불변`, async () => {
    const storage = b4rFixture({ a: [tomb] }, [b4rEntry('a', plain({ option: 'SET' }))]);
    const DS = await storeClient(storage);
    await b4rAssertRefused(storage, DS, 'CR', { a: 'incoming' }, 'restore-base-missing', label);
    assert.equal(itemIn(storage), null);
  });
}
for (const [label, tomb, check] of [
  ['VALID-HADMETA', B4R_TOMB(), item => JSON.stringify(item.origin) === JSON.stringify(meta(null)) && item.provenance === undefined],
  ['VALID-NOMETA', B4R_TOMB({ hadMeta: false, origin: null, extracted: null }), item => item.origin === undefined && item.option === 'SET'],
  ['VALID-CREATION-PATCH-EDITOR-ADD', B4R_TOMB({ creation: { requestId: 'r1-b4r-c', opType: 'patch', channel: 'editor-add', createdSeq: 0, metaSchema: 1 } }), item => item.provenance?.creation?.channel === 'editor-add'],
  ['VALID-CREATION-IMPORT-POPUP-IMPORT', B4R_TOMB({ creation: { requestId: 'r1-b4r-c', opType: 'import', channel: 'popup-import', createdSeq: 0, metaSchema: 1 } }), item => item.provenance?.creation?.channel === 'popup-import']
]) {
  test(`P2DE-B4R-N2-TOMBSTONE-VALID-CONTROL [${label}] 대조: 의미가 일관된 삭제 기록은 기존과 같이 복원(applied)`, async () => {
    const storage = b4rFixture({ a: [tomb] }, [b4rEntry('a', plain({ option: 'SET' }))]);
    const DS = await storeClient(storage);
    assert.equal((await resolve(DS, storage, 'CR', { a: 'incoming' })).status, 'applied', label);
    assert.ok(check(clone(itemIn(storage))), `${label}: 복원 결과 ${JSON.stringify(itemIn(storage))}`);
  });
}
test('P2DE-B4R-N2-MULTI-ONE-CORRUPT (B4-N2·R9-I14): 두 품목 중 한 품목의 삭제 기록만 의미 모순이어도 요청 전체 거부, 아무것도 복원하지 않음', async () => {
  const storage = b4rFixture({ a: [B4R_TOMB()], b: [B4R_TOMB({ hadMeta: false })] }, [b4rEntry('a', plain({ option: 'SET' })), b4rEntry('b', plain({ id: 'b', option: 'SET' }))]);
  const DS = await storeClient(storage);
  await b4rAssertRefused(storage, DS, 'CR', { a: 'incoming', b: 'incoming' }, 'restore-base-missing', '두 품목 중 하나 손상');
  assert.equal(itemIn(storage, 'a'), null, '유효한 품목만 부분 복원됨');
});
test('P2DE-B4R-ENSUREGEN-DISTINCT (§3.13): 현재 형식(gen 있음) 충돌 기록은 처리·거부 뒤 바이트 불변(이관 없음), gen 없는 기록은 이관 필드(v·gen·gen0·mig)만 추가되고 items 등 의미 정보·사용자 데이터 불변', async () => {
  const current = b4rFixture({ a: [B4R_TOMB({ hadMeta: false })] }, [b4rEntry('a', plain({ option: 'SET' }))]);
  const bytes = JSON.stringify(current.data['draftConflict:CR']);
  const DSc = await storeClient(current);
  await resolve(DSc, current, 'CR', { a: 'incoming' });
  assert.equal(JSON.stringify(current.data['draftConflict:CR']), bytes, '현재 형식 기록이 다시 저장됨');
  const legacy = b4rFixture({ a: [B4R_TOMB({ hadMeta: false })] }, [b4rEntry('a', plain({ option: 'SET' }))]);
  const record = clone(legacy.data['draftConflict:CR']);
  delete record.gen; delete record.gen0;
  await legacy.set({ 'draftConflict:CR': record });
  const itemsBefore = JSON.stringify(legacy.data.draft.items);
  const DSl = await storeClient(legacy);
  const result = await resolve(DSl, legacy, 'CR', { a: 'incoming' });
  const migrated = legacy.data['draftConflict:CR'];
  assert.equal(result.status, 'invalid');
  assert.deepEqual(clone(migrated.items), clone(record.items), '이관이 충돌 의미 정보를 바꿈');
  assert.deepEqual(Object.keys(migrated).filter(key => !(key in record)).sort(), ['gen', 'gen0', 'mig'], '허용되지 않은 이관 필드');
  assert.equal(JSON.stringify(legacy.data.draft.items), itemsBefore, '사용자 데이터가 바뀜');
});

// ======================= B④-R2: B4R-N3 생성 기록 세대 모순 (Codex B④-R 보고서 §3.2, 사용자 승인 2026-11-19) =======================
// 승인 규칙: creation.createdSeq 가 있으면 삭제 기록 itemBorn 과 정확히 일치해야 한다. 모순이면 유효한 생성 증거가 아니며 복원 요청 전체 거부, 자동 보정 없음.
// fixture: itemBorn 2·deletedSeq 4·충돌 항목 baseRev 2(세대 범위 일치), incoming 무메타(T.hadMeta true → T 메타로 복원하는 경로)
const B4R2_CREATION = (createdSeq, extra = {}) => ({ requestId: 'r1-b4r2-c', opType: 'patch', channel: 'editor-add', createdSeq, metaSchema: 1, ...extra });
const B4R2_TOMB = creation => B4R_TOMB({ itemBorn: 2, deletedSeq: 4, creation });
const b4r2Entry = (itemId, incoming) => ({ ...b4rEntry(itemId, incoming), baseRev: 2 });
for (const [label, createdSeq] of [
  ['NEGATIVE', -1],
  ['ZERO-MISMATCH', 0],
  ['BEFORE-BORN', 1],
  ['AFTER-BORN', 3],
  ['AT-DELETE', 4],
  ['AFTER-DELETE', 5],
  ['BEYOND-DRAFT-SEQ', 99]
]) {
  test(`P2DE-B4R2-N3-CREATION-GENERATION [${label}] (B4R-N3): 생성 기록 createdSeq(${createdSeq}) 가 삭제 기록 itemBorn(2) 과 다르면 생성 증거가 아니다 — 자동 보정 없이 복원 요청 전체 거부(restore-base-missing), 모두 불변`, async () => {
    const storage = b4rFixture({ a: [B4R2_TOMB(B4R2_CREATION(createdSeq))] }, [b4r2Entry('a', plain({ option: 'SET' }))]);
    const DS = await storeClient(storage);
    await b4rAssertRefused(storage, DS, 'CR', { a: 'incoming' }, 'restore-base-missing', label);
    assert.equal(itemIn(storage), null, `${label}: 품목이 복원됨`);
  });
}
for (const [label, creation] of [
  ['EXACT-PATCH-EDITOR-ADD', B4R2_CREATION(2)],
  ['EXACT-IMPORT-POPUP-IMPORT', B4R2_CREATION(2, { opType: 'import', channel: 'popup-import' })]
]) {
  test(`P2DE-B4R2-N3-CREATION-GENERATION-CONTROL [${label}] 대조: createdSeq 가 itemBorn 과 정확히 같으면 기존과 같이 복원(applied)하고 생성 기록을 원문 그대로 승계`, async () => {
    const storage = b4rFixture({ a: [B4R2_TOMB(creation)] }, [b4r2Entry('a', plain({ option: 'SET' }))]);
    const DS = await storeClient(storage);
    assert.equal((await resolve(DS, storage, 'CR', { a: 'incoming' })).status, 'applied', label);
    const item = clone(itemIn(storage));
    assert.deepEqual(item.provenance?.creation, creation, `${label}: 생성 기록 승계 ${JSON.stringify(item.provenance)}`);
    assert.equal(item.option, 'SET');
  });
}
test('P2DE-B4R2-N3-NO-CREATION-CONTROL 대조: 생성 기록이 없는 삭제 기록(creation null — 계약 허용)은 기존과 같이 복원(applied), 생성 기록을 만들지 않음', async () => {
  const storage = b4rFixture({ a: [B4R2_TOMB(null)] }, [b4r2Entry('a', plain({ option: 'SET' }))]);
  const DS = await storeClient(storage);
  assert.equal((await resolve(DS, storage, 'CR', { a: 'incoming' })).status, 'applied');
  const item = clone(itemIn(storage));
  assert.equal(item.provenance?.creation, undefined);
  assert.equal(JSON.stringify(item.origin), JSON.stringify(meta(null)));
});
test('P2DE-B4R2-N3-MULTI-ONE-CORRUPT (B4R-N3·R9-I14): 두 품목 중 한 품목의 생성 기록만 세대 모순이어도 요청 전체 거부, 유효한 품목도 복원하지 않음', async () => {
  const storage = b4rFixture({ a: [B4R2_TOMB(B4R2_CREATION(2))], b: [B4R2_TOMB(B4R2_CREATION(-1))] }, [b4r2Entry('a', plain({ option: 'SET' })), b4r2Entry('b', plain({ id: 'b', option: 'SET' }))]);
  const DS = await storeClient(storage);
  await b4rAssertRefused(storage, DS, 'CR', { a: 'incoming', b: 'incoming' }, 'restore-base-missing', '두 품목 중 하나 생성 기록 모순');
  assert.equal(itemIn(storage, 'a'), null, '유효한 품목만 부분 복원됨');
  assert.equal(itemIn(storage, 'b'), null);
});
test('P2DE-B4R2-N3-ENSUREGEN-DISTINCT (§3.13): gen 없는 충돌 기록에서 생성 기록 모순으로 거부되면 이관 필드(v·gen·gen0·mig)만 추가되고 items 등 의미 정보·사용자 데이터·삭제 기록·seq 불변', async () => {
  const storage = b4rFixture({ a: [B4R2_TOMB(B4R2_CREATION(3))] }, [b4r2Entry('a', plain({ option: 'SET' }))]);
  const record = clone(storage.data['draftConflict:CR']);
  delete record.gen; delete record.gen0;
  await storage.set({ 'draftConflict:CR': record });
  const before = b4Snapshot(storage);
  const DS = await storeClient(storage);
  const result = await resolve(DS, storage, 'CR', { a: 'incoming' });
  assert.equal(result.status, 'invalid', `거부되지 않음: ${result.status}`);
  assert.equal(result.code, 'restore-base-missing');
  const migrated = storage.data['draftConflict:CR'];
  assert.deepEqual(clone(migrated.items), clone(record.items), '이관이 충돌 의미 정보를 바꿈');
  assert.deepEqual(Object.keys(migrated).filter(key => !(key in record)).sort(), ['gen', 'gen0', 'mig'], '허용되지 않은 이관 필드');
  const after = b4Snapshot(storage);
  for (const field of ['items', 'revs', 'born', 'seq', 'metaTombstone', 'backups']) assert.deepEqual(after[field], before[field], `${field} 가 바뀜`);
  assert.equal(itemIn(storage), null);
});


// ---- B④-R2: 생성·복원 세대 분리(restoration 계보)·삭제 기록 형식 v2·허용 필드·손상 최신 기록 (§14-7-21 §12, 사용자 결정 Q1~Q7) ----
const B4R2_V2 = (extra = {}) => B4R_TOMB({ metaSchema: 2, restoration: null, ...extra });
const B4R2_RESTORATION = (restoredSeq, fromItemBorn, fromDeletedSeq, extra = {}) => ({ requestId: 'r1-b4r2-res', restoredSeq, fromItemBorn, fromDeletedSeq, metaSchema: 1, ...extra });
const B4R2_OBS = (extra = {}) => ({ requestId: 'r1-b4r2-obs', appliedSeq: 1, extractedAt: '2026-11-19T00:00:00.000Z', clock: 'trusted', receivedAt: '2026-11-19T00:00:01.000Z', oh: 'oh-x', ohv: 1, ...extra });
const b4r2EntryAt = (itemId, incoming, baseRev) => ({ ...b4rEntry(itemId, incoming), baseRev });
// 정상 계보(A): 최초 세대 P(1→2, creation createdSeq 1) → 복원 세대 T(3→4, restoration 3 ← 1/2)
const b4r2Lineage = ({ parent = {}, latest = {}, restoration = {} } = {}) => [
  B4R2_V2({ itemBorn: 1, deletedSeq: 2, creation: B4R2_CREATION(1), ...parent }),
  B4R2_V2({ itemBorn: 3, deletedSeq: 4, creation: B4R2_CREATION(1), restoration: B4R2_RESTORATION(3, 1, 2, restoration), ...latest })
];
const B4R2_RESTORATION_KEYS = ['fromDeletedSeq', 'fromItemBorn', 'metaSchema', 'requestId', 'restoredSeq'];
// 실제 경로: 삭제 → 낡은 창 저장(deleted-elsewhere) → incoming 복원
async function b4r2Cycle(storage, DS, id = 'm') {
  const rev = storage.data.draft.revs[id];
  await patch(DS, storage, { id, item: null, baseRev: rev });
  const conflict = await patch(DS, storage, { id, item: plain({ id, source: '직접 추가', option: `S${rev}` }), baseRev: rev });
  return resolve(DS, storage, conflict.requestId, { [id]: 'incoming' });
}
async function b4r2Added() {
  const storage = createStorage(seedDraft([]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'm', item: plain({ id: 'm', source: '직접 추가' }), baseRev: null });
  return { storage, DS, creation: clone(itemIn(storage, 'm').provenance.creation) };
}
async function b4r2Applied(tombs, entries, choices, label) {
  const storage = b4rFixture(tombs, entries);
  const DS = await storeClient(storage);
  const result = await resolve(DS, storage, 'CR', choices);
  assert.equal(result.status, 'applied', `${label}: ${result.status}/${result.code}`);
  return { storage, result };
}
async function b4r2Refused(tombs, entries, choices, label) {
  const storage = b4rFixture(tombs, entries);
  const DS = await storeClient(storage);
  await b4rAssertRefused(storage, DS, 'CR', choices, 'restore-base-missing', label);
  for (const id of Object.keys(choices)) assert.equal(itemIn(storage, id), null, `${label}: ${id} 가 복원됨`);
}

test('P2DE-B4R2-LINEAGE-FIRST (Q2·Q3 C): 최초 생성 품목의 삭제 기록은 v2(metaSchema 2)·restoration null·createdSeq = itemBorn', async () => {
  const { storage, DS, creation } = await b4r2Added();
  await patch(DS, storage, { id: 'm', item: null, baseRev: storage.data.draft.revs.m });
  const t = b4Last(storage, 'm');
  assert.equal(t.metaSchema, 2);
  assert.equal(t.restoration, null);
  assert.deepEqual(clone(t.creation), creation);
  assert.equal(t.creation.createdSeq, t.itemBorn);
});
test('P2DE-B4R2-LINEAGE-RESTORE (Q3 C): 삭제 후 복원 — 생성 기록 원문 승계 + 복원 증거(restoredSeq = 새 born, from = 근거 삭제 기록), 복원 증거에 개인정보·사용자 입력·추출 원문 없음', async () => {
  const { storage, DS, creation } = await b4r2Added();
  const result = await b4r2Cycle(storage, DS);
  assert.equal(result.status, 'applied');
  const [t1] = b4Tombs(storage, 'm');
  const item = clone(itemIn(storage, 'm'));
  assert.deepEqual(item.provenance.creation, creation, '생성 기록이 바뀜');
  assert.deepEqual(item.provenance.restoration, { requestId: result.requestId, restoredSeq: storage.data.draft.born.m, fromItemBorn: t1.itemBorn, fromDeletedSeq: t1.deletedSeq, metaSchema: 1 });
  assert.deepEqual(Object.keys(item.provenance.restoration).sort(), B4R2_RESTORATION_KEYS);
  assert.deepEqual(Object.keys(item.provenance).sort(), ['creation', 'restoration'], '복원 품목 provenance 에 허용 밖 필드');
  const text = JSON.stringify(item.provenance.restoration);
  assert.ok(!text.includes('직접 추가') && !text.includes('풀') && !text.includes('"option"') && !text.includes('url'), '복원 증거에 사용자 입력·출처·URL 이 들어감');
});
test('P2DE-B4R2-LINEAGE-REDELETE-RESTORE (B4R-N3 R2·Q3 A): 복원 → 재삭제 → 재복원이 실제 경로에서 applied, 재삭제 기록은 v2 restoration 으로 직전 세대를 가리킴', async () => {
  const { storage, DS, creation } = await b4r2Added();
  assert.equal((await b4r2Cycle(storage, DS)).status, 'applied');
  assert.equal((await b4r2Cycle(storage, DS)).status, 'applied', '재복원이 거부됨');
  const [t1, t2] = b4Tombs(storage, 'm');
  assert.ok(t2.creation.createdSeq !== t2.itemBorn, '전제: 복원 세대(createdSeq ≠ itemBorn)');
  assert.deepEqual({ restoredSeq: t2.restoration.restoredSeq, fromItemBorn: t2.restoration.fromItemBorn, fromDeletedSeq: t2.restoration.fromDeletedSeq }, { restoredSeq: t2.itemBorn, fromItemBorn: t1.itemBorn, fromDeletedSeq: t1.deletedSeq });
  assert.deepEqual(clone(itemIn(storage, 'm').provenance.creation), creation);
});
test('P2DE-B4R2-LINEAGE-REPEAT (Q1): 4회 반복 삭제·복원 — 매번 applied, 생성 기록 원문 불변, 각 삭제 기록이 직전 세대를 가리키는 계보', async () => {
  const { storage, DS, creation } = await b4r2Added();
  for (let round = 1; round <= 4; round++) assert.equal((await b4r2Cycle(storage, DS)).status, 'applied', `${round}회차 복원 거부`);
  const tombs = b4Tombs(storage, 'm');
  assert.equal(tombs.length, 4);
  assert.equal(tombs[0].restoration, null);
  for (let i = 1; i < tombs.length; i++) {
    assert.equal(tombs[i].metaSchema, 2);
    assert.deepEqual(clone(tombs[i].creation), creation, `${i}: 생성 기록이 바뀜`);
    assert.deepEqual([tombs[i].restoration.restoredSeq, tombs[i].restoration.fromItemBorn, tombs[i].restoration.fromDeletedSeq], [tombs[i].itemBorn, tombs[i - 1].itemBorn, tombs[i - 1].deletedSeq], `${i}: 계보 연결`);
  }
  assert.deepEqual(clone(itemIn(storage, 'm').provenance.creation), creation);
});
test('P2DE-B4R2-Q3-A-VALID (Q3 A): 생성 기록 + 복원 증거 + 최초 세대까지 이어지는 계보 → applied, 생성 기록 원문·새 복원 증거', async () => {
  const { storage, result } = await b4r2Applied({ a: b4r2Lineage() }, [b4r2EntryAt('a', plain({ option: 'SET' }), 3)], { a: 'incoming' }, 'A');
  const item = clone(itemIn(storage));
  assert.deepEqual(item.provenance.creation, B4R2_CREATION(1));
  assert.deepEqual(item.provenance.restoration, { requestId: result.requestId, restoredSeq: storage.data.draft.born.a, fromItemBorn: 3, fromDeletedSeq: 4, metaSchema: 1 });
});
test('P2DE-B4R2-Q3-B-VALID (Q3 B): v2 생성 기록·복원 증거 모두 없음 → 기존 계약대로 applied, creation·restoration 미작성', async () => {
  const { storage } = await b4r2Applied({ a: [B4R2_V2()] }, [b4rEntry('a', plain({ option: 'SET' }))], { a: 'incoming' }, 'B');
  const item = clone(itemIn(storage));
  assert.equal(item.provenance, undefined);
  assert.equal(JSON.stringify(item.origin), JSON.stringify(meta(null)));
});
test('P2DE-B4R2-Q3-C-VALID (Q3 C): v2 생성 기록만 있고 createdSeq = itemBorn → applied, 생성 기록 원문 + 새 복원 증거', async () => {
  const { storage, result } = await b4r2Applied({ a: [B4R2_V2({ itemBorn: 2, deletedSeq: 4, creation: B4R2_CREATION(2) })] }, [b4r2EntryAt('a', plain({ option: 'SET' }), 2)], { a: 'incoming' }, 'C');
  const item = clone(itemIn(storage));
  assert.deepEqual(item.provenance.creation, B4R2_CREATION(2));
  assert.deepEqual(item.provenance.restoration, { requestId: result.requestId, restoredSeq: storage.data.draft.born.a, fromItemBorn: 2, fromDeletedSeq: 4, metaSchema: 1 });
});
for (const [label, tombs, baseRev] of [
  ['C-MISMATCH', [B4R2_V2({ itemBorn: 3, deletedSeq: 4, creation: B4R2_CREATION(2) })], 3],
  ['D-RESTORATION-WITHOUT-CREATION', [B4R2_V2({ itemBorn: 3, deletedSeq: 4, restoration: B4R2_RESTORATION(3, 1, 2) })], 3],
  ['A-RESTORED-SEQ-NOT-BORN', b4r2Lineage({ restoration: { restoredSeq: 4 } }), 3],
  ['A-FROM-MISSING', b4r2Lineage({ restoration: { fromItemBorn: 0 } }), 3],
  ['A-SAME-GENERATION', b4r2Lineage({ parent: { deletedSeq: 3 }, restoration: { fromDeletedSeq: 3 } }), 3],
  ['A-FROM-RANGE-REVERSED', b4r2Lineage({ parent: { itemBorn: 2, creation: B4R2_CREATION(2) }, latest: { creation: B4R2_CREATION(2) }, restoration: { fromItemBorn: 2 } }), 3],
  ['A-CREATED-AFTER-FROM', b4r2Lineage({ latest: { creation: B4R2_CREATION(2) } }), 3],
  ['A-PARENT-CREATION-MISMATCH', b4r2Lineage({ parent: { creation: B4R2_CREATION(1, { requestId: 'r1-other' }) } }), 3],
  ['A-PARENT-DUPLICATE', [...b4r2Lineage().slice(0, 1), ...b4r2Lineage()], 3],
  ['A-PARENT-CORRUPT', b4r2Lineage({ parent: { hadMeta: false } }), 3],
  ['A-PARENT-NOT-ROOT', b4r2Lineage({ parent: { creation: B4R2_CREATION(0), restoration: B4R2_RESTORATION(1, 0, 1) }, latest: { creation: B4R2_CREATION(0) } }), 3],
  ['RESTORATION-IN-V1', b4r2Lineage({ latest: { metaSchema: 1 } }), 3],
  ['V2-WITHOUT-RESTORATION-KEY', [(() => { const t = B4R2_V2(); delete t.restoration; return t; })()], 0],
  ['RESTORATION-EXTRA-KEY', b4r2Lineage({ restoration: { name: '풀' } }), 3],
  ['RESTORATION-MISSING-KEY', b4r2Lineage({ restoration: { requestId: undefined } }).map(t => JSON.parse(JSON.stringify(t))), 3],
  ['METASCHEMA-3', [B4R2_V2({ metaSchema: 3 })], 0]
]) {
  test(`P2DE-B4R2-LINEAGE-CORRUPT [${label}] (Q1·Q2·Q3·Q5): 생성·복원 증거·계보·형식 버전이 모순이면 자동 보정·다른 기록 대체 없이 복원 요청 전체 거부(restore-base-missing), 모두 불변`, async () => {
    await b4r2Refused({ a: tombs }, [b4r2EntryAt('a', plain({ option: 'SET' }), baseRev)], { a: 'incoming' }, label);
  });
}
test('P2DE-B4R2-LINEAGE-MULTI-ONE-CORRUPT (Q1·R9-I14): 두 품목 중 한 품목의 계보만 끊겨도 요청 전체 거부, 정상 계보 품목도 복원하지 않음', async () => {
  await b4r2Refused({ a: b4r2Lineage(), b: b4r2Lineage({ parent: { creation: B4R2_CREATION(1, { requestId: 'r1-other' }) } }) }, [b4r2EntryAt('a', plain({ option: 'SET' }), 3), b4r2EntryAt('b', plain({ id: 'b', option: 'SET' }), 3)], { a: 'incoming', b: 'incoming' }, '두 품목 중 하나 계보 손상');
});
for (const [label, tomb] of [
  ['PROVENANCE-HIDDEN-CREATION', B4R2_V2({ provenance: B4R2_OBS({ creation: B4R2_CREATION(0) }) })],
  ['PROVENANCE-NAME-URL', B4R2_V2({ provenance: B4R2_OBS({ name: '비공개 품명', url: 'https://item.example/secret' }) })],
  ['CREATION-EXTRA-FIELD', B4R2_V2({ creation: B4R2_CREATION(0, { name: '비공개 품명' }) })],
  ['DELETEDBY-EXTRA-FIELD', B4R2_V2({ deletedBy: { requestId: 'r1-b4r-del', opType: 'patch', cause: 'editor-delete', name: '비공개 품명' } })],
  ['ENTRY-EXTRA-FIELD', B4R2_V2({ name: '비공개 품명' })]
]) {
  test(`P2DE-B4R2-Q4-BYPASS [${label}] (Q4·N3-b): 허용 필드 밖 값(숨긴 생성 기록·품명·URL)이 있는 삭제 기록은 증거가 아니다 — 다른 필드를 통한 우회 승계 없이 전체 거부`, async () => {
    await b4r2Refused({ a: [tomb] }, [b4rEntry('a', plain({ option: 'SET' }))], { a: 'incoming' }, label);
  });
}
test('P2DE-B4R2-Q4-WHITELIST-CONTROL 대조 (N3-b): 유효한 관측 provenance 는 관측 7필드만 승계(편집기 삭제 원인)', async () => {
  const { storage } = await b4r2Applied({ a: [B4R2_V2({ provenance: B4R2_OBS() })] }, [b4rEntry('a', plain({ option: 'SET' }))], { a: 'incoming' }, 'WHITELIST');
  assert.deepEqual(clone(itemIn(storage).provenance), B4R2_OBS());
});
test('P2DE-B4R2-Q4-CORRUPT-CREATION-PRESERVED (Q4): 손상된 생성 기록을 가진 품목을 삭제하면 원문 그대로 삭제 기록에 남고(빈 값 치환 없음) 그 기록으로는 복원 전체 거부', async () => {
  const corrupt = { requestId: 'r1-b4r2-c', opType: 'patch', channel: 'popup-import', createdSeq: 0, metaSchema: 1 };
  const storage = createStorage(seedDraft([plain({ id: 'a', source: '직접 추가', provenance: { creation: corrupt } })]));
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'a', item: null, baseRev: 0 });
  assert.deepEqual(clone(b4Last(storage, 'a').creation), corrupt, '손상 생성 기록이 수정·제거됨');
  const conflict = await patch(DS, storage, { id: 'a', item: plain({ id: 'a', source: '직접 추가', option: 'SET' }), baseRev: 0 });
  await b4rAssertRefused(storage, DS, conflict.requestId, { a: 'incoming' }, 'restore-base-missing', '손상 생성 기록');
  assert.equal(itemIn(storage, 'a'), null);
});
for (const [label, tomb] of [
  ['HADMETA-MISMATCH', B4R2_V2({ hadMeta: false })],
  ['CREATION-GENERATION', B4R2_V2({ creation: B4R2_CREATION(1) })],
  ['FORMAT-VERSION', B4R2_V2({ metaSchema: 1 })]
]) {
  test(`P2DE-B4R2-N3C-META-INCOMING [${label}] (N3-c): 최신 삭제 기록이 손상이면 incoming 에 식별 메타가 있어도 기록 없음(L2)으로 취급하지 않고 전체 거부`, async () => {
    await b4r2Refused({ a: [tomb] }, [b4rEntry('a', withM({ option: 'SET' }))], { a: 'incoming' }, label);
  });
}
test('P2DE-B4R2-N3C-EMPTY-LIST-CONTROL 대조 (N3-c): 삭제 기록 목록이 빈 배열이면 기존대로 incoming 식별 메타로 복원(L2, 승계 없음)', async () => {
  const { storage } = await b4r2Applied({ a: [] }, [b4rEntry('a', withM({ option: 'SET' }))], { a: 'incoming' }, 'EMPTY');
  assert.equal(itemIn(storage).provenance, undefined);
});
for (const [label, appliedSeq] of [['AT-DELETE', 4], ['ZERO', 0], ['NEGATIVE', -1], ['FUTURE', 9]]) {
  test(`P2DE-B4R2-L1-APPLIEDSEQ [${label}] (L1): 관측 provenance appliedSeq(${appliedSeq}) 가 1 이상·삭제 세대 미만이 아니면 증거가 아니다 — 승계 없이 전체 거부`, async () => {
    await b4r2Refused({ a: [B4R2_V2({ itemBorn: 2, deletedSeq: 4, provenance: B4R2_OBS({ appliedSeq }) })] }, [b4r2EntryAt('a', plain({ option: 'SET' }), 2)], { a: 'incoming' }, label);
  });
}
test('P2DE-B4R2-L1-BEFORE-BORN-CONTROL 대조 (L1): appliedSeq < itemBorn(복원 품목이 이전 세대 관측을 승계한 정상 경우)은 허용·원문 승계', async () => {
  const { storage } = await b4r2Applied({ a: [B4R2_V2({ itemBorn: 2, deletedSeq: 4, provenance: B4R2_OBS({ appliedSeq: 1 }) })] }, [b4r2EntryAt('a', plain({ option: 'SET' }), 2)], { a: 'incoming' }, 'BEFORE-BORN');
  assert.equal(itemIn(storage).provenance?.appliedSeq, 1);
});
test('P2DE-B4R2-L3-ORDER (L3): 삭제 기록 목록 순서가 뒤바뀌어(이전 기록의 삭제 세대 > 최신 기록의 생성 세대) 오래된 세대를 최신으로 오인할 수 있으면 전체 거부', async () => {
  await b4r2Refused({ a: [B4R2_V2({ itemBorn: 3, deletedSeq: 4 }), B4R2_V2({ itemBorn: 0, deletedSeq: 2 })] }, [b4rEntry('a', plain({ option: 'SET' }))], { a: 'incoming' }, 'ORDER');
});
test('P2DE-B4R2-L3-SAME-SEQ-CONTROL 대조 (L3): 이전 기록의 삭제 세대 = 최신 기록의 생성 세대(가져오기 교체의 같은 id 재사용)는 정상 — applied', async () => {
  await b4r2Applied({ a: [B4R2_V2({ itemBorn: 0, deletedSeq: 2 }), B4R2_V2({ itemBorn: 2, deletedSeq: 4 })] }, [b4r2EntryAt('a', plain({ option: 'SET' }), 2)], { a: 'incoming' }, 'SAME-SEQ');
});
test('P2DE-B4R2-L4-FUTURE-SEQ (L4): 삭제 세대가 현재 draft.seq 보다 미래인 삭제 기록은 증거가 아니다 — 전체 거부', async () => {
  await b4r2Refused({ a: [B4R2_V2({ itemBorn: 0, deletedSeq: 9 })] }, [b4rEntry('a', plain({ option: 'SET' }))], { a: 'incoming' }, 'FUTURE');
});
test('P2DE-B4R2-F1-COMPAT (Q2·Q6): v1 첫 세대 기록(createdSeq = itemBorn)은 그대로 복원(생성 기록 승계 + 새 복원 증거), v1 복원 연쇄 기록(createdSeq ≠ itemBorn)은 거부·불변', async () => {
  const { storage, result } = await b4r2Applied({ a: [B4R_TOMB({ creation: B4R2_CREATION(0) })] }, [b4rEntry('a', plain({ option: 'SET' }))], { a: 'incoming' }, 'V1-FIRST');
  assert.deepEqual(clone(itemIn(storage).provenance), { creation: B4R2_CREATION(0), restoration: { requestId: result.requestId, restoredSeq: storage.data.draft.born.a, fromItemBorn: 0, fromDeletedSeq: 2, metaSchema: 1 } });
  await b4r2Refused({ a: [B4R_TOMB({ itemBorn: 3, deletedSeq: 4, creation: B4R2_CREATION(1) })] }, [b4r2EntryAt('a', plain({ option: 'SET' }), 3)], { a: 'incoming' }, 'V1-CHAIN');
});
test('P2DE-B4R2-Q6-LEGACY-CHAIN-ITEM (Q6): 지난 개발 코드가 복원한 품목(restoration 없이 born ≠ createdSeq)을 삭제하면 그 기록으로는 복원 거부 — 추정 이관·자동 보정 없음, 데이터 불변', async () => {
  const item = plain({ id: 'm', source: '직접 추가', provenance: { creation: B4R2_CREATION(1) } });
  const storage = createStorage({ draft: { items: [item], updatedAt: 't', seq: 4, revs: { m: 4 }, born: { m: 4 } } });
  const DS = await storeClient(storage);
  await patch(DS, storage, { id: 'm', item: null, baseRev: 4 });
  const t = b4Last(storage, 'm');
  assert.deepEqual([t.metaSchema, t.restoration, t.creation?.createdSeq, t.itemBorn], [2, null, 1, 4], '전제: v2·복원 증거 없음·세대 불일치');
  const conflict = await patch(DS, storage, { id: 'm', item: plain({ id: 'm', source: '직접 추가', option: 'SET' }), baseRev: 4 });
  await b4rAssertRefused(storage, DS, conflict.requestId, { m: 'incoming' }, 'restore-base-missing', '이전 개발 코드 복원 품목');
  assert.equal(itemIn(storage, 'm'), null);
});
test('P2DE-B4R2-UNCHANGED-PRESERVES-RESTORATION (§12 unchanged): B③ unchanged 로 관측 provenance 가 전진해도 creation·restoration 모두 그대로', async () => {
  const { storage, DS, t } = await b4Imported();
  const id = '[테스트] 상품701';
  const draft = clone(storage.data.draft);
  const target = draft.items.find(entry => entry.id === id);
  const restoration = { requestId: 'r1-b4r2-res', restoredSeq: draft.born[id], fromItemBorn: 0, fromDeletedSeq: 1, metaSchema: 1 };
  target.provenance.restoration = restoration;
  await storage.set({ draft });
  const creation = clone(target.provenance.creation);
  const same = await b3Op(extract(twoProducts([701])), { requestMs: t + 9000, extractedMs: t + 8500, tag: 'b4r2same', baseSeq: storage.data.draft.seq });
  same.items.forEach(item => { item.id = item.name; });
  await DS.submit(same);
  await settle(storage);
  assert.equal(storage.data.draft.opResults[same.requestId]?.unchanged, true, '전제: unchanged');
  assert.equal(itemIn(storage, id).provenance.requestId, same.requestId, '전제: 관측 전진');
  assert.deepEqual(clone(itemIn(storage, id).provenance.creation), creation, 'unchanged 전진이 생성 기록을 지움');
  assert.deepEqual(clone(itemIn(storage, id).provenance.restoration), restoration, 'unchanged 전진이 복원 증거를 지움');
});


// ---- B④-R3: B4R2-N1 복원 증거가 직전 삭제 기록을 건너뛰는 계보 (Codex B④-R2 보고서 §3.4·§4, 사용자 승인 2026-11-19) ----
// 규칙: 복원 증거가 가리키는 삭제 기록은 그 품목의 직전 삭제 기록이어야 한다. 근거 기록과 현재 기록 사이에 같은 itemId 의 다른 삭제 기록이 있으면
//  (중간 기록의 생성 기록이 같든 다르든) 손상 계보 → 복원 요청 전체 거부. 복원 증거 없는 같은 세대 가져오기 교체는 정상.
const B4R3_C1 = B4R2_CREATION(0);
const B4R3_C2 = B4R2_CREATION(2, { requestId: 'r1-b4r3-c2' });
const B4R3_REST = (restoredSeq, fromItemBorn, fromDeletedSeq) => B4R2_RESTORATION(restoredSeq, fromItemBorn, fromDeletedSeq);
for (const [label, tombs, baseRev] of [
  // Codex 반례: P(0→2, c1) 뒤 Q(2→3, c2) 가 있는데 R(3→4) 이 P 를 부모로 주장 — 중간 삭제 세대(3) = 현재 세대(3)
  ['DIFF-CREATION-EQUAL-SEQ', [B4R2_V2({ itemBorn: 0, deletedSeq: 2, creation: B4R3_C1 }), B4R2_V2({ itemBorn: 2, deletedSeq: 3, creation: B4R3_C2 }), B4R2_V2({ itemBorn: 3, deletedSeq: 4, creation: B4R3_C1, restoration: B4R3_REST(3, 0, 2) })], 3],
  // 중간 삭제 세대(3) < 현재 세대(4), 중간 기록 생성 기록 다름
  ['DIFF-CREATION-LOWER-SEQ', [B4R2_V2({ itemBorn: 0, deletedSeq: 1, creation: B4R3_C1 }), B4R2_V2({ itemBorn: 2, deletedSeq: 3, creation: B4R3_C2 }), B4R2_V2({ itemBorn: 4, deletedSeq: 5, creation: B4R3_C1, restoration: B4R3_REST(4, 0, 1) })], 4],
  // 중간 기록이 같은 생성 기록의 정상 복원 세대(Q → P)인데 R 이 Q 를 건너뛰고 P 를 가리킴 — 중간 삭제 세대(3) < 현재 세대(4)
  ['SAME-CREATION-LOWER-SEQ', [B4R2_V2({ itemBorn: 0, deletedSeq: 1, creation: B4R3_C1 }), B4R2_V2({ itemBorn: 2, deletedSeq: 3, creation: B4R3_C1, restoration: B4R3_REST(2, 0, 1) }), B4R2_V2({ itemBorn: 4, deletedSeq: 5, creation: B4R3_C1, restoration: B4R3_REST(4, 0, 1) })], 4],
  // 같은 생성 기록, 중간 삭제 세대(4) = 현재 세대(4)
  ['SAME-CREATION-EQUAL-SEQ', [B4R2_V2({ itemBorn: 0, deletedSeq: 1, creation: B4R3_C1 }), B4R2_V2({ itemBorn: 2, deletedSeq: 4, creation: B4R3_C1, restoration: B4R3_REST(2, 0, 1) }), B4R2_V2({ itemBorn: 4, deletedSeq: 5, creation: B4R3_C1, restoration: B4R3_REST(4, 0, 1) })], 4]
]) {
  test(`P2DE-B4R3-N1-SKIPS-INTERVENING [${label}] (B4R2-N1): 복원 증거가 직전 삭제 기록을 건너뛰고 더 이전 세대를 가리키면 손상 계보 — 자동 보정·다른 기록 대체 없이 복원 요청 전체 거부(restore-base-missing), 모두 불변`, async () => {
    await b4r2Refused({ a: tombs }, [b4r2EntryAt('a', plain({ option: 'SET' }), baseRev)], { a: 'incoming' }, label);
  });
}
test('P2DE-B4R3-N1-MULTI-ONE-SKIPS (B4R2-N1·R9-I14): 두 품목 중 한 품목의 계보만 직전 기록을 건너뛰어도 요청 전체 거부, 정상 계보 품목도 복원하지 않음', async () => {
  const skipping = [B4R2_V2({ itemBorn: 0, deletedSeq: 2, creation: B4R3_C1 }), B4R2_V2({ itemBorn: 2, deletedSeq: 3, creation: B4R3_C2 }), B4R2_V2({ itemBorn: 3, deletedSeq: 4, creation: B4R3_C1, restoration: B4R3_REST(3, 0, 2) })];
  await b4r2Refused({ a: b4r2Lineage(), b: skipping }, [b4r2EntryAt('a', plain({ option: 'SET' }), 3), b4r2EntryAt('b', plain({ id: 'b', option: 'SET' }), 3)], { a: 'incoming', b: 'incoming' }, '두 품목 중 하나 계보 건너뜀');
});
test('P2DE-B4R3-N1-DIRECT-PARENT-CONTROL 대조 (B4R2-N1): 세 세대 계보가 매번 직전 삭제 기록을 가리키면 applied, 생성 기록 원문·새 복원 증거', async () => {
  const tombs = [B4R2_V2({ itemBorn: 0, deletedSeq: 1, creation: B4R3_C1 }), B4R2_V2({ itemBorn: 2, deletedSeq: 3, creation: B4R3_C1, restoration: B4R3_REST(2, 0, 1) }), B4R2_V2({ itemBorn: 4, deletedSeq: 5, creation: B4R3_C1, restoration: B4R3_REST(4, 2, 3) })];
  const { storage, result } = await b4r2Applied({ a: tombs }, [b4r2EntryAt('a', plain({ option: 'SET' }), 4)], { a: 'incoming' }, 'DIRECT-PARENT');
  const item = clone(itemIn(storage));
  assert.deepEqual(item.provenance.creation, B4R3_C1);
  assert.deepEqual(item.provenance.restoration, { requestId: result.requestId, restoredSeq: storage.data.draft.born.a, fromItemBorn: 4, fromDeletedSeq: 5, metaSchema: 1 });
});
test('P2DE-B4R3-N1-SAME-SEQ-IMPORT-REPLACE-CONTROL 대조 (L3·B4R2-N1): 복원 세대가 가져오기 교체로 지워지고 같은 처리에서 같은 id 의 새 품목이 생긴 경우(직전 삭제 세대 = 새 생성 세대, 복원 증거 없음)는 정상 — applied', async () => {
  const replaced = B4R2_V2({ itemBorn: 3, deletedSeq: 5, deletedBy: { requestId: 'r1-b4r3-imp', opType: 'import', cause: 'import-replace' }, creation: B4R2_CREATION(1, { opType: 'import', channel: 'popup-import' }), restoration: B4R3_REST(3, 1, 2) });
  const fresh = B4R2_CREATION(5, { requestId: 'r1-b4r3-new', opType: 'import', channel: 'popup-import' });
  const tombs = [B4R2_V2({ itemBorn: 1, deletedSeq: 2, creation: B4R2_CREATION(1, { opType: 'import', channel: 'popup-import' }) }), replaced, B4R2_V2({ itemBorn: 5, deletedSeq: 6, creation: fresh })];
  const storage = b4rFixture({ a: tombs }, [b4r2EntryAt('a', plain({ option: 'SET' }), 5)]);
  storage.data.draft.seq = 7;
  const DS = await storeClient(storage);
  const result = await resolve(DS, storage, 'CR', { a: 'incoming' });
  assert.equal(result.status, 'applied', `${result.status}/${result.code}`);
  assert.deepEqual(clone(itemIn(storage).provenance.creation), fresh);
  assert.deepEqual(clone(itemIn(storage).provenance.restoration), { requestId: result.requestId, restoredSeq: storage.data.draft.born.a, fromItemBorn: 5, fromDeletedSeq: 6, metaSchema: 1 });
});
test('P2DE-B4R3-N1-ENSUREGEN-DISTINCT (§3.13): gen 없는 충돌 기록에서 계보 건너뛰기로 거부되면 이관 필드(v·gen·gen0·mig)만 추가되고 items 등 의미 정보·사용자 데이터·삭제 기록·seq 불변(현재 형식 기록 바이트 불변은 위 거부 테스트가 단언)', async () => {
  const tombs = [B4R2_V2({ itemBorn: 0, deletedSeq: 2, creation: B4R3_C1 }), B4R2_V2({ itemBorn: 2, deletedSeq: 3, creation: B4R3_C2 }), B4R2_V2({ itemBorn: 3, deletedSeq: 4, creation: B4R3_C1, restoration: B4R3_REST(3, 0, 2) })];
  const storage = b4rFixture({ a: tombs }, [b4r2EntryAt('a', plain({ option: 'SET' }), 3)]);
  const record = clone(storage.data['draftConflict:CR']);
  delete record.gen; delete record.gen0;
  await storage.set({ 'draftConflict:CR': record });
  const before = b4Snapshot(storage);
  const DS = await storeClient(storage);
  const result = await resolve(DS, storage, 'CR', { a: 'incoming' });
  assert.equal(result.status, 'invalid', `거부되지 않음: ${result.status}`);
  assert.equal(result.code, 'restore-base-missing');
  const migrated = storage.data['draftConflict:CR'];
  assert.deepEqual(clone(migrated.items), clone(record.items), '이관이 충돌 의미 정보를 바꿈');
  assert.deepEqual(Object.keys(migrated).filter(key => !(key in record)).sort(), ['gen', 'gen0', 'mig'], '허용되지 않은 이관 필드');
  const after = b4Snapshot(storage);
  for (const field of ['items', 'revs', 'born', 'seq', 'metaTombstone', 'backups']) assert.deepEqual(after[field], before[field], `${field} 가 바뀜`);
  assert.equal(itemIn(storage), null);
});
