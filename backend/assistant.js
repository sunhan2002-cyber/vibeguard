import { AiInspectionError } from './ai-inspection.js';

export async function answerQuestion(message, { apiKey = process.env.OPENAI_API_KEY, fetcher = fetch } = {}) {
  if (!apiKey) throw new AiInspectionError('OPENAI_KEY_MISSING', 503);
  if (Buffer.byteLength(message, 'utf8') > 12_000) throw new AiInspectionError('AI_INPUT_TOO_LARGE', 413);
  let response;
  try {
    response = await fetcher('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-6-luna',
        store: false,
        max_output_tokens: 800,
        reasoning: { effort: 'none' },
        instructions: 'You are VibeGuard’s Korean-language assistant. Respond directly to the user’s message in Korean. This is a conversation, not a code inspection. Do not produce scan findings or claim code was inspected unless the user explicitly requests an explanation of code they supplied. If asked whether you can hear them, explain you receive typed text, not audio. Be concise and honest.',
        input: message,
      }),
      signal: AbortSignal.timeout(30000),
    });
  } catch { throw new AiInspectionError('OPENAI_UNAVAILABLE', 502); }
  if (!response.ok) {
    if (response.status === 401) throw new AiInspectionError('OPENAI_KEY_INVALID', 502);
    if (response.status === 429) throw new AiInspectionError('OPENAI_RATE_LIMITED', 503);
    throw new AiInspectionError('OPENAI_UNAVAILABLE', 502);
  }
  let data;
  try { data = await response.json(); } catch { throw new AiInspectionError('OPENAI_BAD_RESPONSE'); }
  if (data.status !== 'completed') throw new AiInspectionError('OPENAI_BAD_RESPONSE');
  const answer = data.output?.flatMap((item) => item.content || [])
    .filter((item) => item.type === 'output_text').map((item) => item.text).join('').trim();
  if (!answer) throw new AiInspectionError('OPENAI_BAD_RESPONSE');
  return { answer, model: data.model || process.env.OPENAI_MODEL || 'gpt-6-luna' };
}
