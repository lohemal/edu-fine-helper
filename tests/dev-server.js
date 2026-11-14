// 개발용 정적 서버: tests/editor-harness.html 등을 일반 브라우저에서 열기 위한 용도.
// 사용: node tests/dev-server.js  →  http://localhost:8765/tests/editor-harness.html
const http = require('http');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 8765;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  // 루트 주소는 하네스로 이동시킨다(상대 경로 스크립트가 올바르게 로드되도록).
  if (url === '/') { res.writeHead(302, { Location: '/tests/editor-harness.html' }); return res.end(); }
  const file = path.normalize(path.join(ROOT, url === '/' ? '/tests/editor-harness.html' : url));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`dev server: http://localhost:${PORT}/tests/editor-harness.html`));
