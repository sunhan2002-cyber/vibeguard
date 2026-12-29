// Local test transport. The backend and database are the team's real candidate.
// VG_FE_REPLAY=1 substitutes saved QA browser evidence and controlled upstream responses.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';

const root = resolve(process.env.VG_CANDIDATE);
const work = resolve(process.env.VG_FE_TEST_DIR);
const replay = process.env.VG_FE_REPLAY === '1';
const load = (name) => import(pathToFileURL(join(root, name)).href);
const qa = (name) => readFile(join(root, 'docs/week-02/qa', name));
const testFile = (name) => readFile(join(work, name), 'utf8').catch((error) => {
  if (error.code === 'ENOENT') return '';
  throw error;
});
await mkdir(work, { recursive: true });
process.env.VG_FINGERPRINT_KEY = randomBytes(32).toString('hex');
process.env.VG_FINGERPRINT_KEY_ID = 'fe-integration';
delete process.env.OPENAI_API_KEY;
delete process.env.VG_GITHUB_TOKEN;

if (replay && process.env.VG_FE_TEST_GITHUB_DENIED === '1') {
  process.env.VG_GITHUB_TOKEN = 'local-placeholder-not-a-credential';
  // The permission test has no outbound fetch path and cannot create a real PR.
  globalThis.fetch = async (url, options) => {
    const method = options?.method || 'GET';
    await appendFile(join(work, 'github-test-methods'), method + '\n');
    if (method !== 'GET' || String(url) !== 'https://api.github.com/repos/team-test/fixture') {
      throw new Error('Unexpected request in the controlled GitHub test');
    }
    return Response.json({}, { status: 403 });
  };
}

const { createIntegration } = await load('backend/integration.js');
const { makeServer } = await load('backend/server.js');
let previewRunner;
let runAi;
if (replay) {
  const screenshots = {
    original: await qa('evidence/qa1-f1-screen.png'),
    corrected: await qa('evidence/qa3-f1-fixed-screen.png'),
  };
  const f1 = (await qa('fixtures/F1-memo.html')).toString('utf8').replaceAll('\r\n', '\n');
  const { proposeCorrection, applyCorrection } = await load('backend/correction.js');
  const corrected = applyCorrection(f1, proposeCorrection(f1).proposalToken, true).correctedCode;
  const recorded = JSON.parse(await qa('evidence/qa1-f1.json'))['미리보기'];
  const recordedComparison = JSON.parse(await qa('evidence/qa3-compare.json'))['결과'][0].features;
  const fixedFeatures = recorded.workflow.features.map((feature) => {
    const match = recordedComparison.find((item) => item.featureId === feature.featureId);
    return match?.reason === 'NOW_WORKS'
      ? { ...feature, status: 'verified', reason: undefined }
      : feature;
  });
  previewRunner = async ({ code, scanRunId, findings, imageUrl }) => {
    const input = code.replaceAll('\r\n', '\n');
    if (input !== f1 && input !== corrected) return {
      status: 'failed', reason: 'NOT_HTML',
      workflow: { scanRunId, preview: { status: 'failed', reason: 'NOT_HTML' }, features: [] },
    };
    const fix = input === corrected;
    const result = structuredClone(recorded);
    const browserFinding = result.findings.find((item) => item.ruleId === 'SCR01');
    if (browserFinding) browserFinding.findingId = scanRunId + ':scr01';
    const markers = result.workflow.preview.markers.flatMap((marker) => {
      const rule = marker.findingId.includes(':browser:') ? 'SCR01' : 'A01';
      const current = rule === 'A01' ? findings.find((item) => item.ruleId === rule) : browserFinding;
      return fix || !current ? [] : [{ ...marker, findingId: current.findingId }];
    });
    return {
      ...result, scanRunId, image: fix ? screenshots.corrected : screenshots.original,
      findings: fix || !browserFinding ? [] : [browserFinding], unplaced: [],
      workflow: { scanRunId, preview: { ...result.workflow.preview, imageUrl, markers },
        features: fix ? fixedFeatures : recorded.workflow.features },
    };
  };
  // The tests never call OpenAI or GitHub. Exercise real upstream error mapping using the backend's fetch injection.
  const { inspectWithAi } = await load('backend/ai-inspection.js');
  runAi = async (code) => {
    const scenario = (await testFile('upstream-case')).trim();
    return inspectWithAi(code, {
      apiKey: scenario ? 'local-control-key' : undefined,
      fetcher: async (_url, options) => {
        if (scenario === 'partial') {
          const { text, instructions } = JSON.parse(options.body);
          const rewrite = text.format.name === 'vibeguard_plain_feedback';
          if (!rewrite && !instructions.includes('between 1 and')) return Response.json({}, { status: 401 });
          const value = rewrite ? { summary: '살펴봤어요. 추가로 찾은 문제는 없어요.', items: [] }
            : { summary: 'Reviewed', findings: [] };
          return Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(value) }] }] });
        }
        if (scenario === 'invalid') return Response.json({}, { status: 401 });
        if (scenario === 'quota') return Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 });
        if (scenario === 'throttle') return Response.json({ error: { code: 'rate_limit_exceeded' } }, { status: 429 });
        if (scenario === 'network') throw new TypeError('controlled network error');
        if (scenario === 'timeout') throw new DOMException('controlled timeout', 'TimeoutError');
        if (scenario === '5xx') return Response.json({}, { status: 500 });
        return Response.json({ status: 'completed', output: [] });
      },
    });
  };
}
const integration = await createIntegration({
  dbPath: join(work, 'runs.sqlite'), previewRunner,
  now: () => new Date(Date.now() + (globalThis.testClockOffset || 0)),
});
// Test clock is only accessible to the local runner and does not alter the production API.
if (replay) setInterval(async () => {
  globalThis.testClockOffset = Number(await testFile('clock-offset')) || 0;
}, 150).unref();
// To exercise E1 with the real server route while keeping the rest of the integrated candidate,
// invoke the backend's own inspection on the AI branch with a controlled provider.
const backend = replay ? {
  ...integration, run: (code, ai, links) => ai ? runAi(code) : integration.run(code, false, links),
} : integration;
const server = makeServer(undefined, runAi, backend);
server.listen(Number(process.env.VG_PORT || 8765), '127.0.0.1', () => console.log(replay ? 'Local candidate · QA replay and controlled E1' : 'Local candidate · product preview'));
