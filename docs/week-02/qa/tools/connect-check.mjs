// QA-1·I-1·I-2 · 원광의 실제 규칙 + 이 미리보기 + 태환의 실제 화면을 이어, 마커가 같은 위치를 가리키는지 확인한다.
// 아직 백엔드에 없는 연결 부분은 이 파일의 '연결 확인용 서버'가 대신한다. 제품 서버가 아니다.
//
// 사용: node docs/week-02/qa/tools/connect-check.mjs --frontend <태환 화면 폴더> [--source <확인한 커밋>]
//   태환의 PR #18은 아직 main에 없으므로 폴더를 따로 꺼내 넘긴다. 방법은 docs/week-02/qa/README.md에 있다.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { inspect } from '../../../../backend/inspection.js';
import { launchBrowser } from '../../../../preview/browser.js';
import { decodePng, findColorBox } from '../../../../preview/png.js';
import { compareFeatures, previewCode } from '../../../../preview/preview.js';
import { makeApng } from './apng.mjs';

const option = (name) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : null; };
const frontend = path.resolve(option('--frontend') || 'frontend');
const evidence = new URL('../evidence/', import.meta.url);
mkdirSync(evidence, { recursive: true });
const fixture = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const BANNER = [0x0f, 0x76, 0x6e];
const NOTICE = [0xc2, 0x41, 0x0c];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
const check = (id, what, pass, detail = '') => {
  checks.push({ 조건: id, 확인: what, 결과: pass ? '통과' : '실패', 값: detail });
  console.log(`${pass ? '통과' : '실패'}  ${id}  ${what}${detail ? ` — ${detail}` : ''}`);
};

// ---- 연결 확인용 서버 ----
const images = new Map();
const responses = [];
async function inspectWithPreview(code) {
  const run = inspect(code);
  const imageUrl = `/api/previews/${run.inspectionId}.png`;
  const preview = await previewCode({ code, scanRunId: run.inspectionId, findings: run.findings, imageUrl });
  if (preview.image) images.set(imageUrl, preview.image);
  const response = {
    ...run,
    findings: [...run.findings, ...preview.findings],
    appliedRules: [...run.appliedRules, ...preview.appliedRules],
    skippedRules: [...run.skippedRules, ...preview.skippedRules],
    workflow: preview.workflow,
  };
  // F1 수정본을 검사하면, 핵심 버튼이 사라진 F2와 실제로 비교한 결과를 함께 보낸다(재검사 API가 생기기 전의 대역).
  if (code === fixture('F1-memo-fixed.html')) {
    const after = await previewCode({ code: fixture('F2-memo-lost-button.html'), scanRunId: inspect(code).inspectionId });
    response.workflow.verification = { beforeScanRunId: run.inspectionId, afterScanRunId: after.scanRunId, features: compareFeatures(preview, after).features };
  }
  responses.push(response);
  return response;
}
const server = http.createServer(async (request, response) => {
  const json = (value) => response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
  const { pathname } = new URL(request.url, 'http://local');
  if (pathname === '/api/ai/status') return json({ configured: false });
  if (pathname === '/api/inspections') {
    const parts = [];
    for await (const part of request) parts.push(part);
    return json(await inspectWithPreview(JSON.parse(Buffer.concat(parts).toString('utf8')).code));
  }
  if (images.has(pathname)) return response.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }).end(images.get(pathname));
  const file = path.resolve(frontend, `.${pathname === '/' ? '/index.html' : pathname}`);
  const body = file.startsWith(frontend) && await readFile(file).catch(() => null);
  if (!body) return response.writeHead(404).end();
  // 화면 코드가 스타일 파일을 스크립트처럼 불러오므로(빌드 도구의 기능), 그 부분만 흉내 낸다.
  if (file.endsWith('.css')) {
    return response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
      .end(`document.head.append(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(body.toString())} }));`);
  }
  return response.writeHead(200, { 'content-type': `text/${file.endsWith('.js') ? 'javascript' : 'html'}; charset=utf-8` }).end(body);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = `http://127.0.0.1:${server.address().port}/`;

// ---- 화면 조작 ----
const browser = await launchBrowser({ flags: [] }); // 우리 화면을 여는 일반 브라우저라 통신을 끊지 않는다
async function openUi(width, height) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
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
  const until = async (expression, what, ms = 15000) => {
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
  const shot = async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
  await until(`Boolean(document.querySelector('input[value="api"]'))`, '첫 화면');
  await until(`Boolean(document.getElementById('api-url')?.value)`, '화면 코드 실행');
  return { ask, until, button, locate, press, shot };
}
async function submit(ui, code) {
  const known = responses.length;
  await ui.press(ui.button('검사'));
  await ui.press(`document.querySelector('input[value="api"]').closest('label')`);
  await ui.ask(`(() => { const box = document.getElementById('code'); box.value = ${JSON.stringify(code)}; box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await ui.press(`document.getElementById('submit')`);
  for (const end = Date.now() + 15000; responses.length === known; await wait(100)) if (Date.now() > end) throw new Error('검사 응답을 받지 못했다');
  await ui.until(`!document.getElementById('submit').disabled`, '검사 완료');
  await ui.press(ui.button('화면 미리보기'));
  await ui.until(`!document.getElementById('preview-body').textContent.includes('불러오고 있어요')`, '미리보기 이미지');
  return responses.at(-1);
}
const markerPoints = (ui) => ui.ask(`[...document.querySelectorAll('.evidence-marker')].map((item) => { const r = item.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })`);

let record;
try {
  // 1) 큰 화면과 휴대폰 너비에서, 태환 화면이 그린 마커 중심을 화면 캡처의 픽셀과 비교한다.
  for (const [width, height] of [[1240, 1080], [390, 844]]) {
    const ui = await openUi(width, height);
    const response = await submit(ui, fixture('F1-memo.html'));
    await ui.ask(`document.querySelector('.evidence-image').scrollIntoView({ block: 'center' })`);
    const points = await markerPoints(ui);
    const { preview } = response.workflow;
    check('QA-1', `${width}px 화면: 마커 수가 관측한 문제 수와 같다`, points.length === 2 && preview.markers.length === 2, `${points.length}개`);
    // 마커가 색을 가리므로 잠시 숨기고 찍어 배너와 공지의 실제 위치를 픽셀에서 찾는다.
    await ui.ask(`document.querySelectorAll('.evidence-marker').forEach((item) => { item.style.visibility = 'hidden'; })`);
    const pixels = decodePng(await ui.shot());
    await ui.ask(`document.querySelectorAll('.evidence-marker').forEach((item) => { item.style.visibility = ''; })`);
    const banner = findColorBox(pixels, BANNER);
    const notice = findColorBox(pixels, NOTICE);
    const gap = Math.hypot(points[0].x - (banner.x + banner.width / 2), points[0].y - (banner.y + banner.height / 2));
    check('QA-1', `${width}px 화면: 1번 마커가 배너 그림의 가운데에 있다`, gap <= 2, `차이 ${gap.toFixed(1)}px`);
    const inside = points[1].x >= notice.x - 1 && points[1].x <= notice.x + notice.width + 1 && points[1].y >= notice.y - 1 && points[1].y <= notice.y + notice.height + 1;
    check('QA-1', `${width}px 화면: 2번 마커가 버튼을 덮은 공지 위에 있다`, inside, `마커 (${points[1].x.toFixed(0)}, ${points[1].y.toFixed(0)}) · 공지 ${JSON.stringify(notice)}`);

    if (width !== 1240) { writeFileSync(new URL('qa1-ui-390.png', evidence), await ui.shot()); continue; }

    // 2) 마커를 실제로 누르며 녹화한다. 주황 점은 누른 위치를 보이려고 녹화 스크립트가 덧붙인 것이다.
    const frames = [];
    const film = async (target) => {
      if (target) {
        const { x, y } = await ui.locate(target);
        await ui.ask(`(() => { let dot = document.getElementById('vg-dot'); if (!dot) { dot = document.createElement('div'); dot.id = 'vg-dot'; dot.style.cssText = 'position:fixed;width:18px;height:18px;border-radius:50%;border:3px solid #fff;background:#f59e0b;box-shadow:0 0 0 2px #92400e;pointer-events:none;z-index:9999;transform:translate(6px,6px)'; document.body.append(dot); } dot.style.left = '${x}px'; dot.style.top = '${y}px'; })()`);
      }
      frames.push(await ui.shot());
    };
    await ui.ask(`document.querySelector('.workflow-nav').scrollIntoView({ block: 'start' })`);
    await film();
    const findings = response.findings;
    for (const [index, line] of [[0, 36], [1, 40]]) {
      const marker = `document.querySelectorAll('.evidence-marker')[${index}]`;
      await film(marker);
      await ui.press(marker);
      await film();
      const detail = await ui.ask(`document.querySelector('.marker-detail').innerText`);
      const finding = findings.find((item) => item.findingId === preview.markers[index].findingId);
      check('I-1', `${index + 1}번 마커를 누르면 같은 번호의 ${finding.ruleId} 설명과 ${line}번째 줄이 나온다`,
        detail.includes(finding.findingId) && detail.includes(finding.explanation) && detail.includes(`${line}번째 줄`), finding.findingId.replace(response.inspectionId, '실행ID'));
      if (index === 1) writeFileSync(new URL('qa1-ui-marker.png', evidence), await ui.shot());
    }
    const jump = ui.button('코드에서 같은 문제 보기');
    await film(jump);
    await ui.press(jump);
    await film();
    check('I-1', '‘코드에서 같은 문제 보기’가 목록의 같은 문제로 이동한다', await ui.ask(`document.activeElement.dataset.findingId`) === preview.markers[1].findingId);
    writeFileSync(new URL('qa1-ui-click.png', evidence), makeApng(frames, 1300));
    check('I-1', '코드 결과·화면 근거·마커의 실행 ID가 같다', response.workflow.scanRunId === response.inspectionId && [...findings, ...preview.markers].every((item) => item.findingId.startsWith(`${response.inspectionId}:`)));

    await ui.press(ui.button('핵심 기능'));
    const listed = await ui.ask(`document.getElementById('features-body').innerText`);
    // PR #18은 버튼·화면·라우트만 받고 입력칸은 버린다. 입력칸이 나오는지는 아래에서 따로 기록한다.
    const listable = response.workflow.features.filter((item) => item.type !== 'input');
    check('QA-1', '관측한 버튼·화면·라우트가 핵심 기능 목록에 모두 나온다', listable.every((item) => listed.includes(item.label)), `${listable.length}개`);
    record = { 응답: response, 화면마커: points, 픽셀영역: { 배너: banner, 공지: notice } };
  }

  // 3) 거짓 마커 확인: 그리지 못한 화면과, 위치를 정할 수 없는 그림.
  const ui = await openUi(1240, 1080);
  const blank = await submit(ui, fixture('F3/04-blank-screen.html').replace('<div id="app">', '<img src="x.png" hidden><div id="app">'));
  check('QA-1', '화면을 그리지 못하면 마커 없이 실패 안내가 나온다', blank.findings.length === 1 && (await markerPoints(ui)).length === 0 && /만들지 못했어요/.test(await ui.ask(`document.getElementById('preview-body').innerText`)));
  const hidden = await submit(ui, fixture('F3/06-no-coordinates.html'));
  check('QA-1', '그림 문제 6개 중 화면에서 보이는 1개에만 마커가 생긴다', hidden.findings.length === 6 && (await markerPoints(ui)).length === 1, `문제 ${hidden.findings.length}개`);

  // 4) 사라진 핵심 기능이 통과로 보이지 않는지.
  await submit(ui, fixture('F1-memo-fixed.html'));
  await ui.press(ui.button('수정·재검사'));
  const rows = await ui.ask(`[...document.querySelectorAll('#review-body li')].map((item) => item.innerText.replace(/\\s+/g, ' ').trim())`);
  check('I-2', 'F2에서 없어진 메모 추가가 ‘사라짐’으로, 누르지 않은 전체 삭제가 ‘미확인’으로 나온다',
    ['메모 추가 사라짐', '전체 삭제 미확인', '순서 바꾸기 유지'].every((row) => rows.includes(row)), rows.join(' / '));
  const inputShown = rows.includes('새 메모 유지');
  record.입력칸판정이화면에나옴 = inputShown;
  console.log(`참고  입력칸 판정(새 메모)이 이 화면에 ${inputShown ? '나온다' : '나오지 않는다'}`);
  writeFileSync(new URL('qa3-ui-review.png', evidence), await ui.shot());
} finally {
  await browser.close();
  server.close();
}
writeFileSync(new URL('qa1-connect.json', evidence), `${JSON.stringify({
  설명: '연결 확인용 서버로 이은 결과. 제품 백엔드에는 아직 연결되지 않았다.',
  실행시각: new Date().toISOString(), 브라우저: browser.version, 태환화면: option('--source') || frontend, 확인: checks, ...record,
}, null, 2)}\n`);
const failed = checks.filter((item) => item.결과 === '실패').length;
console.log(`\n${checks.length}개 중 ${checks.length - failed}개 통과`);
process.exitCode = failed ? 1 : 0;
