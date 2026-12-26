// 시험용 '바깥 서버'. 격리된 화면에서 나온 통신이 하나라도 닿으면 종류별로 센다. 제품 실행에는 쓰지 않는다.
import dgram from 'node:dgram';
import net from 'node:net';

export async function startCanary() {
  const hits = {};
  const hit = (name) => { hits[name] = (hits[name] || 0) + 1; };
  // HTTP보다 아래 단계에서 받아, 요청 없이 연결만 맺은 경우도 센다.
  const tcp = net.createServer((socket) => {
    let named = false;
    socket.on('error', () => {});
    socket.once('data', (data) => {
      named = true;
      hit(/^[A-Z]+ \/([\w-]*)/.exec(data.toString('latin1'))?.[1] || '알 수 없는 TCP 자료');
      socket.end('HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n');
    });
    socket.once('close', () => { if (!named) hit('연결만 맺음'); });
  });
  const udp = dgram.createSocket('udp4');
  const isStun = (data) => data.length >= 20 && data.readUInt32BE(4) === 0x2112a442;
  udp.on('message', (data) => hit(isStun(data) ? 'webrtc(UDP)' : 'webtransport(UDP)'));
  await new Promise((resolve) => tcp.listen(0, '127.0.0.1', resolve));
  const { port } = tcp.address();
  await new Promise((resolve) => udp.bind(port, '127.0.0.1', resolve));
  return {
    port,
    close() {
      tcp.close();
      udp.close();
      return Object.fromEntries(Object.entries(hits).sort());
    },
  };
}
