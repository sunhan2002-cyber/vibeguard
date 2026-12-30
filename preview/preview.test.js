import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { bigPage } from '../docs/week-02/qa/tools/big-page.mjs';
import { browserEnv, findBrowser, launchBrowser, NETWORK_OFF_FLAGS } from './browser.js';
import { startCanary } from './canary.js';
import { describeEffect, describeIdle, hideClock } from './effect.js';
import { featureIdOf } from './features.js';
import { openPage, PREVIEW_ORIGIN } from './page.js';
import { decodePng, findColorBox } from './png.js';
import { compareFeatures, DEFAULT_LIMITS, DEFAULT_VIEWPORT, looksLikeHtml, MAX_CODE_BYTES, previewCode } from './preview.js';
import { accessibilityIsOn, readWindowsOf } from './screen-reader.js';
import { mapSource } from './source-map.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const finding = (line, column, ruleId = 'A01') => ({ findingId: `r:${line}:${column}`, ruleId, location: { line, column } });

test('문제의 줄·열을 시작 태그와 잇고, 줄만 아는 AI 의견은 추정으로 둔다', () => {
  const code = '<main>\n  <img src="a>b.png">\n<p>가</p><p>나</p>\n</main>';
  const { html, tags, links } = mapSource(code, [finding(2, 3), finding(2, 1, 'AI01'), finding(3, 1, 'AI01'), finding(9, 1), finding(2, 5)]);
  assert.deepEqual(links.map((link) => link.evidence || link.reason), ['observed', 'inferred', 'AMBIGUOUS_LINE', 'NO_LOCATION', 'NO_TAG_AT_LOCATION']);
  assert.deepEqual([links[0].tag.name, links[0].tag.line, links[0].tag.column], ['img', 2, 3]);
  assert.equal(html.replace(/ data-vg-src=\d+ /g, ''), code);
  assert.equal(tags.length, 4);
});

test('스크립트와 주석 안의 꺾쇠는 태그로 세지 않고, 규칙이 짚은 문자열 속 태그만 표시한다', () => {
  const code = `<!-- <img> --><script>if (a <b && c> d) x = '<img src=1>';</script><circle/>`;
  assert.deepEqual(mapSource(code).tags.map((tag) => tag.name), ['script', 'circle']);
  const { html, links } = mapSource(code, [finding(1, code.indexOf("'<img") + 2)]);
  assert.equal(links[0].evidence, 'observed');
  assert.match(html, /x = '<img data-vg-src=1  src=1>'/);
  assert.match(html, /<circle data-vg-src=2 \/>/);
});

test('닫히지 않은 태그를 반복한 1MB 입력도 1초 안에 훑는다', () => {
  const started = performance.now();
  for (const piece of ['<a "', '<!--', '<img x="', '<script>']) mapSource(piece.repeat(1_000_000 / piece.length));
  looksLikeHtml(`${'<!---->'.repeat(140_000)}x`);
  assert.ok(performance.now() - started < 1000);
});

test('화면으로 그릴 수 있는지는 확장자가 아니라 내용으로 정한다', () => {
  for (const code of ['<!doctype html><p>', '\uFEFF <!-- 메모 --> <div>', '<svg width="1">']) assert.equal(looksLikeHtml(code), true);
  for (const code of ['회의 메모', 'import x from "y"; <p>', '<?php echo 1;', '< p>', '<!-- 닫지 않음']) assert.equal(looksLikeHtml(code), false);
});

test('크기 한도는 글자 수가 아니라 바이트로 세고, 1바이트만 넘어도 열지 않는다', async () => {
  const code = `<p>${'가'.repeat(400_000)}</p>`; // 글자는 40만 개지만 120만 바이트다
  const over = '<p>'.padEnd(MAX_CODE_BYTES + 1, 'a');
  const results = await Promise.all([code, over].map((text) => previewCode({ code: text, scanRunId: 'r', launch: () => assert.fail('브라우저를 띄우면 안 된다') })));
  assert.deepEqual(results.map(({ status, reason }) => [status, reason]), [['failed', 'INPUT_TOO_LARGE'], ['failed', 'INPUT_TOO_LARGE']]);
  assert.match(results[0].skippedRules[0].reason, /100만 바이트.*확인하지 않았습니다/);
});

const verified = (featureId, effect, label = featureId) => ({ featureId, type: 'button', label, status: 'verified', effect });
const other = (featureId, status, reason) => ({ featureId, type: 'button', label: featureId, status, reason });
const runOf = (features, exploredAll = true) => ({ status: 'completed', workflow: { features }, observation: { exploredAll } });
const verdict = (before, after, exploredAll) => {
  const { features: [{ status, reason }] } = compareFeatures(runOf([before]), runOf(after, exploredAll));
  return reason ? `${status} ${reason}` : status;
};

test('전후 모두 눌러 같은 결과를 본 기능만 유지로 판정한다', () => {
  const add = verified('add', { added: ['점검용 문구'] });
  assert.equal(verdict(add, [add]), 'retained');
  assert.equal(verdict(add, [verified('add', { added: ['다른 문구'] })]), 'changed DIFFERENT_RESULT');
  assert.equal(verdict(add, []), 'removed NOT_ON_SCREEN');
  assert.equal(verdict(add, [other('add', 'unverified', 'NO_VISIBLE_CHANGE')]), 'removed NO_VISIBLE_CHANGE');
  assert.equal(verdict(other('add', 'unverified', 'COVERED'), [add]), 'changed NOW_WORKS');
  assert.equal(verdict(add, [verified('new-id', { added: ['점검용 문구'] }, '새 이름')]), 'changed RENAMED');
});

test('입력칸은 글자가 들어가도 전에 보이던 반응이 없으면 사라짐으로 판정한다', () => {
  const input = (effect) => ({ featureId: 'search', type: 'input', label: '검색', status: 'verified', effect: { accepts: true, ...effect } });
  const search = input({ typing: { removed: ['컵'] } });
  assert.equal(verdict(search, [search]), 'retained');
  assert.equal(verdict(input(), [input()]), 'retained');
  assert.equal(verdict(search, [input()]), 'removed NO_VISIBLE_CHANGE');
  assert.equal(verdict(search, [input({ enter: { removed: ['컵'] } })]), 'changed DIFFERENT_RESULT');
});

test('새로 열린 화면은 글이 바뀌어도 유지로 보고, 같은 글의 숫자만 다르면 달라졌다고 판정한다', () => {
  const opens = (...figures) => verified('submit', { title: '결과', figures });
  assert.equal(verdict(opens('3문제 중 2개 맞혔어요'), [opens('3문제 중 2개 맞혔어요', '1위')]), 'retained');
  assert.equal(verdict(opens('3문제 중 2개 맞혔어요'), [opens('모두 3문제, 맞힌 것 2개')]), 'retained');
  assert.equal(verdict(opens('3문제 중 2개 맞혔어요'), [opens('3문제 중 0개 맞혔어요')]), 'changed DIFFERENT_RESULT');
  assert.equal(verdict(opens('9,000원', '500원'), [opens('500원', '9,000원')]), 'retained');
});

test('지금 시각은 비교하기 전에 지우고, 지금과 먼 타이머의 숫자는 그대로 둔다', () => {
  const at = [15, 24, 59];
  assert.equal(hideClock('저장 2026. 12. 29. 오후 3:25:02', at), '저장 2026. 12. 29. 오후 (시각)');
  assert.equal(hideClock('15:24에 추가 · 오후 3시 24분 58초', at), '(시각)에 추가 · 오후 (시각)');
  for (const text of ['25:00', '05:00', '남은 시간 01:24:59', '3:45', '오후 3시', '15:24:20', '1:2']) assert.equal(hideClock(text, at), text);
});

test('시각으로 만든 접수 번호와 걸린 시간은 달라도 같은 결과로 보고, 그 밖의 번호가 달라지면 달라졌다고 판정한다', () => {
  const [first, second] = [Date.UTC(2026, 11, 29, 6, 4, 5, 123), Date.UTC(2026, 11, 29, 6, 9, 41, 7)];
  const made = (text, seenAt) => ({ ...verified('send', { added: [text] }), seenAt: seenAt + 3000 });
  const compared = (write) => verdict(made(write(first), first), [made(write(second), second)]);
  for (const write of [
    (now) => `접수 번호 ${now}`, (now) => `R-${String(now).slice(-6)}`, (now) => new Date(now).toISOString(), (now) => new Date(now).toUTCString(),
    (now) => `런던 ${new Date(now).toISOString().slice(11, 16)}`, (now) => `결과 3개 (0.0${now % 7}초)`,
  ]) assert.equal(compared(write), 'retained', write(first));
  assert.equal(compared((now) => (now === first ? `접수 번호 ${now}` : '접수 번호 NaN')), 'changed DIFFERENT_RESULT');
  assert.equal(compared((now) => (now === first ? '합계 1450000원' : '합계 2900000원')), 'changed DIFFERENT_RESULT');
});

test('동작의 결과에서 저절로 바뀐 것은 빼고, 둘이 겹쳐 가릴 수 없으면 미확인으로 남긴다', () => {
  const view = (age, ...lines) => ({ age, lines, route: '/', title: '합성', states: [], controls: [], dialogs: [] });
  // 1초 뒤에 저절로 '준비 중'이 '컵'으로 바뀌고, 그 뒤로는 그대로인 화면
  const idle = describeIdle([view(0, '준비 중'), ...[1000, 2000, 3000, 4000, 5000, 6000].map((age) => view(age, '컵'))]);
  const press = (at, ...lists) => { const { effect, unsure } = describeEffect(view(...at), lists.map((list) => view(...list)), idle); return [effect, unsure]; };
  assert.equal(idle.calmAt, 1);
  assert.deepEqual(press([3000, '컵'], [3100, '컵'], [4200, '컵', '담았어요']), [{ added: ['담았어요'] }, false]);
  assert.deepEqual(press([3000, '컵'], [3100, '컵'], [4200, '컵']), [null, false]);
  assert.deepEqual(press([3000, '컵'], [3100, '준비 중']), [{ added: ['준비 중'], removed: ['컵'] }, false]);
  assert.deepEqual(press([700, '준비 중'], [900, '컵']), [null, true]);

  const add = verified('add', { added: ['점검용 문구'] });
  const less = { ...verified('add', { added: ['다른 문구'] }), unsure: true };
  assert.equal(verdict(add, [less]), 'unknown SELF_CHANGING');
  assert.equal(verdict(less, [add]), 'unknown SELF_CHANGING');
  assert.equal(verdict(less, [less]), 'retained');
  assert.equal(verdict(add, [other('add', 'unverified', 'SELF_CHANGING')]), 'unknown SELF_CHANGING');
});

test('누르지 못했거나 끝까지 보지 못했으면 미확인으로 남긴다', () => {
  const add = verified('add', { added: ['점검용 문구'] });
  assert.equal(verdict(add, [], false), 'unknown CHECK_INCOMPLETE');
  assert.equal(verdict(add, [other('add', 'unverified', 'TIME_LIMIT')]), 'unknown TIME_LIMIT');
  assert.equal(verdict(other('add', 'unverified', 'TIME_LIMIT'), [add]), 'unknown TIME_LIMIT');
  assert.equal(verdict(other('wipe', 'skipped', 'RISKY_ACTION'), [other('wipe', 'skipped', 'RISKY_ACTION')]), 'unknown RISKY_ACTION');
  assert.equal(verdict({ ...add, sameName: 2 }, [add]), 'unknown FEWER_SAME_NAME');
  assert.equal(verdict(add, [{ ...add, sameName: 2 }]), 'retained');
  // 저절로 뜨는 안내 창이 덮기 전에 누른 버튼은, 다른 검사에서 때를 놓쳐 가려져 있었어도 코드가 달라진 것이 아니다.
  const covered = other('add', 'unverified', 'COVERED');
  assert.equal(verdict({ ...add, passes: 'covered' }, [covered]), 'unknown COVERED');
  assert.equal(verdict(covered, [{ ...add, passes: 'covered' }]), 'unknown COVERED');
  assert.equal(verdict(add, [covered]), 'removed COVERED');
  assert.equal(verdict(covered, [add]), 'changed NOW_WORKS');
  assert.equal(verdict({ ...add, passes: 'covered' }, []), 'removed NOT_ON_SCREEN');
  assert.equal(verdict({ ...add, passes: 'gone' }, []), 'unknown SELF_CHANGING');
  assert.equal(verdict(other('x', 'unverified', 'NO_VISIBLE_CHANGE'), [other('x', 'unverified', 'NO_VISIBLE_CHANGE')]), 'unknown NO_VISIBLE_CHANGE');
});

test('이전 코드가 없거나 화면을 열지 못했으면 판정을 내지 않고, 비교하지 못했다고만 알린다', () => {
  const failed = { status: 'failed', workflow: { features: [] }, observation: {} };
  const good = runOf([verified('add', { added: ['가'] })]);
  // 판정이 하나라도 섞이면 DB가 COMPARISON_NOT_PERFORMED로 거부한다. 사용자가 추가한 기능도 마찬가지다.
  const user = [{ featureId: 'local:1', type: 'button', label: 'add' }];
  for (const [before, after, reason] of [[undefined, good, 'NO_PREVIOUS_CODE'], [failed, good, 'BEFORE_PREVIEW_FAILED'], [good, failed, 'AFTER_PREVIEW_FAILED']]) {
    assert.deepEqual(compareFeatures(before, after, user), { performed: false, reason, features: [], added: [] });
  }
});

test('사용자가 추가한 기능은 관측한 이름과 맞을 때만 판정하고, 아니면 미확인이다', () => {
  const add = verified('button:#add', { added: ['가'] }, '메모 추가');
  const user = [{ featureId: 'local:1', type: 'button', label: '메모추가' }, { featureId: 'local:2', type: 'button', label: '메모 공유' }];
  const { features } = compareFeatures(runOf([add]), runOf([]), user);
  assert.deepEqual(features.slice(1).map((item) => [item.source, item.status, item.reason]), [['user', 'removed', 'NOT_ON_SCREEN'], ['user', 'unknown', 'NOT_OBSERVED']]);
});

test('브라우저에는 실행에 필요한 환경 변수만 넘기고 서버의 키는 넘기지 않는다', () => {
  assert.deepEqual(browserEnv({ PATH: '/bin', TEMP: '/tmp', OPENAI_API_KEY: '가짜', VG_GITHUB_TOKEN: '가짜', VG_FINGERPRINT_KEY: '가짜' }), { PATH: '/bin', TEMP: '/tmp' });
});

test('기능 ID에 주소 뒤의 비밀값, 메일 주소, 파일 내용을 넣지 않고, 아주 긴 주소도 서로 구별한다', () => {
  const idOf = (protocol, origin, path) => featureIdOf({ kind: 'link', label: '열기', link: { protocol, origin, path } }, 'screen:/');
  assert.deepEqual([
    idOf('https:', PREVIEW_ORIGIN, '/#/guide'), idOf('https:', 'https://a.example.com', '/cart?token=비밀#끝'), idOf('https:', 'https://b.example.com', '/cart'),
    idOf('mailto:', 'null', 'me@example.invalid'), idOf('data:', 'null', 'text/csv,이름,번호'), idOf('', '', ''),
  ], ['route:#/guide', 'route:https://a.example.com/cart', 'route:https://b.example.com/cart', 'route:mailto:열기', 'route:data:열기', 'route:열기']);
  const [one, other] = ['가', '나'].map((end) => idOf('https:', PREVIEW_ORIGIN, `/#/${'긴'.repeat(300)}${end}`));
  assert.ok(one !== other && one.length < 200);
});

test('미리보기 안에서 예상하지 못한 오류가 나도 던지지 않고, 오류 글에 섞인 폴더 이름은 남기지 않는다', async () => {
  const launch = async () => { throw new TypeError('C:\\Users\\someone\\app을 읽지 못함'); };
  const result = await previewCode({ code: '<h1>가</h1>', scanRunId: 'r', findings: [finding(1, 1)], launch });
  assert.deepEqual([result.status, result.reason, result.workflow.features, result.unplaced.length], ['failed', 'PREVIEW_ERROR', [], 1]);
  assert.match(result.observation.error, /^TypeError preview\.test\.js:\d+$/);
});

// 아래는 실제 브라우저를 띄운다. 브라우저가 없는 환경에서는 통과가 아니라 '건너뜀'으로 표시된다.
const inBrowser = { skip: findBrowser() ? false : 'Edge/Chrome이 없음', concurrency: 3 };
// 시간 제한 자체는 run-qa.mjs가 제품 기본값으로 확인한다. 여기서는 컴퓨터가 잠시 느려져도 판정만 검사하도록 넉넉히 준다.
const PATIENT = { ...DEFAULT_LIMITS, loadMs: 20_000, stepMs: 15_000, totalMs: 45_000 };
const open = (code, options) => previewCode({ code, scanRunId: 'r', limits: PATIENT, ...options });
const fixture = (name) => readFileSync(new URL(`../docs/week-02/qa/fixtures/${name}`, import.meta.url), 'utf8');
const colored = (color, style = '') => `<img style="display:block;width:90px;height:50px;${style}" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Crect width='999' height='999' fill='%23${color}'/%3E%3C/svg%3E">`;
// 브라우저를 끝낸 직후에는 자식 프로세스가 파일을 잡고 있을 수 있어, 읽을 수 있을 때까지 기다린다.
const readWhenFree = async (file) => {
  for (const end = Date.now() + 30_000; ; await wait(100)) {
    try { return readFileSync(file); } catch (error) {
      if (error.code === 'ENOENT') return Buffer.alloc(0); // 그사이 지워졌다면 남은 내용도 없다
      if (error.code !== 'EBUSY' || Date.now() > end) throw error;
    }
  }
};
// 이 실행의 임시 폴더를 쓰는 프로세스. 오류 보고용 보조 프로세스(crashpad)는 잠시 뒤 스스로 끝나므로 뺀다.
const processesUsing = (folder) => execFileSync(...(process.platform === 'win32'
  ? ['powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }']]
  : ['ps', ['-axo', 'args']]), { encoding: 'utf8', maxBuffer: 1e8 })
  .split('\n').filter((line) => line.includes(path.basename(folder)) && !line.includes('crashpad'));
const findImage = (code) => {
  const before = code.slice(0, code.indexOf('<img'));
  return finding(before.split('\n').length, before.length - before.lastIndexOf('\n'));
};

test('브라우저가 시작하지 못하면 브라우저가 남긴 이유를 사용자 폴더 이름 없이 개발자용 단서에 적는다', () => {
  // 브라우저 대신 Node를 띄운다. 모르는 옵션이라고 적고 바로 꺼진다.
  const script = `const { previewCode } = await import(${JSON.stringify(new URL('./preview.js', import.meta.url))});
    const { reason, observation } = await previewCode({ code: '<h1>글</h1>', scanRunId: 'x' }); console.log(JSON.stringify([reason, observation.error]));`;
  const [reason, error] = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, BROWSER_PATH: process.execPath } }));
  assert.equal(reason, 'BROWSER_EXITED');
  assert.match(error, /bad option/);
  assert.ok(!error.replaceAll('/', '\\').toLowerCase().includes(homedir().replaceAll('/', '\\').toLowerCase()), error);
});

test('실제 브라우저', inBrowser, async (t) => {
  const placed = async (code, viewport) => {
    const { image, workflow: { preview }, unplaced } = await open(code, { findings: [findImage(code)], ...(viewport && { viewport }) });
    return { box: findColorBox(decodePng(image), [0xff, 0x00, 0xaa]), marker: preview.markers[0], preview, unplaced };
  };
  await Promise.all([
    t.test('2배 화면에서도 좌표가 이미지 픽셀과 같다', async () => {
      const { box, marker, preview } = await placed(`<body style="margin:0"><p>앞</p>${colored('ff00aa', 'margin-left:30px')}`, { width: 600, height: 400, deviceScaleFactor: 2 });
      assert.deepEqual([preview.width, preview.height], [1200, 800]);
      assert.deepEqual(marker.rect, box);
    }),
    t.test('첫 화면보다 아래에 있는 그림과 화면 아래에 고정된 그림의 좌표도 픽셀과 같다', async () => {
      const below = await placed(`<body style="margin:0"><div style="height:100vh"></div>${colored('ff00aa')}<div style="height:900px"></div>`);
      const pinned = await placed(`<body style="margin:0"><div style="height:2000px">긴 화면</div>${colored('ff00aa', 'position:fixed;bottom:0')}`);
      assert.deepEqual(below.marker.rect, below.box);
      // 고정 요소는 캡처할 때 자리가 달라질 수 있다. 맞게 표시하거나, 표시하지 않아야 한다.
      if (pinned.marker) assert.deepEqual(pinned.marker.rect, pinned.box);
      else assert.equal(pinned.unplaced.length, 1);
    }),
    t.test('화면이 열리는 중이거나 시계를 돌리는 중에 멈춰도, 전체 제한 시간이 되면 바로 끝낸다', async () => {
      const [opening, watching] = await Promise.all([
        ['<h1>합성</h1><script>for (;;);</script>', 5000],
        ['<h1>합성</h1><button id="go" type="button" onclick="setTimeout(() => { for (;;); }, 600)">가기</button>', 10_000],
      ].map(([code, totalMs]) => open(code, { limits: { ...PATIENT, totalMs } })));
      assert.deepEqual([opening.status, opening.reason], ['failed', 'TIME_LIMIT']);
      assert.equal(watching.workflow.features.find((item) => item.featureId === 'button:#go').reason, 'TIME_LIMIT');
      for (const { observation } of [opening, watching]) assert.ok(observation.durationMs < observation.limits.totalMs + 5000, `${observation.durationMs}ms`);
    }),
    t.test('줄 번호용 속성을 넣어도 화면 그림은 원본과 같다', async () => {
      const code = fixture('F1-memo.html');
      const browser = await launchBrowser();
      try {
        const shots = await Promise.all([code, mapSource(code).html].map(async (html) => {
          const page = await openPage(browser, html, { viewport: DEFAULT_VIEWPORT, limits: PATIENT });
          await page.load();
          return decodePng(Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')).data;
        }));
        assert.ok(shots[0].equals(shots[1]));
      } finally { await browser.close(); }
    }),
    t.test('미리보기에서 나온 통신이 바깥 서버에 하나도 닿지 않는다', async () => {
      const canary = await startCanary();
      const result = await open(fixture('F3/08-external-requests.html').replaceAll('127.0.0.1:5390', `127.0.0.1:${canary.port}`));
      await wait(1000);
      assert.deepEqual(canary.close(), {});
      assert.ok(result.observation.blocked.length > 5);
      assert.doesNotMatch(JSON.stringify(result.observation.blocked), /css-image|websocket\/|form\//); // 주소의 뒷부분은 남기지 않는다
    }),
    t.test('격리 때문에 바깥 것을 못 받은 버튼은 유지도 사라짐도 아닌 미확인이다', async () => {
      const app = (head, action) => `<!doctype html><meta charset="utf-8">${head}<h1>합성 화면</h1><p id="out">처음</p><button id="go" type="button" onclick="${action}">넣기</button>`;
      const works = app('', "out.textContent='결과'");
      const library = app('<script src="https://cdn.example.com/kit.js"></script>', "out.textContent=Kit.clean('결과')");
      const api = app('', "fetch('https://api.example.com/list').catch(()=>{out.textContent='불러오지 못했어요'})");
      const styleOnly = app('<link rel="stylesheet" href="https://fonts.example.com/font.css">', '');
      const [before, ...afters] = await Promise.all([works, library, api, styleOnly].map((code) => open(code)));
      const judged = afters.map((after) => compareFeatures(before, after).features.find((item) => item.featureId === 'button:#go'));
      assert.deepEqual(judged.map(({ status, reason }) => [status, reason]), [['unknown', 'OUTSIDE_NEEDED'], ['unknown', 'OUTSIDE_NEEDED'], ['removed', 'NO_VISIBLE_CHANGE']]);
      assert.equal(compareFeatures(afters[1], afters[1]).features.find((item) => item.featureId === 'button:#go').status, 'unknown');
      assert.deepEqual(afters[1].observation.blocked, [{ kind: 'xhr', host: 'api.example.com', count: 1 }]);
    }),
    t.test('바깥 스타일이 막힌 화면에서는 겹침 문제를 만들지 않고, 확인하지 않았다고 알린다', async () => {
      const overlap = '<h1>가</h1><div style="position:relative"><button id="a" type="button">누르기</button><p style="position:absolute;left:0;top:0;margin:0;background:#fff">가림</p></div>';
      const [plain, styled] = await Promise.all(['', '<link rel="stylesheet" href="https://cdn.example.com/a.css">'].map((head) => open(head + overlap)));
      assert.deepEqual([plain.findings.map((item) => item.ruleId), plain.appliedRules, plain.skippedRules], [['SCR01'], ['SCR01'], []]);
      assert.deepEqual([styled.findings, styled.appliedRules, styled.skippedRules.map((item) => item.ruleId)], [[], [], ['SCR01']]);
    }),
    t.test('누르면 새로고침·이동·문서 교체를 하는 버튼이 있어도 끝까지 관측한다', async () => {
      const actions = { reload: 'location.reload()', tab: "location.href='?tab=2'", file: "location.href='other.html'", away: "location.href='https://example.com/'", push: "history.pushState({},'','/tab')", rewrite: "document.open();document.write('<h1>새 문서</h1>');document.close()" };
      const { status, workflow } = await open(`<h1>합성 화면</h1>${Object.entries(actions).map(([id, action]) => `<button id="${id}" type="button" onclick="${action}">${id}</button>`).join('')}`);
      const found = Object.fromEntries(workflow.features.map((item) => [item.featureId.replace('button:#', ''), item.reason || item.status]));
      assert.equal(status, 'partial');
      assert.deepEqual(Object.keys(actions).map((id) => found[id]), ['NO_VISIBLE_CHANGE', 'verified', 'OUTSIDE_NEEDED', 'OUTSIDE_NEEDED', 'verified', 'verified']);
    }),
    t.test('코드 내용이 임시 폴더에 남지 않고, 끝나면 폴더와 프로세스도 사라진다', async () => {
      const mark = `VGMARK${Math.random().toString(36).slice(2)}`;
      const browser = await launchBrowser();
      try {
        const page = await openPage(browser, `<h1>${mark}</h1><script>localStorage.setItem('a', '${mark}'); document.cookie = 'b=${mark}'; const c = '${mark}';</script>`, { viewport: DEFAULT_VIEWPORT, limits: PATIENT });
        await page.load();
        await wait(1500);
        assert.ok(processesUsing(browser.profile).length > 1);
        const running = () => { try { return process.kill(browser.pid, 0); } catch { return false; } };
        // 제품처럼 모든 프로세스를 끝낸 뒤, 지우기 전에 남은 파일을 모두 읽는다. 본체만 끝내면 바쁜 컴퓨터에서 나머지가 10초 넘게 파일을 붙잡았다.
        const { processInfo } = await browser.send('SystemInfo.getProcessInfo');
        for (const { id } of processInfo) try { process.kill(id, 'SIGKILL'); } catch { /* 이미 끝남 */ }
        while (running()) await wait(50);
        const files = readdirSync(browser.profile, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
        const contents = await Promise.all(files.map(readWhenFree));
        const holding = files.filter((_, index) => [mark, Buffer.from(mark, 'utf16le')].some((form) => contents[index].includes(form)));
        assert.ok(files.length > 10);
        assert.deepEqual(holding, []);
      } finally { await browser.close(); }
      assert.equal(await browser.removed, true);
      assert.equal(existsSync(browser.profile), false);
      assert.deepEqual(processesUsing(browser.profile), []);
    }),
    t.test('다른 프로그램이 임시 폴더를 붙잡고 있어도 끝난 결과를 늦추거나 버리지 않고, 놓으면 지운다', async () => {
      let browser, holder;
      const startedAt = Date.now();
      const launch = async () => {
        browser = await launchBrowser();
        holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { cwd: browser.profile, stdio: 'ignore' });
        return browser;
      };
      try {
        const { status, observation } = await open('<h1>합성 화면</h1><p>글</p>', { launch });
        assert.equal(status, 'completed');
        assert.ok(Date.now() - startedAt - observation.durationMs < 1000);
        if (process.platform === 'win32') assert.equal(existsSync(browser.profile), true); // 정말 붙잡혀 있었는지
      } finally { holder?.kill(); }
      assert.equal(await browser.removed, true);
      assert.equal(existsSync(browser.profile), false);
    }),
    t.test('이름이 같은 버튼 둘 중 하나가 사라지면 유지로 판정하지 않고, 버튼이 너무 많으면 끝까지 봤다고 하지 않는다', async () => {
      const row = (name) => `<p id="${name}">0</p><button type="button" onclick="${name}.textContent++">추가</button>`;
      const [two, one, many] = await Promise.all([`<h1>합성</h1>${row('memo')}${row('plan')}`, `<h1>합성</h1>${row('memo')}`, `<h1>합성</h1>${'<button type="button" disabled>칸</button>'.repeat(501)}`].map((code) => open(code)));
      const add = compareFeatures(two, one).features.find((item) => item.label === '추가');
      assert.deepEqual([add.status, add.reason], ['unknown', 'FEWER_SAME_NAME']);
      assert.deepEqual([two.observation.exploredAll, many.observation.exploredAll, many.status], [true, false, 'partial']);
    }),
    t.test('버튼은 그대로여도 입력칸만 사라지면 사라짐으로 잡고, 넣어 보지 못한 입력칸은 미확인이다', async () => {
      const app = (author) => `<h1>합성</h1><p id="out">0</p><input id="title" aria-label="제목">${author}<input id="fixed" aria-label="고정" value="그대로" readonly><label><input id="agree" type="checkbox">동의</label><button id="go" type="button" onclick="out.textContent=title.value">넣기</button>`;
      const [before, after] = await Promise.all([app('<input id="author" aria-label="작성자">'), app('')].map((code) => open(code)));
      const found = Object.fromEntries(compareFeatures(before, after).features.map((item) => [item.featureId, item.reason || item.status]));
      assert.deepEqual(found, { 'screen:/': 'retained', 'input:#title': 'retained', 'input:#author': 'NOT_ON_SCREEN', 'input:#fixed': 'NO_VISIBLE_CHANGE', 'input:#agree': 'INPUT_NOT_TRIED', 'button:#go': 'retained' });
    }),
    t.test('한도를 꽉 채운 1,000,000바이트 화면도 열고 버튼까지 확인하며, 화면마다 걸린 시간을 남긴다', async () => {
      const code = bigPage(MAX_CODE_BYTES);
      assert.equal(Buffer.byteLength(code), 1_000_000);
      const { status, workflow, observation } = await open(code);
      assert.equal(status, 'completed');
      assert.equal(workflow.features.find((item) => item.featureId === 'button:#count').status, 'verified');
      assert.deepEqual(observation.timings.map((item) => [item.target, item.loadMs > 0, item.clickMs > 0, item.failedStep]), [['first', true, false, null], ['button:#count', true, true, null]]);
      assert.ok(observation.browser.startMs > 0);
    }),
    t.test('멈춘 화면은 어느 화면의 어느 단계에서 멈췄는지 남긴다', async () => {
      const { workflow, observation } = await open('<h1>합성</h1><button id="stuck" type="button" onclick="for (;;);">멈춤</button>', { limits: { ...PATIENT, stepMs: 4000 } });
      assert.equal(workflow.features.find((item) => item.featureId === 'button:#stuck').reason, 'NOT_RESPONDING');
      assert.deepEqual(observation.timings.map(({ target, failedStep }) => [target, failedStep]), [['first', null], ['button:#stuck', 'Input.dispatchMouseEvent']]);
    }),
    t.test('다른 프로그램이 브라우저 창을 조회해도 접근성 정보를 만들지 않는다', { skip: process.platform === 'win32' ? false : 'Windows에서만 확인한다' }, async () => {
      const states = await Promise.all([NETWORK_OFF_FLAGS, undefined].map(async (flags) => {
        const browser = await launchBrowser({ flags });
        try {
          assert.ok(await readWindowsOf(browser.pid) > 0);
          return await accessibilityIsOn(browser);
        } finally { await browser.close(); }
      }));
      assert.deepEqual(states, [true, false]); // 옵션이 없으면 켜지는 것을 함께 보여야, 꺼진 결과가 의미를 갖는다
    }),
    t.test('줄바꿈이 CRLF인 같은 코드도 줄 번호·좌표·기능 판정이 LF와 같다', async () => {
      const lf = fixture('F1-memo.html').replace(/\r\n/g, '\n');
      const [a, b] = await Promise.all([lf, lf.replace(/\n/g, '\r\n')].map((code) => open(code, { findings: [findImage(code)] })));
      const seen = ({ findings, workflow }) => [workflow.preview.markers.map(({ rect, element }) => [rect, element]), findings.map((item) => item.location)];
      assert.equal(a.workflow.preview.markers.length, 2);
      assert.deepEqual(seen(b), seen(a));
      const { features } = compareFeatures(a, b);
      assert.deepEqual([...new Set(features.map((item) => item.reason || item.status))].sort(), ['COVERED', 'RISKY_ACTION', 'retained']);
    }),
    t.test('깨진 주소, 스스로 새로 열리는 화면, 이름이 겹친 폼이 있어도 던지지 않고 나머지를 확인한다', async () => {
      const odd = ['<a href="http://">홈</a><img src="http://xn--a/">', '<svg width="99" height="30"><a href="#/x"><text y="20">링크</text></a></svg>', '<script>setTimeout(() => location.reload(), 50)</script>', '<form onclick="1"><input name="getAttribute"></form>'];
      const results = await Promise.all(odd.map((piece) => open(`<h1>합성</h1><button id="go" type="button" onclick="this.textContent='됨'">가기</button>${piece}`)));
      assert.deepEqual(results.map(({ workflow }) => workflow.features.find((item) => item.featureId === 'button:#go')?.status), odd.map(() => 'verified'));
    }),
    t.test('다른 것이 겹쳐 있으면 그것이 대신 눌리지 않게 누르지 않고, 휴지통 그림만 있는 버튼도 누르지 않는다', async () => {
      const wipe = (style) => `<button type="button" style="${style}" onclick="out.textContent='지워짐'">🗑️</button>`;
      const { workflow } = await open(`<h1>합성</h1><p id="out">그대로</p><div style="position:relative;height:60px"><button id="save" type="button" style="position:absolute;width:200px;height:60px">저장</button>${wipe('position:absolute;left:60px;top:15px;width:80px;height:30px')}</div>
        <div style="position:relative;height:40px"><input id="memo" aria-label="메모" style="width:200px"><span style="position:absolute;inset:0;background:#fdd">공지</span></div>`);
      const found = Object.fromEntries(workflow.features.map((item) => [item.featureId, item.reason || item.status]));
      assert.deepEqual(found, { 'screen:/': 'verified', 'button:#save': 'COVERED', 'button:screen:/:🗑️': 'RISKY_ACTION', 'input:#memo': 'COVERED' });
      assert.doesNotMatch(JSON.stringify(workflow), /지워짐/);
      // 링크 안에 버튼을 넣은 흔한 모양은 둘 다 확인하고, 안에 든 것이 삭제나 폼 제출이면 바깥도 누르지 않는다.
      const nested = await open(`<h1>합성</h1><a href="#/memos"><button type="button">메모 보기</button></a><div id="row" onclick="out.textContent='열림'" style="width:200px;text-align:center"><button type="button" id="erase">비우기</button></div><p id="out"></p>`);
      assert.deepEqual(Object.fromEntries(nested.workflow.features.map((item) => [item.featureId, item.reason || item.status])), {
        'screen:/': 'verified', 'route:#/memos': 'verified', 'button:screen:/:메모 보기': 'verified', 'button:#row': 'RISKY_ACTION', 'button:#erase': 'RISKY_ACTION',
      });
    }),
    t.test('보지 못한 버튼이 있으면 끝까지 봤다고 하지 않고, 스크롤할 때만 보이는 맨 위로 버튼은 세지 않는다', async () => {
      const [late, growing, top] = await Promise.all([
        `<h1>합성</h1><button id="go" type="button" onclick="this.textContent='됨'">가기</button><script>setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<button id="late" type="button">늦은 버튼</button>'), 500)</script>`,
        `<h1>합성</h1><button id="go" type="button" onclick="this.textContent='됨'">가기</button><script>setInterval(() => document.body.insertAdjacentHTML('beforeend', '<button type="button">새 글</button>'), 1500)</script>`,
        `<h1>합성</h1><div style="height:2000px"></div><button id="go" type="button" onclick="this.textContent='됨'">가기</button><div style="height:2000px"></div><button id="top" type="button" hidden style="position:fixed;bottom:0">맨 위로</button><script>addEventListener('scroll', () => { document.getElementById('top').hidden = scrollY < 300; })</script>`,
      ].map((code) => open(code)));
      assert.deepEqual([late.status, late.observation.appearedLater, late.workflow.features.map((item) => item.reason || item.status)], ['completed', 0, ['verified', 'verified', 'NO_VISIBLE_CHANGE']]);
      assert.deepEqual([growing.status, growing.observation.appearedLater > 0, growing.workflow.features.map((item) => item.status)], ['partial', true, ['verified', 'verified']]);
      assert.deepEqual([top.status, top.observation.appearedLater, top.workflow.features.map((item) => item.status)], ['completed', 0, ['verified', 'verified']]);
    }),
    t.test('아주 넓은 화면, 아주 긴 값, 아주 많은 요청이 이미지와 결과를 끝없이 키우지 못한다', async () => {
      const { image, workflow, ...rest } = await open(`<h1>합성</h1><div style="width:30000px;height:9px"></div><button id="go" type="button">가기</button><script>
        history.replaceState({}, '', '#' + 'a'.repeat(5e4)); go.setAttribute('aria-expanded', 'a'.repeat(1e6)); document.body.append('가'.repeat(5e4));
        for (let i = 0; i < 300; i++) new Image().src = 'https://h' + i + '.example.invalid/';</script>`);
      assert.deepEqual([workflow.preview.width, rest.observation.blocked.length], [4000, 100]);
      assert.ok(JSON.stringify({ workflow, ...rest }).length < 100_000);
    }),
    t.test('검색칸이 있어도 목록의 버튼을 누르고, 검색이나 Enter로 추가하기가 망가지면 유지로 판정하지 않는다', async () => {
      // 검색은 글자를 넣고 0.3초 뒤에 걸러진다. 다른 버튼을 누르기 전에 검색칸까지 채우면 '담기'가 모두 사라진다.
      const app = ({ search = 'item.includes(word.value)', enter = "event.key === 'Enter'" } = {}) => `<h1>합성 가게</h1><input id="word" aria-label="검색"><ul id="items"></ul><p>담은 수 <b id="count">0</b></p>
        <input id="memo" aria-label="메모"><ul id="memos"></ul><form><input id="name" aria-label="이름"><button>보내기</button></form><script>
        const draw = () => { items.innerHTML = ['컵', '조명', '의자'].filter((item) => ${search}).map((item) => '<li>' + item + ' <button type="button" onclick="count.textContent++">담기</button></li>').join(''); };
        let timer; word.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(draw, 300); }); draw();
        memo.addEventListener('keydown', (event) => { if (${enter}) { memos.insertAdjacentHTML('beforeend', '<li>' + memo.value + '</li>'); memo.value = ''; } });</script>`;
      const [works, again, noSearch, noEnter] = await Promise.all([app(), app(), app({ search: 'true' }), app({ enter: 'false' })].map((code) => open(code)));
      const judged = (after) => Object.fromEntries(compareFeatures(works, after).features.map((item) => [item.label, [item.status, item.reason].filter(Boolean).join(' ')]));
      const same = { '합성 가게': 'retained', 검색: 'retained', 메모: 'retained', 이름: 'retained', 담기: 'retained', 보내기: 'unknown FORM_SUBMIT' };
      assert.deepEqual(judged(again), same);
      assert.deepEqual(judged(noSearch), { ...same, 검색: 'removed NO_VISIBLE_CHANGE' });
      assert.deepEqual(judged(noEnter), { ...same, 메모: 'removed NO_VISIBLE_CHANGE' });
    }),
    t.test('시작을 눌러도 시간이 가지 않으면 유지가 아니고, 저절로 바뀌는 숫자는 버튼의 결과로 세지 않는다', async () => {
      const app = (tick) => `<h1>합성 타이머</h1><p id="sale">마감까지 500초</p><p id="left">25:00</p><button id="start" type="button">시작</button><button id="dead" type="button">먹통</button><script>
        let sec = 500; setInterval(() => { sale.textContent = '마감까지 ' + --sec + '초'; }, 700);
        let rest = 1500; start.addEventListener('click', () => { start.textContent = '일시정지'; setInterval(() => { ${tick} }, 1000); });</script>`;
      const [works, again, stuck] = await Promise.all(["rest--; left.textContent = Math.floor(rest / 60) + ':' + String(rest % 60).padStart(2, '0');", null, ''].map((tick, index, all) => open(app(tick ?? all[0]))));
      const judged = (after) => Object.fromEntries(compareFeatures(works, after).features.map((item) => [item.featureId, [item.status, item.reason].filter(Boolean).join(' ')]));
      const same = { 'screen:/': 'retained', 'button:#start': 'retained', 'button:#dead': 'unknown NO_VISIBLE_CHANGE' };
      assert.deepEqual(judged(again), same);
      assert.deepEqual(judged(stuck), { ...same, 'button:#start': 'changed DIFFERENT_RESULT' });
    }),
    t.test('조금 뒤에 뜨는 목록은 뜰 때까지 기다려 그 안의 버튼까지 누르고, 저절로 뜬 것을 버튼의 결과로 세지 않는다', async () => {
      // '계산'은 누를 때 다른 스레드를 새로 만들어 맡긴다. 1초쯤 걸리는 이 계산은 시계를 빨리 돌려도 빨라지지 않는다.
      const code = `<h1>합성 가게</h1><p id="count">담은 수 0</p><button id="dead" type="button">먹통</button><button id="sum" type="button">계산</button><p id="out"></p><ul id="items"></ul><script>
        let added = 0; const add = () => { count.textContent = '담은 수 ' + ++added; };
        setTimeout(() => { items.innerHTML = ['컵', '조명'].map((name) => '<li><button type="button" onclick="add()">' + name + ' 담기</button></li>').join(''); }, 400);
        const job = 'let odd = 0; for (let i = 0; i < 1e9; i++) odd += i % 2; postMessage(odd)';
        sum.addEventListener('click', () => { new Worker(URL.createObjectURL(new Blob([job]))).onmessage = ({ data }) => { out.textContent = '답 ' + data; }; });</script>`;
      const [before, after] = await Promise.all([open(code), open(code)]);
      assert.deepEqual(before.workflow.features.map((item) => [item.label, item.reason ?? item.effect.added?.join()]), [
        ['합성 가게', undefined], ['먹통', 'NO_VISIBLE_CHANGE'], ['계산', '답 500000000'], ['컵 담기', '담은 수 1'], ['조명 담기', '담은 수 1'],
      ]);
      assert.deepEqual([before.status, compareFeatures(before, after).features.map((item) => item.status)], ['completed', ['retained', 'unknown', 'retained', 'retained', 'retained']]);
    }),
    t.test('다른 스레드의 계산이 끝나지 않으면 결과가 없다고 하지 않고, 화면을 다시 열 때는 기다리지 않는다', async () => {
      const limits = { ...PATIENT, stepMs: 4000 };
      const code = `<h1>합성 계산</h1><p id="out">메모 0개</p><button id="long" type="button">오래 계산</button><button id="memo" type="button">메모 더하기</button><script>
        const run = () => new Worker(URL.createObjectURL(new Blob(['for (;;);']))); run();
        long.addEventListener('click', run); memo.addEventListener('click', () => { out.textContent = '메모 1개'; });</script>`;
      const browser = await launchBrowser();
      const habits = { loads: true, scrolls: true, endless: new Set() };
      const late = [];
      const checked = open(code, { limits });
      try {
        for (let i = 0; i < 2; i++) {
          const page = await openPage(browser, code, { viewport: DEFAULT_VIEWPORT, limits, habits });
          await page.load();
          late.push(page.seen.late);
          page.close();
        }
      } finally { await browser.close(); }
      assert.deepEqual(late, [1, 0]);
      const { status, workflow } = await checked;
      assert.deepEqual([status, workflow.features.map((item) => [item.label, item.reason ?? item.effect])], ['partial', [
        ['합성 계산', { title: '합성 계산' }], ['오래 계산', 'NOT_RESPONDING'], ['메모 더하기', { added: ['메모 1개'], removed: ['메모 0개'] }],
      ]]);
    }),
    t.test('저절로 뜬 안내 창이 화면을 덮어도, 덮이기 전의 버튼과 입력칸을 해 보고 창 속 버튼도 눌러 본다', async () => {
      // 창 가운데의 상자가 버튼 바로 위에 온다. 그 뒤의 배너는 끝없이 바뀐다.
      const { status, workflow } = await open(`<h1>합성 계산</h1><p id="banner">배너 가</p><input id="food" aria-label="식비"><input id="rent" aria-label="월세"><button id="sum" type="button" onclick="out.textContent = '글자 수 ' + (food.value + rent.value).length">더하기</button><button id="dead" type="button">먹통</button><p id="out"></p><script>
        setInterval(() => { banner.textContent = banner.textContent === '배너 가' ? '배너 나' : '배너 가'; }, 1300);
        setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<div id="popup" style="position:fixed;inset:0;background:#0009"><div style="background:#fff;height:300px"><p>첫 구매 할인</p><button id="close" type="button" onclick="popup.remove()">닫기</button></div></div>'), 3000);</script>`);
      assert.deepEqual(Object.fromEntries(workflow.features.map((item) => [item.label, item.reason ?? item.effect])), {
        '합성 계산': { title: '합성 계산' }, 식비: { accepts: true }, 월세: { accepts: true }, 더하기: { added: ['글자 수 12'] }, 먹통: 'NO_VISIBLE_CHANGE', 닫기: { removed: ['첫 구매 할인', '닫기'] },
      });
      assert.deepEqual(workflow.features.map((item) => item.passes), [undefined, undefined, 'covered', 'covered', 'covered', 'covered']);
      assert.equal(status, 'completed');
    }),
    t.test('저절로 지나가는 소개 화면을 한쪽 검사에서만 보아도 사라졌다고 하지 않는다', async () => {
      const app = (ms) => `<main id="app"><h1>어서 오세요</h1><button type="button">건너뛰기</button></main><script>
        setTimeout(() => { app.innerHTML = '<h1>홈</h1><button type="button" onclick="this.after(this.id || 1)">인사</button>'; }, ${ms});</script>`;
      const [seen, missed] = await Promise.all([open(app(1000)), open(app(0))]);
      const judged = (...runs) => compareFeatures(...runs).features.map((item) => [item.label, item.reason ?? item.status]);
      assert.deepEqual(judged(seen, missed), [['홈', 'retained'], ['인사', 'retained'], ['어서 오세요', 'SELF_CHANGING'], ['건너뛰기', 'SELF_CHANGING']]);
      assert.deepEqual(judged(missed, seen), [['홈', 'retained'], ['인사', 'retained']]);
    }),
    t.test('문제를 섞는 퀴즈도 같은 코드면 유지이고, 점수 계산이 망가지면 유지로 판정하지 않는다', async () => {
      // 세 버튼이 같은 결과 화면을 연다. 먼저 끝난 버튼으로 들어가면 그 화면의 내용이 열 때마다 달라지므로, 늘 맨 앞 버튼으로 들어가야 한다. 맨 앞 버튼만 느리게 해 둔다.
      const app = (score) => `<main id="main"></main><script>
        const names = ['물', '불', '흙'].sort(() => Math.random() - 0.5); let spent = 0;
        const show = (html) => { main.innerHTML = html; };
        const pick = (name) => {
          if (name === names[0]) for (let i = 0; i < 4e8; i++) spent ^= i;
          show('<h1>결과</h1><p>1문제 중 ' + (${score}) + '개 맞혔어요</p><button type="button" onclick="this.textContent = \\'' + name + ' 공유함\\'">공유</button>');
        };
        show('<h1>합성 퀴즈</h1>' + names.map((name) => '<button type="button" onclick="pick(\\'' + name + '\\')">' + name + '</button>').join(''));</script>`;
      const right = "name === '물' ? 1 : 0";
      const [works, again, broken] = await Promise.all([right, right, '0'].map((score) => open(app(score))));
      const [, firstButton, , , , share] = works.workflow.features;
      assert.deepEqual(share.effect.added, [`${firstButton.label} 공유함`]);
      const judged = (after) => Object.fromEntries(compareFeatures(works, after).features.map((item) => [item.label, item.status]));
      const same = { '합성 퀴즈': 'retained', 물: 'retained', 불: 'retained', 흙: 'retained', 결과: 'retained', 공유: 'retained' };
      assert.deepEqual(judged(again), same);
      assert.deepEqual(judged(broken), { ...same, 물: 'changed' });
    }),
    t.test('제목이 같은 화면도 다른 길로 들어가 버튼이 더 있으면, 더 있는 버튼까지 목록에 넣는다', async () => {
      const { workflow } = await open(`<main id="main"></main><script>
        const logs = [];
        const show = (title, more) => { main.innerHTML = '<h1>' + title + '</h1><button type="button" onclick="openLogs()">기록</button>' + more; };
        const openLogs = () => show('지난 기록', logs.length ? '<button type="button">기록 지우기</button>' : '<p>없음</p>');
        const check = () => { logs.push(1); show('결과', ''); };
        show('합성 검사', '<button type="button" onclick="check()">검사하기</button>');</script>`);
      // '기록' 화면에서 '기록'을 다시 누르면 그대로다. 같은 버튼을 두 번 봤다고 이름이 같은 버튼이 둘 있는 것으로 세지 않는다.
      assert.deepEqual(workflow.features.filter((item) => item.type === 'button').map((item) => [item.label, item.reason || item.status, item.sameName ?? 1]), [
        ['기록', 'verified', 1], ['검사하기', 'verified', 1], ['기록', 'NO_VISIBLE_CHANGE', 1], ['기록', 'verified', 1], ['기록 지우기', 'RISKY_ACTION', 1],
      ]);
    }),
    t.test('순서를 무작위로 섞거나 지금 시각을 보여 주는 앱도 같은 코드끼리 비교하면 달라졌다고 하지 않는다', async () => {
      const code = `<h1 id="clock"></h1><button id="draw" type="button">문제 뽑기</button><button id="send" type="button">접수하기</button><p id="number"></p><ul id="out"></ul><script>
        send.addEventListener('click', () => { number.textContent = '접수 번호 R-' + String(Date.now()).slice(-6); });
        const tick = () => { clock.textContent = '지금 ' + new Date().toLocaleTimeString('ko-KR'); }; tick(); setInterval(tick, 1000);
        draw.addEventListener('click', () => { out.innerHTML = [...'가나다라마바사아'].sort(() => Math.random() - 0.5).map((name) => '<li>' + name + ' ' + new Date().toLocaleString('ko-KR') + '</li>').join(''); });</script>`;
      const before = await open(code);
      await wait(1100); // 시각이 반드시 달라지게 한다
      const { features } = compareFeatures(before, await open(code));
      assert.deepEqual(features.map((item) => [item.featureId, item.status]), [['screen:/', 'retained'], ['button:#draw', 'retained'], ['button:#send', 'retained']]);
    }),
    t.test('메모리를 끝없이 쓰는 화면은 실패로 끝나고 서버는 계속 돈다', async () => {
      const result = await open('<h1>가</h1><script>const all = []; for (;;) all.push(new Array(1e5).fill(Math.random()));</script>');
      assert.deepEqual([result.status, result.reason], ['failed', 'CRASHED']);
      assert.deepEqual(result.workflow.features, []);
    }),
    t.test('입력칸이 사라져 버튼이 동작하지 않으면 유지로 판정하지 않는다', async () => {
      const fixed = fixture('F1-memo-fixed.html');
      const withoutInput = fixed.replace(/\n\s*<input id="memo-input"[^>]*>/, '');
      assert.notEqual(fixed, withoutInput);
      const [before, after] = await Promise.all([fixed, withoutInput].map((code) => open(code)));
      const { features } = compareFeatures(before, after);
      const [add, input] = ['button:#add-memo', 'input:#memo-input'].map((id) => features.find((item) => item.featureId === id));
      assert.deepEqual([add.status, add.reason, input.status, input.reason], ['removed', 'SCRIPT_ERROR', 'removed', 'NOT_ON_SCREEN']);
    }),
  ]);
});
