const $ = id => document.getElementById(id);
let draft;
let saveTimer;

function scheduleSave() {
  $('saveState').textContent = '저장 중…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 250);
}
async function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  draft = await DraftStore.save(draft);
  $('saveState').textContent = '자동 저장됨';
}
// 입력 직후(디바운스 전) 탭을 닫거나 이동해도 마지막 편집(배송비·수량 확인값 등)이 유실되지 않게 즉시 저장한다.
window.addEventListener('pagehide', () => { if (saveTimer) flushSave(); });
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
  render(); scheduleSave();
}
function undoFree(index) {
  const item = draft.items[index];
  draft.items[index] = HelperUtils.normalizeItem({ ...item, totalPrice: 0, shipping: { ...item.shipping, status: 'unknown', confirmedByUser: false } });
  render(); scheduleSave();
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
  draft.items.splice(index, 1); render(); scheduleSave();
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
  const items = draft.items.map(HelperUtils.normalizeItem);
  const report = HelperUtils.inspect(items);
  if (report.errors.length) return alert(`다음 내용을 확인해 주세요.\n\n${report.errors.join('\n')}`);
  if (report.warnings.length) return openExportDialog(report, items);
  writeExcel(items);
}

$('addBtn').addEventListener('click', () => { draft.items.push(HelperUtils.normalizeItem({ name:'', quantity:1, totalPrice:0 })); render(); scheduleSave(); setTimeout(() => $('rows').querySelector('tr:last-child input')?.focus()); });
$('exportBtn').addEventListener('click', exportExcel);
$('dialogClose').addEventListener('click', () => $('detailDialog').close());
$('exportBack').addEventListener('click', () => $('exportDialog').close('back'));
// 돌아가기·Esc·창 닫기는 모두 취소이며, 저장된 미확인(unknown) 상태는 어떤 경우에도 바꾸지 않는다.
$('exportDialog').addEventListener('close', () => { exportPending = false; });
$('exportAnyway').addEventListener('click', () => {
  if (!exportPending) return;
  exportPending = false;
  $('exportDialog').close('export');
  writeExcel(draft.items.map(HelperUtils.normalizeItem));
});
$('clearBtn').addEventListener('click', async () => { if (!confirm('모든 품목을 삭제할까요?')) return; await DraftStore.clear(); draft = DraftStore.defaultDraft(); render(); scheduleSave(); });

(async function init() {
  draft = await DraftStore.load();
  render();
})();
