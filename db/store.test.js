import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { attachStore } from './attach.js';
import { makePrivacy } from './privacy.js';
import { openStore } from './store.js';

const KEY = 'vg-w02-test-key-not-for-production';
const CODE = '<button id="save">저장</button>\n<img src="a.png">';
const FIXED = CODE.replace('<img', '<img alt="설명"');
const HOUR = 3_600_000;
const throwsCode = (work, code) => assert.throws(work, (error) => error.code === code, code);

function setup(t, { file = false } = {}) {
  const folder = file && mkdtempSync(path.join(tmpdir(), 'vg-db-'));
  const clock = { at: Date.parse('2026-12-27T00:00:00Z') };
  const store = openStore({ path: file ? path.join(folder, 'a.sqlite3') : ':memory:', key: KEY, keyId: 't2', now: () => new Date(clock.at) });
  t.after(() => { store.close(); if (folder) rmSync(folder, { recursive: true, force: true }); });
  return { store, clock, folder };
}
const features = [
  { featureId: 'button:#save', type: 'button', label: '저장', status: 'verified' },
  { featureId: 'button:#clear', type: 'button', label: '전체 삭제', status: 'skipped', reason: 'RISKY_ACTION' },
];
const ready = { status: 'ready', width: 1280, height: 800, viewport: { width: 1280, height: 800, deviceScaleFactor: 1 } };
function results(id, extra = {}) {
  return {
    status: 'completed', appliedRules: ['A01'], features, preview: ready,
    parts: [{ kind: 'rules', status: 'succeeded' }, { kind: 'preview', status: 'succeeded' }],
    findings: [{ findingId: `${id}:1`, ruleId: 'A01', severity: 'high', location: { line: 2, column: 1 } }],
    markers: [{ findingId: `${id}:1`, evidence: 'observed', x: 10, y: 20, rect: { x: 0, y: 0, width: 20, height: 40 } }], ...extra,
  };
}
function scan(store, { code = CODE, extra, ...links } = {}) {
  const id = randomUUID();
  store.startRun({ scanRunId: id, code, ...links });
  store.markRunning(id);
  store.finishRun(id, results(id, extra));
  return id;
}
const partial = { status: 'partial', preview: undefined, markers: [], features: undefined, parts: [{ kind: 'ai', partNo: 1, status: 'succeeded', lineStart: 1, lineEnd: 1 }, { kind: 'ai', partNo: 2, status: 'failed', reason: 'OPENAI_UNAVAILABLE', lineStart: 2, lineEnd: 2, attempts: 3 }] };
const clean = { findings: [], markers: [] };
// 검사 → 수정안 적용 → 재검사까지 끝낸 상태
function corrected(store) {
  const before = scan(store);
  const proposal = store.saveCorrection({ scanRunId: before, findingIds: [`${before}:1`], correctedCode: FIXED });
  store.decideCorrection(proposal, 'applied');
  const after = scan(store, { code: FIXED, previousScanRunId: before, extra: clean });
  store.linkRecheck(proposal, after);
  return { before, proposal, after };
}
function readyArtifact(store, { before, proposal }, type, ttlMs = HOUR) {
  const id = store.createArtifact({ scanRunId: before, type, proposalId: type === 'pdf' ? null : proposal, userConfirmed: type === 'pr' });
  store.startArtifact(id);
  store.finishArtifact(id, type === 'pr' ? { prUrl: 'https://github.com/example/demo/pull/7' } : { byteSize: 100, ttlMs });
  return id;
}

test('DB-1 한 실행에 결과·마커·보완 기능·전후 비교·산출물이 연결되고 다시 읽어도 같다', (t) => {
  const { store } = setup(t);
  const other = corrected(store); // 같은 코드로 만든 다른 흐름
  const flow = corrected(store);
  const { before, after } = flow;
  const added = `local:${randomUUID()}`;
  const list = store.getRun(before).workflow.features;
  const version = store.saveFeatures(before, { baseVersion: 1, features: [{ ...list[0], label: '메모 저장' }, { ...list[1], excluded: true }, { featureId: added, type: 'route', label: '#/guide' }] });
  assert.equal(version, 2);
  store.saveVerification(after, { listVersion: 2, performed: true, features: [{ featureId: 'button:#save', status: 'removed', reason: 'NOT_ON_SCREEN' }] });
  const artifacts = ['zip', 'pdf', 'pr'].map((type) => readyArtifact(store, flow, type));

  const run = store.getRun(before, { imageUrl: '/api/previews/x.png' });
  assert.deepEqual(store.getRun(before, { imageUrl: '/api/previews/x.png' }), run);
  assert.equal(run.workflow.preview.markers[0].findingId, run.findings[0].findingId);
  assert.deepEqual(run.workflow.features.map(({ label, source, modified, excluded }) => ({ label, source, modified, excluded })), [
    { label: '메모 저장', source: 'observed', modified: true, excluded: false },
    { label: '전체 삭제', source: 'observed', modified: false, excluded: true },
    { label: '#/guide', source: 'user', modified: false, excluded: false },
  ]);
  // 제외한 기능은 비교에서 빠지고, 결과가 없는 기능은 미확인이 된다.
  assert.deepEqual(run.workflow.verification.features, [
    { featureId: 'button:#save', status: 'removed', reason: 'NOT_ON_SCREEN' }, { featureId: added, status: 'unknown', reason: 'NOT_COMPARED' },
  ]);
  assert.deepEqual(run.workflow.verification.findings, [{ previousFindingId: `${before}:1`, findingId: null, outcome: 'resolved' }]);
  assert.deepEqual(run.workflow.artifacts.map(({ artifactId, scanRunId, status }) => ({ artifactId, scanRunId, status })), artifacts.map((artifactId) => ({ artifactId, scanRunId: before, status: 'ready' })));
  assert.equal(run.workflow.correction.recheckScanRunId, after);
  // 다른 흐름에는 아무것도 섞이지 않았다.
  const untouched = store.getRun(other.before);
  assert.equal(untouched.workflow.featureListVersion, 1);
  assert.deepEqual(untouched.workflow.artifacts, []);
  assert.equal(untouched.workflow.verification, null);
});

test('DB-1 다른 실행의 ID를 섞은 기록은 거부되고 아무것도 남지 않는다', (t) => {
  const { store } = setup(t);
  const { before, proposal, after } = corrected(store);
  const other = scan(store);
  const id = randomUUID();
  store.startRun({ scanRunId: id, code: CODE });
  store.markRunning(id);
  throwsCode(() => store.finishRun(id, results(other)), 'FINDING_RUN_MISMATCH');
  throwsCode(() => store.finishRun(id, results(id, { markers: [{ findingId: `${other}:1`, evidence: 'observed', x: 1, y: 1 }] })), 'MARKER_FINDING_MISMATCH');
  throwsCode(() => store.finishRun(id, results(id, { markers: [{ findingId: `${id}:1`, evidence: 'observed', x: 1280, y: 1 }] })), 'MARKER_OUTSIDE_IMAGE');
  assert.equal(store.getRun(id).status, 'running');
  assert.deepEqual(store.getRun(id).findings, []);

  assert.throws(() => store.saveCorrection({ scanRunId: before, findingIds: [`${other}:1`], correctedCode: FIXED }), /FOREIGN KEY/);
  throwsCode(() => store.linkRecheck(proposal, other), 'RECHECK_RUN_MISMATCH');
  throwsCode(() => store.linkRecheck(proposal, scan(store, { code: `${FIXED} `, previousScanRunId: before })), 'RECHECK_INPUT_MISMATCH');
  throwsCode(() => store.createArtifact({ scanRunId: other, type: 'zip', proposalId: proposal }), 'PROPOSAL_RUN_MISMATCH');
  throwsCode(() => store.saveVerification(other, { listVersion: 1, performed: true }), 'NOT_A_RECHECK');
  throwsCode(() => store.saveVerification(after, { listVersion: 1, performed: true, features: [{ featureId: 'button:#nope', status: 'retained' }] }), 'UNKNOWN_FEATURE');
  throwsCode(() => store.saveVerification(after, { listVersion: 1, performed: true, findings: [{ previousFindingId: `${other}:1`, findingId: `${other}:1` }] }), 'FINDING_RUN_MISMATCH');
  assert.equal(store.getRun(after).workflow.verification, null);
});

test('DB-1 저장 함수를 거치지 않아도 DB 제약이 섞인 ID를 막는다', (t) => {
  const { store, folder } = setup(t, { file: true });
  const { before, proposal, after } = corrected(store);
  const other = corrected(store);
  store.saveVerification(after, { listVersion: 1, performed: true });
  const raw = new DatabaseSync(path.join(folder, 'a.sqlite3'));
  const marker = 'INSERT INTO finding_marker (finding_id, scan_run_id, evidence, x, y) VALUES (?, ?, ?, 1, 1)';
  assert.throws(() => raw.prepare(marker).run(`${after}:9`, after, 'observed'), /FOREIGN KEY/);
  assert.throws(() => raw.prepare('UPDATE correction SET recheck_scan_run_id = ? WHERE proposal_id = ?').run(other.after, proposal), /FOREIGN KEY/);
  assert.throws(() => raw.prepare('INSERT INTO finding_comparison (scan_run_id, previous_scan_run_id, previous_finding_id, outcome) VALUES (?, ?, ?, ?)').run(after, before, `${other.before}:1`, 'resolved'), /FOREIGN KEY/);
  assert.throws(() => raw.prepare('INSERT INTO feature_check (scan_run_id, previous_scan_run_id, list_version, performed) VALUES (?, ?, 1, 1)').run(other.after, before), /FOREIGN KEY/);
  assert.throws(() => raw.prepare("INSERT INTO artifact (artifact_id, scan_run_id, proposal_id, type, status, created_at) VALUES ('x', ?, ?, 'zip', 'pending', '2026')").run(before, other.proposal), /FOREIGN KEY/);
  assert.throws(() => raw.prepare("INSERT INTO artifact (artifact_id, scan_run_id, proposal_id, type, status, created_at) VALUES ('x', ?, ?, 'pr', 'pending', '2026')").run(before, proposal), /ck_art_confirm/);
  raw.close();
});

test('DB-2 원본·비밀값·설명 문구는 DB 파일에 남지 않는다', (t) => {
  const { store, folder } = setup(t, { file: true });
  const secret = `sk-${randomUUID()}`;
  const word = `표지${randomUUID()}`;
  const code = `<button id="${secret}">${word}</button>`;
  const id = scan(store, { code, extra: {
    skippedRules: [{ ruleId: 'UX01', reason: `password="${secret}" 때문에 생략` }], 설명: word,
    features: [{ featureId: `button:#${secret}`, type: 'button', label: `키 ${secret}`, status: 'verified', effect: { added: [word] } }],
  } });
  store.saveFeatures(id, { baseVersion: 1, features: [...store.getRun(id).workflow.features, { featureId: `local:${randomUUID()}`, type: 'button', label: `token=${secret}` }] });
  // 이유 칸에는 문장이나 코드를 넣을 수 없다.
  const next = randomUUID();
  store.startRun({ scanRunId: next, code });
  throwsCode(() => store.finishRun(next, { status: 'failed', errorCode: code }), 'INVALID_REASON_CODE');
  // WAL을 포함한 모든 파일을 본다.
  const bytes = Buffer.concat(readdirSync(folder).map((name) => readFileSync(path.join(folder, name))));
  assert.ok(bytes.includes('button:#') && bytes.includes(id)); // 검색 방법이 저장된 값은 찾아낸다
  for (const value of [secret, word, KEY]) assert.equal(bytes.includes(value), false);
  assert.match(store.getRun(id).workflow.features[0].featureId, /^button:#\[가림:[0-9a-f]{12}\]$/);
});

test('DB-2 지문은 1주차 계약과 같고, 짧은 키는 거부한다', () => {
  const { fingerprint, mask } = makePrivacy({ key: 'vg-w01-test-key-not-for-production', keyId: 't1' });
  assert.equal(fingerprint('<img src="x.png">'), 'hmac-sha256:t1:ec0ffa77ed66c542cc010990fb5b9e683e4139d1e048d678a611a3e1c02426d9');
  assert.equal(fingerprint('\uFEFFa\r\nb\rc'), 'hmac-sha256:t1:370c4294a90e3be38216ae318ca163fad7bbf363a40bfa970083782362ed0f69');
  assert.throws(() => makePrivacy({ key: 'short', keyId: 't1' }), /32바이트/);
  for (const plain of ['메모 추가', 'button:screen:/:보내기', 'route:#/guide', 'button:#open-settings-dialog-button']) assert.equal(mask(plain), plain);
});

test('DB-3 부분 실패 → 재시도: 상태가 정확하고 이전 기록은 그대로다', (t) => {
  const { store } = setup(t);
  const first = scan(store, { extra: partial });
  const snapshot = store.getRun(first);
  assert.equal(snapshot.status, 'partial');
  assert.deepEqual(snapshot.parts[1], { kind: 'ai', partNo: 2, status: 'failed', reason: 'OPENAI_UNAVAILABLE', lineStart: 2, lineEnd: 2, attempts: 3 });
  throwsCode(() => store.createArtifact({ scanRunId: first, type: 'pdf' }), 'SCAN_NOT_COMPLETED');
  throwsCode(() => scan(store, { code: `${CODE} `, retryOfScanRunId: first }), 'RETRY_INPUT_CHANGED');
  const retry = scan(store, { retryOfScanRunId: first });
  assert.equal(store.getRun(retry).status, 'completed');
  assert.equal(store.getRun(retry).retryOfScanRunId, first);
  assert.deepEqual(store.getRun(first), snapshot);
  throwsCode(() => scan(store, { retryOfScanRunId: retry }), 'RETRY_NOT_ALLOWED');
});

test('DB-3 재검사가 실패한 뒤 재시도해도 같은 이전 실행에 연결된다', (t) => {
  const { store } = setup(t);
  const before = scan(store);
  const broken = randomUUID();
  store.startRun({ scanRunId: broken, code: FIXED, previousScanRunId: before });
  store.markRunning(broken);
  store.finishRun(broken, { status: 'failed', errorCode: 'OPENAI_UNAVAILABLE' });
  throwsCode(() => scan(store, { code: FIXED, previousScanRunId: broken }), 'PREVIOUS_RUN_NOT_FINISHED');
  const retry = scan(store, { code: FIXED, retryOfScanRunId: broken, extra: clean });
  assert.equal(store.getRun(retry).previousScanRunId, before);
  assert.equal(store.getRun(retry).sameInputAsPrevious, false);
});

test('DB-3 허용하지 않은 상태 변경은 거부한다', (t) => {
  const { store } = setup(t);
  const id = randomUUID();
  store.startRun({ scanRunId: id, code: CODE });
  assert.equal(store.getRun(id).status, 'pending');
  throwsCode(() => store.finishRun(id, results(id)), 'INVALID_TRANSITION');
  store.markRunning(id);
  throwsCode(() => store.markRunning(id), 'INVALID_TRANSITION');
  throwsCode(() => store.finishRun(id, results(id, { parts: partial.parts })), 'STATUS_CONTRADICTS_PARTS');
  throwsCode(() => store.finishRun(id, results(id, { status: 'partial' })), 'STATUS_CONTRADICTS_PARTS');
  throwsCode(() => store.finishRun(id, results(id, { status: 'failed', errorCode: 'X1' })), 'FAILED_RUN_HAS_RESULTS');
  store.finishRun(id, results(id));
  throwsCode(() => store.finishRun(id, { status: 'failed', errorCode: 'X1' }), 'INVALID_TRANSITION');
  throwsCode(() => store.getRun('없는-실행'), 'SCAN_RUN_NOT_FOUND');
});

test('DB-3 기능 목록이 바뀌면 이전 목록으로 저장하거나 판정하지 못한다', (t) => {
  const { store } = setup(t);
  const { before, after } = corrected(store);
  const list = store.getRun(before).workflow.features;
  throwsCode(() => store.saveFeatures(before, { baseVersion: 1, features: list.slice(1) }), 'OBSERVED_FEATURE_MISSING');
  store.saveFeatures(before, { baseVersion: 1, features: list });
  throwsCode(() => store.saveFeatures(before, { baseVersion: 1, features: list }), 'FEATURE_LIST_CHANGED');
  throwsCode(() => store.saveVerification(after, { listVersion: 1, performed: true }), 'FEATURE_LIST_CHANGED');
  store.saveVerification(after, { listVersion: 2, performed: false, reason: 'AFTER_PREVIEW_FAILED' });
  assert.deepEqual(store.getRun(before).workflow.verification.features.map((item) => item.status), ['unknown', 'unknown']);
});

test('DB-3 재검사에서 규칙을 실행하지 못한 문제는 해결로 보지 않는다', (t) => {
  const { store } = setup(t);
  const before = scan(store);
  const after = scan(store, { code: FIXED, previousScanRunId: before, extra: { ...clean, appliedRules: [], skippedRules: [{ ruleId: 'A01', reason: '검사할 그림 없음' }] } });
  store.saveVerification(after, { listVersion: 1, performed: true });
  assert.equal(store.getRun(after).workflow.verification.findings[0].outcome, 'unknown');
});

test('D5 적용하지 않은 수정안과 확인하지 않은 PR은 산출물을 만들지 못한다', (t) => {
  const { store } = setup(t);
  const before = scan(store);
  const propose = () => store.saveCorrection({ scanRunId: before, findingIds: [`${before}:1`], correctedCode: FIXED });
  const [first, second] = [propose(), propose()];
  const zip = (proposalId) => store.createArtifact({ scanRunId: before, type: 'zip', proposalId });
  throwsCode(() => zip(first), 'PROPOSAL_NOT_APPLIED');
  store.decideCorrection(first, 'rejected');
  throwsCode(() => zip(first), 'PROPOSAL_NOT_APPLIED');
  store.decideCorrection(second, 'applied');
  throwsCode(() => store.decideCorrection(propose(), 'applied'), 'OTHER_PROPOSAL_APPLIED');
  throwsCode(() => zip(second), 'RECHECK_REQUIRED');
  store.linkRecheck(second, scan(store, { code: FIXED, previousScanRunId: before, extra: clean }));
  throwsCode(() => store.createArtifact({ scanRunId: before, type: 'pr', proposalId: second }), 'USER_CONFIRMATION_REQUIRED');
  assert.ok(zip(second));
});

test('DB-3 만료된 산출물은 정리 전에도 열리지 않고, 파일 삭제에 실패하면 다시 지운다', async (t) => {
  const { store, clock } = setup(t);
  const flow = corrected(store);
  const zip = readyArtifact(store, flow, 'zip');
  const pdf = readyArtifact(store, flow, 'pdf', 2 * HOUR);
  const pr = readyArtifact(store, flow, 'pr');
  const broken = store.createArtifact({ scanRunId: flow.before, type: 'pdf' });
  throwsCode(() => store.openArtifact(broken), 'ARTIFACT_NOT_READY');
  store.failArtifact(broken, 'PDF_FAILED');
  clock.at += HOUR - 1;
  assert.equal(store.openArtifact(zip).artifactId, zip);
  clock.at += 1;
  throwsCode(() => store.openArtifact(zip), 'ARTIFACT_EXPIRED');
  assert.deepEqual(store.getRun(flow.before).workflow.artifacts.map(({ status, url }) => [status, Boolean(url)]), [['expired', false], ['ready', true], ['ready', true], ['failed', false]]);

  const failing = await store.sweepArtifacts(async (id) => { if (id === zip) throw new Error('파일 사용 중'); });
  assert.deepEqual(failing, { deleted: [broken], failed: [zip] });
  assert.deepEqual(await store.sweepArtifacts(async () => {}), { deleted: [zip], failed: [] });
  assert.deepEqual(await store.sweepArtifacts(async () => {}), { deleted: [], failed: [] });
  store.discardArtifact(pdf);
  throwsCode(() => store.openArtifact(pdf), 'ARTIFACT_EXPIRED');
  assert.ok(store.openArtifact(pr).url.endsWith('/pull/7'));
});

test('DB-3 서버가 꺼져 멈춘 작업은 다시 켤 때 실패가 된다', (t) => {
  const { store } = setup(t);
  const id = randomUUID();
  store.startRun({ scanRunId: id, code: CODE });
  const done = scan(store);
  const pdf = store.createArtifact({ scanRunId: done, type: 'pdf' });
  assert.deepEqual({ ...store.recoverInterrupted() }, { runs: 1, artifacts: 1 });
  assert.equal(store.getRun(id).errorCode, 'SERVER_INTERRUPTED');
  assert.equal(store.getRun(done).status, 'completed');
  throwsCode(() => store.openArtifact(pdf), 'ARTIFACT_NOT_READY');
});

test('연결: 저장이나 미리보기가 실패해도 검사 결과는 돌려주고 사실대로 알린다', async (t) => {
  const { store } = setup(t);
  const inspect = async () => ({ inspectionId: randomUUID(), status: 'completed', findings: [], appliedRules: ['A01'], skippedRules: [] });
  const crashed = await attachStore(store, { inspect, preview: async () => { throw new Error('브라우저 없음'); } })(CODE);
  assert.equal(crashed.status, 'partial');
  assert.equal(store.getRun(crashed.inspectionId).status, 'partial');
  const codes = [];
  const lost = await attachStore(store, { inspect, context: () => ({ retryOfScanRunId: '없음' }), onStoreError: (code) => codes.push(code) })(CODE);
  assert.equal(lost.stored, false);
  assert.deepEqual(codes, ['SCAN_RUN_NOT_FOUND']);
});
