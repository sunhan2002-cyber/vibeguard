import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { inspect, MAX_BYTES } from './inspection.js';
import { inspectWithAi, AiInspectionError } from './ai-inspection.js';
import { proposeCorrection, applyCorrection, CorrectionError } from './correction.js';
import { createIntegration } from './integration.js';

const HOST = '127.0.0.1';
const PORT = Number(process.env.VG_PORT || 8765);
const AI_MESSAGES = {
  OPENAI_KEY_MISSING: 'AI 검사 설정에 필요한 키가 없습니다.',
  OPENAI_KEY_INVALID: 'AI 검사 키의 권한을 확인해 주세요.',
  OPENAI_QUOTA_EXCEEDED: 'AI 사용 한도나 잔액이 부족합니다.',
  OPENAI_TEMPORARY_RATE_LIMIT: '잠시 요청이 몰렸습니다. 잠시 후 다시 시도해 주세요.',
  OPENAI_NETWORK_ERROR: 'AI 서비스에 연결하지 못했습니다.',
  OPENAI_TIMEOUT: 'AI 서비스 응답을 기다리는 시간이 지났습니다.',
  OPENAI_UPSTREAM_ERROR: 'AI 서비스에 일시적인 문제가 있습니다.',
  OPENAI_BAD_RESPONSE: 'AI 응답을 읽을 수 없어 검사를 완료하지 못했습니다.',
};

function send(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

export function makeServer(runInspection = inspect, runAiInspection = inspectWithAi, integration = null) {
  return http.createServer(async (req, res) => {
    const runId = req.url?.match(/^\/api\/scan-runs\/([0-9a-f-]{36})$/i)?.[1];
    const imageId = req.url?.match(/^\/api\/previews\/([0-9a-f-]{36})\.png$/i)?.[1];
    const featureRunId = req.url?.match(/^\/api\/scan-runs\/([0-9a-f-]{36})\/features$/i)?.[1];
    const artifactId = req.url?.match(/^\/api\/artifacts\/([0-9a-f-]{36})$/i)?.[1];
    if (req.method === 'DELETE' && integration && runId) {
      try { integration.deleteRun(runId); send(res, 200, { deleted: true }); }
      catch (error) { send(res, error.code === 'RETENTION_STORE_NOT_READY' ? 501 : 409,
        { error: { code: error.code || 'DELETE_FAILED', message: '기록을 삭제하지 못했습니다.' } }); }
      return;
    }
    if (req.method === 'GET' && integration && artifactId) {
      try {
        const item = integration.getArtifact(artifactId);
        if (!item) throw Object.assign(Error('ARTIFACT_EXPIRED'), { code: 'ARTIFACT_EXPIRED' });
        res.writeHead(200, { 'content-type': item.type === 'zip' ? 'application/zip' : 'application/pdf',
          'content-disposition': `attachment; filename="vibeguard.${item.type}"`, 'cache-control': 'no-store' });
        res.end(item.data);
      } catch (error) { send(res, error.code === 'ARTIFACT_EXPIRED' ? 410 : 404, { error: { code: error.code || 'ARTIFACT_NOT_FOUND' } }); }
      return;
    }
    if (req.method === 'GET' && integration && runId) {
      try { send(res, 200, integration.getRun(runId)); }
      catch (error) { send(res, error.code === 'SCAN_RUN_NOT_FOUND' ? 404 : 500,
        { error: { code: error.code === 'SCAN_RUN_NOT_FOUND' ? error.code : 'STORE_FAILED', message: '검사 기록을 읽을 수 없습니다.' } }); }
      return;
    }
    if (req.method === 'GET' && integration && imageId) {
      const image = integration.getImage(imageId);
      if (!image) send(res, 404, { error: { code: 'PREVIEW_NOT_FOUND', message: '화면 이미지를 찾을 수 없습니다.' } });
      else { res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); res.end(image); }
      return;
    }
    if (req.method === 'GET' && req.url === '/api/ai/status') {
      send(res, 200, { configured: Boolean(process.env.OPENAI_API_KEY) });
      return;
    }
    const ai = req.url === '/api/ai/inspections';
    const proposal = req.url === '/api/corrections/propose';
    const application = req.url === '/api/corrections/apply';
    const delivery = req.url === '/api/artifacts';
    const features = req.method === 'PUT' && integration && featureRunId;
    if (!features && (req.method !== 'POST' || (!ai && !proposal && !application && !delivery && req.url !== '/api/inspections'))) {
      send(res, 404, { error: { code: 'NOT_FOUND', message: '요청한 API가 없습니다.' } });
      return;
    }
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
      send(res, 415, { error: { code: 'UNREADABLE_INPUT', message: 'JSON 텍스트 요청만 읽을 수 있습니다.' } });
      return;
    }
    const chunks = [];
    let size = 0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size <= MAX_BYTES) chunks.push(chunk);
      }
      if (size > MAX_BYTES) {
        send(res, 413, { error: { code: 'INPUT_TOO_LARGE', message: '요청 크기 한도를 넘었습니다.' } });
        return;
      }
      let input;
      try {
        const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
        input = JSON.parse(raw);
      } catch {
        send(res, 400, { error: { code: 'UNREADABLE_INPUT', message: '입력을 JSON 텍스트로 읽을 수 없습니다.' } });
        return;
      }
      if (features) {
        if (!input || !Number.isInteger(input.baseVersion) || !Array.isArray(input.features)) {
          send(res, 422, { error: { code: 'INVALID_INPUT', message: 'baseVersion과 features 목록이 필요합니다.' } });
          return;
        }
        try { send(res, 200, { scanRunId: featureRunId, featureListVersion: integration.saveFeatures(featureRunId, input) }); }
        catch (error) { send(res, error.code === 'SCAN_RUN_NOT_FOUND' ? 404 : 409,
          { error: { code: error.code || 'FEATURE_SAVE_FAILED', message: '기능 목록을 저장할 수 없습니다.' } }); }
        return;
      }
      if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.code !== 'string') {
        send(res, 422, { error: { code: 'INVALID_INPUT', message: 'code 문자열이 필요합니다.' } });
        return;
      }
      if (!input.code.trim()) {
        send(res, 422, { error: { code: 'EMPTY_INPUT', message: '검사할 코드가 비어 있습니다.' } });
        return;
      }
      if (proposal) {
        send(res, 200, integration && input.scanRunId ? integration.propose(input) : proposeCorrection(input.code));
        return;
      }
      if (application) {
        send(res, 200, integration && input.proposalId ? await integration.apply(input) : applyCorrection(input.code, input.proposalToken, input.approved));
        return;
      }
      if (delivery) {
        if (!integration) { send(res, 503, { error: { code: 'INTEGRATION_REQUIRED' } }); return; }
        send(res, 200, await integration.createArtifact(input)); return;
      }
      const result = await (integration ? integration.run(input.code, ai, input) : ai ? runAiInspection(input.code) : runInspection(input.code));
      send(res, 200, { ...result, workflow: result.workflow || { scanRunId: result.inspectionId } });
    } catch (error) {
      if ((application || proposal) && ['PROPOSAL_EXPIRED','INPUT_RUN_MISMATCH','INVALID_TRANSITION','OTHER_PROPOSAL_APPLIED','SCAN_RUN_NOT_FOUND'].includes(error.code)) {
        send(res, 409, { error: { code: error.code, message: '검사와 수정안의 상태가 바뀌었어요. 코드를 다시 검사해 주세요.' } }); return;
      }
      if (delivery && /^[A-Z][A-Z0-9_]+$/.test(error.code || '')) {
        send(res, 409, { error: { code: error.code, message: '산출물을 생성할 조건을 확인해 주세요.' } }); return;
      }
      if (error instanceof CorrectionError) {
        send(res, error.status, { error: { code: error.code, message: '이 코드에는 수정안을 적용할 수 없습니다.' } });
        return;
      }
      if (error instanceof AiInspectionError) {
        send(res, error.status, { inspectionId: error.inspectionId || randomUUID(), status: 'failed', error: {
          code: error.code, message: AI_MESSAGES[error.code] || 'AI 검사를 완료하지 못했습니다.', retryable: error.retryable,
          attempts: error.attempts,
        } });
        return;
      }
      send(res, 500, { inspectionId: randomUUID(), status: 'failed', error: {
        code: 'INSPECTION_FAILED', message: '검사를 완료하지 못했습니다.', retryable: false, attempts: 1,
      } });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createIntegration().then(integration => {
    makeServer(inspect, inspectWithAi, integration).listen(PORT, HOST,
      () => console.log(`VibeGuard inspection API listening on http://${HOST}:${PORT}`));
  }).catch(error => {
    console.error(`STARTUP ${error.code || 'INTEGRATION_UNAVAILABLE'}`);
    process.exitCode = 1;
  });
}
