// 화면 안의 분리된 실행 공간에서 도는 관측 함수들. 문자열로 보내므로 함수 밖의 변수를 쓸 수 없다.

// 화면이 200ms 동안 바뀌지 않으면 멈춘 것으로 본다('ready'). 계속 바뀌는 화면은 limit까지만 기다린다('changing').
// loadingLimit을 주면 '불러오는 중'이거나 아직 빈 화면은 그때까지 더 기다린다. 끝내 그대로면 'loading'.
export function waitUntilReady({ limit, loadingLimit = 0 }) {
  const isLoading = () => {
    if (loadingLimit <= limit || document.getElementsByTagName('*').length > 5000) return false;
    const text = document.body?.innerText ?? '';
    return /불러오는 ?중|불러오고 있|로딩|loading|잠시만|기다려 ?주/i.test(text) ||
      !(text.trim() || document.querySelector('img,svg,canvas,video,iframe,input,button'));
  };
  return new Promise((resolve) => {
    let timer;
    const finish = (state) => { observer.disconnect(); clearTimeout(timer); clearTimeout(cap); resolve(state); };
    const restart = () => { clearTimeout(timer); timer = setTimeout(() => (isLoading() ? restart() : finish('ready')), 200); };
    const observer = new MutationObserver(restart);
    let cap = setTimeout(() => {
      if (isLoading()) cap = setTimeout(finish, loadingLimit - limit, 'loading');
      else finish('changing');
    }, limit);
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    restart();
  });
}

// 스크롤해야 나타나는 내용이 있어, 방문자처럼 아래까지 내려갔다가 맨 위로 돌아온다. 그동안 화면이 달라졌으면 true.
export async function scrollThrough({ screens }) {
  const nextFrame = () => new Promise((resolve) => { requestAnimationFrame(() => setTimeout(resolve)); setTimeout(resolve, 100); });
  let changed = false;
  const observer = new MutationObserver(() => { changed = true; });
  observer.observe(document, { subtree: true, childList: true, attributes: true });
  const bottom = Math.min((document.documentElement?.scrollHeight ?? 0) - innerHeight, screens * innerHeight);
  for (let top = 0; top < bottom;) {
    top = Math.min(top + innerHeight, bottom);
    scrollTo({ top, behavior: 'instant' });
    await nextFrame();
  }
  scrollTo({ top: 0, behavior: 'instant' });
  await nextFrame();
  observer.disconnect();
  // 서서히 나타나는 중인 것은 다 나타난 모습으로 만든다.
  if (changed) for (const animation of document.getAnimations()) try { animation.finish(); } catch { /* 끝이 없는 움직임 */ }
  return changed;
}

// 화면이 한 번 그려질 때까지 기다린다. 그림을 그리며 가는 스톱워치도 지금 시각에 맞춰진다.
export function nextFrame() {
  return new Promise((resolve) => { requestAnimationFrame(() => resolve()); });
}

export function scrollToTop() {
  scrollTo({ top: 0, left: 0, behavior: 'instant' });
}

// 글자를 넣던 입력칸의 내용을 모두 고른다.
export function selectTyped() {
  document.activeElement?.select?.();
}

// 지금 보이는 주소·제목·글자·입력 상태와 조작할 수 있는 요소, 원문 태그 번호가 붙은 요소의 위치를 한 번에 읽는다.
// 화면이 아주 크면 앞부분까지만 읽는다. 읽지 못한 뒤쪽의 변화는 '변화 없음'이 되어 미확인으로 남는다.
// opened: 마지막 동작으로 새 화면이 열렸다고 보고, 화면의 나이(age)를 그때부터 다시 센다.
export function readScreen({ sourceAttribute, tagIndexes = [], opened = false }) {
  // 나이는 화면 속 시계로 잰다. 서버에서 재면 컴퓨터가 바쁠 때 화면마다 다르게 어긋나, 저절로 바뀐 것과 동작의 결과를 가릴 수 없다.
  const times = globalThis.vibeguardTimes ??= (() => {
    const start = performance.getEntriesByType('navigation')[0]?.domInteractive ?? 0;
    for (const type of ['mouseup', 'keydown', 'input']) addEventListener(type, () => { times.actedAt = performance.now(); }, true);
    return { openedAt: start, actedAt: start };
  })();
  if (opened) times.openedAt = times.actedAt;
  const MAX_LINES = 2000;
  const MAX_CONTROLS = 500;
  const clean = (text) => (text || '').replace(/\s+/g, ' ').trim();
  // 화면이 만든 아주 긴 글을 서버로 그대로 가져오지 않는다. 길이를 붙여 두면 뒤쪽만 바뀐 것도 대부분 알 수 있다.
  const brief = (text) => (text.length <= 500 ? text : `${text.slice(0, 500).toWellFormed()}…${text.length}`);
  const visible = (element) => {
    const { width, height } = element.getBoundingClientRect();
    return width > 0 && height > 0 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const rectOf = (element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x: x + scrollX, y: y + scrollY, width, height };
  };
  const labelOf = (element) => (clean(element.getAttribute('aria-label')) || clean(element.innerText ?? element.textContent) || // SVG에는 innerText가 없다
    clean(element.labels?.[0]?.innerText) || (/^(button|submit|reset)$/.test(element.type) && clean(element.value)) ||
    clean(element.querySelector('img[alt]')?.alt) || clean(element.title) || clean(element.placeholder)).slice(0, 80).toWellFormed(); // 그림 글자가 반으로 잘리면 저장한 뒤 다른 글자가 된다
  // 링크가 가리키는 곳. 갈 곳이 없으면 null이고, 이런 링크는 버튼처럼 눌러 본다. 'http://'처럼 읽을 수 없는 주소는 빈 값이다.
  const linkOf = (element) => {
    const href = element.matches('a[href]') ? element.getAttribute('href').trim() : '';
    if (/^(#|javascript:[\s\S]*)?$/i.test(href)) return null;
    try {
      const { protocol, origin, pathname, search, hash } = new URL(href, document.baseURI);
      return { protocol: brief(protocol), origin: brief(origin), path: brief(pathname + search + hash) };
    } catch { return { protocol: '', origin: '', path: '' }; }
  };
  const kindOf = (element) => {
    if (linkOf(element)) return 'link';
    if (element.matches('input:not([type=button],[type=submit],[type=reset],[type=image]),textarea,select')) return 'input';
    return 'button';
  };
  // 숫자가 섞인 id는 도구가 그때그때 붙인 값일 수 있어 식별자로 쓰지 않는다.
  const stableId = (element) => (/^[a-z][a-z_-]{0,99}$/i.test(element.id) ? element.id : '');
  const stateOf = (element) => {
    const state = {};
    if ('value' in element && kindOf(element) === 'input') state.value = element.type === 'password' ? '(가림)' : brief(element.value);
    if (/^(checkbox|radio)$/.test(element.type)) state.checked = element.checked;
    if (element.disabled) state.disabled = true;
    if (element.tagName === 'DETAILS') state.open = element.open;
    for (const name of ['aria-pressed', 'aria-expanded', 'aria-checked', 'aria-selected']) {
      if (element.hasAttribute(name)) state[name] = brief(element.getAttribute(name));
    }
    return state;
  };

  const headings = [...document.querySelectorAll('h1,h2,h3,[role=heading]')].filter(visible);
  const heading = headings.find((element) => element.tagName === 'H1') || headings[0];
  const allControls = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=switch],[onclick]:not(form)')]
    .filter(visible);
  const controls = allControls.slice(0, MAX_CONTROLS);
  globalThis.vibeguardControls = controls; // aimAt이 같은 요소를 다시 찾지 않고 그대로 쓴다
  const now = new Date();
  return {
    age: performance.now() - times.openedAt,
    sinceAction: performance.now() - times.actedAt,
    route: brief(location.pathname + location.search + location.hash),
    now: now.getTime(),
    time: [now.getHours(), now.getMinutes(), now.getSeconds()],
    hasMoreControls: allControls.length > MAX_CONTROLS,
    title: (clean(heading?.innerText) || clean(document.title)).slice(0, 200).toWellFormed(),
    lines: (document.body?.innerText || '').split('\n').map(clean).filter(Boolean).slice(0, MAX_LINES).map(brief),
    states: [...controls, ...[...document.querySelectorAll('details')].slice(0, MAX_CONTROLS)]
      .map((element) => [stableId(element) || labelOf(element), JSON.stringify(stateOf(element))])
      .filter(([, state]) => state !== '{}'),
    controls: controls.map((element, position) => ({
      position,
      kind: kindOf(element),
      tag: element.tagName.toLowerCase().slice(0, 40),
      domId: stableId(element),
      label: labelOf(element),
      inputType: kindOf(element) === 'input' ? (element.type || 'text') : null,
      link: linkOf(element),
      newWindow: element.target === '_blank' || element.hasAttribute('download'),
      inForm: Boolean(element.form),
      submitsForm: Boolean(element.form) && kindOf(element) === 'button' && element.type !== 'button',
      disabled: Boolean(element.disabled),
      rect: rectOf(element),
      source: element.getAttribute(sourceAttribute)?.slice(0, 10),
    })),
    tagged: tagIndexes.map((index) => {
      const all = [...document.querySelectorAll(`[${sourceAttribute}="${index}"]`)];
      const shown = all.filter(visible);
      return { index, found: all.length, shown: shown.length, rect: shown.length ? rectOf(shown[0]) : null };
    }),
  };
}

// 요소를 화면 가운데로 옮기고, 그 요소의 가운데를 눌렀을 때 실제로 무엇이 눌리는지 확인한다.
// hit: 그 자리를 누르면 실제로 눌리는 버튼의 번호(없으면 -1). inside: 이 요소의 안쪽이 눌리는가.
export function aimAt({ positions, sourceAttribute }) {
  const list = globalThis.vibeguardControls ?? [];
  const controls = new Set(list);
  return positions.map((position) => {
    const element = list[position];
    if (!element?.isConnected) return null;
    element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    // 여러 줄에 걸친 링크는 전체 사각형의 가운데가 빈 곳일 수 있어 가장 넓은 줄의 가운데를 쓴다.
    const area = ({ width, height }) => width * height;
    const { x, y, width, height } = [...element.getClientRects()].sort((a, b) => area(b) - area(a))[0] ?? element.getBoundingClientRect();
    const point = { x: x + width / 2, y: y + height / 2 };
    const top = document.elementFromPoint(point.x, point.y);
    let pressed = top;
    while (pressed && !controls.has(pressed)) pressed = pressed.parentElement;
    const [hit, inside] = [list.indexOf(pressed), element.contains(top)];
    if (!top || inside || top.contains(element)) return { point, hit, inside, cover: null };
    const box = top.getBoundingClientRect();
    return {
      point, hit, inside,
      cover: {
        tag: top.tagName.toLowerCase().slice(0, 40),
        source: top.getAttribute(sourceAttribute)?.slice(0, 10),
        share: area(box) / (innerWidth * innerHeight),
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
