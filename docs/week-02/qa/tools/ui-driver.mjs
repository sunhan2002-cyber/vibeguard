// 태환의 실제 화면을 띄우고 실제 브라우저로 누르는 공용 부분. 확인용 서버와 제품 서버를 같은 방법으로 시험하려고 나눴다.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

export async function readBody(request) {
  const parts = [];
  for await (const part of request) parts.push(part);
  return Buffer.concat(parts);
}

// 화면 파일은 그대로 보내고 /api/ 요청만 answerApi로 넘긴다. 빌드한 화면(frontend/dist)과 빌드하지 않은 원본(frontend)을 모두 연다.
export async function serveUi(frontend, answerApi) {
  const root = path.resolve(frontend);
  const server = http.createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://local');
    if (pathname.startsWith('/api/')) return answerApi(request, response, pathname);
    const file = path.resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
    const body = file.startsWith(root) && await readFile(file).catch(() => null);
    if (!body) return response.writeHead(404).end();
    if (file.endsWith('.css') && request.headers['sec-fetch-dest'] === 'style') return response.writeHead(200, { 'content-type': 'text/css; charset=utf-8' }).end(body);
    // 원본 화면 코드는 스타일 파일을 스크립트처럼 불러온다(빌드 도구 vite의 기능). 그 부분만 흉내 낸다.
    if (file.endsWith('.css')) {
      return response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
        .end(`document.head.append(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(body.toString())} }));`);
    }
    return response.writeHead(200, { 'content-type': `text/${file.endsWith('.js') ? 'javascript' : 'html'}; charset=utf-8` }).end(body);
  });
  const port = await listen(server);
  return { address: `http://127.0.0.1:${port}/`, close: () => server.close() };
}

// 그 폴더의 제품 서버(backend/server.js)를 따로 띄운다. DB, 지문 키, 임시 폴더는 시험용으로 만들고 끝나면 지운다. AI 키는 넘기지 않는다.
// stubs: true면 시계와 OpenAI·GitHub 응답을 control()로 정할 수 있다(product-stubs.mjs). 서버 코드는 바꾸지 않는다.
export async function startProduct(folder, { stubs = false } = {}) {
  if (!folder) throw new Error('--product <제품 폴더>를 적어야 한다. 저장소 맨 위에서는 --product . 이다. 준비하는 방법은 docs/week-02/qa/README.md의 ‘시험한 환경’에 있다.');
  const probe = http.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  const [data, temp] = [1, 2].map(() => mkdtempSync(path.join(tmpdir(), 'vg-qa-')));
  const preload = stubs ? ['--import', new URL('product-stubs.mjs', import.meta.url).href] : [];
  const child = spawn(process.execPath, [...preload, 'backend/server.js'], {
    cwd: path.resolve(folder), stdio: ['ignore', 'pipe', 'pipe', ...(stubs ? ['ipc'] : [])],
    env: {
      ...process.env, NODE_NO_WARNINGS: '1', OPENAI_API_KEY: '', VG_GITHUB_TOKEN: '', VG_PORT: String(port), VG_DB_PATH: path.join(data, 'runs.sqlite'),
      VG_FINGERPRINT_KEY: randomBytes(32).toString('hex'), VG_FINGERPRINT_KEY_ID: 'qa', TEMP: temp, TMP: temp, TMPDIR: temp,
    },
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const written = []; // 서버가 화면에 찍은 글 전부. 원본이나 비밀값이 섞이지 않는지 볼 때 쓴다
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => written.push(part));
  child.stderr.pipe(process.stderr, { end: false });
  // 서버는 답을 돌려준 뒤에 미리보기의 임시 폴더를 지운다. 바로 끄면 폴더가 남으므로 다 지울 때까지 기다린다. 바쁜 컴퓨터에서는 20초 넘게 걸렸다.
  const cleaning = () => child.exitCode === null && readdirSync(temp).some((name) => name.startsWith('vg-preview-'));
  const stop = async () => {
    for (const end = Date.now() + 40_000; cleaning() && Date.now() < end;) await wait(100);
    child.kill();
    await exited;
    try {
      for (const made of [data, temp]) rmSync(made, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    } catch { console.log('참고  시험용 임시 폴더(vg-qa-*)를 다 지우지 못했다'); }
  };
  const ready = await Promise.race([
    new Promise((resolve) => child.stdout.on('data', (text) => { if (String(text).includes('listening')) resolve(true); })),
    exited.then(() => false), wait(10_000).then(() => false),
  ]);
  if (!ready) { await stop(); throw new Error('제품 서버가 시작하지 못했다'); }
  // 대역의 값을 바꾸고, 지난번에 물은 뒤로 서버가 바깥에 보내려던 요청 목록을 받는다.
  const control = (changes = {}) => new Promise((resolve) => { child.once('message', ({ calls }) => resolve(calls)); child.send(changes); });
  return { origin: `http://127.0.0.1:${port}`, data, log: () => Buffer.concat(written).toString(), control, stop };
}

// 표시해 둔 글자가 검사 응답, 다시 조회한 기록, DB 파일, 서버 로그, 화면 중 어디에 남았는지 찾는다.
export async function whereKept(marks, server, answer, shown) {
  const places = {
    응답: JSON.stringify(answer), '저장된 기록': await (await fetch(`${server.origin}/api/scan-runs/${answer.inspectionId}`)).text(),
    'DB 파일': Buffer.concat(readdirSync(server.data).map((name) => readFileSync(path.join(server.data, name)))), '서버 로그': server.log(), 화면: shown,
  };
  return Object.keys(places).filter((place) => marks.some((mark) => places[place].includes(mark)));
}

// 화면의 요청을 제품 서버로 그대로 전달하고, 돌아온 JSON을 대조용으로 onAnswer에 넘긴다. 내용은 바꾸지 않는다.
export const passTo = (origin, onAnswer) => async (request, response, pathname) => {
  const body = await readBody(request);
  const answer = await fetch(origin + request.url, {
    method: request.method, ...(body.length && { body, headers: { 'content-type': request.headers['content-type'] } }),
  }).catch(() => null);
  if (!answer) return response.writeHead(502).end(); // 제품 서버가 답하지 않고 끊었다
  const data = Buffer.from(await answer.arrayBuffer());
  const type = answer.headers.get('content-type') ?? '';
  if (type.includes('json')) onAnswer({ method: request.method, pathname, http: answer.status, ...JSON.parse(data) });
  response.writeHead(answer.status, { 'content-type': type, 'cache-control': 'no-store' }).end(data);
};

const FIRST_SCREEN = `Boolean(document.querySelector('input[value="api"]') && document.getElementById('api-url')?.value)`;
export async function openUi(browser, address, width, height, ready = FIRST_SCREEN) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  const dialogs = []; // 화면이 띄운 확인 창의 글. 이 도구는 늘 '확인'을 누른다
  browser.on(({ method, params, sessionId: from }) => {
    if (from !== sessionId || method !== 'Page.javascriptDialogOpening') return;
    dialogs.push(params.message);
    send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); // 그사이 브라우저를 닫았을 수 있다
  });
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  // 부드러운 스크롤이 끝나기 전에 좌표를 재면 어긋난다. 화면이 지원하는 '동작 줄이기' 설정으로 끈다.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await send('Page.navigate', { url: address });
  const ask = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const until = async (expression, what, ms = 20_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await ask(expression).catch(() => false)) return;
    throw new Error(`기다리다 끝남: ${what}`);
  };
  const button = (text) => `[...document.querySelectorAll('button')].find((item) => item.textContent.trim().startsWith(${JSON.stringify(text)}) && item.checkVisibility())`;
  const locate = (target) => ask(`(() => { const item = ${target}; item.scrollIntoView({ block: 'nearest' }); const r = item.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const press = async (target) => {
    const { x, y } = await locate(target);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    await wait(150);
  };
  const textOf = (id) => ask(`document.getElementById(${JSON.stringify(id)}).innerText`);
  // 화면 전체를 찍는다. target을 주면 그 요소만 찍는다.
  const shot = async (target) => {
    const area = target && await ask(`(() => { const r = ${target}.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height, scale: 1 }; })()`);
    return Buffer.from((await send('Page.captureScreenshot', { format: 'png', ...(area && { clip: area }) })).data, 'base64');
  };
  // 코드를 입력칸에 붙여넣고 검사 버튼을 누른 뒤, 화면이 결과를 다 그릴 때까지 기다린다.
  const submit = async (code, mode = 'api') => {
    await press(button('검사'));
    await press(`document.querySelector('input[value="${mode}"]').closest('label')`);
    await ask(`(() => { const box = document.getElementById('code'); box.value = ${JSON.stringify(code)}; box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await press(`document.getElementById('submit')`);
    await until(`!document.getElementById('submit').disabled`, '검사 완료');
  };
  await until(ready, '첫 화면');
  const close = () => browser.send('Target.closeTarget', { targetId });
  return { ask, until, button, locate, press, textOf, shot, submit, dialogs, close };
}
