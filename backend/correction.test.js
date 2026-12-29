import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCorrection, proposeCorrection } from './correction.js';
import { makeServer } from './server.js';

const code = '<button id="add-memo">메모 추가</button>\n<img src="data:image/svg+xml,%3Csvg%3E%3Ctext%3E회의%20수요일%3C%2Ftext%3E%3C%2Fsvg%3E">';

test('승인한 동일 코드에서만 A01 수정안을 적용하고 재검사한다', () => {
  const proposal = proposeCorrection(code, 1000);
  assert.ok(!JSON.stringify(proposal).includes('<button'));
  assert.throws(() => applyCorrection(code, proposal.proposalToken, false, 2000), { code: 'APPROVAL_REQUIRED' });
  assert.throws(() => applyCorrection(`${code} `, proposal.proposalToken, true, 2000), { code: 'PROPOSAL_INVALID' });
  const result = applyCorrection(code, proposal.proposalToken, true, 2000);
  assert.notEqual(result.correctedCode, code);
  assert.match(result.correctedCode, /alt="회의 수요일"/);
  assert.match(result.correctedCode, /id="add-memo"/);
  assert.equal(result.before.findings.length, 1);
  assert.equal(result.after.findings.length, 0);
  assert.equal(result.verification.performed, false); // Browser comparison is not connected yet.
  assert.throws(() => applyCorrection(code, proposal.proposalToken, true, 601000), { code: 'PROPOSAL_INVALID' });
});

test('대체 설명을 추출할 수 없으면 임의로 alt를 만들지 않는다', () => {
  assert.throws(() => proposeCorrection('<img src="photo.png">'), { code: 'CORRECTION_NOT_AVAILABLE' });
});

test('실제 HTTP 요청에서 승인 거부와 승인 적용을 구분한다', async () => {
  const server = makeServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const post = async (path, data) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    const proposal = await post('/api/corrections/propose', { code });
    assert.equal(proposal.status, 200);
    const denied = await post('/api/corrections/apply', { code, proposalToken: proposal.body.proposalToken, approved: false });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, 'APPROVAL_REQUIRED');
    const accepted = await post('/api/corrections/apply', { code, proposalToken: proposal.body.proposalToken, approved: true });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.after.findings.length, 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
