// 버튼·링크를 실제로 눌러 보고 입력칸에 글자를 넣어 보고, 무엇이 달라졌는지로 기능을 기록한다. 발견한 것과 동작을 확인한 것을 구별한다.
import { createHash } from 'node:crypto';
import { PreviewError } from './browser.js';
import { PREVIEW_ORIGIN } from './page.js';
import { aimAt, readScreen } from './probe.js';
import { SOURCE_ATTRIBUTE } from './source-map.js';

// 되돌릴 수 없거나 돈·계정과 관련된 버튼은 격리된 화면에서도 누르지 않는다.
const RISKY_LABEL = /🗑|휴지통|삭제|제거|지우기|비우기|버리기|초기화|탈퇴|해지|결제|구매|주문|송금|이체|출금|환불|로그아웃|\b(?:delete|remove|clear|reset|erase|destroy|trash|pay|payment|checkout|purchase|buy|order|transfer|refund|unsubscribe|log ?out|sign ?out)\b/i;
const SAMPLE_INPUT = { text: '점검용 문구', search: '점검용 문구', textarea: '점검용 문구', number: '3', email: 'test@example.invalid', tel: '000-0000-0000', url: 'https://example.invalid' };

const readOptions = { sourceAttribute: SOURCE_ATTRIBUTE };
const shortPath = (path) => path.replace(/^\/(?=[?#])/, ''); // '/#/guide' → '#/guide'
const routeOf = (screen) => shortPath(screen.route);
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

function describeEffect(before, after, dialogs) {
  const minus = (a, b) => {
    const left = new Map();
    for (const line of b) left.set(line, (left.get(line) || 0) + 1);
    return a.filter((line) => {
      const count = left.get(line) || 0;
      if (count) left.set(line, count - 1);
      return !count;
    });
  };
  const added = minus(after.lines, before.lines);
  const removed = minus(before.lines, after.lines);
  const effect = {};
  if (routeOf(after) !== routeOf(before)) effect.route = routeOf(after);
  if (after.title !== before.title) effect.title = after.title;
  if (!effect.route && !effect.title) {
    if (added.length) effect.added = added;
    if (removed.length) effect.removed = removed;
    if (!added.length && !removed.length) {
      // 순서만 바뀐 경우. 자리가 바뀐 구간만 적어야 다른 버튼이 늘거나 준 것에 영향을 받지 않는다.
      const start = after.lines.findIndex((line, index) => line !== before.lines[index]);
      const end = after.lines.findLastIndex((line, index) => line !== before.lines[index]);
      if (start !== -1) effect.order = after.lines.slice(start, end + 1);
    }
    const stateText = (screen) => screen.states.map((pair) => pair.join(' '));
    const states = minus(stateText(after), stateText(before));
    if (states.length) effect.states = states;
  }
  if (dialogs.length) effect.dialogs = dialogs;
  return Object.keys(effect).length ? effect : null;
}

// openFresh: 처음 상태의 화면을 새로 여는 함수. 앞 동작의 흔적이 다음 동작에 섞이지 않게 매번 새로 연다.
// readAgain: 처음 연 화면을 지금 다시 읽는 함수.
export async function observeFeatures(openFresh, firstScreen, { limits, deadline, readAgain }) {
  const features = new Map();
  const steps = [];
  const screens = [];
  const waiting = [];
  let complete = true;

  const addScreen = (screen, path) => {
    const route = routeOf(screen);
    const signature = JSON.stringify([screen.title, screen.controls.map((item) => item.domId || item.label)]);
    if (screens.some((item) => item.signature === signature)) return;
    const sameRoute = screens.find((item) => item.route === route);
    if (sameRoute?.title === screen.title) return;
    const screenId = limited(`screen:${sameRoute ? `${route}·${screen.title}` : route}`);
    const item = { screenId, title: screen.title, route, signature, path };
    screens.push(item);
    if (screen.hasMoreControls) complete = false;
    features.set(screenId, { featureId: screenId, type: 'screen', label: cut(screen.title || route, 120), status: 'verified', effect: { title: screen.title } });
    const inputs = [];
    for (const control of screen.controls) {
      const featureId = featureIdOf(control, screenId);
      const known = features.get(featureId);
      if (known) {
        // 이름이 같은 버튼과 입력칸은 첫 번째만 확인하고, 몇 개였는지 적어 둔다.
        if (known.type !== 'route' && known.screenId === screenId) known.sameName = (known.sameName || 1) + 1;
        continue;
      }
      const name = control.label || control.domId || UNNAMED[control.kind];
      const address = control.kind === 'link' && addressOf(control);
      const feature = { featureId, screenId, type: TYPES[control.kind], label: cut(address ? `${name} (${address})` : name, 120) };
      features.set(featureId, feature);
      const reason = skipReason(control);
      if (reason) Object.assign(feature, { status: 'skipped', reason });
      else if (control.kind === 'input') inputs.push(feature);
      else waiting.push({ targets: [feature], screen: item, act: tryFeature });
    }
    if (inputs.length) waiting.push({ targets: inputs, screen: item, act: tryInputs });
  };

  // 이 자리를 누르면 겹쳐 있는 다른 요소가 눌리거나, 안에 든 '삭제' 같은 버튼이 함께 눌린다면 누르지 않고 false를 돌려준다.
  async function press(page, featureId, screenId) {
    const screen = await page.evaluate(readScreen, readOptions);
    const control = screen.controls.find((item) => item.kind !== 'input' && featureIdOf(item, screenId) === featureId);
    if (!control) throw new PreviewError('NOT_FOUND_AGAIN');
    const [aim] = await page.evaluate(aimAt, { positions: [control.position], sourceAttribute: SOURCE_ATTRIBUTE });
    if (!aim) throw new PreviewError('NOT_FOUND_AGAIN');
    const hit = screen.controls[aim.hit];
    if (hit !== control && !(aim.inside && hit && !skipReason(hit))) return false;
    await page.click(aim.point);
    await page.settle();
    return true;
  }

  // 목표 화면까지 간 뒤 보이는 입력칸을 합성 문구로 채운다. 입력이 있어야 동작하는 버튼이 많다.
  async function reach(page, record, screen) {
    for (const step of screen.path) {
      if (!await press(page, step.featureId, step.screenId)) throw new PreviewError('NOT_FOUND_AGAIN');
      record.actions.push(`${step.featureId} 누름`);
    }
    const empty = await page.evaluate(readScreen, readOptions);
    let typed = false;
    for (const input of empty.controls.filter((item) => SAMPLE_INPUT[item.inputType] && !item.disabled)) {
      const [aim] = await page.evaluate(aimAt, { positions: [input.position], sourceAttribute: SOURCE_ATTRIBUTE });
      if (aim?.hit !== input.position) continue;
      await page.click(aim.point);
      await page.type(SAMPLE_INPUT[input.inputType]);
      typed = true;
      record.actions.push(`${input.domId ? `#${input.domId}` : input.label} 입력칸에 "${SAMPLE_INPUT[input.inputType]}" 입력`);
    }
    if (!typed) return { empty, filled: empty };
    await page.settle();
    return { empty, filled: await page.evaluate(readScreen, readOptions) };
  }

  async function tryInputs(page, targets, screen) {
    const record = { featureId: targets.map((item) => item.featureId).join(', '), screenId: screen.screenId, label: '입력칸', actions: [] };
    steps.push(record);
    const { empty, filled } = await reach(page, record, screen);
    const valueIn = (state, id) => {
      const control = state.controls.find((item) => item.kind === 'input' && featureIdOf(item, screen.screenId) === id);
      return control && state.states.find(([name]) => name === (control.domId || control.label))?.[1];
    };
    for (const feature of targets) {
      const accepted = valueIn(filled, feature.featureId) !== valueIn(empty, feature.featureId);
      Object.assign(feature, accepted ? { status: 'verified', effect: { accepts: true } } : { status: 'unverified', reason: 'NO_VISIBLE_CHANGE' });
    }
  }

  async function tryFeature(page, [feature], screen) {
    const record = { featureId: feature.featureId, screenId: screen.screenId, label: feature.label, actions: [] };
    steps.push(record);
    const { filled: before } = await reach(page, record, screen);
    const { errors } = page.seen;
    const dialogs = page.seen.dialogs.length;
    const { refused, refusedCode } = page.seen;
    if (!await press(page, feature.featureId, screen.screenId)) {
      Object.assign(feature, { status: 'unverified', reason: 'COVERED' });
      return;
    }
    record.actions.push(`${feature.featureId} 누름`);
    const after = await page.evaluate(readScreen, readOptions);
    const effect = describeEffect(before, after, page.seen.dialogs.slice(dialogs));

    let reason = null;
    if (page.seen.errors > errors) reason = 'SCRIPT_ERROR';
    else if (!effect) reason = 'NO_VISIBLE_CHANGE';
    // 바깥 주소나 다른 파일이 격리 때문에 빠졌다면, 보인 결과도 보이지 않은 결과도 이 코드의 진짜 동작이라고 할 수 없다.
    const pressNeededCode = page.seen.refusedCode > refusedCode;
    if (pressNeededCode || (reason && (refusedCode || page.seen.refused > refused))) reason = 'OUTSIDE_NEEDED';
    Object.assign(feature, reason ? { status: 'unverified', reason } : { status: 'verified', effect });
    if (feature.status === 'verified' && (effect.route || effect.title)) {
      addScreen(after, [...screen.path, { featureId: feature.featureId, screenId: screen.screenId }]);
    }
  }

  async function run({ targets, screen, act }) {
    let page;
    try {
      page = await openFresh(targets.map((item) => item.featureId).join(', '));
      await act(page, targets, screen);
    } catch (error) {
      if (!(error instanceof PreviewError)) throw error;
      for (const feature of targets) Object.assign(feature, { status: 'unverified', reason: error.reason });
      complete = false; // 이 버튼 너머에 보지 못한 화면이 있을 수 있다
    } finally {
      page?.close();
    }
  }

  addScreen(firstScreen, []);
  while (waiting.length && steps.length < limits.maxActions && Date.now() < deadline) {
    await Promise.all(waiting.splice(0, limits.parallel).map(run));
  }
  for (const feature of waiting.flatMap(({ targets }) => targets)) {
    complete = false;
    Object.assign(feature, { status: 'unverified', reason: 'TIME_LIMIT' });
  }
  // 조금 뒤에 내용을 그리는 앱은 처음 본 화면이 전부가 아니다. 그사이 새 버튼이 나타났으면 끝까지 봤다고 하지 않는다. 시간이 모자라면 건너뛴다.
  const later = deadline - Date.now() > limits.stepMs ? await readAgain().catch(() => null) : null;
  const appearedLater = (later?.controls ?? []).filter((control) => !features.has(featureIdOf(control, screens[0].screenId))).length;
  return { features: [...features.values()], steps, complete: complete && !appearedLater, appearedLater };
}

const sameEffect = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 실제로 눌러 봤지만 결과가 나오지 않은 경우. 누르지 못한 경우(시간 제한 등)와 구별한다.
const pressedWithoutResult = ({ reason }) => ['NO_VISIBLE_CHANGE', 'SCRIPT_ERROR', 'COVERED'].includes(reason);

function judge(before, after, afterComplete) {
  if (!after) {
    return afterComplete ? { status: 'removed', reason: 'NOT_ON_SCREEN' } : { status: 'unknown', reason: 'CHECK_INCOMPLETE' };
  }
  if (before.status === 'verified' && after.status === 'verified') {
    return sameEffect(before.effect, after.effect) ? { status: 'retained' } : { status: 'changed', reason: 'DIFFERENT_RESULT' };
  }
  if (after.status === 'verified' && pressedWithoutResult(before)) return { status: 'changed', reason: 'NOW_WORKS' };
  // 버튼은 남았지만 눌러도 전에 보이던 결과가 없으면 기능은 사라진 것이다.
  if (before.status === 'verified' && pressedWithoutResult(after)) return { status: 'removed', reason: after.reason };
  return { status: 'unknown', reason: after.reason || before.reason };
}

// 두 미리보기 결과(previewCode의 반환값)를 비교한다. 전후 모두 실제로 눌러 같은 결과를 본 기능만 '유지'다.
export function compareFeatures(beforeRun, afterRun, userFeatures = []) {
  // 이전 코드가 없거나 화면을 열지 못했으면 비교하지 않았다고 알린다. 빈 목록을 '이상 없음'으로 읽으면 안 된다.
  const unavailable = !beforeRun ? 'NO_PREVIOUS_CODE' : beforeRun.status === 'failed' ? 'BEFORE_PREVIEW_FAILED' : afterRun.status === 'failed' ? 'AFTER_PREVIEW_FAILED' : null;
  const before = { features: beforeRun?.workflow.features ?? [] };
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
      (feature.status === 'verified' && take(feature, (item) => item.status === 'verified' && sameEffect(item.effect, feature.effect))));
  }
  const results = [...pairs].map(([feature, match]) => {
    const verdict = judge(feature, match, after.complete);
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
  return { performed: !unavailable, ...(unavailable && { reason: unavailable }), features: [...results, ...fromUser], added: [...left].map(({ featureId, type, label }) => ({ featureId, type, label })) };
}
