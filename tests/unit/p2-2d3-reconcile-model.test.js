// P2-2d3 d3-0 — 품목 대응(§13-6 1·2·3차, §13-15 교환 가능) 독립 참조 모델과 실제 구현의 전수 비교 (사용자 승인 2026-11-20, Q7)
// 참조 모델은 docs/storage-design.md §13-6·§13-15 와 §14-7-26(P2-2d3 계약) 3절만 근거로 이 파일 안에서 작성했다.
// 제품의 대응 로직은 참조 모델에서 쓰지 않는다. 제품 쪽(B)은 §14-7-26 3절의 순수 함수 계약
// HelperUtils.reconcilePlan({ existing, incoming }) 으로만 호출한다(d3-2 구현 대상 — d3-0 시점에는 없음, 이 테스트는 실패가 정상).
// 탐색 범위 밖(legacy·제외 품목·배송비 행·origin 없는 새 품목·실제 DOM)은 이 테스트가 검증하지 않는다(범위는 [D3-MODEL] 로그에 기록).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadUtils } = require('./helpers/dom');

// ---------------------------------------------------------------- 참조 모델(A) ----------------------------------------------------------------
// 결과 분류(§14-7-26 3절, Q7): 유일 대응(pairs) / 복수 후보(reviews: order-unstable·count-mismatch·partial-not-unique) /
//  증거 부족(reviews: key-changed) / 대응 없음(added: 새 품목, missing: 기존 품목). 복수 후보·증거 부족에서 임의 대응 금지.
const has = value => value !== null && value !== undefined && value !== '';
const exactKey = o => JSON.stringify([o.product, o.variant ?? '', has(o.seller) ? o.seller : null, has(o.line) ? o.line : null]); // §13-6 1차 묶음 키
// §13-6 2차: seller·line 각각 (양쪽 있음 & 같음) 또는 (한쪽만 있음) 이어야 하고, 같은 product·variant
const partialCandidate = (a, b) => a.product === b.product && (a.variant ?? '') === (b.variant ?? '')
  && ['seller', 'line'].every(f => (has(a[f]) && has(b[f]) && a[f] === b[f]) || (has(a[f]) !== has(b[f])) || (!has(a[f]) && !has(b[f])));
// §13-6 3차: 같은 product·variant 이고 seller 또는 line 이 양쪽 모두 있는데 값이 다름
const keyChanged = (a, b) => a.product === b.product && (a.variant ?? '') === (b.variant ?? '')
  && ['seller', 'line'].some(f => has(a[f]) && has(b[f]) && a[f] !== b[f]);
// §13-15 교환 가능: 사용자 입력이 없거나 모두 같음 · 열린 상태 없음 (제외 상태는 이 모델 범위 밖 — 모두 활성)
const interchangeable = rows => rows.every(r => !r.open) && new Set(rows.map(r => r.user ?? null)).size === 1;

function components(nodes, edges) { // 무방향 그래프 연결 요소(노드 키 문자열)
  const parent = new Map(nodes.map(n => [n, n]));
  const find = n => (parent.get(n) === n ? n : (parent.set(n, find(parent.get(n))), parent.get(n)));
  for (const [a, b] of edges) parent.set(find(a), find(b));
  const groups = new Map();
  for (const n of nodes) { const r = find(n); groups.set(r, [...(groups.get(r) || []), n]); }
  return [...groups.values()];
}

function refPlan({ existing, incoming }) {
  const pairs = [];
  const reviews = [];
  const usedE = new Set();
  const usedI = new Set();
  // 1차(정확): 묶음별 n·m
  const groups = new Map();
  existing.forEach(e => { const k = exactKey(e.origin); const g = groups.get(k) || { e: [], i: [] }; g.e.push(e); groups.set(k, g); });
  incoming.forEach((x, index) => { const k = exactKey(x.origin); const g = groups.get(k) || { e: [], i: [] }; g.i.push({ ...x, index }); groups.set(k, g); });
  for (const g of groups.values()) {
    const n = g.e.length; const m = g.i.length;
    if (n === 0 || m === 0) continue;
    if (n === 1 && m === 1) { pairs.push({ id: g.e[0].id, index: g.i[0].index }); usedE.add(g.e[0].id); usedI.add(g.i[0].index); continue; }
    if (n === m && interchangeable(g.e)) { // occ 순서 1:1
      const es = [...g.e].sort((a, b) => a.origin.occ - b.origin.occ);
      const is = [...g.i].sort((a, b) => a.origin.occ - b.origin.occ);
      es.forEach((e, k) => { pairs.push({ id: e.id, index: is[k].index }); usedE.add(e.id); usedI.add(is[k].index); });
      continue;
    }
    reviews.push({ reason: n === m ? 'order-unstable' : 'count-mismatch', ids: g.e.map(e => e.id).sort(), indexes: g.i.map(x => x.index).sort((a, b) => a - b) });
    g.e.forEach(e => usedE.add(e.id)); g.i.forEach(x => usedI.add(x.index));
  }
  // 2차(부분): 남은 것끼리 후보 관계, 서로 유일하면 대응, 아니면 연결 요소 전체 S1
  const leftE = existing.filter(e => !usedE.has(e.id));
  const leftI = incoming.map((x, index) => ({ ...x, index })).filter(x => !usedI.has(x.index));
  const edges = [];
  for (const e of leftE) for (const x of leftI) if (exactKey(e.origin) !== exactKey(x.origin) && partialCandidate(e.origin, x.origin)) edges.push([`e:${e.id}`, `i:${x.index}`]);
  const degree = new Map();
  for (const [a, b] of edges) { degree.set(a, (degree.get(a) || 0) + 1); degree.set(b, (degree.get(b) || 0) + 1); }
  const touched = new Set(edges.flat());
  for (const comp of components([...touched], edges)) {
    const es = comp.filter(n => n.startsWith('e:')).map(n => n.slice(2));
    const is = comp.filter(n => n.startsWith('i:')).map(n => Number(n.slice(2)));
    if (es.length === 1 && is.length === 1 && degree.get(`e:${es[0]}`) === 1 && degree.get(`i:${is[0]}`) === 1) pairs.push({ id: es[0], index: is[0] });
    else reviews.push({ reason: 'partial-not-unique', ids: es.sort(), indexes: is.sort((a, b) => a - b) });
    es.forEach(id => usedE.add(id)); is.forEach(index => usedI.add(index));
  }
  // 3차(값 변경): 남은 것끼리 key-changed 관계의 연결 요소 → S1 (사용자 입력 유무 무관, Q4)
  const leftE3 = existing.filter(e => !usedE.has(e.id));
  const leftI3 = incoming.map((x, index) => ({ ...x, index })).filter(x => !usedI.has(x.index));
  const edges3 = [];
  for (const e of leftE3) for (const x of leftI3) if (keyChanged(e.origin, x.origin)) edges3.push([`e:${e.id}`, `i:${x.index}`]);
  for (const comp of components([...new Set(edges3.flat())], edges3)) {
    const es = comp.filter(n => n.startsWith('e:')).map(n => n.slice(2));
    const is = comp.filter(n => n.startsWith('i:')).map(n => Number(n.slice(2)));
    reviews.push({ reason: 'key-changed', ids: es.sort(), indexes: is.sort((a, b) => a - b) });
    es.forEach(id => usedE.add(id)); is.forEach(index => usedI.add(index));
  }
  return {
    pairs: pairs.sort((a, b) => a.id.localeCompare(b.id)),
    reviews: reviews.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    added: incoming.map((_, index) => index).filter(index => !usedI.has(index)),
    missing: existing.map(e => e.id).filter(id => !usedE.has(id)).sort()
  };
}
const normalizePlan = plan => plan && ({
  pairs: [...(plan.pairs || [])].map(p => ({ id: p.id, index: p.index })).sort((a, b) => a.id.localeCompare(b.id)),
  reviews: [...(plan.reviews || [])].map(r => ({ reason: r.reason, ids: [...r.ids].sort(), indexes: [...r.indexes].sort((a, b) => a - b) })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  added: [...(plan.added || [])].sort((a, b) => a - b),
  missing: [...(plan.missing || [])].sort()
});

// ---------------------------------------------------------------- 사례 생성 ----------------------------------------------------------------
const withOcc = list => { const seen = new Map(); return list.map(o => { const k = exactKey(o); const occ = (seen.get(k) || 0) + 1; seen.set(k, occ); return { ...o, occ }; }); };
function* sequences(domain, maxLen) { for (let len = 0; len <= maxLen; len++) { const idx = Array(len).fill(0); if (len === 0) { yield []; continue; } while (true) { yield idx.map(i => domain[i]); let k = len - 1; while (k >= 0 && ++idx[k] === domain.length) idx[k--] = 0; if (k < 0) break; } } }
// 가족 A: product 2 · seller 3(없음·A·B) · line 3(없음·1·2), 기존 0~2(사용자 입력 없음/BOX) × 새 0~2
const ORIGINS_A = []; for (const product of ['p1', 'p2']) for (const seller of [null, 'A', 'B']) for (const line of [null, '1', '2']) ORIGINS_A.push({ product, variant: '', seller, line });
// 가족 B: 같은 product 다중 행 — seller 2(없음·A) · line 2(없음·1), 기존 3(사용자 입력 없음/BOX × 열린 상태 없음/있음) × 새 3
const ORIGINS_B = []; for (const seller of [null, 'A']) for (const line of [null, '1']) ORIGINS_B.push({ product: 'p1', variant: '', seller, line });
function* cases() {
  const existingA = []; for (const o of ORIGINS_A) for (const user of [null, 'BOX']) existingA.push({ o, user, open: false });
  for (const es of sequences(existingA, 2)) for (const xs of sequences(ORIGINS_A, 2)) yield build('A', es, xs);
  const existingB = []; for (const o of ORIGINS_B) for (const user of [null, 'BOX']) for (const open of [false, true]) existingB.push({ o, user, open });
  for (const es of sequences(existingB, 3)) { if (es.length !== 3) continue; for (const xs of sequences(ORIGINS_B, 3)) { if (xs.length !== 3) continue; yield build('B', es, xs); } }
}
function build(family, es, xs) {
  const eo = withOcc(es.map(e => e.o));
  return { family, input: { existing: es.map((e, k) => ({ id: `e${k}`, origin: eo[k], user: e.user, open: e.open, excluded: false })), incoming: withOcc(xs).map(origin => ({ origin })) } };
}

const U = loadUtils();
test('P2DE-D3-RECONCILE-MODEL-EXHAUSTIVE (Q7): 참조 대응 모델(A)과 실제 reconcilePlan(B)이 탐색 범위 전 사례에서 같은 유일 대응·복수 후보·증거 부족·대응 없음 판정을 낸다', () => {
  const started = Date.now();
  const implemented = typeof U.reconcilePlan === 'function';
  const stats = {};
  const mismatches = [];
  let generated = 0;
  let executed = 0;
  for (const c of cases()) {
    generated++;
    const s = stats[c.family] || (stats[c.family] = { cases: 0, pairs: 0, reviews: 0, mismatch: 0 });
    s.cases++;
    const a = refPlan(c.input);
    s.pairs += a.pairs.length; s.reviews += a.reviews.length;
    if (!implemented) continue;
    executed++;
    const b = normalizePlan(U.reconcilePlan(JSON.parse(JSON.stringify(c.input))));
    if (JSON.stringify(a) !== JSON.stringify(b)) { s.mismatch++; if (mismatches.length < 200) mismatches.push({ family: c.family, input: c.input, model: a, impl: b }); }
  }
  const elapsed = Date.now() - started;
  mismatches.sort((x, y) => (x.input.existing.length + x.input.incoming.length) - (y.input.existing.length + y.input.incoming.length));
  console.log(`[D3-MODEL] implemented=${implemented} generated=${generated} executed=${executed} excluded=${generated - executed}${implemented ? '' : '(reconcilePlan 없음 — d3-2 전)'} mismatches=${mismatches.length} elapsedMs=${elapsed}`);
  console.log(`[D3-MODEL] byFamily=${JSON.stringify(stats)} 범위 밖: legacy·제외 품목·배송비 행·origin 없는 새 품목·variant 차이`);
  if (mismatches[0]) console.log(`[D3-MODEL] minimal=${JSON.stringify(mismatches[0])}`);
  assert.ok(implemented, 'HelperUtils.reconcilePlan 이 없음(§14-7-26 3절 순수 함수 계약 — d3-2 구현 대상)');
  assert.equal(mismatches.length, 0, `참조 모델과 불일치 — 최소 반례: ${JSON.stringify(mismatches[0])}`);
});

// 참조 모델 자체의 대표 사례(계약 예시) — 모델이 계약을 그대로 옮겼는지 확인하는 대조(제품 코드와 무관하게 통과해야 함)
test('P2DE-D3-RECONCILE-MODEL-SELFCHECK 대조: 참조 모델이 §13-6·§13-15 계약 예시를 그대로 판정한다', () => {
  const o = (product, seller, line) => ({ product, variant: '', seller, line });
  const ex = (id, origin, extra = {}) => ({ id, origin: { ...origin, occ: extra.occ ?? 1 }, user: extra.user ?? null, open: extra.open ?? false, excluded: false });
  const inc = (origin, occ = 1) => ({ origin: { ...origin, occ } });
  // n=m=1 유일 대응
  assert.deepEqual(refPlan({ existing: [ex('y', o('p1', 'A', null))], incoming: [inc(o('p1', 'A', null))] }).pairs, [{ id: 'y', index: 0 }]);
  // n=m=2 사용자 입력 다름 → order-unstable(복수 후보), 임의 대응 없음
  const r1 = refPlan({ existing: [ex('a', o('p1', null, null), { user: 'BOX', occ: 1 }), ex('b', o('p1', null, null), { user: 'SET', occ: 2 })], incoming: [inc(o('p1', null, null), 1), inc(o('p1', null, null), 2)] });
  assert.deepEqual([r1.pairs, r1.reviews.map(r => r.reason)], [[], ['order-unstable']]);
  // n=m=2 교환 가능 → occ 1:1
  assert.equal(refPlan({ existing: [ex('a', o('p1', null, null), { occ: 1 }), ex('b', o('p1', null, null), { occ: 2 })], incoming: [inc(o('p1', null, null), 1), inc(o('p1', null, null), 2)] }).pairs.length, 2);
  // 2→1 count-mismatch
  assert.deepEqual(refPlan({ existing: [ex('a', o('p1', null, null), { occ: 1 }), ex('b', o('p1', null, null), { occ: 2 })], incoming: [inc(o('p1', null, null))] }).reviews.map(r => r.reason), ['count-mismatch']);
  // 비추이 A(line 1)–B(없음)–C(line 2): B 후보 둘 → partial-not-unique
  const r2 = refPlan({ existing: [ex('a', o('p1', null, '1')), ex('c', o('p1', null, '2'))], incoming: [inc(o('p1', null, null))] });
  assert.deepEqual([r2.pairs, r2.reviews.map(r => r.reason)], [[], ['partial-not-unique']]);
  // 한쪽만 line 있는 서로 유일 → 대응
  assert.deepEqual(refPlan({ existing: [ex('a', o('p1', null, '1'))], incoming: [inc(o('p1', null, null))] }).pairs, [{ id: 'a', index: 0 }]);
  // 양쪽 line 값 다름 → key-changed(증거 부족), 사용자 입력 없어도 S1
  assert.deepEqual(refPlan({ existing: [ex('a', o('p1', null, '1'))], incoming: [inc(o('p1', null, '2'))] }).reviews.map(r => r.reason), ['key-changed']);
  // 다른 product → 대응 없음(추가·사라진 후보)
  assert.deepEqual(refPlan({ existing: [ex('a', o('p1', null, null))], incoming: [inc(o('p2', null, null))] }), { pairs: [], reviews: [], added: [0], missing: ['a'] });
});
