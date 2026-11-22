const $ = id => document.getElementById(id);
let draft;
let saveTimer;

function scheduleSave() {
  $('saveState').textContent = '저장 중…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => { draft = await DraftStore.save(draft); $('saveState').textContent = '자동 저장됨'; }, 250);
}
function updateSummary() {
  const items = draft.items.map(HelperUtils.normalizeItem);
  $('count').textContent = items.length;
  $('grandTotal').textContent = HelperUtils.won(items.reduce((sum, item) => sum + item.totalPrice, 0));
  $('empty').style.display = items.length ? 'none' : 'block';
  const errors = HelperUtils.validate({ ...draft, items });
  $('validation').innerHTML = errors.length ? `<ul class="errors">${errors.map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul>` : '<p class="ok">✓ Excel로 내보낼 수 있습니다.</p>';
  showGmarketNotice(items);
}
// v1.1.2: G마켓 가져오기 일시 중단. 출처가 정확히 'G마켓' 인 기존 행은 재확인을 안내한다(화면 표시만, 저장하지 않음).
const isGmarketRow = item => item?.source === 'G마켓';
function showGmarketNotice(items) {
  const count = items.filter(isGmarketRow).length;
  $('gmarketNotice').hidden = count === 0;
  $('gmarketNotice').textContent = count
    ? `G마켓에서 가져온 행 ${count}개가 있습니다. G마켓 가져오기는 할인 가격·옵션 구분이 잘못 저장될 수 있어 일시 중단되었습니다. Excel을 만들기 전에 '값 재확인' 표시가 있는 행의 할인 적용 금액·옵션·품목 수를 G마켓 장바구니 또는 주문 내역과 직접 대조해 주세요. 옵션은 실제 옵션 대신 'EA'로 저장되었을 수 있으며, 현재 편집기에서는 옵션을 복원하거나 수정할 수 없습니다. 같은 상품의 옵션이 여러 개였다면 일부 행이 빠졌을 수 있습니다. 이미 만든 Excel 파일에는 출처 정보가 없어 파일만으로 G마켓 품목을 구분할 수 없으니, 그 파일의 할인 가격·옵션·품목 수도 원본 주문 내역과 대조해 주세요.`
    : '';
}
function escapeHtml(value) { const d = document.createElement('div'); d.textContent = value; return d.innerHTML; }
function render() {
  $('rows').innerHTML = '';
  draft.items.forEach((raw, index) => {
    const item = HelperUtils.normalizeItem(raw); draft.items[index] = item;
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${index + 1}</td>
      <td><input data-field="name" value="${escapeHtml(item.name)}" aria-label="${index + 1}행 품명"></td>
      <td><input data-field="option" value="${escapeHtml(item.option)}" aria-label="${index + 1}행 옵션"></td>
      <td><input class="num" data-field="quantity" type="number" min="1" value="${item.quantity}"></td>
      <td><input class="num" value="${item.unitPrice.toLocaleString()}" readonly tabindex="-1"></td>
      <td><input class="num" data-field="totalPrice" type="number" min="0" value="${item.totalPrice}"></td>
      <td><span class="source">${escapeHtml(item.source)}</span>${isGmarketRow(item) ? '<span class="recheck">값 재확인</span>' : ''}</td>
      <td class="row-actions"><button class="icon-btn detail" title="상세보기">상세</button><button class="icon-btn delete" title="삭제">삭제</button></td>`;
    tr.querySelectorAll('[data-field]').forEach(input => input.addEventListener('input', e => {
      const key = e.target.dataset.field;
      draft.items[index][key] = ['quantity', 'totalPrice'].includes(key) ? Number(e.target.value) : e.target.value;
      const normalized = HelperUtils.normalizeItem(draft.items[index]);
      draft.items[index] = normalized;
      tr.querySelector('td:nth-child(5) input').value = normalized.unitPrice.toLocaleString();
      updateSummary(); scheduleSave();
    }));
    tr.querySelector('.delete').addEventListener('click', () => { draft.items.splice(index, 1); render(); scheduleSave(); });
    tr.querySelector('.detail').addEventListener('click', () => showDetail(item));
    $('rows').appendChild(tr);
  });
  updateSummary();
}
function showDetail(item) {
  const pairs = [['품명', item.name], ['옵션', item.option || '-'], ['수량', item.quantity], ['단가', HelperUtils.won(item.unitPrice)], ['총금액', HelperUtils.won(item.totalPrice)], ['출처', item.source], ['상품 주소', item.url || '-']];
  $('detail').innerHTML = pairs.map(([k,v]) => `<dt>${k}</dt><dd>${k === '상품 주소' && item.url ? `<a href="${escapeHtml(item.url)}" target="_blank">상품 페이지 열기</a>` : escapeHtml(v)}</dd>`).join('');
  $('detailDialog').showModal();
}
function exportExcel() {
  const items = draft.items.map(HelperUtils.normalizeItem);
  const errors = HelperUtils.validate({ ...draft, items }).filter(e => !e.includes('반올림'));
  if (errors.length) return alert(`다음 내용을 확인해 주세요.\n\n${errors.join('\n')}`);
  const rows = [
    ['내용', '규격', '단위', '수량', '예상단가'],
    ...items.map(item => [item.name.replace(/^\s*상품명\s*[:：]\s*/i, '').trim(), item.option, '', item.quantity, item.unitPrice])
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{wch:42},{wch:32},{wch:10},{wch:10},{wch:16}];
  items.forEach((_item, index) => {
    const row = index + 2;
    ws[`D${row}`].z = '0';
    ws[`E${row}`].z = '#,##0';
  });
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, '품목내역');
  XLSX.writeFile(wb, `에듀파인_품의업로드_${new Date().toISOString().slice(0,10)}.xlsx`);
}

$('addBtn').addEventListener('click', () => { draft.items.push(HelperUtils.normalizeItem({ name:'', quantity:1, totalPrice:0 })); render(); scheduleSave(); setTimeout(() => $('rows tr:last-child input')?.focus()); });
$('exportBtn').addEventListener('click', exportExcel);
$('dialogClose').addEventListener('click', () => $('detailDialog').close());
$('clearBtn').addEventListener('click', async () => { if (!confirm('모든 품목을 삭제할까요?')) return; await DraftStore.clear(); draft = DraftStore.defaultDraft(); render(); scheduleSave(); });

(async function init() {
  draft = await DraftStore.load();
  render();
})();
