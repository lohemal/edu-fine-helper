// P-8 조건 ② 화면(H-D-2) + Excel snapshot 일관성(M-D-4 / Medium A) — jsdom 편집기 하네스(openEditor)로 UI 동작을 확인한다.
//  근거: cond2 최종 계약 문구 5·8(화면: 격리 N·이동 못 한 손상 M·현재 실패 사유·다음 행동, seq 순, 원소별 안전 요약, token 결속 한 건씩,
//   일괄·무조건 초기화·저장소 직접 삭제 없음), cond3:81(Excel). 기존 A2 blocker UI(상태 안내 + 한 dialog, 확인 → 새 판독 token 재검증 →
//   DraftStore.submit → 응답 applied 이고 새 판독이 기대 상태일 때만 성공 표시)를 그대로 따른다. 합성 데이터만 사용한다.
//  한계: 실제 Chrome 이 아닌 jsdom·vm 모의(브라우저 dialog·confirm·storage 백엔드 동작은 재현하지 않음).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openEditor, seedDraft, P1_ITEMS, sleep, waitFor } = require('./helpers/editor-page');

const MALL = '11번가';
const R = 'r1-c2u-0001';
const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const snapshot = value => JSON.parse(JSON.stringify(value));
const U = storage => storage.ensureWorker().context.HelperUtils;
const s3Op = () => ({ type: 'import', source: 'popup', mall: MALL, baseSeq: 0, requestId: R, createdAt: '2026-11-28T00:00:00.000Z', items: [{ name: '합성 상품', quantity: 1, totalPrice: 1000 }], seen: [], complete: false, partial: 'preview', coverage: { complete: false, items: 1, unread: [{ reason: 'x' }] } });
const normalImport = (requestId, extra = {}) => ({ type: 'import', source: 'popup', mall: MALL, baseSeq: 0, requestId, createdAt: '2026-12-03T00:00:00.000Z', items: [{ name: '합성 상품', quantity: 1, totalPrice: 1000 }], ...extra });
const CORRUPT = { schemaVersion: 2, junk: ['합성', 1] };

async function s3Storage() {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data[opKey(R)] = s3Op();
  await apply(storage, R);
  assert.equal(storage.data.draft.importStatus?.[MALL]?.state, 'incomplete', '전제: S3 원소');
  return storage;
}
async function rejectionStorage(mall) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data.draft.done = { ...(storage.data.draft.done || {}), [R]: { t: 0, h: null, s: 'applied' } };
  storage.data[opKey(R)] = normalImport(R, { mall });
  const result = (await apply(storage, R)).result;
  assert.equal(result.status, 'rejected', JSON.stringify(result));
  return { storage, rid: result.rejectionId };
}
async function storageWithStatus(importStatus, extraDraft = {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data[opKey('r1-c2u-seed')] = normalImport('r1-c2u-seed', { items: [] });
  await apply(storage, 'r1-c2u-seed');
  storage.data.draft.importStatus = importStatus;
  Object.assign(storage.data.draft, extraDraft);
  return storage;
}
const entriesOf = storage => Object.values(storage.data.draft.importStatusQuarantine?.entries || {}).sort((a, b) => a.seq - b.seq);
const ackValid = storage => snapshot(U(storage).p8.ackValidity(snapshot(storage.data.draft), MALL)).valid;

// 편집기를 열고 가져오기 확인 창을 연다(알림의 [확인] 버튼).
async function openImportDialog(storage, options) {
  const page = await openEditor(storage, options);
  assert.ok(await waitFor(() => !page.$('importNotice')?.hidden), '가져오기 안내가 표시되지 않음');
  page.click(page.$('importOpen'));
  assert.ok(await waitFor(() => page.$('importDialog').open), '확인 창이 열리지 않음');
  return page;
}
const actionButton = (page, action, attr = {}) => [...page.$('importBody').querySelectorAll(`button[data-action="${action}"]`)]
  .find(button => Object.entries(attr).every(([key, value]) => button.dataset[key] === value)) || null;
const message = page => page.$('importMessage').textContent;
const draftOpWrites = storage => storage.writes.filter(value => Object.keys(value).some(key => key.startsWith('draftOp:'))).length;

// ==== 1. 상태 안내 ==================================================================================
test('안내: 가져오기 실패 확인 필요 N건 / 격리 기록 N건 / 이동 못 한 손상 원소 M건과 사유를 저장소 새 판독으로 표시', async () => {
  const storage = await s3Storage();
  storage.data.draft.importStatus = { ...storage.data.draft.importStatus, zeta: 1, 'size-over': 'a'.repeat(16378) };
  await processAll(storage); // zeta 는 격리로 이동, size-over 는 16KB 초과로 원위치(E4 미승인)
  assert.equal(entriesOf(storage).length, 1);
  assert.ok(storage.data.draft.importStatus['size-over']);
  const page = await openEditor(storage);
  assert.ok(await waitFor(() => !page.$('importNotice').hidden));
  const text = page.$('importNotice').textContent;
  assert.match(text, /가져오기 실패 확인 필요 1건/);
  assert.match(text, /격리 기록 1건/);
  assert.match(text, /이동 못 한 손상 원소 1건/);
  assert.match(text, /확인되지 않은 가져오기 실패/);
  assert.match(text, /격리 기록 있음/);
  page.click(page.$('importOpen'));
  assert.ok(await waitFor(() => page.$('importDialog').open));
  const body = page.$('importBody').textContent;
  assert.match(body, /11번가/);
  assert.match(body, new RegExp(R));
  assert.match(body, /zeta/);
  page.close();
});
test('안내: 가져오기 기록이 정상이면 안내·창 버튼을 표시하지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  await sleep(40);
  assert.equal(page.$('importNotice').hidden, true);
  page.close();
});

// ==== 2. 확인(ack) ==================================================================================
test('ack 성공: 확인 창에서 대상·품목 수를 보여 주고, 응답 applied + 새 판독 ackValidity 유효일 때만 성공 표시 → Excel 허용', async () => {
  const storage = await s3Storage();
  const page = await openImportDialog(storage);
  const button = actionButton(page, 'ack', { mall: MALL });
  assert.ok(button, '확인 버튼 없음');
  page.click(button);
  assert.ok(await waitFor(() => /확인을 기록했습니다/.test(message(page)), 4000), `성공 표시 없음: ${message(page)}`);
  assert.match(page.calls.confirm[0], /11번가/);
  assert.match(page.calls.confirm[0], /품목 2개/);
  assert.equal(ackValid(storage), true);
  assert.ok(await waitFor(() => page.$('importNotice').hidden), '해제 후 안내가 남음');
  page.$('importDialog').close();
  await sleep(20);
  page.click(page.$('exportBtn'));
  assert.ok(await waitFor(() => page.$('exportDialog').open), `확인 창 없음: ${page.calls.alert.join('|')}`);
  page.click(page.$('exportAnyway'));
  assert.ok(await waitFor(() => page.calls.files.length === 1), `Excel 생성 안 됨: ${page.calls.alert.join('|')}`);
  page.close();
});
test('ack: 응답이 applied 여도 새 판독에서 ack 가 유효하지 않으면 성공을 표시하지 않는다', async () => {
  const storage = await s3Storage();
  const page = await openImportDialog(storage);
  page.window.DraftStore.submit = async op => ({ status: 'applied', requestId: op.requestId || 'r1-fake' }); // 저장소 효과 없는 applied 응답
  page.click(actionButton(page, 'ack', { mall: MALL }));
  assert.ok(await waitFor(() => message(page) !== ''), '결과 안내 없음');
  assert.doesNotMatch(message(page), /확인을 기록했습니다/);
  assert.match(message(page), /확인되지 않/);
  assert.equal(ackValid(storage), false);
  page.close();
});
test('ack: 화면 표시 뒤 목록이 바뀌면 제출하지 않고(재검증) 안내 후 목록을 다시 표시', async () => {
  const storage = await s3Storage();
  const page = await openImportDialog(storage);
  const writes = draftOpWrites(storage);
  storage.data.draft.items.find(item => item.source === MALL).name = '다른 창에서 바뀐 이름'; // 통지 없이 저장소만 변경
  page.click(actionButton(page, 'ack', { mall: MALL }));
  assert.ok(await waitFor(() => message(page) !== ''));
  assert.match(message(page), /바뀌/);
  assert.doesNotMatch(message(page), /확인을 기록했습니다/);
  assert.equal(draftOpWrites(storage), writes, '재검증 실패인데 요청을 보냄');
  assert.equal(ackValid(storage), false);
  page.close();
});
test('ack: 제출 뒤 조정자 처리 전에 목록이 바뀌면(ack-digest-mismatch) 성공 표시 없음·사유 표시', async () => {
  const storage = await s3Storage();
  const page = await openImportDialog(storage);
  storage.afterSet = value => {
    if (Object.keys(value).some(key => key.startsWith('draftOp:'))) {
      storage.afterSet = null;
      storage.data.draft.items.find(item => item.source === MALL).name = '제출 직후 바뀐 이름';
    }
  };
  page.click(actionButton(page, 'ack', { mall: MALL }));
  assert.ok(await waitFor(() => message(page) !== '', 4000));
  assert.doesNotMatch(message(page), /확인을 기록했습니다/);
  assert.match(message(page), /ack-digest-mismatch|목록이 달라/);
  assert.equal(storage.data.draft.importStatus[MALL].ack, undefined);
  page.close();
});

// ==== 3. 실패 기록 다시 만들기(recover) =============================================================
test('recover: 허용 쇼핑몰의 비-rejection 원소에만 버튼, 새 세대 확인 뒤에도 차단 유지 안내', async () => {
  const storage = await s3Storage();
  const page = await openImportDialog(storage);
  const button = actionButton(page, 'recover', { mall: MALL });
  assert.ok(button, 'recover 버튼 없음');
  assert.match(page.$('importBody').textContent, /이것만으로 차단이 풀리지 않/);
  page.click(button);
  assert.ok(await waitFor(() => /새 실패 기록을 만들었습니다/.test(message(page)), 4000), message(page));
  const element = storage.data.draft.importStatus[MALL];
  assert.equal(element.recoveredFrom, R);
  assert.notEqual(element.requestId, R);
  assert.match(message(page), /차단/);
  page.close();

  const { storage: rejected } = await rejectionStorage(MALL);
  const other = await openImportDialog(rejected);
  assert.ok(actionButton(other, 'ack', { mall: MALL }), 'rejection 원소에도 확인 버튼은 있어야 함');
  assert.equal(actionButton(other, 'recover', { mall: MALL }), null, 'rejection 원소에 recover 버튼');
  other.close();
});

// ==== 4. (unknown) 폐기 ==============================================================================
test('discard: (unknown) 실패는 보존 원문 요약을 보여 주고 두 번 확인한 뒤 폐기, 원문 격리 기록 보존', async () => {
  const { storage, rid } = await rejectionStorage('직접 추가');
  const rejectedKeys = storage.keys('draftOpRejected:');
  const page = await openImportDialog(storage);
  assert.match(page.$('importBody').textContent, /직접 추가/, '원문 요약(쇼핑몰 문자열) 없음');
  assert.equal(actionButton(page, 'ack', { mall: '(unknown)' }), null);
  const button = actionButton(page, 'discard');
  assert.ok(button, '폐기 버튼 없음');
  page.click(button);
  assert.ok(await waitFor(() => /폐기했습니다/.test(message(page)), 4000), message(page));
  assert.equal(page.calls.confirm.length, 2, '두 번 확인하지 않음');
  assert.match(page.calls.confirm[1], /실패 기록/);
  assert.match(page.calls.confirm[1], /보존/);
  assert.equal(Object.prototype.hasOwnProperty.call(storage.data.draft.importStatus, '(unknown)'), false);
  assert.deepEqual(storage.keys('draftOpRejected:'), rejectedKeys, '원문 격리 기록이 사라짐');
  assert.equal(storage.data.draft.importWarnings.at(-1).requestId, rid);
  page.close();
});
test('discard: 두 번째 확인을 취소하면 요청을 보내지 않는다', async () => {
  const { storage } = await rejectionStorage('직접 추가');
  let asked = 0;
  const page = await openImportDialog(storage, { confirmAnswer: () => ++asked === 1 });
  const writes = draftOpWrites(storage);
  page.click(actionButton(page, 'discard'));
  await sleep(150);
  assert.equal(asked, 2);
  assert.equal(draftOpWrites(storage), writes);
  assert.ok(storage.data.draft.importStatus['(unknown)']);
  assert.doesNotMatch(message(page), /폐기했습니다/);
  page.close();
});

// ==== 5. incomplete-confirmed · E4 ===================================================================
// 기대 변경(사용자 승인 2026-12-03 Q3 최소 기능 — D-2(a) '화면 없음·차단' 대체): 해제 버튼은 여전히 없고(해제는 다음 완전 추출), Excel 시도마다 재확인 안내.
test('incomplete-confirmed: 버튼 없이 Excel 시도마다 재확인(Q3) 안내', async () => {
  const storage = await storageWithStatus({ [MALL]: { state: 'incomplete-confirmed', requestId: 'r1-c2u-ic01', seq: 1, itemEffect: 0 } });
  const page = await openImportDialog(storage);
  assert.doesNotMatch(page.$('importBody').textContent, /미구현/);
  assert.match(page.$('importBody').textContent, /Excel을 만들 때마다/);
  assert.equal(page.$('importBody').querySelectorAll(`button[data-mall="${MALL}"]`).length, 0);
  page.close();
});
// 기대 변경(사용자 승인 2026-12-03 E4 최소안): 16KB 초과·digest 계산 가능 원소에는 [원본 직접 폐기] 버튼 하나(영향 설명 포함). 동작 검증은 p8-e4-q3.test.js.
test('E4: 이동 못 한 손상 원소(16KB 초과)는 상태·사유 + 원본 직접 폐기 버튼 하나', async () => {
  const storage = await storageWithStatus({ 'size-over': 'a'.repeat(16378) });
  await processAll(storage);
  assert.ok(storage.data.draft.importStatus['size-over'], '전제: 원위치');
  const page = await openImportDialog(storage);
  const section = page.$('importBody').querySelector('[data-section="unmoved"]');
  assert.ok(section, '이동 못 한 원소 구역 없음');
  assert.match(section.textContent, /size-over/);
  assert.match(section.textContent, /16KB 초과/);
  assert.match(section.textContent, /백업이 남지 않/);
  assert.deepEqual([...section.querySelectorAll('button')].map(button => button.dataset.action), ['sdiscard']);
  page.close();
});

// ==== 6. 격리 기록 폐기 · 재구성 =====================================================================
test('격리 폐기: seq 순 entry 요약·digest 표시, 확인 뒤 정확 token 으로 폐기·새 판독 확인 시에만 성공', async () => {
  const storage = await storageWithStatus({ zeta: 1, alpha: 2 });
  await processAll(storage);
  const entries = entriesOf(storage);
  assert.equal(entries.length, 2);
  const page = await openImportDialog(storage);
  const shown = [...page.$('importBody').querySelectorAll('[data-entry]')].map(node => node.dataset.entry);
  assert.deepEqual(shown, entries.map(e => e.entryId), 'seq 순서 아님');
  assert.match(page.$('importBody').textContent, new RegExp(entries[0].recordDigest.slice(5, 17)));
  assert.match(page.$('importBody').textContent, /storage-record:v1\+sha256/);
  page.click(actionButton(page, 'qdiscard', { entry: entries[0].entryId }));
  assert.ok(await waitFor(() => /격리 기록을 폐기했습니다/.test(message(page)), 4000), message(page));
  assert.match(page.calls.confirm[0], /영구/);
  assert.deepEqual(entriesOf(storage).map(e => e.entryId), [entries[1].entryId], '다른 entry 가 지워짐');
  page.close();
});
test('격리 폐기: 화면 표시 뒤 token 이 바뀌면(다른 창에서 폐기) 요청을 보내지 않는다', async () => {
  const storage = await storageWithStatus({ zeta: 1 });
  await processAll(storage);
  const [entry] = entriesOf(storage);
  const page = await openImportDialog(storage);
  const writes = draftOpWrites(storage);
  delete storage.data.draft.importStatusQuarantine.entries[entry.entryId];
  page.click(actionButton(page, 'qdiscard', { entry: entry.entryId }));
  assert.ok(await waitFor(() => message(page) !== ''));
  assert.match(message(page), /바뀌/);
  assert.equal(draftOpWrites(storage), writes, 'token 재검증 실패인데 요청을 보냄');
  page.close();
});
test('재구성: 손상 컨테이너는 설명과 별도 확인 뒤 백업 기록 후 교체, 성공 표시는 새 판독 확인 뒤에만', async () => {
  const storage = await storageWithStatus({}, { importStatusQuarantine: CORRUPT });
  const page = await openImportDialog(storage);
  assert.match(page.$('importBody').textContent, /백업/);
  const button = actionButton(page, 'rebuild');
  assert.ok(button, '재구성 버튼 없음');
  page.click(button);
  assert.ok(await waitFor(() => /재구성했습니다/.test(message(page)), 4000), message(page));
  assert.match(page.calls.confirm[0], /백업/);
  assert.equal(storage.keys('draftQuarantineBackup:').length, 1);
  assert.deepEqual(snapshot(storage.data[storage.keys('draftQuarantineBackup:')[0]]), CORRUPT);
  assert.equal(U(storage).p8.quarantineState(snapshot(storage.data.draft)).state, 'ok');
  assert.match(message(page), /Excel/);
  page.close();
});
test('재구성 취소: 확인을 취소하면 아무것도 쓰지 않는다', async () => {
  const storage = await storageWithStatus({}, { importStatusQuarantine: CORRUPT });
  const page = await openImportDialog(storage, { confirmAnswer: false });
  const writes = storage.writes.length;
  page.click(actionButton(page, 'rebuild'));
  await sleep(150);
  assert.equal(storage.writes.length, writes);
  assert.deepEqual(storage.keys('draftQuarantineBackup:'), []);
  assert.deepEqual(snapshot(storage.data.draft.importStatusQuarantine), CORRUPT);
  page.close();
});

// ==== 7. 응답 유실 ==================================================================================
test('응답 유실: 성공 표시 없이 안내 + [다시 확인](재제출 없이 저장소 재판독)', async () => {
  const storage = await s3Storage();
  const page = await openImportDialog(storage);
  storage.worker?.kill();
  const original = page.window.chrome.runtime.sendMessage;
  page.window.chrome.runtime.sendMessage = async () => { throw new Error('The message port closed before a response was received.'); };
  page.click(actionButton(page, 'ack', { mall: MALL }));
  assert.ok(await waitFor(() => message(page) !== '', 4000));
  assert.doesNotMatch(message(page), /확인을 기록했습니다/);
  assert.match(message(page), /확인하지 못했습니다/);
  assert.equal(page.$('importRecheck').hidden, false, '[다시 확인] 없음');
  const writes = draftOpWrites(storage);
  page.window.chrome.runtime.sendMessage = original;
  await processAll(storage); // 보관된 요청을 background 가 나중에 처리
  page.click(page.$('importRecheck'));
  assert.ok(await waitFor(() => /처리된 것을 확인했습니다/.test(message(page)), 4000), message(page));
  assert.equal(draftOpWrites(storage), writes, '[다시 확인]이 요청을 다시 보냄');
  assert.equal(ackValid(storage), true);
  page.close();
});

// ==== 8. Excel snapshot 일관성 ======================================================================
const NO_WARN_ITEMS = () => P1_ITEMS().filter(item => !item.shipping);
test('Excel: 행은 C1 저장소 snapshot 의 품목으로 만든다(메모리 목록이 달라도)', async () => {
  const storage = createStorage(seedDraft(NO_WARN_ITEMS()));
  const page = await openEditor(storage);
  storage.data.draft.items[0].name = '저장소 최신 이름'; // 통지 없이 저장소만 변경(메모리는 이전 값)
  assert.equal(page.draft().items[0].name, '보드마카');
  page.click(page.$('exportBtn'));
  assert.ok(await waitFor(() => page.calls.files.length === 1), page.calls.alert.join('|'));
  assert.deepEqual(page.calls.files[0].rows.map(row => row[0]), ['내용', '저장소 최신 이름', '풀']);
  page.close();
});
test('Excel: 확인 창(C1) 뒤 진행(C2) 시 저장소 품목이 바뀌었으면 파일을 만들지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  assert.ok(await waitFor(() => page.$('exportDialog').open));
  storage.data.draft.items[0].totalPrice = 9900;
  page.click(page.$('exportAnyway'));
  await sleep(80);
  assert.equal(page.calls.files.length, 0, 'C1/C2 불일치인데 파일 생성');
  assert.ok(page.calls.alert.some(text => /바뀌/.test(text) && /Excel/.test(text)), page.calls.alert.join('|'));
  page.close();
});
test('Excel: C2 판독 실패도 파일을 만들지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  assert.ok(await waitFor(() => page.$('exportDialog').open));
  const get = page.window.chrome.storage.local.get;
  page.window.chrome.storage.local.get = async key => { if (key === null) throw new Error('IO error'); return get(key); };
  page.click(page.$('exportAnyway'));
  await sleep(80);
  assert.equal(page.calls.files.length, 0);
  page.close();
});
test('Excel: 정상 내보내기 결과는 기존과 같다(확인 창 경유·직접)', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  assert.ok(await waitFor(() => page.$('exportDialog').open));
  page.click(page.$('exportAnyway'));
  assert.ok(await waitFor(() => page.calls.files.length === 1), page.calls.alert.join('|'));
  assert.deepEqual(page.calls.files[0].rows, [['내용', '규격', '단위', '수량', '예상단가'], ['보드마카', 'EA', '', 1, 8900], ['풀', 'EA', '', 2, 3000]]);
  page.close();
});

// ==== Codex b21033c 지적: Excel canonical 판독 실패는 느슨한 대체 없이 차단(fail-closed) =========================
test('M-D-4: 저장된 품목에 canonical 로 판독할 수 없는 값(짝 없는 서로게이트)이 있으면 Excel 을 만들지 않는다', async () => {
  const storage = createStorage(seedDraft([{ id: 'p1', name: '깨진\uD800이름', option: 'EA', quantity: 1, totalPrice: 1000, source: '직접 추가' }]));
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  await sleep(150);
  assert.equal(page.calls.files.length, 0, 'canonical 판독 실패인데 Excel 생성');
  assert.ok(page.calls.alert.some(text => /판독하지 못해|Excel/.test(text)), page.calls.alert.join('|'));
});
