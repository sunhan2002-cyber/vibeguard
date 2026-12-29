// 코드 한 건을 격리된 브라우저에서 열어 화면 이미지, 문제 위치, 버튼·화면·라우트를 관측한다.
// 원본 코드는 메모리에서만 다루고 파일이나 로그에 남기지 않는다(D3).
import { launchBrowser, PreviewError } from './browser.js';
import { observeFeatures } from './features.js';
import { MAX_NOTES, openPage } from './page.js';
import { isSingleColor, pngSize } from './png.js';
import { aimAt, confirmPoints, readScreen, scrollThrough } from './probe.js';
import { mapSource, SOURCE_ATTRIBUTE } from './source-map.js';

export { compareFeatures } from './features.js';

export const DEFAULT_VIEWPORT = { width: 1280, height: 800, deviceScaleFactor: 1 };
export const DEFAULT_LIMITS = { loadMs: 5000, stepMs: 3000, settleMs: 1500, loadingMs: 2500, totalMs: 12000, maxActions: 20, parallel: 3 };
export const MAX_CODE_BYTES = 1_000_000;
const SCREEN_RULE = 'SCR01'; // 버튼의 가운데가 다른 요소에 가려져 눌리지 않는다
const MAX_IMAGE = { width: 4000, height: 8000 };
// 이보다 길거나 넓은 화면은 찍는 데 몇 초가 걸려 첫 화면만 찍는다.
const VERY_LARGE_PAGE = 100_000;

// 확장자가 아니라 내용으로 판단한다(D2). 주석을 건너뛴 첫 글자가 태그여야 화면으로 그릴 수 있다.
export function looksLikeHtml(code) {
  let at = 0;
  for (;;) {
    while (at < code.length && /[\s\uFEFF]/.test(code[at])) at++;
    if (!code.startsWith('<!--', at)) return /^<(?:!doctype\s+html|[a-z][a-z0-9-]*[\s/>])/i.test(code.slice(at, at + 80));
    const close = code.indexOf('-->', at);
    if (close === -1) return false;
    at = close + 3;
  }
}

function checkInput(code) {
  if (typeof code !== 'string' || !code.trim()) return 'EMPTY_INPUT';
  if (Buffer.byteLength(code) > MAX_CODE_BYTES) return 'INPUT_TOO_LARGE';
  return looksLikeHtml(code) ? null : 'NOT_HTML';
}

async function findCoveredControls(page, screen) {
  const controls = screen.controls.filter((item) => item.kind !== 'input');
  const aims = await page.evaluate(aimAt, { positions: controls.map((item) => item.position), sourceAttribute: SOURCE_ATTRIBUTE });
  // 화면 절반 이상을 덮는 요소는 안내 창처럼 일부러 띄운 것일 수 있어 문제로 세지 않는다.
  return controls.map((control, index) => ({ control, cover: aims[index]?.cover })).filter(({ cover }) => cover && cover.share < 0.5);
}

function coveredFinding({ control, cover }, tags, findingId) {
  const at = (source) => tags[source] && { line: tags[source].line, column: tags[source].column };
  const coverLine = at(cover.source)?.line;
  return {
    findingId, ruleId: SCREEN_RULE, source: 'browser', severity: 'medium',
    location: at(control.source) || null,
    explanation: `‘${control.label || '이름 없는 버튼'}’ 버튼의 가운데가 다른 요소에 가려져 있어요. 그 부분을 누르면 버튼이 눌리지 않습니다.`,
    userImpact: '방문자가 버튼을 눌러도 반응이 없어 고장 난 것으로 느낄 수 있어요.',
    recommendation: '버튼 위에 겹친 요소를 다른 곳으로 옮겨 달라고 코딩 도구에 요청하세요.',
    evidence: `브라우저에서 버튼 가운데를 확인하니 버튼 대신 <${cover.tag}> 요소${coverLine ? `(${coverLine}번째 줄)` : ''}가 눌립니다.`,
    snippet: null,
  };
}

// 관측한 사각형을 이미지 픽셀로 바꾼다. 이미지 밖이면 null.
function toImage(rect, image, scale) {
  const left = Math.max(0, rect.x * scale);
  const top = Math.max(0, rect.y * scale);
  const right = Math.min(image.width, (rect.x + rect.width) * scale);
  const bottom = Math.min(image.height, (rect.y + rect.height) * scale);
  if (right - left < 1 || bottom - top < 1) return null;
  return {
    x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2),
    rect: { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) },
  };
}

// 버튼을 눌렀을 때만 나온 요청까지 한 목록으로 모은다. 횟수는 한 화면에서 가장 많았던 값이다.
function mergeSeen(pages) {
  const blocked = new Map();
  for (const item of pages.flatMap((page) => page.blocked)) {
    const key = `${item.kind} ${item.host}`;
    if (!(blocked.get(key)?.count >= item.count)) blocked.set(key, item);
  }
  return {
    blocked: [...blocked.values()].slice(0, MAX_NOTES),
    missingFiles: [...new Set(pages.flatMap((page) => page.missingFiles))].slice(0, MAX_NOTES),
    scriptErrors: pages[0]?.scriptErrors ?? [],
    timings: pages.map(({ timing }) => ({ ...timing })),
  };
}

// 사용자가 스스로 알 수 있는 원인은 풀어서 알린다. 나머지는 '화면을 열지 못했다'고만 한다.
const NOT_OPENED = {
  INPUT_TOO_LARGE: `코드가 ${MAX_CODE_BYTES / 10_000}만 바이트(약 1MB)를 넘어 화면을 열지 않았습니다. 이 항목은 확인하지 않았습니다.`,
  NOT_HTML: 'HTML이 아니라 화면으로 바로 열 수 없는 코드입니다. 이 항목은 확인하지 않았습니다.',
};

const sameRect = (a, b) => a && b && ['x', 'y', 'width', 'height'].every((key) => Math.abs(a[key] - b[key]) < 1);

export async function previewCode({
  code, scanRunId, findings = [], imageUrl = null, viewport = DEFAULT_VIEWPORT, limits: customLimits = {},
  launch = launchBrowser, // 시험에서만 바꾼다
}) {
  const limits = { ...DEFAULT_LIMITS, ...customLimits };
  const startedAt = Date.now();
  const deadline = startedAt + limits.totalMs;
  const pages = [];
  let browser;
  // skipped: 화면 규칙을 적용하지 못한 이유. 비어 있으면 적용한 것이다. 적용하지 않은 것을 '문제 없음'으로 읽지 않게 함께 알린다.
  const result = ({ status, reason = null, image = null, preview, features = [], browserFindings = [], skipped = null, unplaced = [], observation = {} }) => ({
    scanRunId, status, reason, image,
    appliedRules: skipped ? [] : [SCREEN_RULE],
    skippedRules: skipped ? [{ ruleId: SCREEN_RULE, reason: skipped }] : [],
    workflow: { scanRunId, preview, features },
    findings: browserFindings,
    unplaced,
    observation: {
      viewport, limits, durationMs: Date.now() - startedAt,
      browser: browser ? { version: browser.version, startMs: browser.startMs } : null,
      ...mergeSeen(pages), ...observation,
    },
  });
  const failed = (reason, observation) => result({
    status: 'failed', reason, observation,
    preview: { status: 'failed', errorCode: 'PREVIEW_FAILED', reason },
    skipped: NOT_OPENED[reason] ?? '화면을 열지 못해 이 항목은 확인하지 않았습니다.',
    unplaced: findings.map(({ findingId }) => ({ findingId, evidence: 'unavailable', reason: 'PREVIEW_FAILED' })),
  });

  const inputProblem = checkInput(code);
  if (inputProblem) return failed(inputProblem);

  let hardStop;
  try {
    const { html, tags, links } = mapSource(code, findings);
    browser = await launch();
    hardStop = setTimeout(() => void browser.close('TIME_LIMIT'), deadline - Date.now());
    const habits = { loads: true, scrolls: true };
    const openFresh = async (target) => {
      const page = await openPage(browser, html, { viewport, limits, target, habits });
      pages.push(page.seen);
      await page.load();
      return page;
    };
    const first = await openFresh();
    const wanted = { sourceAttribute: SOURCE_ATTRIBUTE, tagIndexes: links.filter((link) => link.tag).map((link) => link.tag.index) };
    const screen = await first.evaluate(readScreen, wanted);
    const { cssContentSize } = await first.send('Page.getLayoutMetrics');
    const imageSide = (side) => Math.min(Math.max(cssContentSize[side], viewport[side]), MAX_IMAGE[side]);
    const { data } = await first.send('Page.captureScreenshot', Math.max(cssContentSize.width, cssContentSize.height) > VERY_LARGE_PAGE ? { format: 'png' } : {
      format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, scale: 1, width: imageSide('width'), height: imageSide('height') },
    });
    const image = Buffer.from(data, 'base64');
    const size = pngSize(image);
    const afterCapture = await first.evaluate(readScreen, wanted);
    if (isSingleColor(image)) return failed('BLANK_SCREEN');

    // 바깥 스타일이나 그림이 빠진 화면은 배치가 실제와 달라, 겹쳐 보여도 코드의 문제라고 할 수 없다.
    const layoutChanged = first.seen.refused > 0;
    const covered = layoutChanged ? [] : await findCoveredControls(first, screen);
    const browserFindings = covered.map((item, index) => coveredFinding(item, tags, `${scanRunId}:browser:${index + 1}`));

    const markers = [];
    const unplaced = [];
    const skip = (findingId, reason) => unplaced.push({ findingId, evidence: 'unavailable', reason });
    for (const { findingId, tag, evidence, reason } of links) {
      if (!tag) { skip(findingId, reason); continue; }
      const [now, later] = [screen, afterCapture].map(({ tagged }) => tagged.find((item) => item.index === tag.index));
      if (!now.rect) { skip(findingId, now.found ? 'NOT_VISIBLE' : 'NOT_RENDERED'); continue; }
      if (!sameRect(now.rect, later.rect)) { skip(findingId, 'MOVING'); continue; }
      const place = toImage(now.rect, size, viewport.deviceScaleFactor);
      if (!place) { skip(findingId, 'OUTSIDE_IMAGE'); continue; }
      const [confirmed] = await first.evaluate(confirmPoints, {
        sourceAttribute: SOURCE_ATTRIBUTE,
        points: [{ index: tag.index, x: (place.x + 0.5) / viewport.deviceScaleFactor, y: (place.y + 0.5) / viewport.deviceScaleFactor }],
      });
      if (!confirmed) { skip(findingId, 'NOT_VISIBLE'); continue; }
      markers.push({ findingId, ...place, evidence, element: `${tag.name}@${tag.line}:${tag.column}`, shown: now.shown });
    }
    covered.forEach(({ control }, index) => {
      const { findingId } = browserFindings[index];
      const later = afterCapture.controls[control.position];
      const place = sameRect(control.rect, later?.rect) && toImage(control.rect, size, viewport.deviceScaleFactor);
      if (place) markers.push({ findingId, ...place, evidence: 'observed', element: `${control.tag}${control.domId ? `#${control.domId}` : ''}`, shown: 1 });
      else skip(findingId, 'MOVING');
    });

    const readAgain = async () => {
      await first.evaluate(scrollThrough, { screens: 0 }); // 위치를 확인하느라 내려간 화면을 맨 위로 돌린다. '맨 위로' 버튼을 늦게 나타난 것으로 세지 않는다.
      return first.evaluate(readScreen, { sourceAttribute: SOURCE_ATTRIBUTE });
    };
    const { features, steps, complete: exploredAll, appearedLater } = await observeFeatures(openFresh, screen, { limits, deadline, readAgain });
    const seen = mergeSeen(pages);
    const incomplete = !exploredAll || seen.blocked.length || seen.missingFiles.length || seen.scriptErrors.length;
    return result({
      status: incomplete ? 'partial' : 'completed',
      image,
      preview: { status: 'ready', imageUrl, ...size, viewport, markers },
      features, browserFindings, unplaced,
      skipped: layoutChanged ? '바깥 파일을 막아 배치가 실제와 다를 수 있어 이 항목은 확인하지 않았습니다.' : null,
      observation: { screen: { route: screen.route, title: screen.title, lines: screen.lines }, controls: screen.controls, steps, exploredAll, appearedLater },
    });
  } catch (error) {
    // 던지지 않는다. 화면을 못 열었다고 이미 끝난 코드 검사까지 실패하면 안 된다. 원인은 코드 위치만 남긴다(글에는 폴더 이름이 섞일 수 있다).
    if (error instanceof PreviewError) return failed(error.reason, { error: error.message });
    return failed('PREVIEW_ERROR', { error: `${error.name} ${/[\w.-]+\.js:\d+/.exec(error.stack)?.[0] ?? ''}` });
  } finally {
    clearTimeout(hardStop);
    await browser?.close();
  }
}
