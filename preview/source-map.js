// 코드 줄과 화면 요소를 잇는다. 원문의 시작 태그마다 번호를 붙여 두면, 그려진 요소가 몇 번째 줄에서 왔는지 알 수 있다.
// 신뢰할 수 없는 입력을 서버에서 읽으므로 되돌아가지 않고 앞으로만 훑는다(입력 길이에 비례하는 시간).
export const SOURCE_ATTRIBUTE = 'data-vg-src';
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);

function tagEnd(code, at) {
  for (; at < code.length; at++) {
    if (code[at] === '>') return at;
    if (code[at] !== '=') continue;
    let value = at + 1;
    while (value < code.length && /\s/.test(code[value])) value++;
    if (code[value] === '"' || code[value] === "'") {
      at = code.indexOf(code[value], value + 1);
      if (at === -1) return -1;
    } else at = value - 1;
  }
  return -1;
}

function findTags(code) {
  const tags = [];
  const lower = code.toLowerCase();
  for (let at = code.indexOf('<'); at !== -1; at = code.indexOf('<', at)) {
    if (code.startsWith('<!--', at)) {
      const close = code.indexOf('-->', at + 4);
      if (close === -1) break;
      at = close + 3;
      continue;
    }
    if (!/[a-z]/i.test(code[at + 1] || '')) { at++; continue; }
    let nameEnd = at + 1;
    while (nameEnd < code.length && !/[\s/>]/.test(code[nameEnd])) nameEnd++;
    const end = tagEnd(code, nameEnd);
    if (end === -1) break; // 닫히지 않은 태그는 브라우저도 그리지 않는다
    const name = lower.slice(at + 1, nameEnd);
    tags.push({ name, offset: at, nameEnd });
    at = end + 1;
    if (!RAW_TEXT.has(name)) continue;
    const close = lower.indexOf(`</${name}`, at);
    if (close === -1) break;
    at = close;
  }
  return tags;
}

// findings의 줄·열이 태그를 정확히 가리키면 그 태그의 번호를 준다. 줄만 있으면 그 줄에 태그가 하나일 때만 '추정'으로 잇는다.
export function mapSource(code, findings = []) {
  const lineStarts = [0];
  for (let at = code.indexOf('\n'); at !== -1; at = code.indexOf('\n', at + 1)) lineStarts.push(at + 1);
  const tags = findTags(code);
  const byOffset = new Map(tags.map((tag) => [tag.offset, tag]));

  const links = findings.map(({ findingId, ruleId, location }) => {
    const start = lineStarts[location?.line - 1];
    if (start === undefined) return { findingId, reason: 'NO_LOCATION' };
    const lineEnd = lineStarts[location.line] ?? Infinity;
    // AI가 준 줄 번호는 요소를 짚은 것이 아니므로, 태그를 찾아도 관측이 아니라 추정이다.
    if (ruleId !== 'AI01' && Number.isInteger(location.column)) {
      const offset = start + location.column - 1;
      let tag = byOffset.get(offset);
      const inScript = !tag && offset < lineEnd && /^<([a-z][\w-]*)(?=[\s/>])/i.exec(code.slice(offset, offset + 80));
      if (inScript) {
        tag = { name: inScript[1].toLowerCase(), offset, nameEnd: offset + inScript[0].length };
        tags.push(tag);
        byOffset.set(offset, tag);
      }
      return tag ? { findingId, tag, evidence: 'observed' } : { findingId, reason: 'NO_TAG_AT_LOCATION' };
    }
    const onLine = tags.filter((tag) => tag.offset >= start && tag.offset < lineEnd);
    if (onLine.length === 1) return { findingId, tag: onLine[0], evidence: 'inferred' };
    return { findingId, reason: onLine.length ? 'AMBIGUOUS_LINE' : 'NO_TAG_AT_LOCATION' };
  });

  tags.sort((a, b) => a.offset - b.offset);
  let html = '';
  let copied = 0;
  let line = 0;
  tags.forEach((tag, index) => {
    while (lineStarts[line + 1] <= tag.offset) line++;
    Object.assign(tag, { index, line: line + 1, column: tag.offset - lineStarts[line] + 1 });
    // 따옴표를 쓰지 않아야 스크립트 문자열 안의 태그에 넣어도 문자열이 깨지지 않는다.
    html += `${code.slice(copied, tag.nameEnd)} ${SOURCE_ATTRIBUTE}=${index} `;
    copied = tag.nameEnd;
  });
  html += code.slice(copied);
  return { html, tags, links };
}
