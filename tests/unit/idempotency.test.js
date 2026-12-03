// P1-R4 R10-3 / R10-4 / 큐 — 장기 멱등성, 충돌 해결 기록 영속성, 같은 시각 요청, 실패 격리.
// 실제 background.js(coordinator) 와 store.js 를 구동하고 최종 draft·요청 키·완료 기록·충돌·백업을 확인한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openPopup, openEditor, extraction, product, seedDraft, P1_ITEMS, sleep, waitFor } = require('./helpers/editor-page');

const names = storage => (storage.data.draft?.items || []).map(item => item.name);
const opKeys = storage => storage.keys('draftOp:');
const rejectedKeys = storage => storage.keys('draftOpRejected:');
const conflictKeys = storage => storage.keys('draftConflict:');
const backupEntries = storage => Object.fromEntries(storage.keys('draftBackup:').map(key => [key, storage.data[key]]));
const process = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
const rid = (ms, tag) => `r1-${ms.toString(36)}-${tag}`;
// 서로 영향 없는 요청 n 건을 저장소에 직접 쌓는다 (빈 patch)
function addFillers(storage, n, startMs) {
  for (let i = 0; i < n; i++) {
    const id = rid(startMs + i, `fill${i}`);
    storage.data[`draftOp:${id}`] = { type: 'patch', source: 'test', requestId: id, createdAt: new Date(startMs + i).toISOString(), baseSeq: 0, changes: [] };
  }
}
// H-SP-1 잔여(2026-12-03): 격리된 요청의 원문 pending 은 남는다 — keep 에 든 key 만 남을 때까지 기다린다.
async function drainExcept(storage, keep, timeout = 60000) {
  await process(storage);
  const expected = [...keep].sort();
  assert.ok(await waitFor(() => JSON.stringify([...opKeys(storage)].sort()) === JSON.stringify(expected), timeout), `대기 요청 ${JSON.stringify(opKeys(storage))}`);
}
async function drain(storage, timeout = 60000) {
  await process(storage);
  assert.ok(await waitFor(() => opKeys(storage).length === 0, timeout), `처리되지 않은 요청 ${opKeys(storage).length}건`);
}
async function client(storage) {
  const page = await openPopup(storage, extraction('G마켓', []));
  return page.window.DraftStore;
}
// 처음 제출한 요청이 다른 처리 회차에서 먼저 적용되면 'duplicate' 로 응답될 수 있다(둘 다 반영 확인).
const assertSaved = result => assert.ok(['applied', 'duplicate'].includes(result.status), `반영되지 않음: ${result.status}`);
const revOf = (storage, id) => storage.data.draft.revs?.[id] ?? 0;
const findId = (storage, name) => storage.data.draft.items.find(item => item.name === name)?.id;

// 요청 A 로 상품 추가 → 삭제, 해결된 충돌 1건(백업)과 미해결 충돌 1건을 만든다.
async function prepare() {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await client(storage);
  const opA = { type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, requestId: DS.newRequestId(), items: [product('revive', '부활하면 안 되는 상품', '직접 추가')] };
  assertSaved(await DS.submit(opA));
  const id = findId(storage, '부활하면 안 되는 상품');
  assertSaved(await DS.submit({ type: 'patch', source: 'editor', changes: [{ id, item: null, baseRev: revOf(storage, id) }] }));
  assert.ok(!names(storage).includes('부활하면 안 되는 상품'));
  // 충돌 2건: p2, p1 을 같은 기준 버전에서 두 번씩 수정
  const p2 = storage.data.draft.items.find(item => item.id === 'p2');
  const p1 = storage.data.draft.items.find(item => item.id === 'p1');
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...p2, name: '풀 X' }, baseRev: 0 }] });
  const c1 = await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...p2, name: '풀 Y' }, baseRev: 0 }] });
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p1', item: { ...p1, name: '보드마카 X' }, baseRev: 0 }] });
  const c2 = await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p1', item: { ...p1, name: '보드마카 Y' }, baseRev: 0 }] });
  assert.equal(conflictKeys(storage).length, 2);
  const resolveOp = { type: 'resolve', source: 'editor', conflictId: c1.requestId, choices: { p2: 'incoming' }, requestId: DS.newRequestId() };
  assertSaved(await DS.submit(resolveOp));
  assert.equal(storage.data.draft.items.find(item => item.id === 'p2').name, '풀 Y');
  assert.equal(conflictKeys(storage).length, 1);
  return { storage, DS, opA, resolveOp, unresolvedId: c2.requestId, backups: backupEntries(storage) };
}

// ---- R10-3: 장기 멱등성 ---------------------------------------------------------------
for (const n of [300, 301, 1000, 1200]) {
  test(`R10-3: 요청 ${n}건 처리 후 같은 requestId 를 다시 보내도 삭제한 상품이 부활하지 않고 충돌·백업이 보존된다`, async () => {
    const { storage, DS, opA, unresolvedId, backups } = await prepare();
    addFillers(storage, n, Date.now() + 1);
    await drain(storage);
    const again = await DS.submit({ ...opA });
    assert.notEqual(again.status, 'applied', `재적용됨 (${again.status})`);
    // HEAD N-2b RB-4: import 재전송인데 opResults(최근 100)가 정리돼 검증된 상세가 없으면(S3·보류 여부 불명) 성공 대신 unverified — 이전 허용값 duplicate·rejected
    // 검토 반영(2026-12-03): 허용 목록을 n 별 실측 결과로 고정 — duplicate(성공) 재발을 회귀로 잡는다. n<1000: opResults 정리 뒤 import 상세 없음 → error·unverified(RB-4), n≥1000: 완료 기록 prune → 만료 격리 rejected.
    if (n < 1000) { assert.equal(again.status, 'error', again.status); assert.equal(again.unverified, true); }
    else assert.equal(again.status, 'rejected', again.status);
    assert.ok(!names(storage).includes('부활하면 안 되는 상품'), '삭제한 상품 부활');
    assert.deepEqual(backupEntries(storage), backups, '백업 변경');
    assert.deepEqual(conflictKeys(storage), [`draftConflict:${unresolvedId}`], '미해결 충돌 기록 손상');
    assert.equal(storage.data.draft.items.find(item => item.id === 'p2').name, '풀 Y');
    if (again.status === 'rejected') assert.ok(rejectedKeys(storage).length >= 1, '보관(격리) 기록 없음');
    const doneCount = Object.keys(storage.data.draft.done || {}).length;
    // P-8 조건 ② rejection writer(cond3:48·54 P3, 2026-12-03): 이전 기대 만료 import 는 격리 rejected(kind expired)·완료 기록 ≤ 1000
    //  → request-expired rejection 이 done[rejectionId] 1건을 계약대로 더 쓴다(K1~K5 prune 보호 대상). 그 1건을 뺀 완료 기록은 여전히 ≤ 1000,
    //  done[sourceRequestId](prune 됨)는 되살리지 않는다.
    let rejectionEntries = 0;
    if (n >= 1000) {
      assert.equal(again.code, 'request-expired');
      assert.equal(again.sourceRequestId, opA.requestId);
      assert.equal(storage.data.draft.done[again.rejectionId]?.rv, 'import-reject:v1', 'rejection 완료 기록 없음');
      assert.equal(storage.data.draft.done[opA.requestId], undefined, 'prune 된 원 요청 완료 기록을 되살림');
      assert.deepEqual(opKeys(storage), [], 'rejection 확인 뒤 pending 정리 안 됨');
      rejectionEntries = 1;
    }
    assert.ok(doneCount - rejectionEntries <= 1000, `완료 기록이 무한히 늘어남 (${doneCount})`);
  });
}

test('R10-3: 같은 requestId 로 내용이 다른 요청을 다시 보내면 적용하지 않고 보관하며 성공으로 표시하지 않는다', async () => {
  const { storage, DS, opA } = await prepare();
  const result = await DS.submit({ ...opA, items: [product('other', '다른 내용 상품', '직접 추가')] });
  assert.equal(result.status, 'rejected');
  assert.ok(!names(storage).includes('다른 내용 상품'));
  assert.ok(rejectedKeys(storage).length >= 1);
});

test('R10-3: 적용 후 요청 키 삭제가 계속 실패해도(정리 실패) 완료 기록을 지우지 않아 재적용되지 않고, 큐는 막히지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await client(storage);
  const opA = { type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, requestId: DS.newRequestId(), items: [product('revive', '부활하면 안 되는 상품', '직접 추가')] };
  storage.failRemove = key => key === `draftOp:${opA.requestId}`;
  assertSaved(await DS.submit(opA));
  assert.deepEqual(opKeys(storage), [`draftOp:${opA.requestId}`], '정리 실패 재현');
  const id = findId(storage, '부활하면 안 되는 상품');
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id, item: null, baseRev: revOf(storage, id) }] });
  addFillers(storage, 1200, Date.now() + 1);
  await process(storage);
  assert.ok(await waitFor(() => opKeys(storage).length === 1, 60000), '정리 실패 요청 외 다른 요청이 막힘');
  assert.ok(!names(storage).includes('부활하면 안 되는 상품'), '정리되지 않은 요청이 재적용됨');
  assert.ok(storage.data.draft.done[opA.requestId], '요청 키가 남아 있는데 완료 기록을 지움');
  storage.failRemove = null;
  await drain(storage);
  assert.ok(!names(storage).includes('부활하면 안 되는 상품'));
});

test('R10-3: worker 가 적용 직후 중단되고 재시작한 뒤 많은 요청이 처리돼도 재적용되지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await client(storage);
  const worker = storage.ensureWorker();
  await sleep(20);
  const opA = { type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, requestId: DS.newRequestId(), items: [product('revive', '중단 직후 상품', '직접 추가')] };
  storage.afterSet = value => { if (value.draft && worker.alive) { storage.afterSet = null; worker.kill(); } };
  await DS.submit(opA);
  assert.ok(names(storage).includes('중단 직후 상품'));
  assert.equal(opKeys(storage).length, 1);
  storage.ensureWorker();
  await waitFor(() => opKeys(storage).length === 0);
  const id = findId(storage, '중단 직후 상품');
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id, item: null, baseRev: revOf(storage, id) }] });
  addFillers(storage, 1100, Date.now() + 1);
  await drain(storage);
  const again = await DS.submit({ ...opA });
  assert.notEqual(again.status, 'applied');
  assert.ok(!names(storage).includes('중단 직후 상품'));
});

test('R10-3: 오래된(만료 경계 이전) 요청과 신규 요청이 함께 발견되면 신규만 적용하고 오래된 요청은 보관·안내한다', async () => {
  const { storage, DS } = await prepare();
  const base = Date.now() + 1000;
  addFillers(storage, 1100, base);
  await drain(storage);
  const watermark = storage.data.draft.doneWatermark;
  assert.ok(Number.isFinite(watermark) && watermark > 0, '만료 경계(watermark) 없음');
  const oldId = rid(watermark - 5, 'old');
  const newId = DS.newRequestId();
  storage.data[`draftOp:${oldId}`] = { type: 'import', source: 'popup', requestId: oldId, createdAt: new Date(watermark - 5).toISOString(), mall: '직접 추가', baseSeq: 0, items: [product('o1', '오래된 요청 상품', '직접 추가')] };
  storage.data[`draftOp:${newId}`] = { type: 'import', source: 'popup', requestId: newId, createdAt: new Date().toISOString(), mall: '11번가', baseSeq: storage.data.draft.seq, items: [product('n1', '신규 요청 상품', '11번가')] };
  // H-SP-1 잔여(2026-12-03): 만료 import 는 조건 ② rejection writer 전까지 멱등 격리 + 원문 pending 보존 — 이전 기대(pending 0건)
  // P-8 조건 ② rejection writer(cond3:54 P3, 2026-12-03): 이전 기대 oldId pending 보존·격리 kind expired → request-expired rejection:
  //  원문을 격리(kind request-expired)로 먼저 보존하고 rejection W2 readback 뒤에만 pending 정리(대기 0건), done[oldId] 는 만들지 않는다.
  const oldRaw = JSON.parse(JSON.stringify(storage.data[`draftOp:${oldId}`]));
  await drainExcept(storage, []);
  assert.ok(names(storage).includes('신규 요청 상품'));
  assert.ok(!names(storage).includes('오래된 요청 상품'), '처리 여부를 증명할 수 없는 오래된 요청을 신규로 추정해 적용');
  const quarantined = rejectedKeys(storage).map(key => storage.data[key]).filter(entry => entry.op.requestId === oldId);
  assert.equal(quarantined.length, 1, '오래된 요청 원문 보관 1건이 아님');
  assert.equal(quarantined[0].kind, 'request-expired');
  assert.deepEqual(JSON.parse(JSON.stringify(quarantined[0].op)), oldRaw, '보관 원문 불일치');
  assert.equal(storage.data.draft.done[oldId], undefined, '만료 요청의 done[sourceRequestId] 생성');
  const status = storage.data.draft.importStatus['(unknown)'];
  assert.equal(status?.code, 'request-expired');
  assert.equal(status.sourceRequestId, oldId);
  assert.equal((await DS.queueStatus()).quarantined >= 1, true, '보관 요청 건수 안내 없음');
});

test('R10-3: draft 저장 실패 후 같은 요청을 중복 재시도해도 한 번만 적용된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await client(storage);
  let failures = 1;
  storage.failWhen = value => Boolean(value.draft) && failures-- > 0;
  const op = { type: 'import', source: 'popup', mall: '직접 추가', baseSeq: 0, requestId: DS.newRequestId(), items: [product('x', '재시도 상품', '직접 추가')] };
  await Promise.all([DS.submit({ ...op }), DS.submit({ ...op }), DS.submit({ ...op })]);
  assert.equal(names(storage).filter(name => name === '재시도 상품').length, 1);
});

// ---- R10-4: 충돌 해결 기록 영속성 ------------------------------------------------------
test('R10-4: 충돌 해결 후 100건 넘게 처리한 뒤 같은 해결 요청이 다시 발견돼도 충돌을 되살리거나 백업을 덮어쓰지 않는다', async () => {
  const { storage, resolveOp, backups, unresolvedId } = await prepare();
  addFillers(storage, 150, Date.now() + 1);
  await drain(storage);
  storage.data[`draftOp:${resolveOp.requestId}`] = { ...resolveOp, createdAt: new Date().toISOString() };
  await drain(storage);
  assert.deepEqual(conflictKeys(storage), [`draftConflict:${unresolvedId}`]);
  assert.deepEqual(backupEntries(storage), backups);
  assert.equal(storage.data.draft.items.find(item => item.id === 'p2').name, '풀 Y');
});

test('R10-4 (Codex 반례): 해결 시 충돌 키 정리에 실패한 뒤 100건 넘게 처리되고 해결 요청이 다시 발견돼도 잔여 충돌 키를 정리한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await client(storage);
  const p2 = storage.data.draft.items.find(item => item.id === 'p2');
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...p2, name: '풀 X' }, baseRev: 0 }] });
  const c1 = await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...p2, name: '풀 Y' }, baseRev: 0 }] });
  const conflictKey = `draftConflict:${c1.requestId}`;
  const resolveOp = { type: 'resolve', source: 'editor', conflictId: c1.requestId, choices: { p2: 'incoming' }, requestId: DS.newRequestId() };
  const record = storage.data[conflictKey];
  assertSaved(await DS.submit(resolveOp));
  const backups = backupEntries(storage);
  addFillers(storage, 150, Date.now() + 1);
  await drain(storage);
  // 해결은 완료(draft 반영)됐지만 충돌 키·요청 키 정리가 실패해 남은 상태를 만든다(결과 캐시는 100건 한도로 밀려남).
  storage.data[conflictKey] = record;
  storage.data[`draftOp:${resolveOp.requestId}`] = { ...resolveOp, createdAt: new Date().toISOString() };
  await drain(storage);
  assert.equal(storage.data[conflictKey], undefined, '해결 완료 충돌 키가 남음');
  assert.equal((await DS.listConflicts()).length, 0);
  assert.deepEqual(backupEntries(storage), backups, '백업 덮어쓰기');
  assert.equal(storage.data.draft.items.find(item => item.id === 'p2').name, '풀 Y');
});

test('R10-4: 해결 후 충돌 키·요청 키 삭제가 실패해도 해결 완료 기록으로 미해결 충돌에서 제외하고, 나중에 안전하게 정리한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await client(storage);
  const p2 = storage.data.draft.items.find(item => item.id === 'p2');
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...p2, name: '풀 X' }, baseRev: 0 }] });
  const c1 = await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...p2, name: '풀 Y' }, baseRev: 0 }] });
  const conflictKey = `draftConflict:${c1.requestId}`;
  storage.failRemove = key => key === conflictKey || key.startsWith('draftOp:');
  const resolved = await DS.submit({ type: 'resolve', source: 'editor', conflictId: c1.requestId, choices: { p2: 'current' } });
  assertSaved(resolved);
  assert.ok(storage.data[conflictKey], '정리 실패 재현(충돌 키 잔존)');
  assert.equal((await DS.listConflicts()).length, 0, '해결 완료된 충돌을 미해결로 표시');
  storage.failRemove = null;
  await drain(storage);
  assert.equal(storage.data[conflictKey], undefined, '잔여 충돌 키 정리 안 됨');
  assert.equal(Object.keys(backupEntries(storage)).length, 1);
});

test('R10-4: 해결 완료 증거가 없는 충돌 키는 기록이 남아 있는 한 지우지 않는다', async () => {
  const storage = createStorage({
    ...seedDraft(P1_ITEMS()),
    'draftConflict:orphan': { id: 'orphan', createdAt: '2026-11-14T00:00:00.000Z', source: 'editor', requestId: 'orphan', opType: 'patch', items: [{ itemId: 'p2', kind: 'both-modified', incoming: { ...P1_ITEMS()[2], name: '보존된 값' }, current: P1_ITEMS()[2], currentRev: 0 }] }
  });
  const DS = await client(storage);
  addFillers(storage, 120, Date.now() + 1);
  await drain(storage);
  assert.ok(storage.data['draftConflict:orphan'], '증거 없이 충돌 기록 삭제');
  assert.equal((await DS.listConflicts()).length, 1);
});

test('R10-4: 해결 직후 worker 가 중단돼도 재시작 후 충돌을 다시 만들지 않고 정리하며 백업은 1건만 남는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await client(storage);
  const p2 = storage.data.draft.items.find(item => item.id === 'p2');
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...p2, name: '풀 X' }, baseRev: 0 }] });
  const c1 = await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...p2, name: '풀 Y' }, baseRev: 0 }] });
  const worker = storage.ensureWorker();
  storage.afterSet = value => { if (value.draft && worker.alive) { storage.afterSet = null; worker.kill(); } };
  DS.submit({ type: 'resolve', source: 'editor', conflictId: c1.requestId, choices: { p2: 'incoming' } }).catch(() => {});
  await waitFor(() => !worker.alive);
  storage.ensureWorker();
  await waitFor(() => opKeys(storage).length === 0 && conflictKeys(storage).length === 0);
  assert.deepEqual(conflictKeys(storage), []);
  assert.equal(Object.keys(backupEntries(storage)).length, 1);
  assert.equal(storage.data.draft.items.find(item => item.id === 'p2').name, '풀 Y');
  addFillers(storage, 1100, Date.now() + 1);
  await drain(storage);
  assert.deepEqual(conflictKeys(storage), []);
  assert.equal(Object.keys(backupEntries(storage)).length, 1);
});

test('R10-4: 오래된 백업은 많은 요청 처리 후에도 보존되고, 해결된 잔여 키는 편집기 Excel 을 막지 않지만 미해결 충돌은 막는다', async () => {
  const { storage, backups } = await prepare();
  addFillers(storage, 1100, Date.now() + 1);
  await drain(storage);
  assert.deepEqual(backupEntries(storage), backups);
  const editor = await openEditor(storage);
  editor.click(editor.$('conflictLater'));
  editor.click(editor.$('exportBtn'));
  await sleep(60);
  assert.equal(editor.calls.files.length, 0, '미해결 충돌이 남았는데 Excel 생성');
  assert.match(editor.calls.alert.join('\n'), /1건/);
});

// ---- 큐: 같은 생성 시각, 실패 격리, 정체 안내 -----------------------------------------
for (const order of [['aaa', 'zzz'], ['zzz', 'aaa']]) {
  test(`큐: 같은 생성 시각의 두 요청(${order.join('→')} 정렬)이 같은 품목을 고쳐도 한쪽은 적용, 다른 쪽은 충돌로 보존된다`, async () => {
    const storage = createStorage(seedDraft(P1_ITEMS()));
    const p2 = P1_ITEMS()[2];
    const t = Date.now() + 5000;
    for (const [tag, name] of [[order[0], '첫 이름'], [order[1], '둘째 이름']]) {
      const id = rid(t, tag);
      storage.data[`draftOp:${id}`] = { type: 'patch', source: 'editor', requestId: id, createdAt: new Date(t).toISOString(), baseSeq: 0, changes: [{ id: 'p2', item: { ...p2, name }, baseRev: 0 }] };
    }
    await drain(storage);
    const current = storage.data.draft.items.find(item => item.id === 'p2').name;
    const preserved = conflictKeys(storage).map(key => storage.data[key].items[0].incoming.name);
    assert.deepEqual([current, ...preserved].sort(), ['둘째 이름', '첫 이름'].sort(), '같은 시각 요청 중 한쪽 값 소실');
  });
}

test('큐: 요청 자체의 영구 오류는 그 요청만 격리(보관)하고 뒤 요청은 계속 처리하며 원인을 안내한다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await client(storage);
  const t = Date.now() + 1000;
  storage.data[`draftOp:${rid(t, 'bad')}`] = { type: 'patch', source: 'editor', requestId: rid(t, 'bad'), createdAt: new Date(t).toISOString(), changes: [null] };
  storage.data[`draftOp:${rid(t + 1, 'good')}`] = { type: 'import', source: 'popup', requestId: rid(t + 1, 'good'), createdAt: new Date(t + 1).toISOString(), mall: '직접 추가', baseSeq: 0, items: [product('g', '뒤 요청 상품', '직접 추가')] };
  // H-SP-1 잔여(2026-12-03): 영구 오류 요청은 멱등 격리 + pending 보존(격리가 pending 보존을 대체하지 않음) — 이전 기대(pending 0건)
  await drainExcept(storage, [`draftOp:${rid(t, 'bad')}`]);
  assert.ok(names(storage).includes('뒤 요청 상품'), '영구 오류 요청이 뒤 요청을 막음');
  const quarantined = rejectedKeys(storage).map(key => storage.data[key]);
  assert.equal(quarantined.length, 1);
  assert.equal(quarantined[0].kind, 'error');
  assert.ok(quarantined[0].reason);
  const status = await DS.queueStatus();
  assert.equal(status.quarantined, 1);
});

test('큐: 저장소 용량 부족이 계속되면 뒤 요청을 강제로 진행하지 않고 대기·원인을 안내하며, 복구 후 다시 시도로 순서대로 적용된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const editor = await openEditor(storage);
  const DS = editor.window.DraftStore;
  storage.failWhen = value => Boolean(value.draft);
  const t = Date.now() + 1000;
  for (const [i, name] of [[0, '첫 대기 상품'], [1, '둘째 대기 상품']]) {
    const id = rid(t + i, `q${i}`);
    storage.data[`draftOp:${id}`] = { type: 'import', source: 'popup', requestId: id, createdAt: new Date(t + i).toISOString(), mall: '직접 추가', baseSeq: 0, items: [product(`q${i}`, name, '직접 추가')] };
  }
  await process(storage);
  assert.ok(await waitFor(async () => (await DS.queueStatus()).state === 'blocked', 15000), '정체 상태 안내 없음');
  const status = await DS.queueStatus();
  assert.equal(status.pending, 2);
  assert.match(status.reason, /공간|QUOTA|저장/);
  assert.ok(!names(storage).includes('둘째 대기 상품'), '앞 요청이 실패했는데 뒤 요청을 진행');
  await waitFor(() => editor.$('queueNotice').hidden === false);
  assert.equal(editor.$('queueNotice').hidden, false);
  assert.match(editor.$('queueNotice').textContent, /대기|2건/);
  storage.failWhen = null;
  editor.click(editor.$('queueRetry'));
  assert.ok(await waitFor(() => opKeys(storage).length === 0, 15000));
  assert.deepEqual(names(storage).filter(name => /대기 상품/.test(name)), ['첫 대기 상품', '둘째 대기 상품']);
  assert.ok(await waitFor(() => editor.$('queueNotice').hidden === true, 3000), '복구 후 안내가 사라지지 않음');
});
