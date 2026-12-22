import test from 'node:test';
import assert from 'node:assert/strict';
import { answerQuestion } from './assistant.js';
import { makeServer } from './server.js';

test('질문은 검사 대신 OpenAI 대답으로 처리하고 키는 응답에 포함하지 않는다', async () => {
  const secret = 'SYNTHETIC_TEST_KEY';
  let sent;
  const reply = await answerQuestion('내 말이 들리면 대답해', {
    apiKey: secret,
    fetcher: async (_url, init) => {
      sent = JSON.parse(init.body);
      return { ok: true, json: async () => ({ status: 'completed', model: 'test-model', output: [{ content: [{ type: 'output_text', text: '입력하신 문장을 읽었습니다.' }] }] }) };
    },
  });
  assert.equal(sent.input, '내 말이 들리면 대답해');
  assert.match(sent.instructions, /conversation, not a code inspection/);
  assert.equal(sent.store, false);
  assert.deepEqual(reply, { answer: '입력하신 문장을 읽었습니다.', model: 'test-model' });
  assert.ok(!JSON.stringify(reply).includes(secret));
});

test('질문 API는 코드 검사 함수를 호출하지 않는다', async () => {
  const server = makeServer(() => { throw Error('inspection called'); }, () => { throw Error('AI inspection called'); }, async (message) => ({ answer: `${message} 확인`, model: 'test' }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api/assistant`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: '안녕' }) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { answer: '안녕 확인', model: 'test' });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
