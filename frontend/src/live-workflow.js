import { normalize, ContractError } from './contract.js';
import { apiResource, pullRequestUrl } from './workflow-contract.js';
import { isRunId, loadRecord, deleteRecord, saveFeatureList, propose, decide, createArtifact, requestMessage } from './integration-api.js';

const verdicts = { retained: '유지', removed: '사라짐', unknown: '미확인', changed: '변경됨' };

function changedLines(before, after) {
  const original = before.split('\n');
  const revised = after.split('\n');
  let first = 0;
  while (first < original.length && first < revised.length && original[first] === revised[first]) first++;
  let oldEnd = original.length;
  let newEnd = revised.length;
  while (oldEnd > first && newEnd > first && original[oldEnd - 1] === revised[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  return [
    ...original.slice(first, oldEnd).map((line) => '- ' + line),
    ...revised.slice(first, newEnd).map((line) => '+ ' + line),
  ].join('\n');
}

export function liveWorkflow({ el, readCode, update, redraw, deleted }) {
  let run;
  let source;
  let proposal;
  let applied;
  let pending = false;
  let status = '';
  let target = null;
  let generated = {};
  const connected = () => run?.stored === true && isRunId(run.runId);
  const code = () => {
    if (source === null || readCode() !== source) {
      throw new Error('마지막 검사와 같은 원본이 필요해요. 입력한 코드를 다시 검사해 주세요.');
    }
    return source;
  };

  function action(label, handler, props = {}) {
    const button = el('button', { type: 'button', class: 'secondary', disabled: pending ? '' : null, ...props }, label);
    button.addEventListener('click', () => operate(button, handler));
    return button;
  }

  async function operate(button, handler) {
    if (pending) return;
    pending = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    const feedback = button.closest('.workflow-stage')?.querySelector('[data-live-feedback]');
    if (feedback) feedback.textContent = '서버 응답을 기다리고 있어요.';
    try { status = await handler(); }
    catch (error) { status = error.constructor === Error ? error.message : requestMessage(error); }
    finally {
      pending = false;
      redraw();
      const message = document.querySelector('.workflow-stage:not([hidden]) [data-live-feedback]');
      if (message?.textContent) message.focus();
    }
  }

  async function refresh() {
    const record = await loadRecord(run.runId);
    if (record.workflow.featureListVersion !== run.workflow.featureListVersion) applied = null;
    run.workflow = record.workflow;
    update(record.workflow.features);
    return record;
  }

  function featureControls(features, edited) {
    if (!connected() || !run.workflow?.featureListVersion) return null;
    return el('div', { class: 'workflow-actions' },
      action('보완 내용 저장', async () => {
        if (!edited) return '저장할 변경이 없어요.';
        const baseVersion = run.workflow.featureListVersion;
        const saved = await saveFeatureList(run.runId, baseVersion, features);
        if (saved.scanRunId !== run.runId || saved.featureListVersion !== baseVersion + 1) {
          throw new ContractError('저장 응답의 버전이 올바르지 않습니다.');
        }
        await refresh();
        return '보완 내용을 서버에 저장했어요. 목록 버전 ' + run.workflow.featureListVersion;
      }),
      action('최신 목록 다시 읽기', async () => {
        if (edited && !window.confirm('저장하지 않은 편집을 버리고 목록을 다시 읽을까요?')) return '편집 내용을 유지했어요.';
        await refresh();
        return '저장된 목록을 다시 읽었어요.';
      }));
  }

  function review(features, edited) {
    const comparisons = new Map(run.workflow?.verification?.map((item) => [item.featureId, item.status]));
    const version = run.workflow?.featureListVersion;
    return [
      source === null ? el('p', {}, '기록에서 원본을 복원하지 않아요. 수정하려면 검사 단계의 입력칸에 이 실행의 원본을 다시 붙여넣으세요.') : null,
      !proposal && !applied && ['completed', 'partial'].includes(run.status)
        ? action('수정안 요청', async () => {
          const entered = source === null ? readCode() : code();
          if (!entered.trim()) return '검사 단계 입력칸에 이 실행의 원본을 붙여넣어 주세요.';
          const candidate = await propose(run.runId, entered);
          if (candidate.scanRunId !== run.runId || !isRunId(candidate.proposalId) ||
              typeof candidate.diff !== 'string' || candidate.userApprovalRequired !== true) {
            throw new ContractError('수정안 응답을 읽을 수 없습니다.');
          }
          source = entered;
          proposal = { id: candidate.proposalId, summary: candidate.diff };
          return '수정안 요약을 받았어요.';
        }) : null,
      proposal ? el('section', {},
        el('h3', {}, '수정안 요약'), el('p', {}, proposal.summary),
        el('p', {}, '서버가 보내는 요약을 확인하세요. 실제 파일 차이는 적용 후 재검사 응답에서 볼 수 있어요.'),
        action('수정 적용하고 재검사', async () => {
          if (edited) return '핵심 기능에서 편집 내용을 먼저 저장해 주세요.';
          const original = code();
          const id = proposal.id;
          const result = await decide(id, original, true);
          const after = normalize(result);
          if (!isRunId(after.runId) || after.runId === run.runId || typeof result.correctedCode !== 'string') {
            throw new ContractError('검증할 수정본 응답이 없습니다.');
          }
          proposal = null;
          await refresh();
          const reviewedVersion = run.workflow.verification && version === run.workflow.featureListVersion ? version : null;
          applied = { id, status: after.status, afterId: after.runId, version: reviewedVersion,
            diff: changedLines(original, result.correctedCode) };
          return reviewedVersion ? '재검사 결과와 변경점을 받았어요.' : '변경점을 받았지만 현재 기능 목록 버전의 재검사 판정은 확인하지 못했어요.';
        }),
        action('적용 취소', async () => {
          const result = await decide(proposal.id, code(), false);
          if (result.status !== 'rejected') throw new ContractError('취소 응답을 확인할 수 없습니다.');
          proposal = null;
          return '수정 적용을 취소했어요. 입력한 원본은 그대로예요.';
        })) : null,
      applied ? el('section', {}, el('h3', {}, '수정본의 실제 변경점'),
        el('p', {}, '재검사 실행 ' + applied.afterId + (applied.status === 'completed' ? ' · 완료' : ' · 일부 완료')),
        el('pre', {}, applied.diff)) : null,
      el('h3', {}, '핵심 기능 재검사'),
      el('p', {}, edited ? '저장하지 않은 변경이 있어 이전 판정은 미확인으로 표시해요.'
        : comparisons.size ? '저장된 목록 버전 ' + version + '의 비교 결과예요.' : '이 기능 목록 버전의 결과가 아직 없어요.'),
      el('ul', { class: 'workflow-list' }, features.filter((item) => !item.excluded).map((item) =>
        el('li', {}, el('strong', {}, item.label), el('span', {}, verdicts[edited ? 'unknown' : comparisons.get(item.featureId)] || verdicts.unknown)))),
    ];
  }

  function approvalForm() {
    const form = el('form', { class: 'pr-form' },
      el('h3', {}, 'PR 생성 전 확인'),
      el('p', {}, '완료한 재검사 ' + applied.afterId + ' · 대상 브랜치에서 별도의 작업 브랜치를 만들어 초안 PR을 요청합니다.'),
      el('pre', {}, applied.diff),
      el('label', {}, '저장소 (owner/name)', el('input', {
        id: 'pr-repository', name: 'repository', required: '', value: target.repository })),
      el('label', {}, '대상 브랜치', el('input', { name: 'baseBranch', required: '', value: target.baseBranch })),
      el('label', {}, '파일 경로', el('input', { name: 'path', required: '', value: target.path })),
      el('label', {}, el('input', { type: 'checkbox', name: 'approved', required: '' }), ' 대상과 파일 차이, 재검사 결과를 확인했고 PR 생성에 동의합니다.'),
      el('button', { type: 'submit', class: 'secondary', disabled: pending ? '' : null }, '승인하고 PR 생성'),
      action('PR 생성 취소', async () => { target = null; return 'PR 생성 요청을 취소했어요.'; }));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!form.elements.approved.checked) return;
      target = Object.fromEntries(['repository', 'baseBranch', 'path'].map((key) => [key, form.elements[key].value.trim()]));
      const submit = event.submitter || form.querySelector('button[type="submit"]');
      void operate(submit, async () => {
        if (!/^[\w.-]+\/[\w.-]+$/.test(target.repository) || !target.baseBranch ||
            !target.path || target.path.includes('..')) return '저장소 이름, 대상 브랜치, 파일 경로를 확인해 주세요.';
        const result = await createArtifact(applied.id, code(), 'pr', { ...target, approved: true });
        const url = pullRequestUrl(result.url);
        if (!url) throw new ContractError('PR 주소를 확인할 수 없습니다.');
        generated.pr = { status: 'ready', url };
        target = null;
        return '초안 PR을 생성했어요. 생성된 PR 링크에서 확인해 주세요.';
      });
    });
    return form;
  }

  function delivery(edited) {
    const canGenerate = connected() && !edited && applied?.status === 'completed' && run.status === 'completed' &&
      applied.version && applied.version === run.workflow.featureListVersion;
    return [
      el('p', {}, 'ZIP·PDF는 생성 완료 후 1시간 동안 내려받을 수 있어요.'),
      canGenerate ? el('div', { class: 'workflow-actions' },
        ...['zip', 'pdf'].map((type) => action(type.toUpperCase() + ' 생성', async () => {
          const artifact = await createArtifact(applied.id, code(), type);
          const url = apiResource(artifact.url);
          if (artifact.scanRunId !== run.runId || artifact.type !== type || !url) {
            throw new ContractError('같은 검사 실행의 파일을 확인할 수 없습니다.');
          }
          generated[type] = { status: 'ready', url, expiresAt: artifact.expiresAt };
          return type.toUpperCase() + ' 파일을 준비했어요.';
        })),
        action('GitHub PR 검토', async () => {
          target = { repository: '', baseBranch: 'main', path: 'index.html' };
          return 'PR 대상을 입력하고 별도로 승인해 주세요.';
        })) : null,
      canGenerate && target ? approvalForm() : null,
      el('h3', {}, '검사 기록'),
      el('p', {}, '검사·재시도·재검사 기록과 동일 입력 확인 정보는 30일 후 함께 삭제됩니다. AI 설명 본문은 이력에 표시하지 않아요.'),
      connected() ? action('이 검사 기록 삭제', async () => {
        if (!window.confirm('이 검사와 연결된 기록을 삭제할까요?')) return '기록을 유지했어요.';
        const result = await deleteRecord(run.runId);
        if (result.deleted !== true) throw new ContractError('삭제 여부를 확인할 수 없습니다.');
        deleted();
        return '검사 기록을 삭제했어요.';
      }) : el('p', {}, '삭제할 수 있는 저장된 검사가 없어요.'),
    ];
  }

  return {
    busy: () => pending,
    connected,
    featureControls,
    review,
    delivery,
    artifact: (type) => generated[type] || run?.workflow?.artifacts[type],
    feedback: () => el('p', { role: 'status', tabindex: '-1', 'data-live-feedback': '', class: 'stage-feedback' }, status),
    reset(nextRun, nextSource) {
      run = nextRun; source = nextSource; proposal = null; applied = null; target = null; generated = {}; status = '';
    },
  };
}
