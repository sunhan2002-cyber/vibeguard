// 크기 한도를 시험하는 합성 화면. 32바이트짜리 목록 항목을 채우고 남는 자리는 줄바꿈으로 메워, 정확히 bytes바이트를 만든다.
export function bigPage(bytes) {
  const row = '<li>합성 항목입니다</li>\n';
  const head = '<!doctype html><meta charset="utf-8"><h1>큰 입력</h1><button id="count" type="button" onclick="this.textContent=document.querySelectorAll(\'li\').length+\'개\'">개수 세기</button><ul>\n';
  const page = head + row.repeat(Math.floor((bytes - Buffer.byteLength(head)) / Buffer.byteLength(row)));
  return page + '\n'.repeat(bytes - Buffer.byteLength(page));
}
