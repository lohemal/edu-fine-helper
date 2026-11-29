# SRV1 권위 fixture spec 문법 v1 (srv1-golden-fixture-v1.0.0.json 전용)

근거: 원자 설계 v3.4(SRV1 종료본) §4, P0-a 설계 v2 §2·v3 §1(SPEC-v1). 이 문서는 fixture 의 `spec` 을 시험 runner 가 입력 값으로 재구성하는 규칙이다. fixture·기대값은 변경하지 않는다.

## 파일
- `srv1-golden-fixture-v1.0.0.json` — SHA-256(LF 정규화 후) `9b60b42f1fe8dd1de48634b0cd2b83b5675bdfc59f07086d2aa2302fb027a110`. 저장소가 줄바꿈을 변환할 수 있으므로 runner 는 CRLF→LF 정규화 후 해시를 비교한다.
- 최상위 정확히 `{name:'srv1-golden', version:'1.0.0', policy, generatedFrom, accept[31], reject[36]}`.
- accept 항목 정확히 `{id, input, spec, srv1, utf8Bytes, utf8Hex, digest}` (+ `id==='V21'` 일 때만 `blockerId`). reject 항목 정확히 `{id, input, spec, code}` + 선택 `expect`(`{getterCalls?: 0, traps?: {<trap>: int}}`).
- exact-key 검사는 `Reflect.ownKeys` + descriptor(data property) 로 한다(`Object.keys` 금지).

## tag (정확히 20종)
| t | 필수 | 선택 | 구성 |
|---|---|---|---|
| null·true·false | — | — | 해당 값 |
| undefined·bigint·function·symbolValue | — | — | `undefined`·`1n`·무인자 함수·`Symbol('x')` |
| num | v | — | 유한 number 또는 `'NaN'`·`'Infinity'`·`'-0'` |
| str | v | — | string(lone surrogate 포함 가능) |
| arr | items | deleteIndex, extra, nonEnum, nonEnumIndex, accessorIndex | 아래 |
| obj | — | proto, props, nonEnum, accessors, symbols | 아래 |
| crossRealm | js | — | `'({ a: 1, b: [2] })'` 또는 `'[1]'` 만 — 문자열을 평가하지 않고 별도 realm 에서 하드코딩 구성 |
| builtin | name | — | `'Date'`(new Date(0))·`'Map'`·`'Uint8Array'`(길이 1) |
| nest | n, kind(`a`/`o`/`alt`), leaf | — | i=0..n-1: a → `[v]`, o → `{k: v}`, alt → i 짝수 `[v]`·홀수 `{k: v}` |
| dag | keys, shared | — | 같은 객체를 각 key 에 |
| selfCycle | props, selfKey | — | props 뒤 `o[selfKey] = o` |
| cycleThroughArrays | — | — | `r=[[[]]]; r[0][0].push(r)` |
| cycleDeep | depth | — | depth 단 `{k:…}` 사슬 끝에 `back: 루트` |
| proxy | target, throwTrap(`ownKeys`/`getPrototypeOf`) | — | handler 가 getPrototypeOf·ownKeys·getOwnPropertyDescriptor·get·has 를 계수(Reflect 위임), throwTrap 만 예외 |
| domainV21 | — | — | `{domain:'request-unverifiable-id:v1', opType:'patch', sourceRequestId:'r1-a-1', sourceRequestDigest:<V20 digest>, reason:'request-replay-unverifiable'}` — V20 검증 성공 후에만 |
- 그 밖 tag(`def`·`ref` 포함)·허용 밖 필드 → runner 오류.

## 필드 규칙
- obj: `proto ∈ {'object','null','user','userNullBased'}`(기본 object; user = `Object.create({inherited:1})`, userNullBased = `Object.create(Object.create(null))`). `props`·`nonEnum` 은 `[key, spec]` 배열, `accessors` 는 key 배열, `symbols` 는 0 이상 정수. 세 목록의 key 는 목록 내부·목록 간 중복 금지.
- arr: `deleteIndex`·`nonEnumIndex`·`accessorIndex` 는 0 ≤ i < items.length 정수, 목록 내부 중복 금지, 목록 간 같은 index 금지. `extra`·`nonEnum` 은 `{key: spec}` 객체, key 는 `length`·canonical index 형태(`/^(0|[1-9][0-9]*)$/`) 금지, 서로 중복 금지.
- 모든 property 는 `Object.defineProperty` 로 정의(대입 금지) — `'__proto__'` 문자열 key 도 own data property. accessor 는 `{get, enumerable:true, configurable:true}`, getter 는 호출 시 계수 후 예외.
- expect.traps key ⊂ {getPrototypeOf, ownKeys, getOwnPropertyDescriptor, get, has}, 관측된 그 밖 trap = 0. expect.getterCalls 는 정확히 0.
- 값은 codec 이 실행되는 realm 에서 만든다(P-A). crossRealm 만 별도 realm.
