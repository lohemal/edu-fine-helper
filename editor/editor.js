const $ = id => document.getElementById(id);
let draft;

// P1-R3 저장: 편집기는 draft 를 직접 쓰지 않는다. 바뀐 품목만 요청으로 만들어 background 단일 작성자에게 보내고
// (DraftStore.createEditorSync), 다른 창의 변경은 저장소 변경 통지로 받아 고치지 않은 품목에만 반영한다.
// 타이핑 중에는 250ms 디바운스, 입력 확정(change)·행 추가/삭제·상태 변경·탭 숨김 시에는 즉시 저장한다.
const SAVE_TEXT = {
  saving: '저장 중…', pending: '저장 대기 중…', saved: '자동 저장됨',
  waiting: '저장 확인 대기 — 눌러서 다시 확인', conflict: '저장 충돌 — 확인 필요', error: '저장 실패 — 눌러서 다시 시도'
};
function showSaveState(state, error) {
  const el = $('saveState');
  el.textContent = SAVE_TEXT[state] || state;
  el.classList.toggle('error', state === 'error' || state === 'conflict' || state === 'waiting');
  el.disabled = !['error', 'conflict', 'waiting'].includes(state);
  el.title = state === 'error'
    ? `최근 편집을 저장하지 못했습니다 (${error?.message || '알 수 없는 오류'}). 이 탭을 닫으면 저장되지 않은 편집이 사라질 수 있습니다.`
    : state === 'waiting' ? '저장 요청은 보관되었지만 반영을 아직 확인하지 못했습니다. 반영되면 자동으로 표시됩니다.' : '';
}
const sync = DraftStore.createEditorSync({
  getItems: () => draft?.items || [], // 초기화 실패 시에도 이탈 경고 처리 등이 예외를 내지 않게
  setItems: items => { draft = { ...draft, items }; render(); showSyncNotice('다른 창에서 변경된 품목을 반영했습니다.'); },
  onState: showSaveState,
  onConflicts: list => showConflicts(list),
  onQueueStatus: status => showQueueStatus(status)
});
function scheduleSave() { sync.markDirty(); }
function saveNow() { return sync.flush(); }
$('saveState').addEventListener('click', () => {
  const state = sync.state();
  if (state === 'error' || state === 'waiting') sync.flush();
  else if (state === 'conflict') openConflictDialog();
});
// 탭 전환·최소화·닫기 직전에 즉시 저장을 시작한다(요청 기록을 쓰기 전 탭이 닫히면 저장되지 않을 수 있음).
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sync.flush(); });
window.addEventListener('pagehide', () => { sync.flush(); });
// 저장되지 않은 편집이 있으면 브라우저의 이탈 확인 창을 띄운다.
window.addEventListener('beforeunload', event => {
  if (!sync.hasUnsaved()) return;
  sync.flush();
  event.preventDefault();
  event.returnValue = '';
});
function showSyncNotice(message) {
  const el = $('syncNotice');
  el.hidden = false;
  el.querySelector('.text').textContent = message;
}
// ---- 저장 충돌 처리 (P1-R10 / P1-R3 R10-2) ----------------------------------------------
// 충돌 목록은 항상 저장소의 모든 draftConflict:* 기록에서 읽는다(메모리 상태로 해결 여부를 판단하지 않음).
// 오래된 충돌부터 하나씩 보여 주고, 해결하면 저장소를 다시 조회해 남은 충돌로 넘어간다.
let conflictList = [];
let conflictMessage = '';
// P2-1: 규격·쇼핑몰 옵션도 표시해, 규격만 다른 충돌에서 두 값이 같아 보이지 않게 한다.
const describeItem = raw => {
  if (!raw) return '삭제됨';
  const item = HelperUtils.normalizeItem(raw);
  const option = item.optionText ? ` (쇼핑몰 옵션: ${item.optionText})` : '';
  const spec = HelperUtils.isShipping(item) ? '' : ` · 규격 ${item.option || '(비어 있음)'}`;
  return `${item.name || '(품명 없음)'}${option}${spec} · 수량 ${item.quantityStatus === 'unknown' ? '확인 필요' : item.quantity} · 총금액 ${HelperUtils.won(item.totalPrice)}${item.shipping ? ` · 배송비 ${({ paid: '유료', free: '무료배송', unknown: '미확인' })[item.shipping.status] || ''}` : ''}`;
};
const sourceLabel = record => record.source === 'popup' ? '팝업 가져오기' : '편집기';
function showConflicts(list) {
  const previous = conflictList.length;
  conflictList = list;
  gmarketReread(); // V124-M1-R1: 공유 목록을 그대로 믿지 않고, G마켓 표시용 최신 판독을 따로 한다(latest-wins)
  if (!list.length) {
    $('conflictNotice').hidden = true;
    if ($('conflictDialog').open) $('conflictDialog').close('resolved');
    conflictMessage = '';
    return;
  }
  const missing = list.filter(entry => entry.missing).length;
  const identityCount = list.filter(entry => entry.identityReview && !entry.missing).length;
  $('conflictNotice').hidden = false;
  $('conflictNotice').querySelector('.text').textContent = `${identityCount ? `같은 상품 확인 필요 ${identityCount}건(가져온 장바구니를 아직 반영하지 않음) · ` : ''}미해결 저장 충돌 ${list.length}건${missing ? ` (그중 ${missing}건은 상세 기록이 누락되어 복구가 필요합니다)` : ''} — 두 값 모두 보존되어 있으며, 선택하기 전에는 어느 쪽도 삭제되지 않습니다.`;
  renderConflictDialog();
  // 새 충돌이 생겼거나 처음 발견하면 확인 창을 연다.
  if (list.length > previous && !$('conflictDialog').open) $('conflictDialog').showModal();
}
// B①-R4(§14-7-9 R4-4): 구형(P1-R2) 기록 패널 — 정보 표시 전용. 값 적용·검토 종결 조작 요소가 없다(구형 기록은 복구 필요 상태로 유지).
const LEGACY_STATE_LABEL = { consistent: '정합(형식이 온전함 — 내용의 정확성은 확인되지 않음)', mismatch: '불일치(기록 번호가 서로 다름)', duplicate: '중복(후보 기록이 여러 개)', missing: '누락(기록 없음)', damaged: '손상(형식이 온전하지 않음)' };
const LEGACY_SNAPSHOTS = [['base', '처음 버전(기준)'], ['local', '편집기에서 저장하려던 버전'], ['remote', '다른 창에서 저장된 버전']];
function renderLegacyPanel(record) {
  const legacyCount = conflictList.filter(entry => entry.legacyReview).length;
  const consistent = record.legacyState === 'consistent';
  const created = record.createdAt || (record.markedAt ? `${record.markedAt}(검토 격리 시각)` : '알 수 없음');
  const candidates = record.candidates || [];
  const notes = [];
  if (record.legacyState === 'duplicate') notes.push(`같은 기록에 후보가 ${candidates.length}건 있습니다(중복). 어느 후보가 맞는지 판단하지 않고 모두 보여 줍니다.`);
  if (candidates.some(candidate => candidate.conflictId !== record.id || candidate.recordId !== record.id)) notes.push('후보의 기록 번호가 검토 대상 번호와 서로 다릅니다(ID 불일치).');
  // B①-R6: 표식 없는 구형·판별 불능 흔적, 손상된 저장 상태 목록 안내(조작 요소 없음)
  if (record.unmarked) notes.push('검토 표식이 없는 구형·판별 불능 충돌 기록이 발견되어 복구가 필요한 상태로 다룹니다.');
  if (record.corruptContainer) notes.push(`저장 상태 목록(${record.corruptContainer})이 손상되어 백그라운드 저장을 멈췄습니다. 손상된 값은 그대로 보존됩니다(복구 필요).`);
  $('conflictSummary').innerHTML = `<p>이전 버전 형식의 구형 충돌 기록 ${legacyCount}건이 남아 있습니다. 이 기록: 생성 시각 ${escapeHtml(String(created))} · 후보 기록 ${record.candidateCount ?? 0}건 · 분류: ${escapeHtml(LEGACY_STATE_LABEL[record.legacyState] || '알 수 없음')}</p>`
    + (consistent ? '' : `<p>기록 정보가 불완전하거나 서로 맞지 않아 아래 후보별 내용을 그대로 보여 줄 뿐, 어느 내용이 맞는지 판단하지 않습니다.${notes.length ? ` ${escapeHtml(notes.join(' '))}` : ''}</p>`)
    + '<p>구형 기록 내용의 정확성은 확인되지 않았습니다. 이 화면은 정보 표시 전용입니다.</p>'
    + '<p class="conflict-message">구형 기록이 남아 있는 동안 Excel 생성이 차단됩니다. 구형 기록의 내용을 현재 목록과 대조해 확인할 근거가 없어 복구가 필요한 상태로 유지되며, 값을 적용하거나 검토를 종결하는 기능은 제공하지 않습니다.</p>'
    + '<p>개발·테스트 환경에서 만들어진 기록이라면 개발 문서 docs/dev-legacy-reset.md 의 절차를 참고하세요(업무 데이터에는 적용하지 마세요).</p>'
    + (conflictMessage ? `<p class="conflict-message">${escapeHtml(conflictMessage)}</p>` : '');
  // B①-R5(§14-7-11 R5-4): 후보마다 구분해 읽을 수 있는 버전의 품목을 모두 보여 준다. 읽을 수 없는 부분은 추정·복원하지 않는다.
  const body = candidates.map((candidate, index) => {
    const head = `<p><b>후보 ${index + 1}: ${escapeHtml(candidate.key)}</b> · 검토 대상 번호 ${escapeHtml(String(candidate.conflictId ?? '읽을 수 없음'))} · 기록 번호 ${escapeHtml(String(candidate.recordId ?? '읽을 수 없음'))} · 생성 시각 ${escapeHtml(String(candidate.createdAt ?? '읽을 수 없음'))}</p>`;
    if (!candidate.readable) return `${head}<p>이 후보는 형식이 손상되어 내용을 읽을 수 없음(추정·복원하지 않음).</p>`;
    return head + LEGACY_SNAPSHOTS.map(([name, label]) => {
      const snapshot = candidate.snapshots?.[name];
      if (!snapshot?.readable) return `<p>${escapeHtml(label)}: 읽을 수 없음(형식 손상 — 추정·복원하지 않음)</p>`;
      return `<p>${escapeHtml(label)} — ${candidate.complete ? '전체 품목 목록' : '읽을 수 있는 품목'} ${snapshot.items.length}개</p><ul>${snapshot.items.map(item => `<li>${escapeHtml(describeItem(item))}</li>`).join('')}</ul>`;
    }).join('');
  });
  $('conflictBody').innerHTML = (body.length ? body.join('') : '<p>확인 가능한 후보 기록이 없습니다(기록 누락).</p>') + `<p>현재 목록: ${(draft?.items || []).length}개 품목</p>`;
}
// P2-2e2(2026-12-04 승인 A): 정상 S1(같은 상품 확인 필요) — 보류된 장바구니 값(incoming)과 현재 목록 값(candidates)을 나란히 보여 준다(§13-8 편집기 UI).
// M-SI2-2·L-UI-REASON(사용자 승인 2026-12-04): 사유는 한국어 문구로만 보여 준다(내부 코드 비노출). 모르는 사유는 일반 문구.
const S1_REASON_TEXT = {
  'observation-out-of-order': '이미 반영된 장바구니보다 먼저 읽었거나 읽은 시각의 순서를 판정할 수 없는 장바구니라 자동으로 반영하지 않았습니다',
  'key-changed': '장바구니 줄 번호나 판매자 정보가 바뀌어 같은 상품인지 확정할 수 없습니다',
  'count-mismatch': '같은 상품의 장바구니 줄 수가 바뀌어 어느 줄이 어느 품목인지 알 수 없습니다',
  'order-unstable': '같은 상품이 여러 줄이고 줄마다 고친 값이 달라 순서만으로 맞출 수 없습니다',
  'partial-not-unique': '같은 상품일 수 있는 품목이 여러 개라 자동으로 고를 수 없습니다',
  'legacy-unmatched': '이전 버전에서 저장한 품목을 장바구니 품목과 자동으로 연결하지 못했습니다',
  'removal-unconfirmed': '이번 장바구니에 보이지 않는 품목입니다(삭제했는지 확인이 필요합니다)',
  'shipping-group': '배송비 묶음 구성이 바뀌어 확인한 배송비를 어느 묶음에 이어 쓸지 확인이 필요합니다',
  'origin-product-missing': '상품 번호를 읽지 못한 품목이 있어 이번 장바구니 전체를 반영하지 않았습니다'
};
const S1_REASON_FALLBACK = '자동으로 맞출 수 없는 품목이 있어 반영하지 않았습니다';
// 보류 폐기 안내(사용자 승인 2026-12-04 선택지 A — 문구만, 저장 필드·스키마 변경 없음). v1.1.2 이전 품목은 관측 출처가 없어, 같은 쇼핑몰에 그 품목의
//  확인 기록이 열려 있으면 이후 가져오기가 계속 보류된다(보류를 폐기해도 다시 보류). 그 품목 기록을 짝 지정·유지·제외·삭제로 해결해야 풀린다.
//  출처를 추정하거나 그 기록을 자동으로 닫지 않는다. 조건이 맞을 때만 보여 준다(legacyHoldGuidanceApplies).
const LEGACY_HOLD_GUIDANCE = '안내: [보류된 장바구니 폐기]는 지금 보류된 장바구니 기록만 버립니다. 출처 정보가 없는 이전 버전 품목의 확인 기록은 따로 남을 수 있습니다. 그 이전 버전 품목을 짝 지정·유지·제외·삭제 중 하나로 해결해야 이후 이 쇼핑몰 장바구니 가져오기가 정상 반영될 수 있습니다.';
const legacyHoldGuidanceHtml = () => `<p class="note" data-guidance="legacy-hold">${escapeHtml(LEGACY_HOLD_GUIDANCE)}</p>`;
// 이 편집기에서 보류를 폐기한 쇼핑몰(메모리 전용 — 저장하지 않음). 폐기 뒤 남은 이전 품목 기록 화면에 안내를 이어서 보여 주는 데만 쓴다.
const discardedHoldMalls = new Set();
// 출처 없는 이전 품목이 후보인 열린 확인 기록: 관측 순서 보류가 아닌 정상 기록 + 후보 중 하나가 관측 출처 없이(기록 시점 값) 지금 목록에 그 쇼핑몰 품목으로 남아 있음
function hasLegacyCandidate(entry, items) {
  if (!entry?.identityReview || entry.missing || entry.reason === 'observation-out-of-order' || !entry.mall || !Array.isArray(entry.candidates)) return false;
  return entry.candidates.some(c => c && c.current && c.current.source === entry.mall && !HelperUtils.isObservationProvenance(c.current.provenance)
    && (items || []).some(item => item && item.id === c.itemId && item.source === entry.mall));
}
// 안내 조건: 같은 쇼핑몰에 출처 없는 이전 품목 기록이 열려 있고, (보는 기록이 관측 순서 보류) 또는 (보는 기록이 그 이전 품목 기록이고 같은 쇼핑몰 보류가 열려 있거나 이 편집기에서 그 쇼핑몰 보류를 폐기함)
function legacyHoldGuidanceApplies(record, list, items, discarded) {
  if (!record?.identityReview || record.missing || !record.mall) return false;
  const isHeld = entry => Boolean(entry?.identityReview && !entry.missing && entry.reason === 'observation-out-of-order' && entry.mall === record.mall);
  if (!(list || []).some(entry => entry?.mall === record.mall && hasLegacyCandidate(entry, items))) return false;
  if (isHeld(record)) return true;
  return hasLegacyCandidate(record, items) && ((list || []).some(isHeld) || Boolean(discarded?.has(record.mall)));
}
const legacyHoldGuidanceFor = record => (legacyHoldGuidanceApplies(record, conflictList, draft?.items, discardedHoldMalls) ? legacyHoldGuidanceHtml() : '');
const s1ReasonText = record => (record.reason === 'multi' && Array.isArray(record.groups) ? `확인할 묶음이 ${record.groups.length}개 있습니다(묶음마다 따로 고르세요)` : (S1_REASON_TEXT[record.reason] || S1_REASON_FALLBACK));
function renderIdentityPanel(record) {
  if (Array.isArray(record.groups) && record.reason !== 'observation-out-of-order') return renderIdentityGroups(record);
  $('conflictSummary').innerHTML = `<p><b>같은 상품 확인 필요</b> · ${escapeHtml(record.mall)} · ${escapeHtml(s1ReasonText(record))}.</p>`
    + '<p>현재 목록은 바뀌지 않았습니다. 확인을 마치기 전에는 Excel을 만들 수 없습니다(자동으로 닫히지 않음).</p>'
    + (conflictMessage ? `<p class="conflict-message">${escapeHtml(conflictMessage)}</p>` : '');
  const incoming = record.incoming.map((item, index) => `<li data-incoming="${index}">${escapeHtml(describeItem(item))}</li>`).join('');
  const current = record.candidates.map(entry => `<li data-candidate="${escapeHtml(entry.itemId)}">${escapeHtml(describeItem(entry.current))}</li>`).join('');
  $('conflictBody').innerHTML = `<section data-section="s1-incoming"><h3>보류된 장바구니 값(${record.incoming.length}개)</h3><ul>${incoming || '<li>없음</li>'}</ul></section>`
    + `<section data-section="s1-current"><h3>현재 목록 값(${record.candidates.length}개)</h3><ul>${current || '<li>없음</li>'}</ul></section>`
    + `<div class="dialog-actions" id="identityActions" data-review="${escapeHtml(record.reviewId)}">${record.reason === 'observation-out-of-order' && record.recordDigest
      ? `<button type="button" class="secondary" data-action="s1-discard" data-review="${escapeHtml(record.reviewId)}" data-gen="${escapeHtml(record.gen)}" data-digest="${escapeHtml(record.recordDigest)}">보류된 장바구니 폐기</button>`
      : ''}</div>`
    + (record.reason === 'observation-out-of-order' ? '<p class="note">현재 목록이 맞다면 [보류된 장바구니 폐기]를 누르세요. 보류된 오래된 장바구니 값은 적용되지 않고 버려지며 현재 목록은 바뀌지 않습니다. 보류된 값이 맞다면 폐기한 뒤 장바구니를 다시 가져오세요.</p>' : '')
    + legacyHoldGuidanceFor(record)
    + (record.reason !== 'observation-out-of-order' && record.recordDigest ? s1PairForm(record) : '');
}
// M-SHIP-AMBIG(사용자 승인 2026-12-05): 이전 버전 배송비 행 안내 문구·새 배송비 행의 판매자·금액 근거(추출기 sellerKey·shipping.evidence — 판매자 이름은 추출하지 않음)
const LEGACY_SHIP_NOTICE = '이전 버전의 배송비에는 판매자 정보가 없어 새 배송비와 정확하게 연결할 수 없습니다.';
const LEGACY_SHIP_AMBIG = '이 묶음은 배송비가 여러 개라 짝을 지정할 수 없습니다. 새 배송비로 교체해 주세요(새 배송비 추가 + 이전 배송비 행 삭제).';
// 사용자 승인 문구(2026-12-05) — 일반 사용자에게 백업 되돌리기 화면이 없으므로 직접 되돌릴 수 있다고 암시하지 않는다
const LEGACY_SHIP_DELETE = '새 배송비로 교체하면 이전에 직접 수정한 배송비 금액은 새 행에 자동 반영되지 않습니다. 이전 값은 백업에 보존되며, 필요한 경우 새 배송비를 다시 수정해야 합니다.';
const shippingBasis = item => ` · 판매자 ${item.shipping?.sellerKey || item.sellerKey || '확인 불가'} · 금액 근거 ${item.shipping?.evidence || '없음'}`;
// M-SI2-2(사용자 승인 2026-12-04): 묶음 목록 S1 — 묶음마다 구역(사유·보류 값·현재 값·짝 선택). 짝 선택지는 그 묶음의 같은 종류 후보만, 순번은 기록의 전역 순번.
function renderIdentityGroups(record) {
  $('conflictSummary').innerHTML = `<p><b>같은 상품 확인 필요</b> · ${escapeHtml(record.mall)} · ${escapeHtml(s1ReasonText(record))}.</p>`
    + '<p>현재 목록은 바뀌지 않았습니다. 확인을 마치기 전에는 Excel을 만들 수 없습니다(자동으로 닫히지 않음).</p>'
    + legacyHoldGuidanceFor(record)
    + (conflictMessage ? `<p class="conflict-message">${escapeHtml(conflictMessage)}</p>` : '');
  const isShip = item => HelperUtils.isShippingLike(item); // v1.2.0 Fix 1: v1.1.2 배송비 행 포함(조정자와 같은 판별)
  const canPair = Boolean(record.recordDigest);
  const seen = new Set();
  const sections = record.groups.map((group, groupIndex) => {
    // M-SHIP-AMBIG(사용자 승인 2026-12-05): 이전 버전 배송비 행(판매자 근거 없음)은 이전 1개·새 배송비 1개 묶음에서만 짝 선택지, 새 배송비가 있으면 유지 선택지 없음(이중 청구)
    const legacyShipIds = new Set(group.candidates.filter(c => HelperUtils.isLegacyShippingRow(c.current)).map(c => c.itemId));
    const incomingShips = group.incoming.filter(({ item }) => HelperUtils.isShipping(item)).length;
    const oneToOne = legacyShipIds.size === 1 && incomingShips === 1;
    const pairable = c => !legacyShipIds.has(c.itemId) || oneToOne;
    const describeIncoming = item => describeItem(item) + (HelperUtils.isShipping(item) && legacyShipIds.size ? shippingBasis(item) : '');
    const incoming = group.incoming.map(({ index, item }) => `<li data-incoming="${index}">${escapeHtml(describeIncoming(item))}</li>`).join('');
    const current = group.candidates.map(entry => `<li data-candidate="${escapeHtml(entry.itemId)}">${escapeHtml(describeItem(entry.current))}</li>`).join('');
    const pairRows = canPair ? group.incoming.map(({ index, item }) => `<p><label>보류된 ${index + 1}: ${escapeHtml(describeIncoming(item))} → <select data-pair="${index}"><option value="">선택</option>${group.candidates.filter(c => isShip(c.current) === isShip(item) && pairable(c)).map(c => `<option value="${escapeHtml(c.itemId)}">같은 상품: ${escapeHtml(describeItem(c.current))}</option>`).join('')}<option value="new">새 품목으로 추가</option></select></label></p>`).join('') : '';
    const leftRows = canPair ? group.candidates.filter(c => !seen.has(c.itemId) && seen.add(c.itemId)).map(c => `<p><label>목록 품목 ${escapeHtml(describeItem(c.current))} — 짝이 없으면: <select data-leftover="${escapeHtml(c.itemId)}"><option value="">선택</option>${legacyShipIds.has(c.itemId) && incomingShips ? '' : '<option value="keep">그대로 유지</option>'}${isShip(c.current) ? '' : '<option value="exclude">Excel 에서 제외</option>'}<option value="delete">삭제(백업 보관)</option></select></label></p>`).join('') : '';
    const shipNote = legacyShipIds.size ? `<p class="note" data-notice="legacy-shipping">${escapeHtml(LEGACY_SHIP_NOTICE)}${incomingShips && !oneToOne ? ` ${escapeHtml(LEGACY_SHIP_AMBIG)}` : ''} ${escapeHtml(LEGACY_SHIP_DELETE)}</p>` : '';
    return `<section data-section="s1-group" data-group="${groupIndex}"><h3>묶음 ${groupIndex + 1}: ${escapeHtml(S1_REASON_TEXT[group.reason] || S1_REASON_FALLBACK)}</h3>`
      + `${shipNote}<p>보류된 장바구니 값(${group.incoming.length}개)</p><ul>${incoming || '<li>없음</li>'}</ul><p>현재 목록 값(${group.candidates.length}개)</p><ul>${current || '<li>없음</li>'}</ul>${pairRows}${leftRows}</section>`;
  });
  $('conflictBody').innerHTML = sections.join('')
    + (canPair ? `<div class="dialog-actions" id="identityActions" data-review="${escapeHtml(record.reviewId)}"><button type="button" class="primary" data-action="s1-resolve" data-review="${escapeHtml(record.reviewId)}" data-gen="${escapeHtml(record.gen)}" data-digest="${escapeHtml(record.recordDigest)}">선택한 대로 적용</button></div>` : '');
}
// P2-2d3 3차(§13-3 S1 해결, §13-8 identity-resolve): 새 품목마다 "같은 상품(기존 품목)" 또는 "새 품목으로 추가", 짝 없는 기존 후보마다 유지·Excel 제외·삭제(백업).
function s1PairForm(record) {
  const isShip = item => HelperUtils.isShippingLike(item); // v1.2.0 Fix 1: v1.1.2 배송비 행 포함(조정자와 같은 판별)
  const pairRows = record.incoming.map((item, index) => `<p><label>보류된 ${index + 1}: ${escapeHtml(describeItem(item))} → <select data-pair="${index}"><option value="">선택</option>${record.candidates.filter(c => isShip(c.current) === isShip(item)).map(c => `<option value="${escapeHtml(c.itemId)}">같은 상품: ${escapeHtml(describeItem(c.current))}</option>`).join('')}<option value="new">새 품목으로 추가</option></select></label></p>`).join('');
  const leftRows = record.candidates.map(c => `<p><label>목록 품목 ${escapeHtml(describeItem(c.current))} — 짝이 없으면: <select data-leftover="${escapeHtml(c.itemId)}"><option value="">선택</option><option value="keep">그대로 유지</option>${isShip(c.current) ? '' : '<option value="exclude">Excel 에서 제외</option>'}<option value="delete">삭제(백업 보관)</option></select></label></p>`).join('');
  return `<section data-section="s1-pairs"><h3>같은 상품 지정</h3>${pairRows}${leftRows}<div class="dialog-actions"><button type="button" class="primary" data-action="s1-resolve" data-review="${escapeHtml(record.reviewId)}" data-gen="${escapeHtml(record.gen)}" data-digest="${escapeHtml(record.recordDigest)}">선택한 대로 적용</button></div></section>`;
}
async function resolveS1(button) {
  const { review, gen, digest } = button.dataset;
  const shown = conflictList.find(entry => entry.identityReview && entry.reviewId === review);
  if (!shown) return;
  const body = $('conflictBody');
  const pairs = {};
  for (const select of body.querySelectorAll('select[data-pair]')) pairs[select.dataset.pair] = select.value;
  if (Object.values(pairs).some(value => !value)) { conflictMessage = '보류된 품목마다 같은 상품 또는 새 품목을 골라 주세요.'; return renderConflictDialog(); }
  const paired = new Set(Object.values(pairs).filter(value => value !== 'new'));
  if (paired.size !== Object.values(pairs).filter(value => value !== 'new').length) { conflictMessage = '같은 목록 품목을 두 번 고를 수 없습니다.'; return renderConflictDialog(); }
  const leftovers = {};
  for (const select of body.querySelectorAll('select[data-leftover]')) {
    if (paired.has(select.dataset.leftover)) continue;
    if (!select.value) { conflictMessage = '짝이 없는 목록 품목마다 유지·제외·삭제를 골라 주세요.'; return renderConflictDialog(); }
    leftovers[select.dataset.leftover] = select.value;
  }
  const deletes = Object.values(leftovers).filter(value => value === 'delete').length;
  // M-SHIP-AMBIG: 이전 버전 배송비 행 삭제는 따로 명시 확인(백업 보존·새 행에 자동 적용하지 않음 안내)
  const legacyShipDeletes = Object.entries(leftovers).filter(([itemId, value]) => value === 'delete' && (shown.candidates || []).some(c => c.itemId === itemId && HelperUtils.isLegacyShippingRow(c.current))).length;
  if (legacyShipDeletes && !confirm(`이전 버전 배송비 행 ${legacyShipDeletes}개를 새 배송비 행으로 교체합니다(이전 행 삭제). 이전에 직접 수정한 배송비 금액은 새 행에 자동 반영되지 않습니다. 이전 값은 백업에 보존되지만 화면에서 되돌릴 수는 없으니, 필요한 경우 새 배송비를 다시 수정해야 합니다. 계속할까요?`)) return;
  if (!confirm(`같은 상품 확인을 이렇게 적용할까요?\n\n같은 상품 ${paired.size}개 · 새 품목 ${Object.values(pairs).filter(v => v === 'new').length}개 · 삭제 ${deletes}개(백업 보관)`)) return;
  if (!confirm('다시 확인합니다: 선택한 대로 목록이 바뀝니다. 사용자가 고친 값은 덮어쓰지 않고, 다르면 별도 확인 항목으로 남습니다. 적용할까요?')) return;
  let fresh;
  try { fresh = await DraftStore.listConflicts(); } catch (error) { conflictMessage = `저장 상태를 다시 확인하지 못해 요청을 보내지 않았습니다(${error?.message || '저장소 조회 실패'}).`; return renderConflictDialog(); }
  const current = fresh.find(entry => entry.identityReview && entry.reviewId === review);
  if (!current || current.gen !== gen || current.recordDigest !== digest) {
    conflictMessage = '그사이 이 기록이 바뀌었거나 이미 처리되어 요청을 보내지 않았습니다. 목록을 다시 불러왔습니다.';
    try { await sync.refreshConflicts(); } catch (error) { /* 표시 갱신 실패 */ }
    return renderConflictDialog();
  }
  let result;
  try { result = await DraftStore.submit({ type: 'identity-resolve', source: 'editor', reviewId: review, gen, recordDigest: digest, pairs, leftovers }); } catch (error) { result = { status: 'error', error: error?.message }; }
  let closed = false;
  try {
    const draftNow = (await chrome.storage.local.get('draft')).draft;
    closed = ['applied', 'duplicate'].includes(result?.status) && draftNow && !(draftNow.openIdentityReviews && Object.prototype.hasOwnProperty.call(draftNow.openIdentityReviews, review))
      && draftNow.identityResolved?.[review]?.how === 'user';
  } catch (error) { closed = false; }
  conflictMessage = closed ? ''
    : result?.status === 'stale' ? '그사이 이 기록이나 관련 품목이 바뀌어 적용하지 않았습니다. 최신 내용으로 다시 표시했으니 다시 골라 주세요.'
    : result?.status === 'invalid' ? (result.error || '선택이 기록과 맞지 않아 적용하지 않았습니다.')
    : `처리 결과를 확인하지 못했습니다(${result?.error || result?.status || '응답 없음'}). 기록은 그대로 보존됩니다. 잠시 후 다시 확인해 주세요.`;
  try { await sync.refreshConflicts(); } catch (error) { /* 표시 갱신 실패 */ }
  if (closed) showSyncNotice('같은 상품 확인을 적용했습니다.');
  renderConflictDialog();
}
// S1 수동 폐기(2026-12-04 승인): 2단계 확인 → 저장소 새 판독으로 token(gen·recordDigest) 재검증 → 제출 → 응답 applied + 새 판독에서 표식 부재·해결 증거 확인 시에만 성공.
async function discardHeldS1(button) {
  const { review, gen, digest } = button.dataset;
  const shown = conflictList.find(entry => entry.identityReview && entry.reviewId === review);
  if (!shown) return;
  if (!confirm(`보류된 장바구니 기록을 폐기할까요?\n\n${shown.mall} · 보류된 값 ${shown.incoming.length}개 / 현재 목록 값 ${shown.candidates.length}개`)) return;
  if (!confirm('다시 확인합니다: 보류된 오래된 장바구니 값은 적용되지 않고 버려집니다. 현재 목록은 바뀌지 않습니다. 폐기할까요?')) return;
  let fresh;
  try { fresh = await DraftStore.listConflicts(); } catch (error) { conflictMessage = `저장 상태를 다시 확인하지 못해 요청을 보내지 않았습니다(${error?.message || '저장소 조회 실패'}).`; return renderConflictDialog(); }
  const current = fresh.find(entry => entry.identityReview && entry.reviewId === review);
  if (!current || current.gen !== gen || current.recordDigest !== digest) {
    conflictMessage = '그사이 이 기록이 바뀌었거나 이미 처리되어 요청을 보내지 않았습니다. 목록을 다시 불러왔습니다.';
    try { await sync.refreshConflicts(); } catch (error) { /* 표시 갱신 실패 */ }
    return renderConflictDialog();
  }
  let result;
  try { result = await DraftStore.submit({ type: 'identity-resolve', source: 'editor', reviewId: review, gen, recordDigest: digest, resolution: 'discard-held' }); } catch (error) { result = { status: 'error', error: error?.message }; }
  let closed = false;
  try {
    const all = await chrome.storage.local.get('draft');
    const draftNow = all.draft;
    closed = result?.status === 'applied' && draftNow && !(draftNow.openIdentityReviews && Object.prototype.hasOwnProperty.call(draftNow.openIdentityReviews, review))
      && draftNow.identityResolved?.[review]?.how === 'user';
  } catch (error) { closed = false; }
  if (closed && shown.mall) discardedHoldMalls.add(shown.mall); // 메모리 전용(안내 표시용)
  conflictMessage = closed ? ''
    : result?.status === 'stale' ? '그사이 이 기록이 바뀌어 처리하지 않았습니다. 목록을 다시 불러왔습니다.'
    : result?.status === 'invalid' ? (result.error || '이 기록에는 폐기를 쓸 수 없습니다.')
    : `처리 결과를 확인하지 못했습니다(${result?.error || result?.status || '응답 없음'}). 기록은 그대로 보존됩니다. 잠시 후 다시 확인해 주세요.`;
  try { await sync.refreshConflicts(); } catch (error) { /* 표시 갱신 실패 */ }
  if (closed) {
    const legacyLeft = conflictList.some(entry => entry.mall === shown.mall && hasLegacyCandidate(entry, draft?.items));
    showSyncNotice(`보류된 장바구니 기록을 폐기했습니다(현재 목록 유지).${legacyLeft ? ` ${LEGACY_HOLD_GUIDANCE}` : ''}`);
  }
  renderConflictDialog();
}
function renderConflictDialog() {
  const record = conflictList[0];
  if (!record) return;
  $('conflictCount').textContent = `미해결 충돌 ${conflictList.length}건 (오래된 순서로 하나씩 확인합니다)`;
  for (const id of ['conflictKeepCurrent', 'conflictUseIncoming', 'conflictApply']) $(id).hidden = Boolean(record.legacyReview || (record.identityReview && !record.missing));
  if (record.legacyReview) return renderLegacyPanel(record);
  if (record.identityReview && !record.missing) return renderIdentityPanel(record);
  if (record.missing) {
    // P1-R6(R12): 열린 표식은 있는데 상세 기록이 없음 — 해결 여부·값을 알 수 없으므로 해결 처리하지 않는다.
    $('conflictSummary').innerHTML = `<p class="conflict-message">무결성 오류: 이 충돌은 미해결로 기록되어 있지만 상세 기록(${escapeHtml(record.key)})이 누락되었습니다. 어떤 값을 남길지 알 수 없어 해결 처리하지 않으며, 상세 기록이 복구될 때까지 Excel 생성을 막습니다. 백업(draftBackup:*)이나 다른 기기의 데이터로 복구가 필요합니다.</p>${conflictMessage ? `<p class="conflict-message">${escapeHtml(conflictMessage)}</p>` : ''}`;
    $('conflictBody').innerHTML = '';
    return;
  }
  if (!Array.isArray(record.items)) {
    // P1-R2 형식 기록: 편집기 버전 전체를 보존한 기록
    $('conflictSummary').innerHTML = `<p>이전 형식의 충돌 기록입니다. 보존된 편집기 버전(${(record.local?.items || []).length}개 품목)을 적용하거나 현재 목록을 유지할 수 있습니다.</p>${conflictMessage ? `<p class="conflict-message">${escapeHtml(conflictMessage)}</p>` : ''}`;
    $('conflictBody').innerHTML = '';
    return;
  }
  $('conflictSummary').innerHTML = `<p>${escapeHtml(sourceLabel(record))}에서 저장하려던 값이 그사이 다른 창에서 바뀐 품목과 겹쳤습니다(${record.items.length}개 품목). 품목마다 남길 값을 고르세요. 고르지 않은 값은 백업에 남습니다.</p>${conflictMessage ? `<p class="conflict-message">${escapeHtml(conflictMessage)}</p>` : ''}`;
  $('conflictBody').innerHTML = record.items.map((entry, index) => entry.kind === 'import-update' ? s2Fieldset(entry, index, record) : `<fieldset data-item="${escapeHtml(entry.itemId)}">
      <legend>${escapeHtml((entry.incoming || entry.current || {}).name || '품목')}${entry.kind === 'import-replace' ? ' — 다시 가져오기에서 교체 대상' : ''}</legend>
      <label><input type="radio" name="conflict-${index}" value="incoming"> ${escapeHtml(sourceLabel(record))}에서 저장하려던 값: ${escapeHtml(describeItem(entry.incoming))}</label>
      <label><input type="radio" name="conflict-${index}" value="current"> 현재 목록 값: ${escapeHtml(describeItem(entry.current))}</label>
    </fieldset>`).join('');
}
function openConflictDialog() {
  if (!conflictList.length) return;
  renderConflictDialog();
  if (!$('conflictDialog').open) $('conflictDialog').showModal();
}
// storage-design §14-3-4(정책 ③) 편집기 거부 사유 — 코드별 고정 안내 문구(코드는 화면에 보이지 않음). 그 밖의 invalid 는 기존 문구(choice-missing).
const RESOLVE_REASON_TEXT = {
  'meta-conflict': "현재 목록 값과 저장하려던 값의 상품 식별 정보(판매자·상품·옵션 근거)가 서로 달라 자동으로 적용하지 않았습니다. '현재 목록 값'을 고르거나, 장바구니를 다시 가져와 식별 정보를 확인해 주세요. 충돌은 그대로 남아 있습니다.",
  'restore-base-missing': "삭제된 품목을 복원할 식별 정보 기준이 없어 자동으로 복원하지 않았습니다. '현재 목록 값'(삭제 유지)을 고르거나 품목을 직접 추가해 주세요.",
  'tombstone-generation-mismatch': "삭제 기록이 이 품목의 다른 버전을 가리켜 자동으로 복원하지 않았습니다. '현재 목록 값'을 고르거나 품목을 직접 추가해 주세요."
};
async function resolveCurrent(choices) {
  const record = conflictList[0];
  if (!record) return;
  if (record.missing) {
    conflictMessage = '상세 기록이 누락된 충돌은 해결할 수 없습니다. 상세 기록이 복구되면 다시 선택할 수 있습니다.';
    return renderConflictDialog();
  }
  const result = await sync.resolve(record.id, choices, record.gen);
  conflictMessage = result.status === 'applied' || result.status === 'duplicate' ? ''
    : result.status === 'already-resolved' ? '이 충돌은 이미 다른 창에서 해결되었습니다. 목록을 최신 상태로 다시 표시했습니다.'
    : result.status === 'missing-conflict' ? '충돌 기록을 찾을 수 없어 적용하지 않았습니다(해결 완료로 추정하지 않음). 목록을 다시 확인해 주세요.'
    : result.status === 'rejected' && result.kind === 'not-open' ? '해결 여부를 확인할 수 없는 과거 충돌이라 적용하지 않고 검토 대상으로 보관했습니다. 현재 목록은 바뀌지 않았습니다.'
    : result.status === 'rejected' ? `충돌 해결 요청이 적용되지 않고 보관되었습니다(${result.reason || '사유 미상'}).`
    : result.status === 'stale' ? '그사이 다른 창에서 이 품목이 다시 바뀌어 적용하지 않았습니다. 최신 값으로 다시 표시했으니 다시 선택해 주세요.'
    : result.code === 'legacy-unsupported' ? '이전 버전 충돌 기록의 값은 적용하거나 자동으로 해결할 수 없습니다. 구형 기록은 복구가 필요한 상태로 유지되며 Excel 생성이 차단됩니다.'
    : result.status === 'invalid' && RESOLVE_REASON_TEXT[result.code] ? RESOLVE_REASON_TEXT[result.code] // §14-3-4 사유 코드별 고정 문구(P2DE-EDITOR-REASON)
    : result.status === 'invalid' ? '모든 품목의 값을 선택해 주세요.'
    : `충돌 해결 저장에 실패했습니다(${result.error || '반영을 확인하지 못함'}). 충돌 기록은 그대로 보존되어 있습니다. 다시 시도해 주세요.`;
  renderConflictDialog();
  if (!conflictMessage && conflictList.length) showSyncNotice(`충돌 1건을 해결했습니다. 남은 충돌 ${conflictList.length}건을 계속 확인해 주세요.`);
  else if (!conflictMessage) showSyncNotice('모든 저장 충돌을 해결했습니다. 해결 전 값은 충돌별 백업(draftBackup:*)에 보관됩니다.');
}
// P2-2d3 2차(§13-8 S2, 결정 ② A): 장바구니 값과 직접 고친 값이 다른 필드마다 기준·현재·장바구니 값과 라디오(필드별 선택).
//  quantityStatus 는 quantity 와, shipping(배송비 상태)은 totalPrice 와 한 묶음(조정자 s2ChoiceKeys 와 같은 규칙).
const S2_UNIT_OF = { quantityStatus: 'quantity', shipping: 'totalPrice' };
const S2_LABEL = { name: '품명', quantity: '수량', quantityStatus: '수량 상태', totalPrice: '총금액', shipping: '배송비 상태' };
const s2ChoiceKeys = fields => Object.keys(fields || {}).filter(field => !(S2_UNIT_OF[field] && Object.prototype.hasOwnProperty.call(fields, S2_UNIT_OF[field])));
const s2Value = (field, value) => {
  if (value === null || value === undefined) return '없음(이전 버전 품목 — 기준값 없음)';
  if (field === 'totalPrice') return HelperUtils.won(value);
  if (field === 'quantityStatus') return value === 'unknown' ? '확인 필요' : '확인됨';
  if (field === 'shipping') return ({ paid: '유료', free: '무료배송', unknown: '미확인' })[value] || String(value);
  return String(value);
};
// 계획 B(사용자 승인 2026-12-04, §13-7 3): 편집기 저장이 만든 S2(opType 'patch')는 장바구니에서 반영된 현재 목록 값과 편집기에서 저장하려던 값을 고른다.
//  알려진 한계(재설계 없음): 이 S2 를 해결한 뒤에는 백업 되돌리기로 이전 값을 복원할 수 없다 — 편집기 S2 에만 안내한다.
const S2_TEXT = {
  import: { base: '기준(마지막으로 반영한 장바구니 값)', current: '현재 목록 값(직접 고친 값)', incoming: '장바구니 값', legend: '장바구니 값과 직접 고친 값이 다름' },
  patch: { base: '기준(편집기가 열 때 값)', current: '현재 목록 값(장바구니에서 반영)', incoming: '편집기에서 저장하려던 값', legend: '장바구니에서 반영된 값과 편집기에서 저장하려던 값이 다름' }
};
const S2_NO_RESTORE_NOTICE = '이 확인을 해결한 뒤에는 백업 되돌리기로 이전 값을 복원할 수 없습니다. 고르기 전에 두 값을 확인하세요(고르지 않은 값은 백업 기록에 남습니다).';
function s2Fieldset(entry, index, record) {
  const text = record?.opType === 'patch' ? S2_TEXT.patch : S2_TEXT.import;
  const item = (draft?.items || []).find(candidate => candidate.id === entry.itemId);
  if (!item) {
    // 삭제된 품목의 S2(사용자 승인 2026-12-04): 고를 값이 없으므로 이 확인 기록만 닫는 선택(discard)만 보여 준다 — 품목·값을 되살리지 않는다.
    const name = entry.observed?.name || '품목';
    return `<fieldset data-item="${escapeHtml(entry.itemId)}" data-kind="import-update" data-absent="1"><legend>${escapeHtml(name)} — 현재 목록에 없는 품목의 장바구니 값 확인 기록</legend>
      <p>이 품목은 현재 목록에 없습니다(목록에서 지운 품목). 남길 값을 고를 수 없으며, 이 확인 기록만 닫을 수 있습니다. 품목이나 값을 되살리지 않습니다. 원래 기록은 백업(draftBackup)에 보관됩니다.</p>
      <label><input type="radio" name="conflict-${index}-discard" value="discard"> 이 확인 기록만 닫기(품목·값을 되살리지 않음)</label></fieldset>`;
  }
  const rows = s2ChoiceKeys(entry.fields).map(field => {
    // Codex M-D3P2-3: 한 선택이 함께 바꾸는 종속 필드(quantity+quantityStatus, totalPrice+shipping)의 기준·현재·장바구니 값을 모두 보여 준다
    const unit = [field, ...Object.keys(S2_UNIT_OF).filter(dep => S2_UNIT_OF[dep] === field && Object.prototype.hasOwnProperty.call(entry.fields, dep))];
    const side = key => unit.map(name => `${S2_LABEL[name] || name} ${s2Value(name, entry.fields[name][key])}`).join(' · ');
    const names = unit.map(name => S2_LABEL[name] || name);
    const note = unit.length > 1 ? `<p class="hint">이 선택은 ${escapeHtml(names.join('·'))}을(를) 함께 바꿉니다(따로 고를 수 없음).</p>` : '';
    return `<div class="s2-field" data-s2-field="${escapeHtml(field)}"><p><b>${escapeHtml(names.join(' + '))}</b> · ${escapeHtml(text.base)}: ${escapeHtml(side('base'))}</p>${note}
      <label><input type="radio" name="conflict-${index}-${escapeHtml(field)}" data-field="${escapeHtml(field)}" value="current"> ${escapeHtml(text.current)}: ${escapeHtml(side('current'))}</label>
      <label><input type="radio" name="conflict-${index}-${escapeHtml(field)}" data-field="${escapeHtml(field)}" value="incoming"> ${escapeHtml(text.incoming)}: ${escapeHtml(side('incoming'))}</label></div>`;
  }).join('');
  const notice = record?.opType === 'patch' ? `<p class="note" data-notice="s2-no-restore">${escapeHtml(S2_NO_RESTORE_NOTICE)}</p>` : '';
  return `<fieldset data-item="${escapeHtml(entry.itemId)}" data-kind="import-update"><legend>${escapeHtml(item?.name || '품목')} — ${escapeHtml(text.legend)}</legend>${notice}${rows}</fieldset>`;
}
function choicesFor(value) {
  const record = conflictList[0];
  if (!Array.isArray(record?.items)) return { all: value };
  return Object.fromEntries(record.items.map(entry => [entry.itemId, entry.kind === 'import-update' ? Object.fromEntries(s2ChoiceKeys(entry.fields).map(field => [field, value])) : value]));
}
$('conflictApply').addEventListener('click', () => {
  const record = conflictList[0];
  if (!record) return;
  if (!Array.isArray(record.items)) { conflictMessage = '이전 형식 기록은 아래 두 버튼 중 하나를 선택해 주세요.'; return renderConflictDialog(); }
  const choices = {};
  let incomplete = false;
  for (const fieldset of $('conflictBody').querySelectorAll('fieldset')) {
    if (fieldset.dataset.kind === 'import-update' && fieldset.dataset.absent) {
      const entry = record.items.find(candidate => candidate.itemId === fieldset.dataset.item);
      if (!entry || !fieldset.querySelector('input[type=radio][value="discard"]:checked')) { incomplete = true; continue; }
      choices[fieldset.dataset.item] = Object.fromEntries(s2ChoiceKeys(entry.fields).map(field => [field, 'discard']));
      continue;
    }
    if (fieldset.dataset.kind === 'import-update') {
      const entry = record.items.find(candidate => candidate.itemId === fieldset.dataset.item);
      const picked = {};
      for (const input of fieldset.querySelectorAll('input[type=radio][data-field]:checked')) picked[input.dataset.field] = input.value;
      if (!entry || s2ChoiceKeys(entry.fields).some(field => !picked[field])) { incomplete = true; continue; }
      choices[fieldset.dataset.item] = picked;
      continue;
    }
    const checked = fieldset.querySelector('input[type=radio]:checked');
    if (checked) choices[fieldset.dataset.item] = checked.value;
  }
  if (incomplete || Object.keys(choices).length < record.items.length) {
    conflictMessage = '모든 품목마다 남길 값을 선택해 주세요. 선택하기 전에는 어느 쪽도 버리지 않습니다.';
    return renderConflictDialog();
  }
  const discards = Object.values(choices).filter(choice => choice && typeof choice === 'object' && Object.values(choice).includes('discard')).length;
  if (discards) return resolveWithDiscard(record, choices, discards);
  resolveCurrent(choices);
});
// 삭제된 품목의 S2 닫기(사용자 승인 2026-12-04): 2단계 확인 → 저장소 새 판독으로 기록 세대(gen)·품목 부재 재확인 → 제출(seenGen 필수) →
//  응답 applied + 새 판독에서 표식 부재·해결 증거(resolved[conflictId].r = 이 요청) 확인 시에만 성공으로 표시.
async function resolveWithDiscard(record, choices, discards) {
  if (!confirm(`목록에 없는(지운) 품목 ${discards}개의 장바구니 값 확인 기록을 닫을까요?\n\n품목이나 값을 되살리지 않습니다. 원래 기록은 백업에 보관됩니다.`)) return;
  if (!confirm('다시 확인합니다: 지운 품목은 되살리지 않고 이 확인 기록만 닫습니다. 닫을까요?')) return;
  const discarded = Object.keys(choices).filter(itemId => Object.values(choices[itemId] || {}).includes('discard'));
  let fresh;
  let freshDraft;
  try {
    fresh = await DraftStore.listConflicts();
    freshDraft = (await chrome.storage.local.get('draft')).draft;
  } catch (error) { conflictMessage = `저장 상태를 다시 확인하지 못해 요청을 보내지 않았습니다(${error?.message || '저장소 조회 실패'}).`; return renderConflictDialog(); }
  const current = fresh.find(entry => !entry.identityReview && !entry.legacyReview && entry.id === record.id);
  const items = Array.isArray(freshDraft?.items) ? freshDraft.items : null;
  if (!current || typeof record.gen !== 'string' || current.gen !== record.gen || !items || discarded.some(itemId => items.some(item => item?.id === itemId))) {
    conflictMessage = '그사이 이 기록이나 품목이 바뀌었거나 이미 처리되어 요청을 보내지 않았습니다. 목록을 다시 불러왔습니다.';
    try { await sync.refreshConflicts(); } catch (error) { /* 표시 갱신 실패 */ }
    return renderConflictDialog();
  }
  const result = await sync.resolve(record.id, choices, record.gen);
  let closed = false;
  try {
    const draftNow = (await chrome.storage.local.get('draft')).draft;
    closed = ['applied', 'duplicate'].includes(result?.status) && draftNow && !(draftNow.openConflicts && Object.prototype.hasOwnProperty.call(draftNow.openConflicts, record.id))
      && draftNow.resolved?.[record.id]?.r === result.requestId;
  } catch (error) { closed = false; }
  conflictMessage = closed ? ''
    : result?.status === 'stale' ? '그사이 이 기록이나 품목이 바뀌어 적용하지 않았습니다. 최신 내용으로 다시 표시했으니 다시 골라 주세요.'
    : result?.status === 'invalid' ? '목록에 있는 품목에는 "기록만 닫기"를 쓸 수 없습니다. 적용하지 않았습니다.'
    : `처리 결과를 확인하지 못했습니다(${result?.error || result?.status || '응답 없음'}). 기록은 그대로 보존됩니다. 잠시 후 다시 확인해 주세요.`;
  try { await sync.refreshConflicts(); } catch (error) { /* 표시 갱신 실패 */ }
  renderConflictDialog();
  if (closed) showSyncNotice('목록에 없는 품목의 확인 기록을 닫았습니다(품목은 되살리지 않음, 원래 기록은 백업에 보관).');
}
$('conflictKeepCurrent').addEventListener('click', () => resolveCurrent(choicesFor('current')));
$('conflictUseIncoming').addEventListener('click', () => resolveCurrent(choicesFor('incoming')));
$('conflictLater').addEventListener('click', () => $('conflictDialog').close('later'));
// ---- 저장 대기열 상태 (P1-R4) ----------------------------------------------------------
// background 가 저장소 오류로 멈췄거나(뒤 요청은 무결성을 위해 진행하지 않음), 적용하지 않고 보관한 요청이 있으면
// 원인과 건수를 알리고 다시 시도할 수 있게 한다.
function showQueueStatus(status) {
  const el = $('queueNotice');
  const parts = [];
  if (status.state === 'blocked') parts.push(`백그라운드 저장이 멈춰 있습니다 — 대기 중인 저장 요청 ${status.pending}건. ${status.reason}`);
  // v1.2.0 Fix 2(사용자 승인 2026-12-05): 파일 교체 뒤 다시 로드(↻)하지 않아 이전 worker 가 남은 경우 안내(자동 감지 없음, 문구만)
  else if (status.pending > 0 && sync.state() === 'waiting') parts.push(`반영을 기다리는 저장 요청 ${status.pending}건이 있습니다. 이 상태가 계속되면 chrome://extensions에서 해당 확장 프로그램의 다시 로드(↻)를 눌러 주세요. 요청은 보관되어 다시 로드 뒤 자동 처리됩니다.`);
  if (status.review > 0) parts.push(`해결 여부를 확인할 수 없는 과거 충돌 기록 ${status.review}건을 목록 변경 없이 검토 대상으로 보관했습니다(Excel 은 막지 않음).`);
  if (status.legacyReviewOpen > 0) parts.push(`이전 버전 충돌 기록 ${status.legacyReviewOpen}건이 검토 대기 중입니다(검토를 마칠 때까지 Excel 생성이 막힙니다).`);
  if (status.quarantined > 0) parts.push(`적용하지 않고 보관한 저장 요청 ${status.quarantined}건이 있습니다(${status.quarantinedReasons.join(' / ')}).${status.quarantinedErrors ? ' 오류로 보관된 요청은 다시 시도할 수 있습니다.' : ' 필요한 변경은 편집기에서 다시 입력해 주세요.'}`);
  el.hidden = parts.length === 0;
  el.querySelector('.text').textContent = parts.join(' ');
  $('queueRetry').hidden = !(status.state === 'blocked' || status.pending > 0 || status.quarantinedErrors > 0);
}
$('queueRetry').addEventListener('click', async () => {
  $('queueRetry').disabled = true;
  try { showQueueStatus(await DraftStore.retryQueue()); sync.flush(); } finally { $('queueRetry').disabled = false; }
});
$('conflictOpen').addEventListener('click', openConflictDialog);
$('conflictBody').addEventListener('click', event => {
  const button = event.target.closest('button[data-action="s1-discard"]');
  if (button) discardHeldS1(button);
  const resolveButton = event.target.closest('button[data-action="s1-resolve"]');
  if (resolveButton) resolveS1(resolveButton);
});
function escapeHtml(value) { const d = document.createElement('div'); d.textContent = value; return d.innerHTML; }
function list(className, lines) { return `<ul class="${className}">${lines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`; }
function groupLabel(item, items = draft.items) {
  const names = HelperUtils.groupProducts(items, item);
  const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` 외 ${names.length - 3}개` : '');
  return `${item.source}${shown ? ` · 관련 상품: ${shown}` : ''}`;
}
function updateSummary() {
  const items = draft.items.map(HelperUtils.normalizeItem);
  $('count').textContent = items.length;
  $('grandTotal').textContent = HelperUtils.won(items.reduce((sum, item) => sum + item.totalPrice, 0));
  $('empty').style.display = items.length ? 'none' : 'block';
  const report = HelperUtils.inspect(items);
  const parts = [];
  if (report.errors.length) parts.push(list('errors', report.errors));
  if (report.warnings.length) parts.push(list('warnings', report.warnings));
  if (!report.errors.length && !report.warnings.length) parts.push('<p class="ok">✓ Excel로 내보낼 수 있습니다.</p>');
  else if (!report.errors.length) parts.push('<p class="notice">위 항목을 확인한 뒤 Excel로 내보낼 수 있습니다. 내보내기 직전에 확인 창이 한 번 더 표시됩니다.</p>');
  $('validation').innerHTML = parts.join('');
  showGmarketNotice(items);
}
// P2 안전 정책(사용자 승인 2026-11-23): 출처가 정확히 'G마켓' 인 행은 재확인을 안내한다(화면 표시만 — 저장 데이터·Excel 동작은 바꾸지 않는다).
//  P0-4(L-GM-P03-2): G마켓 가져오기 재개 — 현재 가져오기 상태와 이전 버전 행의 위험을 구분해 안내한다(표시 조건은 그대로).
const isGmarketRow = item => item?.source === 'G마켓';
// v1.2.4(사용자 승인 2026-12-21): 화면 표시만 — 저장 데이터를 읽기만 하고 고치지 않는다.
//  'G마켓 값 재확인' 을 숨기는 행은 아래를 모두 만족할 때뿐이다. 그 밖(이전 버전 행·승격 뒤 S2 미해결·사용자 수정·메타 손상·직접 입력)은 그대로 표시.
//  상품 행: 유효 goodscode origin(mall·evidence·confidence high) + 기준선 extracted(이름·수량·할인 적용 금액 형식 정상) = 현재 값
//   + origin.variant 가 문자열로 저장되어 있고 현재 쇼핑몰 옵션과 같음('' = 원래 옵션 없음, 키 없음·문자열 아님 = 원본 누락 → 표시)
//   + 수량 미확인·제외 기록 손상·확인 필요 issue(반올림 제외) 없음.
//  배송비 행: v1.2.1 이후 형식(shipping 객체·추출기 group) — 불확실성은 기존 '배송비 확인 필요' 가 따로 표시한다.
//  미해결 충돌·같은 상품 확인(S1)·구형 검토가 하나라도 있거나 아직 충돌 목록을 읽지 못했으면 모든 G마켓 행을 표시한다.
let gmarketReviewCount = null; // G마켓 표시용 충돌 목록 건수 — null = 아직 모름·조회 실패·변경 뒤 재판독 전(모두 표시)
let gmarketEpoch = 0;
const GM_CODE = /^goodscode:[A-Za-z0-9_-]+$/;
const gmObserved = src => { const n = HelperUtils.normalizeItem({ name: src.name, quantity: src.quantity, quantityStatus: src.quantityStatus, totalPrice: src.totalPrice, id: 'observed' }); return JSON.stringify([n.name, n.quantity, n.quantityStatus === 'unknown' ? 'unknown' : '', n.totalPrice]); };
function gmarketVerified(item, issues) {
  if (!gmarketWatch || gmarketReviewCount !== 0) return false;
  if (HelperUtils.isShipping(item)) return !HelperUtils.isLegacyShippingRow(item) && HelperUtils.isPlainObject(item.shipping.group) && ['paid', 'free', 'unknown'].includes(item.shipping.status);
  const o = item.origin, x = item.extracted;
  if (!HelperUtils.hasProductOrigin(item) || o.mall !== 'G마켓' || o.productEvidence !== 'goodscode' || o.confidence !== 'high' || !GM_CODE.test(o.product)) return false;
  if (!HelperUtils.isPlainObject(x) || typeof x.name !== 'string' || !Number.isFinite(x.quantity) || !Number.isFinite(x.totalPrice)) return false;
  if (!Object.prototype.hasOwnProperty.call(o, 'variant') || typeof o.variant !== 'string') return false;
  if (String(o.variant).replace(/\s+/g, ' ').trim() !== (item.optionText ?? '')) return false;
  if (item.quantityStatus === 'unknown' || (item.excluded !== undefined && !HelperUtils.isExcludedRecord(item.excluded))) return false;
  if (issues.some(issue => issue.type !== 'rounding')) return false;
  return gmObserved(item) === gmObserved(x);
}
const gmarketNeedsCheckCount = items => {
  const issues = HelperUtils.inspect(items).issues;
  return items.filter((item, index) => isGmarketRow(item) && !gmarketVerified(item, issues.filter(issue => issue.index === index))).length;
};
// Codex V124-M1(fail-closed): 다른 창·백그라운드가 충돌·같은 상품 확인(S1)·구형 검토 표식이나 그 상세 기록을 바꾸면,
//  새 충돌 목록을 다시 읽어 성공할 때까지 모든 G마켓 행을 표시한다(조회 실패면 계속 표시). 읽기·표시만 — 저장소에 쓰지 않는다.
const GM_REVIEW_MARKERS = ['openConflicts', 'openIdentityReviews', 'openLegacyReviews', 'resolved', 'metaTombstone']; // DraftStore.listConflicts 가 읽는 draft 필드 전부
const GM_REVIEW_PREFIXES = ['draftConflict:', 'draftConflictReview:', 'draftIdentityReview:']; // listConflicts 가 읽는 기록 키 전부
function gmarketReviewsMayHaveChanged(changesMap) {
  if (Object.keys(changesMap).some(key => GM_REVIEW_PREFIXES.some(prefix => key.startsWith(prefix)))) return true;
  const change = changesMap.draft;
  if (!change) return false;
  const marks = value => JSON.stringify(GM_REVIEW_MARKERS.map(field => (HelperUtils.isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, field) ? value[field] : '(absent)')));
  return !HelperUtils.isPlainObject(change.newValue) || marks(change.oldValue) !== marks(change.newValue);
}
// 변경 감시를 걸 수 없으면(비정상 환경) 충돌 목록을 확인된 것으로 보지 않는다 — 모든 G마켓 행 표시(fail-closed).
const gmarketWatch = typeof chrome !== 'undefined' && chrome?.storage?.onChanged && typeof chrome.storage.onChanged.addListener === 'function';
if (gmarketWatch) chrome.storage.onChanged.addListener((changesMap, area) => {
  if (area !== 'local' || !gmarketReviewsMayHaveChanged(changesMap)) return;
  gmarketReviewCount = null;
  refreshGmarketMarks();
  gmarketReread();
  sync.refreshConflicts().catch(() => { /* 공유 충돌 표시 갱신 실패 — G마켓 표시는 gmarketReread 결과만 따른다 */ });
});
// V124-M1-R1: 판독마다 세대 번호를 올리고, 가장 최근에 시작한 판독 결과만 반영한다(늦게 끝난 이전 판독은 버림). 실패면 모름(모두 표시).
function gmarketReread() {
  const epoch = ++gmarketEpoch;
  let read;
  try { read = Promise.resolve(DraftStore.listConflicts()); } catch (error) { read = Promise.reject(error); }
  read.then(list => { if (epoch !== gmarketEpoch) return; gmarketReviewCount = Array.isArray(list) ? list.length : null; refreshGmarketMarks(); },
    () => { if (epoch !== gmarketEpoch) return; gmarketReviewCount = null; refreshGmarketMarks(); });
}
// 충돌 목록이 바뀌면 행 표시·상단 안내만 다시 계산한다(값·저장 무변경).
function refreshGmarketMarks() {
  if (!draft || !Array.isArray(draft.items)) return;
  [...$('rows').children].forEach((tr, index) => { if (draft.items[index]) decorateRow(tr, index); });
  showGmarketNotice(draft.items.map(HelperUtils.normalizeItem));
}
function showGmarketNotice(items) {
  const count = gmarketNeedsCheckCount(items);
  $('gmarketNotice').hidden = count === 0;
  $('gmarketNotice').querySelector('.text').textContent = count
    ? `'G마켓 값 재확인' 표시가 있는 G마켓 행이 ${count}개 있습니다. G마켓 가져오기는 확인된 실제 장바구니 구조만 읽습니다(일부라도 읽지 못하면 저장하지 않음). 이전 버전(v1.1.2 이하)에서 가져온 G마켓 행은 할인 가격·옵션 구분이 잘못 저장되었을 수 있습니다. Excel을 만들기 전에 'G마켓 값 재확인' 표시가 있는 행의 할인 적용 금액·옵션·품목 수를 G마켓 장바구니 또는 주문 내역과 직접 대조해 주세요. 이전 버전에서 가져온 행은 실제 옵션 대신 규격 'EA'로 저장되었을 수 있으며, 원래 쇼핑몰 옵션 정보는 앱에서 복원할 수 없습니다(규격 칸은 직접 고칠 수 있습니다). 같은 상품의 옵션이 여러 개였다면 일부 행이 빠졌을 수 있습니다. 이미 만든 Excel 파일에는 출처 정보가 없어 파일만으로 G마켓 품목을 구분할 수 없으니, 그 파일의 할인 가격·옵션·품목 수도 원본 주문 내역과 별도로 대조해 주세요.`
    : '';
}
// 행의 확인 필요 표시(배지·강조·무료배송 버튼)를 현재 상태에 맞게 갱신한다.
function decorateRow(tr, index) {
  const item = draft.items[index];
  const issues = HelperUtils.inspect(draft.items).issues.filter(issue => issue.index === index);
  const shipping = HelperUtils.isShipping(item);
  const shippingUnknown = shipping && item.shipping.status === 'unknown';
  const shippingFree = shipping && item.shipping.status === 'free';
  const badges = [];
  if (shippingUnknown) badges.push(`<span class="badge warn">배송비 확인 필요</span><span class="hint">${escapeHtml(groupLabel(item))}</span>`);
  else if (shippingFree) badges.push(`<span class="badge ok">${item.shipping.confirmedByUser ? '무료배송 확인됨' : '무료배송'}</span><span class="hint">${escapeHtml(groupLabel(item))} · Excel 미포함</span>`);
  else if (shipping && item.shipping.confirmedByUser) badges.push('<span class="badge ok">배송비 확인됨</span>');
  if (HelperUtils.isExcludedRecord(item.excluded)) badges.push('<span class="badge warn" title="장바구니에서 체크 해제된 상품입니다. 목록에는 남아 있지만 Excel 에는 넣지 않습니다. 필요 없으면 삭제하세요.">Excel 제외(체크 해제)</span>'); // §13-17
  else if (item.excluded !== undefined) {
    badges.push('<span class="badge error" title="Excel 제외 상태 기록이 손상되어 Excel 을 만들 수 없습니다. 복구가 필요합니다.">제외 상태 손상</span>'); // Codex M-D3P2-1
    // M-81-2(사용자 승인 2026-12-04): 복구 선택 — Excel 에 포함(제외 해제) / Excel 제외로 기록(배송비 행은 제외 불가)
    badges.push(`<button type="button" class="icon-btn" data-repair="active" title="손상된 제외 기록을 지우고 이 품목을 Excel 에 포함합니다">Excel 에 포함으로 복구</button>${HelperUtils.isShipping(item) ? '' : '<button type="button" class="icon-btn" data-repair="excluded" title="이 품목을 Excel 제외(체크 해제)로 다시 기록합니다">Excel 제외로 복구</button>'}`);
  }
  if (item.quantityStatus === 'unknown') badges.push('<span class="badge error">수량 확인 필요</span>');
  if (isGmarketRow(item) && !gmarketVerified(item, issues)) badges.push('<span class="badge warn" title="할인 적용 금액·옵션·품목 수를 G마켓 장바구니 또는 주문 내역과 대조해 주세요">G마켓 값 재확인</span>');
  const rounding = issues.find(issue => issue.type === 'rounding');
  if (rounding) badges.push(`<span class="badge warn" title="${escapeHtml(rounding.message)}">${rounding.split ? 'Excel에서 2행으로 나눠 금액을 맞춤' : `단가 반올림 ${rounding.diff}원 차이`}</span>`);
  tr.querySelector('.badges').innerHTML = badges.join(' ');
  for (const button of tr.querySelectorAll('button[data-repair]')) button.addEventListener('click', () => repairExcluded(item.id, button.dataset.repair));
  tr.classList.toggle('needs-review', issues.length > 0);
  const freeButton = tr.querySelector('.free');
  if (freeButton) freeButton.style.display = shippingUnknown ? '' : 'none';
  const undoButton = tr.querySelector('.unconfirm');
  if (undoButton) undoButton.style.display = shippingFree ? '' : 'none';
  const deleteButton = tr.querySelector('.delete');
  deleteButton.title = shippingUnknown ? '미확인 배송비는 삭제 대신 금액 입력 또는 무료배송 확인으로 처리합니다' : '삭제';
}
// M-81-2 손상 excluded 복구(사용자 승인 2026-12-04): 2단계 확인 → 저장소 새 판독으로 그 품목의 저장 원값 excluded digest(token) 재확인 →
//  excluded-repair 제출 → 응답 applied/duplicate + 새 판독에서 복구 결과(active: excluded 없음, excluded: 정상 제외·이 요청 id)를 확인할 때만 성공 표시.
//  token = HelperUtils.srv1.digest(a2.realmCopy(excluded)).digest — 조정자와 같은 계산(화면에 표시된 값 기준, 저장 값이 다르면 요청하지 않음).
const excludedDigest = value => { const copy = HelperUtils.a2.realmCopy(value); if (!copy.ok) return null; const r = HelperUtils.srv1.digest(copy.value); return r.ok ? r.digest : null; };
async function repairExcluded(itemId, choice) {
  const item = (draft?.items || []).find(entry => entry.id === itemId);
  if (!item || item.excluded === undefined || HelperUtils.isExcludedRecord(item.excluded)) return;
  const token = excludedDigest(item.excluded);
  if (!token) { showSyncNotice('손상된 제외 기록을 읽을 수 없어 복구 요청을 보내지 않았습니다.'); return; }
  const label = choice === 'active' ? 'Excel 에 포함' : 'Excel 제외(체크 해제)';
  if (!confirm(`'${item.name}' 품목의 손상된 제외 상태를 "${label}"(으)로 복구할까요?\n\n품명·규격·수량·금액은 바뀌지 않습니다. 원래 손상 기록은 백업에 보관됩니다.`)) return;
  if (!confirm(`다시 확인합니다: ${choice === 'active' ? '이 품목이 Excel 에 들어갑니다' : '이 품목은 목록에 남지만 Excel 에는 들어가지 않습니다'}. 복구할까요?`)) return;
  let stored;
  try { stored = (await chrome.storage.local.get('draft')).draft; } catch (error) { showSyncNotice(`저장 상태를 다시 확인하지 못해 복구 요청을 보내지 않았습니다(${error?.message || '저장소 조회 실패'}).`); return; }
  const now = Array.isArray(stored?.items) ? stored.items.find(entry => entry && entry.id === itemId) : undefined;
  if (!now || now.excluded === undefined || HelperUtils.isExcludedRecord(now.excluded) || excludedDigest(now.excluded) !== token) {
    showSyncNotice('그사이 이 품목의 제외 상태가 바뀌었거나 이미 복구되어 요청을 보내지 않았습니다. 목록을 다시 확인해 주세요.');
    return;
  }
  let result;
  try { result = await DraftStore.submit({ type: 'excluded-repair', source: 'editor', itemId, recordDigest: token, choice }); } catch (error) { result = { status: 'error', error: error?.message }; }
  let repaired = false;
  try {
    const back = (await chrome.storage.local.get('draft')).draft;
    const after = Array.isArray(back?.items) ? back.items.find(entry => entry && entry.id === itemId) : undefined;
    repaired = ['applied', 'duplicate'].includes(result?.status) && Boolean(after)
      && (choice === 'active' ? after.excluded === undefined : HelperUtils.isExcludedRecord(after.excluded) && after.excluded.requestId === result.requestId);
  } catch (error) { repaired = false; }
  showSyncNotice(repaired ? `제외 상태를 복구했습니다(${label}). 원래 손상 기록은 백업에 보관했습니다.`
    : result?.status === 'stale' ? '그사이 이 품목의 제외 상태가 바뀌어 복구하지 않았습니다. 목록을 다시 확인해 주세요.'
    : result?.status === 'invalid' ? (result.error || '이 품목에는 이 복구를 쓸 수 없어 적용하지 않았습니다.')
    : `복구 결과를 확인하지 못했습니다(${result?.error || result?.status || '응답 없음'}). 품목은 그대로 보존됩니다. 잠시 후 다시 확인해 주세요.`);
}
// P1-R05: 무료배송 확인은 행을 지우지 않고 상태로 기록한다 (배송 그룹 sellerKey 연결 유지, Excel 에서는 제외).
function confirmFree(index) {
  const item = draft.items[index];
  if (!confirm(`${groupLabel(item)}\n\n이 배송 그룹이 장바구니에서 무료배송으로 확인되었습니까?\n확인을 누르면 '무료배송 확인됨'으로 기록되며, Excel에는 배송비 행이 포함되지 않습니다.`)) return;
  draft.items[index] = HelperUtils.normalizeItem({ ...item, totalPrice: 0, shipping: { ...item.shipping, status: 'free', confirmedByUser: true } });
  render(); saveNow();
}
function undoFree(index) {
  const item = draft.items[index];
  draft.items[index] = HelperUtils.normalizeItem({ ...item, totalPrice: 0, shipping: { ...item.shipping, status: 'unknown', confirmedByUser: false } });
  render(); saveNow();
}
// P1-R06: 미확인 배송비는 일반 품목처럼 지워 경고를 없앨 수 없다.
// 관련 상품이 남아 있으면 삭제하지 않고 상태 기반 처리(금액 입력·무료배송 확인·미확인 유지)를 안내한다.
// 관련 상품이 모두 삭제된 경우에만 누락 가능성을 확인받은 뒤 삭제한다.
function deleteRow(index) {
  const item = draft.items[index];
  if (HelperUtils.isShipping(item) && item.shipping.status === 'unknown') {
    if (HelperUtils.groupProducts(draft.items, item).length) {
      alert(`확인하지 않은 배송비는 삭제할 수 없습니다.\n\n${groupLabel(item)}\n\n삭제하면 이 배송 그룹의 배송비 누락 여부를 알 수 없게 됩니다. 장바구니에서 확인한 뒤 금액을 입력하거나 '무료배송 확인'을 누르세요.\n확인이 어려우면 미확인 상태로 두고 Excel을 만들 수 있습니다(미확인 배송비는 Excel에 포함되지 않습니다).`);
      return;
    }
    if (!confirm(`관련 상품이 남아 있지 않은 미확인 배송비입니다 (${item.source}).\n삭제하면 이 배송비의 누락 여부를 더 이상 확인할 수 없습니다. 삭제할까요?`)) return;
  }
  draft.items.splice(index, 1); render(); saveNow();
}
function render() {
  $('rows').innerHTML = '';
  draft.items.forEach((raw, index) => {
    const item = HelperUtils.normalizeItem(raw); draft.items[index] = item;
    const shipping = HelperUtils.isShipping(item);
    const shippingUnknown = shipping && item.shipping.status === 'unknown';
    const quantityUnknown = item.quantityStatus === 'unknown';
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${index + 1}</td>
      <td><input data-field="name" value="${escapeHtml(item.name)}" aria-label="${index + 1}행 품명">${item.optionText ? `<div class="hint option-hint" title="쇼핑몰 장바구니에 표시된 옵션입니다. Excel 규격 열에 자동으로 넣지 않습니다.">쇼핑몰 옵션: ${escapeHtml(item.optionText)}</div>` : ''}<div class="badges"></div></td>
      <td>${shipping
        ? `<input data-field="option" value="" readonly tabindex="-1" placeholder="-" aria-label="${index + 1}행 규격(배송비는 규격 없음)">`
        : `<input data-field="option" value="${escapeHtml(item.option)}" placeholder="비어 있음" title="입력한 규격이 Excel 규격 열에 그대로 들어갑니다" aria-label="${index + 1}행 규격">`}</td>
      <td><input class="num" data-field="quantity" type="number" min="1" value="${quantityUnknown ? '' : item.quantity}" placeholder="${quantityUnknown ? '확인 필요' : ''}" aria-label="${index + 1}행 수량"></td>
      <td><input class="num" value="${item.unitPrice.toLocaleString()}" readonly tabindex="-1"></td>
      <td><input class="num" data-field="totalPrice" type="number" min="0" value="${shippingUnknown ? '' : item.totalPrice}" placeholder="${shippingUnknown ? '금액 입력' : ''}" aria-label="${index + 1}행 총금액"></td>
      <td><span class="source">${escapeHtml(item.source)}</span></td>
      <td class="row-actions">${shipping ? '<button class="icon-btn free" title="장바구니에서 무료배송임을 확인한 경우 무료배송 확인으로 기록합니다">무료배송 확인</button><button class="icon-btn unconfirm" title="무료배송 확인을 취소하고 미확인 상태로 되돌립니다">확인 취소</button>' : ''}<button class="icon-btn detail" title="상세보기">상세</button><button class="icon-btn delete" title="삭제">삭제</button></td>`;
    tr.querySelectorAll('[data-field]').forEach(input => input.addEventListener('input', e => {
      const key = e.target.dataset.field;
      const value = ['quantity', 'totalPrice'].includes(key) ? Number(e.target.value) : e.target.value;
      const current = draft.items[index];
      current[key] = value;
      // 사용자가 수량을 입력하면 미확인 상태를 해제한다.
      if (key === 'quantity' && value >= 1) delete current.quantityStatus;
      // 사용자가 배송비 금액을 입력하면 사용자 확인 유료배송으로 기록한다(정규화에서 덮어쓰지 않음).
      // 금액을 지우거나 0을 입력하면 미확인으로 돌아간다 — 무료배송은 '무료배송 확인' 버튼으로만 기록한다.
      if (key === 'totalPrice' && HelperUtils.isShipping(current)) {
        current.shipping = value > 0
          ? { ...current.shipping, status: 'paid', confirmedByUser: true }
          : { ...current.shipping, status: 'unknown', confirmedByUser: false };
      }
      const normalized = HelperUtils.normalizeItem(current);
      draft.items[index] = normalized;
      tr.querySelector('td:nth-child(5) input').value = normalized.unitPrice.toLocaleString();
      decorateRow(tr, index);
      updateSummary(); scheduleSave();
    }));
    // 입력 확정(포커스 이동·Enter)은 디바운스를 기다리지 않고 즉시 저장한다.
    tr.querySelectorAll('[data-field]').forEach(input => input.addEventListener('change', () => sync.flush()));
    tr.querySelector('.delete').addEventListener('click', () => deleteRow(index));
    tr.querySelector('.detail').addEventListener('click', () => showDetail(draft.items[index]));
    tr.querySelector('.free')?.addEventListener('click', () => confirmFree(index));
    tr.querySelector('.unconfirm')?.addEventListener('click', () => undoFree(index));
    $('rows').appendChild(tr);
    decorateRow(tr, index);
  });
  updateSummary();
}
function showDetail(item) {
  // P2-1: 규격(Excel 규격 열)과 쇼핑몰 옵션 원문을 구분해 표시한다.
  const pairs = [['품명', item.name],
    ...(HelperUtils.isShipping(item) ? [] : [['규격', item.option || '(비어 있음)']]),
    ...(item.optionText ? [['쇼핑몰 옵션', item.optionText]] : []),
['수량', item.quantityStatus === 'unknown' ? '확인 필요' : item.quantity], ['단가', HelperUtils.won(item.unitPrice)], ['총금액', HelperUtils.won(item.totalPrice)], ['출처', item.source], ['상품 주소', item.url || '-']];
  if (HelperUtils.isShipping(item)) {
    const status = { paid: '유료배송 (금액 확인)', free: '무료배송 (Excel 미포함)', unknown: '확인 필요 (Excel 미포함)' }[item.shipping.status] || item.shipping.status;
    pairs.push(['배송비 상태', `${status}${item.shipping.confirmedByUser ? ' · 사용자 확인' : ''}`]);
    pairs.push(['배송 그룹', groupLabel(item)]);
    if (item.shipping.evidence) pairs.push(['추출 근거', item.shipping.evidence]);
  }
  $('detail').innerHTML = pairs.map(([k,v]) => `<dt>${k}</dt><dd>${k === '상품 주소' && item.url ? `<a href="${escapeHtml(item.url)}" target="_blank">상품 페이지 열기</a>` : escapeHtml(v)}</dd>`).join('');
  $('detailDialog').showModal();
}
// 짧은 시간 안의 반복 클릭으로 같은 파일이 여러 번 만들어지지 않게 잠근다.
let exportLocked = false;
let exportPending = false; // 확인 창이 열려 있고 사용자의 명시적 진행을 기다리는 중
let exportC1Key = null; // 확인 창을 띄운 C1 snapshot 품목 목록(canonical)
let exportC1Q3 = null; // 확인 창을 띄운 C1 snapshot 의 Q3 승인 대상(incomplete-confirmed 세대 + draft seq) — 그 시도에만 쓰고 소비
// H-SHIP-REKEY-DUP-1 (c)(Codex High, 사용자 승인 2026-12-05): Excel 파일 생성 직전 배송비 충돌 가드 — 같은 쇼핑몰의 활성(Excel 제외 아님) 유료 배송비 행끼리
//  비어 있지 않은 배송 그룹 members(추출기 memberKey = product|variant|line)가 같거나 겹치면 같은 배송 묶음 배송비가 두 번 들어갈 수 있으므로 파일을 만들지 않는다.
//  경고 후 진행 없음, 자동 합산·병합·삭제 없음, 미확인·무료 행은 Excel 행이 아니므로 대상 아님(상태·금액을 바꾸지 않음). 저장소에 이미 공존한 상태(손상·이전 상태)도 같은 판정.
//  위치: 실제 Excel 파일 생성은 writeExcel(유일한 XLSX.writeFile 호출) 한 곳 — 여기서 최종 차단하고, 같은 판정을 excelSnapshot(C1·C2)에도 넣어 확인 창 전에 안내한다.
const SHIPPING_CONFLICT_MESSAGE = '같은 배송 묶음의 유료 배송비가 두 번 들어 있어(배송비 충돌) Excel을 만들지 않았습니다. 목록의 배송비 행을 확인해 중복된 배송비를 정리하거나, 남아 있는 확인 요청을 해결한 뒤 다시 시도해 주세요.';
function shippingConflictOf(items) {
  const rows = (items || []).map(HelperUtils.normalizeItem)
    .filter(item => !HelperUtils.isExcludedRecord(item.excluded) && HelperUtils.isShipping(item) && item.shipping.status === 'paid')
    .map(item => ({ source: item.source, members: Array.isArray(item.shipping.group?.members) ? item.shipping.group.members.map(String) : [] }))
    .filter(row => row.members.length);
  for (let i = 0; i < rows.length; i++) {
    const mine = new Set(rows[i].members);
    for (let j = i + 1; j < rows.length; j++) if (rows[j].source === rows[i].source && rows[j].members.some(member => mine.has(member))) return SHIPPING_CONFLICT_MESSAGE;
  }
  return null;
}
function writeExcel(items) {
  const shippingConflict = shippingConflictOf(items);
  if (shippingConflict) { alert(shippingConflict); return false; }
  if (exportLocked) return false;
  exportLocked = true;
  $('exportBtn').disabled = true;
  setTimeout(() => { exportLocked = false; $('exportBtn').disabled = false; }, 1500);
  const rows = HelperUtils.exportRows(items);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{wch:42},{wch:32},{wch:10},{wch:10},{wch:16}];
  for (let row = 2; row <= rows.length; row++) {
    ws[`D${row}`].z = '0';
    ws[`E${row}`].z = '#,##0';
  }
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, '품목내역');
  XLSX.writeFile(wb, `에듀파인_품의업로드_${new Date().toISOString().slice(0,10)}.xlsx`);
  return true;
}
// ---- P2-2e2 Excel 재확인(사용자 결정 ② 2026-11-17, §14-3-9; 2026-12-04 승인 C) ----
//  C2: 파일을 만들기 직전 저장소를 다시 읽어 C1(행을 만든 snapshot)과 품목·일부 미확인 세대가 같을 때만 그 C2 snapshot 으로 만든다.
//  다르면 파일 없이 "바뀌었습니다 — 다시 확인할까요?"를 묻고, 승인하면 처음(C1)부터 다시 확인한다. 재확인은 최대 3회 — 그 뒤에도 바뀌면 중단·안내.
//  C3: 파일을 만든 직후 한 번 더 읽어 바뀌었으면 "변경 전 목록으로 만든 파일" 경고(제공 뒤 변경은 막을 수 없음 — W1 을 보장하지 않는다).
const EXPORT_RECHECK_MAX = 3;
const sameExportSnapshot = (a, b) => !a.blocked && !b.blocked && (a.q3 || null) === (b.q3 || null) && itemsKey(a.items) !== null && itemsKey(a.items) === itemsKey(b.items);
async function recheckOrStop(recheck) {
  if (recheck >= EXPORT_RECHECK_MAX) return alert('Excel을 만드는 동안 저장된 목록이 계속 바뀌어 Excel 생성을 중단했습니다. 다른 창의 편집·가져오기가 끝난 뒤 다시 시도해 주세요.');
  if (!confirm('Excel을 만드는 동안 저장된 목록이 바뀌었습니다. 바뀌기 전 목록으로는 파일을 만들지 않았습니다. 바뀐 목록으로 다시 확인할까요?')) return;
  return exportExcel(recheck + 1);
}
async function excelAfterProvide(provided) {
  const c3 = await excelSnapshot();
  if (!sameExportSnapshot(provided, c3)) alert('Excel 파일을 만든 직후 저장된 목록이 바뀌었습니다. 받은 파일은 변경 전 목록입니다. 최신 목록이 필요하면 Excel 만들기를 다시 눌러 주세요.');
}
async function provideExcel(c1, recheck) {
  const c2 = await excelSnapshot(); // C2 — 제공 직전
  if (c2.blocked) return alert(c2.blocked);
  if (!sameExportSnapshot(c1, c2)) return recheckOrStop(recheck);
  if (writeExcel(c2.items)) await excelAfterProvide(c2);
}
// 미확인 배송비·단가 반올림 차이가 남아 있으면 내보내기 직전에 확인 창을 띄운다.
// 창을 닫는 것만으로는 내보내지 않으며, "그대로 내보내기"를 명시적으로 눌러야 진행한다.
function openExportDialog(report, items, q3 = null) {
  const shipping = report.issues.filter(issue => issue.type === 'shipping');
  const rounding = report.issues.filter(issue => issue.type === 'rounding');
  const parts = [];
  if (shipping.length) {
    parts.push('<p class="lead">배송비를 확인하지 못한 항목이 있습니다. 실제 장바구니의 배송비를 확인해 주세요.</p>');
    parts.push(list('warnings', shipping.map(issue => `${issue.index + 1}행 · ${groupLabel(items[issue.index], items)}`)));
    parts.push(`<p class="note">미확인 배송비 ${shipping.length}건은 금액이 없어 Excel에 포함되지 않습니다. 배송비가 있다면 돌아가서 금액을 입력하세요.</p>`);
  }
  const rounded = rounding.filter(issue => !issue.split); // C-1: G마켓 2행 분할 항목은 금액 차이가 없다
  const split = rounding.filter(issue => issue.split);
  if (rounded.length) {
    parts.push('<p class="lead">단가 반올림으로 총금액과 차이가 나는 항목이 있습니다.</p>');
    parts.push(list('warnings', rounded.map(issue => `${issue.index + 1}행 · ${issue.message}`)));
    parts.push('<p class="note">Excel에는 반올림 단가가 기록됩니다. 장바구니 금액과 다르면 돌아가서 금액 또는 수량을 조정하세요.</p>');
  }
  if (split.length) {
    parts.push('<p class="lead">총금액이 수량으로 나누어떨어지지 않는 G마켓 항목이 있습니다.</p>');
    parts.push(list('warnings', split.map(issue => `${issue.index + 1}행 · ${issue.message}`)));
    parts.push('<p class="note">Excel에서 2행으로 나눠 금액을 맞춥니다(수량 합계·금액 합계는 장바구니와 같음).</p>');
  }
  $('exportBody').innerHTML = parts.join('');
  $('exportDialog').returnValue = '';
  exportC1Key = itemsKey(items); // C2 에서 같은 품목 목록인지 확인할 기준(C1 snapshot)
  exportC1Q3 = q3; // Q3 2차 승인을 받은 세대(없으면 null) — C2 에서 같아야 한다
  exportPending = true;
  $('exportDialog').showModal();
}
// A2(cond3:48·:81, E-B): 확인 필요 요청 blocker·그 기록 손상·audit 손상·검증 불가 대기 요청이 있으면 Excel 을 만들지 않는다.
//  생성 직전(C1)과 확인 창에서 진행할 때(C2) 각각 저장소를 다시 읽어 판정한다(메모리 상태로 판단하지 않음). 조회 실패도 차단.
//  M-D-4(Medium A): 판정마다 chrome.storage.local.get(null) snapshot 을 한 번만 읽어, 모든 차단 판정과 Excel 행(품목)을 그 같은 snapshot 에서 만든다
//  (메모리 draft.items 를 쓰지 않음). 반환 { blocked } 또는 { items } — items 는 기존과 같은 정규화(cleanDraft → normalizeItem).
async function excelSnapshot() {
  let all;
  try { all = await chrome.storage.local.get(null); } catch (error) {
    return { blocked: `저장 상태를 확인하지 못해 Excel 생성을 중단했습니다(${error?.message || '저장소 조회 실패'}). 잠시 후 다시 시도해 주세요.` };
  }
  // 2026-12-04(승인 C): 열린 저장 충돌·S1 등 충돌 목록 판정도 같은 snapshot 에서(Excel 직전 별도 조회 없이)
  let conflicts;
  try { conflicts = await DraftStore.listConflicts(all); } catch (error) {
    return { blocked: `저장 충돌 상태를 확인하지 못해 Excel 생성을 중단했습니다(${error?.message || '저장소 조회 실패'}). 잠시 후 다시 시도해 주세요.` };
  }
  if (conflicts.length) {
    const missing = conflicts.filter(entry => entry.missing).length;
    return { conflicts, blocked: `미해결 저장 충돌 ${conflicts.length}건이 있습니다${missing ? ` (그중 ${missing}건은 상세 기록이 누락되어 복구가 필요합니다)` : ''}. 충돌을 모두 해결한 뒤 Excel을 만들어 주세요.` };
  }
  const blocked = excelBlockOf(all);
  if (blocked) return { blocked };
  try {
    const raw = ownDraft(all);
    const items = DraftStore.cleanDraft(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : undefined).items.map(HelperUtils.normalizeItem);
    const q3 = q3KeyOf(raw);
    if (q3 === undefined) return { blocked: '일부 미확인 승인 상태(incomplete-confirmed)를 정확히 판독하지 못해 Excel 생성을 중단했습니다. 잠시 후 다시 시도해 주세요.' };
    // Codex M-D3P2-1(§13-17): Excel 제외 상태가 정확 형식이 아닌 품목이 있으면 그 품목을 넣을지 뺄지 알 수 없다 — 같은 snapshot 에서 차단(C1·C2 공통, fail-closed)
    const corruptExcluded = items.filter(item => item.excluded !== undefined && !HelperUtils.isExcludedRecord(item.excluded)).length;
    if (corruptExcluded) return { blocked: `Excel 제외 상태 기록이 손상된 품목 ${corruptExcluded}개가 있어 Excel을 만들 수 없습니다(제외 여부를 확인할 수 없음). 기록을 확인·복구한 뒤 다시 시도해 주세요.` };
    const shippingConflict = shippingConflictOf(items); // H-SHIP-REKEY-DUP-1 (c): 같은 snapshot 에서 차단(C1·C2 공통)
    if (shippingConflict) return { blocked: shippingConflict };
    return { items, q3: q3.key, q3Malls: q3.malls };
  } catch (error) {
    return { blocked: `저장된 품목 목록을 읽지 못해 Excel 생성을 중단했습니다(${error?.message || '형식 오류'}).` };
  }
}
// Codex b21033c 지적: canonical 계산 실패를 느슨한 JSON 문자열로 대체하지 않는다 — null(판독 실패) → Excel 차단(fail-closed).
const itemsKey = items => { try { return HelperUtils.canon(items); } catch (error) { return null; } };
// Q3(storage-design §14-3-9·§14-5, cond2 문구 5 "incomplete-confirmed 는 기존 별도 재승인 분기", 승인 2026-12-03): 같은 snapshot 의 incomplete-confirmed 원소
//  세대(쇼핑몰·requestId·seq)와 draft seq 를 승인 대상 key 로 만든다. 없으면 {key:null}. 판독 실패면 undefined(호출자 차단).
function q3KeyOf(raw) {
  try {
    const st = HelperUtils.p8.importStatusState(raw);
    if (st.state !== 'ok') return { key: null, malls: [] };
    const gens = Object.keys(st.valid).filter(mall => st.valid[mall].state === 'incomplete-confirmed').sort()
      .map(mall => [mall, st.valid[mall].requestId, st.valid[mall].seq]);
    if (!gens.length) return { key: null, malls: [] };
    return { key: HelperUtils.canon({ seq: raw.seq, gens }), malls: gens.map(gen => gen[0]) };
  } catch (error) { return undefined; }
}
const Q3_REASON = 'import-incomplete-confirmed';
function excelBlockOf(all) {
  const reasons = HelperUtils.a2.excelGate(all);
  if (reasons.length) return `확인되지 않은 저장 요청 또는 손상된 저장 기록이 있어 Excel을 만들 수 없습니다(${reasons.join(', ')}). 확인 필요 요청을 다시 입력하거나 폐기해 해결한 뒤 다시 시도해 주세요.`;
  // P-8 조건 ②(cond2 문구 5, cond3:81): 같은 snapshot 에서 importActiveBlocker 를 따로 평가한다 — 확인되지 않은 가져오기 실패,
  //  확인 기록 손상·무효, 미지 쇼핑몰 실패, 일부 미확인 승인 상태(incomplete-confirmed, Q3 화면 없음 — D-2), 격리 기록·손상이 있으면 차단.
  //  Q3: incomplete-confirmed 사유 하나만 남으면 차단하지 않고 Excel 시도마다 재고지·그 시도 1회 승인(exportExcel). 다른 사유가 함께 있으면 묻지 않고 차단.
  const allReasons = HelperUtils.p8.importActiveBlocker(Object.prototype.hasOwnProperty.call(all || {}, 'draft') ? all.draft : undefined);
  const importReasons = allReasons.every(reason => reason === Q3_REASON) ? [] : allReasons;
  if (importReasons.length) return `확인되지 않은 쇼핑몰 가져오기 실패 또는 손상된 가져오기 기록이 있어 Excel을 만들 수 없습니다(${importReasons.join(', ')}). 해당 쇼핑몰 장바구니를 다시 가져오거나 기록을 확인·복구한 뒤 다시 시도해 주세요.`;
  return null;
}
// ---- A2 확인 필요 요청(blocker) 해제(cond3:48 (a)(b)·:50) — 상태 영역 안내 + 목록 창. 해제 B(폐기)는 모든 종류, 해제 A(다시 적용)는 patch 만.
//  성공 표시는 응답 applied 이고 저장소를 다시 읽어 그 blocker 가 사라졌을 때만. 제출 직전 blockerId·recordDigest 재검증.
let blockerView = { state: 'absent', entries: {} };
const OP_LABEL = { patch: '품목 수정(patch)', resolve: '충돌 해결(resolve)', 'legacy-apply': '이전 버전 충돌 적용(legacy-apply)', 'legacy-ack': '이전 버전 충돌 확인(legacy-ack)', 'restore-backup': '백업 복구(restore-backup)' };
async function readBlockers() {
  const raw = (await chrome.storage.local.get('draft')).draft;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { state: 'absent', entries: {} };
  return HelperUtils.a2.containerState(raw, 'unverifiableRequests');
}
function rawSummary(entry) {
  const op = entry.rawOp || {};
  if (entry.opType === 'patch' && Array.isArray(op.changes)) return op.changes.map(change => change?.item ? `${change.item.name || '이름 없음'} (${change.id})` : `삭제: ${change?.id}`).join(', ');
  if (entry.opType === 'resolve') return `충돌 ${op.conflictId || '?'} 선택값`;
  if (entry.opType === 'restore-backup') return `백업 ${op.backupKey || '?'}`;
  return `충돌 ${op.conflictId || '?'}`;
}
async function refreshBlockers() {
  try { blockerView = await readBlockers(); } catch (error) { blockerView = { state: 'corrupt' }; }
  const notice = $('blockerNotice');
  if (blockerView.state === 'corrupt') {
    notice.querySelector('.text').textContent = '확인 필요 요청 기록이 손상되어 개발자 복구가 필요합니다. 복구 전에는 Excel을 만들 수 없습니다.';
    $('blockerOpen').hidden = true;
    notice.hidden = false;
    return;
  }
  const count = Object.keys(blockerView.entries).length;
  notice.hidden = count === 0;
  $('blockerOpen').hidden = count === 0;
  notice.querySelector('.text').textContent = count ? `확인 필요 요청 ${count}건이 있어 Excel을 만들 수 없습니다.` : '';
  if ($('blockerDialog').open) renderBlockers();
}
function renderBlockers() {
  const entries = Object.entries(blockerView.entries || {}).sort(([, a], [, b]) => a.createdAt - b.createdAt);
  $('blockerBody').innerHTML = entries.length ? entries.map(([blockerId, entry]) => `<fieldset data-blocker="${escapeHtml(blockerId)}">
      <legend>${escapeHtml(OP_LABEL[entry.opType] || entry.opType)}</legend>
      <p>원 요청 번호 ${escapeHtml(entry.sourceRequestId)} · 보관 ${escapeHtml(new Date(entry.createdAt).toLocaleString())} · 기록 ${escapeHtml(entry.recordDigest.slice(5, 13))}</p>
      <p>원문 요약: ${escapeHtml(rawSummary(entry))}</p>
      <details><summary>원문 전체</summary><pre>${escapeHtml(JSON.stringify(entry.rawOp, null, 2))}</pre></details>
      <div class="dialog-actions"><button type="button" class="secondary blocker-discard">적용하지 않고 폐기</button>${entry.opType === 'patch' ? '<button type="button" class="primary blocker-reapply">현재 목록 기준으로 다시 적용</button>' : ''}</div>
    </fieldset>`).join('') : '<p>확인 필요 요청이 없습니다.</p>';
}
// 화면에 그린 token 이 저장소의 현재 blocker 와 정확히 같은지 제출 직전에 다시 확인한다.
async function currentBlocker(blockerId, recordDigest) {
  const view = await readBlockers();
  if (view.state !== 'ok') return null;
  const entry = view.entries[blockerId];
  return entry && entry.recordDigest === recordDigest ? entry : null;
}
async function blockerGone(blockerId) {
  try { const view = await readBlockers(); return view.state === 'ok' || view.state === 'absent' ? view.entries[blockerId] === undefined : false; } catch (error) { return false; }
}
async function releaseBlocker(blockerId, mode) {
  const shown = blockerView.entries?.[blockerId];
  if (!shown) return;
  const message = text => { $('blockerMessage').textContent = text; };
  message('');
  const question = mode === 'discard'
    ? `이 요청은 적용되지 않으며 되돌릴 수 없습니다. 폐기할까요?\n\n${OP_LABEL[shown.opType] || shown.opType} · ${rawSummary(shown)}`
    : `현재 목록 기준으로 이 변경을 다시 적용할까요?\n\n${rawSummary(shown)}`;
  if (!confirm(question)) return;
  let entry;
  try { entry = await currentBlocker(blockerId, shown.recordDigest); } catch (error) { entry = null; }
  if (!entry) { message('그사이 이 기록이 바뀌었거나 이미 처리되어 요청을 보내지 않았습니다. 목록을 다시 불러왔습니다.'); return refreshBlockers(); }
  let op;
  if (mode === 'discard') op = { type: 'request-unverifiable-discard', source: 'editor', blockerId, recordDigest: entry.recordDigest };
  else {
    let raw;
    try { raw = (await chrome.storage.local.get('draft')).draft || {}; } catch (error) { message(`현재 목록을 확인하지 못해 다시 적용하지 않았습니다(${error?.message || '저장소 조회 실패'}). 확인 필요 기록과 원문은 그대로 보존됩니다.`); return; }
    const items = Array.isArray(raw.items) ? raw.items : [];
    const changes = (entry.rawOp.changes || []).map(change => ({ ...change, baseRev: raw.revs?.[change.id] ?? 0 }));
    // Codex 검증 반영: 삭제형(item 없음) 포함 모든 대상 품목이 현재 목록에 있어야 제출(없으면 no-op 적용으로 blocker 가 풀리지 않게)
    if (!changes.length || changes.some(change => !items.some(item => item.id === (change.id || change.item?.id)))) { message('현재 목록에 없는 품목이 있어 다시 적용할 수 없습니다. 폐기하거나 직접 다시 입력해 주세요.'); return; }
    op = { type: 'patch', source: 'editor', baseSeq: Number.isInteger(raw.seq) ? raw.seq : 0, changes, replacesUnverifiable: { blockerId, recordDigest: entry.recordDigest } };
  }
  let result;
  try { result = await DraftStore.submit(op); } catch (error) { result = { status: 'error', error: error?.message }; }
  const gone = result?.status === 'applied' && await blockerGone(blockerId);
  if (gone) message(mode === 'discard' ? '확인 필요 요청을 폐기했습니다(적용하지 않음).' : '현재 목록 기준으로 다시 적용했습니다. 확인 필요 요청이 해결되었습니다.');
  else if (result?.status === 'applied') message('변경은 저장됐지만 확인 필요 기록이 아직 남아 있습니다. 목록을 다시 확인해 주세요.');
  else if (result?.status === 'stale') message('그사이 기록이 바뀌어 처리하지 않았습니다. 목록을 다시 불러왔습니다.');
  else message(`처리 결과를 확인하지 못했습니다(${result?.error || result?.status || '알 수 없음'}). 확인 필요 기록과 원문은 그대로 보존됩니다.`);
  await refreshBlockers();
}
$('blockerOpen').addEventListener('click', async () => { $('blockerMessage').textContent = ''; await refreshBlockers(); renderBlockers(); if (!$('blockerDialog').open) $('blockerDialog').showModal(); });
$('blockerClose').addEventListener('click', () => $('blockerDialog').close());
$('blockerBody').addEventListener('click', event => {
  const button = event.target.closest('button');
  const id = event.target.closest('[data-blocker]')?.dataset.blocker;
  if (!button || !id) return;
  if (button.classList.contains('blocker-discard')) releaseBlocker(id, 'discard');
  else if (button.classList.contains('blocker-reapply')) releaseBlocker(id, 'reapply');
});
chrome.storage.onChanged?.addListener((changes, area) => { if (area === 'local' && changes.draft) { refreshBlockers(); refreshImport(); } });
// ---- P-8 조건 ② 가져오기 실패·격리 기록 확인(H-D-2, cond2 문구 5·8) — A2 와 같은 상태 영역 안내 + 한 dialog.
//  화면은 항상 저장소 전체를 새로 읽은 snapshot 으로 그린다(메모리 상태로 판단하지 않음). 처리는 한 번에 한 기록, 화면에 그린 token
//  (실패 세대 requestId·seq·ack digest / entryId·recordDigest / 손상 컨테이너 sourceDigest)을 확인 뒤 새 판독으로 다시 검증하고 같을 때만 제출한다.
//  성공 문구는 응답 status 가 applied 이고, 다시 읽은 저장소에서 기대 효과가 확인될 때만 표시한다. 일괄·무조건 초기화·저장소 직접 삭제 없음.
//  E4(승인 2026-12-03): 이동 못 한 원소 중 16KB 초과·digest 계산 가능 원소만 [원본 직접 폐기](영향 설명 + 별도 2차 확인, token = sourceKey·sourceRecordDigest).
//   그 밖(격리 상한 초과·저장 실패로 남은 ≤16KB 원소, 판독 불가)은 상태·사유만. incomplete-confirmed 는 Q3 — Excel 시도마다 재고지·1회 승인(exportExcel).
const P8 = HelperUtils.p8;
const ownDraft = all => (all && Object.prototype.hasOwnProperty.call(all, 'draft') ? all.draft : undefined);
const IMPORT_REASON_TEXT = {
  'draft-unreadable': '저장된 목록을 읽을 수 없음', 'import-status-corrupt': '가져오기 상태 기록 전체 손상',
  'import-status-unknown-key': '허용되지 않은 이름의 가져오기 상태 기록', 'import-status-invalid-element': '형식이 손상된 가져오기 상태 기록',
  'import-status-unknown-mall': '쇼핑몰을 알 수 없는 가져오기 실패', 'import-incomplete-confirmed': '일부 미확인 승인 상태(Excel 생성 때마다 재확인)',
  'import-ack-corrupt': '확인 기록 손상·무효', 'import-ack-stale': '확인한 뒤 목록이 바뀜(다시 확인 필요)', 'import-failure-unconfirmed': '확인되지 않은 가져오기 실패',
  'quarantine-corrupt': '격리 저장소 손상', 'quarantine-entries': '격리 기록 있음', 'import-check-failed': '가져오기 상태 판정 실패'
};
const STATE_TEXT = { incomplete: '일부만 읽힘(incomplete)', unsupported: '지원하지 않는 요청(unsupported)', 'incomplete-confirmed': '일부 미확인 승인(incomplete-confirmed)' };
const ACK_TEXT = { none: '확인 기록 없음', valid: '확인됨(유효)', 'ack-corrupt': '확인 기록 손상·무효(ack-corrupt)', 'ack-stale': '확인 뒤 목록이 바뀜(ack-stale)' };
// 표시 전용 안전 요약(전체 문자열은 title 로만). 저장소 값은 JSON 문자열로 바꿔 escape 한다.
const safeText = (value, max = 48) => { let text; try { text = typeof value === 'string' ? value : JSON.stringify(value); } catch (error) { text = '(표시 불가)'; } text = String(text ?? '(없음)'); return text.length > max ? `${text.slice(0, max)}…(${text.length}자)` : text; };
const shortDigest = digest => (typeof digest === 'string' ? digest.slice(5, 17) : '(없음)');
const mallItems = (draft, mall) => { const items = draft && Array.isArray(draft.items) ? draft.items : []; return items.filter(item => item && item.source === mall); };
// 실패 원소의 원 요청 원문(draftOpRejected:*) — rejection 이면 sourceRequestId, 아니면 requestId 로 찾는다(조정자 import-discard 와 같은 기준).
function heldOriginal(all, el) {
  const sourceId = typeof el.sourceRequestId === 'string' ? el.sourceRequestId : el.requestId;
  for (const [key, value] of Object.entries(all || {})) {
    if (key.startsWith('draftOpRejected:') && value && typeof value === 'object' && value.op && typeof value.op === 'object' && value.op.requestId === sourceId) return { key, op: value.op };
  }
  return null;
}
const rawContainerDigest = draft => {
  try { const own = Object.getOwnPropertyDescriptor(draft, 'importStatusQuarantine'); if (!own || !('value' in own)) return null; const copy = HelperUtils.a2.realmCopy(own.value); if (!copy.ok) return null; const r = HelperUtils.srv1.digest(copy.value); return r.ok ? r.digest : null; } catch (error) { return null; }
};
// snapshot → 화면 모델(token 포함). 같은 함수로 제출 직전 재검증한다.
function importModel(all) {
  const draft = ownDraft(all);
  const reasons = P8.importActiveBlocker(draft);
  const st = P8.importStatusState(draft);
  const q = P8.quarantineState(draft);
  const elements = Object.keys(st.valid).map(mall => {
    const el = st.valid[mall];
    const ack = P8.ACK_MALLS.includes(mall) && (el.state === 'incomplete' || el.state === 'unsupported') ? P8.ackValidity(draft, mall) : null;
    const digest = ack && !ack.valid ? P8.ackItemsDigest(draft, mall) : null;
    return { mall, el, ack: ack ? (ack.valid ? 'valid' : ack.reason) : null, digest: digest?.ok ? digest.digest : null, items: mallItems(draft, mall), held: mall === '(unknown)' ? heldOriginal(all, el) : null };
  });
  const entries = Object.values(q.entries || {}).sort((a, b) => a.seq - b.seq);
  const unmoved = st.state === 'ok' ? st.invalid.map(entry => ({ ...entry, check: P8.sourceDiscardCheck(draft, entry.key) })) : [];
  return { draft, reasons, st, q, elements, entries, unmoved, sourceDigest: q.state === 'corrupt' ? rawContainerDigest(draft) : null };
}
const failureCount = model => model.elements.filter(view => view.ack !== 'valid').length;
let importModelView = null;
let importLast = null; // 응답을 확인하지 못한 마지막 처리 { requestId, verify, success } — [다시 확인] 용(재제출 없음)
const importMessage = text => { $('importMessage').textContent = text; };
async function refreshImport() {
  let all;
  try { all = await chrome.storage.local.get(null); importModelView = importModel(all); } catch (error) { importModelView = { error: error?.message || '저장소 조회 실패' }; }
  const notice = $('importNotice');
  const model = importModelView;
  if (model.error) {
    notice.querySelector('.text').textContent = `가져오기 상태를 확인하지 못했습니다(${model.error}). 확인 전에는 Excel을 만들 수 없습니다.`;
    notice.hidden = false;
  } else {
    notice.hidden = model.reasons.length === 0;
    const onlyQ3 = model.reasons.length > 0 && model.reasons.every(reason => reason === 'import-incomplete-confirmed');
    const quarantine = model.q.state === 'corrupt' ? '격리 저장소 손상' : `격리 기록 ${model.entries.length}건`;
    const unmoved = model.st.state === 'corrupt' ? '가져오기 상태 기록 전체 손상' : `이동 못 한 손상 원소 ${model.st.invalid.length}건`;
    notice.querySelector('.text').textContent = onlyQ3
      ? '일부 미확인 승인 상태(incomplete-confirmed)의 쇼핑몰이 있습니다 — Excel을 만들 때마다 다시 확인·승인한 뒤 만들 수 있습니다. 같은 쇼핑몰 장바구니를 다시 완전히 가져오면 해제됩니다.'
      : model.reasons.length
      ? `가져오기 실패 확인 필요 ${failureCount(model)}건 / ${quarantine} / ${unmoved} — Excel을 만들 수 없습니다. 사유: ${model.reasons.map(reason => IMPORT_REASON_TEXT[reason] || reason).join(', ')}`
      : '';
  }
  if ($('importDialog').open) renderImport();
}
function renderElement(view) {
  const { mall, el } = view;
  const head = `<p><b>${escapeHtml(mall)}</b> · ${escapeHtml(STATE_TEXT[el.state] || el.state)}${el.code ? ` · 코드 ${escapeHtml(el.code)}` : ''}${el.reason ? ` · 사유 ${escapeHtml(safeText(el.reason, 80))}` : ''}</p>
    <p>실패 요청 번호 ${escapeHtml(el.requestId)} · 순번 ${escapeHtml(String(el.seq))}${el.sourceRequestId ? ` · 거절된 원 요청 ${escapeHtml(el.sourceRequestId)}` : ''}${view.ack ? ` · ${escapeHtml(ACK_TEXT[view.ack] || view.ack)}` : ''}</p>`;
  const data = `data-mall="${escapeHtml(mall)}" data-request="${escapeHtml(el.requestId)}"`;
  if (el.state === 'incomplete-confirmed') return `${head}<p class="note">일부 상품을 읽지 못한 채 확인된 가져오기입니다(일부 미확인). Excel을 만들 때마다 이 사실을 다시 알리고 그 1회에 대한 승인을 받습니다(다른 차단 사유가 있으면 묻지 않고 차단). 같은 쇼핑몰 장바구니를 다시 완전히 가져오면 해제됩니다.</p>`;
  if (mall === '(unknown)') {
    const op = view.held?.op;
    const summary = op ? `보존된 원 요청: 쇼핑몰 표기 ${escapeHtml(safeText(op.mall))} · 요청 시각 ${escapeHtml(safeText(op.createdAt))} · 품목 ${Array.isArray(op.items) ? op.items.length : '알 수 없음'}개 (${escapeHtml(view.held.key)})`
      : el.request && typeof el.request === 'object' ? '원 요청 요약이 실패 기록 안에 보존되어 있습니다.' : '';
    if (!summary) return `${head}<p class="conflict-message">보존된 원 요청을 찾지 못해 폐기할 수 없습니다(개발자 복구 필요).</p>`;
    return `${head}<p>${summary}</p><p class="note">쇼핑몰을 알 수 없는 실패는 확인으로 해제할 수 없습니다. 폐기하면 이 실패 기록만 지워지고 원 요청 원문 격리 사본은 보존됩니다.</p>
      <div class="dialog-actions"><button type="button" class="secondary" data-action="discard" ${data}>이 요청 폐기</button></div>`;
  }
  if (!P8.ACK_MALLS.includes(mall)) return head;
  const buttons = [];
  if (view.ack !== 'valid') buttons.push(`<button type="button" class="primary" data-action="ack" ${data}>확인</button>`);
  const recoverable = !Object.prototype.hasOwnProperty.call(el, 'sourceRequestId');
  if (recoverable) buttons.push(`<button type="button" class="secondary" data-action="recover" ${data}>실패 기록 다시 만들기</button>`);
  const items = view.items;
  return `${head}<p>현재 ${escapeHtml(mall)} 품목 ${items.length}개 · 총금액 ${escapeHtml(HelperUtils.won(items.reduce((sum, item) => sum + (Number(item.totalPrice) || 0), 0)))}. 장바구니와 대조한 뒤 [확인]을 누르면 이 목록 기준으로 실패를 확인한 것으로 기록합니다(목록이 바뀌면 다시 확인해야 합니다).</p>
    ${recoverable ? '<p class="note">[실패 기록 다시 만들기]는 새 실패 기록을 만들 뿐, 이것만으로 차단이 풀리지 않습니다(이어서 확인 필요).</p>' : ''}
    ${buttons.length ? `<div class="dialog-actions">${buttons.join('')}</div>` : ''}`;
}
function renderImport() {
  const model = importModelView;
  if (!model || model.error) { $('importBody').innerHTML = `<p class="conflict-message">저장 상태를 읽지 못했습니다(${escapeHtml(model?.error || '알 수 없음')}).</p>`; return; }
  const parts = [];
  parts.push(`<section data-section="status"><h3>쇼핑몰별 가져오기 실패</h3>${model.st.state === 'corrupt' ? '<p class="conflict-message">가져오기 상태 기록 전체가 손상되었습니다 — 개발자 복구 필요(화면에서 처리할 수 없음).</p>' : ''}${model.elements.length ? model.elements.map(view => `<fieldset data-element="${escapeHtml(view.mall)}">${renderElement(view)}</fieldset>`).join('') : '<p>가져오기 실패 기록이 없습니다.</p>'}</section>`);
  let quarantine;
  if (model.q.state === 'corrupt') {
    quarantine = `<p class="conflict-message">격리 저장소가 손상되었습니다. 재구성하면 손상된 원문 전체를 먼저 새 백업 기록(draftQuarantineBackup:*)에 쓰고 다시 읽어 확인한 뒤, 재구성 기록 1건이 든 새 격리 저장소로 바꿉니다. 아무것도 삭제하지 않으며, 재구성 뒤에도 그 기록이 남아 Excel 차단은 유지됩니다.</p>`
      + (model.sourceDigest ? `<p>손상 원문 digest ${escapeHtml(shortDigest(model.sourceDigest))}</p><div class="dialog-actions"><button type="button" class="secondary" data-action="rebuild" data-source="${escapeHtml(model.sourceDigest)}">격리 저장소 재구성</button></div>`
        : '<p class="conflict-message">손상 원문의 digest 를 계산할 수 없어 재구성할 수 없습니다 — 개발자 복구 필요.</p>');
  } else if (model.entries.length) {
    quarantine = model.entries.map(entry => `<fieldset data-qentry="${escapeHtml(entry.entryId)}">
      <p><b>격리 ${escapeHtml(String(entry.seq))}번</b> · ${entry.kind === 'container-rebuild' ? `재구성 기록(백업 ${escapeHtml(entry.backupKey)})` : `원래 이름 <span title="${escapeHtml(safeText(entry.sourceKey, 10000))}">${escapeHtml(safeText(entry.sourceKey))}</span>`} · ${escapeHtml(entry.kind)} / ${escapeHtml(entry.reason)}</p>
      <p>기록 ${escapeHtml(shortDigest(entry.recordDigest))} · ${escapeHtml(entry.digestVersion)} · 격리 ${escapeHtml(new Date(entry.at).toLocaleString())}</p>
      <div class="dialog-actions"><button type="button" class="secondary" data-action="qdiscard" data-entry="${escapeHtml(entry.entryId)}" data-digest="${escapeHtml(entry.recordDigest)}">격리 기록 폐기</button></div></fieldset>`).join('');
  } else quarantine = '<p>격리 기록이 없습니다.</p>';
  parts.push(`<section data-section="quarantine"><h3>격리 기록(${model.q.state === 'corrupt' ? '손상' : `${model.entries.length}건`})</h3>${quarantine}</section>`);
  if (model.st.state === 'ok' && model.unmoved.length) {
    const UNMOVED_TEXT = { movable: '16KB 이하 — 격리 저장소에 빈 칸이 생기면 자동으로 옮겨집니다(격리 기록을 확인·폐기해 칸을 비울 수 있음). 저장 용량 부족으로 옮기지 못한 경우에는 직접 폐기할 수 없습니다(원본 보존, 개발자 복구 필요).',
      'digest-unavailable': '기록 digest 를 계산할 수 없어 직접 폐기할 수 없습니다 — 개발자 복구 필요(원본 보존).', 'status-unreadable': '판독할 수 없어 처리할 수 없습니다 — 개발자 복구 필요.', 'not-invalid': '처리 대상이 아닙니다.' };
    const rows = model.unmoved.map(entry => `<fieldset data-unmoved="${escapeHtml(entry.key)}"><p><b><span title="${escapeHtml(safeText(entry.key, 10000))}">${escapeHtml(safeText(entry.key))}</span></b> · ${escapeHtml(entry.kind)} / ${escapeHtml(entry.reason)}</p>`
      + (entry.check.ok
        ? `<p>크기 ${escapeHtml(String(entry.check.bytes))} byte(16KB 초과 — 격리 저장소로 옮길 수 없음) · 원본 digest ${escapeHtml(shortDigest(entry.check.digest))}</p><p class="note">직접 폐기하면 이 원본 값이 삭제되고 격리 사본·백업이 남지 않습니다. 감사 기록에는 원래 이름과 digest 만 남습니다.</p><div class="dialog-actions"><button type="button" class="secondary" data-action="sdiscard" data-key="${escapeHtml(entry.key)}" data-digest="${escapeHtml(entry.check.digest)}">원본 직접 폐기</button></div>`
        : `<p class="conflict-message">${escapeHtml(UNMOVED_TEXT[entry.check.reason] || '직접 폐기할 수 없습니다 — 개발자 복구 필요.')}</p>`)
      + '</fieldset>').join('');
    parts.push(`<section data-section="unmoved"><h3>이동 못 한 손상 원소(${model.unmoved.length}건)</h3>${rows}<p class="conflict-message">격리 저장소로 옮기지 못한 기록이 남아 있는 동안 새 가져오기·Excel이 차단됩니다.</p></section>`);
  }
  $('importBody').innerHTML = parts.join('');
}
// 처리 종류별: 확인 문구(1~2회) · 새 판독 모델에서 token 재검증 · op · 성공 확인(새 판독) · 성공 문구.
function importAction(button) {
  const { action, mall, request, entry, digest, source } = button.dataset;
  const model = importModelView;
  const view = model?.elements?.find(v => v.mall === mall && v.el.requestId === request);
  if (action === 'ack') {
    if (!view || !view.digest) return { error: '확인 대상 목록을 계산할 수 없어 확인을 기록할 수 없습니다(품목 기록 형식 확인 필요).' };
    const items = view.items;
    return {
      questions: [`${mall} 가져오기 실패를 확인한 것으로 기록할까요?\n\n대상: ${mall} 품목 ${items.length}개 (${items.slice(0, 5).map(item => item.name || '(이름 없음)').join(', ')}${items.length > 5 ? ` 외 ${items.length - 5}개` : ''})\n장바구니와 대조한 이 목록 기준으로 기록되며, 목록이 바뀌면 다시 확인해야 합니다.`],
      same: fresh => { const v = fresh.elements.find(x => x.mall === mall); return Boolean(v && v.el.requestId === request && v.el.seq === view.el.seq && v.digest === view.digest); },
      op: { type: 'import-ack', source: 'editor', mall, statusRequestId: request, digestVersion: P8.ACK_VERSION, itemsDigest: view.digest },
      verify: all => P8.ackValidity(ownDraft(all), mall).valid,
      success: `${mall} 가져오기 실패 확인을 기록했습니다. 이 쇼핑몰은 더 이상 Excel을 막지 않습니다(목록이 바뀌면 다시 확인 필요).`
    };
  }
  if (action === 'recover') {
    if (!view) return { error: null };
    return {
      questions: [`${mall} 실패 기록을 새로 만들까요?\n\n이 처리만으로 차단이 풀리지 않습니다. 새 기록을 만든 뒤 [확인]이 필요합니다.`],
      same: fresh => { const v = fresh.elements.find(x => x.mall === mall); return Boolean(v && v.el.requestId === request && v.el.seq === view.el.seq && !Object.prototype.hasOwnProperty.call(v.el, 'sourceRequestId')); },
      op: { type: 'import-recover', source: 'editor', mall, statusRequestId: request },
      verify: (all, requestId) => { const st = P8.importStatusState(ownDraft(all)); const el = st.valid?.[mall]; return Boolean(el && el.requestId === requestId && el.recoveredFrom === request); },
      success: `${mall} 새 실패 기록을 만들었습니다. 이것만으로 Excel 차단이 풀리지 않습니다 — 목록을 확인한 뒤 [확인]을 눌러 주세요.`
    };
  }
  if (action === 'discard') {
    if (!view) return { error: null };
    const op = view.held?.op;
    const summary = op ? `원 요청: 쇼핑몰 표기 ${safeText(op.mall)} · 요청 시각 ${safeText(op.createdAt)} · 품목 ${Array.isArray(op.items) ? op.items.length : '알 수 없음'}개` : '원 요청 요약: 실패 기록 안';
    const heldKey = view.held?.key || null;
    return {
      questions: [`쇼핑몰을 알 수 없는 이 가져오기 요청을 폐기할까요?\n\n${summary}\n실패 요청 번호 ${request}`,
        `다시 확인합니다: 이 가져오기 실패 기록(쇼핑몰 '(unknown)')이 삭제되며 되돌릴 수 없습니다. 원 요청 원문의 격리 사본${heldKey ? `(${heldKey})` : ''}은 삭제하지 않고 보존됩니다. 폐기할까요?`],
      same: fresh => { const v = fresh.elements.find(x => x.mall === '(unknown)'); return Boolean(v && v.el.requestId === request && v.el.seq === view.el.seq && (v.held?.key || null) === heldKey); },
      op: { type: 'import-discard', source: 'editor', mall: '(unknown)', statusRequestId: request },
      verify: all => { const st = P8.importStatusState(ownDraft(all)); return st.state === 'ok' && st.valid['(unknown)']?.requestId !== request && (!heldKey || Object.prototype.hasOwnProperty.call(all, heldKey)); },
      success: '쇼핑몰을 알 수 없는 가져오기 실패 기록을 폐기했습니다. 원 요청 원문의 격리 사본은 보존되어 있습니다.'
    };
  }
  if (action === 'qdiscard') {
    const shown = model?.entries?.find(e => e.entryId === entry && e.recordDigest === digest);
    if (!shown) return { error: null };
    return {
      questions: [`격리 기록을 폐기할까요?\n\n격리 ${shown.seq}번 · ${shown.kind === 'container-rebuild' ? `재구성 기록(백업 ${shown.backupKey})` : `원래 이름 ${safeText(shown.sourceKey)}`} · ${shown.kind}/${shown.reason}\n기록 ${shortDigest(shown.recordDigest)} (${shown.digestVersion})\n\n이 격리 기록의 원래 값은 격리 저장소에서 영구히 삭제되며 되돌릴 수 없습니다.`],
      same: fresh => fresh.q.state === 'ok' && Boolean(fresh.q.entries[entry]) && fresh.q.entries[entry].recordDigest === digest,
      op: { type: 'import-quarantine-discard', source: 'editor', entryId: entry, recordDigest: digest },
      verify: all => { const q = P8.quarantineState(ownDraft(all)); return q.state === 'ok' && !Object.prototype.hasOwnProperty.call(q.entries, entry); },
      success: `격리 기록을 폐기했습니다(격리 ${shown.seq}번). 원래 값은 격리 저장소에서 삭제되었습니다.`
    };
  }
  if (action === 'sdiscard') {
    const key = button.dataset.key;
    const shown = model?.unmoved?.find(e => e.key === key && e.check.ok && e.check.digest === digest);
    if (!shown) return { error: null };
    return {
      questions: [`이동 못 한 가져오기 상태 원본을 직접 폐기할까요?\n\n원래 이름 ${safeText(key)} · ${shown.kind}/${shown.reason}\n크기 ${shown.check.bytes} byte(16KB 초과라 격리 저장소로 옮길 수 없음) · 원본 digest ${shortDigest(digest)}`,
        `다시 확인합니다: 이 원본 값은 삭제되며 되돌릴 수 없습니다. 격리 사본·백업을 만들지 않으며, 감사 기록에는 원래 이름과 digest 만 남습니다. 다른 기록은 바뀌지 않습니다. 폐기할까요?`],
      same: fresh => Boolean(fresh.unmoved?.find(e => e.key === key && e.check.ok && e.check.digest === digest)),
      op: { type: 'import-quarantine-source-discard', source: 'editor', sourceKey: key, sourceRecordDigest: digest },
      verify: all => {
        const draft = ownDraft(all);
        const st = P8.importStatusState(draft);
        const audits = draft && typeof draft === 'object' && draft.auditWarnings && typeof draft.auditWarnings === 'object' ? Object.values(draft.auditWarnings) : [];
        return st.state === 'ok' && !Object.prototype.hasOwnProperty.call(draft.importStatus || {}, key)
          && audits.some(entry => entry && entry.event === HelperUtils.a2.EVENTS.sourceDiscarded && entry.subjectId === key && entry.subjectDigest === digest);
      },
      success: '이동 못 한 가져오기 상태 원본을 폐기했습니다(감사 기록 남김). 원본은 복구할 수 없습니다.'
    };
  }
  if (action === 'rebuild') {
    if (!source || model?.sourceDigest !== source) return { error: null };
    return {
      questions: [`손상된 격리 저장소를 재구성할까요?\n\n먼저 손상된 원문 전체를 새 백업 기록(draftQuarantineBackup:*)에 쓰고 다시 읽어 확인한 뒤, 재구성 기록 1건이 든 새 격리 저장소로 바꿉니다. 아무것도 삭제하지 않습니다.\n재구성 뒤에도 Excel 차단은 유지됩니다(재구성 기록을 확인·폐기해야 함).`],
      same: fresh => fresh.q.state === 'corrupt' && fresh.sourceDigest === source,
      op: { type: 'import-quarantine-rebuild', source: 'editor', sourceDigest: source },
      verify: all => { const q = P8.quarantineState(ownDraft(all)); const rebuilt = q.state === 'ok' ? Object.values(q.entries).find(e => e.kind === 'container-rebuild' && e.sourceDigest === source) : null; return Boolean(rebuilt && Object.prototype.hasOwnProperty.call(all, rebuilt.backupKey)); },
      success: '격리 저장소를 재구성했습니다. 손상 원문은 백업 기록에 보존되었고, 재구성 기록 1건이 남아 Excel 차단은 유지됩니다.'
    };
  }
  return { error: null };
}
const CHANGED_TEXT = '그사이 이 기록이나 목록이 바뀌어 요청을 보내지 않았습니다. 목록을 다시 불러왔으니 다시 확인해 주세요.';
async function runImportAction(button) {
  importMessage('');
  $('importRecheck').hidden = true;
  importLast = null;
  const plan = importAction(button);
  if (plan.error !== undefined) { importMessage(plan.error || CHANGED_TEXT); return refreshImport(); }
  for (const question of plan.questions) if (!confirm(question)) return;
  // 확인 뒤 저장소를 새로 읽어 화면의 token 과 같은지 다시 검증한다(다르면 보내지 않음).
  let fresh;
  try { fresh = importModel(await chrome.storage.local.get(null)); } catch (error) { importMessage(`저장 상태를 다시 확인하지 못해 요청을 보내지 않았습니다(${error?.message || '저장소 조회 실패'}). 기록은 그대로 보존됩니다.`); return; }
  if (!plan.same(fresh)) { importMessage(CHANGED_TEXT); return refreshImport(); }
  const requestId = DraftStore.newRequestId();
  let result;
  try { result = await DraftStore.submit({ ...plan.op, requestId }); } catch (error) { result = { status: 'error', error: error?.message }; }
  const id = result?.requestId || requestId;
  let all = null;
  try { all = await chrome.storage.local.get(null); } catch (error) { all = null; }
  const confirmed = result?.status === 'applied' && all !== null && plan.verify(all, id);
  if (confirmed) importMessage(plan.success);
  else if (result?.status === 'applied') importMessage('처리됐다는 응답을 받았지만 저장소에서 결과가 확인되지 않았습니다. 기록은 보존되어 있으니 목록을 다시 확인해 주세요.');
  else if (result?.status === 'duplicate') importMessage('이미 처리된 요청으로 응답했습니다. 저장소에서 결과를 다시 확인해 주세요.');
  else if (result?.status === 'stale') importMessage(`그사이 기록이 바뀌어 처리하지 않았습니다(${result.code || 'stale'}). 목록을 다시 불러왔습니다.`);
  else if (result?.status === 'invalid') importMessage(`처리하지 않았습니다(${result.code || 'invalid'}): ${result.error || '요청이 현재 기록과 맞지 않음'}`);
  else {
    // 응답 유실·대기·검증 불가·오류: 요청은 보관되어 나중에 처리될 수 있다. 같은 요청을 다시 보내지 않고 [다시 확인]으로 저장소만 다시 읽는다.
    importLast = { requestId: id, verify: plan.verify, success: plan.success };
    importMessage(`처리 결과를 확인하지 못했습니다(${result?.error || result?.status || '응답 없음'}). 요청은 보관되어 나중에 처리될 수 있습니다. 다시 보내지 말고 [다시 확인]으로 저장소를 다시 읽어 주세요. 기존 기록은 그대로 보존됩니다.`);
    $('importRecheck').hidden = false;
  }
  await refreshImport();
}
// [다시 확인]: 재제출 없이 저장소를 다시 읽어, 그 요청의 완료 기록이 applied 이고 기대 효과가 보일 때만 처리 확인을 표시한다.
async function recheckImport() {
  const last = importLast;
  let all = null;
  try { all = await chrome.storage.local.get(null); } catch (error) { all = null; }
  if (!all) importMessage('저장 상태를 다시 읽지 못했습니다. 잠시 후 다시 확인해 주세요.');
  else if (last) {
    const draft = ownDraft(all);
    const done = draft && typeof draft === 'object' && draft.done && typeof draft.done === 'object' && Object.prototype.hasOwnProperty.call(draft.done, last.requestId) ? draft.done[last.requestId] : null;
    if (done && done.s === 'applied' && last.verify(all, last.requestId)) { importMessage(`처리된 것을 확인했습니다. ${last.success}`); importLast = null; $('importRecheck').hidden = true; }
    else if (done && done.s && done.s !== 'applied') { importMessage(`요청이 처리되지 않았습니다(${done.s}). 목록을 다시 확인해 주세요.`); importLast = null; $('importRecheck').hidden = true; }
    else importMessage('아직 처리 결과가 저장되지 않았습니다. 요청은 보관되어 있을 수 있으니 잠시 후 다시 확인해 주세요.');
  }
  await refreshImport();
}
$('importOpen').addEventListener('click', async () => { importMessage(''); $('importRecheck').hidden = true; await refreshImport(); renderImport(); if (!$('importDialog').open) $('importDialog').showModal(); });
$('importClose').addEventListener('click', () => $('importDialog').close());
$('importRecheck').addEventListener('click', recheckImport);
$('importBody').addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (button) runImportAction(button);
});
async function exportExcel(recheck = 0) {
  // R10-2 / P1-R6: 내보내기 직전에 저장소의 충돌 상태를 다시 조회한다(메모리 상태만으로 판단하지 않음) — 2026-12-04 부터 C1 snapshot(excelSnapshot) 안에서.
  // 조회 실패, 정상 미해결 충돌, 상세 기록 누락 충돌 중 하나라도 있으면 내보내지 않는다.
  // 아직 저장되지 않은 편집이 있으면 먼저 저장을 요청한다 — 행은 저장소 snapshot 에서 만들므로, 저장되지 않은 편집이 남으면 만들지 않는다.
  if (sync.hasUnsaved()) {
    await sync.flush();
    if (sync.hasUnsaved()) return alert('아직 저장되지 않은 편집이 있어 Excel 생성을 중단했습니다. 저장이 끝난(자동 저장됨) 뒤 다시 시도해 주세요.');
  }
  let snap = await excelSnapshot(); // C1 — 충돌·차단 판정과 행을 같은 snapshot 에서
  if (snap.conflicts) {
    alert(snap.blocked);
    try { await sync.refreshConflicts(); } catch (error) { /* 표시 갱신 실패는 차단에 영향 없음 */ }
    return openConflictDialog();
  }
  if (snap.blocked) return alert(snap.blocked);
  if (itemsKey(snap.items) === null) return alert('저장된 품목 목록을 정확히 판독하지 못해 Excel 생성을 중단했습니다. 품목 내용을 확인한 뒤 다시 시도해 주세요.');
  if (snap.q3) {
    // Q3 2차 승인: 이 시도에서만 쓰는 승인(저장하지 않음). 승인 창이 열린 동안 바뀌었을 수 있으므로 저장소를 다시 읽어 같은 세대·같은 품목일 때만 진행한다.
    if (!confirm(`장바구니 일부 미확인 상태입니다(${snap.q3Malls.join(', ')}: 일부 상품을 읽지 못한 채 확인만 된 가져오기).\n\n미확인 상품은 이 목록에 반영되지 않았을 수 있습니다. 실제 장바구니와 대조한 뒤, 이번 Excel 생성 1회에 한해 진행할까요?\n(다음 Excel 생성 때 다시 묻습니다. 같은 쇼핑몰 장바구니를 다시 완전히 가져오면 이 상태가 해제됩니다.)`)) return;
    const approved = snap;
    snap = await excelSnapshot();
    if (snap.blocked) return alert(snap.blocked);
    if (snap.q3 !== approved.q3 || itemsKey(snap.items) === null || itemsKey(snap.items) !== itemsKey(approved.items)) {
      return alert('일부 미확인 승인을 받는 동안 저장된 목록이나 가져오기 상태가 바뀌어 Excel을 만들지 않았습니다. Excel 만들기를 다시 누르면 최신 상태로 다시 확인합니다.');
    }
  }
  const items = snap.items;
  const report = HelperUtils.inspect(items);
  if (report.errors.length) return alert(`다음 내용을 확인해 주세요.\n\n${report.errors.join('\n')}`);
  if (report.warnings.length) return openExportDialog(report, items, snap.q3 || null);
  return provideExcel(snap, recheck);
}

$('addBtn').addEventListener('click', () => { draft.items.push(HelperUtils.normalizeItem({ name:'', quantity:1, totalPrice:0 })); render(); saveNow(); setTimeout(() => $('rows').querySelector('tr:last-child input')?.focus()); });
$('exportBtn').addEventListener('click', () => exportExcel(0));
$('dialogClose').addEventListener('click', () => $('detailDialog').close());
$('exportBack').addEventListener('click', () => $('exportDialog').close('back'));
// 돌아가기·Esc·창 닫기는 모두 취소이며, 저장된 미확인(unknown) 상태는 어떤 경우에도 바꾸지 않는다.
// 브라우저는 close 이벤트를 비동기로 보내므로, 창이 실제로 열려 있는지도 함께 확인한다.
$('exportDialog').addEventListener('cancel', () => { exportPending = false; });
$('exportDialog').addEventListener('close', () => { exportPending = false; });
$('exportAnyway').addEventListener('click', async () => {
  if (!exportPending || !$('exportDialog').open) return;
  exportPending = false;
  $('exportDialog').close('export');
  const c1 = exportC1Key;
  const c1q3 = exportC1Q3;
  exportC1Key = null;
  exportC1Q3 = null; // Q3 승인은 이 시도에서 소비
  const snap = await excelSnapshot(); // C2 — 확인 창이 열려 있는 동안 생긴 차단도 다시 확인(새 snapshot 한 번)
  if (snap.blocked) return alert(snap.blocked);
  if ((snap.q3 || null) !== c1q3) return alert('확인 창을 띄운 뒤 일부 미확인 가져오기 상태가 바뀌어 Excel을 만들지 않았습니다. Excel 만들기를 다시 눌러 주세요(다시 확인합니다).');
  // 확인 창에 보여 준 C1 snapshot 과 품목 목록이 정확히 같을 때만 그 C2 snapshot 으로 파일을 만든다.
  if (c1 === null || itemsKey(snap.items) !== c1) return alert('확인 창을 띄운 뒤 저장된 품목 목록이 바뀌어 Excel을 만들지 않았습니다. 목록을 다시 확인한 뒤 Excel 만들기를 다시 눌러 주세요.');
  if (writeExcel(snap.items)) await excelAfterProvide(snap); // C3
});
// 초기화도 저장 순서에 포함시켜, 진행 중이던 이전 저장이 늦게 끝나 지운 품목을 되살리지 않게 한다.
$('clearBtn').addEventListener('click', () => { if (!confirm('모든 품목을 삭제할까요?')) return; draft = DraftStore.defaultDraft(); render(); saveNow(); });

(async function init() {
  const raw = await DraftStore.readRaw();
  draft = DraftStore.cleanDraft(raw);
  render();
  // 남아 있는 충돌 기록(새로고침·탭 재시작)은 저장소에서 모두 다시 읽어 표시한다.
  await sync.initialize(raw);
  showSaveState(sync.state());
  await refreshBlockers();
  await refreshImport();
})();
