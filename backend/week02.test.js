import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectWithAi } from './ai-inspection.js';

const ok = (value, usage = { input_tokens: 8, output_tokens: 5 }) => ({ ok: true, json: async () => ({
  status: 'completed', usage, output: [{ content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
}) });
const draft = { summary: 'Checked.', findings: [] };
const plain = { summary: '살펴봤어요. 추가로 찾은 문제는 없어요.', items: [] };

test('잔액 부족과 일시 제한을 구분하고 일시 제한만 재시도한다', async () => {
  let quotaCalls = 0;
  await assert.rejects(inspectWithAi('const x = 1;', { apiKey: 'synthetic', fetcher: async () => {
    quotaCalls++;
    return { ok: false, status: 429, json: async () => ({ error: { code: 'insufficient_quota' } }) };
  } }), error => error.code === 'OPENAI_QUOTA_EXCEEDED' && !error.retryable && error.attempts === 1);
  assert.equal(quotaCalls, 1);
  let calls = 0;
  const result = await inspectWithAi('const x = 1;', { apiKey: 'synthetic', fetcher: async () => {
    calls++;
    return calls === 1 ? { ok: false, status: 429, json: async () => ({ error: { code: 'rate_limit_exceeded' } }) }
      : ok(calls === 2 ? draft : plain);
  } });
  assert.equal(calls, 3);
  assert.equal(result.metrics.requestCount, 3);
  assert.equal(result.metrics.inputTokens, 16);
});

test('네트워크·시간 초과·5xx·잘못된 응답을 구분한다', async () => {
  const cases = [
    [async () => { throw Error('synthetic secret'); }, 'OPENAI_NETWORK_ERROR'],
    [async () => { throw Object.assign(Error('synthetic secret'), { name: 'TimeoutError' }); }, 'OPENAI_TIMEOUT'],
    [async () => ({ ok: false, status: 500 }), 'OPENAI_UPSTREAM_ERROR'],
    [async () => ({ ok: true, json: async () => ({ status: 'completed', output: [] }) }), 'OPENAI_BAD_RESPONSE'],
  ];
  for (const [fetcher, code] of cases) {
    await assert.rejects(inspectWithAi('const x = 1;', { apiKey: 'synthetic', fetcher }), error => error.code === code);
  }
});

test('여러 구간 중 하나만 실패하면 partial이고 실패를 0건 성공으로 세지 않는다', async () => {
  const code = 'const x = 1;\n'.repeat(3000);
  const fetcher = async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.text.format.name === 'vibeguard_plain_feedback') return ok(plain);
    if (body.input.includes('const x = 1;') && body.instructions.includes('between 1 and')) return ok(draft);
    return { ok: false, status: 401 };
  };
  const result = await inspectWithAi(code, { apiKey: 'synthetic', fetcher });
  assert.equal(result.status, 'partial');
  assert.ok(result.metrics.failedParts > 0);
  assert.ok(result.parts.some(part => part.status === 'failed'));
  assert.match(result.aiSummary, /확인하지 못해/);
});
