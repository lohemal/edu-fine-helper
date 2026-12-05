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
  function applyImport(draft, op, seq, provenance = null) {
    const baseSeq = Number(op.baseSeq) || 0;
    const conflicts = [];
    const kept = [];
    for (const item of draft.items) {
      if (!op.mall || item.source !== op.mall) { kept.push(item); continue; }
      const rev = revOf(draft, item.id);
      if (rev <= baseSeq) { appendTombstone(draft, item, seq, op.requestId, 'import-replace'); forget(draft, item.id); continue; } // B④: 가져오기 교체 제거도 삭제 기록
      kept.push(item);
      if (bornOf(draft, item.id) <= baseSeq) {
        conflicts.push({ itemId: item.id, kind: 'import-replace', incoming: null, current: clone(item), currentRev: rev });
      }
    }
    draft.items = kept;
    // 중복 판정(2026-12-04 승인 B, N1·N2·N4·N7): 같은 쇼핑몰의 남은 품목하고만, 식별 근거(origin) 기준으로 — U().importDedupKey
    const keys = new Set(kept.filter(item => item.source === op.mall).map(item => U().importDedupKey(item)));
    let added = 0;
    let skipped = 0;
    for (const raw of op.items || []) {
      const item = U().normalizeItem(raw);
      const key = U().importDedupKey(item, op.mall);
      if (keys.has(key)) { skipped++; continue; }
      keys.add(key);
      item.id = uniqueId(draft, item.id, seq);
      // B③(§14-7-18): 이 관측으로 추가된 품목의 관측 provenance + B④(§14-7-21): 조정자 생성 기록
      item.provenance = { ...(provenance ? clone(provenance) : {}), creation: creationOf(op, seq, 'popup-import') };
      draft.items.push(item);
      touch(draft, item.id, seq, true);
      added++;
    }
    return { conflicts, added, skipped };
  }

  // ---- P2-2d3 1차(d3-2, 사용자 승인 2026-12-04): 신규 형식 완전 판독 가져오기의 품목 대응(reconcile) ----------------------------------
  //  근거: storage-design §13-6·§13-8·§13-15·§14-7-26 3·4·6절, release-gate 2026-12-04-s1-discard-d3-gate §2(결정 A·B).
  //  호출 조건: importFormOf → form 'new'·s3 null 이고 B③ observationPlan 이 apply 일 때만(unchanged·hold·S3·이전 형식은 기존 경로).
  //  쇼핑몰 무관(origin 필드만 본다). 이 1차에서 하지 않는 것: excluded(체크 해제 제외)·제외 품목 복원(d3-4), 배송 그룹 승계(d3-5 — 배송비 행은
  //  기존 P1 교체 규칙 그대로), SI2·SI4(열린 S1 갱신·자동 폐기), S1/S2 해결(P2-2e).
  const COMMON_UNITS = ['name', 'quantity', 'totalPrice']; // quantity 는 quantity·quantityStatus 한 묶음
  // 공용 필드 관측값(extracted 형식): 정규화 값 — 품목·기준선·새 관측을 같은 표현으로 비교한다.
  const observedOf = source => {
    const n = U().normalizeItem({ name: source?.name, quantity: source?.quantity, quantityStatus: source?.quantityStatus, totalPrice: source?.totalPrice, id: 'observed' });
    return { name: n.name, quantity: n.quantity, quantityStatus: n.quantityStatus === 'unknown' ? 'unknown' : '', totalPrice: n.totalPrice };
  };
  const unitOf = (obs, unit) => (unit === 'quantity' ? { quantity: obs.quantity, quantityStatus: obs.quantityStatus } : obs[unit]);
  const sameUnit = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const hasProduct = item => U().hasProductOrigin(item); // L-SHIP-NAME: normalizeItem 의 상품/배송비 구분과 같은 기준(utils)
  const planOrigin = origin => ({ product: origin.product, variant: origin.variant ?? '', seller: origin.seller ?? null, line: origin.line ?? null, occ: origin.occ ?? null });
  // §13-15 사용자 입력 서명: 규격이 EA 가 아니거나 공용 필드가 기준선(extracted)과 다르면 그 값들. 기준선이 없으면 판단할 수 없어 값 전체를 서명에 넣는다.
  function userSignature(item) {
    const current = observedOf(item);
    const base = U().isPlainObject(item.extracted) ? observedOf(item.extracted) : null;
    const changed = {};
    for (const unit of COMMON_UNITS) if (!base || !sameUnit(unitOf(base, unit), unitOf(current, unit))) changed[unit] = unitOf(current, unit);
    const option = U().normalizeItem({ ...item, id: item.id || 'sig' }).option;
    if (option === 'EA' && !Object.keys(changed).length) return null;
    return JSON.stringify({ option, changed, base: Boolean(base) });
  }
  // 공용 필드 3자 비교(§13-6, 결정 ② A·결정 A). 반환 { values, fields }: values = 남길 값, fields = S2 필드(없으면 빈 객체).
  //  기준선 있음: 사용자만 바꿈 → 현재, 장바구니만 바꿈 → 새 값, 같게 바꿈 → 그 값, 다르게 바꿈 → S2(현재 유지).
  //  기준선 없음(승격 품목, 결정 A): 같으면 그대로, 다르면 S2(base:null, 현재 유지) — 자동 덮어쓰기 없음.
  // S2-SI2(사용자 승인 2026-12-05): 열린 가져오기 S2 가 잠근 필드(lock = 그 품목의 열린 import-update 항목 필드 이름 집합)는 장바구니 값으로 자동 적용하지 않고
  //  기준선도 두지 않는다(사용자 해결 전까지). 잠근 단위는 항상 S2 필드로 다시 기록 — 장바구니가 사용자 값으로 돌아와도(D1) 자동 종료 없음. 묶음 단위(수량+수량 상태) 유지.
  function lockS2Units(values, fields, current, base, incoming, lock) {
    if (!lock || !lock.size) return;
    const units = new Set([...lock].map(field => (field === 'quantityStatus' ? 'quantity' : field)).filter(unit => COMMON_UNITS.includes(unit)));
    for (const unit of units) {
      if (unit === 'quantity') {
        values.quantity = current.quantity; values.quantityStatus = current.quantityStatus;
        fields.quantity = { base: base ? base.quantity : null, current: current.quantity, incoming: incoming.quantity };
        if (lock.has('quantityStatus') || U().hasKey(fields, 'quantityStatus') || [base?.quantityStatus, current.quantityStatus, incoming.quantityStatus].includes('unknown')) {
          fields.quantityStatus = { base: base ? base.quantityStatus : null, current: current.quantityStatus, incoming: incoming.quantityStatus };
        }
      } else {
        values[unit] = current[unit];
        fields[unit] = { base: base ? base[unit] : null, current: current[unit], incoming: incoming[unit] };
      }
    }
  }
  function threeWay(current, base, incoming) {
    const values = { ...current };
    const fields = {};
    for (const unit of COMMON_UNITS) {
      const c = unitOf(current, unit);
      const i = unitOf(incoming, unit);
      if (sameUnit(c, i)) continue;
      if (base) {
        const b = unitOf(base, unit);
        if (sameUnit(c, b)) { if (unit === 'quantity') Object.assign(values, i); else values[unit] = i; continue; } // 장바구니만 바뀜
        if (sameUnit(i, b)) continue; // 사용자만 바뀜
      }
      if (unit === 'quantity') {
        fields.quantity = { base: base ? base.quantity : null, current: current.quantity, incoming: incoming.quantity };
        if ([base?.quantityStatus, current.quantityStatus, incoming.quantityStatus].includes('unknown')) {
          fields.quantityStatus = { base: base ? base.quantityStatus : null, current: current.quantityStatus, incoming: incoming.quantityStatus };
        }
      } else fields[unit] = { base: base ? base[unit] : null, current: current[unit], incoming: incoming[unit] };
    }
    return { values, fields };
  }
  // 대응된 품목 갱신(§13-6 필드 규칙): id·born·규격(option)·생성/복원 기록 유지, 공용 필드 3자 비교, 추출 전용 필드(optionText·selected·url·sellerKey·origin) 갱신,
  //  기준선(extracted)은 S2 가 없을 때만 새 관측으로. 2차 대응이면 origin 의 빠진 seller·line 을 기존 값으로 채운다. rev = seq.
  function updateMatched(draft, current, incoming, seq, provenance, { restore = false, lock = null } = {}) {
    const observed = observedOf(incoming);
    const base = U().isPlainObject(current.extracted) ? observedOf(current.extracted) : null;
    const { values, fields } = threeWay(observedOf(current), base, observed);
    lockS2Units(values, fields, observedOf(current), base, observed, lock);
    const origin = clone(incoming.origin);
    if (hasProduct(current)) {
      for (const field of ['seller', 'line']) {
        const value = current.origin[field];
        if ((origin[field] === null || origin[field] === undefined || origin[field] === '') && value !== null && value !== undefined && value !== '') {
          origin[field] = clone(value);
          if (current.origin[`${field}Evidence`] !== undefined) origin[`${field}Evidence`] = clone(current.origin[`${field}Evidence`]);
        }
      }
    }
    const conflict = Object.keys(fields).length > 0;
    const raw = { ...clone(current), name: values.name, quantity: values.quantity, quantityStatus: values.quantityStatus === 'unknown' ? 'unknown' : undefined, totalPrice: values.totalPrice,
      selected: incoming.selected, url: incoming.url, optionText: incoming.optionText, sellerKey: incoming.sellerKey, origin };
    if (restore) delete raw.excluded; // 제외 품목 복원(§13-17): excluded 만 지우고 id·사용자 입력 유지
    if (conflict) { if (current.extracted !== undefined) raw.extracted = clone(current.extracted); else delete raw.extracted; } // S2 해결 전에는 기준선을 전진하지 않음
    else raw.extracted = observed;
    const next = U().normalizeItem(raw);
    next.provenance = { ...(provenance ? clone(provenance) : {}), ...lifecycleOf(current.provenance) }; // C36: 생성·복원 기록 보존 + 관측 provenance 만 최신화
    const index = draft.items.findIndex(item => item.id === current.id);
    draft.items[index] = next;
    touch(draft, current.id, seq);
    return conflict ? { itemId: current.id, kind: 'import-update', fields, observed, currentRev: seq } : null;
  }
  const s1Candidate = (draft, item) => ({ itemId: item.id, current: clone(item), currentRev: revOf(draft, item.id) });
  const groupKeyOf = origins => JSON.stringify([...new Set(origins.map(origin => U().reconcileGroupKey(planOrigin(origin))))].sort());
  // 열린 상태(§13-15): 열린 S1·S2·기존 충돌이 가리키는 품목 id. 기록을 읽을 수 없으면 판단할 수 없어 그 쇼핑몰 품목 전부를 열린 것으로 본다(교환 가능 판정 보수적).
  //  exempt(E1/SI4, 사용자 승인 2026-12-04): 열린 상태에서 뺄 대응 S1 reviewId — 같은 쇼핑몰의 정상 대응 S1(관측 순서 보류 제외, openReviewsOf)이 만든 열린 상태는
  //   그 묶음을 새 완전 관측으로 다시 판정할 때 교환 가능(§13-15 조건 2) 판정을 막지 않는다(막으면 count-mismatch S1 이 자동 폐기될 수 없음).
  //   S2·기존 충돌·관측 순서 보류 S1·손상 상세가 만든 열린 상태는 그대로다. 사용자 값이 다른 행은 서명 조건으로 여전히 S1.
  function openItemIdsOf(draft, all, mall, exempt = new Set()) {
    const ids = new Set();
    let allOpen = false;
    let damaged = false;
    for (const conflictId of Object.keys(draft.openConflicts || {})) {
      const record = all[CONFLICT_PREFIX + conflictId];
      if (!U().isRegularConflictRecord(record, conflictId)) { allOpen = true; continue; }
      for (const entry of record.items) ids.add(entry.itemId);
    }
    if (U().isPlainObject(draft.openLegacyReviews) && Object.keys(draft.openLegacyReviews).length) allOpen = true;
    const pointers = draft.openIdentityReviews;
    if (pointers !== undefined && pointers !== null && !U().isPlainObject(pointers)) allOpen = true;
    else if (pointers) {
      for (const [reviewId, pointer] of Object.entries(pointers)) {
        const key = U().isPlainObject(pointer) && typeof pointer.gen === 'string' ? U().IDENTITY_PREFIX + reviewId + ':' + pointer.gen : null;
        const detail = key ? all[key] : undefined;
        if (!key || !U().isRegularIdentityDetail(detail, key)) { allOpen = true; continue; } // 상세 자체 손상·누락: 기존대로 전부 열린 상태(교환 가능 판정 보수적)
        // Codex M-D3P1-5: groups 가 있으면 정확 형식(isIdentityGroups)일 때만 판독한다. 손상이면 이 쇼핑몰(또는 쇼핑몰을 알 수 없는) 상세일 때 대응 보류(damaged).
        if (U().hasKey(detail, 'groups') && !U().isIdentityGroups(detail.groups)) {
          if (typeof detail.mall !== 'string' || detail.mall === mall) damaged = true;
          allOpen = true;
          continue;
        }
        if (exempt.has(reviewId)) continue;
        const groups = U().hasKey(detail, 'groups') ? detail.groups : [detail];
        for (const group of groups) for (const candidate of (Array.isArray(group?.candidates) ? group.candidates : [])) if (typeof candidate?.itemId === 'string') ids.add(candidate.itemId);
      }
    }
    const result = allOpen ? new Set(draft.items.filter(item => item.source === mall).map(item => item.id)) : ids;
    result.damaged = damaged;
    return result;
  }
  // 반환 { conflicts(S2·import-replace), added, skipped, groups(S1 묶음 — 비어 있으면 S1 없음), held, updated }. draft(메모리)를 고친다 — 저장은 호출자.
  //  held = S1 기록에만 두고 목록에 적용하지 않은 새 관측 품목 수(배송비 행 포함), updated = 이번 회차에 목록에서 바뀐 기존 품목 수(유일 대응·승격·제외 복원·배송비 승계·체크 해제 제외 전환).
  function reconcileImport(draft, op, seq, provenance, openIds, keptIds = new Set(), locks = new Map()) {
    const baseSeq = Number(op.baseSeq) || 0;
    const mall = op.mall;
    const incomingAll = (op.items || []).map((raw, index) => U().normalizeItem({ ...raw, id: raw?.id || `item-${seq}-${index}` }));
    const incoming = incomingAll.filter(item => !U().isShipping(item));
    // v1.2.0 Fix 1: v1.1.2 배송비 행(isLegacyShippingRow)은 상품이 아니다 — 배송비 경로(reconcileShipping)에서 다룬다
    const mallProducts = draft.items.filter(item => item.source === mall && !U().isShippingLike(item));
    const scope = mallProducts.filter(item => item.excluded === undefined);
    const excludedItems = mallProducts.filter(item => U().isExcludedRecord(item.excluded) && hasProduct(item)); // 손상 excluded 는 복원·대응·변경하지 않음(Codex M-D3P2-1)
    const legacy = scope.filter(item => !hasProduct(item));
    const originItems = scope.filter(hasProduct);
    // D3-Q1(§14-7-26 3절, 사용자 승인 2026-12-04 (a))·§13-4: 식별 근거(origin.product) 없는 새 관측 품목이 있으면 그 관측의 대응·부재 판정을 믿을 수 없다 —
    //  목록·rev·provenance·배송비 행·제외 상태 모두 그대로 두고 관측 전체(원문)를 S1(origin-product-missing) 하나에 보존. 이름·금액만으로 임의 대응하지 않는다.
    if (incoming.some(item => !hasProduct(item))) {
      return { conflicts: [], added: 0, skipped: 0, held: incomingAll.length, updated: 0,
        groups: [{ groupKey: 'origin-product-missing', reason: 'origin-product-missing', incoming: incomingAll, candidates: scope.map(item => s1Candidate(draft, item)) }] };
    }
    const planOf = (items, list) => U().reconcilePlan({
      existing: items.map(item => ({ id: item.id, origin: planOrigin(item.origin), user: userSignature(item), open: openIds.has(item.id), excluded: false })),
      incoming: list.map(item => ({ origin: planOrigin(item.origin) }))
    });
    const plan = planOf(originItems, incoming);
    const byId = new Map(mallProducts.map(item => [item.id, item]));
    const groupOf = (review, list) => ({
      groupKey: groupKeyOf([...review.ids.map(id => byId.get(id).origin), ...review.indexes.map(index => list[index].origin)]),
      reason: review.reason,
      incoming: review.indexes.map(index => list[index]),
      candidates: review.ids.map(id => s1Candidate(draft, byId.get(id)))
    });
    const groups = plan.reviews.map(review => groupOf(review, incoming));
    let left = plan.added.map(index => incoming[index]);
    // 결정 ③ B·§13-17 복원(d3-4): 활성 대응 뒤 남은 새 품목만 제외 품목과 1·2차로 대응 — 유일하면 excluded 를 지우고 id·사용자 입력 유지(3자 비교),
    //  복수 후보는 S1, 3차(값 변경)는 대응하지 않음(새 품목은 그대로 추가 후보, 제외 품목은 무변경).
    const restorations = [];
    if (excludedItems.length && left.length) {
      const restorePlan = planOf(excludedItems, left);
      const taken = new Set();
      for (const pair of restorePlan.pairs) { restorations.push([byId.get(pair.id), left[pair.index]]); taken.add(pair.index); }
      for (const review of restorePlan.reviews) {
        if (review.reason === 'key-changed') continue;
        groups.push(groupOf(review, left));
        review.indexes.forEach(index => taken.add(index));
      }
      left = left.filter((item, index) => !taken.has(index));
    }
    // 결정 ① B: 이전 버전 품목은 URL 상품 번호 + 옵션 원문이 남은 새 품목과 서로 정확히 하나씩일 때만 승격
    const legacyKey = item => { const product = U().legacyProductOf(item.url); return product === null ? null : JSON.stringify([product, item.optionText || '']); };
    const incomingKey = item => JSON.stringify([item.origin.product, item.optionText || '']);
    const promotions = [];
    const promotedIncoming = new Set();
    for (const item of legacy) {
      const key = legacyKey(item);
      if (key === null) continue;
      const hits = left.filter(x => incomingKey(x) === key);
      if (hits.length !== 1 || legacy.filter(other => legacyKey(other) === key).length !== 1) continue;
      promotions.push([item, hits[0]]);
      promotedIncoming.add(hits[0]);
    }
    const promotedIds = new Set(promotions.map(([item]) => item.id));
    // M-UPGRADE-1(사용자 승인 2026-12-04): 사용자가 같은 관측(oh)에서 S1 해결로 유지한 이전 버전 품목은 다시 묻지 않는다(다른 oh 면 keptIds 에 없어 재판정).
    const unmatchedLegacy = legacy.filter(item => !promotedIds.has(item.id) && !keptIds.has(item.id));
    const remaining = left.filter(item => !promotedIncoming.has(item));
    if (unmatchedLegacy.length) {
      groups.push({ groupKey: 'legacy-unmatched', reason: 'legacy-unmatched', incoming: remaining, candidates: unmatchedLegacy.map(item => s1Candidate(draft, item)) });
    }
    // 대응되지 않은 기존 품목(§14-7-26 4절, 결정 B): born > baseSeq 유지 → rev > baseSeq 유지 + import-replace →
    //  seen 에 같은 식별 필드로 있고 selected:false → Excel 제외(excluded, 값 무변경·삭제 없음, d3-4) → 그 밖 S1 removal-unconfirmed(G0 전). 삭제 없음.
    const conflicts = [];
    const removal = new Map();
    const seenUnchecked = item => (Array.isArray(op.seen) ? op.seen : []).some(entry => !entry.selected && sameSeen(entry.origin, item.origin));
    let excludedCount = 0;
    for (const id of plan.missing) {
      const item = byId.get(id);
      if (bornOf(draft, id) > baseSeq) continue;
      const rev = revOf(draft, id);
      if (rev > baseSeq) { conflicts.push({ itemId: id, kind: 'import-replace', incoming: null, current: clone(item), currentRev: rev }); continue; }
      // 3차 kept(release-gate §5-2): 사용자가 같은 관측(oh)에서 부재를 확인하고 유지한 품목은 같은 oh 의 가져오기에서 다시 묻지 않는다(다른 oh 면 재판정)
      if (keptIds.has(id)) continue;
      if (seenUnchecked(item)) {
        const index = draft.items.findIndex(entry => entry.id === id);
        draft.items[index] = { ...draft.items[index], excluded: { reason: 'unchecked', since: seq, requestId: op.requestId } };
        touch(draft, id, seq);
        excludedCount++;
        continue;
      }
      const key = U().reconcileGroupKey(planOrigin(item.origin));
      if (!removal.has(key)) removal.set(key, []);
      removal.get(key).push(item);
    }
    for (const [key, items] of removal) groups.push({ groupKey: JSON.stringify([key]), reason: 'removal-unconfirmed', incoming: [], candidates: items.map(item => s1Candidate(draft, item)) });
    // 유일 대응·제외 복원·승격 품목 갱신(3자 비교, S2)
    for (const pair of plan.pairs) { const entry = updateMatched(draft, byId.get(pair.id), incoming[pair.index], seq, provenance, { lock: locks.get(pair.id) }); if (entry) conflicts.push(entry); }
    for (const [item, x] of restorations) { const entry = updateMatched(draft, item, x, seq, provenance, { restore: true, lock: locks.get(item.id) }); if (entry) conflicts.push(entry); }
    for (const [item, x] of promotions) { const entry = updateMatched(draft, item, x, seq, provenance, { lock: locks.get(item.id) }); if (entry) conflicts.push(entry); }
    // 배송비 행(결정 ④ B·§13-18·§14-7-26 7절, d3-5)
    const shipping = reconcileShipping(draft, op, seq, provenance, incomingAll.filter(item => U().isShipping(item)), keptIds, locks);
    conflicts.push(...shipping.conflicts);
    groups.push(...shipping.groups);
    // 새 품목 추가(미대응 이전 버전 품목이 있으면 같은 S1 에만 — 목록에 넣지 않음) + 남은 새 배송비 행(같은 쇼핑몰 남은 배송비 행과 중복 제외)
    let added = 0;
    let skipped = 0;
    const fresh = [...(unmatchedLegacy.length ? [] : remaining), ...shipping.fresh];
    const shippingKeys = new Set(draft.items.filter(item => item.source === mall && U().isShipping(item)).map(item => U().importDedupKey(item)));
    for (const source of fresh) {
      const item = clone(source);
      if (U().isShipping(item)) {
        const key = U().importDedupKey(item, mall);
        if (shippingKeys.has(key)) { skipped++; continue; }
        shippingKeys.add(key);
      }
      item.id = uniqueId(draft, item.id, seq);
      item.provenance = { ...(provenance ? clone(provenance) : {}), creation: creationOf(op, seq, 'popup-import') };
      draft.items.push(item);
      touch(draft, item.id, seq, true);
      added++;
    }
    const held = groups.reduce((sum, group) => sum + group.incoming.length, 0);
    const matched = [...plan.pairs.map(pair => pair.id), ...restorations.map(([item]) => item.id), ...promotions.map(([item]) => item.id), ...shipping.inherited];
    return { conflicts, added, skipped, groups, held, matched, updated: plan.pairs.length + restorations.length + promotions.length + shipping.updated + excludedCount }; // Codex M-D3P2-2: 같은 회차 제외 전환 포함
  }
  // seen 원소(§14-7-26 2절)와 품목 origin 의 식별 필드 일치(값 없음은 null 로 정규화)
  const seenField = value => (value === undefined || value === '' ? null : value);
  const sameSeen = (seen, origin) => U().isPlainObject(seen) && U().isPlainObject(origin)
    && seen.product === origin.product && (seen.variant ?? '') === (origin.variant ?? '')
    && seenField(seen.seller) === seenField(origin.seller) && seenField(seen.line) === seenField(origin.line) && seenField(seen.occ) === seenField(origin.occ);
  // 배송비 행(결정 ④ B, Q2): 사용자 확정(shipping.confirmedByUser === true) 행 p 는 새 배송비 행 q 와 seller 가 양쪽에 있고 같으며 group.members 정렬 집합이
  //  정확히 같고 서로 유일할 때만 승계(p 의 id·사용자 금액·상태 유지, 그룹 메타는 q). q 가 확정 금액·무료로 사용자 값과 다르면 S2(totalPrice·shipping, base:null).
  //  후보가 있지만 정확 대응이 아니면(members 다름·seller 한쪽만·후보 여럿) p 보존 + S1 shipping-group(q 는 기록에만). 후보가 없으면 p 보존 + S1 removal-unconfirmed(Q4).
  //  다른 판매자 그룹으로 금액을 옮기지 않는다(M14). 사용자 확정이 없는 행은 기존 규칙(읽은 시점에 있던 행 교체, 그 뒤 수정된 행은 import-replace 보존).
  function reconcileShipping(draft, op, seq, provenance, incomingShipping, keptIds = new Set(), locks = new Map()) {
    const baseSeq = Number(op.baseSeq) || 0;
    const mall = op.mall;
    const conflicts = [];
    const groups = [];
    const consumed = new Set();
    let updated = 0;
    const groupMeta = item => (U().isPlainObject(item?.shipping?.group) ? item.shipping.group : null);
    const sellerOf = item => { const g = groupMeta(item); return g && g.seller !== null && g.seller !== undefined && g.seller !== '' ? g.seller : null; };
    const membersOf = item => { const g = groupMeta(item); return g && Array.isArray(g.members) ? JSON.stringify([...g.members].map(String).sort()) : null; };
    const related = (p, q) => {
      const sp = sellerOf(p);
      const sq = sellerOf(q);
      if (sp !== null && sq !== null) return sp === sq;
      return true; // 한쪽 또는 양쪽에 판매자 근거가 없으면 같은 그룹일 수 있음(불확실)
    };
    const exact = (p, q) => sellerOf(p) !== null && sellerOf(p) === sellerOf(q) && membersOf(p) !== null && membersOf(p) === membersOf(q);
    const existing = draft.items.filter(item => item.source === mall && U().isShipping(item));
    const confirmed = existing.filter(item => item.shipping.confirmedByUser === true);
    const relatedCount = q => confirmed.filter(p => candidate(p, q)).length;
    // 제외 뒤 배송 그룹(사용자 승인 2026-12-04): p 를 마지막으로 확정·승계(rev(p))한 뒤 Excel 제외된 상품(excluded.since > rev(p) — 이번 가져오기의 체크 해제
    //  전환 포함, 위 reconcileImport 가 먼저 기록)이 p 또는 q 의 그룹 구성(members, 추출기 memberKey = product|variant|line)에 있으면 같은 구성이라도
    //  자동 승계하지 않는다 — 배송비가 구성 변화로 달라질 수 있어 사용자 금액을 확인 없이 옮기지 않음(M14). p 보존 + S1 shipping-group(기존 해결 경로).
    //  해결(짝 → inheritShipping 이 rev(p) 갱신)한 뒤에는 같은 제외 상태로 재발하지 않는다. 다른 판매자 그룹의 제외는 그 그룹 members 에만 있으므로 영향 없음.
    const memberKeyOf = origin => [origin.product ?? '-', origin.variant || '-', origin.line ?? '-'].join('|');
    const excludedProducts = draft.items.filter(item => item.source === mall && !U().isShipping(item) && U().isExcludedRecord(item.excluded) && U().isPlainObject(item.origin));
    const membersList = item => { const g = groupMeta(item); return g && Array.isArray(g.members) ? g.members.map(String) : []; };
    const excludedSince = (p, q) => {
      const members = new Set([...membersList(p), ...membersList(q)]);
      const rev = revOf(draft, p.id);
      return excludedProducts.some(item => item.excluded.since > rev && members.has(memberKeyOf(item.origin)));
    };
    // H-SHIP-REKEY-DUP-1(Codex High, 사용자 승인 (b) 2026-12-05): 배송비 요소 키(판매자 표지)는 영구 판매자 id 가 아니다 — 키가 바뀌면 related 가 거짓이라
    //  확정 p 는 removal-unconfirmed, 새 q 는 즉시 활성 추가되어 p '유지' 뒤 같은 배송 묶음 유료 배송비가 이중 반영될 수 있었다.
    //  판매자 표지가 달라도 비어 있지 않은 group.members 가 같거나 겹치면 사용자 확인 후보(candidate)로 본다 — q 를 바로 넣지 않고 p 와 함께 shipping-group S1 에 보류.
    //  겹침은 자동 승계 근거가 아니다(자동 승계는 기존 exact: 같은 판매자 표지 + 같은 members 뿐, M14). 해결 선택 검증은 applyIdentityPairs 의 일반화된 M-SHIP-AMBIG.
    const overlap = (p, q) => { const a = membersList(p); const b = new Set(membersList(q)); return a.length > 0 && b.size > 0 && a.some(member => b.has(member)); };
    const candidate = (p, q) => related(p, q) || overlap(p, q);
    const held = new Set();
    const inherited = [];
    for (const p of confirmed) {
      const rel = incomingShipping.filter(q => candidate(p, q));
      const ex = rel.filter(q => exact(p, q));
      if (rel.length === 1 && ex.length === 1 && relatedCount(ex[0]) === 1 && !excludedSince(p, ex[0])) {
        const q = ex[0];
        consumed.add(q);
        const entry = inheritShipping(draft, p, q, seq, provenance, locks.get(p.id));
        inherited.push(p.id);
        updated++;
        if (entry) conflicts.push(entry);
        continue;
      }
      if (!rel.length) { groups.push({ groupKey: `shipping:${p.id}`, reason: 'removal-unconfirmed', incoming: [], candidates: [s1Candidate(draft, p)] }); continue; }
      rel.forEach(q => held.add(q));
      groups.push({ groupKey: `shipping:${p.id}`, reason: 'shipping-group', incoming: rel.filter(q => !consumed.has(q)), candidates: [s1Candidate(draft, p)] });
    }
    // v1.2.0 Fix 1(사용자 승인 2026-12-05): 같은 쇼핑몰의 v1.1.2 배송비 행(판매자·그룹 근거 없음)이 있으면 남은 새 배송비 행을 바로 추가하지 않고
    //  하나의 shipping-group S1(incoming = 남은 새 배송비 행, candidates = 이전 배송비 행, 묶음 키 shipping:<첫 이전 행 id>)에 보류한다 — 자동 병합·삭제·중복 추가 없음.
    //  남은 새 배송비 행이 없으면 removal-unconfirmed(삭제 없음). 같은 관측(oh)에서 사용자가 유지한(kept) 이전 행은 다시 묻지 않는다(없는 것으로 보고 기존 규칙).
    //  승계는 S1 해결의 명시 짝 지정으로만(applyIdentityPairs → 정규화한 행으로 inheritShipping).
    const legacyShips = draft.items.filter(item => item.source === mall && U().isLegacyShippingRow(item) && !keptIds.has(item.id));
    if (legacyShips.length) {
      const open = incomingShipping.filter(q => !consumed.has(q) && !held.has(q));
      open.forEach(q => held.add(q));
      groups.push({ groupKey: `shipping:${legacyShips[0].id}`, reason: open.length ? 'shipping-group' : 'removal-unconfirmed', incoming: open, candidates: legacyShips.map(p => s1Candidate(draft, p)) });
    }
    // 같은 q 를 여러 S1 묶음에 두지 않는다(첫 묶음에만 기록, 나머지 묶음에서는 빼고 남은 묶음만)
    const recorded = new Set();
    for (const group of groups) { group.incoming = group.incoming.filter(q => !recorded.has(q)); group.incoming.forEach(q => recorded.add(q)); }
    const kept = [];
    for (const item of draft.items) {
      if (item.source !== mall || !U().isShipping(item) || item.shipping.confirmedByUser === true) { kept.push(item); continue; }
      const rev = revOf(draft, item.id);
      if (rev <= baseSeq) { appendTombstone(draft, item, seq, op.requestId, 'import-replace'); forget(draft, item.id); continue; }
      kept.push(item);
      if (bornOf(draft, item.id) <= baseSeq) conflicts.push({ itemId: item.id, kind: 'import-replace', incoming: null, current: clone(item), currentRev: rev });
    }
    draft.items = kept;
    return { conflicts, groups, updated, inherited, fresh: incomingShipping.filter(q => !consumed.has(q) && !held.has(q)) };
  }
  // 사용자 확정 배송비 행 p 에 새 배송비 행 q 를 승계(같은 그룹 확정 대응·S1 해결 짝 지정 공용): p 의 id·사용자 금액·상태·확정 유지, 그룹 메타·판매자 키는 q.
  //  q 가 확정 금액·무료로 사용자 값과 다르면 S2 항목(totalPrice·shipping, base:null)을 돌려준다(덮어쓰기 없음). 미확인이면 사용자 값 유지.
  //  M-SHIP-REPEAT(사용자 승인 2026-12-05, §14-7-26 7절·§13-8): 배송비 행도 기존 extracted 를 장바구니 관측 기준선으로 쓴다(새 키 없음). 관측이 확정(미확인 아님)일 때만:
  //   b = p.extracted.totalPrice — p.extracted 가 객체이고 p·q 가 같은 배송 그룹(판매자 같음·정렬 members 같음)일 때만, 그 밖 null.
  //   관측 금액·상태 = 사용자 값 → S2 없음, 기준선 ← 관측 / b 가 있고 관측 = 기준선(금액·상태) → S2 없음(사용자만 바꿈 — 사용자 값·기준선 유지) /
  //   그 밖 → S2(자동 덮어쓰기 없음, base = b(상태 base 는 b>0 이면 'paid', 아니면 'free') 또는 null(결정 A)) — 해결 전에는 기준선을 바꾸지 않는다.
  //   미확인 관측은 기준선을 건드리지 않는다(관측 없이 기준선을 추정하지 않음).
  const shippingGroupKey = item => {
    const g = U().isPlainObject(item?.shipping?.group) ? item.shipping.group : null;
    if (!g || g.seller === null || g.seller === undefined || g.seller === '' || !Array.isArray(g.members)) return null;
    return JSON.stringify([g.seller, [...g.members].map(String).sort()]);
  };
  const shippingObserved = q => ({ name: '배송비', quantity: 1, quantityStatus: '', totalPrice: q.totalPrice });
  function inheritShipping(draft, p, q, seq, provenance, lock = null) {
    const raw = { ...clone(p), sellerKey: q.sellerKey, selected: q.selected, url: q.url, shipping: { ...clone(q.shipping), status: p.shipping.status, confirmedByUser: true } };
    const next = U().normalizeItem(raw);
    next.provenance = { ...(provenance ? clone(provenance) : {}), ...lifecycleOf(p.provenance) };
    const fields = {};
    // M-SHIP-BASELINE-GROUP-1(사용자 승인 2026-12-05): 기준선은 같은 배송 그룹(판매자·정렬 members)의 관측일 때만 이어 쓴다. 그룹이 다르면 이전 그룹 기준선을
    //  새 그룹 행에 남기지 않는다(미확인 관측이어도 지움 — 추정 없음). 새 그룹 기준선은 실제 관측으로만: 아래 관측 = 사용자 값, 또는 S2 해결(resolveImportUpdate).
    const sameGroup = shippingGroupKey(p) !== null && shippingGroupKey(p) === shippingGroupKey(q);
    if (!sameGroup) delete next.extracted;
    const locked = Boolean(lock && lock.size);
    if (q.shipping.status !== 'unknown') { // 장바구니가 확정 금액·무료를 표시할 때만 비교(미확인이면 사용자 값·같은 그룹 기준선 유지 — S2-SI2 D2: 열린 S2 도 그대로)
      const b = sameGroup && U().isPlainObject(p.extracted) && Number.isInteger(p.extracted.totalPrice) && p.extracted.totalPrice >= 0 ? p.extracted.totalPrice : null;
      const bStatus = b === null ? null : b > 0 ? 'paid' : 'free';
      if (locked) {
        // S2-SI2: 열린 가져오기 S2 가 있으면 자동 적용·기준선 전진 없이 잠근 필드(+ 새로 다른 필드)를 최신 관측으로 다시 기록 — 같아져도 자동 종료 없음(D1)
        const keys = new Set([...lock].filter(key => key === 'totalPrice' || key === 'shipping'));
        if (q.totalPrice !== p.totalPrice) keys.add('totalPrice');
        if (q.shipping.status !== p.shipping.status) keys.add('shipping');
        if (keys.has('totalPrice')) fields.totalPrice = { base: b, current: p.totalPrice, incoming: q.totalPrice };
        if (keys.has('shipping')) fields.shipping = { base: bStatus, current: p.shipping.status, incoming: q.shipping.status };
      } else if (q.totalPrice === p.totalPrice && q.shipping.status === p.shipping.status) next.extracted = shippingObserved(q);
      else if (!(b !== null && q.totalPrice === b && q.shipping.status === bStatus)) {
        if (q.totalPrice !== p.totalPrice) fields.totalPrice = { base: b, current: p.totalPrice, incoming: q.totalPrice };
        if (q.shipping.status !== p.shipping.status) fields.shipping = { base: bStatus, current: p.shipping.status, incoming: q.shipping.status };
      }
    }
    const index = draft.items.findIndex(item => item.id === p.id);
    draft.items[index] = next;
    touch(draft, p.id, seq);
    return Object.keys(fields).length ? { itemId: p.id, kind: 'import-update', fields, observed: shippingObserved(q), currentRev: seq } : null;
  }
  // 3차(§13-3 S1 해결 짝 지정·SI4): 관측 provenance 만 꺼냄(없으면 null) — S1 해결은 새 관측이 아니므로 대응 품목의 기존 관측 provenance 를 유지한다
  const observationOnly = prov => (U().isObservationProvenance(prov) ? U().observationOf(prov) : null);
  // 3차 kept(release-gate §5-2): identityResolved[*].kept[itemId] 가 이번 요청의 관측 요약 oh 와 같은 품목 id. oh 가 없거나 컨테이너가 손상이면 억제하지 않는다(다시 묻는다).
  function keptIdsOf(draft, op) {
    const ids = new Set();
    const container = draft.identityResolved;
    if (typeof op.oh !== 'string' || !op.oh || !U().isPlainObject(container)) return ids;
    for (const entry of Object.values(container)) {
      if (!U().isPlainObject(entry) || !U().isPlainObject(entry.kept)) continue;
      for (const [itemId, oh] of Object.entries(entry.kept)) if (oh === op.oh) ids.add(itemId);
    }
    return ids;
  }
  // M-UPGRADE-1(사용자 승인 2026-12-04): 출처 혼재 보류 판정에서 뺄 품목 — 이 쇼핑몰의 관측 provenance 없는 품목 중 사용자가 S1 해결에서 명시 유지한
  //  증거(identityResolved[*] how 'user'·kept[itemId] = 비어 있지 않은 oh 문자열)가 있는 것. oh 와 무관하게 빼되(관측이 바뀌어도 보류하지 않고 대응 경로에서
  //  다시 판정 — keptIdsOf 는 같은 oh 일 때만 억제), 출처를 만들지 않는다. 컨테이너·증거가 손상이면 빼지 않는다(기존 보류 유지).
  function keptLegacyIdsOf(draft, mall) {
    const ids = new Set();
    const container = draft.identityResolved;
    if (!mall || !U().isPlainObject(container)) return ids;
    const kept = new Set();
    for (const entry of Object.values(container)) {
      if (!U().isPlainObject(entry) || entry.how !== 'user' || !U().isPlainObject(entry.kept)) continue;
      for (const [itemId, oh] of Object.entries(entry.kept)) if (typeof oh === 'string' && oh) kept.add(itemId);
    }
    for (const item of draft.items) if (item.source === mall && kept.has(item.id) && !U().isObservationProvenance(item.provenance)) ids.add(item.id);
    return ids;
  }
  // M-UPGRADE-1 exclude(사용자 승인 2026-12-04): 출처 혼재 보류 판정에서 뺄 품목 — 이 쇼핑몰의 관측 provenance·식별 근거(origin.product) 없는 이전 품목 중
  //  사용자가 S1 해결(identity-resolve 짝 지정)에서 '제외'를 고른 증거가 모두 맞는 것만. 출처는 만들지 않는다. 새 저장 필드·키 없음 — 기존 증거만 대조:
  //  ① 품목 excluded(정상 형식).requestId = identityResolved[reviewId].requestId(그 requestId 를 가진 항목이 정확히 하나, how 'user'), excluded.since = 그 항목 seq
  //  ② 그 해결의 기존 백업 draftBackup:<reviewId>:<requestId>: requestId·conflict.id 일치, choices.leftovers[itemId] === 'exclude'(짝 대상 아님),
  //     conflict.items 의 그 품목 행 하나(both-modified, 해결 전 활성·해결 후 제외 기록 = 현재 제외 기록, 해결 전후 id·쇼핑몰 = 이 품목·이 쇼핑몰).
  //  하나라도 손상·불일치·읽기 실패면 빼지 않는다(기존 보류 유지, fail-closed). 사용자가 제외를 풀면(excluded 없음) 다시 판정 대상이다.
  async function excludedLegacyIdsOf(draft, mall, get) {
    const ids = new Set();
    const container = draft.identityResolved;
    if (!mall || !U().isPlainObject(container) || !Array.isArray(draft.items)) return ids;
    const targets = draft.items.filter(item => U().isPlainObject(item) && item.source === mall && !U().isShipping(item) && !hasProduct(item)
      && !U().isObservationProvenance(item.provenance) && U().isExcludedRecord(item.excluded) && typeof item.excluded.requestId === 'string' && item.excluded.requestId);
    for (const item of targets) {
      const bound = Object.entries(container).filter(([, entry]) => U().isPlainObject(entry) && entry.requestId === item.excluded.requestId);
      if (bound.length !== 1) continue;
      const [reviewId, entry] = bound[0];
      if (entry.how !== 'user' || !Number.isInteger(entry.seq) || entry.seq !== item.excluded.since) continue;
      const key = BACKUP_PREFIX + reviewId + ':' + entry.requestId;
      let got;
      try { got = await get(key); } catch (error) { continue; }
      const backup = U().isPlainObject(got) && U().hasKey(got, key) ? got[key] : undefined;
      if (!U().isPlainObject(backup) || backup.requestId !== entry.requestId || !U().isPlainObject(backup.conflict) || backup.conflict.id !== reviewId) continue;
      const choices = backup.choices;
      if (!U().isPlainObject(choices) || !U().isPlainObject(choices.leftovers) || !U().hasKey(choices.leftovers, item.id) || choices.leftovers[item.id] !== 'exclude') continue;
      if (U().isPlainObject(choices.pairs) && Object.values(choices.pairs).includes(item.id)) continue;
      const rows = Array.isArray(backup.conflict.items) ? backup.conflict.items.filter(row => U().isPlainObject(row) && row.itemId === item.id) : [];
      if (rows.length !== 1 || rows[0].kind !== 'both-modified' || !U().isPlainObject(rows[0].current) || !U().isPlainObject(rows[0].incoming)) continue;
      const { current: was, incoming: now } = rows[0];
      if (was.id !== item.id || now.id !== item.id || was.source !== mall || now.source !== mall || was.excluded !== undefined || !U().sameCanonical(now.excluded, item.excluded)) continue;
      ids.add(item.id);
    }
    return ids;
  }
  // SI2·SI4 대상: 이 쇼핑몰의 열린 대응 S1(정상 상세, 관측 순서 보류 제외 — Q6). groups 가 없으면(이전 단일 형식) 묶음 키는 비교하지 않는다.
  function openReviewsOf(draft, all, mall) {
    const pointers = U().isPlainObject(draft.openIdentityReviews) ? draft.openIdentityReviews : {};
    const out = [];
    for (const [reviewId, pointer] of Object.entries(pointers)) {
      const key = U().isPlainObject(pointer) && typeof pointer.gen === 'string' ? U().IDENTITY_PREFIX + reviewId + ':' + pointer.gen : null;
      const detail = key ? all[key] : undefined;
      if (!key || !U().isRegularIdentityDetail(detail, key) || detail.mall !== mall || detail.reason === 'observation-out-of-order') continue;
      const hasGroups = U().hasKey(detail, 'groups');
      if (hasGroups && !U().isIdentityGroups(detail.groups)) continue;
      const groups = hasGroups ? detail.groups : [{ candidates: Array.isArray(detail.candidates) ? detail.candidates : [] }];
      out.push({ reviewId, candidateIds: groups.flatMap(group => group.candidates.map(c => c?.itemId)).filter(itemId => typeof itemId === 'string'),
        groupKeys: hasGroups ? JSON.stringify([...new Set(detail.groups.map(group => group.groupKey))].sort()) : null,
        atoms: hasGroups ? detail.groups.flatMap(group => groupKeyAtoms(group.groupKey)) : [],
        createdSeq: Number.isInteger(pointer.createdSeq) ? pointer.createdSeq : Number.MAX_SAFE_INTEGER, detailKey: key });
    }
    return out;
  }
  // SI2(§13-16, 사용자 승인 2026-12-04): 묶음 키의 기본 키 목록 — 대응 묶음 키는 1차 묶음 키(reconcileGroupKey)들의 JSON 배열, 그 밖(배송 그룹
  //  shipping:<id>·legacy-unmatched·origin-product-missing)은 문자열 하나. 기본 키를 하나라도 공유하면 같은 묶음(2차 후보 연결로 묶음 키가 합쳐져도
  //  같은 품목을 두 review 가 가리키지 않게).
  function groupKeyAtoms(groupKey) {
    try { const parsed = JSON.parse(groupKey); if (Array.isArray(parsed)) return parsed.map(String); } catch (error) { /* 문자열 키 하나 */ }
    return [String(groupKey)];
  }
  // SI2: 새 S1 묶음과 같은 (mall, groupKey)(기본 키 공유) 또는 같은 후보 품목을 가리키는 열린 대응 S1. 가장 오래된 것(포인터 createdSeq, 같으면 reviewId)이
  //  갱신 대상(같은 reviewId 새 세대), 나머지는 superseded 로 닫는다(SI2 이전 저장 상태의 중복 제거). reviews 는 openReviewsOf 결과 —
  //  관측 순서 보류 S1 은 이미 빠짐(Q6: 자동 갱신·대체·종료 대상 아님).
  function sameGroupReviews(reviews, groups) {
    const atoms = new Set(groups.flatMap(group => groupKeyAtoms(group.groupKey)));
    // M-SI2-1(사용자 승인 2026-12-04): 식별 근거 없는 관측(origin-product-missing)은 대응·배송 재판정을 하지 않은 관측이라 다른 묶음(배송 그룹 포함)의 증거를
    //  대신할 수 없다 — 후보(그 쇼핑몰 활성 상품 전체) 공유로 다른 review 를 갱신·대체하지 않고 같은 사유 review 만 갱신(나머지 S1 은 그대로, 별도 review).
    const opmOnly = groups.length > 0 && groups.every(group => group.reason === 'origin-product-missing');
    const ids = new Set(opmOnly ? [] : groups.flatMap(group => group.candidates.map(candidate => candidate.itemId)));
    return reviews.filter(review => review.atoms.some(atom => atoms.has(atom)) || review.candidateIds.some(itemId => ids.has(itemId)))
      .sort((a, b) => (a.createdSeq - b.createdSeq) || (a.reviewId < b.reviewId ? -1 : a.reviewId > b.reviewId ? 1 : 0));
  }
  // §14-7-26 6절 S1 상세 본문(묶음 목록). 묶음이 하나면 최상위 reason·incoming·candidates 도 같은 값, 둘 이상이면 최상위 reason 'multi'.
  function identityBodyOf(op, groups) {
    const body = { mall: op.mall, reason: groups.length === 1 ? groups[0].reason : 'multi', createdAt: typeof op.createdAt === 'string' ? op.createdAt : '', groups: clone(groups) };
    if (groups.length === 1) { body.incoming = clone(groups[0].incoming); body.candidates = clone(groups[0].candidates); }
    return body;
  }

  // ---- B④(§14-7-21) 삭제 증거·생성 기록·검증 가능한 복원 ----------------------------------------------------
  // 형식 버전(관측 메타 스키마·충돌 레코드 metaSchema 와 별개): 생성 기록·복원 증거 = 1, 삭제 기록 entry = TOMBSTONE_SCHEMA(B④-R2 부터 2)
  const RECORD_SCHEMA = 1;
  const creationOf = (op, seq, channel) => ({ requestId: op.requestId, opType: op.type, channel, createdSeq: seq, metaSchema: RECORD_SCHEMA });
  // 생성 기록·복원 증거 원문 그대로(B④-R2 Q4: 손상 값도 자동 수정·빈 값 치환 없이 남기고, 복원 증거로 쓸 때 판정)
  const lifecycleOf = prov => Object.fromEntries(['creation', 'restoration'].filter(field => U().isPlainObject(prov) && prov[field] !== undefined).map(field => [field, clone(prov[field])]));
  const metaOrNull = value => (U().isPlainObject(value) ? clone(value) : null);
  // 삭제 직전 품목의 내부 삭제 증거 — 실제 쇼핑몰 삭제의 증거가 아니다. 사용자 입력·url·품목 전체는 남기지 않는다(Q7 whitelist).
  function appendTombstone(draft, item, seq, requestId, cause) {
    const prov = item.provenance;
    const lifecycle = lifecycleOf(prov);
    const entry = {
      itemBorn: bornOf(draft, item.id), deletedSeq: seq,
      deletedBy: { requestId, opType: cause === 'editor-delete' ? 'patch' : cause === 'import-replace' ? 'import' : 'resolve', cause },
      hadMeta: Boolean(U().isPlainObject(item.origin) || U().isPlainObject(item.extracted) || U().isPlainObject(item.shipping?.group)),
      metaSchema: U().TOMBSTONE_SCHEMA, source: typeof item.source === 'string' ? item.source : '',
      origin: metaOrNull(item.origin), extracted: metaOrNull(item.extracted), group: metaOrNull(item.shipping?.group),
      creation: lifecycle.creation ?? null,
      provenance: U().isObservationProvenance(prov) ? U().observationOf(prov) : null,
      restoration: lifecycle.restoration ?? null
    };
    if (!U().isPlainObject(draft.metaTombstone)) draft.metaTombstone = {};
    draft.metaTombstone[item.id] = [...(draft.metaTombstone[item.id] || []), entry];
  }
  const hasIdentityMeta = item => U().isPlainObject(item.origin) || U().isPlainObject(item.extracted) || U().isPlainObject(item.shipping?.group);
  const sameIdentityAs = (item, tomb) => U().sameCanonical(item.origin ?? null, tomb.origin) && U().sameCanonical(item.extracted ?? null, tomb.extracted)
    && U().sameCanonical(item.shipping?.group ?? null, tomb.group);
  const RESTORE_REASONS = U().TERMINAL_TEXT.restoreReasons; // HEAD N-2b: K-1 공유 표(utils.js)
  // deleted-elsewhere 를 incoming 으로 되살리기 전 검증(§14-7-21 §6·§7·§12). 반환 { item } 또는 { code }.
  function restorationOf(draft, entry, op, seq) {
    const incoming = clone(entry.incoming);
    delete incoming.provenance; // 요청자·충돌 기록의 provenance 는 근거가 아님(X1)
    const list = U().isPlainObject(draft.metaTombstone) ? draft.metaTombstone[entry.itemId] : undefined;
    // 최신 세대만. B④-R2(N3-c): 최신 기록이 손상(형식·의미·목록 문맥·계보)이면 incoming 식별 메타 유무와 관계없이 전체 거부 — 기록 없음(L2)으로 취급하지 않음
    const latest = U().latestTombstoneOf(list, draft.seq);
    if (latest.corrupt) return { code: 'restore-base-missing' };
    const tomb = latest.tomb || null;
    const baseRev = entry.baseRev;
    const generationOk = Boolean(tomb) && Number.isInteger(baseRev) && tomb.itemBorn <= baseRev && baseRev < tomb.deletedSeq;
    if (hasIdentityMeta(incoming)) {
      if (!generationOk) return { item: incoming }; // L2: incoming 관측 메타가 근거 — 승계 없음
      if (!tomb.hadMeta || !sameIdentityAs(incoming, tomb) || incoming.source !== tomb.source) return { code: 'meta-conflict' };
    } else {
      if (!generationOk) return { code: tomb && Number.isInteger(baseRev) ? 'tombstone-generation-mismatch' : 'restore-base-missing' };
      if (incoming.source !== tomb.source) return { code: 'meta-conflict' };
      // B④-R(B4-N1): 삭제 기록에 배송 그룹이 있는데 incoming 에 배송 객체가 없거나 평범한 객체가 아니면 group 을 둘 곳이 없다 —
      //  배송 객체를 만들거나 기본값을 채우지 않고 복원 요청 전체를 거부(restore-base-missing)
      if (tomb.group && !U().isPlainObject(incoming.shipping)) return { code: 'restore-base-missing' };
      if (tomb.hadMeta) {
        if (tomb.origin) incoming.origin = clone(tomb.origin);
        if (tomb.extracted) incoming.extracted = clone(tomb.extracted);
        if (tomb.group && U().isPlainObject(incoming.shipping)) incoming.shipping = { ...incoming.shipping, group: clone(tomb.group) };
      }
    }
    // 승계(B′): 생성 기록은 세대·식별 확인 시, 관측 provenance 는 사용자 동작 삭제일 때만(가져오기 교체 원인은 승계 금지 — Y1)
    //  B④-R2(N3-b): 허용 필드만 — 관측 7필드·생성 기록 5필드. 생성 기록을 승계하면 복원 증거(이 세대가 어느 삭제 기록에서 되살아났는가)를 새로 기록
    const provenance = {};
    if (tomb.provenance && (tomb.deletedBy.cause === 'editor-delete' || tomb.deletedBy.cause === 'resolve-delete')) Object.assign(provenance, U().observationOf(tomb.provenance));
    if (tomb.creation) {
      provenance.creation = Object.fromEntries(U().CREATION_FIELDS.map(field => [field, clone(tomb.creation[field])]));
      provenance.restoration = { requestId: op.requestId, restoredSeq: seq, fromItemBorn: tomb.itemBorn, fromDeletedSeq: tomb.deletedSeq, metaSchema: RECORD_SCHEMA };
    }
    if (Object.keys(provenance).length) incoming.provenance = provenance;
    return { item: incoming };
  }
  // REBASE baseItem 검증: 같은 itemId·같은 세대(born ≤ baseRev)·그사이 사용자 필드 변화 없음·같은 상품. baseItem 은 신뢰 원본이 아니다.
  function rebaseVerified(draft, id, change, current) {
    const base = change.baseItem;
    if (!U().isPlainObject(base) || base.id !== id || !Number.isInteger(change.baseRev) || bornOf(draft, id) > change.baseRev) return false;
    return sameUser(current, base) && (current.origin?.product ?? null) === (base.origin?.product ?? null);
  }
  // A1/MISS-3 필드 단위 rebase(storage-design §13-7 3, 사용자 승인 2026-12-04): baseItem 기준 세대·상품은 확인됐지만 그사이 현재 품목의 사용자 필드도 바뀐 경우.
  //  사용자 편집 단위(name·option·quantity+quantityStatus·totalPrice+배송비 status·confirmedByUser)마다 편집기만 바꿈 → 편집기 값, 현재만 바꿈 → 현재 유지,
  //  같게 바꿈 → 그 값, 다르게 바꿈 → conflict(자동 병합 없음 — 호출자가 기존 품목 단위 충돌로 보존). 숨은 메타데이터·그 밖 필드·provenance 는 현재 값(M8·X1).
  //  반환: null(필드 단위 판단 불가 — 기준 원문 없음·다른 세대/상품·배송비 행 형태 다름) 또는 { item, conflict }.
  //   item = 현재 품목 + 편집기가 바꾼 사용자 단위(충돌 단위 포함)의 편집기 값. conflict 이면 item 은 충돌 기록의 편집기 쪽 값(rebaseProposal)에만 쓴다.
  const REBASE_UNITS = [
    ['name', n => n.name],
    ['option', n => n.option],
    ['quantity', n => ({ quantity: n.quantity, quantityStatus: n.quantityStatus === 'unknown' ? 'unknown' : '' })],
    ['totalPrice', n => ({ totalPrice: n.totalPrice, ...(n.shipping ? { status: n.shipping.status, confirmedByUser: n.shipping.confirmedByUser === true } : {}) })]
  ];
  function fieldRebased(draft, id, change, current, incoming) {
    const base = change.baseItem;
    if (!U().isPlainObject(base) || base.id !== id || !Number.isInteger(change.baseRev) || bornOf(draft, id) > change.baseRev) return null;
    if ((current.origin?.product ?? null) !== (base.origin?.product ?? null)) return null;
    const norm = item => U().normalizeItem({ ...item, id });
    const [b, e, c] = [norm(base), norm(incoming), norm(current)];
    if (Boolean(b.shipping) !== Boolean(c.shipping) || Boolean(e.shipping) !== Boolean(c.shipping)) return null;
    const raw = clone(current);
    const rawMerged = clone(current);
    const units = []; // 계획 B: 같은 단위를 서로 다르게 바꾼 단위
    const put = (target, unit) => {
      if (unit === 'quantity') { target.quantity = e.quantity; if (e.quantityStatus === 'unknown') target.quantityStatus = 'unknown'; else delete target.quantityStatus; }
      else if (unit === 'totalPrice') { target.totalPrice = e.totalPrice; if (e.shipping) target.shipping = { ...clone(current.shipping), status: e.shipping.status, confirmedByUser: e.shipping.confirmedByUser === true }; }
      else target[unit] = e[unit];
    };
    for (const [unit, get] of REBASE_UNITS) {
      const [bv, ev, cv] = [JSON.stringify(get(b)), JSON.stringify(get(e)), JSON.stringify(get(c))];
      if (ev === bv || ev === cv) continue; // 편집기 변경 없음 또는 같은 값으로 수렴 → 현재 값
      put(raw, unit);
      if (cv !== bv) units.push(unit);      // 같은 단위를 서로 다르게 바꿈 — 자동 병합 없음(편집기 값은 충돌 기록에만)
      else put(rawMerged, unit);            // 충돌 아닌 편집기 단위
    }
    const next = U().normalizeItem(raw);
    keepProvenance(next, current);
    const merged = U().normalizeItem(rawMerged);
    keepProvenance(merged, current);
    return { item: next, conflict: units.length > 0, units, merged, base: b, mine: e };
  }
  // 계획 B(사용자 승인 2026-12-04, §13-7 3 "장바구니 값과의 충돌이면 S2", A1): 같은 단위 충돌의 상대가 장바구니 값임을 증명할 수 있을 때만 S2(import-update) 항목.
  //  증명(모두): 배송비 행 아님 · 충돌 단위가 공용 필드(name·quantity·totalPrice — option 충돌이 하나라도 있으면 아님) · 편집기 사본의 식별 근거(origin·배송 그룹)가
  //  현재와 맞음(C4B 불일치는 기존 both-modified·meta-conflict) · 현재 품목의 마지막 내용 변경이 가져오기(관측 provenance 가 있고 revs[id] === provenance.appliedSeq
  //  > baseRev — 그 뒤 편집기·해결·변경 없음 가져오기의 출처 갱신이 있으면 같지 않아 아님) · 단위마다 기준 원문의 관측(baseItem.extracted)과 현재 관측(extracted)이
  //  다르고 현재 값 = 현재 관측(그 가져오기가 장바구니 값을 반영함). 하나라도 증명할 수 없으면 null(기존 품목 단위 충돌). 형식 검사(isImportUpdateEntry) 실패도 null.
  //  fields: current = 현재 목록 값(장바구니에서 반영), incoming = 편집기 값, base = 편집기 기준 원문 값. observed = 현재 관측(opType 'patch' 해결은 기준선을 쓰지 않음).
  const S2_REBASE_UNITS = ['name', 'quantity', 'totalPrice'];
  function cartConflictEntry(draft, id, change, current, incoming, plan) {
    if (!plan?.conflict || U().isShipping(current) || !plan.units.every(unit => S2_REBASE_UNITS.includes(unit))) return null;
    const fits = (mine, now) => mine === undefined || mine === null || U().sameCanonical(mine, now ?? null);
    if (!U().isPlainObject(current.origin) || !fits(incoming.origin, current.origin) || !fits(incoming.shipping?.group, current.shipping?.group)) return null;
    const base = change.baseItem;
    if (!U().isPlainObject(base?.extracted) || !U().isPlainObject(current.extracted)) return null;
    const prov = current.provenance;
    if (!U().isObservationProvenance(prov) || revOf(draft, id) !== prov.appliedSeq || !(prov.appliedSeq > change.baseRev)) return null;
    const [baseObs, nowObs, nowVal] = [observedOf(base.extracted), observedOf(current.extracted), observedOf(current)];
    for (const unit of plan.units) {
      if (sameUnit(unitOf(baseObs, unit), unitOf(nowObs, unit)) || !sameUnit(unitOf(nowVal, unit), unitOf(nowObs, unit))) return null;
    }
    const [b, e, c] = [observedOf(plan.base), observedOf(plan.mine), nowVal];
    const fields = {};
    for (const unit of plan.units) {
      fields[unit] = { base: b[unit], current: c[unit], incoming: e[unit] };
      if (unit === 'quantity' && [b.quantityStatus, c.quantityStatus, e.quantityStatus].includes('unknown')) fields.quantityStatus = { base: b.quantityStatus, current: c.quantityStatus, incoming: e.quantityStatus };
    }
    const entry = { itemId: id, kind: 'import-update', fields, observed: nowObs, currentRev: 0 };
    return U().isImportUpdateEntry(entry) ? entry : null;
  }
  // 격리 Chrome 시나리오 e(Medium) 수정: rebase 가 만든 같은 단위 충돌의 편집기 쪽 값(incoming). 편집기 사본의 옛 숨은 메타데이터(extracted 기준선 등)를
  //  담으면, 현재 품목과 origin 이 같아도 extracted 만 달라 [저장하려던 값] 선택이 resolveIncomingMeta 에서 거부되고(meta-conflict) 화면이 "식별 정보가 다름"으로 잘못 안내했다.
  //  §13-7 4(숨은 메타데이터는 patch·resolve 로 되돌리지 않음)에 따라 incoming 을 현재 품목 기준 + 편집기가 바꾼 사용자 단위로 만든다 — 그러면 그 선택은 사용자 단위만 바꾼다.
  //  편집기 사본의 식별 정보(origin·배송 그룹)가 현재와 진짜로 다르면 바꾸지 않고 편집기 사본 그대로 둔다(기존대로 meta-conflict 거부 — 완화 없음).
  //  provenance 는 기록에 담지 않는다(조정자 전용 — 해결 시 현재 품목 것 유지, X1).
  function rebaseProposal(proposal, current, incoming) {
    const fits = (mine, now) => mine === undefined || mine === null || U().sameCanonical(mine, now ?? null);
    if (!fits(incoming.origin, current.origin) || !fits(incoming.shipping?.group, current.shipping?.group)) return incoming;
    const out = clone(proposal);
    delete out.provenance;
    return out;
  }
  function rebased(incoming, current) {
    const next = clone(incoming);
    for (const field of ['origin', 'extracted']) { if (current[field] !== undefined) next[field] = clone(current[field]); else delete next[field]; }
    if (U().isPlainObject(next.shipping)) { if (current.shipping?.group !== undefined) next.shipping.group = clone(current.shipping.group); else delete next.shipping.group; }
    keepProvenance(next, current);
    return next;
  }

  // ---- B③(§14-7-18) 관측 시각·순서 안전 실패 --------------------------------------------------------------
  // provenance 는 조정자만 쓴다(관측 메타데이터). 편집기 사본(normalizeItem 은 provenance 를 버림)·충돌 기록의 값은 무시하고
  // 현재 품목 것을 유지한다(X1). 현재 품목에 없으면 필드도 없다. 사용자 편집 필드는 그대로 적용된다.
  function keepProvenance(target, current) {
    if (current && current.provenance !== undefined) target.provenance = clone(current.provenance);
    else delete target.provenance;
  }
  const CLOCK_CONFIG = { tieMs: 1000, extractAfterRequestMs: 2000, futureRequestMs: 300000, extractBeforeRequestMs: 600000, rollbackMs: 1000 };
  const parseTime = value => (typeof value === 'string' ? Date.parse(value) : NaN);
  // 역행 상태: 처리 시각이 지금까지 본 가장 늦은 처리 시각(고수위)보다 rollbackMs 넘게 이르다.
  const inRollback = (receivedMs, clockMark) => {
    const last = parseTime(clockMark?.lastReceivedAt);
    return Number.isFinite(last) && last - receivedMs > CLOCK_CONFIG.rollbackMs;
  };
  function clockOf(op, receivedMs, clockMark) {
    const extracted = parseTime(op.extractedAt);
    if (!Number.isFinite(extracted)) return 'unknown';
    const requested = requestTime(op);
    if (extracted - requested > CLOCK_CONFIG.extractAfterRequestMs) return 'untrusted';
    if (requested - receivedMs > CLOCK_CONFIG.futureRequestMs) return 'untrusted';
    if (requested - extracted > CLOCK_CONFIG.extractBeforeRequestMs) return 'untrusted';
    if (inRollback(receivedMs, clockMark)) return 'untrusted';
    return 'trusted';
  }
  // clockMark(Q5): lastReceivedAt 은 고수위 — 어떤 경우에도 낮추지 않는다(작은 역행이 쌓여도 고수위 기준으로 감지).
  //  역행 상태인 처리마다 rollbackSeq 를 그 처리 seq 로 올린다(감소 없음). 품목·provenance 는 바꾸지 않는다.
  function nextClockMark(clockMark, receivedMs, seq) {
    const last = parseTime(clockMark?.lastReceivedAt);
    const rollbackSeq = Number.isInteger(clockMark?.rollbackSeq) ? clockMark.rollbackSeq : null;
    if (inRollback(receivedMs, clockMark)) return { lastReceivedAt: clockMark.lastReceivedAt, rollbackSeq: seq };
    return { lastReceivedAt: Number.isFinite(last) && last >= receivedMs ? clockMark.lastReceivedAt : new Date(receivedMs).toISOString(), rollbackSeq };
  }
  // 같은 관측(unchanged): oh·ohv 일치 + 선택 품목 값 투영 일치 + 비교에 필요한 관측 정보가 모두 있을 때만.
  function sameObservation(op, refs, mallItems) {
    if (typeof op.oh !== 'string' || !op.oh.startsWith('s256:') || op.ohv !== U().OH_VERSION) return false;
    if (refs.length !== mallItems.length) return false; // provenance 없는 품목이 섞이면 관측 정보 불충분
    if (!refs.every(ref => ref.oh === op.oh && ref.ohv === op.ohv)) return false;
    let incoming;
    try { incoming = U().observedProjection((op.items || []).map((item, index) => U().normalizeItem({ ...item, id: item?.id || 'incoming-' + index }))); }
    catch (error) { return false; }
    const current = U().observedProjection(mallItems);
    return Boolean(incoming && current) && incoming.length === current.length && incoming.every((value, index) => value === current[index]);
  }
  // 요청 × 쇼핑몰 단위 판정(Q7): apply(전체 적용) / unchanged(전체 변경 없음) / hold(전체 보류 + S1).
  //  ignore(M-UPGRADE-1): 판정에서 뺄 품목 id — 신규 형식 완전 판독(대응 경로)일 때 사용자가 명시 유지한 출처 없는 이전 품목만(keptLegacyIdsOf).
  function observationPlan(draft, op, receivedMs, ignore = new Set()) {
    const clock = clockOf(op, receivedMs, draft.clockMark);
    const mallItems = op.mall ? draft.items.filter(item => item.source === op.mall && !ignore.has(item.id)) : [];
    const refs = mallItems.map(item => item.provenance).filter(prov => U().isObservationProvenance(prov)); // B④(Q5): 관측 provenance 만(생성 기록만 있는 행 제외)
    // B③-R(B3-N1, 사용자 결정 2026-11-19): 판정 우선순위 ① 출처 기록 혼재 ② 출처 기록 전혀 없음(P1 호환) ③ 모두 있음(B③ 순서 판정).
    //  같은 쇼핑몰에 provenance 있는 행과 없는 행이 섞이면, 새 관측이 출처 없는 행을 포함하는지(품목 대응)는 P2-2d3 없이 증명할 수 없다 —
    //  관측 시각 유무·같은 관측 여부와 관계없이 요청 전체를 보류(S1)한다. 적용하면 P1 교체가 출처 없는 행을 S1 없이 지울 수 있다.
    if (op.mall && refs.length && refs.length !== mallItems.length) return { mode: 'hold', clock };
    if (!op.mall || !mallItems.length || !refs.length) return { mode: 'apply', clock }; // P1 호환(L10): 비교할 관측이 없음
    if (clock === 'unknown' && refs.every(ref => ref.clock === 'unknown')) return { mode: 'apply', clock }; // 둘 다 시각 없음(Q4)
    const incoming = parseTime(op.extractedAt);
    if (sameObservation(op, refs, mallItems)) {
      const advance = clock === 'trusted' && refs.every(ref => ref.clock !== 'trusted' || incoming >= parseTime(ref.extractedAt));
      return { mode: 'unchanged', clock, advance };
    }
    const rollbackSeq = Number.isInteger(draft.clockMark?.rollbackSeq) ? draft.clockMark.rollbackSeq : null;
    let newer = true;
    for (const ref of refs) {
      const refTime = parseTime(ref.extractedAt);
      const afterRollback = rollbackSeq === null || (Number.isInteger(ref.appliedSeq) && ref.appliedSeq > rollbackSeq);
      const comparable = clock === 'trusted' && ref.clock === 'trusted' && Number.isFinite(refTime) && afterRollback;
      if (!comparable || Math.abs(incoming - refTime) <= CLOCK_CONFIG.tieMs) return { mode: 'hold', clock }; // 판정 불가 — 임의로 최신을 고르지 않음
      if (incoming < refTime) newer = false;
    }
    return { mode: newer ? 'apply' : 'hold', clock };
  }

  // 편집기 변경: 품목별 upsert/delete 를 요청자가 본 버전(baseRev)과 비교해 적용한다.
  function applyPatch(draft, op, seq) {
    const conflicts = [];
    const cartConflicts = []; // 계획 B: S2 후보(장바구니 상대 증명) — 요청 안에 다른 충돌이 없을 때만 S2, 있으면 모두 품목 단위(혼합 기록 없음)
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
        // B③(X1): 편집기 추가 품목은 관측 provenance 없음, B④(E-M): 조정자 생성 기록만(요청자가 보낸 provenance·creation 무시)
        if (!current) { incoming.provenance = { creation: creationOf(op, seq, 'editor-add') }; draft.items.push(incoming); touch(draft, id, seq, true); applied++; }
        else if (!same(current, incoming)) conflicts.push({ itemId: id, kind: 'both-added', incoming, current: clone(current), currentRev });
        continue;
      }
      if (current && currentRev === change.baseRev) {
        if (incoming) { keepProvenance(incoming, current); draft.items[index] = incoming; touch(draft, id, seq); }
        else { appendTombstone(draft, current, seq, op.requestId, 'editor-delete'); draft.items.splice(index, 1); forget(draft, id); } // B④: 편집기 삭제 기록
        applied++;
        continue;
      }
      if (!current && !incoming) continue;                  // 양쪽 모두 삭제
      if (current && incoming && sameUser(current, incoming)) continue; // 같은 값으로 수렴(현재 값·최신 메타데이터 유지)
      // B④(§14-7-21 §8, REBASE): 검증된 baseItem 이면(같은 세대·그사이 메타데이터만 바뀜·같은 상품) 사용자 필드만 적용하고 현재 메타·provenance 유지
      if (current && incoming && rebaseVerified(draft, id, change, current)) {
        draft.items[index] = rebased(incoming, current); touch(draft, id, seq); applied++;
        continue;
      }
      // A1/MISS-3(§13-7 3): 그사이 사용자 필드도 바뀌었으면 필드 단위로 합친다 — 같은 단위 충돌이면 아래 품목 단위 충돌(기존 체계)로 보존
      const plan = current && incoming ? fieldRebased(draft, id, change, current, incoming) : null;
      if (plan && !plan.conflict) {
        if (!same(plan.item, current)) { draft.items[index] = plan.item; touch(draft, id, seq); }
        applied++;
        continue;
      }
      const cartEntry = plan ? cartConflictEntry(draft, id, change, current, incoming, plan) : null;
      if (cartEntry) {
        cartConflicts.push({ id, plan, entry: cartEntry, fallback: { itemId: id, kind: 'both-modified', incoming: rebaseProposal(plan.item, current, incoming), current: clone(current), currentRev } });
        continue;
      }
      conflicts.push({
        itemId: id,
        kind: !current ? 'deleted-elsewhere' : !incoming ? 'deleted-here' : 'both-modified',
        incoming: plan ? rebaseProposal(plan.item, current, incoming) : incoming, current: clone(current), currentRev,
        ...(!current && Number.isInteger(change.baseRev) ? { baseRev: change.baseRev } : {}) // B④: 세대 검사용(증거는 조정자 tombstone)
      });
    }
    if (conflicts.length) {
      // 혼합 요청: 해결 경로(resolveImportUpdate)가 S2 가 아닌 항목을 import-replace 로 다루므로 S2 후보도 기존 품목 단위 충돌로(목록 무변경)
      for (const candidate of cartConflicts) conflicts.push(candidate.fallback);
    } else {
      for (const { id, plan, entry } of cartConflicts) {
        // 충돌 안 한 편집기 단위는 적용, 충돌 단위는 사용자가 고를 때까지 현재 값(장바구니에서 반영된 값)
        const index = draft.items.findIndex(item => item.id === id);
        if (!same(plan.merged, draft.items[index])) { draft.items[index] = plan.merged; touch(draft, id, seq); applied++; }
        conflicts.push({ ...entry, currentRev: revOf(draft, id) });
      }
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
  const RESOLVE_META_CONFLICT = U().TERMINAL_TEXT.resolveMetaConflict; // HEAD N-2b: K-1 공유 표
  // 반환: 병합한 품목, 또는 양쪽 메타데이터가 서로 다르면 null
  // stale 갱신 기준선 재정렬(사용자 조건부 승인 2026-12-04, §13-7 4 — 숨은 메타데이터는 patch·resolve 로 되돌리지 않음):
  //  품목 단위 충돌(both-modified)의 편집기 쪽 값(incoming)과 현재 품목의 식별 근거가 같을 때만 — origin 이 양쪽에 있고 같으며, 배송비 행 여부와
  //  배송 그룹(양쪽 없음 또는 같음)이 같을 때 — incoming.extracted 를 현재 품목 값으로 맞춘다. id·사용자 값·origin·배송 그룹은 바꾸지 않는다.
  //  근거가 다르거나 부족하면 그대로 둔다(resolveIncomingMeta 의 C4B 거부 유지). 기록의 다른 필드·선택 규칙·자동 해결 없음은 그대로.
  //  M-SHIP-REPEAT: 배송비 행(origin 없음)은 양쪽이 배송비 행이고 배송 그룹(판매자·정렬 members)이 같고 현재 품목에 관측 근거(관측 provenance)가 있을 때만 같은 규칙.
  function realignedIncoming(entry, current) {
    const incoming = entry.incoming;
    if (entry.kind !== 'both-modified' || !U().isPlainObject(incoming) || !U().isPlainObject(current)) return {};
    const shippingPair = U().isShipping(incoming) && U().isShipping(current) && !U().isPlainObject(incoming.origin) && !U().isPlainObject(current.origin)
      && shippingGroupKey(incoming) !== null && shippingGroupKey(incoming) === shippingGroupKey(current) && U().isObservationProvenance(current.provenance);
    if (!shippingPair && (!U().isPlainObject(incoming.origin) || !U().isPlainObject(current.origin) || !U().sameCanonical(incoming.origin, current.origin))) return {};
    if (U().isShipping(incoming) !== U().isShipping(current) || !U().sameCanonical(incoming.shipping?.group ?? null, current.shipping?.group ?? null)) return {};
    if (!U().isPlainObject(incoming.extracted) || !U().isPlainObject(current.extracted) || U().sameCanonical(incoming.extracted, current.extracted)) return {};
    return { incoming: { ...clone(incoming), extracted: clone(current.extracted) } };
  }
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

  // ---- P2-2d3 2차(§13-8 S2 해결, 결정 ② A·결정 A, 사용자 승인 2026-12-04) ----------------------------------------------------------
  //  기존 resolve 요청 확장: choices = { <itemId>: { <필드>: 'current'|'incoming' } } (import-update 항목), 같은 기록의 다른 항목(import-replace)은 기존 문자열 선택.
  //  선택 단위: quantityStatus 는 quantity 와, shipping(배송비 상태)은 totalPrice 와 한 묶음(그 필드가 함께 있으면 선택은 앞 필드 하나).
  //  어느 쪽을 골라도 품목의 기준선 extracted ← observed(같은 장바구니에서 재발 방지 — M-SHIP-REPEAT 로 배송비 행 포함, 편집기 S2 opType 'patch' 제외). base:null(결정 A) 기록도 같다.
  //  stale: 필드 단위 현재 값 재계산 — 하나라도 기록의 current 와 다르거나 품목이 없으면 적용하지 않고 기록의 current·currentRev 만 최신으로 갱신(형식 유지).
  //  품목 단위 문자열 선택(1차 규칙)·선택 누락·허용 밖 값은 choice-missing(효과 없음).
  const S2_UNIT_OF = { quantityStatus: 'quantity', shipping: 'totalPrice' };
  const s2ChoiceKeys = fields => Object.keys(fields).filter(field => !(S2_UNIT_OF[field] && U().hasKey(fields, S2_UNIT_OF[field])));
  function s2FieldValue(item, field) {
    if (field === 'shipping') return item.shipping?.status ?? null;
    const n = U().normalizeItem({ ...item, id: item.id || 'v' });
    if (field === 'quantityStatus') return n.quantityStatus === 'unknown' ? 'unknown' : '';
    return n[field];
  }
  // 삭제된 품목의 S2 기록 닫기(사용자 승인 2026-12-04): import-update 항목의 선택 값 'discard' — choices[itemId] 가 { <선택 필드 전부>: 'discard' }.
  //  허용 조건: 그 항목의 품목이 최신 draft 에 없음 + 요청 seenGen 이 기록 gen 과 정확히 같음(필수 — 기록 gen 은 기록 전체 digest, gen 없는 기록은 거부).
  //  효과: 품목·값을 만들거나 되살리지 않고(tombstone·rev 무변경) 그 S2 표식만 닫는다. 원 기록·선택(닫은 사유 'discard')은 기존 정상 백업 형식
  //  draftBackup:<conflictId>:<requestId> 에 남는다(새 키 계열 없음). 품목이 있으면 invalid(choice-missing), discard 와 current/incoming 섞기·일부 누락도 invalid,
  //  seenGen 누락·불일치는 stale(기록 갱신 없음). 'discard' 가 없는 요청은 기존 규칙 그대로(품목이 없으면 stale).
  const hasDiscard = choice => choice === 'discard' || (U().isPlainObject(choice) && Object.values(choice).includes('discard'));
  function resolveImportUpdate(draft, op, record, seq, s2Index = null) {
    const find = id => draft.items.find(item => item.id === id) || null;
    const discardIntent = record.items.some(entry => hasDiscard(op.choices?.[entry.itemId]));
    // S2-SI2: 가져오기 S2 의 최신성 — (a) 다른 열린 가져오기 S2 기록이 같은 품목을 더 늦은 관측(currentRev 큼)으로 가지면 이 요청은 stale(효과 없음·기록을 다시 열지 않음),
    //  (b) 항목 기준(base)이 현재 품목 기준선과 다르면(그사이 다른 기록의 해결로 기준선이 바뀜 — 해결 전 중복 기록) 옛 관측을 적용하지 않고 기록을 최신 기준선 관측으로 다시 쓴다(stale).
    if (record.opType === 'import') {
      let rebased = false;
      const rebasedItems = [];
      for (const entry of record.items) {
        if (entry?.kind !== 'import-update') { rebasedItems.push(entry); continue; }
        const others = s2Index?.get(entry.itemId) || [];
        if (others.some(holder => holder.conflictId !== record.id && Number.isInteger(holder.entry.currentRev) && holder.entry.currentRev > entry.currentRev)) return { stale: true, refreshed: null };
        const current = find(entry.itemId);
        if (!current) { rebasedItems.push(entry); continue; }
        const mismatch = Object.entries(entry.fields).some(([field, value]) => value.base !== s2Baseline(current, field));
        if (!mismatch) { rebasedItems.push(entry); continue; }
        if (!U().isPlainObject(current.extracted)) return { stale: true, refreshed: null }; // 기준 관측을 확인할 수 없음 — 추정하지 않음(기록 유지·Excel 차단)
        rebased = true;
        const fields = {};
        for (const field of Object.keys(entry.fields)) fields[field] = { base: s2Baseline(current, field), current: s2FieldValue(current, field), incoming: s2Baseline(current, field) };
        rebasedItems.push({ ...entry, fields, observed: s2BaselineObserved(current), currentRev: revOf(draft, entry.itemId) });
      }
      if (rebased) {
        const refreshed = { ...record, refreshedAt: now(), items: rebasedItems };
        return U().isRegularConflictRecord(refreshed, record.id) ? { stale: true, refreshed } : { stale: true, refreshed: null };
      }
    }
    let stale = false;
    const items = record.items.map(entry => {
      const current = find(entry.itemId);
      const rev = current ? revOf(draft, entry.itemId) : null;
      if (entry.kind === 'import-update') {
        if (!current) { if (!hasDiscard(op.choices?.[entry.itemId])) stale = true; return entry; } // 품목이 없으면 S2 형식으로 표현할 수 없어 항목은 그대로 두고 적용만 막는다(discard 는 아래 검사)
        const fields = {};
        for (const [field, value] of Object.entries(entry.fields)) {
          const now = s2FieldValue(current, field);
          if (now !== value.current) stale = true;
          fields[field] = { ...value, current: now };
        }
        return { ...entry, fields, currentRev: rev };
      }
      if (rev !== (entry.currentRev ?? null) || !same(current, entry.current)) stale = true;
      return { ...entry, current: clone(current), currentRev: rev };
    });
    if (stale) {
      const refreshed = { ...record, refreshedAt: now(), items };
      return U().isRegularConflictRecord(refreshed, record.id) ? { stale: true, refreshed } : { stale: true, refreshed: null };
    }
    if (discardIntent) {
      // discard 는 최신 기록 세대 token 필수(보정·gen0 대체 없음)
      if (typeof record.gen !== 'string' || typeof op.seenGen !== 'string' || op.seenGen !== record.gen) return { stale: true, refreshed: null };
    } else if (record.gen !== undefined) {
      const seen = op.seenGen;
      const seenOk = seen !== undefined && seen !== null ? seen === record.gen : Boolean(record.gen0) && record.gen0 === record.gen;
      if (!seenOk) return { stale: true, refreshed: null };
    }
    const missing = { invalid: U().TERMINAL_TEXT.choiceMissing, code: 'choice-missing' };
    const discarded = new Set();
    for (const entry of record.items) {
      const choice = op.choices?.[entry.itemId];
      if (entry.kind === 'import-update') {
        if (!U().isPlainObject(choice)) return missing;
        const keys = s2ChoiceKeys(entry.fields);
        if (keys.every(field => choice[field] === 'discard')) {
          if (find(entry.itemId)) return missing; // 품목이 있으면 discard 불가
          discarded.add(entry.itemId);
          continue;
        }
        if (!keys.every(field => choice[field] === 'current' || choice[field] === 'incoming')) return missing;
      } else if (choice !== 'incoming' && choice !== 'current') return missing;
    }
    for (const entry of record.items) {
      const choice = op.choices[entry.itemId];
      const index = draft.items.findIndex(item => item.id === entry.itemId);
      if (entry.kind !== 'import-update') {
        // 같은 가져오기 기록의 import-replace(incoming 없음 = 가져오기의 교체 의도): 기존 규칙 그대로
        if (choice === 'incoming' && !entry.incoming && index >= 0) { appendTombstone(draft, draft.items[index], seq, op.requestId, 'resolve-delete'); draft.items.splice(index, 1); forget(draft, entry.itemId); }
        continue;
      }
      if (discarded.has(entry.itemId)) continue; // 품목 없음 — 아무것도 만들거나 되살리지 않는다
      const current = draft.items[index];
      const next = clone(current);
      for (const key of s2ChoiceKeys(entry.fields)) {
        for (const field of [key, ...Object.keys(S2_UNIT_OF).filter(dep => S2_UNIT_OF[dep] === key && U().hasKey(entry.fields, dep))]) {
          const value = choice[key] === 'incoming' ? entry.fields[field].incoming : entry.fields[field].current;
          if (field === 'shipping') next.shipping = { ...next.shipping, status: value };
          else if (field === 'quantityStatus') { if (value === 'unknown') next.quantityStatus = 'unknown'; else delete next.quantityStatus; }
          else next[field] = value;
        }
        if (key === 'quantity' && !U().hasKey(entry.fields, 'quantityStatus') && next.quantity >= 1) delete next.quantityStatus;
      }
      // 기준선 ← observed(§13-8). 계획 B: 편집기 저장이 만든 S2(opType 'patch')는 숨은 메타데이터를 바꾸지 않는다(§13-7 4 — 기준선은 가져오기가 이미 반영)
      //  M-SHIP-REPEAT: 배송비 행도 기준선 ← observed(같은 장바구니에서 해결한 S2 가 다시 열리지 않게). 편집기 S2(opType 'patch')는 제외 유지
      if (record.opType !== 'patch') next.extracted = clone(entry.observed);
      const normalized = U().normalizeItem(next);
      keepProvenance(normalized, current);
      draft.items[index] = normalized;
      touch(draft, entry.itemId, seq);
    }
    return { backup: { conflict: clone(record), choices: clone(op.choices), resolvedAt: op.createdAt ?? null, requestId: op.requestId }, s2: true, ...(discarded.size ? { discard: true } : {}) };
  }
  // 충돌 해결: 기록 이후 현재 값이 또 바뀌었으면(stale) 적용하지 않고 기록을 최신으로 갱신한다.
  // P2-2 B①(§14-3-3): 기록에 세대(gen)가 있으면 요청이 본 세대(seenGen)가 현재 세대와 같을 때만 적용한다.
  //  seenGen 이 없는 요청(이전 편집기·업그레이드 전 대기 요청)은 기록이 한 번도 갱신되지 않은 경우(gen === gen0)에만 적용한다.
  //  오래된 seenGen 을 최신 세대로 보정하지 않는다 — 다르면 stale(적용 없음, 기록·품목 보존).
  //  gen 이 없는 기록(세대를 계산하지 못한 경우)은 세대 확인 없이 기존(P1) 규칙만 쓴다.
  function applyResolve(draft, op, record, seq, s2Index = null) {
    if (!Array.isArray(record.items)) return { invalid: LEGACY_REVIEW_MESSAGE, code: 'legacy-review-required' };
    // P2-2d3: S2(import-update)가 든 기록은 필드 단위 해결 전용 경로(resolveImportUpdate) — 품목 단위 문자열 선택은 그 안에서 choice-missing.
    //  incoming 이 없는 항목을 품목 단위 incoming 으로 처리하면 삭제가 되므로, stale 갱신(기록 변경)보다 먼저 효과 없이 거부한다(기록·표식·품목 불변).
    if (record.items.some(entry => entry?.kind === 'import-update')) return resolveImportUpdate(draft, op, record, seq, s2Index);
    const stale =record.items.some(entry => {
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
          return { ...entry, ...realignedIncoming(entry, current), current: clone(current), currentRev: current ? revOf(draft, entry.itemId) : null };
        })
      };
      return { stale: true, refreshed };
    }
    if (record.gen !== undefined) {
      const seen = op.seenGen;
      const seenOk = seen !== undefined && seen !== null ? seen === record.gen : Boolean(record.gen0) && record.gen0 === record.gen;
      if (!seenOk) return { stale: true, refreshed: null };
    }
    for (const entry of record.items) {
      const choice = op.choices?.[entry.itemId];
      if (choice !== 'incoming' && choice !== 'current') return { invalid: U().TERMINAL_TEXT.choiceMissing, code: 'choice-missing' };
    }
    // P2CR-C4B: 변경 전에 모든 incoming 선택 품목의 메타데이터를 확인한다 — 하나라도 서로 다르면 아무것도 바꾸지 않고 거부.
    const resolvedItems = new Map();
    for (const entry of record.items) {
      if (op.choices[entry.itemId] !== 'incoming' || !entry.incoming) continue;
      const current = draft.items.find(item => item.id === entry.itemId);
      if (!current) continue;
      const merged = resolveIncomingMeta(current, entry.incoming);
      if (!merged) return { invalid: RESOLVE_META_CONFLICT, code: 'meta-conflict' };
      resolvedItems.set(entry.itemId, merged);
    }
    // B④(§14-7-21 §6): 현재 품목이 없는 incoming(deleted-elsewhere 되살리기)은 적용 전에 모두 검증 — 하나라도 실패면 요청 전체 invalid
    const restorations = new Map();
    for (const entry of record.items) {
      if (op.choices[entry.itemId] !== 'incoming' || !entry.incoming || draft.items.some(item => item.id === entry.itemId)) continue;
      const planned = restorationOf(draft, entry, op, seq);
      if (planned.code === 'meta-conflict') return { invalid: RESOLVE_META_CONFLICT, code: 'meta-conflict' };
      if (planned.code) return { invalid: RESTORE_REASONS[planned.code], code: planned.code };
      restorations.set(entry.itemId, planned.item);
    }
    for (const entry of record.items) {
      if (op.choices[entry.itemId] !== 'incoming') continue;
      const index = draft.items.findIndex(item => item.id === entry.itemId);
      if (!entry.incoming) {
        if (index >= 0) { appendTombstone(draft, draft.items[index], seq, op.requestId, 'resolve-delete'); draft.items.splice(index, 1); forget(draft, entry.itemId); }
      } else if (index >= 0) {
        const next = resolvedItems.get(entry.itemId) ?? clone(entry.incoming);
        keepProvenance(next, draft.items[index]); // B③(X1): 관측 provenance 는 현재 품목 것을 유지
        draft.items[index] = next; touch(draft, entry.itemId, seq);
      } else {
        draft.items.push(restorations.get(entry.itemId)); touch(draft, entry.itemId, seq, true); // B④: 검증된 복원(메타·조건부 승계)
      }
    }
    // B②(§14-7-15): resolvedAt = 요청 생성 시각(op.createdAt) — 재처리해도 백업 bytes 가 같다(처리 시각 아님). 읽는 제품 코드 없음.
    return { backup: { conflict: clone(record), choices: clone(op.choices), resolvedAt: op.createdAt ?? null, requestId: op.requestId } };
  }
  // B②(§14-7-15 restore-backup): 해결 전 사용자 입력 필드만 되돌린다. 식별 메타데이터(origin·extracted·shipping.group 등)는 현재 값 유지.
  const RESTORE_FIELDS = ['name', 'option', 'optionText', 'quantity', 'quantityStatus', 'totalPrice'];
  const RESTORE_SHIPPING_FIELDS = ['status', 'confirmedByUser'];
  const RESTORE_MESSAGES = U().TERMINAL_TEXT.restoreMessages; // HEAD N-2b: K-1 공유 표
  const sameIdentity = (current, backed) => U().isShipping(current) === U().isShipping(backed)
    && ['origin', 'extracted'].every(field => U().sameCanonical(current[field] ?? null, backed[field] ?? null))
    && U().sameCanonical(current.shipping?.group ?? null, backed.shipping?.group ?? null);
  function restoredItem(current, backed) {
    const next = clone(current);
    for (const field of RESTORE_FIELDS) {
      if (U().hasKey(backed, field)) next[field] = clone(backed[field]); else delete next[field];
    }
    if (U().isShipping(current) && U().isShipping(backed)) {
      for (const field of RESTORE_SHIPPING_FIELDS) {
        if (U().hasKey(backed.shipping, field)) next.shipping[field] = clone(backed.shipping[field]); else delete next.shipping[field];
      }
    }
    return next;
  }
  // B②(§14-7-15): S1 generation 쓰기 계획(순수 함수 — 저장소를 읽거나 쓰지 않는다). 1단계 writes = 상세 키 + 대기 원문 phase1 표지(한 set),
  //  2단계는 호출자가 draft.openIdentityReviews[reviewId] = pointer 를 효과·완료 기록과 같은 draft set 으로 쓴다.
  //  gen = canonDigestSync('s1:v1', gen 제외 상세{ ...body, id, creator, createdSeq }) — 같은 요청 재계획은 같은 키·bytes. 키가 이미 있으면(값과 무관, own-property)
  //  같은 creator·같은 bytes·대기 원문 phase1 일치일 때만 다시 쓰지 않고 재사용, 그 밖은 identity-detail-occupied(쓰기 없음).
  //  P2-2e 의 S1 생성 경로가 이 계획을 쓴다(B② 는 계획·정리·차단까지 — 정상 S1 포인터의 Excel 차단은 P2-2e2).
  function planIdentityGeneration({ all, draft, op, h, reviewId, body }) {
    const id = op?.requestId;
    if (typeof reviewId !== 'string' || !reviewId || reviewId.includes(':')) return { ok: false, code: 'identity-review-id-invalid' };
    if (typeof id !== 'string' || !id || typeof h !== 'string' || !h || !U().isPlainObject(body)) return { ok: false, code: 'identity-plan-invalid' };
    const pointers = draft?.openIdentityReviews;
    if (pointers !== undefined && pointers !== null && !U().isPlainObject(pointers)) return { ok: false, code: 'identity-pointer-corrupt' };
    const createdSeq = (Number.isInteger(draft?.seq) ? draft.seq : 0) + 1;
    const base = { ...clone(body), id: reviewId, creator: id, createdSeq };
    delete base.gen;
    let gen;
    try { gen = U().canonDigestSync('s1:v1', base); }
    catch (error) { if (error?.canonCode) return { ok: false, code: 'identity-plan-invalid' }; throw error; }
    const key = `${U().IDENTITY_PREFIX}${reviewId}:${gen}`;
    const detail = { ...base, gen };
    const pointer = { gen, createdSeq, ...(typeof body.mall === 'string' ? { mall: body.mall } : {}) };
    const opKey = OP_PREFIX + id;
    if (U().hasKey(all, key)) {
      const pending = U().hasKey(all, opKey) ? all[opKey] : undefined;
      let pendingOk = false;
      try {
        const phase1 = pending?.phase1;
        pendingOk = U().isPlainObject(phase1) && phase1.hv === HV && phase1.h === h && U().canonDigestSync('op:v1', U().opContent(pending)) === h;
      } catch (error) { pendingOk = false; }
      if (pendingOk && U().isRegularIdentityDetail(all[key], key) && all[key].creator === id && U().sameCanonical(all[key], detail)) {
        return { ok: true, reuse: true, key, gen, detail, pointer, writes: {} };
      }
      return { ok: false, code: 'identity-detail-occupied', key };
    }
    return { ok: true, reuse: false, key, gen, detail, pointer, writes: { [key]: detail, [opKey]: { ...op, phase1: { hv: HV, h } } } };
  }
  // P2-2 B①(정책 ②, §14-3-2): P1-R2 형식(base/local/remote 전체 버전) 충돌 기록은 자동 적용하지 않는다.
  //  B①-R4(§14-7-9 R4-1, 사용자 최종 정책): 구형 기록을 닫는 경로가 없다 — 어떤 해결(current·incoming·품목별)·legacy-apply·legacy-ack 도
  //  종결 invalid(legacy-unsupported, recoveryNeeded)로 거부하고 표식·원본·검토 사본·품목을 바꾸지 않는다(감사 기록도 만들지 않음).
  const LEGACY_REVIEW_MESSAGE = U().TERMINAL_TEXT.legacyReviewRequired; // HEAD N-2b: K-1 공유 표
  const LEGACY_UNSUPPORTED = { invalid: U().TERMINAL_TEXT.legacyUnsupported, code: 'legacy-unsupported' }; // HEAD N-2b: K-1 공유 표

  // ---- P1-R4 영속 멱등성 -------------------------------------------------------------------
  // 불변식
  //  I1. 요청 X 의 효과와 완료 기록 done[X] 는 같은 draft 쓰기에 들어간다(원자적).
  //  I2. done[X] 는 (a) 완료 기록이 MAX_DONE 을 넘고 (b) 요청 키 draftOp:X 가 남아 있지 않을 때만, 오래된 것부터 지운다.
  //      지울 때 doneWatermark 를 X 의 생성 시각 이상으로 올린다.
  //  I3. 요청 X 는 done[X] 가 없고 생성 시각 t(X) > doneWatermark 일 때만 새 요청으로 적용한다.
  //      t(X) <= doneWatermark 이면 이미 적용됐는지 증명할 수 없으므로 적용하지 않고 보관(draftOpRejected:*)한다.
  //  I4. 충돌 해결 완료는 draft.resolved[conflictId] 에 같은 쓰기로 기록한다. 이 증거가 있는 충돌 키만 정리하고,
  //      resolved[conflictId] 는 그 충돌 키가 없어진 뒤에만(그리고 상한을 넘을 때만) 지운다.
  //  I5. 백업 키는 덮어쓰지 않는다. B②(§14-7-15): 키는 결정적 draftBackup:<conflictId>:<해결 requestId>(대체 키 없음) — 이미 있으면
  //      같은 요청의 1단계 재처리(phase1 표지·bytes 일치)만 재사용, 그 밖은 backup-key-occupied 거부. 옛 draftBackup:<c> 키는 읽기 전용.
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
  // P2-2 B①(§14-3-10-2): 요청 hash hv:2 = SHA-256(canon:v1(요청 내용 필드)). 새 완료 기록·변형 증거는 항상 hv:2.
  //  hv 없음·hv:1 인 기존 완료 기록은 아래 옛 hashOp(7필드 32비트)로만 비교하고 다시 쓰지 않는다(같은 requestId 의미 유지).
  const HV = 2;
  const hashOpV2 = op => U().canonDigest('op:v1', U().opContent(op));
  // HEAD N-2a(N-N2A-2): S-1 종결 재전송 status 투영 전용 strict predicate — 확정 cond3:42 정확 중복 조건.
  //  평범한 객체 = prototype 이 이 realm 의 Object.prototype 또는 null, 판독 필드는 own data descriptor(accessor 거부 — getter 를 실행하지 않음).
  //  t 정수(유한), hv === 2, h 는 's256:' + base64url 43자 이며 새 요청 digest(h)와 정확히 일치, s ∈ {invalid, stale, rejected}(applied 는 S-3).
  //  e 는 계약상 선택: 없어도 유효, 있으면 own data 여야 하며 비어 있지 않은 문자열일 때만 code·missing-conflict(invalid + e) 판정에 쓴다.
  //  판독 순서 고정(prototype → t → hv → h → s → e), 키마다 한 번만 판독, 반환은 스냅샷(재판독 없음). 판독 예외는 null(fail-closed).
  //  한계: Proxy 의 getPrototypeOf·getOwnPropertyDescriptor trap 은 실행된다(≤1·≤5회). 일관되게 응답하는 Proxy 는 식별하지 못한다.
  //  실제 applyOne 경로에서는 readDraft→migrate 의 JSON 복제가 먼저 일어나 getter·trap 을 이미 실행한다 — getter 0 은 이 함수 단독 성질이다.
  //  공통 primitive·P0 predicate 아님(다른 경로에서 쓰지 않음). n2aSafety 노출은 시험·진단용(장기 공개 API 아님).
  const TERMINAL_DONE_S = ['invalid', 'stale', 'rejected'];
  const OP_DIGEST_FORMAT = /^s256:[A-Za-z0-9_-]{43}$/;
  function terminalDoneOf(done, h) {
    try {
      if (done === null || typeof done !== 'object') return null;
      const proto = Object.getPrototypeOf(done);
      if (proto !== Object.prototype && proto !== null) return null;
      const own = key => {
        const descriptor = Object.getOwnPropertyDescriptor(done, key);
        if (descriptor === undefined) return { present: false };
        if (!('value' in descriptor)) return null; // accessor — getter 를 실행하지 않고 무효
        return { present: true, value: descriptor.value };
      };
      const t = own('t');
      if (!t || !t.present || !Number.isInteger(t.value)) return null;
      const hv = own('hv');
      if (!hv || !hv.present || hv.value !== HV) return null;
      const digest = own('h');
      if (!digest || !digest.present || typeof digest.value !== 'string' || !OP_DIGEST_FORMAT.test(digest.value)) return null;
      if (typeof h !== 'string' || digest.value !== h) return null;
      const status = own('s');
      if (!status || !status.present || !TERMINAL_DONE_S.includes(status.value)) return null;
      const e = own('e');
      if (!e) return null;
      const code = e.present && typeof e.value === 'string' && e.value ? e.value : undefined;
      return { status: status.value === 'invalid' && code === 'missing-conflict' ? 'missing-conflict' : status.value, code };
    } catch (error) {
      return null;
    }
  }
  // 충돌 세대: 기록 내용(항목별 itemId·kind·current·currentRev·incoming·baseRev)의 결정적 hash — 같은 내용이면 어느 처리 회차에서도 같다.
  // S2-SI2: 세대(gen)는 S2(import-update) 항목의 필드(base·current·incoming)·관측(observed)도 포함 — 관측이 바뀌면 token 이 바뀐다(이전 seenGen 은 stale)
  const genOf = record => U().canonDigest('gen:v1', (record.items || []).map(entry => ({
    itemId: entry.itemId, kind: entry.kind, current: entry.current ?? null, currentRev: entry.currentRev ?? null,
    incoming: entry.incoming ?? null, baseRev: entry.baseRev ?? null,
    ...(entry.kind === 'import-update' ? { fields: entry.fields ?? null, observed: entry.observed ?? null } : {})
  })));
  // ---- S2-SI2(사용자 승인 2026-12-05): 가져오기 S2 는 품목 단위 — 품목마다 열린 가져오기 S2 항목은 하나로 관리 ----
  //  열린 정상 일반 충돌 기록 중 opType 'import' 인 기록의 import-update 항목을 품목별로 모은다(편집기 저장 S2 'patch' 는 대상 아님).
  function openImportS2(draft, all) {
    const byItem = new Map();
    const open = U().isPlainObject(draft.openConflicts) ? draft.openConflicts : {};
    for (const conflictId of Object.keys(open)) {
      const key = CONFLICT_PREFIX + conflictId;
      const record = U().hasKey(all, key) ? all[key] : undefined;
      if (!U().isRegularConflictRecord(record, conflictId) || record.opType !== 'import') continue;
      for (const entry of record.items) {
        if (entry?.kind !== 'import-update') continue;
        if (!byItem.has(entry.itemId)) byItem.set(entry.itemId, []);
        byItem.get(entry.itemId).push({ key, conflictId, record, entry });
      }
    }
    return byItem;
  }
  const s2LocksOf = byItem => new Map([...byItem].map(([itemId, list]) => [itemId, new Set(list.flatMap(holder => Object.keys(holder.entry.fields)))]));
  //  I2 제한 예외: 같은 품목을 다시 관측한 가져오기(identity-resolve 짝 지정 포함)는 새 기록을 만들지 않고, 그 품목 항목을 가진 열린 가져오기 S2 기록마다
  //  그 품목 항목만 최신 관측 항목(잠근 필드 ∪ 새 충돌 필드, base·current·incoming·observed 최신, currentRev = seq)으로 바꾼다. 다른 품목 항목은 그대로.
  //  gen 재계산·gen0 유지·refreshedAt = 요청 createdAt(결정적). 반환 { fresh: 새 기록에 넣을 항목, writes: { 기록 키: 갱신 기록 }, refreshed: [{ conflictId, itemId }] }.
  async function refreshS2(byItem, entries, op) {
    const fresh = [];
    const records = new Map();
    const refreshed = [];
    for (const entry of entries) {
      const holders = entry?.kind === 'import-update' ? byItem.get(entry.itemId) : null;
      if (!holders || !holders.length) { fresh.push(entry); continue; }
      for (const holder of holders) {
        const record = records.get(holder.key) || clone(holder.record);
        record.items = record.items.map(item => (item.kind === 'import-update' && item.itemId === entry.itemId ? clone(entry) : item));
        records.set(holder.key, record);
        refreshed.push({ conflictId: holder.conflictId, itemId: entry.itemId });
      }
    }
    const writes = {};
    for (const [key, record] of records) {
      record.refreshedAt = typeof op.createdAt === 'string' ? op.createdAt : '';
      if (record.gen !== undefined) {
        try { record.gen = await genOf(record); } catch (error) { if (!error?.canonCode) throw error; delete record.gen; }
      }
      writes[key] = record;
    }
    return { fresh, writes, refreshed };
  }
  //  현재 품목의 기준선(extracted)에서 S2 필드의 기준 값 — 가져오기 S2 항목의 base 와 같은 규칙(상품: observedOf, 배송비: 금액·상태). 기준선 없으면 null.
  function s2Baseline(item, field) {
    if (!U().isPlainObject(item?.extracted)) return null;
    if (U().isShipping(item)) {
      const total = item.extracted.totalPrice;
      if (!Number.isInteger(total) || total < 0) return null;
      return field === 'shipping' ? (total > 0 ? 'paid' : 'free') : field === 'totalPrice' ? total : null;
    }
    const obs = observedOf(item.extracted);
    return U().hasKey(obs, field) ? obs[field] : null;
  }
  const s2BaselineObserved = item => (U().isShipping(item) ? { name: '배송비', quantity: 1, quantityStatus: '', totalPrice: item.extracted.totalPrice } : observedOf(item.extracted));
  // 같은 requestId 의 다른 내용(변형) 증거 3단(§14-3-3, R3-N2): 원문 격리 x → digest 집합 xs → 종결 capped
  const VARIANT_CAP = 8;
  const VARIANT_DIGEST_CAP = 64;
  // 재전송 판별용 내용 해시(createdAt 등 재전송 때 바뀌는 값 제외) — P1·업그레이드 전 완료 기록(hv 없음) 비교 전용
  //  B①-R2: store(응답 유실 회수)와 같은 공용 구현(HelperUtils.legacyOpHash)을 쓴다.
  const hashOp = op => U().legacyOpHash(op);
  // HS-1 필수 정정 C: 저장소 rejection 사유에서 메시지를 부작용 없이 꺼낸다.
  //  원시값만 String, 객체는 own data property 'message'(문자열)만 읽는다 — getter·toString·Symbol.toPrimitive·
  //  instanceof(Proxy getPrototypeOf trap) 를 실행하지 않는다. 판독 예외(Proxy trap 등)는 빈 문자열로 둔다.
  const safeOwnMessage = error => {
    if (error === null || (typeof error !== 'object' && typeof error !== 'function')) {
      try { return String(error); } catch (ignored) { return ''; }
    }
    try {
      const descriptor = Object.getOwnPropertyDescriptor(error, 'message');
      return descriptor && 'value' in descriptor && typeof descriptor.value === 'string' ? descriptor.value : '';
    } catch (ignored) { return ''; }
  };
  // 항상 새 Error 를 만든다(원래 사유 객체를 수정·보관하지 않음). quota 는 안전하게 꺼낸 메시지로만 판정 —
  //  메시지를 알 수 없으면 quota 로 분류하지 않는다.
  // HS-1·M1-B: 로그용 안전 변환(순수 함수, create 밖). 시험·진단에서 직접 검사할 수 있도록 DraftCoordinator.logSafety 로도 내보낸다.
  //  logSafeErrorInfo: getter 를 실행하지 않는 오류 정보 — 원시값만 String, 객체는 own data 'message' 문자열만.
  const logSafeErrorInfo = error => {
    try {
      if (error === null || (typeof error !== 'object' && typeof error !== 'function')) return String(error);
      const descriptor = Object.getOwnPropertyDescriptor(error, 'message');
      if (descriptor && 'value' in descriptor && typeof descriptor.value === 'string') return descriptor.value;
      return '(오류 정보 없음)';
    } catch (ignored) { return '(오류 정보 없음)'; }
  };
  //  logSafeContext(L-M1B-1): 외부 값은 typeof 로만 판정한다 — primitive 문자열이면 그대로, 그 밖(배열·객체·Proxy·숫자 등)은
  //  고정 문구. 값을 읽지 않으므로(typeof 는 Proxy trap·getter·변환을 실행하지 않음) 배열의 every/slice/spread/iterator 판독이 없다.
  const logSafeContext = value => typeof value === 'string' ? value : '(문자열 아님)';
  const storageError = error => {
    const message = safeOwnMessage(error);
    const wrapped = new Error(message);
    wrapped.storageError = true;
    wrapped.quota = /QUOTA/i.test(message);
    return wrapped;
  };

  function create(storage, { logger = console } = {}) {
    let chain = Promise.resolve();
    let laterTimer = null;
    // HS-1: 재시도 예약 사유('read' 전체 읽기 실패 / 'write' 저장 오류). 타이머를 만드는 곳은 armLater 하나뿐이다.
    let laterReason = null;
    let readFailing = false; // 이 worker 에서 전체 읽기가 실패 중인지(로그 빈도 제한용, worker 메모리)
    let readFailCount = 0;
    const recent = new Map();    // 이 worker 가 최근에 낸 요청별 결과(같은 제출의 다른 처리 회차에 결과 전달)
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
        safeLog('warn', '정리 실패(다음 처리 때 다시 시도)', error, key); // M1-B LG-3
      }
    }
    // P1-R4 이전 데이터(열린 목록 없음): 해결 증거가 없는 현재 충돌 키를 열린 충돌로 본다(미해결을 해결로 바꾸지 않음).
    function ensureOpen(draft, context) {
      if (draft.openConflicts) return;
      draft.openConflicts = {};
      for (const conflictId of context.conflictIds) {
        if (draft.openLegacyReviews?.[conflictId]) continue; // B①-R4(R4-3): 보존된 구형 원본 키는 구형 검토로만 센다
        if (context.irregularIds?.has(conflictId)) continue; // B①-R6(D-3): 정상 일반 충돌 기록이 아닌 키는 구형 격리 경로로
        if (!resolvedEvidence(draft, conflictId)) draft.openConflicts[conflictId] = { t: requestTime({ requestId: conflictId }), migrated: true };
      }
    }
    // 해결 여부를 증명할 수 없는 충돌 기록: 데이터를 바꾸지 않고 검토 대상(draftConflictReview:*)으로 옮긴다.
    //  B①-R6(I5·D-3): 정상 일반 충돌 기록에만 쓴다(구형·판별 불능 원본은 지우지 않음 — 호출하지 않는다).
    async function isolateForReview(conflictId, record, reason) {
      if (!U().isRegularConflictRecord(record, conflictId)) return;
      const all = (await S.get(null)) || {};
      const exists = Object.entries(all).some(([key, value]) => key.startsWith(REVIEW_PREFIX) && value?.conflictId === conflictId && U().sameCanonical(value.record ?? null, record));
      if (!exists) {
        let key = REVIEW_PREFIX + conflictId;
        for (let n = 2; U().hasKey(all, key); n++) key = `${REVIEW_PREFIX}${conflictId}:${n}`;
        await S.set({ [key]: { conflictId, record, reason, at: now() } });
      }
      await safeRemove(CONFLICT_PREFIX + conflictId);
    }
    // B①-R5(§14-7-11 R5-3): 같은 요청 원문이 같은 사유로 이미 보관돼 있으면 다시 쓰지 않는다(중단 뒤 재처리 멱등).
    async function quarantineOnce(op, kind, reason) {
      const all = (await S.get(null)) || {};
      const content = U().canon(U().opContent(op));
      for (const [key, value] of Object.entries(all)) {
        if (!key.startsWith(REJECTED_PREFIX) || value?.kind !== kind || value?.op?.requestId !== op.requestId) continue;
        try { if (U().canon(U().opContent(value.op)) === content) return key; } catch (error) { /* 다른 내용으로 본다 */ }
      }
      return quarantine(op, kind, reason);
    }
    // H-SP-1 잔여(사용자 승인 2026-12-03 §3-2): 같은 요청·같은 원문(SRV1 digest)·같은 오류 종류의 유효 격리 기록이 있으면 재사용, 없으면 1건 기록.
    //  후보 = draftOpRejected:<id> 와 숫자 접미 키(:2, :3 …). requestId 만으로 판정하지 않는다. 후보가 손상(평범한 객체·op·kind 아님)이거나
    //  원문 digest 를 계산할 수 없으면 쓰지 않고 { ok:false }(fail-closed). 격리는 pending 삭제 근거가 아니다(호출자는 pending 을 지우지 않음).
    const rawDigest = value => { const copy = U().a2.realmCopy(value); if (!copy.ok) return null; const r = U().srv1.digest(copy.value); return r.ok ? r.digest : null; };
    async function quarantineIdempotent(op, kind, reason) {
      const want = rawDigest(op);
      if (!want) return { ok: false };
      const all = (await S.get(null)) || {};
      const base = REJECTED_PREFIX + op.requestId;
      const candidates = Object.keys(all).filter(key => key === base || (key.startsWith(base + ':') && /^[0-9]+$/.test(key.slice(base.length + 1))));
      for (const key of candidates) {
        const record = all[key];
        if (!U().isPlainObject(record) || !U().hasKey(record, 'op') || typeof record.kind !== 'string') return { ok: false };
        if (record.kind === kind && rawDigest(record.op) === want) return { ok: true, key, reused: true };
      }
      // 격리 예산(QUARANTINE_BUDGET, 200 — dt:132·V23 §3): 새 기록이 필요한데 이미 상한이면 쓰지 않고 fail-closed(호출자는 pending 보존).
      if (Object.keys(all).filter(key => key.startsWith(REJECTED_PREFIX)).length >= U().QUARANTINE_BUDGET) {
        safeLog('warn', '격리 원문 보관 상한 도달 — 새 격리 없이 대기 요청 보존', undefined, op.requestId);
        return { ok: false, budget: true };
      }
      let key = base;
      for (let n = 2; U().hasKey(all, key); n++) key = `${base}:${n}`;
      await S.set({ [key]: { op, kind, reason, at: now() } });
      return { ok: true, key };
    }
    const QUARANTINE_FAIL = '요청 원문 보관 기록을 확인하지 못해 처리를 멈췄습니다. 대기 중인 요청은 그대로 보존됩니다(복구 필요).';
    async function quarantine(op, kind, reason) {
      const all = (await S.get(null)) || {};
      let key = REJECTED_PREFIX + op.requestId;
      for (let n = 2; all[key]; n++) key = `${REJECTED_PREFIX}${op.requestId}:${n}`;
      await S.set({ [key]: { op, kind, reason, at: now() } });
      return key;
    }
    function recordDone(draft, op, result, extra = {}, h = null) {
      draft.done[op.requestId] = { t: requestTime(op), h, hv: HV, s: result.status, ...(result.conflictKey ? { k: result.conflictKey } : {}), ...extra };
      draft.appliedOps = [...draft.appliedOps.filter(id => id !== op.requestId), op.requestId].slice(-MAX_APPLIED);
      const results = { ...draft.opResults, [op.requestId]: result };
      const keys = Object.keys(results);
      draft.opResults = Object.fromEntries(keys.slice(-MAX_RESULTS).map(key => [key, results[key]]));
    }
    // P2-2 B①(L7, §14-3-3): applied 가 아닌 종결 결과(invalid·stale·rejected)의 완료 기록 — 효과 없음, appliedOps 에 넣지 않는다.
    //  같은 requestId 재전송은 이 기록으로 저장 결과를 돌려준다(재평가·재격리 없음).
    //  doneStatus: 완료 기록 상태가 응답 상태와 다를 때(B①-R2: missing-conflict 는 기존 invalid 상태 + 사유 코드로 종결, §14-7-5 C3).
    function recordTerminal(draft, op, h, result, context, doneStatus = result.status) {
      draft.done[op.requestId] = { t: requestTime(op), h, hv: HV, s: doneStatus, ...(result.code ? { e: result.code } : {}) };
      const results = { ...draft.opResults, [op.requestId]: result };
      const keys = Object.keys(results);
      draft.opResults = Object.fromEntries(keys.slice(-MAX_RESULTS).map(key => [key, results[key]]));
      prune(draft, protectedOpsOf(context), context.conflictIds);
    }
    const protectedOpsOf = context => new Set([...context.pendingIds, ...[...lingering].filter(key => key.startsWith(OP_PREFIX)).map(key => key.slice(OP_PREFIX.length))]);
    // 원본(그 requestId 로 처음 종결된 내용)과 같은 요청인가. hv 없음·hv:1 → 옛 32비트 비교, hv:2 → SHA-256 비교.
    const sameAsOriginal = (done, op, h) => {
      if (!done.h) return true; // 해시 없는 이전 기록(P1-R3 이관 t=0 등): 기존처럼 같은 요청으로 본다
      if (!done.hv || done.hv === 1) return done.h === hashOp(op);
      return done.h === h;
    };
    // 같은 requestId 의 다른 내용(변형) — 원본 결과는 바꾸지 않고 3단 증거로 한 번만 기록한다(§14-3-3, R3-N2).
    async function recordVariant(draft, op, h) {
      const id = op.requestId;
      // P-8 조건 ②: import 의 같은 requestId·다른 내용은 request-id-reused rejection(cond3:54 P2). ID 를 만들 수 없으면 아래 기존(원문 보존) 경로.
      if (op.type === 'import') { const rejected = await writeImportRejection(op, 'request-id-reused'); if (rejected) return rejected; }
      const done = draft.done[id];
      const at = now();
      const reason = '이미 처리된 요청 번호로 다른 내용이 다시 제출되어 적용하지 않고 보관했습니다.';
      const x = done.x || {};
      let kind;
      // 사용자 승인 2026-12-03 §3: variant 는 적용·성공·pending 삭제 없이 원문 보존(Excel 은 variant-pending 으로 차단).
      //  pending 이 남으므로 회차마다 다시 오게 된다 — 이 digest 의 증거가 이미 있으면(또는 요약 상한) 아무것도 쓰지 않는다(계수 증가 없음).
      if (x[h]) kind = 'conflicting-duplicate';
      else if (done.xs?.[h]) kind = 'variant-limit';
      else if (done.capped) kind = 'variant-capped';
      //  import variant(조건 ② rejection writer 전, 사용자 §7 2026-12-03): 원문이 격리 기록(<id>:<h>)으로 보존됐음을 readback 으로 확인한 경우에만
      //  pending 정리(기존 계수 동작 유지), 요약만 남는 경우(xs·capped·예산)는 비-import 와 같이 pending 보존·재처리 무쓰기.
      const keepPending = op.type !== 'import' || ((kind === 'variant-limit' || kind === 'variant-capped'));
      if (kind && keepPending) return { status: 'rejected', kind, reason, requestId: id, draft };
      if (kind === 'conflicting-duplicate') x[h].n = (x[h].n || 1) + 1;
      else if (kind === 'variant-limit') done.xs[h].n = (done.xs[h].n || 1) + 1;
      else if (kind === 'variant-capped') done.capped.rn = (done.capped.rn || 0) + 1;
      else {
        let keepOriginal = Object.keys(x).length < VARIANT_CAP;
        if (keepOriginal) {
          const all = (await S.get(null)) || {};
          keepOriginal = Object.keys(all).filter(key => key.startsWith(REJECTED_PREFIX)).length < U().QUARANTINE_BUDGET;
          if (!keepOriginal) safeLog('warn', '격리 원문 보관 상한 도달 — 변형 요약만 기록', undefined, id); // M1-B LG-4
        }
        if (keepOriginal) {
          const key = `${REJECTED_PREFIX}${id}:${h}`;
          await S.set({ [key]: { op, kind: 'conflicting-duplicate', reason, at, h } });
          x[h] = { s: 'rejected', kind: 'conflicting-duplicate', k: key, hv: HV, at, n: 1 };
          kind = 'conflicting-duplicate';
        } else if (Object.keys(done.xs || {}).length < VARIANT_DIGEST_CAP) {
          done.xs = done.xs || {};
          done.xs[h] = { at, n: 1 };
          kind = 'variant-limit';
        } else {
          done.capped = { at, rn: 1 };
          kind = 'variant-capped';
        }
      }
      if (Object.keys(x).length) done.x = x;
      await S.set({ [KEY]: draft });
      if (op.type === 'import') {
        // 이 변형 내용(hv2 h)의 원문 격리 기록(<id>:<h>)이 있고 그 기록의 내용 digest 가 h 와 같음을 다시 읽어 확인한 뒤에만 pending 정리.
        //  (재전송은 createdAt 등 비내용 필드만 다를 수 있어 내용 digest 로 결속 — 요약만 기록된 xs·capped 는 원문이 없어 보존.)
        //  삭제 자체는 removePendingIfSame(현재 pending 이 처리한 원문과 byte 동일할 때만).
        const rawKey = `${REJECTED_PREFIX}${id}:${h}`;
        let record;
        try { record = (await S.get(rawKey))[rawKey]; } catch (error) { record = undefined; }
        let recordH = null;
        try { recordH = U().isPlainObject(record) && record.h === h ? await hashOpV2(record.op) : null; } catch (error) { recordH = null; }
        if (recordH === h) await removePendingIfSame(op);
      }
      return { status: 'rejected', kind, reason, requestId: id, draft }; // 비-import 는 pending 보존
    }
    // 저장소에서 읽은 요청이 canonical 입력 도메인 밖(구버전·외부 기록) → rejected(invalid-payload), 1회 격리(§14-3-10-1).
    async function rejectInvalidPayload(draft, op, code, context) {
      const id = op.requestId;
      const reason = `요청 내용에 저장할 수 없는 값이 있어 적용하지 않고 보관했습니다(${code}).`;
      const key = `${REJECTED_PREFIX}${id}:invalid-payload`;
      // P-8 조건 ②: import 는 SRV1 로 원문 digest 를 계산할 수 있으면 request-unreadable rejection(cond3:54). 계산 불가면 아래 §5 경로.
      if (op.type === 'import') { const rejected = await writeImportRejection(op, 'request-unreadable'); if (rejected) return rejected; }
      // H-SP-1 잔여·사용자 §5(2026-12-03): 판독 불가 원문은 ID·done 을 만들지 않고 pending 원문 보존, status 'error', developer recovery·Excel 차단.
      //  원문 격리 사본은 고정 key 1건만(같은 원문·같은 종류면 재사용, 다른 값이 있으면 덮어쓰지 않고 fail-closed). 새 오류 code 없음.
      const existing = (await S.get(key))[key];
      if (existing === undefined) await S.set({ [key]: { op, kind: 'invalid-payload', reason, at: now() } });
      else if (!U().isPlainObject(existing) || existing.kind !== 'invalid-payload' || JSON.stringify(existing.op) !== JSON.stringify(op)) return { status: 'error', requestOnly: true, error: QUARANTINE_FAIL, requestId: id };
      return { status: 'error', requestOnly: true, error: `invalid-payload:${code}`, reason, requestId: id };
    }
    // 기존 itemized 충돌 기록 이관(§14-3-13): v:2·gen, 갱신 이력(refreshedAt)이 있으면 gen0 = null(최초 세대 불명).
    //  세대를 계산할 수 없는 기록(canonical 도메인 밖)은 그대로 두고 P1 규칙으로 처리한다(데이터 무변경).
    async function ensureGen(conflictId, record) {
      if (!U().isRegularConflictRecord(record, conflictId) || record.gen !== undefined) return record; // B①-R6(D-3): 정상 기록만 이관

      let gen;
      try { gen = await genOf(record); } catch (error) { if (error?.canonCode) return record; throw error; }
      const migrated = { ...record, v: 2, gen, gen0: record.refreshedAt ? null : gen, mig: 'p2-2d' };
      await S.set({ [CONFLICT_PREFIX + conflictId]: migrated });
      return migrated;
    }
    // 정책 ②(§14-3-2): 열린 P1-R2 형식 기록을 검토 격리 — 기록 전체를 draftConflictReview:* 에 보존하고
    //  열린 표식을 openConflicts → openLegacyReviews 로 옮긴다(draft 쓰기는 호출자가 한 번에). 최신 품목·메타데이터는 건드리지 않는다.
    //  B①-R6(I5·I7·I8): 구형·판별 불능(D-3) 값 모두 대상. 원본 키는 쓰지도 지우지도 않는다. 사본은 batch 에 담기만 하고
    //  (같은 내용 사본이 있으면 만들지 않음 — canonical 비교), 호출자가 갱신 draft 와 함께 한 번의 set 으로 쓴다.
    function isolateLegacy(draft, conflictId, record, all, batch) {
      const pool = { ...all, ...batch };
      const value = record === undefined ? null : record;
      const exists = Object.entries(pool).some(([key, entry]) => key.startsWith(REVIEW_PREFIX) && entry?.conflictId === conflictId && entry?.kind === 'legacy-p1r2' && U().sameCanonical(entry.record === undefined ? null : entry.record, value));
      if (!exists) {
        let key = REVIEW_PREFIX + conflictId;
        for (let n = 2; U().hasKey(pool, key); n++) key = `${REVIEW_PREFIX}${conflictId}:${n}`;
        batch[key] = { conflictId, kind: 'legacy-p1r2', record: value, reason: LEGACY_REVIEW_MESSAGE, at: now() };
      }
      draft.openLegacyReviews = draft.openLegacyReviews || {};
      if (!draft.openLegacyReviews[conflictId]) draft.openLegacyReviews[conflictId] = { t: draft.openConflicts?.[conflictId]?.t ?? requestTime({ requestId: conflictId }), at: now() };
      if (draft.openConflicts) delete draft.openConflicts[conflictId];
    }
    // B①-R3·R4: 구형 기록 분류(store 와 같은 함수) — 거부 사유 코드 선택에만 쓴다(적용·해제 판단 없음).
    async function classifyLegacy(draft, conflictId) {
      return U().legacyCandidatesOf((await S.get(null)) || {}, conflictId, draft.openLegacyReviews?.[conflictId]);
    }
    // B①-R6(§14-7-13 D-1 (c)) 1단계 표지 재처리 확인: 기존 충돌 기록이 정상 기록이고, 지금 대기 원문에 유효한 phase1 표지가 있으며
    //  phase1.h 가 그 원문(phase1 제외 내용)의 hv:2 와 같고, 다시 계산한 기록이 바이트까지 같을 때만 true. 하나라도 확인 불가면 false(안전 거부).
    async function phase1Matches(op, h, existing, created) {
      if (!U().isRegularConflictRecord(existing, op.requestId)) return false;
      if (!(await pendingPhase1Ok(op, h))) return false;
      try { return U().canon(existing) === U().canon(created); } catch (error) { return false; }
    }
    // 대기 원문(draftOp:<id>)에 유효한 phase1 표지가 있고 phase1.h·원문 hv:2 가 모두 h 와 같은가(충돌 기록·백업 공용, B②).
    async function pendingPhase1Ok(op, h) {
      const pendingKey = OP_PREFIX + op.requestId;
      let got;
      try { got = await S.get(pendingKey); } catch (error) { return false; }
      if (!U().hasKey(got, pendingKey)) return false;
      const pending = got[pendingKey];
      const phase1 = pending?.phase1;
      if (!U().isPlainObject(phase1) || phase1.hv !== HV || typeof phase1.h !== 'string') return false;
      try { return phase1.h === h && (await hashOpV2(pending)) === h; } catch (error) { return false; }
    }
    // B②(§14-7-15 restore-backup): 검증을 모두 마친 뒤에만 품목을 바꾼다(부분 적용 없음). 백업 키는 읽기만 한다.
    //  거부 결과는 { terminal } — 호출자가 종결 기록(재전송 시 같은 결과)으로 남긴다. 성공하면 효과는 호출자의 단일 draft set 으로.
    async function applyRestoreBackup(draft, op, seq) {
      const id = op.requestId;
      const invalid = (code, extra = {}) => ({ terminal: { status: 'invalid', error: RESTORE_MESSAGES[code] || code, code, requestId: id, ...extra } });
      const stale = code => ({ terminal: { status: 'stale', code, requestId: id } });
      const itemIds = Array.isArray(op.itemIds) ? op.itemIds : null;
      if (typeof op.backupKey !== 'string' || !itemIds || !itemIds.length || !itemIds.every(itemId => typeof itemId === 'string' && itemId)
        || !U().isPlainObject(op.baseRevs) || typeof op.backupDigest !== 'string' || !op.backupDigest) return invalid('restore-request-invalid');
      const ids = [...new Set(itemIds)];
      if (!ids.every(itemId => Number.isFinite(op.baseRevs[itemId]))) return invalid('restore-request-invalid');
      // 키 문법: draftBackup:<c>(옛 형식, 읽기 전용) 또는 draftBackup:<c>:<r>. 그 밖(다른 접두·빈 부분·추가 구분자)은 거부.
      const parts = op.backupKey.startsWith(BACKUP_PREFIX) ? op.backupKey.slice(BACKUP_PREFIX.length).split(':') : [];
      if (!parts.length || parts.length > 2 || parts.some(part => !part)) return invalid('backup-key-invalid');
      const [conflictId, resolveId] = parts;
      const conflictKey = CONFLICT_PREFIX + conflictId;
      const got = await S.get([op.backupKey, conflictKey]);
      // 구형 검토(Q1) 우회 금지: 열린 구형 표식이나 정상 일반 충돌 기록이 아닌 같은 id 원본이 있으면 복구하지 않는다.
      if (draft.openLegacyReviews?.[conflictId] || (U().hasKey(got, conflictKey) && !U().isRegularConflictRecord(got[conflictKey], conflictId))) {
        return invalid('legacy-unsupported', { error: LEGACY_UNSUPPORTED.invalid, recoveryNeeded: true, legacyReview: true });
      }
      if (!U().hasKey(got, op.backupKey)) return invalid('backup-missing');
      const backup = got[op.backupKey];
      if (!U().isRegularBackup(backup, conflictId, resolveId)) return invalid('backup-invalid');
      let digest;
      try { digest = U().canonDigestSync('backup:v1', backup); } catch (error) { if (!error?.canonCode) throw error; return invalid('backup-invalid'); }
      if (digest !== op.backupDigest) return stale('backup-changed');
      const plan = [];
      for (const itemId of ids) {
        const entry = backup.conflict.items.find(candidate => candidate.itemId === itemId); // itemId 유일성은 isRegularBackup 이 보장(B2-N1)
        const index = draft.items.findIndex(item => item.id === itemId);
        if (!entry || index < 0) return invalid('restore-item-missing'); // 현재 목록에 없는 품목은 다시 추가하지 않는다(B④)
        if (!U().isPlainObject(entry.current)) return invalid('restore-base-missing');
        if (op.baseRevs[itemId] !== revOf(draft, itemId)) return stale('stale-version');
        if (!sameIdentity(draft.items[index], entry.current)) return invalid('meta-conflict', { error: U().TERMINAL_TEXT.restoreMetaConflict });
        plan.push({ index, itemId, backed: entry.current });
      }
      for (const { index, itemId, backed } of plan) {
        draft.items[index] = restoredItem(draft.items[index], backed);
        touch(draft, itemId, seq);
      }
      return { outcome: {} };
    }
    // B②(§14-7-15 orphan 정리): 포인터가 가리키지 않는 정상 S1 상세는 생성 요청 종결이 확정될 때만 지운다 —
    //  done[creator] 가 있거나 creator 생성 시각 ≤ doneWatermark(시각을 읽을 수 없으면 보존), draftOp:<creator> 없음,
    //  creator 원문을 담은(또는 읽을 수 없는) draftOpRejected:* 없음, 다른 포인터가 가리키지 않음. createdSeq 는 증거로 쓰지 않는다.
    //  포인터 목록이 손상이면(D-2 로 이미 중단) 아무것도, 포인터 항목이 손상이면 그 reviewId 의 상세를 지우지 않는다.
    //  읽을 수 없는 격리 원문이 있으면 creator 원문 여부를 확정할 수 없어 이 회차 정리를 하지 않는다. 키·값 문법이 어긋난 상세도 보존.
    async function cleanupOrphanIdentity(all, pendingIds) {
      const draft = all[KEY];
      if (!U().isPlainObject(draft)) return;
      const pointers = draft.openIdentityReviews === undefined || draft.openIdentityReviews === null ? {} : draft.openIdentityReviews;
      if (!U().isPlainObject(pointers)) return;
      const damaged = new Set(Object.keys(pointers).filter(reviewId => !U().isPlainObject(pointers[reviewId]) || typeof pointers[reviewId].gen !== 'string' || !pointers[reviewId].gen));
      const rejected = Object.entries(all).filter(([key]) => key.startsWith(REJECTED_PREFIX));
      if (rejected.some(([, value]) => typeof value?.op?.requestId !== 'string')) return; // 읽을 수 없는 보관 원문 — 생성 요청 여부 판단 불가
      const held = new Set(rejected.map(([, value]) => value.op.requestId));
      const done = U().isPlainObject(draft.done) ? draft.done : {};
      const watermark = Number.isFinite(draft.doneWatermark) ? draft.doneWatermark : null;
      for (const [key, value] of Object.entries(all)) {
        if (!key.startsWith(U().IDENTITY_PREFIX) || !U().isRegularIdentityDetail(value, key)) continue;
        if (damaged.has(value.id)) continue; // 포인터 항목이 손상된 reviewId 의 상세는 지우지 않는다
        if (U().hasKey(pointers, value.id) && pointers[value.id].gen === value.gen) continue;
        const creator = value.creator;
        if (pendingIds.has(creator) || U().hasKey(all, OP_PREFIX + creator) || held.has(creator)) continue;
        const finished = U().hasKey(done, creator) || (watermark !== null && /^r1-[0-9a-z]+-/.test(creator) && requestTime({ requestId: creator }) <= watermark);
        if (finished) await safeRemove(key);
      }
    }
    // I2 완료 기록 prune 규칙(prune 과 import rejection W2 가 같은 함수를 쓴다, M-D-3): done 이 MAX_DONE 을 넘으면 t 오래된 순(같으면 id 순)으로
    //  보호 집합 밖의 기록만 지우고, 지운 기록의 t 로만 watermark 를 올린다. t 가 유한수가 아닌 기록(손상)은 시각을 알 수 없어 지우지 않는다
    //  (과거에는 null 항목에서 예외, t 누락 항목은 watermark NaN — 정상 기록의 동작은 같다). done 을 제자리에서 고치고 새 watermark 를 돌려준다.
    function pruneDoneMap(done, watermark, protectedOps) {
      const tOf = id => (done[id] !== null && typeof done[id] === 'object' && Number.isFinite(done[id].t) ? done[id].t : Infinity);
      const ids = Object.keys(done);
      if (ids.length <= MAX_DONE) return watermark;
      const sorted = ids.sort((a, b) => (tOf(a) - tOf(b)) || a.localeCompare(b));
      let excess = ids.length - MAX_DONE;
      for (const id of sorted) {
        if (excess <= 0) break;
        if (protectedOps.has(id)) continue; // I2: 요청 키가 남아 있으면 지우지 않는다
        if (tOf(id) === Infinity) continue;
        watermark = Math.max(watermark ?? -1, done[id].t);
        delete done[id];
        excess--;
      }
      return watermark;
    }
    function prune(draft, protectedOpsBase, presentConflicts) {
      const protectedOps = protectedForPrune(draft, protectedOpsBase);
      if (Object.keys(draft.done).length > MAX_DONE) draft.doneWatermark = pruneDoneMap(draft.done, draft.doneWatermark, protectedOps);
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
    // ---- A2 비-import request-scoped blocker(cond3:48·:50, 사용자 승인 2026-12-03) ----
    const A2_NON_IMPORT = ['patch', 'resolve', 'legacy-apply', 'legacy-ack', 'restore-backup'];
    const A2_BLOCKED_ERROR = '이 요청이 이미 반영됐는지 확인할 수 없어 적용하지 않고 확인 필요 요청으로 보관했습니다. 현재 목록을 확인한 뒤 다시 입력하거나 폐기해 주세요(Excel 생성은 해결 전까지 막힙니다).';
    const A2_FAIL_ERROR = '확인 필요 요청 기록을 저장하지 못했습니다. 대기 중인 요청은 그대로 보존되며 다음 처리 때 다시 시도합니다.';
    // 두 값이 SRV1 기준으로 정확히 같은가(realm 무관 — 판독 불가면 false)
    const a2Same = (left, right) => {
      const a = U().a2.realmCopy(left), b = U().a2.realmCopy(right);
      if (!a.ok || !b.ok) return false;
      const x = U().srv1.encode(a.value), y = U().srv1.encode(b.value);
      return x.ok && y.ok && x.text === y.text;
    };
    async function a2Readback() {
      try { const got = await S.get(KEY); return U().isPlainObject(got) ? got[KEY] : undefined; } catch (error) { return undefined; }
    }
    // audit entry 선택: 같은 auditId 유효 entry 가 있으면 그대로(원래 at), 없으면 새로(at = 현재 epoch ms). container 손상은 호출자가 먼저 거른다.
    function a2AuditFor(auditState, event, subjectId, subjectDigest) {
      const built = U().a2.buildAudit(event, subjectId, subjectDigest, Date.now());
      if (!built.ok) return null;
      const existing = auditState.entries[built.entry.auditId];
      return existing !== undefined ? { auditId: built.entry.auditId, entry: existing } : { auditId: built.entry.auditId, entry: built.entry };
    }
    // A2 pending 삭제 보호(사용자 승인 2026-12-03 §2): W2 성공(효과 권위)과 pending 삭제 권위를 분리한다. 삭제 직전 현재 pending 을 다시 읽어
    //  처리한 원문과 SRV1 digest 가 같을 때만 삭제하고, 불일치·판독 불가·조회 실패면 삭제하지 않는다(덮어쓰기·원래 요청 복원 없음).
    //  보장 범위: chrome.storage 에 조건부 삭제가 없어 이 조회와 삭제 사이의 경쟁은 남는다(완전한 경쟁 해결 아님).
    async function removePendingIfSame(op) {
      const key = OP_PREFIX + op.requestId;
      let got;
      try { got = await S.get(key); } catch (error) { return false; }
      if (!U().isPlainObject(got) || !U().hasKey(got, key)) return true; // 이미 없음
      const current = rawDigest(got[key]);
      const processed = rawDigest(op);
      if (!current || !processed || current !== processed) return false;
      await safeRemove(key);
      return true;
    }
    // 실제 Chrome 실측(2026-12-03 M6): 일반 적용·종결·중복·격리 경로의 pending 삭제도 A2 보호 원칙(처리한 원문과 현재 pending 이 같을 때만)으로.
    //  processed = 회차에서 처리를 시작할 때의 원문 SRV1 digest(처리 중 메모리 변형과 무관). 현재 pending 이 다르면(다른 창이 같은 번호로 다른 내용을 씀)
    //  지우지 않는다 — 다음 회차가 그 원문을 변형(같은 번호·다른 내용)으로 처리해 보존한다. 조회 실패도 지우지 않는다(다음 회차 중복 경로가 다시 정리).
    //  processed 를 계산할 수 없는 원문(SRV1 불가 — 예: 내용 필드 밖 64단 초과 중첩)은 회차 시작 때의 원문 사본과 현재 pending 을 깊이 제한 없는
    //  구조 비교(key 순서 무관)로 확인해 같을 때만 삭제한다(2026-12-04 §3 — 원문 보존, 같으면 정리되므로 무한 재처리 없음). 사본도 만들 수 없으면 지우지 않는다.
    //  남는 한계: chrome.storage 에 조건부 삭제가 없어 이 조회와 삭제 사이(한 번의 IPC)의 경쟁은 남는다.
    //  비교에서 phase1 만 뺀다 — 조정자 자신이 처리 중 대기 원문에 쓰는 1단계 표지(B①-R6·B②, hv2 입력 밖)이며 요청 내용이 아니다.
    const pendingDigest = value => {
      if (!U().isPlainObject(value) || !Object.prototype.hasOwnProperty.call(value, 'phase1')) return rawDigest(value);
      const { phase1, ...rest } = value;
      return rawDigest(rest);
    };
    const withoutPhase1 = value => { if (!U().isPlainObject(value) || !Object.prototype.hasOwnProperty.call(value, 'phase1')) return value; const { phase1, ...rest } = value; return rest; };
    // 깊이 제한 없는 구조 동일성(반복 — 재귀 깊이 없음). 평범한 객체는 key 순서 무관, 배열은 순서대로, 원시값은 Object.is.
    function sameStructure(a, b) {
      const stack = [[a, b]];
      while (stack.length) {
        const [x, y] = stack.pop();
        if (x === null || y === null || typeof x !== 'object' || typeof y !== 'object') { if (!Object.is(x, y)) return false; continue; }
        if (Array.isArray(x) !== Array.isArray(y)) return false;
        const kx = Object.keys(x), ky = Object.keys(y);
        if (kx.length !== ky.length) return false;
        for (const k of kx) { if (!Object.prototype.hasOwnProperty.call(y, k)) return false; stack.push([x[k], y[k]]); }
      }
      return true;
    }
    async function removeProcessedPending(op, processed, processedCopy) {
      const key = OP_PREFIX + op.requestId;
      let got;
      try { got = await S.get(key); } catch (error) { return false; }
      if (!U().isPlainObject(got) || !U().hasKey(got, key)) return true;
      if (!processed) {
        if (processedCopy === undefined) return false; // 처리 원문 사본도 없음 — 지우지 않는다
        if (!sameStructure(withoutPhase1(got[key]), processedCopy)) return false;
        await safeRemove(key);
        return true;
      }
      const current = pendingDigest(got[key]);
      if (!current || current !== processed) return false;
      await safeRemove(key);
      return true;
    }
    // ---- 관측 순서 보류 S1 수동 폐기(2026-12-04 사용자 승인 — docs/release-gate/2026-12-04-s1-discard-d3-gate.md §1-2·§5-1) ----
    //  {type:'identity-resolve', reviewId, gen, recordDigest, resolution:'discard-held'} 만 처리한다(짝 지정 등 다른 형식은 미구현 — 허용 범위 밖).
    //  최신 snapshot 의 열린 포인터 gen·상세 원값 SRV1 digest 가 화면 token 과 같고 사유가 observation-out-of-order 일 때만, 열린 표식 제거 +
    //  identityResolved[reviewId]{how:'user',seq,requestId} + hv2 done 을 한 draft set 으로 쓴다. 품목·clockMark·provenance·다른 S1·S2·importStatus 불변,
    //  보류 incoming 값은 어디에도 적용하지 않는다. readback(포인터 부재·증거 일치·done applied·품목 불변) 뒤에만 pending 정리·상세 키 정리(SI8).
    //  token 불일치 = stale-review(SI3), 허용 범위 밖 = invalid identity-discard-reason, 컨테이너 손상·digest 불가·저장/readback 실패 = requestOnly error.
    const IDENTITY_DISCARD_FAIL = '같은 상품 확인 기록을 정리하지 못했습니다. 기록과 대기 중인 요청은 그대로 보존됩니다. 잠시 후 다시 시도해 주세요.';
    const S2_SAVE_FAIL = '장바구니 값 확인 기록 저장을 확인하지 못했습니다(저장 확인 실패). 기록과 대기 중인 요청은 그대로 보존됩니다. 잠시 후 다시 시도해 주세요.';
    const S2_DISCARD_FAIL = '목록에 없는 품목의 확인 기록을 닫지 못했습니다(저장 확인 실패). 기록과 대기 중인 요청은 그대로 보존됩니다. 잠시 후 다시 시도해 주세요.';
    const IDENTITY_DISCARD_SCOPE = '이 요청은 순서를 판정할 수 없어 보류된 장바구니 기록에만 쓸 수 있습니다. 적용하지 않았습니다.';
    // ---- M-81-2 손상 excluded 복구(사용자 승인 2026-12-04) — {type:'excluded-repair', itemId, recordDigest, choice:'active'|'excluded'} ----
    //  recordDigest = 그 품목 저장 원값 excluded 의 SRV1 digest(a2.realmCopy → srv1.digest, 편집기와 같은 계산). excluded 가 있는데 isExcludedRecord 가 아닌
    //  품목에만 쓴다 — 정상 제외·활성 품목·형식 오류·배송비 행의 'excluded' 선택은 invalid(excluded-repair-invalid, 효과 0), 품목 없음·digest 불일치는 stale(stale-version).
    //  active = excluded 제거(Excel 포함), excluded = { reason:'unchecked', since:<이번 seq>, requestId }. id·사용자 값·다른 품목·배송 그룹 무변경.
    //  감사: 원 손상 값은 기존 정상 백업 형식 draftBackup:<requestId>:<requestId>(conflict.items[0].current = 복구 전 품목 전체, incoming = 복구 뒤 품목,
    //  choices.excludedRepair = {itemId, choice, recordDigest})에 phase1 표지와 함께 먼저 쓴다(새 키 계열·A2 event 추가 없음 — restore-backup 은 사용자 입력 필드만
    //  되돌리므로 손상 값을 다시 만들지 않는다). draft set(품목·rev·done{b}) 뒤 readback 으로 done applied·품목 = 복구 결과를 확인한 뒤에만 성공·pending 정리.
    //  재처리에서 같은 키의 백업이 다르면(그사이 품목·seq 가 바뀜) 덮어쓰지 않고 stale(효과 0, 그 백업은 감사 기록으로 남음).
    const EXCLUDED_REPAIR_FAIL = '제외 상태 복구를 저장했는지 확인하지 못했습니다. 품목과 대기 중인 요청은 그대로 보존됩니다. 잠시 후 다시 확인해 주세요.';
    const EXCLUDED_REPAIR_INVALID = '이 품목은 제외 상태가 손상된 품목이 아니거나 복구 선택이 올바르지 않아 복구하지 않았습니다.';
    async function applyExcludedRepair(draft, op, h, context, terminal) {
      const id = op.requestId;
      const invalid = () => terminal({ status: 'invalid', code: 'excluded-repair-invalid', error: EXCLUDED_REPAIR_INVALID, requestId: id });
      const stale = () => terminal({ status: 'stale', code: 'stale-version', requestId: id });
      const fail = () => ({ status: 'error', requestOnly: true, error: EXCLUDED_REPAIR_FAIL, requestId: id });
      if (typeof op.itemId !== 'string' || !op.itemId || typeof op.recordDigest !== 'string' || !op.recordDigest || !['active', 'excluded'].includes(op.choice)) return invalid();
      if (!Array.isArray(draft.items)) return fail();
      const index = draft.items.findIndex(item => U().isPlainObject(item) && item.id === op.itemId);
      if (index < 0) return stale();
      const was = draft.items[index];
      if (was.excluded === undefined || U().isExcludedRecord(was.excluded)) return invalid(); // 활성·정상 제외 품목에는 쓰지 않는다
      if (op.choice === 'excluded' && U().isShipping(was)) return invalid(); // 배송비 행은 Excel 제외 불가(identity-resolve exclude 와 같은 규칙)
      const digest = rawDigest(was.excluded);
      if (!digest) return fail();
      if (digest !== op.recordDigest) return stale();
      const seq = draft.seq + 1;
      const next = clone(was);
      if (op.choice === 'active') delete next.excluded;
      else next.excluded = { reason: 'unchecked', since: seq, requestId: id };
      const backupKey = `${BACKUP_PREFIX}${id}:${id}`;
      const backup = { conflict: { id, items: [{ itemId: op.itemId, kind: 'both-modified', current: clone(was), incoming: clone(next), currentRev: revOf(draft, op.itemId) }] },
        choices: { excludedRepair: { itemId: op.itemId, choice: op.choice, recordDigest: op.recordDigest } }, resolvedAt: op.createdAt ?? null, requestId: id };
      const got = await S.get(backupKey);
      if (U().hasKey(got, backupKey)) {
        if (!(await pendingPhase1Ok(op, h))) return fail();
        if (!U().sameCanonical(got[backupKey], backup)) return stale();
      } else await S.set({ [backupKey]: backup, [OP_PREFIX + id]: { ...op, phase1: { hv: HV, h } } });
      draft.items[index] = next;
      touch(draft, op.itemId, seq);
      draft.seq = seq;
      draft.updatedAt = now();
      const result = { status: 'applied', requestId: id, conflictKey: null, conflicts: [], added: 0, skipped: 0 };
      recordDone(draft, op, result, { b: backupKey }, h);
      prune(draft, protectedOpsOf(context), context.conflictIds);
      await S.set({ [KEY]: draft });
      const back = await a2Readback();
      const doneBack = U().isPlainObject(back) && U().isPlainObject(back.done) ? U().strictDoneStatus(back.done[id], h) : null;
      const itemBack = U().isPlainObject(back) && Array.isArray(back.items) ? back.items.find(item => U().isPlainObject(item) && item.id === op.itemId) : undefined;
      if (!doneBack || doneBack.status !== 'applied' || !itemBack || !a2Same(itemBack, next)) return fail();
      await removePendingIfSame(op);
      return { ...result, draft };
    }
    async function applyIdentityDiscard(draft, op, h, context, terminal) {
      const id = op.requestId;
      const fail = () => ({ status: 'error', requestOnly: true, error: IDENTITY_DISCARD_FAIL, requestId: id });
      const outOfScope = () => terminal({ status: 'invalid', code: 'identity-discard-reason', error: IDENTITY_DISCARD_SCOPE, requestId: id });
      const stale = () => terminal({ status: 'stale', code: 'stale-review', requestId: id });
      if (op.resolution !== 'discard-held' || Object.prototype.hasOwnProperty.call(op, 'pairs') || Object.prototype.hasOwnProperty.call(op, 'leftovers')) return outOfScope();
      if (typeof op.reviewId !== 'string' || !op.reviewId || typeof op.gen !== 'string' || !op.gen || typeof op.recordDigest !== 'string') return stale();
      const pointers = draft.openIdentityReviews;
      if (pointers !== undefined && pointers !== null && !U().isPlainObject(pointers)) return fail();
      const pointer = U().isPlainObject(pointers) && Object.prototype.hasOwnProperty.call(pointers, op.reviewId) ? pointers[op.reviewId] : null;
      if (!U().isPlainObject(pointer) || pointer.gen !== op.gen) return stale();
      const key = `${U().IDENTITY_PREFIX}${op.reviewId}:${op.gen}`;
      let got;
      try { got = await S.get(key); } catch (error) { return fail(); }
      const detail = U().isPlainObject(got) && Object.prototype.hasOwnProperty.call(got, key) ? got[key] : undefined;
      if (detail === undefined || !U().isRegularIdentityDetail(detail, key)) return stale();
      const digest = rawDigest(detail);
      if (!digest) return fail();
      if (digest !== op.recordDigest) return stale();
      if (detail.reason !== 'observation-out-of-order') return outOfScope();
      const resolvedContainer = draft.identityResolved;
      if (resolvedContainer !== undefined && resolvedContainer !== null && !U().isPlainObject(resolvedContainer)) return fail();
      const itemsBefore = rawDigest(draft.items);
      if (!itemsBefore) return fail();
      const seq = draft.seq + 1;
      const rest = {};
      for (const reviewId of Object.keys(pointers)) if (reviewId !== op.reviewId) rest[reviewId] = pointers[reviewId];
      const evidence = { how: 'user', seq, requestId: id };
      draft.openIdentityReviews = rest;
      draft.identityResolved = { ...(U().isPlainObject(resolvedContainer) ? resolvedContainer : {}), [op.reviewId]: evidence };
      draft.seq = seq;
      const result = { status: 'applied', requestId: id, conflictKey: null, conflicts: [], added: 0, skipped: 0 };
      draft.updatedAt = now();
      recordDone(draft, op, result, {}, h);
      prune(draft, protectedOpsOf(context), context.conflictIds);
      await S.set({ [KEY]: draft });
      const back = await a2Readback();
      const done = U().isPlainObject(back) && U().isPlainObject(back.done) ? U().strictDoneStatus(back.done[id], h) : null;
      if (!U().isPlainObject(back) || (U().isPlainObject(back.openIdentityReviews) && Object.prototype.hasOwnProperty.call(back.openIdentityReviews, op.reviewId))
        || !a2Same(back.identityResolved?.[op.reviewId], evidence) || !done || done.status !== 'applied' || rawDigest(back.items) !== itemsBefore) return fail();
      await removePendingIfSame(op);
      await safeRemove(key); // SI8 — 실패해도 cleanupOrphanIdentity 가 생성 요청 완료 증거로 다음 회차에 정리(SI7 a)
      return { ...result, draft };
    }
    // ---- P2-2d3 3차 S1 짝 지정 해결(§13-3·§13-8 identity-resolve {reviewId, pairs, leftovers}, §13-16 SI3·SI7·SI8, 사용자 승인 2026-12-04) ----
    //  pairs = { <S1 기록 incoming 순번(묶음 순서로 이어 붙인 전역 순번)>: <후보 itemId> | 'new' } — 모든 순번을 정해야 한다.
    //  leftovers = { <짝 짓지 않은 후보 itemId>: 'keep'|'exclude'|'delete' } — 짝 짓지 않은 후보 전부, 짝 지은 후보는 넣지 않는다. 배송비 행은 exclude 불가.
    //  token(gen·recordDigest)은 필수 — 누락·형식 오류·최신 포인터 gen/상세 SRV1 digest 불일치는 stale-review(효과 0, Codex M-F41-1). 후보 currentRev 가 하나라도 다르면 적용하지 않고 기록을 최신 후보로
    //  새 세대(같은 reviewId·creator)로 바꾼 뒤 stale-review(효과 0, 포인터·상세 같은 set). 관측 순서 보류 S1 은 discard-held 전용(짝 지정 invalid).
    //  적용: 짝 = 2차 대응 품목 갱신(updateMatched — id·규격 유지, 3자 비교, S2) / 배송비 행은 승계(inheritShipping), 'new' = 새 품목 추가,
    //  keep = 무변경(부재 S1 이면 kept{itemId: 생성 관측 oh}), exclude = Excel 제외, delete = 삭제 기록 + 백업. 바뀌는 품목은 백업(draftBackup:<reviewId>:<requestId>)
    //  을 먼저 쓰고(I5·phase1) draft set 에서 포인터 제거·identityResolved{how:'user'}·done·S2 표식을 함께 쓴다. readback 뒤에만 pending·상세 정리(SI8).
    const IDENTITY_RESOLVE_FAIL = '같은 상품 확인 기록을 적용하지 못했습니다. 기록과 대기 중인 요청은 그대로 보존됩니다. 잠시 후 다시 시도해 주세요.';
    const IDENTITY_PAIRS_INVALID = '같은 상품 확인 선택이 기록과 맞지 않습니다(새 품목마다 하나씩, 남은 후보마다 유지·제외·삭제 중 하나). 적용하지 않았습니다.';
    async function applyIdentityPairs(draft, op, h, context, terminal) {
      const id = op.requestId;
      const fail = () => ({ status: 'error', requestOnly: true, error: IDENTITY_RESOLVE_FAIL, requestId: id });
      const invalid = () => terminal({ status: 'invalid', code: 'identity-pairs-invalid', error: IDENTITY_PAIRS_INVALID, requestId: id });
      const stale = (extra = {}) => terminal({ status: 'stale', code: 'stale-review', requestId: id }, undefined, extra);
      if (typeof op.reviewId !== 'string' || !op.reviewId || typeof op.gen !== 'string' || !op.gen || typeof op.recordDigest !== 'string' || !op.recordDigest) return stale(); // Codex M-F41-1: token 필수(누락·형식 오류 = stale-review, 효과 0)
      const pointers = draft.openIdentityReviews;
      if (pointers !== undefined && pointers !== null && !U().isPlainObject(pointers)) return fail();
      const pointer = U().isPlainObject(pointers) && U().hasKey(pointers, op.reviewId) ? pointers[op.reviewId] : null;
      if (!U().isPlainObject(pointer) || typeof pointer.gen !== 'string' || op.gen !== pointer.gen) return stale();
      const key = U().IDENTITY_PREFIX + op.reviewId + ':' + pointer.gen;
      let all;
      try { all = (await S.get(null)) || {}; } catch (error) { return fail(); }
      const detail = U().hasKey(all, key) ? all[key] : undefined;
      if (detail === undefined || !U().isRegularIdentityDetail(detail, key)) return stale();
      const digest = rawDigest(detail);
      if (!digest) return fail();
      if (op.recordDigest !== digest) return stale();
      if (detail.reason === 'observation-out-of-order') return invalid();
      const hasGroups = U().hasKey(detail, 'groups');
      const s2PairIndex = openImportS2(draft, all); // S2-SI2: 짝 지정 대응 품목의 열린 가져오기 S2 잠금·갱신
      const s2Locks = s2LocksOf(s2PairIndex);
      if (hasGroups && !U().isIdentityGroups(detail.groups)) return fail();
      const groups = hasGroups ? detail.groups : [{ groupKey: '', reason: detail.reason, incoming: Array.isArray(detail.incoming) ? detail.incoming : [], candidates: Array.isArray(detail.candidates) ? detail.candidates : [] }];
      const incoming = groups.flatMap(group => group.incoming);
      const candidates = groups.flatMap(group => group.candidates.map(c => ({ ...c, reason: group.reason })));
      const candidateIds = candidates.map(c => c.itemId);
      // M-SI2-2(사용자 승인 2026-12-04): 짝은 같은 묶음 안에서만 — 전역 순번이 속한 묶음 번호와 후보가 속한 묶음 번호(들)를 비교한다.
      const incomingGroup = groups.flatMap((group, groupIndex) => group.incoming.map(() => groupIndex));
      const candidateGroups = new Map();
      groups.forEach((group, groupIndex) => group.candidates.forEach(c => { if (!candidateGroups.has(c.itemId)) candidateGroups.set(c.itemId, new Set()); candidateGroups.get(c.itemId).add(groupIndex); }));
      // 선택 검증(형식·완전성·중복·종류)
      const pairs = op.pairs === undefined ? {} : op.pairs;
      const leftovers = op.leftovers === undefined ? {} : op.leftovers;
      if (!U().isPlainObject(pairs) || !U().isPlainObject(leftovers)) return invalid();
      const indexes = Object.keys(pairs);
      if (indexes.length !== incoming.length || !incoming.every((item, index) => U().hasKey(pairs, String(index)))) return invalid();
      const paired = new Set();
      for (const index of indexes) {
        const target = pairs[index];
        if (!/^(0|[1-9][0-9]*)$/.test(index) || Number(index) >= incoming.length) return invalid();
        if (target === 'new') continue;
        if (typeof target !== 'string' || !candidateIds.includes(target) || paired.has(target)) return invalid();
        if (!candidateGroups.get(target)?.has(incomingGroup[Number(index)])) return invalid(); // 다른 묶음의 후보(M-SI2-2)
        const current = draft.items.find(item => item.id === target);
        if (current && U().isShippingLike(current) !== U().isShipping(incoming[Number(index)])) return invalid(); // v1.2.0 Fix 1: v1.1.2 배송비 행도 배송비
        paired.add(target);
      }
      const rest = candidateIds.filter(itemId => !paired.has(itemId));
      if (Object.keys(leftovers).length !== rest.length || !rest.every(itemId => ['keep', 'exclude', 'delete'].includes(leftovers[itemId]))) return invalid();
      for (const itemId of rest) {
        const current = draft.items.find(item => item.id === itemId);
        if (leftovers[itemId] === 'exclude' && current && U().isShippingLike(current)) return invalid();
      }
      // M-SHIP-AMBIG(사용자 승인 2026-12-05): v1.1.2 배송비 행에는 판매자 근거가 없다. 그 행이 후보인 묶음마다 —
      //  ① 이전 배송비 행과의 명시 짝은 그 묶음의 이전 배송비 행이 정확히 1개이고 새 배송비 행도 정확히 1개일 때만(개수 일치는 같은 판매자 증거가 아니므로 자동 짝 없음).
      //  ② 새 배송비 행이 있는 묶음에서 이전 배송비 행 유지(keep)는 새 행 추가와 함께 이중 청구가 되므로 거부 — 허용 해결은 1:1 짝 또는 새 배송비 추가 + 이전 행 삭제(백업).
      //  어긋나면 identity-pairs-invalid(효과 없음). 새 배송비가 없는 묶음(removal-unconfirmed)의 유지·삭제는 기존 규칙.
      const legacyShip = itemId => {
        const now = draft.items.find(item => item.id === itemId);
        return U().isLegacyShippingRow(now ?? candidates.find(c => c.itemId === itemId)?.current);
      };
      const legacyShipIncoming = new Set(); // v1.1.2 배송비 행 묶음의 새 배송비 순번(A 로 추가하면 관측 기준선을 함께 기록)
      for (const [groupIndex, group] of groups.entries()) {
        const legacyIds = group.candidates.map(c => c.itemId).filter(legacyShip);
        if (!legacyIds.length) continue;
        const shipIndexes = incoming.map((item, index) => index).filter(index => incomingGroup[index] === groupIndex && U().isShipping(incoming[index]));
        shipIndexes.forEach(index => legacyShipIncoming.add(index));
        const oneToOne = legacyIds.length === 1 && shipIndexes.length === 1;
        if (indexes.some(index => legacyIds.includes(pairs[index])) && !oneToOne) return invalid();
        if (shipIndexes.length && legacyIds.some(itemId => leftovers[itemId] === 'keep')) return invalid();
      }
      // H-SHIP-REKEY-DUP-1(사용자 승인 (b) 2026-12-05): M-SHIP-AMBIG 일반화 — 신형 배송비 후보 p(v1.1.2 행 제외, 위 규칙 그대로)와 이 기록의 새 배송비 행 q 가
      //  같은 배송 묶음 후보(판매자 표지 같음·한쪽 없음, 또는 비어 있지 않은 members 같음/겹침 — reconcileShipping 의 candidate 와 같은 관계)이면:
      //  ① p 유지(keep)는 거부 — 관련 q 는 새 행으로 들어가거나(이중 청구) 다른 p 와 짝이어야 하므로. ② p 와의 명시 짝은 p·q 가 서로 유일한 후보(1:1)일 때만.
      //  허용 해결 = 명시 1:1 짝(inheritShipping — id·사용자 금액 유지, 차이는 S2) 또는 새 배송비 추가 + 이전 행 삭제(백업). 어긋나면 identity-pairs-invalid(효과 없음).
      const nowOf = itemId => draft.items.find(item => item.id === itemId) ?? candidates.find(c => c.itemId === itemId)?.current ?? null;
      const shipGroupOf = item => (U().isPlainObject(item?.shipping?.group) ? item.shipping.group : null);
      const shipSellerOf = item => { const g = shipGroupOf(item); return g && g.seller !== null && g.seller !== undefined && g.seller !== '' ? g.seller : null; };
      const shipMembersOf = item => { const g = shipGroupOf(item); return g && Array.isArray(g.members) ? g.members.map(String) : []; };
      const shipCandidate = (p, q) => {
        const sp = shipSellerOf(p);
        const sq = shipSellerOf(q);
        if (sp === null || sq === null || sp === sq) return true;
        const b = new Set(shipMembersOf(q));
        return shipMembersOf(p).some(member => b.has(member));
      };
      const newShipIds = [...new Set(candidateIds)].filter(itemId => { const now = nowOf(itemId); return U().isShipping(now) && !U().isLegacyShippingRow(now); });
      if (newShipIds.length) {
        const shipQ = incoming.map((item, index) => index).filter(index => U().isShipping(incoming[index]));
        const relQ = itemId => shipQ.filter(index => shipCandidate(nowOf(itemId), incoming[index]));
        const relP = index => newShipIds.filter(itemId => shipCandidate(nowOf(itemId), incoming[index]));
        for (const itemId of newShipIds) {
          const qs = relQ(itemId);
          if (!qs.length) continue;
          if (leftovers[itemId] === 'keep') return invalid();
          const from = indexes.filter(index => pairs[index] === itemId);
          if (from.length && !(qs.length === 1 && relP(qs[0]).length === 1 && from.length === 1 && Number(from[0]) === qs[0])) return invalid();
        }
      }
      // H-SHIP-REKEY-DUP-1 잔여 경로(Medium, 사용자 조건부 승인 (가) 2026-12-05): 배송비 요소 키와 줄 번호가 함께 바뀌면 members(product|variant|line)가 겹치지 않아
      //  위 보류에 걸리지 않고 확정 p 는 removal-unconfirmed, 새 유료 q 는 바로 활성 추가된다. 이때 p '유지'는 Excel 이중 청구가 될 수 있으므로 거부한다(무변경·S1 유지).
      //  조건(모두): ① 이 S1 의 removal-unconfirmed 묶음 후보 p 가 사용자 확정 유료 신형 배송비 행이고 '유지'를 고름
      //   ② 같은 쇼핑몰의 활성(제외 아님) 유료 신형 배송비 행 r(이 S1 후보 아님)이 이 S1 을 만든 가져오기 이후 생김 — 기존 증거 born[r] ≥ 상세 createdSeq
      //      (S1 을 만든 가져오기의 seq = createdSeq. 그 뒤 가져오기가 미확정 배송비 행을 바꿔 넣어도 born 이 더 크므로 포함)
      //   ③ p·r 의 members 가 상품(product|variant, 줄 번호만 뺌)으로 겹침 — 상품이 다른 새 판매자 추가·새 유료 행 없는 제거는 막지 않는다(Excel 가드는 넓히지 않음).
      //  무료·미확인 행은 Excel 행이 아니라 이중 청구가 될 수 없어 대상 아님. 허용 해결 = p 삭제(백업). removal-unconfirmed 는 incoming 이 없어 1:1 짝은 표현할 수 없다.
      const productKeysOf = item => new Set(shipMembersOf(item).map(member => member.slice(0, member.lastIndexOf('|'))).filter(Boolean));
      const paidNewShip = item => U().isShipping(item) && !U().isLegacyShippingRow(item) && item.shipping.status === 'paid';
      for (const group of groups) {
        if (group.reason !== 'removal-unconfirmed') continue;
        for (const c of group.candidates) {
          if (leftovers[c.itemId] !== 'keep') continue;
          const p = draft.items.find(item => item.id === c.itemId);
          if (!p || !paidNewShip(p) || p.shipping.confirmedByUser !== true || U().isExcludedRecord(p.excluded)) continue;
          const keys = productKeysOf(p);
          if (!keys.size) continue;
          const doubled = draft.items.some(r => r.id !== p.id && r.source === p.source && paidNewShip(r) && r.excluded === undefined && !candidateIds.includes(r.id)
            && bornOf(draft, r.id) >= detail.createdSeq && [...productKeysOf(r)].some(key => keys.has(key)));
          if (doubled) return invalid();
        }
      }
      // stale: 후보 품목의 현재 rev(없으면 null)가 기록과 다르면 기록을 최신 후보로 새 세대 → stale-review(효과 0)
      const revNow = itemId => { const current = draft.items.find(item => item.id === itemId); return current ? revOf(draft, itemId) : null; };
      if (candidates.some(c => revNow(c.itemId) !== (c.currentRev ?? null))) {
        const refresh = list => list.map(c => { const current = draft.items.find(item => item.id === c.itemId) || null; return { itemId: c.itemId, current: clone(current), currentRev: current ? revOf(draft, c.itemId) : null }; });
        const body = clone(detail);
        delete body.gen;
        if (hasGroups) body.groups = body.groups.map(group => ({ ...group, candidates: refresh(group.candidates) }));
        if (Array.isArray(body.candidates)) body.candidates = refresh(body.candidates);
        let gen;
        try { gen = U().canonDigestSync('s1:v1', body); } catch (error) { return fail(); }
        const nextKey = U().IDENTITY_PREFIX + op.reviewId + ':' + gen;
        if (U().hasKey(all, nextKey) && !U().sameCanonical(all[nextKey], { ...body, gen })) return fail();
        draft.openIdentityReviews = { ...pointers, [op.reviewId]: { ...pointer, gen } };
        return stale({ [nextKey]: { ...body, gen } });
      }
      const resolvedContainer = draft.identityResolved;
      if (resolvedContainer !== undefined && resolvedContainer !== null && !U().isPlainObject(resolvedContainer)) return fail();
      // 적용
      const seq = draft.seq + 1;
      const before = new Map(candidateIds.map(itemId => [itemId, clone(draft.items.find(item => item.id === itemId) || null)]));
      const conflicts = [];
      let added = 0;
      // 새 품목: 그 S1 을 만든 가져오기의 관측 provenance(같은 요청으로 반영된 품목에서) + 그 가져오기의 생성 기록 — 추정이 아니라 원래 관측의 반영
      const creatorProv = draft.items.filter(item => item.source === detail.mall).map(item => item.provenance).find(prov => U().isObservationProvenance(prov) && prov.requestId === detail.creator);
      for (const index of indexes.sort((a, b) => Number(a) - Number(b))) {
        const x = clone(incoming[Number(index)]);
        const target = pairs[index];
        if (target === 'new') {
          // M-SHIP-AMBIG A(사용자 조건부 승인 2026-12-05): v1.1.2 배송비 행을 대신하는 새 배송비 행은 그 관측 금액을 기준선(기존 extracted)으로 — 사용자가 뒤에 금액을 고쳐도
          //  같은 장바구니에서 S2 가 생기지 않게(M-SHIP-REPEAT 규칙과 같음). 미확인 관측은 기준선을 만들지 않는다.
          if (legacyShipIncoming.has(Number(index)) && U().isShipping(x) && x.shipping.status !== 'unknown') x.extracted = shippingObserved(x);
          x.id = uniqueId(draft, x.id, seq);
          x.provenance = { ...(creatorProv ? U().observationOf(creatorProv) : {}), creation: creationOf({ requestId: detail.creator, type: 'import' }, seq, 'popup-import') };
          draft.items.push(x);
          touch(draft, x.id, seq, true);
          added++;
          continue;
        }
        const current = draft.items.find(item => item.id === target);
        if (!current) return fail();
        // M-UPGRADE-1(사용자 승인 2026-12-04): 관측 provenance 가 없는 이전 품목(v1.1.2 등)을 사용자가 명시로 짝 지으면 그 S1 을 만든 관측의 provenance 를 승계한다
        //  (추정 아님 — 그 관측의 품목과 같은 상품이라는 사용자 확인). 생성 관측 provenance 를 찾을 수 없으면 만들지 않는다. 이미 출처가 있으면 기존 것 유지.
        const prov = observationOnly(current.provenance) ?? (creatorProv ? U().observationOf(creatorProv) : null);
        // v1.2.0 Fix 1: v1.1.2 배송비 행은 shipping 객체가 없어 정규화한 행(id·사용자 금액 유지, 상태는 금액 기준)으로 승계 — 금액이 다르면 S2
        const shippingRow = U().isShipping(current) ? current : U().isLegacyShippingRow(current) ? { ...U().normalizeItem(current), provenance: current.provenance } : null;
        const entry = shippingRow ? inheritShipping(draft, shippingRow, x, seq, prov, s2Locks.get(current.id))
          : updateMatched(draft, current, x, seq, prov, { restore: U().isExcludedRecord(current.excluded), lock: s2Locks.get(current.id) });
        if (entry) conflicts.push(entry);
      }
      const kept = {};
      for (const itemId of rest) {
        const index = draft.items.findIndex(item => item.id === itemId);
        const choice = leftovers[itemId];
        if (choice === 'keep') {
          const reason = candidates.find(c => c.itemId === itemId).reason;
          // M-UPGRADE-1: 대응되지 않은 이전 버전 품목(legacy-unmatched)의 유지도 같은 형식으로 기록 — 같은 oh 에서 다시 묻지 않고 출처 혼재 보류에서 뺀다(출처는 만들지 않음)
          //  v1.2.0 Fix 1: v1.1.2 배송비 행의 shipping-group 유지도 같은 형식(같은 oh 에서 다시 묻지 않음)
          const legacyShipKeep = reason === 'shipping-group' && U().isLegacyShippingRow(before.get(itemId));
          if ((reason === 'removal-unconfirmed' || reason === 'legacy-unmatched' || legacyShipKeep) && creatorProv && typeof creatorProv.oh === 'string' && creatorProv.oh) kept[itemId] = creatorProv.oh;
          continue;
        }
        if (index < 0) continue; // 이미 없는 후보(삭제됨) — 바꿀 것이 없다
        if (choice === 'exclude') { draft.items[index] = { ...draft.items[index], excluded: { reason: 'unchecked', since: seq, requestId: id } }; touch(draft, itemId, seq); continue; }
        appendTombstone(draft, draft.items[index], seq, id, 'resolve-delete');
        draft.items.splice(index, 1);
        forget(draft, itemId);
      }
      // 백업(I5): 바뀌거나 지워진 후보의 해결 전 값 — 기존 정상 백업 형식(both-modified: current=해결 전·incoming=해결 후, deleted-here: 삭제)
      const backupItems = [];
      for (const itemId of candidateIds) {
        const was = before.get(itemId);
        if (!was) continue;
        const now = draft.items.find(item => item.id === itemId) || null;
        if (now && U().sameCanonical(now, was)) continue;
        backupItems.push(now ? { itemId, kind: 'both-modified', current: was, incoming: clone(now), currentRev: null } : { itemId, kind: 'deleted-here', current: was, incoming: null });
      }
      backupItems.forEach(entry => { if (entry.kind === 'both-modified') entry.currentRev = candidates.find(c => c.itemId === entry.itemId).currentRev ?? null; });
      const extra = {};
      const opKey = OP_PREFIX + id;
      const backupKey = backupItems.length ? BACKUP_PREFIX + op.reviewId + ':' + id : null;
      const backup = backupKey ? { conflict: { id: op.reviewId, items: backupItems }, choices: { pairs: clone(pairs), leftovers: clone(leftovers) }, resolvedAt: op.createdAt ?? null, requestId: id } : null;
      if (backupKey) {
        if (U().hasKey(all, backupKey)) { if (!U().sameCanonical(all[backupKey], backup) || !(await pendingPhase1Ok(op, h))) return fail(); }
        else { extra[backupKey] = backup; extra[opKey] = { ...op, phase1: { hv: HV, h } }; }
      }
      if (conflicts.length && s2PairIndex.size) {
        // S2-SI2: 같은 품목의 열린 가져오기 S2 기록은 그 자리에서 갱신(새 기록 없음) — 갱신 기록은 선기록(extra, phase1 표지)과 같은 set
        const pairRefresh = await refreshS2(s2PairIndex, conflicts, op);
        conflicts.splice(0, conflicts.length, ...pairRefresh.fresh);
        if (pairRefresh.refreshed.length) { Object.assign(extra, pairRefresh.writes); extra[opKey] = { ...op, phase1: { hv: HV, h } }; }
      }
      const conflictKey = conflicts.length ? CONFLICT_PREFIX + id : null;
      if (conflictKey) {
        // 결정 확인(2026-12-04, item 5): 짝 지정이 만든 S2 기록의 opType 은 'import' 로 둔다 — isRegularConflictRecord 가 import-update 항목을 opType 'import' 기록에서만
        //  정상으로 판별하기 때문(다른 값이면 손상 기록으로 격리·Excel 차단). 기록의 incoming(장바구니 값)은 실제로 그 S1 을 만든 가져오기 관측이라 'import' 가 값의 출처를
        //  정확히 나타내며, 해결 주체·시점은 source('editor')·requestId(이 identity-resolve 요청)·createdAt 으로 따로 남는다(편집기 표시는 source 기준).
        const created = { id, createdAt: op.createdAt || now(), source: op.source || '', requestId: id, opType: 'import', items: conflicts, v: 2, createdSeq: seq, metaSchema: 1 };
        try { created.gen = await genOf(created); created.gen0 = created.gen; } catch (error) { if (!error?.canonCode) throw error; delete created.v; }
        if (U().hasKey(all, conflictKey)) { if (!(await phase1Matches(op, h, all[conflictKey], created))) return fail(); }
        else { extra[conflictKey] = created; extra[opKey] = { ...op, phase1: { hv: HV, h } }; }
        context.conflictIds.add(id);
      }
      if (Object.keys(extra).length) await S.set(extra);
      const restPointers = {};
      for (const reviewId of Object.keys(pointers)) if (reviewId !== op.reviewId) restPointers[reviewId] = pointers[reviewId];
      const evidence = { how: 'user', seq, requestId: id, ...(Object.keys(kept).length ? { kept } : {}) };
      draft.openIdentityReviews = restPointers;
      draft.identityResolved = { ...(U().isPlainObject(resolvedContainer) ? resolvedContainer : {}), [op.reviewId]: evidence };
      draft.seq = seq;
      draft.updatedAt = now();
      ensureOpen(draft, context);
      if (conflictKey) draft.openConflicts[id] = { t: requestTime(op) };
      const result = { status: 'applied', requestId: id, conflictKey, conflicts: conflicts.map(entry => entry.itemId), added, skipped: 0 };
      recordDone(draft, op, result, backupKey ? { b: backupKey } : {}, h);
      prune(draft, protectedOpsOf(context), context.conflictIds);
      await S.set({ [KEY]: draft });
      const back = await a2Readback();
      const done = U().isPlainObject(back) && U().isPlainObject(back.done) ? U().strictDoneStatus(back.done[id], h) : null;
      if (!U().isPlainObject(back) || (U().isPlainObject(back.openIdentityReviews) && U().hasKey(back.openIdentityReviews, op.reviewId))
        || !a2Same(back.identityResolved?.[op.reviewId], evidence) || !done || done.status !== 'applied') return fail();
      await removeProcessedPending(op, pendingDigest(op), undefined); // 백업·S2 선기록의 phase1 표지는 비교에서 뺀다
      await safeRemove(key); // SI8 — 실패해도 cleanupOrphanIdentity 가 생성 요청 완료 증거로 다음 회차에 정리(SI7 a)
      return { ...result, draft };
    }
    // ---- P-8 조건 ② import rejection writer(cond3:54·56, m4 §6-1·6-2, 사용자 승인 2026-12-03) ----
    //  importStatus[mall] 7필드 + done[rejectionId]{t,s,q,f,rv,rd} + E3 audit 를 최신 원본 draft 에 한 W2, readback exact 확인 뒤에만 7필드 rejected 응답·pending 정리.
    //  저장 key(draftOp:<id>)가 이 원문을 담고 있음을 확인할 수 없거나 digest·ID 를 계산할 수 없으면 null(호출자 기존 경로 — ID 창작 없음).
    //  같은 rejectionId 의 유효 done 이 있으면 새 seq·audit·세대 없이 같은 결과(멱등), 다른 기록이면 fail-closed. done[sourceRequestId] 는 수정하지 않는다.
    const REJECTION_REASON = {
      'request-unreadable': '요청 내용을 읽을 수 없어 가져오기를 적용하지 않았습니다. 장바구니를 다시 가져와 주세요.',
      'request-id-reused': '이미 처리된 요청 번호로 다른 내용이 다시 제출되어 가져오기를 적용하지 않았습니다. 장바구니를 다시 가져와 주세요.',
      'request-expired': '처리 기록 보관 기간이 지난 오래된 가져오기 요청이라 적용 여부를 확인할 수 없어 적용하지 않았습니다. 장바구니를 다시 가져와 주세요.',
      'request-replay-unverifiable': '이 가져오기 요청이 이미 반영됐는지 확인할 수 없어 다시 적용하지 않았습니다. 장바구니를 다시 가져와 주세요.'
    };
    const REJECTION_DONE_FIELDS = ['f', 'q', 'rd', 'rv', 's', 't'];
    async function writeImportRejection(op, code) {
      const id = op.requestId;
      if (typeof id !== 'string' || !id) return null;
      const processed = rawDigest(op);
      if (!processed) return null;
      let stored;
      try { stored = (await S.get(OP_PREFIX + id))[OP_PREFIX + id]; } catch (error) { return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id }; }
      if (stored === undefined || rawDigest(stored) !== processed) return null; // m4 §6-2: key 결속을 증명할 수 없음
      const copy = U().a2.realmCopy(op);
      const srd = copy.ok ? U().p0ids.sourceRequestDigest(copy.value) : { ok: false };
      if (!srd.ok) return null;
      const rid = U().p0ids.rejectionId({ sourceRequestId: id, sourceRequestDigest: srd.digest, code });
      if (!rid.ok) return null;
      const mall = U().p8.MALLS.includes(op.mall) && op.mall !== '(unknown)' ? op.mall : '(unknown)';
      const reason = REJECTION_REASON[code];
      const response = { status: 'rejected', code, requestId: id, sourceRequestId: id, rejectionId: rid.id, itemEffect: 0, reason };
      // 원문 보존(cond3:125·dt:132 — 거절된 import 원문은 기존 격리 기록 draftOpRejected:* 에 보존): pending 을 정리하기 전에 멱등 격리를 먼저 성공시킨다.
      const kept = await quarantineIdempotent(op, code, reason);
      if (!kept.ok) return { status: 'error', requestOnly: true, error: QUARANTINE_FAIL, requestId: id };
      const raw = await a2Readback();
      if (!U().isPlainObject(raw) || (raw.done !== undefined && !U().isPlainObject(raw.done))) return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
      const rawDone = raw.done === undefined ? {} : raw.done; // 부재 = 빈(migrate 와 같은 규칙), 비평범 = 손상
      if (U().hasKey(rawDone, rid.id)) {
        const prior = U().a2.realmCopy(rawDone[rid.id]);
        const d = prior.ok ? prior.value : null;
        const valid = U().isPlainObject(d) && Object.keys(d).sort().join() === REJECTION_DONE_FIELDS.join() && d.s === 'applied' && d.rv === 'import-reject:v1' && d.rd === srd.digest
          && U().isPlainObject(d.f) && d.f.m === mall && d.f.k === 'unsupported' && Number.isInteger(d.q);
        if (!valid) return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id }; // 같은 rejectionId·다른 기록 — 덮어쓰지 않음
        await removePendingIfSame(op);
        return response; // 멱등: 새 seq·audit·세대 없음
      }
      const auditState = U().a2.containerState(raw, 'auditWarnings');
      if (auditState.state === 'corrupt') return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
      const audit = a2AuditFor(auditState, U().a2.EVENTS.importRejected, rid.id, srd.digest);
      if (!audit) return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
      const seq = (Number.isInteger(raw.seq) ? raw.seq : 0) + 1;
      const at = now();
      const element = { state: 'unsupported', code, itemEffect: 0, requestId: rid.id, sourceRequestId: id, sourceRequestDigest: srd.digest, seq, at };
      const doneEntry = { t: requestTime(op), s: 'applied', q: seq, f: { m: mall, k: 'unsupported' }, rv: 'import-reject:v1', rd: srd.digest };
      const importStatus = U().isPlainObject(raw.importStatus) ? raw.importStatus : {};
      const warnings = Array.isArray(raw.importWarnings) ? raw.importWarnings : [];
      const next = {
        ...raw, seq,
        importStatus: { ...importStatus, [mall]: element }, // 새 세대로 덮어씀(V23 §1-5)
        importWarnings: [...warnings, { mall, requestId: rid.id, at, state: 'unsupported', code }].slice(-20),
        done: { ...rawDone, [rid.id]: doneEntry },
        auditWarnings: { ...auditState.entries, [audit.auditId]: audit.entry }
      };
      // M-D-3: rejection W2 도 같은 prune 규칙(pruneDoneMap)으로 done 을 MAX_DONE 이하로. 이 W2 는 정규화하지 않은 원본 draft 를 쓰므로
      //  done 만 다룬다(appliedOps·opResults·resolved 는 이 W2 가 늘리지 않음 — 건드리지 않는다). 보호 = 회차 pending·정리 실패 key ∪
      //  새 importStatus 의 유효 실패 원소·ack requestId(retainedFailureOps — 새 rejectionId 포함) ∪ 이 rejectionId·sourceRequestId(복구 권위, 수정 없음).
      //  아무것도 지우지 않으면 doneWatermark 원값(손상 값 포함)을 그대로 둔다.
      {
        const protectedIds = protectedForPrune(next, activeContext ? protectedOpsOf(activeContext) : null);
        protectedIds.add(rid.id);
        protectedIds.add(id);
        const before = Object.keys(next.done).length;
        const base = Number.isFinite(raw.doneWatermark) ? raw.doneWatermark : null;
        const watermark = pruneDoneMap(next.done, base, protectedIds);
        if (Object.keys(next.done).length !== before) next.doneWatermark = watermark;
      }
      await S.set({ [KEY]: next });
      const back = await a2Readback();
      if (!U().isPlainObject(back) || !a2Same(back.importStatus?.[mall], element) || !a2Same(back.done?.[rid.id], doneEntry) || !a2Same(back.auditWarnings?.[audit.auditId], audit.entry)) {
        return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
      }
      await removePendingIfSame(op);
      return response;
    }
    // ---- P-8 조건 ② D-β3: import-ack·복구 op·격리 이동(사용자 승인 2026-12-03, d-restore §3 D-5~D-8) ----
    //  근거: V24 §1-1(ack W2)·§4-3(U-1~U-4), cond2 문구 1·2·3·4·6·7·보완 A·B·domain 분리, cond3:73(dispatcher 허용 op).
    //  E4(import-quarantine-source-discard, 승인 2026-12-03): 16KB 초과·digest 계산 가능 무효 원소만 token 정확 일치 시 직접 폐기(아래 applyP8Recovery). SRV1 불가 원소는 원위치·gate 유지.
    //  복구 op 는 applyOne 의 일반 done·variant 검사(hv2 정확 중복 멱등) 뒤에서 처리하고, 효과 W2 → readback 확인 → 보호 삭제(removePendingIfSame).
    //  token·세대·조건 불일치 = 종결 stale(stale-version, 효과 0). 대상 컨테이너 손상·W2 재확인 실패 = requestOnly error(쓰기·pending 삭제 없음).
    //  H-D-1(cond3:73 dispatcher 최상단): processPending 이 복구 op 4종을 일반 요청보다 먼저 처리한다. 손상 없는 회차는 applyOne(이 함수) 경로,
    //   무관 컨테이너 손상 회차는 dispatchRecoveryRaw(원본 draft + 대상 필드 덮기, 손상 값 byte 보존)가 같은 판정을 쓴다.
    const P8_RECOVERY_OPS = ['import-ack', 'import-discard', 'import-recover', 'import-quarantine-discard', 'import-quarantine-source-discard', 'import-quarantine-rebuild'];
    const P8_DISPATCH_OPS = ['import-discard', 'import-recover', 'import-quarantine-discard', 'import-quarantine-source-discard', 'import-quarantine-rebuild']; // cond2 문구 6 의 recovery-only op 5종
    const P8_QUARANTINE_CAP = 20; // cond2 문구 4
    const P8_VALUE_MAX_BYTES = 16384; // 보완 B: <= 16,384 이동 후보, 초과는 원위치
    const P8_BACKUP_PREFIX = 'draftQuarantineBackup:'; // D-6(a)
    // M-D-1: 재구성 백업(draftQuarantineBackup:*) 보관 상한. 백업은 자동 삭제하지 않으므로(D-6) 반복 재구성의 저장소 증가를 이 개수에서 멈춘다.
    //  5 = 정상 사용에서 재구성은 손상 1회당 1번이고 같은 원문은 재사용되므로, 서로 다른 손상이 5번 쌓일 일은 드물다는 판단의 고정값(정책 확인 대상).
    //  상한에 닿으면 새 재구성은 거부(원 컨테이너·가져오기 차단 유지) — 사용자가 백업을 확인·정리해야 다시 재구성할 수 있다.
    const P8_BACKUP_CAP = 5;
    const P8_UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/; // 보완 A canonical lowercase UUID v4
    const P8_FAIL_ERROR = '가져오기 상태 복구 기록을 저장·확인하지 못했습니다. 기존 기록과 대기 중인 요청은 그대로 보존됩니다(복구 필요).';
    const EXCLUDED_DAMAGED = 'Excel 제외 상태 기록이 손상된 품목이 있어 이 쇼핑몰 가져오기를 적용하지 않고 보관했습니다. 기록을 복구한 뒤 다시 처리합니다(목록은 바뀌지 않았습니다).';
    const IDENTITY_GROUPS_DAMAGED = '같은 상품 확인 기록(묶음 목록)이 손상되어 이 쇼핑몰 가져오기를 적용하지 않고 보관했습니다. 기록을 복구한 뒤 다시 처리합니다(목록은 바뀌지 않았습니다).';
    const IMPORT_GATE_ERROR = '격리하지 못한 가져오기 상태 기록(또는 손상된 격리 저장소)이 있어 새 가져오기를 적용하지 않고 보관했습니다. 복구를 마친 뒤 자동으로 다시 처리합니다.';
    const P8_TEXT = {
      'ack-digest-mismatch': '확인한 목록과 저장된 목록이 달라 확인을 기록하지 않았습니다. 목록을 다시 확인해 주세요.',
      'import-discard-mall': '알려진 쇼핑몰의 가져오기 실패 기록은 폐기할 수 없습니다. 장바구니를 다시 가져오거나 확인해 주세요.',
      'import-recover-mall': '알려진 쇼핑몰(G마켓·11번가)의 실패 기록만 다시 만들 수 있습니다.',
      'import-recover-rejection': '거절된 가져오기 기록은 다시 만들 수 없습니다. 장바구니를 다시 가져오거나 확인해 주세요.'
    };
    // 문구 1: 원소마다 crypto.randomUUID() — 형식(lowercase v4)이 아니거나 발급 실패면 null(호출자 fail-closed).
    const newUuid = () => {
      try { const id = root.crypto && typeof root.crypto.randomUUID === 'function' ? root.crypto.randomUUID() : null; return typeof id === 'string' && P8_UUID4.test(id) ? id : null; }
      catch (error) { return null; }
    };
    const plainOwn = (value, key) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.prototype.hasOwnProperty.call(value, key);
    // import gate(cond2 문구 4 "가져오기·적용 회차만 차단"의 이번 해석): 형식 위반·미지 key 원소가 importStatus 에 남아 있거나(이동 못 함 — 상한·16KB·SRV1 불가·UUID 충돌·저장 실패)
    //  격리 컨테이너가 손상이면 recovery-only op 4종 외 요청을 적용하지 않는다(문구 6 — import·patch·resolve·일반 적용·편집 반영 차단, pending 보존).
    function importGateBlocked(draft) {
      const st = U().p8.importStatusState(draft);
      if (st.state === 'ok' && st.invalid.length) return true;
      return U().p8.quarantineState(draft).state === 'corrupt';
    }
    // 격리 이동(cond2 문구 1·2·4, 보완 A·B, D-5): 회차 시작(그리고 복구 op 성공 뒤)에 최신 raw draft 를 copy-on-write.
    //  importStatus·격리 컨테이너가 손상이면 아무것도 하지 않는다. 무효 원소를 key 의 UTF-16 code-unit 사전순(기본 sort, locale 미사용)으로
    //  남은 칸(20 − 현재 entry 수)만큼 entry 로 만들고, 같은 draft set 에서 source key 를 지운다. 16KB 초과·SRV1 불가 원소는 원위치.
    //  발급 UUID 가 이미 있으면(같은 회차 중복 포함) 다시 고르지 않고 이번 이동 전체를 쓰지 않는다(fail-closed). 쓰기·재확인 실패도 원위치 유지(gate).
    async function moveInvalidStatus() {
      try {
        const raw = await a2Readback();
        if (!U().isPlainObject(raw)) return;
        const st = U().p8.importStatusState(raw);
        if (st.state !== 'ok' || !st.invalid.length) return;
        const qs = U().p8.quarantineState(raw);
        if (qs.state === 'corrupt') return;
        const free = P8_QUARANTINE_CAP - Object.keys(qs.entries).length;
        if (free <= 0) return;
        const statusCopy = U().a2.realmCopy(raw.importStatus);
        if (!statusCopy.ok || !statusCopy.value || typeof statusCopy.value !== 'object' || Array.isArray(statusCopy.value)) return;
        const status = statusCopy.value;
        let nextSeq = 1;
        if (qs.state === 'ok') {
          const container = U().a2.realmCopy(raw.importStatusQuarantine);
          if (!container.ok) return;
          nextSeq = container.value.nextSeq;
        }
        const invalid = new Map(st.invalid.map(entry => [entry.key, entry]));
        const added = {};
        const moved = [];
        for (const key of Object.keys(status).sort()) {
          if (moved.length >= free) break;
          const bad = invalid.get(key);
          if (!bad) continue;
          const value = status[key];
          const encoded = U().srv1.encode(value);
          if (!encoded.ok) continue; // SRV1 불가 — 원위치(E4 미승인)
          // 보완 B 측정식: new TextEncoder().encode(storageRecordV1(value)).byteLength. TextEncoder 가 없는 실행 환경(시험 vm)에서는
          //  srv1.encode 의 UTF-8 byte 수(escape 뒤 짝 없는 surrogate 없음 → 같은 값)를 쓴다.
          const bytes = typeof TextEncoder === 'function' ? new TextEncoder().encode(encoded.text).byteLength : encoded.byteLength;
          if (bytes > P8_VALUE_MAX_BYTES) continue;
          const origin = {};
          if (plainOwn(value, 'requestId') && typeof value.requestId === 'string' && value.requestId) origin.requestId = value.requestId;
          if (plainOwn(value, 'seq') && Number.isSafeInteger(value.seq)) origin.seq = value.seq;
          if (plainOwn(value, 'state') && U().p8.STATES.includes(value.state)) origin.state = value.state;
          const digest = U().srv1.digest({ domain: U().p8.DOMAINS.entry, sourceKey: key, kind: bad.kind, reason: bad.reason, origin, value });
          if (!digest.ok) continue;
          const entryId = newUuid();
          if (!entryId || U().hasKey(qs.entries, entryId) || U().hasKey(added, entryId)) {
            safeLog('warn', '격리 원소 ID 충돌·발급 실패 — 이동하지 않고 가져오기 차단 유지');
            return;
          }
          added[entryId] = { entryId, seq: nextSeq++, at: Date.now(), sourceKey: key, kind: bad.kind, reason: bad.reason, origin, recordDigest: digest.digest, digestVersion: U().p8.RECORD_VERSION, value };
          moved.push(key);
        }
        if (!moved.length) return;
        const nextStatus = { ...status };
        for (const key of moved) delete nextStatus[key];
        const container = { schemaVersion: 1, nextSeq, entries: { ...qs.entries, ...added } };
        await S.set({ [KEY]: { ...raw, importStatus: nextStatus, importStatusQuarantine: container } });
        const back = await a2Readback();
        const ok = U().isPlainObject(back) && U().p8.quarantineState(back).state === 'ok'
          && Object.keys(added).every(entryId => a2Same(back.importStatusQuarantine?.entries?.[entryId], added[entryId]))
          && U().isPlainObject(back.importStatus) && moved.every(key => !U().hasKey(back.importStatus, key));
        if (!ok) safeLog('warn', '격리 이동 재확인 실패 — 가져오기 차단 유지');
      } catch (error) {
        safeLog('warn', '격리 이동 실패 — 원위치 유지·가져오기 차단', error);
      }
    }
    // 복구 op 처리(V24 §1-1·§4-3, cond2 문구 3·7). terminal 은 applyOne 의 종결 기록(효과 0) 함수.
    //  write(target): 효과 W2 쓰기. 기본은 정규화된 draft 전체 쓰기(정상 회차). H-D-1 손상 회차 dispatcher 는 원본 draft 에 대상 필드만 덮는 쓰기를 넘기며,
    //  false 를 돌려주면(덮을 필드의 원본이 손상) 쓰지 않은 것이므로 fail(requestOnly, pending 보존).
    async function applyP8Recovery(draft, op, h, context, terminal, write = async target => { await S.set({ [KEY]: target }); }) {
      const id = op.requestId;
      const stale = () => terminal({ status: 'stale', code: 'stale-version', requestId: id });
      const invalid = code => terminal({ status: 'invalid', error: P8_TEXT[code], code, requestId: id });
      const fail = () => ({ status: 'error', requestOnly: true, error: P8_FAIL_ERROR, requestId: id });
      const result = { status: 'applied', requestId: id, conflictKey: null, conflicts: [], added: 0, skipped: 0 };
      const at = now();
      const warn = (target, entry) => { target.importWarnings = [...(Array.isArray(target.importWarnings) ? target.importWarnings : []), entry].slice(-20); };
      // 효과·done 을 한 W2 → readback(done strict applied + 효과 확인) → 보호 삭제. 재확인 실패면 pending 보존(requestOnly error).
      const commit = async (target, extra, verify) => {
        target.updatedAt = now();
        recordDone(target, op, result, extra, h);
        prune(target, protectedOpsOf(context), context.conflictIds);
        if ((await write(target)) === false) return fail();
        const back = await a2Readback();
        const done = U().isPlainObject(back) && U().isPlainObject(back.done) ? U().strictDoneStatus(back.done[id], h) : null;
        if (!done || done.status !== 'applied' || !verify(back)) return fail();
        await removePendingIfSame(op);
        return { ...result, draft: target };
      };
      const st = U().p8.importStatusState(draft);
      // H-D-1: 대상 컨테이너(importStatus) 자체가 손상이면 그 op 만 효과 0(정상 회차에서는 회차 전체가 먼저 멈춰 이 경로에 오지 않는다)
      if ((op.type === 'import-discard' || op.type === 'import-recover') && st.state === 'corrupt') return fail();
      const validOf = mall => (st.state === 'ok' && typeof mall === 'string' && U().hasKey(st.valid, mall) ? st.valid[mall] : null);
      if (op.type === 'import-ack') {
        // V24 §1-1: 허용 쇼핑몰의 현재 유효 incomplete·unsupported 원소 세대(statusRequestId)에 결속, 조정자가 다시 계산한 ack-items:v3 digest 일치일 때만.
        const mall = op.mall;
        const el = U().p8.ACK_MALLS.includes(mall) ? validOf(mall) : null;
        if (!el || (el.state !== 'incomplete' && el.state !== 'unsupported') || typeof op.statusRequestId !== 'string' || el.requestId !== op.statusRequestId) return stale();
        const digest = U().p8.ackItemsDigest(draft, mall);
        if (op.digestVersion !== U().p8.ACK_VERSION || typeof op.itemsDigest !== 'string' || !digest.ok || digest.digest !== op.itemsDigest) return invalid('ack-digest-mismatch');
        const current = draft.importStatus[mall];
        // 반복 확인(V24:52): 같은 세대·같은 digest 의 유효 ack 가 있으면 done 만(새 seq·이력 없음), 원래 ack 유지
        if (U().p8.ackValidity(draft, mall).valid && current.ack.itemsDigest === op.itemsDigest) {
          return commit(draft, {}, back => a2Same(back.importStatus?.[mall], current));
        }
        const nextSeq = draft.seq + 1;
        const element = { ...current, ack: { requestId: id, at, seq: nextSeq, digestVersion: op.digestVersion, itemsDigest: op.itemsDigest } };
        draft.seq = nextSeq;
        draft.importStatus = { ...draft.importStatus, [mall]: element };
        warn(draft, { event: 'ack', mall, requestId: op.statusRequestId, ackRequestId: id, at }); // U-4 손상·무효 ack 교체도 같은 event
        return commit(draft, { q: nextSeq, a: { m: mall, r: op.statusRequestId, d: op.itemsDigest, v: op.digestVersion } },
          back => back.seq === nextSeq && a2Same(back.importStatus?.[mall], element) && U().p8.ackValidity(back, mall).valid);
      }
      if (op.type === 'import-discard') {
        // U-1(V24 §4-3): '(unknown)' 실패만. 세대 일치·효과 0·K3(실패 done f/q) 성립·원문(draftOpRejected) 또는 요약(request) 존재.
        if (op.mall !== '(unknown)') return invalid('import-discard-mall');
        const el = validOf('(unknown)');
        if (!el || typeof op.statusRequestId !== 'string' || el.requestId !== op.statusRequestId || el.itemEffect !== 0) return stale();
        const failure = U().hasKey(draft.done, el.requestId) ? draft.done[el.requestId] : null;
        if (!U().isPlainObject(failure) || failure.s !== 'applied' || failure.q !== el.seq || !U().isPlainObject(failure.f) || failure.f.m !== '(unknown)' || failure.f.k !== el.state) return stale();
        const rejection = typeof el.sourceRequestId === 'string';
        const sourceId = rejection ? el.sourceRequestId : el.requestId;
        const all = (await S.get(null)) || {};
        const held = Object.entries(all).some(([key, value]) => key.startsWith(REJECTED_PREFIX) && U().isPlainObject(value) && U().isPlainObject(value.op) && value.op.requestId === sourceId);
        if (!held && !(!rejection && U().isPlainObject(el.request))) return stale();
        const { ['(unknown)']: removed, ...rest } = draft.importStatus;
        draft.importStatus = rest;
        warn(draft, { event: 'discarded', mall: '(unknown)', requestId: op.statusRequestId, discardRequestId: id, at });
        return commit(draft, { x: { m: '(unknown)', r: op.statusRequestId } }, back => U().isPlainObject(back.importStatus) && !U().hasKey(back.importStatus, '(unknown)'));
      }
      if (op.type === 'import-recover') {
        // U-3(V24 §4-3): 허용 쇼핑몰 실패를 새 세대로 재기록(ack 없음 — 이 단계로 차단이 풀리지 않음). D-7(b): rejection 원소는 거부.
        const mall = op.mall;
        if (!U().p8.ACK_MALLS.includes(mall)) return invalid('import-recover-mall');
        const el = validOf(mall);
        if (!el || typeof op.statusRequestId !== 'string' || el.requestId !== op.statusRequestId) return stale();
        if (U().hasKey(el, 'sourceRequestId')) return invalid('import-recover-rejection');
        const nextSeq = draft.seq + 1;
        // legacy(unsupported + request-format-legacy) 형식에는 recoveredFrom 자리가 없어(D-1 exact-key) 이력(recovered)에만 남긴다.
        const legacy = el.state === 'unsupported';
        const element = {
          state: el.state, ...(el.code !== undefined ? { code: el.code } : {}), ...(el.reason !== undefined ? { reason: el.reason } : {}),
          ...(el.coverage !== undefined ? { coverage: clone(el.coverage) } : {}), requestId: id, seq: nextSeq, itemEffect: 0,
          ...(legacy ? {} : { recoveredFrom: op.statusRequestId }), at
        };
        if (!U().p8.elementCheck(mall, element).ok) return fail();
        draft.seq = nextSeq;
        draft.importStatus = { ...draft.importStatus, [mall]: element };
        warn(draft, { event: 'recovered', mall, requestId: id, recoveredFrom: op.statusRequestId, at });
        return commit(draft, { q: nextSeq, f: { m: mall, k: el.state } }, back => back.seq === nextSeq && a2Same(back.importStatus?.[mall], element));
      }
      if (op.type === 'import-quarantine-source-discard') {
        // E4(cond2 문구 4, E4 최소안 1~7): 최신 snapshot 에서 sourceKey 가 이동 못 한 무효 원소(16KB 초과·digest 계산 가능)이고 현재 원값의 sourceRecordDigest 가
        //  요청 token 과 정확히 같을 때만, source 삭제·E4 audit(subjectId = full sourceKey, subjectDigest = digest)·hv2 done 을 한 draft set 으로 쓴다(draft 한 key — 원자).
        //  readback 으로 source 부재·audit 일치·done applied 를 확인한 뒤에만 pending 정리. 불일치·대상 아님 = stale-version(효과 0, 기존 code).
        //  importStatus·auditWarnings 컨테이너 손상, audit·digest 계산 실패, 저장·readback 실패 = requestOnly error(원본·pending 보존, 재시도 시 done 으로 멱등).
        if (st.state === 'corrupt') return fail();
        if (typeof op.sourceKey !== 'string' || typeof op.sourceRecordDigest !== 'string') return stale();
        const check = U().p8.sourceDiscardCheck(draft, op.sourceKey);
        if (!check.ok || check.digest !== op.sourceRecordDigest) return stale();
        const auditState = U().a2.containerState(draft, 'auditWarnings');
        if (auditState.state === 'corrupt') return fail();
        const audit = a2AuditFor(auditState, U().a2.EVENTS.sourceDiscarded, op.sourceKey, check.digest);
        if (!audit) return fail();
        const rest = {};
        for (const key of Object.keys(draft.importStatus)) if (key !== op.sourceKey) Object.defineProperty(rest, key, { value: draft.importStatus[key], enumerable: true, writable: true, configurable: true });
        draft.importStatus = rest;
        draft.auditWarnings = { ...auditState.entries, [audit.auditId]: audit.entry };
        return commit(draft, {}, back => U().isPlainObject(back.importStatus) && !Object.prototype.hasOwnProperty.call(back.importStatus, op.sourceKey)
          && a2Same(back.auditWarnings?.[audit.auditId], audit.entry));
      }
      if (op.type === 'import-quarantine-discard') {
        // 문구 3: {entryId, recordDigest} 정확 일치. 컨테이너 손상(entry digest 계산 불가·불일치 포함) → 폐기 없음(requestOnly error).
        const qs = U().p8.quarantineState(draft);
        if (qs.state === 'corrupt') return fail();
        const entry = qs.state === 'ok' && typeof op.entryId === 'string' && U().hasKey(qs.entries, op.entryId) ? qs.entries[op.entryId] : null;
        if (!entry || typeof op.recordDigest !== 'string' || entry.recordDigest !== op.recordDigest) return stale();
        const container = draft.importStatusQuarantine;
        const { [op.entryId]: removed, ...rest } = container.entries;
        draft.importStatusQuarantine = { schemaVersion: container.schemaVersion, nextSeq: container.nextSeq, entries: rest }; // nextSeq 유지
        warn(draft, { event: 'quarantine-discarded', entryId: op.entryId, recordDigest: op.recordDigest, kind: entry.kind, at });
        return commit(draft, {}, back => U().p8.quarantineState(back).state === 'ok' && !U().hasKey(back.importStatusQuarantine.entries, op.entryId));
      }
      // import-quarantine-rebuild(문구 7·보완 A·D-6): 손상 컨테이너에서만. 원문 전체를 무작위 backup key 에 쓰고 재읽기 digest 확인,
      //  교체 직전 최신 draft 의 컨테이너 digest 가 여전히 sourceDigest 인지(CAS) 확인한 뒤 재구성 원소 1개 컨테이너로 한 draft set 교체.
      //  어느 단계든 실패(quota 포함)면 old container 유지·requestOnly error. backup 은 어떤 경우에도 지우지 않는다(D-6 (a)).
      if (U().p8.quarantineState(draft).state !== 'corrupt') return stale();
      try {
        const raw = await a2Readback();
        if (!U().isPlainObject(raw)) return fail();
        const sourceDigest = rawDigest(raw.importStatusQuarantine);
        if (!sourceDigest) return fail(); // digest 계산 불가 — 차단 유지
        if (typeof op.sourceDigest !== 'string' || op.sourceDigest !== sourceDigest) return stale();
        // M-D-1(D-6 보완): 새 영속 schema 없이 prefix scan 으로 결정. 같은 원문(SRV1 digest = sourceDigest)의 백업이 이미 있으면 그 key 를 재사용(새 쓰기 없음 — 멱등),
        //  없으면 백업 key 가 P8_BACKUP_CAP 개 이상일 때 새 백업·재구성을 거부(requestOnly error, 원 컨테이너 유지). 백업은 어느 경우에도 지우지 않는다.
        const stored = (await S.get(null)) || {};
        const backupKeys = Object.keys(stored).filter(key => key.startsWith(P8_BACKUP_PREFIX)).sort();
        const reuse = backupKeys.find(key => P8_UUID4.test(key.slice(P8_BACKUP_PREFIX.length)) && rawDigest(stored[key]) === sourceDigest);
        let uuid, backupKey;
        if (reuse) {
          backupKey = reuse;
          uuid = reuse.slice(P8_BACKUP_PREFIX.length);
        } else {
          if (backupKeys.length >= P8_BACKUP_CAP) {
            safeLog('warn', '격리 저장소 백업 보관 상한 도달 — 재구성하지 않고 원 컨테이너 유지', undefined, id);
            return fail();
          }
          uuid = newUuid();
          if (!uuid) return fail();
          backupKey = P8_BACKUP_PREFIX + uuid;
          if (U().hasKey(await S.get(backupKey), backupKey)) return fail(); // 덮어쓰지 않음
          await S.set({ [backupKey]: raw.importStatusQuarantine });
        }
        const backupDigest = rawDigest((await S.get(backupKey))[backupKey]);
        if (backupDigest !== sourceDigest) return fail();
        const latest = await a2Readback();
        if (!U().isPlainObject(latest) || rawDigest(latest.importStatusQuarantine) !== sourceDigest) return fail(); // CAS
        const next = rawView(latest); // migrate 없이 원본 사본(cond3:73)
        if (!next) return fail();
        const base = { kind: 'container-rebuild', reason: 'corrupt-container', sourceDigest, backupKey, backupDigest };
        const recordDigest = U().srv1.digest({ domain: U().p8.DOMAINS.rebuild, ...base });
        if (!recordDigest.ok) return fail();
        const entry = { entryId: uuid, seq: 1, at: Date.now(), ...base, recordDigest: recordDigest.digest, digestVersion: U().p8.RECORD_VERSION };
        next.importStatusQuarantine = { schemaVersion: 1, nextSeq: 2, entries: { [uuid]: entry } };
        warn(next, { event: 'quarantine-rebuilt', entryId: uuid, backupKey, at });
        return await commit(next, {}, back => U().p8.quarantineState(back).state === 'ok' && a2Same(back.importStatusQuarantine?.entries?.[uuid], entry));
      } catch (error) {
        safeLog('warn', '격리 저장소 재구성 실패 — 원 컨테이너 유지', error, id);
        return fail();
      }
    }
    // ---- H-D-1: 손상 회차의 recovery-only dispatcher(cond3 문구 1·5, cond2 문구 6·7, m4 §6-8) ----
    //  openConflicts·openLegacyReviews·openIdentityReviews·importStatus·metaTombstone 손상으로 일반 요청이 모두 멈춘 회차에서도
    //  승인된 복구 op 4종(E4 제외)은 processPending 의 손상 조기 종료보다 먼저 여기서 하나씩 처리한다. 판정은 기존 applyP8Recovery 를 그대로 쓰고,
    //  쓰기만 "최신 원본 draft + 대상 필드 덮기"(writeImportRejection·writeUnverifiableBlocker 와 같은 raw W2 + readback)로 바꿔
    //  무관한 손상 컨테이너를 byte 그대로 둔다. 덮는 필드(P8_RAW_FIELDS)의 원본이 손상이면 쓰지 않고 그 op 만 requestOnly error(pending 보존).
    //  멱등: 같은 requestId 의 strict-valid done 이 있으면 hv2 정확 중복은 저장 결과(새 쓰기 없음), 변형·무효 done·appliedOps-only·만료·판독 불가는
    //  손상 회차에서는 증거를 새로 쓰지 않고 pending 보존(requestOnly error) — 손상 해소 뒤 정상 회차의 기존 경로가 처리한다.
    //  auditWarnings: E4 의 audit 를 덮는 필드(다른 op 는 바꾸지 않으므로 원본 그대로 — 손상 값 포함).
    const P8_RAW_FIELDS = { seq: null, updatedAt: null, importStatus: 'plain', importWarnings: 'array', importStatusQuarantine: null, done: 'plain', doneWatermark: null, appliedOps: 'array', opResults: 'plain', auditWarnings: 'plain' };
    // Codex b21033c 지적(cond3:73 "migrate 호출 없이 raw snapshot 판독"): 판정 view·덮기 비교 모두 migrate 없이 원본에서 만든다.
    //  부재(undefined) 필드만 빈 기본값으로 채우고, 있는데 형식이 다르면 판정하지 않는다(fail-closed). 품목·revs 등 다른 필드는 정규화하지 않는다.
    const P8_RAW_DEFAULTS = { done: () => ({}), opResults: () => ({}), resolved: () => ({}), appliedOps: () => [], importWarnings: () => [], doneWatermark: () => null };
    const P8_RAW_SHAPES = { done: 'plain', opResults: 'plain', resolved: 'plain', appliedOps: 'array', importWarnings: 'array' };
    const rawBefore = (base, field) => (base[field] === undefined && P8_RAW_DEFAULTS[field] ? P8_RAW_DEFAULTS[field]() : base[field]);
    function rawView(raw) {
      if (!U().isPlainObject(raw)) return null;
      for (const [field, kind] of Object.entries(P8_RAW_SHAPES)) {
        const value = raw[field];
        if (value !== undefined && ((kind === 'plain' && !U().isPlainObject(value)) || (kind === 'array' && !Array.isArray(value)))) return null;
      }
      if (raw.seq !== undefined && !Number.isInteger(raw.seq)) return null;
      if (raw.doneWatermark !== undefined && raw.doneWatermark !== null && !Number.isFinite(raw.doneWatermark)) return null;
      const view = clone(raw); // 판정·변경용 사본(쓰기는 rawOverlay 가 대상 필드만 원본에 덮는다)
      for (const field of Object.keys(P8_RAW_DEFAULTS)) if (view[field] === undefined) view[field] = P8_RAW_DEFAULTS[field]();
      if (view.seq === undefined) view.seq = 0;
      return view;
    }
    function rawOverlay(base, target) {
      if (!U().isPlainObject(base)) return null;
      const out = { ...base };
      for (const [field, kind] of Object.entries(P8_RAW_FIELDS)) {
        const before = field === 'seq' && base.seq === undefined ? 0 : rawBefore(base, field);
        if (JSON.stringify(target[field]) === JSON.stringify(before)) continue; // 이 op 가 바꾸지 않은 필드는 원본 그대로(손상 값 포함)
        const current = base[field];
        if (current !== undefined && ((kind === 'plain' && !U().isPlainObject(current)) || (kind === 'array' && !Array.isArray(current)))) return null;
        out[field] = target[field];
      }
      return out;
    }
    async function dispatchRecoveryRaw(op, context) {
      const id = op.requestId;
      const fail = () => ({ status: 'error', requestOnly: true, error: P8_FAIL_ERROR, requestId: id });
      try {
        const raw = await a2Readback();
        if (!U().isPlainObject(raw) || (raw.done !== undefined && !U().isPlainObject(raw.done))) return fail();
        const draft = rawView(raw); // 판정용 view(migrate 없음) — 이 객체를 통째로 쓰지 않는다
        if (!draft) return fail();
        let h;
        try { h = await hashOpV2(op); } catch (error) { if (!error?.canonCode) throw error; return fail(); }
        const has = U().hasKey(draft.done, id);
        const done = draft.done[id];
        const appliedOnly = !has && Array.isArray(draft.appliedOps) && draft.appliedOps.includes(id);
        if (appliedOnly || (has && !U().strictDoneStatus(done, U().isPlainObject(done) && typeof done.h === 'string' ? done.h : null))) return fail();
        if (has) {
          if (!sameAsOriginal(done, op, h)) return fail();
          if (done.s !== 'applied') {
            const terminalDone = terminalDoneOf(done, h);
            if (!terminalDone) return fail();
            await removePendingIfSame(op);
            const { status, code } = terminalDone;
            const projected = U().resultDetails(draft.opResults[id], { opType: op.type, status, e: code, requestId: id });
            return { ...(projected.ok ? projected.details : {}), status, ...(code !== undefined ? { code } : {}), requestId: id };
          }
          await removePendingIfSame(op);
          return { status: 'duplicate', original: done.s, conflictKey: null, requestId: id };
        }
        if (draft.doneWatermark !== null && requestTime(op) <= draft.doneWatermark) return fail();
        // Codex 3aeb716 High H-E4-1(cond2 문구 4 "최신 snapshot 의 현재 raw value digest 일치"): 쓰기 직전 최신 snapshot 에서, 이 op 가 덮을 필드가
        //  판정에 쓴 원본(raw)과 여전히 같은지 확인한다(필드 단위 CAS — SRV1 digest 비교). 하나라도 바뀌었으면 쓰지 않는다(효과 0, pending 보존) —
        //  다음 회차가 최신 snapshot 으로 다시 판정한다(E4 는 token 불일치면 stale). 판독·digest 불가도 쓰지 않는다. 덮지 않는 필드는 기존대로 원본 그대로.
        //  남는 한계: chrome.storage 에 조건부 쓰기가 없어 이 재조회와 set 사이의 경쟁은 남는다(조정자는 단일 writer — 다른 실행 맥락의 draft 쓰기 없음).
        const fieldKey = value => (value === undefined ? 'absent' : rawDigest(value));
        const write = async target => {
          const latest = await a2Readback();
          if (!U().isPlainObject(latest)) return false;
          for (const field of Object.keys(P8_RAW_FIELDS)) {
            const before = field === 'seq' && raw.seq === undefined ? 0 : rawBefore(raw, field);
            if (JSON.stringify(target[field]) === JSON.stringify(before)) continue; // 이 op 가 바꾸지 않는 필드
            const current = fieldKey(latest[field]);
            if (!current || current !== fieldKey(raw[field])) return false;
          }
          const next = rawOverlay(latest, target);
          if (!next) return false;
          await S.set({ [KEY]: next });
          return true;
        };
        const terminal = async result => {
          recordTerminal(draft, op, h, result, context);
          if (!(await write(draft))) return fail();
          const back = await a2Readback();
          const stored = U().isPlainObject(back) && U().isPlainObject(back.done) ? U().strictDoneStatus(back.done[id], h) : null;
          if (!stored || stored.status !== result.status) return fail();
          await removePendingIfSame(op);
          return result;
        };
        return await applyP8Recovery(draft, op, h, context, terminal, write);
      } catch (error) {
        safeLog('warn', '손상 회차 복구 요청 처리 실패 — 원값·대기 요청 보존', error, id);
        return fail();
      }
    }
    // 비-import 요청의 완료 여부를 검증할 수 없을 때(무효 done·appliedOps-only·만료): blocker + E1 audit 를 한 W2 로 쓰고 readback 확인 뒤에만 pending 삭제.
    //  container·같은 blockerId entry·audit 손상, codec 실패, W2·readback 실패 → 쓰기·삭제 없이 error(pending·raw·기존 기록 보존). 원 done 은 수정하지 않는다.
    async function writeUnverifiableBlocker(draft, op, status) {
      const id = op.requestId;
      const built = U().a2.buildBlocker(op, id, Date.now());
      if (!built.ok) return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
      // 효과 0: 정규화된 draft 가 아니라 최신 원본 draft 에 두 container 만 더해 쓴다(다른 필드는 byte 그대로).
      const raw = await a2Readback();
      if (!U().isPlainObject(raw)) return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
      const blockersState = U().a2.containerState(raw, 'unverifiableRequests');
      const auditState = U().a2.containerState(raw, 'auditWarnings');
      if (blockersState.state === 'corrupt' || auditState.state === 'corrupt') return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
      const blockerId = built.entry.blockerId;
      if (blockersState.entries[blockerId] !== undefined) {
        // R0: 같은 요청(phase1 무관)의 유효 blocker 가 이미 있음 — 새 blocker·audit 없이 남은 pending 만 정리(동일 원문일 때만)
        await removePendingIfSame(op);
        return { status, ...(status === 'error' ? { error: A2_BLOCKED_ERROR, requestOnly: true } : {}), requestId: id };
      }
      const audit = a2AuditFor(auditState, U().a2.EVENTS.blocked, blockerId, built.entry.recordDigest);
      if (!audit) return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
      const next = { ...raw, unverifiableRequests: { ...blockersState.entries, [blockerId]: built.entry }, auditWarnings: { ...auditState.entries, [audit.auditId]: audit.entry } };
      await S.set({ [KEY]: next });
      const back = await a2Readback();
      if (!U().isPlainObject(back) || !a2Same(back.unverifiableRequests?.[blockerId], built.entry) || !a2Same(back.auditWarnings?.[audit.auditId], audit.entry)) {
        return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
      }
      await removePendingIfSame(op);
      return { status, ...(status === 'error' ? { error: A2_BLOCKED_ERROR, requestOnly: true } : {}), requestId: id };
    }
    // 해제 A(cond3:48 (a)·:50): 같은 op type 새 요청의 replacesUnverifiable {blockerId,recordDigest} 가 유효 blocker 와 정확히 맞을 때만,
    //  그 요청이 applied 되는 같은 draft set 에서 blocker 를 뺀다. 맞지 않으면 아무것도 지우지 않는다(거짓 해제 없음).
    function releaseByReplacement(draft, op) {
      const token = op.replacesUnverifiable;
      if (!U().isPlainObject(token) || Object.keys(token).length !== 2 || typeof token.blockerId !== 'string' || typeof token.recordDigest !== 'string') return;
      const state = U().a2.containerState(draft, 'unverifiableRequests');
      if (state.state !== 'ok') return;
      const entry = state.entries[token.blockerId];
      if (entry === undefined || entry.opType !== op.type || entry.recordDigest !== token.recordDigest) return;
      const { [token.blockerId]: removed, ...rest } = state.entries;
      draft.unverifiableRequests = rest;
    }
    async function applyOne(op, context) {
      const id = op.requestId;
      const opKey = OP_PREFIX + id;
      const processedDigest = pendingDigest(op); // 실측 M6: 이 회차가 처리하는 원문(pending 삭제 보호 기준)
      let processedCopy; // digest 불가 원문의 비교 사본(§3) — 처리 중 메모리 변형과 무관하게 회차 시작 시점 값
      if (!processedDigest) { try { processedCopy = clone(withoutPhase1(op)); } catch (error) { processedCopy = undefined; } }
      const draft = await readDraft();
      let h;
      try { h = await hashOpV2(op); }
      catch (error) {
        if (!error?.canonCode) throw error;
        return rejectInvalidPayload(draft, op, error.canonCode, context);
      }
      const done = draft.done[id];
      // HEAD H-SP-1(cond3:48, 사용자 결정 2026-12-03): 이 requestId 의 done 항목이 있는데 strict-valid 가 아니면(hashless·hv1·형식 손상·
      //  null 등 falsy 값 포함) 완료 증거가 아니다 — 재적용·variant 증거 기록·충돌 정리·pending 삭제 없이 결과를 귀속하지 않는다(missing →
      //  store 회수 unverified). pending 원문은 A2 의 request-scoped blocker/rejection W2 가 성공할 때까지 보존(writer 는 후속 회차).
      //  A2(2026-12-03): 비-import 요청은 request-scoped blocker+audit W2 성공(readback 확인) 뒤에만 pending 정리. import 는 조건 ② rejection writer 전까지 보존.
      //  done 항목이 없는데 appliedOps 에만 있는 요청도 완료 여부 불명 — 재적용하지 않는다.
      const appliedOnly = !U().hasKey(draft.done, id) && Array.isArray(draft.appliedOps) && draft.appliedOps.includes(id);
      if (appliedOnly || (U().hasKey(draft.done, id) && !U().strictDoneStatus(done, U().isPlainObject(done) && typeof done.h === 'string' ? done.h : null))) {
        if (A2_NON_IMPORT.includes(op.type)) return writeUnverifiableBlocker(draft, op, 'missing');
        if (op.type === 'import') { const rejected = await writeImportRejection(op, 'request-replay-unverifiable'); if (rejected) return rejected; }
        return { status: 'missing', requestId: id };
      }
      if (done) {
        if (!sameAsOriginal(done, op, h)) return recordVariant(draft, op, h);
        if (done.s && done.s !== 'applied') {
          // 종결 결과(invalid·stale·rejected·missing-conflict) 재전송 → 저장 결과(재평가 없음).
          await removeProcessedPending(op, processedDigest, processedCopy);
          const terminalDone = terminalDoneOf(done, h);
          if (terminalDone) {
            // HEAD N-2a: status·code 는 유효 종결 done 의 판독 스냅샷에서만. opResults 는 같은 status 일 때만 상세로 쓴다
            //  (상충 상세는 이 요청 결과로 귀속하지 않음, opResults 의 code 는 권위 아님).
            const { status, code } = terminalDone;
            // HEAD N-2b: 상세는 (op type, status, e) 행의 정확 집합·K-1 문구 일치일 때만(utils.resultDetails)
            const projected = U().resultDetails(draft.opResults[id], { opType: op.type, status, e: code, requestId: id });
            return { ...(projected.ok ? projected.details : {}), status, ...(code !== undefined ? { code } : {}), requestId: id, draft };
          }
          // 유효 종결 done 이 아님(hash 없음·hv1·형식 손상) — V-HEAD-1/P0 범위. N-2a 에서 바꾸지 않는다(기존 동작 유지, 시험 todo 로 기록).
          return { ...(draft.opResults[id] || {}), status: draft.opResults[id]?.status || done.s, ...(done.e ? { code: done.e } : {}), requestId: id, draft };
        }
        // 이미 적용됨(정리 전 중단, 재전송) → 다시 적용하지 않고 남은 키만 정리한다.
        if (done.c && done.s === 'applied' && !draft.openConflicts?.[done.c] && !draft.openLegacyReviews?.[done.c]) {
          // B①-R6(I12): 해결 완료 증거는 정상 일반 충돌 기록 정리 근거일 뿐 — 구형·판별 불능 원본은 지우지 않는다
          const leftKey = CONFLICT_PREFIX + done.c;
          const left = await S.get(leftKey);
          if (U().hasKey(left, leftKey) && U().isRegularConflictRecord(left[leftKey], done.c)) await safeRemove(leftKey);
        }
        await removeProcessedPending(op, processedDigest, processedCopy);
        // HEAD N-2b: S-3 상세도 S-1·store 와 같은 투영 규칙(utils.resultDetails). conflictKey 는 done.k 만 권위.
        //  import 인데 검증된 상세가 없으면(prune·상충) 성공 문구를 만들 수 없으므로 missing 으로 내려 store 회수(unverified)에 맡긴다.
        const doneKey = typeof done.k === 'string' && done.k ? done.k : undefined;
        const projected = U().resultDetails(draft.opResults[id], { opType: op.type, status: 'applied', k: doneKey, requestId: id });
        if (!projected.ok && op.type === 'import') return { status: 'missing', requestId: id };
        return { ...(projected.ok ? projected.details : {}), status: 'duplicate', original: done.s, conflictKey: doneKey ?? null, requestId: id, draft };
      }
      if (draft.doneWatermark !== null && requestTime(op) <= draft.doneWatermark && A2_NON_IMPORT.includes(op.type)) {
        // cond3:48 끝 문장: 완료 기록이 prune 된 비-import 는 과거 적용 여부를 추정하지 않고 같은 request-scoped blocker
        return writeUnverifiableBlocker(draft, op, 'error');
      }
      if (draft.doneWatermark !== null && requestTime(op) <= draft.doneWatermark) {
        const reason = '처리 기록 보관 기간이 지난 오래된 요청이라 이미 적용됐는지 확인할 수 없어, 적용하지 않고 보관했습니다.';
        // P-8 조건 ②: import 만료는 request-expired rejection(cond3:54 P3). ID 를 만들 수 없으면 아래 멱등 격리 + pending 보존.
        { const rejected = await writeImportRejection(op, 'request-expired'); if (rejected) return rejected; }
        const kept = await quarantineIdempotent(op, 'expired', reason);
        if (!kept.ok) return { status: 'error', requestOnly: true, error: QUARANTINE_FAIL, requestId: id };
        return { status: 'rejected', kind: 'expired', reason, requestId: id, draft };
      }
      if (!['import', 'patch', 'resolve', 'legacy-apply', 'legacy-ack', 'restore-backup', 'request-unverifiable-discard', 'identity-resolve', 'excluded-repair', ...P8_RECOVERY_OPS].includes(op.type)) {
        const reason = `알 수 없는 요청 종류: ${op.type}`;
        // H-SP-1 잔여: 알 수 없는 종류는 멱등 격리 + pending 보존(권위 있는 종결 기록 형식이 없음 — developer recovery)
        const kept = await quarantineIdempotent(op, 'invalid', reason);
        if (!kept.ok) return { status: 'error', requestOnly: true, error: QUARANTINE_FAIL, requestId: id };
        return { status: 'rejected', kind: 'invalid', reason, requestId: id, draft };
      }
      const seq = draft.seq + 1;
      let outcome;
      let record = null;
      const terminal = async (result, doneStatus, extraKeys = {}) => {
        recordTerminal(draft, op, h, result, context, doneStatus);
        await S.set({ ...extraKeys, [KEY]: draft });
        await removeProcessedPending(op, processedDigest, processedCopy);
        return { ...result, draft };
      };
      if (op.type === 'identity-resolve') {
        // 3차: 짝 지정(pairs·leftovers, resolution 없음) / 관측 보류 폐기(resolution:'discard-held') — resolution 과 pairs·leftovers 를 함께 쓰면 기존대로 폐기 경로의 허용 범위 밖
        const pairsForm = (U().hasKey(op, 'pairs') || U().hasKey(op, 'leftovers')) && !U().hasKey(op, 'resolution');
        return pairsForm ? applyIdentityPairs(draft, op, h, context, terminal) : applyIdentityDiscard(draft, op, h, context, terminal);
      }
      if (op.type === 'excluded-repair') return applyExcludedRepair(draft, op, h, context, terminal); // M-81-2(사용자 승인 2026-12-04)
      if (op.type === 'request-unverifiable-discard') {
        // 해제 B(cond3:48 (b)·:50): {type,requestId,blockerId,recordDigest} 가 유효 blocker 와 정확히 맞을 때만 그 blocker 제거 + E2 audit +
        //  done[requestId] applied 를 한 W2 로 쓰고 readback 확인 뒤 pending 삭제. 원 done[sourceRequestId] 는 수정하지 않는다.
        const blockersState = U().a2.containerState(draft, 'unverifiableRequests');
        const auditState = U().a2.containerState(draft, 'auditWarnings');
        if (blockersState.state === 'corrupt' || auditState.state === 'corrupt') return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
        const entry = typeof op.blockerId === 'string' ? blockersState.entries[op.blockerId] : undefined;
        if (entry === undefined || typeof op.recordDigest !== 'string' || entry.recordDigest !== op.recordDigest) {
          return terminal({ status: 'stale', code: 'stale-version', requestId: id }); // 대상 blocker 없음·token 불일치 — 아무것도 지우지 않음
        }
        const audit = a2AuditFor(auditState, U().a2.EVENTS.discarded, op.blockerId, op.recordDigest);
        if (!audit) return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
        const { [op.blockerId]: removed, ...rest } = blockersState.entries;
        draft.unverifiableRequests = rest;
        draft.auditWarnings = { ...auditState.entries, [audit.auditId]: audit.entry };
        const result = { status: 'applied', requestId: id, conflictKey: null, conflicts: [], added: 0, skipped: 0 };
        draft.updatedAt = now();
        recordDone(draft, op, result, {}, h);
        prune(draft, protectedOpsOf(context), context.conflictIds);
        await S.set({ [KEY]: draft });
        const back = await a2Readback();
        if (!U().isPlainObject(back) || U().hasKey(back.unverifiableRequests || {}, op.blockerId) || !a2Same(back.auditWarnings?.[audit.auditId], audit.entry)
          || !U().strictDoneStatus(back.done?.[id], h) || U().strictDoneStatus(back.done?.[id], h).status !== 'applied') {
          return { status: 'error', requestOnly: true, error: A2_FAIL_ERROR, requestId: id };
        }
        await removePendingIfSame(op);
        return { ...result, draft };
      }
      // 조건 ② gate(cond2 문구 6): 이동하지 못한 무효 원소·손상 격리 컨테이너가 있으면 승인된 recovery-only op(E4 제외 4종)만 처리하고,
      //  import·patch·resolve·import-ack 등 그 밖의 요청은 적용하지 않고 pending 보존(requestOnly — 회차는 계속).
      if (!P8_DISPATCH_OPS.includes(op.type) && importGateBlocked(draft)) return { status: 'error', requestOnly: true, error: IMPORT_GATE_ERROR, requestId: id };
      if (P8_RECOVERY_OPS.includes(op.type)) return applyP8Recovery(draft, op, h, context, terminal);
      let observation = null;
      let clockMarkNext = null;
      let identityPlan = null;
      let closings = [];
      let reviewIdUsed = null;
      let si2Refresh = null;
      let importForm = null;
      let s2Index = null;
      if (op.type === 'import') {
        // P2-2d3 d3-1(§14-7-26 2절): 요청 형식 6분류. 신규 필드 일부 누락·형식 오류는 효과·importStatus 없는 invalid(S3 와 섞지 않음).
        importForm = U().importFormOf(op);
        if (importForm.form === 'invalid') return terminal({ status: 'invalid', code: importForm.code, requestId: id });
      }
      if (op.type === 'import' && importForm.s3) {
        // S3(④ 판독 불완전·⑤ 관측 의미 모순): 목록·rev·born·사용자 입력 무변경, 관측 순서 판정·clockMark·provenance 도 바꾸지 않는다.
        //  쇼핑몰별 상태와 경고 이력(최근 20)만 효과·완료 기록과 같은 draft set 으로 기록(SI9).
        observation = { mode: 's3' };
        clockMarkNext = draft.clockMark;
        const at = now();
        const coverage = U().isPlainObject(op.coverage) ? { complete: op.coverage.complete === true, items: op.coverage.items ?? null, unread: Array.isArray(op.coverage.unread) ? op.coverage.unread.length : null, mergedCards: op.coverage.mergedCards ?? null, rowEvidence: op.coverage.rowEvidence ?? null } : null;
        draft.importStatus = { ...(U().isPlainObject(draft.importStatus) ? draft.importStatus : {}), [op.mall]: { state: 'incomplete', requestId: id, at, reason: importForm.s3, coverage, seq, itemEffect: 0 } }; // P-8 조건 ②(V24:79·D-1): seq = 이 W2 의 draft.seq, 효과 0
        draft.importWarnings = [...(Array.isArray(draft.importWarnings) ? draft.importWarnings : []), { mall: op.mall, requestId: id, at, state: 'incomplete', reason: importForm.s3, coverage }].slice(-20);
        outcome = { conflicts: [], added: 0, skipped: 0 };
      } else if (op.type === 'import') {
        // B③(§14-7-18): 관측 시각·순서 판정 → 전체 적용 / 변경 없음 / 보류(S1 observation-out-of-order)
        // M-UPGRADE-1: 출처 혼재 판정에서 유지한 이전 품목을 빼는 것은 신규 형식 완전 판독 요청(대응 경로 — 이전 품목을 지우지 않고 다시 판정)에만.
        //  이전 형식 요청(P1 교체 경로)은 출처 없는 행을 지울 수 있어 기존대로 보류한다.
        //  M-UPGRADE-1 exclude: 사용자 제외 증거가 모두 맞는 출처 없는 이전 품목도 같은 조건에서만 뺀다(excludedLegacyIdsOf — 기존 백업 대조, 불일치면 보류 유지).
        const newForm = importForm?.form === 'new' && !importForm.s3;
        const ignoreIds = newForm ? new Set([...keptLegacyIdsOf(draft, op.mall), ...(await excludedLegacyIdsOf(draft, op.mall, S.get))]) : new Set();
        const receivedMs = Date.now();
        observation = observationPlan(draft, op, receivedMs, ignoreIds);
        clockMarkNext = nextClockMark(draft.clockMark, receivedMs, seq);
        const provenance = { requestId: id, appliedSeq: seq, extractedAt: typeof op.extractedAt === 'string' ? op.extractedAt : null, clock: observation.clock, receivedAt: new Date(receivedMs).toISOString(), oh: typeof op.oh === 'string' ? op.oh : null, ohv: op.ohv === U().OH_VERSION ? op.ohv : null };
        // 관측 S1 상세 키 점유 등으로 S1 을 만들 수 없으면 효과 없이 확정 거부(원문 격리) — 관측 순서 보류·품목 대응 S1 공용
        const identityRejected = async () => {
          const reason = U().TERMINAL_TEXT.identityReject;
          await quarantineOnce(op, identityPlan.code, reason);
          const fresh = await readDraft(); // 메모리 draft 는 버린다(효과·clockMark 없음)
          recordTerminal(fresh, op, h, { status: 'rejected', kind: identityPlan.code, reason, code: identityPlan.code, requestId: id }, context);
          await S.set({ [KEY]: fresh });
          await removeProcessedPending(op, processedDigest, processedCopy);
          return { ...fresh.opResults[id], draft: fresh };
        };
        if (observation.mode === 'apply' && importForm?.form === 'new' && !importForm.s3) {
          // P2-2d3 1차(§14-7-26 3·4·6절): 신규 형식 완전 판독 apply 는 품목 대응(reconcile). S1 묶음은 planIdentityGeneration 하나로만(상세+phase1 선기록 → 같은 draft set 에 포인터)
          const all = (await S.get(null)) || {};
          // E1/SI4: 이 쇼핑몰의 정상 대응 S1(Q6 관측 순서 보류 제외)의 열린 상태는 재판정에서 무시 — 1:1 로 분명히 대응되면 아래 closings 로 폐기
          const openIds = openItemIdsOf(draft, all, op.mall, new Set(openReviewsOf(draft, all, op.mall).map(review => review.reviewId)));
          // Codex M-D3P1-5: 같은 쇼핑몰의 열린 S1 상세 groups 가 손상이면 대응 관련 품목을 판독할 수 없다 — 효과·완료 기록 없이 요청 보존(requestOnly, 기존 결과 형식)
          if (openIds.damaged) return { status: 'error', requestOnly: true, error: IDENTITY_GROUPS_DAMAGED, requestId: id };
          // Codex 81e2fbb M-81-1: 이 쇼핑몰에 Excel 제외 상태가 손상된 품목이 있으면 그 품목의 대응·제외 여부를 판단할 수 없어 같은 상품이 중복 추가될 수 있다 —
          //  groups 손상과 같이 효과·완료 기록 없이 요청 보존(requestOnly, 기존 결과 형식). 다른 쇼핑몰의 손상 값은 막지 않는다.
          if (draft.items.some(item => item.source === op.mall && item.excluded !== undefined && !U().isExcludedRecord(item.excluded))) return { status: 'error', requestOnly: true, error: EXCLUDED_DAMAGED, requestId: id };
          s2Index = openImportS2(draft, all); // S2-SI2: 열린 가져오기 S2 잠금·갱신
          outcome = reconcileImport(draft, op, seq, provenance, openIds, keptIdsOf(draft, op), s2LocksOf(s2Index));
          // SI4(§13-16): 같은 쇼핑몰 완전 판독 apply 에서 열린 대응 S1(관측 순서 보류 제외 — Q6)의 후보 품목이 모두 모호하지 않게 대응되면 같은 draft set 에서 닫는다
          const reviews = openReviewsOf(draft, all, op.mall);
          const matchedIds = new Set(outcome.matched || []);
          closings = reviews.filter(review => review.candidateIds.length && review.candidateIds.every(itemId => matchedIds.has(itemId))).map(review => review.reviewId);
          if (outcome.groups.length) {
            // SI2(§13-16, 사용자 승인 2026-12-04): 같은 (mall, groupKey) 의 열린 대응 S1 이 있으면 새 review 를 만들지 않고 가장 오래된 그 review 를
            //  같은 reviewId 의 새 세대(이번 관측의 묶음 전체·후보 rev·refreshedAt)로 갱신 — 나머지 같은 묶음 review 는 superseded 로 닫는다.
            //  상세 선기록(planIdentityGeneration, phase1) → 포인터 교체는 효과·done 과 같은 draft set → readback 뒤 옛 세대 상세 정리(SI8).
            //  재처리는 같은 세대 재사용(같은 body·createdSeq), 저장 실패면 포인터·done 무변경(옛 세대 그대로). 관측 순서 보류 S1 은 대상 아님(Q6).
            const same = sameGroupReviews(reviews.filter(review => !closings.includes(review.reviewId)), outcome.groups);
            reviewIdUsed = same.length ? same[0].reviewId : id;
            si2Refresh = same.length ? { target: same[0], superseded: same.slice(1) } : null;
            const body = identityBodyOf(op, outcome.groups);
            if (si2Refresh) body.refreshedAt = typeof op.createdAt === 'string' ? op.createdAt : ''; // 결정적 값(재처리 같은 세대) — 갱신한 요청 시각
            identityPlan = planIdentityGeneration({ all, draft, op, h, reviewId: reviewIdUsed, body });
            if (!identityPlan.ok) return identityRejected();
          }
        } else if (observation.mode === 'apply') outcome = applyImport(draft, op, seq, provenance); // 이전 형식(①) — 기존 계약 경로 그대로
        else if (observation.mode === 'unchanged') {
          // B④(Q5): 관측 필드만 전진하고 기존 생성 기록은 보존 — B④-R2: 복원 증거도 함께 보존(지우면 다음 삭제 기록의 계보가 끊김)
          if (observation.advance) for (const item of draft.items) if (item.source === op.mall && !ignoreIds.has(item.id)) item.provenance = { ...clone(provenance), ...lifecycleOf(item.provenance) };
          outcome = { conflicts: [], added: 0, skipped: 0 };
        } else {
          const all = (await S.get(null)) || {};
          const body = {
            mall: op.mall, reason: 'observation-out-of-order', createdAt: typeof op.createdAt === 'string' ? op.createdAt : '',
            incoming: (op.items || []).map((item, index) => U().normalizeItem({ ...item, id: item?.id || 'incoming-' + index })),
            candidates: draft.items.filter(item => item.source === op.mall).map(item => ({ itemId: item.id, current: clone(item), currentRev: revOf(draft, item.id) }))
          };
          identityPlan = planIdentityGeneration({ all, draft, op, h, reviewId: id, body });
          if (!identityPlan.ok) return identityRejected();
          outcome = { conflicts: [], added: 0, skipped: 0 };
        }
      }
      else if (op.type === 'patch') outcome = applyPatch(draft, op, seq);
      else if (op.type === 'legacy-apply' || op.type === 'legacy-ack') {
        // B①-R3(R3-1) 정책 ④ 폐기, B①-R4(R4-1) 수동 종결(legacy-ack) 폐기 — 분류·확인·표식과 무관하게 확정 거부, 데이터·표식 무변경
        return terminal({ status: 'invalid', error: LEGACY_UNSUPPORTED.invalid, code: LEGACY_UNSUPPORTED.code, recoveryNeeded: true, legacyReview: true, requestId: id });
      } else if (op.type === 'restore-backup') {
        const restored = await applyRestoreBackup(draft, op, seq);
        if (restored.terminal) return terminal(restored.terminal);
        outcome = restored.outcome;
      } else {
        const recordKey = CONFLICT_PREFIX + op.conflictId;
        const gotRecord = await S.get(recordKey);
        const present = U().hasKey(gotRecord, recordKey);
        record = gotRecord[recordKey];
        ensureOpen(draft, context);
        if (draft.openLegacyReviews?.[op.conflictId]) {
          // 검토 격리된 P1-R2 기록(정책 ②). B①-R(B1-N1): 상세 기록(draftConflictReview)이 없으면 어떤 선택(current 포함)도
          //  적용하지 않는다 — 일반 충돌의 상세 누락(R12)과 같이 missing-conflict·recoveryNeeded, 열린 표식·Q1 차단 유지, 데이터 무변경.
          //  B①-R4(R4-1): 분류는 거부 사유 코드 선택에만 — 정합 형태가 아니면 missing-conflict, 정합 형태여도 legacy-unsupported. 둘 다 recoveryNeeded, 적용·해결 없음.
          const cls = await classifyLegacy(draft, op.conflictId);
          if (cls.state !== 'consistent') {
            // B①-R2(N5): 응답이 유실돼도 회수할 수 있게 종결 결과로 영속(invalid + missing-conflict). 표식·데이터는 그대로.
            return terminal({ status: 'missing-conflict', recoveryNeeded: true, legacyReview: true, legacyState: cls.state, code: 'missing-conflict', requestId: id }, 'invalid');
          }
          return terminal({ status: 'invalid', error: LEGACY_UNSUPPORTED.invalid, code: LEGACY_UNSUPPORTED.code, recoveryNeeded: true, legacyReview: true, requestId: id });
        } else if (present && !U().isRegularConflictRecord(record, op.conflictId)) {
          // B①-R6(I5·I7, D05·D-3): 정상 일반 충돌 기록이 아닌 원본(P1-R2·판별 불능·손상) — 열림 여부·해결 증거와 무관하게
          //  원본은 그대로 두고 구형 사본+표식을 종결 기록과 같은 set 으로 쓴 뒤 확정 거부(recoveryNeeded, Q1 유지).
          const batch = {};
          isolateLegacy(draft, op.conflictId, record, (await S.get(null)) || {}, batch);
          return terminal({ status: 'invalid', error: LEGACY_UNSUPPORTED.invalid, code: LEGACY_UNSUPPORTED.code, recoveryNeeded: true, legacyReview: true, requestId: id }, undefined, batch);
        } else {
          if (!draft.openConflicts[op.conflictId]) {
            // P1-R5: 열린 충돌이 아니면 해결을 적용하지 않는다(과거 선택값 재적용 금지).
            //  해결 증거가 있으면 이미 해결된 것, 없으면 해결 여부 불명 → 기록은 검토 대상으로 격리(데이터 변경 없음).
            // HEAD H-SP-1(M-HSP1-1): 기록이 없으면 종결 기록(terminal — draft set 성공 뒤 pending 정리)만 권위 — 그 전에 pending 을 지우지 않는다.
            //  해결 증거 있음·기록 있음(격리) 분기는 이 요청의 완료 기록이 없어 A2 writer(blocker)·DEL 후속 범위 — 기존 동작(선삭제) 유지, 잔여로 기록.
            // H-SP-1 잔여: 이 요청의 권위 있는 종결 기록(invalid + missing-conflict, 기존 코드)을 draft set 으로 먼저 쓰고 그 뒤에만 pending 정리.
            //  응답(already-resolved·rejected not-open)은 기존과 같다. 응답 유실 회수는 종결 기록(missing-conflict) 기준.
            const notOpenTerminal = async () => {
              recordTerminal(draft, op, h, { status: 'missing-conflict', code: 'missing-conflict', requestId: id }, context, 'invalid');
              await S.set({ [KEY]: draft });
              await removeProcessedPending(op, processedDigest, processedCopy);
            };
            if (resolvedEvidence(draft, op.conflictId)) {
              await notOpenTerminal();
              if (present) await safeRemove(recordKey); // 여기 오는 기록은 정상 일반 충돌 기록뿐(위 분기)
              return { status: 'already-resolved', requestId: id, draft };
            }
            if (present) {
              await isolateForReview(op.conflictId, record, '해결 여부를 확인할 수 없는 과거 충돌 기록에 대한 해결 요청');
              await notOpenTerminal();
              return { status: 'rejected', kind: 'not-open', reason: '해결 여부를 확인할 수 없는 과거 충돌이라 적용하지 않고 검토 대상으로 보관했습니다.', requestId: id, draft };
            }
            return terminal({ status: 'missing-conflict', code: 'missing-conflict', requestId: id }, 'invalid');
          }
          if (!present) {
            // 열린 충돌인데 상세 기록이 없음(R12) → 해결 성공을 추정하지 않고 열린 표식도 지우지 않는다.
            //  B①-R2(N5): 종결 결과로 영속(invalid + missing-conflict) — 응답 유실 뒤에도 회수 가능.
            return terminal({ status: 'missing-conflict', recoveryNeeded: true, code: 'missing-conflict', requestId: id }, 'invalid');
          }
          {
            // (P1-R2·판별 불능 기록은 위 분기에서 격리·거부됨 — 여기는 정상 일반 충돌 기록)
            record = await ensureGen(op.conflictId, record);
            const s2Index = record.opType === 'import' ? openImportS2(draft, (await S.get(null)) || {}) : null; // S2-SI2 최신성 판정
            outcome = applyResolve(draft, op, record, seq, s2Index);
            if (outcome.stale) {
              if (outcome.refreshed) {
                const refreshed = outcome.refreshed;
                if (record.gen !== undefined) {
                  try { refreshed.gen = await genOf(refreshed); } catch (error) { if (!error?.canonCode) throw error; delete refreshed.gen; }
                }
                await S.set({ [CONFLICT_PREFIX + op.conflictId]: refreshed });
              }
              return terminal({ status: 'stale', code: 'stale-version', requestId: id });
            }
          }
        }
        if (outcome.invalid) return terminal({ status: 'invalid', error: outcome.invalid, code: outcome.code, requestId: id });
      }
      // S2-SI2: 같은 품목의 열린 가져오기 S2 가 있으면 그 기록을 그 자리에서 갱신(새 기록 없음) — 갱신 기록은 아래 선기록(extra, phase1 표지)과 같은 set
      let s2Refresh = null;
      if (s2Index && s2Index.size && Array.isArray(outcome.conflicts) && outcome.conflicts.length) {
        s2Refresh = await refreshS2(s2Index, outcome.conflicts, op);
        outcome.conflicts = s2Refresh.fresh;
        if (!s2Refresh.refreshed.length) s2Refresh = null;
      }
      const conflicts = outcome.conflicts || [];
      const conflictKey = conflicts.length ? CONFLICT_PREFIX + id : null;
      // B①-R5(§14-7-11 R5-2): 새 충돌 기록 키(draftConflict:<requestId>) 점유 판정 — 조정자 단일 작성자 직렬화(enqueue) 안에서
      //  확인과 쓰기 사이에 다른 쓰기가 끼지 않는다. 구형 검토 표식·열린/해결된 같은 id·이 요청 자신이 쓴 것이 아닌 기존 기록이 있으면
      //  덮어쓰지 않고 확정 거부(요청 원문은 격리 기록에 보존). 같은 요청의 선기록 뒤 중단 재처리(자기 기록)는 그대로 다시 쓴다.
      //  B①-R6(§14-7-13 I1·I3·I4, D-1 (c)): 키 존재는 값과 무관(own-property). 기존 키가 있으면 1단계 표지 재처리 확인(정상 기록 + 표식 없음 +
      //  대기 원문의 phase1 표지가 그 원문 hv:2 와 일치 + 다시 계산한 기록 canonical 일치)이 모두 맞을 때만 키를 다시 쓰지 않고 2단계로 진행.
      //  표지가 없거나 손상·불일치·확인 불가면 안전 거부(원문은 격리 보관).
      let created = null;
      let reuseExisting = false;
      if (conflictKey) {
        created = { id, createdAt: op.createdAt || now(), source: op.source || '', requestId: id, opType: op.type, items: conflicts, v: 2, createdSeq: seq, metaSchema: 1 };
        // P2-2 B①: 새 충돌 기록은 세대(gen = gen0)를 갖는다. 계산할 수 없으면(도메인 밖 값) 세대 없이 기존 형식으로 남긴다.
        try { created.gen = await genOf(created); created.gen0 = created.gen; }
        catch (error) { if (!error?.canonCode) throw error; delete created.v; }
        const got = await S.get(conflictKey);
        const occupiedByMarker = Boolean(draft.openLegacyReviews?.[id] || draft.openConflicts?.[id] || draft.resolved?.[id]);
        if (!occupiedByMarker && U().hasKey(got, conflictKey)) reuseExisting = await phase1Matches(op, h, got[conflictKey], created);
        if (occupiedByMarker || (U().hasKey(got, conflictKey) && !reuseExisting)) {
          const reason = U().TERMINAL_TEXT.conflictKeyOccupied;
          await quarantineOnce(op, 'conflict-key-occupied', reason);
          const fresh = await readDraft(); // 적용 계산으로 바뀐 메모리 draft 는 버린다(효과 없음)
          recordTerminal(fresh, op, h, { status: 'rejected', kind: 'conflict-key-occupied', reason, code: 'conflict-key-occupied', requestId: id }, context);
          await S.set({ [KEY]: fresh });
          await removeProcessedPending(op, processedDigest, processedCopy);
          return { ...fresh.opResults[id], draft: fresh };
        }
      }
      // 1) 충돌 기록·백업을 먼저 쓴다(충돌 키는 요청별로 고정, 백업은 덮어쓰지 않음)
      const extra = {};
      if (conflictKey && !reuseExisting) {
        // D-1 (c): 충돌 기록과 1단계 표지(대기 요청 키의 phase1 = 이 원문의 hv:2)를 같은 set 으로 쓴다 — 함께 반영되거나 함께 없다.
        //  phase1 은 요청 내용 hash 입력(opContent)에 들어가지 않는다. 처리 뒤 요청 키를 지우면 표지도 함께 사라진다.
        extra[conflictKey] = created;
        extra[opKey] = { ...op, phase1: { hv: HV, h } };
      } // I4: 표지로 재처리가 확인되면 같은 충돌 키를 다시 쓰지 않는다
      // B②(§14-7-15): 백업은 결정적 키 하나 — 백업과 phase1 표지를 같은 set 으로(함께 반영되거나 함께 없다).
      //  키가 이미 있으면(값과 무관) 정상 백업 + 대기 원문 phase1 일치 + 다시 만든 백업 canonical 일치일 때만 다시 쓰지 않고 재사용,
      //  그 밖은 덮어쓰지 않고 확정 거부(backup-key-occupied, 원문 격리 보관, 효과 없음).
      let backupKey = null;
      if (outcome.backup) {
        backupKey = `${BACKUP_PREFIX}${op.conflictId}:${id}`;
        const got = await S.get(backupKey);
        if (U().hasKey(got, backupKey)) {
          const reuse = U().isRegularBackup(got[backupKey], op.conflictId, id) && U().sameCanonical(got[backupKey], outcome.backup) && await pendingPhase1Ok(op, h);
          if (!reuse) {
            const reason = U().TERMINAL_TEXT.backupKeyOccupied;
            await quarantineOnce(op, 'backup-key-occupied', reason);
            const fresh = await readDraft(); // 적용 계산으로 바뀐 메모리 draft 는 버린다(효과 없음)
            recordTerminal(fresh, op, h, { status: 'rejected', kind: 'backup-key-occupied', reason, code: 'backup-key-occupied', requestId: id }, context);
            await S.set({ [KEY]: fresh });
            await removeProcessedPending(op, processedDigest, processedCopy);
            return { ...fresh.opResults[id], draft: fresh };
          }
        } else {
          extra[backupKey] = outcome.backup;
          extra[opKey] = { ...op, phase1: { hv: HV, h } };
        }
      }
      if (identityPlan?.ok) Object.assign(extra, identityPlan.writes); // B③: 보류 S1 상세 + 대기 원문 phase1 (재처리 재사용이면 비어 있음)
      if (s2Refresh) { Object.assign(extra, s2Refresh.writes); extra[opKey] = { ...op, phase1: { hv: HV, h } }; } // S2-SI2 갱신 기록 + phase1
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
        if (draft.openLegacyReviews) delete draft.openLegacyReviews[op.conflictId];
      }
      if (op.type === 'import') {
        // B③(§14-7-18): clockMark·보류 S1 포인터·결과 표시를 효과·완료 기록과 같은 draft set 으로
        draft.clockMark = clockMarkNext;
        if (observation.mode === 'unchanged') result.unchanged = true;
        if (observation.mode === 's3') result.importStatus = 'incomplete';
        // P2-2d3 d3-1(§14-7-26 15절): 같은 쇼핑몰의 완전 판독(⑥) 요청이 적용(apply)·변경 없음(unchanged)으로 처리되면 S3 해제(hold 는 해제 안 함)
        if (importForm?.form === 'new' && !importForm.s3 && (observation.mode === 'apply' || observation.mode === 'unchanged') && U().isPlainObject(draft.importStatus) && U().hasKey(draft.importStatus, op.mall)) {
          const { [op.mall]: cleared, ...rest } = draft.importStatus;
          draft.importStatus = rest;
        }
        if (observation.mode === 'hold') {
          draft.openIdentityReviews = { ...(U().isPlainObject(draft.openIdentityReviews) ? draft.openIdentityReviews : {}), [id]: identityPlan.pointer };
          result.observation = 'out-of-order';
          result.reviewId = id;
        } else if (closings.length || identityPlan?.ok) {
          const pointers = { ...(U().isPlainObject(draft.openIdentityReviews) ? draft.openIdentityReviews : {}) };
          const supersededIds = si2Refresh ? si2Refresh.superseded.map(review => review.reviewId) : [];
          if (closings.length || supersededIds.length) {
            // SI4: 닫는 review 증거 identityResolved{how:'obsolete'}, SI2 중복 제거: {how:'superseded'} — 컨테이너가 손상이면 닫지 않는다(증거 없이 닫지 않음)
            const resolvedContainer = draft.identityResolved;
            if (resolvedContainer === undefined || resolvedContainer === null || U().isPlainObject(resolvedContainer)) {
              const evidence = { ...(U().isPlainObject(resolvedContainer) ? resolvedContainer : {}) };
              for (const reviewId of closings) { delete pointers[reviewId]; evidence[reviewId] = { how: 'obsolete', seq, requestId: id }; }
              for (const reviewId of supersededIds) { delete pointers[reviewId]; evidence[reviewId] = { how: 'superseded', seq, requestId: id }; }
              draft.identityResolved = evidence;
            } else if (si2Refresh) si2Refresh.superseded = []; // 닫지 못한 중복 review 는 열린 채 둔다(상세도 정리하지 않음)
          }
          draft.openIdentityReviews = pointers;
        }
        if (identityPlan?.ok && observation.mode !== 'hold') {
          // P2-2d3 1차: 품목 대응 S1 포인터(B② 형식)는 효과·완료 기록과 같은 draft set(SI1). SI2 면 기존 reviewId 의 포인터를 새 세대로 바꾼다.
          //  Codex M-D3P1-2: 결과 표지 reviewId·held(S1 에만 둔 새 품목 수)·updated(대응 갱신 수) — 팝업이 저장 성공만으로 표시하지 않게(utils.resultDetails 가 같은 규칙으로 투영).
          //  reviewId 표지는 "이 요청이 대응 S1 을 만들거나 갱신함"(결과 상세 규칙상 요청 id) — 실제 review 는 SI2 면 기존 reviewId.
          draft.openIdentityReviews = { ...(U().isPlainObject(draft.openIdentityReviews) ? draft.openIdentityReviews : {}), [reviewIdUsed || id]: identityPlan.pointer };
          result.reviewId = id;
          result.held = outcome.held ?? 0;
          result.updated = outcome.updated ?? 0;
        }
      }
      if (op.replacesUnverifiable !== undefined) releaseByReplacement(draft, op); // 해제 A — applied 와 같은 draft set
      recordDone(draft, op, result, op.type === 'resolve' ? { c: op.conflictId, ...(backupKey ? { b: backupKey } : {}) } : observation?.mode === 's3' ? { q: seq, f: { m: op.mall, k: 'incomplete' } } : {}, h); // P-8 조건 ②(V24:60): S3 실패 done 의 q·f 결속
      prune(draft, protectedOpsOf(context), context.conflictIds);
      await S.set({ [KEY]: draft });
      // 계획 B: S2 해결·편집기 저장이 S2 를 만든 경우도 다시 읽어 완료 기록·표식·바뀐 품목이 저장된 것을 확인한 뒤에만 성공(아니면 pending·충돌 기록 보존, 다음 회차 재처리)
      if ((op.type === 'resolve' && outcome.s2 && !outcome.discard) || (op.type === 'patch' && conflicts.some(entry => entry?.kind === 'import-update')) || s2Refresh) {
        const back = await a2Readback();
        const doneBack = U().isPlainObject(back) && U().isPlainObject(back.done) ? U().strictDoneStatus(back.done[id], h) : null;
        const openBack = U().isPlainObject(back) && U().isPlainObject(back.openConflicts) ? back.openConflicts : {};
        const touchedIds = s2Refresh ? s2Refresh.refreshed.map(entry => entry.itemId) : op.type === 'patch' ? conflicts.map(entry => entry.itemId) : (outcome.backup?.conflict?.items || []).map(entry => entry.itemId);
        const itemsOk = U().isPlainObject(back) && Array.isArray(back.items) && touchedIds.every(itemId => {
          const mine = draft.items.find(item => item.id === itemId);
          const theirs = back.items.find(item => U().isPlainObject(item) && item.id === itemId);
          return mine === undefined ? theirs === undefined : theirs !== undefined && a2Same(theirs, mine);
        });
        const marksOk = s2Refresh ? s2Refresh.refreshed.every(entry => U().hasKey(openBack, entry.conflictId)) && (!conflictKey || U().hasKey(openBack, id))
          : op.type === 'patch' ? U().hasKey(openBack, id)
          : !U().hasKey(openBack, op.conflictId) && U().isPlainObject(back?.resolved) && back.resolved[op.conflictId]?.r === id;
        if (!doneBack || doneBack.status !== 'applied' || !itemsOk || !marksOk) return { status: 'error', requestOnly: true, error: S2_SAVE_FAIL, requestId: id };
      }
      if (op.type === 'resolve' && outcome.discard) {
        // 삭제된 품목의 S2 닫기(discard): 다시 읽어 완료 기록·표식 제거·해결 증거가 저장된 것을 확인한 뒤에만 성공 — 아니면 pending·충돌 기록을 남기고
        //  성공으로 응답하지 않는다(다음 회차 재처리 — 백업은 phase1 표지로 재사용, 효과 1회).
        const back = await a2Readback();
        const doneBack = U().isPlainObject(back) && U().isPlainObject(back.done) ? U().strictDoneStatus(back.done[id], h) : null;
        if (!U().isPlainObject(back) || !doneBack || doneBack.status !== 'applied' || (U().isPlainObject(back.openConflicts) && U().hasKey(back.openConflicts, op.conflictId))
          || !U().isPlainObject(back.resolved) || back.resolved[op.conflictId]?.r !== id) return { status: 'error', requestOnly: true, error: S2_DISCARD_FAIL, requestId: id };
      }
      // 3) 정리 (실패해도 다음 처리 때 다시 정리, 완료 기록은 I2 로 보호)
      if (op.type === 'resolve') await safeRemove(CONFLICT_PREFIX + op.conflictId);
      if (si2Refresh && identityPlan?.ok) {
        // SI2·SI8: 포인터가 새 세대로 저장된 것을 다시 읽어 확인한 뒤에만 옛 세대·superseded 상세를 지운다(실패·불일치면 남김 — SI7(a) 다음 회차 정리).
        try {
          const back = await readDraft();
          const pointers = U().isPlainObject(back.openIdentityReviews) ? back.openIdentityReviews : {};
          if (pointers[reviewIdUsed]?.gen === identityPlan.gen) {
            if (si2Refresh.target.detailKey !== identityPlan.key) await safeRemove(si2Refresh.target.detailKey);
            for (const review of si2Refresh.superseded) if (!U().hasKey(pointers, review.reviewId)) await safeRemove(review.detailKey);
          }
        } catch (error) {
          safeLog('warn', 'S1 옛 세대 상세 정리 보류', error, id); // 커밋 뒤 정리 실패는 결과를 바꾸지 않는다(다음 회차 SI7 정리)
        }
      }
      await removeProcessedPending(op, processedDigest, processedCopy);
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
            safeLog('error', '요청 격리', error, op.requestId); // M1-B LG-2
            try {
              // H-SP-1 잔여: 멱등 격리 + pending 보존(회차마다 새 격리 기록 없음)
              const kept = await quarantineIdempotent(op, 'error', reason);
              if (!kept.ok) return { status: 'error', requestOnly: true, error: QUARANTINE_FAIL, requestId: op.requestId };
              return { status: 'rejected', kind: 'error', reason, requestId: op.requestId };
            } catch (quarantineError) {
              error = quarantineError;
            }
          }
          if (attempt >= RETRY_DELAYS.length) {
            safeLog('error', '저장 요청 적용 실패(저장소 오류)', error, op.requestId); // M1-B LG-1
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
        safeLog('warn', '대기 상태 기록 실패', error); // M1-B LG-5
      }
    }
    const safeErrorInfo = logSafeErrorInfo;
    // HS-1·M1-B: 로그 실패(logger 메서드 getter·Proxy trap·함수 아닌 메서드·호출 예외)는 처리 흐름·요청 결과에 영향을 주지 않는다.
    //  인자 순서: 문구, ...context, 오류 message(error 가 undefined 가 아니면). stack 은 읽지도 기록하지도 않는다.
    //  context(외부에서 온 값일 수 있음: requestId 등)는 primitive 문자열만 그대로, 그 밖은 고정 문구(logSafeContext).
    function writeLog(level, args) {
      try {
        const write = logger?.[level];
        if (typeof write === 'function') write.call(logger, ...args);
      } catch (ignored) { /* 로그 실패 무시 */ }
    }
    function safeLog(level, text, error, ...context) {
      writeLog(level, [`[에듀파인 품의 도우미] ${text}`, ...context.map(logSafeContext), ...(error === undefined ? [] : [safeErrorInfo(error)])]);
    }
    // M1-B(L-M1B-1): 코드가 직접 만든 문자열 배열 전용 경로. 외부 배열은 이 함수로 넘기지 않는다 —
    //  호출부는 trustedList 가 이 함수 안에서 새로 만든 배열(Object.keys(...).filter(...) 처럼 문자열만 담는 생성 결과)임을 보장해야 한다.
    function safeLogTrustedList(level, text, trustedList) {
      writeLog(level, [`[에듀파인 품의 도우미] ${text}`, trustedList]);
    }
    // HS-1: 재시도 예약(worker 생존 중 best-effort, 영속 아님). worker 당 타이머는 최대 1개.
    //  write: 기존과 같이 항상 교체. read: 예약이 이미 있으면(read·write 무관) 덮지·늘리지 않는다.
    function armLater(reason) {
      laterReason = reason;
      laterTimer = setTimeout(() => {
        laterTimer = null;
        laterReason = null;
        processPending().catch(error => safeLog('error', '재시도 처리 실패', error));
      }, LATER_RETRY);
    }
    function scheduleLater(reason) {
      if (reason === 'write') {
        clearTimeout(laterTimer);
        laterTimer = null;
        laterReason = null;
        armLater('write');
        return;
      }
      if (laterTimer !== null) return;
      armLater('read');
    }
    // 정상 회차가 끝나면 read 예약만 취소한다(write 예약은 기존 동작대로 둔다).
    function cancelReadLater() {
      if (laterReason !== 'read') return;
      clearTimeout(laterTimer);
      laterTimer = null;
      laterReason = null;
    }
    // HS-1 로그 빈도: 실패 시작 1회 error, 반복은 누적 2·4·8… 번째만 warn, 회복 1회 warn.
    function noteReadFailure(error) {
      readFailCount++;
      if (!readFailing) {
        readFailing = true;
        safeLog('error', '저장소 읽기 실패 — 대기 요청 처리 보류(원문 보존), 백그라운드 실행 중 5초 뒤 다시 시도', error);
      } else if ((readFailCount & (readFailCount - 1)) === 0) {
        safeLog('warn', `저장소 읽기 실패 계속(누적 ${readFailCount}회)`, error);
      }
    }
    function noteReadRecovered() {
      if (!readFailing) return;
      safeLog('warn', `저장소 읽기 회복(실패 누적 ${readFailCount}회)`);
      readFailing = false;
      readFailCount = 0;
    }
    const READ_FAIL_REASON = '저장소를 읽지 못해 저장 대기 요청을 처리하지 못했습니다. 대기 중인 요청은 지우지 않고 보관되어 있으며, 백그라운드가 실행 중인 동안 5초마다 다시 시도합니다.';
    // 남아 있는 요청을 생성 시각 순으로 적용한다.
    //  - 저장소 오류(용량 부족·일시 오류)로 적용하지 못하면 뒤 요청을 진행하지 않고 멈춘다(무결성 우선).
    //    원인과 대기 건수를 draftQueueStatus 에 남기고 5초 뒤 다시 시도한다.
    //  - 요청 자체의 영구 오류는 그 요청만 격리하고 계속 진행한다.
    function processPending() {
      return enqueue(async () => {
        let all;
        try { all = (await S.get(null)) || {}; } catch (error) {
          // HS-1: 전체 읽기 실패 — 상태 key 외 쓰기 0, 요청 원문 보존, 성공 판정 없음. 예약을 상태 기록보다 먼저 둔다
          //  (상태 기록이 끝나지 않으면 enqueue 가 멈춰 재시도 회차도 실행되지 않는다 — STORE-IO 과제, 보장 범위 밖).
          noteReadFailure(error);
          scheduleLater('read');
          await writeStatus({ state: 'blocked', kind: 'storage-read', at: now(), reason: READ_FAIL_REASON });
          return {};
        }
        noteReadRecovered();
        if (!lastStatus && all[QUEUE_STATUS_KEY]) lastStatus = all[QUEUE_STATUS_KEY];
        const byTime = (a, b) => (requestTime(a) - requestTime(b)) || String(a.requestId).localeCompare(String(b.requestId));
        // H-D-1(cond3 문구 1·5, m4 §6-8): raw value 가 평범한 객체이고 type 이 승인된 recovery 4종이면 dispatcher 후보로 먼저 분리한다.
        //  실제 열거한 key 가 정확히 'draftOp:' + requestId(비어 있지 않은 문자열)일 때만 처리하고, 결속 실패 원소는 어느 경로에도 넣지 않고 보존한다.
        const isRecoveryEntry = value => U().isPlainObject(value) && typeof value.type === 'string' && P8_DISPATCH_OPS.includes(value.type);
        const recoveryEntries = Object.entries(all).filter(([key, value]) => key.startsWith(OP_PREFIX) && isRecoveryEntry(value));
        const dispatchOps = recoveryEntries
          .filter(([key, value]) => typeof value.requestId === 'string' && value.requestId !== '' && key === OP_PREFIX + value.requestId)
          .map(([, value]) => value)
          .sort(byTime);
        let ops = Object.entries(all)
          .filter(([key, value]) => key.startsWith(OP_PREFIX) && value && value.requestId && !isRecoveryEntry(value))
          .map(([, value]) => value)
          .sort(byTime);
        // prune 보호(I2)용 대기 id: 결속 실패 복구 원소의 requestId 도 기존처럼 보호에 넣는다
        let pendingIdList = [...dispatchOps, ...ops, ...recoveryEntries.map(([, value]) => value).filter(value => value.requestId)].map(op => op.requestId);
        // B①-R6(D-2): 열린 목록 컨테이너가 손상(평범한 객체 아님)이면 이 회차에 어떤 쓰기도 하지 않는다 — 원값 보존, 대기열 blocked.
        let rawDraft = all[KEY];
        //  B②(§14-7-15): openIdentityReviews(S1 포인터 목록) 손상도 같은 규칙(orphan 정리 포함 쓰기 없음).
        //  P2-2d3 d3-1(§14-7-26 5절, C39): importStatus(쇼핑몰별 S3 상태) 손상도 같은 규칙.
        const corrupt = U().isPlainObject(rawDraft) ? ['openConflicts', 'openLegacyReviews', 'openIdentityReviews', 'importStatus'].filter(field => rawDraft[field] !== undefined && rawDraft[field] !== null && !U().isPlainObject(rawDraft[field])) : [];
        if (U().isPlainObject(rawDraft) && U().isCorruptTombstoneContainer(rawDraft.metaTombstone)) corrupt.push('metaTombstone'); // B④(§14-7-21 §9)
        // H-D-1(cond3 문구 1·5, Codex c03fa6b 지적): recovery-only dispatcher 는 손상 여부와 무관하게 이 회차의 최상단에서 실행한다 —
        //  일반 cleanup(cleanupOrphanIdentity)·migrate·ensureOpen·충돌 정리·이관 쓰기·격리 이동보다 먼저, 최신 raw snapshot 기준(dispatchRecoveryRaw).
        const results = {};
        let recoveryLeft = 0;
        if (dispatchOps.length) {
          const context = {
            pendingIds: new Set(pendingIdList),
            conflictIds: new Set(Object.keys(all).filter(key => key.startsWith(CONFLICT_PREFIX)).map(key => key.slice(CONFLICT_PREFIX.length)))
          };
          activeContext = context;
          try {
            for (const op of dispatchOps) {
              const result = await dispatchRecoveryRaw(op, context);
              results[op.requestId] = result;
              rememberResult(op.requestId, result);
              if (result.status === 'error') recoveryLeft++;
              // 문구 6: 복구 op 성공 뒤 최신 snapshot 에서 승인된 이동만(이동기는 원본 draft 에 importStatus·격리 컨테이너만 덮는다)
              if (result.status === 'applied') await moveInvalidStatus();
            }
          } finally {
            activeContext = null;
          }
        }
        if (corrupt.length) {
          // 일반 요청은 지금처럼 모두 보류(무관 손상 byte 보존)
          const left = ops.length + recoveryLeft;
          await writeStatus({ state: 'blocked', kind: 'corrupt-container', pending: left, at: now(), reason: `저장 상태 목록(${corrupt.join(', ')})이 손상되어 저장을 멈췄습니다. 손상된 값은 그대로 보존되며 대기 중인 요청도 보관되어 있습니다(복구 필요).` });
          return results;
        }
        if (dispatchOps.length) {
          // 복구 op 가 저장소를 바꿨을 수 있으므로 최신 snapshot 으로 일반 회차를 다시 시작한다(일반 요청만 — 복구 op 는 이미 처리).
          try { all = (await S.get(null)) || {}; } catch (error) { noteReadFailure(error); scheduleLater('read'); return results; }
          ops = Object.entries(all)
            .filter(([key, value]) => key.startsWith(OP_PREFIX) && value && value.requestId && !isRecoveryEntry(value))
            .map(([, value]) => value)
            .sort(byTime);
          pendingIdList = [...ops, ...Object.entries(all).filter(([key, value]) => key.startsWith(OP_PREFIX) && isRecoveryEntry(value)).map(([, value]) => value).filter(value => value.requestId)].map(op => op.requestId);
          rawDraft = all[KEY];
        }
        const context = {
          pendingIds: new Set(pendingIdList),
          conflictIds: new Set(Object.keys(all).filter(key => key.startsWith(CONFLICT_PREFIX)).map(key => key.slice(CONFLICT_PREFIX.length)))
        };
        // B①-R6(D-3): 정상 일반 충돌 기록이 아닌 키(P1-R2·판별 불능·손상 — 값이 falsy 여도 키가 있으면 포함)
        context.irregularIds = new Set([...context.conflictIds].filter(conflictId => !U().isRegularConflictRecord(all[CONFLICT_PREFIX + conflictId], conflictId)));
        activeContext = context;
        // B②(§14-7-15): orphan S1 상세 정리 — 요청 적용 전에, 이 회차 시작 시점의 저장소 스냅샷 기준(대기 중 생성 요청의 상세는 보존).
        await cleanupOrphanIdentity(all, context.pendingIds);
        // P1-R5 충돌 키 분류(I6~I8): 열린 충돌은 유지, 해결 증거가 있으면 정리, 생성 요청이 대기 중이면 유지,
        // 그 밖(해결 여부를 증명할 수 없음)은 데이터 변경 없이 검토 대상으로 격리한다.
        const draftNow = migrate(all[KEY]);
        // 이전 데이터(열린 목록 없음)는 메모리에서만 계산한다. 다음 요청 적용 때 같은 draft 쓰기로 저장된다.
        ensureOpen(draftNow, context);
        // P1-R6(R12): 열린 표식은 있는데 상세 기록이 없는 충돌 — 표식을 지우거나 해결하지 않고 알리기만 한다
        // (편집기는 이를 미해결·복구 필요로 표시하고 Excel 을 막는다). 생성 요청이 대기 중이면 곧 기록된다.
        const missingRecords = Object.keys(draftNow.openConflicts).filter(conflictId => !U().hasKey(all, CONFLICT_PREFIX + conflictId) && !context.pendingIds.has(conflictId));
        if (missingRecords.length) safeLogTrustedList('warn', '상세 기록이 없는 열린 충돌(복구 필요)', missingRecords); // M1-B LG-6: missingRecords 는 바로 위 Object.keys(...).filter(...) 가 만든 새 문자열 배열(외부 배열 아님)
        for (const conflictId of [...context.conflictIds]) {
          if (draftNow.openLegacyReviews?.[conflictId]) continue; // B①-R4(R4-3 ①): 보존된 구형 원본 키 — 삭제·재격리하지 않는다
          if (context.irregularIds.has(conflictId)) continue; // B①-R6(I5·I12): 구형·판별 불능 원본은 해결 증거·대기 요청과 무관하게 아래에서 구형 격리
          if (draftNow.openConflicts[conflictId]) continue;
          if (resolvedEvidence(draftNow, conflictId)) { await safeRemove(CONFLICT_PREFIX + conflictId); continue; }
          if (context.pendingIds.has(conflictId)) continue;
          try {
            await isolateForReview(conflictId, all[CONFLICT_PREFIX + conflictId], '열린 충돌 목록에 없고 해결 증거도 보관 기간이 지나 해결 여부를 확인할 수 없는 과거 충돌 기록');
          } catch (error) { /* 저장소 오류: 다음 처리 때 다시 분류 */ }
        }
        // P2-2 B①(§14-3-13): 이관 — 열린 P1-R2 기록은 검토 격리(정책 ②), 열린 itemized 기록은 v:2·gen·gen0.
        //  B①-R4(R4-3): 구형 원본 draftConflict 키는 격리 뒤에도 지우지 않는다(검토 사본 + 표식 이동만).
        //  결정적이라 중간에 멈춰도 다음 처리에서 같은 결과로 이어진다. 저장소 오류는 다음 처리 때 다시 시도.
        //  B①-R6(I6·I7·I8): 표식 없는 구형·판별 불능 키는 열림 여부와 무관하게 사본+표식을 한 번의 set 으로(원본 무변경),
        //  표식 없이 legacy 사본만 남은 id 는 표식만 복구(사본 선택·추가 없음). 이미 표식이 있으면 쓰지 않는다.
        try {
          const batch = {};
          let changed = false;
          for (const conflictId of context.irregularIds) {
            if (draftNow.openLegacyReviews?.[conflictId]) continue;
            isolateLegacy(draftNow, conflictId, all[CONFLICT_PREFIX + conflictId], all, batch);
            changed = true;
          }
          for (const [key, entry] of Object.entries(all)) {
            if (!key.startsWith(REVIEW_PREFIX) || entry?.kind !== 'legacy-p1r2' || typeof entry.conflictId !== 'string' || !entry.conflictId) continue;
            if (draftNow.openLegacyReviews?.[entry.conflictId]) continue;
            draftNow.openLegacyReviews = draftNow.openLegacyReviews || {};
            draftNow.openLegacyReviews[entry.conflictId] = { t: requestTime({ requestId: entry.conflictId }), at: now() };
            changed = true;
          }
          for (const conflictId of [...context.conflictIds]) {
            if (draftNow.openLegacyReviews?.[conflictId] || !draftNow.openConflicts[conflictId] || context.irregularIds.has(conflictId)) continue;
            await ensureGen(conflictId, all[CONFLICT_PREFIX + conflictId]);
          }
          if (changed) await S.set({ ...batch, [KEY]: draftNow });
        } catch (error) {
          if (!error?.storageError) throw error;
        }
        // P-8 조건 ② D-β3: 요청 적용 전 격리 이동(위 이관 쓰기 뒤 — 최신 raw draft 기준). 실패해도 회차는 계속(import 만 gate).
        await moveInvalidStatus();
        let blocked = null;
        // H-D-1(cond3 문구 1·5): 손상 없는 회차에서도 승인된 복구 op 는 일반 요청보다 먼저, 같은 raw dispatcher(migrate·normalizeItem 없음,
        //  최신 raw snapshot copy-on-write, 대상 필드만 덮기)로 처리한다(Codex b21033c 지적 — 이전에는 정상 회차에서 applyOne 의 migrate draft 사용).
        const ordered = [...ops]; // 복구 op 는 회차 최상단 dispatcher 에서 이미 처리
        for (const [index, op] of ordered.entries()) {
          const result = await applyWithRetry(op, context);
          results[op.requestId] = result;
          rememberResult(op.requestId, result);
          // 문구 6: 복구 op 성공 뒤 최신 snapshot 에서 빈 slot 을 다시 계산해 승인된 이동만 수행
          if (P8_RECOVERY_OPS.includes(op.type) && result.status === 'applied') await moveInvalidStatus();
          // A2·H-SP-1: requestOnly 오류(그 요청만 효과 0 — 판독 불가·확인 필요 요청·격리 확인 실패)는 회차를 막지 않고 다음 요청을 계속 처리한다(cond3:48).
          //  저장소 오류만 회차 blocked·재시도 예약.
          if (result.status === 'error' && !result.requestOnly) {
            blocked = { result, pending: ordered.length - index };
            break;
          }
        }
        activeContext = null;
        if (blocked) {
          scheduleLater('write'); // HS-1: 공통 예약(기존과 같이 항상 교체, 예약 사유 기록·발화 rejection 처리)
          await writeStatus({
            state: 'blocked', kind: blocked.result.quota ? 'quota' : 'storage', pending: blocked.pending, at: now(),
            reason: blocked.result.quota
              ? `저장 공간이 부족해 목록을 저장하지 못했습니다(${blocked.result.error}). 대기 중인 요청은 보관되어 있으며 순서대로 다시 시도합니다.`
              : `저장소 오류로 목록을 저장하지 못했습니다(${blocked.result.error}). 대기 중인 요청은 보관되어 있으며 순서대로 다시 시도합니다.`
          });
        } else {
          cancelReadLater(); // HS-1: 정상 회차 — 남은 read 예약만 취소(write 예약은 기존 동작대로 둠)
        }
        if (!blocked && lastStatus?.state === 'blocked') {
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
          // H-SP-1 잔여: pending 이 보존되므로 같은 requestId 의 pending 이 이미 있으면 덮어쓰지 않는다 — 같은 원문이면 격리 사본만 정리(재시도),
          //  다른 원문이거나 비교할 수 없으면 둘 다 그대로 둔다(보존 pending 손실 금지).
          const pendingKey = OP_PREFIX + entry.op.requestId;
          if (U().hasKey(all, pendingKey)) {
            const current = rawDigest(all[pendingKey]);
            if (!current || current !== rawDigest(entry.op)) continue;
          } else await S.set({ [pendingKey]: entry.op });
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
      // HEAD N-2a: 종결(비-applied) 완료 기록도 requestId 만으로는 이 요청 내용의 결과인지 확인할 수 없으므로 귀속하지 않는다
      //  (opResults·done 어느 쪽 status 도 돌려주지 않음). 종결 결과 회수는 store 의 내용 결속 회수에 맡긴다.
      // HEAD N-1: 이 회차에 처리되지 않았고 recent 도 없으면(예: worker 재시작) 메시지에는 requestId 만 있어
      //  완료 기록이 "이 요청 내용"의 결과인지 확인할 수 없다. requestId 만으로 duplicate(성공)를 돌려주지 않고
      //  missing 으로 내려 요청자(store)가 보낸 내용 hash 로 저장된 결과를 회수하게 한다(store.recoverResult).
      return { status: 'missing', requestId };
    }
    return { processPending, process, requeue };
  }

  // P-8 조건 ②(V24 §2-3): prune 보호 집합 = 기존 보호(대기 요청 등) ∪ 유효 실패 원소·ack 의 requestId(최대 6)
  function protectedForPrune(draft, base) {
    const out = new Set(base ? [...base] : []);
    try { for (const id of U().p8.retainedFailureOps(draft)) out.add(id); } catch (error) { /* 판정 불가 → 기존 보호만 */ }
    return out;
  }
  root.DraftCoordinator = { protectedForPrune, create, migrate, requestTime, hashOp, hashOpV2, genOf, planIdentityGeneration, CLOCK_CONFIG,VARIANT_CAP, VARIANT_DIGEST_CAP, KEY, OP_PREFIX, CONFLICT_PREFIX, BACKUP_PREFIX, REJECTED_PREFIX, REVIEW_PREFIX, QUEUE_STATUS_KEY, MAX_DONE, logSafety: Object.freeze({ logSafeContext, logSafeErrorInfo }), n2aSafety: Object.freeze({ terminalDoneOf }) };
})(typeof self !== 'undefined' ? self : globalThis);
