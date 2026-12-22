import { randomUUID } from 'node:crypto';

export const MAX_BYTES = 2_500_000;
export const RULE_ID = 'A01';

export function inspect(code, scan = scanImages) {
  const inspectionId = randomUUID();
  const base = { inspectionId, status: 'completed', findings: [], appliedRules: [], skippedRules: [] };
  if (!/<img(?=[\s/>])/i.test(code)) {
    base.skippedRules.push({ ruleId: RULE_ID, reason: '검사할 그림을 찾지 못해 이 항목은 확인하지 않았습니다.' });
    return base;
  }
  base.appliedRules.push(RULE_ID);
  base.findings = scan(code).map((item, index) => ({
    findingId: `${inspectionId}:${index + 1}`,
    ruleId: RULE_ID,
    severity: 'high',
    location: item.location,
    explanation: '그림을 설명하는 글이 없어요. 화면을 소리로 듣는 방문자는 이 그림이 무엇인지 알기 어렵습니다.',
    recommendation: '그림이 전하는 내용을 짧게 설명하도록 코딩 도구에 요청하세요. 장식용이라면 읽지 않고 넘어가게 해 달라고 요청하세요.',
    evidence: '그림 설명이 입력되지 않았습니다.',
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
