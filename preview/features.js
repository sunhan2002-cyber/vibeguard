// 버튼·링크를 실제로 눌러 보고 입력칸에 글자를 넣어 보고, 무엇이 달라졌는지로 기능을 기록한다. 발견한 것과 동작을 확인한 것을 구별한다.
import { createHash } from 'node:crypto';
import { PreviewError } from './browser.js';
import { describeEffect, describeIdle, figuresDiffer, hideClock, hideStamps, isGrowing, nameOf, risesAlone, routeOf, shortPath } from './effect.js';
import { PREVIEW_ORIGIN } from './page.js';
import { aimAt, scrollToTop } from './probe.js';
import { SOURCE_ATTRIBUTE } from './source-map.js';

// 되돌릴 수 없거나 돈·계정과 관련된 버튼은 격리된 화면에서도 누르지 않는다.
const RISKY_LABEL = /🗑|휴지통|삭제|제거|지우기|비우기|버리기|초기화|탈퇴|해지|결제|구매|주문|송금|이체|출금|환불|로그아웃|\b(?:delete|remove|clear|reset|erase|destroy|trash|pay|payment|checkout|purchase|buy|order|transfer|refund|unsubscribe|log ?out|sign ?out)\b/i;
const SAMPLE_INPUT = { text: '점검용 문구', search: '점검용 문구', textarea: '점검용 문구', number: '3', email: 'test@example.invalid', tel: '000-0000-0000', url: 'https://example.invalid' };

const isInside = ({ protocol, origin }) => protocol === 'https:' && origin === PREVIEW_ORIGIN;
// 링크의 주소. 기능 ID와 이름은 DB에 저장되므로, 사용자의 자료나 비밀값이 붙을 수 있는 부분은 넣지 않는다.
// 바깥 주소는 ?와 # 앞까지만 쓰고, 웹 주소가 아니면(mailto:, data:, blob: 등) 쓰지 않는다.
function addressOf({ link }) {
  if (isInside(link)) return shortPath(link.path);
  return /^https?:$/.test(link.protocol) ? link.origin + link.path.replace(/[?#].*$/s, '') : null;
}
// 아주 긴 주소나 이름은 앞부분과 지문만 남긴다. 같은 기능이면 여전히 같은 ID다.
const cut = (text, length) => text.slice(0, length).toWellFormed();
const limited = (id) => (id.length <= 200 ? id : `${cut(id, 150)}…${createHash('sha256').update(id).digest('hex').slice(0, 12)}`);
// 'deleteBtn'처럼 붙여 쓴 id도 낱말로 나눠 본다.
const wordsOf = (id) => id.replace(/([a-z])(?=[A-Z])/g, '$1 ').replace(/[-_]/g, ' ');

function skipReason(control) {
  if (control.disabled) return 'DISABLED';
  if (!control.label && !control.domId) return 'NO_NAME';
  if (control.kind === 'input') return SAMPLE_INPUT[control.inputType] ? null : 'INPUT_NOT_TRIED';
  if (control.submitsForm) return 'FORM_SUBMIT';
  if (control.newWindow) return 'NEW_WINDOW';
  if (control.link && !isInside(control.link)) return 'EXTERNAL_LINK';
  if (RISKY_LABEL.test(control.label) || RISKY_LABEL.test(wordsOf(control.domId))) return 'RISKY_ACTION';
  return null;
}

const TYPES = { link: 'route', button: 'button', input: 'input' };
// 이름이 비어 있으면 화면은 그 기능을 목록에서 빼고 DB는 저장을 거부한다. 아이콘만 있는 버튼도 목록에 남도록 이름을 붙인다.
const UNNAMED = { link: '이름 없는 링크', button: '이름 없는 버튼', input: '이름 없는 입력칸' };

// 같은 화면을 다시 열어도, 수정본에서도 같은 기능이면 같은 식별자가 나온다.
export function featureIdOf(control, screenId) {
  if (control.kind === 'link') return limited(`route:${addressOf(control) ?? control.link.protocol + control.label}`);
  return limited(control.domId ? `${control.kind}:#${control.domId}` : `${control.kind}:${screenId}:${control.label}`);
}

// 동작하고 1.12초, 2.12초, 3.22초가 지난 모습도 본다. 0.3초 뒤에 걸러지는 검색, 3초 안에 나오는 결과, 1초마다 가는 타이머가 여기서 보인다.
// 앱이 흔히 쓰는 0.05초 단위의 때와 겹치면 볼 때마다 결과가 갈릴 수 있어 어긋난 값으로 둔다.
const LATER = [1120, 2120];
const TICK = 1100; // 1초마다 바뀌는 것은 이 사이에 반드시 한 번 바뀐다
const IDLE_FOR = 9000; // 저절로 일어나는 일을 이만큼 지켜본다. 5초 뒤에 뜨는 안내 창까지 보고, 그 뒤로 잠잠한지 확인하는 시간이다
const READY_AFTER = 300; // 저절로 다 바뀐 때보다 이만큼 더 기다렸다가 누른다
const MORE_VIEWS = 5; // 답변이 한 글자씩 써지고 있으면 이만큼까지 더 본다

// 글자를 넣었더니 버튼이 줄거나 두 줄 넘게 사라졌으면 목록을 거르는 검색칸이다. 안내 글 한 줄이 사라진 것은 세지 않는다.
const isNarrowed = (before, after) => after.controls.length < before.controls.length || after.lines.length <= before.lines.length - 2;

// openFresh: 처음 상태의 화면을 새로 여는 함수. 앞 동작의 흔적이 다음 동작에 섞이지 않게 매번 새로 연다.
// first: 처음 연 화면. 아무것도 누르지 않고, 저절로 일어나는 일을 알아보는 데만 쓴다. firstViews는 그 화면을 연 직후, 읽었을 때, 그림으로 찍은 뒤의 모습이다.
export async function observeFeatures(openFresh, first, firstViews, { limits, deadline }) {
  const features = new Map();
  const steps = [];
  const screens = [];
  const waiting = [];
  const filters = new Set(); // 검색칸. 채우면 목록과 그 안의 버튼이 사라지므로, 버튼을 누를 때는 비워 둔다.
  const quiet = new Set(); // 글자를 넣어도 화면이 달라지지 않는 입력칸. 채운 뒤 화면이 바뀌기를 기다리지 않아도 된다.
  let complete = true;

  // 볼 때마다 다른 것을 지운다. 지금 시각과, '분석 중...'처럼 하나씩 찍히는 끝의 점이다.
  function withoutClock(screen) {
    const hide = (text) => hideClock(text, screen.time).replace(/\s*[.…]+$/, '');
    return { ...screen, title: hide(screen.title), lines: screen.lines.map(hide), dialogs: screen.dialogs.map((item) => ({ ...item, message: hide(item.message) })) };
  }
  const read = async (page, wanted) => withoutClock(await page.look(wanted));

  // 아무것도 하지 않고 지켜보며 저절로 일어나는 일을 알아본다. seen은 이미 본 모습들이다. 막 열렸을 때는 바뀌는 것이 많아 더 자주 본다.
  async function watchIdle(page, seen) {
    const views = [...seen];
    while (views.at(-1).age < seen[0].age + IDLE_FOR) {
      await page.skip(views.at(-1).age < 1500 ? TICK / 3 : TICK);
      views.push(await read(page));
    }
    return describeIdle(views);
  }

  // 화면을 언제 눌러 볼지 정한다. '불러오는 중' 뒤에 목록이 뜨는 앱은 목록이 떠야 그 안의 버튼까지 눌러 볼 수 있어, 저절로 다 바뀐 뒤에 누른다.
  // 그때 없어졌거나 안내 창에 가려진 것만 처음 읽은 모습(start번째)일 때 누른다. controls: 그때 눌러 볼 것들. gone: 저절로 없어지는 것.
  async function momentsOf(page, idle, start, late = false) {
    const at = (index, waits) => ({ screen: idle.plain[index], controls: idle.plain[index].controls, wait: waits && lookedAhead ? idle.views[index].age + READY_AFTER : 0, idle });
    const early = at(start, late || idle.changedBefore(start));
    // 저절로 바뀌는 화면은 기다릴 것이 없어도 시계를 한 번 돌려 멈춘다. 그래야 누르기 바로 전에 읽은 모습이 누를 때까지 그대로다.
    if (idle.readyAt <= start) return [{ ...early, wait: early.wait || (idle.still ? 0 : 1) }];
    const ready = at(idle.readyAt, true);
    const { controls } = idle.views.at(-1); // 방금 읽은 모습이라, 눌렀을 때 정말 눌리는지 확인할 수 있다
    const aims = await page.evaluate(aimAt, { positions: controls.map((item) => item.position), sourceAttribute: SOURCE_ATTRIBUTE });
    const open = new Set(controls.filter((_, index) => aims[index] && !aims[index].cover).map(nameOf));
    const stays = new Set(controls.map(nameOf));
    const missed = new Set(early.controls.map(nameOf).filter((name) => !open.has(name)));
    if (!missed.size) return [ready];
    early.controls = early.controls.filter((item) => missed.has(nameOf(item))).map((item) => ({ ...item, gone: !stays.has(nameOf(item)) }));
    ready.controls = ready.controls.filter((item) => !missed.has(nameOf(item)));
    // 곧 지나갈 모습은 바쁜 컴퓨터에서 못 볼 때도 있다. 남는 모습을 먼저 적어야 화면 ID가 그에 따라 달라지지 않는다.
    return [ready, { ...early, passes: true }];
  }

  const views = firstViews.map(withoutClock);
  // 위치를 확인하느라 내려간 화면을 맨 위로 돌린다. '맨 위로' 버튼을 저절로 나타난 것으로 세지 않는다.
  // 시계를 돌릴 수 없는 화면이면 null이다. 그러면 이번 검사에서는 어느 화면의 시계도 돌리지 않고 바로 보이는 것만 본다.
  const firstIdle = await first.evaluate(scrollToTop).then(() => watchIdle(first, views)).catch(() => null);
  const lookedAhead = Boolean(firstIdle);

  // 동작한 직후의 화면과, 시계를 빨리 돌려 그 뒤의 화면을 본다.
  async function watch(page) {
    const restless = await page.settle() === 'changing';
    const views = [{ ...await read(page), restless }];
    if (!lookedAhead) return views;
    for (const at of LATER) {
      const left = at - views.at(-1).sinceAction;
      if (left <= 0) continue; // 가만해지기를 기다리는 동안 이미 지났다
      await page.skip(left);
      views.push(await read(page));
    }
    for (let left = MORE_VIEWS; left >= 0; left--) {
      await page.skip(TICK);
      views.push(await read(page));
      if (!isGrowing(...views.slice(-2))) break;
    }
    return views;
  }

  const signatureOf = (screen) => JSON.stringify([screen.title, screen.controls.map((item) => item.domId || item.label)]);
  // 제목이 같아도 처음 화면이 아니고 버튼이 다르면 다시 본다. 검사를 한 번 한 뒤의 '기록' 화면에는 '기록 지우기'가 더 있다.
  const isKnown = (screen) => screens.some(({ signature }) => signature === signatureOf(screen)) ||
    screens.find(({ route }) => route === routeOf(screen))?.title === screen.title;

  // 새로 열린 화면을 더한다. 저절로 바뀌는 화면이면 눌러 볼 때(moments)가 둘이다.
  // path: 그때의 화면까지 가는 동작들. idle: 그 화면에서 저절로 일어나는 일. passes: 곧 저절로 바뀌는가.
  const addScreen = (moments) => {
    const [inputs, buttons, inputsTried] = [[], [], []];
    let last = null;
    for (const { screen, controls, path, idle, passes } of moments) {
      const { title } = screen;
      const route = routeOf(screen);
      const isSame = last?.route === route && last.title === title; // 같은 화면의 다른 때
      if (!isSame && isKnown(screen)) continue;
      const screenId = isSame ? last.screenId : limited(`screen:${screens.some((item) => item.route === route) ? `${route}·${title}` : route}`);
      const item = { screenId, title, route, signature: signatureOf(screen), path, idle, passes };
      last = item;
      screens.push(item);
      if (screen.hasMoreControls) complete = false;
      if (!isSame) features.set(screenId, { featureId: screenId, type: 'screen', label: cut(title || route, 120), status: 'verified', effect: { title }, ...(passes && { passes: 'gone' }) });
      const found = listFeatures(controls, screenId, passes);
      // 입력칸은 한 화면에서 이어서 본다. 저절로 계속 바뀌는 화면은 오래 두면 무엇이 저절로 바뀐 것인지 알 수 없어, 칸마다 새로 연다.
      const groups = idle.calmAt < 0 ? found.inputs.map((feature) => [feature]) : [found.inputs].filter((list) => list.length);
      for (const targets of groups) {
        const task = { targets, screen: item, act: tryInputs };
        inputsTried.push(new Promise((resolve) => { task.done = resolve; }));
        inputs.push(task);
      }
      buttons.push(...found.buttons.map((feature) => ({ targets: [feature], screen: item, act: tryFeature })));
    }
    // 버튼은 어느 칸이 검색칸인지 알아낸 뒤에 누르므로 입력칸을 먼저 세운다.
    for (const { screen } of buttons) screen.inputsTried = Promise.all(inputsTried);
    waiting.push(...inputs, ...buttons);
  };

  // 화면의 버튼·링크·입력칸을 기능 목록에 넣고, 그중 실제로 해 볼 것을 돌려준다.
  // feature.passes: 저절로 없어지거나('gone') 안내 창에 가려질('covered') 것이면 그 까닭.
  function listFeatures(controls, screenId, passes) {
    const [inputs, buttons, counts] = [[], [], new Map()];
    for (const control of controls) {
      const featureId = featureIdOf(control, screenId);
      const count = (counts.get(featureId) || 0) + 1;
      counts.set(featureId, count);
      const known = features.get(featureId);
      if (known) {
        // 이름이 같은 버튼과 입력칸은 첫 번째만 확인하고, 한 화면에 몇 개였는지 적어 둔다.
        if (known.type !== 'route' && known.screenId === screenId && count > (known.sameName || 1)) known.sameName = count;
        continue;
      }
      const name = control.label || control.domId || UNNAMED[control.kind];
      const address = control.kind === 'link' && addressOf(control);
      const feature = { featureId, screenId, type: TYPES[control.kind], label: cut(address ? `${name} (${address})` : name, 120) };
      if (passes) feature.passes = control.gone ? 'gone' : 'covered';
      features.set(featureId, feature);
      const reason = skipReason(control);
      if (reason) Object.assign(feature, { status: 'skipped', reason });
      else (control.kind === 'input' ? inputs : buttons).push(feature);
    }
    return { inputs, buttons };
  }

  // 동작으로 처음 보는 화면이 열렸으면 그 화면에서 저절로 일어나는 일까지 지켜보고 found에 적는다.
  async function noteOpened(page, { next, openedAt }, views, screen, step, found) {
    if (isKnown(next)) return;
    const seen = views.slice(openedAt).map((view) => ({ ...view, age: view.sinceAction }));
    seen.push(await read(page, { opened: true }));
    const idle = lookedAhead ? await watchIdle(page, seen) : describeIdle([next]);
    const moments = await momentsOf(page, idle, 0, openedAt > 0);
    found.push(moments.map((moment) => ({ ...moment, path: [...screen.path, { ...step, screenId: screen.screenId, wait: moment.wait }] })));
  }

  // 이 자리를 누르면 겹쳐 있는 다른 요소가 눌리거나, 안에 든 '삭제' 같은 버튼이 함께 눌린다면 누르지 않고 false를 돌려준다. view: 방금 읽은 모습.
  async function press(page, featureId, screenId, view) {
    const control = view.controls.find((item) => item.kind !== 'input' && featureIdOf(item, screenId) === featureId);
    if (!control) throw new PreviewError('NOT_FOUND_AGAIN');
    const aim = await page.aim(control);
    if (!aim) throw new PreviewError('NOT_FOUND_AGAIN');
    const hit = view.controls[aim.hit];
    if (hit !== control && !(aim.inside && hit && !skipReason(hit))) return false;
    await page.click(aim.point);
    return true;
  }

  // 입력칸을 눌러 합성 문구를 넣는다. 다른 것에 가려진 칸이면 넣지 않고 false를 돌려준다.
  async function fill(page, input, actions) {
    const aim = await page.aim(input);
    if (aim?.hit !== input.position) return false;
    await page.click(aim.point);
    await page.type(SAMPLE_INPUT[input.inputType]);
    actions.push(`${input.domId ? `#${input.domId}` : input.label} 입력칸에 "${SAMPLE_INPUT[input.inputType]}" 입력`);
    return true;
  }
  const inputIn = (view, featureId, screenId) => view.controls.find((item) => item.kind === 'input' && featureIdOf(item, screenId) === featureId);

  // 목표 화면까지 간다. wait: 그 화면이 열리고 누를 때까지 기다릴 시간. 시계를 돌리므로 실제로는 거의 걸리지 않는다.
  async function follow(page, { path }, actions) {
    for (const { featureId, screenId, enter, wait } of path) {
      if (enter) {
        const input = inputIn(await read(page), featureId, screenId);
        if (!input || !await fill(page, input, actions)) throw new PreviewError('NOT_FOUND_AGAIN');
        await page.settle();
        await page.enter();
        actions.push('Enter 누름');
      } else if (featureId) {
        if (!await press(page, featureId, screenId, await read(page))) throw new PreviewError('NOT_FOUND_AGAIN');
        actions.push(`${featureId} 누름`);
      }
      if (featureId) await page.settle();
      let left = wait - (await read(page, { opened: Boolean(featureId) })).age;
      // 시간이 이미 지났어도 한 번은 돌린다. 바쁜 컴퓨터에서는 때가 된 일도 아직 일어나지 않았을 수 있다.
      if (wait) do { await page.skip(Math.min(left, TICK)); left -= TICK; } while (left > 0);
    }
  }

  // 목표 화면까지 간 뒤 보이는 입력칸을 합성 문구로 채운다. 입력이 있어야 동작하는 버튼이 많다. 검색칸은 비워 둔다.
  async function reach(page, screen, actions) {
    await follow(page, screen, actions);
    await screen.inputsTried;
    const filled = [];
    for (const input of (await read(page)).controls.filter((item) => SAMPLE_INPUT[item.inputType] && !item.disabled)) {
      const featureId = featureIdOf(input, screen.screenId);
      if (!filters.has(featureId) && await fill(page, input, actions)) filled.push(featureId);
    }
    if (filled.some((featureId) => !quiet.has(featureId))) await page.settle();
  }

  const startStep = (featureId, screen, label) => {
    const actions = [];
    steps.push({ featureId, screenId: screen.screenId, label, actions });
    return actions;
  };

  // 동작 때문에 바깥 코드나 자료를 청했다가 막혔는지. 그러면 보인 결과도 이 코드의 진짜 동작이라고 할 수 없다.
  const askedOutside = (before, views, idle) => views[0].refusedCode > before.refusedCode ||
    (views.at(-1).refusedCode > views[0].refusedCode && !risesAlone(idle, 'refusedCode', before, views.at(-1)));

  // 입력칸마다 글자를 넣고, 폼 밖이면 Enter도 눌러 화면이 어떻게 반응하는지 본다. 글자는 들어가도 검색이나 'Enter로 추가'는 망가졌을 수 있다.
  // 앞 칸에 넣은 글자나 Enter 때문에 다른 화면이 열리거나 남은 칸이 없어지거나 가려지면 남은 것을 돌려준다. 새로 연 화면에서 이어서 본다.
  // done: 어느 칸이 검색칸인지 다 알았을 때 부른다. 그때부터 버튼을 누를 수 있다.
  async function tryInputs(page, targets, screen, found, done) {
    const actions = startStep(targets.map((item) => item.featureId).join(', '), screen, '입력칸');
    await follow(page, screen, actions);
    const { idle } = screen;
    let typed = false;
    for (const [index, feature] of targets.entries()) {
      const before = await read(page);
      const input = inputIn(before, feature.featureId, screen.screenId);
      const filled = input && await fill(page, input, actions);
      if (!filled && typed) return targets.slice(index);
      if (!input) throw new PreviewError('NOT_FOUND_AGAIN');
      if (!filled) {
        Object.assign(feature, { status: 'unverified', reason: 'COVERED' });
        continue;
      }
      typed = true;
      const views = await watch(page);
      const isOwn = ([name]) => name === (input.domId || input.label);
      const valueIn = (view) => view.states.find(isOwn)?.[1];
      if (valueIn(views[0]) === valueIn(before)) {
        Object.assign(feature, { status: 'unverified', reason: 'NO_VISIBLE_CHANGE' });
        continue;
      }
      const effect = { accepts: true };
      // 입력칸 자신의 값이 바뀐 것은 반응으로 세지 않는다.
      const others = (view) => ({ ...view, states: view.states.filter((state) => !isOwn(state)) });
      const react = (from, to, options) => describeEffect(others(from), to.map(others), idle, options);
      const typing = react(before, views, { everything: true });
      if (typing.effect) effect.typing = typing.effect;
      let { unsure } = typing;
      let asked = askedOutside(before, views, idle);
      const narrows = isNarrowed(before, views.at(-1)) && (idle.still || Boolean(typing.effect?.removed));
      if (narrows) filters.add(feature.featureId);
      if (!typing.effect && !asked) quiet.add(feature.featureId);
      if (index === targets.length - 1) done();
      let last = views.at(-1);
      let opened = null;
      if (!input.inForm && !RISKY_LABEL.test(input.label)) {
        await page.enter();
        actions.push('Enter 누름');
        const entered = await watch(page);
        const result = react(last, entered);
        if (result.effect) effect.enter = result.effect;
        unsure ||= result.unsure;
        asked ||= askedOutside(last, entered, idle);
        last = entered.at(-1);
        if (result.next && !asked) opened = [result, entered];
      }
      Object.assign(feature, asked ? { status: 'unverified', reason: 'OUTSIDE_NEEDED' } : { status: 'verified', effect, seenAt: last.now });
      // 막힌 바깥 코드가 있는 화면이면 반응이 없는 것이 이 코드 탓인지 알 수 없다.
      if (!effect.typing && !effect.enter && last.refusedCode) feature.outside = true;
      if (unsure || last.late > before.late) feature.unsure = true;
      if (opened) {
        await noteOpened(page, ...opened, screen, { featureId: feature.featureId, enter: true }, found);
        return targets.slice(index + 1);
      }
      if (narrows && index < targets.length - 1) {
        await page.erase();
        await watch(page); // 목록이 돌아오는 것이 다음 입력칸의 반응으로 섞이지 않게 한다
      }
    }
  }

  async function tryFeature(page, [feature], screen, found) {
    const actions = startStep(feature.featureId, screen, feature.label);
    await reach(page, screen, actions);
    const before = await read(page);
    if (!await press(page, feature.featureId, screen.screenId, before)) {
      Object.assign(feature, { status: 'unverified', reason: 'COVERED' });
      return;
    }
    actions.push(`${feature.featureId} 누름`);
    const { idle } = screen;
    let views = await watch(page);
    let result = describeEffect(before, views, idle);
    // 저장소에서 읽기처럼 실제로 시간이 걸리는 일은 바쁜 컴퓨터에서 늦게 끝난다. 결과가 없다고 하기 전에 한 번 더 본다.
    if (!result.effect) {
      views = [...views, ...await watch(page)];
      result = describeEffect(before, views, idle);
    }

    let reason = null;
    if (views[0].errors > before.errors && !risesAlone(idle, 'errors', before, views[0])) reason = 'SCRIPT_ERROR';
    else if (!result.effect) reason = result.unsure ? 'SELF_CHANGING' : 'NO_VISIBLE_CHANGE';
    // 바깥 주소나 다른 파일이 격리 때문에 빠졌다면, 보인 결과도 보이지 않은 결과도 이 코드의 진짜 동작이라고 할 수 없다.
    if (askedOutside(before, views, idle) || (reason && (before.refusedCode || views.at(-1).refused > before.refused))) reason = 'OUTSIDE_NEEDED';
    // 누르자 다른 스레드가 시작한 계산이 끝나지 않았으면, 결과가 없는 것인지 늦는 것인지 알 수 없다.
    const late = views.at(-1).late > before.late;
    if (late && reason === 'NO_VISIBLE_CHANGE') throw new PreviewError('NOT_RESPONDING');
    Object.assign(feature, reason ? { status: 'unverified', reason } : { status: 'verified', effect: result.effect, seenAt: views.at(-1).now });
    if (result.unsure || late) feature.unsure = true;
    if (!reason && result.next) await noteOpened(page, result, views, screen, { featureId: feature.featureId }, found);
  }

  async function run({ targets, screen, act, done }) {
    const found = [];
    // 저절로 바뀌는 화면은 먼저 열어 두면 입력칸을 다 볼 때까지 기다리는 동안 지나가 버린다.
    if (act === tryFeature && (screen.passes || screen.idle.calmAt < 0)) await screen.inputsTried;
    let rest = targets;
    while (rest?.length) {
      let page;
      try {
        page = await openFresh(rest.map((item) => item.featureId).join(', '));
        rest = await act(page, rest, screen, found, done);
      } catch (error) {
        if (!(error instanceof PreviewError)) throw error;
        for (const feature of rest) if (!feature.status) Object.assign(feature, { status: 'unverified', reason: error.reason });
        complete = false; // 이 버튼 너머에 보지 못한 화면이 있을 수 있다
        rest = null;
      } finally {
        page?.close();
      }
    }
    done?.();
    return found;
  }

  const moments = lookedAhead ? await momentsOf(first, firstIdle, 1) : [{ screen: views[1], controls: views[1].controls, idle: describeIdle([views[1]]) }];
  await first.evaluate(scrollToTop);
  addScreen(moments.map((moment) => ({ ...moment, path: moment.wait ? [{ wait: moment.wait }] : [] })));
  // 빈 자리가 나는 대로 다음 것을 시작한다. 새로 열린 화면은 끝난 차례가 아니라 시작한 차례대로 더한다.
  // 여러 버튼이 같은 화면을 열 때 먼저 끝난 버튼으로 가면, 열 때마다 점수나 고른 상품이 달라진다.
  const working = new Set();
  const results = [];
  let added = 0;
  let presses = 0;
  for (;;) {
    while (waiting.length && working.size < limits.parallel && presses < limits.maxActions && Date.now() < deadline) {
      const task = waiting.shift();
      if (task.act === tryFeature) presses++;
      const at = results.push(null) - 1;
      const work = run(task).then((found) => { results[at] = found; working.delete(work); });
      working.add(work);
    }
    if (!working.size) break;
    await Promise.race(working);
    while (results[added]) results[added++].forEach(addScreen);
  }
  for (const feature of waiting.flatMap(({ targets }) => targets)) {
    complete = false;
    Object.assign(feature, { status: 'unverified', reason: 'TIME_LIMIT' });
  }
  // 조금 뒤에 내용을 그리는 앱은 처음 본 화면이 전부가 아니다. 그사이 새 버튼이 나타났으면 끝까지 봤다고 하지 않는다. 시간이 모자라면 건너뛴다.
  const later = deadline - Date.now() > limits.stepMs ? await first.catchUp().then(() => read(first)).catch(() => null) : null;
  const { screenId } = (later && screens.find((item) => item.route === routeOf(later) && item.title === later.title)) || screens[0];
  const appearedLater = (later?.controls ?? []).filter((control) => !features.has(featureIdOf(control, screenId))).length;
  return { features: [...features.values()], steps, complete: complete && !appearedLater, appearedLater, lookedAhead };
}

// 여러 줄이 어떤 차례로 나타났는지는 따지지 않는다. 컴퓨터가 바쁘면 차례가 달라진다.
const sorted = (effect) => JSON.stringify(effect, (key, value) => (key === 'figures' ? undefined : ['added', 'removed', 'states', 'running'].includes(key) ? [...value].sort() : value));
const figuresOf = (effect) => effect.figures ?? effect.enter?.figures;
const isSame = (a, b) => sorted(a) === sorted(b) && !figuresDiffer(figuresOf(a), figuresOf(b));
const withoutStamps = ({ effect, seenAt }) => JSON.parse(hideStamps(JSON.stringify(effect), seenAt));
const sameEffect = (a, b) => isSame(a.effect, b.effect) || isSame(withoutStamps(a), withoutStamps(b));
// 입력칸에 글자를 넣거나 Enter를 눌렀을 때 화면에 무엇이라도 달라졌는가.
const reacts = ({ effect }) => Boolean(effect.typing || effect.enter);
// 실제로 눌러 봤지만 결과가 나오지 않은 경우. 누르지 못한 경우(시간 제한 등)와 구별한다.
const pressedWithoutResult = ({ reason }) => ['NO_VISIBLE_CHANGE', 'SCRIPT_ERROR', 'COVERED'].includes(reason);

function judge(before, after, afterComplete) {
  if (!after) {
    if (before.passes === 'gone') return { status: 'unknown', reason: 'SELF_CHANGING' }; // 저절로 없어지기 전에 보지 못했을 수 있다
    return afterComplete ? { status: 'removed', reason: 'NOT_ON_SCREEN' } : { status: 'unknown', reason: 'CHECK_INCOMPLETE' };
  }
  if (before.status === 'verified' && after.status === 'verified') {
    if (sameEffect(before, after)) return { status: 'retained' };
    if (before.outside || after.outside) return { status: 'unknown', reason: 'OUTSIDE_NEEDED' };
    // 누른 때와 저절로 바뀌는 때가 겹쳤으면 결과가 달라 보여도 코드가 달라진 것인지 알 수 없다.
    if (before.unsure || after.unsure) return { status: 'unknown', reason: 'SELF_CHANGING' };
    // 글자는 여전히 들어가지만 전에 보이던 반응(검색, Enter로 추가)이 하나도 없으면 기능은 사라진 것이다.
    if (before.type === 'input' && !reacts(after)) return { status: 'removed', reason: 'NO_VISIBLE_CHANGE' };
    return { status: 'changed', reason: 'DIFFERENT_RESULT' };
  }
  // 저절로 뜨는 안내 창이 덮기 전에 눌러 본 버튼이다. 컴퓨터가 바빠 때를 놓쳤으면, 가려진 것이 코드가 달라진 탓이 아니다.
  if ([[before, after], [after, before]].some(([one, other]) => one.passes === 'covered' && other.reason === 'COVERED')) return { status: 'unknown', reason: 'COVERED' };
  if (after.status === 'verified' && pressedWithoutResult(before)) return { status: 'changed', reason: 'NOW_WORKS' };
  // 버튼은 남았지만 눌러도 전에 보이던 결과가 없으면 기능은 사라진 것이다.
  if (before.status === 'verified' && pressedWithoutResult(after)) return { status: 'removed', reason: after.reason };
  return { status: 'unknown', reason: after.reason || before.reason };
}

// 두 미리보기 결과(previewCode의 반환값)를 비교한다. 전후 모두 실제로 눌러 같은 결과를 본 기능만 '유지'다.
export function compareFeatures(beforeRun, afterRun, userFeatures = []) {
  // 이전 코드가 없거나 화면을 열지 못했으면 비교하지 않았다고만 알리고 판정은 내지 않는다. 빈 목록을 '이상 없음'으로 읽으면 안 된다.
  // 비교하지 못한 검사에 판정이 섞이면 DB가 저장을 거부해 검사 전체가 실패한다. 기능은 DB가 모두 미확인으로 채운다.
  const unavailable = !beforeRun ? 'NO_PREVIOUS_CODE' : beforeRun.status === 'failed' ? 'BEFORE_PREVIEW_FAILED' : afterRun.status === 'failed' ? 'AFTER_PREVIEW_FAILED' : null;
  if (unavailable) return { performed: false, reason: unavailable, features: [], added: [] };
  const before = { features: beforeRun.workflow.features };
  const after = { features: afterRun.workflow.features, complete: afterRun.observation.exploredAll === true };
  const plain = (text) => (text || '').replace(/\s+/g, '').toLowerCase();
  const left = new Set(after.features);
  const take = (feature, test) => {
    const match = [...left].find((item) => item.type === feature.type && test(item));
    if (match) left.delete(match);
    return match;
  };
  const pairs = new Map(before.features.map((feature) => [feature, take(feature, (item) => item.featureId === feature.featureId)]));
  for (const [feature, match] of pairs) {
    if (match) continue;
    pairs.set(feature, take(feature, (item) => plain(item.label) === plain(feature.label)) ||
      (feature.status === 'verified' && take(feature, (item) => item.status === 'verified' && sameEffect(item, feature))));
  }
  // 한쪽만 나중에 보이는 것까지 보았으면, 결과가 달라도 코드가 달라진 것인지 알 수 없다.
  const sameWatch = beforeRun.observation.lookedAhead === afterRun.observation.lookedAhead;
  const results = [...pairs].map(([feature, match]) => {
    const verdict = judge(feature, match, after.complete);
    if (match && !sameWatch && ['changed', 'removed'].includes(verdict.status)) Object.assign(verdict, { status: 'unknown', reason: 'CHECK_INCOMPLETE' });
    if (verdict.status === 'retained' && plain(match.label) !== plain(feature.label)) Object.assign(verdict, { status: 'changed', reason: 'RENAMED' });
    // 누른 버튼은 그대로여도 같은 이름의 다른 버튼이 줄었다면, 그 버튼의 기능은 확인하지 못한 것이다.
    if (verdict.status === 'retained' && (match.sameName || 1) < (feature.sameName || 1)) Object.assign(verdict, { status: 'unknown', reason: 'FEWER_SAME_NAME' });
    return { featureId: feature.featureId, type: feature.type, label: feature.label, ...verdict };
  });
  const fromUser = userFeatures.map(({ featureId, type, label }) => {
    const known = results.find((item) => item.type === type &&
      (plain(item.label) === plain(label) || (type === 'route' && item.featureId === `route:${label.trim()}`)));
    return { featureId, type, label, source: 'user', ...(known ? { status: known.status, reason: known.reason } : { status: 'unknown', reason: 'NOT_OBSERVED' }) };
  });
  return { performed: true, features: [...results, ...fromUser], added: [...left].map(({ featureId, type, label }) => ({ featureId, type, label })) };
}
