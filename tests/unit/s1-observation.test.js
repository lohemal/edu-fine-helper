// 정상 S1(observation-out-of-order) Excel 차단·표시·해결(2026-12-04 사용자 승인 A).
//  근거: storage-design §13-3 S1 열(Excel 차단 Q1·해결 identity-resolve), §13-8 스키마, §13-16 SI1~SI10(SI3 stale-review, SI6 비재발, SI8 상세 정리,
//   SI10 Excel 판정은 열린 표식 기준), §14-7-18 9절(hold body·자동 종료 없음 Q6). 합성 데이터만.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openEditor, seedDraft, sleep, waitFor } = require('./helpers/editor-page');

const MALL = '11번가';
const opKey = id => `draftOp:${id}`;
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
let counter = 0;
const rid = at => `r1-${at.toString(36)}-${String(++counter).padStart(4, '0')}aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
const elevenItem = (name, price, line) => ({ name, option: 'EA', quantity: 1, totalPrice: price, source: MALL, url: '', origin: { v: 1, mall: MALL, seller: 's1', product: `prd:${line}`, variant: '', line: String(line), occ: 1 }, extracted: { name, quantity: 1, quantityStatus: '', totalPrice: price } });
function importOp(items, { extractedAgoMs }) {
  const now = Date.now();
  return { type: 'import', source: 'popup', mall: MALL, baseSeq: 0, requestId: rid(now), createdAt: new Date(now).toISOString(), extractedAt: new Date(now - extractedAgoMs).toISOString(), items };
}
// 최신 관측(3,500원)을 먼저 적용하고, 그보다 오래된 관측(3,000원)이 늦게 도착 → hold(S1 observation-out-of-order)
async function heldStorage() {
  const storage = createStorage(seedDraft([]));
  await processAll(storage);
  const newer = importOp([elevenItem('합성 크레파스', 3500, 31)], { extractedAgoMs: 500 });
  storage.data[opKey(newer.requestId)] = newer;
  assert.equal((await apply(storage, newer.requestId)).result.status, 'applied');
  await sleep(5);
  const older = importOp([elevenItem('합성 크레파스', 3000, 31)], { extractedAgoMs: 4000 });
  storage.data[opKey(older.requestId)] = older;
  const result = (await apply(storage, older.requestId)).result;
  assert.equal(result.observation, 'out-of-order', `전제: 보류(hold) — ${JSON.stringify(result).slice(0, 200)}`);
  const reviewId = result.reviewId;
  assert.ok(storage.data.draft.openIdentityReviews?.[reviewId], '전제: 열린 S1 표식');
  return { storage, reviewId, older };
}

test('S1-EXCEL: 정상 S1(관측 순서 보류)이 열려 있으면 Excel 을 만들지 않고 안내한다(Q1·SI10)', async () => {
  const { storage } = await heldStorage();
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  await sleep(300);
  assert.equal(page.calls.files.length, 0, '열린 S1 이 있는데 Excel 생성');
  assert.ok(page.calls.alert.some(text => /Excel/.test(text)), page.calls.alert.join('|'));
  page.close();
});
test('S1-DISPLAY: 편집기 상태 영역에 S1 건수를 표시하고, 확인 창에 보류된 장바구니 값과 현재 목록 값을 함께 보여 준다', async () => {
  const { storage } = await heldStorage();
  const page = await openEditor(storage);
  assert.ok(await waitFor(() => !page.$('conflictNotice').hidden), '상태 영역 안내 없음');
  assert.match(page.$('conflictNotice').textContent, /같은 상품|확인/);
  page.click(page.$('conflictNotice').querySelector('button') || page.$('conflictNotice'));
  await sleep(100);
  const text = page.$('conflictDialog').textContent;
  assert.match(text, /3,000/, '보류된(오래된) 장바구니 값 미표시');
  assert.match(text, /3,500/, '현재 목록 값 미표시');
  assert.doesNotMatch(text, /상세 기록이 누락/, '정상 S1 을 기록 누락으로 표시');
  page.close();
});
test('S1-NO-AUTO-CLOSE: 더 새 관측을 다시 가져와도 열린 S1 은 자동으로 닫히지 않는다(Q6) — Excel 계속 차단', async () => {
  const { storage, reviewId } = await heldStorage();
  const newest = importOp([elevenItem('합성 크레파스', 3600, 31)], { extractedAgoMs: 0 });
  storage.data[opKey(newest.requestId)] = newest;
  await apply(storage, newest.requestId);
  assert.ok(storage.data.draft.openIdentityReviews?.[reviewId], 'S1 이 자동으로 닫힘');
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  await sleep(300);
  assert.equal(page.calls.files.length, 0);
  page.close();
});
