(function () {
  const money = value => {
    const matches = String(value ?? '').replace(/\s/g, '').match(/-?[\d,]+(?=원|₩|$)/g);
    return matches?.length ? Number(matches[matches.length - 1].replace(/,/g, '')) || 0 : 0;
  };
  // 수량은 입력란 값이나 "수량: N", "N개" 처럼 명확한 표시만 인식한다.
  // 상품명("A4 복사용지")이나 가격("24,600원")의 숫자를 수량으로 추정하지 않으며,
  // 확인할 수 없으면 null(불명)을 돌려준다. 호출 측에서 quantityStatus: 'unknown' 으로 처리한다.
  const quantity = value => {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const patterns = [
      /^(\d{1,5})$/,
      /^(\d{1,5})\s*(?:개|ea)$/i,
      /(?:수량|quantity|qty)\s*[:：]?\s*(\d{1,5})(?!\d)/i
    ];
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) {
        const count = Number(match[1]);
        return count >= 1 ? count : null;
      }
    }
    return null;
  };
  const text = (root, selectors) => {
    for (const selector of selectors) {
      const el = root.querySelector(selector);
      const value = el?.getAttribute('data-value') || el?.value || el?.textContent;
      if (String(value || '').trim()) return String(value).replace(/\s+/g, ' ').trim();
    }
    return '';
  };
  const visible = element => Boolean(element && (element.offsetWidth || element.offsetHeight || element.getClientRects().length));

  // 배송비 표시 문자열을 공통 상태 모델로 해석한다.
  //   paid    : 유료배송 금액을 확인함            (amount > 0)
  //   free    : 무료배송임을 명확하게 확인함
  //   unknown : 배송비를 확인할 수 없거나 불확실함 (amount 0, 임의 확정 금지)
  // evidence 에는 판단 근거가 된 짧은 문구만 남긴다(상품명·판매자명·HTML 보관 금지).
  const AMOUNT = /([\d,]+)\s*원/g;
  const CONDITIONAL_PATTERNS = [
    // "50,000원 이상 구매 시 무료", "30,000원 이상 결제하면 무료배송"
    /[\d,]+\s*원\s*이상\s*(?:구매|결제|주문)?\s*(?:시|하면|일\s*때)?\s*무료(?:\s*배송)?/g,
    // "무료배송 (50,000원 이상)", "조건부 무료배송 50,000원 이상"
    /(?:조건부\s*)?무료\s*배송\s*\(?\s*[\d,]+\s*원\s*이상\s*(?:구매|결제|주문)?\s*(?:시)?\s*\)?/g,
    // 남은 "50,000원 이상" 기준금액
    /[\d,]+\s*원\s*이상/g
  ];
  const clip = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  function parseShipping(raw) {
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return { status: 'unknown', amount: 0, evidence: '배송비 표시 없음' };
    let conditional = false;
    let stripped = text;
    for (const pattern of CONDITIONAL_PATTERNS) {
      stripped = stripped.replace(pattern, () => { conditional = true; return ' '; });
    }
    // 1) "배송비 3,000원" 처럼 라벨에 바로 붙은 금액이 가장 신뢰할 수 있다.
    const labeled = stripped.match(/배송비\s*[:：|]?\s*([\d,]+)\s*원/);
    if (labeled) {
      const amount = Number(labeled[1].replace(/,/g, '')) || 0;
      return amount > 0
        ? { status: 'paid', amount, evidence: clip(labeled[0]) }
        : { status: 'free', amount: 0, evidence: clip(labeled[0]) };
    }
    // 2) "배송비 무료", "배송비: 무료배송" 처럼 라벨에 바로 붙은 무료 표시
    const labeledFree = stripped.match(/배송비\s*[:：|]?\s*무료/);
    if (labeledFree) return { status: 'free', amount: 0, evidence: clip(labeledFree[0]) };
    const amounts = [...stripped.matchAll(AMOUNT)].map(match => Number(match[1].replace(/,/g, ''))).filter(value => Number.isFinite(value));
    // 3) 조건 문구를 제외하고 남은 금액이 하나뿐이면 그 금액 (예: 11번가 "2,500원")
    if (amounts.length === 1) {
      return amounts[0] > 0
        ? { status: 'paid', amount: amounts[0], evidence: clip(text) }
        : { status: 'free', amount: 0, evidence: clip(text) };
    }
    if (amounts.length === 0) {
      // 4) 조건 문구를 제외하고도 "무료"가 남아 있으면 무료배송으로 확인된 것
      if (/무료/.test(stripped)) return { status: 'free', amount: 0, evidence: clip(text) };
      return {
        status: 'unknown', amount: 0,
        evidence: conditional ? `조건부 무료배송만 표시: ${clip(text)}` : `금액 없음: ${clip(text)}`
      };
    }
    // 5) 금액 후보가 여러 개면 임의로 고르지 않는다.
    return {
      status: 'unknown', amount: 0,
      evidence: `금액 후보 ${amounts.map(value => `${value.toLocaleString('ko-KR')}원`).join(', ')}`
    };
  }
  window.CartExtractorBase = { money, quantity, text, visible, parseShipping };
})();
