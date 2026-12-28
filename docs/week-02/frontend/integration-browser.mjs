import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const work = resolve(process.env.VG_FE_TEST_DIR);
const evidence = resolve(process.env.VG_FE_EVIDENCE);
const fixture = resolve(process.env.VG_CANDIDATE, 'docs/week-02/qa/fixtures/F1-memo.html');
const code = (await readFile(fixture, 'utf8')).replaceAll('\r\n', '\n');
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
const context = await browser.newContext({
  viewport: { width: 1240, height: 900 },
  ...(process.env.VG_FE_VIDEO === '1' ? { recordVideo: { dir: work, size: { width: 960, height: 696 } } } : {}),
});
const page = await context.newPage();
const messages = [];
const network = [];
let mode = 'product-preview';
page.on('pageerror', (error) => messages.push(error.message));
page.on('response', async (response) => {
  // No headers, bodies, query strings, identifying IDs or raw code are retained.
  const route = new URL(response.url()).pathname;
  if (route.startsWith('/api/')) network.push({ mode, method: response.request().method(),
    path: route.replace(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi, '<id>'), status: response.status() });
});
const base = process.env.VG_FE_REPLAY_URL || 'http://127.0.0.1:4175';
const stage = (name) => page.getByRole('navigation').getByRole('button', { name, exact: true });
const button = (name) => page.getByRole('button', { name, exact: true });
const shot = (name) => page.screenshot({ path: join(evidence, name + '.png'), fullPage: true });
const status = async (text, opts = {}) => page.getByText(text, { exact: false }).first().waitFor(opts);
const hideRaw = () => page.addStyleTag({ content: '#code, #review-body pre, #delivery-body pre { color: transparent !important; caret-color: transparent !important; }' });
const visit = async (url) => { await page.goto(url); await hideRaw(); };
const result = () => page.locator('#result h2');
const action = async (name, method, path) => {
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === method && new URL(res.url()).pathname.endsWith(path)),
    button(name).click(),
  ]);
  return response;
};
const scan = async (text, kind = 'api') => {
  await page.locator('input[value="' + kind + '"]').check();
  await page.locator('#code').fill(text);
  const res = await action('코드 검사하기', 'POST', '/inspections');
  await result().waitFor();
  return res;
};
const expectText = async (selector, re) => assert.match(await page.locator(selector).innerText(), re);
const download = async (name, ext) => {
  const [event] = await Promise.all([page.waitForEvent('download'), button(name).click()]);
  const to = join(work, 'opened-result.' + ext);
  await event.saveAs(to);
  return to;
};

try {
  // Actual Linux product preview with the team module, using the default browser sandbox.
  await visit(process.env.VG_FE_PRODUCT_URL || 'http://127.0.0.1:4173');
  const actual = await (await scan(code)).json();
  assert.ok(['completed', 'partial'].includes(actual.status));
  await stage('화면 미리보기').click();
  if (actual.workflow?.preview?.status !== 'ready') {
    await expectText('#preview-body', /만들지 못했어요/);
    assert.equal(await page.locator('.evidence-marker').count(), 0);
    await shot('integration-product-preview-failed');
  }
  console.log('PRODUCT F1 preview · ' + actual.status + ' · ' + (actual.workflow?.preview?.reason || 'ready'));

  mode = 'backend-db-with-recorded-qa';
  await visit(base);
  await page.locator('input[value="api"]').check();
  await page.locator('#code-file').setInputFiles({ name: 'memo-fixture', mimeType: 'text/plain', buffer: Buffer.from(code) });
  await status('입력 완료');
  const recorded = await (await action('코드 검사하기', 'POST', '/inspections')).json();
  assert.equal(recorded.status, 'completed');
  const marker = recorded.workflow.preview.markers.find((m) => m.findingId.endsWith(':scr01'));
  assert.ok(marker && recorded.findings.some((f) => f.findingId === marker.findingId));
  for (const width of [1240, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await stage('화면 미리보기').click();
    const control = page.getByRole('button', { name: /화면 문제 .*SCR01/ });
    await control.waitFor();
    const image = await page.locator('.evidence-image img').boundingBox();
    const point = await control.boundingBox();
    assert.ok(Math.abs(point.x + point.width / 2 - (image.x + marker.x * image.width / recorded.workflow.preview.width)) <= 1);
    assert.ok(Math.abs(point.y + point.height / 2 - (image.y + marker.y * image.height / recorded.workflow.preview.height)) <= 1);
    await control.click();
    const detail = await page.locator('.marker-detail').innerText();
    for (const text of ['SCR01', '40번째 줄', '사용자 영향', '고치는 법', marker.findingId]) assert.ok(detail.includes(text), text);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot('integration-replay-marker-' + width);
  }
  console.log('REPLAY FE-추가-1 · QA F1 pixels within 1px at 1240/390, SCR01 matches its finding ID and line');

  await stage('핵심 기능').click();
  await status('새 메모');
  await expectText('#features-body', /입력칸 · 자동 관측/);
  await button('기능 추가').click();
  await page.getByLabel('기능 이름 또는 경로').fill('사용자 추가 시험');
  await button('항목 저장').click();
  await button('사용자 추가 시험 제외').click();
  await button('새 메모 수정').click();
  await page.getByLabel('기능 이름 또는 경로').fill('새 메모 입력칸');
  await button('항목 저장').click();
  assert.equal((await action('보완 내용 저장', 'PUT', '/features')).status(), 200);
  await status('서버에 저장했어요');
  await page.reload();
  await hideRaw();
  await status('문제 2개 발견');
  await stage('핵심 기능').click();
  await expectText('#features-body', /저장된 목록 버전 2[\s\S]*새 메모 입력칸[\s\S]*자동 관측 · 사용자 수정[\s\S]*사용자 추가 · 제외됨/);
  const stale = await page.request.put(base + '/api/scan-runs/' + recorded.inspectionId + '/features', {
    data: { baseVersion: 1, features: [] },
  });
  assert.equal(stale.status(), 409);
  assert.equal((await stale.json()).error.code, 'FEATURE_LIST_CHANGED');
  await shot('integration-features-reloaded');
  console.log('BACKEND/DB FE-추가-2 · input present; add, rename and exclude saved v2; reload retained; v1 rejected with 409');

  await stage('검사').click();
  await page.locator('#code').fill(code);
  await stage('수정·재검사').click();
  assert.equal((await action('수정안 요청', 'POST', '/propose')).status(), 200);
  assert.equal((await action('적용 취소', 'POST', '/apply')).status(), 200);
  await status('입력한 원본은 그대로예요');
  assert.equal(await page.locator('#code').inputValue(), code);
  await action('수정안 요청', 'POST', '/propose');
  const apply = await action('수정 적용하고 재검사', 'POST', '/apply');
  assert.equal(apply.status(), 200);
  const applied = await apply.json();
  assert.equal(applied.verification.features.find((f) => f.featureId === 'input:#memo-input').status, 'retained');
  assert.equal(applied.verification.features.find((f) => f.featureId === 'button:#clear-memo').status, 'unknown');
  await status('수정본의 실제 변경점');
  await expectText('#review-body', /전체 삭제[\s\S]*미확인/);
  console.log('BACKEND/REPLAY FE-추가-3 · cancel preserves code; applied result and comparison v2; risky button unknown');

  await stage('결과 받기').click();
  await action('ZIP 생성', 'POST', '/api/artifacts');
  await status('ZIP 파일을 준비했어요');
  await action('PDF 생성', 'POST', '/api/artifacts');
  await status('PDF 파일을 준비했어요');
  const zip = await download('수정 ZIP 다운로드', 'zip');
  const pdf = await download('점검 결과 PDF 다운로드', 'pdf');
  const extract = spawnSync('unzip', ['-p', zip, 'index.html'], { encoding: 'utf8' });
  assert.equal(extract.status, 0);
  assert.equal(extract.stdout, applied.correctedCode);
  const report = spawnSync('pdftotext', [pdf, '-'], { encoding: 'utf8' });
  assert.equal(report.status, 0);
  assert.match(report.stdout, /VibeGuard/);
  assert.ok(report.stdout.includes(recorded.inspectionId));
  const prPosts = () => network.filter((item) => item.path === '/api/artifacts' && item.method === 'POST').length;
  const before = prPosts();
  const githubBaseline = process.env.VG_FE_TEST_GITHUB_DENIED === '1'
    ? (await readFile(join(work, 'github-test-methods'), 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    })).trim().split('\n').filter(Boolean) : [];
  await button('GitHub PR 검토').click();
  await page.getByLabel('저장소 (owner/name)').fill('team-test/fixture');
  await button('승인하고 PR 생성').click();
  assert.equal(prPosts(), before);
  await button('PR 생성 취소').click();
  assert.equal(prPosts(), before);
  await button('GitHub PR 검토').click();
  await page.getByLabel('저장소 (owner/name)').fill('team-test/fixture');
  await page.getByLabel('대상과 파일 차이', { exact: false }).check();
  const denied = process.env.VG_FE_TEST_GITHUB_DENIED === '1';
  const refused = await action('승인하고 PR 생성', 'POST', '/api/artifacts');
  assert.equal(refused.status(), 409);
  assert.equal((await refused.json()).error.code, denied ? 'GITHUB_PERMISSION_DENIED' : 'GITHUB_NOT_CONNECTED');
  await status(denied ? '쓰기 권한이 없어요' : '서버에 GitHub 연결이 설정되지');
  assert.equal(await page.getByRole('link', { name: '생성된 PR 열기' }).count(), 0);
  if (denied) {
    const methods = (await readFile(join(work, 'github-test-methods'), 'utf8')).trim().split('\n');
    assert.deepEqual(methods.slice(githubBaseline.length), ['GET']);
    await download('수정 ZIP 다운로드', 'zip');
  }
  await download('점검 결과 PDF 다운로드', 'pdf');
  assert.doesNotMatch(await page.locator('#delivery-body').innerText(), /^null$/m);
  await shot(denied ? 'integration-delivery-permission-denied' : 'integration-delivery-no-github');
  console.log(denied
    ? 'CONTROLLED GITHUB FE-추가-4 · actual backend GITHUB_PERMISSION_DENIED; upstream GET only; no PR link; ZIP/PDF remain downloadable'
    : 'BACKEND/REPLAY FE-추가-4 · ZIP opened and bytes matched, PDF opened and ID matched; no approval posts 0, GitHub disconnected, PDF still available');

  await writeFile(join(work, 'clock-offset'), '3605000');
  await page.waitForTimeout(220);
  const expiring = (await (await page.request.get(base + '/api/scan-runs/' + recorded.inspectionId)).json()).workflow.artifacts;
  for (const [type, label] of [['zip', '수정 ZIP 다운로드'], ['pdf', '점검 결과 PDF 다운로드']]) {
    const artifact = expiring.find((item) => item.type === type);
    assert.equal((await action(label, 'GET', '/api/artifacts/' + artifact.artifactId)).status(), 410);
  }
  await status('1시간 다운로드 기간');
  await writeFile(join(work, 'clock-offset'), '0');
  await page.waitForTimeout(220);
  page.once('dialog', (dialog) => dialog.accept());
  assert.equal((await action('이 검사 기록 삭제', 'DELETE', '/api/scan-runs/' + recorded.inspectionId)).status(), 501);
  await status('이 기록은 삭제되지 않았습니다');
  const history = await page.request.get(base + '/api/scan-runs/' + recorded.inspectionId);
  assert.equal(history.status(), 200);
  assert.equal((await history.json()).aiSummary, undefined);
  console.log('BACKEND FE-추가-5 · ZIP and PDF +1h returned 410; DELETE 501 and history remained; no stored AI summary field');

  mode = 'actual-server-controlled-upstream';
  await stage('검사').click();
  for (const [name, expected, retry] of [
    ['invalid', 'OPENAI_KEY_INVALID', false], ['quota', 'OPENAI_QUOTA_EXCEEDED', false],
    ['throttle', 'OPENAI_TEMPORARY_RATE_LIMIT', true], ['network', 'OPENAI_NETWORK_ERROR', true],
    ['timeout', 'OPENAI_TIMEOUT', true], ['5xx', 'OPENAI_UPSTREAM_ERROR', true], ['bad', 'OPENAI_BAD_RESPONSE', false],
  ]) {
    await writeFile(join(work, 'upstream-case'), name);
    const res = await scan('print("synthetic")', 'ai');
    assert.equal((await res.json()).error.code, expected);
    await status(expected);
    assert.equal(await page.locator('#retry').isVisible(), retry);
    assert.doesNotMatch(await result().innerText(), /문제 없음/);
  }
  await shot('integration-e1-invalid-response');
  await writeFile(join(work, 'upstream-case'), 'partial');
  const partial = await (await scan('const x = 1;\n'.repeat(3000), 'ai')).json();
  assert.equal(partial.status, 'partial');
  assert.ok(partial.parts.some((part) => part.status === 'failed'));
  await result().filter({ hasText: '일부 검사만 완료됐어요' }).waitFor();
  console.log('BACKEND/CONTROLLED UPSTREAM AI partial · successful and failed parts shown; no clean result');

  mode = 'recorded-f2-comparison-stub';
  const f2Record = JSON.parse(await readFile(join(process.env.VG_CANDIDATE,
    'docs/week-02/qa/evidence/qa3-compare.json'), 'utf8'))['결과'].find((item) => item['비교'].includes('F2'));
  assert.ok(f2Record.features.some((item) => item.featureId === 'button:#add-memo' && item.status === 'removed'));
  await page.route('**/api/scan-runs/' + recorded.inspectionId, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.workflow.verification = {
      beforeScanRunId: recorded.inspectionId, afterScanRunId: applied.inspectionId,
      featureListVersion: json.workflow.featureListVersion, performed: true, features: f2Record.features,
    };
    await route.fulfill({ response, json });
  });
  await visit(base + '/?scanRunId=' + recorded.inspectionId);
  await result().filter({ hasText: '문제 2개 발견' }).waitFor();
  await stage('수정·재검사').click();
  await expectText('#review-body', /메모 추가[\s\S]*사라짐[\s\S]*전체 삭제[\s\S]*미확인/);
  console.log('STUB/LABELED FE-추가-3 · recorded QA F2 comparison renders removed and unknown');

  console.log('BACKEND/CONTROLLED UPSTREAM FE-추가-6 · invalid, quota, throttle, network, timeout, 5xx, bad response and retryability');
  assert.deepEqual(messages, []);
} finally {
  await writeFile(join(work, 'clock-offset'), '0');
  await writeFile(join(work, 'upstream-case'), '');
  await context.close();
  if (process.env.VG_FE_VIDEO === '1') await page.video().saveAs(join(evidence, 'integration-flow.webm'));
  await writeFile(join(evidence, 'integration-network.json'), JSON.stringify(network, null, 2) + '\n');
  await browser.close();
}
