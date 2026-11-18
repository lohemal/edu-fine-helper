// P1-R5 R10-4 잔존 — 충돌 해결 증거(resolved) 보관 한도를 넘긴 뒤 과거 충돌·해결 요청이 다시 나타나는 경우.
// 실제 background.js(coordinator) 로 "수정 → 충돌 → 해결" 이력 N 세트를 처리한 뒤 저장 데이터·충돌·완료 증거·Excel 차단을 확인한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage, openPopup, openEditor, extraction, seedDraft, P1_ITEMS, sleep, waitFor } = require('./helpers/editor-page');

const opKeys = storage => storage.keys('draftOp:');
const conflictKeys = storage => storage.keys('draftConflict:');
const reviewKeys = storage => storage.keys('draftConflictReview:');
const backupKeys = storage => storage.keys('draftBackup:');
const rid = (ms, tag) => `r1-${ms.toString(36)}-${tag}`;
const P2 = () => P1_ITEMS()[2];
const p2Name = storage => storage.data.draft.items.find(item => item.id === 'p2')?.name;
const process = storage => storage.ensureWorker().deliver({ type: 'DRAFT_PROCESS' });
async function drain(storage, timeout = 240000) {
  await process(storage);
  assert.ok(await waitFor(() => opKeys(storage).length === 0, timeout, 50), `처리되지 않은 요청 ${opKeys(storage).length}건`);
}
async function client(storage) {
  return (await openPopup(storage, extraction('G마켓', []))).window.DraftStore;
}
// p2 를 고치고(A) → 같은 기준 버전으로 다시 고쳐 충돌(B) → 현재 값 유지로 해결(R) 을 n 번. 요청 하나마다 seq 가 1 씩 오른다.
function writeHistory(storage, n, t0 = Date.now() - 10 * n) {
  const history = [];
  let rev = 0;
  let seq = storage.data.draft.seq || 0;
  for (let i = 0; i < n; i++) {
    const [A, B, R] = ['a', 'b', 'r'].map((tag, k) => rid(t0 + 3 * i + k, `${tag}${i}`));
    const ops = [
      { type: 'patch', source: 'editor', requestId: A, changes: [{ id: 'p2', item: { ...P2(), name: `풀 v${i}` }, baseRev: rev }] },
      { type: 'patch', source: 'editor', requestId: B, changes: [{ id: 'p2', item: { ...P2(), name: `충돌 값 ${i}` }, baseRev: rev }] },
      { type: 'resolve', source: 'editor', requestId: R, conflictId: B, choices: { p2: 'current' } }
    ];
    ops.forEach((op, k) => { storage.data[`draftOp:${op.requestId}`] = { ...op, createdAt: new Date(t0 + 3 * i + k).toISOString() }; });
    seq += 1; rev = seq; // A 적용
    seq += 2;            // B(충돌 기록), R(해결)
    history.push({ A, B, R, resolveOp: ops[2] });
  }
  return history;
}
// 같은 건수의 해결 이력은 한 번만 만들고, 테스트마다 저장 상태를 복제해 쓴다.
const snapshots = new Map();
async function withHistory(n) {
  if (!snapshots.has(n)) {
    const seed = createStorage(seedDraft(P1_ITEMS()));
    const history = writeHistory(seed, n);
    await drain(seed);
    seed.ensureWorker().kill();
    snapshots.set(n, { data: JSON.stringify(seed.data), history });
  }
  const { data, history } = snapshots.get(n);
  const storage = createStorage(JSON.parse(data));
  const DS = await client(storage);
  assert.equal(p2Name(storage), `풀 v${n - 1}`);
  assert.deepEqual(conflictKeys(storage), []);
  assert.equal((await DS.listConflicts()).length, 0);
  assert.equal(backupKeys(storage).length, n);
  // B②(사용자 승인 E1): 백업은 결정적 키 draftBackup:<conflictId>:<resolveRequestId> — 조회 실패를 공허 통과시키지 않는다
  const firstKey = `draftBackup:${history[0].B}:${history[0].R}`;
  assert.ok(storage.data[firstKey], `전제: 첫 해결 백업 ${firstKey} 없음`);
  return { storage, DS, history, firstBackup: JSON.stringify(storage.data[firstKey]) };
}
// 과거 충돌 키(백업의 기록)와 과거 해결 요청을 다시 나타나게 한다.
function rediscover(storage, entry, { conflict = true, resolve = true } = {}) {
  const backupKey = `draftBackup:${entry.B}:${entry.R}`; // B②(E1): 결정적 백업 키
  assert.ok(storage.data[backupKey]?.conflict, `전제: 백업 ${backupKey} 없음`);
  const record = storage.data[backupKey].conflict;
  if (conflict) storage.data[`draftConflict:${entry.B}`] = JSON.parse(JSON.stringify(record));
  if (resolve) storage.data[`draftOp:${entry.R}`] = { ...entry.resolveOp, createdAt: new Date().toISOString() };
}
async function assertSettled(storage, DS, n, firstBackup, label) {
  assert.equal(p2Name(storage), `풀 v${n - 1}`, `${label}: 과거 해결값 재적용`);
  assert.equal((await DS.listConflicts()).length, 0, `${label}: 해결된 충돌이 미해결로 표시됨`);
  assert.equal(backupKeys(storage).length, n, `${label}: 백업 건수 변경`);
  // B②(E1): 첫 백업을 결정적 키 접두(draftBackup:<B>:)로 찾고, 못 찾으면 실패(공허 통과 금지)
  const firstKey = backupKeys(storage).find(key => key.startsWith(`draftBackup:${storage.__firstB}:`));
  assert.ok(firstKey, `${label}: 첫 해결 백업을 찾지 못함`);
  assert.ok(firstBackup, `${label}: 비교할 첫 백업 원본 없음`);
  assert.equal(JSON.stringify(storage.data[firstKey]), firstBackup, `${label}: 백업 변경`);
  assert.ok(Object.keys(storage.data.draft.resolved || {}).length <= 500, `${label}: 해결 증거 보관 한도 초과`);
  assert.ok(Object.keys(storage.data.draft.done || {}).length <= 1000, `${label}: 완료 기록 보관 한도 초과`);
}

for (const n of [499, 500, 501, 1000]) {
  test(`R10-4: 해결 이력 ${n}건 뒤 가장 오래된 충돌 키와 해결 요청이 함께 다시 나타나도 미해결로 보이지 않고 재적용되지 않으며, 실제 미해결 충돌은 표시·차단된다`, async () => {
    const { storage, DS, history, firstBackup } = await withHistory(n);
    storage.__firstB = history[0].B;
    rediscover(storage, history[0]);
    await drain(storage);
    await assertSettled(storage, DS, n, firstBackup, `${n}건`);
    // 실제 미해결 충돌은 정상 표시
    const rev = storage.data.draft.revs.p2;
    await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...P2(), name: '새 값 1' }, baseRev: rev }] });
    await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...P2(), name: '새 값 2' }, baseRev: rev }] });
    assert.equal((await DS.listConflicts()).length, 1, '실제 미해결 충돌이 표시되지 않음');
  });
}

test('R10-4: 해결 증거 정리 직후 과거 해결 요청만 다시 나타나도 적용하지 않는다', async () => {
  const { storage, DS, history, firstBackup } = await withHistory(501);
  storage.__firstB = history[0].B;
  rediscover(storage, history[0], { conflict: false });
  await drain(storage);
  await assertSettled(storage, DS, 501, firstBackup, '해결 요청만');
  assert.deepEqual(conflictKeys(storage), []);
});

test('R10-4: 해결 증거 정리 직후 과거 충돌 키만 다시 나타나면 미해결로 띄우지 않고, 해결 여부를 증명할 수 없으면 데이터 변경 없이 검토 대상으로 격리한다', async () => {
  const { storage, DS, history, firstBackup } = await withHistory(501);
  storage.__firstB = history[0].B;
  rediscover(storage, history[0], { resolve: false });
  await drain(storage);
  await process(storage);
  await assertSettled(storage, DS, 501, firstBackup, '충돌 키만');
  assert.deepEqual(conflictKeys(storage), [], '과거 충돌 키가 미해결 목록에 남음');
  // 501건 이력에서 가장 오래된 해결 요청의 완료 기록(done)과 해결 증거(resolved)는 모두 보관 한도로 정리됐다 → 증명 불가 → 검토 격리
  assert.equal(storage.data.draft.done[history[0].R], undefined, '전제: 완료 기록 정리됨');
  assert.equal(storage.data.draft.resolved[history[0].B], undefined, '전제: 해결 증거 정리됨');
  assert.equal(reviewKeys(storage).length, 1, '검토 대상 격리 없음');
  assert.equal((await DS.queueStatus()).review, 1, '검토 대상 건수 안내 없음');
});

test('R10-4: 해결 이력 1000건 뒤 편집기 Excel 은 과거 충돌 재등장으로 막히지 않고, 실제 미해결 충돌이 생기면 막힌다', async () => {
  const { storage, history } = await withHistory(1000);
  rediscover(storage, history[0]);
  rediscover(storage, history[1]);
  await drain(storage);
  await process(storage);
  const editor = await openEditor(storage);
  editor.click(editor.$('exportBtn'));
  await sleep(80);
  assert.doesNotMatch(editor.calls.alert.join('\n'), /충돌/, '과거 충돌 때문에 Excel 차단');
  const DS = editor.window.DraftStore;
  const rev = storage.data.draft.revs.p2;
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...P2(), name: '새 값 1' }, baseRev: rev }] });
  await DS.submit({ type: 'patch', source: 'editor', changes: [{ id: 'p2', item: { ...P2(), name: '새 값 2' }, baseRev: rev }] });
  await waitFor(() => editor.$('conflictDialog').open);
  editor.pressEsc(editor.$('conflictDialog'));
  await sleep(30);
  editor.$('exportDialog').close?.();
  editor.click(editor.$('exportBtn'));
  await sleep(80);
  assert.match(editor.calls.alert.join('\n'), /미해결 저장 충돌 1건/);
});

// ---- 직접 구성한 저장 상태 -------------------------------------------------------------------
const record = (id, name) => ({ id, createdAt: '2026-01-01T00:00:00.000Z', source: 'editor', requestId: id, opType: 'patch', items: [{ itemId: 'p2', kind: 'both-modified', incoming: { ...P2(), name }, current: P2(), currentRev: 0 }] });
const draftWith = extra => ({ items: P1_ITEMS(), updatedAt: '2026-11-14T00:00:00.000Z', seq: 2000, revs: {}, done: {}, resolved: {}, appliedOps: [], opResults: {}, ...extra });

test('R10-4: 완료 기록(done)에 해결 증거가 있고 resolved 캐시만 없어진 충돌 키는 해결된 것으로 정리한다', async () => {
  const cid = rid(1_700_000_000_000, 'old');
  const storage = createStorage({
    draft: draftWith({ openConflicts: {}, done: { [rid(1_700_000_000_500, 'res')]: { t: 1_700_000_000_500, h: null, s: 'applied', c: cid } } }),
    [`draftConflict:${cid}`]: record(cid, '과거 값')
  });
  const DS = await client(storage);
  await process(storage);
  assert.equal((await DS.listConflicts()).length, 0);
  assert.ok(await waitFor(() => conflictKeys(storage).length === 0), '해결 증거가 있는 잔여 키 미정리');
  assert.equal(p2Name(storage), '풀');
});

test('R10-4: done·resolved 증거가 모두 만료 경계 밖으로 정리된 충돌 키는 해결·미해결을 추정하지 않고 데이터 변경 없이 검토 대상으로 격리한다', async () => {
  const cid = rid(1_700_000_000_000, 'old');
  const storage = createStorage({
    draft: draftWith({ openConflicts: {}, doneWatermark: 1_700_000_100_000 }),
    [`draftConflict:${cid}`]: record(cid, '과거 값')
  });
  const DS = await client(storage);
  await process(storage);
  assert.equal((await DS.listConflicts()).length, 0, '해결 여부 불명 충돌을 미해결로 표시');
  assert.ok(await waitFor(() => reviewKeys(storage).length === 1), '검토 대상 격리 없음');
  assert.equal(storage.data[reviewKeys(storage)[0]].record.items[0].incoming.name, '과거 값', '기록 손실');
  assert.equal(p2Name(storage), '풀', '격리 중 데이터 변경');
  assert.equal((await DS.queueStatus()).review, 1);
});

test('R10-4: 열린 충돌로 기록된 충돌은 만료 경계보다 오래돼도 미해결로 유지되어 Excel 을 막는다(자동 해결 금지)', async () => {
  const cid = rid(1_700_000_000_000, 'open');
  const storage = createStorage({
    draft: draftWith({ openConflicts: { [cid]: { t: 1_700_000_000_000 } }, doneWatermark: 1_700_000_100_000 }),
    [`draftConflict:${cid}`]: record(cid, '아직 고르지 않은 값')
  });
  const DS = await client(storage);
  await process(storage);
  assert.equal((await DS.listConflicts()).length, 1);
  assert.equal(conflictKeys(storage).length, 1);
  assert.equal(reviewKeys(storage).length, 0);
});

test('R10-4: 충돌 키 삭제가 실패해도 이미 해결된 충돌은 미해결로 보이지 않고, 다음 처리 때 정리된다', async () => {
  const { storage, DS, history, firstBackup } = await withHistory(501);
  storage.__firstB = history[0].B;
  rediscover(storage, history[0]);
  storage.failRemove = key => key.startsWith('draftConflict:');
  await drain(storage);
  assert.equal((await DS.listConflicts()).length, 0);
  storage.failRemove = null;
  await process(storage);
  await assertSettled(storage, DS, 501, firstBackup, '삭제 실패 후');
  assert.deepEqual(conflictKeys(storage), []);
});

test('R10-4: 증거 정리가 일어나는 처리 중 draft 쓰기가 일시 실패해도 재시도 후 불변식이 유지된다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await client(storage);
  writeHistory(storage, 501);
  let failures = 3;
  storage.failWhen = value => Boolean(value.draft) && Object.keys(value.draft.resolved || {}).length >= 500 && failures-- > 0;
  await drain(storage);
  assert.equal(p2Name(storage), '풀 v500');
  assert.equal((await DS.listConflicts()).length, 0);
  assert.ok(Object.keys(storage.data.draft.resolved).length <= 500);
  assert.equal(backupKeys(storage).length, 501);
});

test('R10-4: 재등장 처리 중 worker 가 중단돼도 재시작 후 같은 결과(재적용·미해결 표시·중복 격리 없음)', async () => {
  const { storage, DS, history, firstBackup } = await withHistory(501);
  storage.__firstB = history[0].B;
  const worker = storage.ensureWorker();
  storage.afterSet = value => {
    if (worker.alive && Object.keys(value).some(key => key.startsWith('draftConflictReview:') || key.startsWith('draftOpRejected:'))) { storage.afterSet = null; worker.kill(); }
  };
  rediscover(storage, history[0]);
  worker.deliver({ type: 'DRAFT_PROCESS' }).catch(() => {});
  await waitFor(() => !worker.alive, 5000);
  storage.afterSet = null;
  await drain(storage);
  await process(storage);
  await assertSettled(storage, DS, 501, firstBackup, '중단·재시작');
  assert.ok(reviewKeys(storage).length <= 1, '검토 격리 중복');
});

test('R10-4: 과거 해결 요청과 새 충돌이 같은 처리 회차에 있으면 과거 요청은 적용하지 않고 새 충돌만 미해결로 표시된다', async () => {
  const { storage, DS, history } = await withHistory(501);
  rediscover(storage, history[0]);
  const rev = storage.data.draft.revs.p2;
  const t = Date.now();
  for (const [k, name] of [[0, '새 값 1'], [1, '새 값 2']]) {
    const id = rid(t + k, `new${k}`);
    storage.data[`draftOp:${id}`] = { type: 'patch', source: 'editor', requestId: id, createdAt: new Date(t + k).toISOString(), changes: [{ id: 'p2', item: { ...P2(), name }, baseRev: rev }] };
  }
  await drain(storage);
  await process(storage);
  assert.equal(p2Name(storage), '새 값 1');
  const open = await DS.listConflicts();
  assert.equal(open.length, 1);
  assert.equal(open[0].items[0].incoming.name, '새 값 2');
});

// ---- 적용 전 같은 requestId 내용 변경 방어 ----------------------------------------------------
test('같은 requestId 의 요청이 아직 처리 대기 중일 때 다른 내용으로 제출하면 원래 요청을 덮어쓰지 않는다', async () => {
  const storage = createStorage(seedDraft(P1_ITEMS()));
  const DS = await client(storage);
  const id = DS.newRequestId();
  const original = { type: 'import', source: 'popup', requestId: id, createdAt: new Date().toISOString(), mall: '직접 추가', baseSeq: 0, items: [{ id: 'o', selected: true, name: '원래 요청 상품', option: 'EA', quantity: 1, totalPrice: 1000, source: '직접 추가', url: '' }] };
  storage.data[`draftOp:${id}`] = original; // 처리 대기 중(아직 적용 전)
  let threw = null;
  try { await DS.submit({ ...original, items: [{ ...original.items[0], name: '바뀐 내용 상품' }] }); } catch (error) { threw = error; }
  assert.ok(threw, '다른 내용으로 덮어쓰기를 막지 않음');
  await drain(storage);
  const names = storage.data.draft.items.map(item => item.name);
  assert.ok(names.includes('원래 요청 상품'));
  assert.ok(!names.includes('바뀐 내용 상품'));
});
