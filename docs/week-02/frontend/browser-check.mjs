import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// PLAYWRIGHT_MODULE may point at a local playwright-core/index.mjs installation.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright-core');
const app = 'http://127.0.0.1:4173/';
const out = new URL('./evidence/', import.meta.url);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
const page = await browser.newPage({ viewport: { width: 1240, height: 900 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const step = (name) => page.getByRole('navigation').getByRole('button', { name, exact: true });
const notice = (id) => page.locator(id).innerText();
const shot = (name) => page.screenshot({ path: new URL(name + '.png', out).pathname, fullPage: true });
const result = (name) => page.locator('#result').getByRole('heading', { name, exact: true }).waitFor();
const basic = () => page.locator('input[value="api"]').check();
const submit = async (code) => {
  await page.locator('#code').fill(code);
  await page.locator('#submit').click();
};

try {
  console.log('Chromium ' + browser.version());
  await page.goto(app);
  await basic();
  const seen = [];
  page.on('request', (req) => {
    if (req.url().endsWith('/inspections')) seen.push(req.url());
  });
  await page.locator('#submit').click();
  assert.match(await notice('#code-hint'), /붙여넣어/);
  assert.equal(seen.length, 0);
  await page.locator('#code-file').setInputFiles({
    name: 'example', mimeType: 'text/plain', buffer: Buffer.from('<main>\n<img src="example.png">\n</main>'),
  });
  await page.getByText('입력 완료', { exact: false }).waitFor();
  await page.locator('#submit').click();
  await result('문제 1개 발견');
  assert.match(await notice('#result'), /A01[\s\S]*2번째 줄/);
  await shot('01-live-a01');
  await step('화면 미리보기').click();
  assert.match(await notice('#preview-body'), /이미지가 아직 연결되지/);
  assert.equal(await page.locator('.evidence-marker').count(), 0);
  await step('검사').click();
  await submit('<img src="example.png" alt="예제">');
  await result('문제 없음');
  await submit('print("hello")');
  await result('검사하지 못했어요 (적용된 규칙 0개)');
  console.log('LIVE / I-5: extensionless UTF-8 upload → A01, clean HTML, unrecognized text, empty request blocked');
  const aiStatus = await page.request.get(app + 'api/ai/status');
  if (!(await aiStatus.json()).configured) {
    await page.locator('input[value="ai"]').check();
    await submit('<img src="example.png">');
    await result('서버가 요청을 받아들이지 않았어요');
    assert.match(await notice('#result'), /OPENAI_KEY_MISSING/);
    assert.equal(await page.locator('#retry').isVisible(), false);
    console.log('LIVE / I-4, I-5: OpenAI endpoint without a key → OPENAI_KEY_MISSING, no retry');
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.keyboard.press('Tab'); // skip link
  for (const title of ['검사', '화면 미리보기', '핵심 기능', '수정·재검사', '결과 받기']) {
    await page.keyboard.press('Tab');
    assert.equal(await step(title).evaluate((node) => document.activeElement === node), true);
  }
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#delivery-title').evaluate((node) => document.activeElement === node), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  assert.match(await notice('#delivery-body'), /코드 검사에서 먼저/);
  await shot('02-mobile-keyboard');
  console.log('LIVE / FE-1: all five destinations, 390px width, keyboard focus and action feedback');

  // Synthetic transport only. Capture an actual local Chromium viewport to exercise image scaling.
  const fixture = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await fixture.setContent('<style>body{font:24px sans-serif;background:#e8eee9;padding:32px}button{padding:16px}</style><h1>Team notes</h1><p>Review draft notes</p><button>View draft</button>');
  const bounds = await fixture.getByRole('button').boundingBox();
  const image = await fixture.screenshot();
  const pdf = await fixture.pdf();
  await fixture.close();
  const workflow = {
    scanRunId: 'fixture-run',
    preview: { status: 'ready', imageUrl: '/api/test-preview.png', width: 640, height: 360, markers: [
      { findingId: 'fixture-run:1', x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2, evidence: 'observed' },
      { findingId: 'fixture-run:2', x: 11, y: 11, evidence: 'inferred' },
      { findingId: 'wrong-run:1', x: 11, y: 11, evidence: 'observed' },
    ] },
    features: [
      { featureId: 'button-1', label: '초안 보기', type: 'button' },
      { featureId: 'screen-1', label: '메모 화면', type: 'screen' },
      { featureId: 'route-1', label: '/draft', type: 'route' },
    ],
    correction: { scanRunId: 'fixture-run', proposalId: 'proposal-1', diff: '- View draft\n+ View note draft' },
    verification: { beforeScanRunId: 'fixture-run', afterScanRunId: 'fixture-after', features: [
      { featureId: 'button-1', status: 'removed' }, { featureId: 'screen-1', status: 'retained' },
    ] },
    artifacts: [
      { scanRunId: 'fixture-run', type: 'zip', status: 'expired' },
      { scanRunId: 'fixture-run', type: 'pdf', status: 'ready', url: '/api/test-report.pdf' },
      { scanRunId: 'fixture-run', type: 'pr', status: 'failed', errorCode: 'PERMISSION_DENIED' },
    ],
  };
  const response = { inspectionId: 'fixture-run', status: 'completed', appliedRules: ['A01'], skippedRules: [],
    findings: [
      { findingId: 'fixture-run:1', ruleId: 'A01', severity: 'high', location: { line: 2 },
        explanation: '초안 버튼에서 이동할 곳을 알기 어려워요.', userImpact: '사용자가 초안을 찾기 어려워요.', recommendation: '버튼에 구체적인 이름을 넣으세요.' },
      { findingId: 'fixture-run:2', ruleId: 'A01', severity: 'low', explanation: '화면 좌표가 없는 문제예요.' },
    ], workflow,
  };
  await page.route('**/api/test-preview.png', (route) => route.fulfill({ body: image, contentType: 'image/png' }));
  await page.route('**/api/test-report.pdf', (route) => route.fulfill({ body: pdf, contentType: 'application/pdf' }));
  let reply = { json: response };
  await page.route('**/api/inspections', (route) => reply ? route.fulfill(reply) : route.abort());
  await page.setViewportSize({ width: 1240, height: 900 });
  await step('검사').click();
  await basic();
  await submit('<img src="fixture.png">');
  await result('문제 2개 발견');
  await step('화면 미리보기').click();
  await page.getByRole('button', { name: '화면 문제 1 · A01' }).click();
  assert.equal(await page.locator('.evidence-marker').count(), 1);
  assert.match(await notice('#preview-body'), /사용자가 초안을 찾기 어려워요[\s\S]*2번째 줄[\s\S]*fixture-run:1/);
  await page.evaluate(() => {
    const label = document.createElement('p');
    label.textContent = '검증용 응답 · 실제 제품 검사 결과 아님';
    label.className = 'banner';
    document.querySelector('main').prepend(label);
  });
  await shot('03-stub-marker');
  await page.getByRole('button', { name: '코드에서 같은 문제 보기' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.findingId), 'fixture-run:1');
  console.log('STUB / FE-2, I-1: click matched observed pixel coordinate and findingId; inferred/cross-run omitted');

  await step('수정·재검사').click();
  assert.match(await notice('#review-body'), /사라짐[\s\S]*유지[\s\S]*미확인/);
  await page.getByRole('button', { name: '이 수정본 선택' }).click();
  assert.match(await notice('#review-body'), /수정본을 선택했어요/);
  await page.getByRole('button', { name: '적용 선택 취소' }).click();
  await step('핵심 기능').click();
  await page.getByRole('button', { name: '기능 추가' }).click();
  await page.getByLabel('기능 이름 또는 경로').fill('메모 저장');
  await page.getByRole('button', { name: '항목 저장' }).click();
  await page.getByRole('button', { name: '초안 보기 수정' }).click();
  await page.getByLabel('기능 이름 또는 경로').fill('초안 목록 열기');
  await page.getByRole('button', { name: '항목 저장' }).click();
  await page.getByRole('button', { name: '/draft 제외' }).click();
  await page.getByRole('button', { name: '보완 내용 확인' }).click();
  assert.match(await notice('#features-body'), /자동 관측 · 사용자 수정[\s\S]*제외됨[\s\S]*사용자 추가/);
  await shot('04-stub-features');
  await step('수정·재검사').click();
  assert.doesNotMatch(await notice('#review-body'), /사라짐|유지/);
  await page.getByRole('button', { name: '재검사 상태 확인' }).click();
  assert.match(await notice('#review-body'), /전후 검사 API가 아직 연결되지/);
  assert.equal(await page.locator('#code').inputValue(), '<img src="fixture.png">');
  console.log('STUB / FE-3, I-2: added/edited/excluded + origin, retained/removed/unknown; local consent/cancel, original intact');

  await step('결과 받기').click();
  assert.match(await notice('#delivery-body'), /기간이 끝났어요[\s\S]*권한이 없어요/);
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: '점검 결과 PDF 다운로드' }).click(),
  ]);
  assert.equal(download.suggestedFilename(), 'vibeguard.pdf');
  assert.equal(await download.failure(), null);
  await shot('05-stub-delivery');
  // Wrong MIME never triggers a download or shows a ready file.
  reply = { json: { ...response, workflow: { ...workflow, artifacts: [
    { scanRunId: 'fixture-run', type: 'zip', status: 'ready', url: '/api/test-report.pdf' },
  ] } } };
  await step('검사').click();
  await submit('fixture');
  await result('문제 2개 발견');
  await step('결과 받기').click();
  await page.getByRole('button', { name: '수정 ZIP 다운로드' }).click();
  await page.getByText('서버가 요청한 파일 형식을 보내지 않았어요.').waitFor();
  console.log('STUB / FE-4, I-3: PDF download, ZIP expired/MIME rejection, PR permission denied; no artifact generation or real PR');

  await step('검사').click();
  for (const [code, text, retry] of [
    ['OPENAI_QUOTA_EXCEEDED', /할당량 또는 잔액/, false],
    ['OPENAI_TEMPORARY_RATE_LIMIT', /일시적으로/, true],
    ['OPENAI_BAD_RESPONSE', /결과로 읽을 수 없어요/, false],
  ]) {
    reply = { status: 503, json: { error: { code } } };
    await submit('fixture');
    await result('서버가 요청을 받아들이지 않았어요');
    assert.match(await notice('#result'), text);
    assert.equal(await page.locator('#retry').isVisible(), retry);
  }
  reply = { json: { ...response, findings: [null] } };
  await submit('fixture');
  await result('서버 응답을 이해하지 못했어요');
  reply = null;
  await submit('fixture');
  await result('서버에 연결하지 못했어요');
  assert.equal(await page.locator('#retry').isVisible(), true);
  reply = { json: { ...response, status: 'partial', workflow: { ...workflow, preview: { status: 'failed' } } } };
  await submit('fixture');
  await result('일부 검사만 완료됐어요');
  await step('화면 미리보기').click();
  assert.match(await notice('#preview-body'), /만들지 못했어요/);
  await step('결과 받기').click();
  assert.equal(await page.getByRole('button', { name: '점검 결과 PDF 다운로드' }).count(), 0);
  assert.deepEqual(errors, []);
  console.log('STUB / I-4: quota, temporary throttle, invalid AI response, network, preview and partial; no success artifacts on partial');
} finally {
  await browser.close();
}
