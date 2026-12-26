import { useState } from 'react';

export default function MemoBox() {
  const [text, setText] = useState('');
  return (
    <section>
      <img src="/banner.png" />
      <input value={text} onChange={(event) => setText(event.target.value)} />
      <button onClick={() => setText('')}>지우기</button>
    </section>
  );
}
