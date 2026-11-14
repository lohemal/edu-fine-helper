// P1-R3 품의 목록 저장 조정자 — background service worker 에서만 실행되는 draft 의 유일한 작성자.
// 설계: docs/storage-design.md
//  - 각 창(팝업·편집기)은 변경을 요청 하나로 만들어 자기 키 draftOp:<requestId> 에 먼저 영속화한다.
//  - 이 조정자가 남아 있는 요청을 생성 순서대로 하나씩 draft 에 적용한다(메모리 Promise 체인으로 직렬화).
//  - 적용 결과(appliedOps / opResults)를 draft 와 같은 쓰기로 기록한 뒤 요청 키를 지운다 → 중단 후 재시작해도 멱등.
//  - 품목별 마지막 변경 순번(revs)과 요청자가 본 버전(baseRev / baseSeq)을 비교해, 다르면 덮어쓰지 않고
//    현재 값을 유지한 채 요청의 값을 draftConflict:<requestId> 에 보존한다.
(function (root) {
  const KEY = 'draft';
  const OP_PREFIX = 'draftOp:';
  const CONFLICT_PREFIX = 'draftConflict:';
  const BACKUP_PREFIX = 'draftBackup:';
  const REJECTED_PREFIX = 'draftOpRejected:';
  const MAX_APPLIED = 300;
  const MAX_RESULTS = 100;
  const RETRY_DELAYS = [100, 300, 1000, 3000];
  const LATER_RETRY = 5000;
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const now = () => new Date().toISOString();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const U = () => root.HelperUtils;
  // 정규화 값(계산 단가 제외)으로 비교한다 — v1.1.1 데이터의 표기 차이를 변경으로 보지 않는다.
  const comparable = item => {
    if (!item) return 'null';
    const normalized = U().normalizeItem({ ...item, id: item.id || 'noid' });
    delete normalized.unitPrice;
    return JSON.stringify(normalized);
  };
  const same = (a, b) => comparable(a) === comparable(b);

  // v1.1.1 / P1 데이터 호환: 없는 필드만 채운다(기존 품목·값은 그대로).
  function migrate(raw) {
    const draft = { ...(clone(raw) || {}) };
    draft.items = Array.isArray(draft.items) ? draft.items.filter(Boolean) : [];
    draft.seq = Number.isInteger(draft.seq) ? draft.seq : 0;
    draft.revs = draft.revs && typeof draft.revs === 'object' ? draft.revs : {};
    draft.born = draft.born && typeof draft.born === 'object' ? draft.born : {};
    draft.appliedOps = Array.isArray(draft.appliedOps) ? draft.appliedOps : [];
    draft.opResults = draft.opResults && typeof draft.opResults === 'object' ? draft.opResults : {};
    const seen = new Set();
    draft.items = draft.items.map((item, index) => {
      let id = item.id || `legacy-${index}`;
      while (seen.has(id)) id = `${id}-dup`;
      seen.add(id);
      return id === item.id ? item : { ...item, id };
    });
    return draft;
  }
  const revOf = (draft, id) => draft.revs[id] ?? 0;
  const bornOf = (draft, id) => draft.born[id] ?? 0;
  const touch = (draft, id, seq, created = false) => { draft.revs[id] = seq; if (created) draft.born[id] = seq; };
  const forget = (draft, id) => { delete draft.revs[id]; delete draft.born[id]; };
  const uniqueId = (draft, id, seq) => {
    let next = id || `item-${seq}`;
    for (let n = 1; draft.items.some(item => item.id === next); n++) next = `${id}-${seq}-${n}`;
    return next;
  };

  // 팝업 장바구니 가져오기: 해당 쇼핑몰 품목 중 팝업이 읽은 시점(baseSeq)에 있던 것만 교체한다.
  //  - 그 뒤 다른 요청이 추가한 품목(born > baseSeq)은 유지한다(동시 가져오기 무손실).
  //  - 그 뒤 수정된 품목(born <= baseSeq < rev)은 지우지 않고 충돌로 보존한다(import-replace).
  //  - 새 품목은 dedupKey 로 중복을 제외하고 추가한다.
  function applyImport(draft, op, seq) {
    const baseSeq = Number(op.baseSeq) || 0;
    const conflicts = [];
    const kept = [];
    for (const item of draft.items) {
      if (!op.mall || item.source !== op.mall) { kept.push(item); continue; }
      const rev = revOf(draft, item.id);
      if (rev <= baseSeq) { forget(draft, item.id); continue; }
      kept.push(item);
      if (bornOf(draft, item.id) <= baseSeq) {
        conflicts.push({ itemId: item.id, kind: 'import-replace', incoming: null, current: clone(item), currentRev: rev });
      }
    }
    draft.items = kept;
    const keys = new Set(kept.map(U().dedupKey));
    let added = 0;
    let skipped = 0;
    for (const raw of op.items || []) {
      const item = U().normalizeItem(raw);
      const key = U().dedupKey(item);
      if (keys.has(key)) { skipped++; continue; }
      keys.add(key);
      item.id = uniqueId(draft, item.id, seq);
      draft.items.push(item);
      touch(draft, item.id, seq, true);
      added++;
    }
    return { conflicts, added, skipped };
  }

  // 편집기 변경: 품목별 upsert/delete 를 요청자가 본 버전(baseRev)과 비교해 적용한다.
  function applyPatch(draft, op, seq) {
    const conflicts = [];
    let applied = 0;
    for (const change of op.changes || []) {
      const id = change.id || change.item?.id;
      if (!id) continue;
      const index = draft.items.findIndex(item => item.id === id);
      const current = index >= 0 ? draft.items[index] : null;
      const currentRev = current ? revOf(draft, id) : null;
      const incoming = change.item ? { ...clone(change.item), id } : null;
      if (change.baseRev === null || change.baseRev === undefined) {
        // 이 창에서 새로 추가한 품목
        if (!incoming) continue;
        if (!current) { draft.items.push(incoming); touch(draft, id, seq, true); applied++; }
        else if (!same(current, incoming)) conflicts.push({ itemId: id, kind: 'both-added', incoming, current: clone(current), currentRev });
        continue;
      }
      if (current && currentRev === change.baseRev) {
        if (incoming) { draft.items[index] = incoming; touch(draft, id, seq); }
        else { draft.items.splice(index, 1); forget(draft, id); }
        applied++;
        continue;
      }
      if (!current && !incoming) continue;                  // 양쪽 모두 삭제
      if (current && incoming && same(current, incoming)) continue; // 같은 값으로 수렴
      conflicts.push({
        itemId: id,
        kind: !current ? 'deleted-elsewhere' : !incoming ? 'deleted-here' : 'both-modified',
        incoming, current: clone(current), currentRev
      });
    }
    return { conflicts, applied };
  }

  // 충돌 해결: 기록 이후 현재 값이 또 바뀌었으면(stale) 적용하지 않고 기록을 최신으로 갱신한다.
  function applyResolve(draft, op, record, seq) {
    if (!Array.isArray(record.items)) return applyLegacyResolve(draft, op, record, seq);
    const stale = record.items.some(entry => {
      const current = draft.items.find(item => item.id === entry.itemId) || null;
      const rev = current ? revOf(draft, entry.itemId) : null;
      return rev !== (entry.currentRev ?? null) || !same(current, entry.current);
    });
    if (stale) {
      const refreshed = {
        ...record,
        refreshedAt: now(),
        items: record.items.map(entry => {
          const current = draft.items.find(item => item.id === entry.itemId) || null;
          return { ...entry, current: clone(current), currentRev: current ? revOf(draft, entry.itemId) : null };
        })
      };
      return { stale: true, refreshed };
    }
    for (const entry of record.items) {
      const choice = op.choices?.[entry.itemId];
      if (choice !== 'incoming' && choice !== 'current') return { invalid: '모든 충돌 품목의 선택이 필요합니다.' };
    }
    for (const entry of record.items) {
      if (op.choices[entry.itemId] !== 'incoming') continue;
      const index = draft.items.findIndex(item => item.id === entry.itemId);
      if (!entry.incoming) {
        if (index >= 0) { draft.items.splice(index, 1); forget(draft, entry.itemId); }
      } else if (index >= 0) {
        draft.items[index] = clone(entry.incoming); touch(draft, entry.itemId, seq);
      } else {
        draft.items.push(clone(entry.incoming)); touch(draft, entry.itemId, seq, true);
      }
    }
    return { backup: { conflict: clone(record), choices: clone(op.choices), resolvedAt: now(), requestId: op.requestId } };
  }
  // P1-R2 형식(base/local/remote 전체 버전) 충돌 기록: 보존된 편집기 버전 전체 적용 또는 현재 유지
  function applyLegacyResolve(draft, op, record, seq) {
    if (op.choices?.all === 'incoming') {
      for (const item of draft.items) forget(draft, item.id);
      draft.items = clone(record.local?.items || []);
      for (const item of draft.items) touch(draft, item.id, seq, true);
    }
    return { backup: { conflict: clone(record), choices: clone(op.choices), resolvedAt: now(), requestId: op.requestId } };
  }

  function create(storage, { logger = console } = {}) {
    let chain = Promise.resolve();
    let laterTimer = null;
    const enqueue = task => {
      const run = chain.then(task);
      chain = run.catch(() => {});
      return run;
    };
    const readDraft = async () => migrate((await storage.get(KEY))[KEY]);
    function remember(draft, op, result) {
      draft.appliedOps = [...draft.appliedOps.filter(id => id !== op.requestId), op.requestId].slice(-MAX_APPLIED);
      const results = { ...draft.opResults, [op.requestId]: result };
      const keys = Object.keys(results);
      draft.opResults = Object.fromEntries(keys.slice(-MAX_RESULTS).map(key => [key, results[key]]));
    }
    async function applyOne(op) {
      const opKey = OP_PREFIX + op.requestId;
      const draft = await readDraft();
      if (draft.appliedOps.includes(op.requestId)) {
        // 이미 적용됨(쓰기 후 정리 전 중단, 중복 제출) → 다시 적용하지 않고 정리만 한다.
        if (op.type === 'resolve' && draft.opResults[op.requestId]?.status === 'applied') await storage.remove(CONFLICT_PREFIX + op.conflictId);
        await storage.remove(opKey);
        return { ...(draft.opResults[op.requestId] || {}), status: 'duplicate', requestId: op.requestId, draft };
      }
      const seq = draft.seq + 1;
      let outcome;
      let record = null;
      if (op.type === 'import') outcome = applyImport(draft, op, seq);
      else if (op.type === 'patch') outcome = applyPatch(draft, op, seq);
      else if (op.type === 'resolve') {
        record = (await storage.get(CONFLICT_PREFIX + op.conflictId))[CONFLICT_PREFIX + op.conflictId];
        if (!record) {
          await storage.remove(opKey);
          return { status: 'missing-conflict', requestId: op.requestId, draft };
        }
        outcome = applyResolve(draft, op, record, seq);
        if (outcome.stale) {
          await storage.set({ [CONFLICT_PREFIX + op.conflictId]: outcome.refreshed });
          await storage.remove(opKey);
          return { status: 'stale', requestId: op.requestId, draft };
        }
        if (outcome.invalid) {
          await storage.remove(opKey);
          return { status: 'invalid', error: outcome.invalid, requestId: op.requestId, draft };
        }
      } else {
        await storage.set({ [REJECTED_PREFIX + op.requestId]: { op, rejectedAt: now() } });
        await storage.remove(opKey);
        return { status: 'invalid', error: `알 수 없는 요청 종류: ${op.type}`, requestId: op.requestId, draft };
      }
      const conflicts = outcome.conflicts || [];
      const conflictKey = conflicts.length ? CONFLICT_PREFIX + op.requestId : null;
      // 1) 충돌 기록·백업을 먼저 쓴다(키가 요청별로 고정이므로 재적용해도 중복되지 않음)
      const extra = {};
      if (conflictKey) extra[conflictKey] = { id: op.requestId, createdAt: op.createdAt || now(), source: op.source || '', requestId: op.requestId, opType: op.type, items: conflicts };
      if (outcome.backup) extra[BACKUP_PREFIX + record.id] = outcome.backup;
      if (Object.keys(extra).length) await storage.set(extra);
      // 2) draft 와 적용 기록을 한 번에 쓴다
      const result = { status: 'applied', requestId: op.requestId, conflictKey, conflicts: conflicts.map(entry => entry.itemId), added: outcome.added ?? 0, skipped: outcome.skipped ?? 0 };
      draft.seq = seq;
      draft.updatedAt = now();
      remember(draft, op, result);
      await storage.set({ [KEY]: draft });
      // 3) 해결된 충돌 기록과 요청 키 정리 (여기서 중단돼도 다음 처리에서 정리됨)
      if (op.type === 'resolve') await storage.remove(CONFLICT_PREFIX + op.conflictId);
      await storage.remove(opKey);
      return { ...result, draft };
    }
    async function applyWithRetry(op) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await applyOne(op);
        } catch (error) {
          if (attempt >= RETRY_DELAYS.length) {
            logger.error?.('[에듀파인 품의 도우미] 저장 요청 적용 실패', op.requestId, error);
            return { status: 'error', error: String(error?.message || error), requestId: op.requestId };
          }
          await sleep(RETRY_DELAYS[attempt]);
        }
      }
    }
    // 남아 있는 요청을 생성 순서대로 적용한다. 실패한 요청이 있으면 순서를 지키기 위해 거기서 멈추고 나중에 다시 시도한다.
    function processPending() {
      return enqueue(async () => {
        const all = (await storage.get(null)) || {};
        const ops = Object.entries(all)
          .filter(([key, value]) => key.startsWith(OP_PREFIX) && value && value.requestId)
          .map(([, value]) => value)
          .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.requestId).localeCompare(String(b.requestId)));
        const results = {};
        for (const op of ops) {
          const result = await applyWithRetry(op);
          results[op.requestId] = result;
          if (result.status === 'error') {
            clearTimeout(laterTimer);
            laterTimer = setTimeout(() => processPending(), LATER_RETRY);
            break;
          }
        }
        return results;
      });
    }
    // 요청자 메시지 처리: 남은 요청을 처리한 뒤 그 요청의 결과를 돌려준다(이미 적용된 요청이면 기록된 결과).
    async function process(requestId) {
      const results = await processPending();
      if (results[requestId]) return results[requestId];
      const draft = await readDraft();
      if (draft.appliedOps.includes(requestId)) return { ...(draft.opResults[requestId] || {}), status: 'duplicate', requestId, draft };
      return { status: 'missing', requestId };
    }
    return { processPending, process };
  }

  root.DraftCoordinator = { create, migrate, KEY, OP_PREFIX, CONFLICT_PREFIX, BACKUP_PREFIX };
})(typeof self !== 'undefined' ? self : globalThis);
