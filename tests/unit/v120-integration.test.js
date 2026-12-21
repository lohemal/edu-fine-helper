// v1.2.0 통합(2026-12-05) — 배포 v1.1.2(b51263b)·핫픽스 C안(07859fb)을 후보 5d9b2df 에 병합한 뒤의 출시 경계 시험.
//  A. 버전·확장 정체성: manifest 1.2.2(v1.2.2 배포 후보, 2026-12-07) > 1.2.1 > 1.2.0 > 1.1.2, v1.1.2 대비 정체성 필드(이름·권한·호스트·background·content_scripts 등) 불변,
//     README 제목·package.json 버전 일치.
//  B. 11번가 가져오기 경로 유지: content script 미연결 → 추출기 주입 → 재시도 → 저장(v1.1.2 f8272db 시험의 후보 경로판),
//     빈 저장소 가져오기.
//  C. v1.1.2 저장 데이터 호환(합성 v1.1.2 형식 — fixtures 무변경): 업데이트(onInstalled reason 'update') 때 저장소를 비우거나
//     품목을 바꾸지 않는다. 편집기는 모든 행을 그대로 보여 주고 G마켓 행에만 재확인 표시를 붙인다.
//  D. G마켓 가져오기 재개(P0-2 이후 — 구 '차단 유지'): 정책 표가 G마켓 enabled·11번가 enabled 이고, G마켓 탭에서 차단 안내 없이 장바구니를 읽는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createStorage, openEditor, openPopup, extraction, product, seedDraft, sleep, waitFor } = require('./helpers/editor-page');

const ROOT = path.resolve(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const manifest = () => JSON.parse(read('manifest.json'));
const ELEVENST_URL = { url: 'https://cart.11st.co.kr/cart/cart.tmall' };
const settle = storage => waitFor(() => storage.keys('draftOp:').length === 0);
const bytes = storage => JSON.stringify(storage.data);

// ---- A. 버전·확장 정체성 -------------------------------------------------------------------------------------
// 배포 v1.1.2(b51263b) manifest.json 의 정체성 필드 사본(버전 제외). 확장 ID 는 manifest 의 key 가 없어(배포본에도 없음)
//  압축해제 로드 폴더 경로로 정해진다 — key 를 새로 넣거나 이 필드들을 바꾸면 기존 설치와 다른 확장이 되거나 권한 재승인이 생길 수 있다.
const V112_IDENTITY = {
  manifest_version: 3,
  name: '에듀파인 품의 도우미',
  description: 'G마켓·11번가 장바구니 상품을 읽어 에듀파인 품의용 Excel 파일을 만듭니다.',
  permissions: ['activeTab', 'storage', 'scripting'],
  host_permissions: ['https://*.gmarket.co.kr/*', 'https://*.gmarket.com/*', 'https://*.11st.co.kr/*', 'https://11st.co.kr/*'],
  action: {
    default_title: '에듀파인 품의 도우미',
    default_popup: 'popup/popup.html',
    default_icon: { 16: 'icons/icon16.png', 32: 'icons/icon32.png', 48: 'icons/icon48.png', 128: 'icons/icon128.png' }
  },
  background: { service_worker: 'background.js' },
  content_scripts: [{
    matches: ['https://*.gmarket.co.kr/*', 'https://*.gmarket.com/*', 'https://*.11st.co.kr/*', 'https://11st.co.kr/*'],
    js: ['content/extractors/base.js', 'content/extractors/gmarket.js', 'content/extractors/elevenst.js', 'content/content.js'],
    run_at: 'document_idle'
  }],
  icons: { 16: 'icons/icon16.png', 32: 'icons/icon32.png', 48: 'icons/icon48.png', 128: 'icons/icon128.png' },
  web_accessible_resources: [{ resources: ['editor/editor.html'], matches: ['<all_urls>'] }]
};
// Chrome 확장 버전 비교: 점으로 나눈 정수(최대 4개)를 앞에서부터 비교, 빠진 자리는 0.
const compareVersion = (a, b) => {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return Math.sign(d); }
  return 0;
};

// v1.2.3(G마켓 미선택 판독 불가 줄 수정, 2026-12-21): 버전만 1.2.3 — 배포 v1.2.2·v1.2.1·v1.2.0·v1.1.2 보다 커야 같은 폴더 교체·다시 로드·스토어 갱신이 된다.
test('v1.2.3: manifest 버전은 1.2.3 이고 Chrome 버전 규칙으로 배포본 1.2.2·1.2.1·1.2.0·1.1.2 보다 크다', () => {
  const { version } = manifest();
  assert.equal(version, '1.2.3');
  assert.match(version, /^\d+(\.\d+){0,3}$/, 'Chrome 확장 버전 형식(점으로 나눈 정수 1~4개)');
  assert.equal(compareVersion(version, '1.2.2'), 1, '1.2.3 > 1.2.2');
  assert.equal(compareVersion(version, '1.2.1'), 1, '1.2.3 > 1.2.1');
  assert.equal(compareVersion(version, '1.2.0'), 1, '1.2.3 > 1.2.0');
  assert.equal(compareVersion(version, '1.1.2'), 1, '1.2.3 > 1.1.2');
  assert.equal(compareVersion(version, '1.1.10'), 1, '자리별 정수 비교(문자열 비교 아님)');
});

// v1.2.0 description(사용자 승인 2026-12-05, Low-3): 확장 관리 화면 설명이 G마켓 가져오기를 안내하지 않도록 바꾼다.
//  description 은 확장 ID·권한·저장소와 무관한 표시 문구이므로 정체성 비교에서는 이 한 필드만 새 문구로 기대한다.
// P0-3 E(G마켓 가져오기 재개, L-GM-P0-1): description 을 실제 활성 상태(11번가·G마켓 가져오기)에 맞춘다 — version 불변.
const V120_DESCRIPTION = '11번가·G마켓 장바구니 상품을 읽어 품의용 엑셀 파일을 만듭니다.';

test('G마켓 재개(구 v1.2.0 일시 중단 안내, Low-3): manifest description 은 11번가·G마켓 가져오기를 알리고 일시 중단 문구가 없다; 팝업 안내·README 에도 G마켓 일시 중단·읽지 않음 문구가 없다', () => {
  const { description, host_permissions } = manifest();
  assert.equal(description, V120_DESCRIPTION);
  assert.doesNotMatch(description, /일시 중단/);
  for (const file of ['popup/popup.html', 'README.md']) {
    const text = read(file);
    assert.doesNotMatch(text, /G마켓[^\n]*일시 중단|일시 중단[^\n]*G마켓/, `${file} 에 G마켓 일시 중단 문구`);
    assert.doesNotMatch(text, /장바구니를 읽지 않고/, `${file} 에 G마켓 읽지 않음 문구`);
    assert.match(text, /G마켓/, `${file} 에 G마켓 가져오기 안내 없음`);
  }
  assert.ok(description.length <= 132, 'Chrome 확장 description 최대 132자');
  // 문구만 바꾸고 권한은 그대로(G마켓 호스트 권한 유지 — 기존 G마켓 행 경고·차단 안내 경로가 쓰는 권한)
  assert.deepEqual(host_permissions, V112_IDENTITY.host_permissions);
  // v1.2.0 출시 노트 초안(이미 출시된 v1.2.0 기록 — 이번 변경 대상 아님)은 당시 설명(11번가 가져오기, G마켓 일시 중단)을 그대로 담는다
  const notes = read('docs/release-notes/v1.2.0-draft.md');
  assert.match(notes, /G마켓[^\n]*일시 중단|일시 중단[^\n]*G마켓/);
});

test('v1.2.0: 버전 외 manifest 정체성 필드는 배포 v1.1.2 와 같고 key·새 권한이 없다', () => {
  const current = manifest();
  const { version, ...rest } = current;
  // description 만 승인된 새 문구(Low-3) — 나머지 정체성 필드는 배포본과 동일해야 한다
  assert.deepEqual(JSON.parse(JSON.stringify(rest)), JSON.parse(JSON.stringify({ ...V112_IDENTITY, description: V120_DESCRIPTION })));
  assert.equal('key' in current, false, 'manifest key 가 새로 생김(확장 ID 변경 위험)');
  assert.equal('optional_permissions' in current, false);
  assert.equal('update_url' in current, false, '배포본에 없는 자동 업데이트 주소가 생김');
});

test('v1.2.0: README 제목과 package.json 버전이 manifest 버전과 같다', () => {
  const { version } = manifest();
  assert.equal(read('README.md').split(/\r?\n/)[0], `# 에듀파인 품의 도우미 v${version}`);
  assert.equal(JSON.parse(read('package.json')).version, version);
});

// ---- B. 11번가 가져오기 경로 유지 -----------------------------------------------------------------------------
test('v1.2.0: 11번가 content script 미연결이면 추출기를 한 번 주입하고 다시 요청해 저장한다(v1.1.2 f8272db 의 후보 경로판)', async () => {
  const storage = createStorage(seedDraft([]));
  const ext = extraction('11번가', [product('en1', '새 11번가 상품', '11번가', { quantity: 3, totalPrice: 9000, sellerKey: 's1' })]);
  const popup = await openPopup(storage, ext, ELEVENST_URL);
  const chrome = popup.window.chrome;
  const calls = { send: 0, inject: [] };
  const send = chrome.tabs.sendMessage;
  chrome.tabs.sendMessage = async (...args) => {
    calls.send++;
    if (calls.send === 1) throw new Error('Could not establish connection. Receiving end does not exist.');
    return send(...args);
  };
  chrome.scripting.executeScript = async details => { calls.inject.push(details); };
  const text = await popup.importCart();
  await settle(storage);
  assert.equal(calls.inject.length, 1, '추출기 주입 1회');
  // 팝업(jsdom) 영역의 배열이라 이 영역 배열로 옮겨 비교
  assert.deepEqual([...calls.inject[0].files], ['content/extractors/base.js', 'content/extractors/gmarket.js', 'content/extractors/elevenst.js', 'content/content.js']);
  assert.equal(calls.send, 2, '주입 뒤 재요청 1회');
  assert.match(text, /1개 품목을 저장했습니다/);
  const saved = storage.data.draft.items.filter(item => item.name === '새 11번가 상품');
  assert.equal(saved.length, 1, '재시도 결과가 한 번만 저장됨');
  assert.equal(saved[0].totalPrice, 9000);
  assert.equal(saved[0].source, '11번가');
  popup.close();
});

test('v1.2.0: 빈 저장소에서 11번가 가져오기는 체크된 상품만 저장하고 체크 해제 상품은 목록에 넣지 않는다', async () => {
  const storage = createStorage({});
  const ext = extraction('11번가', [
    product('a', '11번가 상품 A', '11번가', { quantity: 2, totalPrice: 4000, sellerKey: 's1' }),
    product('b', '11번가 상품 B', '11번가', { totalPrice: 3000, sellerKey: 's1' }),
    product('c', '체크 안 한 상품', '11번가', { selected: false, sellerKey: 's1' })
  ]);
  const popup = await openPopup(storage, ext, ELEVENST_URL);
  const text = await popup.importCart();
  await settle(storage);
  assert.doesNotMatch(text, /일시 중단|저장하지 않음|저장되지 않음/);
  const active = storage.data.draft.items.filter(item => item.excluded === undefined).map(item => item.name).sort();
  assert.deepEqual(active, ['11번가 상품 A', '11번가 상품 B']);
  assert.equal(storage.data.draft.items.find(item => item.name === '11번가 상품 A').totalPrice, 4000);
  popup.close();
});

// ---- C. v1.1.2 저장 데이터 호환(합성 v1.1.2 형식) -------------------------------------------------------------
// v1.1.2(b51263b) shared/store.js 는 chrome.storage.local 에 'draft' 키 하나({ items, updatedAt })만 쓴다.
//  품목은 v1.1.x 정규화 형식(id·selected·name·option('EA')·quantity·totalPrice·unitPrice·source·url, 배송비는 shipping) — origin·revs 없음.
const V112_SYNTHETIC = () => ({
  draft: {
    items: [
      { id: 'v-g1', selected: true, name: 'G마켓 합성 상품', option: 'EA', quantity: 2, totalPrice: 18000, unitPrice: 9000, source: 'G마켓', url: 'https://item.gmarket.co.kr/Item?goodscode=1', sellerKey: 'gm-group-1' },
      { id: 'v-gs', selected: true, name: '배송비', option: '', quantity: 1, totalPrice: 3000, unitPrice: 3000, source: 'G마켓', url: 'https://cart.gmarket.co.kr/ko/cart', sellerKey: 'gm-group-1', shipping: { status: 'paid', sellerKey: 'gm-group-1', evidence: '배송비 3,000원' } },
      { id: 'v-e1', selected: true, name: '11번가 합성 상품', option: 'EA', quantity: 1, totalPrice: 5000, unitPrice: 5000, source: '11번가', url: 'https://www.11st.co.kr/products/1', sellerKey: 's77' },
      { id: 'v-m1', selected: true, name: '직접 추가 합성 품목', option: 'EA', quantity: 3, totalPrice: 10000, unitPrice: 3333, source: '직접 추가', url: '' }
    ],
    updatedAt: '2026-11-25T01:00:00.000Z'
  }
});
const USER_FIELDS = ['id', 'selected', 'name', 'option', 'quantity', 'totalPrice', 'unitPrice', 'source', 'url', 'sellerKey', 'shipping'];
const userView = items => items.map(item => Object.fromEntries(USER_FIELDS.filter(key => key in item).map(key => [key, item[key]])));

test('v1.2.0: 업데이트 설치(onInstalled reason update, 이전 1.1.2) 때 v1.1.2 저장 데이터를 지우거나 품목 값·순서를 바꾸지 않는다', async () => {
  const seed = V112_SYNTHETIC();
  const storage = createStorage(seed);
  const removed = [];
  const remove = storage.remove;
  storage.remove = async keys => { removed.push(...(Array.isArray(keys) ? keys : [keys])); return remove(keys); };
  const worker = storage.ensureWorker();
  assert.ok(worker.listeners.installed.length >= 1, 'onInstalled 리스너 없음');
  for (const fn of worker.listeners.installed) await fn({ reason: 'update', previousVersion: '1.1.2' });
  await sleep(50);
  await settle(storage);
  assert.ok(storage.data.draft, 'draft 키가 사라짐');
  assert.deepEqual(removed.filter(key => key === 'draft'), [], 'draft 키 삭제 시도');
  assert.deepEqual(userView(storage.data.draft.items), userView(seed.draft.items), '업데이트 처리에서 품목 값·순서가 바뀜');
  // 배경 코드에는 저장소 전체 비우기 경로가 없다(업데이트 이유별 분기·초기화 없음)
  for (const file of ['background.js', 'shared/coordinator.js', 'shared/store.js']) assert.doesNotMatch(read(file), /storage\.local\.clear\s*\(/, `${file}: 저장소 전체 비우기 호출`);
  assert.doesNotMatch(read('background.js'), /reason\s*===?\s*['"]update['"]/, 'update 이유 전용 분기(이관·초기화)가 생김 — 검토 필요');
});

test('v1.2.0: v1.1.2 저장 데이터를 편집기로 열면 모든 행을 그대로 보이고 G마켓 행에만 재확인 표시를 붙이며 저장소를 바꾸지 않는다', async () => {
  const storage = createStorage(V112_SYNTHETIC());
  const before = bytes(storage);
  const page = await openEditor(storage);
  await sleep(50);
  assert.deepEqual(page.draft().items.map(item => item.name), V112_SYNTHETIC().draft.items.map(item => item.name));
  const rows = page.rows();
  assert.equal(rows.length, 4);
  const badgeOf = id => rows[page.draft().items.findIndex(item => item.id === id)].querySelector('.badges').textContent;
  for (const id of ['v-g1', 'v-gs']) assert.match(badgeOf(id), /G마켓 값 재확인/);
  for (const id of ['v-e1', 'v-m1']) assert.doesNotMatch(badgeOf(id), /G마켓 값 재확인/);
  assert.equal(page.$('gmarketNotice').hidden, false);
  assert.match(page.$('gmarketNotice').textContent, /G마켓에서 가져온 행 2개/);
  assert.equal(bytes(storage), before, '편집기를 열기만 했는데 저장소가 바뀜');
  page.close();
});

// ---- D. G마켓 가져오기 재개(구 차단 유지) ---------------------------------------------------------------------------------
test('G마켓 재개(구 v1.2.0 계속 차단): 정책 표 G마켓 enabled·11번가 enabled, G마켓 탭에서 차단 안내 없이 장바구니를 읽는다', async () => {
  const src = read('popup/popup.js');
  assert.match(src, /'G마켓': Object\.freeze\(\{ import: 'enabled' \}\)/);
  assert.match(src, /'11번가': Object\.freeze\(\{ import: 'enabled' \}\)/);
  assert.doesNotMatch(read('popup/popup.html'), /G마켓 또는 11번가 장바구니에서/, '팝업 안내가 G마켓 가져오기를 안내함');
  const storage = createStorage(V112_SYNTHETIC());
  const popup = await openPopup(storage, extraction('G마켓', [product('gn', '새 G마켓 상품', 'G마켓')]), { url: 'https://cart.gmarket.co.kr/ko/cart' });
  let sends = 0;
  const send = popup.window.chrome.tabs.sendMessage;
  popup.window.chrome.tabs.sendMessage = async (...args) => { sends++; return send(...args); };
  const text = await popup.importCart();
  await waitFor(() => storage.keys('draftOp:').length === 0, 8000);
  assert.doesNotMatch(text, /G마켓 장바구니 가져오기는 오류 점검을 위해 일시 중단되었습니다/);
  assert.equal(sends, 1, 'G마켓 장바구니를 읽지 않음');
  popup.close();
});
