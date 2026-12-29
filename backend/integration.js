import { inspect } from './inspection.js';
import { inspectWithAi } from './ai-inspection.js';
import { proposeCorrection, applyCorrection } from './correction.js';
import { zipCode, reportPdf, createGithubPr } from './delivery.js';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';

const IMAGE_TTL_MS = 15 * 60 * 1000;

// Team-owned modules are loaded only when the local persistence configuration is present.
// Until their PRs land, the existing stateless inspection API remains runnable.
export async function createIntegration({ dbPath = process.env.VG_DB_PATH, previewRunner, now = () => new Date() } = {}) {
  if (!dbPath) return null;
  const [{ openStore }, { previewCode, compareFeatures }] = await Promise.all([
    import('../db/store.js'), import('../preview/preview.js'),
  ]);
  const store = openStore({ path: dbPath, now });
  store.recoverInterrupted();
  const retentionTimer = setInterval(() => clearRuns(store.sweepExpiredRuns(now())), 60000);
  retentionTimer.unref();
  const images = new Map();
  const artifacts = new Map();
  const proposals = new Map();
  const observations = new Map();
  const inputKeys = new Map();
  function clearRuns(ids) {
    const removed = new Set(ids);
    for (const id of removed) { images.delete(id); observations.delete(id); inputKeys.delete(id); }
    for (const [id, item] of artifacts) if (removed.has(item.scanRunId)) artifacts.delete(id);
    for (const [id, item] of proposals) if (removed.has(item.scanRunId)) proposals.delete(id);
  }
  clearRuns(store.sweepExpiredRuns(now()));
  const bindingKey = randomBytes(32);
  const fingerprint = code => createHmac('sha256', bindingKey).update(code).digest('hex');
  let activePreviews = 0;
  const waiting = [];
  const savePreview = (id, seen) => {
    observations.set(id, seen);
    setTimeout(() => observations.delete(id), IMAGE_TTL_MS).unref();
    if (!seen.image) return;
    images.set(id, { data: seen.image, expiresAt: Date.now() + IMAGE_TTL_MS });
    const timer = setTimeout(() => images.delete(id), IMAGE_TTL_MS);
    timer.unref();
  };
  const imageUrl = (id) => `/api/previews/${id}.png`;
  const preview = async ({ code, scanRunId, findings }) => {
    if (activePreviews >= 3) await new Promise(resolve => waiting.push(resolve));
    activePreviews++;
    try {
      const seen = await (previewRunner || previewCode)({ code, scanRunId, findings, imageUrl: imageUrl(scanRunId) });
      // The current DB adapter only marks preview.status === 'failed' as a failed part.
      // Keep the captured image, but mark incomplete observation as a failed part so
      // the overall run cannot be stored as fully completed.
      return seen;
    }
    finally { activePreviews--; waiting.shift()?.(); }
  };
  const run = async (code, ai, links = {}, compareEdit = true) => {
    const id = randomUUID();
    store.startRun({ scanRunId: id, code, previousScanRunId: links.previousScanRunId, retryOfScanRunId: links.retryOfScanRunId });
    store.markRunning(id);
    try {
      const result = await (ai ? inspectWithAi(code) : inspect(code));
      const priorId = result.inspectionId;
      result.inspectionId = id;
      result.findings.forEach(f => { f.findingId = f.findingId.replace(priorId, id); });
      const seen = await preview({ code, scanRunId: id, findings: result.findings });
      savePreview(id, seen);
      const skipped = ['NOT_HTML', 'EMPTY_INPUT', 'INPUT_TOO_LARGE'].includes(seen.reason);
      const parts = [{ kind: 'rules', status: 'succeeded' }, ...(result.parts || []),
        { kind: 'preview', status: skipped ? 'skipped' : ['partial','failed'].includes(seen.status) ? 'failed' : 'succeeded', reason: seen.reason || (seen.status === 'partial' ? 'OBSERVATION_INCOMPLETE' : undefined) }];
      const response = { ...result, status: parts.some(p => p.status === 'failed') ? 'partial' : 'completed',
        findings: [...result.findings, ...(seen.findings || [])],
        appliedRules: [...result.appliedRules, ...(seen.appliedRules || [])],
        skippedRules: [...result.skippedRules, ...(seen.skippedRules || [])], parts,
        workflow: { ...seen.workflow, featureListVersion: seen.status === 'failed' ? null : 1 }, stored: true };
      store.finishRun(id, { ...response, preview: seen.workflow.preview,
        features: seen.status === 'failed' ? undefined : seen.workflow.features,
        markers: [...(seen.workflow.preview.markers || []), ...(seen.unplaced || [])] });
      if (compareEdit && links.previousScanRunId) {
        const before = store.getRun(links.previousScanRunId);
        if (before.workflow.featureListVersion) {
          const comparison = compareFeatures(observations.get(links.previousScanRunId), seen, before.workflow.features.filter(f => !f.excluded && f.source === 'user'));
          const enabled = new Set(before.workflow.features.filter(f => !f.excluded).map(f => f.featureId));
          comparison.features = comparison.features.filter(f => enabled.has(f.featureId));
          store.saveVerification(id, { ...comparison, listVersion: before.workflow.featureListVersion });
          response.workflow.verification = store.getRun(id).workflow.verification;
          response.previousScanRunId = links.previousScanRunId;
          response.workflow.comparedFeatures = before.workflow.features;
        }
      }
      inputKeys.set(id, fingerprint(code));
      setTimeout(() => inputKeys.delete(id), IMAGE_TTL_MS).unref();
      return response;
    } catch (error) {
      try { store.finishRun(id, { status: 'failed', errorCode: error.code || 'INSPECTION_FAILED' }); } catch { /* Original failure remains primary. */ }
      error.inspectionId = id;
      throw error;
    }
  };
  const getImage = (id) => {
    const entry = images.get(id);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) { images.delete(id); return null; }
    return entry.data;
  };
  return {
    propose: (input) => {
      if (inputKeys.get(input.scanRunId) !== fingerprint(input.code)) throw Object.assign(Error('INPUT_RUN_MISMATCH'), { code: 'INPUT_RUN_MISMATCH' });
      const record = store.getRun(input.scanRunId);
      const p = proposeCorrection(input.code);
      const corrected = applyCorrection(input.code, p.proposalToken, true);
      const proposalId = store.saveCorrection({ scanRunId: input.scanRunId,
        findingIds: record.findings.filter(f => f.ruleId === 'A01').map(f => f.findingId), correctedCode: corrected.correctedCode });
      proposals.set(proposalId, { scanRunId: input.scanRunId, token: p.proposalToken });
      setTimeout(() => proposals.delete(proposalId), 600000).unref();
      return { ...p, proposalId, scanRunId: input.scanRunId };
    },
    apply: async (input) => {
      const proposal = proposals.get(input.proposalId);
      if (!proposal) throw Object.assign(Error('PROPOSAL_EXPIRED'), { code: 'PROPOSAL_EXPIRED' });
      if (input.approved !== true) {
        store.decideCorrection(input.proposalId, 'rejected'); proposals.delete(input.proposalId);
        return { status: 'rejected' };
      }
      const correction = applyCorrection(input.code, proposal.token, true);
      store.decideCorrection(input.proposalId, 'applied');
      const result = await run(correction.correctedCode, false, { previousScanRunId: proposal.scanRunId }, false);
      store.linkRecheck(input.proposalId, result.inspectionId);
      const before = store.getRun(proposal.scanRunId);
      const afterObservation = observations.get(result.inspectionId);
      const comparison = afterObservation ? compareFeatures(observations.get(proposal.scanRunId), afterObservation,
        before.workflow.features.filter(f => !f.excluded && f.source === 'user')) : { performed: false, reason: 'AFTER_PREVIEW_FAILED', features: [] };
      comparison.features = comparison.features.filter(f => before.workflow.features.some(a => a.featureId === f.featureId && !a.excluded));
      const matches = before.findings.flatMap(f => {
        const same = result.findings.find(a => a.ruleId === f.ruleId && a.location?.line === f.location?.line);
        return same ? [{ previousFindingId: f.findingId, findingId: same.findingId }] : [];
      });
      store.saveVerification(result.inspectionId, { listVersion: before.workflow.featureListVersion,
        ...comparison, findings: matches });
      proposal.recheckId = result.inspectionId;
      proposal.verified = result.status === 'completed' && comparison.performed &&
        !comparison.features.some(f => f.status === 'removed' || (f.status === 'unknown' && !['RISKY_ACTION', 'FORM_SUBMIT', 'EXTERNAL_LINK', 'NEW_WINDOW'].includes(f.reason)));
      return { ...result, correctedCode: correction.correctedCode, verification: comparison };
    },
    createArtifact: async (input) => {
      const proposal = proposals.get(input.proposalId);
      const plainReport = input.type === 'pdf' && input.scanRunId && !input.proposalId;
      if (!plainReport && !proposal?.verified) throw Object.assign(Error('VERIFICATION_REQUIRED'), { code: 'VERIFICATION_REQUIRED' });
      const originId = plainReport ? input.scanRunId : proposal.scanRunId;
      const current = store.getRun(originId);
      if (!plainReport && current.workflow.featureListVersion !== current.workflow.verification?.featureListVersion) {
        throw Object.assign(Error('FEATURE_LIST_CHANGED'), { code: 'FEATURE_LIST_CHANGED' });
      }
      const correction = plainReport ? null : applyCorrection(input.code, proposal.token, true);
      const id = store.createArtifact({ scanRunId: originId, type: input.type,
        proposalId: input.proposalId, userConfirmed: input.approved });
      store.startArtifact(id);
      try {
        if (input.type === 'pr') {
          const url = await createGithubPr({ ...input, code: correction.correctedCode });
          store.finishArtifact(id, { prUrl: url }); return { artifactId: id, url };
        }
        if (!['zip', 'pdf'].includes(input.type)) throw Object.assign(Error('INVALID_ARTIFACT_TYPE'), { code: 'INVALID_ARTIFACT_TYPE' });
        const data = input.type === 'zip' ? await zipCode(correction.correctedCode) : await reportPdf(current);
        artifacts.set(id, { data, type: input.type, scanRunId: originId });
        setTimeout(() => artifacts.delete(id), 3600000).unref();
        store.finishArtifact(id, { byteSize: data.length, ttlMs: 3600000 });
        return store.openArtifact(id);
      } catch (error) { store.failArtifact(id, error.code || 'ARTIFACT_FAILED'); throw error; }
    },
    getArtifact: (id) => { store.openArtifact(id); return artifacts.get(id); },
    deleteRun: (id) => {
      if (typeof store.deleteRun !== 'function') throw Object.assign(Error('RETENTION_STORE_NOT_READY'), { code: 'RETENTION_STORE_NOT_READY' });
      const result = store.deleteRun(id);
      clearRuns(result);
      return result;
    },
    run,
    getRun: (id) => { clearRuns(store.sweepExpiredRuns(now())); return store.getRun(id, { imageUrl: getImage(id) ? imageUrl(id) : null }); },
    saveFeatures: (id, payload) => store.saveFeatures(id, payload),
    getImage,
    close: () => { clearInterval(retentionTimer); inputKeys.clear(); images.clear(); artifacts.clear(); proposals.clear(); observations.clear(); store.close(); },
  };
}
