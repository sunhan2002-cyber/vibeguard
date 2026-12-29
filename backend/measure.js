import { readFileSync } from 'node:fs';
import { inspect } from './inspection.js';
import { makeServer } from './server.js';

const fixture = readFileSync(new URL('../docs/week-02/qa/fixtures/F1-memo.html', import.meta.url), 'utf8');
const server = makeServer(inspect);
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  for (const padding of [0, 30000, 300000]) {
    const code = fixture + `<!--${' '.repeat(padding)}-->`;
    const start = performance.now();
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/inspections`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
    const data = await response.json();
    console.log(JSON.stringify({ scope: 'actual HTTP, rules only', bytes: Buffer.byteLength(code),
      elapsedMs: Math.round((performance.now() - start) * 100) / 100, status: response.status,
      findings: data.findings.length, succeededParts: 1, failedParts: 0,
      modelRequests: 0, inputTokens: null, outputTokens: null }));
  }
} finally { await new Promise(resolve => server.close(resolve)); }
