// W02-DB-01 · 원광의 실제 서버에 HTTP로 검사를 요청하고, 다른 프로세스에서 DB 파일을 열어 조회한다.
//
// 사용: node docs/week-02/db/tools/integration-check.mjs [--only DB-1,DB-2,DB-3] [--qa <폴더>] [--frontend <폴더>]
//   --only      고른 묶음만 확인한다. 묶음마다 서버와 DB를 따로 쓰므로 두 프로세스로 나눠 동시에 돌려도 된다.
//               미리보기는 함께 3개까지 안정적이므로 DB-1과 DB-2,DB-3으로 나눈다(셋으로 나누지 않는다).
//   --qa        기훈의 preview/와 docs/week-02/qa/가 있는 폴더. PR #19가 병합되면 생략한다.
//   --frontend  태환의 frontend/가 있는 폴더. 주면 조회 결과를 태환의 변환 함수에도 넣어 본다.
//
// 실제: 백엔드의 makeServer·검사 규칙, 격리 미리보기, DB. 대역: OpenAI 응답, ZIP/PDF/PR 생성(아직 백엔드에 없다).
import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { attachStore } from '../../../../db/attach.js';
import { openStore } from '../../../../db/store.js';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const option = (name) => { const at = process.argv.indexOf(name); return at > 0 ? path.resolve(process.argv[at + 1]) : repo; };
const qa = option('--qa');
const load = (root, file) => import(pathToFileURL(path.join(root, file)).href);

if (process.argv.includes('--server')) await serve(); else await check();

// ---- 서버 프로세스: 백엔드 파일은 고치지 않고 makeServer의 인자로만 저장을 붙인다 ----
async function serve() {
  const { makeServer } = await load(repo, 'backend/server.js');
  const { inspect } = await load(repo, 'backend/inspection.js');
  const { inspectWithAi } = await load(repo, 'backend/ai-inspection.js');
  const { previewCode, compareFeatures } = await load(qa, 'preview/preview.js');
  const store = openStore({ path: process.env.VG_DB });
  let next = {};
  const seen = new Map();
  const shared = {
    // 요청 본문에 재검사·재시도 연결 필드가 아직 없어 시험 프로세스가 따로 알려 준다.
    context: () => next.links ?? {},
    onStoreError: (code) => console.error(`STORE ${code}`),
  };
  const preview = (input) => previewCode({ ...input, limits: next.limits });
  const openAi = async (_url, { body }) => {
    if (next.aiStatus) return { ok: false, status: next.aiStatus };
    const rewriting = body.includes('Turn the supplied inspection JSON');
    const line = JSON.parse(body).input.split('\n')[0];
    // 모델이 지시를 어기고 코드를 그대로 되돌려 주는 나쁜 경우를 흉내 낸다.
    const text = rewriting
      ? { summary: `살펴봤어요 ${next.echo}`, items: [{ explanation: `문제 ${next.echo}`, recommendation: '고쳐 달라고 요청하세요' }] }
      : { summary: line, findings: [{ line: 3, severity: 'medium', explanation: line, recommendation: 'fix' }] };
    return { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(text) }] }] }) };
  };
  const server = makeServer(
    attachStore(store, { ...shared, inspect, preview, onPreview: (id, value) => seen.set(id, value) }),
    attachStore(store, { ...shared, inspect: (code) => inspectWithAi(code, { apiKey: 'synthetic', fetcher: openAi }) }),
  );
  process.on('message', ({ no, set, compare }) => {
    if (set) next = set;
    process.send({ no, value: compare && compareFeatures(seen.get(compare.before), seen.get(compare.after), compare.userFeatures) });
  });
  server.listen(0, '127.0.0.1', () => process.send({ no: 0, value: server.address().port }));
}

async function check() {
  const folder = mkdtempSync(path.join(tmpdir(), 'vg-w02-db-'));
  const env = { ...process.env, VG_DB: path.join(folder, 'scan.sqlite3'), VG_FINGERPRINT_KEY: randomBytes(32).toString('hex'), VG_FINGERPRINT_KEY_ID: 'check' };
  const child = fork(fileURLToPath(import.meta.url), ['--server', '--qa', qa], { env, silent: true });
  let serverLog = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { serverLog += part; });
  // 여러 질문을 동시에 보내도 답이 바뀌지 않도록 번호로 짝을 맞춘다.
  let asked = 0;
  const reply = (no) => new Promise((resolve, reject) => {
    child.on('message', (message) => { if (message.no === no) resolve(message.value); });
    child.once('exit', () => reject(new Error(`서버 종료: ${serverLog}`)));
  });
  const tell = (message) => { const no = ++asked; const answer = reply(no); child.send({ ...message, no }); return answer; };

  let failed = 0;
  let total = 0;
  const startedAt = Date.now();
  const report = (id, what, pass, detail = '') => {
    total++;
    if (!pass) failed++;
    console.log(`${pass ? '통과' : '실패'}  ${id}  ${what}${detail ? ` — ${detail}` : ''}`);
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const refused = (work) => { try { work(); return null; } catch (error) { return error.code; } };
  const fixture = (name) => readFileSync(path.join(qa, 'docs/week-02/qa/fixtures', name), 'utf8');

  const only = process.argv[process.argv.indexOf('--only') + 1]?.split(',');
  const wants = (id) => !process.argv.includes('--only') || only.includes(id);
  let store;
  let closeRaw = () => {};
  try {
    const port = await reply(0);
    // 서버와 다른 프로세스에서 같은 DB 파일을 연다.
    store = openStore({ path: env.VG_DB, key: env.VG_FINGERPRINT_KEY, keyId: env.VG_FINGERPRINT_KEY_ID });
    const send = async (code, set = {}, route = '/api/inspections') => {
      await tell({ set });
      const response = await fetch(`http://127.0.0.1:${port}${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
      return { http: response.status, ...(await response.json()) };
    };
    const [F1, F1Fixed, F2] = ['F1-memo.html', 'F1-memo-fixed.html', 'F2-memo-lost-button.html'].map(fixture);

    const ids = (list) => list.map((item) => item.findingId);
    const raw = new DatabaseSync(env.VG_DB, { readOnly: true });
    closeRaw = () => raw.close();

    if (wants('DB-1')) {
      console.log('[DB-1] F1 검사 → 기능 보완 → 수정본 재검사 → 산출물');
      const first = await send(F1);
      const id = first.inspectionId;
      let saved = store.getRun(id);
      report('DB-1', '실제 응답과 조회 결과의 상태·발견 ID·규칙·위치가 같다', first.stored && saved.status === first.status && same(ids(saved.findings), ids(first.findings)) &&
        same(saved.appliedRules, first.appliedRules) && same(saved.findings.map((item) => item.location), first.findings.map((item) => item.location)), `발견 ${saved.findings.length}개`);
      const spots = (list) => list.map(({ findingId, x, y, rect, evidence }) => ({ findingId, x, y, rect, evidence }));
      report('DB-1', '실제 화면 마커의 좌표와 발견 ID가 같다', saved.workflow.preview.markers.length === 2 && same(spots(saved.workflow.preview.markers), spots(first.workflow.preview.markers)));
      report('DB-1', '실제로 관측한 기능 목록이 같다', same(saved.workflow.features.map((item) => [item.featureId, item.label, item.status]), first.workflow.features.map((item) => [item.featureId, item.label, item.status])), `기능 ${saved.workflow.features.length}개`);

      const userFeature = { featureId: `local:${randomUUID()}`, type: 'button', label: '메모 내보내기' };
      const version = store.saveFeatures(id, { baseVersion: 1, features: [...saved.workflow.features.map((item) => ({ ...item, excluded: item.featureId === 'button:#clear-memo' })), userFeature] });
      const proposalId = store.saveCorrection({ scanRunId: id, findingIds: ids(first.findings), correctedCode: F1Fixed });
      store.decideCorrection(proposalId, 'applied');
      const recheck = async (code) => {
        const after = await send(code, { links: { previousScanRunId: id } });
        const { performed, reason, features } = await tell({ compare: { before: id, after: after.inspectionId, userFeatures: [userFeature] } });
        store.saveVerification(after.inspectionId, { listVersion: version, performed, reason, features });
        return store.getRun(after.inspectionId);
      };
      // 두 재검사는 연결 정보가 같고 서로 기다릴 필요가 없어 함께 보낸다.
      const [fixedRun, lost] = await Promise.all([F1Fixed, F2].map(recheck));
      store.linkRecheck(proposalId, fixedRun.scanRunId);
      const verdict = (run, name) => run.workflow.verification.features.find((item) => item.featureId === name)?.status;
      report('DB-1', '수정본 재검사가 F1에 연결되고 문제 2개가 해결로 남는다', fixedRun.previousScanRunId === id && fixedRun.workflow.verification.findings.length === 2 && fixedRun.workflow.verification.findings.every((item) => item.outcome === 'resolved'));
      report('DB-1', '사용자가 보완한 기능은 미확인으로 남고, 제외한 기능은 비교에서 빠진다', verdict(fixedRun, userFeature.featureId) === 'unknown' && verdict(fixedRun, 'button:#clear-memo') === undefined, `목록 버전 ${version}`);
      report('DB-1', 'F2에서 없앤 메모 추가가 사라짐으로 남고, F1 수정본의 판정과 섞이지 않는다', verdict(lost, 'button:#add-memo') === 'removed' && verdict(store.getRun(fixedRun.scanRunId), 'button:#add-memo') === 'retained');

      const makeArtifact = (type) => {
        const artifactId = store.createArtifact({ scanRunId: id, type, proposalId: type === 'pdf' ? null : proposalId, userConfirmed: type === 'pr' });
        store.startArtifact(artifactId);
        if (type === 'pr') store.finishArtifact(artifactId, { prUrl: 'https://github.com/example/synthetic/pull/1' });
        else store.finishArtifact(artifactId, { byteSize: 9, ttlMs: 3_600_000 });
      };
      ['zip', 'pdf', 'pr'].forEach(makeArtifact);
      saved = store.getRun(id);
      report('DB-1', 'ZIP·PDF·PR 상태가 같은 실행에 연결된다 (파일과 PR 주소는 대역)', saved.workflow.artifacts.length === 3 && saved.workflow.artifacts.every((item) => item.scanRunId === id));
      writeFileSync(new URL('../evidence/queried-run.json', import.meta.url), `${JSON.stringify(saved, null, 2)}\n`);

      const together = await Promise.all([F1, F2].map((code) => fetch(`http://127.0.0.1:${port}/api/inspections`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }).then((response) => response.json())));
      report('DB-1', '두 검사를 동시에 보내도 각 실행이 자기 결과만 가진다', together.every((item) => item.stored && same(ids(store.getRun(item.inspectionId).findings), ids(item.findings)) && item.findings.every((found) => found.findingId.startsWith(item.inspectionId))));

      if (process.argv.includes('--frontend')) {
        const { normalize } = await load(option('--frontend'), 'frontend/src/contract.js');
        const screen = normalize(JSON.parse(JSON.stringify(store.getRun(id, { imageUrl: `/api/previews/${id}.png` }))));
        report('DB-1', '태환의 변환 함수가 조회 결과를 읽는다', screen.runId === id && screen.workflow.preview.markers.length === 2 && screen.workflow.artifacts.pdf.status === 'ready' && screen.workflow.verification.length > 0,
          `마커 ${screen.workflow.preview.markers.length}, 기능 ${screen.workflow.features.length}/${saved.workflow.features.length}, 비교 ${screen.workflow.verification.length}`);
      }
    }

    if (wants('DB-3')) {
      console.log('\n[DB-3] 부분 실패 → 재시도, 실패, 만료');
      const broken = await send(F1, { limits: { totalMs: 1 } });
      const brokenRun = store.getRun(broken.inspectionId);
      const badPart = brokenRun.parts.find((item) => item.status === 'failed');
      report('DB-3', '코드 검사는 되고 미리보기만 실패하면 부분 실패로 남는다', brokenRun.status === 'partial' && badPart?.kind === 'preview' && brokenRun.findings.length > 0, `이유 ${badPart?.reason}`);
      const before = JSON.stringify(brokenRun);
      const retried = await send(F1, { links: { retryOfScanRunId: broken.inspectionId } });
      const retriedRun = store.getRun(retried.inspectionId);
      report('DB-3', '같은 코드로 재시도하면 새 실행이 완료되고 원래 실행에 연결된다', retriedRun.status === 'completed' && retriedRun.retryOfScanRunId === broken.inspectionId);
      report('DB-3', '실패한 실행의 기록은 재시도 뒤에도 그대로다', JSON.stringify(store.getRun(broken.inspectionId)) === before);
      report('DB-3', '다른 코드를 재시도로 연결하면 저장하지 않고 알린다', (await send(F2, { links: { retryOfScanRunId: broken.inspectionId } })).stored === false && serverLog.includes('STORE RETRY_INPUT_CHANGED'));
      const text = await send(fixture('F3/01-plain-text.txt'));
      report('DB-3', '화면으로 그릴 수 없는 글은 실패가 아니라 미적용으로 남는다', store.getRun(text.inspectionId).status === 'completed' && store.getRun(text.inspectionId).parts.some((item) => item.status === 'skipped' && item.reason === 'NOT_HTML'));

      const runs = () => raw.prepare('SELECT COUNT(*) AS n FROM scan_run').get().n;
      let count = runs();
      const limited = await send(F1, { aiStatus: 429 }, '/api/ai/inspections');
      const failure = raw.prepare("SELECT error_code, finished_at FROM scan_run WHERE status = 'failed'").all();
      report('DB-3', 'AI 호출 제한은 실패 실행으로 남고 발견 항목이 없다 (OpenAI는 대역)', limited.http === 503 && runs() === count + 1 && failure.length === 1 && failure[0].error_code === limited.error.code, limited.error.code);
      count = runs();
      report('DB-3', '빈 입력은 거절되고 실행이 생기지 않는다', (await send(' ')).http === 422 && runs() === count);
      // PDF 두 개를 만들고 하나만 곧바로 만료되게 한다. 파일 내용은 대역이다.
      const [soon, later] = [50, 3_600_000].map((ttlMs) => {
        const artifactId = store.createArtifact({ scanRunId: retried.inspectionId, type: 'pdf' });
        store.startArtifact(artifactId);
        writeFileSync(path.join(folder, artifactId), 'synthetic');
        store.finishArtifact(artifactId, { byteSize: 9, ttlMs });
        return artifactId;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      report('DB-3', '만료된 PDF는 파일이 아직 있어도 열리지 않는다', existsSync(path.join(folder, soon)) && refused(() => store.openArtifact(soon)) === 'ARTIFACT_EXPIRED');
      const swept = await store.sweepArtifacts((artifactId) => rm(path.join(folder, artifactId), { force: true }));
      report('DB-3', '정리하면 만료된 파일만 지워진다', same(swept.deleted, [soon]) && !existsSync(path.join(folder, soon)) && existsSync(path.join(folder, later)) && store.openArtifact(later).status === 'ready');
    }

    if (wants('DB-2')) {
      console.log('\n[DB-2] 매번 새로 만든 합성 비밀값과 표지 (값은 출력하지 않는다)');
      const secret = `sk-${randomBytes(12).toString('hex')}`;
      const word = `VG표지${randomBytes(6).toString('hex')}`;
      const variant = F1.replace('<script>', `<!-- ${word} --><script>const apiKey = "${secret}"; const note = "${word}";`)
        .replace('>순서 바꾸기<', `>순서 ${secret}<`);
      const hidden = await send(variant);
      // 28KB 구간을 넘겨 AI 검사가 두 구간으로 나뉘게 한다.
      const large = await send(variant.replace('</body>', `${'<p>합성 문단</p>\n'.repeat(2000)}</body>`), { echo: word }, '/api/ai/inspections');
      const largeRun = store.getRun(large.inspectionId);
      // 응답에는 표지가 실제로 들어 있어야, DB에 없다는 결과가 의미를 가진다.
      const inputs = {
        기본검사저장: hidden.stored, AI검사저장: large.stored, AI구간: largeRun.parts.filter((item) => item.kind === 'ai').length,
        응답기능이름에비밀값: hidden.workflow.features.some((item) => item.label.includes(secret)),
        응답설명에표지: large.findings.some((item) => item.explanation.includes(word)),
      };
      report('DB-2', '비밀값이 든 F1 변형을 기본 검사와 AI 검사로 저장했다', Object.values(inputs).every(Boolean), JSON.stringify(inputs));
      const database = Buffer.concat(readdirSync(folder).filter((name) => name.startsWith('scan.sqlite3')).map((name) => readFileSync(path.join(folder, name))));
      const queried = [hidden, large].map((item) => JSON.stringify(store.getRun(item.inspectionId))).join();
      const found = (value) => [database.includes(value), serverLog.includes(value), queried.includes(value)];
      report('DB-2', '검색 방법 확인: 저장한 실행 ID는 DB 파일에서 찾아진다', found(hidden.inspectionId)[0]);
      for (const [name, value] of [['비밀값', secret], ['코드·주석 표지', word], ['지문 비밀키', env.VG_FINGERPRINT_KEY], ['F1 코드 한 줄', "'sort-memo'() { list.append"], ['F1 화면 글자', '회의록 정리하기'], ['미리보기가 넣은 글자', '점검용 문구']]) {
        const hits = found(value);
        report('DB-2', `${name}: DB 파일·서버 로그·조회 결과에 없다`, !hits.some(Boolean), `${hits.filter(Boolean).length}건`);
      }
      report('DB-2', '코드를 담은 칼럼이 없고 PNG·ZIP 내용도 DB에 없다', !database.includes('IHDR') && !raw.prepare("SELECT 1 FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name IN ('code', 'source_code', 'snippet', 'diff', 'image', 'explanation')").get());
    }
  } finally {
    closeRaw();
    store?.close();
    if (child.exitCode === null) { const exited = new Promise((resolve) => child.once('exit', resolve)); child.kill(); await exited; }
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  console.log(`\n${total}개 중 ${total - failed}개 통과 · ${Math.round((Date.now() - startedAt) / 1000)}초 · Node ${process.version}`);
  process.exitCode = failed ? 1 : 0;
}
