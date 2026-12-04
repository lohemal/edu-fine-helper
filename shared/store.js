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
  // B①-R6(§14-7-13 요청 ID 규칙): crypto.randomUUID 로만 만든다. 쓸 수 없으면 약한 난수로 대체하지 않고 요청 생성을 실패시킨다(저장소 무변경).
  //  기존 ID(옛 형식 포함)를 읽는 경로는 바꾸지 않는다.
  const newRequestId = () => {
    const uuid = typeof globalThis.crypto?.randomUUID === 'function' ? globalThis.crypto.randomUUID() : null;
    if (!uuid) {
      const error = new Error('요청 번호를 만들 수 없어(crypto.randomUUID 사용 불가) 저장하지 않았습니다. 브라우저를 최신 버전으로 업데이트해 주세요.');
      error.code = 'request-id-unavailable';
      error.retryable = false;
      throw error;
    }
    return `r1-${Date.now().toString(36)}-${uuid}`;
  };
  const REJECTED_PREFIX = 'draftOpRejected:';
  const REVIEW_PREFIX = 'draftConflictReview:';
  const QUEUE_STATUS_KEY = 'draftQueueStatus';
  // 적용 여부: 영속 완료 기록(done) 우선, P1-R3 형식(appliedOps)도 인정
  //  P2-2 B①: 완료 기록에는 applied 외 종결 결과(invalid·stale·rejected)도 있으므로 상태(s)가 applied 이거나 없을 때만 적용으로 본다.
  const isApplied = (draft, requestId) => {
    const done = draft?.done?.[requestId];
    return Boolean(done && (!done.s || done.s === 'applied')) || Boolean(draft?.appliedOps?.includes(requestId));
  };

  // B①-R2(§14-7-5 C2·C4): 응답 유실 회수 — 이 페이지에서 보낸 요청의 내용 hash 와 보내기 전 상태를 기억해 두고,
  //  저장된 완료 기록이 "바로 그 내용"의 결과인지 확인한 뒤에만 돌려준다. 확인할 수 없으면 성공으로 보지 않는다.
  const submitted = new Map(); // requestId → { h2, hLegacy, priorDone, priorH, priorRn }
  const MAX_SUBMITTED = 200; // B①-R3(N7): 정확히 200건(추가 전에 비운다)
  const UNVERIFIED = '저장된 처리 결과가 이 요청의 내용과 같은지 확인할 수 없어 저장 성공으로 보지 않습니다.';
  const unverifiedResult = requestId => ({ status: 'error', unverified: true, code: 'request-content-unverifiable', error: UNVERIFIED, requestId });
  function rememberSubmitted(request, draftBefore) {
    const U = globalThis.HelperUtils;
    const done = draftBefore?.done?.[request.requestId];
    const info = {
      h2: U.canonDigestSync('op:v1', U.opContent(request)),
      hLegacy: U.legacyOpHash(request),
      priorDone: Boolean(done),
      priorH: done?.h || null,
      priorRn: done?.capped?.rn || 0,
      type: request.type, // HEAD N-2b: 회수 상세 투영의 (op type, status, e) 결속
      raw: JSON.stringify(request) // A2 §4: 판독 불가 격리 기록과의 원문 결속(이 페이지 메모리만, 저장하지 않음)
    };
    submitted.delete(request.requestId);
    while (submitted.size >= MAX_SUBMITTED) submitted.delete(submitted.keys().next().value);
    submitted.set(request.requestId, info);
    return info;
  }
  // 저장된 draft 에서 requestId 의 결과를 회수한다. 반환: 종결 결과 / null(아직 이 요청의 종결 아님).
  // HEAD N-2b: status 는 strict-valid done(hv2·h 가 이 요청 내용 hash 와 일치·형식 정상)만 권위. hashless·hv1·형식 손상·digest 불일치·
  //  판독 불가 → unverified(성공·실패 귀속 없음 — RB-5). opResults 는 (op type, status, e) 행의 검증된 상세로만(K-1·RB-3).
  //  import applied 인데 검증된 상세가 없으면 unverified(보류·불완전을 성공으로 표시하지 않음 — RB-4). 저장소 원값은 descriptor 로만 판독.
  function ownField(container, key) {
    try {
      if (container === null || typeof container !== 'object') return { present: false, ok: container === undefined || container === null };
      const proto = Object.getPrototypeOf(container);
      if (proto !== null && Object.getPrototypeOf(proto) !== null) return { ok: false }; // realm 무관 평범 객체(utils 판독기와 같은 규칙)
      const d = Object.getOwnPropertyDescriptor(container, key);
      if (d === undefined) return { present: false, ok: true };
      if (!('value' in d)) return { ok: false };
      return { present: true, ok: true, value: d.value };
    } catch (error) { return { ok: false }; }
  }
  function recoverResult(draft, requestId) {
    const U = globalThis.HelperUtils;
    const doneBox = ownField(draft, 'done');
    if (!doneBox.ok) return unverifiedResult(requestId);
    const doneEntry = doneBox.present ? ownField(doneBox.value, requestId) : { present: false, ok: true };
    if (!doneEntry.ok) return unverifiedResult(requestId);
    if (!doneEntry.present) return Array.isArray(draft?.appliedOps) && draft.appliedOps.includes(requestId) ? unverifiedResult(requestId) : null;
    const info = submitted.get(requestId);
    if (!info) return unverifiedResult(requestId);
    const terminal = U.strictDoneStatus(doneEntry.value, info.h2);
    if (!terminal) return unverifiedResult(requestId);
    const resultsBox = ownField(draft, 'opResults');
    const cachedEntry = resultsBox.ok && resultsBox.present ? ownField(resultsBox.value, requestId) : { present: false, ok: true };
    const cached = cachedEntry.ok && cachedEntry.present ? cachedEntry.value : undefined;
    const projected = U.resultDetails(cached, { opType: info.type, status: terminal.status, e: terminal.code, k: terminal.k, requestId });
    if (terminal.status === 'applied') {
      if (!projected.ok && info.type === 'import') return unverifiedResult(requestId);
      const base = { ...(projected.ok ? projected.details : {}), conflictKey: terminal.k ?? null, requestId, draft };
      // 재전송(보내기 전에 이미 완료 기록이 있었음)의 applied 는 조정자 직접 응답과 같게 duplicate(N6)
      return info.priorDone ? { ...base, status: 'duplicate', original: 'applied' } : { ...base, status: 'applied' };
    }
    return { ...(projected.ok ? projected.details : {}), status: terminal.status, ...(terminal.code ? { code: terminal.code } : {}), requestId, draft };
  }
  // 저장 실패로 끝난 종결 결과(직접 응답·지연 수신 공통)
  const FAILED_TERMINAL = ['rejected', 'invalid', 'stale', 'missing-conflict'];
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
      const check = draft => { const result = recoverResult(draft, requestId); if (result) finish(result); };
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
    let request = { ...clone(op), requestId: op.requestId || newRequestId(), createdAt: op.createdAt || now() };
    // B①-R6(§14-7-13 D-4): 이 페이지에서 'request-overwritten' 을 받은 요청의 재시도는 새 requestId 로 보낸다
    //  (원래 ID 에는 이 내용의 결과가 없음을 다시 확인한 뒤). 같은 원래 ID 의 이후 재시도는 같은 새 ID 로 이어진다.
    let reissuedFrom = null;
    const content = contentKey(request);
    const mapped = reissued.get(request.requestId);
    if (mapped && mapped.content === content) { reissuedFrom = request.requestId; request = mapped.request; }
    else if (overwritten.get(request.requestId) === content) {
      const raw = (await chrome.storage.local.get(KEY))[KEY];
      const prior = raw?.done?.[request.requestId];
      const mine = globalThis.HelperUtils.canonDigestSync('op:v1', globalThis.HelperUtils.opContent(request));
      overwritten.delete(request.requestId);
      if (!(prior && prior.h === mine)) {
        const fresh = { ...request, requestId: newRequestId(), createdAt: now() };
        reissued.set(request.requestId, { content, request: fresh });
        reissuedFrom = request.requestId;
        request = fresh;
      }
    }
    const result = await submitRequest(request, timeout, confirmWait);
    return reissuedFrom ? { ...result, reissuedFrom } : result;
  }
  const overwritten = new Map(); // requestId → 덮인 요청 내용(canonical) — 이 페이지 메모리
  const reissued = new Map(); // 원래 requestId → { content, request(새 ID) }
  async function submitRequest(request, timeout, confirmWait) {
    const before = await chrome.storage.local.get([OP_PREFIX + request.requestId, KEY]);
    const existing = before[OP_PREFIX + request.requestId];
    // B①-R6(§14-7-13 D-4 C안 ①②): 같은 번호의 다른 내용 대기 요청이 보이면 덮어쓰지 않고 재시도 가능한 예외(P1 계약 유지:
    //  code 'request-id-busy', retryable true). retryable 은 "같은 ID 그대로 다시 보내도 된다"는 뜻이 아니다 — 이 페이지에서 같은 내용을
    //  다시 보내면 새 requestId 로 바꿔 보낸다(아래 overwritten 기억 → 재발급). 같은 내용이면 다시 쓰지 않는다(조정자의 phase1 표지 보존).
    //  서로 다른 페이지의 동시 쓰기는 이 확인으로 막을 수 없다(보장 밖 — 아래 재읽기로 탐지만).
    let sameExisting = false;
    if (existing !== undefined) {
      try { sameExisting = contentKey(existing) === contentKey(request); } catch (error) { sameExisting = false; }
      if (!sameExisting) {
        overwritten.set(request.requestId, contentKey(request));
        const busy = new Error('같은 요청 번호로 처리 대기 중인 다른 내용의 요청이 있어 덮어쓰지 않았습니다. 다시 시도하면 새 요청 번호로 보냅니다.');
        busy.code = 'request-id-busy';
        busy.retryable = true;
        busy.requestId = request.requestId;
        throw busy;
      }
    }
    const info = rememberSubmitted(request, before[KEY]);
    if (!sameExisting) await chrome.storage.local.set({ [OP_PREFIX + request.requestId]: request });
    // B①-R6(D-4 C안 ③④, A11): 같은 requestId 로 다른 페이지의 다른 내용이 요청 키를 덮었는지 곧바로 다시 읽어 확인한다.
    //  CAS 가 없어 탐지만 가능하다 — 덮어쓰기 방지·덮인 원문 복구·닫힌 페이지로의 전달은 보장하지 않는다.
    const after = await chrome.storage.local.get([OP_PREFIX + request.requestId, KEY]);
    const stored = after[OP_PREFIX + request.requestId];
    if (stored !== undefined) {
      let same = false;
      try { same = contentKey(stored) === contentKey(request); } catch (error) { same = false; }
      const done = after[KEY]?.done?.[request.requestId];
      if (!same && !(done && done.h === info.h2)) {
        overwritten.set(request.requestId, contentKey(request));
        return { status: 'error', retryable: true, code: 'request-overwritten', error: '같은 요청 번호로 다른 창의 요청이 기록되어 이 요청이 저장되지 않았습니다. 다시 시도하면 새 요청 번호로 보냅니다.', requestId: request.requestId };
      }
    }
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
    // B①-R3(R3-4): 보내기 전부터 hash 없는 완료 기록이 있던 requestId — 조정자는 같은 요청으로 보고 저장 결과를 돌려주지만
    //  이 내용의 결과인지 검증할 수 없으므로 상태와 무관하게 검증 불가로 돌려준다.
    if (result && info.priorDone && !info.priorH) return unverifiedResult(request.requestId);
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
  // 반영 대기 중인 요청의 종결 결과를 알린다(창이 열려 있는 동안). B①-R2(§14-7-5 C5):
  //  변경 listener 를 먼저 등록하고 곧바로 저장소를 읽어 등록 전에 이미 저장된 결과도 잡는다. fired 로 정확히 1회만 통지한다.
  //  B①-R3(N5): 해제 함수는 취소 표시를 남겨, 해제 뒤 끝난 초기 조회·변경 통지가 callback 을 부르지 않는다.
  function watchApplied(requestId, callback) {
    let fired = false;
    let cancelled = false;
    const deliver = draft => {
      if (fired || cancelled || !draft) return;
      const result = recoverResult(draft, requestId);
      if (!result) return;
      fired = true;
      chrome.storage.onChanged?.removeListener?.(listener);
      callback(result);
    };
    // A2 §4(2026-12-03): 판독 불가 요청은 조정자가 done 을 만들지 않고 고정 key 격리 기록만 남긴다 — 같은 requestId 의 그 기록이 생기면
    //  기존 unverified 응답 형식으로 1회 통지(성공·적용 아님). 이 페이지가 보낸 요청이면 원문이 같을 때만. 통지를 놓쳐도 한 번 더 다시 읽는다.
    const payloadKey = `draftOpRejected:${requestId}:invalid-payload`;
    const deliverPayload = record => {
      if (fired || cancelled || !record || typeof record !== 'object' || record.kind !== 'invalid-payload' || record.op?.requestId !== requestId) return;
      const mine = submitted.get(requestId);
      if (mine?.raw !== undefined && JSON.stringify(record.op) !== mine.raw) return;
      fired = true;
      chrome.storage.onChanged?.removeListener?.(listener);
      callback(unverifiedResult(requestId));
    };
    const readAll = () => chrome.storage.local.get([KEY, payloadKey]).then(got => { deliver(got[KEY]); deliverPayload(got[payloadKey]); }, () => {});
    const listener = (changes, area) => {
      if (area !== 'local') return;
      if (changes[KEY]) deliver(changes[KEY].newValue);
      if (changes[payloadKey]) deliverPayload(changes[payloadKey].newValue);
    };
    chrome.storage.onChanged?.addListener(listener);
    readAll();
    const recheck = setTimeout(() => { if (!fired && !cancelled) readAll(); }, 5000);
    return () => { cancelled = true; clearTimeout(recheck); chrome.storage.onChanged?.removeListener?.(listener); };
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
  // snapshot: 호출자가 이미 읽은 chrome.storage.local.get(null) 결과(편집기 Excel C1/C2 — 충돌 판정과 행을 같은 snapshot 에서). 없으면 새로 읽는다.
  // M-SI2-2: S1 상세 groups → 편집기 묶음 보기(묶음 순서로 이어 붙인 전역 순번 = 조정자 identity-resolve 순번)
  function groupViews(groups) {
    let offset = 0;
    return groups.map(group => {
      const incoming = Array.isArray(group?.incoming) ? group.incoming : [];
      const view = { reason: typeof group?.reason === 'string' ? group.reason : '', incoming: incoming.map((item, index) => ({ index: offset + index, item })), candidates: Array.isArray(group?.candidates) ? group.candidates : [] };
      offset += incoming.length;
      return view;
    });
  }
  async function listConflicts(snapshot) {
    const all = (snapshot !== undefined ? snapshot : await chrome.storage.local.get(null)) || {};
    const U = globalThis.HelperUtils;
    const draft = U.isPlainObject(all[KEY]) ? all[KEY] : {};
    // B①-R6(§14-7-13 D-2·I11): 열린 목록 컨테이너가 손상되면 recoveryNeeded 항목으로 Excel 을 막는다(원값은 건드리지 않음).
    //  B②(§14-7-15): openIdentityReviews(S1 포인터 목록) 손상도 같은 규칙.
    const corrupt = ['openConflicts', 'openLegacyReviews', 'openIdentityReviews'].filter(field => draft[field] !== undefined && draft[field] !== null && !U.isPlainObject(draft[field]));
    const open = U.isPlainObject(draft.openConflicts) ? draft.openConflicts : null;
    const resolved = U.isPlainObject(draft.resolved) ? draft.resolved : {};
    // B①-R4(§14-7-9 R4-3): 구형 원본 draftConflict 키는 보존된다 — 구형 검토 표식이 있는 id 는 일반 충돌로 세지 않는다(구형 항목 하나로만).
    const legacyOpen = U.isPlainObject(draft.openLegacyReviews) ? draft.openLegacyReviews : {};
    // B①-R6(I1·D-3): 키 존재 기준(값이 falsy 여도 포함). 정상 일반 충돌 기록만 일반 충돌로 보고, 그 밖은 구형 흔적으로 본다.
    const records = new Map(Object.keys(all).filter(key => key.startsWith(CONFLICT_PREFIX)).map(key => [key.slice(CONFLICT_PREFIX.length), { key, value: all[key] }]));
    const regular = (id, found) => U.isRegularConflictRecord(found.value, id);
    const list = [];
    if (open) {
      for (const [id, mark] of Object.entries(open)) {
        if (legacyOpen[id]) continue;
        const found = records.get(id);
        if (found && regular(id, found)) list.push({ key: found.key, id: found.value.id || id, ...found.value });
        else if (!found) list.push({ key: CONFLICT_PREFIX + id, id, missing: true, items: [], createdAt: Number.isFinite(mark?.t) ? new Date(mark.t).toISOString() : '' });
      }
    } else {
      for (const [id, found] of records) if (regular(id, found) && !resolved[id] && !legacyOpen[id]) list.push({ key: found.key, id: found.value.id || id, ...found.value });
    }
    // P2-2 B①(정책 ②): 검토 격리된 P1-R2 기록(openLegacyReviews)도 미해결로 돌려준다 — 일반 충돌과 구분되게 legacyReview 표식을 달고,
    //  기록 내용(base/local/remote)은 그대로 보여 준다(자동 해결·덮어쓰기 없음). 미해결로 세므로 Excel 차단(Q1)이 유지된다.
    for (const [id, mark] of Object.entries(legacyOpen)) {
      // B①-R3(§14-7-7 R3-2): 조정자와 같은 분류(고르지 않음). B①-R4(R4-1·R4-2): 분류는 표시용 — 표식이 있으면 분류와 무관하게
      //  recoveryNeeded 로 목록에 남겨 Q1 차단을 유지한다(닫는 경로 없음). 정합 형태가 아니면 missing(정보 불완전).
      const cls = globalThis.HelperUtils.legacyCandidatesOf(all, id, mark);
      const info = { id, legacyReview: true, recoveryNeeded: true, legacyState: cls.state, candidateCount: cls.count, candidateKeys: cls.keys, candidates: cls.candidates.map(globalThis.HelperUtils.legacyCandidateView), markedAt: mark?.at || null };
      if (cls.state === 'consistent') list.push({ ...cls.candidates[0].value.record, key: cls.keys[0], ...info });
      else list.push({ key: cls.keys[0] || REVIEW_PREFIX + id, ...info, missing: true, items: [], createdAt: Number.isFinite(mark?.t) ? new Date(mark.t).toISOString() : '' });
    }
    // B①-R6(I6·I11): 표식 없는 구형 흔적 — 정상 기록이 아닌 원본 키, legacy 사본만 남은 id — 도 조정자가 표식을 복구하기 전부터 recoveryNeeded 로 센다.
    const traces = new Map();
    for (const [id, found] of records) if (!legacyOpen[id] && !regular(id, found)) traces.set(id, found.key);
    for (const [key, entry] of Object.entries(all)) {
      if (key.startsWith(REVIEW_PREFIX) && entry?.kind === 'legacy-p1r2' && typeof entry.conflictId === 'string' && entry.conflictId && !legacyOpen[entry.conflictId] && !traces.has(entry.conflictId)) traces.set(entry.conflictId, key);
    }
    for (const [id, key] of traces) {
      const cls = U.legacyCandidatesOf(all, id, undefined);
      list.push({ key, id, legacyReview: true, recoveryNeeded: true, unmarked: true, missing: true, legacyState: cls.state, candidateCount: cls.count, candidateKeys: cls.keys, candidates: cls.candidates.map(U.legacyCandidateView), items: [], createdAt: '' });
    }
    // B②(§14-7-15): S1 포인터가 손상됐거나 가리키는 상세가 없거나 손상이면 recoveryNeeded 로 Excel 을 막는다.
    //  P2-2e2(2026-12-04 사용자 승인 A, Q1·SI10): 정상 포인터(정상 상세)도 열린 S1 으로 목록에 넣어 Excel 을 막고 편집기에 표시한다(해결 전까지, 자동 종료 없음).
    const identity = U.isPlainObject(draft.openIdentityReviews) ? draft.openIdentityReviews : {};
    for (const [reviewId, pointer] of Object.entries(identity)) {
      const key = U.isPlainObject(pointer) && typeof pointer.gen === 'string' && pointer.gen ? `${U.IDENTITY_PREFIX}${reviewId}:${pointer.gen}` : null;
      if (key && U.hasKey(all, key) && U.isRegularIdentityDetail(all[key], key)) {
        const detail = all[key];
        // S1 수동 폐기 token(2026-12-04 승인): 상세 원값의 SRV1 digest(조정자 rawDigest 와 같은 정의). 계산할 수 없으면 null(폐기 버튼 없음).
        let recordDigest = null;
        try { const copy = U.a2.realmCopy(detail); const r = copy.ok ? U.srv1.digest(copy.value) : { ok: false }; recordDigest = r.ok ? r.digest : null; } catch (error) { recordDigest = null; }
        list.push({ key, id: `identity:${reviewId}`, identityReview: true, reviewId, gen: pointer.gen, recordDigest, mall: typeof detail.mall === 'string' ? detail.mall : '', reason: typeof detail.reason === 'string' ? detail.reason : '',
          // P2-2d3 3차: 묶음 목록(groups) 상세는 묶음 순서로 이어 붙인 incoming·candidates(조정자 identity-resolve 순번과 같은 규칙)
          incoming: Array.isArray(detail.groups) ? detail.groups.flatMap(group => (Array.isArray(group?.incoming) ? group.incoming : [])) : Array.isArray(detail.incoming) ? detail.incoming : [],
          candidates: Array.isArray(detail.groups) ? detail.groups.flatMap(group => (Array.isArray(group?.candidates) ? group.candidates : [])) : Array.isArray(detail.candidates) ? detail.candidates : [], createdAt: typeof detail.createdAt === 'string' ? detail.createdAt : '',
          // M-SI2-2(사용자 승인 2026-12-04): 편집기 묶음별 구역 — 묶음마다 사유·보류 품목(전역 순번)·후보. 짝 선택지는 그 묶음 후보만(조정자도 같은 묶음만 허용).
          ...(Array.isArray(detail.groups) ? { groups: groupViews(detail.groups) } : {}) });
        continue;
      }
      list.push({ key: key || KEY, id: `identity:${reviewId}`, identityReview: true, recoveryNeeded: true, missing: true, items: [], createdAt: '' });
    }
    if (U.isCorruptTombstoneContainer(draft.metaTombstone)) corrupt.push('metaTombstone'); // B④(§14-7-21 §9)
    for (const field of corrupt) list.push({ key: KEY, id: `corrupt:${field}`, legacyReview: true, recoveryNeeded: true, missing: true, corruptContainer: field, legacyState: 'damaged', candidateCount: 0, candidateKeys: [], candidates: [], items: [], createdAt: '' });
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
    // §13-7 7: 결과 품목(result)에 보낸 뒤 편집기에서 다시 고친 사용자 단위(sentItem 대비 mine 이 달라진 name·option·quantity+quantityStatus·totalPrice+배송비 확인)만 얹는다
    const USER_UNITS = [['name'], ['option'], ['quantity', 'quantityStatus'], ['totalPrice', 'shipping']];
    function mergeUserUnits(result, sentItem, mine) {
      const out = clone(result);
      for (const unit of USER_UNITS) {
        const pick = item => JSON.stringify(unit.map(field => (field === 'shipping' ? (item?.shipping ? { status: item.shipping.status, confirmedByUser: item.shipping.confirmedByUser === true } : null) : item?.[field] ?? null)));
        if (pick(mine) === pick(sentItem)) continue;
        for (const field of unit) {
          if (field === 'shipping') { if (mine.shipping && out.shipping) out.shipping = { ...out.shipping, status: mine.shipping.status, confirmedByUser: mine.shipping.confirmedByUser }; }
          else if (mine[field] === undefined) delete out[field];
          else out[field] = clone(mine[field]);
        }
      }
      return out;
    }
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
        // B④(§14-7-21 §8, REBASE): 기준 원문(baseItem)을 함께 보낸다 — 조정자가 세대·사용자 필드·상품을 검증한 뒤에만 쓴다
        else if (cmp(item) !== cmp(entry.item)) out.set(id, { id, item: clone(item), baseRev: entry.rev, baseItem: clone(entry.item) });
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
          // A1/MISS-3(storage-design §13-7 7, 사용자 승인 2026-12-04): 보낸 품목의 결과(조정자가 필드 단위로 합친 값 — 사용자 규격 + 최신 장바구니 값·메타데이터)를
          //  받으면, 보낸 뒤 다시 고치지 않은 품목은 결과로 바꾼다(옛 값을 들고 있다가 다음 저장에서 되돌리지 않게). 보낸 뒤 고친 품목은 그 뒤 고친 사용자 단위만
          //  편집기 값으로 두고 나머지는 결과로(필드 단위). 충돌 품목은 기존 규칙.
          if (conflicted.has(id)) nextLocal.set(id, !editedAfterSend ? (fresh ? fresh.item : null) : mine);
          else if (!fresh || !mine || !sent.item) nextLocal.set(id, mine);
          else nextLocal.set(id, editedAfterSend ? mergeUserUnits(fresh.item, sent.item, mine) : fresh.item);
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
      lastError = new Error(result.reason || result.error || '저장 요청이 적용되지 않고 보관되었습니다.');
      if (raw) adopt(raw);
      emit();
    }
    async function send() {
      inflight.op ??= { type: 'patch', source: 'editor', requestId: inflight.requestId, createdAt: now(), baseSeq, changes: [...inflight.changes.values()] };
      const result = await submit(inflight.op);
      if (result.reissuedFrom && inflight && inflight.requestId === result.reissuedFrom) {
        // B①-R6(D-4): 덮였던 요청의 재시도가 새 requestId 로 나갔다 — 진행 중 요청을 새 ID 로 이어 간다
        inflight.requestId = result.requestId;
        inflight.op = { ...inflight.op, requestId: result.requestId };
      }
      if (!inflight || inflight.requestId !== result.requestId) return; // 저장소 변경 통지로 이미 처리됨
      handleResult(result, result.draft);
    }
    // B①-R2(§14-7-5 C6): 직접 응답과 지연 수신(저장소 변경)의 공통 분기. 같은 요청의 결과는 inflight 를 비우며 한 번만 소비한다.
    function handleResult(result, raw) {
      if (['applied', 'duplicate'].includes(result.status) && (result.draft || raw)) return finishInflight({ ...result, draft: result.draft || raw });
      if (FAILED_TERMINAL.includes(result.status)) return settleTerminal(raw, result);
      inflight.waiting = true; // pending·error(검증 불가 포함) — 같은 requestId 로 다시 확인할 수 있다(성공으로 보지 않음)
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
        let requestId;
        try { requestId = newRequestId(); }
        catch (error) {
          // B①-R6: 요청 번호를 만들 수 없음 → 아무것도 쓰지 않고 저장 실패로 표시(편집 내용은 편집기에 남는다)
          lastError = error;
          emit();
          return;
        }
        inflight = { requestId, changes: diff, sent: new Map([...diff].map(([id, change]) => [id, cmp(change.item)])), waiting: false };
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
        const recovered = inflight ? recoverResult(raw, inflight.requestId) : null;
        if (recovered) {
          // B①-R2(§14-7-5 C4·C6): 응답이 유실된 뒤 저장된 결과 — 직접 응답(send)과 같은 분기로 처리한다.
          handleResult(recovered, raw);
        } else {
          adopt(raw);
          emit();
        }
      }
      if (Object.keys(changesMap).some(key => key.startsWith(CONFLICT_PREFIX)) || changesMap[KEY]?.newValue?.resolved || changesMap[KEY]?.newValue?.openConflicts) refreshQuietly();
      // B①-R2(N7): 열린 구형 검토 표식(openLegacyReviews)만 바뀌어도 대기열 안내를 다시 조회한다.
      const legacyChanged = changesMap[KEY] && JSON.stringify(changesMap[KEY].oldValue?.openLegacyReviews || {}) !== JSON.stringify(changesMap[KEY].newValue?.openLegacyReviews || {});
      if (legacyChanged || Object.keys(changesMap).some(key => key.startsWith(REJECTED_PREFIX) || key === QUEUE_STATUS_KEY || key.startsWith(OP_PREFIX) || key.startsWith('draftConflictReview:'))) onQueue();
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
