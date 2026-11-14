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
  //
  // 판정 방식(P1-R02/R03): 문자열의 금액을 하나씩 찾아 주변 표현으로 의미를 분류한다.
  //   condition : 구매·무료배송 기준금액   ("5만원 이상", "50,000원 미만", "최소 주문금액 1만원", "무료배송까지 12,000원 남음")
  //   surcharge : 지역·반품 등 추가요금   ("도서산간 5,000원 추가")
  //   other     : 배송비가 아닌 금액       ("상품금액 19,400원", "결제예정금액 …")
  //   fee       : 그 외 — 청구 배송비 후보
  // "무료" 표시도 조건에 묶인 것("조건부 무료배송", "5만원 이상 무료", "무료배송 (5만원 이상)")과
  // 무조건 무료("배송비 무료", 조건 뒤에 다시 표시된 "무료배송")로 나눈다.
  // 배송비 후보가 정확히 한 금액일 때만 paid, 후보가 없고 무조건 무료만 있을 때만 free,
  // 그 밖(조건부 무료만 있음, 후보가 여럿, 유료 금액과 무조건 무료가 함께 있음)은 unknown 이다.
  //
  // P1-R08 배송 정책(policy)과 실제 청구액(charged) 분리:
  //   조건금액(이상·미만·초과·이하·구매 시·무료배송 기준·무료배송까지 N원), 지역 추가요금, 조건부 무료 표시가
  //   하나라도 함께 있는 문구는 "배송 정책"이다. 현재 구매금액·배송지가 조건을 충족하는지 이 문구만으로는
  //   알 수 없으므로 배송비 후보가 하나여도 청구액으로 확정하지 않고 unknown + policy: true 로 돌려준다.
  //   (후보 금액은 candidates 와 evidence 요약으로만 전달한다.)
  //   조건이 없는 단순 표시("배송비 3,000원", "배송비 무료", 11번가 판매자 배송비 합계 "2,500원")만 청구액으로 본다.
  //   최소 주문금액·상품금액 등 배송비 적용과 무관한 금액은 other 로 분류해 정책으로 보지 않는다.
  const AMOUNT = /(\d[\d,]*(?:\.\d+)?)\s*(만)?\s*원/g;
  const FREE = /무료(?:\s*배송)?/g;
  const CONDITION_AFTER = /^\s*(?:이상|미만|초과|이하|부터)|^\s*(?:구매|결제|주문)\s*(?:시|하면|금액)|^\s*(?:남음|남았|더\s*(?:구매|담))/;
  const CONDITION_BEFORE = /(?:무료\s*배송\s*(?:조건|기준)|기준\s*금액|까지)\s*[:：]?\s*$/;
  const SURCHARGE_AFTER = /^\s*추가/;
  const SURCHARGE_BEFORE = /(?:도서\s*산간|산간|제주|추가\s*배송비|반품\s*(?:배송비)?|교환\s*(?:배송비)?)\s*(?:지역)?\s*[:：]?\s*$/;
  // "배송비 합계 3,000원"의 "합계"는 배송비 금액 표시이므로 기타 금액으로 보지 않는다(P1-R3).
  const OTHER_BEFORE = /(?:상품\s*금액|결제\s*(?:예정\s*)?금액|(?<!배송비\s{0,3})합계|총\s*금액|할인|쿠폰|적립|판매가|상품가|최소\s*(?:구매|주문|결제)?\s*금액|(?:구매|주문)\s*금액)\s*[:：]?\s*$/;
  // 청구액이 아닌 설명 문맥. "결제예정금액"의 "예정"은 포함하지 않는다.
  const NON_CHARGE = /정책|예시|안내|예상|참고|기준/;
  const clip = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const wonText = value => `${value.toLocaleString('ko-KR')}원`;

  function amountTokens(text) {
    const tokens = [...text.matchAll(AMOUNT)].map(match => {
      const number = Number(match[1].replace(/,/g, ''));
      return { start: match.index, end: match.index + match[0].length, value: Math.round(match[2] ? number * 10000 : number) };
    }).filter(token => Number.isFinite(token.value));
    tokens.forEach((token, index) => {
      const before = text.slice(Math.max(index ? tokens[index - 1].end : 0, token.start - 20), token.start);
      const after = text.slice(token.end, token.end + 12);
      token.before = before;
      token.kind = CONDITION_AFTER.test(after) || CONDITION_BEFORE.test(before) ? 'condition'
        : SURCHARGE_AFTER.test(after) || SURCHARGE_BEFORE.test(before) ? 'surcharge'
        : OTHER_BEFORE.test(before) ? 'other'
        : 'fee';
    });
    return tokens;
  }
  function freeTokens(text, amounts) {
    return [...text.matchAll(FREE)].map(match => {
      const start = match.index;
      const end = start + match[0].length;
      const before = text.slice(Math.max(0, start - 8), start);
      const after = text.slice(end, end + 12);
      if (/^\s*(?:반품|교환|설치|포장)/.test(after)) return null; // 배송비가 아닌 무료 서비스
      const previous = [...amounts].reverse().find(token => token.end <= start);
      const next = amounts.find(token => token.start >= end);
      const lead = after.match(/^\s*[(\[（]?\s*/)[0].length;
      const conditional = /조건부\s*$/.test(before)
        || /^\s*(?:배송)?\s*(?:조건|기준|까지)/.test(after)
        // "무료배송 (5만원 이상)" — 바로 뒤 금액이 조건금액
        || Boolean(next && next.kind === 'condition' && next.start === end + lead)
        // "5만원 이상 (구매 시) 무료" — 바로 앞 조건금액과 조건 표현만으로 이어짐
        || Boolean(previous && previous.kind === 'condition'
          && /^\s*(?:이상|초과|미만|이하)?\s*(?:(?:구매|결제|주문)\s*)?(?:시|하면|일\s*때)?\s*$/.test(text.slice(previous.end, start)));
      return { start, end, conditional };
    }).filter(Boolean);
  }
  function feeEvidence(text, token) {
    const label = token.before.match(/배송비\s*[:：|]?\s*$/);
    return label ? clip(text.slice(token.start - label[0].length, token.end)) : clip(text);
  }
  // 정책 문구 근거 요약: 원문(판매자명·안내문 등) 대신 후보 금액과 조건만 남긴다.
  function policyEvidence(text, amounts, frees, feeValues) {
    const parts = [];
    if (feeValues.length) parts.push(`후보 ${feeValues.map(wonText).join(', ')}`);
    const conditions = [...new Set(amounts.filter(token => token.kind === 'condition').map(token => {
      const word = text.slice(token.end, token.end + 12).match(/^\s*(이상|미만|초과|이하|부터|구매\s*시|결제\s*시|주문\s*시|남음)/)?.[1];
      return `${wonText(token.value)}${word ? ` ${word.replace(/\s+/g, ' ')}` : ' 기준'}`;
    }))];
    if (conditions.length) parts.push(`조건 ${conditions.join(', ')}`);
    else if (frees.some(token => token.conditional)) parts.push('조건부 무료');
    const surcharges = amounts.filter(token => token.kind === 'surcharge').map(token => wonText(token.value));
    if (surcharges.length) parts.push(`추가요금 ${surcharges.join(', ')}`);
    if (NON_CHARGE.test(text)) parts.push(`비청구 문맥(${text.match(NON_CHARGE)[0]})`);
    return `배송 정책 문구(현재 청구액 미확인): ${parts.join(' · ')}`.slice(0, 80);
  }
  function parseShipping(raw) {
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return { status: 'unknown', amount: 0, evidence: '배송비 표시 없음' };
    const amounts = amountTokens(text);
    const frees = freeTokens(text, amounts);
    const fees = amounts.filter(token => token.kind === 'fee');
    const feeValues = [...new Set(fees.map(token => token.value))];
    const unconditionalFree = frees.some(token => !token.conditional);
    const conditional = amounts.some(token => token.kind === 'condition') || frees.some(token => token.conditional);
    // P1-R4: 정책·예시·안내·기준·예상·참고 문맥의 금액은 청구액이 아니다(예: "정책 예시: 배송비 합계 3,000원").
    const nonCharge = NON_CHARGE.test(text);
    const policy = conditional || nonCharge || amounts.some(token => token.kind === 'surcharge');
    if (policy) {
      return { status: 'unknown', amount: 0, policy: true, candidates: feeValues, evidence: policyEvidence(text, amounts, frees, feeValues) };
    }
    if (feeValues.length > 1) {
      return { status: 'unknown', amount: 0, evidence: clip(`배송비 후보 여러 개: ${feeValues.map(wonText).join(', ')}`) };
    }
    if (feeValues.length === 1) {
      const [value] = feeValues;
      if (value === 0) return unconditionalFree || !conditional
        ? { status: 'free', amount: 0, evidence: feeEvidence(text, fees[0]) }
        : { status: 'unknown', amount: 0, evidence: clip(`0원 표시와 배송 조건이 함께 있음: ${text}`) };
      if (unconditionalFree) return { status: 'unknown', amount: 0, evidence: clip(`유료 금액과 무료 표시가 함께 있음: ${text}`) };
      return { status: 'paid', amount: value, evidence: feeEvidence(text, fees[0]) };
    }
    if (unconditionalFree) return { status: 'free', amount: 0, evidence: clip(text) };
    return {
      status: 'unknown', amount: 0,
      evidence: clip(conditional ? `조건부 무료배송만 표시: ${text}` : `금액 없음: ${text}`)
    };
  }
  // P2-1: 쇼핑몰 옵션 원문 읽기 (색상·크기·용량 등).
  //  - 옵션 표시로 명시된 요소(selectors, scope 자신 포함)의 글자만 읽는다. 가장 안쪽 옵션 요소를 사용한다.
  //  - 가격·수량·버튼·링크·입력란 글자와 금액 표기는 제외하고, "옵션:"·"선택옵션:" 라벨은 뺀다.
  //  - 상품 링크(exclude)나 체크박스를 포함하는 요소는 상품 전체 영역으로 보고 쓰지 않는다.
  //  - 확인할 수 없으면 '' — 상품명 등 다른 정보로 옵션을 추정하지 않는다. 지나치게 긴 글자(100자 초과)도 쓰지 않는다.
  const OPTION_SKIP = 'button,a,select,input,textarea,script,style,[class*="price"],[class*="count"],[class*="quantity"]';
  const OPTION_LABEL = /^(?:선택\s*)?옵션\s*[:：]\s*/;
  const OPTION_MAX = 100;
  const optionText = (scope, selectors, { exclude = '' } = {}) => {
    if (!scope?.querySelectorAll || !selectors?.length) return '';
    const selector = selectors.join(',');
    const isCandidate = el => visible(el) && !el.matches(OPTION_SKIP) && !el.querySelector('input[type="checkbox"]')
      && !(exclude && (el.matches(exclude) || el.querySelector(exclude)));
    const all = [...(scope.matches?.(selector) ? [scope] : []), ...scope.querySelectorAll(selector)].filter(isCandidate);
    const innermost = all.filter(el => !all.some(other => other !== el && el.contains(other)));
    const parts = [];
    for (const el of innermost) {
      const walker = el.ownerDocument.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
      const pieces = [];
      let node;
      while ((node = walker.nextNode())) {
        let skip = false;
        for (let parent = node.parentElement; parent && parent !== el; parent = parent.parentElement) {
          if (parent.matches(OPTION_SKIP) || !visible(parent)) { skip = true; break; }
        }
        if (!skip) pieces.push(node.nodeValue);
      }
      const value = pieces.join(' ')
        .replace(/[\d,]+\s*원/g, ' ')
        .replace(/\s+/g, ' ').trim()
        .replace(OPTION_LABEL, '')
        .replace(/^[|/·,\s]+|[|/·,\s]+$/g, '')
        .trim();
      if (value && value.length <= OPTION_MAX && !parts.includes(value)) parts.push(value);
    }
    return parts.join(' / ');
  };
  window.CartExtractorBase = { money, quantity, text, visible, parseShipping, optionText };
})();
