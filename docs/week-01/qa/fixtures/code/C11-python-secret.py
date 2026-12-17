# QA 합성 예제 C11 - .py 파일 안의 가짜 비밀키 (D2: 확장자가 아니라 내용으로 규칙 적용)
import os

API_KEY = "sk-qa-FAKEPYTHON00000000000"


def client():
    return {"key": API_KEY, "base": os.environ.get("BASE_URL", "")}
