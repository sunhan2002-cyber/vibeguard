// 테스트 전용 스텁. 원광의 실제 백엔드가 아니다. 화면의 "실제 API 경로"(fetch→normalize→표시)를 확인하기 위한 것.
// 입력 코드 안의 표지(STUB:found|clean|na|fail500|badshape|slow)로 응답을 고른다. 코드는 로그에 남기지 않는다.
import http from 'node:http';
const port = Number(process.argv[2] || 8765);
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }); res.end(JSON.stringify(obj)); };
http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (req.url !== '/api/inspections' || req.method !== 'POST') return send(res, 404, { error_code: 'not_found' });
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    let content = ''; try { content = JSON.parse(b).code || ''; } catch {}
    const m = /STUB:(\w+)/.exec(content)?.[1];
    if (m === 'found') return send(res, 200, { scan_run_id: 'stub-run-1', status: 'completed', ruleset_version: 'stub', executed_rules: [{ rule_id: 'SEC01' }], skipped_rules: [{ rule_id: 'A01', skip_reason: 'format_not_detected' }], findings: [{ finding_id: 'stub-f-1', rule_id: 'SEC01', severity: 'critical', location: { line_start: 2, line_end: 2 }, easy_explanation: '[스텁 문구] 키가 코드에 적혀 있어요.' }] });
    if (m === 'clean') return send(res, 200, { scan_run_id: 'stub-run-2', status: 'completed', ruleset_version: 'stub', executed_rules: [{ rule_id: 'SEC01' }], skipped_rules: [], findings: [] });
    if (m === 'na') return send(res, 200, { scan_run_id: 'stub-run-3', status: 'not_applicable', executed_rules: [], skipped_rules: [{ rule_id: 'SEC01', skip_reason: 'format_not_detected' }], findings: [] });
    if (m === 'fail500') return send(res, 500, { error_code: 'engine_timeout' });
    if (m === 'badshape') return send(res, 200, { status: 'completed', executed_rules: [], findings: [] });
    return send(res, 200, { status: 'passed' });
  });
}).listen(port, '127.0.0.1');
