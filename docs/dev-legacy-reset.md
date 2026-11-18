# 개발·테스트 환경 전용: 구형(P1-R2) 충돌 기록 정리 절차

> **제품 기능이 아니다.** 확장 프로그램에는 구형 기록을 종결·적용·초기화하는 기능이 없고 앞으로도 두지 않는다(설계 §14-7-9, 사용자 최종 정책 2026-11-18).
> 이 문서는 개발자가 **개발·테스트용 브라우저 프로필**에서 만든 구형 기록 때문에 Excel 생성이 막혔을 때만 쓴다.
> 실제 업무 데이터가 있는 프로필에는 절대 적용하지 않는다(실제 사용자 데이터 삭제 금지). 이 문서의 절차는 실제 브라우저에서 실행·검증되지 않았다 — 처음 쓸 때는 각 단계의 출력을 확인하며 진행한다.

## 배경
- P1-R2 형식(base/local/remote 전체 버전) 충돌 기록은 개발 브랜치에서만 만들어졌다(2026-11-14). 공개 배포 v1.1.1 에는 충돌 기능이 없고, P1-R2 이후 개발 빌드는 업무 사용·외부 전달된 적이 없다(사용자 확인 2026-11-18).
- 구형 기록은 감지되면 원본 `draftConflict:<id>` 는 그대로 두고 `draftConflictReview:*` 검토 사본을 만들며, `draft.openLegacyReviews[<id>]` 표식이 Excel 생성을 막는다. 분류(정합·불일치·중복·누락·손상)와 무관하게 **제품 안에서 표식을 닫는 방법은 없다.** 이 절차가 개발 프로필의 유일한 정리 방법이다.

## 1. 개발·테스트 환경인지 확인
1. `chrome://extensions` 에서 이 확장이 **압축해제된 확장 프로그램(개발자 모드 로드)** 이고, 로드 경로가 개발 Worktree 인지 확인한다.
2. 브라우저 프로필이 개발·테스트 전용인지 확인한다(업무용 로그인·실제 품의 데이터가 없는 프로필). 확신할 수 없으면 **중단**한다.

## 2. 대상 저장소와 정리 범위 확인 (읽기만)
편집기 탭 하나만 연 상태에서 그 탭의 DevTools(F12) 콘솔에서 실행한다(편집기 페이지는 `chrome.storage`·`HelperUtils`·파일 내려받기를 모두 쓸 수 있다). 이 단계는 읽기만 한다.

```js
const all = await chrome.storage.local.get(null);
const marks = all.draft?.openLegacyReviews || {};
console.table(Object.keys(marks).map(id => { const c = HelperUtils.legacyCandidatesOf(all, id, marks[id]); return { id, state: c.state, count: c.count, keys: c.keys.join(', ') }; }));
const keysBefore = Object.keys(all).sort();
console.log(keysBefore.filter(key => /^draft(Conflict|ConflictReview|LegacyAudit|Backup):/.test(key)));
```

- 정리 대상은 **`draft.openLegacyReviews` 의 해당 id 표식 하나**뿐이다. `draftConflict:*`(원본), `draftConflictReview:*`(검토 사본), `draftLegacyAudit:*`(이전 단계 감사 기록), `draftBackup:*`(백업), `draft.items`(품목)·`draft.done`(완료 기록)은 **지우거나 고치지 않는다.**
- `keysBefore` 를 메모해 둔다(6·7 단계에서 비교).

## 3. 사전 백업
```js
const snapshot = await chrome.storage.local.get(null);
const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `edu-fine-helper-dev-backup-${Date.now()}.json` });
a.click();
```
- 내려받은 파일을 열어 `draft`·`draftConflict:*`·`draftConflictReview:*` 가 들어 있고, 키 수가 `keysBefore.length` 와 같은지 확인한 뒤에만 다음 단계로 간다.
- **원본 별도 백업(필수, B①-R5):** 이 절차는 "구형 원본 `draftConflict:<id>` 보존" 정책의 개발 예외다 — 표식을 지우면 그 원본은 이후 일반 정리에서 원래 키에서 사라질 수 있다(6단계 4번). 그래서 정리할 id 의 원본과 검토 사본만 담은 파일을 따로 하나 더 내려받고, 내려받은 내용이 지금 저장소와 바이트 단위로 같은지 확인한다.
  ```js
  const ID = '<정리할 구형 기록 id>';
  const originals = Object.fromEntries(Object.entries(snapshot).filter(([key]) => key === `draftConflict:${ID}` || key === `draftConflictReview:${ID}` || key.startsWith(`draftConflictReview:${ID}:`)));
  console.log(Object.keys(originals)); // 원본 키(draftConflict:<id>)가 있으면 반드시 목록에 있어야 한다
  const originalsText = JSON.stringify(originals);
  Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([originalsText], { type: 'application/json' })), download: `edu-fine-helper-dev-legacy-${ID}-${Date.now()}.json` }).click();
  // 내려받은 파일 내용과 비교(파일 선택으로 연 originalsFile)
  const saved = await originalsFile.text();
  const live = JSON.stringify(Object.fromEntries(Object.keys(originals).map(key => [key, snapshot[key]])));
  if (saved !== originalsText || saved !== live) throw new Error('원본 별도 백업이 저장소와 다름 — 중단');
  ```
  비교가 실패하거나 원본 키가 목록에 없는데 저장소에는 있으면 **중단**한다.

## 4. 정상 사용자 데이터와 분리
- 콘솔을 연 편집기 탭 외의 편집기·팝업 창을 모두 닫고, 이 탭에서도 품목을 편집하지 않는다(대기 중인 저장 요청이 없게).
- `Object.keys(await chrome.storage.local.get(null)).filter(key => key.startsWith('draftOp:'))` 가 비어 있는지 확인한다. 비어 있지 않으면 처리가 끝날 때까지 기다리거나 중단한다.

## 5. 표식 정리 (개발 프로필에서만)
표식 제거는 draft 전체를 다시 쓰므로, **읽은 직후** 다른 쓰기가 없었는지 확인하고 쓴다(오래된 draft 로 덮어쓰지 않게).
```js
// ID 는 3단계에서 정한 값을 그대로 쓴다
const read = (await chrome.storage.local.get('draft')).draft;
if (!read.openLegacyReviews?.[ID]) throw new Error('표식 없음 — 중단');
const draft = structuredClone(read);
delete draft.openLegacyReviews[ID];
const again = (await chrome.storage.local.get('draft')).draft;
if (again.seq !== read.seq || again.updatedAt !== read.updatedAt || JSON.stringify(again.done) !== JSON.stringify(read.done)) throw new Error('그사이 draft 가 바뀜 — 중단 후 4단계부터 다시');
await chrome.storage.local.set({ draft });
```
- 품목·완료 기록·다른 표식·원본·검토 사본은 건드리지 않는다.

## 6. 정리 후 상태 검증
1. `(await chrome.storage.local.get('draft')).draft.openLegacyReviews` 에 정리한 id 가 없고, 다른 표식은 그대로인지 확인한다.
2. `Object.keys(await chrome.storage.local.get(null)).sort()` 가 2단계 `keysBefore` 와 같은지 확인한다(키가 사라지거나 생기지 않음).
3. `draft.items`·`draft.done` 이 3단계 백업과 같은지 확인한다.
4. 편집기를 다시 열어 미해결 충돌 건수와 Excel 생성 가능 여부를 확인한다. 같은 id 의 원본 `draftConflict:<id>` 가 남아 있어도 일반 미해결 충돌로 다시 나타나지 않아야 한다. 단, 표식을 지운 뒤에는 그 원본이 "열린 목록에 없고 해결 증거도 없는 과거 기록"이 되므로 다음 백그라운드 처리에서 일반 검토 기록(`draftConflictReview:*`, Excel 비차단)으로 옮겨지고 원본 키는 지워질 수 있다(내용은 검토 사본에 남는다). 2번 키 비교는 그 처리 전에 한다. 원본 키를 그대로 남겨야 하는 상황이면 이 절차를 쓰지 않는다.

## 7. 백업으로 되돌리기 (문제가 있을 때만)
`chrome.storage.local.set(백업 객체)` 만으로는 **백업 이후 새로 생긴 키가 남는다.** 아래 순서로 되돌린다.

1. **복원 범위 확인:** 되돌리는 대상은 이 확장의 저장소(`chrome.storage.local`) 전체다. 백업 파일이 3단계에서 확인한 그 파일인지(키 수·`draft.updatedAt`) 다시 확인한다.
2. **백업 이후 생긴 키 확인(읽기만):**
   ```js
   const backup = JSON.parse(await (await fetch(URL.createObjectURL(file))).text()); // file: 파일 선택으로 연 백업 파일
   const current = await chrome.storage.local.get(null);
   const added = Object.keys(current).filter(key => !(key in backup));
   const changed = Object.keys(backup).filter(key => JSON.stringify(current[key]) !== JSON.stringify(backup[key]));
   console.log({ added, changed });
   ```
3. **정상 데이터 보호:** `added`·`changed` 에 정리 작업과 무관한 키(예: 정리 뒤 편집한 품목이 들어 있는 `draft`, 새 `draftOp:*`)가 있으면, 되돌리면 그 작업이 사라진다. 그런 키가 있으면 되돌리기를 멈추고 먼저 그 내용을 별도로 내보내 보관한다. 대기 중인 `draftOp:*` 가 있으면 4단계처럼 처리를 기다린다.
4. **되돌리기:** `added` 키만 지운 뒤 백업 전체를 쓴다.
   ```js
   if (added.length) await chrome.storage.local.remove(added);
   await chrome.storage.local.set(backup);
   ```
5. **복원 후 검증:**
   ```js
   const restored = await chrome.storage.local.get(null);
   const sameKeys = JSON.stringify(Object.keys(restored).sort()) === JSON.stringify(Object.keys(backup).sort());
   const diffs = Object.keys(backup).filter(key => JSON.stringify(restored[key]) !== JSON.stringify(backup[key]));
   const originalsBack = Object.keys(originals).every(key => JSON.stringify(restored[key]) === JSON.stringify(originals[key])); // 3단계 원본 별도 백업과 바이트 비교
   console.log({ sameKeys, diffs, originalsBack });
   ```
   `sameKeys === true`, `diffs.length === 0`, `originalsBack === true` 여야 한다. 하나라도 아니면 백업 파일과 원본 별도 백업 파일을 보관한 채 작업을 멈추고 원인을 확인한다. 이어서 편집기를 다시 열어 품목 수·미해결 충돌 건수·구형 기록 패널의 후보 목록이 백업 시점과 같은지 확인한다.
6. 위 검증이 끝날 때까지 백업 파일·원본 별도 백업 파일을 지우지 않는다.
