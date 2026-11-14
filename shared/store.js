(function () {
  const KEY = 'draft';
  const CONFLICT_PREFIX = 'draftConflict:';
  const BACKUP_KEY = 'draftBackup';
  const defaultDraft = () => ({
    items: [], updatedAt: new Date().toISOString()
  });
  const isPromotionRow = item => /^(최저가|쿠폰적용가|할인적용가|할인가|쿠폰할인가|혜택가|판매가|상품금액|구매금액|총상품금액)/
    .test(String(item?.name || '').replace(/\s+/g, ''));
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const now = () => new Date().toISOString();
  const newWriteId = () => (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
  // 저장된 draft 의 버전 식별자. v1.1.1 데이터에는 writeId 가 없으므로 updatedAt 으로 대신한다.
  const versionOf = raw => !raw ? 'empty' : (raw.writeId || `legacy:${raw.updatedAt || ''}`);
  const cleanDraft = raw => {
    const draft = { ...defaultDraft(), ...(raw || {}) };
    draft.items = (draft.items || []).filter(item => !isPromotionRow(item));
    return draft;
  };
  async function readRaw() { return (await chrome.storage.local.get(KEY))[KEY]; }
  async function load() { return cleanDraft(await readRaw()); }
  // P1-R10: 모든 저장에 writeId(이 버전)와 baseWriteId(이 버전을 만들 때 읽은 버전)를 기록한다.
  // 저장 계보로 "다른 창의 저장을 보지 못하고 덮어쓴 경우"를 감지한다. v1.1.1 데이터와 호환(필드 추가만).
  async function save(draft, updatedAt = now(), meta = {}) {
    const value = { ...draft, updatedAt, writeId: meta.writeId || newWriteId(), baseWriteId: meta.baseWriteId ?? versionOf(draft) };
    await chrome.storage.local.set({ [KEY]: value });
    return value;
  }
  async function clear() { await chrome.storage.local.remove(KEY); }

  // P1-R10: 팝업 등 "읽고-고치고-쓰는" 저장 경로.
  // 쓰기 직전에 다시 읽어 그사이 다른 창이 저장했으면 최신 데이터에 mutator 를 다시 적용한다.
  // 한계: chrome.storage.local 에는 원자적 compare-and-swap 이 없어 "재확인 → 쓰기" 사이의 아주 짧은 구간은 남는다.
  // 그 구간의 덮어쓰기는 열려 있는 편집기가 저장 계보(baseWriteId)로 감지해 충돌 기록에 보존한다.
  async function update(mutator, { attempts = 5 } = {}) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const raw = await readRaw();
      const base = versionOf(raw);
      const next = await mutator(cleanDraft(clone(raw)));
      if (versionOf(await readRaw()) !== base) continue;
      return save(next, now(), { baseWriteId: base });
    }
    throw new Error('다른 창에서 품목이 계속 변경되고 있어 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
  async function loadConflicts() {
    const all = await chrome.storage.local.get(null);
    return Object.entries(all || {})
      .filter(([key]) => key.startsWith(CONFLICT_PREFIX))
      .map(([key, record]) => ({ key, record }))
      .sort((a, b) => String(a.record?.createdAt).localeCompare(String(b.record?.createdAt)));
  }

  // P1-R07/R10 편집기 자동 저장 + 다른 창과의 저장 조정
  //  - 직렬화: 저장·충돌 기록·해결 작업을 하나의 Promise 체인에서 순서대로 실행한다.
  //  - revision: 편집할 때마다 증가, 저장(또는 충돌 기록 저장)이 끝나면 savedRevision 갱신.
  //  - 기준 버전(base): 편집기 내용이 어느 저장 버전에서 출발했는지(writeId + 품목 스냅샷).
  //  - 쓰기 직전 재확인: 저장소 버전이 base 와 다르면(다른 창이 저장함) draft 를 덮어쓰지 않고 충돌로 전환한다.
  //  - 쓰기 진행 중 도착한 외부 변경: 우리 쓰기가 그 변경을 덮어쓴 것이므로, 통지로 받은 외부 버전을 충돌 기록에 보존한다.
  //  - 쓰기 후 다른 창이 우리 버전을 보지 못하고 덮어씀(baseWriteId 불일치): 우리 버전을 충돌 기록에 보존한다.
  //  - 충돌 중에는 draft 를 쓰지 않고 편집기 버전을 충돌 기록(draftConflict:<id>)에 계속 저장한다.
  //    사용자가 병합/편집기 유지/외부 유지 중 하나를 고르기 전에는 어느 버전도 폐기하지 않는다.
  //  - 해결 시 선택하지 않은 버전을 포함한 충돌 기록 전체를 draftBackup 에 남긴다.
  //  - 한계: 탭을 닫는 순간 시작한 비동기 저장의 완료는 브라우저가 보장하지 않는다.
  //          원자적 CAS 가 없으므로 동시 쓰기를 "막는" 것이 아니라 "감지해 보존"한다.
  function createAutoSaver({ getDraft, delay = 250, onState = () => {}, onConflict = () => {}, onRemote = () => {} }) {
    let revision = 0;
    let savedRevision = 0;
    let saving = false;
    let lastError = null;
    let timer = null;
    let chain = Promise.resolve();
    let base = { writeId: 'empty', items: [] };
    let conflict = null;     // { key, record }
    let inFlight = null;     // 진행 중인 draft 쓰기 { base, writeId, remote }
    const ownWrites = new Map(); // writeId → 그 쓰기의 기준 버전 스냅샷
    const state = () => saving ? 'saving' : lastError ? 'error' : revision > savedRevision ? 'pending' : conflict ? 'conflict' : 'saved';
    const emit = () => { try { onState(state(), lastError); } catch (error) { console.error(error); } };
    const enqueue = task => {
      const run = chain.then(task);
      chain = run.catch(() => {});
      return run;
    };
    const versionRecord = raw => ({ writeId: versionOf(raw), updatedAt: raw?.updatedAt || '', items: clone(raw?.items || []) });
    async function writeConflict() {
      await chrome.storage.local.set({ [conflict.key]: conflict.record });
      onConflict(clone(conflict.record));
    }
    async function enterConflict(remoteRaw, localItems, baseSnap, storageWriteId = versionOf(remoteRaw)) {
      const remote = versionRecord(remoteRaw);
      if (!conflict) {
        conflict = {
          key: CONFLICT_PREFIX + newWriteId(),
          record: { createdAt: now(), base: clone(baseSnap), local: { items: clone(localItems) }, remote, storageWriteId, previousRemotes: [] }
        };
      } else {
        updateRemote(remoteRaw, storageWriteId);
        conflict.record.local = { items: clone(localItems) };
      }
      await writeConflict();
    }
    function updateRemote(remoteRaw, storageWriteId = versionOf(remoteRaw)) {
      const record = conflict.record;
      if (record.remote && record.remote.writeId !== versionOf(remoteRaw)) {
        record.previousRemotes = [record.remote, ...(record.previousRemotes || [])].slice(0, 5);
      }
      record.remote = versionRecord(remoteRaw);
      record.storageWriteId = storageWriteId;
    }
    function flush() {
      clearTimeout(timer);
      timer = null;
      return enqueue(async () => {
        if (savedRevision >= revision) return;
        const target = revision;
        const snapshot = clone(getDraft());
        saving = true;
        emit();
        try {
          if (conflict) {
            conflict.record.local = { items: snapshot.items };
            await writeConflict();
          } else {
            const current = await readRaw();
            if (versionOf(current) !== base.writeId) {
              await enterConflict(current, snapshot.items, base);
            } else {
              const writeId = newWriteId();
              ownWrites.set(writeId, base);
              inFlight = { base, writeId, remote: null };
              await save(snapshot, now(), { writeId, baseWriteId: base.writeId });
              const landed = inFlight;
              inFlight = null;
              base = { writeId, items: clone(snapshot.items) };
              // 우리 쓰기가 끝나기 전에 도착한 외부 저장은 방금 덮어쓰였다 → 그 버전을 보존한다.
              if (landed.remote) await enterConflict(landed.remote, snapshot.items, landed.base, writeId);
            }
          }
          savedRevision = Math.max(savedRevision, target);
          lastError = null;
        } catch (error) {
          inFlight = null;
          lastError = error;
          console.error('[에듀파인 품의 도우미] 저장 실패', error);
        } finally {
          saving = false;
          emit();
        }
      });
    }
    function markDirty() {
      revision++;
      clearTimeout(timer);
      timer = setTimeout(flush, delay);
      emit();
    }
    async function handleExternal(newValue, oldValue) {
      const remote = newValue || { items: [], writeId: 'empty' };
      try {
        if (conflict) {
          updateRemote(remote);
          await writeConflict();
          return;
        }
        const dirty = revision > savedRevision || Boolean(lastError);
        const clobbered = oldValue && ownWrites.has(oldValue.writeId) && remote.baseWriteId !== oldValue.writeId;
        if (dirty) {
          const target = revision;
          await enterConflict(remote, clone(getDraft()).items, base);
          savedRevision = Math.max(savedRevision, target);
          lastError = null;
        } else if (clobbered) {
          // 다른 창이 우리 저장을 보지 못하고 덮어씀 → 우리 버전(oldValue)을 보존
          await enterConflict(remote, oldValue.items || [], ownWrites.get(oldValue.writeId));
        } else {
          base = { writeId: versionOf(remote), items: clone(remote.items || []) };
          onRemote(cleanDraft(clone(remote)));
        }
      } catch (error) {
        lastError = error;
        revision++;
        console.error('[에듀파인 품의 도우미] 충돌 기록 저장 실패', error);
      } finally { emit(); }
    }
    function onStorageChanged(changes, area) {
      if (area !== 'local' || !changes[KEY]) return;
      const { newValue, oldValue } = changes[KEY];
      if (newValue && ownWrites.has(newValue.writeId)) return;
      if (inFlight) { inFlight.remote = newValue || { items: [], writeId: 'empty' }; return; }
      enqueue(() => handleExternal(newValue, oldValue));
    }
    // 편집기 시작: 저장소 버전을 기준으로 삼고, 남아 있는 충돌 기록이 있으면 이어서 처리한다.
    function initialize(raw, existingConflict = null) {
      base = { writeId: versionOf(raw), items: clone(raw?.items || []) };
      conflict = existingConflict ? { key: existingConflict.key, record: existingConflict.record } : null;
      chrome.storage.onChanged?.addListener(onStorageChanged);
      emit();
    }
    // 충돌 해결: 사용자가 고른 품목 목록을 저장하고, 해결 전 두 버전은 draftBackup 에 남긴다.
    // 사용자가 보던 뒤에 다른 창이 또 저장했으면 적용하지 않고 최신 외부 버전으로 충돌 정보를 갱신한다(false 반환).
    function resolve(items, reason) {
      return enqueue(async () => {
        if (!conflict) return true;
        saving = true;
        emit();
        try {
          const current = await readRaw();
          if (versionOf(current) !== conflict.record.storageWriteId) {
            updateRemote(current);
            await writeConflict();
            return false;
          }
          await chrome.storage.local.set({ [BACKUP_KEY]: { savedAt: now(), reason, ...clone(conflict.record), local: { items: clone(getDraft().items) } } });
          const writeId = newWriteId();
          ownWrites.set(writeId, base);
          await save({ ...cleanDraft(current), items }, now(), { writeId, baseWriteId: versionOf(current) });
          await chrome.storage.local.remove(conflict.key);
          conflict = null;
          base = { writeId, items: clone(items) };
          savedRevision = revision;
          lastError = null;
          return true;
        } catch (error) {
          lastError = error;
          console.error('[에듀파인 품의 도우미] 충돌 해결 저장 실패', error);
          return false;
        } finally {
          saving = false;
          emit();
        }
      });
    }
    return {
      markDirty, flush, initialize, resolve, state,
      conflict: () => conflict ? clone(conflict.record) : null,
      hasUnsaved: () => saving || revision > savedRevision || Boolean(lastError)
    };
  }
  window.DraftStore = { load, save, clear, update, readRaw, loadConflicts, versionOf, defaultDraft, cleanDraft, createAutoSaver };
})();
