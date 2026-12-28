// I-5 · 1주차 시나리오를 합친 제품의 실제 화면에서 다시 검사한다. 기대값은 docs/week-01/qa-matrix.md §4다.
// 1주차에는 제품이 없어 실행하지 못했다. 구현된 코드 규칙은 A01뿐이라 그 규칙의 기대값만 본다. Q-C09(재검사)는 delivery-check.mjs가 본다.
//
// 사용: node docs/week-02/qa/tools/regression-check.mjs --product <PR들을 합친 폴더> [--frontend <빌드한 화면 폴더>] [--source <커밋>]
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchBrowser } from '../../../../preview/browser.js';
import { option, same, startReport, toLf } from './common.mjs';
import { openUi, passTo, serveUi, startProduct } from './ui-driver.mjs';

const { check, finish } = startReport();
const example = (name) => readFileSync(new URL(`../../../week-01/qa/fixtures/code/${name}`, import.meta.url));
const text = (name) => toLf(example(name).toString('utf8'));

const product = option('--product');
const answers = [];
const server = await startProduct(product);
const ui = await serveUi(option('--frontend') || path.join(product, 'frontend'), passTo(server.origin, (item) => answers.push(item)));
const browser = await launchBrowser({ flags: [] }); // 우리 화면을 여는 일반 브라우저라 통신을 끊지 않는다
const records = [];
const sized = {};
let stopped = false;
try {
  const screen = await openUi(browser, ui.address, 1240, 1080);
  const inspectOnScreen = async (name, code = text(name)) => {
    const known = answers.length;
    await screen.submit(code);
    const answer = answers.slice(known).find((item) => item.pathname === '/api/inspections');
    const shown = { 제목: await screen.ask(`document.querySelector('#result h2')?.textContent ?? ''`), 글: await screen.textOf('result') };
    records.push({ 예제: name, 상태: answer?.status ?? null, 적용한규칙: answer?.appliedRules ?? [], 문제: (answer?.findings ?? []).map((item) => `${item.ruleId} ${item.location.line}행`), 화면제목: shown.제목 });
    return { answer, shown, lines: (answer?.findings ?? []).filter((item) => item.ruleId === 'A01').map((item) => item.location.line) };
  };

  const found = await inspectOnScreen('C01-has-issues.html');
  const [finding] = found.answer.findings;
  check('I-5', 'Q-C01 문제 있는 코드: A01을 9번째 줄에서 찾아 번호·위치·설명을 화면에 보인다', same(found.lines, [9]) && [finding.findingId, 'A01', '9번째 줄', finding.explanation].every((item) => found.shown.글.includes(item)), found.shown.제목);
  const again = await inspectOnScreen('C01-has-issues.html');
  check('I-5', 'Q-C10 같은 코드를 다시 검사하면 실행 ID만 다르고 찾은 문제는 같다', again.answer.inspectionId !== found.answer.inspectionId && same(again.lines, found.lines));
  const clean = await inspectOnScreen('C02-clean.html');
  // 두 예제는 없는 그림 파일을 불러 화면을 일부만 확인한다. 그래서 2주차부터는 '문제 없음'이 아니라 일부 완료가 맞다.
  check('I-5', 'Q-C02 문제 없는 코드: 발견 0개이고 실행한 규칙과 확인하지 못한 범위를 함께 보인다', clean.answer.findings.length === 0 && clean.answer.appliedRules.includes('A01') && /실행한 규칙 1개\s+A01/.test(clean.shown.글) && clean.shown.글.includes('SCR01 —'), clean.shown.제목);
  const python = await inspectOnScreen('C04-not-applicable.py');
  check('I-5', 'Q-C03 규칙이 맞지 않는 파이썬: 문제 없음·통과로 표시하지 않고 확인하지 않았다고 알린다',
    python.answer.appliedRules.length === 0 && !/문제 없음|통과|\d+점/.test(python.shown.글), `${python.answer.status} · ${python.shown.제목}`);
  const renamed = await inspectOnScreen('C08-html-in-txt.txt');
  check('I-5', 'Q-C04 확장자가 .txt여도 내용이 HTML이면 A01을 4번째 줄에서 찾는다', same(renamed.lines, [4]), renamed.shown.제목);
  const sent = answers.length;
  for (const name of ['C05-empty.txt', 'C06-whitespace-only.txt']) await screen.submit(text(name));
  check('I-5', 'Q-C05·C06 빈 입력과 공백: 요청을 보내지 않고 안내한다', answers.length === sent && /먼저 붙여넣어/.test(await screen.textOf('code-hint')));

  const unreadable = await fetch(`${server.origin}/api/inspections`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: Buffer.concat([Buffer.from('{"code":"'), example('C07-unreadable.bin'), Buffer.from('"}')]) });
  const { error } = await unreadable.json();
  check('I-5', 'Q-C07 읽을 수 없는 입력: 문제 없음이 아니라 읽을 수 없다고 답한다', unreadable.status === 400 && error.code === 'UNREADABLE_INPUT', `${unreadable.status} ${error.code}`);

  // 서버 한도는 요청 전체의 바이트 수다. 도구의 중계가 끼지 않게, 서버 주소에서 연 탭이 서버로 바로 보낸다.
  const { MAX_BYTES } = await import(pathToFileURL(path.resolve(product, 'backend/inspection.js')));
  const direct = await openUi(browser, `${server.origin}/api/ai/status`, 800, 600, `document.readyState === 'complete'`);
  for (const bytes of [MAX_BYTES, MAX_BYTES + 1, MAX_BYTES * 2]) {
    sized[bytes] = await direct.ask(`Promise.all([1, 2, 3].map(() => fetch('/api/inspections', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(3000),
      body: JSON.stringify({ code: 'x'.repeat(${bytes - Buffer.byteLength(JSON.stringify({ code: '' }))}) }),
    }).then(async (answer) => answer.status + ' ' + ((await answer.json()).error?.code ?? '검사함'), () => '답 없음')))`);
  }
  check('I-5', 'Q-C08 서버 한도를 넘는 요청: 1바이트를 넘든 두 배든 크기 때문이라고 답한다',
    Object.entries(sized).every(([bytes, seen]) => seen.every((item) => item === (Number(bytes) > MAX_BYTES ? '413 INPUT_TOO_LARGE' : '200 검사함'))),
    Object.entries(sized).map(([bytes, seen]) => `${Number(bytes).toLocaleString()}바이트: ${seen.join(', ')}`).join(' · '), { 담당: '원광' });

  const secret = await inspectOnScreen('C10-log-canary.js');
  const inDatabase = (mark) => readdirSync(server.data).some((name) => readFileSync(path.join(server.data, name)).includes(mark));
  const places = { 응답: JSON.stringify(secret.answer), '저장된 기록': await (await fetch(`${server.origin}/api/scan-runs/${secret.answer.inspectionId}`)).text(), '서버 로그': server.log(), 화면: secret.shown.글 };
  const leaks = ['VGQA_RAW_7F3A', 'VGQASECRET9C1D'].flatMap((mark) => [...Object.keys(places).filter((place) => places[place].includes(mark)), ...(inDatabase(mark) ? ['DB 파일'] : [])]);
  check('I-5', 'Q-C12 원문과 가짜 비밀값이 응답·저장된 기록·DB 파일·서버 로그·화면 어디에도 없다', leaks.length === 0, leaks.length ? `남은 곳: ${leaks.join(', ')}` : '');

  await server.stop();
  stopped = true;
  const offline = await inspectOnScreen('C01-has-issues.html');
  check('I-5', 'Q-C11 서버가 꺼져 있으면 오류로 알리고, 앞 결과나 문제 없음을 보이지 않는다', !offline.answer && !/문제 없음|개 발견/.test(offline.shown.글), offline.shown.제목);
} finally {
  await browser.close();
  ui.close();
  if (!stopped) await server.stop();
}
finish('qa5-regression.json', { 설명: '1주차 예제를 합친 제품의 화면과 서버에서 다시 검사한 결과. AI는 부르지 않았다.', 브라우저: browser.version }, { 예제별: records, 크기별응답: sized });
