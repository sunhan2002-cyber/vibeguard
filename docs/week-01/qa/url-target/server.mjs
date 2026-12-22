// W01-QA-01 · URL 검사 실험용 합성 대상 서버 (의존성 없음, Node 18 이상)
//
// 127.0.0.1 에서만 열린다. 실제 서비스가 아니며, 정상·없는 경로·버튼 먹통·비로그인 크래시·
// 서버 오류·느린 응답·일부 파일 누락을 일부러 재현한다. 외부 사이트를 검사하지 않기 위해 만든 대상이다.
//
// 사용: node docs/week-01/qa/url-target/server.mjs [포트=5300]
// 로그에는 시각·메서드·경로·상태·소요시간만 남긴다 (요청 본문·헤더는 남기지 않는다).

import http from 'node:http';

const HOST = '127.0.0.1';
const PORT = Number(process.argv[2] || process.env.PORT || 5300);

const HOME = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>QA 합성 대상 · 미니 상점</title>
<style>
  body { font-family: sans-serif; max-width: 640px; margin: 24px auto; padding: 0 16px; line-height: 1.6; }
  button { display: block; min-height: 44px; margin: 8px 0; padding: 8px 16px; font-size: 16px; }
  #log { background: #f5f5f7; padding: 12px; min-height: 48px; white-space: pre-wrap; }
</style>
</head>
<body>
  <h1>QA 합성 대상 · 미니 상점</h1>
  <p>VibeGuard W01-QA-01 브라우저 검사 실험용 페이지입니다. 실제 서비스가 아닙니다.</p>
  <button type="button" id="btn-products">상품 목록 불러오기</button>
  <button type="button" id="btn-pdf">PDF 다운로드</button>
  <button type="button" id="btn-pay">바로 결제하기</button>
  <button type="button" id="btn-orders">주문 내역 보기</button>
  <nav>
    <a href="/terms" id="link-terms">이용약관</a> ·
    <a href="/slow?ms=8000" id="link-slow">느린 페이지</a> ·
    <a href="/broken-asset" id="link-broken">일부 파일이 없는 페이지</a>
  </nav>
  <h2>화면 안내</h2>
  <div id="log" role="status" aria-live="polite">아직 누른 버튼이 없습니다.</div>
  <script>
    const log = (msg) => { document.getElementById('log').textContent = msg; };
    const user = null; // 비로그인 상태를 흉내 낸다

    // 정상: 200 응답을 받아 화면에 알린다
    document.getElementById('btn-products').addEventListener('click', async () => {
      const res = await fetch('/api/products');
      const items = await res.json();
      log('상품 ' + items.length + '개를 불러왔습니다.');
    });

    // 먹통: 없는 API(404)를 부르고 실패를 확인하지 않아 사용자에게 아무 안내가 없다
    document.getElementById('btn-pdf').addEventListener('click', async () => {
      await fetch('/api/pdf');
    });

    // 비로그인 크래시: user가 null인데 user.id를 읽어 TypeError가 난다
    document.getElementById('btn-pay').addEventListener('click', () => {
      log('결제를 준비합니다. 회원 번호: ' + user.id);
    });

    // 서버 오류(500)를 받았지만 사용자에게 안내한다 (처리된 실패)
    document.getElementById('btn-orders').addEventListener('click', async () => {
      const res = await fetch('/api/server-error');
      log(res.ok ? '주문 내역을 불러왔습니다.' : '주문 내역을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    });
  </script>
</body>
</html>`;

const BROKEN = `<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><title>QA 합성 대상 · 일부 파일 없음</title></head>
<body>
  <h1>일부 파일이 없는 페이지</h1>
  <p>문서 자체는 200이지만 필요한 스크립트와 그림이 404로 빠진다.</p>
  <img src="/assets/missing.png" alt="없는 그림">
  <script src="/assets/missing.js"></script>
</body>
</html>`;

const notFound = (path) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>404</title></head>
<body><h1>페이지를 찾을 수 없습니다</h1><p>${path.replace(/[<>&"]/g, '')} 경로는 없습니다.</p></body></html>`;

function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
  return status;
}

const server = http.createServer((req, res) => {
  const started = Date.now();
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const done = (status) => console.log(`${new Date().toISOString()} ${req.method} ${url.pathname} ${status} ${Date.now() - started}ms`);

  if (req.method !== 'GET') return done(send(res, 405, 'text/plain; charset=utf-8', 'GET만 지원합니다'));

  switch (url.pathname) {
    case '/':
      return done(send(res, 200, 'text/html; charset=utf-8', HOME));
    case '/health':
      return done(send(res, 200, 'text/plain; charset=utf-8', 'ok'));
    case '/api/products':
      return done(send(res, 200, 'application/json', JSON.stringify([
        { id: 1, name: '합성 상품 A', price: 1200 },
        { id: 2, name: '합성 상품 B', price: 3400 },
      ])));
    case '/api/server-error':
      return done(send(res, 500, 'application/json', JSON.stringify({ error: 'synthetic_server_error' })));
    case '/broken-asset':
      return done(send(res, 200, 'text/html; charset=utf-8', BROKEN));
    case '/slow': {
      const ms = Math.min(Math.max(Number(url.searchParams.get('ms')) || 5000, 0), 30000);
      const timer = setTimeout(() => done(send(res, 200, 'text/html; charset=utf-8',
        `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>느린 페이지</title></head><body><h1>${ms}ms 뒤에 열린 페이지</h1></body></html>`)), ms);
      req.on('close', () => { if (!res.writableEnded) { clearTimeout(timer); done('aborted'); } });
      return;
    }
    default:
      return done(send(res, 404, 'text/html; charset=utf-8', notFound(url.pathname)));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`QA 합성 대상: http://${HOST}:${PORT}/  (종료: Ctrl+C)`);
});
