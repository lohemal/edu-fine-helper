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
  const shippingUnknown = HelperUtils.isShipping(item) && item.shipping.status === 'unknown';
  const badges = [];
  if (shippingUnknown) badges.push(`<span class="badge warn">배송비 확인 필요</span><span class="hint">${escapeHtml(groupLabel(item))}</span>`);
  else if (HelperUtils.isShipping(item) && item.shipping.confirmedByUser) badges.push('<span class="badge ok">배송비 확인됨</span>');
  if (item.quantityStatus === 'unknown') badges.push('<span class="badge error">수량 확인 필요</span>');
  const rounding = issues.find(issue => issue.type === 'rounding');
  if (rounding) badges.push(`<span class="badge warn" title="${escapeHtml(rounding.message)}">단가 반올림 ${rounding.diff}원 차이</span>`);
  tr.querySelector('.badges').innerHTML = badges.join(' ');
  tr.classList.toggle('needs-review', issues.length > 0);
  const freeButton = tr.querySelector('.free');
  if (freeButton) freeButton.style.display = shippingUnknown ? '' : 'none';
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
      <td class="row-actions">${shipping ? '<button class="icon-btn free" title="장바구니에서 무료배송임을 확인한 경우 이 배송비 행을 제거합니다">무료배송</button>' : ''}<button class="icon-btn detail" title="상세보기">상세</button><button class="icon-btn delete" title="삭제">삭제</button></td>`;
    tr.querySelectorAll('[data-field]').forEach(input => input.addEventListener('input', e => {
      const key = e.target.dataset.field;
      const value = ['quantity', 'totalPrice'].includes(key) ? Number(e.target.value) : e.target.value;
      const current = draft.items[index];
      current[key] = value;
      // 사용자가 수량을 입력하면 미확인 상태를 해제한다.
      if (key === 'quantity' && value >= 1) delete current.quantityStatus;
      // 사용자가 배송비 금액을 입력하면 사용자 확인으로 기록한다(정규화에서 덮어쓰지 않음).
      if (key === 'totalPrice' && HelperUtils.isShipping(current)) current.shipping = { ...current.shipping, confirmedByUser: value > 0 };
      const normalized = HelperUtils.normalizeItem(current);
      draft.items[index] = normalized;
      tr.querySelector('td:nth-child(5) input').value = normalized.unitPrice.toLocaleString();
      decorateRow(tr, index);
      updateSummary(); scheduleSave();
    }));
    tr.querySelector('.delete').addEventListener('click', () => { draft.items.splice(index, 1); render(); scheduleSave(); });
    tr.querySelector('.detail').addEventListener('click', () => showDetail(draft.items[index]));
    tr.querySelector('.free')?.addEventListener('click', () => {
      const label = groupLabel(draft.items[index]);
      if (!confirm(`${label}\n\n이 배송 그룹이 장바구니에서 무료배송으로 확인되었습니까?\n확인을 누르면 이 배송비 행을 제거합니다.`)) return;
      draft.items.splice(index, 1); render(); scheduleSave();
    });
    $('rows').appendChild(tr);
    decorateRow(tr, index);
  });
  updateSummary();
}
function showDetail(item) {
  const pairs = [['품명', item.name], ['옵션', item.option || '-'], ['수량', item.quantityStatus === 'unknown' ? '확인 필요' : item.quantity], ['단가', HelperUtils.won(item.unitPrice)], ['총금액', HelperUtils.won(item.totalPrice)], ['출처', item.source], ['상품 주소', item.url || '-']];
  if (HelperUtils.isShipping(item)) {
    const status = { paid: '유료배송 (금액 확인)', free: '무료배송', unknown: '확인 필요' }[item.shipping.status] || item.shipping.status;
    pairs.push(['배송비 상태', `${status}${item.shipping.confirmedByUser ? ' · 사용자 입력' : ''}`]);
    pairs.push(['배송 그룹', groupLabel(item)]);
    if (item.shipping.evidence) pairs.push(['추출 근거', item.shipping.evidence]);
  }
  $('detail').innerHTML = pairs.map(([k,v]) => `<dt>${k}</dt><dd>${k === '상품 주소' && item.url ? `<a href="${escapeHtml(item.url)}" target="_blank">상품 페이지 열기</a>` : escapeHtml(v)}</dd>`).join('');
  $('detailDialog').showModal();
}
function writeExcel(items) {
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
$('exportAnyway').addEventListener('click', () => {
  $('exportDialog').close('export');
  writeExcel(draft.items.map(HelperUtils.normalizeItem));
});
$('clearBtn').addEventListener('click', async () => { if (!confirm('모든 품목을 삭제할까요?')) return; await DraftStore.clear(); draft = DraftStore.defaultDraft(); render(); scheduleSave(); });

(async function init() {
  draft = await DraftStore.load();
  render();
})();
