import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, ContractError } from '../src/contract.js';

const ok = { scan_run_id: 'r', status: 'completed', executed_rules: [{ rule_id: 'SEC01' }], skipped_rules: [], findings: [] };

test('completed + 발견 0건 + 실행 규칙 있음 = 문제 없음 후보', () => {
  const r = normalize(ok);
  assert.equal(r.status, 'completed');
  assert.equal(r.findings.length, 0);
});
test('completed인데 실행 규칙이 0개면 문제 없음으로 받아들이지 않는다', () => {
  assert.throws(() => normalize({ ...ok, executed_rules: [] }), ContractError);
});
test('알 수 없는 status는 거부', () => {
  assert.throws(() => normalize({ status: 'passed' }), ContractError);
  assert.throws(() => normalize(null), ContractError);
});
test('failed/not_applicable에 발견 항목이 있으면 거부', () => {
  assert.throws(() => normalize({ status: 'failed', findings: [{ finding_id: 'f', rule_id: 'x' }] }), ContractError);
});
test('finding_id 또는 rule_id 누락 거부', () => {
  assert.throws(() => normalize({ ...ok, findings: [{ rule_id: 'SEC01' }] }), ContractError);
});
test('위치가 없으면 location이 null', () => {
  const r = normalize({ ...ok, findings: [{ finding_id: 'f', rule_id: 'SEC01', severity: 'low' }] });
  assert.equal(r.findings[0].location, null);
});
test('AI 검사에는 별도 설명과 모델이 전달된다', () => {
  const raw = { inspectionId: 'ai-run', status: 'completed', appliedRules: ['AI01'], skippedRules: [], findings: [], aiSummary: '코드를 검토했어요. 추가 제안은 없습니다.', model: 'test-model', aiCoverage: { analyzedParts: 2, totalParts: 2, inputBytes: 55000, note: '부분의 경계에 걸친 문제는 놓칠 수 있어요.' } };
  const run = normalize(raw);
  assert.equal(run.aiSummary, raw.aiSummary);
  assert.equal(run.aiModel, 'test-model');
  assert.deepEqual(run.aiCoverage, raw.aiCoverage);
  assert.throws(() => normalize({ ...raw, aiSummary: '' }), ContractError);
});
