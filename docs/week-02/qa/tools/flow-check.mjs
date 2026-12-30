// I-2·I-3·I-4 · 제품 화면의 버튼만 눌러 목록 보완 → 수정안 → 재검사 → ZIP·PDF·PR → 기록 삭제를 끝까지 해 본다.
// 서버와 브라우저는 실제다. AI 키와 GitHub 연결을 넘기지 않으므로 바깥으로 요청하지 않는다.
//
// 사용: node docs/week-02/qa/tools/flow-check.mjs --product <제품 폴더> [--frontend <빌드한 화면 폴더>] [--source <커밋>]
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchBrowser } from '../../../../preview/browser.js';
import { makeApng } from './apng.mjs';
import { extract, fixture, option, same, save, startReport } from './common.mjs';
import { pdfLines } from './pdf-text.mjs';
import { openUi, passTo, serveUi, startProduct, wait } from './ui-driver.mjs';

const { check, finish } = startReport();
const FE = { 담당: '태환' };
const WORDS = { retained: '유지', removed: '사라짐', unknown: '미확인', changed: '변경됨' };
const code = fixture('F1-memo.html');

const product = option('--product');
const answers = [];
const server = await startProduct(product);
const ui = await serveUi(option('--frontend') || path.join(product, 'frontend'), passTo(server.origin, (item) => answers.push(item)));
const browser = await launchBrowser({ flags: [] }); // 우리 화면을 여는 일반 브라우저라 통신을 끊지 않는다
const downloads = mkdtempSync(path.join(tmpdir(), 'vg-qa-'));
await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
const screen = await openUi(browser, ui.address, 1240, 1080);

// 버튼을 누르고 화면이 서버의 답을 받을 때까지 기다린다. 그동안 서버로 간 요청과 화면의 안내를 돌려준다.
const frames = []; // 누를 때마다 찍은 화면. 끝나면 움직이는 PNG 한 장으로 묶는다
async function act(name) {
  const known = answers.length;
  await screen.press(screen.button(name));
  await screen.until(`!document.querySelector('[aria-busy="true"]')`, name, 60_000);
  const says = await screen.ask(`document.querySelector('.workflow-stage:not([hidden]) [data-live-feedback]')?.textContent ?? ''`);
  frames.push(await screen.shot());
  return { sent: answers.slice(known), says };
}
const requests = ({ sent }) => sent.map((item) => `${item.method} ${item.pathname.replace(/[0-9a-f-]{36}/, ':id')} ${item.http}`);
const rowsOf = (tab, stage) => tab.ask(`[...document.querySelectorAll('#${stage}-body .workflow-list li')].map((item) => item.innerText.replace(/\\s+/g, ' ').trim())`);
const record = async (id) => { const response = await fetch(`${server.origin}/api/scan-runs/${id}`); return { http: response.status, ...await response.json() }; };

// 1) 목록을 보완해 저장하고, 같은 주소를 새 탭에서 다시 연다.
async function editList() {
  await screen.submit(code);
  const run = answers.find((item) => item.pathname === '/api/inspections');
  await screen.press(screen.button('핵심 기능'));
  await screen.press(screen.button('기능 추가'));
  await screen.ask(`void (document.getElementById('feature-label').value = '메모추가')`);
  await screen.press(screen.button('항목 저장'));
  await screen.press(`document.querySelector('[aria-label="도움말 보기 제외"]')`);
  const saved = await act('보완 내용 저장');
  const { workflow } = await record(run.inspectionId);
  const added = workflow.features.filter((item) => item.source === 'user').map((item) => item.label);
  const excluded = workflow.features.filter((item) => item.excluded).map((item) => item.label);
  check('I-2', '화면에서 기능을 추가하고 제외해 저장하면 서버에 목록 버전 2로 남는다',
    workflow.featureListVersion === 2 && same(added, ['메모추가']) && same(excluded, ['도움말 보기']), `${requests(saved).join(', ') || '서버로 간 요청 0건'} · ${saved.says}`, FE);

  const tab = await openUi(browser, `${ui.address}?scanRunId=${run.inspectionId}`, 1240, 1080);
  await tab.until(`document.getElementById('result').innerText.includes('${run.inspectionId}')`, '기록 다시 열기');
  await tab.press(tab.button('핵심 기능'));
  const kept = await rowsOf(tab, 'features');
  check('I-2', '검사한 뒤의 주소를 다시 열면 저장한 목록이 그대로 나오고, 원본 코드는 나오지 않는다',
    await screen.ask('location.search') === `?scanRunId=${run.inspectionId}` && kept.length === workflow.features.length
      && kept.some((row) => row.startsWith('메모추가 버튼 · 사용자 추가')) && kept.some((row) => /^도움말 보기 .*제외됨/.test(row))
      && await tab.ask(`document.getElementById('code').value`) === '', `기능 ${kept.length}개`, FE);
  await tab.close(); // 뒤에 가려진 탭은 브라우저가 느리게 움직인다
  return { run, features: workflow.features.filter((item) => !item.excluded) };
}

// 2) 수정안을 한 번 취소한 뒤 다시 받아 적용하고, 화면의 판정과 변경점을 서버의 답과 대조한다.
async function correct({ run, features }) {
  await screen.press(screen.button('수정·재검사'));
  const asked = await act('수정안 요청');
  const refused = await act('적용 취소');
  check('I-2', '수정안을 취소하면 재검사하지 않고 입력한 코드도 그대로다',
    asked.sent[0]?.http === 200 && same(requests(refused), ['POST /api/corrections/apply 200']) && refused.sent[0].status === 'rejected' && await screen.ask(`document.getElementById('code').value`) === code, refused.says, FE);

  await act('수정안 요청');
  const applied = await act('수정 적용하고 재검사');
  const result = applied.sent.find((item) => item.pathname === '/api/corrections/apply');
  const rows = await rowsOf(screen, 'review');
  const status = new Map((result?.verification?.features ?? []).map((item) => [item.featureId, WORDS[item.status]]));
  check('I-2', '승인하면 새 실행으로 다시 검사하고, 기능마다 서버와 같은 판정이 화면에 나온다. 제외한 기능은 빠진다',
    result?.http === 200 && result.inspectionId !== run.inspectionId && same(rows, features.map((item) => `${item.label} ${status.get(item.featureId)}`)), applied.says, FE);
  const wanted = ['메모 추가 유지', '새 메모 유지', '순서 바꾸기 변경됨', '전체 삭제 미확인', '메모추가 유지'];
  check('I-2', '판정: 메모 추가·새 메모 유지, 순서 바꾸기 변경, 전체 삭제 미확인', wanted.every((row) => rows.includes(row)), rows.join(' / '), FE);
  const shown = (await screen.ask(`document.querySelector('#review-body pre')?.textContent ?? ''`)).split('\n');
  const [before, after] = [code, result?.correctedCode ?? ''].map((text) => text.split('\n'));
  const lines = (sign) => shown.filter((line) => line.startsWith(`${sign} `)).map((line) => line.slice(2));
  const [gone, came] = [before.filter((line) => !after.includes(line)), after.filter((line) => !before.includes(line))];
  check('I-2', '화면에 나온 변경점에 실제로 바뀐 줄이 모두 있고, 원본과 수정본에 없는 줄은 없다',
    gone.length + came.length > 0 && gone.every((line) => lines('-').includes(line)) && came.every((line) => lines('+').includes(line)) && lines('-').every((line) => before.includes(line)) && lines('+').every((line) => after.includes(line)),
    `화면: 뺀 줄 ${lines('-').length}, 더한 줄 ${lines('+').length} · 실제로 바뀐 줄: ${gone.length}, ${came.length}`, FE);
  save('qa3-product-review.png', await screen.shot());
  return result;
}

// 3) 화면에서 만든 파일을 실제로 내려받아 연다.
async function receive(button, name) {
  const file = path.join(downloads, name);
  rmSync(file, { force: true });
  await screen.press(screen.button(button));
  for (const end = Date.now() + 15_000; !existsSync(file) && Date.now() < end;) await wait(100);
  return existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
}
async function getFiles({ run }, { correctedCode }) {
  await screen.press(screen.button('결과 받기'));
  const made = [await act('ZIP 생성'), await act('PDF 생성')];
  await receive('수정 ZIP 다운로드', 'vibeguard.zip');
  extract(downloads, 'vibeguard.zip');
  const html = readFileSync(path.join(downloads, 'index.html'), 'utf8');
  check('I-3', '화면에서 만든 ZIP을 내려받아 풀면 승인한 수정본과 같은 파일이 나온다', html === correctedCode, made[0].says, FE);
  const pdf = await receive('점검 결과 PDF 다운로드', 'vibeguard.pdf');
  check('I-3', '화면에서 만든 PDF를 내려받으면 같은 실행 ID가 적혀 있다', pdf.subarray(0, 5).toString() === '%PDF-' && pdfLines(pdf).join('\n').includes(run.inspectionId), made[1].says, FE);

  const opened = await act('GitHub PR 검토');
  await screen.ask(`void (document.querySelector('.pr-form [name=repository]').value = 'synthetic/target')`);
  const unapproved = await act('승인하고 PR 생성');
  check('I-3', 'PR은 동의하기 전에는 서버에 요청하지 않는다', !opened.sent.length && !unapproved.sent.length, '', FE);
  await screen.press(`document.querySelector('.pr-form [name=approved]')`);
  const tried = await act('승인하고 PR 생성');
  save('qa5-product-delivery.png', await screen.shot());
  check('I-3', '동의해도 GitHub를 연결하지 않았으면 PR을 만들지 않고 그 이유를 알린다. ZIP은 다시 받을 수 있다',
    tried.sent[0]?.error?.code === 'GITHUB_NOT_CONNECTED' && /GitHub 연결이 설정되지 않았어요/.test(tried.says) && (await receive('수정 ZIP 다운로드', 'vibeguard.zip')).length > 0, tried.says, FE);
}

// 4) 삭제가 아직 연결되지 않았으면 지웠다고 말하지 않아야 한다. 연결된 뒤에는 실제로 지워져야 한다.
async function removeRecord({ run }) {
  const { sent: [answer], says } = await act('이 검사 기록 삭제');
  const { http } = await record(run.inspectionId);
  check('I-4', '기록 삭제를 누르면 묻고, 화면의 안내가 실제 결과와 같다',
    screen.dialogs.length === 1 && (answer?.http === 200 ? http === 404 && /삭제했어요/.test(says) : http === 200 && /삭제되지 않았/.test(says)), `삭제 ${answer?.http} ${answer?.error?.code ?? ''} · 조회 ${http} · ${says}`, FE);
}

// 5) 바깥 글꼴을 쓰는 앱처럼 화면을 일부만 확인한 검사도 목록을 저장하고 고칠 수 있어야 한다. 바깥 주소는 미리보기가 막으므로 연결하지 않는다.
async function correctPartly() {
  await screen.submit(code.replace('<head>', '<head><link rel="stylesheet" href="https://fonts.example.invalid/a.css">'));
  await screen.press(screen.button('핵심 기능'));
  const canSave = await screen.ask(`!!(${screen.button('보완 내용 저장')})`);
  await screen.press(screen.button('수정·재검사'));
  await act('수정안 요청');
  const { sent: [answer], says } = await act('수정 적용하고 재검사');
  check('I-2', '화면을 일부만 확인한 검사(바깥 글꼴을 쓰는 앱)도 목록을 저장하고 수정안을 승인할 수 있다',
    canSave && answer?.http === 200, `저장 버튼 ${canSave ? '있음' : '없음'} · 승인 ${answer?.http} ${answer?.error?.code ?? ''} · ${says}`, { 담당: '원광' });
}

// 6) 수정안을 쓰지 않는 사용자. 문제가 없는 검사의 PDF를 받고, 코드를 직접 고쳐(F2) 다시 검사한다. 서버는 둘 다 된다(delivery-check.mjs).
async function withoutProposal() {
  const inspectNow = async (name) => { await screen.submit(fixture(name)); return answers.findLast((item) => item.pathname === '/api/inspections'); };
  const run = await inspectNow('F1-memo-fixed.html');
  await screen.press(screen.button('결과 받기'));
  const canMake = await screen.ask(`!!(${screen.button('PDF 생성')})`);
  if (canMake) await act('PDF 생성');
  const pdf = canMake ? await receive('점검 결과 PDF 다운로드', 'vibeguard.pdf') : Buffer.alloc(0);
  check('I-3', '수정안을 적용하지 않은 완료 검사도 화면에서 PDF를 받을 수 있다 (BE-3)',
    pdf.length > 0 && pdfLines(pdf).join('\n').includes(run.inspectionId), `검사 ${run.status} · PDF 생성 버튼 ${canMake ? '있음' : '없음'}`, FE);

  const again = await inspectNow('F2-memo-lost-button.html');
  const title = await screen.ask(`document.querySelector('#result h2').textContent`);
  await screen.press(screen.button('수정·재검사'));
  const rows = await rowsOf(screen, 'review');
  save('qa3-product-own-edit.png', await screen.shot());
  check('I-2', '화면에서 코드를 직접 고쳐(F2) 다시 검사하면 ‘문제 없음’으로 끝내지 않고 메모 추가가 사라졌다고 알린다', rows.includes('메모 추가 사라짐') && !title.includes('문제 없음'),
    `검사 결과 ‘${title}’ · 서버의 비교 ${again.workflow.verification ? '있음' : '없음(이전 실행 ID를 보내지 않음)'} · 화면의 기능 ${rows.length}개 중 사라짐 ${rows.filter((row) => row.endsWith('사라짐')).length}개`, FE);
}

try {
  const edited = await editList();
  const result = await correct(edited);
  await getFiles(edited, result);
  await removeRecord(edited);
  save('qa3-product-flow.png', makeApng(frames, 1500));
  await correctPartly();
  await withoutProposal();
} finally {
  await browser.close();
  ui.close();
  await server.stop();
  rmSync(downloads, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
finish('qa3-product-flow.json', { 설명: '제품 서버(backend/server.js)와 태환 화면을 이어, 화면의 버튼만 눌러 본 결과.', 브라우저: browser.version });
