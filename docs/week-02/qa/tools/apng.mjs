// 같은 크기의 PNG 캡처 여러 장을 움직이는 PNG(APNG) 한 장으로 묶는다. 브라우저에서 바로 재생된다.
import { crc32 } from 'node:zlib';

function chunk(type, body) {
  const named = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(named));
  return Buffer.concat([size, named, check]);
}

function readChunks(png) {
  const chunks = [];
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at);
    chunks.push({ type: png.toString('latin1', at + 4, at + 8), body: png.subarray(at + 8, at + 8 + size) });
    at += size + 12;
  }
  return chunks;
}

export function makeApng(frames, holdMs) {
  const header = readChunks(frames[0]).find(({ type }) => type === 'IHDR').body;
  const numbers = (...values) => Buffer.concat(values.map((value) => { const cell = Buffer.alloc(4); cell.writeUInt32BE(value); return cell; }));
  let order = 0;
  const parts = [frames[0].subarray(0, 8), chunk('IHDR', header), chunk('acTL', numbers(frames.length, 0))];
  frames.forEach((frame, index) => {
    const chunks = readChunks(frame);
    if (!chunks.find(({ type }) => type === 'IHDR').body.equals(header)) throw new Error('캡처 크기나 형식이 서로 다르다');
    const hold = Buffer.alloc(6);
    hold.writeUInt16BE(holdMs, 0);
    hold.writeUInt16BE(1000, 2);
    parts.push(chunk('fcTL', Buffer.concat([numbers(order++), header.subarray(0, 8), numbers(0, 0), hold])));
    for (const { body } of chunks.filter(({ type }) => type === 'IDAT')) {
      parts.push(index ? chunk('fdAT', Buffer.concat([numbers(order++), body])) : chunk('IDAT', body));
    }
  });
  return Buffer.concat([...parts, chunk('IEND', Buffer.alloc(0))]);
}
