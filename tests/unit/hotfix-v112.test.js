// v1.1.2 최소 핫픽스 (실제 배포본 d0c2af3 기준) — 개발 전용 테스트, 배포 ZIP 에 포함하지 않음.
// 실행: NODE_PATH=<jsdom 이 있는 node_modules> node --test tests/unit
//  A. 핫픽스 안전 단언: G마켓 가져오기 차단, 초기화 전·실패 경계, 기존 G마켓 행 경고(표시만)
//  B. 차등 단언: 같은 합성 입력을 배포본(base)과 핫픽스(work)에 넣어 11번가 가져오기·편집·Excel·저장 결과가 같은지
// ---- v1.2.0 통합(2026-12-05) 조정 -----------------------------------------------------------------------------
//  이 파일은 배포 v1.1.2(b51263b)를 후보(5d9b2df)에 병합하며 함께 들어왔다. 차등 단언(B)은 "핫픽스(work) = 배포본 d0c2af3" 를
//  저장 바이트까지 요구하는데, 후보는 승인된 P1/P2 작업으로 저장 경로(background 조정자 DraftStore.submit)·저장 형식(revs·origin 등)과
//  편집기(규격 편집)를 바꿨다. 이 하네스는 background 를 구동하지 않으므로 후보에서 저장이 일어나는 차등 시험은 원리상 같을 수 없다.
//  - 그대로 둔 시험: A(차단·초기화 경계·경고) 전부와 저장이 없는 차등 시험(선택 없음·상품 없음·추출 실패·주입 경로·편집기 열기만·
//    Excel 내보내기·0원 검증·팝업 초기 표시) — 후보에서도 배포본과 같음을 계속 확인한다.
//  - 문구 조정 1건: 경고 안내의 "복원하거나 수정할 수 없습니다" → "복원할 수 없습니다"(후보 P2-1 54289fa 에서 규격 칸 편집 가능).
//  - 이 파일에서 뺀 시험 9건(원문: git show v1.1.2:tests/unit/hotfix-v112.test.js)과 같은 안전 성질을 후보 경로(background 포함)로
//    확인하는 시험은 각 자리의 주석에 적었다. 사용자 결정에 따라 되돌릴 수 있다(docs/release-gate/2026-12-05-v112-integration-map.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const { tree, createStorage, deferred, openPopup, openEditor, SEED, extraction, item, TABS, sleep } = require('./harness');

const base = tree('base');
const work = tree('work');
const SUCCESS = /저장했습니다|가져온 품목|0개 품목/;
const noImport = calls => calls.tabsSendMessage + calls.executeScript + calls.runtimeSendMessage;

// ===== A. G마켓 가져오기 차단 =========================================================
for (const [label, tab] of [['cart.gmarket.co.kr', TABS.gmarket], ['cart.gmarket.com', TABS.gmarketCom], ['gmarket.co.kr 루트', TABS.gmarketRoot]]) {
  test(`차단: G마켓 탭(${label})에서 가져오기 → 장바구니 읽기·주입·저장소 접근 없이 안내만, 저장 바이트 동일`, async () => {
    const storage = createStorage(SEED());
    const before = storage.bytes();
    const popup = await openPopup(work, storage, { tab, extraction: extraction('G마켓', [item('n1', '새 G마켓 상품', 'G마켓')]) });
    assert.match(popup.$('siteStatus').textContent, /G마켓 장바구니 가져오기는 일시 중단되었습니다/);
    assert.match(popup.$('extractBtn').textContent, /일시 중단/);
    storage.resetCalls();
    const text = await popup.click();
    assert.equal(popup.calls.tabsSendMessage, 0, 'requestCart(tabs.sendMessage) 호출');
    assert.equal(popup.calls.executeScript, 0, '추출기 주입 호출');
    assert.equal(popup.calls.runtimeSendMessage, 0);
    assert.deepEqual(storage.calls, { get: 0, set: 0, remove: 0 }, '차단 경로에서 저장소 접근');
    assert.match(text, /G마켓 장바구니 가져오기는 오류 점검을 위해 일시 중단되었습니다/);
    assert.match(text, /기존에 저장된 품목은 그대로/);
    assert.match(text, /11번가/);
    assert.doesNotMatch(text, SUCCESS);
    assert.equal(popup.messageClass(), 'error');
    assert.equal(storage.bytes(), before);
  });
}

test('차단: G마켓 추출 결과가 빈 목록이어도 빈 성공이 없고 기존 G마켓 행이 그대로다', async () => {
  const storage = createStorage(SEED());
  const before = storage.bytes();
  const popup = await openPopup(work, storage, { tab: TABS.gmarket, extraction: extraction('G마켓', []) });
  storage.resetCalls();
  const text = await popup.click();
  assert.equal(noImport(popup.calls), 0);
  assert.deepEqual(storage.calls, { get: 0, set: 0, remove: 0 });
  assert.doesNotMatch(text, SUCCESS);
  assert.doesNotMatch(text, /상품을 찾지 못했습니다/);
  assert.equal(storage.bytes(), before);
  assert.deepEqual(storage.data.draft.items.filter(i => i.source === 'G마켓').map(i => i.id), ['g1', 'gs']);
});

test('차단: 같은 팝업에서 여러 번 눌러도 매번 차단되고 저장소 접근이 없다', async () => {
  const storage = createStorage(SEED());
  const before = storage.bytes();
  const popup = await openPopup(work, storage, { tab: TABS.gmarket, extraction: extraction('G마켓', [item('n1', '새 상품', 'G마켓')]) });
  storage.resetCalls();
  for (let i = 0; i < 3; i++) assert.match(await popup.click(), /일시 중단/);
  assert.equal(noImport(popup.calls), 0);
  assert.deepEqual(storage.calls, { get: 0, set: 0, remove: 0 });
  assert.equal(storage.bytes(), before);
});

// ===== A. 초기화 경계 ==================================================================
test('초기화: 팝업을 열면 가져오기 버튼은 비활성으로 시작하고 탭·요약 확인 후 11번가에서 활성화된다', async () => {
  const storage = createStorage(SEED());
  const popup = await openPopup(work, storage, { extraction: extraction('11번가', []) }); // 탭 조회 대기
  assert.equal(popup.disabledAtLoad, true, 'HTML 초기 상태 활성');
  assert.equal(popup.$('extractBtn').disabled, true, '탭 확인 전 활성');
  popup.query.resolve([TABS.elevenst]);
  await sleep(40);
  assert.equal(popup.$('extractBtn').disabled, false);
});

for (const [label, tab] of [['G마켓', TABS.gmarket], ['11번가', TABS.elevenst]]) {
  test(`초기화: 탭 확인 전(${label}) 직접 호출은 장바구니·저장소 접근 없이 거부되고, 확인 뒤에도 늦게 실행되지 않는다`, async () => {
    const storage = createStorage(SEED());
    const before = storage.bytes();
    const popup = await openPopup(work, storage, { extraction: extraction(label, [item('n1', `${label} 새 상품`, label)]) });
    const text = await popup.forceClick();
    assert.equal(noImport(popup.calls), 0, JSON.stringify(popup.calls));
    assert.deepEqual(storage.calls, { get: 0, set: 0, remove: 0 }, '초기화 전 저장소 접근');
    assert.doesNotMatch(text, SUCCESS);
    assert.doesNotMatch(text, /읽는 중/);
    assert.equal(popup.messageClass(), 'error');
    popup.query.resolve([tab]);
    await sleep(60);
    assert.equal(noImport(popup.calls), 0);
    assert.equal(storage.calls.set, 0);
    assert.equal(storage.bytes(), before);
  });
}

for (const [label, tab] of [
  ['탭 조회 실패', () => Promise.reject(new Error('No tab'))],
  ['탭 없음', () => Promise.resolve([])],
  ['탭 id 없음', () => Promise.resolve([{ url: TABS.elevenst.url }])],
  ['지원하지 않는 페이지', () => Promise.resolve([TABS.other])]
]) {
  test(`초기화: ${label}이면 버튼 비활성·안내, 직접 호출도 장바구니·저장 접근 없이 거부`, async () => {
    const storage = createStorage(SEED());
    const before = storage.bytes();
    const popup = await openPopup(work, storage, { tab, extraction: extraction('11번가', [item('n1', '새 상품', '11번가')]) });
    assert.equal(popup.$('extractBtn').disabled, true);
    assert.ok(popup.$('siteStatus').textContent.trim());
    storage.resetCalls();
    const text = await popup.forceClick();
    assert.equal(noImport(popup.calls), 0, JSON.stringify(popup.calls));
    assert.deepEqual(storage.calls, { get: 0, set: 0, remove: 0 });
    assert.doesNotMatch(text, SUCCESS);
    assert.equal(storage.bytes(), before);
  });
}

for (const [label, tab] of [['11번가', TABS.elevenst], ['G마켓', TABS.gmarket]]) {
  test(`초기화: 저장 목록 요약을 불러오는 동안(${label})은 비활성이고 직접 호출을 거부하며, 끝난 뒤에만 활성화된다`, async () => {
    const storage = createStorage(SEED());
    const before = storage.bytes();
    storage.getGate = deferred();
    const popup = await openPopup(work, storage, { tab, extraction: extraction(label, [item('n1', '새 상품', label)]) });
    assert.equal(popup.$('extractBtn').disabled, true, '요약 초기화 전 활성');
    const getsBefore = storage.calls.get;
    const text = await popup.forceClick();
    assert.equal(noImport(popup.calls), 0);
    assert.equal(storage.calls.get, getsBefore, '거부 경로에서 저장소 읽기');
    assert.doesNotMatch(text, SUCCESS);
    storage.getGate.resolve(); storage.getGate = null;
    await sleep(60);
    assert.equal(popup.$('extractBtn').disabled, false);
    assert.equal(noImport(popup.calls), 0, '앞선 클릭이 늦게 실행됨');
    assert.equal(storage.bytes(), before);
  });
}

for (const [label, tab] of [['11번가', TABS.elevenst], ['G마켓', TABS.gmarket]]) {
  test(`초기화: 저장 목록 요약 불러오기가 실패하면(${label}) 비활성 유지·안내, 직접 호출도 거부`, async () => {
    const storage = createStorage(SEED());
    const before = storage.bytes();
    storage.getGate = deferred();
    storage.getGate.reject(new Error('injected storage failure'));
    const popup = await openPopup(work, storage, { tab, extraction: extraction(label, [item('n1', '새 상품', label)]) });
    assert.equal(popup.$('extractBtn').disabled, true);
    assert.match(popup.$('siteStatus').textContent, /저장된 목록을 불러오지 못했습니다/);
    storage.getGate = null;
    storage.resetCalls();
    const text = await popup.forceClick();
    assert.equal(noImport(popup.calls), 0);
    assert.deepEqual(storage.calls, { get: 0, set: 0, remove: 0 });
    assert.doesNotMatch(text, SUCCESS);
    assert.equal(storage.bytes(), before);
  });
}

// ===== A. 기존 G마켓 행 경고 (표시만) =====================================================
const GM_MARK = /값 재확인/;
test('경고: source 가 정확히 G마켓인 행(상품·배송비)에만 표시, 공백·영문·출처 없음·11번가·직접 추가는 제외, 안내 문구 요소', async () => {
  const storage = createStorage(SEED());
  const page = await openEditor(work, storage);
  for (const name of ['합성 G마켓 상품', '배송비']) assert.match(page.rowByName(name).textContent, GM_MARK, `${name} 표시 누락`);
  for (const name of ['합성 11번가 상품', '합성 직접 추가', '합성 공백 출처', '합성 영문 출처', '합성 출처 없음']) assert.doesNotMatch(page.rowByName(name).textContent, GM_MARK, `${name} 에 표시`);
  assert.equal(page.noticeHidden(), false);
  const text = page.noticeText();
  assert.match(text, /G마켓에서 가져온 행 2개/);
  for (const word of [/할인/, /금액/, /옵션/, /품목 수/, /장바구니/, /주문 내역/, /'EA'/, /복원할 수 없습니다/, /이미 만든 Excel 파일/, /출처 정보가 없/]) assert.match(text, word);
  assert.doesNotMatch(text, /옵션을 (고쳐|수정해) 주세요/);
});

test('경고: G마켓 행이 없으면 안내·표시가 없다', async () => {
  const seed = SEED(); seed.draft.items = seed.draft.items.filter(i => i.source !== 'G마켓');
  const page = await openEditor(work, createStorage(seed));
  assert.equal(page.noticeHidden(), true);
  assert.doesNotMatch(page.$('rows').textContent, GM_MARK);
});

test('경고: 편집기를 열고 경고를 보여 줘도 저장소에 쓰지 않는다(바이트 동일)', async () => {
  const storage = createStorage(SEED());
  const before = storage.bytes();
  const page = await openEditor(work, storage);
  await page.flush();
  assert.match(page.noticeText(), /G마켓/);
  assert.equal(storage.calls.set, 0);
  assert.equal(storage.calls.remove, 0);
  assert.equal(storage.bytes(), before);
});

//  감사(2026-12-05): 뺀 이유 — 이 하네스(harness.js:100 runtime.sendMessage 가 {ok:true} 만 돌려주고 background 조정자를 구동하지 않음, harness.js:138 편집기는 runtime 자체가 없음)에서는 후보의 저장(shared/store.js:198 DRAFT_APPLY → background)이 끝나지 않는다.
//  대체(동등): gmarket-block.test.js:189, p2-safety-gmarket-block.test.js:401. 감사표: integration-map 9절 T1.
// v1.2.0 통합: '경고: G마켓 행을 편집해도 표시가 유지되고 출처는 바뀌지 않으며, G마켓 행을 모두 지우면 안내가 사라진다' 를 뺐다.
//  후보 편집기 저장은 background 조정자를 거치는데 이 하네스는 background 를 구동하지 않아 저장(16000) 단언이 성립할 수 없다.
//  같은 성질(후보 경로): gmarket-block.test.js 'C안 경고: G마켓 행 편집은 기존과 같이 저장되고 경고는 유지되며, G마켓 행을 모두 지우면 안내가 사라진다',
//  p2-safety-gmarket-block.test.js 'P2 안전 정책 경고: G마켓 행 편집은 기존과 같이 저장되고 표시는 유지되며, G마켓 행을 모두 지우면 안내가 사라진다'.

// ===== B. 차등 검증: 배포본(base) = 핫픽스(work) =========================================
async function popupImportRun(read, { seed, tab, ext, sendMessageError, sendMessageFailOnce }) {
  const storage = createStorage(seed);
  const popup = await openPopup(read, storage, { tab, extraction: ext, sendMessageError, sendMessageFailOnce });
  const view = popup.view();
  const message = await popup.click();
  return { view: { itemCount: view.itemCount, total: view.total, btnText: view.btnText, siteStatus: view.siteStatus, disabled: view.disabled }, message, messageClass: popup.messageClass(), bytes: storage.bytes(), writes: storage.writes.length, calls: popup.calls };
}
const ELEVENST_CASES = {
  '새 품목·중복 제외·기존 11번가 교체': () => extraction('11번가', [
    item('e-n1', '새 11번가 상품', '11번가', { quantity: 3, totalPrice: 9000 }),
    item('e-n2', '합성 직접 추가', '11번가', { totalPrice: 5000 }), // 직접 추가와 같은 키 → 중복 제외
    item('e-n3', '선택 안 한 상품', '11번가', { selected: false }),
    { id: 'e-ship', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 2500, source: '11번가', url: '' }
  ]),
  '선택된 상품 없음': () => extraction('11번가', [item('e-n1', '선택 안 함', '11번가', { selected: false })]),
  '상품을 찾지 못함': () => extraction('11번가', [], { detectedLinks: 3 }),
  '추출 실패 응답': () => ({ ok: false, error: '장바구니 분석 중 오류: 합성 오류' })
};
//  감사(2026-12-05): 뺀 이유 — 이 하네스(harness.js:100 runtime.sendMessage 가 {ok:true} 만 돌려주고 background 조정자를 구동하지 않음, harness.js:138 편집기는 runtime 자체가 없음)에서는 후보의 저장(shared/store.js:198 DRAFT_APPLY → background)이 끝나지 않는다.
//  대체: v120-diff-replacements.test.js:40 감사 D2(+ p2-safety-gmarket-block.test.js:137, gmarket-block.test.js:112). 감사표 T2.
// v1.2.0 통합: '차등: 11번가 가져오기 — 새 품목·중복 제외·기존 11번가 교체' 는 반복에서 뺐다(사례 정의는 주입 경로 시험이 그대로 씀).
//  배포본은 기존 11번가 품목을 교체하고 draft 만 직접 쓰지만, 후보는 승인된 d3 규칙(§14-7-26: 기존 품목을 조용히 교체·삭제하지 않음,
//  결정 ① B)과 background 조정자 저장을 쓴다. 같은 성질(후보 경로): gmarket-block.test.js 'C안 대조: 11번가 탭 가져오기는 …'(통합 C 조정),
//  p2-safety-gmarket-block.test.js 'P2 안전 정책 대조: 11번가 탭 가져오기는 실제 추출기 결과를 …', v120-integration.test.js 빈 저장소 가져오기.
const V120_STORING_CASES = new Set(['새 품목·중복 제외·기존 11번가 교체']);
for (const [label, ext] of Object.entries(ELEVENST_CASES).filter(([label]) => !V120_STORING_CASES.has(label))) {
  test(`차등: 11번가 가져오기 — ${label} (배포본과 저장 바이트·메시지 동일)`, async () => {
    const a = await popupImportRun(base, { seed: SEED(), tab: TABS.elevenst, ext: ext() });
    const b = await popupImportRun(work, { seed: SEED(), tab: TABS.elevenst, ext: ext() });
    assert.deepEqual(b, a);
  });
}
test('차등: 11번가 content script 미연결 시 추출기 주입 경로 (배포본과 동일)', async () => {
  const a = await popupImportRun(base, { seed: SEED(), tab: TABS.elevenst, ext: ELEVENST_CASES['새 품목·중복 제외·기존 11번가 교체'](), sendMessageError: 'Could not establish connection. Receiving end does not exist.' });
  const b = await popupImportRun(work, { seed: SEED(), tab: TABS.elevenst, ext: ELEVENST_CASES['새 품목·중복 제외·기존 11번가 교체'](), sendMessageError: 'Could not establish connection. Receiving end does not exist.' });
  assert.deepEqual(b, a);
  assert.equal(a.calls.executeScript, 1);
});
//  감사(2026-12-05): 뺀 이유 — 이 하네스(harness.js:100 runtime.sendMessage 가 {ok:true} 만 돌려주고 background 조정자를 구동하지 않음, harness.js:138 편집기는 runtime 자체가 없음)에서는 후보의 저장(shared/store.js:198 DRAFT_APPLY → background)이 끝나지 않는다.
//  대체: v120-integration.test.js:93(재시도·저장), v120-diff-replacements.test.js:55 감사 D4(빈 저장소). 감사표 T3·T4.
// v1.2.0 통합: '차등: 11번가 content script 미연결 → 추출기 주입 → 재시도 성공·저장 (배포본과 동일)'(v1.1.2 f8272db)과
//  '차등: 빈 저장소에서 11번가 가져오기 (배포본과 동일)' 를 뺐다 — 저장이 background 조정자를 거쳐 이 하네스에서는 저장 단계가 끝나지 않는다.
//  같은 성질(후보 경로): v120-integration.test.js '11번가 content script 미연결이면 추출기를 한 번 주입하고 다시 요청해 저장한다…',
//  '빈 저장소에서 11번가 가져오기는 체크된 상품만 저장하고…'. 주입 경로 자체(저장 전 단계)의 배포본 차등은 위 시험이 계속 확인한다.

async function editorRun(read, seed, actions) {
  const storage = createStorage(seed);
  const page = await openEditor(read, storage);
  await actions(page);
  await page.flush();
  return { bytes: storage.bytes(), sets: storage.calls.set, removes: storage.calls.remove, alerts: page.calls.alert, confirms: page.calls.confirm, files: page.calls.files, count: page.$('count').textContent, total: page.$('grandTotal').textContent, validation: page.$('validation').textContent };
}
const EDITOR_CASES = {
  '열기만': async () => {},
  'G마켓·11번가 행 편집': async page => {
    page.type(page.rowByName('합성 G마켓 상품').querySelector('[data-field="name"]'), '합성 G마켓 상품 수정');
    page.type(page.rowByName('합성 11번가 상품').querySelector('[data-field="quantity"]'), 3);
    page.type(page.rowByName('합성 11번가 상품').querySelector('[data-field="totalPrice"]'), 9000);
    page.type(page.rowByName('합성 직접 추가').querySelector('[data-field="option"]'), '빨강');
  },
  '직접 추가': async page => {
    page.click(page.$('addBtn'));
    await page.flush();
    const row = page.rows().at(-1);
    page.type(row.querySelector('[data-field="name"]'), '새 직접 품목');
    page.type(row.querySelector('[data-field="totalPrice"]'), 4000);
  },
  '삭제': async page => { page.click(page.rowByName('합성 G마켓 상품').querySelector('.delete')); },
  '초기화': async page => { page.click(page.$('clearBtn')); },
  'Excel 내보내기': async page => { page.click(page.$('exportBtn')); },
  '편집 후 Excel 내보내기': async page => {
    page.type(page.rowByName('합성 G마켓 상품').querySelector('[data-field="totalPrice"]'), 16000);
    await page.flush();
    page.click(page.$('exportBtn'));
  }
};
//  감사(2026-12-05): 뺀 이유 — 이 하네스(harness.js:100 runtime.sendMessage 가 {ok:true} 만 돌려주고 background 조정자를 구동하지 않음, harness.js:138 편집기는 runtime 자체가 없음)에서는 후보의 저장(shared/store.js:198 DRAFT_APPLY → background)이 끝나지 않는다.
//  대체: v120-diff-replacements.test.js 감사 D5(:69 행 편집)·D6(:88 직접 추가)·D7(:107 삭제)·D8(:120 초기화)·D9(:137 편집 후 Excel). 감사표 T5~T9.
// v1.2.0 통합: 저장이 일어나는 편집기 차등 5건('G마켓·11번가 행 편집'·'직접 추가'·'삭제'·'초기화'·'편집 후 Excel 내보내기')은 반복에서 뺐다.
//  배포본은 draft 를 직접 쓰지만 후보 편집기는 background 조정자를 거치고(저장 형식 revs·seq 등 추가), 규격 칸도 편집 가능하다(P2-1).
//  같은 성질(후보 경로): editor-ui.test.js·autosave.test.js·option-spec.test.js·integrity.test.js 의 편집·추가·삭제·초기화·Excel 시험.
//  저장이 없는 '열기만'·'Excel 내보내기' 는 배포본 차등을 계속 확인한다.
const V120_STORING_EDITOR_CASES = new Set(['G마켓·11번가 행 편집', '직접 추가', '삭제', '초기화', '편집 후 Excel 내보내기']);
for (const [label, actions] of Object.entries(EDITOR_CASES).filter(([label]) => !V120_STORING_EDITOR_CASES.has(label))) {
  test(`차등: 편집기 — ${label} (배포본과 저장·검증·Excel 결과 동일)`, async () => {
    const a = await editorRun(base, SEED(), actions);
    const b = await editorRun(work, SEED(), actions);
    assert.deepEqual(b, a);
  });
}
test('차등: 0원 품목이 있으면 Excel 대신 검증 안내 (배포본과 동일)', async () => {
  const seed = SEED(); seed.draft.items.push({ id: 'z', selected: true, name: '금액 없음', option: 'EA', quantity: 1, totalPrice: 0, unitPrice: 0, source: '직접 추가', url: '' });
  const a = await editorRun(base, seed, async page => page.click(page.$('exportBtn')));
  const b = await editorRun(work, seed, async page => page.click(page.$('exportBtn')));
  assert.deepEqual(b, a);
  assert.equal(a.files.length, 0);
  assert.equal(a.alerts.length, 1);
});
test('차등: 11번가 페이지 팝업 초기 표시(품목 수·합계·상태·버튼) 배포본과 동일', async () => {
  const run = async read => { const popup = await openPopup(read, createStorage(SEED()), { tab: TABS.elevenst, extraction: extraction('11번가', []) }); return popup.view(); };
  assert.deepEqual(await run(work), await run(base));
});
