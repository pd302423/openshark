// Service worker for the hosted version (GitHub Pages or any plain web server). `npm start` does not use it.
// 1. It adds the two headers that make the page "cross-origin isolated", which the browser engine needs
//    to run on several CPU cores. Plain hosts such as GitHub Pages cannot send these headers themselves.
//    This is the approach of coi-serviceworker by Guido Zuidhof.
// 2. It keeps a copy of the app, so the app opens and analyses games offline after the first visit.
const VERSION = 'openshark-2.27.0';
const APP = ['./', 'index.html', '404.html', 'signin.html', 'css/app.css', 'css/shell.css', 'css/review.css', 'css/workspace.css', 'css/friends.css', 'css/friend-library.css', 'css/match.css', 'css/landing.css', 'favicon.svg', 'manifest.webmanifest', 'sample/opera-game.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
  ...['pwa', 'main', 'util', 'settings', 'store', 'chessx', 'book-data', 'book', 'pgn', 'classify', 'coach', 'move-intent', 'engine', 'analyzer', 'request-guard', 'sync-limits',
    'board', 'sound', 'crab', 'friends', 'friend-library', 'match', 'match-rules', 'auth-modal', 'landing', 'review-export', 'crab-voice', 'watch', 'insights', 'practice', 'tactics', 'trainer', 'bots', 'voice', 'load', 'review', 'live', 'library', 'stats', 'import', 'sync', 'signin', 'firebase-config', 'account'].map(f => 'js/' + f + '.js'),
  ...['cburnett', 'merida', 'chessnut', 'fantasy'].flatMap(s => ['K', 'Q', 'R', 'B', 'N', 'P'].flatMap(p => ['pieces/' + s + '/w' + p + '.svg', 'pieces/' + s + '/b' + p + '.svg']))];
// the multi-threaded engine, which this worker makes usable
const ENGINE = ['engine/stockfish-19-lite.js', 'engine/stockfish-19-lite.wasm'];
const CHESSJS = 'https://cdnjs.cloudflare.com/ajax/libs/chess.js/0.10.3/chess.min.js';
// files whose names change when their content does: served from the copy without asking the network
const FIXED = /\/(engine|pieces|icons)\/|^https:\/\/(cdnjs\.cloudflare\.com|fonts\.gstatic\.com|www\.gstatic\.com\/firebasejs)\//;
const CDN = new Set(['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'www.gstatic.com']);

// Take over at once, so the first visit reloads within a moment. The offline copy is made afterwards,
// when the page asks for it, because page requests would wait for a long install or activate step.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // only this app's own old copies: other sites on the same host (pd302423.github.io/...) share the cache store
    for (const k of await caches.keys()) if ((k !== VERSION && /^(openshark|cgr)-/.test(k)) || (/^osk-vendor-/.test(k) && k !== VENDOR) || /^(supertonic-2|crab-audio|crab-audio-2|kokoro-voices|transformers-cache)$/.test(k)) await caches.delete(k);   // (the crab's old voice: its model and lines)
    await self.clients.claim();
  })());
});
self.addEventListener('message', e => {
  if (e.data === 'claim') e.waitUntil(self.clients.claim()); // a page loaded with Shift+Reload is not controlled
  if (e.data === 'precache') e.waitUntil(precache());
});
// copy whatever is not stored yet, a few files at a time; a missing file does not stop the rest
async function precache() {
  const c = await caches.open(VERSION), todo = [];
  for (const u of [...APP, ...ENGINE]) if (!(await c.match(u))) todo.push(new Request(u, { cache: 'reload' }));
  if (!(await c.match(CHESSJS))) todo.push(new Request(CHESSJS, { mode: 'cors', credentials: 'omit' }));
  for (let i = 0; i < todo.length; i += 6) await Promise.all(todo.slice(i, i + 6).map(r => c.add(r).catch(() => {})));
}

const isolate = r => {
  if (!r || r.status === 0 || r.type === 'opaque' || r.type === 'opaqueredirect') return r;
  const h = new Headers(r.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  // a new response also drops the "redirected" flag, which browsers refuse for pages
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
};

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || (req.cache === 'only-if-cached' && req.mode !== 'same-origin')) return;
  const url = new URL(req.url), scope = new URL(self.registration.scope);
  if (url.origin === scope.origin) {
    if (!url.pathname.startsWith(scope.pathname) || url.pathname.startsWith(scope.pathname + 'api/')) return;
    if (url.pathname === scope.pathname + 'signin.html') return;   // left out of isolation, so Google's sign-in window can report back
    e.respondWith(own(req, url));
  } else if (CDN.has(url.hostname)) e.respondWith(cdn(req));
  // everything else, such as the chess.com and lichess APIs, goes straight to the network
});

// the app's own files: the network first, so updates arrive at once; the copy when offline
// (third-party libraries in vendor/ never change under the same name: kept in their own cache across releases)
const VENDOR = 'osk-vendor-3';
async function own(req, url) {
  if (url.pathname.includes('/vendor/')) {
    const v = await caches.open(VENDOR), hit = await v.match(req, { ignoreSearch: true }); if (hit) return isolate(hit);
    try { const res = await fetch(req); if (res.ok && res.type === 'basic') v.put(req, res.clone()).catch(() => {}); return isolate(res); }
    catch (err) { return Response.error(); }
  }
  const c = await caches.open(VERSION);
  if (FIXED.test(url.href)) { const hit = await c.match(req, { ignoreSearch: true }); if (hit) return isolate(hit); }
  try {
    // revalidate with the server: GitHub Pages lets browsers reuse files for 10 minutes, which would
    // otherwise serve old (or a mix of old and new) files right after an update
    const res = await fetch(req, FIXED.test(url.href) ? {} : { cache: 'no-cache' });
    if (res.ok && res.type === 'basic' && !url.search) c.put(req, res.clone()).catch(() => {});
    return isolate(res);
  } catch (err) {
    const hit = (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? (await c.match('./')) || (await c.match('index.html')) : null);
    return hit ? isolate(hit) : Response.error();
  }
}
// chess.js and the fonts: from the copy when there is one (the font list is refreshed in the background)
async function cdn(req) {
  const c = await caches.open(VERSION), hit = await c.match(req);
  const net = fetch(req).then(res => { if (res.ok && res.type === 'cors') c.put(req, res.clone()).catch(() => {}); return res; });
  if (hit) { if (!FIXED.test(req.url)) net.catch(() => {}); return hit; }
  return net.catch(() => Response.error());
}
