// 검사 요청 어댑터 두 개. 둘 다 화면에는 normalize()된 같은 모양을 돌려준다.
//  - apiAdapter    : 실제 API 호출. 주소가 없거나 서버가 꺼져 있으면 오류 상태가 된다.
//  - sampleAdapter : 화면 상태를 보기 위한 고정 예시. 입력한 코드를 읽지도 보내지도 않는다.
import { ENDPOINT, buildRequest, normalize, readErrorCode, ContractError } from './contract.js';

export class ScanFailure extends Error {
  constructor(kind, detail) {
    super(kind);
    this.kind = kind; // 'no_endpoint' | 'network' | 'timeout' | 'http' | 'contract'
    this.detail = detail || null;
  }
}

export async function apiAdapter({ baseUrl, code, signal, ai = false, retryOfScanRunId, timeoutMs = ai ? 300000 : 30000 }) {
  if (!baseUrl) throw new ScanFailure('no_endpoint');
  const url = baseUrl.replace(/\/+$/, '') + (ai ? '/api/ai/inspections' : ENDPOINT.path);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort('timeout'), timeoutMs);
  const onAbort = () => ctl.abort('cancel');
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  let res;
  let body;
  try {
    res = await fetch(url, {
      method: ENDPOINT.method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...buildRequest(code), retryOfScanRunId }),
      credentials: 'omit',
      cache: 'no-store',
      signal: ctl.signal,
    });
    try {
      body = await res.json();
    } catch (error) {
      if (ctl.signal.aborted) throw error;
      body = null;
    }
  } catch (e) {
    if (ctl.signal.reason === 'timeout') throw new ScanFailure('timeout');
    if (ctl.signal.reason === 'cancel') throw e;
    throw new ScanFailure('network');
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
  if (!res.ok) throw new ScanFailure('http', { status: res.status, errorCode: readErrorCode(body), retryable: body?.error?.retryable, runId: body?.inspectionId });
  try {
    return normalize(body);
  } catch (e) {
    if (e instanceof ContractError) throw new ScanFailure('contract', { reason: e.message });
    throw e;
  }
}

// ---- 예시 응답 (실제 진단 아님) -------------------------------------------------
// id에 sample- 접두사를 붙여 실제 scan_run_id/finding_id와 섞이지 않게 한다.
export const SAMPLE_SCENARIOS = {
  found: {
    label: '문제 있음 (예시)',
    raw: {
      scan_run_id: 'sample-run-1',
      status: 'completed',
      ruleset_version: 'sample',
      executed_rules: [{ rule_id: 'SEC01' }, { rule_id: 'A01' }],
      skipped_rules: [{ rule_id: 'UX01', skip_reason: 'sample_not_implemented' }],
      findings: [
        {
          finding_id: 'sample-finding-1', rule_id: 'SEC01', severity: 'critical',
          location: { line_start: 15, line_end: 15 },
          easy_explanation: '[예시 문구] 비밀번호나 키가 코드 안에 그대로 적혀 있으면 누구나 볼 수 있어요.',
          recommended_action: '[예시 문구] 키는 코드 밖(서버 환경 변수)으로 옮기세요.',
          masked_excerpt: 'const key = "••••••••";',
        },
        {
          finding_id: 'sample-finding-2', rule_id: 'A01', severity: 'high',
          location: { line_start: 9, line_end: 9 },
          easy_explanation: '[예시 문구] 이미지에 대체 글이 없으면 화면을 읽어 주는 프로그램이 내용을 알려줄 수 없어요.',
        },
      ],
    },
  },
  clean: {
    label: '문제 없음 (예시)',
    raw: {
      scan_run_id: 'sample-run-2', status: 'completed', ruleset_version: 'sample',
      executed_rules: [{ rule_id: 'SEC01' }, { rule_id: 'A01' }],
      skipped_rules: [{ rule_id: 'UX01', skip_reason: 'sample_not_implemented' }],
      findings: [],
    },
  },
  not_applicable: {
    label: '검사 규칙 미적용 (예시)',
    raw: {
      scan_run_id: 'sample-run-3', status: 'not_applicable', ruleset_version: 'sample',
      executed_rules: [],
      skipped_rules: [
        { rule_id: 'SEC01', skip_reason: 'format_not_detected' },
        { rule_id: 'A01', skip_reason: 'format_not_detected' },
      ],
      findings: [],
    },
  },
  error: {
    label: '오류 (예시)',
    raw: { scan_run_id: 'sample-run-4', status: 'failed', error_code: 'engine_timeout' },
  },
};

export async function sampleAdapter({ scenario, delayMs = 600 }) {
  await new Promise((r) => setTimeout(r, delayMs));
  const s = SAMPLE_SCENARIOS[scenario];
  if (!s) throw new ScanFailure('contract', { reason: 'unknown sample scenario' });
  return normalize(structuredClone(s.raw));
}
