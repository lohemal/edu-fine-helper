// P2 안전 정책 통합 1단계(사용자 승인 2026-11-22): 팝업 요청 생성 로직을 buildImportOp 로 분리한 동작 불변 리팩터의 동치 테스트.
//  - 팝업 클릭이 실제로 제출한 요청(op)과, 같은 추출 결과·같은 저장소 상태로 buildImportOp 를 직접 부른 결과가
//    requestId·createdAt(클릭 처리에서 부여)을 빼고 완전히 같아야 한다.
//  - 실패 안내(추출 실패·선택 없음·상품 없음)도 같은 문구여야 한다.
//  - buildImportOp 는 팝업 페이지 함수일 뿐 background·content script 메시지 경로에 노출되지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createStorage, openPopup, extraction, product, seedDraft, P1_ITEMS, sleep } = require('./helpers/editor-page');
const { ROOT } = require('./helpers/dom');

const { execFileSync } = require('child_process');

const ELEVENST_URL = { url: 'https://cart.11st.co.kr/cart/cart.tmall' };
const withoutIds = op => { const { requestId, createdAt, ...rest } = op; return JSON.parse(JSON.stringify(rest)); };
// 리팩터 전 원본 팝업(P2 기준 커밋 2086f9f)의 popup.js 로 같은 하네스 팝업을 연다(나머지 파일은 현재 트리).
const ORIGINAL_REF = '2086f9f6573459f89aa9f08308afe1f7f7fde061';
const ORIGINAL_POPUP = execFileSync('git', ['-C', ROOT, '-c', 'core.autocrlf=false', 'show', `${ORIGINAL_REF}:popup/popup.js`], { encoding: 'utf8' });
async function openOriginalPopup(storage, ext, urlOpt) {
  const target = path.join(ROOT, 'popup/popup.js');
  const real = fs.readFileSync;
  fs.readFileSync = function (file, ...rest) { return path.resolve(String(file)) === path.resolve(target) ? ORIGINAL_POPUP : real.call(this, file, ...rest); };
  try { return await openPopup(storage, ext, urlOpt); } finally { fs.readFileSync = real; }
}

// 팝업 클릭이 DraftStore.submit 에 넘긴 요청을 잡는다(제출은 그대로 진행).
function captureSubmit(popup) {
  const seen = [];
  const submit = popup.window.DraftStore.submit;
  popup.window.DraftStore.submit = async op => { seen.push(JSON.parse(JSON.stringify(op))); return submit(op); };
  return seen;
}

// 실제 추출기 결과(origin·optionText·coverage·배송 그룹 포함) — content.js 와 같이 { ok: true, ...결과 } 로 감싼다.
const { extractFixture, ELEVENST } = require('./helpers/dom');
const realResult = (name, opts) => ({ ok: true, ...extractFixture(name, opts) });
const CASES = [
  ['실제 G마켓 추출기(옵션 fixture)', () => realResult('gmarket-P21-options.html'), {}],
  ['실제 G마켓 추출기(판매자 혼합 fixture)', () => realResult('gmarket-G02-mixed-sellers.html'), {}],
  ['실제 11번가 추출기(옵션 fixture)', () => realResult('elevenst-P21-option.html', ELEVENST), ELEVENST_URL],
  ['실제 11번가 추출기(다중 판매자 fixture)', () => realResult('elevenst-E03-multi-seller.html', ELEVENST), ELEVENST_URL],
  ['11번가 완전 판독', () => extraction('11번가', [product('e1', '11번가 상품', '11번가', { sellerKey: 's77' }), product('e2', '미선택 상품', '11번가', { selected: false })]), ELEVENST_URL],
  ['G마켓 완전 판독', () => extraction('G마켓', [product('g1', 'G마켓 상품', 'G마켓', { sellerKey: 'gm-group-1' })]), {}],
  ['판독 근거 없음(partial)', () => extraction('11번가', [product('e1', '근거 없는 상품', '11번가')], { coverage: null }), ELEVENST_URL],
  ['불완전 판독', () => ({ ...extraction('11번가', [product('e1', '불완전 상품', '11번가')]), coverage: { ...extraction('11번가', [product('e1', 'x', '11번가')]).coverage, complete: false, unread: [{ reason: 'price' }] } }), ELEVENST_URL],
  ['extractedAt 포함', () => ({ ...extraction('11번가', [product('e1', '시각 있는 상품', '11번가')]), extractedAt: '2026-11-22T01:02:03.000Z' }), ELEVENST_URL]
];

// 리팩터 전후 차등: 원본 팝업 클릭이 제출한 요청 = 리팩터 후 buildImportOp(같은 입력). G마켓 포함(원본은 차단 이전 코드).
for (const [label, make, urlOpt] of CASES) {
  test(`buildImportOp 리팩터 전후 동치: ${label} — 원본(2086f9f) 팝업 클릭 요청 = buildImportOp 결과`, async () => {
    const ext = make(); // 추출 시각·품목 id 가 시각에 따라 달라지므로 한 번 만든 결과를 양쪽에 같은 값으로 넣는다
    const copy = () => JSON.parse(JSON.stringify(ext));
    const storageA = createStorage(seedDraft(P1_ITEMS()));
    const original = await openOriginalPopup(storageA, copy(), urlOpt);
    assert.equal(typeof original.window.buildImportOp, 'undefined', '원본 팝업이 아님');
    const seen = captureSubmit(original);
    await original.importCart();
    original.close();
    assert.equal(seen.length, 1, '원본 팝업이 요청을 제출하지 않음');
    const storageB = createStorage(seedDraft(P1_ITEMS()));
    const current = await openPopup(storageB, copy(), urlOpt);
    const built = await current.window.buildImportOp(copy(), await current.window.DraftStore.readRaw());
    assert.deepEqual(withoutIds(built), withoutIds(seen[0]));
    current.close();
  });
}

// 리팩터 후 같은 페이지: 팝업 클릭 요청 = buildImportOp 결과(11번가 — G마켓 차단 이후에도 유효한 경로).
for (const [label, make, urlOpt] of CASES.filter(([, , u]) => u === ELEVENST_URL)) {
  test(`buildImportOp 동치: ${label} — 팝업이 제출한 요청 = buildImportOp(같은 추출 결과, 같은 저장소 상태)`, async () => {
    const ext = make();
    const copy = () => JSON.parse(JSON.stringify(ext));
    const storage = createStorage(seedDraft(P1_ITEMS()));
    const popup = await openPopup(storage, copy(), urlOpt);
    const before = await popup.window.DraftStore.readRaw();
    const expected = withoutIds(await popup.window.buildImportOp(copy(), before));
    const seen = captureSubmit(popup);
    await popup.importCart();
    assert.equal(seen.length, 1, '팝업이 요청을 제출하지 않음');
    assert.deepEqual(withoutIds(seen[0]), expected);
    assert.equal(typeof seen[0].requestId, 'string');
    popup.close();
  });
}

for (const [label, ext] of [
  ['추출 실패 응답', { ok: false, error: '장바구니 분석 중 오류: 합성' }],
  ['응답 없음', undefined],
  ['선택된 상품 없음', extraction('11번가', [product('e1', '미선택', '11번가', { selected: false })])],
  ['상품을 찾지 못함', extraction('11번가', [])]
]) {
  test(`buildImportOp 동치: ${label} — 팝업 안내 문구 = buildImportOp 오류 문구, 요청 제출 없음`, async () => {
    const storage = createStorage(seedDraft(P1_ITEMS()));
    const popup = await openPopup(storage, ext, ELEVENST_URL);
    let thrown = null;
    try { await popup.window.buildImportOp(ext, await popup.window.DraftStore.readRaw()); } catch (error) { thrown = error.message; }
    assert.ok(thrown, 'buildImportOp 가 오류를 던지지 않음');
    const seen = captureSubmit(popup);
    const text = await popup.importCart();
    assert.equal(text, thrown);
    assert.equal(seen.length, 0);
    popup.close();
  });
}

test('buildImportOp 동치: 관측 요약(oh) 계산 실패 — 팝업 안내 = buildImportOp 오류, 요청 제출 없음', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const ext = extraction('11번가', [product('e1', 'oh 실패 상품', '11번가')]);
  const popup = await openPopup(storage, ext, ELEVENST_URL);
  popup.window.HelperUtils.canonDigest = async () => { throw new Error('합성 해시 실패'); };
  let thrown = null;
  try { await popup.window.buildImportOp(ext, await popup.window.DraftStore.readRaw()); } catch (error) { thrown = error.message; }
  assert.match(thrown, /관측 정보를 계산하지 못해/);
  const seen = captureSubmit(popup);
  assert.equal(await popup.importCart(), thrown);
  assert.equal(seen.length, 0);
  popup.close();
});

test('buildImportOp 는 팝업 페이지 함수이며 background·content script·메시지 처리에 노출되지 않는다', () => {
  for (const file of ['background.js', 'content/content.js', 'content/extractors/base.js', 'content/extractors/gmarket.js', 'content/extractors/elevenst.js', 'shared/store.js', 'shared/utils.js', 'shared/coordinator.js', 'editor/editor.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /buildImportOp/, `${file} 에서 buildImportOp 참조`);
  }
  const popup = fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8');
  assert.match(popup, /async function buildImportOp\(result, before\)/);
  assert.doesNotMatch(popup, /onMessage/, '팝업이 메시지 수신기를 등록함');
});
