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
  const REVIEW_PREFIX = 'draftConflictReview:';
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
  // P2C-C4: 사용자 편집 필드만 비교(추출 식별 메타데이터 origin·extracted·shipping.group 제외).
  // applyPatch 의 '같은 값으로 수렴' 판정에만 쓴다 — 수렴하면 요청을 버리고 현재 값(최신 메타데이터 포함)을 유지한다.
  // both-added·resolve stale 판정은 전체 비교(same)를 그대로 쓴다.
  const userComparable = item => {
    if (!item) return 'null';
    const normalized = U().normalizeItem({ ...item, id: item.id || 'noid' });
    delete normalized.unitPrice;
    delete normalized.origin;
    delete normalized.extracted;
    if (normalized.shipping) delete normalized.shipping.group;
    return JSON.stringify(normalized);
  };
  const sameUser = (a, b) => userComparable(a) === userComparable(b);

  // v1.1.1 / P1 데이터 호환: 없는 필드만 채운다(기존 품목·값은 그대로).
  function migrate(raw) {
    const draft = { ...(clone(raw) || {}) };
    draft.items = Array.isArray(draft.items) ? draft.items.filter(Boolean) : [];
    draft.seq = Number.isInteger(draft.seq) ? draft.seq : 0;
    draft.revs = draft.revs && typeof draft.revs === 'object' ? draft.revs : {};
    draft.born = draft.born && typeof draft.born === 'object' ? draft.born : {};
    draft.appliedOps = Array.isArray(draft.appliedOps) ? draft.appliedOps : [];
    draft.opResults = draft.opResults && typeof draft.opResults === 'object' ? draft.opResults : {};
    // P1-R4: 영속 완료 기록(done)·충돌 해결 증거(resolved)·만료 경계(doneWatermark)
    const hadDone = Boolean(draft.done && typeof draft.done === 'object');
    draft.done = draft.done && typeof draft.done === 'object' ? draft.done : {};
    draft.resolved = draft.resolved && typeof draft.resolved === 'object' ? draft.resolved : {};
    // P1-R5: 열린(미해결) 충돌 목록. 없으면 null — P1-R4 이전 데이터는 processPending 에서 한 번 채운다.
    draft.openConflicts = draft.openConflicts && typeof draft.openConflicts === 'object' ? draft.openConflicts : null;
    draft.doneWatermark = Number.isFinite(draft.doneWatermark) ? draft.doneWatermark : null;
    // P1-R3 형식(완료 기록 없음)일 때만 appliedOps 를 완료 기록으로 옮긴다(생성 시각을 모르므로 t=0).
    if (!hadDone) for (const id of draft.appliedOps) if (!draft.done[id]) draft.done[id] = { t: 0, h: null, s: 'applied' };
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
  // P1-R5: 충돌 해결 증거 — resolved 캐시(최대 500) 또는 해결 요청의 완료 기록 done[*].c(최대 1,000)
  const resolvedEvidence = (draft, conflictId) => Boolean(draft.resolved[conflictId])
    || Object.values(draft.done).some(entry => entry && entry.c === conflictId);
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
      if (current && incoming && sameUser(current, incoming)) continue; // 같은 값으로 수렴(현재 값·최신 메타데이터 유지)
      conflicts.push({
        itemId: id,
        kind: !current ? 'deleted-elsewhere' : !incoming ? 'deleted-here' : 'both-modified',
        incoming, current: clone(current), currentRev
      });
    }
    return { conflicts, applied };
  }

  // P2CR-C4B(사용자 승인 A′안): incoming 선택으로 현재 품목을 바꿀 때 식별 메타데이터(origin·extracted·shipping.group)는
  // 필드별로 정한다. 한쪽에만 있음 → 그 값 보존(부재는 삭제가 아님), 양쪽 같음 → 그 값, 양쪽이 서로 다름 → 자동 해결하지 않음.
  // 사용자 편집 필드는 incoming 값을 쓴다.
  const RESOLVE_META_FIELDS = [['origin', item => item?.origin], ['extracted', item => item?.extracted], ['group', item => item?.shipping?.group]];
  const metaJson = (item, get) => {
    const value = get(item);
    return value && typeof value === 'object' ? JSON.stringify(value) : undefined;
  };
  const RESOLVE_META_CONFLICT = '식별 메타데이터 충돌로 자동 해결할 수 없습니다(현재 값과 저장하려던 값의 식별 정보가 서로 다릅니다). 충돌은 그대로 열려 있습니다.';
  // 반환: 병합한 품목, 또는 양쪽 메타데이터가 서로 다르면 null
  function resolveIncomingMeta(current, incoming) {
    const merged = {};
    for (const [field, get] of RESOLVE_META_FIELDS) {
      const c = metaJson(current, get);
      const i = metaJson(incoming, get);
      if (c !== undefined && i !== undefined && c !== i) return null;
      merged[field] = c ?? i;
    }
    const out = clone(incoming);
    for (const field of ['origin', 'extracted']) {
      if (merged[field] === undefined) delete out[field];
      else out[field] = JSON.parse(merged[field]);
    }
    if (out.shipping && typeof out.shipping === 'object') {
      if (merged.group === undefined) delete out.shipping.group;
      else out.shipping.group = JSON.parse(merged.group);
    }
    return out;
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
    // P2CR-C4B: 변경 전에 모든 incoming 선택 품목의 메타데이터를 확인한다 — 하나라도 서로 다르면 아무것도 바꾸지 않고 거부.
    const resolvedItems = new Map();
    for (const entry of record.items) {
      if (op.choices[entry.itemId] !== 'incoming' || !entry.incoming) continue;
      const current = draft.items.find(item => item.id === entry.itemId);
      if (!current) continue;
      const merged = resolveIncomingMeta(current, entry.incoming);
      if (!merged) return { invalid: RESOLVE_META_CONFLICT };
      resolvedItems.set(entry.itemId, merged);
    }
    for (const entry of record.items) {
      if (op.choices[entry.itemId] !== 'incoming') continue;
      const index = draft.items.findIndex(item => item.id === entry.itemId);
      if (!entry.incoming) {
        if (index >= 0) { draft.items.splice(index, 1); forget(draft, entry.itemId); }
      } else if (index >= 0) {
        draft.items[index] = resolvedItems.get(entry.itemId) ?? clone(entry.incoming); touch(draft, entry.itemId, seq);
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

  // ---- P1-R4 영속 멱등성 -------------------------------------------------------------------
  // 불변식
  //  I1. 요청 X 의 효과와 완료 기록 done[X] 는 같은 draft 쓰기에 들어간다(원자적).
  //  I2. done[X] 는 (a) 완료 기록이 MAX_DONE 을 넘고 (b) 요청 키 draftOp:X 가 남아 있지 않을 때만, 오래된 것부터 지운다.
  //      지울 때 doneWatermark 를 X 의 생성 시각 이상으로 올린다.
  //  I3. 요청 X 는 done[X] 가 없고 생성 시각 t(X) > doneWatermark 일 때만 새 요청으로 적용한다.
  //      t(X) <= doneWatermark 이면 이미 적용됐는지 증명할 수 없으므로 적용하지 않고 보관(draftOpRejected:*)한다.
  //  I4. 충돌 해결 완료는 draft.resolved[conflictId] 에 같은 쓰기로 기록한다. 이 증거가 있는 충돌 키만 정리하고,
  //      resolved[conflictId] 는 그 충돌 키가 없어진 뒤에만(그리고 상한을 넘을 때만) 지운다.
  //  I5. 백업 키는 덮어쓰지 않는다(이미 있으면 요청 id 를 붙인 새 키).
  //  I6. (P1-R5) 충돌 C(= 충돌을 만든 요청 id)는 생성 요청의 draft 쓰기에서 openConflicts[C] 에 들어가고,
  //      해결 요청의 draft 쓰기에서 빠진다. 미해결 판정은 openConflicts 만으로 한다(보관 한도와 무관).
  //  I7. 해결 요청은 openConflicts 에 있는 충돌에만 적용한다. 과거 해결 요청이 다시 나타나도 과거 선택값을 적용하지 않는다.
  //  I8. openConflicts 에 없는 충돌 키는 해결 증거(resolved[C] 또는 done[*].c === C)가 있으면 정리하고, 생성 요청이
  //      아직 대기 중이면 유지하며, 그 밖(증거가 보관 기간을 지나 해결 여부를 증명할 수 없음)은 목록 데이터를 바꾸지 않고
  //      draftConflictReview:* 로 격리한다. 미해결로 띄우지도, 해결된 것으로 간주하지도 않는다.
  //      resolved·done 은 기존 한도(500/1,000)로 정리되지만 미해결 판정에는 쓰이지 않으므로 한도를 늘릴 필요가 없다.
  // 생성 시각 t(X): requestId 앞부분(r1-<base36 ms>-…)에서 읽는다(재전송 때 createdAt 이 바뀌어도 원래 시각 유지).
  //   그런 형식이 아니면 createdAt 을 쓴다. 같은 시각이면 requestId 사전순 — 서로 다른 창 사이의 실제 생성 순서를
  //   보장하는 것은 아니며, 각 요청이 baseRev/baseSeq 로 충돌을 보존하므로 순서와 무관하게 값이 사라지지 않는다.
  const MAX_DONE = 1000;
  const MAX_RESOLVED = 500;
  const QUEUE_STATUS_KEY = 'draftQueueStatus';
  const requestTime = op => {
    const match = /^r1-([0-9a-z]+)-/.exec(String(op?.requestId || ''));
    if (match) return parseInt(match[1], 36);
    const parsed = Date.parse(op?.createdAt || '');
    return Number.isFinite(parsed) ? parsed : 0;
  };
  // 재전송 판별용 내용 해시(createdAt 등 재전송 때 바뀌는 값 제외)
  const hashOp = op => {
    const text = JSON.stringify([op.type, op.mall ?? null, op.baseSeq ?? null, op.items ?? null, op.changes ?? null, op.conflictId ?? null, op.choices ?? null]);
    let hash = 5381;
    for (let index = 0; index < text.length; index++) hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0;
    return hash.toString(36);
  };
  const storageError = error => {
    const wrapped = error instanceof Error ? error : new Error(String(error));
    wrapped.storageError = true;
    wrapped.quota = /QUOTA/i.test(wrapped.message);
    return wrapped;
  };

  function create(storage, { logger = console } = {}) {
    let chain = Promise.resolve();
    let laterTimer = null;
    const recent = new Map();     // 이 worker 가 최근에 낸 요청별 결과(같은 제출의 다른 처리 회차에 결과 전달)
    const lingering = new Set();  // 정리(삭제)에 실패해 남아 있는 키
    let lastStatus = null;
    const S = {
      get: key => storage.get(key).catch(error => { throw storageError(error); }),
      set: value => storage.set(value).catch(error => { throw storageError(error); }),
      remove: key => storage.remove(key).catch(error => { throw storageError(error); })
    };
    const enqueue = task => {
      const run = chain.then(task);
      chain = run.catch(() => {});
      return run;
    };
    const readDraft = async () => migrate((await S.get(KEY))[KEY]);
    const rememberResult = (id, result) => {
      recent.delete(id);
      recent.set(id, result);
      if (recent.size > 500) recent.delete(recent.keys().next().value);
    };
    // 정리 실패는 치명적이지 않다: 키가 남아 있다는 사실만 기록하고(완료 기록 보호) 다음 처리 때 다시 정리한다.
    let activeContext = null;
    async function safeRemove(key) {
      try {
        await S.remove(key);
        lingering.delete(key);
        if (activeContext && key.startsWith(OP_PREFIX)) activeContext.pendingIds.delete(key.slice(OP_PREFIX.length));
        if (activeContext && key.startsWith(CONFLICT_PREFIX)) activeContext.conflictIds.delete(key.slice(CONFLICT_PREFIX.length));
      } catch (error) {
        lingering.add(key);
        logger.warn?.('[에듀파인 품의 도우미] 정리 실패(다음 처리 때 다시 시도)', key, error?.message);
      }
    }
    // P1-R4 이전 데이터(열린 목록 없음): 해결 증거가 없는 현재 충돌 키를 열린 충돌로 본다(미해결을 해결로 바꾸지 않음).
    function ensureOpen(draft, context) {
      if (draft.openConflicts) return;
      draft.openConflicts = {};
      for (const conflictId of context.conflictIds) {
        if (!resolvedEvidence(draft, conflictId)) draft.openConflicts[conflictId] = { t: requestTime({ requestId: conflictId }), migrated: true };
      }
    }
    // 해결 여부를 증명할 수 없는 충돌 기록: 데이터를 바꾸지 않고 검토 대상(draftConflictReview:*)으로 옮긴다.
    async function isolateForReview(conflictId, record, reason) {
      const all = (await S.get(null)) || {};
      const exists = Object.entries(all).some(([key, value]) => key.startsWith(REVIEW_PREFIX) && value?.conflictId === conflictId && JSON.stringify(value.record) === JSON.stringify(record));
      if (!exists) {
        let key = REVIEW_PREFIX + conflictId;
        for (let n = 2; all[key]; n++) key = `${REVIEW_PREFIX}${conflictId}:${n}`;
        await S.set({ [key]: { conflictId, record, reason, at: now() } });
      }
      await safeRemove(CONFLICT_PREFIX + conflictId);
    }
    async function quarantine(op, kind, reason) {
      const all = (await S.get(null)) || {};
      let key = REJECTED_PREFIX + op.requestId;
      for (let n = 2; all[key]; n++) key = `${REJECTED_PREFIX}${op.requestId}:${n}`;
      await S.set({ [key]: { op, kind, reason, at: now() } });
      return key;
    }
    function recordDone(draft, op, result, extra = {}) {
      draft.done[op.requestId] = { t: requestTime(op), h: hashOp(op), s: result.status, ...(result.conflictKey ? { k: result.conflictKey } : {}), ...extra };
      draft.appliedOps = [...draft.appliedOps.filter(id => id !== op.requestId), op.requestId].slice(-MAX_APPLIED);
      const results = { ...draft.opResults, [op.requestId]: result };
      const keys = Object.keys(results);
      draft.opResults = Object.fromEntries(keys.slice(-MAX_RESULTS).map(key => [key, results[key]]));
    }
    function prune(draft, protectedOps, presentConflicts) {
      const ids = Object.keys(draft.done);
      if (ids.length > MAX_DONE) {
        const sorted = ids.sort((a, b) => (draft.done[a].t - draft.done[b].t) || a.localeCompare(b));
        let excess = ids.length - MAX_DONE;
        for (const id of sorted) {
          if (excess <= 0) break;
          if (protectedOps.has(id)) continue; // I2: 요청 키가 남아 있으면 지우지 않는다
          draft.doneWatermark = Math.max(draft.doneWatermark ?? -1, draft.done[id].t);
          delete draft.done[id];
          excess--;
        }
      }
      const resolvedIds = Object.keys(draft.resolved);
      if (resolvedIds.length > MAX_RESOLVED) {
        let excess = resolvedIds.length - MAX_RESOLVED;
        for (const id of resolvedIds.sort((a, b) => String(draft.resolved[a].at).localeCompare(String(draft.resolved[b].at)))) {
          if (excess <= 0) break;
          if (presentConflicts.has(id)) continue; // I4: 충돌 키가 남아 있으면 해결 증거를 지우지 않는다
          delete draft.resolved[id];
          excess--;
        }
      }
    }
    async function applyOne(op, context) {
      const id = op.requestId;
      const opKey = OP_PREFIX + id;
      const draft = await readDraft();
      const done = draft.done[id];
      if (done) {
        if (done.h && done.h !== hashOp(op)) {
          const reason = '이미 처리된 요청 번호로 다른 내용이 다시 제출되어 적용하지 않고 보관했습니다.';
          await quarantine(op, 'conflicting-duplicate', reason);
          await safeRemove(opKey);
          return { status: 'rejected', kind: 'conflicting-duplicate', reason, requestId: id, draft };
        }
        // 이미 적용됨(정리 전 중단, 재전송) → 다시 적용하지 않고 남은 키만 정리한다.
        if (done.c && done.s === 'applied' && !draft.openConflicts?.[done.c]) await safeRemove(CONFLICT_PREFIX + done.c);
        await safeRemove(opKey);
        return { ...(draft.opResults[id] || {}), status: 'duplicate', original: done.s, conflictKey: done.k || draft.opResults[id]?.conflictKey || null, requestId: id, draft };
      }
      if (draft.doneWatermark !== null && requestTime(op) <= draft.doneWatermark) {
        const reason = '처리 기록 보관 기간이 지난 오래된 요청이라 이미 적용됐는지 확인할 수 없어, 적용하지 않고 보관했습니다.';
        await quarantine(op, 'expired', reason);
        await safeRemove(opKey);
        return { status: 'rejected', kind: 'expired', reason, requestId: id, draft };
      }
      if (!['import', 'patch', 'resolve'].includes(op.type)) {
        const reason = `알 수 없는 요청 종류: ${op.type}`;
        await quarantine(op, 'invalid', reason);
        await safeRemove(opKey);
        return { status: 'rejected', kind: 'invalid', reason, requestId: id, draft };
      }
      const seq = draft.seq + 1;
      let outcome;
      let record = null;
      if (op.type === 'import') outcome = applyImport(draft, op, seq);
      else if (op.type === 'patch') outcome = applyPatch(draft, op, seq);
      else {
        record = (await S.get(CONFLICT_PREFIX + op.conflictId))[CONFLICT_PREFIX + op.conflictId];
        ensureOpen(draft, context);
        if (!draft.openConflicts[op.conflictId]) {
          // P1-R5: 열린 충돌이 아니면 해결을 적용하지 않는다(과거 선택값 재적용 금지).
          //  해결 증거가 있으면 이미 해결된 것, 없으면 해결 여부 불명 → 기록은 검토 대상으로 격리(데이터 변경 없음).
          await safeRemove(opKey);
          if (resolvedEvidence(draft, op.conflictId)) {
            if (record) await safeRemove(CONFLICT_PREFIX + op.conflictId);
            return { status: 'already-resolved', requestId: id, draft };
          }
          if (record) await isolateForReview(op.conflictId, record, '해결 여부를 확인할 수 없는 과거 충돌 기록에 대한 해결 요청');
          return record
            ? { status: 'rejected', kind: 'not-open', reason: '해결 여부를 확인할 수 없는 과거 충돌이라 적용하지 않고 검토 대상으로 보관했습니다.', requestId: id, draft }
            : { status: 'missing-conflict', requestId: id, draft };
        }
        if (!record) {
          // 열린 충돌인데 상세 기록이 없음(R12) → 해결 성공을 추정하지 않고 열린 표식도 지우지 않는다.
          await safeRemove(opKey);
          return { status: 'missing-conflict', recoveryNeeded: true, requestId: id, draft };
        }
        outcome = applyResolve(draft, op, record, seq);
        if (outcome.stale) {
          await S.set({ [CONFLICT_PREFIX + op.conflictId]: outcome.refreshed });
          await safeRemove(opKey);
          return { status: 'stale', requestId: id, draft };
        }
        if (outcome.invalid) {
          await safeRemove(opKey);
          return { status: 'invalid', error: outcome.invalid, requestId: id, draft };
        }
      }
      const conflicts = outcome.conflicts || [];
      const conflictKey = conflicts.length ? CONFLICT_PREFIX + id : null;
      // 1) 충돌 기록·백업을 먼저 쓴다(충돌 키는 요청별로 고정, 백업은 덮어쓰지 않음)
      const extra = {};
      if (conflictKey) extra[conflictKey] = { id, createdAt: op.createdAt || now(), source: op.source || '', requestId: id, opType: op.type, items: conflicts };
      if (outcome.backup) {
        const backupKey = BACKUP_PREFIX + record.id;
        const existing = (await S.get(backupKey))[backupKey];
        extra[existing && existing.requestId !== id ? `${backupKey}:${id}` : backupKey] = outcome.backup;
      }
      if (Object.keys(extra).length) await S.set(extra);
      if (conflictKey) context.conflictIds.add(id);
      // 2) draft·완료 기록·해결 증거를 한 번에 쓴다 (I1, I4)
      const result = { status: 'applied', requestId: id, conflictKey, conflicts: conflicts.map(entry => entry.itemId), added: outcome.added ?? 0, skipped: outcome.skipped ?? 0 };
      draft.seq = seq;
      draft.updatedAt = now();
      ensureOpen(draft, context);
      if (conflictKey) draft.openConflicts[id] = { t: requestTime(op) };
      if (op.type === 'resolve') {
        draft.resolved[op.conflictId] = { r: id, at: now() };
        delete draft.openConflicts[op.conflictId];
      }
      recordDone(draft, op, result, op.type === 'resolve' ? { c: op.conflictId } : {});
      const protectedOps = new Set([...context.pendingIds, ...[...lingering].filter(key => key.startsWith(OP_PREFIX)).map(key => key.slice(OP_PREFIX.length))]);
      prune(draft, protectedOps, context.conflictIds);
      await S.set({ [KEY]: draft });
      // 3) 정리 (실패해도 다음 처리 때 다시 정리, 완료 기록은 I2 로 보호)
      if (op.type === 'resolve') await safeRemove(CONFLICT_PREFIX + op.conflictId);
      await safeRemove(opKey);
      return { ...result, draft };
    }
    async function applyWithRetry(op, context) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await applyOne(op, context);
        } catch (error) {
          if (!error?.storageError) {
            // 요청 자체의 영구 오류(형식 오류 등) → 그 요청만 격리하고 다음 요청을 계속 처리한다.
            const reason = `요청을 적용하는 중 오류가 발생해 적용하지 않고 보관했습니다: ${String(error?.message || error)}`;
            logger.error?.('[에듀파인 품의 도우미] 요청 격리', op.requestId, error);
            try {
              await quarantine(op, 'error', reason);
              await safeRemove(OP_PREFIX + op.requestId);
              return { status: 'rejected', kind: 'error', reason, requestId: op.requestId };
            } catch (quarantineError) {
              error = quarantineError;
            }
          }
          if (attempt >= RETRY_DELAYS.length) {
            logger.error?.('[에듀파인 품의 도우미] 저장 요청 적용 실패(저장소 오류)', op.requestId, error);
            return { status: 'error', storage: true, quota: Boolean(error?.quota), error: String(error?.message || error), requestId: op.requestId };
          }
          await sleep(RETRY_DELAYS[attempt]);
        }
      }
    }
    async function writeStatus(status) {
      if (lastStatus && lastStatus.state === status.state && lastStatus.pending === status.pending && lastStatus.reason === status.reason) return;
      try {
        await storage.set({ [QUEUE_STATUS_KEY]: status });
        lastStatus = status;
      } catch (error) {
        logger.warn?.('[에듀파인 품의 도우미] 대기 상태 기록 실패', error?.message);
      }
    }
    // 남아 있는 요청을 생성 시각 순으로 적용한다.
    //  - 저장소 오류(용량 부족·일시 오류)로 적용하지 못하면 뒤 요청을 진행하지 않고 멈춘다(무결성 우선).
    //    원인과 대기 건수를 draftQueueStatus 에 남기고 5초 뒤 다시 시도한다.
    //  - 요청 자체의 영구 오류는 그 요청만 격리하고 계속 진행한다.
    function processPending() {
      return enqueue(async () => {
        let all;
        try { all = (await S.get(null)) || {}; } catch (error) { return {}; }
        if (!lastStatus && all[QUEUE_STATUS_KEY]) lastStatus = all[QUEUE_STATUS_KEY];
        const ops = Object.entries(all)
          .filter(([key, value]) => key.startsWith(OP_PREFIX) && value && value.requestId)
          .map(([, value]) => value)
          .sort((a, b) => (requestTime(a) - requestTime(b)) || String(a.requestId).localeCompare(String(b.requestId)));
        const context = {
          pendingIds: new Set(ops.map(op => op.requestId)),
          conflictIds: new Set(Object.keys(all).filter(key => key.startsWith(CONFLICT_PREFIX)).map(key => key.slice(CONFLICT_PREFIX.length)))
        };
        activeContext = context;
        // P1-R5 충돌 키 분류(I6~I8): 열린 충돌은 유지, 해결 증거가 있으면 정리, 생성 요청이 대기 중이면 유지,
        // 그 밖(해결 여부를 증명할 수 없음)은 데이터 변경 없이 검토 대상으로 격리한다.
        const draftNow = migrate(all[KEY]);
        // 이전 데이터(열린 목록 없음)는 메모리에서만 계산한다. 다음 요청 적용 때 같은 draft 쓰기로 저장된다.
        ensureOpen(draftNow, context);
        // P1-R6(R12): 열린 표식은 있는데 상세 기록이 없는 충돌 — 표식을 지우거나 해결하지 않고 알리기만 한다
        // (편집기는 이를 미해결·복구 필요로 표시하고 Excel 을 막는다). 생성 요청이 대기 중이면 곧 기록된다.
        const missingRecords = Object.keys(draftNow.openConflicts).filter(conflictId => !all[CONFLICT_PREFIX + conflictId] && !context.pendingIds.has(conflictId));
        if (missingRecords.length) logger.warn?.('[에듀파인 품의 도우미] 상세 기록이 없는 열린 충돌(복구 필요)', missingRecords);
        for (const conflictId of [...context.conflictIds]) {
          if (draftNow.openConflicts[conflictId]) continue;
          if (resolvedEvidence(draftNow, conflictId)) { await safeRemove(CONFLICT_PREFIX + conflictId); continue; }
          if (context.pendingIds.has(conflictId)) continue;
          try {
            await isolateForReview(conflictId, all[CONFLICT_PREFIX + conflictId], '열린 충돌 목록에 없고 해결 증거도 보관 기간이 지나 해결 여부를 확인할 수 없는 과거 충돌 기록');
          } catch (error) { /* 저장소 오류: 다음 처리 때 다시 분류 */ }
        }
        const results = {};
        let blocked = null;
        for (const [index, op] of ops.entries()) {
          const result = await applyWithRetry(op, context);
          results[op.requestId] = result;
          rememberResult(op.requestId, result);
          if (result.status === 'error') {
            blocked = { result, pending: ops.length - index };
            break;
          }
        }
        activeContext = null;
        if (blocked) {
          clearTimeout(laterTimer);
          laterTimer = setTimeout(() => processPending(), LATER_RETRY);
          await writeStatus({
            state: 'blocked', kind: blocked.result.quota ? 'quota' : 'storage', pending: blocked.pending, at: now(),
            reason: blocked.result.quota
              ? `저장 공간이 부족해 목록을 저장하지 못했습니다(${blocked.result.error}). 대기 중인 요청은 보관되어 있으며 순서대로 다시 시도합니다.`
              : `저장소 오류로 목록을 저장하지 못했습니다(${blocked.result.error}). 대기 중인 요청은 보관되어 있으며 순서대로 다시 시도합니다.`
          });
        } else if (lastStatus?.state === 'blocked') {
          await writeStatus({ state: 'ok', pending: 0, at: now(), reason: '' });
        }
        return results;
      });
    }
    // 격리된 요청 중 일시적일 수 있는 오류(kind: error)를 다시 대기열에 넣는다(같은 requestId → 중복 적용 없음).
    function requeue() {
      return enqueue(async () => {
        const all = (await S.get(null)) || {};
        let count = 0;
        for (const [key, entry] of Object.entries(all)) {
          if (!key.startsWith(REJECTED_PREFIX) || entry?.kind !== 'error' || !entry.op?.requestId) continue;
          await S.set({ [OP_PREFIX + entry.op.requestId]: entry.op });
          await safeRemove(key);
          count++;
        }
        return count;
      }).then(async count => { await processPending(); return count; });
    }
    // 요청자 메시지 처리: 남은 요청을 처리한 뒤 그 요청의 결과를 돌려준다.
    async function process(requestId) {
      const results = await processPending();
      if (results[requestId]) return results[requestId];
      if (recent.has(requestId)) return recent.get(requestId);
      const draft = await readDraft();
      if (draft.done[requestId]) return { ...(draft.opResults[requestId] || {}), status: 'duplicate', original: draft.done[requestId].s, requestId, draft };
      return { status: 'missing', requestId };
    }
    return { processPending, process, requeue };
  }

  root.DraftCoordinator = { create, migrate, requestTime, hashOp, KEY, OP_PREFIX, CONFLICT_PREFIX, BACKUP_PREFIX, REJECTED_PREFIX, REVIEW_PREFIX, QUEUE_STATUS_KEY, MAX_DONE };
})(typeof self !== 'undefined' ? self : globalThis);
