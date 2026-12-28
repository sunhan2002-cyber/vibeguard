// 격리된 화면 한 장. 문서는 메모리에서 주고, 그 밖의 모든 요청은 끊고 기록한다.
import { PreviewError, within } from './browser.js';

export const PREVIEW_ORIGIN = 'https://preview.invalid'; // .invalid는 실제로 존재할 수 없는 주소다
const MAX_DOCUMENT_LOADS = 5;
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

function hostOf(url) {
  try { return new URL(url).host || new URL(url).protocol; } catch { return 'unknown'; }
}

// target: 이 화면을 연 이유. 처음 여는 화면은 'first', 기능을 확인하려고 다시 연 화면은 그 기능의 ID다.
export async function openPage(browser, html, { viewport, limits, target = 'first' }) {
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

  // refused: 격리 때문에 주지 않은 것의 수. refusedCode: 그중 버튼의 동작을 바꿀 수 있는 것.
  const seen = { blocked: [], missingFiles: [], scriptErrors: [], dialogs: [], refused: 0, refusedCode: 0, timing };
  const refuse = (kind) => { seen.refused++; if (!LOOKS_ONLY.has(kind)) seen.refusedCode++; };
  // 주소에 비밀값이 섞일 수 있어 호스트까지만 남긴다.
  const block = (kind, url) => {
    refuse(kind);
    const host = hostOf(url);
    const known = seen.blocked.find((item) => item.kind === kind && item.host === host);
    if (known) known.count++;
    else seen.blocked.push({ kind, host, count: 1 });
  };

  let documentLoads = 0;
  function answerRequest({ requestId, request, resourceType, frameId }) {
    const url = new URL(request.url);
    if (url.protocol === 'data:' || url.protocol === 'blob:') return command('Fetch.continueRequest', { requestId });
    const mainDocument = resourceType === 'Document' && frameId === targetId;
    if (url.origin === PREVIEW_ORIGIN) {
      if (mainDocument && ['/', '/index.html'].includes(url.pathname) && ++documentLoads <= MAX_DOCUMENT_LOADS) {
        return command('Fetch.fulfillRequest', {
          requestId, responseCode: 200, responseHeaders: DOCUMENT_HEADERS, body: Buffer.from(html).toString('base64'),
        });
      }
      // favicon은 코드가 아니라 브라우저가 스스로 찾는 파일이다.
      if (url.pathname !== '/favicon.ico') {
        refuse(resourceType.toLowerCase());
        if (!seen.missingFiles.includes(url.pathname)) seen.missingFiles.push(url.pathname);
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
      seen.dialogs.push({ type: params.type, message: params.message.slice(0, 80) });
      command('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
    } else if (method === 'Runtime.exceptionThrown') {
      // 오류 문장에는 코드 내용이 섞일 수 있어 종류만 남긴다.
      seen.scriptErrors.push(params.exceptionDetails.exception?.className || 'Error');
    } else if (method === 'Log.entryAdded') {
      const kind = SANDBOX_BLOCKS.find(([pattern]) => pattern.test(params.entry.text))?.[1];
      if (kind) block(kind, /'([a-z][\w+.-]*:[^']*)'/i.exec(params.entry.text)?.[1] || params.entry.url);
    } else if (method === 'Inspector.targetCrashed' || method === 'Inspector.detached') markCrashed();
    // load 신호는 스크립트가 다른 주소로 이동하려다 막히면 오지 않는다. 멈춤 신호는 두 경우 모두 온다.
    else if (method === 'Page.frameStoppedLoading' && params.frameId === targetId && documentLoads) onLoaded();
  });

  async function evaluate(fn, arg) {
    // 검사 대상 스크립트가 바꿔치기한 함수의 영향을 받지 않도록 분리된 실행 공간에서 관측한다.
    const { executionContextId } = await send('Page.createIsolatedWorld', { frameId: targetId, worldName: 'vibeguard' });
    const { result, exceptionDetails } = await timed(fn.name, command('Runtime.callFunctionOn', {
      functionDeclaration: String(fn), executionContextId, arguments: [{ value: arg }], returnByValue: true, awaitPromise: true,
    }));
    if (exceptionDetails) throw new Error(`관측 함수 오류: ${exceptionDetails.exception?.description || exceptionDetails.text}`);
    return result.value;
  }

  // 화면이 200ms 동안 바뀌지 않으면 멈춘 것으로 본다. 계속 바뀌는 화면은 상한까지만 기다린다.
  const settle = () => evaluate(function waitUntilQuiet(limit) {
    return new Promise((resolve) => {
      let timer;
      const finish = (quiet) => { observer.disconnect(); clearTimeout(timer); clearTimeout(cap); resolve(quiet); };
      const restart = () => { clearTimeout(timer); timer = setTimeout(finish, 200, true); };
      const observer = new MutationObserver(restart);
      const cap = setTimeout(finish, limit, false);
      observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      restart();
    });
  }, limits.settleMs);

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
    return settle();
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
