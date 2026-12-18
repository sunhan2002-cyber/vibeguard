import { randomUUID } from 'node:crypto';

export const MAX_BYTES = 300_000;
export const RULE_ID = 'A01';

export function inspect(code, scan = scanImages) {
  const inspectionId = randomUUID();
  const base = { inspectionId, status: 'completed', findings: [], appliedRules: [], skippedRules: [] };
  if (!/<img(?=[\s/>])/i.test(code)) {
    base.skippedRules.push({ ruleId: RULE_ID, reason: '이미지 태그를 찾지 못해 이 규칙을 적용하지 않았습니다.' });
    return base;
  }
  base.appliedRules.push(RULE_ID);
  base.findings = scan(code).map((item, index) => ({
    findingId: `${inspectionId}:${index + 1}`,
    ruleId: RULE_ID,
    severity: 'high',
    location: item.location,
    explanation: '이미지에 대체 텍스트(alt)가 없어 화면 읽기 사용자가 내용을 알기 어렵습니다.',
    recommendation: '이미지가 전하는 내용을 alt에 적고, 장식용이면 alt=""를 적으세요.',
    evidence: 'img 태그에 alt 속성이 없습니다.',
    snippet: null
  }));
  return base;
}

export function scanImages(code) {
  const findings = [];
  const tag = /<img(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*?>/gi;
  for (const match of code.matchAll(tag)) {
    const attributes = match[0].replace(/"[^"]*"|'[^']*'/g, '""');
    if (/\s+alt\s*=/i.test(attributes)) continue;
    const before = code.slice(0, match.index);
    const line = before.split('\n').length;
    const column = match.index - before.lastIndexOf('\n');
    findings.push({ location: { line, column } });
  }
  return findings;
}
