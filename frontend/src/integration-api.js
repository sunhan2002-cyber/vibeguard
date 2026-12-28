import { ContractError, normalize } from './contract.js';
import { errorInfo } from './scan-errors.js';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export const isRunId = (value) => typeof value === 'string' && uuid.test(value);
const runPath = (value) => {
  if (!isRunId(value)) throw new ContractError('유효한 검사 기록 ID가 필요합니다.');
  return '/api/scan-runs/' + value;
};

class RequestError extends Error {
  constructor(code, status, retryable) {
    super(code);
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

async function request(path, method = 'GET', payload, timeout = 30000) {
  let response;
  let body;
  const signal = AbortSignal.timeout(timeout);
  try {
    response = await fetch(path, {
      method, cache: 'no-store', mode: 'same-origin', redirect: 'error', signal,
      headers: payload ? { 'Content-Type': 'application/json' } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
    });
    try { body = await response.json(); }
    catch (error) { if (signal.aborted) throw error; }
  } catch {
    throw new RequestError(signal.aborted ? 'CLIENT_TIMEOUT' : 'CONNECTION_FAILED');
  }
  if (!response.ok) throw new RequestError(body?.error?.code || 'REQUEST_FAILED', response.status, body?.error?.retryable);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ContractError('서버 응답 형식이 올바르지 않습니다.');
  return body;
}

export async function loadRecord(id) {
  const run = normalize(await request(runPath(id)), { history: true });
  if (run.runId !== id || !run.workflow) throw new ContractError('응답의 검사 기록 ID가 일치하지 않습니다.');
  return run;
}

export const deleteRecord = (id) => request(runPath(id), 'DELETE');
export const saveFeatureList = (id, baseVersion, features) => request(runPath(id) + '/features', 'PUT', {
  baseVersion, features: features.map(({ featureId, type, label, excluded }) => ({ featureId, type, label, excluded })),
});
export const propose = (scanRunId, code) => request('/api/corrections/propose', 'POST', { scanRunId, code });
export const decide = (proposalId, code, approved) => request('/api/corrections/apply', 'POST', { proposalId, code, approved }, 60000);
export const createArtifact = (proposalId, code, type, target = {}) =>
  request('/api/artifacts', 'POST', { proposalId, code, type, ...target }, 90000);

export function requestMessage(error) {
  if (error instanceof ContractError) return '서버 응답을 확인할 수 없어요. 현재 상태를 다시 조회해 주세요.';
  return errorInfo(error.code, error.status).message;
}
