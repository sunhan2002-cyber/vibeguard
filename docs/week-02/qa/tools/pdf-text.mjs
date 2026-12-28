import { inflateSync } from 'node:zlib';

// PDF에 적힌 글을 줄 단위로 읽는다. 글꼴이 글자 대신 번호를 쓰므로, 파일에 든 '번호 → 글자' 표(ToUnicode)로 되돌린다.
export function pdfLines(pdf) {
  const streams = [...pdf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map(([, body]) => {
    try { return inflateSync(Buffer.from(body, 'latin1')).toString('latin1'); } catch { return ''; }
  });
  const letters = new Map();
  for (const [, first, list] of streams.join('\n').matchAll(/<([0-9a-f]{4})> <[0-9a-f]{4}> \[([^\]]*)\]/gi)) {
    (list.match(/<[0-9a-f]*>/gi) ?? []).forEach((code, index) => {
      letters.set(Number.parseInt(first, 16) + index, Buffer.from(code.slice(1, -1), 'hex').swap16().toString('utf16le'));
    });
  }
  const textOf = (hex) => hex.match(/.{4}/g).map((code) => letters.get(Number.parseInt(code, 16)) ?? '?').join('');
  return streams.flatMap((stream) => [...stream.matchAll(/\[([^\]]*)\] TJ/g)]
    .map(([, line]) => [...line.matchAll(/<([0-9a-f]+)>/gi)].map(([, hex]) => textOf(hex)).join('')));
}
