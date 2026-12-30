// 격리된 화면 한 장. 문서는 메모리에서 주고, 그 밖의 모든 요청은 끊고 기록한다.
import { PreviewError, within } from './browser.js';
import { aimAt, nextFrame, readScreen, scrollThrough, selectTyped, waitUntilReady } from './probe.js';
import { SOURCE_ATTRIBUTE } from './source-map.js';

export const PREVIEW_ORIGIN = 'https://preview.invalid'; // .invalid는 실제로 존재할 수 없는 주소다
const MAX_DOCUMENT_LOADS = 5;
// 한 화면에서 종류별로 이만큼만 적는다. 수만 곳에 요청하는 화면이 서버의 시간과 메모리를 쓰지 못하게 한다.
export const MAX_NOTES = 100;
const MAX_SCROLL_SCREENS = 20;
const MIN_SKIP = 100; // 시계를 몇 밀리초만 돌리면 화면이 다시 그려지지 않는다. 재어 보니 8ms 아래에서 그랬고 100ms부터는 늘 그려졌다
// 돌린 시계가 실제 시각보다 앞서 있어야 다음에 누를 수 있다. 재어 보니 뒤처졌을 때는 늘 멈췄고, 100ms 앞섰을 때는 36번에 2번, 200ms부터는 멈추지 않았다.
const LEAD = 300;
const DOCUMENT_HEADERS = [
  { name: 'Content-Type', value: 'text/html; charset=utf-8' },
  { name: 'Cache-Control', value: 'no-store' },
  // 새 창·폼 제출·내려받기·다른 프로그램 실행을 브라우저가 거부한다. 알림창은 관측하려고 허용한다.
  { name: 'Content-Security-Policy', value: 'sandbox allow-scripts allow-same-origin allow-modals' },
];
// 사용자 코드보다 먼저 실행한다. 인쇄 창은 화면을 멈추므로 막는다.
// 무작위 값은 늘 같은 순서로 준다. 문제를 섞거나 비밀번호를 만드는 앱은 같은 코드라도 열 때마다 달라 보여, 고친 뒤 달라진 것과 구별할 수 없다.
const BEFORE_CODE = `window.print = () => {};
{
  let seed = 20261229;
  Math.random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  Crypto.prototype.getRandomValues = (list) => {
    const bytes = new Uint8Array(list.buffer, list.byteOffset, list.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.random() * 256;
    return list;
  };
  Crypto.prototype.randomUUID = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}`;
const SANDBOX_BLOCKS = [
  [/allow-popups/, 'popup'], [/allow-forms/, 'form'], [/allow-downloads|download/i, 'download'],
  [/Not allowed to load local resource/, 'local-file'],
];

// 빠지면 모양은 달라져도 버튼의 동작은 바뀌지 않는 종류.
const LOOKS_ONLY = new Set(['stylesheet', 'font', 'image', 'media', 'texttrack', 'manifest', 'prefetch', 'ping']);

// 브라우저는 요청하지만 Node는 읽지 못하는 주소가 있다(예: http://xn--a/). 그때 오류를 던지면 서버가 죽는다.
const parse = (url) => { try { return new URL(url); } catch { return null; } };

// target: 이 화면을 연 이유. 처음 여는 화면은 'first', 기능을 확인하려고 다시 연 화면은 그 기능의 ID다.
// habits: 처음 연 화면에서 알게 된 것. 기다리거나 스크롤해도 달라지지 않는 화면이면, 다시 열 때는 시간을 쓰지 않는다.
// endless: 화면이 열릴 때 띄운 다른 스레드 중 몇 번째 것이 계산을 끝내지 않는지.
export async function openPage(browser, html, { viewport, limits, target = 'first', habits = { loads: true, scrolls: true, endless: new Set() } }) {
  const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  // 화면이 죽거나 시간 제한으로 브라우저를 끝내면, 이 화면을 기다리던 일을 바로 그만둔다.
  let stop;
  const stopped = new Promise((_, reject) => { stop = (reason) => reject(new PreviewError(reason)); });
  stopped.catch(() => {});
  browser.ended.then(stop);
  const command = (method, params) => within(Promise.race([browser.send(method, params, sessionId), stopped]), limits.stepMs, 'NOT_RESPONDING');

  // 어느 단계가 오래 걸렸고 어디서 멈췄는지 남긴다. 다른 컴퓨터에서만 나는 실패의 원인을 찾을 때 쓴다.
  const timing = { target, loadMs: null, clickMs: null, slowestStep: null, slowestMs: 0, failedStep: null };
  async function timed(step, work) {
    const startedAt = performance.now();
    try {
      return await work;
    } catch (error) {
      if (error instanceof PreviewError) timing.failedStep ??= step;
      throw error;
    } finally {
      const ms = Math.round(performance.now() - startedAt);
      if (ms > timing.slowestMs) Object.assign(timing, { slowestStep: step, slowestMs: ms });
    }
  }
  const send = (method, params) => timed(method, command(method, params));

  // refused: 격리 때문에 주지 않은 것의 수. refusedCode: 그중 버튼의 동작을 바꿀 수 있는 것. errors: 스크립트 오류의 수. late: 기다려도 계산을 끝내지 않은 다른 스레드의 수.
  const seen = { blocked: [], missingFiles: [], scriptErrors: [], dialogs: [], refused: 0, refusedCode: 0, errors: 0, late: 0, timing };
  const refuse = (kind) => { seen.refused++; if (!LOOKS_ONLY.has(kind)) seen.refusedCode++; };
  const note = (list, item) => { if (list.length < MAX_NOTES) list.push(item); };
  // 주소에 비밀값이 섞일 수 있어 호스트까지만 남긴다.
  const block = (kind, url) => {
    refuse(kind);
    const address = parse(url);
    const host = address?.host || address?.protocol || 'unknown';
    const known = seen.blocked.find((item) => item.kind === kind && item.host === host);
    if (known) known.count++;
    else note(seen.blocked, { kind, host, count: 1 });
  };

  let documentLoads = 0;
  function answerRequest({ requestId, request, resourceType, frameId }) {
    const url = parse(request.url);
    if (url?.protocol === 'data:' || url?.protocol === 'blob:') return command('Fetch.continueRequest', { requestId });
    const mainDocument = resourceType === 'Document' && frameId === targetId;
    if (url?.origin === PREVIEW_ORIGIN) {
      if (mainDocument && ['/', '/index.html'].includes(url.pathname) && ++documentLoads <= MAX_DOCUMENT_LOADS) {
        return command('Fetch.fulfillRequest', {
          requestId, responseCode: 200, responseHeaders: DOCUMENT_HEADERS, body: Buffer.from(html).toString('base64'),
        });
      }
      // favicon은 코드가 아니라 브라우저가 스스로 찾는 파일이다.
      if (url.pathname !== '/favicon.ico') {
        refuse(resourceType.toLowerCase());
        if (!seen.missingFiles.includes(url.pathname)) note(seen.missingFiles, url.pathname);
      }
    } else block(resourceType.toLowerCase(), request.url);
    // 화면 자체를 옮기려는 요청은 'Aborted'로 끊어야 보던 화면이 그대로 남는다.
    return command('Fetch.failRequest', { requestId, errorReason: mainDocument ? 'Aborted' : 'BlockedByClient' });
  }

  // 이 화면이 띄운 다른 스레드(Worker). 계산하는 동안에는 말을 걸어도 답하지 않으므로, 답이 오면 하던 계산을 마친 것이다.
  // order: 몇 번째로 띄웠는가. atLoad: 화면이 열릴 때 띄웠는가. idle: 기다리는 답. askedAt: 말을 건 때. end: 끝났다고 알리는 함수
  const workers = new Map();
  let workersSeen = 0;
  let opening = true;
  function ask(id, worker) {
    worker.askedAt = performance.now();
    worker.idle = new Promise((resolve) => {
      worker.end = resolve;
      browser.send('Runtime.evaluate', { expression: '0' }, id).then(resolve, resolve);
    }).then(() => { worker.idle = null; });
  }

  let onLoaded = () => {};
  let onSkipped = () => {};
  const off = browser.on(({ method, params, sessionId: from }) => {
    if (from !== sessionId) return;
    if (method === 'Fetch.requestPaused') answerRequest(params).catch(() => {});
    else if (method === 'Network.webSocketCreated') block('websocket', params.url);
    else if (method === 'Page.javascriptDialogOpening') {
      note(seen.dialogs, { type: params.type, message: params.message.slice(0, 80) });
      command('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
    } else if (method === 'Runtime.exceptionThrown') {
      // 오류 문장에는 코드 내용이 섞일 수 있어 종류만 남긴다.
      seen.errors++;
      note(seen.scriptErrors, (params.exceptionDetails.exception?.className || 'Error').slice(0, 40));
    } else if (method === 'Log.entryAdded') {
      const kind = SANDBOX_BLOCKS.find(([pattern]) => pattern.test(params.entry.text))?.[1];
      if (kind) block(kind, /'([a-z][\w+.-]*:[^']*)'/i.exec(params.entry.text)?.[1] || params.entry.url);
    } else if (method === 'Inspector.targetCrashed' || method === 'Inspector.detached') stop('CRASHED');
    // load 신호는 스크립트가 다른 주소로 이동하려다 막히면 오지 않는다. 멈춤 신호는 두 경우 모두 온다.
    else if (method === 'Page.frameStoppedLoading' && params.frameId === targetId && documentLoads) onLoaded();
    else if (method === 'Emulation.virtualTimeBudgetExpired') onSkipped();
    else if (method === 'Target.attachedToTarget' && params.targetInfo.type === 'worker') {
      const worker = { order: workersSeen++, atLoad: opening };
      if (habits.endless.has(worker.order)) return;
      workers.set(params.sessionId, worker);
      ask(params.sessionId, worker);
    } else if (method === 'Target.detachedFromTarget') {
      workers.get(params.sessionId)?.end();
      workers.delete(params.sessionId);
    }
  });

  // 다른 스레드가 하던 계산을 마칠 때까지 기다린다. 시계를 빨리 돌려도 이 계산은 빨라지지 않는다. 끝없이 계산하는 스레드는 한 번만 기다린다.
  const workersDone = () => Promise.all([...workers].map(async ([id, worker]) => {
    if (!worker.idle) ask(id, worker);
    const left = Math.max(0, worker.askedAt + limits.stepMs - performance.now());
    await within(Promise.race([worker.idle, stopped]), left, 'LATE').catch((error) => {
      workers.delete(id);
      if (error.reason !== 'LATE') return;
      seen.late++;
      if (worker.atLoad) habits.endless.add(worker.order);
    });
  }));

  async function evaluateOnce(fn, arg) {
    // 검사 대상 스크립트가 바꿔치기한 함수의 영향을 받지 않도록 분리된 실행 공간에서 관측한다.
    const { executionContextId } = await send('Page.createIsolatedWorld', { frameId: targetId, worldName: 'vibeguard' });
    const { result, exceptionDetails } = await timed(fn.name, command('Runtime.callFunctionOn', {
      functionDeclaration: String(fn), executionContextId, arguments: [{ value: arg }], returnByValue: true, awaitPromise: true,
    }));
    if (exceptionDetails) throw new PreviewError('NOT_OBSERVABLE', `${fn.name}: ${exceptionDetails.exception?.className}`);
    return result.value;
  }

  // 화면이 스스로 새로 열리면 관측하던 실행 공간이 사라진다. 문서는 정해진 횟수까지만 다시 주므로, 그만큼 다시 해 보면 멈춘 화면을 만난다.
  async function evaluate(fn, arg) {
    for (let left = MAX_DOCUMENT_LOADS; ; left--) {
      try { return await evaluateOnce(fn, arg); } catch (error) {
        if (error.reason !== 'NOT_OBSERVABLE' || !left) throw error;
        timing.failedStep = null;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }

  // 지금 보이는 모습. 그때까지 있었던 알림창·오류·막힌 요청·끝나지 않은 계산의 수를 함께 적는다.
  async function look(wanted) {
    const screen = await evaluate(readScreen, { sourceAttribute: SOURCE_ATTRIBUTE, ...wanted });
    const { dialogs, errors, refused, refusedCode, late } = seen;
    return { ...screen, dialogs: [...dialogs], errors, refused, refusedCode, late };
  }

  // 화면 속 시계를 ms 이상 빨리 돌리고 멈춘다. 1초마다 가는 타이머를 0.02초 만에 볼 수 있다. 다른 화면의 시계에는 영향이 없다.
  // clock: 멈춘 시계가 가리키는 때. 한 번 돌린 시계는 저절로 가지 않고 돌린 만큼만 간다.
  let clock = null;
  async function skip(ms) {
    await workersDone();
    clock ??= performance.now();
    // 돌리는 데 오래 걸려 앞선 시간이 다 없어졌으면 더 멀리 돌린다.
    for (let lead = LEAD; lead <= LEAD * 8; lead *= 2) {
      const budget = Math.ceil(Math.max(lead === LEAD ? ms : 0, MIN_SKIP, performance.now() + lead - clock));
      const skipped = new Promise((resolve) => { onSkipped = resolve; });
      clock += budget;
      await send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget });
      await timed('skip', within(Promise.race([skipped, stopped]), limits.stepMs, 'NOT_RESPONDING'));
      await evaluate(nextFrame);
      if (isAhead()) return;
    }
  }
  const isAhead = () => clock - performance.now() > LEAD / 2;

  // 화면이 가만해질 때까지 기다린다. 시계가 멈춘 화면은 기다려도 바뀌지 않으므로 시계를 돌린다. 0.3초 뒤에 걸러지는 검색까지 보려고 조금 더 돌린다.
  // 저장소나 복사는 시계와 상관없이 실제로 시간이 걸리므로, 돌리기 전에 보통 화면과 같은 만큼 기다린다.
  async function settle() {
    if (clock !== null) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return skip(320);
    }
    const ready = () => evaluate(waitUntilReady, { limit: limits.settleMs, loadingLimit: habits.loads ? limits.loadingMs : 0 });
    const state = await ready();
    if (!workers.size || state === 'changing') return state; // 계속 바뀌는 화면은 더 기다려도 가만해지지 않는다
    await workersDone();
    return ready();
  }

  // 읽어 둔 버튼이나 입력칸이 지금 어디에 있고, 그 자리를 누르면 무엇이 눌리는지 알아본다.
  async function aim({ position }) {
    if (clock !== null && !isAhead()) await skip(0);
    const [found] = await evaluate(aimAt, { positions: [position], sourceAttribute: SOURCE_ATTRIBUTE });
    return found;
  }

  async function click({ x, y }) {
    const startedAt = performance.now();
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
    timing.clickMs = Math.max(timing.clickMs, Math.round(performance.now() - startedAt)); // 여러 번 눌렀으면 가장 긴 것
  }

  async function pressKey(key, windowsVirtualKeyCode, text) {
    for (const event of [{ type: 'keyDown', text }, { type: 'keyUp' }]) await send('Input.dispatchKeyEvent', { ...event, key, code: key, windowsVirtualKeyCode });
  }

  // atLoad: 문서를 다 불러온 직후, 화면이 가만해지기를 기다리기 전에 할 일.
  async function load(atLoad) {
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await send(`${domain}.enable`);
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await send('Emulation.setDeviceMetricsOverride', { ...viewport, mobile: false });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Page.setInterceptFileChooserDialog', { enabled: true });
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }); // 다른 스레드가 생기면 알려 준다
    await send('Page.addScriptToEvaluateOnNewDocument', { source: BEFORE_CODE });
    const loaded = new Promise((resolve) => { onLoaded = resolve; });
    const startedAt = performance.now();
    const navigation = send('Page.navigate', { url: `${PREVIEW_ORIGIN}/` });
    await timed('load', within(Promise.race([Promise.all([navigation, loaded]), stopped]), limits.loadMs, 'LOAD_TIMEOUT'));
    timing.loadMs = Math.round(performance.now() - startedAt);
    await atLoad?.();
    const state = await settle();
    opening = false;
    if (state === 'loading') habits.loads = false;
    if (!habits.scrolls) return;
    habits.scrolls = await evaluate(scrollThrough, { screens: MAX_SCROLL_SCREENS });
    if (habits.scrolls && state === 'ready') await settle(); // 다른 화면은 이미 상한까지 기다렸다
  }

  return {
    send, evaluate, look, settle, skip, aim, click, load, seen,
    type: (text) => send('Input.insertText', { text }),
    enter: () => pressKey('Enter', 13, '\r'),
    erase: () => evaluate(selectTyped).then(() => pressKey('Backspace', 8)),
    // 시계가 멈춰 있던 동안 실제로 지나간 시간만큼 돌린다.
    catchUp: async () => { if (clock !== null && performance.now() > clock) await skip(performance.now() - clock); },
    // 멈춘 화면은 닫기 요청에 답하지 않을 수 있어 기다리지 않는다. 남더라도 브라우저를 끝낼 때 함께 사라진다.
    close() {
      off();
      browser.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
    },
  };
}
