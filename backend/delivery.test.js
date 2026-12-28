import test from 'node:test';
import assert from 'node:assert/strict';
import { zipCode, reportPdf, createGithubPr } from './delivery.js';
import { inflateRawSync } from 'node:zlib';

test('ZIP은 실제 변경 파일을 담고 PDF는 실제 보고서다', async () => {
  const code = '<img alt="설명">';
  const zip = await zipCode(code);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.ok(zip.includes(Buffer.from('index.html')));
  const central = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  const compressedSize = zip.readUInt32LE(central + 20);
  const contentStart = 30 + zip.readUInt16LE(26) + zip.readUInt16LE(28);
  assert.equal(inflateRawSync(zip.subarray(contentStart, contentStart + compressedSize)).toString(), code);
  const pdf = await reportPdf({ scanRunId: 'synthetic-run', status: 'completed', appliedRules: ['A01'], findings: [] });
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
});

test('승인이나 쓰기 권한이 없으면 PR을 생성하지 않는다', async () => {
  let calls = 0;
  const fetcher = async () => { calls++; return { ok: true, json: async () => ({ permissions: { push: false } }) }; };
  await assert.rejects(createGithubPr({ repository: 'test/repo', approved: false, fetcher }), { code: 'PR_APPROVAL_REQUIRED' });
  assert.equal(calls, 0);
  await assert.rejects(createGithubPr({ repository: 'test/repo', baseBranch: 'main', approved: true, token: 'synthetic', fetcher }), { code: 'GITHUB_PERMISSION_DENIED' });
  assert.equal(calls, 1);
});
