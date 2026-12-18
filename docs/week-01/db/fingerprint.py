"""VibeGuard 입력 지문(HMAC-SHA256) 계약안의 참조 구현. 2026-12-19 민우(DB).

Q-DB2 B 결정: 원본 코드 대신 서버 비밀키로 만든 HMAC-SHA256 지문만 저장한다.
이 파일은 원광(백엔드)이 같은 규칙으로 구현했는지 시험 벡터로 맞춰 보기 위한 것이다.
제품 서버의 구현 위치나 언어를 정하지 않는다.

저장 형식:  hmac-sha256:<키 ID>:<소문자 16진수 64자>
입력 정규화(계약안):
  1. 요청의 code 문자열을 그대로 쓴다. 앞뒤 공백, 들여쓰기, 대소문자, 유니코드 형태는 바꾸지 않는다.
  2. 맨 앞의 BOM(U+FEFF) 한 개만 뗀다.
  3. 줄바꿈 CRLF와 CR을 LF로 바꾼다. 운영체제만 다른 같은 코드를 같은 입력으로 본다.
  4. UTF-8로 인코딩해 HMAC-SHA256을 계산한다.
키는 서버 환경 변수 등으로 주입하고 저장소·로그·DB에 남기지 않는다. 키 ID는 키 교체를 구별하는 이름이다.
"""

import hashlib
import hmac

PREFIX = "hmac-sha256"


def normalize(code: str) -> str:
    if code.startswith("\ufeff"):
        code = code[1:]
    return code.replace("\r\n", "\n").replace("\r", "\n")


def fingerprint(key: bytes, key_id: str, code: str) -> str:
    if not key:
        raise ValueError("빈 키로는 지문을 만들지 않는다")
    if not key_id or ":" in key_id or len(key_id) > 16:
        raise ValueError("키 ID는 1~16자, ':' 없이")
    digest = hmac.new(key, normalize(code).encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{PREFIX}:{key_id}:{digest}"
