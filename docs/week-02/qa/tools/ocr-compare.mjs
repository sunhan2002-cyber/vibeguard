// QA-4 · 같은 F1 첫 화면의 글자를 OCR로 읽을 때와 브라우저에서 바로 얻을 때의 정확도, 그리고 AI에 보낼 입력량을 비교한다.
// AI 요청은 제품 코드가 만드는 내용을 가로채 크기만 잰다. 실제로 보내지 않으므로 토큰 사용량은 이 스크립트로 알 수 없다.
//
// 사용(Windows 전용): node docs/week-02/qa/tools/ocr-compare.mjs
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { inspectWithAi } from '../../../../backend/ai-inspection.js';
import { pngSize } from '../../../../preview/png.js';
import { previewCode } from '../../../../preview/preview.js';

const REPEATS = 3;
const at = (name) => new URL(name, import.meta.url);
const code = readFileSync(at('../fixtures/F1-memo.html'), 'utf8');
const truth = JSON.parse(readFileSync(at('../fixtures/F1-visible-text.json'), 'utf8')).글자;
const bytes = (text) => Buffer.byteLength(text, 'utf8');
const solid = (text) => text.replace(/\s+/g, '');

// 한 글자를 넣거나 빼거나 바꾸는 최소 횟수.
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1])));
    row = next;
  }
  return row[b.length];
}

// 정답 항목마다 읽은 글자를 짝지어 채점한다. 띄어쓰기는 OCR 도구마다 달라 빼고 비교한다.
function grade(readings, extra) {
  const rows = truth.map(({ text, where }, index) => {
    const read = readings[index];
    const wrong = distance(solid(text), solid(read));
    return { 정답: text, 위치: where, 읽은글자: read, 틀린글자수: wrong, 결과: !read ? '누락' : wrong ? '오인식' : '일치' };
  });
  const total = truth.reduce((sum, { text }) => sum + solid(text).length, 0);
  const wrong = rows.reduce((sum, row) => sum + row.틀린글자수, 0);
  const count = (result) => rows.filter((row) => row.결과 === result).length;
  return {
    요약: { 항목: truth.length, 일치: count('일치'), 오인식: count('오인식'), 누락: count('누락'), 전체글자: total, 틀린글자: wrong, 글자정확도: `${((1 - wrong / total) * 100).toFixed(1)}%`, 정답에없는글자: extra },
    항목별: rows,
  };
}

function gradeOcr({ words }, scale) {
  const left = new Set(words);
  const readings = truth.map(({ box: [x, y, width, height] }) => {
    const inside = words.filter((word) => {
      const [cx, cy] = [(word.x + word.width / 2) / scale, (word.y + word.height / 2) / scale];
      return cx >= x && cx < x + width && cy >= y && cy < y + height;
    });
    inside.forEach((word) => left.delete(word));
    return inside.map((word) => word.text).join(' ');
  });
  return grade(readings, [...left].map((word) => word.text));
}

function gradeBrowser(lines) {
  const left = [...lines];
  const readings = truth.map(({ text }) => {
    const index = left.findIndex((line) => solid(line) === solid(text));
    return index === -1 ? '' : left.splice(index, 1)[0];
  });
  return grade(readings, left);
}

// 제품 함수가 만든 첫 요청을 받아 두고, 통신은 하지 않은 채 실패로 돌려보낸다.
async function requestForCode() {
  let request;
  await inspectWithAi(code, { apiKey: 'not-a-key', fetcher: async (_url, { body }) => { request ??= JSON.parse(body); return { ok: false, status: 500 }; } }).catch(() => {});
  return request;
}

const folder = mkdtempSync(path.join(tmpdir(), 'vibeguard-ocr-'));
try {
  const [once, twice, base] = await Promise.all([
    previewCode({ code, scanRunId: 'ocr-1x' }),
    previewCode({ code, scanRunId: 'ocr-2x', viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } }),
    requestForCode(),
  ]);
  const shots = [['1배', 1, once], ['2배', 2, twice]].map(([name, scale, { image }]) => {
    const file = path.join(folder, `${scale}x.png`);
    writeFileSync(file, image);
    return { name, scale, image, file };
  });
  const files = Array.from({ length: REPEATS }, () => shots.map(({ file }) => file)).flat();
  const { stdout } = await promisify(execFile)('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(at('windows-ocr.ps1')), ...files], { encoding: 'utf8', maxBuffer: 1e7 });
  const runs = JSON.parse(stdout);

  const browserText = once.observation.screen.lines.join('\n');
  const ways = shots.map(({ name, scale, image }, index) => {
    const mine = runs.filter((_, order) => order % shots.length === index);
    const text = mine[0].lines.join('\n');
    return {
      방식: `OCR · ${name} 캡처`, 이미지: { ...pngSize(image), 바이트: image.length }, 걸린시간ms: mine.map(({ ms }) => ms),
      반복결과같음: mine.every(({ lines }) => lines.join('\n') === text), 글자: text, ...gradeOcr(mine[0], scale),
    };
  });
  ways.push({ 방식: '브라우저가 준 글자 (OCR 없음)', 글자: browserText, ...gradeBrowser(once.observation.screen.lines) });

  // AI에 화면 정보를 더해 보내는 방법별 요청 크기. 지금 제품은 코드만 보낸다.
  const size = (...content) => bytes(JSON.stringify(content.length ? { ...base, input: [{ role: 'user', content: [{ type: 'input_text', text: base.input }, ...content] }] } : base));
  const picture = { type: 'input_image', image_url: `data:image/png;base64,${shots[0].image.toString('base64')}` };
  const asText = (text) => ({ type: 'input_text', text });
  const now = size();
  const inputs = [
    ['코드만 (지금 제품)', now, 0],
    ['코드 + 화면 이미지 1배', size(picture), shots[0].image.length],
    ['코드 + OCR 글자 1배', size(asText(ways[0].글자)), bytes(ways[0].글자)],
    ['코드 + OCR 글자 2배', size(asText(ways[1].글자)), bytes(ways[1].글자)],
    ['코드 + 브라우저 글자', size(asText(browserText)), bytes(browserText)],
  ].map(([방법, 요청바이트, 화면정보바이트]) => ({ 방법, 요청바이트, 지금보다: 요청바이트 - now, 화면정보바이트 }));

  writeFileSync(at('../evidence/qa4-ocr.json'), `${JSON.stringify({
    실행시각: new Date().toISOString(), 예제: 'F1-memo.html 첫 화면', OCR: 'Windows 내장 OCR(ko)', 정답: 'fixtures/F1-visible-text.json',
    모델: base.model, 실제토큰사용량: '이 도구는 요청을 보내지 않아 재지 않음. 실측값은 README의 QA-4에 적은 선한의 기록', 글자읽기: ways, AI입력량: inputs,
  }, null, 2)}\n`);
  for (const { 방식, 요약, 항목별, 걸린시간ms, 반복결과같음 } of ways) {
    console.log(`${방식}: ${요약.일치}/${요약.항목} 일치, 오인식 ${요약.오인식}, 누락 ${요약.누락}, 글자 정확도 ${요약.글자정확도}${걸린시간ms ? `, ${걸린시간ms.join('/')}ms, 반복 결과 ${반복결과같음 ? '같음' : '다름'}` : ''}`);
    for (const row of 항목별.filter(({ 결과 }) => 결과 !== '일치')) console.log(`  ${row.결과}  ${row.정답} → ${row.읽은글자 || '(없음)'}  [${row.위치}]`);
    if (요약.정답에없는글자.length) console.log(`  정답에 없는 글자: ${요약.정답에없는글자.join(' / ')}`);
  }
  console.table(inputs);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
