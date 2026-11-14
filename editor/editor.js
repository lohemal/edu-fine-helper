const $ = id => document.getElementById(id);
let draft;

// P1-R07 자동 저장: 저장 요청은 DraftStore.createAutoSaver 가 순서대로 하나씩 처리한다.
// 타이핑 중에는 250ms 디바운스, 입력 확정(change)·행 추가/삭제·상태 변경·탭 숨김 시에는 즉시 저장한다.
// 저장 결과로 draft 를 다시 대입하지 않는다(늦게 끝난 저장이 최신 편집이나 초기화를 되돌리지 않게).
const SAVE_TEXT = { saving: '저장 중…', pending: '저장 대기 중…', saved: '자동 저장됨', conflict: '저장 충돌 — 확인 필요', error: '저장 실패 — 눌러서 다시 시도' };
function showSaveState(state, error) {
  const el = $('saveState');
  el.textContent = SAVE_TEXT[state] || state;
  el.classList.toggle('error', state === 'error' || state === 'conflict');
  el.disabled = state !== 'error' && state !== 'conflict';
  el.title = state === 'error'
    ? `최근 편집을 저장하지 못했습니다 (${error?.message || '알 수 없는 오류'}). 이 탭을 닫으면 저장되지 않은 편집이 사라질 수 있습니다.`
    : '';
}
const saver = DraftStore.createAutoSaver({
  getDraft: () => draft,
  onState: showSaveState,
  onConflict: record => showConflict(record),
  onRemote: remote => { draft = remote; render(); showSyncNotice('다른 창에서 변경된 품목을 불러왔습니다.'); }
});
function scheduleSave() { saver.markDirty(); }
function saveNow() { saver.markDirty(); return saver.flush(); }
$('saveState').addEventListener('click', () => {
  if (saver.state() === 'error') saver.flush();
  else if (saver.state() === 'conflict') openConflictDialog();
});
// 탭 전환·최소화·닫기 직전에 즉시 저장을 시작한다(완료 여부는 브라우저가 보장하지 않음).
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saver.flush(); });
window.addEventListener('pagehide', () => { saver.flush(); });
// 저장되지 않은 편집이 있으면 브라우저의 이탈 확인 창을 띄운다.
window.addEventListener('beforeunload', event => {
  if (!saver.hasUnsaved()) return;
  saver.flush();
  event.preventDefault();
  event.returnValue = '';
});
// 다른 창(팝업의 장바구니 가져오기, 다른 편집기 창)의 저장은 saver 가 감지한다(P1-R10).
//  - 이 편집기에 미저장 편집이 없으면: 새 내용을 불러온다(onRemote).
//  - 미저장 편집이 있거나, 저장이 서로 엇갈렸으면: 어느 쪽도 덮어쓰지 않고 두 버전을 충돌 기록에 보존한 뒤
//    사용자에게 병합 / 편집기 변경 유지 / 외부 변경 유지를 묻는다(onConflict).
function showSyncNotice(message) {
  const el = $('syncNotice');
  el.hidden = false;
  el.querySelector('.text').textContent = message;
}
// ---- 저장 충돌 처리 (P1-R10) ----------------------------------------------------------
let conflictState = null; // { record, merge }
const describeItem = item => item
  ? `${item.name || '(품명 없음)'} · 수량 ${item.quantityStatus === 'unknown' ? '확인 필요' : item.quantity} · 총금액 ${HelperUtils.won(item.totalPrice)}${item.shipping ? ` · 배송비 ${({ paid: '유료', free: '무료배송', unknown: '미확인' })[item.shipping.status] || ''}` : ''}`
  : '삭제됨';
function showConflict(record) {
  const merge = HelperUtils.mergeItems(record.base?.items, draft.items, record.remote?.items);
  conflictState = { record, merge };
  $('conflictNotice').hidden = false;
  $('conflictNotice').querySelector('.text').textContent = `다른 창에서 저장한 품목과 이 편집기의 편집이 충돌했습니다. 두 버전 모두 보존되어 있으며, 선택하기 전에는 어느 쪽도 삭제되지 않습니다.`;
  renderConflictDialog();
  if (!$('conflictDialog').open) $('conflictDialog').showModal();
}
function renderConflictDialog(message = '') {
  const { record, merge } = conflictState;
  const kept = merge.entries.filter(entry => !entry.conflict && entry.item).length;
  const removed = merge.entries.filter(entry => !entry.conflict && !entry.item).length;
  $('conflictSummary').innerHTML = `<p>편집기 버전 <b>${draft.items.length}</b>개 품목 · 다른 창 버전 <b>${(record.remote?.items || []).length}</b>개 품목</p>
    <p>병합하면 <b>${kept}</b>개 품목이 자동으로 정리됩니다${removed ? ` (한쪽에서 삭제된 ${removed}개 제외)` : ''}${merge.conflicts.length ? `. 양쪽에서 다르게 바뀐 <b>${merge.conflicts.length}</b>개 품목은 아래에서 직접 선택해 주세요` : ''}.</p>${message ? `<p class="conflict-message">${escapeHtml(message)}</p>` : ''}`;
  $('conflictBody').innerHTML = merge.conflicts.map((conflict, index) => `<fieldset data-key="${escapeHtml(conflict.key)}">
      <legend>${escapeHtml((conflict.local || conflict.remote).name || '품목')}</legend>
      <label><input type="radio" name="conflict-${index}" value="local"> 편집기: ${escapeHtml(describeItem(conflict.local))}</label>
      <label><input type="radio" name="conflict-${index}" value="remote"> 다른 창: ${escapeHtml(describeItem(conflict.remote))}</label>
    </fieldset>`).join('');
}
function openConflictDialog() {
  if (!conflictState) return;
  renderConflictDialog();
  if (!$('conflictDialog').open) $('conflictDialog').showModal();
}
function selectedChoices() {
  const choices = {};
  for (const fieldset of $('conflictBody').querySelectorAll('fieldset')) {
    const checked = fieldset.querySelector('input[type=radio]:checked');
    if (checked) choices[fieldset.dataset.key] = checked.value;
  }
  return choices;
}
async function applyResolution(items, reason) {
  const ok = await saver.resolve(items, reason);
  if (!ok) {
    // 사용자가 보던 뒤에 다른 창이 또 저장했다 → 최신 외부 버전으로 다시 비교하게 한다.
    const record = saver.conflict();
    if (record) { conflictState = { record, merge: HelperUtils.mergeItems(record.base?.items, draft.items, record.remote?.items) }; renderConflictDialog('다른 창에서 다시 변경되어 최신 내용으로 비교를 새로 고쳤습니다. 다시 선택해 주세요.'); }
    return;
  }
  conflictState = null;
  draft = { ...draft, items };
  $('conflictDialog').close('resolved');
  $('conflictNotice').hidden = true;
  render();
  showSyncNotice(reason);
}
$('conflictMerge').addEventListener('click', () => {
  const items = HelperUtils.finalizeMerge(conflictState.merge, selectedChoices());
  if (!items) return renderConflictDialog('양쪽에서 다르게 바뀐 품목마다 편집기 또는 다른 창 중 하나를 선택해 주세요.');
  applyResolution(items, '두 버전을 병합했습니다. 해결 전 두 버전은 백업(draftBackup)에 보관됩니다.');
});
$('conflictKeepLocal').addEventListener('click', () => {
  if (!confirm('이 편집기의 내용으로 저장합니다. 다른 창에서 저장한 변경은 목록에서 빠지고 백업에만 남습니다. 계속할까요?')) return;
  applyResolution(draft.items, '편집기 변경을 유지했습니다. 다른 창의 변경은 백업(draftBackup)에 보관됩니다.');
});
$('conflictKeepRemote').addEventListener('click', () => {
  if (!confirm('다른 창에서 저장한 내용으로 바꿉니다. 이 편집기의 변경은 목록에서 빠지고 백업에만 남습니다. 계속할까요?')) return;
  applyResolution(conflictState.record.remote?.items || [], '다른 창의 변경을 유지했습니다. 편집기 변경은 백업(draftBackup)에 보관됩니다.');
});
$('conflictLater').addEventListener('click', () => $('conflictDialog').close('later'));
$('conflictOpen').addEventListener('click', openConflictDialog);
function escapeHtml(value) { const d = document.createElement('div'); d.textContent = value; return d.innerHTML; }
function list(className, lines) { return `<ul class="${className}">${lines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`; }
function groupLabel(item) {
  const names = HelperUtils.groupProducts(draft.items, item);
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
  if (item.quantityStatus === 'unknown') badges.push('<span class="badge error">수량 확인 필요</span>');
  const rounding = issues.find(issue => issue.type === 'rounding');
  if (rounding) badges.push(`<span class="badge warn" title="${escapeHtml(rounding.message)}">단가 반올림 ${rounding.diff}원 차이</span>`);
  tr.querySelector('.badges').innerHTML = badges.join(' ');
  tr.classList.toggle('needs-review', issues.length > 0);
  const freeButton = tr.querySelector('.free');
  if (freeButton) freeButton.style.display = shippingUnknown ? '' : 'none';
  const undoButton = tr.querySelector('.unconfirm');
  if (undoButton) undoButton.style.display = shippingFree ? '' : 'none';
  const deleteButton = tr.querySelector('.delete');
  deleteButton.title = shippingUnknown ? '미확인 배송비는 삭제 대신 금액 입력 또는 무료배송 확인으로 처리합니다' : '삭제';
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
      <td><input data-field="name" value="${escapeHtml(item.name)}" aria-label="${index + 1}행 품명"><div class="badges"></div></td>
      <td><input data-field="option" value="${escapeHtml(item.option)}" aria-label="${index + 1}행 옵션"></td>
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
    tr.querySelectorAll('[data-field]').forEach(input => input.addEventListener('change', () => saver.flush()));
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
  const pairs = [['품명', item.name], ['옵션', item.option || '-'], ['수량', item.quantityStatus === 'unknown' ? '확인 필요' : item.quantity], ['단가', HelperUtils.won(item.unitPrice)], ['총금액', HelperUtils.won(item.totalPrice)], ['출처', item.source], ['상품 주소', item.url || '-']];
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
function writeExcel(items) {
  if (exportLocked) return;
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
}
// 미확인 배송비·단가 반올림 차이가 남아 있으면 내보내기 직전에 확인 창을 띄운다.
// 창을 닫는 것만으로는 내보내지 않으며, "그대로 내보내기"를 명시적으로 눌러야 진행한다.
function openExportDialog(report, items) {
  const shipping = report.issues.filter(issue => issue.type === 'shipping');
  const rounding = report.issues.filter(issue => issue.type === 'rounding');
  const parts = [];
  if (shipping.length) {
    parts.push('<p class="lead">배송비를 확인하지 못한 항목이 있습니다. 실제 장바구니의 배송비를 확인해 주세요.</p>');
    parts.push(list('warnings', shipping.map(issue => `${issue.index + 1}행 · ${groupLabel(items[issue.index])}`)));
    parts.push(`<p class="note">미확인 배송비 ${shipping.length}건은 금액이 없어 Excel에 포함되지 않습니다. 배송비가 있다면 돌아가서 금액을 입력하세요.</p>`);
  }
  if (rounding.length) {
    parts.push('<p class="lead">단가 반올림으로 총금액과 차이가 나는 항목이 있습니다.</p>');
    parts.push(list('warnings', rounding.map(issue => `${issue.index + 1}행 · ${issue.message}`)));
    parts.push('<p class="note">Excel에는 반올림 단가가 기록됩니다. 장바구니 금액과 다르면 돌아가서 금액 또는 수량을 조정하세요.</p>');
  }
  $('exportBody').innerHTML = parts.join('');
  $('exportDialog').returnValue = '';
  exportPending = true;
  $('exportDialog').showModal();
}
function exportExcel() {
  if (conflictState) {
    alert('다른 창에서 저장한 품목과 저장 충돌이 있습니다. 충돌을 먼저 해결한 뒤 Excel을 만들어 주세요.');
    return openConflictDialog();
  }
  const items = draft.items.map(HelperUtils.normalizeItem);
  const report = HelperUtils.inspect(items);
  if (report.errors.length) return alert(`다음 내용을 확인해 주세요.\n\n${report.errors.join('\n')}`);
  if (report.warnings.length) return openExportDialog(report, items);
  writeExcel(items);
}

$('addBtn').addEventListener('click', () => { draft.items.push(HelperUtils.normalizeItem({ name:'', quantity:1, totalPrice:0 })); render(); saveNow(); setTimeout(() => $('rows').querySelector('tr:last-child input')?.focus()); });
$('exportBtn').addEventListener('click', exportExcel);
$('dialogClose').addEventListener('click', () => $('detailDialog').close());
$('exportBack').addEventListener('click', () => $('exportDialog').close('back'));
// 돌아가기·Esc·창 닫기는 모두 취소이며, 저장된 미확인(unknown) 상태는 어떤 경우에도 바꾸지 않는다.
// 브라우저는 close 이벤트를 비동기로 보내므로, 창이 실제로 열려 있는지도 함께 확인한다.
$('exportDialog').addEventListener('cancel', () => { exportPending = false; });
$('exportDialog').addEventListener('close', () => { exportPending = false; });
$('exportAnyway').addEventListener('click', () => {
  if (!exportPending || !$('exportDialog').open) return;
  exportPending = false;
  $('exportDialog').close('export');
  writeExcel(draft.items.map(HelperUtils.normalizeItem));
});
// 초기화도 저장 순서에 포함시켜, 진행 중이던 이전 저장이 늦게 끝나 지운 품목을 되살리지 않게 한다.
$('clearBtn').addEventListener('click', () => { if (!confirm('모든 품목을 삭제할까요?')) return; draft = DraftStore.defaultDraft(); render(); saveNow(); });

(async function init() {
  const raw = await DraftStore.readRaw();
  const [pending] = await DraftStore.loadConflicts();
  saver.initialize(raw, pending || null);
  // 남아 있는 충돌 기록이 있으면(새로고침·탭 재시작) 편집기 버전으로 열고 다시 묻는다.
  draft = pending ? { ...DraftStore.cleanDraft(raw), items: pending.record.local?.items || [] } : DraftStore.cleanDraft(raw);
  render();
  if (pending) showConflict(pending.record);
  showSaveState(saver.state());
})();
