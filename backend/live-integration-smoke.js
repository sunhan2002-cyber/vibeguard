import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { createIntegration } from './integration.js';
import { makeServer } from './server.js';

const directory = mkdtempSync(join(tmpdir(), 'vg-live-'));
process.env.VG_FINGERPRINT_KEY = randomBytes(32).toString('hex');
process.env.VG_FINGERPRINT_KEY_ID = 'smoke';
const integration = await createIntegration({ dbPath: join(directory, 'runs.sqlite') });
const server = makeServer(undefined, undefined, integration);
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const code = readFileSync(new URL('../docs/week-02/qa/fixtures/F1-memo.html', import.meta.url), 'utf8');
  const response = await fetch(`${url}/api/inspections`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  const result = await response.json();
  assert.equal(result.status, 'completed');
  assert.equal(result.stored, true);
  assert.ok(result.findings.some(item => item.ruleId === 'SCR01'));
  assert.equal(result.workflow.preview.markers.length, 2);
  const record = await (await fetch(`${url}/api/scan-runs/${result.inspectionId}`)).json();
  assert.equal(record.scanRunId, result.inspectionId);
  for (const marker of result.workflow.preview.markers) {
    assert.ok(record.findings.some(item => item.findingId === marker.findingId));
  }
  const image = await fetch(`${url}${result.workflow.preview.imageUrl}`);
  assert.equal(image.status, 200);
  console.log(JSON.stringify({ status: result.status, stored: result.stored,
    rules: result.findings.map(item => item.ruleId), markers: 2, matchingIds: true,
    imageStatus: image.status, imageBytes: (await image.arrayBuffer()).byteLength }));
} finally {
  await new Promise(resolve => server.close(resolve));
  integration.close();
  rmSync(directory, { recursive: true, force: true });
}
