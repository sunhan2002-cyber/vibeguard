// 제안 형식. W01 서버가 workflow를 반환하지 않으면 연결 준비 상태로 표시한다.
const present = (value) => typeof value === 'string' && Boolean(value.trim());
const list = (value) => Array.isArray(value) ? value : [];
const featureTypes = new Set(['button', 'screen', 'route']);
const comparisonStates = new Set(['retained', 'removed', 'unknown', 'changed']);

export function apiResource(value) {
  if (!present(value) || !value.startsWith('/api/') || /[\\\s]/u.test(value)) return null;
  const url = new URL(value, 'https://vibeguard.invalid');
  return url.origin === 'https://vibeguard.invalid' && url.pathname.startsWith('/api/')
    ? url.pathname + url.search : null;
}

function pullRequestUrl(value) {
  if (!present(value)) return null;
  return /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*\/?$/.test(value) ? value : null;
}

function normalizePreview(raw, findings) {
  if (raw?.status !== 'ready') return raw?.status === 'failed' ? { status: 'failed' } : null;
  const imageUrl = apiResource(raw.imageUrl);
  const { width, height } = raw;
  if (!imageUrl || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return { status: 'failed' };
  }

  const known = new Set(findings.map((finding) => finding.findingId));
  const markers = list(raw.markers).filter(Boolean).filter(({ findingId, x, y, evidence }) =>
    evidence === 'observed' && known.has(findingId) &&
    Number.isFinite(x) && x >= 0 && x < width &&
    Number.isFinite(y) && y >= 0 && y < height
  );
  return { status: 'ready', imageUrl, width, height, markers };
}

export function normalizeWorkflow(raw, run) {
  if (!run.runId || raw?.scanRunId !== run.runId) return null;

  const features = list(raw.features).filter((item) =>
    present(item?.featureId) && present(item.label) && featureTypes.has(item.type));
  const correction = raw.correction?.scanRunId === run.runId ? raw.correction : null;
  const artifacts = Object.fromEntries(list(raw.artifacts)
    .filter((item) => item?.scanRunId === run.runId && ['zip', 'pdf', 'pr'].includes(item.type))
    .map((item) => [item.type, {
      status: item.status,
      url: item.type === 'pr' ? pullRequestUrl(item.url) : apiResource(item.url),
      errorCode: item.errorCode,
    }]));

  return {
    preview: normalizePreview(raw.preview, run.findings),
    features,
    correction: correction && present(correction.proposalId) && present(correction.diff)
      ? { proposalId: correction.proposalId, diff: correction.diff } : null,
    verification: raw.verification?.beforeScanRunId === run.runId &&
      present(raw.verification.afterScanRunId) && raw.verification.afterScanRunId !== run.runId
      ? list(raw.verification.features).filter((item) =>
        present(item?.featureId) && comparisonStates.has(item.status))
      : null,
    artifacts,
  };
}
