// W01-QA-01 · 실제 브라우저 관측 도구 (npm 의존성 없음, Node 22 이상 + Edge 또는 Chrome)
//
// 화면 없는(headless) Edge/Chrome을 DevTools 프로토콜로 조종해 합성 대상 페이지를 열고,
// 실제 마우스 클릭 이벤트로 버튼을 누른 뒤 브라우저가 관측한 것만 기록한다:
//   문서 상태 코드, 하위 요청 상태, 요청 실패, 콘솔 오류, 잡히지 않은 스크립트 예외, 화면 안내 문구, 스크린샷.
// 이 도구는 QA 실험이며 제품의 URL 검사 기술 선택(예: Playwright)을 확정하지 않는다.
// QA Q4 A(D7): 합성 대상·소유 확인 URL만 검사. 소유 확인 방법이 결정 대기이고 이 도구엔 그 기능이 없으므로 127.0.0.1 / localhost 만 연다.
//
// 사용: node docs/week-01/qa/tools/browser-check.mjs [--base http://127.0.0.1:5300]
//          [--closed-port 5399] [--timeout 3000] [--out docs/week-01/qa/evidence]
// 브라우저 경로를 바꾸려면 BROWSER_PATH 환경변수를 쓴다.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const base = arg('--base', 'http://127.0.0.1:5300');
const closedPort = arg('--closed-port', '5399');
const timeoutMs = Number(arg('--timeout', '3000'));
const outDir = path.resolve(arg('--out', 'docs/week-01/qa/evidence'));
const debugPort = 9333;

if (!['127.0.0.1', 'localhost'].includes(new URL(base).hostname)) {
  console.error('QA Q4 A(D7): 소유 확인 URL만 검사할 수 있으나 이 도구에는 소유 확인 기능이 없어 로컬 합성 대상만 연다.');
  process.exit(2);
}
if (typeof WebSocket === 'undefined') {
  console.error('Node 22 이상이 필요하다 (내장 WebSocket 사용).');
  process.exit(2);
}

const candidates = [
  process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const browserPath = candidates.find((p) => existsSync(p));
if (!browserPath) {
  console.error('Edge/Chrome을 찾지 못했다. BROWSER_PATH 환경변수로 실행 파일 경로를 지정한다.');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(path.join(tmpdir(), 'vg-qa-browser-'));
const browser = spawn(browserPath, [
  '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--window-size=1280,900', 'about:blank',
], { stdio: 'ignore' });

let version = null;
for (let i = 0; i < 40 && !version; i++) {
  try { version = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json(); } catch { await sleep(250); }
}
if (!version) { browser.kill(); console.error('브라우저 DevTools 연결에 실패했다.'); process.exit(1); }
// 시작 탭의 상태와 무관하도록 점검용 빈 탭을 새로 만들어 연결한다.
const page = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();

// ---- DevTools 프로토콜 최소 클라이언트 ----
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
let seq = 0;
const pending = new Map();
const listeners = new Set();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    const { ok, fail } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? fail(new Error(msg.error.message)) : ok(msg.result);
  } else if (msg.method) listeners.forEach((fn) => fn(msg));
};
const cdp = (method, params = {}) => new Promise((ok, fail) => {
  const id = ++seq;
  pending.set(id, { ok, fail });
  ws.send(JSON.stringify({ id, method, params }));
});
const waitFor = (method, ms) => new Promise((ok) => {
  const fn = (msg) => { if (msg.method === method) { listeners.delete(fn); clearTimeout(t); ok(true); } };
  const t = setTimeout(() => { listeners.delete(fn); ok(false); }, ms);
  listeners.add(fn);
});

// ---- 관측 수집: 단계(step)별로 브라우저 이벤트를 모은다 ----
let step = null;
const seen = {};
const bucket = () => (seen[step] ??= { responses: [], failures: [], console_errors: [], exceptions: [] });
const requestUrl = new Map();
listeners.add((msg) => {
  if (!step) return;
  const p = msg.params;
  switch (msg.method) {
    case 'Network.requestWillBeSent': requestUrl.set(p.requestId, p.request.url); break;
    case 'Network.responseReceived':
      if (p.response.url.startsWith('data:')) break; // 브라우저 자체 오류 화면의 내장 그림은 기록하지 않는다
      bucket().responses.push({ url: p.response.url.replace(base, ''), status: p.response.status, type: p.type }); break;
    case 'Network.loadingFailed':
      bucket().failures.push({ url: (requestUrl.get(p.requestId) || '').replace(base, ''), error: p.errorText, canceled: !!p.canceled }); break;
    case 'Log.entryAdded':
      if (p.entry.level === 'error') bucket().console_errors.push(p.entry.text); break;
    case 'Runtime.consoleAPICalled':
      if (p.type === 'error') bucket().console_errors.push(p.args.map((a) => a.value ?? a.description).join(' ')); break;
    case 'Runtime.exceptionThrown':
      bucket().exceptions.push((p.exceptionDetails.exception?.description || p.exceptionDetails.text).split('\n')[0]); break;
  }
});

await cdp('Page.enable');
await cdp('Runtime.enable');
await cdp('Network.enable');
await cdp('Log.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

const evaluate = async (expr) => (await cdp('Runtime.evaluate', { expression: expr, returnByValue: true })).result.value;
const statusText = () => evaluate("document.getElementById('log')?.textContent ?? null");

// 제한 시간(timeoutMs) 안에 load 이벤트가 오는지만 판정한다. 시간 초과여도 진행 중인 이동을
// 강제로 멈추지 않고 끝날 때까지 기다린다 (중간에 멈추면 DevTools 연결이 끊기는 것을 확인했다).
async function navigate(url) {
  const loaded = waitFor('Page.loadEventFired', timeoutMs);
  const started = Date.now();
  const navP = cdp('Page.navigate', { url }).catch((e) => ({ errorText: `devtools: ${e.message}` }));
  const nav = await Promise.race([navP, sleep(timeoutMs).then(() => null)]);
  if (nav?.errorText) return { nav_error: nav.errorText, ms: Date.now() - started };
  const ok = await loaded;
  const ms = Date.now() - started;
  if (!ok) {
    await navP;
    await waitFor('Page.loadEventFired', 15000);
  }
  return { load_event: ok, ms };
}

async function click(selector) {
  const box = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: el.textContent.trim() }; })()`);
  if (!box) return { clicked: false };
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  }
  await sleep(700);
  return { clicked: true, label: box.label };
}

async function screenshot(name) {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(outDir, name), Buffer.from(data, 'base64'));
  return name;
}

// ---- 시나리오 (ID는 qa-matrix.md의 URL 시나리오와 같다) ----
mkdirSync(outDir, { recursive: true });
const results = [];
async function run(id, title, expected, body) {
  step = id;
  let action;
  try { action = await body(); } catch (err) { action = { tool_error: err.message }; }
  await sleep(300);
  const observed = { ...action, ...(seen[id] ?? { responses: [], failures: [], console_errors: [], exceptions: [] }) };
  const checks = expected.map(([label, fn]) => ({ label, pass: !!fn(observed) }));
  results.push({ id, title, observed, checks, result: checks.every((c) => c.pass) ? '기대와 같음' : '기대와 다름' });
  step = null;
}
const doc = (o) => o.responses.find((r) => r.type === 'Document');
const res = (o, p) => o.responses.find((r) => r.url.startsWith(p));

await run('U1', '첫 화면 200 정상', [
  ['문서 상태 200', (o) => doc(o)?.status === 200],
  ['load 이벤트 발생', (o) => o.load_event === true],
  ['스크립트 예외 없음', (o) => o.exceptions.length === 0],
], async () => ({ ...(await navigate(`${base}/`)), screenshot: await screenshot('browser-U1-home.png') }));

await run('U2', '버튼 클릭 → API 200 → 화면 안내', [
  ['/api/products 200', (o) => res(o, '/api/products')?.status === 200],
  ['화면 안내 문구 바뀜', (o) => /상품 2개/.test(o.status_text || '')],
], async () => ({ ...(await click('#btn-products')), status_text: await statusText() }));

await run('U3', '버튼 클릭 → 없는 API 404 → 사용자 안내 없음(먹통)', [
  ['/api/pdf 404 관측', (o) => res(o, '/api/pdf')?.status === 404],
  ['화면 안내가 직전과 같음(먹통)', (o) => /상품 2개/.test(o.status_text || '')],
], async () => ({ ...(await click('#btn-pdf')), status_text: await statusText() }));

await run('U4', '비로그인 결제 클릭 → 스크립트 예외(크래시)', [
  ['TypeError 관측', (o) => o.exceptions.some((e) => e.startsWith('TypeError'))],
], async () => ({ ...(await click('#btn-pay')), status_text: await statusText(), screenshot: await screenshot('browser-U4-after-pay-click.png') }));

await run('U5', '서버 500 → 사용자 안내 있음(처리된 실패)', [
  ['/api/server-error 500', (o) => res(o, '/api/server-error')?.status === 500],
  ['오류 안내 문구 표시', (o) => /불러오지 못했습니다/.test(o.status_text || '')],
], async () => ({ ...(await click('#btn-orders')), status_text: await statusText() }));

await run('U6', '없는 경로 이동 → 문서 404', [
  ['문서 상태 404', (o) => doc(o)?.status === 404],
], async () => ({ ...(await navigate(`${base}/terms`)), screenshot: await screenshot('browser-U6-terms-404.png') }));

await run('U7', '문서 200이지만 필요한 파일 404(부분 로딩 실패)', [
  ['문서 상태 200', (o) => doc(o)?.status === 200],
  ['하위 파일 404 관측', (o) => o.responses.some((r) => r.type !== 'Document' && r.status === 404)],
], async () => navigate(`${base}/broken-asset`));

await run('U8', `느린 페이지 → ${timeoutMs}ms 안에 load 없음(시간 초과)`, [
  ['제한 시간 안에 load 이벤트 없음', (o) => o.load_event === false],
], async () => navigate(`${base}/slow?ms=8000`));

await run('U9', '닫힌 포트 → 연결 실패(접근 불가)', [
  ['연결 거부 오류', (o) => /ERR_CONNECTION_REFUSED/.test(o.nav_error || '')],
], async () => navigate(`http://127.0.0.1:${closedPort}/`));

// ---- 정리와 기록 ----
try { await cdp('Browser.close'); } catch { /* 이미 닫힘 */ }
ws.close();
browser.kill();
await sleep(500);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* 윈도우에서 늦게 풀리는 잠금은 무시 */ }

const report = {
  note: '로컬 합성 대상에 대한 실제 브라우저 관측 기록. 제품 기능의 실측 결과가 아니다.',
  run_at: new Date().toISOString(),
  node: process.version,
  browser: version.Browser,
  browser_path: browserPath,
  base,
  timeout_ms: timeoutMs,
  results,
};
writeFileSync(path.join(outDir, 'browser-check.json'), JSON.stringify(report, null, 2) + '\n');
for (const r of results) {
  console.log(`${r.id} ${r.result.padEnd(7)} ${r.title}`);
  r.checks.filter((c) => !c.pass).forEach((c) => console.log(`     ✗ ${c.label}`));
}
console.log(`\n브라우저: ${version.Browser} · 기록: ${path.join(outDir, 'browser-check.json')}`);
process.exitCode = results.every((r) => r.result === '기대와 같음') ? 0 : 1;
