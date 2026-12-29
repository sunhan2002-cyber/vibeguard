// QA-추가-1 · 1,000,000바이트 경계의 큰 입력을 여러 번 열어, 화면 열기·클릭 시간과 멈춘 단계를 기록한다.
// 시간 제한과 기대 결과는 제품 기본값 그대로다. 이 도구는 제한을 바꾸지 않는다.
//
// 사용: node docs/week-02/qa/tools/size-check.mjs            경계 크기 다섯 가지를 반복 측정한다 (약 1분)
//       node docs/week-02/qa/tools/size-check.mjs --cause    고치기 전의 실패를 다시 만들어 고친 뒤와 비교한다 (약 2분, Windows 전용)
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { launchBrowser, NETWORK_OFF_FLAGS } from '../../../../preview/browser.js';
import { DEFAULT_LIMITS, MAX_CODE_BYTES, previewCode } from '../../../../preview/preview.js';
import { accessibilityIsOn, readWindowsOf } from '../../../../preview/screen-reader.js';
import { bigPage } from './big-page.mjs';

const evidence = new URL('../evidence/', import.meta.url);
mkdirSync(evidence, { recursive: true });
const checks = [];
const record = (outcome, what, detail) => {
  checks.push({ 확인: what, 결과: outcome, 값: detail });
  console.log(`${outcome}  ${what}${detail ? ` — ${detail}` : ''}`);
};
const check = (what, pass, detail = '') => record(pass ? '통과' : '실패', what, detail);
const range = (values) => {
  const sorted = values.filter((value) => value != null).sort((a, b) => a - b);
  return sorted.length ? { 중앙값: sorted[Math.floor(sorted.length / 2)], 최대: sorted.at(-1) } : null;
};
const show = (value) => (value ? `${value.중앙값}/${value.최대}ms` : '없음');

async function open(bytes, options) {
  const { status, reason, workflow, observation } = await previewCode({ code: bigPage(bytes), scanRunId: 'size-check', ...options });
  const count = workflow.features.find((item) => item.featureId === 'button:#count');
  const [first, button] = ['first', 'button:#count'].map((target) => observation.timings.find((item) => item.target === target));
  const stopped = observation.timings.find((item) => item.failedStep);
  return {
    입력바이트: bytes, 상태: status, 이유: reason, 'button:#count': count ? count.reason || count.status : null,
    전체ms: observation.durationMs, 브라우저시작ms: observation.browser?.startMs ?? null,
    첫화면열기ms: first?.loadMs ?? null, 다시열기ms: button?.loadMs ?? null, 클릭ms: button?.clickMs ?? null,
    멈춘단계: stopped ? `${stopped.target === 'first' ? '첫 화면' : stopped.target}의 ${stopped.failedStep}` : null,
    단계: observation.timings,
  };
}
const opened = (run) => run.상태 === 'completed' && run['button:#count'] === 'verified';
const refused = (run) => run.상태 === 'failed' && run.이유 === 'INPUT_TOO_LARGE';
const outcome = (run) => (opened(run) ? '완료' : [run.상태, run.이유 ?? run['button:#count'], run.멈춘단계].filter(Boolean).join(' · '));
function summarize(runs) {
  const outcomes = {};
  for (const run of runs) outcomes[outcome(run)] = (outcomes[outcome(run)] || 0) + 1;
  return {
    결과: outcomes, 전체: range(runs.map((run) => run.전체ms)),
    화면열기: range(runs.flatMap((run) => [run.첫화면열기ms, run.다시열기ms])), 클릭: range(runs.map((run) => run.클릭ms)),
  };
}
const line = ({ 결과, 전체, 화면열기, 클릭 }) => `${Object.entries(결과).map(([name, times]) => `${name} ${times}번`).join(', ')} · 전체 ${show(전체)} · 화면 열기 ${show(화면열기)} · 클릭 ${show(클릭)}`;

const about = {
  실행시각: new Date().toISOString(), 환경: { 운영체제: `${os.type()} ${os.release()}`, CPU: os.cpus()[0].model.trim(), 스레드: os.cpus().length, 메모리GB: Math.round(os.totalmem() / 2 ** 30), Node: process.version },
  제한: { 입력바이트: MAX_CODE_BYTES, ...DEFAULT_LIMITS },
};
check('시간 제한과 크기 한도가 그대로다', DEFAULT_LIMITS.loadMs === 5000 && DEFAULT_LIMITS.stepMs === 3000 && DEFAULT_LIMITS.totalMs === 12000 && MAX_CODE_BYTES === 1_000_000,
  `화면 열기 ${DEFAULT_LIMITS.loadMs}ms, 동작 하나 ${DEFAULT_LIMITS.stepMs}ms, 전체 ${DEFAULT_LIMITS.totalMs}ms, ${MAX_CODE_BYTES.toLocaleString()}바이트`);

if (process.argv.includes('--cause')) {
  // 실패는 두 가지가 겹칠 때 난다: 다른 프로그램이 브라우저 창을 조회함, 컴퓨터가 느림. 조건을 하나씩만 바꿔 비교한다.
  // 창 조회는 화면 읽기 프로그램이 하는 방식 그대로이고, 느린 컴퓨터는 개발자 도구의 CPU 감속 기능으로 흉내 낸다.
  const openWith = async (options, asked, slowdown) => {
    const browser = await launchBrowser(options);
    const { send } = browser;
    browser.send = async (method, params, sessionId) => {
      const answer = await send(method, params, sessionId);
      if (method === 'Target.attachToTarget') await send('Emulation.setCPUThrottlingRate', { rate: slowdown }, answer.sessionId);
      return answer;
    };
    about.브라우저 = browser.version;
    if (asked && !await readWindowsOf(browser.pid)) throw new Error('창을 조회하지 못했다');
    return open(998_972, { launch: async () => browser });
  };
  const BEFORE = { flags: NETWORK_OFF_FLAGS };
  const SLOW = 3;
  const results = [];
  for (const [slowdown, repeat] of [[1, 2], [SLOW, 3]]) {
    const speed = slowdown === 1 ? '이 컴퓨터 속도 그대로' : `${slowdown}배 느리게`;
    let comparable = true; // 창을 조회하지 않아도 열지 못할 만큼 느리면, 창 조회의 영향은 비교할 수 없다
    for (const [name, options, asked] of [['고치기 전 · 창 조회 없음', BEFORE, false], ['고치기 전 · 창 조회 있음', BEFORE, true], ['고친 뒤 · 창 조회 있음', {}, true]]) {
      const runs = [];
      for (let index = 0; index < repeat; index++) runs.push(await openWith(options, asked, slowdown));
      const summary = summarize(runs);
      results.push({ 설정: name, 속도: speed, 횟수: repeat, ...summary, 반복: runs });
      if (!asked) comparable = runs.every(opened);
      const what = `${name} · ${speed}`;
      if (options === BEFORE) console.log(`참고  ${what} — ${line(summary)}`);
      else if (runs.every(opened) || comparable) check(what, runs.every(opened), line(summary));
      else record('대조 안 함', what, `이 속도에서는 비교 기준인 ‘고치기 전 · 창 조회 없음’도 열지 못한다. ${line(summary)}`);
    }
  }
  writeFileSync(new URL('qa2-size-cause.json', evidence), `${JSON.stringify({ 설명: '998,972바이트 화면의 실패 원인 시험. 고치기 전은 접근성 정보를 끄는 옵션만 뺀 것이다.', ...about, 확인: checks, 결과: results }, null, 2)}\n`);
} else {
  const REPEAT = 5;
  const results = [];
  const add = (condition, bytes, runs, expected) => {
    const summary = summarize(runs);
    results.push({ 입력바이트: bytes, 조건: condition, 횟수: runs.length, ...(expected === opened ? summary : { 결과: { INPUT_TOO_LARGE: runs.filter(refused).length } }), 반복: runs });
    check(`${bytes.toLocaleString()}바이트 · ${condition}`, runs.every(expected), expected === opened ? line(summary) : `거부 ${runs.filter(refused).length}번`);
  };

  // 고치기 전 설정으로 띄워, 이 컴퓨터에 접근성 정보를 켜는 프로그램이 있는지 본다. 있으면 고치기 전 실패가 나던 조건이다.
  const browser = await launchBrowser({ flags: NETWORK_OFF_FLAGS });
  about.브라우저 = browser.version;
  await new Promise((resolve) => setTimeout(resolve, 3000));
  about.접근성정보를켜는프로그램 = await accessibilityIsOn(browser) ? '있음' : '없음';
  await browser.close();
  console.log(`참고  이 컴퓨터에 브라우저의 접근성 정보를 켜는 다른 프로그램: ${about.접근성정보를켜는프로그램}`);

  for (const bytes of [MAX_CODE_BYTES + 1, 1_099_996]) add('한도 초과', bytes, await Promise.all(Array.from({ length: REPEAT }, () => open(bytes))), refused);
  const allowed = [998_972, MAX_CODE_BYTES - 1, MAX_CODE_BYTES];
  for (const bytes of allowed) {
    const runs = [];
    for (let index = 0; index < REPEAT; index++) runs.push(await open(bytes));
    add('하나씩', bytes, runs, opened);
  }
  const rounds = [];
  for (let index = 0; index < 3; index++) rounds.push(await Promise.all(allowed.map((bytes) => open(bytes))));
  allowed.forEach((bytes, index) => add('셋을 함께', bytes, rounds.map((round) => round[index]), opened));
  writeFileSync(new URL('qa2-size.json', evidence), `${JSON.stringify({ 설명: '크기 한도 경계의 합성 화면을 반복해서 연 결과', ...about, 확인: checks, 결과: results }, null, 2)}\n`);
}
// 종료 코드: 0 모두 통과 · 1 실패 있음 · 2 실패는 없지만 대조하지 못한 것이 있음
const count = (outcome) => checks.filter((item) => item.결과 === outcome).length;
console.log(`\n${about.브라우저} · Node ${process.version} · ${checks.length}개 중 통과 ${count('통과')}, 실패 ${count('실패')}, 대조 안 함 ${count('대조 안 함')}`);
process.exitCode = count('실패') ? 1 : count('대조 안 함') ? 2 : 0;
