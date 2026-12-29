import test from 'node:test';
import assert from 'node:assert/strict';
import { makeServer } from './server.js';
import { inspect } from './inspection.js';
import { AiInspectionError } from './ai-inspection.js';

async function request(server, body, headers = { 'content-type': 'application/json' }) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api/inspections`, { method: 'POST', headers, body });
    return { status: response.status, data: await response.json() };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('A01 returns a located finding and no source snippet', async () => {
  const result = await request(makeServer(), JSON.stringify({ code: '<main>\n<img src="x.png">\n</main>' }));
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.appliedRules, ['A01']);
  assert.deepEqual(result.data.findings[0].location, { line: 2, column: 1 });
  assert.equal(result.data.findings[0].ruleId, 'A01');
  assert.equal(result.data.findings[0].severity, 'high');
  assert.equal(result.data.findings[0].snippet, null);
});

test('clean and inapplicable input differ', async () => {
  const clean = await request(makeServer(), JSON.stringify({ code: '<img src="x" alt="">' }));
  assert.equal(clean.data.findings.length, 0);
  assert.deepEqual(clean.data.appliedRules, ['A01']);
  const skipped = await request(makeServer(), JSON.stringify({ code: 'const answer = 42;' }));
  assert.equal(skipped.data.findings.length, 0);
  assert.equal(skipped.data.skippedRules[0].ruleId, 'A01');
});

test('empty, unreadable and invalid inputs have distinct errors', async () => {
  assert.equal((await request(makeServer(), JSON.stringify({ code: '  ' }))).data.error.code, 'EMPTY_INPUT');
  assert.equal((await request(makeServer(), '{bad')).data.error.code, 'UNREADABLE_INPUT');
  assert.equal((await request(makeServer(), JSON.stringify({ code: 4 }))).data.error.code, 'INVALID_INPUT');
});

test('execution failure is generic and synthetic secret is absent from response', async () => {
  const secret = 'SYNTHETIC_SECRET_DO_NOT_LOG';
  const result = await request(makeServer(() => { throw Error(secret); }), JSON.stringify({ code: secret }));
  assert.equal(result.status, 500);
  assert.equal(result.data.error.code, 'INSPECTION_FAILED');
  assert.match(result.data.inspectionId, /^[0-9a-f-]{36}$/);
  assert.equal(result.data.error.retryable, false);
  assert.ok(!JSON.stringify(result.data).includes(secret));
});

test('기존 300KB 요청 한도를 넘는 코드도 서버가 받는다', async () => {
  const code = '<img src="x" alt="사진">\n'.repeat(16_000);
  assert.ok(Buffer.byteLength(code, 'utf8') > 300_000);
  const result = await request(makeServer(() => ({ inspectionId: 'large-run', status: 'completed', findings: [], appliedRules: ['A01'], skippedRules: [] })), JSON.stringify({ code }));
  assert.equal(result.status, 200);
  assert.equal(result.data.inspectionId, 'large-run');
});

test('AI 실패 HTTP 응답에 실행 ID와 재시도 정보가 있고 원문은 없다', async () => {
  const secret = 'SYNTHETIC_SECRET_DO_NOT_LOG';
  const server = makeServer(inspect, () => { throw new AiInspectionError('OPENAI_QUOTA_EXCEEDED', 503, false, 1); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/ai/inspections`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: secret }),
    });
    const data = await response.json();
    assert.equal(response.status, 503);
    assert.equal(data.status, 'failed');
    assert.equal(data.error.code, 'OPENAI_QUOTA_EXCEEDED');
    assert.equal(data.error.retryable, false);
    assert.match(data.inspectionId, /^[0-9a-f-]{36}$/);
    assert.ok(!JSON.stringify(data).includes(secret));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
