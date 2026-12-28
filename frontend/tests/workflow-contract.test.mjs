import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../src/contract.js';
import { apiResource } from '../src/workflow-contract.js';
import { errorInfo } from '../src/scan-errors.js';

const result = {
  inspectionId: 'run-1', status: 'completed', appliedRules: ['A01'], skippedRules: [],
  findings: [{ findingId: 'run-1:1', ruleId: 'A01', userImpact: '화면 읽기 이용자가 내용을 알 수 없어요.' }],
};

test('같은 실행과 같은 발견 항목의 관측 좌표만 표시한다', () => {
  const markers = [
    { findingId: 'run-1:1', evidence: 'observed', x: 54, y: 22 },
    { findingId: 'run-2:1', evidence: 'observed', x: 54, y: 22 },
    { findingId: 'run-1:1', evidence: 'inferred', x: 54, y: 22 },
    { findingId: 'run-1:1', evidence: 'observed', x: 100, y: 22 },
    { findingId: 'run-1:1', evidence: 'observed', x: null, y: 22 },
    null,
  ];
  const workflow = { scanRunId: 'run-1', preview: { status: 'ready', imageUrl: '/api/image.png', width: 100, height: 80, markers } };
  const run = normalize({ ...result, workflow });
  assert.deepEqual(run.workflow.preview.markers, markers.slice(0, 1));
  assert.equal(run.findings[0].impact, result.findings[0].userImpact);
  assert.equal(normalize({ ...result, workflow: { ...workflow, scanRunId: 'run-2' } }).workflow, null);
});

test('부분 실패를 빈 성공 검사로 바꾸지 않고 중복 발견 ID를 거부한다', () => {
  const run = normalize({ ...result, status: 'partial', appliedRules: [], findings: [] });
  assert.equal(run.status, 'partial');
  assert.throws(() => normalize({ ...result, findings: [...result.findings, ...result.findings] }), /ID/);
});

test('같은 실행의 파일 경로와 안전한 GitHub PR 주소만 허용한다', () => {
  assert.equal(apiResource('/api/output.zip?ref=1'), '/api/output.zip?ref=1');
  for (const invalid of ['//outside.example/foo', 'https://outside.example/file', '/api/../file', '/api/\\file']) {
    assert.equal(apiResource(invalid), null);
  }
  const items = [
    { scanRunId: 'run-1', type: 'zip', url: '/api/result.zip', status: 'ready' },
    { scanRunId: 'run-2', type: 'pdf', url: '/api/result.pdf', status: 'ready' },
    { scanRunId: 'run-1', type: 'pr', url: 'https://github.com.example/project/pull/1', status: 'ready' },
  ];
  const artifacts = normalize({ ...result, workflow: { scanRunId: 'run-1', artifacts: items } }).workflow.artifacts;
  assert.equal(artifacts.zip.url, '/api/result.zip');
  assert.equal(artifacts.pdf, undefined);
  assert.equal(artifacts.pr.url, null);
});

test('E1의 알려진 오류와 재시도 여부를 구분한다', () => {
  const codes = ['OPENAI_QUOTA_EXCEEDED', 'OPENAI_TEMPORARY_RATE_LIMIT', 'CONNECTION_FAILED',
    'OPENAI_BAD_RESPONSE', 'PARTIAL_FAILURE', 'PREVIEW_FAILED'];
  assert.equal(new Set(codes.map((code) => errorInfo(code).message)).size, codes.length);
  assert.equal(errorInfo(codes[0]).retry, false);
  assert.equal(errorInfo(codes[1]).retry, true);
  assert.equal(errorInfo(null, 403).retry, false);
  assert.match(errorInfo('OPENAI_RATE_LIMITED').message, /구분할 수 없어요/);
});

test('입력칸, 사용자 출처와 제외를 보존하고 이전 목록 버전 판정을 숨긴다', () => {
  const raw = {
    ...result, stored: true, workflow: {
      scanRunId: 'run-1', featureListVersion: 2,
      features: [{ featureId: 'input:#memo-input', type: 'input', label: '새 메모', source: 'observed' },
        { featureId: 'local:one', type: 'input', label: '보완', source: 'user', excluded: true }],
      verification: { beforeScanRunId: 'run-1', afterScanRunId: 'run-2', featureListVersion: 1, performed: true,
        features: [{ featureId: 'input:#memo-input', status: 'removed' }] },
    },
  };
  const normalized = normalize(raw);
  assert.equal(normalized.workflow.features[0].type, 'input');
  assert.equal(normalized.workflow.features[1].source, 'user');
  assert.equal(normalized.workflow.features[1].excluded, true);
  assert.equal(normalized.workflow.verification, null);
  raw.workflow.verification.featureListVersion = 2;
  assert.equal(normalize(raw).workflow.verification[0].status, 'removed');
});

test('저장 이력은 AI 설명이나 원문 조각을 복원하지 않는다', () => {
  const raw = {
    inspectionId: 'run-1', status: 'completed', appliedRules: ['AI01'], skippedRules: [],
    aiSummary: 'test description', findings: [{ findingId: 'run-1:1', ruleId: 'AI01',
      explanation: 'test explanation', recommendation: 'test advice', snippet: 'test source' }],
  };
  const stored = normalize(raw, { history: true });
  assert.equal(stored.aiSummary, null);
  assert.equal(stored.findings[0].explanation, null);
  assert.equal(stored.findings[0].excerpt, null);
  assert.equal(normalize({ ...raw, aiSummary: undefined }, { history: true }).status, 'completed');
  assert.equal(normalize(raw).aiSummary, raw.aiSummary);
});
