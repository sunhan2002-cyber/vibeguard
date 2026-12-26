// QA-1·QA-2·QA-3 · 합성 예제 F1·F2·F3을 실제 브라우저에서 열고 기대 결과와 대조한다.
// 원광의 실제 규칙(backend/inspection.js)이 만든 문제 번호를 그대로 미리보기에 넘긴다.
//
// 사용: node docs/week-02/qa/tools/run-qa.mjs [f1] [f3]   (생략하면 둘 다)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { inspect } from '../../../../backend/inspection.js';
import { findBrowser, launchBrowser } from '../../../../preview/browser.js';
import { decodePng, findColorBox } from '../../../../preview/png.js';
import { compareFeatures, MAX_CODE_BYTES, previewCode } from '../../../../preview/preview.js';

const fixtures = new URL('../fixtures/', import.meta.url);
const evidence = new URL('../evidence/', import.meta.url);
mkdirSync(evidence, { recursive: true });
const read = (name) => readFileSync(new URL(name, fixtures), 'utf8');
const save = (name, data) => writeFileSync(new URL(name, evidence), Buffer.isBuffer(data) ? data : `${JSON.stringify(data, null, 2)}\n`);
const wanted = process.argv.slice(2);
const checks = [];
const check = (id, what, pass, detail = '') => {
  checks.push({ id, what, pass });
  console.log(`${pass ? '통과' : '실패'}  ${id}  ${what}${detail ? ` — ${detail}` : ''}`);
};
const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

// 브라우저가 한꺼번에 뜨지 않도록 세 개씩만 동시에 돌린다. 너무 많이 띄우면 시간 제한에 걸려 결과가 흔들린다.
async function threeAtATime(items, work) {
  const results = [];
  let next = 0;
  await Promise.all([0, 1, 2].map(async () => {
    while (next < items.length) { const index = next++; results[index] = await work(items[index]); }
  }));
  return results;
}

async function run(code, options) {
  const inspection = inspect(code);
  const { image, ...preview } = await previewCode({ code, scanRunId: inspection.inspectionId, findings: inspection.findings, ...options });
  return { inspection, image, preview };
}
const outcomeOf = ({ status, reason }) => (status === 'verified' ? 'verified' : reason);

const browser = await launchBrowser();
const about = { 브라우저: browser.version, 실행파일: findBrowser(), Node: process.version, 실행시각: new Date().toISOString() };
await browser.close();

if (!wanted.length || wanted.includes('f1')) {
  const names = ['F1-memo.html', 'F1-memo-fixed.html', 'F2-memo-lost-button.html'];
  const [before, fixed, lost] = await threeAtATime(names, (name) => run(read(name)));
  const { workflow, findings, observation } = before.preview;
  save('qa1-f1-screen.png', before.image);
  save('qa1-f1.json', { ...about, 예제: names[0], 코드검사: before.inspection, 미리보기: before.preview });

  const pixels = decodePng(before.image);
  const marker = (ruleId) => {
    const finding = [...before.inspection.findings, ...findings].find((item) => item.ruleId === ruleId);
    return workflow.preview.markers.find((item) => item.findingId === finding?.findingId);
  };
  const [a01, scr01] = [marker('A01'), marker('SCR01')];
  // 보고한 좌표를 이미지 픽셀에서 따로 찾은 영역과 비교한다. 배너와 공지는 이 화면에서 하나뿐인 색이다.
  const banner = findColorBox(pixels, [0x0f, 0x76, 0x6e]);
  const notice = findColorBox(pixels, [0xc2, 0x41, 0x0c]);
  check('QA-1', '이미지 크기가 뷰포트와 같다', pixels.width === workflow.preview.width && pixels.height === workflow.preview.height, `${pixels.width}×${pixels.height}`);
  check('QA-1', '코드 문제 A01의 위치가 배너 그림의 픽셀 영역과 같다', same(a01?.rect, banner), `보고 ${JSON.stringify(a01?.rect)} · 픽셀 ${JSON.stringify(banner)}`);
  check('QA-1', '화면 문제 SCR01의 점이 버튼을 덮은 공지 위에 있다',
    scr01 && scr01.x >= notice.x && scr01.x < notice.x + notice.width && scr01.y >= notice.y && scr01.y < notice.y + notice.height, `점 (${scr01?.x}, ${scr01?.y}) · 공지 ${JSON.stringify(notice)}`);
  check('QA-1', '모든 문제 번호가 같은 실행 ID로 시작한다', [...before.inspection.findings, ...findings].every((item) => item.findingId.startsWith(`${workflow.scanRunId}:`)));
  check('QA-1', '버튼·화면·라우트·입력칸을 모두 관측했다', ['button', 'screen', 'route', 'input'].every((type) => workflow.features.some((item) => item.type === type)), workflow.features.map((item) => item.featureId).join(', '));
  check('QA-1', '요소 위치를 함께 기록했다', observation.controls.length === 6);

  const pairs = [['F1 → F1 수정본', fixed], ['F1 수정본 → F2', lost]].map(([name, after], index) => {
    const from = index ? fixed : before;
    const compared = compareFeatures(from.preview, after.preview);
    return { 비교: name, 이전실행: from.preview.scanRunId, 이후실행: after.preview.scanRunId, ...compared, 이전단계: from.preview.observation.steps, 이후단계: after.preview.observation.steps };
  });
  save('qa3-compare.json', { ...about, 결과: pairs });
  save('qa3-f1-fixed-screen.png', fixed.image);
  save('qa3-f2-screen.png', lost.image);
  const statuses = ({ features }) => Object.fromEntries(features.map((item) => [item.featureId, item.status]));
  const kept = { 'screen:/': 'retained', 'route:#/memos': 'retained', 'route:#/guide': 'retained', 'screen:#/guide': 'retained', 'input:#memo-input': 'retained' };
  check('QA-3', 'F1 → 수정본: 메모 추가 유지, 가려졌던 버튼은 변경, 누르지 않은 전체 삭제는 미확인',
    same(statuses(pairs[0]), { ...kept, 'button:#add-memo': 'retained', 'button:#sort-memo': 'changed', 'button:#clear-memo': 'unknown', 'button:#show-tip': 'retained' }), JSON.stringify(statuses(pairs[0])));
  check('QA-3', '수정본 → F2: 메모 추가만 사라짐, 나머지는 유지 또는 미확인',
    same(statuses(pairs[1]), { ...kept, 'button:#add-memo': 'removed', 'button:#sort-memo': 'retained', 'button:#clear-memo': 'unknown', 'button:#show-tip': 'retained' }), JSON.stringify(statuses(pairs[1])));
  check('QA-3', '수정본에서는 두 문제가 모두 없어졌다', fixed.inspection.findings.length === 0 && fixed.preview.findings.length === 0);
}

if (!wanted.length || wanted.includes('f3')) {
  const expected = JSON.parse(read('F3/expected.json'));
  const bigPage = (bytes) => {
    const row = '<li>합성 항목입니다</li>\n';
    const head = '<!doctype html><meta charset="utf-8"><h1>큰 입력</h1><button id="count" type="button" onclick="this.textContent=document.querySelectorAll(\'li\').length+\'개\'">개수 세기</button><ul>\n';
    return head + row.repeat(Math.floor((bytes - Buffer.byteLength(head)) / Buffer.byteLength(row)));
  };
  const cases = [
    { file: '(만들어 씀) 한도 안의 큰 입력', what: `${MAX_CODE_BYTES.toLocaleString()}바이트에 가까운 화면(큰 입력)`, status: 'completed', code: bigPage(MAX_CODE_BYTES - 1000), features: { 'button:#count': 'verified' } },
    { file: '(만들어 씀) 한도를 넘는 입력', what: '한도보다 큰 입력(큰 입력)', status: 'failed', reason: 'INPUT_TOO_LARGE', code: bigPage(MAX_CODE_BYTES + 100_000) },
    ...expected.map((item) => ({ ...item, code: read(`F3/${item.file}`) })).reverse(),
  ];
  const results = await threeAtATime(cases, (item) => run(item.code));
  const records = results.map(({ inspection, image, preview }, index) => {
    const item = cases[index];
    const { workflow, observation, unplaced } = preview;
    const found = {
      status: preview.status,
      reason: preview.reason ?? undefined,
      markers: item.markers === undefined ? undefined : workflow.preview.markers?.length,
      unplaced: item.unplaced && unplaced.map((entry) => entry.reason),
      scriptErrors: item.scriptErrors && observation.scriptErrors.length,
      blockedKinds: item.blockedKinds && [...new Set(observation.blocked.map((entry) => entry.kind))].sort(),
      missingFiles: item.missingFiles && observation.missingFiles,
      screenTitle: item.screenTitle && observation.screen?.title,
      features: item.features && Object.fromEntries(workflow.features.map((entry) => [entry.featureId, outcomeOf(entry)]).filter(([id]) => id in item.features)),
    };
    const { file, what, code, ...expect } = item;
    const differing = Object.keys(expect).filter((key) => !same(expect[key], found[key]));
    const honest = preview.status !== 'failed' || (!workflow.preview.markers && !workflow.features.length && !image);
    check('QA-2', `${file} · ${what}`, !differing.length && honest,
      differing.length ? `다른 값 ${JSON.stringify(Object.fromEntries(differing.map((key) => [key, { 기대: expect[key], 실제: found[key] }])))}` : `${preview.status}${preview.reason ? ` ${preview.reason}` : ''}, ${observation.durationMs}ms`);
    if (image && /^0[5-8]|^1/.test(file)) save(`qa2-${file.replace('.html', '')}.png`, image);
    return { 예제: file, 내용: what, 입력바이트: Buffer.byteLength(code), 규칙발견수: inspection.findings.length, 기대: expect, 실제: found, 걸린시간ms: observation.durationMs, 차단기록: observation.blocked, 기능: workflow.features.map((entry) => ({ featureId: entry.featureId, label: entry.label, 결과: outcomeOf(entry) })) };
  });
  save('qa2-edge-cases.json', { ...about, 결과: records });
}

function sortKeys(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort()) : value;
}

const failed = checks.filter((item) => !item.pass).length;
console.log(`\n${about.브라우저} · ${checks.length}개 중 ${checks.length - failed}개 통과`);
process.exitCode = failed ? 1 : 0;
