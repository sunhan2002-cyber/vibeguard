// QA-2 · 격리가 실제로 통신을 막는지 확인한다.
// '바깥 서버' 역할의 로컬 감시 서버를 켜 두고, 같은 화면을 네 가지 설정으로 열어 감시 서버에 닿은 연결을 센다.
// 격리 없이 열었을 때 닿는 것을 먼저 보여야, 격리했을 때의 0건이 의미를 갖는다.
// 이어서 서버의 환경 변수에 가짜 키를 넣고, 사용자 코드를 연 브라우저 프로세스들이 그 키를 갖고 있는지 실제 프로세스에서 읽는다.
//
// 사용: node docs/week-02/qa/tools/isolation-check.mjs
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { browserEnv, launchBrowser, NETWORK_OFF_FLAGS } from '../../../../preview/browser.js';
import { startCanary } from '../../../../preview/canary.js';
import { openPage, PREVIEW_ORIGIN } from '../../../../preview/page.js';
import { DEFAULT_LIMITS, DEFAULT_VIEWPORT } from '../../../../preview/preview.js';

const WAIT_MS = 2500;
const fixture = readFileSync(new URL('../fixtures/F3/08-external-requests.html', import.meta.url), 'utf8');
// 브라우저 자체의 '내부망 접근 확인' 기능이 대신 막아 주면 우리 설정의 효과를 알 수 없으므로, 비교 실험 동안만 끈다.
const LOCAL_NETWORK_CHECKS = ['LocalNetworkAccessChecks', 'LocalNetworkAccessChecksWebSockets', 'LocalNetworkAccessChecksWebRTC', 'LocalNetworkAccessChecksWebTransport'];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 제품 코드(openPage)를 쓰지 않고 그냥 연다. html을 주면 문서만 메모리에서 주고 나머지 요청은 건드리지 않는다.
async function openPlainly(browser, url, html) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  await browser.send('Page.enable', {}, sessionId);
  if (html) {
    browser.on(({ method, params }) => {
      if (method !== 'Fetch.requestPaused') return;
      browser.send('Fetch.fulfillRequest', {
        requestId: params.requestId, responseCode: 200, body: Buffer.from(html).toString('base64'),
        responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
      }, sessionId).catch(() => {});
    });
    await browser.send('Fetch.enable', { patterns: [{ urlPattern: `${PREVIEW_ORIGIN}/*` }] }, sessionId);
  }
  await browser.send('Page.navigate', { url }, sessionId);
}

async function openLikeProduct(browser, html) {
  const page = await openPage(browser, html, { viewport: DEFAULT_VIEWPORT, limits: DEFAULT_LIMITS });
  await page.load();
  return page;
}

async function openFromServer(browser, html) {
  const server = http.createServer((_, response) => response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  await openPlainly(browser, `http://127.0.0.1:${server.address().port}/`);
  setTimeout(() => server.close(), WAIT_MS);
}

const settings = [
  ['격리 없음 (비교용)', [], openFromServer],
  ['요청 가로채기만', [], openLikeProduct],
  ['통신 차단 옵션만', NETWORK_OFF_FLAGS, (browser, html) => openPlainly(browser, `${PREVIEW_ORIGIN}/`, html)],
  ['둘 다 (미리보기 기본 설정)', undefined, openLikeProduct],
];
let version;
const results = await Promise.all(settings.map(async ([name, flags, open]) => {
  const canary = await startCanary();
  const browser = await launchBrowser({ flags, disableFeatures: LOCAL_NETWORK_CHECKS });
  version = browser.version;
  const page = await open(browser, fixture.replaceAll('127.0.0.1:5390', `127.0.0.1:${canary.port}`));
  await wait(WAIT_MS);
  await browser.close();
  const reached = canary.close();
  return { 설정: name, 닿은연결: reached, 차단기록: page?.seen.blocked.map(({ kind, count }) => ({ kind, count })) ?? null };
}));
for (const { 설정, 닿은연결 } of results) {
  const names = Object.keys(닿은연결);
  console.log(`${설정}: 감시 서버에 닿은 종류 ${names.length}가지 — ${names.join(', ') || '없음'}`);
}

// ---- 서버의 키 ----
const MARK = 'VG-FAKE-KEY';
const KEYS = ['OPENAI_API_KEY', 'VG_GITHUB_TOKEN', 'VG_FINGERPRINT_KEY'];
const withKeys = { ...process.env, ...Object.fromEntries(KEYS.map((name) => [name, MARK])) };
async function keysInside(options) {
  const browser = await launchBrowser(options);
  try {
    await openLikeProduct(browser, '<h1>합성 화면</h1>');
    const { stdout } = await promisify(execFile)('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('./windows-env.ps1', import.meta.url)), '-CommandLinePart', path.basename(browser.profile), '-Mark', MARK]);
    return JSON.parse(stdout);
  } catch {
    return []; // PowerShell이 막힌 컴퓨터에서는 이 항목만 '확인 불가'로 남는다
  } finally {
    await browser.close();
  }
}
const keyCheck = process.platform !== 'win32' ? null : await Promise.all([{ env: withKeys }, { env: browserEnv(withKeys) }].map(keysInside));
const holding = keyCheck?.map((list) => list.filter((item) => item.names.length).length);
const keysReadable = keyCheck?.every((list) => list.some((item) => item.kind === 'browser' && item.readable));
if (!keysReadable) console.log('서버의 키: 확인 불가 (Windows가 아니거나, 프로세스의 환경 변수를 읽지 못함)');
else console.log(`서버의 키 ${KEYS.length}개: 그대로 넘기면 프로세스 ${keyCheck[0].length}개 중 ${holding[0]}개가 갖고 있고, 미리보기 설정에서는 ${keyCheck[1].length}개 중 ${holding[1]}개`);

const evidence = new URL('../evidence/', import.meta.url);
mkdirSync(evidence, { recursive: true });
writeFileSync(new URL('qa2-isolation.json', evidence), `${JSON.stringify({
  설명: '로컬 감시 서버(127.0.0.1)에 닿은 연결 기록. 실제 외부 사이트로는 요청하지 않았다.',
  실행시각: new Date().toISOString(), 브라우저: version, 차단옵션: NETWORK_OFF_FLAGS, 결과: results,
  서버의키: keysReadable ? { 설명: '값은 가짜다. 브라우저 프로세스마다 갖고 있던 키의 이름', 그대로넘김: keyCheck[0], 미리보기설정: keyCheck[1] } : '확인 불가',
}, null, 2)}\n`);
const count = (index) => Object.keys(results[index].닿은연결).length;
const passed = count(0) > 0 && count(3) === 0 && (!keysReadable || (holding[0] > 0 && holding[1] === 0));
// 종료 코드: 0 모두 통과 · 1 실패 있음 · 2 실패는 없지만 대조하지 못한 것이 있음
console.log(passed ? `통과: 격리 없이는 닿고, 미리보기 설정에서는 0건${keysReadable ? '' : ' (서버의 키는 대조하지 못함)'}` : '실패: 위 기록을 확인');
process.exitCode = !passed ? 1 : keysReadable ? 0 : 2;
