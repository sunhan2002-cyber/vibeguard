// W01-QA-01 · HTTP 수준 URL 관측 도구 (의존성 없음, Node 18 이상)
//
// 합성 대상 서버의 각 경로에 요청을 보내 상태 코드·소요 시간·연결 실패·시간 초과를 기록한다.
// 브라우저 화면·클릭·스크립트 오류는 보지 않는다 (그건 browser-check.mjs 담당).
// QA Q4 A(D7): 합성 대상·소유 확인 URL만 검사. 소유 확인 방법이 결정 대기이고 이 도구엔 그 기능이 없으므로 127.0.0.1 / localhost 만 검사한다.
//
// 사용: node docs/week-01/qa/tools/url-probe.mjs [--base http://127.0.0.1:5300] [--closed-port 5399]
//                                                [--timeout 3000] [--json 결과.json]

import { writeFileSync } from 'node:fs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const base = arg('--base', 'http://127.0.0.1:5300');
const closedPort = arg('--closed-port', '5399');
const timeoutMs = Number(arg('--timeout', '3000'));
const jsonOut = arg('--json', null);

const isLocal = (u) => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(u).hostname);
if (!isLocal(base)) {
  console.error('QA Q4 A(D7): 소유 확인 URL만 검사할 수 있으나 이 도구에는 소유 확인 기능이 없어 로컬 합성 대상만 검사한다.');
  process.exit(2);
}

// id, 경로, 기대 분류. 분류 이름은 QA 제안이며 제품 계약이 아니다.
const cases = [
  { id: 'P1', url: `${base}/`, expect: 'ok' },
  { id: 'P2', url: `${base}/terms`, expect: 'http_error' },
  { id: 'P3', url: `${base}/api/pdf`, expect: 'http_error' },
  { id: 'P4', url: `${base}/api/server-error`, expect: 'http_error' },
  { id: 'P5', url: `${base}/slow?ms=8000`, expect: 'timeout' },
  { id: 'P6', url: `http://127.0.0.1:${closedPort}/`, expect: 'unreachable' },
];

async function probe(c) {
  const started = performance.now();
  const row = { id: c.id, url: c.url, expect: c.expect, timeout_ms: timeoutMs };
  try {
    const res = await fetch(c.url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    await res.arrayBuffer();
    row.status = res.status;
    row.outcome = res.ok ? 'ok' : 'http_error';
  } catch (err) {
    const code = err?.cause?.code || err?.code || null;
    row.error = err.name === 'TimeoutError' ? 'TimeoutError' : code || err.name;
    row.outcome = err.name === 'TimeoutError' ? 'timeout'
      : ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'EHOSTUNREACH'].includes(code) ? 'unreachable'
      : 'error';
  }
  row.ms = Math.round(performance.now() - started);
  row.result = row.outcome === c.expect ? '기대와 같음' : '기대와 다름';
  return row;
}

const rows = [];
for (const c of cases) rows.push(await probe(c));

for (const r of rows) {
  console.log(`${r.id} ${r.url.padEnd(40)} ${String(r.status ?? r.error).padEnd(13)} ${String(r.ms).padStart(5)}ms  ${r.outcome.padEnd(11)} ${r.result}`);
}
if (jsonOut) {
  writeFileSync(jsonOut, JSON.stringify({ run_at: new Date().toISOString(), node: process.version, rows }, null, 2) + '\n');
  console.log(`JSON 저장: ${jsonOut}`);
}
process.exitCode = rows.every((r) => r.result === '기대와 같음') ? 0 : 1;
