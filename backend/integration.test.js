import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIntegration } from './integration.js';
import { makeServer } from './server.js';

const available = existsSync(new URL('../db/store.js', import.meta.url)) &&
  existsSync(new URL('../preview/preview.js', import.meta.url));

test('DB와 미리보기 PR이 있을 때 ID·마커·조회·이미지·기능 버전을 연결한다', { skip: !available }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'vg-integration-'));
  const oldKey = process.env.VG_FINGERPRINT_KEY;
  const oldKeyId = process.env.VG_FINGERPRINT_KEY_ID;
  process.env.VG_FINGERPRINT_KEY = 'synthetic-local-key-for-testing-123456789';
  process.env.VG_FINGERPRINT_KEY_ID = 'test1';
  let previewPartial = false;
  const previewRunner = async ({ scanRunId, findings, imageUrl }) => ({
    status: previewPartial ? 'partial' : 'completed', image: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/xhoAAAAASUVORK5CYII=', 'base64'),
    findings: [], appliedRules: ['SCR01'], skippedRules: [], unplaced: [],
    workflow: { scanRunId, preview: { status: 'ready', imageUrl, width: 1, height: 1,
      viewport: { width: 1, height: 1, deviceScaleFactor: 1 },
      markers: [{ findingId: findings[0].findingId, evidence: 'observed', x: 0, y: 0 }] }, features: [] },
  });
  let integration;
  let server;
  try {
    integration = await createIntegration({ dbPath: join(directory, 'runs.sqlite'), previewRunner });
    server = makeServer(undefined, undefined, integration);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${url}/api/inspections`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: '<html><img src="x"></html>' }) });
    const data = await response.json();
    assert.equal(data.stored, true);
    assert.equal(data.workflow.scanRunId, data.inspectionId);
    assert.equal(data.workflow.preview.markers[0].findingId, data.findings[0].findingId);
    const record = await (await fetch(`${url}/api/scan-runs/${data.inspectionId}`)).json();
    assert.equal(record.scanRunId, data.inspectionId);
    const image = await fetch(`${url}${data.workflow.preview.imageUrl}`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    const saved = await fetch(`${url}/api/scan-runs/${data.inspectionId}/features`, { method: 'PUT',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseVersion: 1, features: [] }) });
    assert.equal((await saved.json()).featureListVersion, 2);
    previewPartial = true;
    const second = await fetch(`${url}/api/inspections`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: '<html><img src="x"></html>' }) });
    const incomplete = await second.json();
    assert.equal(incomplete.status, 'partial');
    assert.equal(incomplete.stored, true);
    const incompleteRecord = await (await fetch(`${url}/api/scan-runs/${incomplete.inspectionId}`)).json();
    assert.equal(incompleteRecord.status, 'partial');
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    integration?.close();
    if (oldKey === undefined) delete process.env.VG_FINGERPRINT_KEY;
    else process.env.VG_FINGERPRINT_KEY = oldKey;
    if (oldKeyId === undefined) delete process.env.VG_FINGERPRINT_KEY_ID;
    else process.env.VG_FINGERPRINT_KEY_ID = oldKeyId;
    rmSync(directory, { recursive: true, force: true });
  }
});
