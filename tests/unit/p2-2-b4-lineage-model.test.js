// P2-2 B④ 삭제 기록 계보 — 명세 기반 독립 참조 판정 모델과 실제 구현의 전수 비교 (B④-R3, 사용자 승인 2026-11-19)
// 참조 모델은 docs/storage-design.md §14-7-21 §2·§9·§12, §14-7-23(B4-N2), §14-7-24, B④-R3 규칙(B4R2-N1: 복원 증거는 직전 삭제 기록을 가리켜야 함 —
// §14-7-25 에 기록)만 근거로 이 파일 안에서 다시 작성했다. 제품의 판별 함수·조건식·탐색·직전 기록 선택 로직(HelperUtils.isTombstoneEntry·
// latestTombstoneOf·isCreationRecord·isRestorationRecord·isObservationProvenance·sameCanonical 등)은 참조 모델에서 쓰지 않는다.
// 제품 쪽은 비교 대상(B)으로만 호출한다. 탐색 범위 밖의 실제 데이터까지 검증했다고 주장하지 않는다(범위는 실행 로그 [B4-LINEAGE-MODEL] 에 기록).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadUtils } = require('./helpers/dom');
const { createStorage, openPopup, waitFor } = require('./helpers/editor-page');

// ---------------------------------------------------------------- 참조 모델(A) ----------------------------------------------------------------
const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isInt = Number.isInteger;
const sameKeySet = (object, keys) => { const own = Object.keys(object).sort(); const want = [...keys].sort(); return own.length === want.length && own.every((key, i) => key === want[i]); };
const stable = value => Array.isArray(value) ? `[${value.map(stable).join(',')}]`
  : isObj(value) ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}` : JSON.stringify(value);
// §12 삭제 기록 형식 표: v1 11키(읽기만), v2 = v1 + restoration 12키. 버전과 키 구성이 다르면 증거 아님.
const REF_V1 = ['itemBorn', 'deletedSeq', 'deletedBy', 'hadMeta', 'metaSchema', 'source', 'origin', 'extracted', 'group', 'creation', 'provenance'];
const REF_KEYS = { 1: REF_V1, 2: [...REF_V1, 'restoration'] };
// §2 표 deletedBy: (opType, cause) 세 쌍
const REF_CAUSE = { patch: 'editor-delete', import: 'import-replace', resolve: 'resolve-delete' };
// §4: 생성 기록 (opType, channel) 두 쌍 / §12 하위 객체: creation 5키
const REF_CHANNEL = { patch: 'editor-add', import: 'popup-import' };
const REF_CREATION_KEYS = ['requestId', 'opType', 'channel', 'createdSeq', 'metaSchema'];
// §12 복원 증거 5키
const REF_RESTORATION_KEYS = ['requestId', 'restoredSeq', 'fromItemBorn', 'fromDeletedSeq', 'metaSchema'];
// §2·§4 Q5 관측 provenance 7필드, §12: 부분집합·필수 4
const REF_OBS_KEYS = ['requestId', 'appliedSeq', 'extractedAt', 'clock', 'receivedAt', 'oh', 'ohv'];
const nonEmpty = value => typeof value === 'string' && value.length > 0;

function refCreationOk(c) { // §4·§12
  return isObj(c) && sameKeySet(c, REF_CREATION_KEYS) && nonEmpty(c.requestId) && REF_CHANNEL[c.opType] !== undefined
    && REF_CHANNEL[c.opType] === c.channel && isInt(c.createdSeq) && c.metaSchema === 1;
}
function refRestorationOk(r) { // §12 복원 증거
  return isObj(r) && sameKeySet(r, REF_RESTORATION_KEYS) && nonEmpty(r.requestId) && isInt(r.restoredSeq) && isInt(r.fromItemBorn) && isInt(r.fromDeletedSeq) && r.metaSchema === 1;
}
function refEntryOk(t) {
  if (!isObj(t) || !REF_KEYS[t.metaSchema] || !sameKeySet(t, REF_KEYS[t.metaSchema])) return false;                     // §12 형식 표
  if (!isInt(t.itemBorn) || t.itemBorn < 0 || !isInt(t.deletedSeq) || t.deletedSeq < 1) return false;                   // §2 표
  const by = t.deletedBy;                                                                                                 // §2 표·§12 deletedBy 3키
  if (!isObj(by) || !sameKeySet(by, ['requestId', 'opType', 'cause']) || !nonEmpty(by.requestId) || REF_CAUSE[by.opType] === undefined || REF_CAUSE[by.opType] !== by.cause) return false;
  if (typeof t.hadMeta !== 'boolean' || typeof t.source !== 'string') return false;                                      // §2 표
  for (const field of ['origin', 'extracted', 'group']) if (t[field] !== null && !isObj(t[field])) return false;         // §2 표
  if (t.creation !== null && !refCreationOk(t.creation)) return false;                                                   // §2 표·§4
  const restoration = t.metaSchema === 2 ? t.restoration : null;
  if (restoration !== null && !refRestorationOk(restoration)) return false;                                              // §12
  if (t.provenance !== null) {                                                                                            // §12 N3-b·L1
    const p = t.provenance;
    if (!isObj(p) || !Object.keys(p).every(key => REF_OBS_KEYS.includes(key)) || !nonEmpty(p.requestId) || !isInt(p.appliedSeq)
      || !['trusted', 'untrusted', 'unknown'].includes(p.clock) || typeof p.receivedAt !== 'string') return false;
    if (!(p.appliedSeq >= 1 && p.appliedSeq < t.deletedSeq)) return false;
  }
  if (t.hadMeta !== (t.origin !== null || t.extracted !== null || t.group !== null)) return false;                       // §14-7-23 B4-N2 (A)
  if (!(t.itemBorn < t.deletedSeq)) return false;                                                                         // §14-7-23 B4-N2 (C)
  // §12 경우별 판정(Q3·Q5): D 모순, C createdSeq = itemBorn, A restoredSeq = itemBorn·createdSeq ≤ fromItemBorn < fromDeletedSeq < restoredSeq
  if (t.creation === null) return restoration === null;
  if (restoration === null) return t.creation.createdSeq === t.itemBorn;
  return restoration.restoredSeq === t.itemBorn && t.creation.createdSeq <= restoration.fromItemBorn
    && restoration.fromItemBorn < restoration.fromDeletedSeq && restoration.fromDeletedSeq < restoration.restoredSeq;
}
// 반환: 'none'(목록 없음·빈 배열 — §12 N3-c 의 L2 허용 조건) / 'corrupt' / 'valid'
//  options.n1 = false 는 B4R2-N1 규칙만 끈 판정 — 표본 선택(직전 기록 건너뛰기만으로 손상인 사례 고르기)에만 쓴다.
function refLatest(list, draftSeq, options = { n1: true }) {
  if (!Array.isArray(list) || list.length === 0) return 'none';
  const last = list.length - 1;
  const tomb = list[last];                                                                                                 // §6 최신 entry 만
  if (!refEntryOk(tomb)) return 'corrupt';                                                                                 // §12 N3-c
  if (!(tomb.deletedSeq <= draftSeq)) return 'corrupt';                                                                    // §12 L4
  for (let i = 0; i < last; i++) if (isObj(list[i]) && isInt(list[i].deletedSeq) && list[i].deletedSeq > tomb.itemBorn) return 'corrupt'; // §12 L3
  let current = tomb;
  let index = last;
  while (current.metaSchema === 2 && current.restoration !== null) {                                                       // §12 계보(Q1)
    const { fromItemBorn, fromDeletedSeq } = current.restoration;
    const matches = [];
    for (let i = 0; i < index; i++) if (isObj(list[i]) && list[i].itemBorn === fromItemBorn && list[i].deletedSeq === fromDeletedSeq) matches.push(i);
    if (matches.length !== 1) return 'corrupt';                                                                            // §12 "정확히 하나"
    const parentIndex = matches[0];
    // B④-R3(B4R2-N1): 직전 삭제 기록이어야 함 — 위치상 사이에 다른 entry 가 있거나, 세대상 (근거 삭제 세대, 현재 생성 세대] 에 다른 삭제 세대가 있으면 손상
    if (options.n1 && parentIndex !== index - 1) return 'corrupt';
    const parent = list[parentIndex];
    for (let i = 0; options.n1 && i < list.length; i++) {
      if (i === parentIndex || i === index || !isObj(list[i]) || !isInt(list[i].deletedSeq)) continue;
      if (list[i].deletedSeq > parent.deletedSeq && list[i].deletedSeq <= current.itemBorn) return 'corrupt';
    }
    if (!refEntryOk(parent) || stable(parent.creation) !== stable(current.creation)) return 'corrupt';                     // §12 계보: 유효·생성 기록 일치
    current = parent;
    index = parentIndex;
  }
  return 'valid';
}

// ---------------------------------------------------------------- 사례 생성(공용 데이터 도구) ----------------------------------------------------------------
const CREATION = (id, seq, extra = {}) => ({ requestId: id, opType: 'patch', channel: 'editor-add', createdSeq: seq, metaSchema: 1, ...extra });
const RESTORATION = (restoredSeq, fromItemBorn, fromDeletedSeq, extra = {}) => ({ requestId: 'r-rest', restoredSeq, fromItemBorn, fromDeletedSeq, metaSchema: 1, ...extra });
const OBS = appliedSeq => ({ requestId: 'r-obs', appliedSeq, extractedAt: null, clock: 'trusted', receivedAt: '2026-11-19T00:00:00.000Z', oh: null, ohv: null });
function entryOf({ b, d, v = 2, creation = null, restoration = null, provenance = null }) {
  const t = { itemBorn: b, deletedSeq: d, deletedBy: { requestId: `r-del-${d}`, opType: 'patch', cause: 'editor-delete' }, hadMeta: false, metaSchema: v, source: '직접 추가', origin: null, extracted: null, group: null, creation, provenance };
  if (v === 2 || restoration !== null) t.restoration = restoration;
  return t;
}
function creationOf(kind, b) {
  switch (kind) {
    case 'none': return null;
    case 'root': return CREATION('c-root', 0);
    case 'fresh': return CREATION(`c-${b}`, b);
    case 'off': return CREATION(`c-${b}`, b + 1);
    case 'extra': return CREATION(`c-${b}`, b, { name: '품명' });
    default: throw new Error(kind);
  }
}
const pairs = max => { const out = []; for (let b = 0; b <= max; b++) for (let d = b; d <= max; d++) out.push([b, d]); return out; };

// 가족 A(전수): 기록 1~2개, 세대 0..3(같은 세대 b = d 포함), 생성 기록 5종, 복원 증거 4종, 형식 v1/v2(복원 증거가 있는 v1 = 버전 불일치), 관측 provenance(기록 1개일 때만)
function* familyA() {
  const P = pairs(3);
  const RK = ['none', 'prev', 'missing', 'born-mismatch'];
  const restorationOf = (kind, b, prev) => kind === 'none' ? null
    : kind === 'prev' ? (prev ? RESTORATION(b, prev.itemBorn, prev.deletedSeq) : RESTORATION(b, 0, 1))
      : kind === 'missing' ? RESTORATION(b, 7, 8) : RESTORATION(b + 1, prev ? prev.itemBorn : 0, prev ? prev.deletedSeq : 1);
  const single = function* (prev) {
    for (const [b, d] of P) for (const ck of ['none', 'root', 'fresh', 'off', 'extra']) for (const rk of RK) for (const v of [1, 2]) {
      // 제외: 직전 기록이 없는 'prev' + v1 은 'missing' + v1(없는 쌍을 가리키는 버전 불일치 기록)과 같은 의미라 중복
      if (rk === 'prev' && !prev && v === 1) { yield { excluded: '직전 기록 없는 prev+v1 = missing+v1 중복' }; continue; }
      yield { b, d, v, creation: creationOf(ck, b), restoration: restorationOf(rk, b, prev) };
    }
  };
  for (const e of single(null)) for (const prov of [null, OBS(1), OBS(0)]) for (const draftSeq of [3, 2]) yield e.excluded ? { family: 'A1', excluded: e.excluded } : { family: 'A1', lists: { a: [entryOf({ ...e, provenance: prov })] }, draftSeq };
  for (const e0 of single(null)) {
    if (e0.excluded) { yield { family: 'A2', excluded: e0.excluded }; continue; }
    const first = entryOf(e0);
    for (const e1 of single(first)) yield e1.excluded ? { family: 'A2', excluded: e1.excluded } : { family: 'A2', lists: { a: [first, entryOf(e1)] }, draftSeq: 3 };
  }
}
// 가족 B(계보 모양): 기록 3~4개, 단조 시간축(삭제 뒤 같은 seq 재생성 또는 다음 seq), 생성 기록 3종, 복원 증거(직전·두 단계 전 건너뜀·없는 쌍),
//  목록 변형(그대로·마지막 두 기록 순서 뒤바뀜·첫 기록 중복·중간 기록 누락)
function* familyB() {
  for (const n of [3, 4]) {
    const RK = n === 3 ? ['none', 'prev', 'skip', 'missing'] : ['none', 'prev', 'skip'];
    for (let gapMask = 0; gapMask < (1 << (n - 1)); gapMask++) {
      const spans = [];
      let b = 0;
      for (let i = 0; i < n; i++) { spans.push([b, b + 1]); b = b + 1 + ((gapMask >> i) & 1); }
      const ckList = ['none', 'root', 'fresh'];
      const total = ckList.length ** n * RK.length ** n;
      for (let code = 0; code < total; code++) {
        let rest = code;
        const entries = [];
        for (let i = 0; i < n; i++) {
          const ck = ckList[rest % ckList.length]; rest = Math.floor(rest / ckList.length);
          const rk = RK[rest % RK.length]; rest = Math.floor(rest / RK.length);
          const [bi, di] = spans[i];
          const target = rk === 'prev' ? entries[i - 1] : rk === 'skip' ? entries[i - 2] : null;
          const restoration = rk === 'none' ? null : target ? RESTORATION(bi, target.itemBorn, target.deletedSeq) : RESTORATION(bi, 7, 8);
          entries.push(entryOf({ b: bi, d: di, creation: creationOf(ck, bi), restoration }));
        }
        const maxSeq = spans[n - 1][1];
        yield { family: `B${n}`, lists: { a: entries }, draftSeq: maxSeq };
        yield { family: `B${n}-swap`, lists: { a: [...entries.slice(0, n - 2), entries[n - 1], entries[n - 2]] }, draftSeq: maxSeq };
        yield { family: `B${n}-dup`, lists: { a: [entries[0], entries[0], ...entries.slice(1)] }, draftSeq: maxSeq };
        yield { family: `B${n}-drop`, lists: { a: [entries[0], ...entries.slice(2)] }, draftSeq: maxSeq };
      }
    }
  }
}

// ---------------------------------------------------------------- 실제 구현(B) 판정·비교 ----------------------------------------------------------------
const U = loadUtils();
const implLatest = (list, draftSeq) => { const r = U.latestTombstoneOf(list, draftSeq); return r.none ? 'none' : r.corrupt ? 'corrupt' : r.tomb ? 'valid' : 'unknown'; };
const sizeOf = c => JSON.stringify(c.lists).length;

test('P2DE-B4-LINEAGE-MODEL-EXHAUSTIVE (B④-R3): 참조 판정 모델(A)과 실제 latestTombstoneOf(B)의 최신 삭제 기록 판정(none/corrupt/valid)이 탐색 범위 전 사례에서 같다', () => {
  const started = Date.now();
  const stats = {};
  const mismatches = [];
  const excluded = {};
  let generated = 0;
  let executed = 0;
  for (const source of [familyA(), familyB()]) {
    for (const c of source) {
      generated++;
      if (c.excluded) { excluded[c.excluded] = (excluded[c.excluded] || 0) + 1; continue; }
      const list = c.lists.a;
      const a = refLatest(list, c.draftSeq);
      const bResult = implLatest(list, c.draftSeq);
      executed++;
      const s = stats[c.family] || (stats[c.family] = { cases: 0, valid: 0, corrupt: 0, mismatch: 0 });
      s.cases++; s[a] = (s[a] || 0) + 1;
      if (a !== bResult) { s.mismatch++; mismatches.push({ ...c, model: a, impl: bResult }); }
    }
  }
  const elapsed = Date.now() - started;
  mismatches.sort((x, y) => x.lists.a.length - y.lists.a.length || sizeOf(x) - sizeOf(y));
  const minimal = mismatches[0];
  console.log(`[B4-LINEAGE-MODEL] generated=${generated} executed=${executed} excluded=${generated - executed} excludedReasons=${JSON.stringify(excluded)} mismatches=${mismatches.length} elapsedMs=${elapsed}`);
  console.log(`[B4-LINEAGE-MODEL] byFamily=${JSON.stringify(stats)}`);
  if (minimal) console.log(`[B4-LINEAGE-MODEL] minimal=${JSON.stringify({ family: minimal.family, draftSeq: minimal.draftSeq, model: minimal.model, impl: minimal.impl, list: minimal.lists.a })}`);
  assert.equal(mismatches.length, 0, `참조 모델과 구현 불일치 ${mismatches.length}건 — 최소 반례: ${minimal ? JSON.stringify({ model: minimal.model, impl: minimal.impl, draftSeq: minimal.draftSeq, list: minimal.lists.a }) : ''}`);
});

// 실제 조정자 경로 표본: 요청 전체 결과(applied/invalid)와 승계 증거(creation·restoration·관측 provenance)를 참조 모델 예측과 비교
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0);
async function resolveFixture(lists, draftSeq) {
  const ids = Object.keys(lists);
  const items = ids.map(itemId => {
    const last = lists[itemId][lists[itemId].length - 1];
    const baseRev = isObj(last) && isInt(last.itemBorn) ? last.itemBorn : 0;
    return { itemId, kind: 'deleted-elsewhere', incoming: { id: itemId, name: '풀', option: 'SET', quantity: 1, totalPrice: 1000, source: '직접 추가', url: '' }, current: null, currentRev: null, baseRev };
  });
  const storage = createStorage({ draft: { items: [], updatedAt: 't', seq: draftSeq, revs: {}, born: {}, done: {}, resolved: {}, appliedOps: [], opResults: {}, openConflicts: { CR: { t: 1 } }, metaTombstone: JSON.parse(JSON.stringify(lists)) },
    'draftConflict:CR': { v: 2, id: 'CR', createdAt: '2026-11-19T00:00:00.000Z', source: 'editor', requestId: 'CR', opType: 'patch', gen: 'g1', gen0: 'g1', items } });
  const DS = (await openPopup(storage, { ok: true, mall: 'G마켓', items: [] })).window.DraftStore;
  const result = await DS.submit({ type: 'resolve', source: 'editor', conflictId: 'CR', choices: Object.fromEntries(ids.map(id => [id, 'incoming'])) });
  await settle(storage);
  return { storage, result };
}
// 참조 예측: 모든 품목이 valid 이고 세대 범위(baseRev = itemBorn)가 맞으면 applied, 생성 기록이 있으면 원문 5필드 + 복원 증거(from = 최신 기록), 관측 provenance 는 편집기 삭제 원인일 때 7필드 원문
function refOutcome(lists, draftSeq) {
  const verdicts = Object.values(lists).map(list => refLatest(list, draftSeq));
  return verdicts.every(v => v === 'valid') ? 'applied' : 'invalid';
}
function sample(cases, count) {
  const step = Math.max(1, Math.floor(cases.length / count));
  return cases.filter((_, i) => i % step === 0).slice(0, count);
}
test('P2DE-B4-LINEAGE-MODEL-RESOLVE-SAMPLE (B④-R3): 표본 사례를 실제 조정자 복원 경로로 실행해 요청 결과와 승계 증거가 참조 모델 예측과 같다(여러 품목 중 일부만 손상 포함)', async () => {
  const started = Date.now();
  const valid = [];
  const corrupt = [];
  const skipping = [];
  for (const source of [familyA(), familyB()]) for (const c of source) {
    if (c.excluded) continue;
    (refLatest(c.lists.a, c.draftSeq) === 'valid' ? valid : corrupt).push(c);
    // B4R2-N1 사례: 참조 모델에서 직전 기록 규칙만 끄면 valid 가 되는 사례(구현 판정으로 고르지 않음)
    if (refLatest(c.lists.a, c.draftSeq) === 'corrupt' && refLatest(c.lists.a, c.draftSeq, { n1: false }) === 'valid') skipping.push(c);
  }
  const singles = [...sample(valid, 16), ...sample(corrupt, 16), ...sample(skipping, 6)];
  const multis = sample(valid, 6).map((v, i) => {
    const bad = corrupt[(i * 977) % corrupt.length];
    return { family: 'MULTI', lists: { a: v.lists.a, b: bad.lists.a }, draftSeq: Math.max(v.draftSeq, bad.draftSeq) };
  });
  const mismatches = [];
  for (const c of [...singles, ...multis]) {
    const expected = refOutcome(c.lists, c.draftSeq);
    const { storage, result } = await resolveFixture(c.lists, c.draftSeq);
    const problems = [];
    if (result.status !== expected) problems.push(`status ${result.status}/${result.code} ≠ ${expected}`);
    if (expected === 'applied') {
      for (const [itemId, list] of Object.entries(c.lists)) {
        const t = list[list.length - 1];
        const item = JSON.parse(JSON.stringify(storage.data.draft.items.find(entry => entry.id === itemId) || null));
        const want = {};
        if (t.provenance && t.deletedBy.cause !== 'import-replace') Object.assign(want, t.provenance);
        if (t.creation) {
          want.creation = Object.fromEntries(REF_CREATION_KEYS.map(key => [key, t.creation[key]]));
          want.restoration = { requestId: result.requestId, restoredSeq: storage.data.draft.born[itemId], fromItemBorn: t.itemBorn, fromDeletedSeq: t.deletedSeq, metaSchema: 1 };
        }
        const got = item?.provenance ?? {};
        if (stable(got) !== stable(want)) problems.push(`${itemId} 승계 ${stable(got)} ≠ ${stable(want)}`);
      }
    } else if (storage.data.draft.items.length) problems.push('거부인데 품목이 복원됨');
    if (problems.length) mismatches.push({ family: c.family, problems, lists: c.lists, draftSeq: c.draftSeq });
  }
  console.log(`[B4-LINEAGE-MODEL] resolveSample executed=${singles.length + multis.length} (single valid ${Math.min(16, valid.length)} / single corrupt ${Math.min(16, corrupt.length)} / B4R2-N1 ${Math.min(6, skipping.length)} of ${skipping.length} / multi ${multis.length}) mismatches=${mismatches.length} elapsedMs=${Date.now() - started}`);
  if (mismatches.length) console.log(`[B4-LINEAGE-MODEL] resolveSample first=${JSON.stringify(mismatches[0])}`);
  assert.equal(mismatches.length, 0, `조정자 경로 표본 불일치 ${mismatches.length}건 — 첫 반례: ${JSON.stringify(mismatches[0])}`);
});
