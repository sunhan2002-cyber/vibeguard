// W01-QA-01 · 목업 규칙 엔진 관측 도구 (의존성 없음, Node 18 이상)
//
// references/VG(VibeGuard) 목업.html 안의 규칙 엔진(v1.2)을 Node에서 그대로 불러와
// fixtures/code 의 합성 예제를 검사하고, 목업이 "무엇을 보여주는지"를 기록한다.
// 이 결과는 목업 관측값이다. 제품(VibeGuard 서버)의 기대 결과나 실측 결과로 쓰지 않는다.
//
// 사용: node docs/week-01/qa/tools/mockup-oracle.mjs [--json 결과.json]

import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../../..');
const mockupPath = path.join(repoRoot, 'references', 'VG(VibeGuard) 목업.html');
const fixtureDir = path.resolve(here, '../fixtures/code');
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;

const sha = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 12);

// 1) 목업 HTML에서 엔진 스크립트를 꺼낸다. 첫 번째 <script>가 엔진이고 끝에 module.exports가 있다.
//    재검증 비교(compareCodes)는 두 번째 <script>에 있어 해당 함수만 잘라 붙인다.
const html = readFileSync(mockupPath, 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (scripts.length < 2 || !scripts[0].includes('module.exports')) {
  console.error('목업 구조가 예상과 다르다. 엔진 스크립트를 찾지 못했다.');
  process.exit(2);
}
const uiScript = scripts[1];
const from = uiScript.indexOf('function extractElements(');
const to = uiScript.indexOf('function makeFixedSample(');
if (from < 0 || to < 0) {
  console.error('목업에서 compareCodes/extractElements를 찾지 못했다.');
  process.exit(2);
}
const tmp = mkdtempSync(path.join(tmpdir(), 'vg-oracle-'));
const enginePath = path.join(tmp, 'engine.cjs');
writeFileSync(
  enginePath,
  scripts[0] + '\n' + uiScript.slice(from, to) +
    '\nmodule.exports.compareCodes = compareCodes;\nmodule.exports.extractElements = extractElements;\n',
);
const engine = createRequire(import.meta.url)(enginePath);
rmSync(tmp, { recursive: true, force: true });

// 2) 입력을 목업 화면과 같은 방식으로 다룬다. 목업은 code.trim()이 비면 검사하지 않고 안내만 띄운다.
const decoder = new TextDecoder('utf-8', { fatal: true });
function readFixture(name) {
  const buf = readFileSync(path.join(fixtureDir, name));
  let utf8 = true;
  try { decoder.decode(buf); } catch { utf8 = false; }
  const text = buf.toString('utf8').replace(/\r\n/g, '\n');
  return { buf, text, utf8, nul: buf.includes(0) };
}

const results = [];
for (const name of readdirSync(fixtureDir).sort()) {
  const { buf, text, utf8, nul } = readFixture(name);
  const row = { fixture: name, bytes: buf.length, sha256_12: sha(buf), utf8, has_nul: nul };
  if (!text.trim()) {
    row.mockup = { scanned: false, shown: '코드를 먼저 넣어 주세요 (검사 안 함)' };
  } else {
    const found = engine.scan(text);
    const s = engine.score(found);
    row.mockup = {
      scanned: true,
      findings: found.map((f) => ({ rule_id: f.id, line: f.line, severity: f.sev, category: f.cat })),
      total: s.total,
      verdict: s.verdict,
    };
  }
  results.push(row);
}

// 3) 재검증 쌍: C01(수정 전) → C03(수정 후)
const before = readFixture('C01-has-issues.html').text;
const after = readFixture('C03-has-issues-fixed.html').text;
const cmp = engine.compareCodes(before, after);
const recheck = {
  before: 'C01-has-issues.html',
  after: 'C03-has-issues-fixed.html',
  score: `${cmp.bScore.total} -> ${cmp.aScore.total} (${cmp.aScore.verdict})`,
  resolved: cmp.resolved.map((f) => f.id),
  remained: cmp.remained.map((f) => f.id),
  newly_added: cmp.newlyAdded.map((f) => f.id),
  lost_elements: cmp.lost.map((e) => `${e.kind}:${e.name}`),
};

const report = {
  note: '목업 엔진 v1.2 관측값. 제품 기대값·실측값이 아니다.',
  run_at: new Date().toISOString(),
  node: process.version,
  mockup_sha256_12: sha(Buffer.from(html)),
  fixtures: results,
  recheck,
};

for (const r of results) {
  const m = r.mockup;
  const summary = m.scanned
    ? `${m.total}점 ${m.verdict} · ${m.findings.map((f) => `${f.rule_id}@L${f.line}`).join(', ') || '발견 0건'}`
    : m.shown;
  console.log(`${r.fixture.padEnd(28)} ${String(r.bytes).padStart(5)}B utf8=${r.utf8 ? 'Y' : 'N'} | ${summary}`);
}
console.log(`\n재검증 ${recheck.before} -> ${recheck.after}: ${recheck.score}`);
console.log(`  해결됨 ${recheck.resolved.join(', ') || '-'} | 그대로 ${recheck.remained.join(', ') || '-'} | 새로 생김 ${recheck.newly_added.join(', ') || '-'} | 사라짐 ${recheck.lost_elements.join(', ') || '-'}`);

if (jsonOut) {
  writeFileSync(jsonOut, JSON.stringify(report, null, 2) + '\n');
  console.log(`\nJSON 저장: ${jsonOut}`);
}
