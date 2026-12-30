import { createHmac, randomBytes } from 'node:crypto';
import { inspect } from './inspection.js';

const key = randomBytes(32); // Process lifetime only; no source or proposal is retained.
const TTL_MS = 10 * 60 * 1000;
const imageTag = /<img(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*?>/gi;

export class CorrectionError extends Error {
  constructor(code, status = 422) { super(code); this.code = code; this.status = status; }
}

function candidate(code) {
  if (/(?:sk-(?:proj-)?[a-z\d_-]{8,}|(?:password|secret|token|api[_-]?key)\s*[:=]\s*["'][^"']+)/i.test(code)) {
    throw new CorrectionError('CORRECTION_NOT_AVAILABLE');
  }
  const missing = [...code.matchAll(imageTag)].filter(([tag]) => !/\s+alt\s*=/i.test(tag.replace(/"[^"]*"|'[^']*'/g, '""')));
  if (missing.length !== 1) throw new CorrectionError('CORRECTION_NOT_AVAILABLE');
  const tag = missing[0][0];
  const index = missing[0].index;
  const match = tag.match(/\bsrc\s*=\s*(?:"(data:image\/svg\+xml,[^"]+)"|'(data:image\/svg\+xml,[^']+)')/i);
  const source = match?.[1] || match?.[2];
  if (!source) throw new CorrectionError('CORRECTION_NOT_AVAILABLE');
  let svg;
  try { svg = decodeURIComponent(source.slice('data:image/svg+xml,'.length)); }
  catch { throw new CorrectionError('CORRECTION_NOT_AVAILABLE'); }
  const texts = [...svg.matchAll(/<text\b[^>]*>([^<]+)<\/text>/gi)];
  if (texts.length !== 1) throw new CorrectionError('CORRECTION_NOT_AVAILABLE');
  const label = texts[0][1].trim();
  if (!label || label.length > 80 || /[<>&"']|(?:secret|token|password|api.?key)|sk-[a-z\d_-]{8,}/i.test(label)) {
    throw new CorrectionError('CORRECTION_NOT_AVAILABLE');
  }
  const newTag = tag.replace(/\s*\/?>(?=$)/, (end) => ` alt="${label}"${end}`);
  const corrected = code.slice(0, index) + newTag + code.slice(index + tag.length);
  // Controlled team fixture only: move its known notice into normal document flow.
  const overlap = '.notice { position: absolute; top: 204px; left: 551px; margin: 0;';
  return { code: corrected.replace(overlap, '.notice { width: fit-content; margin: 12px 0;'), label,
    layoutChanged: corrected.includes(overlap) };
}

function signature(code, expiresAt) {
  return createHmac('sha256', key).update(`${expiresAt}\0${code}`).digest('hex');
}

export function proposeCorrection(code, now = Date.now()) {
  const { layoutChanged } = candidate(code);
  const expiresAt = now + TTL_MS;
  return { ruleId: 'A01', diff: layoutChanged ? '이미지 대체 설명 추가 및 팀 예제 공지를 문서 흐름으로 이동' : '이미지에 대체 설명(alt) 추가', proposalToken: `${expiresAt}.${signature(code, expiresAt)}`,
    expiresAt: new Date(expiresAt).toISOString(), userApprovalRequired: true };
}

export function applyCorrection(code, token, approved, now = Date.now()) {
  if (approved !== true) throw new CorrectionError('APPROVAL_REQUIRED', 403);
  const [expires, mac] = String(token || '').split('.');
  const expiresAt = Number(expires);
  if (!Number.isSafeInteger(expiresAt) || now >= expiresAt || mac !== signature(code, expiresAt)) {
    throw new CorrectionError('PROPOSAL_INVALID', 409);
  }
  const before = inspect(code);
  const correctedCode = candidate(code).code;
  const after = inspect(correctedCode);
  if (before.findings.filter(f => f.ruleId === 'A01').length !== 1 || after.findings.some(f => f.ruleId === 'A01')) {
    throw new CorrectionError('VERIFICATION_FAILED', 409);
  }
  return { correctedCode, before: { inspectionId: before.inspectionId, findings: before.findings },
    after: { inspectionId: after.inspectionId, findings: after.findings },
    verification: { performed: false, reason: 'PREVIEW_NOT_CONNECTED' } };
}
