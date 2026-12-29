import PDFDocument from 'pdfkit';
import yazl from 'yazl';
import { existsSync } from 'node:fs';

export async function zipCode(code) {
  const zip = new yazl.ZipFile();
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    zip.outputStream.on('data', chunk => chunks.push(chunk));
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on('error', reject);
  });
  zip.addBuffer(Buffer.from(code), 'index.html');
  zip.end();
  return done;
}

export async function reportPdf(record) {
  const pdf = new PDFDocument();
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    pdf.on('data', chunk => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  const font = process.env.VG_PDF_FONT || 'C:/Windows/Fonts/malgun.ttf';
  if (!existsSync(font)) throw Object.assign(Error('PDF_FONT_MISSING'), { code: 'PDF_FONT_MISSING' });
  pdf.font(font).fontSize(18).text('VibeGuard 점검 결과');
  pdf.fontSize(10).text(`실행 ID: ${record.scanRunId}`);
  pdf.text(`검사 시각: ${record.finishedAt || record.requestedAt}`);
  if (record.workflow?.verification) pdf.text(`재검사 ID: ${record.workflow.verification.afterScanRunId}`);
  pdf.text(`상태: ${record.status}`);
  pdf.text(`검사 범위: ${record.appliedRules.join(', ')}`);
  pdf.text('미확인: 외부 파일, 모든 언어 및 모든 사용자 동작을 보장하지 않습니다.');
  for (const finding of record.findings) pdf.text(`${finding.ruleId} / ${finding.severity} / ${finding.location?.line ?? '?'}행`);
  pdf.text(`수정: ${record.workflow?.correction?.status || '없음'}`);
  const labels = new Map(record.workflow?.features?.map(f => [f.featureId, f.label]));
  const states = { retained: '유지', changed: '변경', removed: '사라짐', unknown: '미확인' };
  for (const feature of record.workflow?.verification?.features || []) {
    pdf.text(`기능 판정: ${labels.get(feature.featureId) || '기능'} · ${states[feature.status] || '미확인'}`);
  }
  pdf.end();
  return done;
}

export async function createGithubPr({ repository, path = 'index.html', baseBranch, approved, code, fetcher = fetch,
  token = process.env.VG_GITHUB_TOKEN }) {
  const fail = code => { throw Object.assign(Error(code), { code }); };
  if (approved !== true) fail('PR_APPROVAL_REQUIRED');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository || '') || !baseBranch || !/^[\w./-]+$/.test(path) || path.includes('..')) fail('INVALID_PR_TARGET');
  if (!token) fail('GITHUB_NOT_CONNECTED');
  const request = async (suffix, method = 'GET', data) => {
    const response = await fetcher(`https://api.github.com/repos/${repository}${suffix}`, { method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(15000) });
    if (!response.ok) fail(response.status === 401 || response.status === 403 ? 'GITHUB_PERMISSION_DENIED' : 'GITHUB_REQUEST_FAILED');
    return response.json();
  };
  const repo = await request('');
  if (!repo.permissions?.push) fail('GITHUB_PERMISSION_DENIED');
  const ref = await request(`/git/ref/heads/${encodeURIComponent(baseBranch)}`);
  const branch = `vibeguard/${crypto.randomUUID()}`;
  let current;
  try { current = await request(`/contents/${path}?ref=${encodeURIComponent(baseBranch)}`); }
  catch (error) { fail('PR_TARGET_FILE_REQUIRED'); }
  await request('/git/refs', 'POST', { ref: `refs/heads/${branch}`, sha: ref.object.sha });
  await request(`/contents/${path}`, 'PUT', { message: 'Apply verified VibeGuard correction', branch,
    sha: current.sha, content: Buffer.from(code).toString('base64') });
  const pr = await request('/pulls', 'POST', { title: 'VibeGuard verified correction', head: branch,
    base: baseBranch, draft: true, body: 'User-approved correction after limited inspection and feature recheck. No quality certification.' });
  return pr.html_url;
}
