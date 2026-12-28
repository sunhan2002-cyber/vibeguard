// 업로드된 코드를 여는 전용 브라우저 프로세스. 실행 한 번마다 새로 띄우고 끝나면 통째로 없앤다.
// 디버그 포트를 열지 않고 파이프로만 조종하므로, 안에서 도는 코드가 조종 통로에 접속할 수 없다.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const BROWSER_PATHS = [
  process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/microsoft-edge',
  '/usr/bin/chromium',
];

const START_LIMIT_MS = 10_000;

const BASE_FLAGS = [
  '--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--disable-gpu', '--mute-audio', '--hide-scrollbars',
  '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--disable-crash-reporter', '--disable-breakpad',
  '--disable-default-apps', '--disable-client-side-phishing-detection', '--disable-component-extensions-with-background-pages',
  '--disable-domain-reliability', '--metrics-recording-only', '--no-pings',
  '--js-flags=--max-old-space-size=512', // 스크립트 메모리 상한(MB). 넘으면 그 화면만 죽는다
];

// 미리보기에 쓰지 않는 브라우저 부가 기능. 새 프로필마다 준비하느라 시작이 들쭉날쭉해져서 끈다.
// 세 개를 함께 띄워 18번씩 잰 결과, 느린 쪽 90%가 6.8초에서 2.9초로 줄었다(2026-12-26, Edge 159).
const UNUSED_FEATURES = [
  'OptimizationHints', 'OptimizationGuideModelDownloading', 'OptimizationTargetPrediction', 'Translate', 'MediaRouter', 'DialMediaRouteProvider',
  'InterestFeedContentSuggestions', 'CertificateTransparencyComponentUpdater', 'AutofillServerCommunication', 'msEdgeAdBlocking',
];

// 프로세스 전체의 통신을 끊는다. 요청 가로채기(page.js)가 보지 못하는 WebSocket·WebRTC까지 막는 두 번째 층이다.
export const NETWORK_OFF_FLAGS = [
  '--proxy-server=http://127.0.0.1:9', // 아무도 듣지 않는 포트로 모든 통신을 보낸다
  '--proxy-bypass-list=<-loopback>', // 127.0.0.1과 localhost도 예외로 두지 않는다
  '--host-resolver-rules=MAP * ~NOTFOUND', // 주소 이름도 찾지 못하게 한다
  // 예전 이름(--force-…)은 Edge 159에서 듣지 않았다. 브라우저를 바꾸면 preview.test.js의 통신 시험을 다시 돌린다.
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--disable-quic',
];

// 화면 읽기나 원격 제어 같은 프로그램이 창을 조회하면, Edge는 화면의 모든 요소에 대해 접근성 정보를 만든다.
// 항목이 3만 개인 화면에서는 이것 때문에 한 단계가 3초를 넘어 실패했다(2026-12-28, Edge 159). 미리보기에는 필요 없어 끈다.
export const NO_ACCESSIBILITY_FLAG = '--disable-platform-accessibility-integration';

export class PreviewError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

export function within(promise, ms, reason) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new PreviewError(reason)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

export const findBrowser = () => BROWSER_PATHS.find((candidate) => candidate && existsSync(candidate));

export async function launchBrowser({ flags = [...NETWORK_OFF_FLAGS, NO_ACCESSIBILITY_FLAG], disableFeatures = [] } = {}) {
  const executable = findBrowser();
  if (!executable) throw new PreviewError('BROWSER_NOT_FOUND');
  const startedAt = performance.now();
  const profile = mkdtempSync(path.join(tmpdir(), 'vg-preview-'));
  // 이 옵션은 여러 번 쓰면 마지막 하나만 적용되므로 한 줄로 합친다.
  const featuresOff = `--disable-features=${[...UNUSED_FEATURES, ...disableFeatures].join(',')}`;
  const child = spawn(executable, [...BASE_FLAGS, featuresOff, ...flags, `--user-data-dir=${profile}`, 'about:blank'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
  const exited = new Promise((resolve) => {
    child.once('exit', resolve);
    child.once('error', resolve);
  });

  const waiting = new Map();
  const listeners = new Set();
  let nextId = 0;
  let endReason = null;
  const end = (reason) => {
    endReason ??= reason;
    for (const { reject } of waiting.values()) reject(new PreviewError(endReason));
    waiting.clear();
  };
  void exited.then(() => end('BROWSER_EXITED'));
  child.stdio[3].on('error', () => end('BROWSER_EXITED'));
  child.stdio[4].on('error', () => end('BROWSER_EXITED'));

  let parts = [];
  child.stdio[4].on('data', (chunk) => {
    for (let stop = chunk.indexOf(0); stop !== -1; stop = chunk.indexOf(0)) {
      const message = JSON.parse(Buffer.concat([...parts, chunk.subarray(0, stop)]).toString('utf8'));
      parts = [];
      chunk = chunk.subarray(stop + 1);
      const request = waiting.get(message.id);
      if (request) {
        waiting.delete(message.id);
        if (message.error) request.reject(new Error(`${request.method}: ${message.error.message}`));
        else request.resolve(message.result);
      } else if (message.method) {
        for (const listener of listeners) listener(message);
      }
    }
    if (chunk.length) parts.push(chunk);
  });

  function send(method, params = {}, sessionId) {
    if (endReason) return Promise.reject(new PreviewError(endReason));
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      waiting.set(id, { resolve, reject, method });
      child.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  }

  // 무한 반복 중인 화면은 정상 종료 요청에 답하지 못한다. 묻지 않고 프로세스를 끝낸다.
  // Windows에서는 본체가 끝나면 반복 중인 자식 프로세스도 함께 사라지는 것을 확인했다.
  async function close(reason = 'CLOSED') {
    end(reason);
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') child.kill('SIGKILL');
      else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 이미 끝남 */ }
    }
    if (child.pid) await exited;
    // 임시 폴더는 뒤에서 지운다. 기다렸을 때는, 다른 프로그램이 폴더를 붙잡고 있으면 끝난 결과가 11초 늦어진 뒤 버려졌다.
    // 못 지우면 조금씩 간격을 늘려 1분쯤 다시 시도한다. 연 코드의 내용은 이 폴더에 남지 않는다(preview.test.js).
    browser.removed ??= rm(profile, { recursive: true, force: true, maxRetries: 50, retryDelay: 50 }).then(() => true, () => false);
  }

  const browser = {
    send, close, profile, executable, pid: child.pid,
    on: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
  };
  try {
    browser.version = (await within(send('Browser.getVersion'), START_LIMIT_MS, 'BROWSER_NOT_RESPONDING')).product;
    browser.startMs = Math.round(performance.now() - startedAt);
  } catch (error) {
    await close();
    throw error;
  }
  return browser;
}
