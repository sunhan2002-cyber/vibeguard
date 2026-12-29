// I-4·I-5 · E1 아홉 가지 AI 실패를 만들어, 태환의 실제 화면이 제품 서버의 원인·재시도 여부를 그대로 알리는지 확인한다.
// 키 없음만 실제 상황이고, 나머지는 OpenAI 응답을 정해 둔 대역이다(product-stubs.mjs). OpenAI에는 요청하지 않는다.
//
// 사용: node docs/week-02/qa/tools/error-check.mjs --product <PR들을 합친 폴더> [--frontend <빌드한 화면 폴더>] [--source <커밋>]
import path from 'node:path';
import { launchBrowser } from '../../../../preview/browser.js';
import { fixture, option, save, startReport } from './common.mjs';
import { SECOND_PART } from './e1-cases.mjs';
import { openUi, passTo, serveUi, startProduct } from './ui-driver.mjs';

const { check, finish } = startReport();
const product = option('--product');
const f1 = fixture('F1-memo.html');
const longCode = `${f1}${'<!-- 두 구간으로 나뉘도록 채우는 줄 -->\n'.repeat(700)}<!-- ${SECOND_PART} -->\n`;

// 상황, 서버 코드, 다시 시도해도 되는지, OpenAI에 보내는 횟수(같은 요청의 자동 재시도 포함)
const CASES = [
  ['missing', '키 없음', 'OPENAI_KEY_MISSING', false, 0],
  ['invalid', '키 무효', 'OPENAI_KEY_INVALID', false, 1],
  ['quota', '잔액·할당량 부족', 'OPENAI_QUOTA_EXCEEDED', false, 1],
  ['rate', '일시 제한', 'OPENAI_TEMPORARY_RATE_LIMIT', true, 2],
  ['network', '연결 끊김', 'OPENAI_NETWORK_ERROR', true, 2],
  ['timeout', '시간 초과', 'OPENAI_TIMEOUT', true, 2],
  ['upstream', 'OpenAI 서버 오류(503)', 'OPENAI_UPSTREAM_ERROR', true, 2],
  ['malformed', '잘못된 응답', 'OPENAI_BAD_RESPONSE', false, 1],
];

const answers = [];
const server = await startProduct(product, { stubs: true });
const ui = await serveUi(option('--frontend') || path.join(product, 'frontend'), passTo(server.origin, (item) => answers.push(item)));
const browser = await launchBrowser({ flags: [] }); // 우리 화면을 여는 일반 브라우저라 통신을 끊지 않는다
const records = [];
try {
  const screen = await openUi(browser, ui.address, 1240, 1080);
  // 화면에서 AI 검사를 하고, 서버 응답과 사용자가 보는 것을 함께 적는다.
  const attempt = async (openai, code, press = () => screen.submit(code, 'ai')) => {
    await server.control({ openai, ...(openai !== 'missing' && { env: { OPENAI_API_KEY: 'synthetic' } }) });
    const known = answers.length;
    await press();
    await screen.until(`!document.getElementById('submit').disabled`, '검사 완료');
    const answer = answers.slice(known).find((item) => item.pathname === '/api/ai/inspections');
    const calls = (await server.control()).length;
    const shown = await screen.ask(`(() => { const box = document.getElementById('result'); return {
      제목: box.querySelector('h2')?.textContent, 안내: box.querySelector('[role=alert]')?.textContent ?? '', 다시시도: Boolean(box.querySelector('#retry')), 전체: box.innerText }; })()`);
    return { answer, calls, shown };
  };

  for (const [openai, what, code, retryable, wantedCalls] of CASES) {
    const 방법 = openai === 'missing' ? '실제' : '대역';
    const { answer, calls, shown } = await attempt(openai, f1);
    const stored = await (await fetch(`${server.origin}/api/scan-runs/${answer.inspectionId}`)).json();
    records.push({ 상황: what, HTTP: answer.http, 코드: answer.error.code, 서버의재시도가능: answer.error.retryable, OpenAI요청: calls, 화면제목: shown.제목, 화면안내: shown.안내, 다시시도버튼: shown.다시시도 });
    check('I-4', `${what}: 서버가 원인과 재시도 여부를 구분해 답하고, 같은 실행 ID로 실패를 저장한다`,
      answer.error.code === code && answer.error.retryable === retryable && calls === wantedCalls && stored.status === 'failed' && stored.errorCode === code, `${answer.http} ${answer.error.code}, OpenAI 요청 ${calls}번`, { 방법, 담당: '원광' });
    if (openai === 'network') save('qa5-e1-network.png', await screen.shot(`document.getElementById('result')`));
  }
  const generic = '서버가 요청을 처리하지 못했어요';
  for (const { 상황, 화면안내, 다시시도버튼, 서버의재시도가능 } of records) {
    const pass = 화면안내 && !화면안내.includes(generic) && records.filter((item) => item.화면안내 === 화면안내).length === 1 && 다시시도버튼 === 서버의재시도가능;
    check('I-4', `${상황}: 화면이 원인에 맞는 안내를 하고, 다시 해도 될 때만 ‘다시 시도’를 보인다`, Boolean(pass),
      `${화면안내} · 버튼 ${다시시도버튼 ? '있음' : '없음'}(서버: ${서버의재시도가능 ? '가능' : '불가'})`, { 방법: 상황 === '키 없음' ? '실제' : '대역', 담당: '태환' });
  }
  check('I-4', '실패한 검사는 문제 없음이나 결과 파일로 이어지지 않는다', records.every((item) => !/문제 없음|발견 항목 0개/.test(item.화면제목)) && await screen.ask(`!document.querySelector('#delivery-body a[href]')`), '', { 방법: '대역' });

  const failed = await attempt('rate', f1);
  const again = await attempt('ok', f1, () => screen.press(`document.getElementById('retry')`));
  const rules = [...new Set(again.answer.findings?.map((item) => item.ruleId))].sort();
  check('I-4', '일시 제한 뒤 ‘다시 시도’를 누르면 새 검사가 끝난다', failed.shown.다시시도 && again.answer.status === 'completed' && again.shown.제목 === `문제 ${again.answer.findings.length}개 발견`, again.shown.제목, { 방법: '대역', 담당: '태환' });
  check('I-5', '1주차 A01과 AI 제안이 화면 문제와 함께 나온다', rules.join() === 'A01,AI01,SCR01' && /AI 제안 1개/.test(again.shown.전체) && /36번째 줄/.test(again.shown.전체), rules.join(', '), { 방법: '대역' });

  const part = await attempt('part', longCode);
  records.push({ 상황: '구간 일부 실패', HTTP: part.answer.http, 코드: part.answer.parts?.find((item) => item.status === 'failed')?.reason, 서버의재시도가능: part.answer.parts?.find((item) => item.status === 'failed')?.retryable ?? null, OpenAI요청: part.calls, 화면제목: part.shown.제목, 화면안내: part.shown.전체.split('\n').find((line) => line.includes('확인하지 못한')) ?? '', 다시시도버튼: part.shown.다시시도 });
  check('I-4', '구간 일부 실패: 살펴본 구간의 결과를 남기고 일부만 끝났다고 알린다',
    part.answer.status === 'partial' && part.answer.aiCoverage.analyzedParts === 1 && part.answer.aiCoverage.totalParts === 2 && /일부 검사만 완료/.test(part.shown.제목) && !/문제 없음/.test(part.shown.전체), `${part.answer.aiCoverage?.analyzedParts}/${part.answer.aiCoverage?.totalParts}구간 · ${part.shown.제목}`, { 방법: '대역', 담당: '원광·태환' });
} finally {
  await browser.close();
  ui.close();
  await server.stop();
}
finish('qa5-errors.json', { 설명: '제품 서버와 태환 화면을 잇고 AI 실패를 주입한 결과. 키 없음만 실제 상황이고 나머지는 OpenAI 응답을 대역으로 정했다.', 브라우저: browser.version }, { 상황별: records });
