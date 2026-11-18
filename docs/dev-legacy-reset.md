# 개발·테스트 환경 전용: 복구 불가능한 구형(P1-R2) 충돌 기록 정리 절차

> **제품 기능이 아니다.** 확장 프로그램 UI 에는 초기화·강제 해제 기능이 없고 앞으로도 두지 않는다(설계 §14-7-7 R3-3).
> 이 문서는 개발자가 **개발·테스트용 브라우저 프로필**에서 만든 구형 기록 때문에 Excel 생성이 막혔을 때만 쓴다.
> 실제 업무 데이터가 있는 프로필에는 절대 적용하지 않는다(실제 사용자 데이터 삭제 금지).

## 배경
- P1-R2 형식(base/local/remote 전체 버전) 충돌 기록은 개발 브랜치에서만 만들어졌다(2026-11-14). 공개 배포 v1.1.1 에는 충돌 기능이 없고, P1-R2 이후 개발 빌드는 업무 사용·외부 전달된 적이 없다(사용자 확인 2026-11-18).
- 구형 기록은 감지되면 `draftConflictReview:*` 로 보존되고 `draft.openLegacyReviews` 표식이 Excel 생성을 막는다. 정합 기록은 편집기 정리 패널에서 명시 확인으로 검토를 마칠 수 있지만, **불일치·중복·누락·손상** 기록은 제품 안에서 차단을 풀 수 없다(복구 근거 부족). 이 절차는 그런 기록이 개발 프로필에 남았을 때의 정리 방법이다.

## 1. 개발·테스트 환경인지 확인
1. `chrome://extensions` 에서 이 확장이 **압축해제된 확장 프로그램(개발자 모드 로드)** 이고, 로드 경로가 개발 Worktree 인지 확인한다.
2. 브라우저 프로필이 개발·테스트 전용인지 확인한다(업무용 로그인·실제 품의 데이터가 없는 프로필). 확신할 수 없으면 **중단**한다.

## 2. 대상 저장소와 삭제 범위 확인 (읽기만)
편집기 탭 하나만 연 상태에서 그 탭의 DevTools(F12) 콘솔에서 실행한다(편집기 페이지는 `chrome.storage`·`HelperUtils`·파일 내려받기를 모두 쓸 수 있다). 이 단계는 읽기만 한다.

```js
const all = await chrome.storage.local.get(null);
const marks = all.draft?.openLegacyReviews || {};
console.table(Object.keys(marks).map(id => ({ id, ...HelperUtils.legacyCandidatesOf(all, id, marks[id]), candidates: undefined })));
console.log(Object.keys(all).filter(key => key.startsWith('draftConflictReview:') || key.startsWith('draftLegacyAudit:')));
```

- 정리 대상은 **`draft.openLegacyReviews` 의 해당 id 표식 하나**뿐이다. `draftConflictReview:*`(원본), `draftLegacyAudit:*`(감사), `draftBackup:*`(백업), `draft.items`(품목)는 **지우거나 고치지 않는다.**
- 분류가 `consistent`(정합)이면 이 절차를 쓰지 말고 편집기 정리 패널을 쓴다.

## 3. 사전 백업
```js
const snapshot = await chrome.storage.local.get(null);
const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `edu-fine-helper-dev-backup-${Date.now()}.json` });
a.click();
```
- 내려받은 파일이 열리고 `draft`·`draftConflictReview:*` 가 들어 있는지 확인한 뒤에만 다음 단계로 간다.

## 4. 정상 사용자 데이터와 분리
- 콘솔을 연 편집기 탭 외의 편집기·팝업 창을 모두 닫고, 이 탭에서도 품목을 편집하지 않는다(대기 중인 저장 요청이 없게).
- `Object.keys(all).filter(key => key.startsWith('draftOp:'))` 가 비어 있는지 확인한다. 비어 있지 않으면 처리가 끝날 때까지 기다리거나 중단한다.

## 5. 표식 정리 (개발 프로필에서만)
```js
const ID = '<정리할 구형 기록 id>';
const now = await chrome.storage.local.get('draft');
const draft = structuredClone(now.draft);
if (!draft.openLegacyReviews?.[ID]) throw new Error('표식 없음 — 중단');
delete draft.openLegacyReviews[ID];
await chrome.storage.local.set({ draft });
```
- 품목·완료 기록·다른 표식은 건드리지 않는다. 원본 `draftConflictReview:*` 는 그대로 남는다.

## 6. 초기화 후 상태 검증
1. `(await chrome.storage.local.get('draft')).draft.openLegacyReviews` 에 정리한 id 가 없고, 다른 표식은 그대로인지 확인한다.
2. `draftConflictReview:*`·`draftLegacyAudit:*`·`draftBackup:*` 키 목록이 2단계와 같은지 확인한다.
3. `draft.items` 가 3단계 백업과 같은지 확인한다.
4. 편집기를 다시 열어 미해결 충돌 건수와 Excel 생성 가능 여부를 확인한다.
5. 문제가 있으면 3단계 백업 파일로 `chrome.storage.local.set(백업 객체)` 를 실행해 되돌린다.
