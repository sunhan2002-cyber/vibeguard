import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectWithAi, AiInspectionError } from './ai-inspection.js';

test('OpenAI 결과와 A01 결과를 합치고 API 키를 응답에 넣지 않는다', async () => {
  let request;
  const fetcher = async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      json: async () => ({
        status: 'completed',
        output: [{ content: [{ type: 'output_text', text: JSON.stringify({
          summary: '코드를 살펴봤어요. 사용자 입력이 HTML에 직접 들어가는 부분을 확인해 보세요.',
          findings: [{ line: 2, severity: 'high', explanation: '사용자 입력을 HTML로 직접 넣습니다.', recommendation: '텍스트로 넣으세요.' }],
        }) }] }],
      }),
    };
  };
  const result = await inspectWithAi('<img src="x">\nnode.innerHTML = location.hash', { apiKey: 'synthetic-key', fetcher });
  assert.equal(request.url, 'https://api.openai.com/v1/responses');
  assert.equal(request.options.headers.authorization, 'Bearer synthetic-key');
  assert.equal(JSON.parse(request.options.body).store, false);
  assert.deepEqual(result.appliedRules, ['A01', 'AI01']);
  assert.deepEqual(result.findings.map((item) => item.ruleId), ['A01', 'AI01']);
  assert.equal(result.findings[1].location.line, 2);
  assert.match(result.aiSummary, /코드를 살펴봤어요/);
  assert.ok(!JSON.stringify(result).includes('synthetic-key'));
});

test('키가 없거나 OpenAI가 실패하면 검사 성공으로 표시하지 않는다', async () => {
  await assert.rejects(inspectWithAi('hello', { apiKey: '' }), (error) =>
    error instanceof AiInspectionError && error.code === 'OPENAI_KEY_MISSING');
  await assert.rejects(inspectWithAi('hello', { apiKey: 'synthetic-key', fetcher: async () => ({ ok: false, status: 401 }) }),
    (error) => error instanceof AiInspectionError && error.code === 'OPENAI_KEY_INVALID');
});
