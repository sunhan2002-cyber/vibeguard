const unknown = { message: '서버가 요청을 처리하지 못했어요.', retry: false };

export const scanErrors = {
  EMPTY_INPUT: { message: '검사할 코드를 입력해 주세요.', retry: false },
  INVALID_INPUT: { message: '서버가 코드 입력을 읽을 수 없어요.', retry: false },
  UNREADABLE_INPUT: { message: '서버가 코드 입력을 읽을 수 없어요.', retry: false },
  INPUT_TOO_LARGE: { message: '현재 검사에서 처리할 수 있는 입력 크기를 넘었어요.', retry: false },
  AI_INPUT_TOO_LARGE: { message: '현재 AI 검사 입력은 1MB까지 받을 수 있어요.', retry: false },
  OPENAI_KEY_MISSING: { message: '서버에 OpenAI API 키가 설정되지 않았어요. 기본 규칙으로도 검사할 수 있어요.', retry: false },
  OPENAI_KEY_INVALID: { message: 'OpenAI API 키가 거부됐어요. 서버 설정을 확인해 주세요.', retry: false },
  OPENAI_QUOTA_EXCEEDED: { message: 'OpenAI 할당량 또는 잔액이 부족해요. 사용량 설정을 확인해 주세요.', retry: false },
  OPENAI_RATE_LIMITED: { message: 'OpenAI가 사용량을 제한했어요. 현재 서버 응답으로는 일시 제한인지 할당량 부족인지 구분할 수 없어요.', retry: false },
  OPENAI_TEMPORARY_RATE_LIMIT: { message: '일시적으로 요청이 많아요. 잠시 후 다시 시도해 주세요.', retry: true },
  OPENAI_UNAVAILABLE: { message: 'OpenAI에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.', retry: true },
  OPENAI_BAD_RESPONSE: { message: 'AI 응답을 검사 결과로 읽을 수 없어요.', retry: false },
  AI_PLAIN_LANGUAGE_FAILED: { message: '검사 설명을 읽기 쉽게 바꾸지 못했어요.', retry: false },
  INSPECTION_FAILED: { message: '서버에서 검사를 완료하지 못했어요. 잠시 후 다시 시도해 주세요.', retry: true },
  PERMISSION_DENIED: { message: '저장소 또는 산출물을 사용할 권한이 없어요.', retry: false },
  CONNECTION_FAILED: { message: '서버에 연결하지 못했어요. 연결 상태를 확인해 주세요.', retry: true },
  PREVIEW_FAILED: { message: '이 입력으로 화면 미리보기를 만들지 못했어요.', retry: false },
  PARTIAL_FAILURE: { message: '일부 검사만 완료됐어요. 확인하지 못한 범위가 남아 있어요.', retry: false },
  engine_timeout: { message: '검사가 너무 오래 걸려 중단됐어요.', retry: true },
};

export function errorInfo(code, status) {
  if (Object.hasOwn(scanErrors, code)) return scanErrors[code];
  if (status === 401 || status === 403) return scanErrors.PERMISSION_DENIED;
  return unknown;
}
