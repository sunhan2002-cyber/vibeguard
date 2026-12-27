// 입력 지문과 비밀값 가림. 1주차 계약(docs/week-01/db/fingerprint.py)과 같은 결과를 낸다.
import { createHmac } from 'node:crypto';

const MIN_KEY_BYTES = 32;

export function makePrivacy({ key, keyId }) {
  if (Buffer.byteLength(key || '') < MIN_KEY_BYTES) throw new Error(`지문 비밀키는 ${MIN_KEY_BYTES}바이트 이상이어야 합니다`);
  if (!/^[^:]{1,16}$/.test(keyId || '')) throw new Error("지문 키 ID는 ':' 없이 1~16자여야 합니다");
  const hmac = (text) => createHmac('sha256', key).update(text, 'utf8').digest('hex');
  return {
    // 맨 앞 BOM 하나와 줄바꿈 차이만 없앤다. 나머지는 한 글자만 달라도 다른 입력이다.
    fingerprint: (code) => `hmac-sha256:${keyId}:${hmac(code.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'))}`,
    // 같은 비밀값은 늘 같은 표시로 바뀌므로, 비밀값이 든 기능 ID도 전후 비교에서 짝이 맞는다.
    mask: (text) => String(text).replace(SECRET, (found) => (isSecret(found) ? `[가림:${hmac(found).slice(0, 12)}]` : found)),
  };
}

// 이름으로 드러나는 비밀값, 흔한 키 형식, 글자와 숫자가 섞인 24자 이상의 긴 값.
const SECRET = /(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[^\s'"&)]+|(?:sk|ghp|gho|github_pat|xox[abp])[-_][\w-]{8,}|AKIA[A-Z0-9]{12,}|[\w-]{24,}/giu;
const isSecret = (text) => !/^[\w-]{24,}$/.test(text) || /^(?:sk|ghp|gho|github_pat|xox[abp])[-_]/i.test(text) || (/\d/.test(text) && /[a-z]/i.test(text));
