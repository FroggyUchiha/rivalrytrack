const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, 'dist');
const apiHandlers = {
  'fcuteam-player-search': require('./api/fcuteam-player-search'),
  'transfermarkt-search': require('./api/transfermarkt-search'),
  'transfermarkt-club-search': require('./api/transfermarkt-club-search')
};
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  if (url.pathname.startsWith('/api/')) {
    const name = path.basename(url.pathname).replace(/\\.js$/, '');
    const handler = apiHandlers[name];
    if (!handler) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'API route not found.' }));
    }
    req.query = Object.fromEntries(url.searchParams.entries());
    res.status = code => { res.statusCode = code; return res; };
    res.json = body => {
      if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(body));
      return res;
    };
    try {
      await handler(req, res);
      if (!res.writableEnded) res.end();
    } catch (error) {
      console.error('API route failed:', name, error);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      if (!res.writableEnded) res.end(JSON.stringify({ error: 'Internal server error.' }));
    }
    return;
  }

  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { pathname = '/'; }
  // Serve the SPA entry point at the domain root. path.resolve(root, './')
  // resolves to root itself, which the previous containment check rejected
  // with 403 before the index.html fallback could run.
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const requested = path.resolve(root, '.' + safePath);
  const relative = path.relative(root, requested);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    res.writeHead(403); return res.end('Forbidden');
  }
  let file = requested;
  try {
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(root, 'index.html');
    res.writeHead(200, { 'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  } catch (error) {
    console.error('Static file error:', error);
    res.writeHead(500); res.end('Server error');
  }
});

const port = Number(process.env.PORT || 3000);
server.listen(port, '0.0.0.0', () => console.log('RivalryTrack listening on ' + port));
