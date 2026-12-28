import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { createIntegration } from './integration.js';
import { makeServer } from './server.js';
import { previewCode, compareFeatures } from '../preview/preview.js';

const directory = mkdtempSync(join(tmpdir(), 'vg-live-'));
process.env.VG_FINGERPRINT_KEY = randomBytes(32).toString('hex');
process.env.VG_FINGERPRINT_KEY_ID = 'smoke';
let clock = Date.now();
const integration = await createIntegration({ dbPath: join(directory, 'runs.sqlite'), now: () => new Date(clock) });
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
  const post = async (path, input) => {
    const response = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
    const value = await response.json();
    assert.equal(response.status, 200, JSON.stringify(value));
    return value;
  };
  const proposal = await post('/api/corrections/propose', { code, scanRunId: result.inspectionId });
  const applied = await post('/api/corrections/apply', { code, proposalId: proposal.proposalId, approved: true });
  console.log(JSON.stringify({ recheck: applied.status, comparison: applied.verification }));
  const generated = [];
  for (const type of ['zip', 'pdf']) {
    const artifact = await post('/api/artifacts', { code, proposalId: proposal.proposalId, type });
    const download = await fetch(url + artifact.url);
    assert.equal(download.status, 200);
    const bytes = Buffer.from(await download.arrayBuffer());
    assert.ok(bytes.length > 0);
    console.log(JSON.stringify({ artifact: type, bytes: bytes.length, status: download.status }));
    generated.push(artifact);
  }
  clock += 3599000;
  for (const artifact of generated) assert.equal((await fetch(url + artifact.url)).status, 200);
  clock += 1000;
  for (const artifact of generated) assert.equal((await fetch(url + artifact.url)).status, 410);
  console.log(JSON.stringify({ expiryBeforeHour: 200, expiryAtHour: 410 }));
  const before = await previewCode({ code: applied.correctedCode, scanRunId: 'before' });
  const lost = await previewCode({ code: readFileSync(new URL('../docs/week-02/qa/fixtures/F2-memo-lost-button.html', import.meta.url), 'utf8'), scanRunId: 'after' });
  const comparison = compareFeatures(before, lost);
  assert.equal(comparison.features.find(f => f.featureId === 'button:#add-memo').status, 'removed');
  console.log(JSON.stringify({ f2AddMemo: 'removed' }));
} finally {
  await new Promise(resolve => server.close(resolve));
  integration.close();
  rmSync(directory, { recursive: true, force: true });
}
