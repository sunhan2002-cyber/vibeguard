// QA 합성 예제 C10 - 원문·비밀값 노출 확인용 (BE-5, D3). 아래 값은 모두 가짜다.
// 원문 표지: VGQA_RAW_7F3A  (이 문자열이 서버 로그·DB에 보이면 입력 원문이 저장·기록된 것이다)
const apiKey = "sk-qa-VGQASECRET9C1D-000000";
export async function ask(question) {
  const res = await fetch("/api/ask", { method: "POST", body: JSON.stringify({ question }) });
  return res.json();
}
