// 캡처 이미지를 픽셀로 읽는다. 빈 화면 판정과, 보고한 좌표가 실제 그림 위치와 같은지 확인할 때 쓴다.
import { inflateSync } from 'node:zlib';

function openPng(buffer) {
  let header;
  const compressed = [];
  for (let at = 8; at < buffer.length;) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString('latin1', at + 4, at + 8);
    const body = buffer.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), channels: { 2: 3, 6: 4 }[body[9]] };
      if (body[8] !== 8 || !header.channels || body[12] !== 0) throw new Error('지원하지 않는 PNG 형식');
    } else if (type === 'IDAT') compressed.push(body);
    at += length + 12;
  }
  return { ...header, compressed: Buffer.concat(compressed) };
}

function* readRows({ width, height, channels, compressed }) {
  const raw = inflateSync(compressed);
  const stride = width * channels;
  let above = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const filter = raw[start];
    const row = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    for (let x = 0; filter && x < stride; x++) {
      const left = x >= channels ? row[x - channels] : 0;
      const up = above[x];
      if (filter === 1) row[x] += left;
      else if (filter === 2) row[x] += up;
      else if (filter === 3) row[x] += (left + up) >> 1;
      else {
        const corner = x >= channels ? above[x - channels] : 0;
        const guess = left + up - corner;
        const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
        row[x] += a <= b && a <= c ? left : b <= c ? up : corner;
      }
    }
    yield row;
    above = row;
  }
}

export function pngSize(buffer) {
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

export function decodePng(buffer) {
  const png = openPng(buffer);
  return { width: png.width, height: png.height, channels: png.channels, data: Buffer.concat([...readRows(png)]) };
}

// 모든 점이 같은 색이면 사용자가 보기에 빈 화면이다. 다른 색을 만나는 즉시 끝낸다.
export function isSingleColor(buffer) {
  const png = openPng(buffer);
  let first = null;
  for (const row of readRows(png)) {
    first ??= row.subarray(0, png.channels);
    for (let x = 0; x < row.length; x++) if (row[x] !== first[x % png.channels]) return false;
  }
  return true;
}

// 지정한 색이 차지하는 영역. 없으면 null.
export function findColorBox({ width, height, channels, data }, [r, g, b]) {
  let box = null;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * channels;
      if (data[at] !== r || data[at + 1] !== g || data[at + 2] !== b) continue;
      if (!box) box = { left: x, top: y, right: x, bottom: y };
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
      box.bottom = y;
    }
  }
  return box && { x: box.left, y: box.top, width: box.right - box.left + 1, height: box.bottom - box.top + 1 };
}
