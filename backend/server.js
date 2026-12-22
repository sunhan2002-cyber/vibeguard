import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { inspect, MAX_BYTES } from './inspection.js';
import { inspectWithAi, AiInspectionError } from './ai-inspection.js';

const HOST = '127.0.0.1';
const PORT = Number(process.env.VG_PORT || 8765);

function send(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

export function makeServer(runInspection = inspect, runAiInspection = inspectWithAi) {
  return http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/ai/status') {
      send(res, 200, { configured: Boolean(process.env.OPENAI_API_KEY) });
      return;
    }
    const ai = req.url === '/api/ai/inspections';
    if (req.method !== 'POST' || (!ai && req.url !== '/api/inspections')) {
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
        if (size > MAX_BYTES) {
          send(res, 413, { error: { code: 'INPUT_TOO_LARGE', message: '요청 크기 한도를 넘었습니다.' } });
          return;
        }
        chunks.push(chunk);
      }
      let input;
      try {
        const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
        input = JSON.parse(raw);
      } catch {
        send(res, 400, { error: { code: 'UNREADABLE_INPUT', message: '입력을 JSON 텍스트로 읽을 수 없습니다.' } });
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
      send(res, 200, await (ai ? runAiInspection(input.code) : runInspection(input.code)));
    } catch (error) {
      if (error instanceof AiInspectionError) {
        send(res, error.status, { error: { code: error.code, message: 'AI 검사를 완료하지 못했습니다.' } });
        return;
      }
      send(res, 500, { error: { code: 'INSPECTION_FAILED', message: '검사를 완료하지 못했습니다.' } });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  makeServer().listen(PORT, HOST, () => console.log(`VibeGuard inspection API listening on http://${HOST}:${PORT}`));
}
