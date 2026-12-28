import { normalizeWorkflow } from './workflow-contract.js';

// 화면과 서버 사이의 계약. 실제 백엔드 형식과 기존 예시 형식을 같은 화면 모델로 바꾼다.

export const CONTRACT_STATUS = 'backend-w01';

export const ENDPOINT = { method: 'POST', path: '/api/inspections' };

// 요청: 확장자·파일 형식으로 제한하지 않는다(D2).
export function buildRequest(code) {
  return { code };
}

// 서버 status 값(PR #8 5절) → 화면 상태
const STATUS_MAP = {
  pending: 'pending',
  running: 'running',
  partial: 'partial',
  completed: 'completed',
  not_applicable: 'not_applicable',
  failed: 'failed',
};

export class ContractError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ContractError';
  }
}

const asArray = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' && v.trim() ? v : null);

function fromBackend(raw, history) {
  if (!str(raw.inspectionId) || !Array.isArray(raw.appliedRules) ||
      !Array.isArray(raw.skippedRules) || !Array.isArray(raw.findings)) {
    throw new ContractError('검사 ID 또는 결과·규칙 목록이 없습니다');
  }
  if (raw.findings.some((finding) => !finding || typeof finding !== 'object')) {
    throw new ContractError('발견 항목 형식이 올바르지 않습니다');
  }
  if (raw.appliedRules.some((id) => !str(id)) ||
      raw.skippedRules.some((r) => !str(r?.ruleId))) {
    throw new ContractError('규칙 ID가 없습니다');
  }
  if (raw.status === 'completed' && raw.appliedRules.length === 0 && raw.skippedRules.length === 0) {
    throw new ContractError('검사 범위를 알 수 없습니다');
  }
  if (!history && raw.status === 'completed' && raw.appliedRules.includes('AI01') && !str(raw.aiSummary)) {
    throw new ContractError('AI 검사 설명이 없습니다');
  }
  return {
    scan_run_id: raw.inspectionId,
    error_code: raw.errorCode,
    workflow: raw.workflow,
    previousScanRunId: raw.previousScanRunId,
    ai_summary: history ? null : raw.aiSummary,
    stored: raw.stored === true || history,
    parts: raw.parts,
    ai_model: raw.model,
    ai_coverage: raw.aiCoverage,
    status: raw.status === 'completed' && raw.appliedRules.length === 0 ? 'not_applicable' : raw.status,
    executed_rules: raw.appliedRules.map((rule_id) => ({ rule_id })),
    skipped_rules: raw.skippedRules.map((r) => ({ rule_id: r.ruleId, skip_reason: r.reason })),
    findings: raw.findings.map((f) => ({
      finding_id: f.findingId,
      rule_id: f.ruleId,
      severity: f.severity,
      location: f.location ? { line_start: f.location.line, line_end: f.location.line } : null,
      easy_explanation: history ? null : f.explanation,
      user_impact: history ? null : f.userImpact,
      recommended_action: history ? null : f.recommendation,
      masked_excerpt: history ? null : f.snippet,
    })),
  };
}

function normalizeLocation(loc) {
  if (!loc || typeof loc !== 'object') return null;
  const start = Number.isInteger(loc.line_start) ? loc.line_start : null;
  const end = Number.isInteger(loc.line_end) ? loc.line_end : start;
  return { filePath: str(loc.file_path), lineStart: start, lineEnd: end };
}

// 서버 응답(JSON) → 화면용 객체. 계약을 벗어나면 ContractError.
// 어떤 경우에도 "알 수 없음"을 "문제 없음"으로 바꾸지 않는다.
export function normalize(raw, { history = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ContractError('응답이 JSON 객체가 아닙니다');
  if ('inspectionId' in raw) raw = fromBackend(raw, history);
  const status = Object.hasOwn(STATUS_MAP, raw.status) ? STATUS_MAP[raw.status] : null;
  if (!status) throw new ContractError(`알 수 없는 status: ${String(raw.status)}`);

  const run = {
    runId: str(raw.scan_run_id),
    stored: raw.stored === true,
    history,
    parts: asArray(raw.parts).filter((part) => part && typeof part.kind === 'string'),
    aiSummary: str(raw.ai_summary),
    aiModel: str(raw.ai_model),
    aiCoverage: raw.ai_coverage && typeof raw.ai_coverage === 'object' ? raw.ai_coverage : null,
    status,
    errorCode: str(raw.error_code),
    rulesetVersion: str(raw.ruleset_version),
    executedRules: asArray(raw.executed_rules).map((r) => ({ ruleId: str(r && r.rule_id) })),
    skippedRules: asArray(raw.skipped_rules).map((r) => ({
      ruleId: str(r && r.rule_id),
      reason: str(r && r.skip_reason),
    })),
    findings: asArray(raw.findings).map((f) => ({
      findingId: str(f && f.finding_id),
      ruleId: str(f && f.rule_id),
      severity: str(f && f.severity),
      location: normalizeLocation(f && f.location),
      explanation: str(f && f.easy_explanation),
      impact: str(f && f.user_impact),
      action: str(f && f.recommended_action),
      excerpt: str(f && f.masked_excerpt), // 서버가 가린 조각만. 없으면 생략.
    })),
  };

  if (status === 'completed' && run.executedRules.length === 0) {
    throw new ContractError('completed인데 실행한 규칙 목록이 비어 있습니다');
  }
  if (status === 'completed' || status === 'partial') {
    if (run.findings.some((f) => !f.findingId || !f.ruleId) ||
        new Set(run.findings.map((f) => f.findingId)).size !== run.findings.length) {
      throw new ContractError('유효하고 서로 다른 발견 항목 ID와 규칙 ID가 필요합니다');
    }
  } else if (run.findings.length > 0) {
    throw new ContractError(`${status} 상태인데 발견 항목이 있습니다`);
  }
  // Optional W02 envelope. A plain W01 response keeps its existing shape.
  if (raw.workflow) run.workflow = normalizeWorkflow(raw.workflow, run);
  return run;
}

// 오류 응답 본문에서 error_code만 꺼낸다(원문·메시지 전체는 화면에 쓰지 않는다).
export function readErrorCode(body) {
  if (!body || typeof body !== 'object') return null;
  return str(body.error?.code) || str(body.error_code);
}
