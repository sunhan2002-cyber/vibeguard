// I-2·I-3·D6·D9·D10 · 제품 서버에서 수정 승인 → 재검사 → ZIP·PDF·PR → 만료·삭제를 차례로 확인한다.
// 화면을 거치지 않고 서버에 직접 요청한다. 화면의 버튼으로 하는 확인은 flow-check.mjs에 있다. 시계와 OpenAI·GitHub 응답은 대역이고, 바깥으로 요청하지 않는다.
//
// 사용: node docs/week-02/qa/tools/delivery-check.mjs --product <제품 폴더> [--source <커밋>]
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { previewCode } from '../../../../preview/preview.js';
import { extract, fixture, option, readWhenFree, same, save, startReport } from './common.mjs';
import { pdfLines } from './pdf-text.mjs';
import { startProduct, wait } from './ui-driver.mjs';

const { check, notCompared, finish } = startReport();
const BE = '원광';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const code = fixture('F1-memo.html');
const marker = `표지${randomUUID().slice(0, 8)}`; // AI 설명에만 넣는 글. 기록에 남으면 여기서 찾아진다

const server = await startProduct(option('--product'), { stubs: true });
async function call(method, address, body) {
  const response = await fetch(server.origin + address, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  const type = response.headers.get('content-type') ?? '';
  return type.includes('json') ? { http: response.status, ...await response.json() } : { http: response.status, type, file: Buffer.from(await response.arrayBuffer()) };
}
const answer = ({ http, error }) => `${http}${error ? ` ${error.code}` : ''}`;
const inspect = (input, more) => call('POST', '/api/inspections', { code: input, ...more });
const propose = (scanRunId, input = code) => call('POST', '/api/corrections/propose', { code: input, scanRunId });
const decide = (proposalId, approved, input = code) => call('POST', '/api/corrections/apply', { code: input, proposalId, approved });
const make = (proposalId, type, more) => call('POST', '/api/artifacts', { code, proposalId, type, ...more });
const stored = (id) => call('GET', `/api/scan-runs/${id}`);
// 관측한 목록에 사용자가 적은 버튼 이름을 더해 저장한다.
const saveList = ({ inspectionId, workflow }, label) => call('PUT', `/api/scan-runs/${inspectionId}/features`, {
  baseVersion: workflow.featureListVersion,
  features: [...workflow.features, { featureId: `local:${randomUUID()}`, type: 'button', label }].map(({ featureId, type, label: name }) => ({ featureId, type, label: name })),
});
const verdicts = ({ features = [] } = {}) => Object.fromEntries(features.map((item) => [item.featureId.startsWith('local:') ? '사용자 추가' : item.featureId, [item.status, item.reason].filter(Boolean).join(' ')]));
const UNCHANGED = Object.fromEntries(['screen:/', 'route:#/memos', 'route:#/guide', 'input:#memo-input', 'screen:#/guide', 'button:#show-tip'].map((id) => [id, 'retained']));
const matches = (found, wanted) => Object.keys(found).length === Object.keys(wanted).length && Object.entries(wanted).every(([id, status]) => found[id] === status);

// 1) 검사 → 목록 보완 → 거절 → 승인 → 재검사
async function correct() {
  const run = await inspect(code);
  const list = await saveList(run, '메모추가');
  const userItems = (await stored(run.inspectionId)).workflow.features.filter((item) => item.source === 'user');
  check('I-2', '사용자가 추가한 기능이 저장되고 다시 읽힌다', list.featureListVersion === 2 && userItems.length === 1, `목록 버전 ${list.featureListVersion}`);

  const first = await propose(run.inspectionId);
  const refused = await decide(first.proposalId, false);
  const afterRefusal = await make(first.proposalId, 'zip');
  check('I-2', '수정안을 거절하면 수정본을 주지 않고 ZIP도 만들지 않는다', refused.status === 'rejected' && !refused.correctedCode && afterRefusal.http === 409, answer(afterRefusal));

  const { proposalId, diff } = await propose(run.inspectionId);
  const early = await make(proposalId, 'zip');
  check('I-3', '승인과 재검사 전에는 ZIP을 만들지 않는다', early.http === 409, answer(early));
  const applied = await decide(proposalId, true);
  check('I-2', '승인하면 새 실행으로 다시 검사하고, 처음의 문제 2개가 없어진다',
    run.findings.length === 2 && applied.status === 'completed' && applied.inspectionId !== run.inspectionId && applied.findings.length === 0, diff);
  const found = verdicts(applied.verification);
  check('I-2', '보완한 목록으로 전후를 판정한다: 메모 추가·새 메모 유지, 순서 바꾸기 변경, 전체 삭제 미확인',
    matches(found, { ...UNCHANGED, 'button:#add-memo': 'retained', 'button:#sort-memo': 'changed NOW_WORKS', 'button:#clear-memo': 'unknown RISKY_ACTION', '사용자 추가': 'retained' }), JSON.stringify(found));
  const record = await stored(run.inspectionId);
  check('I-2', '판정이 같은 실행과 목록 버전에 저장된다',
    record.workflow.verification.afterScanRunId === applied.inspectionId && record.workflow.verification.featureListVersion === 2 && same(verdicts(record.workflow.verification), found));
  return { run, applied, proposalId, record };
}

// 2) 확인하지 못한 것이 남으면 결과 파일을 만들지 않는다
async function blockUnverified() {
  const unknown = await inspect(code);
  await saveList(unknown, '메모 공유');
  const { proposalId } = await propose(unknown.inspectionId);
  const { verification } = await decide(proposalId, true);
  const zip = await make(proposalId, 'zip');
  check('I-2', '사용자가 적은 기능을 화면에서 찾지 못하면 미확인으로 두고 ZIP을 만들지 않는다', verdicts(verification)['사용자 추가'] === 'unknown NOT_OBSERVED' && zip.http === 409, `검사 ${unknown.status}, 판정 ${verdicts(verification)['사용자 추가']}, ZIP ${answer(zip)}`);

  const broken = code.replace('</body>', '<script>throw new Error("합성 오류")</script></body>');
  const partial = await inspect(broken);
  const second = await propose(partial.inspectionId, broken);
  const rechecked = await decide(second.proposalId, true, broken);
  const files = await Promise.all(['zip', 'pdf'].map((type) => make(second.proposalId, type, { code: broken })));
  check('I-4', '화면을 일부만 확인한 검사로는 ZIP·PDF를 만들지 않는다', partial.status === 'partial' && files.every((item) => item.http === 409), files.map(answer).join(', '));
  // 바깥 글꼴이나 스크립트를 쓰는 앱은 모두 이 경우다. 확인한 만큼은 저장하고 비교해야 한다.
  check('I-2', '화면을 일부만 확인한 검사도 관측한 기능 목록을 저장하고, 수정안을 승인하면 재검사 결과를 준다',
    partial.workflow.featureListVersion === 1 && rechecked.http === 200 && rechecked.status === 'partial', `관측한 기능 ${partial.workflow.features.length}개, 목록 버전 ${partial.workflow.featureListVersion}, 승인 ${answer(rechecked)}`, { 담당: BE });
}

// 3) AI 설명은 응답에만 있고 기록에는 없다
async function keepAiTextOut() {
  const run = await call('POST', '/api/ai/inspections', { code });
  const record = JSON.stringify(await stored(run.inspectionId));
  const files = await Promise.all(readdirSync(server.data).map((name) => readWhenFree(path.join(server.data, name))));
  check('D10', 'AI 설명은 검사 응답에만 있고 다시 조회한 기록과 DB 파일에는 없다',
    JSON.stringify(run.findings).includes(marker) && record.includes(`${run.inspectionId}:ai:`) && !record.includes(marker) && !files.some((bytes) => bytes.includes(marker)), `DB 파일 ${files.length}개 검색`, { 방법: '대역' });
  return run.inspectionId;
}

const opened = {}; // 받은 파일의 내용. 증거 파일에는 원본 코드를 넣지 않는다
async function openFiles({ run, applied, proposalId, record }) {
  const [zip, pdf] = [await make(proposalId, 'zip'), await make(proposalId, 'pdf')];
  const files = await Promise.all([zip, pdf].map(({ url }) => call('GET', url)));
  const folder = mkdtempSync(path.join(tmpdir(), 'vg-zip-'));
  try {
    writeFileSync(path.join(folder, 'result.zip'), files[0].file);
    extract(folder, 'result.zip');
    const names = readdirSync(folder).filter((name) => name !== 'result.zip');
    const html = readFileSync(path.join(folder, 'index.html'), 'utf8');
    check('I-3', 'ZIP을 풀면 승인한 수정본과 같은 index.html 하나가 나온다', same(names, ['index.html']) && html === applied.correctedCode && html !== code, `${files[0].file.length}바이트`);
    const shown = await previewCode({ code: html, scanRunId: 'zip' });
    const works = (id) => shown.workflow.features.find((item) => item.featureId === id)?.status === 'verified';
    check('I-3', '푼 파일을 실제 브라우저로 열면 메모 추가와 순서 바꾸기가 동작한다', shown.status === 'completed' && works('button:#add-memo') && works('button:#sort-memo'));
  } finally { rmSync(folder, { recursive: true, force: true }); }

  const lines = pdfLines(files[1].file);
  const text = lines.join('\n');
  save('qa5-report.pdf', files[1].file);
  opened.pdf = lines;
  const wanted = ['VibeGuard 점검 결과', run.inspectionId, ...record.appliedRules, ...record.findings.map((item) => `${item.ruleId} / ${item.severity} / ${item.location.line}행`), 'applied'];
  const states = record.workflow.verification.features;
  check('I-3', 'PDF의 실행 ID·검사 범위·문제 위치·수정 상태·기능 판정 수가 저장된 기록과 같다',
    wanted.every((item) => text.includes(item)) && lines.filter((line) => line.startsWith('기능 판정')).length === states.length, `문제 ${record.findings.length}개, 기능 판정 ${states.length}개`);
  check('I-3', 'PDF에 점수·인증 표현, AI 설명, 원본 코드가 없다', !/\d+\s*점|인증|합격/.test(text) && !text.includes(marker) && !text.includes('<'));
  const names = record.workflow.features.filter((item) => !item.excluded && text.includes(item.label)).length;
  const hasTime = text.includes(record.finishedAt.slice(0, 10)) || /\d{4}[-.년]\s?\d{1,2}/.test(text.replaceAll(run.inspectionId, ''));
  check('I-3', 'PDF에 검사 시각과 기능 이름이 나온다 (R03·D12)', hasTime && names === states.length, `시각 ${hasTime ? '있음' : '없음'}, 이름이 나온 기능 ${names}/${states.length}개`, { 담당: BE });
  return [zip.url, pdf.url];
}

// 4) PR은 승인·연결·권한이 모두 있을 때만. GitHub 응답은 대역이다
async function requestPullRequest({ applied, proposalId }, urls) {
  const target = { repository: 'synthetic/target', baseBranch: 'main' };
  const attempt = async (more, changes) => {
    await server.control(changes);
    const result = await make(proposalId, 'pr', { ...target, ...more });
    return [result, await server.control()];
  };
  const [unapproved, none] = await attempt({});
  check('I-3', '승인하지 않은 PR은 만들지 않고 GitHub에 묻지도 않는다', unapproved.http === 409 && !none.length, answer(unapproved));
  const [unconnected, still] = await attempt({ approved: true });
  check('I-3', 'GitHub를 연결하지 않았으면 PR을 만들지 않고 이유를 알린다', unconnected.error?.code === 'GITHUB_NOT_CONNECTED' && !still.length, answer(unconnected));
  for (const [github, what] of [['read-only', '쓰기 권한이 없는 저장소'], ['denied', 'GitHub가 거부한 연결']]) {
    const [result, calls] = await attempt({ approved: true }, { github, env: { VG_GITHUB_TOKEN: 'synthetic' } });
    check('I-3', `${what}에는 아무것도 쓰지 않는다`, result.error?.code === 'GITHUB_PERMISSION_DENIED' && calls.length > 0 && calls.every((item) => item.method === 'GET'), `${answer(result)}, 쓰기 요청 ${calls.filter((item) => item.method !== 'GET').length}건`, { 방법: '대역' });
  }
  const files = await Promise.all(urls.map((url) => call('GET', url)));
  check('I-3', 'PR이 실패해도 ZIP·PDF는 그대로 받을 수 있다', files.every((item) => item.http === 200));
  const [created, calls] = await attempt({ approved: true }, { github: 'ok' });
  const [branch, change, pull] = ['/git/refs', '/contents/index.html', '/pulls'].map((end) => calls.find((item) => item.method !== 'GET' && item.path.endsWith(end))?.body);
  check('I-3', '승인한 PR은 새 가지에 수정본만 올리고 초안으로 연다',
    created.http === 200 && branch.ref === `refs/heads/${change.branch}` && pull.head === change.branch && pull.base === 'main' && pull.draft === true && Buffer.from(change.content, 'base64').toString() === applied.correctedCode, '', { 방법: '대역' });
  notCompared('I-3', '실제 저장소에 PR을 만들고 주소를 연다', '시험용 저장소와 연결, PR 생성 승인이 아직 없다', { 담당: `${BE}·선한` });
}

// 5) 사용자가 직접 고친 코드를 이전 실행과 이어 다시 검사하는 경우. 화면은 아직 이전 실행 ID를 보내지 않는다(flow-check.mjs)
async function recheckOwnEdit({ applied }) {
  await saveList(applied, '메모추가');
  const again = await inspect(fixture('F2-memo-lost-button.html'), { previousScanRunId: applied.inspectionId });
  const { verification } = (await stored(again.inspectionId)).workflow;
  const found = verdicts(verification);
  check('I-2', '직접 고친 코드(F2)를 이전 실행과 이어 다시 검사하면, 보완한 목록으로 비교해 메모 추가를 사라짐으로 알린다',
    verification?.beforeScanRunId === applied.inspectionId && matches(found, { ...UNCHANGED, 'button:#add-memo': 'removed NOT_ON_SCREEN', 'button:#sort-memo': 'retained', 'button:#clear-memo': 'unknown RISKY_ACTION', '사용자 추가': 'removed NOT_ON_SCREEN' }), verification ? JSON.stringify(found) : `검사 상태 ${again.status}, 전후 비교 없음`, { 담당: BE });

  // 고치다가 화면이 뜨지 않게 된 코드. 비교는 못 해도 코드 검사에서 찾은 문제는 알려야 한다.
  const blank = await inspect(fixture('F3/04-blank-screen.html').replace('<div id="app">', '<img src="x.png" hidden><div id="app">'), { previousScanRunId: applied.inspectionId });
  check('I-2', '고친 코드의 화면이 뜨지 않으면, 찾은 문제는 알리고 비교하지 못했다고 답한다',
    blank.status === 'partial' && blank.findings?.length === 1 && blank.workflow?.verification?.performed === false, `${answer(blank)} · 문제 ${blank.findings?.length ?? 0}개`, { 담당: '기훈' });
}

// 6) 승인한 수정본의 화면이 뜨지 않는 경우. 대체 설명을 넣은 수정본에서만 끝나지 않는 반복이 돈다
async function recheckWithoutScreen() {
  const stuck = code.replace('</body>', "<script>if (document.querySelector('img[alt]')) for (;;);</script></body>");
  const run = await inspect(stuck);
  await saveList(run, '메모추가');
  const { proposalId } = await propose(run.inspectionId, stuck);
  const rechecked = await decide(proposalId, true, stuck);
  const zip = await make(proposalId, 'zip', { code: stuck });
  check('I-2', '승인한 수정본의 화면이 뜨지 않으면, 비교하지 못했다고 알리고 ZIP을 만들지 않는다',
    run.status === 'completed' && rechecked.status === 'partial' && rechecked.verification?.performed === false && zip.http === 409, `승인 ${answer(rechecked)}, 판정 ${rechecked.verification?.reason ?? '없음'}, ZIP ${answer(zip)}`, { 담당: '기훈' });
}

// 7) 수정 요청이 잘못됐을 때 원인을 알려 주는지
async function explainRefusals({ run, proposalId }) {
  const results = await Promise.all([decide(randomUUID(), true), decide(proposalId, true), propose(run.inspectionId, `${code}\n`)]);
  check('I-4', '만료되거나 모르는 수정안, 두 번 승인, 검사한 것과 다른 코드는 원인이 드러나는 오류로 답한다',
    results.every((item) => item.http < 500 && item.error?.code !== 'INSPECTION_FAILED'), results.map(answer).join(' · '), { 담당: BE });
  const other = await make(undefined, 'pdf', { scanRunId: run.inspectionId });
  check('I-3', '수정안을 적용하지 않은 완료 검사도 점검 결과 PDF를 받을 수 있다 (BE-3)', other.http === 200, answer(other), { 담당: BE });
}

try {
  await server.control({ marker, env: { OPENAI_API_KEY: 'synthetic' } });
  const [done, , oldId] = await Promise.all([correct(), blockUnverified(), keepAiTextOut()]);
  const [urls] = await Promise.all([openFiles(done), recheckOwnEdit(done), recheckWithoutScreen()]);
  await requestPullRequest(done, urls);
  await explainRefusals(done);

  const receive = async (aheadMs) => { await server.control({ aheadMs }); return Promise.all(urls.map((url) => call('GET', url))); };
  const before = await receive(HOUR - 60_000);
  const after = await receive(HOUR + 1000);
  check('D9', 'ZIP·PDF는 만든 지 1시간이 지나면 받을 수 없다', before.every((item) => item.http === 200) && after.every((item) => item.http === 410), `59분 ${before.map(answer).join(', ')} · 1시간 ${after.map(answer).join(', ')}`, { 방법: '시험 시계' });

  const id = done.run.inspectionId;
  const deleted = await call('DELETE', `/api/scan-runs/${id}`);
  const lookup = await stored(id);
  check('D6', '사용자가 검사 기록을 직접 지우면 다시 조회되지 않는다', deleted.http === 200 && lookup.http === 404, `삭제 ${answer(deleted)} · 조회 ${lookup.http}`, { 담당: '민우·원광' });
  await server.control({ aheadMs: 30 * DAY + HOUR });
  let old = await stored(oldId);
  // 서버의 정리 작업은 1분마다 돈다. 삭제 기능이 연결돼 있을 때만 그만큼 기다린다.
  for (const end = Date.now() + 65_000; deleted.http === 200 && old.http !== 404 && Date.now() < end; await wait(1000)) old = await stored(oldId);
  check('D6', '30일이 지난 검사 기록은 조회되지 않는다', old.http === 404, `조회 ${old.http}`, { 방법: '시험 시계', 담당: '민우·원광' });
} finally { await server.stop(); }
finish('qa5-delivery.json', { 설명: '제품 서버(backend/server.js)에 직접 요청한 결과. 시계와 OpenAI·GitHub 응답은 대역이며 실제 GitHub·OpenAI에는 요청하지 않았다.' }, { PDF에적힌글: opened.pdf });
