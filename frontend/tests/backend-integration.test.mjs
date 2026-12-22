import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { makeServer } from '../../backend/server.js';
import { apiAdapter, ScanFailure } from '../src/adapters.js';

test('실제 백엔드 응답이 프론트 어댑터를 거쳐 화면 모델로 바뀐다', async (t) => {
  const backend = makeServer();
  await new Promise((resolve) => backend.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => backend.close(resolve)));

  const vite = await createViteServer({
    configFile: false,
    root: fileURLToPath(new URL('..', import.meta.url)),
    optimizeDeps: { noDiscovery: true, include: [] },
    server: {
      host: '127.0.0.1', port: 0,
      proxy: { '/api': { target: `http://127.0.0.1:${backend.address().port}` } },
    },
  });
  await vite.listen();
  t.after(() => vite.close());
  const baseUrl = `http://127.0.0.1:${vite.httpServer.address().port}`;

  const found = await apiAdapter({ baseUrl, code: '<img src="photo.png">' });
  assert.equal(found.status, 'completed');
  assert.equal(found.executedRules[0].ruleId, 'A01');
  assert.equal(found.findings.length, 1);
  assert.match(found.findings[0].findingId, /:1$/);
  assert.equal(found.findings[0].location.lineStart, 1);
  assert.match(found.findings[0].explanation, /그림을 설명하는 글/);

  const clean = await apiAdapter({ baseUrl, code: '<img src="photo.png" alt="사진">' });
  assert.equal(clean.status, 'completed');
  assert.equal(clean.findings.length, 0);
  assert.notEqual(clean.runId, found.runId);

  const skipped = await apiAdapter({ baseUrl, code: 'print("hello")' });
  assert.equal(skipped.status, 'not_applicable');
  assert.equal(skipped.executedRules.length, 0);
  assert.equal(skipped.skippedRules[0].ruleId, 'A01');

  await assert.rejects(apiAdapter({ baseUrl, code: ' ' }), (error) =>
    error instanceof ScanFailure && error.kind === 'http' &&
    error.detail.status === 422 && error.detail.errorCode === 'EMPTY_INPUT');
});
