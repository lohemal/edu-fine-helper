// 11번가 실제 구조 합성 DOM(helpers/elevenst-real-cart.js)으로 팝업 가져오기 → 조정자 → 편집기 Excel 까지 구동하는 시험 공용 도우미(합성 값만).
const assert = require('node:assert/strict');
const { extract, ELEVENST } = require('./dom');
const { createStorage, openPopup, openEditor, waitFor } = require('./editor-page');
const { standardCart } = require('./elevenst-real-cart');

const MALL = '11번가';
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const e = html => extract(html, ELEVENST);
const T0 = Date.now() - 3 * 3600000;
let kSeq = 1;
const SEEN_FIELDS = ['product', 'variant', 'seller', 'line', 'occ'];
const seenOf = items => items.filter(item => item.name !== '배송비' && item.origin)
  .map(item => ({ origin: Object.fromEntries(SEEN_FIELDS.map(f => [f, item.origin[f] ?? null])), selected: item.selected !== false }));
function importOp(ex, { tag, baseSeq, oh }) {
  const k = kSeq++;
  return {
    type: 'import', source: 'popup', mall: MALL, baseSeq, requestId: `r1-${(T0 + k * 2000).toString(36)}-${tag}`, createdAt: new Date(T0 + k * 2000 + 300).toISOString(),
    items: clone(ex.items.filter(item => item.selected)), coverage: clone(ex.coverage), extractedAt: new Date(T0 + k * 2000).toISOString(),
    seen: seenOf(ex.items), complete: ex.coverage?.complete === true, oh
  };
}
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0, 8000);
async function client(storage) { const popup = await openPopup(storage, { ok: true, mall: MALL, items: [] }, { url: ELEVENST.url }); return popup.window.DraftStore; }
async function submit(storage, DS, op) { const result = await DS.submit(op); await settle(storage); return clone(result); }
const itemOf = (storage, id) => clone((storage.data.draft?.items || []).find(item => item.id === id));
const openS1 = storage => Object.entries(storage.data.draft?.openIdentityReviews || {}).map(([id, pointer]) => ({ id, pointer, detail: storage.data[`draftIdentityReview:${id}:${pointer?.gen}`] }));
const s1Groups = storage => openS1(storage).flatMap(entry => (entry.detail.groups || [entry.detail]).map(group => ({ reviewId: entry.id, ...group })));
const openConflictIds = storage => Object.keys(storage.data.draft?.openConflicts || {});
const conflictRecords = storage => storage.keys('draftConflict:').map(key => storage.data[key]);
const shipsOf = storage => (storage.data.draft.items || []).filter(item => item.source === MALL && item.shipping);
const productsIn = storage => (storage.data.draft.items || []).filter(item => item.source === MALL && !item.shipping && item.name !== '배송비');
const shipOfSeller = (storage, seller) => shipsOf(storage).filter(item => item.shipping?.group?.seller === seller);
const seedOf = items => ({ draft: { items, updatedAt: '2026-12-05T00:01:25.881Z' } });
async function importCart(storage, DS, html, tag, oh = `oh-${tag}`) {
  const ex = e(html);
  assert.equal(ex.coverage.complete, true, `전제: ${tag} 완전 판독 ${JSON.stringify(ex.coverage.unread)}`);
  const op = importOp(ex, { tag, baseSeq: storage.data.draft?.seq || 0, oh });
  const result = await submit(storage, DS, op);
  assert.equal(result.status, 'applied', `전제: ${tag} ${JSON.stringify(result).slice(0, 200)}`);
  return op;
}
async function edit(storage, DS, id, fields) {
  const { provenance, ...item } = itemOf(storage, id);
  const result = await submit(storage, DS, { type: 'patch', source: 'editor', changes: [{ id, baseRev: storage.data.draft.revs[id], item: { ...item, ...fields } }] });
  assert.equal(result.status, 'applied', `전제: 편집 저장 ${JSON.stringify(result)}`);
}
const resolveS2 = (storage, DS, record, choices) => submit(storage, DS, { type: 'resolve', source: 'editor', conflictId: record.id, choices, seenGen: record.gen });
async function tokenOf(storage, reviewId) {
  const gen = storage.data.draft.openIdentityReviews[reviewId].gen;
  const key = `draftIdentityReview:${reviewId}:${gen}`;
  const u = storage.ensureWorker().context.HelperUtils;
  return { gen, recordDigest: u.srv1.digest(u.a2.realmCopy(storage.data[key]).value).digest };
}
async function resolve(storage, DS, reviewId, pairs, leftovers, extra = {}) {
  const token = await tokenOf(storage, reviewId);
  return submit(storage, DS, { type: 'identity-resolve', source: 'editor', reviewId, gen: token.gen, recordDigest: token.recordDigest, pairs, leftovers, ...extra });
}
async function fresh(html = standardCart()) {
  const storage = createStorage(seedOf([]));
  const DS = await client(storage);
  await importCart(storage, DS, html, 'first');
  return { storage, DS };
}
// 실제 생성 경로(편집기 Excel 만들기 버튼). 미확인 배송비 확인 창이 뜨면 [그대로 내보내기]까지 누른다. 반환 { files, alerts }.
async function excelRun(storage) {
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await waitFor(() => editor.$('exportDialog').open || editor.calls.files.length > 0 || editor.calls.alert.length > 0, 3000);
  if (editor.$('exportDialog').open) {
    editor.click(editor.$('exportAnyway'));
    await waitFor(() => editor.calls.files.length > 0 || editor.calls.alert.length > 0, 3000);
  }
  await new Promise(r => setTimeout(r, 100));
  const out = { files: editor.calls.files.slice(), alerts: editor.calls.alert.slice() };
  editor.close();
  return out;
}
const excelShipping = files => files[0].rows.filter(row => row[0] === '배송비').map(row => row[4]).sort((a, b) => a - b);

module.exports = { MALL, clone, e, importOp, settle, client, submit, itemOf, openS1, s1Groups, openConflictIds, conflictRecords, shipsOf, productsIn, shipOfSeller,
  seedOf, importCart, edit, resolveS2, tokenOf, resolve, fresh, excelRun, excelShipping };
