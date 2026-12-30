// QA-1~QA-3·I-1·I-2 · 태환의 실제 화면에 나온 마커·문제·실행 ID·기능 목록이 실제 관측과 맞는지 대조한다.
//
// 제품 서버:   node docs/week-02/qa/tools/connect-check.mjs --product <제품 폴더> [--frontend <빌드한 화면 폴더>]
// 확인용 서버: node docs/week-02/qa/tools/connect-check.mjs --frontend <태환 화면 폴더>
//   제품 화면은 직접 고친 코드(F1 수정본 → F2)의 비교를 아직 요청하지 않는다. 그 판정이 어떻게 보이는지는 확인용 서버가 대신 보내 본다. 제품 서버가 아니므로 결과 파일도 따로 남긴다.
// --source <글>에 시험한 커밋을 적는다. 폴더를 꺼내는 방법은 docs/week-02/qa/README.md에 있다.
// 종료 코드: 0 모두 통과 · 1 실패 있음 · 2 실패는 없지만 대조하지 못한 것이 있음
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { inspect } from '../../../../backend/inspection.js';
import { launchBrowser } from '../../../../preview/browser.js';
import { startCanary } from '../../../../preview/canary.js';
import { decodePng, findColorBox } from '../../../../preview/png.js';
import { compareFeatures, previewCode } from '../../../../preview/preview.js';
import { makeApng } from './apng.mjs';
import { bigPage } from './big-page.mjs';
import { fixture, option, same, save, startReport, toLf } from './common.mjs';
import { openUi, passTo, readBody, serveUi, startProduct, wait, whereKept } from './ui-driver.mjs';

const product = option('--product');
const frontend = option('--frontend') || path.join(product || '.', 'frontend');
const { check, notCompared, finish } = startReport();
const FE = '태환';

// ---- 확인용 서버. --product가 없을 때만 쓴다 ----
const answers = [];
const images = new Map();
async function answerInstead(request, response, pathname) {
  const json = (value) => response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
  if (pathname === '/api/ai/status') return json({ configured: false });
  if (images.has(pathname)) return response.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }).end(images.get(pathname));
  if (pathname !== '/api/inspections') return response.writeHead(404).end();
  const { code } = JSON.parse((await readBody(request)).toString('utf8'));
  const run = inspect(code);
  const imageUrl = `/api/previews/${run.inspectionId}.png`;
  const preview = await previewCode({ code, scanRunId: run.inspectionId, findings: run.findings, imageUrl });
  if (preview.image) images.set(imageUrl, preview.image);
  const answer = {
    ...run,
    status: preview.status === 'completed' ? run.status : 'partial',
    findings: [...run.findings, ...preview.findings],
    appliedRules: [...run.appliedRules, ...preview.appliedRules],
    skippedRules: [...run.skippedRules, ...preview.skippedRules],
    workflow: preview.workflow,
  };
  if (toLf(code) === fixture('F1-memo-fixed.html')) {
    const after = await previewCode({ code: fixture('F2-memo-lost-button.html'), scanRunId: randomUUID() });
    answer.workflow.verification = { beforeScanRunId: run.inspectionId, afterScanRunId: after.scanRunId, features: compareFeatures(preview, after).features };
  }
  answers.push({ method: 'POST', pathname, http: 200, ...answer });
  return json(answer);
}

const server = product ? await startProduct(product) : null;
const ui = await serveUi(frontend, server ? passTo(server.origin, (answer) => answers.push(answer)) : answerInstead);
const browser = await launchBrowser({ flags: [] }); // 우리 화면을 여는 일반 브라우저라 통신을 끊지 않는다
const canary = await startCanary();

// 화면에서 코드를 검사하고 '화면 미리보기'까지 연 뒤, 서버의 응답과 화면에 보이는 것을 함께 돌려준다.
async function inspectOnScreen(screen, code) {
  const known = answers.length;
  const startedAt = Date.now();
  await screen.submit(code);
  const ms = Date.now() - startedAt;
  const answer = answers.slice(known).find((item) => item.pathname === '/api/inspections');
  const result = await screen.textOf('result');
  if (!answer) throw new Error(`검사 응답을 받지 못했다(${ms}ms). 화면 안내: ${result.replace(/\s+/g, ' ')}`);
  await screen.press(screen.button('화면 미리보기'));
  await screen.until(`!document.getElementById('preview-body').textContent.includes('불러오고 있어요')`, '미리보기 이미지');
  const points = await screen.ask(`[...document.querySelectorAll('.evidence-marker')].map((item) => { const r = item.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })`);
  return { answer, ms, result, points, preview: answer.workflow?.preview ?? {}, previewText: await screen.textOf('preview-body') };
}
const marker = (index) => `document.querySelectorAll('.evidence-marker')[${index}]`;
const CLOSE = `document.querySelector('.annotation-close')`;
const BANNER = [0x0f, 0x76, 0x6e];
const NOTICE = [0xc2, 0x41, 0x0c];
const EXPECTED = [{ ruleId: 'A01', line: 36 }, { ruleId: 'SCR01', line: 40 }];
const positions = {};
let firstAnswer;

// 1) F1을 큰 화면과 휴대폰 너비에서 검사해, 마커의 위치·설명·줄·실행 ID를 대조한다.
async function checkMarkers(width, height) {
  const screen = await openUi(browser, ui.address, width, height);
  const { answer, result, preview, points } = await inspectOnScreen(screen, fixture('F1-memo.html'));
  firstAnswer ??= answer;
  check('QA-1', `${width}px: 마커 2개가 나온다`, points.length === 2 && preview.markers?.length === 2, `${points.length}개`);
  if (points.length !== 2) return notCompared('QA-1', `${width}px: 마커의 위치와 설명`, '마커가 나오지 않았다');
  await screen.ask(`document.querySelector('.evidence-image').scrollIntoView({ block: 'center' })`);
  const at = await screen.ask(`[0, 1].map((index) => { const r = document.querySelectorAll('.evidence-marker')[index].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })`);
  // 마커가 색을 가리므로 잠시 숨기고 찍어, 배너와 공지의 실제 위치를 픽셀에서 따로 찾는다. 두 색은 이 화면에서 하나뿐이다.
  const hide = (value) => screen.ask(`document.querySelectorAll('.evidence-marker').forEach((item) => { item.style.visibility = '${value}'; })`);
  await hide('hidden');
  const pixels = decodePng(await screen.shot());
  await hide('');
  const [banner, notice] = [BANNER, NOTICE].map((color) => findColorBox(pixels, color));
  const gap = Math.hypot(at[0].x - (banner.x + banner.width / 2), at[0].y - (banner.y + banner.height / 2));
  check('QA-1', `${width}px: 1번 마커가 배너 그림의 가운데에 있다`, gap <= 2, `차이 ${gap.toFixed(1)}px`);
  const inside = at[1].x >= notice.x - 1 && at[1].x <= notice.x + notice.width + 1 && at[1].y >= notice.y - 1 && at[1].y <= notice.y + notice.height + 1;
  check('QA-1', `${width}px: 2번 마커가 ‘순서 바꾸기’를 가린 공지 위에 있다`, inside, `마커 (${at[1].x.toFixed(0)}, ${at[1].y.toFixed(0)}) · 공지 ${JSON.stringify(notice)}`);
  positions[`${width}px`] = { 화면의마커: at, 배너영역: banner, 공지영역: notice, 원본이미지: { width: preview.width, height: preview.height }, 응답의마커: preview.markers };

  // 제품 서버로 돌릴 때만 누르는 과정을 녹화한다. 주황 점은 누른 위치를 보이려고 이 도구가 덧붙인 것이다.
  const frames = [];
  const filming = server && width === 1240;
  const film = async (target) => {
    if (!filming) return;
    if (target) {
      const { x, y } = await screen.locate(target);
      await screen.ask(`(() => { let dot = document.getElementById('vg-dot'); if (!dot) { dot = document.createElement('div'); dot.id = 'vg-dot'; dot.style.cssText = 'position:fixed;width:18px;height:18px;border-radius:50%;border:3px solid #fff;background:#f59e0b;box-shadow:0 0 0 2px #92400e;pointer-events:none;z-index:9999;transform:translate(6px,6px)'; document.body.append(dot); } dot.style.left = '${x}px'; dot.style.top = '${y}px'; })()`);
    }
    frames.push(await screen.shot());
  };
  await screen.ask(`document.querySelector('.workflow-nav').scrollIntoView({ block: 'start' })`);
  await film();
  for (const [index, { ruleId, line }] of EXPECTED.entries()) {
    if (index) {
      // 앞 문제의 설명 창이 다음 마커를 덮으면 사용자는 그 문제가 있는 줄도 모른다. 실패로 적고, 창을 닫은 뒤 이어서 확인한다.
      const { x, y } = await screen.locate(marker(index));
      const free = await screen.ask(`document.elementFromPoint(${x}, ${y}) === ${marker(index)}`);
      check('I-1', `${width}px: ${index}번 설명을 연 채로 ${index + 1}번 마커를 누를 수 있다`, free, free ? '' : '설명 창이 마커를 덮는다. ×를 눌러 닫아야 보인다', { 담당: FE });
      if (!free) {
        if (server) save(`qa1-marker-covered-${width}.png`, await screen.shot());
        await film(CLOSE);
        await screen.press(CLOSE);
      }
    }
    await film(marker(index));
    await screen.press(marker(index));
    await film();
    const detail = await screen.ask(`document.querySelector('.image-annotation')?.innerText ?? ''`);
    const finding = answer.findings.find((item) => item.findingId === preview.markers[index].findingId);
    check('I-1', `${width}px: ${index + 1}번 마커를 누르면 ${ruleId} 설명과 ${line}번째 줄이 나온다`,
      finding.ruleId === ruleId && detail.includes(finding.findingId) && detail.includes(finding.explanation) && detail.includes(`${line}번째 줄`), finding.findingId.replace(answer.inspectionId, '실행ID'));
  }
  await screen.ask(`document.getElementById('vg-dot')?.remove()`);
  if (server) save(`qa1-product-${width}.png`, await screen.shot());
  const jump = screen.button('코드 문제도 보기');
  await film(jump);
  await screen.press(jump);
  await film();
  check('I-1', `${width}px: ‘코드 문제도 보기’가 목록의 같은 문제로 이동한다`, await screen.ask(`document.activeElement.dataset.findingId`) === preview.markers[1].findingId);
  check('I-1', `${width}px: 화면에 적힌 실행 ID가 응답·문제·마커의 실행 ID와 같다`,
    result.includes(`실행 ID: ${answer.inspectionId}`) && answer.workflow.scanRunId === answer.inspectionId && [...answer.findings, ...preview.markers].every((item) => item.findingId.startsWith(`${answer.inspectionId}:`)));
  if (filming) save('qa1-product-click.png', makeApng(frames, 1300));

  if (server) {
    const stored = await (await fetch(`${server.origin}/api/scan-runs/${answer.inspectionId}`)).json();
    const lines = (findings) => findings.map((item) => [item.findingId, item.location.line]).sort();
    const spots = (markers) => markers.map((item) => [item.findingId, item.x, item.y, item.evidence]).sort();
    check('I-1', `${width}px: 저장된 기록을 다시 조회해도 실행 ID·문제·마커 좌표가 같다`,
      answer.stored === true && stored.scanRunId === answer.inspectionId && same(lines(stored.findings), lines(answer.findings)) && same(spots(stored.workflow.preview.markers), spots(preview.markers)));
  }
  if (width === 1240) await checkFeatureList(screen, answer);
}

// 2) 관측한 기능이 화면의 목록에 빠짐없이 나오는지. 입력칸이 빠지면 사라져도 아무도 모르므로 실패로 센다.
async function checkFeatureList(screen, { workflow: { features } }) {
  await screen.press(screen.button('핵심 기능'));
  const listed = await screen.ask(`[...document.querySelectorAll('#features-body li strong')].map((item) => item.textContent)`);
  const missing = features.filter((item) => !listed.includes(item.label));
  check('I-2', `관측한 기능 ${features.length}개가 ‘핵심 기능’ 목록에 모두 나온다`, !missing.length, missing.length ? `빠짐: ${missing.map((item) => `${item.label}(${item.type})`).join(', ')}` : listed.join(', '), { 담당: FE });
  const clear = features.find((item) => item.featureId === 'button:#clear-memo');
  check('I-2', '위험한 ‘전체 삭제’는 누르지 않고 미확인으로 둔다', clear?.status === 'skipped' && clear.reason === 'RISKY_ACTION', clear?.reason);
}

// 3) 거짓 마커가 생기거나 바깥으로 나가면 안 되는 입력.
async function checkEdgeCases() {
  const screen = await openUi(browser, ui.address, 1240, 1080);
  const sent = answers.length;
  await screen.submit(fixture('F3/03-blank-input.txt'));
  check('QA-2', '빈 입력: 검사를 보내지 않고 안내한다', answers.length === sent && /먼저 붙여넣어/.test(await screen.textOf('code-hint')));

  const failedNotice = /화면 미리보기를 만들지 못했어요/;
  const blank = await inspectOnScreen(screen, fixture('F3/04-blank-screen.html').replace('<div id="app">', '<img src="x.png" hidden><div id="app">'));
  check('QA-2', '빈 화면: 마커 없이 실패를 알리고, 코드 검사에서 찾은 문제는 남는다',
    blank.points.length === 0 && failedNotice.test(blank.previewText) && blank.answer.status === 'partial' && blank.answer.findings.length === 1 && blank.result.includes('A01'), `${blank.answer.status} · ${blank.preview.reason}`);

  const broken = await inspectOnScreen(screen, fixture('F3/14-broken-addresses.html'));
  check('QA-2', '깨진 주소: 서버가 죽지 않고, 코드 검사에서 찾은 문제와 마커가 함께 나온다',
    broken.answer.findings.some((item) => item.ruleId === 'A01') && broken.result.includes('A01') && broken.points.length === 1, `${broken.answer.status} · 마커 ${broken.points.length}개`);
  if (server) {
    // 깨진 그림을 빼야 끝까지 확인한 검사가 되고, 그래야 기능 목록이 DB에 저장된다.
    const links = await inspectOnScreen(screen, fixture('F3/14-broken-addresses.html').replace(/<img[^>]*>/, ''));
    const kept = await whereKept(['not-a-real-secret', 'nobody@example.invalid'], server, links.answer, links.result + links.previewText);
    check('QA-2', '링크 주소에 붙은 비밀값과 메일 주소를 빼고 기능 목록을 저장한다 (응답·기록·DB 파일·서버 로그·화면)',
      links.answer.workflow.featureListVersion === 1 && kept.length === 0, kept.length ? `남은 곳: ${kept.join(', ')}` : `목록 버전 ${links.answer.workflow.featureListVersion}`);
  }
  const restless = await inspectOnScreen(screen, fixture('F3/15-self-refresh.html'));
  check('QA-2', '스스로 새로 열리는 화면: 검사가 실패하지 않고 미리보기까지 나온다', restless.preview.status === 'ready' && /원본 이미지/.test(restless.previewText), `${restless.answer.status} · ${restless.preview.status}`);

  const hidden = await inspectOnScreen(screen, fixture('F3/06-no-coordinates.html'));
  check('QA-2', '좌표 없음: 그림 문제 6개 중 화면에서 보이는 1개에만 마커가 생긴다', hidden.answer.findings.length === 6 && hidden.points.length === 1, `문제 ${hidden.answer.findings.length}개 · 마커 ${hidden.points.length}개`);

  const endless = await inspectOnScreen(screen, fixture('F3/09-endless-loop.html'));
  check('QA-2', '긴 실행(열자마자 끝나지 않음): 15초 안에 실패를 알리고 마커가 없다',
    endless.points.length === 0 && failedNotice.test(endless.previewText) && endless.answer.status === 'partial' && endless.ms < 15_000, `${endless.preview.reason} · ${endless.ms}ms`);

  const outcomes = ({ answer }) => Object.fromEntries((answer.workflow?.features ?? []).map((item) => [item.featureId, item.reason || item.status]));
  const stuck = await inspectOnScreen(screen, fixture('F3/10-loop-on-click.html'));
  const outcome = outcomes(stuck);
  check('QA-2', '긴 실행(누르면 멈춤): 일부만 확인했다고 알리고, 멈춘 버튼을 확인됨으로 보이지 않는다',
    stuck.answer.status === 'partial' && stuck.previewText.includes('일부 검사만 완료') && outcome['button:#calculate'] === 'NOT_RESPONDING' && outcome['button:#show-help'] === 'verified', JSON.stringify(outcome));

  const large = await inspectOnScreen(screen, bigPage(998_972));
  check('QA-2', '큰 입력 998,972바이트: 15초 안에 끝까지 보고 #count 버튼도 확인한다',
    outcomes(large)['button:#count'] === 'verified' && /원본 이미지/.test(large.previewText) && large.ms < 15_000, `${large.answer.status} · ${large.ms}ms`);
  const over = await inspectOnScreen(screen, bigPage(1_099_996));
  check('QA-2', '한도를 넘는 1,099,996바이트: 화면을 열지 않고, 크기 때문에 확인하지 못했다고 알리며 마커가 없다',
    over.points.length === 0 && over.preview.reason === 'INPUT_TOO_LARGE' && failedNotice.test(over.previewText) && /SCR01 — 코드가 100만 바이트/.test(over.result) && !over.result.includes('문제 없음'), `${over.answer.status} · ${over.preview.reason}`);

  const outside = await inspectOnScreen(screen, fixture('F3/08-external-requests.html').replaceAll('127.0.0.1:5390', `127.0.0.1:${canary.port}`));
  await wait(1000);
  const reached = canary.close();
  check('QA-2', '외부 요청: 감시 서버에 하나도 닿지 않고, 일부만 확인했다고 알린다', same(reached, {}) && outside.answer.status === 'partial' && outside.points.length === (outside.preview.markers ?? []).length, `닿은 연결 ${JSON.stringify(reached)}`);
}

// 4) 직접 고친 코드의 전후 비교. 제품 화면은 아직 요청하지 않아(flow-check.mjs가 본다), 네 가지 판정의 표시는 확인용 서버로만 대조한다.
async function checkReview() {
  const screen = await openUi(browser, ui.address, 1240, 1080);
  const { answer } = await inspectOnScreen(screen, fixture('F1-memo-fixed.html'));
  await screen.press(screen.button('수정·재검사'));
  const rows = await screen.ask(`[...document.querySelectorAll('#review-body li')].map((item) => item.innerText.replace(/\\s+/g, ' ').trim())`);
  if (server) {
    check('I-2', '비교하지 않은 검사는 그렇게 알리고 기능을 모두 미확인으로 둔다',
      !answer.workflow.verification && /결과가 아직 없어요/.test(await screen.textOf('review-body')) && rows.length > 0 && rows.every((row) => row.endsWith('미확인')), `미확인 ${rows.length}개`, { 담당: FE });
    return;
  }
  if (!answer.workflow.verification) return notCompared('I-2', 'F1 수정본 → F2 비교가 화면에 나온다', '확인용 서버가 F1 수정본을 알아보지 못했다. 예제가 바뀌었는지 확인한다');
  const shows = (what, row) => check('I-2', what, rows.includes(row), rows.includes(row) ? row : `화면의 목록: ${rows.join(' / ')}`, { 담당: FE });
  shows('F2에서 없어진 메모 추가가 ‘사라짐’으로 나온다', '메모 추가 사라짐');
  shows('누르지 않은 전체 삭제가 ‘미확인’으로 나온다', '전체 삭제 미확인');
  shows('그대로인 순서 바꾸기가 ‘유지’로 나온다', '순서 바꾸기 유지');
  shows('그대로인 새 메모 입력칸이 ‘유지’로 나온다', '새 메모 유지');
  save('qa3-ui-review.png', await screen.shot());
}

try {
  await checkMarkers(1240, 1080);
  await checkMarkers(390, 844);
  await checkEdgeCases();
  await checkReview();
} finally {
  await browser.close();
  ui.close();
  await server?.stop();
}
finish(server ? 'qa1-product.json' : 'qa1-connect.json', {
  설명: server ? '제품 서버(backend/server.js)와 태환 화면을 이은 결과.' : '연결 확인용 서버로 이은 결과. 제품 서버의 결과가 아니다.',
  브라우저: browser.version,
}, { 좌표: positions, F1응답: firstAnswer });
