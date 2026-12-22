// 백엔드 응답 계약 — 이 파일이 화면과 서버 사이의 유일한 접점이다.
// 상태: **가정(ASSUMED)**. 원광의 backend-contract.md(W01-BE-01)가 아직 저장소에 없다.
// 이름은 PR #6 공통 식별자(scan_run_id, finding_id, rule_id, location, status)와
// PR #8 data-contract.md(status 값, skip_reason, outcome)를 따랐다.
// 계약이 확정되면 이 파일의 FIELDS/ENDPOINT/normalize()만 고친다.

export const CONTRACT_STATUS = 'assumed';

export const ENDPOINT = { method: 'POST', path: '/scans' };

// 요청: 확장자·파일 형식으로 제한하지 않는다(D2). 원문은 content 하나로만 보낸다.
export function buildRequest(code) {
  return { content: code };
}

// 서버 status 값(PR #8 5절) → 화면 상태
const STATUS_MAP = {
  running: 'running',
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

function normalizeLocation(loc) {
  if (!loc || typeof loc !== 'object') return null;
  const start = Number.isInteger(loc.line_start) ? loc.line_start : null;
  const end = Number.isInteger(loc.line_end) ? loc.line_end : start;
  return { filePath: str(loc.file_path), lineStart: start, lineEnd: end };
}

// 서버 응답(JSON) → 화면용 객체. 계약을 벗어나면 ContractError.
// 어떤 경우에도 "알 수 없음"을 "문제 없음"으로 바꾸지 않는다.
export function normalize(raw) {
  if (!raw || typeof raw !== 'object') throw new ContractError('응답이 JSON 객체가 아닙니다');
  const status = STATUS_MAP[raw.status];
  if (!status) throw new ContractError(`알 수 없는 status: ${String(raw.status)}`);

  const run = {
    runId: str(raw.scan_run_id),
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
      action: str(f && f.recommended_action),
      excerpt: str(f && f.masked_excerpt), // 서버가 가린 조각만. 없으면 생략.
    })),
  };

  if (status === 'completed') {
    // PR #8: completed는 실행한 규칙 1개 이상. 0개인데 completed면 범위를 알 수 없다 → 문제 없음으로 보이면 안 된다.
    if (run.executedRules.length === 0) {
      throw new ContractError('completed인데 실행한 규칙 목록이 비어 있습니다');
    }
    if (run.findings.some((f) => !f.findingId || !f.ruleId)) {
      throw new ContractError('finding_id 또는 rule_id가 없는 발견 항목이 있습니다');
    }
  } else if (run.findings.length > 0) {
    throw new ContractError(`${status} 상태인데 발견 항목이 있습니다`);
  }
  return run;
}

// 오류 응답 본문에서 error_code만 꺼낸다(원문·메시지 전체는 화면에 쓰지 않는다).
export function readErrorCode(body) {
  return body && typeof body === 'object' ? str(body.error_code) : null;
}
