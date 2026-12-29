// 제품 서버에 --import로 끼워 넣는 시험용 대역. 서버 코드는 그대로 두고 시계와 바깥 서비스(OpenAI·GitHub)의 응답만 정한다.
// 바깥으로는 어떤 요청도 나가지 않는다. 여기서 만든 응답으로 통과한 항목은 실제 OpenAI·GitHub 확인이 아니다.
//
// 부모 프로세스가 바꾸는 값: aheadMs(시계를 앞당김), openai·github(아래 상황 이름), marker(AI 설명에 넣을 표지), env(환경 변수)
import { SECOND_PART } from './e1-cases.mjs';

const state = { aheadMs: 0, openai: 'ok', github: 'ok', marker: '' };
let calls = [];

globalThis.Date = new Proxy(Date, {
  construct: (Real, args, target) => Reflect.construct(Real, args.length ? args : [Real.now() + state.aheadMs], target),
  get: (Real, key) => (key === 'now' ? () => Real.now() + state.aheadMs : Reflect.get(Real, key)),
});

const broken = { invalid: [401], quota: [429, 'insufficient_quota'], rate: [429, 'rate_limit_exceeded'], upstream: [503] };

function askOpenAi({ body }) {
  const { input, text } = JSON.parse(body);
  if (state.openai === 'network') throw new TypeError('fetch failed');
  if (state.openai === 'timeout') throw new DOMException('시간 초과', 'TimeoutError');
  if (state.openai === 'malformed') return new Response('{"status":');
  if (state.openai === 'part' && input.includes(SECOND_PART)) return Response.json({}, { status: 503 });
  const [status, code] = broken[state.openai] ?? [];
  if (status) return Response.json({ error: { code } }, { status });
  const draft = { summary: '확인', findings: [{ line: 3, severity: 'low', explanation: '확인', recommendation: '확인' }] };
  const plain = { summary: `한 가지를 확인해 주세요. ${state.marker}`, items: [{ explanation: `글자가 작아 읽기 어려울 수 있어요. ${state.marker}`, recommendation: '글자를 키워 달라고 요청하세요.' }] };
  const answer = text.format.name === 'vibeguard_findings' ? draft : plain;
  return Response.json({ status: 'completed', usage: { input_tokens: 1, output_tokens: 1 }, output: [{ content: [{ type: 'output_text', text: JSON.stringify(answer) }] }] });
}

function askGitHub(path) {
  if (state.github === 'denied') return Response.json({}, { status: 403 });
  if (path.endsWith('/pulls')) return Response.json({ html_url: 'https://github.com/synthetic/target/pull/1' });
  if (path.includes('/git/ref/')) return Response.json({ object: { sha: 'synthetic-base' } });
  if (path.includes('/contents/')) return Response.json({ sha: 'synthetic-file' });
  return Response.json({ permissions: { push: state.github !== 'read-only' } });
}

globalThis.fetch = async (url, options = {}) => {
  const { hostname, pathname } = new URL(url);
  const isGitHub = hostname === 'api.github.com';
  calls.push({ to: hostname, method: options.method ?? 'GET', path: pathname, body: isGitHub && options.body ? JSON.parse(options.body) : undefined });
  if (isGitHub) return askGitHub(pathname);
  if (hostname === 'api.openai.com') return askOpenAi(options);
  throw new Error(`대역이 없는 주소: ${hostname}`);
};

// 메시지를 받으면 값을 바꾸고, 그때까지 바깥으로 나가려던 요청 목록을 돌려준다.
process.on('message', ({ env, ...changes }) => {
  Object.assign(process.env, env);
  Object.assign(state, changes);
  process.send({ calls });
  calls = [];
});
process.on('disconnect', () => process.exit()); // 시험 도구가 갑자기 꺼져도 서버를 남기지 않는다
