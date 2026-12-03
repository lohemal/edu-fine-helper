// P-8 조건 ② E4(import-quarantine-source-discard)·Q3(incomplete-confirmed Excel 2차 승인) — 사용자 승인 2026-12-03 "D 최종 보완 및 출시 검증 단계 진입".
//  근거: cond2 최종 계약 문구 4(E4: 16KB 초과·저장 한도로 이동 못 함 + storage-record:v1 digest 계산 가능, 최신 snapshot full sourceKey·현재 raw digest
//   모두 일치 시 한 draft set 에서 source 삭제·감사 warning·done 증거, 불일치 stale·효과 0, digest 불가 원소는 직접 폐기 금지)·문구 5(Q3 기존 별도 재승인 분기)·
//   문구 6(recovery-only dispatcher 5 op), E4 최소안 7항목(docs/p8-recovered/e4-minimal-proposal.md, 승인), storage-design §14-3-9·§14-5(Q3 2차 승인:
//   매 시도 재고지·그 시도 1회 승인·변경 시 무효, S1/S2 등 다른 차단이 있으면 묻지 않고 차단).
//  합성 데이터만 사용한다. 한계: 실제 Chrome 이 아닌 vm·jsdom 모의.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openEditor, seedDraft, P1_ITEMS, sleep, waitFor } = require('./helpers/editor-page');

const MALL = '11번가';
const GM = 'G마켓';
const opKey = id => `draftOp:${id}`;
const processAll = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const apply = (storage, requestId) => storage.ensureWorker().deliver({ type: 'DRAFT_APPLY', requestId });
const snapshot = value => JSON.parse(JSON.stringify(value));
const U = storage => storage.ensureWorker().context.HelperUtils;
const CREATED = '2026-12-03T00:00:00.000Z';
const normalImport = (requestId, extra = {}) => ({ type: 'import', source: 'popup', mall: MALL, baseSeq: 0, requestId, createdAt: CREATED, items: [{ name: '합성 상품', quantity: 1, totalPrice: 1000 }], ...extra });
const patchOp = requestId => ({ type: 'patch', source: 'editor', requestId, createdAt: CREATED, baseSeq: 0, changes: [] });
const sdOp = (requestId, sourceKey, sourceRecordDigest) => ({ type: 'import-quarantine-source-discard', source: 'editor', requestId, createdAt: CREATED, sourceKey, sourceRecordDigest });
const EVENT = 'import-quarantine-source-discarded';
const BIG = 'a'.repeat(16378); // SRV1 인코딩 16,380 byte 초과 → 이동 후보 아님(보완 B)
// 기대 digest 는 승인된 정의(SRV1 storage-record:v1 + SHA-256, domain quarantine-source:v1, full sourceKey, 원값)로 직접 계산한다.
const expectedDigest = (storage, sourceKey, value) => { const u = U(storage); return u.srv1.digest(u.a2.realmCopy({ domain: 'quarantine-source:v1', sourceKey, value }).value); };
const audits = storage => Object.values(storage.data.draft.auditWarnings || {}).filter(entry => entry.event === EVENT);

async function storageWithStatus(importStatus, extraDraft = {}) {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  await processAll(storage);
  storage.data[opKey('r1-e4-seed')] = normalImport('r1-e4-seed', { items: [] });
  await apply(storage, 'r1-e4-seed');
  storage.data.draft.importStatus = importStatus;
  Object.assign(storage.data.draft, extraDraft);
  await processAll(storage); // 격리 이동(가능한 원소)·gate 상태 확정
  return storage;
}

// ==== E4 순수 정의 ====================================================================================
test('E4-DIGEST: sourceRecordDigest = SRV1 SHA-256(quarantine-source:v1, full sourceKey, 원값) — entry digest 와 domain 분리, 계산 불가면 ok:false', async () => {
  const storage = await storageWithStatus({});
  const u = U(storage);
  const r = snapshot(u.p8.sourceRecordDigest('size-over', BIG));
  assert.equal(r.ok, true);
  assert.equal(r.digest, expectedDigest(storage, 'size-over', BIG).digest);
  assert.notEqual(r.digest, snapshot(u.p8.sourceRecordDigest('size-over2', BIG)).digest, 'sourceKey 미결속');
  assert.notEqual(r.digest, u.srv1.digest(u.a2.realmCopy({ domain: 'quarantine-entry:v1', sourceKey: 'size-over', value: BIG }).value).digest, 'domain 미분리');
  // 시험 정정(구현 전 전제 오류): SRV1(codec 850fe4f)은 짝 없는 서로게이트를 escape 해 결정적으로 인코딩한다 — digest 불가 예는 비유한 수(NaN).
  assert.equal(snapshot(u.p8.sourceRecordDigest('bad', '\uD800' + BIG)).ok, true, '짝 없는 서로게이트는 SRV1 escape 로 계산 가능');
  assert.equal(snapshot(u.p8.sourceRecordDigest('bad', [NaN, BIG])).ok, false, '비유한 수인데 digest 계산');
  assert.equal(snapshot(u.p8.sourceRecordDigest('', BIG)).ok, false, '빈 sourceKey');
});
test('E4-AUDIT: A2 audit event 허용 목록에 import-quarantine-source-discarded — subjectId = 비어 있지 않은 full sourceKey, subjectDigest = digest', async () => {
  const storage = await storageWithStatus({});
  const u = U(storage);
  const digest = snapshot(u.p8.sourceRecordDigest('size-over', BIG)).digest;
  const built = snapshot(u.a2.buildAudit(EVENT, 'size-over', digest, 5));
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.equal(u.a2.auditEntryValid(built.entry.auditId, built.entry), true);
  assert.equal(snapshot(u.a2.buildAudit(EVENT, 'size-over', digest, 99)).entry.auditId, built.entry.auditId, 'at 이 auditId 에 들어감(R2 멱등 깨짐)');
  assert.equal(snapshot(u.a2.buildAudit(EVENT, '', digest, 5)).ok, false, '빈 subjectId');
  assert.equal(snapshot(u.a2.buildAudit(EVENT, 'size-over', 'nope', 5)).ok, false, 'digest 형식');
});
test('E4-ELIGIBLE: 16KB 초과 + digest 계산 가능 무효 원소만 대상 — 이동 가능(≤16KB)·상한 초과분·유효 원소·digest 불가는 대상 아님', async () => {
  const small = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${String(i).padStart(2, '0')}`, i]));
  const storage = await storageWithStatus({ ...small, 'size-over': BIG, 'bad-text': '\uD800' + BIG, [MALL]: { state: 'incomplete', requestId: 'r1-e4-v001', seq: 1, itemEffect: 0 } });
  const u = U(storage);
  const draft = snapshot(storage.data.draft);
  assert.ok(draft.importStatus.k20, '전제: 상한(20) 초과분이 원위치');
  const check = key => snapshot(u.p8.sourceDiscardCheck(draft, key));
  assert.equal(check('size-over').ok, true);
  assert.equal(check('size-over').digest, expectedDigest(storage, 'size-over', BIG).digest);
  assert.equal(check('k20').ok, false, '상한 초과분(≤16KB)은 대상 아님');
  // 시험 정정: 짝 없는 서로게이트 원소는 SRV1 escape 로 digest 계산 가능 → 대상. digest 불가 원소(비유한 수 — 저장소 JSON 에는 남지 않아 판정 함수에 직접 주입)는 대상 아님.
  assert.equal(check('bad-text').ok, true, '짝 없는 서로게이트 원소(16KB 초과)는 대상');
  const injected = snapshot(storage.data.draft);
  injected.importStatus['bad-num'] = [NaN, BIG];
  assert.equal(snapshot(u.p8.sourceDiscardCheck(injected, 'bad-num')).ok, false, 'digest 불가 원소는 대상 아님');
  assert.equal(check(MALL).ok, false, '유효 원소는 대상 아님');
  assert.equal(check('absent').ok, false);
});

// ==== E4 조정자 =======================================================================================
test('E4-APPLY: 정확 token 이면 한 draft set 에서 source 삭제·E4 audit·hv2 done, 다른 기록 보존, 이후 일반 요청 gate 해제', async () => {
  const storage = await storageWithStatus({ 'size-over': BIG, zeta: 1 });
  const before = snapshot(storage.data.draft);
  assert.ok(before.importStatus['size-over'], '전제: 원위치');
  const quarantine = snapshot(before.importStatusQuarantine);
  const digest = expectedDigest(storage, 'size-over', BIG).digest;
  const op = sdOp('r1-e4-a001', 'size-over', digest);
  const patch = patchOp('r1-e4-p001');
  storage.data[opKey(op.requestId)] = op;
  storage.data[opKey(patch.requestId)] = patch;
  const draftSets = storage.writes.length;
  const result = (await apply(storage, op.requestId)).result;
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const draft = storage.data.draft;
  assert.equal(Object.prototype.hasOwnProperty.call(draft.importStatus, 'size-over'), false, 'source 가 남음');
  assert.deepEqual(snapshot(draft.importStatusQuarantine), quarantine, '격리 저장소가 바뀜');
  const [audit] = audits(storage);
  assert.ok(audit, 'E4 audit 없음');
  assert.equal(audit.subjectId, 'size-over');
  assert.equal(audit.subjectDigest, digest);
  assert.deepEqual(Object.keys(draft.done[op.requestId]).sort(), ['h', 'hv', 's', 't'], '새 done 필드');
  assert.equal(draft.done[op.requestId].s, 'applied');
  const effect = storage.writes.slice(draftSets).find(value => Object.prototype.hasOwnProperty.call(value, 'draft') && !Object.prototype.hasOwnProperty.call(value.draft.importStatus || {}, 'size-over'));
  assert.ok(effect && effect.draft.done?.[op.requestId] && Object.values(effect.draft.auditWarnings || {}).some(e => e.event === EVENT), 'source 삭제·audit·done 이 한 draft set 이 아님');
  assert.deepEqual(storage.keys(opKey(op.requestId)), [], 'pending 이 남음');
  await processAll(storage);
  assert.equal(storage.data.draft.done[patch.requestId]?.s, 'applied', 'gate 해제 뒤 일반 요청이 처리되지 않음');
});
test('E4-STALE: digest 불일치·source 부재·처리 전 값 변경 → stale-version, 효과 0(source·audit 무변경)', async () => {
  for (const [label, prepare] of [
    ['digest', (storage, digest) => sdOp('r1-e4-s001', 'size-over', 's256:' + 'A'.repeat(43))],
    ['absent', (storage, digest) => sdOp('r1-e4-s002', 'size-over-x', digest)],
    ['changed', (storage, digest) => { storage.data.draft.importStatus['size-over'] = BIG + 'b'; return sdOp('r1-e4-s003', 'size-over', digest); }]
  ]) {
    const storage = await storageWithStatus({ 'size-over': BIG });
    const digest = expectedDigest(storage, 'size-over', BIG).digest;
    const op = prepare(storage, digest);
    const status = snapshot(storage.data.draft.importStatus);
    storage.data[opKey(op.requestId)] = op;
    const result = (await apply(storage, op.requestId)).result;
    assert.equal(result.status, 'stale', `${label}: ${JSON.stringify(result)}`);
    assert.equal(result.code, 'stale-version', label);
    assert.deepEqual(snapshot(storage.data.draft.importStatus), status, `${label}: source 변경`);
    assert.equal(audits(storage).length, 0, `${label}: audit 기록`);
  }
});
// 시험 정정: bad-text(짝 없는 서로게이트)는 SRV1 escape 로 대상이 되므로 이 경우는 "잘못된 token" 대조로 남는다(digest 불가는 E4-ELIGIBLE 에서 주입 판정).
test('E4-INELIGIBLE: 이동 가능 원소·잘못된 token·유효 원소에 대한 요청은 효과 0(원소 보존)', async () => {
  const small = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${String(i).padStart(2, '0')}`, i]));
  const storage = await storageWithStatus({ ...small, 'bad-text': '\uD800' + BIG, [MALL]: { state: 'incomplete', requestId: 'r1-e4-v002', seq: 1, itemEffect: 0 } });
  const cases = [['k20', expectedDigest(storage, 'k20', 20).digest], ['bad-text', 's256:' + 'B'.repeat(43)], [MALL, expectedDigest(storage, MALL, snapshot(storage.data.draft.importStatus[MALL])).digest]];
  let n = 0;
  for (const [key, digest] of cases) {
    const op = sdOp(`r1-e4-i00${++n}`, key, digest);
    const value = snapshot(storage.data.draft.importStatus[key]);
    storage.data[opKey(op.requestId)] = op;
    const result = (await apply(storage, op.requestId)).result;
    assert.notEqual(result.status, 'applied', `${key}: ${JSON.stringify(result)}`);
    assert.deepEqual(snapshot(storage.data.draft.importStatus[key]), value, `${key}: 원소가 바뀜`);
  }
  assert.equal(audits(storage).length, 0);
});
test('E4-WRITE-FAIL: draft 저장 실패(quota) → 효과 0·pending 보존·done 없음, 다음 회차 재처리로 한 번만 적용', async () => {
  const storage = await storageWithStatus({ 'size-over': BIG });
  const op = sdOp('r1-e4-w001', 'size-over', expectedDigest(storage, 'size-over', BIG).digest);
  storage.data[opKey(op.requestId)] = op;
  let failed = false;
  storage.failWhen = value => { if (!failed && Object.prototype.hasOwnProperty.call(value, 'draft') && !Object.prototype.hasOwnProperty.call(value.draft.importStatus || {}, 'size-over')) { failed = true; return true; } return false; };
  const first = (await apply(storage, op.requestId)).result;
  storage.failWhen = null;
  assert.ok(failed, '전제: 효과 쓰기 실패 주입');
  assert.notEqual(first.status, 'applied', JSON.stringify(first));
  assert.ok(storage.data.draft.importStatus['size-over'], '실패했는데 source 소실');
  assert.equal(storage.data.draft.done[op.requestId], undefined);
  assert.deepEqual(storage.keys(opKey(op.requestId)), [opKey(op.requestId)], 'pending 소실');
  await processAll(storage);
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'applied');
  assert.equal(Object.prototype.hasOwnProperty.call(storage.data.draft.importStatus, 'size-over'), false);
  assert.equal(audits(storage).length, 1);
});
test('E4-RESPONSE-LOSS: 저장은 됐지만 응답이 유실돼도(쓰기 직후 오류) 재처리·같은 요청 재전송은 중복 효과·audit 없이 같은 결과', async () => {
  const storage = await storageWithStatus({ 'size-over': BIG });
  const op = sdOp('r1-e4-l001', 'size-over', expectedDigest(storage, 'size-over', BIG).digest);
  storage.data[opKey(op.requestId)] = op;
  let lost = false;
  storage.afterSet = value => { if (!lost && Object.prototype.hasOwnProperty.call(value, 'draft') && value.draft.done?.[op.requestId]) { lost = true; throw new Error('The message port closed before a response was received.'); } };
  const first = (await apply(storage, op.requestId)).result;
  storage.afterSet = null;
  assert.ok(lost, '전제: 쓰기 뒤 응답 유실 주입');
  assert.notEqual(first.status, 'applied', '확인 못 한 처리를 성공으로 응답');
  const done = snapshot(storage.data.draft.done[op.requestId]);
  await processAll(storage);
  storage.data[opKey(op.requestId)] = op; // 같은 요청 재전송
  const again = (await apply(storage, op.requestId)).result;
  assert.ok(['duplicate', 'applied'].includes(again.status), JSON.stringify(again));
  assert.deepEqual(snapshot(storage.data.draft.done[op.requestId]), done, 'done 이 바뀜');
  assert.equal(audits(storage).length, 1, 'audit 중복');
  assert.deepEqual(storage.keys(opKey(op.requestId)), []);
});
test('E4-AUDIT-CORRUPT: auditWarnings 컨테이너 손상이면 쓰지 않고 source·pending 보존', async () => {
  const storage = await storageWithStatus({ 'size-over': BIG }, { auditWarnings: ['손상'] });
  const op = sdOp('r1-e4-c001', 'size-over', expectedDigest(storage, 'size-over', BIG).digest);
  storage.data[opKey(op.requestId)] = op;
  const result = (await apply(storage, op.requestId)).result;
  assert.notEqual(result.status, 'applied', JSON.stringify(result));
  assert.ok(storage.data.draft.importStatus['size-over']);
  assert.deepEqual(snapshot(storage.data.draft.auditWarnings), ['손상']);
});
test('E4-UNRELATED-CORRUPT: 무관 컨테이너(openConflicts) 손상 회차에서도 dispatcher 가 처리하고 손상 값은 byte 그대로', async () => {
  const CORRUPT_OC = ['손상된 열린 충돌 목록', { x: 1 }];
  const storage = await storageWithStatus({ 'size-over': BIG });
  storage.data.draft.openConflicts = snapshot(CORRUPT_OC);
  const op = sdOp('r1-e4-u001', 'size-over', expectedDigest(storage, 'size-over', BIG).digest);
  storage.data[opKey(op.requestId)] = op;
  const result = (await apply(storage, op.requestId)).result;
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.equal(JSON.stringify(storage.data.draft.openConflicts), JSON.stringify(CORRUPT_OC));
  assert.equal(Object.prototype.hasOwnProperty.call(storage.data.draft.importStatus, 'size-over'), false);
});

// ==== E4 화면 ========================================================================================
async function openImportDialog(storage, options) {
  const page = await openEditor(storage, options);
  assert.ok(await waitFor(() => !page.$('importNotice')?.hidden), '가져오기 안내가 표시되지 않음');
  page.click(page.$('importOpen'));
  assert.ok(await waitFor(() => page.$('importDialog').open), '확인 창이 열리지 않음');
  return page;
}
const message = page => page.$('importMessage').textContent;
const draftOpWrites = storage => storage.writes.filter(value => Object.keys(value).some(key => key.startsWith('draftOp:'))).length;
test('E4-UI: 대상 원소에만 [원본 직접 폐기] — 영향 설명·별도 2차 확인 뒤 제출, 새 판독에서 source 삭제·audit 확인 시에만 성공', async () => {
  const small = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${String(i).padStart(2, '0')}`, i]));
  const storage = await storageWithStatus({ ...small, 'size-over': BIG });
  const page = await openImportDialog(storage);
  const section = page.$('importBody').querySelector('[data-section="unmoved"]');
  assert.ok(section);
  const buttons = [...section.querySelectorAll('button[data-action="sdiscard"]')];
  assert.deepEqual(buttons.map(button => button.dataset.key), ['size-over'], '대상 아닌 원소(k20)에 버튼');
  assert.match(section.textContent, /k20/);
  page.click(buttons[0]);
  assert.ok(await waitFor(() => /원본을 폐기했습니다/.test(message(page)), 4000), message(page));
  assert.equal(page.calls.confirm.length, 2, '확인이 두 번이 아님');
  assert.match(page.calls.confirm[1], /되돌릴 수 없/);
  assert.match(page.calls.confirm[1], /백업/);
  assert.equal(Object.prototype.hasOwnProperty.call(storage.data.draft.importStatus, 'size-over'), false);
  assert.equal(audits(storage).length, 1);
  assert.ok(storage.data.draft.importStatus.k20, '다른 원소가 지워짐');
  page.close();
});
test('E4-UI: 두 번째 확인을 취소하면 요청을 보내지 않고, 표시 뒤 값이 바뀌면(token 재검증) 보내지 않는다', async () => {
  const storage = await storageWithStatus({ 'size-over': BIG });
  let n = 0;
  const page = await openImportDialog(storage, { confirmAnswer: () => (++n % 2 === 1) });
  const writes = draftOpWrites(storage);
  page.click(page.$('importBody').querySelector('button[data-action="sdiscard"]'));
  await sleep(150);
  assert.equal(draftOpWrites(storage), writes, '2차 확인 취소인데 제출');
  page.window.confirm = msg => { page.calls.confirm.push(String(msg)); return true; };
  storage.data.draft.importStatus['size-over'] = BIG + 'z';
  page.click(page.$('importBody').querySelector('button[data-action="sdiscard"]'));
  assert.ok(await waitFor(() => message(page) !== '', 4000));
  assert.match(message(page), /바뀌/);
  assert.equal(draftOpWrites(storage), writes, '값이 바뀌었는데 제출');
  assert.equal(storage.data.draft.importStatus['size-over'], BIG + 'z');
  page.close();
});

// ==== Q3: incomplete-confirmed Excel 2차 승인 ===========================================================
const NO_WARN_ITEMS = () => P1_ITEMS().filter(item => !item.shipping);
const icElement = (requestId = 'r1-q3-ic01', seq = 1) => ({ state: 'incomplete-confirmed', requestId, seq, itemEffect: 0 });
function q3Storage(importStatus = { [GM]: icElement() }, items = NO_WARN_ITEMS()) {
  const seed = seedDraft(items);
  seed.draft.importStatus = importStatus;
  return createStorage(seed);
}
const asked = page => page.calls.confirm.filter(text => /일부 미확인/.test(text)).length;
test('Q3-EXCEL: incomplete-confirmed 만 있으면 Excel 시도마다 "일부 미확인" 재고지·그 1회 승인 → 파일, 다음 시도에도 다시 묻는다', async () => {
  const storage = q3Storage();
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  assert.ok(await waitFor(() => page.calls.files.length === 1, 3000), page.calls.alert.join('|'));
  assert.equal(asked(page), 1, '재고지 없음');
  await sleep(1600);
  page.click(page.$('exportBtn'));
  assert.ok(await waitFor(() => page.calls.files.length === 2, 3000), page.calls.alert.join('|'));
  assert.equal(asked(page), 2, '두 번째 시도에서 다시 묻지 않음(승인 재사용)');
  assert.equal(storage.data.draft.importStatus[GM].state, 'incomplete-confirmed', '상태가 바뀜(해제는 다음 완전 추출에서만)');
  page.close();
});
test('Q3-DECLINE: 2차 승인을 거절하면 파일 없음·저장소 무변경', async () => {
  const storage = q3Storage();
  const before = snapshot(storage.data.draft);
  const page = await openEditor(storage, { confirmAnswer: false });
  page.click(page.$('exportBtn'));
  await sleep(200);
  assert.equal(asked(page), 1);
  assert.equal(page.calls.files.length, 0);
  assert.deepEqual(snapshot(storage.data.draft.importStatus), before.importStatus);
  page.close();
});
test('Q3-OTHER-BLOCKER: 다른 차단(확인 없는 실패)이 함께 있으면 묻지 않고 차단', async () => {
  const storage = q3Storage({ [GM]: icElement(), [MALL]: { state: 'incomplete', requestId: 'r1-q3-in01', seq: 2, itemEffect: 0 } });
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  await sleep(200);
  assert.equal(asked(page), 0, '다른 차단이 있는데 2차 승인을 물음');
  assert.equal(page.calls.files.length, 0);
  assert.ok(page.calls.alert.some(text => /가져오기/.test(text) && /Excel/.test(text)), page.calls.alert.join('|'));
  page.close();
});
test('Q3-CHANGE: 승인하는 동안 목록이 바뀌면 그 시도는 파일 없음·안내, 다음 시도는 다시 묻고 최신 snapshot 으로 생성', async () => {
  const storage = q3Storage();
  let mutated = false;
  const page = await openEditor(storage, { confirmAnswer: text => {
    // 시험 정정(하네스 시점): 모의 storage.set 은 한 tick 뒤에 반영되어 동기 confirm 안에서는 "승인 창이 열린 동안 완료된 변경"이 되지 않는다 — 저장소 값을 동기로 바꾼다.
    if (/일부 미확인/.test(text) && !mutated) { mutated = true; storage.data.draft.items[0].name = '다른 창 변경'; storage.data.draft.seq += 1; }
    return true;
  } });
  page.click(page.$('exportBtn'));
  await sleep(300);
  assert.ok(mutated);
  assert.equal(page.calls.files.length, 0, '승인 뒤 변경인데 파일 생성');
  assert.ok(page.calls.alert.some(text => /바뀌/.test(text)), page.calls.alert.join('|'));
  await sleep(1600);
  page.click(page.$('exportBtn'));
  assert.ok(await waitFor(() => page.calls.files.length === 1, 3000), page.calls.alert.join('|'));
  assert.equal(asked(page), 2);
  assert.ok(JSON.stringify(page.calls.files[0].rows).includes('다른 창 변경'));
  page.close();
});
test('Q3-C2: 경고 확인 창(C1) 뒤 진행(C2) 시 incomplete-confirmed 세대가 바뀌었으면 파일 없음', async () => {
  const storage = q3Storage(undefined, P1_ITEMS());
  const page = await openEditor(storage);
  page.click(page.$('exportBtn'));
  assert.ok(await waitFor(() => page.$('exportDialog').open, 3000), page.calls.alert.join('|'));
  storage.data.draft.importStatus[GM] = icElement('r1-q3-ic02', 3);
  page.click(page.$('exportAnyway'));
  await sleep(150);
  assert.equal(page.calls.files.length, 0, '승인한 세대와 다른데 파일 생성');
  page.close();
});
test('Q3-UI: 가져오기 확인 창은 incomplete-confirmed 를 "Excel 생성 때마다 재확인" 으로 안내(미구현 문구 없음)', async () => {
  const storage = q3Storage();
  const page = await openImportDialog(storage);
  const text = page.$('importBody').textContent;
  assert.doesNotMatch(text, /미구현/);
  assert.match(text, /Excel/);
  assert.match(text, /다시 (완전히 )?가져오/);
  page.close();
});

// ==== Codex 3aeb716 High H-E4-1: 판정 뒤 실제 쓰기 직전 최신 snapshot 에서 덮을 필드가 바뀌었으면 쓰지 않는다 ===================
//  조정자 dispatcher 의 2번째 draft 판독(쓰기 직전 최신 재조회) 때 저장소를 바꾼다 — 대상 원소 값 변경 / 같은 컨테이너의 다른 원소 추가.
function changeOnNthDraftRead(storage, n, mutate) {
  const original = storage.get.bind(storage);
  let count = 0;
  storage.get = async key => { if (key === 'draft' && ++count === n) mutate(storage.data.draft); return original(key); };
  return () => { storage.get = original; return count; };
}
test('H-E4-1: 판정 뒤 쓰기 직전 대상 원본이 바뀌면(B) 삭제·audit·done 없이 실패, 다음 회차는 stale — B 보존', async () => {
  const storage = await storageWithStatus({ 'size-over': BIG });
  const op = sdOp('r1-e4-h001', 'size-over', expectedDigest(storage, 'size-over', BIG).digest);
  storage.data[opKey(op.requestId)] = op;
  const restore = changeOnNthDraftRead(storage, 2, draft => { draft.importStatus['size-over'] = BIG + 'B'; });
  const first = (await apply(storage, op.requestId)).result;
  assert.ok(restore() >= 2, '전제: 쓰기 직전 재조회 발생');
  assert.notEqual(first.status, 'applied', `최신 원본 B 를 A 의 token 으로 삭제: ${JSON.stringify(first)}`);
  assert.equal(storage.data.draft.importStatus['size-over'], BIG + 'B', '원본 B 소실');
  assert.equal(audits(storage).length, 0, '거짓 audit');
  assert.equal(storage.data.draft.done?.[op.requestId]?.s === 'applied', false, '거짓 완료');
  await processAll(storage);
  assert.equal(storage.data.draft.importStatus['size-over'], BIG + 'B');
  assert.equal(storage.data.draft.done[op.requestId]?.s, 'stale', '다음 회차 재판정이 stale 이 아님');
});
test('H-E4-1: 판정 뒤 쓰기 직전 같은 컨테이너에 다른 원소가 생기면 덮어쓰지 않는다(동시 변경 보존)', async () => {
  const storage = await storageWithStatus({ 'size-over': BIG });
  const op = sdOp('r1-e4-h002', 'size-over', expectedDigest(storage, 'size-over', BIG).digest);
  storage.data[opKey(op.requestId)] = op;
  const restore = changeOnNthDraftRead(storage, 2, draft => { draft.importStatus[MALL] = { state: 'incomplete', requestId: 'r1-e4-late-01', seq: 9, itemEffect: 0 }; });
  await apply(storage, op.requestId);
  restore();
  assert.ok(storage.data.draft.importStatus[MALL], '동시에 생긴 다른 원소가 오래된 target 으로 덮여 사라짐');
  await processAll(storage); // 최신 snapshot 으로 재판정 — token 은 여전히 맞으므로 적용, 다른 원소 보존
  assert.equal(Object.prototype.hasOwnProperty.call(storage.data.draft.importStatus, 'size-over'), false);
  assert.ok(storage.data.draft.importStatus[MALL], '재처리 뒤 다른 원소 소실');
  assert.equal(audits(storage).length, 1);
});
