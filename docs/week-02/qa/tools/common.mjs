// 통합 확인 도구들이 함께 쓰는 부분: 실행 옵션, 예제 읽기, 결과 기록.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export const option = (name) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : null; };
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 브라우저 입력칸은 줄바꿈을 LF로 바꾼다. 예제가 CRLF로 바뀐 폴더에서도 같은 글로 비교하도록 맞추고, 바뀐 사실은 따로 알린다.
export const toLf = (text) => text.replace(/\r\n?/g, '\n');
const read = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
export const fixture = (name) => toLf(read(name));
const crlfFiles = ['F1-memo.html', 'F1-memo-fixed.html', 'F2-memo-lost-button.html'].filter((name) => read(name).includes('\r'));

const evidence = new URL('../evidence/', import.meta.url);
mkdirSync(evidence, { recursive: true });
export const save = (name, data) => writeFileSync(new URL(name, evidence), data);
// DB가 쓰는 중인 파일은 Windows가 읽지 못하게 막는다. 쓰기가 끝날 때까지 다시 읽어 본다.
export async function readWhenFree(file) {
  for (const end = Date.now() + 10_000; ; await new Promise((resolve) => setTimeout(resolve, 100))) {
    try { return readFileSync(file); } catch (error) { if (error.code !== 'EBUSY' || Date.now() > end) throw error; }
  }
}
// ZIP을 그 폴더에 푼다. Windows에 들어 있는 tar는 ZIP도 연다.
export const extract = (folder, name) => execFileSync(process.platform === 'win32' ? 'C:/Windows/System32/tar.exe' : 'tar', ['-xf', name], { cwd: folder });

// 방법: '실제'(제품 서버·실제 브라우저), '시험 시계', '대역'(바깥 서비스 응답을 정해 둠). 대역으로 통과한 것은 실제 연결 확인이 아니다.
export function startReport() {
  if (crlfFiles.length) console.log(`참고  예제의 줄바꿈이 CRLF로 바뀌어 있다(${crlfFiles.join(', ')}). LF로 맞춰 대조한다. 제품 결함이 아니다.`);
  const checks = [];
  const record = (결과, 조건, 확인, 값, { 방법 = '실제', 담당 } = {}) => {
    checks.push({ 조건, 확인, 결과, 방법, 값, ...(결과 !== '통과' && 담당 && { 담당 }) });
    console.log(`${결과.padEnd(4)}  ${조건}  ${확인}${방법 === '실제' ? '' : ` [${방법}]`}${값 ? ` — ${값}` : ''}${결과 !== '통과' && 담당 ? ` → ${담당}` : ''}`);
  };
  const count = (outcome) => checks.filter((item) => item.결과 === outcome).length;
  return {
    check: (id, what, pass, detail = '', extra) => record(pass ? '통과' : '실패', id, what, detail, extra),
    notCompared: (id, what, why, extra) => record('대조 안 함', id, what, why, extra),
    // 종료 코드: 0 모두 통과 · 1 실패 있음 · 2 실패는 없지만 대조하지 못한 것이 있음
    finish(file, about, rest = {}) {
      save(file, `${JSON.stringify({
        ...about, 실행시각: new Date().toISOString(), Node: process.version, 시험한커밋: option('--source'),
        예제줄바꿈: crlfFiles.length ? `CRLF로 바뀜: ${crlfFiles.join(', ')}` : 'LF', 확인: checks, ...rest,
      }, null, 2)}\n`);
      console.log(`\n${checks.length}개 중 통과 ${count('통과')}, 실패 ${count('실패')}, 대조 안 함 ${count('대조 안 함')}`);
      process.exitCode = count('실패') ? 1 : count('대조 안 함') ? 2 : 0;
    },
  };
}
