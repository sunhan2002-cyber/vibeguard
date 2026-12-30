import './style.css';
import { initWorkflow } from './workflow.js';
import { errorInfo } from './scan-errors.js';
import { isRunId } from './integration-api.js';
import { apiAdapter, sampleAdapter, ScanFailure, SAMPLE_SCENARIOS } from './adapters.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (v !== null && v !== undefined) n.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined) n.append(k);
  return n;
};

const SEVERITY = { critical: '심각', high: '높음', medium: '보통', low: '낮음' };
const SKIP_REASON = {
  format_not_detected: '입력 형식을 알아보지 못해 적용하지 않았어요',
  sample_not_implemented: '예시 데이터 — 구현되지 않은 규칙',
};
const form = $('scan-form');
const codeEl = $('code');
const modeEls = form.elements.mode;
const apiUrlEl = $('api-url');
const scenarioEl = $('scenario');
const submitEl = $('submit');
const hintEl = $('code-hint');
const resultEl = $('result');
const notesEl = $('mode-note');
const fileEl = $('code-file');
const fileStateEl = $('file-state');

// Vite가 /api를 로컬 백엔드로 전달한다. 시연 때 별도 주소 입력이 필요 없다.
apiUrlEl.value = window.location.origin;

for (const [key, s] of Object.entries(SAMPLE_SCENARIOS)) {
  scenarioEl.append(el('option', { value: key }, s.label));
}

let running = false;
let currentCtl = null;
let nextRetryId;
const mode = () => modeEls.value;

function syncMode() {
  const sample = mode() === 'sample';
  $('api-field').hidden = true;
  $('scenario-field').hidden = !sample;
  notesEl.replaceChildren(
    sample
      ? el('p', {}, '예시 응답 모드: 입력한 코드는 읽지도, 어디로 보내지도 않아요. 고른 예시 상태를 보여 주기만 하며 실제 검사 결과가 아니에요.')
      : el('p', {}, mode() === 'ai'
        ? 'OpenAI 검사: 큰 코드는 여러 부분으로 나눠 검사합니다. A01 규칙 결과와 AI 제안을 함께 보여줍니다. 입력한 코드는 OpenAI로 전송되고 API 키는 서버에서만 사용해요.'
        : '기본 규칙 모드: 입력한 코드를 로컬 서버로 전송해 A01 규칙을 검사합니다. 화면은 코드를 브라우저 저장소에 남기지 않아요. 현재 서버는 검사 기록과 재검사 비교를 저장하지 않습니다.')
  );
}
modeEls.forEach((r) => r.addEventListener('change', syncMode));
syncMode();

fetch('/api/ai/status', { cache: 'no-store' }).then((response) => response.json()).then((status) => {
  const badge = $('ai-status');
  badge.textContent = status.configured ? 'API 키 설정됨' : 'API 키 설정 필요';
  badge.classList.toggle('off', !status.configured);
}).catch(() => {
  $('ai-status').textContent = '서버 연결 확인 필요';
  $('ai-status').classList.add('off');
});

const exampleCode = `<main>\n  <h1>VibeGuard 예제</h1>\n  <img src="photo.png">\n  <div id="out"></div>\n</main>\n<script>\n  document.querySelector('#out').innerHTML = new URLSearchParams(location.search).get('message');\n</script>`;
$('load-example').addEventListener('click', () => {
  codeEl.value = exampleCode;
  fileEl.value = '';
  fileStateEl.textContent = '예제 코드가 입력됐습니다.';
  setHint('');
  codeEl.focus();
});

fileEl.addEventListener('change', async () => {
  const file = fileEl.files?.[0];
  if (!file) return;
  setHint('');
  if (file.size > 1_000_000) {
    codeEl.value = '';
    setHint('현재 시연에서는 UTF-8 텍스트 파일을 1MB까지 불러올 수 있어요.');
    fileStateEl.textContent = `${file.name} · 크기 초과`;
    return;
  }
  try {
    const bytes = await file.arrayBuffer();
    if (new Uint8Array(bytes).includes(0)) throw new Error('binary');
    const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!value.trim()) throw new Error('empty');
    codeEl.value = value;
    fileStateEl.textContent = `${file.name} · ${new Intl.NumberFormat('ko-KR').format(file.size)} bytes · 입력 완료`;
  } catch {
    codeEl.value = '';
    setHint('UTF-8 텍스트 파일만 읽을 수 있습니다. 비어 있거나 바이너리 파일은 사용할 수 없습니다.');
    fileStateEl.textContent = `${file.name} · 읽지 못함`;
  }
});

function setHint(msg) {
  if (msg) {
    hintEl.textContent = msg;
    hintEl.hidden = false;
    codeEl.setAttribute('aria-invalid', 'true');
  } else {
    hintEl.textContent = '';
    hintEl.hidden = true;
    codeEl.removeAttribute('aria-invalid');
  }
}
codeEl.addEventListener('input', () => { nextRetryId = undefined; setHint(''); });

function showResult(...nodes) {
  resultEl.replaceChildren(...nodes.filter(Boolean));
  const h = resultEl.querySelector('h2');
  if (h) {
    h.tabIndex = -1;
    h.focus({ preventScroll: false });
  }
}

function sampleBanner() {
  return mode() === 'sample'
    ? el('p', { class: 'banner' }, '예시 응답입니다. 실제 검사 결과가 아니에요.')
    : null;
}

function locationText(loc) {
  if (!loc || loc.lineStart === null) return '위치 알 수 없음';
  const file = loc.filePath ? `${loc.filePath} · ` : '';
  return loc.lineEnd !== loc.lineStart ? `${file}${loc.lineStart}–${loc.lineEnd}번째 줄` : `${file}${loc.lineStart}번째 줄`;
}

const workflow = initWorkflow({ $, el, locationText, readCode: () => codeEl.value, renderRun });
void workflow.restore();

function scopeSection(run) {
  const executed = run.executedRules.length
    ? el('ul', { class: 'chips' }, run.executedRules.map((r) => el('li', {}, r.ruleId || '(ID 없음)')))
    : el('p', { class: 'muted' }, '실행한 규칙이 없어요.');
  const skipped = run.skippedRules.length
    ? el('ul', { class: 'plain' }, run.skippedRules.map((r) =>
        el('li', {}, el('b', {}, r.ruleId || '(ID 없음)'), ` — ${(r.reason && SKIP_REASON[r.reason]) || r.reason || '이유 정보 없음'}`)))
    : el('p', { class: 'muted' }, '서버가 알려 준 미적용 규칙이 없어요.');
  return el('section', { 'aria-labelledby': 'scope-h' },
    el('h3', { id: 'scope-h' }, '검사 범위'),
    el('p', { class: 'muted' }, `규칙 버전: ${run.rulesetVersion || '알 수 없음'}`),
    el('h4', {}, `실행한 규칙 ${run.executedRules.length}개`), executed,
    el('h4', {}, `적용하지 못한 영역 ${run.skippedRules.length}개`), skipped);
}

const footnote = (run) =>
  el('p', { class: 'muted small' },
    `VibeGuard 점검 결과예요. 위 검사 범위 안에서만 확인했고, 안전을 보증하지 않아요.${run.executedRules.some((rule) => rule.ruleId === 'AI01') ? ' AI01은 OpenAI의 검토 제안이므로 직접 확인해 주세요.' : ''} 점수는 산식이 정해진 뒤에 표시해요.`);

function aiReport(run) {
  return run.aiSummary ? el('section', { class: 'ai-report', 'aria-label': 'OpenAI 코드 검토' },
    el('span', { class: 'reply-label' }, `OPENAI CODE REVIEW / ${run.aiModel || 'AI01'}`),
    el('h3', {}, 'AI 검사 설명'), el('p', {}, run.aiSummary),
    run.aiCoverage?.note ? el('p', { class: 'muted small' }, run.aiCoverage.note) : null,
    el('p', { class: 'muted small' }, '입력한 코드에서 확인한 내용에 한정한 제안입니다. 실제 동작과 안전을 보증하지 않습니다.')) : null;
}

function findingItem(f) {
  return el('li', { class: `finding sev-${f.severity || 'unknown'}`, 'data-finding-id': f.findingId, tabindex: '-1' },
    el('div', { class: 'row' },
      el('span', { class: 'badge' }, SEVERITY[f.severity] || '심각도 정보 없음'),
      el('strong', {}, f.ruleId === 'AI01' ? 'AI01 · AI 제안' : f.ruleId), el('span', { class: 'muted' }, locationText(f.location))),
    el('p', {}, f.explanation || '이 화면에서 사용할 수 있는 설명이 없어요. 규칙과 위치를 확인해 주세요.'),
    f.action ? el('p', {}, el('b', {}, '고치는 법: '), f.action) : null,
    f.excerpt ? el('pre', { 'aria-label': '민감정보를 가린 코드 조각' }, f.excerpt) : null,
    el('p', { class: 'muted small' }, `문제 ID: ${f.findingId}`));
}

function renderRun(run) {
  if (run.status === 'pending' || run.status === 'running') {
    return showResult(el('h2', {}, run.status === 'pending' ? '검사가 대기 중이에요' : '검사가 진행 중이에요'), el('p', {}, '서버가 아직 끝나지 않았다고 응답했어요. 결과를 다시 받아오는 방식은 아직 정해지지 않았어요.'), el('p', { class: 'muted small' }, `실행 ID: ${run.runId || '없음'}`));
  }
  if (run.status === 'failed') {
    const error = errorInfo(run.errorCode);
    return renderError({ title: '검사하지 못했어요', body: error.message, code: run.errorCode, runId: run.runId, retry: error.retry });
  }
  if (run.status === 'not_applicable') {
    return showResult(sampleBanner(),
      el('h2', {}, '검사하지 못했어요 (적용된 규칙 0개)'),
      el('p', { class: 'muted small' }, `실행 ID: ${run.runId || '없음'}`),
      el('p', {}, '이 입력에 적용할 수 있는 검사 규칙이 없었어요. 문제가 없다는 뜻이 아니에요.'),
      scopeSection(run), footnote(run));
  }
  if (run.status === 'partial') {
    return showResult(sampleBanner(),
      el('h2', {}, '일부 검사만 완료됐어요'),
      el('p', {}, errorInfo('PARTIAL_FAILURE').message),
      el('p', { class: 'muted small' }, `실행 ID: ${run.runId || '없음'}`),
      aiReport(run),
      run.parts.length ? el('ul', {}, run.parts.map((part) => el('li', {},
        part.kind + ' · ' + ({ succeeded: '완료', failed: '실패', skipped: '미실행' }[part.status] || '미확인'),
        part.reason ? ' · ' + errorInfo(part.reason).message : null))) : null,
      run.findings.length ? el('ol', { class: 'findings' }, run.findings.map(findingItem)) : null,
      scopeSection(run), footnote(run));
  }
  if (run.findings.length === 0) {
    return showResult(sampleBanner(),
      el('h2', {}, run.aiSummary ? '이번 검사에서 발견 항목 0개' : '문제 없음'),
      el('p', { class: 'muted small' }, `실행 ID: ${run.runId || '없음'}`),
      aiReport(run),
      el('p', {}, `실행된 검사 ${run.executedRules.length}개에서 발견 항목이 없어요. 적용하지 못한 영역은 확인하지 못했어요.`),
      scopeSection(run), footnote(run));
  }
  const aiFindings = run.findings.filter((f) => f.ruleId === 'AI01');
  const ruleFindings = run.findings.filter((f) => f.ruleId !== 'AI01');
  showResult(sampleBanner(),
    el('h2', {}, `문제 ${run.findings.length}개 발견`),
    el('p', { class: 'muted small' }, `실행 ID: ${run.runId || '없음'}`),
    aiReport(run),
    run.aiSummary ? el('h3', {}, `AI 제안 ${aiFindings.length}개`) : null,
    aiFindings.length ? el('ol', { class: 'findings' }, aiFindings.map(findingItem)) : null,
    run.aiSummary ? el('h3', {}, `기본 규칙 발견 ${ruleFindings.length}개`) : null,
    ruleFindings.length ? el('ol', { class: 'findings' }, ruleFindings.map(findingItem)) : null,
    scopeSection(run), footnote(run));
}

function renderError({ title, body, code, runId, retry = true }) {
  const retryBtn = retry ? el('button', { type: 'button', class: 'secondary', id: 'retry' }, '다시 시도') : null;
  showResult(sampleBanner(), el('h2', {}, title), el('p', { role: 'alert' }, body),
    code ? el('p', { class: 'muted small' }, `오류 코드: ${code}`) : null,
    runId ? el('p', { class: 'muted small' }, `실행 ID: ${runId}`) : null,
    retryBtn);
  if (retryBtn) retryBtn.addEventListener('click', () => { nextRetryId = isRunId(runId) ? runId : undefined; form.requestSubmit(); });
}

function failureView(e) {
  if (!(e instanceof ScanFailure)) throw e;
  const d = e.detail || {};
  switch (e.kind) {
    case 'no_endpoint':
      return renderError({ title: '검사 API 주소가 없어요', body: '실제 API 모드에서는 서버 주소가 필요해요. 백엔드 API는 아직 이 화면과 연결되지 않았어요.', retry: false });
    case 'network':
      return renderError({ title: '서버에 연결하지 못했어요', body: '주소가 맞는지, 서버가 켜져 있는지 확인한 뒤 다시 시도해 주세요.' });
    case 'timeout':
      return renderError({ title: '응답이 너무 늦어요', body: mode() === 'ai' ? 'AI 검토가 오래 걸려 중단됐어요. 다시 시도해 주세요.' : '30초 안에 서버 응답이 오지 않았어요. 다시 시도해 주세요.' });
    case 'http': {
      const error = errorInfo(d.errorCode, d.status);
      return renderError({ title: '서버가 요청을 받아들이지 않았어요', body: `HTTP ${d.status} · ${error.message}`, code: d.errorCode, runId: d.runId, retry: d.retryable ?? error.retry });
    }
    case 'contract':
      return renderError({ title: '서버 응답을 이해하지 못했어요', body: `화면이 가정한 응답 형식과 달라요. (${d.reason}) 미확인 상태예요.`, retry: false });
    default:
      throw e;
  }
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (running || workflow.isBusy()) return; // 현재 작업 중 중복 전송 방지
  // FE-4: 빈 입력·공백만 → 요청을 보내지 않고 안내
  if (codeEl.value.trim() === '') {
    resultEl.replaceChildren();
    setHint('검사할 코드를 먼저 붙여넣어 주세요. 비어 있거나 공백만 있으면 검사를 시작하지 않아요.');
    codeEl.focus();
    return;
  }
  if (mode() === 'ai' && new TextEncoder().encode(codeEl.value).length > 1_000_000) {
    setHint('현재 시연에서는 AI 검사를 UTF-8 기준 1MB까지 받을 수 있어요. 더 큰 프로젝트는 파일별 검사 방식이 필요합니다.');
    codeEl.focus();
    return;
  }
  setHint('');
  const selectedMode = mode();
  const retryOfScanRunId = nextRetryId;
  nextRetryId = undefined;
  running = true;
  workflow.setRun(null, 'running');
  for (const radio of modeEls) radio.disabled = true;
  codeEl.readOnly = true;
  fileEl.disabled = true;
  $('load-example').disabled = true;
  submitEl.disabled = true;
  submitEl.textContent = '검사 중…';
  form.setAttribute('aria-busy', 'true');
  showResult(el('h2', {}, '검사 중이에요'), el('p', {}, mode() === 'sample' ? '예시 응답을 불러오는 중이에요.' : '서버 응답을 기다리는 중이에요.'));
  currentCtl = new AbortController();
  try {
    const run = mode() === 'sample'
      ? await sampleAdapter({ scenario: scenarioEl.value })
      : await apiAdapter({ baseUrl: apiUrlEl.value.trim(), code: codeEl.value, ai: mode() === 'ai', signal: currentCtl.signal, retryOfScanRunId });
    workflow.setRun(selectedMode === 'sample' ? null : run, selectedMode === 'sample' ? 'sample' : run.status, codeEl.value);
    renderRun(run);
  } catch (e) {
    workflow.setRun(null, 'failed');
    failureView(e);
  } finally {
    running = false;
    currentCtl = null;
    for (const radio of modeEls) radio.disabled = false;
    codeEl.readOnly = false;
    fileEl.disabled = false;
    $('load-example').disabled = false;
    submitEl.disabled = false;
    submitEl.replaceChildren('코드 검사하기 ', el('span', { 'aria-hidden': 'true' }, '↗'));
    form.removeAttribute('aria-busy');
  }
});
