import { errorInfo } from './scan-errors.js';
import { isRunId, loadRecord, requestMessage } from './integration-api.js';
import { liveWorkflow } from './live-workflow.js';

const featureTypes = { button: '버튼', input: '입력칸', screen: '화면', route: '라우트' };
const comparisons = { retained: '유지', removed: '사라짐', unknown: '미확인', changed: '변경됨' };
const stageIds = ['scan', 'preview', 'features', 'review', 'delivery'];
const artifactLabels = { zip: '수정 ZIP', pdf: '점검 결과 PDF', pr: 'GitHub PR' };
const artifactStates = {
  pending: '대기 중이에요.',
  running: '준비 중이에요.',
  expired: errorInfo('ARTIFACT_EXPIRED').message,
  failed: '결과를 준비하지 못했어요.',
  partial: '일부만 준비됐어요. 완성된 파일이 아직 없어요.',
};

export function initWorkflow({ $, el, locationText, readCode, renderRun }) {
  let run = null;
  let primaryState = 'idle';
  let features = [];
  let savedFeatures = [];
  let edited = false;
  let scopeChanged = false;
  let approvedProposalId = null;
  let activeStage = 'scan';

  const body = (stage) => $(`${stage}-body`);
  const renderers = { preview: renderPreview, features: renderFeatures, review: renderReview, delivery: renderDelivery };
  const paragraph = (text) => el('p', { class: 'stage-note' }, text);
  const minorButton = (text, click, props = {}) => {
    const button = el('button', { type: 'button', class: 'secondary', ...props }, text);
    button.addEventListener('click', click);
    return button;
  };
  const statusRegion = () => el('p', { role: 'status', class: 'stage-feedback' });

  function remember(id) {
    const url = new URL(location.href);
    if (id) url.searchParams.set('scanRunId', id);
    else url.searchParams.delete('scanRunId');
    history.replaceState(null, '', url);
  }

  function setFeatures(rows) {
    features = rows.map((row) => ({ ...row }));
    savedFeatures = features.map((row) => ({ ...row }));
    edited = false;
    scopeChanged = false;
  }

  const live = liveWorkflow({
    el, readCode, update: setFeatures,
    redraw: () => renderers[activeStage]?.(),
    deleted() {
      run = null;
      primaryState = 'idle';
      remember(null);
      setFeatures([]);
      live.reset(null, null);
      $('result').replaceChildren(el('h2', {}, '검사 기록을 삭제했어요'));
    },
  });

  function go(stage) {
    activeStage = stage;
    for (const id of stageIds) {
      $(`stage-${id}`).hidden = stage !== id;
      const control = document.querySelector(`[data-stage="${id}"]`);
      if (stage === id) control.setAttribute('aria-current', 'step');
      else control.removeAttribute('aria-current');
    }
    renderers[stage]?.();
    $(stage === 'scan' ? 'stage-scan' : `${stage}-title`).focus();
  }

  document.querySelectorAll('[data-stage]').forEach((button) => {
    button.addEventListener('click', () => go(button.dataset.stage));
  });

  function currentReason(fallback) {
    if (primaryState === 'idle') return '코드 검사에서 먼저 검사를 시작해 주세요.';
    if (primaryState === 'running') return '코드 검사 응답을 기다리고 있어요.';
    if (primaryState === 'failed') return '코드 검사가 실패했어요. 검사 단계에서 원인과 가능한 조치를 확인해 주세요.';
    if (primaryState === 'sample') return '예시 응답이에요. 실제 검사로 돌아가 주세요.';
    if (primaryState === 'not_applicable') return '실행된 규칙이 없어요. 검사 범위와 미적용 이유를 확인해 주세요.';
    return fallback;
  }

  function renderPreview() {
    const preview = run?.workflow?.preview;
    const panel = body('preview');
    panel.replaceChildren();
    if (primaryState === 'partial') panel.append(paragraph('일부 검사만 완료됐어요. 확인 가능한 화면 근거만 표시합니다.'));
    if (preview?.status !== 'ready') {
      panel.append(paragraph(preview?.status === 'expired'
        ? '화면 이미지가 만료됐어요. 원본을 다시 검사하면 새 이미지를 확인할 수 있어요.'
        : preview?.status === 'failed'
        ? '화면 미리보기를 만들지 못했어요. 코드 검사 결과는 검사 단계에서 확인할 수 있어요.'
        : currentReason('이 실행의 화면 이미지가 아직 연결되지 않았어요. 브라우저 검사에서 실제 이미지와 위치를 받아야 문제를 화면에 표시할 수 있어요.')),
      minorButton('코드 검사로 이동', () => go('scan')));
      return;
    }

    const detail = el('section', { class: 'marker-detail', 'aria-labelledby': 'marker-title' },
      el('h3', { id: 'marker-title', tabindex: '-1' }, '화면에서 표시를 선택하세요'));
    const findings = run.findings;
    const image = el('img', {
      alt: '브라우저가 관측한 검사 대상 화면', width: preview.width,
      height: preview.height,
    });
    const visual = el('div', { class: 'evidence-image' }, image);
    const imageNotice = statusRegion();
    imageNotice.textContent = '화면 이미지를 불러오고 있어요.';
    const figure = el('figure', {}, visual, imageNotice, el('figcaption', {}, `원본 이미지 ${preview.width} × ${preview.height} px`));
    panel.append(figure, detail, minorButton('코드 문제 목록 보기', () => go('scan')));
    image.addEventListener('error', () => {
      visual.hidden = true;
      detail.hidden = true;
      imageNotice.textContent = '화면 이미지를 열지 못했어요. 코드 문제 목록에서 발견 항목을 확인할 수 있어요.';
    });
    image.addEventListener('load', () => {
      if (image.naturalWidth !== preview.width || image.naturalHeight !== preview.height) {
        detail.hidden = true;
        imageNotice.textContent = '이미지 크기가 좌표 기준과 달라 화면 표시를 생략했어요.';
        return;
      }
      imageNotice.textContent = preview.markers.length ? '' : '확인된 화면 좌표가 없어요. 발견 항목은 코드 문제 목록에서 확인할 수 있어요.';
      for (const [index, marker] of preview.markers.entries()) {
        const finding = findings.find((item) => item.findingId === marker.findingId);
        if (!finding) continue;
        const button = minorButton('!', () => {
          const callout = el('section', { class: 'image-annotation', role: 'status', 'aria-label': `화면 문제 ${index + 1} 설명` },
            el('button', { type: 'button', class: 'annotation-close', 'aria-label': '설명 닫기' }, '×'),
            el('h3', {}, `문제 ${index + 1} · ${finding.ruleId}`),
            el('p', {}, finding.explanation || '쉬운 설명을 받지 못했어요.'),
            el('p', {}, `사용자 영향 · ${finding.impact || '사용자 영향이 확인되지 않았어요.'}`),
            el('p', {}, `고치는 법 · ${finding.action || '수정 안내를 받지 못했어요.'}`),
            el('p', {}, `코드 위치 · ${locationText(finding.location)}`),
            el('p', { class: 'small' }, `문제 ID · ${finding.findingId}`),
            minorButton('코드 문제도 보기', () => {
              go('scan');
              [...$('result').querySelectorAll('[data-finding-id]')]
                .find((row) => row.dataset.findingId === finding.findingId)?.focus();
            }));
          visual.querySelector('.image-annotation')?.remove();
          visual.append(callout);
          callout.querySelector('.annotation-close').addEventListener('click', () => {
            callout.remove();
            button.focus();
          });
          detail.replaceChildren(
            el('h3', { id: 'marker-title', tabindex: '-1' }, `문제 ${index + 1} · ${finding.ruleId}`),
            el('p', {}, finding.explanation || '쉬운 설명을 받지 못했어요.'),
            el('p', {}, `사용자 영향 · ${finding.impact || '사용자 영향이 확인되지 않았어요.'}`),
            el('p', {}, `고치는 법 · ${finding.action || '수정 안내를 받지 못했어요.'}`));
          detail.querySelector('h3').focus();
        }, { class: 'evidence-marker', 'aria-label': `화면 문제 ${index + 1} · ${finding.ruleId}` });
        button.style.left = `${marker.x / preview.width * 100}%`;
        button.style.top = `${marker.y / preview.height * 100}%`;
        visual.append(button);
      }
    }, { once: true });
    // A same-origin response must serve a raster image; redirects are rejected.
    void fetch(preview.imageUrl, { cache: 'no-store', mode: 'same-origin', redirect: 'error' })
      .then(async (response) => {
        const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (!response.ok || !['image/png', 'image/jpeg', 'image/webp'].includes(type)) {
          throw new Error('Image unavailable');
        }
        const blob = await response.blob();
        if (!image.isConnected) return;
        const url = URL.createObjectURL(blob);
        const release = () => URL.revokeObjectURL(url);
        image.addEventListener('load', release, { once: true });
        image.addEventListener('error', release, { once: true });
        image.src = url;
      })
      .catch(() => image.dispatchEvent(new Event('error')));

  }

  function featureList() {
    return el('ul', { class: 'workflow-list' }, features.map((feature) => {
      const source = feature.source === 'observed'
        ? (feature.modified ? '자동 관측 · 사용자 수정' : '자동 관측') : '사용자 추가';
      return el('li', {},
        el('div', {}, el('strong', {}, feature.label), el('p', { class: 'muted small' },
          `${featureTypes[feature.type]} · ${source}${feature.excluded ? ' · 제외됨' : ''}`)),
        el('div', { class: 'workflow-actions' },
          minorButton('수정', () => { if (!live.busy()) openFeatureEditor(feature); }, { 'aria-label': `${feature.label} 수정` }),
          minorButton(feature.excluded ? '다시 포함' : '제외', () => {
            if (live.busy()) return;
            feature.excluded = !feature.excluded;
            edited = true;
            renderFeatures();
            document.getElementById(`feature-toggle-${features.indexOf(feature)}`).focus();
          }, { id: `feature-toggle-${features.indexOf(feature)}`, 'aria-label': `${feature.label} ${feature.excluded ? '다시 포함' : '제외'}` })));
    }));
  }

  function openFeatureEditor(feature) {
    const type = $('feature-type');
    const name = $('feature-label');
    const form = $('feature-form');
    form.hidden = false;
    form.onsubmit = (event) => {
      event.preventDefault();
      if (live.busy()) return;
      const label = name.value.trim();
      if (!label) { name.focus(); return; }
      if (feature) Object.assign(feature, { label, type: type.value, modified: true });
      else features.push({ featureId: `local:${crypto.randomUUID()}`, type: type.value, label, source: 'user' });
      edited = true;
      renderFeatures();
      $('feature-add').focus();
    };
    name.value = feature?.label || '';
    type.value = feature?.type || 'button';
    name.focus();
  }

  function renderFeatures() {
    const panel = body('features');
    const observed = run?.workflow?.features?.length;
    const serverControls = live.featureControls(features, edited);
    const status = statusRegion();
    status.textContent = edited ? '아직 확인하지 않은 변경이 있어요.' : scopeChanged
      ? '이 탭에 보완 목록을 담았어요. 재검사 API 연결이 필요해요.' : '';
    const form = el('form', { id: 'feature-form', class: 'feature-form', hidden: '' },
      el('label', {}, '유형', el('select', { id: 'feature-type' },
        Object.entries(featureTypes).map(([value, label]) => el('option', { value }, label)))),
      el('label', {}, '기능 이름 또는 경로', el('input', { id: 'feature-label', maxlength: 160, required: '' })),
      el('button', { type: 'submit', class: 'secondary' }, '항목 저장'),
      minorButton('취소', () => { form.hidden = true; $('feature-add').focus(); }));
    panel.replaceChildren(...[
      paragraph(observed ? '브라우저에서 관측한 항목을 확인하고 빠진 기능을 추가하세요.'
        : '자동 관측 목록을 아직 받지 못했어요. 확인하고 싶은 버튼·입력칸·화면·라우트를 직접 추가할 수 있어요.'),
      serverControls ? paragraph('저장된 목록 버전 ' + run.workflow.featureListVersion) : null,
      featureList(),
      el('div', { class: 'workflow-actions' },
        minorButton('기능 추가', () => { if (!live.busy()) openFeatureEditor(); }, { id: 'feature-add' }),
        serverControls || minorButton('보완 내용 확인', () => {
          if (edited) {
            savedFeatures = features.map((feature) => ({ ...feature }));
            edited = false;
            scopeChanged = true;
          }
          status.textContent = scopeChanged
            ? '현재 탭에 보완 목록을 담았어요. 재검사 API 연결이 필요해요.'
            : '저장할 변경이 없어요.';
        })), form, status, live.feedback()].filter(Boolean));
  }

  function renderReview() {
    const panel = body('review');
    if (live.connected()) {
      panel.replaceChildren(...live.review(features, edited).filter(Boolean), minorButton('코드 검사로 이동', () => go('scan')), live.feedback());
      return;
    }
    const { correction, verification } = run?.workflow || {};
    const states = new Map(verification?.map((entry) => [entry.featureId, entry.status]));
    const status = statusRegion();
    const proposal = correction && el('section', {},
      el('h3', {}, '수정안 변경점'),
      el('pre', {}, correction.diff),
      minorButton(approvedProposalId === correction.proposalId ? '적용 선택 취소' : '이 수정본 선택', () => {
        approvedProposalId = approvedProposalId === correction.proposalId ? null : correction.proposalId;
        renderReview();
        $('choose-proposal').focus();
      }, { id: 'choose-proposal' }),
      paragraph(approvedProposalId === correction.proposalId
        ? '수정본을 선택했어요. 변경 적용은 서버 연결이 필요해요.'
        : '변경점을 확인한 뒤 수정본을 선택할 수 있어요.'));
    panel.replaceChildren(
      proposal || paragraph(currentReason('수정안 API 연결을 기다리고 있어요. 서버가 보내는 실제 변경점을 확인한 뒤 수정본을 선택할 수 있어요.')),
      el('h3', {}, '핵심 기능 재검사'),
      paragraph(edited ? '보완한 기능 목록을 먼저 확인해 주세요.' : scopeChanged
        ? '보완한 기능 목록으로 재검사를 실행한 근거가 아직 없어요.'
        : verification ? '서버가 확인한 전후 판정을 표시합니다.' : '비교 결과가 아직 없어요. 확인하지 못한 기능은 미확인으로 표시합니다.'),
      el('ul', { class: 'workflow-list' }, (edited ? features : savedFeatures)
        .filter((item) => !item.excluded)
        .map((item) => el('li', {},
          el('strong', {}, item.label),
          el('span', {}, comparisons[scopeChanged || edited ? 'unknown' : states.get(item.featureId)] || comparisons.unknown)))),
      minorButton('재검사 상태 확인', () => {
        status.textContent = '전후 검사 API가 아직 연결되지 않았어요. 검사 단계에서 수정 코드를 직접 검사할 수 있어요.';
      }),
      minorButton('코드 검사로 이동', () => go('scan')), status);
  }

  async function download(artifact, type, status, control) {
    control.disabled = true;
    status.textContent = '파일을 불러오는 중이에요.';
    let message;
    let retry = false;
    try {
      const response = await fetch(artifact.url, { cache: 'no-store', mode: 'same-origin', redirect: 'error' });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        const info = errorInfo(body?.error?.code, response.status);
        retry = response.status !== 410 && info.retry;
        if (response.status === 410) artifact.status = 'expired';
        message = response.status === 410 ? artifactStates.expired : info.message;
        return;
      }
      const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (mime !== (type === 'zip' ? 'application/zip' : 'application/pdf')) {
        message = '서버가 요청한 파일 형식을 보내지 않았어요.';
        return;
      }
      const blob = await response.blob();
      if (!blob.size) { message = '서버가 빈 파일을 보냈어요.'; return; }
      const url = URL.createObjectURL(blob);
      const link = el('a', { href: url, download: `vibeguard.${type}` });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      message = '다운로드를 시작했어요.';
      retry = true;
    } catch {
      message = errorInfo('CONNECTION_FAILED').message;
      retry = true;
    } finally {
      status.textContent = message;
      control.disabled = !retry;
    }
  }

  function renderDelivery() {
    const content = Object.entries(artifactLabels).map(([type, label]) => {
      const artifact = live.artifact(type);
      const status = statusRegion();
      const expired = artifact?.status === 'expired' || (type !== 'pr' && artifact?.expiresAt && Date.parse(artifact.expiresAt) <= Date.now());
      const canOpen = !expired && artifact?.status === 'ready' && artifact.url && run?.status === 'completed';
      const reason = currentReason(type === 'pr' ? '저장소 권한과 변경점 확인을 서버와 연결해야 PR을 만들 수 있어요.'
        : '서버에서 생성한 파일이 아직 없어요. 검사와 적용 상태가 확인되면 받을 수 있어요.');
      status.textContent = canOpen
        ? (type === 'pr' ? '서버가 생성한 PR이 있어요.' : '다운로드할 수 있어요.')
        : expired ? artifactStates.expired : artifact?.errorCode ? errorInfo(artifact.errorCode).message : artifactStates[artifact?.status] || reason;

      const inspect = (event) => {
        if (canOpen && (!artifact.expiresAt || Date.parse(artifact.expiresAt) > Date.now())) { void download(artifact, type, status, event.currentTarget); return; }
        status.textContent = expired ? artifactStates.expired : artifact?.errorCode ? errorInfo(artifact.errorCode).message : artifactStates[artifact?.status] || reason;
        status.tabIndex = -1;
        status.focus();
      };
      return el('li', {}, el('div', {}, el('h3', {}, label), status),
        canOpen && type === 'pr'
          ? el('a', { href: artifact.url, class: 'workflow-link' }, '생성된 PR 열기')
          : minorButton(canOpen ? `${label} 다운로드` : `${label} 상태 확인`, inspect));
    });
    body('delivery').replaceChildren(el('ul', { class: 'workflow-list' }, content),
      ...live.delivery(edited).filter(Boolean), minorButton('수정·재검사로 이동', () => go('review')), live.feedback());
  }

  return {
    isBusy: live.busy,
    async restore() {
      const id = new URL(location.href).searchParams.get('scanRunId');
      if (!isRunId(id)) return;
      try {
        const record = await loadRecord(id);
        if (primaryState !== 'idle' || run) return;
        this.setRun(record, record.status);
        renderRun(record);
      } catch (error) {
        if (primaryState !== 'idle' || run) return;
        $('result').replaceChildren(el('h2', {}, '검사 기록을 불러오지 못했어요'), paragraph(requestMessage(error)));
      }
    },
    setRun(nextRun, state, code = null) {
      run = nextRun;
      primaryState = state;
      live.reset(nextRun, code);
      if (state !== 'running') remember(nextRun?.stored && isRunId(nextRun.runId) ? nextRun.runId : null);
      const userFeatures = nextRun?.stored ? [] : features.filter((feature) => feature.source === 'user');
      features = [...(nextRun?.workflow?.features || []).map((feature) => ({ ...feature })), ...userFeatures];
      savedFeatures = features.map((feature) => ({ ...feature }));
      edited = false;
      scopeChanged = userFeatures.length > 0;
      approvedProposalId = null;
      renderers[activeStage]?.();
    },
  };
}
