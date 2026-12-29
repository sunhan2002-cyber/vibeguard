// 검사 기록 저장소. 원본 코드는 지문·크기·줄 수를 계산하는 데만 쓰고 저장하지 않는다(D3).
// 받은 객체를 통째로 저장하지 않고 아래에서 고른 필드만 옮긴다. 그래서 설명 문구, 코드 조각, 화면 글자가
// 응답에 섞여 들어와도 DB에는 남지 않는다.
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { makePrivacy } from './privacy.js';

const MIGRATIONS = new URL('./migrations/', import.meta.url);
const CODE = /^[A-Za-z][A-Za-z0-9_]{1,49}$/;
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/;
const USER_FEATURE_ID = /^local:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export class StoreError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'StoreError';
    this.code = code;
  }
}
const fail = (code, detail) => { throw new StoreError(code, detail); };
const need = (condition, code, detail) => { if (!condition) fail(code, detail); };
// 자유로운 문장이 이유 칸으로 들어와 코드나 화면 글자를 남기지 않도록 짧은 코드만 받는다.
const reasonCode = (value) => {
  if (value == null) return null;
  need(CODE.test(value), 'INVALID_REASON_CODE');
  return value;
};

function migrate(db) {
  const files = readdirSync(MIGRATIONS).filter((name) => /^\d+_.*\.sql$/.test(name)).sort();
  const current = db.prepare('PRAGMA user_version').get().user_version;
  need(current <= files.length, 'DATABASE_TOO_NEW');
  files.slice(current).forEach((name, index) => {
    db.exec(`BEGIN IMMEDIATE;\n${readFileSync(new URL(name, MIGRATIONS), 'utf8')}\nPRAGMA user_version = ${current + index + 1};\nCOMMIT;`);
  });
}

export function openStore({
  path, key = process.env.VG_FINGERPRINT_KEY, keyId = process.env.VG_FINGERPRINT_KEY_ID, now = () => new Date(),
}) {
  const { fingerprint, mask } = makePrivacy({ key, keyId });
  const db = new DatabaseSync(path);
  // secure_delete: 지운 행의 내용이 DB 파일의 빈 공간에 남지 않게 한다.
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
  migrate(db);

  const statements = new Map();
  const sql = (text) => {
    if (!statements.has(text)) statements.set(text, db.prepare(text));
    return statements.get(text);
  };
  const one = (text, ...values) => sql(text).get(...values);
  const all = (text, ...values) => sql(text).all(...values);
  const run = (text, ...values) => sql(text).run(...values).changes;
  const insert = (table, row) => {
    const names = Object.keys(row);
    run(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
      ...Object.values(row).map((value) => (typeof value === 'boolean' ? Number(value) : value ?? null)));
  };
  // 한 요청의 기록은 모두 남거나 하나도 남지 않는다.
  const atomic = (work) => (...args) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = work(...args);
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  const time = () => now().toISOString();
  const runRow = (id) => one('SELECT * FROM scan_run WHERE scan_run_id = ?', id) || fail('SCAN_RUN_NOT_FOUND');
  const latestVersion = (id) => one('SELECT MAX(version) AS version FROM feature_list WHERE scan_run_id = ?', id).version;
  const items = (id, version) => all('SELECT * FROM feature_list_item WHERE scan_run_id = ? AND version = ? ORDER BY position', id, version);
  const featureId = (id) => (USER_FEATURE_ID.test(id) ? id : mask(id));

  // ---- 실행 ----
  const startRun = atomic(({ scanRunId, code, previousScanRunId, retryOfScanRunId, rulesetVersion, engineVersion, requestedAt }) => {
    need(typeof scanRunId === 'string' && /^[\w-]{8,64}$/.test(scanRunId), 'INVALID_SCAN_RUN_ID');
    const input = fingerprint(code);
    let previous = previousScanRunId ?? null;
    if (retryOfScanRunId) {
      const failed = runRow(retryOfScanRunId);
      need(['failed', 'partial'].includes(failed.status), 'RETRY_NOT_ALLOWED', failed.status);
      // 원본을 저장하지 않으므로 사용자가 같은 코드를 다시 보내야 한다. 지문으로 같은 코드인지 확인한다.
      need(failed.input_fingerprint === input, 'RETRY_INPUT_CHANGED');
      need(!previous || previous === failed.previous_scan_run_id, 'RETRY_PREVIOUS_MISMATCH');
      previous = failed.previous_scan_run_id;
    }
    if (previous) need(['completed', 'partial'].includes(runRow(previous).status), 'PREVIOUS_RUN_NOT_FINISHED');
    insert('scan_run', {
      scan_run_id: scanRunId, previous_scan_run_id: previous, retry_of_scan_run_id: retryOfScanRunId, status: 'pending',
      input_size_bytes: Buffer.byteLength(code), input_line_count: code.split(/\r\n?|\n/).length, input_fingerprint: input,
      ruleset_version: rulesetVersion, engine_version: engineVersion, requested_at: requestedAt || time(),
    });
  });

  // 조건이 맞을 때만 한 번에 바꾼다. 두 요청이 동시에 와도 한쪽만 성공한다.
  const moveRun = (id, from, to, { errorCode = null, finished = false } = {}) => {
    const changed = run(`UPDATE scan_run SET status = ?, error_code = ?, finished_at = ? WHERE scan_run_id = ? AND status IN (${from.map((item) => `'${item}'`).join(', ')})`,
      to, errorCode, finished ? time() : null, id);
    if (!changed) fail('INVALID_TRANSITION', `${runRow(id).status} → ${to}`);
  };
  const markRunning = (id) => moveRun(id, ['pending'], 'running');

  function savePreview(id, preview, markers, known) {
    const ready = preview.status === 'ready';
    insert('scan_preview', {
      scan_run_id: id, status: preview.status, reason: ready ? null : reasonCode(preview.reason || preview.errorCode),
      image_width: ready ? preview.width : null, image_height: ready ? preview.height : null,
      viewport_width: ready ? preview.viewport.width : null, viewport_height: ready ? preview.viewport.height : null,
      pixel_ratio: ready ? preview.viewport.deviceScaleFactor : null,
    });
    for (const marker of markers) {
      need(known.has(marker.findingId), 'MARKER_FINDING_MISMATCH');
      const placed = marker.evidence !== 'unavailable';
      if (placed) need(ready && marker.x < preview.width && marker.y < preview.height, 'MARKER_OUTSIDE_IMAGE');
      const rect = (placed && marker.rect) || {};
      insert('finding_marker', {
        finding_id: marker.findingId, scan_run_id: id, evidence: marker.evidence, reason: placed ? null : reasonCode(marker.reason),
        x: placed ? marker.x : null, y: placed ? marker.y : null,
        rect_x: rect.x, rect_y: rect.y, rect_width: rect.width, rect_height: rect.height,
      });
    }
  }

  function insertFeatures(id, version, rows) {
    insert('feature_list', { scan_run_id: id, version, created_at: time() });
    rows.forEach((row, position) => insert('feature_list_item', { ...row, scan_run_id: id, version, position }));
  }

  const finishRun = atomic((id, {
    status, errorCode, parts = [], appliedRules = [], skippedRules = [], findings = [], preview, markers = [], features,
  }) => {
    need(['completed', 'partial', 'failed'].includes(status), 'INVALID_TRANSITION', status);
    const count = (wanted) => parts.filter((part) => part.status === wanted).length;
    // 실패한 구간이 있는데 완료로, 성공한 구간이 없는데 일부 완료로 남기지 않는다.
    if (status === 'completed') need(count('succeeded') && !count('failed'), 'STATUS_CONTRADICTS_PARTS');
    if (status === 'partial') need(count('succeeded') && count('failed'), 'STATUS_CONTRADICTS_PARTS');
    if (status === 'failed') need(!findings.length && !preview && !features && !appliedRules.length, 'FAILED_RUN_HAS_RESULTS');
    moveRun(id, status === 'failed' ? ['pending', 'running'] : ['running'], status,
      { errorCode: status === 'failed' ? reasonCode(errorCode) : null, finished: true });

    for (const part of parts) {
      insert('scan_part', {
        scan_run_id: id, kind: part.kind, part_no: part.partNo ?? 1, status: part.status, reason: reasonCode(part.reason),
        line_start: part.lineStart, line_end: part.lineEnd, attempts: part.attempts ?? 1,
      });
    }
    for (const ruleId of appliedRules) insert('scan_run_rule', { scan_run_id: id, rule_id: ruleId, outcome: 'executed' });
    for (const { ruleId, reason } of skippedRules) {
      insert('scan_run_rule', { scan_run_id: id, rule_id: ruleId, outcome: 'skipped', skip_reason: mask(reason).slice(0, 200) });
    }
    for (const finding of findings) {
      need(String(finding.findingId).startsWith(`${id}:`), 'FINDING_RUN_MISMATCH');
      insert('finding', {
        finding_id: finding.findingId, scan_run_id: id, rule_id: finding.ruleId, severity: finding.severity,
        source: finding.source || (finding.ruleId.startsWith('AI') ? 'ai' : 'rule'),
        line_start: finding.location?.line, line_end: finding.location?.line, column_start: finding.location?.column,
      });
    }
    if (preview) savePreview(id, preview, markers, new Set(findings.map((item) => item.findingId)));
    if (features) {
      insertFeatures(id, 1, features.map((item) => ({
        feature_id: featureId(item.featureId), type: item.type, label: mask(item.label).slice(0, 160), source: 'observed',
        modified: false, excluded: false, check_status: item.status, check_reason: reasonCode(item.reason),
      })));
    }
  });

  // ---- 핵심 기능 목록 ----
  const saveFeatures = atomic((id, { baseVersion, features }) => {
    runRow(id);
    const version = latestVersion(id);
    need(version, 'FEATURE_LIST_NOT_FOUND');
    // 다른 창에서 먼저 저장했다면 덮어쓰지 않고 알려 준다.
    need(baseVersion === version, 'FEATURE_LIST_CHANGED', `현재 버전 ${version}`);
    const observed = new Map(items(id, 1).map((item) => [item.feature_id, item]));
    const rows = features.map((item) => {
      const feature_id = featureId(item.featureId);
      const label = mask(item.label.trim()).slice(0, 160);
      need(label, 'EMPTY_FEATURE_LABEL');
      const origin = observed.get(feature_id);
      observed.delete(feature_id);
      need(origin || USER_FEATURE_ID.test(feature_id), 'UNKNOWN_FEATURE');
      return {
        feature_id, type: item.type, label, source: origin ? 'observed' : 'user',
        modified: Boolean(origin) && (origin.label !== label || origin.type !== item.type), excluded: Boolean(item.excluded),
        check_status: origin?.check_status, check_reason: origin?.check_reason,
      };
    });
    // 관측한 기능은 지우는 대신 excluded로 남긴다. 조용히 빠지면 사라진 기능을 놓친다.
    need(!observed.size, 'OBSERVED_FEATURE_MISSING', `${observed.size}개`);
    insertFeatures(id, version + 1, rows);
    return version + 1;
  });

  // ---- 수정안 ----
  const saveCorrection = atomic(({ scanRunId, findingIds, correctedCode }) => {
    const origin = runRow(scanRunId);
    need(origin.status === 'completed' || origin.status === 'partial', 'SCAN_NOT_FINISHED');
    const result = fingerprint(correctedCode);
    need(result !== origin.input_fingerprint, 'CORRECTION_HAS_NO_CHANGE');
    need(findingIds.length, 'CORRECTION_HAS_NO_FINDING');
    const proposalId = randomUUID();
    insert('correction', { proposal_id: proposalId, scan_run_id: scanRunId, status: 'proposed', result_fingerprint: result, created_at: time() });
    for (const finding of findingIds) insert('correction_finding', { proposal_id: proposalId, finding_id: finding, scan_run_id: scanRunId });
    return proposalId;
  });
  const proposalRow = (id) => one('SELECT * FROM correction WHERE proposal_id = ?', id) || fail('PROPOSAL_NOT_FOUND');
  const decideCorrection = atomic((proposalId, decision) => {
    need(decision === 'applied' || decision === 'rejected', 'INVALID_TRANSITION', decision);
    const { status, scan_run_id: scanRunId } = proposalRow(proposalId);
    need(status === 'proposed', 'INVALID_TRANSITION', `${status} → ${decision}`);
    need(decision === 'rejected' || !one("SELECT 1 FROM correction WHERE scan_run_id = ? AND status = 'applied'", scanRunId), 'OTHER_PROPOSAL_APPLIED');
    run('UPDATE correction SET status = ?, decided_at = ? WHERE proposal_id = ?', decision, time(), proposalId);
  });
  const linkRecheck = atomic((proposalId, recheckId) => {
    const proposal = proposalRow(proposalId);
    const recheck = runRow(recheckId);
    need(proposal.status !== 'rejected', 'PROPOSAL_REJECTED');
    need(recheck.previous_scan_run_id === proposal.scan_run_id, 'RECHECK_RUN_MISMATCH');
    need(recheck.input_fingerprint === proposal.result_fingerprint, 'RECHECK_INPUT_MISMATCH');
    run('UPDATE correction SET recheck_scan_run_id = ? WHERE proposal_id = ?', recheckId, proposalId);
  });

  // ---- 재검사 비교 ----
  const saveVerification = atomic((id, { listVersion, performed, reason, features = [], findings = [] }) => {
    const recheck = runRow(id);
    const previous = recheck.previous_scan_run_id;
    need(previous, 'NOT_A_RECHECK');
    need(['completed', 'partial'].includes(recheck.status), 'SCAN_NOT_FINISHED');
    // 사용자가 목록을 고친 뒤에 예전 목록으로 만든 판정을 저장하지 않는다.
    need(listVersion === latestVersion(previous), 'FEATURE_LIST_CHANGED');
    need(performed || !features.length, 'COMPARISON_NOT_PERFORMED');
    insert('feature_check', { scan_run_id: id, previous_scan_run_id: previous, list_version: listVersion, performed, reason: performed ? null : reasonCode(reason) });

    const results = new Map(features.map((item) => [featureId(item.featureId), item]));
    for (const item of items(previous, listVersion)) {
      const result = results.get(item.feature_id);
      results.delete(item.feature_id);
      if (item.excluded) continue;
      // 결과가 없는 기능은 빠뜨리지 않고 미확인으로 남긴다.
      insert('feature_comparison', {
        scan_run_id: id, previous_scan_run_id: previous, list_version: listVersion, feature_id: item.feature_id,
        status: result?.status ?? 'unknown', reason: reasonCode(result ? result.reason : performed ? 'NOT_COMPARED' : reason),
      });
    }
    need(!results.size, 'UNKNOWN_FEATURE');

    const executed = new Set(all("SELECT rule_id FROM scan_run_rule WHERE scan_run_id = ? AND outcome = 'executed'", id).map((item) => item.rule_id));
    const before = new Map(all('SELECT finding_id, rule_id FROM finding WHERE scan_run_id = ?', previous).map((item) => [item.finding_id, item.rule_id]));
    const after = new Set(all('SELECT finding_id FROM finding WHERE scan_run_id = ?', id).map((item) => item.finding_id));
    const compare = (outcome, previousFindingId, findingId) => insert('finding_comparison', {
      scan_run_id: id, previous_scan_run_id: previous, previous_finding_id: previousFindingId, finding_id: findingId, outcome,
    });
    for (const { previousFindingId, findingId } of findings) {
      need(before.has(previousFindingId) && after.has(findingId), 'FINDING_RUN_MISMATCH');
      compare('remained', previousFindingId, findingId);
      before.delete(previousFindingId);
      after.delete(findingId);
    }
    // 재검사에서 그 규칙을 실행했을 때만 해결로 본다. 실행하지 못했으면 모르는 것이다.
    for (const [finding, rule] of before) compare(executed.has(rule) ? 'resolved' : 'unknown', finding, null);
    for (const finding of after) compare('new', null, finding);
  });

  // ---- 산출물 ----
  const artifactRow = (id) => one('SELECT * FROM artifact WHERE artifact_id = ?', id) || fail('ARTIFACT_NOT_FOUND');
  const createArtifact = atomic(({ scanRunId, type, proposalId = null, userConfirmed = false }) => {
    need(runRow(scanRunId).status === 'completed', 'SCAN_NOT_COMPLETED');
    if (type !== 'pdf') {
      need(proposalId, 'PROPOSAL_REQUIRED');
      const proposal = proposalRow(proposalId);
      need(proposal.scan_run_id === scanRunId, 'PROPOSAL_RUN_MISMATCH');
      need(proposal.status === 'applied', 'PROPOSAL_NOT_APPLIED');
      need(proposal.recheck_scan_run_id && runRow(proposal.recheck_scan_run_id).status === 'completed', 'RECHECK_REQUIRED');
    }
    if (type === 'pr') need(userConfirmed === true, 'USER_CONFIRMATION_REQUIRED');
    const artifactId = randomUUID();
    insert('artifact', {
      artifact_id: artifactId, scan_run_id: scanRunId, proposal_id: type === 'pdf' ? null : proposalId, type, status: 'pending',
      user_confirmed_at: type === 'pr' ? time() : null, created_at: time(),
    });
    return artifactId;
  });
  const moveArtifact = (id, from, to, changes = {}) => {
    const names = Object.keys(changes);
    const changed = run(`UPDATE artifact SET status = ?${names.map((name) => `, ${name} = ?`).join('')} WHERE artifact_id = ? AND status IN (${from.map((item) => `'${item}'`).join(', ')})`,
      to, ...Object.values(changes), id);
    if (!changed) fail('INVALID_TRANSITION', `${artifactRow(id).status} → ${to}`);
  };
  const startArtifact = (id) => moveArtifact(id, ['pending'], 'running');
  const failArtifact = (id, errorCode) => moveArtifact(id, ['pending', 'running'], 'failed', { error_code: reasonCode(errorCode), finished_at: time() });
  function finishArtifact(id, { byteSize, ttlMs, prUrl }) {
    const finished = now();
    if (artifactRow(id).type === 'pr') {
      need(PR_URL.test(prUrl || ''), 'INVALID_PR_URL');
      return moveArtifact(id, ['running'], 'ready', { finished_at: finished.toISOString(), pr_url: prUrl });
    }
    need(Number.isInteger(byteSize) && byteSize > 0, 'EMPTY_ARTIFACT');
    need(Number.isFinite(ttlMs) && ttlMs > 0, 'EXPIRY_REQUIRED');
    return moveArtifact(id, ['running'], 'ready', {
      finished_at: finished.toISOString(), byte_size: byteSize, expires_at: new Date(finished.getTime() + ttlMs).toISOString(),
    });
  }
  // 정리 작업이 아직 돌지 않았어도 만료 시각이 지났으면 만료로 답한다.
  const artifactStatus = (row) => (row.status === 'ready' && row.expires_at && row.expires_at <= time() ? 'expired' : row.status);
  const describeArtifact = (row) => {
    const status = artifactStatus(row);
    return {
      artifactId: row.artifact_id, scanRunId: row.scan_run_id, proposalId: row.proposal_id, type: row.type, status, errorCode: row.error_code,
      expiresAt: row.expires_at, url: status !== 'ready' ? null : row.type === 'pr' ? row.pr_url : `/api/artifacts/${row.artifact_id}`,
    };
  };
  // 내려받기 직전에 부른다. 받을 수 없으면 이유 코드로 던진다.
  function openArtifact(id) {
    const artifact = describeArtifact(artifactRow(id));
    need(artifact.status !== 'expired', 'ARTIFACT_EXPIRED');
    need(artifact.status === 'ready', 'ARTIFACT_NOT_READY', artifact.status);
    return artifact;
  }
  // 기한이 지난 파일과 만들다 실패한 파일을 지운다. removeFile은 파일이 이미 없어도 성공해야 한다.
  // 삭제에 실패한 파일은 file_deleted_at이 비어 있어 다음 정리에서 다시 지운다.
  async function sweepArtifacts(removeFile) {
    run("UPDATE artifact SET status = 'expired' WHERE status = 'ready' AND expires_at <= ?", time());
    const outcome = { deleted: [], failed: [] };
    for (const { artifact_id: id } of all("SELECT artifact_id FROM artifact WHERE status IN ('expired', 'failed') AND type <> 'pr' AND file_deleted_at IS NULL")) {
      try {
        await removeFile(id);
        run('UPDATE artifact SET file_deleted_at = ? WHERE artifact_id = ?', time(), id);
        outcome.deleted.push(id);
      } catch { outcome.failed.push(id); }
    }
    return outcome;
  }
  // 사용자가 기한 전에 지우기를 고른 경우. 바로 만료시키고 파일은 정리 작업이 지운다.
  const discardArtifact = (id) => {
    need(artifactRow(id).type !== 'pr', 'INVALID_TRANSITION');
    moveArtifact(id, ['ready'], 'expired', { expires_at: time() });
  };

  // 서버를 다시 켤 때 한 번 부른다. 꺼지면서 멈춘 작업이 영원히 '진행 중'으로 남지 않게 한다.
  const recoverInterrupted = atomic(() => ({
    runs: run("UPDATE scan_run SET status = 'failed', error_code = 'SERVER_INTERRUPTED', finished_at = ? WHERE status IN ('pending', 'running')", time()),
    artifacts: run("UPDATE artifact SET status = 'failed', error_code = 'SERVER_INTERRUPTED', finished_at = ? WHERE status IN ('pending', 'running')", time()),
  }));

  // Rechecks and retries share one retention period with their original scan.
  const deleteRun = atomic(id => {
    runRow(id);
    const linked = all(`WITH RECURSIVE family(id) AS (
      VALUES (?)
      UNION SELECT r.scan_run_id FROM scan_run r JOIN family f
        ON r.previous_scan_run_id=f.id OR r.retry_of_scan_run_id=f.id
      UNION SELECT r.previous_scan_run_id FROM scan_run r JOIN family f ON r.scan_run_id=f.id WHERE r.previous_scan_run_id IS NOT NULL
      UNION SELECT r.retry_of_scan_run_id FROM scan_run r JOIN family f ON r.scan_run_id=f.id WHERE r.retry_of_scan_run_id IS NOT NULL
    ) SELECT id FROM family`, id).map(row => row.id);
    const ids = JSON.stringify(linked);
    for (const table of ['artifact', 'feature_check', 'correction', 'scan_run']) {
      run(`DELETE FROM ${table} WHERE scan_run_id IN (SELECT value FROM json_each(?))`, ids);
    }
    return linked;
  });
  function sweepExpiredRuns(date = now()) {
    const cutoff = new Date(date.getTime() - 30 * 86400000).toISOString();
    const removed = new Set();
    for (const { id } of all('SELECT scan_run_id AS id FROM scan_run WHERE requested_at <= ?', cutoff)) {
      if (!removed.has(id)) for (const key of deleteRun(id)) removed.add(key);
    }
    return [...removed];
  }

  // ---- 조회 ----
  function describeVerification(id) {
    const check = one('SELECT * FROM feature_check WHERE scan_run_id = ?', id);
    return check && {
      beforeScanRunId: check.previous_scan_run_id, afterScanRunId: id, featureListVersion: check.list_version,
      performed: Boolean(check.performed), reason: check.reason,
      features: all('SELECT feature_id, status, reason FROM feature_comparison WHERE scan_run_id = ? ORDER BY rowid', id)
        .map((item) => ({ featureId: item.feature_id, status: item.status, reason: item.reason })),
      findings: all('SELECT * FROM finding_comparison WHERE scan_run_id = ? ORDER BY comparison_id', id)
        .map((item) => ({ previousFindingId: item.previous_finding_id, findingId: item.finding_id, outcome: item.outcome })),
    };
  }

  // imageUrl: 미리보기 이미지가 서버 메모리에 아직 있을 때만 백엔드가 넘긴다. 없으면 화면에 '만료'로 알린다.
  function getRun(id, { imageUrl = null } = {}) {
    const row = runRow(id);
    const markers = new Map(all('SELECT * FROM finding_marker WHERE scan_run_id = ?', id).map((item) => [item.finding_id, item]));
    const preview = one('SELECT * FROM scan_preview WHERE scan_run_id = ?', id);
    const version = latestVersion(id);
    const correction = one("SELECT * FROM correction WHERE scan_run_id = ? AND status <> 'rejected' ORDER BY status = 'applied' DESC, rowid DESC", id);
    // 수정안의 재검사가 먼저다. 사용자가 직접 고쳐 다시 검사했다면 가장 최근에 비교한 재검사를 쓴다.
    const recheck = correction?.recheck_scan_run_id ??
      one('SELECT scan_run_id FROM feature_check WHERE previous_scan_run_id = ? ORDER BY rowid DESC LIMIT 1', id)?.scan_run_id ?? id;
    const rules = all('SELECT * FROM scan_run_rule WHERE scan_run_id = ? ORDER BY rowid', id);
    return {
      inspectionId: id, scanRunId: id, status: row.status, errorCode: row.error_code,
      previousScanRunId: row.previous_scan_run_id, retryOfScanRunId: row.retry_of_scan_run_id,
      sameInputAsPrevious: row.previous_scan_run_id ? runRow(row.previous_scan_run_id).input_fingerprint === row.input_fingerprint : null,
      requestedAt: row.requested_at, finishedAt: row.finished_at,
      input: { sizeBytes: row.input_size_bytes, lineCount: row.input_line_count },
      parts: all('SELECT * FROM scan_part WHERE scan_run_id = ? ORDER BY rowid', id).map((item) => ({
        kind: item.kind, partNo: item.part_no, status: item.status, reason: item.reason, lineStart: item.line_start, lineEnd: item.line_end, attempts: item.attempts,
      })),
      appliedRules: rules.filter((item) => item.outcome === 'executed').map((item) => item.rule_id),
      skippedRules: rules.filter((item) => item.outcome === 'skipped').map((item) => ({ ruleId: item.rule_id, reason: item.skip_reason })),
      findings: all('SELECT * FROM finding WHERE scan_run_id = ? ORDER BY rowid', id).map((item) => ({
        findingId: item.finding_id, ruleId: item.rule_id, source: item.source, severity: item.severity,
        location: item.line_start === null ? null : { line: item.line_start, column: item.column_start },
        screenEvidence: markers.get(item.finding_id)?.evidence ?? 'unavailable',
        screenEvidenceReason: markers.has(item.finding_id) ? markers.get(item.finding_id).reason : 'NOT_CHECKED',
      })),
      workflow: {
        scanRunId: id,
        preview: preview && {
          status: preview.status === 'ready' && !imageUrl ? 'expired' : preview.status, reason: preview.reason, imageUrl,
          width: preview.image_width, height: preview.image_height,
          viewport: preview.viewport_width && { width: preview.viewport_width, height: preview.viewport_height, deviceScaleFactor: preview.pixel_ratio },
          markers: [...markers.values()].filter((item) => item.evidence !== 'unavailable').map((item) => ({
            findingId: item.finding_id, evidence: item.evidence, x: item.x, y: item.y,
            rect: item.rect_x === null ? null : { x: item.rect_x, y: item.rect_y, width: item.rect_width, height: item.rect_height },
          })),
        },
        featureListVersion: version,
        features: version ? items(id, version).map((item) => ({
          featureId: item.feature_id, type: item.type, label: item.label, source: item.source,
          modified: Boolean(item.modified), excluded: Boolean(item.excluded), status: item.check_status, reason: item.check_reason,
        })) : [],
        correction: correction && {
          scanRunId: id, proposalId: correction.proposal_id, status: correction.status, recheckScanRunId: correction.recheck_scan_run_id,
          findingIds: all('SELECT finding_id FROM correction_finding WHERE proposal_id = ? ORDER BY rowid', correction.proposal_id).map((item) => item.finding_id),
        },
        verification: describeVerification(recheck) ?? describeVerification(id) ?? null,
        artifacts: all('SELECT * FROM artifact WHERE scan_run_id = ? ORDER BY rowid', id).map(describeArtifact),
      },
    };
  }

  return {
    deleteRun, sweepExpiredRuns, startRun, markRunning, finishRun, getRun, saveFeatures, saveCorrection, decideCorrection, linkRecheck, saveVerification,
    createArtifact, startArtifact, finishArtifact, failArtifact, openArtifact, discardArtifact, sweepArtifacts, recoverInterrupted,
    close: () => db.close(),
  };
}
