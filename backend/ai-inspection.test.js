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
          summary: '코드를 살펴봤어요. 방문자가 입력한 글을 화면에 보여주는 부분을 확인해 보세요.',
          findings: [{ line: 2, severity: 'high', explanation: '방문자가 입력한 글이 명령처럼 실행될 수 있어요.', recommendation: '글자로만 보이도록 바꿔 달라고 요청하세요.' }],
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

test('어려운 설명이 오면 한 번 다시 요청하고 쉬운 결과만 반환한다', async () => {
  let calls = 0;
  const fetcher = async () => {
    calls++;
    const output = calls === 1
      ? { summary: '쿼리 문자열을 DOM에 출력해 XSS 취약점이 있습니다.', findings: [{ line: 1, severity: 'high', explanation: 'DOM 기반 XSS입니다.', recommendation: 'innerHTML을 바꾸세요.' }] }
      : { summary: '주소에 붙은 글을 화면에 보여주는 부분을 살펴봤어요. 그 글 속 명령이 실행될 수 있어요.', findings: [{ line: 1, severity: 'high', explanation: '방문자가 만든 주소를 열면 원하지 않는 명령이 실행될 수 있어요.', recommendation: '주소에서 가져온 내용은 글자로만 보이게 바꿔 달라고 요청하세요.' }] };
    return { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(output) }] }] }) };
  };
  const result = await inspectWithAi('out.innerHTML = location.search', { apiKey: 'synthetic-key', fetcher });
  assert.equal(calls, 2);
  assert.match(result.aiSummary, /주소에 붙은 글/);
  assert.doesNotMatch(JSON.stringify(result), /DOM 기반 XSS|쿼리 문자열/);
});

test('두 번 모두 어려운 표현이면 사용자에게 결과를 표시하지 않는다', async () => {
  const fetcher = async () => ({ ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify({ summary: 'DOM XSS', findings: [] }) }] }] }) });
  await assert.rejects(inspectWithAi('out.innerHTML = location.search', { apiKey: 'synthetic-key', fetcher }),
    (error) => error instanceof AiInspectionError && error.code === 'AI_PLAIN_LANGUAGE_FAILED');
});
