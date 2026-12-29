import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { bigPage } from '../docs/week-02/qa/tools/big-page.mjs';
import { browserEnv, findBrowser, launchBrowser, NETWORK_OFF_FLAGS } from './browser.js';
import { startCanary } from './canary.js';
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

test('누르지 못했거나 끝까지 보지 못했으면 미확인으로 남긴다', () => {
  const add = verified('add', { added: ['점검용 문구'] });
  assert.equal(verdict(add, [], false), 'unknown CHECK_INCOMPLETE');
  assert.equal(verdict(add, [other('add', 'unverified', 'TIME_LIMIT')]), 'unknown TIME_LIMIT');
  assert.equal(verdict(other('add', 'unverified', 'TIME_LIMIT'), [add]), 'unknown TIME_LIMIT');
  assert.equal(verdict(other('wipe', 'skipped', 'RISKY_ACTION'), [other('wipe', 'skipped', 'RISKY_ACTION')]), 'unknown RISKY_ACTION');
  assert.equal(verdict({ ...add, sameName: 2 }, [add]), 'unknown FEWER_SAME_NAME');
  assert.equal(verdict(add, [{ ...add, sameName: 2 }]), 'retained');
  assert.equal(verdict(other('x', 'unverified', 'NO_VISIBLE_CHANGE'), [other('x', 'unverified', 'NO_VISIBLE_CHANGE')]), 'unknown NO_VISIBLE_CHANGE');
});

test('이전 코드가 없거나 화면을 열지 못했으면 비교하지 않았다고 알린다', () => {
  const failed = { status: 'failed', workflow: { features: [] }, observation: {} };
  const good = runOf([verified('add', { added: ['가'] })]);
  assert.deepEqual([undefined, failed].map((before) => compareFeatures(before, good)).map(({ performed, reason }) => [performed, reason]), [[false, 'NO_PREVIOUS_CODE'], [false, 'BEFORE_PREVIEW_FAILED']]);
  const result = compareFeatures(good, failed);
  assert.deepEqual([result.performed, result.reason, result.features[0].status], [false, 'AFTER_PREVIEW_FAILED', 'unknown']);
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
    t.test('다른 버튼이 겹쳐 있으면 그 버튼이 대신 눌리지 않게 누르지 않고, 휴지통 그림만 있는 버튼도 누르지 않는다', async () => {
      const wipe = (style) => `<button type="button" style="${style}" onclick="out.textContent='지워짐'">🗑️</button>`;
      const { workflow } = await open(`<h1>합성</h1><p id="out">그대로</p><div style="position:relative;height:60px"><button id="save" type="button" style="position:absolute;width:200px;height:60px">저장</button>${wipe('position:absolute;left:60px;top:15px;width:80px;height:30px')}</div>`);
      const found = Object.fromEntries(workflow.features.map((item) => [item.featureId, item.reason || item.status]));
      assert.deepEqual(found, { 'screen:/': 'verified', 'button:#save': 'COVERED', 'button:screen:/:🗑️': 'RISKY_ACTION' });
      assert.doesNotMatch(JSON.stringify(workflow), /지워짐/);
      // 링크 안에 버튼을 넣은 흔한 모양은 둘 다 확인하고, 안에 든 것이 삭제나 폼 제출이면 바깥도 누르지 않는다.
      const nested = await open(`<h1>합성</h1><a href="#/memos"><button type="button">메모 보기</button></a><div id="row" onclick="out.textContent='열림'" style="width:200px;text-align:center"><button type="button" id="erase">비우기</button></div><p id="out"></p>`);
      assert.deepEqual(Object.fromEntries(nested.workflow.features.map((item) => [item.featureId, item.reason || item.status])), {
        'screen:/': 'verified', 'route:#/memos': 'verified', 'button:screen:/:메모 보기': 'verified', 'button:#row': 'RISKY_ACTION', 'button:#erase': 'RISKY_ACTION',
      });
    }),
    t.test('보지 못한 버튼이 있으면 끝까지 봤다고 하지 않고, 스크롤할 때만 보이는 맨 위로 버튼은 세지 않는다', async () => {
      const [late, top] = await Promise.all([
        `<h1>합성</h1><button id="go" type="button" onclick="this.textContent='됨'">가기</button><script>setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<button id="late" type="button">늦은 버튼</button>'), 500)</script>`,
        `<h1>합성</h1><div style="height:2000px"></div><button id="go" type="button" onclick="this.textContent='됨'">가기</button><div style="height:2000px"></div><button id="top" type="button" hidden style="position:fixed;bottom:0">맨 위로</button><script>addEventListener('scroll', () => { document.getElementById('top').hidden = scrollY < 300; })</script>`,
      ].map((code) => open(code)));
      const listed = late.workflow.features.some((item) => item.featureId === 'button:#late'); // 느린 컴퓨터에서는 처음부터 보일 수 있다
      assert.deepEqual([late.status, late.observation.appearedLater], listed ? ['completed', 0] : ['partial', 1]);
      assert.deepEqual([top.status, top.observation.appearedLater, top.workflow.features.map((item) => item.status)], ['completed', 0, ['verified', 'verified']]);
    }),
    t.test('아주 넓은 화면, 아주 긴 값, 아주 많은 요청이 이미지와 결과를 끝없이 키우지 못한다', async () => {
      const { image, workflow, ...rest } = await open(`<h1>합성</h1><div style="width:30000px;height:9px"></div><button id="go" type="button">가기</button><script>
        history.replaceState({}, '', '#' + 'a'.repeat(5e4)); go.setAttribute('aria-expanded', 'a'.repeat(1e6)); document.body.append('가'.repeat(5e4));
        for (let i = 0; i < 300; i++) new Image().src = 'https://h' + i + '.example.invalid/';</script>`);
      assert.deepEqual([workflow.preview.width, rest.observation.blocked.length], [4000, 100]);
      assert.ok(JSON.stringify({ workflow, ...rest }).length < 100_000);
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
