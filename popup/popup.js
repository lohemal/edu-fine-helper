const $ = id => document.getElementById(id);
let currentTab;
let currentMall = '';
let importReady = false; // 탭·쇼핑몰 확인과 저장 목록 요약 불러오기가 모두 끝나야 true
// P2 안전 정책(사용자 승인 2026-11-23): 쇼핑몰별 팝업 가져오기 정책의 단일 표. import 가 'enabled' 인 쇼핑몰만 가져온다.
//  G마켓은 할인 가격·옵션 구분 정상화가 검증·승인될 때까지 'blocked' — 장바구니 읽기·추출기 주입·저장소 읽기·쓰기·요청 제출 전에
//  고정 안내만 표시한다(빈 성공 없음, 기존 품목 그대로). 차단 해제는 별도 승인 사항.
const MALL_IMPORT_POLICY = Object.freeze({
  'G마켓': Object.freeze({
    import: 'blocked',
    notice: 'G마켓 장바구니 가져오기는 오류 점검을 위해 일시 중단되었습니다. 할인 가격이나 옵션 구분이 잘못 저장될 수 있어 장바구니를 읽지 않았습니다. 기존에 저장된 품목은 그대로 두었습니다. 필요한 품목은 편집기에서 직접 추가해 주세요(11번가 가져오기는 계속 사용할 수 있습니다).'
  }),
  '11번가': Object.freeze({ import: 'enabled' })
});
const importEnabled = mall => MALL_IMPORT_POLICY[mall]?.import === 'enabled';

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
  // 가져오기 버튼은 popup.html 에서 비활성으로 시작하고, 탭·쇼핑몰 확인과 저장 목록 요약이 모두 끝난 뒤에만 활성화한다.
  try {
    [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch {
    currentTab = undefined;
  }
  const tabKnown = typeof currentTab?.id === 'number';
  const url = tabKnown ? currentTab.url || '' : '';
  const mall = /^https:\/\/([^.]+\.)?gmarket\.(co\.kr|com)\//i.test(url) ? 'G마켓'
    : /^https:\/\/([^.]+\.)?11st\.co\.kr\//i.test(url) ? '11번가' : '';
  // 저장 목록 요약을 불러오지 못하면 비활성 그대로 두고 안내한다.
  try {
    await refresh();
  } catch {
    $('siteStatus').textContent = '저장된 목록을 불러오지 못했습니다. 팝업을 닫았다가 다시 열어 주세요.';
    return;
  }
  const blocked = mall && !importEnabled(mall);
  const enabledMalls = Object.keys(MALL_IMPORT_POLICY).filter(importEnabled).join(' 또는 ');
  currentMall = mall;
  importReady = Boolean(mall); // 차단된 쇼핑몰도 버튼은 활성 — 누르면 일시 중단 안내만 표시
  $('siteStatus').textContent = !tabKnown ? '현재 탭을 확인하지 못했습니다. 장바구니 페이지에서 팝업을 다시 열어 주세요.'
    : blocked ? `${mall} 장바구니 가져오기는 일시 중단되었습니다.`
    : mall ? `${mall} 페이지가 확인되었습니다.` : `${enabledMalls} 장바구니에서 실행해 주세요.`;
  $('extractBtn').textContent = blocked ? `${mall} 장바구니 가져오기 (일시 중단)` : mall ? `${mall} 장바구니 가져오기` : '장바구니 가져오기';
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
// B③(§14-7-18 Q8): 클릭 세대 — 관측 요약(oh) 계산이 늦게 끝난 앞선 클릭은 요청을 만들지 않고 버린다(나중 클릭이 실패해도 자동 제출 없음).
let clickGen = 0;
function importedMessage(applied, delayed = false) {
  const added = applied.added ?? 0;
  const skipped = applied.skipped ?? 0;
  const conflicts = (applied.conflicts || []).length;
  return `${added}개 품목을 저장했습니다${skipped ? ` (중복 ${skipped}개 제외)` : ''}${delayed ? ' — 지연 처리 완료' : ''}.`
    + (conflicts ? ` 그사이 편집기에서 수정된 품목 ${conflicts}개는 지우지 않고 보존했습니다. 편집기에서 확인해 주세요.` : '');
}
// B①-R2(§14-7-5 C6): 종결 결과 안내 — 직접 응답과 지연 수신(watchApplied)이 같은 분기를 쓴다.
//  applied·duplicate 만 "저장했습니다". 거부·invalid·stale·missing-conflict·검증 불가는 저장 성공으로 표시하지 않는다.
//  반환 null = 아직 종결이 아님(대기). done = 다음 클릭을 새 요청으로 할지(검증 불가면 같은 요청으로 다시 확인).
function terminalMessage(result, delayed = false) {
  // B③(§14-7-18 Q3): 보류(관측 순서 판정 불가 — 저장하지 않음)·변경 없음은 저장 성공 문구와 구분한다.
  if ((result.status === 'applied' || result.status === 'duplicate') && result.observation === 'out-of-order') return { done: true, error: true, text: '저장하지 않음(확인 대상으로 보관): 관측 순서를 확인할 수 없어 품목을 저장하지 않았습니다. 잠시 뒤 다시 가져올 수 있지만, 기존 보류 기록은 자동으로 해제되지 않습니다.' }; // R2(2026-11-19): 관측 순서 보류에서만
  // P2-2d3 d3-1(13-19 ②, §14-7-26 15절): 판독 불완전·관측 모순(S3)은 목록을 바꾸지 않았으므로 저장 성공 문구와 구분한다. 다음 시도는 새 요청.
  if ((result.status === 'applied' || result.status === 'duplicate') && result.importStatus === 'incomplete') return { done: true, error: true, text: '장바구니 일부를 읽지 못해 적용하지 않았습니다.' };
  // P2-2d3 1차(Codex M-D3P1-2): 품목 대응이 같은 상품 확인(S1)을 만든 결과 — 전부 보류면 저장 문구 없이, 일부면 반영 수와 함께 확인 필요를 알린다.
  if ((result.status === 'applied' || result.status === 'duplicate') && typeof result.reviewId === 'string' && result.observation === undefined && Number.isInteger(result.held)) {
    const added = result.added ?? 0;
    const updated = Number.isInteger(result.updated) ? result.updated : 0;
    if (added + updated === 0 && result.held > 0) return { done: true, error: true, text: `저장하지 않음(같은 상품 확인 필요): 가져온 품목 ${result.held}개가 목록의 품목과 같은 상품인지 확인이 필요해 목록에 넣지 않았습니다. 편집기에서 확인해 주세요.` };
    const conflicts = (result.conflicts || []).length;
    // 추가한 품목이 있으면 기존 성공 문구("N개 품목을 저장했습니다")를 유지하고 갱신 수·확인 안내를 덧붙인다(추가 0 이면 갱신 문구만)
    const head = added > 0
      ? `${added}개 품목을 저장했습니다${result.skipped ? ` (중복 ${result.skipped}개 제외)` : ''}.${updated ? ` 기존 품목 ${updated}개를 갱신했습니다.` : ''}`
      : `기존 품목 ${updated}개를 갱신했습니다.`;
    return { done: true, error: false, text: head
      + (result.held ? ` 같은 상품인지 확인이 필요한 ${result.held}개는 목록에 넣지 않았습니다.` : '')
      + ' 장바구니와의 대응 확인이 필요한 품목이 있어 지우거나 바꾸지 않고 보관했습니다. 편집기에서 확인해 주세요.'
      + (conflicts ? ` 값 확인이 필요한 품목 ${conflicts}개도 편집기에서 확인해 주세요.` : '') };
  }
  if ((result.status === 'applied' || result.status === 'duplicate') && result.unchanged === true) return { done: true, error: false, text: '변경 사항이 없습니다(확인 시각만 갱신).' };
  if (result.status === 'applied' || result.status === 'duplicate') return { done: true, error: false, text: importedMessage(result, delayed) };
  if (result.status === 'rejected') return { done: true, error: true, text: `저장되지 않음: ${result.reason || '요청이 적용되지 않고 보관되었습니다.'} 장바구니를 다시 가져와 주세요.` };
  if (['invalid', 'stale', 'missing-conflict'].includes(result.status)) return { done: true, error: true, text: `저장되지 않음: ${result.error || result.reason || '요청이 적용되지 않았습니다.'} 장바구니를 다시 가져와 주세요.` };
  if (result.status === 'error' && result.unverified) return { done: false, error: true, text: `저장 결과를 확인하지 못했습니다(${result.error}). 같은 장바구니로 다시 가져오면 중복 없이 다시 확인합니다.` };
  return null;
}
// 추출 결과(관측 스냅샷 하나) → 가져오기 요청(op). requestId·createdAt 은 붙이지 않는다(클릭 처리에서 재사용 판정 후 부여).
//  추출 실패·선택 상품 없음·관측 요약(oh) 계산 실패는 안내 문구를 담은 오류로 던진다.
//  팝업 페이지 안의 함수일 뿐 메시지 API 로 노출하지 않는다(테스트는 같은 함수로 요청을 만든다).
async function buildImportOp(result, before) {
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
  // P2-2c: 추출기의 추출 완전성 근거(coverage, 설계 §13-5)를 그대로 전달한다(판단은 P2-2d 의 조정자 몫).
  // B③(§14-7-18): 같은 추출 결과(관측 스냅샷 하나)에서 관측 시각(extractedAt, 추출기 값 그대로)과 관측 요약(oh:v1)을 만든다.
  //  oh 를 계산하지 못하면 요청을 만들지 않는다(이전 signature 로 대체하지 않음).
  let oh;
  try {
    oh = await HelperUtils.canonDigest('oh:v1', HelperUtils.ohInputOf(result)); // = HelperUtils.ohOf(result)
  } catch (error) {
    throw new Error(`가져오기 실패: 장바구니 관측 정보를 계산하지 못해 저장하지 않았습니다(${error.message}). 다시 시도해 주세요.`);
  }
  // P2-2d3 d3-1(§14-7-26 2절): seen·complete·partial 도 같은 추출 결과(result)에서 만든다 — items·coverage·extractedAt·oh 와 같은 스냅샷.
  //  complete 는 추출기의 판독 근거(coverage.complete === true)가 있을 때만 true, 근거가 없거나 불완전하면 false + partial:'preview'(조정자 S3).
  const complete = result.coverage?.complete === true;
  return { type: 'import', source: 'popup', mall: result.mall || '', baseSeq: before?.seq || 0, items: chosen, seen: HelperUtils.seenOf(result.items), complete, ...(complete ? {} : { partial: 'preview' }), ...(result.coverage ? { coverage: result.coverage } : {}), ...(result.extractedAt !== undefined ? { extractedAt: result.extractedAt } : {}), oh, ohv: HelperUtils.OH_VERSION };
}
$('extractBtn').addEventListener('click', async () => {
  // P2 안전 정책: 초기화 전·실패·지원하지 않는 페이지, 정책상 차단된 쇼핑몰은 저장소·장바구니에 접근하기 전에 멈춘다.
  if (!importReady) return message('현재 페이지를 확인하지 못해 가져오지 않았습니다. 장바구니 페이지에서 팝업을 다시 열어 주세요.', true);
  if (!importEnabled(currentMall)) return message(MALL_IMPORT_POLICY[currentMall]?.notice || '이 쇼핑몰 장바구니 가져오기는 지원하지 않습니다.', true);
  const gen = ++clickGen;
  message('장바구니 상품을 읽는 중…');
  try {
    // P1-R3: 가져오기 직전 목록 버전(seq). 이 시점에 있던 해당 쇼핑몰 품목만 교체 대상이다.
    const before = await DraftStore.readRaw();
    const result = await requestCart(currentTab.id);
    // 오류는 아래 catch 가 이 클릭이 최신일 때만 안내한다(늦게 끝난 앞선 클릭의 oh 계산 실패는 조용히 버림 — 이전과 같음).
    const op = await buildImportOp(result, before);
    const oh = op.oh;
    if (gen !== clickGen) {
      message('먼저 누른 가져오기는 나중에 누른 가져오기와 겹쳐 저장하지 않았습니다. 목록을 확인하고 필요하면 장바구니를 다시 가져와 주세요.', true);
      return;
    }
    // 같은 장바구니 내용으로 다시 누르면(직전 요청이 실패·대기) 같은 requestId 로 재시도해 중복 적용을 막는다.
    if (!importRequest || importRequest.oh !== oh || importRequest.ohv !== op.ohv || importRequest.done) {
      // 직전 요청이 끝나지 않았고 같은 관측(oh)이면 처음 만든 요청(첫 extractedAt 포함)을 그대로 다시 보낸다 — 재추출 시각으로 바꾸지 않는다.
      importRequest = { oh, ohv: op.ohv, done: false, op: { ...op, requestId: DraftStore.newRequestId(), createdAt: new Date().toISOString() } };
    }
    message('가져온 품목을 저장하는 중…');
    let applied;
    try {
      applied = await DraftStore.submit(importRequest.op);
    } catch (error) {
      throw new Error(`저장 실패: 가져온 품목을 저장하지 못했습니다(${error.message}). 다시 시도해 주세요.`);
    }
    const settled = terminalMessage(applied);
    if (settled) {
      importRequest.done = settled.done; // 거부 등 종결이면 다음 시도는 새 요청으로
      // 확인 필요 건수는 refresh() 가 #review 영역에 표시한다.
      if (!settled.error) await refresh();
      message(settled.text, settled.error);
      return;
    }
    // 요청은 기록됐지만 반영을 확인하지 못함 → 성공으로 표시하지 않는다. 이 창이 열려 있으면 종결 결과를 같은 분기로 알린다.
    DraftStore.watchApplied(applied.requestId, async later => {
      const delayed = terminalMessage(later, true) || { done: false, error: true, text: '저장 결과를 확인하지 못했습니다. 다시 가져와 주세요.' };
      importRequest.done = delayed.done;
      await refresh();
      message(delayed.text, delayed.error);
    });
    message(applied.status === 'error'
      ? `저장 실패: 백그라운드에서 적용하지 못했습니다(${applied.error || '저장소 오류'}). 요청은 보관되어 자동으로 다시 시도합니다. 다시 시도 버튼을 눌러도 중복 저장되지 않습니다.`
      : '아직 처리되지 않았습니다 — 요청은 보관되었고 백그라운드 처리를 기다리는 중입니다. 다시 시도해도 중복 저장되지 않습니다. 이 상태가 계속되면 chrome://extensions에서 해당 확장 프로그램의 다시 로드(↻)를 눌러 주세요. 요청은 보관되어 다시 로드 뒤 자동 처리됩니다.', true);
  } catch (error) { if (gen === clickGen) message(error.message, true); }
});
$('editorBtn').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'OPEN_EDITOR' }));
init();
