#!/usr/bin/env node
// OpenShark: a small local web server with no dependencies.
// - serves the app with the headers that let the browser engine use every CPU core
// - runs chess engines installed on this computer and connects them to the page
// It only listens on this computer (127.0.0.1) and only talks to its own page.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = __dirname;
const PORT = +process.env.PORT || 8642;
const HOST = '127.0.0.1';
const ORIGINS = new Set(['http://127.0.0.1:' + PORT, 'http://localhost:' + PORT]);
const HOSTS = new Set(['127.0.0.1:' + PORT, 'localhost:' + PORT]);
const NO_OPEN = process.argv.includes('--no-open') || !!process.env.NO_OPEN;
const PUBLIC = new Set(['index.html', '404.html', 'signin.html', 'favicon.svg', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'engine', 'icons', 'pieces', 'sample', 'sounds', 'vendor']);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.png': 'image/png', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8' };
const CSP = ["default-src 'self'", "script-src 'self' https://cdnjs.cloudflare.com https://www.gstatic.com 'wasm-unsafe-eval'", "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src https://fonts.gstatic.com", "img-src 'self' data: blob:", "media-src 'self' blob: data:", "connect-src 'self' ws://127.0.0.1:" + PORT + " ws://localhost:" + PORT + " https://api.chess.com https://lichess.org https://*.googleapis.com", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'"].join('; ');

// the sign-in page is the one page left out of cross-origin isolation: Google's sign-in window must report back to it
// (its own policy is in signin.html)
function headers(res, type, extra, plain) {
  if (!plain) {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Content-Security-Policy', CSP);
  }
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (type) res.setHeader('Content-Type', type);
  for (const k in extra || {}) res.setHeader(k, extra[k]);
}
function send(res, code, body, type = 'text/plain; charset=utf-8') { headers(res, type); res.statusCode = code; res.end(body); }
const json = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8');

/* ---------- engines ---------- */
const KNOWN = { stockfish: 'Stockfish', lc0: 'Leela Chess Zero', berserk: 'Berserk', obsidian: 'Obsidian', ethereal: 'Ethereal', dragon: 'Komodo Dragon', komodo: 'Komodo', rubichess: 'RubiChess', koivisto: 'Koivisto', caissa: 'Caissa', viridithas: 'Viridithas', stormphrax: 'Stormphrax', alexandria: 'Alexandria', seer: 'Seer', igel: 'Igel', clover: 'Clover', torch: 'Torch', arasan: 'Arasan', crafty: 'Crafty' };
const isExe = f => { try { const s = fs.statSync(f); if (!s.isFile()) return false; if (process.platform === 'win32') return /\.exe$/i.test(f); fs.accessSync(f, fs.constants.X_OK); return true; } catch (e) { return false; } };
function discover() {
  const out = [], seen = new Set();
  const add = e => { const real = (() => { try { return fs.realpathSync(e.cmd); } catch (x) { return e.cmd; } })(); if (seen.has(real) || !isExe(e.cmd)) return; seen.add(real); out.push(e); };
  try { // installed by npm run setup
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'engines', 'installed.json'), 'utf8'));
    for (const e of j.engines || []) add({ id: 'setup-' + e.id, name: e.name, cmd: path.resolve(ROOT, 'engines', e.path), args: [], options: {}, from: 'installed by setup' });
  } catch (e) { /* setup not run */ }
  try { // added by the user
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'engines.json'), 'utf8'));
    const one = s => String(s).replace(/[\r\n]+/g, ' ').trim();
    (Array.isArray(j) ? j : j.engines || []).forEach((e, i) => {
      if (!e || typeof e.path !== 'string') return;
      const options = {}; for (const [k, v] of Object.entries(e.options && typeof e.options === 'object' ? e.options : {})) options[one(k)] = one(v);
      add({ id: 'cfg-' + i, name: one(e.name || path.basename(e.path)), cmd: path.resolve(ROOT, e.path), args: Array.isArray(e.args) ? e.args.map(String) : [], options, from: 'engines.json' });
    });
  } catch (e) { if (e.code !== 'ENOENT') console.warn('  engines.json could not be read: ' + e.message); }
  try { // dropped into the engines folder (the folder itself or one level down)
    const dir = path.join(ROOT, 'engines'), skip = /\.(json|md|txt|nnue|nn|pb|onnx|gz|zip|tar|7z|so|dylib|dll|sh|bat|cmd|ps1|bin|cfg|ini|log)$/i;
    const pretty = f => { const b = path.basename(f).replace(/\.exe$/i, ''), k = Object.keys(KNOWN).find(x => b.toLowerCase().startsWith(x)); return k ? KNOWN[k] + (b.toLowerCase() === k ? '' : ' · ' + b) : b; };
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      const files = e.isFile() ? [p] : e.isDirectory() ? fs.readdirSync(p, { withFileTypes: true }).filter(x => x.isFile()).map(x => path.join(p, x.name)) : [];
      for (const f of files.slice(0, 30)) if (!skip.test(f)) add({ id: 'dir-' + path.relative(dir, f).split(path.sep).join('/'), name: pretty(f), cmd: f, args: [], options: {}, from: 'engines folder' });
    }
  } catch (e) { /* no engines folder */ }
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean), ext = process.platform === 'win32' ? '.exe' : '';
  for (const [bin, name] of Object.entries(KNOWN)) for (const d of dirs) {
    const f = path.join(d, bin + ext);
    if (isExe(f)) { add({ id: 'path-' + bin, name, cmd: f, args: [], options: {}, from: 'found on PATH' }); break; }
  }
  return out;
}
let ENGINES = discover();
const webFull = () => ['stockfish-19.js', 'stockfish-19.wasm'].every(f => fs.existsSync(path.join(ROOT, 'engine', 'web-full', f)));

// Only these commands reach an engine, so the page cannot make it read or write files.
const OK_CMD = /^(uci|isready|ucinewgame|stop|ponderhit|go(?: (?:depth|nodes|movetime|mate|multipv) \d+| infinite)*|position (?:startpos|fen [1-8pnbrqkPNBRQK/]{15,92} [wb] (?:-|[KQkq]{1,4}) (?:-|[a-h][36]) \d{1,3} \d{1,4})(?: moves(?: [a-h][1-8][a-h][1-8][qrbn]?)+)?|setoption name (?:Threads|Hash|MultiPV|UCI_AnalyseMode|UCI_ShowWDL|Contempt|Analysis Contempt|Clear Hash)(?: value [\w.-]{1,12})?)$/;
// Each engine is a WebSocket: commands go in as text messages, engine output comes back as text.
// (WebSockets are not held to the browser's limit of 6 open HTTP connections per site, which an
// engine per connection would quickly use up.) The process is killed when its socket closes.
let live = 0;
const procs = new Set();
function openEngine(req, sock, id) {
  const e = ENGINES.find(x => x.id === id);
  const key = req.headers['sec-websocket-key'];
  if (!e || !key || req.headers['sec-websocket-version'] !== '13' || !/websocket/i.test(req.headers.upgrade || '')) { sock.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); return; }
  if (live >= 24) { sock.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n'); return; }
  let proc;
  try { proc = spawn(e.cmd, e.args, { cwd: path.dirname(e.cmd), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); }
  catch (err) { sock.end('HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\n'); return; }
  live++; procs.add(proc);
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  sock.setNoDelay(true);
  let open = true, ready = false, out = '', inb = Buffer.alloc(0), frag = '';
  const frame = (op, data) => {
    const p = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8'), n = p.length;
    const h = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127, 0, 0, 0, 0]), Buffer.from([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255])]);
    if (open) sock.write(Buffer.concat([h, p]));
  };
  const close = (code, why) => {
    if (!open) return;
    const r = Buffer.from(String(why || '').slice(0, 100), 'utf8');
    frame(0x8, Buffer.concat([Buffer.from([code >> 8, code & 255]), r]));
    open = false; sock.end();
  };
  const done = () => { if (proc) { live--; procs.delete(proc); kill(proc); proc = null; } };
  proc.stdout.on('data', d => {
    out += d.toString('utf8');
    const i = out.lastIndexOf('\n'); if (i < 0) return;
    const lines = out.slice(0, i).replace(/\r/g, ''); out = out.slice(i + 1);
    if (lines) frame(0x1, lines);
  });
  proc.on('error', err => close(1011, 'could not start: ' + err.code));
  proc.on('exit', code => close(1011, 'exit code ' + code));
  proc.stdin.on('error', () => {});
  const command = c => {
    if (!OK_CMD.test(c)) { console.warn('  blocked engine command: ' + c.slice(0, 60)); return; }
    if (c === 'isready' && !ready) { ready = true; for (const [k, v] of Object.entries(e.options)) proc.stdin.write('setoption name ' + k + ' value ' + v + '\n'); }
    proc.stdin.write(c + '\n');
  };
  sock.on('data', d => {
    inb = Buffer.concat([inb, d]);
    while (inb.length >= 2) {
      const fin = inb[0] & 0x80, op = inb[0] & 0x0f, masked = inb[1] & 0x80;
      let n = inb[1] & 0x7f, at = 2;
      if (n === 126) { if (inb.length < 4) return; n = inb.readUInt16BE(2); at = 4; }
      else if (n === 127) { if (inb.length < 10) return; if (inb.readUInt32BE(2) !== 0) { close(1009, 'too big'); return; } n = inb.readUInt32BE(6); at = 10; }
      if (!masked || n > 65536) { close(1002, 'bad frame'); return; }
      if (inb.length < at + 4 + n) return;
      const m = inb.subarray(at, at + 4), p = Buffer.from(inb.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) p[i] ^= m[i & 3];
      inb = inb.subarray(at + 4 + n);
      if (op === 0x8) { close(1000, ''); return; }
      if (op === 0x9) { frame(0xA, p); continue; }
      if (op !== 0x1 && op !== 0x0) continue;
      frag += p.toString('utf8'); if (frag.length > 65536) { close(1009, 'too big'); return; }
      if (!fin) continue;
      const msg = frag; frag = '';
      if (proc) for (const c of msg.split('\n')) if (c) command(c);
    }
  });
  sock.on('close', () => { open = false; done(); });
  sock.on('error', () => { open = false; done(); });
}
function kill(p) { if (p.exitCode != null || p.killed) return; try { p.stdin.write('quit\n'); } catch (e) { /* closed */ } setTimeout(() => { if (p.exitCode == null) p.kill('SIGKILL'); }, 1500).unref(); }

/* ---------- static files ---------- */
// an address that isn't part of the app: a page asked for in the browser gets 404.html, anything else a short message
function notFound(req, res) {
  if (!/text\/html/.test(req.headers.accept || '')) return send(res, 404, 'Not found');
  fs.readFile(path.join(ROOT, '404.html'), (err, buf) => err ? send(res, 404, 'Not found') : send(res, 404, buf, MIME['.html']));
}
function serveFile(req, res, p) {
  let rel;
  try { rel = decodeURIComponent(p); } catch (e) { return send(res, 400, 'Bad path'); }
  if (rel === '/' || rel === '') rel = '/index.html';
  rel = path.posix.normalize(rel).replace(/^\/+/, '');
  const top = rel.split('/')[0];
  if (!PUBLIC.has(top) || rel.split('/').some(s => s.startsWith('.'))) return notFound(req, res);
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep)) return send(res, 403, 'Forbidden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return notFound(req, res);
    const ext = path.extname(file).toLowerCase();
    headers(res, MIME[ext] || 'application/octet-stream', { 'Content-Length': st.size, 'Cache-Control': /^(engine|pieces|vendor)\//.test(rel) ? 'public, max-age=86400' : 'no-cache' }, rel === 'signin.html');
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  // refuse requests that do not come from this app's own page (blocks DNS rebinding and other sites)
  if (!HOSTS.has(req.headers.host || '')) return send(res, 403, 'Forbidden');
  const origin = req.headers.origin, site = req.headers['sec-fetch-site'];
  const url = new URL(req.url, 'http://' + req.headers.host), p = url.pathname;
  // one address for the page, so the browser keeps saved games in one place
  if (req.headers.host.startsWith('localhost:') && !p.startsWith('/api/') && (req.method === 'GET' || req.method === 'HEAD')) { res.statusCode = 302; res.setHeader('Location', 'http://' + HOST + ':' + PORT + req.url); return res.end(); }
  if (p.startsWith('/api/')) {
    if ((origin && !ORIGINS.has(origin)) || (site && site !== 'same-origin' && site !== 'none')) return send(res, 403, 'Forbidden');
    if (p === '/api/ping') return json(res, 200, { app: 'openshark' });
    if (p === '/api/engines' && req.method === 'GET') { ENGINES = discover(); return json(res, 200, { engines: ENGINES.map(e => ({ id: e.id, name: e.name, from: e.from })), webFull: webFull() }); }
    return json(res, 404, { error: 'Not found' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  serveFile(req, res, p);
});

server.on('upgrade', (req, sock) => {
  sock.on('error', () => {});
  const origin = req.headers.origin, p = new URL(req.url, 'http://' + HOST).pathname;
  if (!HOSTS.has(req.headers.host || '') || !ORIGINS.has(origin || '') || p !== '/api/engine/ws') { sock.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
  openEngine(req, sock, new URL(req.url, 'http://' + HOST).searchParams.get('id') || '');
});

const url = 'http://' + HOST + ':' + PORT + '/';
function openBrowser() {
  if (NO_OPEN) return;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { const c = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }); c.on('error', () => {}); c.unref(); } catch (e) { /* no browser launcher */ }
}
server.on('error', err => {
  if (err.code !== 'EADDRINUSE') { console.error(err.message); process.exit(1); }
  http.get({ host: HOST, port: PORT, path: '/api/ping', headers: { host: HOST + ':' + PORT } }, r => {
    let b = ''; r.on('data', d => { b += d; }); r.on('end', () => {
      if (/openshark|chess-game-review/.test(b)) { console.log('\n  OpenShark is already running at ' + url + '\n'); openBrowser(); process.exit(0); }
      fail();
    });
  }).on('error', fail);
  function fail() { console.error('\n  Port ' + PORT + ' is in use by another program. Start on another port with:\n    PORT=8643 npm start\n  (saved games belong to the port, so use the same one each time)\n'); process.exit(1); }
});
server.listen(PORT, HOST, () => {
  const full = webFull(), setup = ENGINES.some(e => e.from === 'installed by setup');
  console.log('\n  OpenShark is running at ' + url);
  console.log('  Engines: Stockfish 19 ' + (full ? 'Lite and Full' : 'Lite') + ' in the browser' + (ENGINES.length ? ', plus ' + ENGINES.map(e => e.name + ' (' + e.from + ')').join(', ') : ''));
  if (!full || !setup) console.log('  For the full-strength network on all your CPU cores, run: npm run setup');
  console.log('  Saved games stay in your browser. Press Ctrl+C to stop.\n');
  openBrowser();
});
const bye = () => { for (const p of procs) { try { p.kill(); } catch (e) { /* gone */ } } process.exit(0); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
