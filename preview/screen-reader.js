// 시험용 '화면 읽기 프로그램'. 브라우저 창을 조회해, Edge가 접근성 정보를 켜는지 확인한다. 제품 실행에는 쓰지 않는다. Windows 전용.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const script = fileURLToPath(new URL('./screen-reader.ps1', import.meta.url));

// 그 프로세스의 창을 세 번 조회한다. 답을 받은 횟수를 돌려준다.
export async function readWindowsOf(pid) {
  const { stdout } = await promisify(execFile)('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-ProcessId', String(pid)]);
  return Number(stdout);
}

// 브라우저의 상태 화면(edge://accessibility)에서, 화면 내용의 접근성 정보가 켜져 있는지 읽는다.
export async function accessibilityIsOn(browser) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'chrome://accessibility' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  await new Promise((resolve) => setTimeout(resolve, 1000)); // 상태 화면이 값을 받아 채울 시간
  const { result } = await browser.send('Runtime.evaluate', { expression: `document.getElementById('web').checked`, returnByValue: true }, sessionId);
  await browser.send('Target.closeTarget', { targetId });
  if (typeof result.value !== 'boolean') throw new Error('접근성 상태를 읽지 못했다');
  return result.value;
}
