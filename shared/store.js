(function () {
  const KEY = 'draft';
  const defaultDraft = () => ({
    items: [], updatedAt: new Date().toISOString()
  });
  const isPromotionRow = item => /^(최저가|쿠폰적용가|할인적용가|할인가|쿠폰할인가|혜택가|판매가|상품금액|구매금액|총상품금액)/
    .test(String(item?.name || '').replace(/\s+/g, ''));
  async function load() {
    const result = await chrome.storage.local.get(KEY);
    const draft = { ...defaultDraft(), ...(result[KEY] || {}) };
    draft.items = (draft.items || []).filter(item => !isPromotionRow(item));
    return draft;
  }
  // updatedAt 을 호출 측에서 정할 수 있게 해(자동 저장기) 자기 저장으로 생긴 변경 통지를 구분한다.
  async function save(draft, updatedAt = new Date().toISOString()) {
    const value = { ...draft, updatedAt };
    await chrome.storage.local.set({ [KEY]: value });
    return value;
  }
  async function clear() { await chrome.storage.local.remove(KEY); }

  // P1-R07 자동 저장기
  //  - 직렬화: 모든 저장 요청을 하나의 Promise 체인에 이어 붙여 저장소 쓰기가 한 번에 하나씩,
  //    요청 순서대로 실행된다. 앞선 저장이 늦게 끝나도 뒤 저장보다 나중에 기록되지 않는다.
  //  - revision: 편집할 때마다 증가하고, 저장이 끝나면 그 저장이 담은 revision 을 기록한다.
  //    revision > savedRevision 이면 저장되지 않은 변경이 있다.
  //  - 스냅샷: 각 쓰기 직전에 그 시점의 최신 draft 를 깊은 복사한다(진행 중 편집이 섞이지 않음).
  //  - 실패: 상태를 'error' 로 바꾸고 미저장 변경을 유지한다. 다음 편집이나 재시도 때 다시 저장한다.
  //  - 한계: 탭을 닫는 순간 시작한 비동기 저장의 완료는 브라우저가 보장하지 않는다.
  //    호출 측은 숨김/이탈 시 즉시 저장을 시작하고, 미저장 변경이 있으면 이탈 경고를 띄운다.
  function createAutoSaver({ getDraft, delay = 250, onState = () => {} }) {
    let revision = 0;
    let savedRevision = 0;
    let saving = false;
    let lastError = null;
    let timer = null;
    let chain = Promise.resolve();
    const ownWrites = new Set();
    const state = () => saving ? 'saving' : lastError ? 'error' : revision > savedRevision ? 'pending' : 'saved';
    const emit = () => { try { onState(state(), lastError); } catch (error) { console.error(error); } };
    function flush() {
      clearTimeout(timer);
      timer = null;
      chain = chain.then(async () => {
        if (savedRevision >= revision) return;
        const target = revision;
        const snapshot = JSON.parse(JSON.stringify(getDraft()));
        const updatedAt = new Date().toISOString();
        ownWrites.add(updatedAt);
        saving = true;
        emit();
        try {
          await save(snapshot, updatedAt);
          savedRevision = Math.max(savedRevision, target);
          lastError = null;
        } catch (error) {
          lastError = error;
          console.error('[에듀파인 품의 도우미] 저장 실패', error);
        } finally {
          saving = false;
          emit();
        }
      });
      return chain;
    }
    function markDirty() {
      revision++;
      clearTimeout(timer);
      timer = setTimeout(flush, delay);
      emit();
    }
    // 외부에서 새로 불러온 내용을 그대로 표시할 때: 지금 상태를 저장된 것으로 본다.
    function markClean() {
      clearTimeout(timer);
      timer = null;
      savedRevision = revision;
      lastError = null;
      emit();
    }
    return {
      markDirty, flush, markClean, state,
      hasUnsaved: () => saving || revision > savedRevision,
      isOwnWrite: updatedAt => ownWrites.has(updatedAt)
    };
  }
  window.DraftStore = { load, save, clear, defaultDraft, createAutoSaver };
})();
