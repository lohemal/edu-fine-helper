(function () {
  // P1-R3 저장 구조 (docs/storage-design.md)
  //  - 팝업·편집기는 draft 를 직접 쓰지 않는다. 변경을 요청으로 만들어 자기 키 draftOp:<requestId> 에 기록하고,
  //    background service worker(shared/coordinator.js)가 유일한 작성자로서 순서대로 적용한다.
  //  - 성공은 background 가 draft 쓰기를 마친 뒤의 응답, 또는 draft.done(영속 완료 기록)에 requestId 가 나타난 것으로만 판단한다.
  //  - requestId 앞부분에 생성 시각을 넣는다(r1-<base36 ms>-…). background 는 재전송 때도 이 시각으로 만료 여부를 판정한다.
  const KEY = 'draft';
  const OP_PREFIX = 'draftOp:';
  const CONFLICT_PREFIX = 'draftConflict:';
  const defaultDraft = () => ({
    items: [], updatedAt: new Date().toISOString()
  });
  const isPromotionRow = item => /^(최저가|쿠폰적용가|할인적용가|할인가|쿠폰할인가|혜택가|판매가|상품금액|구매금액|총상품금액)/
    .test(String(item?.name || '').replace(/\s+/g, ''));
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const now = () => new Date().toISOString();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const newRequestId = () => `r1-${Date.now().toString(36)}-${globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)}`;
  const REJECTED_PREFIX = 'draftOpRejected:';
  const REVIEW_PREFIX = 'draftConflictReview:';
  const QUEUE_STATUS_KEY = 'draftQueueStatus';
  // B①-R(B1-N2): 종결 여부 — 영속 완료 기록(done)이 있으면 상태(applied·invalid·stale·rejected)와 무관하게 그 요청은 끝났다.
  //  응답이 유실돼도 저장된 결과(appliedResult)를 회수해 한 번만 소비한다. 적용(효과 반영) 여부는 아래 isApplied 로 따로 본다.
  const isTerminal = (draft, requestId) => Boolean(draft?.done?.[requestId]) || Boolean(draft?.appliedOps?.includes(requestId));
  // 적용 여부: 영속 완료 기록(done) 우선, P1-R3 형식(appliedOps)도 인정
  //  P2-2 B①: 완료 기록에는 applied 외 종결 결과(invalid·stale·rejected)도 있으므로 상태(s)가 applied 이거나 없을 때만 적용으로 본다.
  const isApplied = (draft, requestId) => {
    const done = draft?.done?.[requestId];
    return Boolean(done && (!done.s || done.s === 'applied')) || Boolean(draft?.appliedOps?.includes(requestId));
  };
  const appliedResult = (draft, requestId) => {
    const cached = draft?.opResults?.[requestId] || {};
    const done = draft?.done?.[requestId] || {};
    return { ...cached, status: cached.status || done.s || 'applied', conflictKey: cached.conflictKey ?? done.k ?? null, requestId, draft };
  };
  const cleanDraft = raw => {
    const draft = { ...defaultDraft(), ...(raw || {}) };
    draft.items = (draft.items || []).filter(item => !isPromotionRow(item));
    return draft;
  };
  async function readRaw() { return (await chrome.storage.local.get(KEY))[KEY]; }
  async function load() { return cleanDraft(await readRaw()); }

  // 저장소에 기록된 적용 결과를 기다린다(background 응답을 받지 못한 경우).
  function waitApplied(requestId, timeout) {
    return new Promise(resolve => {
      let done = false;
      const finish = value => { if (done) return; done = true; chrome.storage.onChanged?.removeListener?.(listener); clearTimeout(timer); resolve(value); };
      const check = draft => isTerminal(draft, requestId) ? finish(appliedResult(draft, requestId)) : null;
      const listener = (changes, area) => { if (area === 'local' && changes[KEY]) check(changes[KEY].newValue); };
      const timer = setTimeout(() => finish(null), timeout);
      chrome.storage.onChanged?.addListener(listener);
      readRaw().then(check, () => {});
    });
  }
  // 요청 제출. 반환 status:
  //   applied / duplicate : draft 에 반영됨(영속화 확인)
  //   stale / invalid / missing-conflict : 충돌 해결 요청이 적용되지 않음
  //   pending : 요청은 저장소에 기록됐지만 반영을 아직 확인하지 못함(background 가 나중에 적용)
  //   error   : background 가 적용에 실패함(요청 기록은 남아 있어 다시 시도·재시작 시 적용됨)
  // 요청 기록 자체를 쓰지 못하면 예외를 던진다(아무것도 저장되지 않음).
  async function submit(op, { timeout = 8000, confirmWait = 300 } = {}) {
    // P2-2 B①(§14-3-10-1): canonical 입력 도메인 밖 값이 있으면 요청을 기록하지 않고 거부한다(저장소 왕복에서 값이 바뀌기 전에 검사).
    try {
      globalThis.HelperUtils.canon(op);
    } catch (error) {
      if (error?.canonCode) return { status: 'error', error: `invalid-payload:${error.canonCode}`, requestId: op?.requestId || null };
      throw error;
    }
    const request = { ...clone(op), requestId: op.requestId || newRequestId(), createdAt: op.createdAt || now() };
    const existing = (await chrome.storage.local.get(OP_PREFIX + request.requestId))[OP_PREFIX + request.requestId];
    if (existing && contentKey(existing) !== contentKey(request)) {
      throw new Error('같은 요청 번호로 처리 대기 중인 다른 내용의 요청이 있어 덮어쓰지 않았습니다. 다시 시도해 주세요.');
    }
    await chrome.storage.local.set({ [OP_PREFIX + request.requestId]: request });
    let response = null;
    try {
      response = await Promise.race([
        chrome.runtime.sendMessage({ type: 'DRAFT_APPLY', requestId: request.requestId }),
        sleep(timeout).then(() => null)
      ]);
    } catch (error) {
      response = null; // background 중단·연결 실패 → 저장소에서 반영 여부를 확인
    }
    const result = response?.ok ? response.result : null;
    if (result && !['error', 'missing'].includes(result.status)) return { ...result, requestId: request.requestId };
    const applied = await waitApplied(request.requestId, confirmWait);
    if (applied) return applied;
    if (result?.status === 'error' || response?.ok === false) return { status: 'error', error: result?.error || response?.error, requestId: request.requestId };
    return { status: 'pending', requestId: request.requestId };
  }
  // 요청 내용 비교용(재전송 때 바뀌는 createdAt 등 제외). P2-2 B①: 조정자 요청 hash 와 같은 필드·같은 canonical 문자열.
  function contentKey(op) {
    return globalThis.HelperUtils.canon(globalThis.HelperUtils.opContent(op));
  }
  // 반영 대기 중인 요청이 나중에 적용되면 알린다(창이 열려 있는 동안).
  function watchApplied(requestId, callback) {
    let fired = false;
    const listener = (changes, area) => {
      const draft = area === 'local' && changes[KEY]?.newValue;
      if (!fired && isTerminal(draft, requestId)) {
        fired = true; // 같은 요청의 영속 결과는 한 번만 전달한다
        chrome.storage.onChanged.removeListener?.(listener);
        callback(appliedResult(draft, requestId));
      }
    };
    chrome.storage.onChanged?.addListener(listener);
    return () => chrome.storage.onChanged.removeListener?.(listener);
  }
  // 저장소의 모든 미해결 충돌 기록(오래된 순). 메모리 상태가 아니라 항상 저장소에서 읽는다.
  //  P1-R5: 미해결 여부는 draft.openConflicts(충돌 생성·해결과 같은 쓰기로 관리)로만 판단한다.
  //  열린 목록에 없는 키는 해결됐거나 해결 여부를 증명할 수 없는 과거 기록이며, background 가 정리·검토 격리한다.
  //  열린 목록이 아직 없는 이전 데이터는 해결 증거(resolved)가 없는 키를 미해결로 본다(미해결을 숨기지 않음).
  //  P1-R6(R12): 상세 기록 키가 아니라 열린 표식(openConflicts)을 기준으로 열거한다.
  //   1) 열린 표식 + 상세 기록 → 정상 미해결 충돌
  //   2) 열린 표식만 → 상세 기록 누락 무결성 오류(missing: true) — 숨기지 않고 미해결로 센다(Excel 차단)
  //   3) 열린 표식이 없는 이전 데이터 → 해결 증거(resolved)가 없는 상세 기록을 미해결로(기존 호환)
  //   4) 열린 표식이 있는 데이터에서 표식 없는 과거 상세 기록 → 미해결 아님(background 가 증거로 정리·검토 격리)
  //  조회 자체가 실패하면 예외를 그대로 던진다(호출 측이 "확인 불가"로 처리).
  async function listConflicts() {
    const all = (await chrome.storage.local.get(null)) || {};
    const draft = all[KEY] || {};
    const open = draft.openConflicts && typeof draft.openConflicts === 'object' ? draft.openConflicts : null;
    const resolved = draft.resolved || {};
    const records = new Map(Object.entries(all)
      .filter(([key, value]) => key.startsWith(CONFLICT_PREFIX) && value)
      .map(([key, value]) => [key.slice(CONFLICT_PREFIX.length), { key, value }]));
    const list = [];
    if (open) {
      for (const [id, mark] of Object.entries(open)) {
        const found = records.get(id);
        if (found) list.push({ key: found.key, id: found.value.id || id, ...found.value });
        else list.push({ key: CONFLICT_PREFIX + id, id, missing: true, items: [], createdAt: Number.isFinite(mark?.t) ? new Date(mark.t).toISOString() : '' });
      }
    } else {
      for (const [id, found] of records) if (!resolved[id]) list.push({ key: found.key, id: found.value.id || id, ...found.value });
    }
    // P2-2 B①(정책 ②): 검토 격리된 P1-R2 기록(openLegacyReviews)도 미해결로 돌려준다 — 일반 충돌과 구분되게 legacyReview 표식을 달고,
    //  기록 내용(base/local/remote)은 그대로 보여 준다(자동 해결·덮어쓰기 없음). 미해결로 세므로 Excel 차단(Q1)이 유지된다.
    const legacyOpen = draft.openLegacyReviews && typeof draft.openLegacyReviews === 'object' ? draft.openLegacyReviews : {};
    for (const [id, mark] of Object.entries(legacyOpen)) {
      const review = Object.entries(all).find(([key, value]) => key.startsWith(REVIEW_PREFIX) && value?.conflictId === id && value?.kind === 'legacy-p1r2');
      if (review) list.push({ ...review[1].record, key: review[0], id, legacyReview: true });
      else list.push({ key: REVIEW_PREFIX + id, id, legacyReview: true, missing: true, items: [], createdAt: Number.isFinite(mark?.t) ? new Date(mark.t).toISOString() : '' });
    }
    // 해결할 수 있는 정상 충돌을 먼저, 상세 기록이 없는 충돌은 뒤에(오래된 순)
    return list.sort((a, b) => (Number(Boolean(a.missing)) - Number(Boolean(b.missing)))
      || String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.id).localeCompare(String(b.id)));
  }

  // 저장 대기열 상태: background 정체 원인, 대기 요청 수, 적용하지 않고 보관(격리)한 요청 수와 사유
  async function queueStatus() {
    const all = (await chrome.storage.local.get(null)) || {};
    const status = all[QUEUE_STATUS_KEY] || {};
    const quarantined = Object.entries(all).filter(([key]) => key.startsWith(REJECTED_PREFIX)).map(([, value]) => value);
    // B①-R(B1-N4): 검토 격리 기록 중 열린 구형(P1-R2) 검토는 Excel 을 막으므로(Q1) 따로 센다. review 는 Excel 을 막지 않는 기록만.
    const openLegacy = (all[KEY] && typeof all[KEY].openLegacyReviews === 'object' && all[KEY].openLegacyReviews) || {};
    const reviewEntries = Object.entries(all).filter(([key]) => key.startsWith(REVIEW_PREFIX));
    const legacyReviewOpen = Object.keys(openLegacy).length;
    const review = reviewEntries.filter(([, value]) => value?.kind !== 'legacy-p1r2').length;
    // QUARANTINE_BUDGET: 격리 원문 보관 상한 도달(조정자와 같은 기준). 기존 보관 기록은 지우지 않고 알리기만 한다.
    const quarantineLimited = quarantined.length >= globalThis.HelperUtils.QUARANTINE_BUDGET;
    const limitReason = `격리 보관 한도(${globalThis.HelperUtils.QUARANTINE_BUDGET}건)에 도달해 같은 요청 번호로 다시 온 다른 내용은 원문 없이 요약만 기록합니다(기존 보관 기록은 지우지 않음)`;
    return {
      state: status.state || 'ok', kind: status.kind || '', reason: status.reason || '', since: status.at || '',
      pending: Object.keys(all).filter(key => key.startsWith(OP_PREFIX)).length,
      quarantined: quarantined.length,
      review,
      legacyReviewOpen,
      quarantineLimited,
      quarantinedErrors: quarantined.filter(entry => entry?.kind === 'error').length,
      quarantinedReasons: [...new Set([...quarantined.map(entry => entry?.reason).filter(Boolean), ...(quarantineLimited ? [limitReason] : [])])]
    };
  }
  // 사용자 복구: 오류로 보관된 요청 다시 대기열에 넣기 + 남은 요청 처리 다시 시도
  async function retryQueue() {
    try { await chrome.runtime.sendMessage({ type: 'DRAFT_REQUEUE' }); } catch (error) { /* background 기동 실패는 상태 조회로 안내 */ }
    try { await chrome.runtime.sendMessage({ type: 'DRAFT_PROCESS' }); } catch (error) { /* 위와 같음 */ }
    return queueStatus();
  }

  // 편집기 동기화
  //  - base: 편집기 내용의 기준(품목별 저장소 값과 버전 rev). 편집기 품목과 base 의 차이가 저장할 변경이다.
  //  - 저장 요청은 한 번에 하나(직렬화). 요청에는 품목별 baseRev 를 담아 background 가 다른 창의 변경과 비교한다.
  //  - 저장소 변경(다른 창의 요청 반영)을 받으면, 편집기에서 고치지 않은 품목만 새 값으로 바꾸고,
  //    고친 품목은 편집기 값과 기존 baseRev 를 유지한다 → 다음 저장 때 background 가 충돌을 감지·보존한다.
  function createEditorSync({ getItems, setItems, delay = 250, onState = () => {}, onConflicts = () => {}, onQueueStatus = () => {} }) {
    let queueTimer = null;
    // 대기열 상태 변화(정체·격리·대기 요청)는 짧게 모아서 한 번 조회해 알린다.
    const onQueue = () => { clearTimeout(queueTimer); queueTimer = setTimeout(async () => { try { onQueueStatus(await queueStatus()); } catch (error) { console.error(error); } }, 30); };
    const cmp = item => {
      if (!item) return 'null';
      const normalized = HelperUtils.normalizeItem({ ...item, id: item.id || 'noid' });
      delete normalized.unitPrice;
      return JSON.stringify(normalized);
    };
    let base = new Map();
    let baseSeq = 0;
    let inflight = null;       // { requestId, changes: Map, sent: Map, waiting }
    let lastError = null;
    let timer = null;
    let conflicts = [];
    let chain = Promise.resolve();
    const enqueue = task => { const run = chain.then(task); chain = run.catch(() => {}); return run; };
    const emit = () => { try { onState(state(), lastError); } catch (error) { console.error(error); } };
    function setBase(raw) {
      const revs = raw?.revs || {};
      base = new Map((raw?.items || []).filter(item => item?.id).map(item => [item.id, { item: clone(item), rev: revs[item.id] ?? 0 }]));
      baseSeq = raw?.seq || 0;
    }
    function changes() {
      const local = getItems();
      const localById = new Map(local.map(item => [item.id, item]));
      const out = new Map();
      for (const [id, item] of localById) {
        const entry = base.get(id);
        if (!entry) out.set(id, { id, item: clone(item), baseRev: null });
        else if (cmp(item) !== cmp(entry.item)) out.set(id, { id, item: clone(item), baseRev: entry.rev });
      }
      for (const [id, entry] of base) if (!localById.has(id)) out.set(id, { id, item: null, baseRev: entry.rev });
      return out;
    }
    const dirty = () => changes().size > 0;
    function state() {
      if (inflight) return inflight.waiting ? (lastError ? 'error' : 'waiting') : 'saving';
      if (lastError) return 'error';
      if (timer || dirty()) return 'pending';
      return conflicts.length ? 'conflict' : 'saved';
    }
    // 저장소 draft 를 편집기 상태에 반영한다. ownResult 가 있으면 이 편집기 요청의 결과다.
    function adopt(raw, ownResult = null) {
      const items = raw?.items || [];
      const revs = raw?.revs || {};
      const next = new Map(items.filter(item => item?.id).map(item => [item.id, { item: clone(item), rev: revs[item.id] ?? 0 }]));
      const own = ownResult && inflight && ownResult.requestId === inflight.requestId ? inflight : null;
      const conflicted = new Set(ownResult?.conflicts || []);
      const local = getItems();
      const localById = new Map(local.map(item => [item.id, item]));
      const nextBase = new Map();
      const nextLocal = new Map();
      for (const id of new Set([...localById.keys(), ...base.keys(), ...next.keys()])) {
        const mine = localById.get(id) || null;
        const old = base.get(id);
        const fresh = next.get(id);
        const sent = own?.changes.get(id);
        if (sent) {
          const editedAfterSend = cmp(mine) !== own.sent.get(id);
          if (fresh) nextBase.set(id, fresh);
          nextLocal.set(id, conflicted.has(id) && !editedAfterSend ? (fresh ? fresh.item : null) : mine);
          continue;
        }
        const changedHere = cmp(mine) !== cmp(old ? old.item : null);
        if (!changedHere) {
          if (fresh) nextBase.set(id, fresh);
          nextLocal.set(id, fresh ? fresh.item : null);
        } else {
          if (old) nextBase.set(id, old);
          else if (fresh && cmp(fresh.item) === cmp(mine)) nextBase.set(id, fresh);
          nextLocal.set(id, mine);
        }
      }
      const ordered = [];
      for (const item of local) { const value = nextLocal.get(item.id); if (value) ordered.push(value); }
      for (const item of items) if (item?.id && !localById.has(item.id) && nextLocal.get(item.id)) ordered.push(nextLocal.get(item.id));
      base = nextBase;
      baseSeq = raw?.seq || 0;
      const changed = ordered.length !== local.length || ordered.some((item, index) => cmp(item) !== cmp(local[index]));
      if (changed) setItems(ordered);
    }
    function finishInflight(result) {
      adopt(result.draft, result);
      inflight = null;
      lastError = null;
      emit();
      if (dirty()) flush();
    }
    // 적용되지 않은 종결(rejected 등) — 진행 중 요청을 끝내고 오류로 알린다. 같은 편집을 새 요청으로 자동 재전송하지 않는다(send 의 rejected 처리와 같음).
    function settleTerminal(raw, result) {
      inflight = null;
      lastError = new Error(result.reason || result.error || '저장 요청이 적용되지 않았습니다.');
      adopt(raw);
      emit();
    }
    async function send() {
      inflight.op ??= { type: 'patch', source: 'editor', requestId: inflight.requestId, createdAt: now(), baseSeq, changes: [...inflight.changes.values()] };
      const result = await submit(inflight.op);
      if (!inflight || inflight.requestId !== result.requestId) return; // 저장소 변경 통지로 이미 처리됨
      if (['applied', 'duplicate'].includes(result.status) && result.draft) return finishInflight(result);
      if (result.status === 'rejected') {
        inflight = null;
        lastError = new Error(result.reason || '저장 요청이 적용되지 않고 보관되었습니다.');
        emit();
        return;
      }
      inflight.waiting = true;
      lastError = result.status === 'error' ? new Error(result.error || '저장 요청을 적용하지 못했습니다.') : null;
      emit();
    }
    function flush() {
      clearTimeout(timer);
      timer = null;
      return enqueue(async () => {
        if (inflight) {
          // 반영 확인 대기 중인 요청은 같은 requestId 로 다시 처리를 요청한다(중복 적용 없음).
          if (inflight.waiting) { inflight.waiting = false; lastError = null; emit(); await send().catch(error => { inflight.waiting = true; lastError = error; emit(); }); }
          return;
        }
        const diff = changes();
        if (!diff.size) { emit(); return; }
        inflight = { requestId: newRequestId(), changes: diff, sent: new Map([...diff].map(([id, change]) => [id, cmp(change.item)])), waiting: false };
        emit();
        try {
          await send();
        } catch (error) {
          // 요청 기록을 쓰지 못함 → 아무것도 저장되지 않았다. 변경은 편집기에 남아 있어 다시 시도할 수 있다.
          inflight = null;
          lastError = error;
          emit();
        }
      });
    }
    function markDirty() {
      clearTimeout(timer);
      timer = setTimeout(flush, delay);
      emit();
    }
    // 조회 실패 시 이전 목록을 유지하고 예외를 던진다(미해결 충돌을 0건으로 바꾸지 않음).
    async function refreshConflicts() {
      conflicts = await listConflicts();
      onConflicts(conflicts);
      emit();
      return conflicts;
    }
    const refreshQuietly = () => refreshConflicts().catch(error => console.error('[에듀파인 품의 도우미] 충돌 상태 조회 실패', error));
    function onStorageChanged(changesMap, area) {
      if (area !== 'local') return;
      if (changesMap[KEY]) {
        const raw = changesMap[KEY].newValue;
        if (inflight && isTerminal(raw, inflight.requestId)) {
          // B①-R(B1-N2): 응답이 유실된 뒤 저장된 결과만 보이는 경우 — applied 면 반영, 그 밖의 종결이면 진행 중 상태만 정리한다.
          const result = appliedResult(raw, inflight.requestId);
          if (isApplied(raw, inflight.requestId)) finishInflight(result);
          else settleTerminal(raw, result);
        } else {
          adopt(raw);
          emit();
        }
      }
      if (Object.keys(changesMap).some(key => key.startsWith(CONFLICT_PREFIX)) || changesMap[KEY]?.newValue?.resolved || changesMap[KEY]?.newValue?.openConflicts) refreshQuietly();
      if (Object.keys(changesMap).some(key => key.startsWith(REJECTED_PREFIX) || key === QUEUE_STATUS_KEY || key.startsWith(OP_PREFIX) || key.startsWith('draftConflictReview:'))) onQueue();
    }
    function initialize(raw) {
      setBase(raw);
      chrome.storage.onChanged?.addListener(onStorageChanged);
      emit();
      onQueue();
      return refreshConflicts();
    }
    // 충돌 해결 요청. 반환: 'applied' | 'stale' | 'error' | 'invalid' | 'pending'
    //  P2-2 B①: seenGen = 편집기가 표시한 기록의 세대(gen). 없으면 싣지 않는다(보정하지 않음 — 조정자가 판정).
    async function resolve(conflictId, choices, seenGen) {
      return enqueue(async () => {
        let result;
        try {
          result = await submit({ type: 'resolve', source: 'editor', conflictId, choices, ...(seenGen !== undefined && seenGen !== null ? { seenGen } : {}) });
        } catch (error) {
          return { status: 'error', error: String(error?.message || error) };
        }
        if (result.draft && ['applied', 'duplicate'].includes(result.status)) { adopt(result.draft); emit(); }
        await refreshConflicts();
        return result;
      });
    }
    return {
      initialize, markDirty, flush, resolve, refreshConflicts, state,
      conflicts: () => conflicts,
      hasUnsaved: () => Boolean(inflight) || Boolean(timer) || Boolean(lastError) || dirty()
    };
  }
  window.DraftStore = { load, readRaw, submit, watchApplied, listConflicts, queueStatus, retryQueue, defaultDraft, cleanDraft, createEditorSync, newRequestId };
})();
