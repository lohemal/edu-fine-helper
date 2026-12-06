// P0-a — SRV1 internal-error(catch 가능한 비-SRV1 내부 예외) 경계 시험: 시험 시점 소스 변환 주입(P0-a 설계 v4.1 §3, (a) 확정).
// 제품 공개 API 에 시험 seam 을 두지 않는다. 원본 shared/utils.js 를 읽어 marker 위치에 예외 hook 한 줄을 넣은 "사본" 을 vm 에서만 실행한다.
// 한계: 이 시험은 주입 한 줄이 들어간 사본의 동작을 검증한다 — 배포 원본 그대로의 실행을 증명하지 않는다.
//  fatal OOM·프로세스 종료·반환하지 않는 Proxy trap 은 no-throw 보장 범위 밖이다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const UTILS = path.join(__dirname, '..', '..', 'shared', 'utils.js');
// 원본 utils.js 의 예상 SHA-256(LF 정규화). 의도된 utils.js 변경 시 이 값을 명시적으로 갱신하고 변경 근거를 커밋에 기록한다.
const EXPECTED_UTILS_SHA256 = 'b08241dd303584726ef6ee7348f64d7479df1993147ef26c43003ed161eafa95'; // P0-3 C-1(사용자 승인): isSplitRow·splitParts 추가, exportRows 의 G마켓 나누어떨어지지 않는 상품 2행 분할·inspect 분할 안내(srv1 코드 무변경) 반영 — 근거 시험 tests/unit/gmarket-real-cart.test.js GMR-9·GMR-E1. 이전(1e177540…): L-SHIP-NAME(사용자 승인 2026-12-05): hasProductOrigin 추가·normalizeItem 배송비 판별에 정상 상품 식별 예외(srv1 코드 무변경) 반영 — 근거 시험 tests/unit/release-fix-ship-name.test.js. 이전: v1.2.0 Fix 1(사용자 승인 2026-12-05): isLegacyShippingRow·isShippingLike 추가(v1.1.2 배송비 행 판별, srv1 코드 무변경) 반영 — 근거 시험 tests/unit/release-fix-v112-shipping.test.js. 이전: 계획 B(사용자 승인 2026-12-04, §13-7 3): isRegularConflictRecord 의 import-update 허용 opType 을 import·patch 로 확장(편집기 저장의 장바구니 값 충돌 S2, srv1 코드 무변경) 반영 — 근거 시험 tests/unit/release-fix-patch-s2.test.js·d3-phase1.test.js D3P1-S2-RECORD-STRICT. 이전: M-81-2 excluded-repair(사용자 승인 2026-12-04): OP_CONTENT_FIELDS 끝에 itemId·choice 추가(srv1 코드 무변경) 반영. 이전: Codex baae092 보완(isExcludedRecord·excluded 손상 보존·isIdentityGroups 엄격화) 반영. 이전: P2-2d3 2차(2026-12-04 승인): normalizeItem excluded 보존·exportRows/inspect 제외 품목·S2 shipping 필드·import-update 백업 판별 반영. 이전: Codex M-D3P1-2·5 보완(resultDetails 대응 S1 표지 held·updated 투영, isIdentityGroups 추가) 반영. 이전: P2-2d3 1차(2026-12-04 사용자 승인) reconcilePlan·legacyProductOf·isImportUpdateEntry 추가와 isRegularConflictRecord 의 import-update 형식 판별 후 utils.js(LF) — 갱신 근거: 시험 tests/unit/d3-phase1.test.js·p2-2d3-reconcile-model.test.js. srv1 코드 자체는 변경 없음
const MARKER = 'function srv1EncodeValue(value) {';
const sha = text => crypto.createHash('sha256').update(text.replace(/\r\n/g, '\n'), 'utf8').digest('hex');

function injectedRealm() {
  const original = fs.readFileSync(UTILS, 'utf8');
  const count = original.split(MARKER).length - 1;
  assert.equal(count, 1, `주입 marker 는 정확히 1개여야 함(실제 ${count})`);
  const injected = original.replace(MARKER, () => MARKER + ' __srv1InjectHook();');
  assert.notEqual(injected, original, '주입이 수행되지 않음');
  const context = vm.createContext({});
  context.self = context;
  const hook = { calls: 0 };
  context.__srv1InjectHook = () => { hook.calls++; throw new TypeError('injected internal failure'); };
  vm.runInContext(injected, context, { filename: 'shared/utils.js(injected-copy)' });
  return { context, hook, original };
}

test('SRV1 internal-error: 원본 utils.js 예상 SHA 고정·주입 사본 실행·원본 불변', () => {
  const before = sha(fs.readFileSync(UTILS, 'utf8'));
  assert.equal(before, EXPECTED_UTILS_SHA256, '원본 utils.js SHA 가 예상과 다름 — 의도된 변경이면 EXPECTED_UTILS_SHA256 을 근거와 함께 갱신');
  const { context, hook } = injectedRealm();
  const SRV1 = context.HelperUtils.srv1;
  const value = vm.runInContext('({ a: 1 })', context);
  for (const fn of ['encode', 'bytes', 'digest']) {
    const callsBefore = hook.calls;
    let result;
    assert.doesNotThrow(() => { result = SRV1[fn](value); }, `${fn} throw`);
    assert.ok(hook.calls > callsBefore, `${fn}: 주입 hook 이 실행되지 않음`);
    assert.deepEqual(Reflect.ownKeys(result), ['ok', 'code'], `${fn}: exact-key`);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'internal-error');
    assert.ok(Object.isFrozen(result), `${fn}: 결과 동결`);
  }
  assert.equal(sha(fs.readFileSync(UTILS, 'utf8')), before, '원본 파일이 바뀜');
});
test('SRV1 internal-error: marker 부재·중복이면 hard fail(주입기 자체 검증)', () => {
  const original = fs.readFileSync(UTILS, 'utf8');
  const count = text => text.split(MARKER).length - 1;
  assert.equal(count(original), 1);
  assert.equal(count(original.replace(MARKER, 'x')), 0); // 부재 시 injectedRealm 의 단언이 실패함을 보증
  assert.equal(count(original + '\n' + MARKER), 2);       // 중복 시 같음
});
