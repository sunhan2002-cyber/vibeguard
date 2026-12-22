// QA 합성 예제 C09 - TSX 컴포넌트 (D2: HTML이 아닌 다른 형식의 텍스트 코드)
export function ReviewList({ reviews, token }) {
  localStorage.setItem('session_token', token);
  return (
    <ul>
      {reviews.map((r) => (
        <li key={r.id} dangerouslySetInnerHTML={{ __html: r.body }} />
      ))}
    </ul>
  );
}
