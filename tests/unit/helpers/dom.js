// jsdom 기반 추출기 테스트 하네스.
// 실제 확장 프로그램 스크립트(content/extractors/*.js, shared/utils.js)를
// jsdom window 안에서 그대로 실행한 뒤 결과를 검증한다.
//
// 한계: jsdom은 레이아웃을 계산하지 않으므로 offsetWidth/innerText를 흉내 낸다.
// 합성 DOM은 실제 쇼핑몰 구조를 완전히 대변하지 않는다.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '../../..');
const EXTRACTOR_SCRIPTS = ['content/extractors/base.js', 'content/extractors/gmarket.js', 'content/extractors/elevenst.js'];
const BLOCK = /^(DIV|P|LI|UL|OL|TR|TD|TH|TABLE|TBODY|THEAD|DL|DT|DD|SECTION|ARTICLE|ASIDE|HEADER|FOOTER|H[1-6]|BR|FORM|FIELDSET)$/;

function isHidden(el) {
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    if (node.hidden || node.style?.display === 'none') return true;
  }
  return false;
}
function fakeInnerText(el) {
  let out = '';
  for (const node of el.childNodes) {
    if (node.nodeType === 3) out += node.nodeValue;
    else if (node.nodeType === 1 && !isHidden(node) && !/^(SCRIPT|STYLE)$/.test(node.tagName)) {
      const block = BLOCK.test(node.tagName);
      if (block) out += '\n';
      out += fakeInnerText(node);
      if (block) out += '\n';
    }
  }
  return out;
}
function loadPage(html, { url = 'https://cart.gmarket.co.kr/ko/cart', scripts = EXTRACTOR_SCRIPTS } = {}) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const proto = window.HTMLElement.prototype;
  Object.defineProperty(proto, 'offsetWidth', { configurable: true, get() { return isHidden(this) ? 0 : 100; } });
  Object.defineProperty(proto, 'offsetHeight', { configurable: true, get() { return isHidden(this) ? 0 : 20; } });
  Object.defineProperty(proto, 'innerText', { configurable: true, get() { return fakeInnerText(this); }, set(v) { this.textContent = v; } });
  for (const file of scripts) window.eval(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  return window;
}
// jsdom window 안에서 만들어진 배열/객체는 Node 쪽 Array/Object 와 프로토타입이 달라
// assert.deepEqual(strict) 이 실패한다. 결과를 순수 데이터로 바꿔 돌려준다.
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
// G마켓 실제 장바구니 구조 표지(content/extractors/gmarket.js RC_MARKERS 와 같은 목록).
//  P0-3(H-GM-P0-1, 사용자 승인): 제품 extract() 는 항상 실제 구조 판독만 한다(표지 없음 → items 0·complete:false).
//  이전 합성 구조(표지 없음) fixture 로 과거 휴리스틱 판독 규칙을 검증하는 기존 시험만, 이 공용 도우미가 시험 전용 extractLegacyForTests 를 부른다
//  (제품 content.js·팝업에서는 도달하지 않음). 실제 구조 DOM 과 제품 경로 확인은 extractProduct(항상 제품 extract()).
const GMARKET_REAL_MARKERS = 'ol.basket_list_group,li.cart--basket,div.cart--basket_body,ul.order--list,li.order--idx,dl.unit--item,input.item_qty_count';
function extractorOf(window) {
  const extractor = Object.values(window.ShopExtractors).find(item => item.matches(window.location.hostname));
  if (!extractor) throw new Error(`추출기를 찾지 못함: ${window.location.hostname}`);
  return extractor;
}
function extract(html, opts) {
  const window = loadPage(html, opts);
  const extractor = extractorOf(window);
  const legacy = typeof extractor.extractLegacyForTests === 'function' && !window.document.querySelector(GMARKET_REAL_MARKERS);
  return plain(legacy ? extractor.extractLegacyForTests() : extractor.extract());
}
function extractProduct(html, opts) {
  const window = loadPage(html, opts);
  return plain(extractorOf(window).extract());
}
function readFixture(name) {
  return fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', name), 'utf8');
}
function extractFixture(name, opts) {
  return extract(readFixture(name), opts);
}
function loadUtils() {
  const window = loadPage('<!doctype html><html><body></body></html>', { scripts: ['shared/utils.js'] });
  return Object.fromEntries(Object.entries(window.HelperUtils).map(([name, fn]) => [name, (...args) => plain(fn(...args))]));
}
function loadBase() {
  const window = loadPage('<!doctype html><html><body></body></html>', { scripts: ['content/extractors/base.js'] });
  return window.CartExtractorBase;
}
const ELEVENST = { url: 'https://cart.11st.co.kr/cart/cart.tmall' };
const shippingOf = result => result.items.filter(item => item.name === '배송비');
const productsOf = result => result.items.filter(item => item.name !== '배송비');

module.exports = { loadPage, plain, extract, extractProduct, readFixture, extractFixture, loadUtils, loadBase, ELEVENST, shippingOf, productsOf, ROOT };
