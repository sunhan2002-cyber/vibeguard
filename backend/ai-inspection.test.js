import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectWithAi, AiInspectionError, splitCode } from './ai-inspection.js';

const response = (value) => ({ ok: true, json: async () => ({
  status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
}) });
const draft = { summary: 'DOM based XSS caused by address input.', findings: [{
  line: 2, severity: 'high', explanation: 'Untrusted query string reaches innerHTML.', recommendation: 'Use textContent.',
}] };
const plain = { summary: '주소에 붙은 글을 화면에 보여주는 부분을 살펴봤어요. 그 글 속 명령이 실행될 수 있어요.', items: [{
  explanation: '방문자가 만든 주소를 열면 원하지 않는 명령이 실행될 수 있어요.',
  recommendation: '주소에서 가져온 내용은 글자로만 보이게 바꿔 달라고 요청하세요.',
}] };

test('기술적 분석을 별도 쉬운 설명으로 바꾸고 위치와 심각도를 유지한다', async () => {
  const sent = [];
  const fetcher = async (_url, options) => {
    sent.push(JSON.parse(options.body));
    return response(sent.length === 1 ? draft : plain);
  };
  const code = '<img src="x">\nout.innerHTML = location.search';
  const result = await inspectWithAi(code, { apiKey: 'synthetic-key', fetcher });
  assert.equal(sent.length, 2);
  assert.equal(sent[0].input, code);
  assert.ok(!sent[1].input.includes(code));
  assert.equal(sent[0].store, false);
  assert.deepEqual(result.appliedRules, ['A01', 'AI01']);
  assert.deepEqual(result.findings.map((f) => f.ruleId), ['A01', 'AI01']);
  assert.equal(result.findings[1].location.line, 2);
  assert.equal(result.findings[1].severity, 'high');
  assert.equal(result.aiSummary, plain.summary);
  assert.doesNotMatch(JSON.stringify(result), /DOM based XSS|innerHTML|synthetic-key/);
});

test('쉬운 설명에도 어려운 말이 남으면 다시 작성한다', async () => {
  let calls = 0;
  const fetcher = async () => response([draft, { summary: '쿼리 문자열의 DOM 기반 XSS입니다.', items: [{ explanation: 'DOM 기반 XSS입니다.', recommendation: 'innerHTML을 바꾸세요.' }] }, plain][calls++]);
  const result = await inspectWithAi('out.innerHTML = location.search\n', { apiKey: 'synthetic-key', fetcher });
  assert.equal(calls, 3);
  assert.equal(result.aiSummary, plain.summary);
});

test('토큰·서버처럼 비전공자에게 낯선 말도 다시 작성한다', async () => {
  let calls = 0;
  const first = { summary: '토큰을 서버로 옮기세요.', items: [{ explanation: '토큰이 노출됩니다.', recommendation: '서버에 두세요.' }] };
  const simple = { summary: '사이트를 이용할 수 있는 비밀 열쇠가 방문자에게 보일 수 있어요.', items: [{ explanation: '방문자가 비밀 열쇠를 볼 수 있으면 남이 몰래 이용할 수 있어요.', recommendation: '이 열쇠는 사이트 운영자만 볼 수 있는 곳에 보관하도록 코딩 도구에 요청하세요.' }] };
  const fetcher = async () => response([draft, first, simple][calls++]);
  const result = await inspectWithAi('one\nout.innerHTML = location.search', { apiKey: 'synthetic-key', fetcher });
  assert.equal(calls, 3);
  assert.equal(result.aiSummary, simple.summary);
});

test('두 번 모두 어려운 설명이면 검사 완료로 표시하지 않는다', async () => {
  let calls = 0;
  const jargon = { summary: 'DOM XSS', items: [{ explanation: 'DOM XSS', recommendation: 'innerHTML' }] };
  const fetcher = async () => response(calls++ === 0 ? draft : jargon);
  await assert.rejects(inspectWithAi('out.innerHTML = location.search\n', { apiKey: 'synthetic-key', fetcher }),
    (error) => error instanceof AiInspectionError && error.code === 'AI_PLAIN_LANGUAGE_FAILED');
  assert.equal(calls, 3);
});

test('키 오류와 항목 수가 달라진 설명은 거부한다', async () => {
  await assert.rejects(inspectWithAi('hello', { apiKey: '' }), (error) => error.code === 'OPENAI_KEY_MISSING');
  await assert.rejects(inspectWithAi('hello', { apiKey: 'synthetic-key', fetcher: async () => ({ ok: false, status: 401 }) }),
    (error) => error.code === 'OPENAI_KEY_INVALID');
  let calls = 0;
  const fetcher = async () => response(calls++ === 0 ? draft : { summary: plain.summary, items: [] });
  await assert.rejects(inspectWithAi('one\nout.innerHTML = location.search', { apiKey: 'synthetic-key', fetcher }),
    (error) => error.code === 'OPENAI_BAD_RESPONSE');
});

test('300KB를 넘는 코드도 여러 부분으로 모두 검사하고 원래 줄 번호를 돌려준다', async () => {
  const code = 'const visible = true;\n'.repeat(20_000);
  const chunks = splitCode(code);
  assert.ok(Buffer.byteLength(code, 'utf8') > 300_000);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => Buffer.byteLength(chunk.text, 'utf8') <= 28_000));
  let analysisCalls = 0;
  let rewriteCalls = 0;
  const fetcher = async (_url, options) => {
    const request = JSON.parse(options.body);
    if (request.text.format.name === 'vibeguard_findings') {
      analysisCalls++;
      const coreStart = Number(request.instructions.match(/between (\d+) and/)[1]);
      return response({ summary: 'One issue.', findings: [{ line: coreStart, severity: 'low', explanation: 'Issue.', recommendation: 'Fix.' }] });
    }
    rewriteCalls++;
    return response({ summary: '이 부분을 살펴봤어요.', items: [{ explanation: '이 부분에서 문제가 생길 수 있어요.', recommendation: '이 부분을 고쳐 달라고 요청하세요.' }] });
  };
  const result = await inspectWithAi(code, { apiKey: 'synthetic-key', fetcher });
  assert.equal(analysisCalls, chunks.length);
  assert.equal(rewriteCalls, chunks.length);
  assert.equal(result.aiCoverage.analyzedParts, chunks.length);
  assert.deepEqual(result.findings.filter((f) => f.ruleId === 'AI01').map((f) => f.location.line), chunks.map((chunk) => chunk.startLine));
});

test('긴 한 줄도 바이트 한도에 맞게 나누고 원래 줄 위치를 유지한다', () => {
  const chunks = splitCode('가'.repeat(25_000));
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => Buffer.byteLength(chunk.text, 'utf8') <= 28_000 && chunk.startLine === 1));
});

test('시연 한도를 넘는 입력은 모델 호출 전에 거부한다', async () => {
  let called = false;
  await assert.rejects(inspectWithAi('x'.repeat(1_000_001), {
    apiKey: 'synthetic-key', fetcher: async () => { called = true; throw new Error('unexpected'); },
  }), (error) => error instanceof AiInspectionError && error.code === 'AI_INPUT_TOO_LARGE');
  assert.equal(called, false);
});
