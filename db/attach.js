// 원광의 검사 함수에 저장을 붙인다. 백엔드 파일은 고치지 않고 makeServer(검사 함수)의 인자로 넘긴다.
//   makeServer(attachStore(store, { inspect }), attachStore(store, { inspect: inspectWithAi }))
import { randomUUID } from 'node:crypto';

// 화면으로 그릴 수 없는 입력은 실패가 아니라 적용하지 않은 것이다(D2).
const NOT_APPLICABLE = new Set(['NOT_HTML', 'EMPTY_INPUT', 'INPUT_TOO_LARGE']);

function listParts(result, seen) {
  const parts = [{ kind: 'rules', status: 'succeeded' }];
  for (let partNo = 1; partNo <= (result.aiCoverage?.analyzedParts ?? 0); partNo++) parts.push({ kind: 'ai', partNo, status: 'succeeded' });
  if (seen) {
    const status = seen.status !== 'failed' ? 'succeeded' : NOT_APPLICABLE.has(seen.reason) ? 'skipped' : 'failed';
    parts.push({ kind: 'preview', status, reason: status === 'succeeded' && seen.status === 'partial' ? 'OBSERVATION_INCOMPLETE' : seen.reason });
  }
  return parts;
}

// 미리보기가 예상하지 못한 오류로 끝나도 코드 검사 결과는 살린다.
const previewCrashed = (scanRunId) => ({
  status: 'failed', reason: 'PREVIEW_FAILED', image: null, findings: [], unplaced: [], appliedRules: [], skippedRules: [],
  workflow: { scanRunId, preview: { status: 'failed', reason: 'PREVIEW_FAILED' }, features: [] },
});

// preview: 기훈의 previewCode(선택). context: 이번 요청이 재검사나 재시도이면 { previousScanRunId, retryOfScanRunId }.
// 저장에 실패해도 검사 결과는 사용자에게 돌려주고 stored: false로 알린다.
export function attachStore(store, { inspect, preview, context = () => ({}), onPreview = () => {}, onStoreError = () => {} }) {
  const record = (work) => {
    try { work(); return true; } catch (error) { onStoreError(error.code || 'STORE_FAILED'); return false; }
  };
  return async (code) => {
    const requestedAt = new Date().toISOString();
    const links = context();
    let result;
    try {
      result = await inspect(code);
    } catch (error) {
      // 지금 백엔드는 실패한 검사에 ID를 주지 않아 여기서 만든다.
      const scanRunId = randomUUID();
      record(() => {
        store.startRun({ ...links, scanRunId, code, requestedAt });
        store.finishRun(scanRunId, { status: 'failed', errorCode: error.code || 'INSPECTION_FAILED' });
      });
      throw error;
    }
    const scanRunId = result.inspectionId;
    const started = record(() => { store.startRun({ ...links, scanRunId, code, requestedAt }); store.markRunning(scanRunId); });

    const seen = preview && await preview({ code, scanRunId, findings: result.findings }).catch(() => previewCrashed(scanRunId));
    if (seen) onPreview(scanRunId, seen);
    const parts = listParts(result, seen);
    const response = {
      ...result,
      status: parts.some((part) => part.status === 'failed') ? 'partial' : 'completed',
      findings: [...result.findings, ...(seen?.findings ?? [])],
      appliedRules: [...result.appliedRules, ...(seen?.appliedRules ?? [])],
      skippedRules: [...result.skippedRules, ...(seen?.skippedRules ?? [])],
    };
    const stored = started && record(() => store.finishRun(scanRunId, {
      ...response, parts, preview: seen?.workflow.preview, features: seen?.status === 'failed' ? undefined : seen?.workflow.features,
      markers: seen ? [...(seen.workflow.preview.markers ?? []), ...seen.unplaced] : [],
    }));
    if (seen) response.workflow = { ...seen.workflow, featureListVersion: stored && seen.status !== 'failed' ? 1 : null };
    return { ...response, stored };
  };
}
