// 격리된 화면 한 장. 문서는 메모리에서 주고, 그 밖의 모든 요청은 끊고 기록한다.
import { PreviewError, within } from './browser.js';
import { scrollThrough, waitUntilReady } from './probe.js';

export const PREVIEW_ORIGIN = 'https://preview.invalid'; // .invalid는 실제로 존재할 수 없는 주소다
const MAX_DOCUMENT_LOADS = 5;
// 한 화면에서 종류별로 이만큼만 적는다. 수만 곳에 요청하는 화면이 서버의 시간과 메모리를 쓰지 못하게 한다.
export const MAX_NOTES = 100;
const MAX_SCROLL_SCREENS = 20;
const DOCUMENT_HEADERS = [
  { name: 'Content-Type', value: 'text/html; charset=utf-8' },
  { name: 'Cache-Control', value: 'no-store' },
  // 새 창·폼 제출·내려받기·다른 프로그램 실행을 브라우저가 거부한다. 알림창은 관측하려고 허용한다.
  { name: 'Content-Security-Policy', value: 'sandbox allow-scripts allow-same-origin allow-modals' },
];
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
export async function openPage(browser, html, { viewport, limits, target = 'first', habits = { loads: true, scrolls: true } }) {
  const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  let markCrashed;
  const crashed = new Promise((_, reject) => { markCrashed = () => reject(new PreviewError('CRASHED')); });
  crashed.catch(() => {});
  const command = (method, params) => within(Promise.race([browser.send(method, params, sessionId), crashed]), limits.stepMs, 'NOT_RESPONDING');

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

  // refused: 격리 때문에 주지 않은 것의 수. refusedCode: 그중 버튼의 동작을 바꿀 수 있는 것. errors: 스크립트 오류의 수.
  const seen = { blocked: [], missingFiles: [], scriptErrors: [], dialogs: [], refused: 0, refusedCode: 0, errors: 0, timing };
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

  let onLoaded = () => {};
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
    } else if (method === 'Inspector.targetCrashed' || method === 'Inspector.detached') markCrashed();
    // load 신호는 스크립트가 다른 주소로 이동하려다 막히면 오지 않는다. 멈춤 신호는 두 경우 모두 온다.
    else if (method === 'Page.frameStoppedLoading' && params.frameId === targetId && documentLoads) onLoaded();
  });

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

  const settle = () => evaluate(waitUntilReady, { limit: limits.settleMs, loadingLimit: habits.loads ? limits.loadingMs : 0 });

  async function click({ x, y }) {
    const startedAt = performance.now();
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
    timing.clickMs = Math.max(timing.clickMs, Math.round(performance.now() - startedAt)); // 여러 번 눌렀으면 가장 긴 것
  }

  async function load() {
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await send(`${domain}.enable`);
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await send('Emulation.setDeviceMetricsOverride', { ...viewport, mobile: false });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Page.setInterceptFileChooserDialog', { enabled: true });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.print = () => {};' });
    const loaded = new Promise((resolve) => { onLoaded = resolve; });
    const startedAt = performance.now();
    const navigation = send('Page.navigate', { url: `${PREVIEW_ORIGIN}/` });
    await timed('load', within(Promise.race([Promise.all([navigation, loaded]), crashed]), limits.loadMs, 'LOAD_TIMEOUT'));
    timing.loadMs = Math.round(performance.now() - startedAt);
    const state = await settle();
    if (state === 'loading') habits.loads = false;
    if (!habits.scrolls) return;
    habits.scrolls = await evaluate(scrollThrough, { screens: MAX_SCROLL_SCREENS });
    if (habits.scrolls && state === 'ready') await settle(); // 다른 화면은 이미 상한까지 기다렸다
  }

  return {
    send, evaluate, settle, click, load, seen,
    type: (text) => send('Input.insertText', { text }),
    // 멈춘 화면은 닫기 요청에 답하지 않을 수 있어 기다리지 않는다. 남더라도 브라우저를 끝낼 때 함께 사라진다.
    close() {
      off();
      browser.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
    },
  };
}
