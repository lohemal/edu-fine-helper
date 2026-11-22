const $ = id => document.getElementById(id);
let currentTab;
let currentMall = '';
let importReady = false; // 탭·쇼핑몰 확인이 끝나야 true
// v1.1.2: G마켓 장바구니 추출 결과(할인 가격·옵션 구분 등)를 신뢰할 수 없어 G마켓 가져오기를 일시 중단한다.
// 추출기를 부르기 전에 멈추므로 빈 결과로 기존 G마켓 품목을 교체하는 일도 없다. 저장소는 읽지도 쓰지도 않는다.
const BLOCKED_MALL = 'G마켓';
const BLOCKED_MESSAGE = 'G마켓 장바구니 가져오기는 오류 점검을 위해 일시 중단되었습니다. 할인 가격이나 옵션 구분이 잘못 저장될 수 있어 장바구니를 읽지 않았습니다. 기존에 저장된 품목은 그대로 두었습니다. 필요한 품목은 편집기에서 직접 추가해 주세요(11번가 가져오기는 계속 사용할 수 있습니다).';

function reviewSummary(items) {
  const report = HelperUtils.inspect(items);
  const shipping = report.issues.filter(issue => issue.type === 'shipping').length;
  const quantity = report.issues.filter(issue => issue.type === 'quantity').length;
  const rounding = report.issues.filter(issue => issue.type === 'rounding').length;
  const parts = [];
  if (shipping) parts.push(`배송비 미확인 ${shipping}건`);
  if (quantity) parts.push(`수량 미확인 ${quantity}건`);
  if (rounding) parts.push(`단가 반올림 차이 ${rounding}건`);
  return parts.length ? `확인 필요: ${parts.join(' · ')} — 편집기에서 확인해 주세요.` : '';
}
async function refresh() {
  const draft = await DraftStore.load();
  $('itemCount').textContent = `${draft.items.length}개`;
  $('total').textContent = HelperUtils.won(draft.items.reduce((sum, item) => sum + Number(item.totalPrice || 0), 0));
  $('review').textContent = draft.items.length ? reviewSummary(draft.items) : '';
}
async function init() {
  // 가져오기 버튼은 popup.html 에서 비활성으로 시작하고, 탭·쇼핑몰 확인과 저장소 초기화가 모두 끝난 뒤에만 활성화한다.
  try {
    [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch {
    currentTab = undefined;
  }
  const tabKnown = typeof currentTab?.id === 'number';
  const url = tabKnown ? currentTab.url || '' : '';
  const mall = /^https:\/\/([^.]+\.)?gmarket\.(co\.kr|com)\//i.test(url) ? 'G마켓'
    : /^https:\/\/([^.]+\.)?11st\.co\.kr\//i.test(url) ? '11번가' : '';
  // 저장된 목록 요약까지 불러온 뒤에만 가져오기를 허용한다. 실패하면 비활성 그대로 두고 안내한다.
  try {
    await refresh();
  } catch {
    $('siteStatus').textContent = '저장된 목록을 불러오지 못했습니다. 팝업을 닫았다가 다시 열어 주세요.';
    return;
  }
  currentMall = mall;
  importReady = Boolean(mall);
  $('siteStatus').textContent = !tabKnown ? '현재 탭을 확인하지 못했습니다. 장바구니 페이지에서 팝업을 다시 열어 주세요.'
    : mall === BLOCKED_MALL ? 'G마켓 장바구니 가져오기는 일시 중단되었습니다.'
    : mall ? `${mall} 페이지가 확인되었습니다.` : '11번가 장바구니에서 실행해 주세요.';
  $('extractBtn').textContent = mall === BLOCKED_MALL ? 'G마켓 장바구니 가져오기 (일시 중단)' : mall ? `${mall} 장바구니 가져오기` : '장바구니 가져오기';
  $('extractBtn').disabled = !importReady;
}
function message(text, error = false) { $('message').textContent = text; $('message').className = error ? 'error' : ''; }
async function requestCart(tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_CART' });
  } catch (error) {
    const disconnected = /Receiving end does not exist|Could not establish connection/i.test(error.message || '');
    if (!disconnected) throw error;
    message('확장 프로그램을 장바구니에 연결하는 중…');
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/extractors/base.js', 'content/extractors/gmarket.js', 'content/extractors/elevenst.js', 'content/content.js']
    });
    return chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_CART' });
  }
}
let importRequest = null; // 이 팝업에서 마지막으로 보낸 가져오기 요청 (같은 requestId 로 재시도)
function importedMessage(applied, delayed = false) {
  const added = applied.added ?? 0;
  const skipped = applied.skipped ?? 0;
  const conflicts = (applied.conflicts || []).length;
  return `${added}개 품목을 저장했습니다${skipped ? ` (중복 ${skipped}개 제외)` : ''}${delayed ? ' — 지연 처리 완료' : ''}.`
    + (conflicts ? ` 그사이 편집기에서 수정된 품목 ${conflicts}개는 지우지 않고 보존했습니다. 편집기에서 확인해 주세요.` : '');
}
$('extractBtn').addEventListener('click', async () => {
  // 탭 확인 전·실패·지원하지 않는 페이지에서 이벤트가 직접 호출돼도 저장소·장바구니에 접근하지 않는다.
  if (!importReady) return message('현재 페이지를 확인하지 못해 가져오지 않았습니다. 장바구니 페이지에서 팝업을 다시 열어 주세요.', true);
  if (currentMall === BLOCKED_MALL) return message(BLOCKED_MESSAGE, true);
  message('장바구니 상품을 읽는 중…');
  try {
    // P1-R3: 가져오기 직전 목록 버전(seq). 이 시점에 있던 해당 쇼핑몰 품목만 교체 대상이다.
    const before = await DraftStore.readRaw();
    const result = await requestCart(currentTab.id);
    if (!result?.ok) throw new Error(result?.error || '장바구니를 읽지 못했습니다. 페이지를 새로고침해 주세요.');
    const chosen = result.items.filter(item => item.selected).map(HelperUtils.normalizeItem);
    const products = chosen.filter(item => !HelperUtils.isShipping(item));
    if (!products.length) {
      const valid = (result.items || []).filter(item => !item.shipping);
      if (valid.length && valid.every(item => !item.selected)) {
        throw new Error(`추출 가능한 상품 ${valid.length}개를 찾았지만 선택된 상품이 없습니다. 장바구니 체크박스를 확인해 주세요.`);
      }
      throw new Error(`상품을 찾지 못했습니다. 링크 ${result.detectedLinks || 0} · 영역 ${result.detectedRoots || 0} · 품명 ${result.namedItems || 0} · 가격 ${result.pricedItems || 0}`);
    }
    // P1-R3: draft 를 직접 쓰지 않고 가져오기 요청을 background 단일 작성자에게 보낸다.
    // 다시 가져오면 해당 쇼핑몰 품목을 현재 장바구니의 체크 상태로 교체한다(직접 추가·다른 쇼핑몰 품목 유지).
    // 같은 장바구니 내용으로 다시 누르면(직전 요청이 실패·대기) 같은 requestId 로 재시도해 중복 적용을 막는다.
    const op = { type: 'import', source: 'popup', mall: result.mall || '', baseSeq: before?.seq || 0, items: chosen };
    const signature = JSON.stringify([op.mall, chosen.map(HelperUtils.dedupKey)]);
    if (!importRequest || importRequest.signature !== signature || importRequest.done) {
      // 재시도 때 내용(baseSeq 포함)이 바뀌면 같은 requestId 의 다른 요청으로 보관되므로, 처음 만든 요청을 그대로 다시 보낸다.
      importRequest = { signature, done: false, op: { ...op, requestId: DraftStore.newRequestId(), createdAt: new Date().toISOString() } };
    }
    message('가져온 품목을 저장하는 중…');
    let applied;
    try {
      applied = await DraftStore.submit(importRequest.op);
    } catch (error) {
      throw new Error(`저장 실패: 가져온 품목을 저장하지 못했습니다(${error.message}). 다시 시도해 주세요.`);
    }
    if (applied.status === 'applied' || applied.status === 'duplicate') {
      importRequest.done = true;
      await refresh();
      // 확인 필요 건수는 refresh() 가 #review 영역에 표시한다.
      message(importedMessage(applied));
      return;
    }
    if (applied.status === 'rejected') {
      importRequest.done = true; // 다음 시도는 새 요청으로
      throw new Error(`저장되지 않음: ${applied.reason || '요청이 적용되지 않고 보관되었습니다.'} 장바구니를 다시 가져와 주세요.`);
    }
    // 요청은 기록됐지만 반영을 확인하지 못함 → 성공으로 표시하지 않는다. 이 창이 열려 있으면 반영 시 알린다.
    DraftStore.watchApplied(applied.requestId, async later => {
      importRequest.done = true;
      await refresh();
      message(importedMessage(later, true));
    });
    message(applied.status === 'error'
      ? `저장 실패: 백그라운드에서 적용하지 못했습니다(${applied.error || '저장소 오류'}). 요청은 보관되어 자동으로 다시 시도합니다. 다시 시도 버튼을 눌러도 중복 저장되지 않습니다.`
      : '아직 처리되지 않았습니다 — 요청은 보관되었고 백그라운드 처리를 기다리는 중입니다. 다시 시도해도 중복 저장되지 않습니다.', true);
  } catch (error) { message(error.message, true); }
});
$('editorBtn').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'OPEN_EDITOR' }));
init();
