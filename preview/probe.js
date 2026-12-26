// 화면 안의 분리된 실행 공간에서 도는 관측 함수들. 문자열로 보내므로 함수 밖의 변수를 쓸 수 없다.

// 지금 보이는 주소·제목·글자·입력 상태와 조작할 수 있는 요소, 원문 태그 번호가 붙은 요소의 위치를 한 번에 읽는다.
// 화면이 아주 크면 앞부분까지만 읽는다. 읽지 못한 뒤쪽의 변화는 '변화 없음'이 되어 미확인으로 남는다.
export function readScreen({ sourceAttribute, tagIndexes = [] }) {
  const MAX_LINES = 2000;
  const MAX_CONTROLS = 500;
  const clean = (text) => (text || '').replace(/\s+/g, ' ').trim();
  const visible = (element) => {
    const { width, height } = element.getBoundingClientRect();
    return width > 0 && height > 0 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const rectOf = (element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x: x + scrollX, y: y + scrollY, width, height };
  };
  const labelOf = (element) => clean(element.getAttribute('aria-label')) || clean(element.innerText) ||
    clean(element.labels?.[0]?.innerText) || (/^(button|submit|reset)$/.test(element.type) && clean(element.value)) ||
    clean(element.querySelector('img[alt]')?.alt) || clean(element.title) || clean(element.placeholder);
  const kindOf = (element) => {
    if (element.matches('a[href]') && !/^(#|javascript:.*)?$/i.test(element.getAttribute('href').trim())) return 'link';
    if (element.matches('input:not([type=button],[type=submit],[type=reset],[type=image]),textarea,select')) return 'input';
    return 'button';
  };
  // 숫자가 섞인 id는 도구가 그때그때 붙인 값일 수 있어 식별자로 쓰지 않는다.
  const stableId = (element) => (/^[a-z][a-z_-]*$/i.test(element.id) ? element.id : '');
  const stateOf = (element) => {
    const state = {};
    if ('value' in element && kindOf(element) === 'input') state.value = element.type === 'password' ? '(가림)' : element.value;
    if (/^(checkbox|radio)$/.test(element.type)) state.checked = element.checked;
    if (element.disabled) state.disabled = true;
    if (element.tagName === 'DETAILS') state.open = element.open;
    for (const name of ['aria-pressed', 'aria-expanded', 'aria-checked', 'aria-selected']) {
      if (element.hasAttribute(name)) state[name] = element.getAttribute(name);
    }
    return state;
  };

  const headings = [...document.querySelectorAll('h1,h2,h3,[role=heading]')].filter(visible);
  const heading = headings.find((element) => element.tagName === 'H1') || headings[0];
  const allControls = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=switch],[onclick]')]
    .filter(visible);
  const controls = allControls.slice(0, MAX_CONTROLS);
  globalThis.vibeguardControls = controls; // aimAt이 같은 요소를 다시 찾지 않고 그대로 쓴다
  return {
    route: location.pathname + location.search + location.hash,
    hasMoreControls: allControls.length > MAX_CONTROLS,
    title: clean(heading?.innerText) || clean(document.title),
    lines: (document.body?.innerText || '').split('\n').map(clean).filter(Boolean).slice(0, MAX_LINES),
    states: [...controls, ...document.querySelectorAll('details')]
      .map((element) => [stableId(element) || labelOf(element), JSON.stringify(stateOf(element))])
      .filter(([, state]) => state !== '{}'),
    controls: controls.map((element, position) => ({
      position,
      kind: kindOf(element),
      tag: element.tagName.toLowerCase(),
      domId: stableId(element),
      label: labelOf(element).slice(0, 80),
      inputType: kindOf(element) === 'input' ? (element.type || 'text') : null,
      href: kindOf(element) === 'link' ? element.href : null,
      newWindow: element.target === '_blank' || element.hasAttribute('download'),
      submitsForm: Boolean(element.form) && kindOf(element) === 'button' && element.type !== 'button',
      disabled: Boolean(element.disabled),
      rect: rectOf(element),
      source: element.getAttribute(sourceAttribute),
    })),
    tagged: tagIndexes.map((index) => {
      const all = [...document.querySelectorAll(`[${sourceAttribute}="${index}"]`)];
      const shown = all.filter(visible);
      return { index, found: all.length, shown: shown.length, rect: shown.length ? rectOf(shown[0]) : null };
    }),
  };
}

// 요소를 화면 가운데로 옮기고, 그 요소의 가운데를 눌렀을 때 실제로 무엇이 눌리는지 확인한다.
export function aimAt({ positions, sourceAttribute }) {
  return positions.map((position) => {
    const element = globalThis.vibeguardControls?.[position];
    if (!element?.isConnected) return null;
    element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const { x, y, width, height } = element.getBoundingClientRect();
    const point = { x: x + width / 2, y: y + height / 2 };
    const top = document.elementFromPoint(point.x, point.y);
    if (!top || element.contains(top) || top.contains(element)) return { point, cover: null };
    const box = top.getBoundingClientRect();
    return {
      point,
      cover: {
        tag: top.tagName.toLowerCase(),
        source: top.getAttribute(sourceAttribute),
        share: (box.width * box.height) / (innerWidth * innerHeight),
      },
    };
  });
}

// 문서 좌표에 그 요소가 실제로 보이는지 확인한다. 부모 영역에 잘려 안 보이는 요소는 여기서 걸러진다.
export function confirmPoints({ points, sourceAttribute }) {
  const [left, top] = [scrollX, scrollY];
  const confirmed = points.map(({ index, x, y }) => {
    scrollTo({ left: x - innerWidth / 2, top: y - innerHeight / 2, behavior: 'instant' });
    return document.elementsFromPoint(x - scrollX, y - scrollY)
      .some((element) => element.getAttribute(sourceAttribute) === String(index));
  });
  scrollTo({ left, top, behavior: 'instant' });
  return confirmed;
}
