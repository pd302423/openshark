// Import games: paste or open PGN, or fetch a player's games from chess.com or lichess.
import { task } from './load.js';
import { $, $$, esc, bus, toast, plural, sleep } from './util.js';
import { S, setS, addMe } from './settings.js';
import { splitGames, parseGame, meta } from './pgn.js';
import { db } from './store.js';
import { watch } from './watch.js';

let src = 'pgn', stopReq = false, running = false, onDone = null;
const dlg = () => $('#dImport');
const err = t => { $('#impErr').textContent = t || ''; };
let ptask = null;
const prog = (t, f) => { if (t && !ptask) ptask = task('Importing games'); if (ptask) { if (!t) { ptask.done(); ptask = null; } else if (f != null) ptask.set(f); } $('#impProg').textContent = t || ''; const p = $('#impPg'); p.hidden = f == null; if (f != null) p.firstElementChild.style.transform = 'scaleX(' + Math.max(0, Math.min(1, f)).toFixed(4) + ')'; };

export const importer = {
  init(done) {
    onDone = done;
    for (const b of $$('#dImport .seg button')) b.onclick = () => pick(b.dataset.i);
    $('#impGo').onclick = go;
    $('#impStop').onclick = () => { stopReq = true; };
    $('#impX').onclick = () => { if (!running) dlg().close(); };
    $('#pgnFile').onchange = e => { const f = e.target.files[0]; if (f) readFile(f); e.target.value = ''; };
    $('#pgnIn').addEventListener('input', () => { clearTimeout(this.t); this.t = setTimeout(countPgn, 250); });
    dlg().addEventListener('cancel', e => { if (running) e.preventDefault(); });
    document.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
    document.addEventListener('drop', e => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (!f) return; e.preventDefault(); importer.open('pgn'); readFile(f); });
  },
  open(which) {
    const d = dlg(); if (!d.open) d.showModal();
    err(''); prog('');
    $('#impUser').value = S.lastUser || (S.me[0] || '');
    $('#impWatch').checked = !S.watchDisabled && (!S.watchOn || (S.watchUser || '').toLowerCase() === $('#impUser').value.trim().toLowerCase());
    $('#impPreset').value = S.preset;
    pick(which || S.lastSrc || 'pgn');
  },
};
function pick(w) {
  src = w;
  for (const b of $$('#dImport .seg button')) b.setAttribute('aria-pressed', b.dataset.i === w);
  $('#impPgnP').hidden = w !== 'pgn'; $('#impSiteP').hidden = w === 'pgn';
  $('#impSiteName').textContent = w === 'lichess' ? 'lichess' : 'chess.com';
  $('#impGo').textContent = w === 'pgn' ? 'Import and review' : 'Import games';
  (w === 'pgn' ? $('#pgnIn') : $('#impUser')).focus();
}
function readFile(f) {
  if (f.size > 50e6) { err('That file is larger than 50 MB.'); return; }
  const r = new FileReader(); r.onload = () => { $('#pgnIn').value = String(r.result); countPgn(); }; r.readAsText(f);
}
function countPgn() {
  const t = $('#pgnIn').value.trim(); err('');
  if (!t) { $('#pgnInfo').textContent = ''; return; }
  const n = splitGames(t).length; $('#pgnInfo').textContent = plural(n, 'game') + ' found';
}
function busy(on) { running = on; stopReq = false; $('#impGo').disabled = on; $('#impStop').hidden = !on; for (const el of $$('#dImport input, #dImport textarea, #dImport select, #dImport .seg button')) el.disabled = on; }

async function go() {
  err('');
  if (src === 'pgn') return goPgn();
  const user = $('#impUser').value.trim();
  if (!/^[\w-]{2,30}$/.test(user)) { err('Enter a ' + (src === 'lichess' ? 'lichess' : 'chess.com') + ' username.'); return; }
  setS('lastUser', user); setS('lastSrc', src);
  if ($('#impMe').checked) addMe(user);
  busy(true);
  try { await (src === 'lichess' ? goLichess : goChessCom)(user, +$('#impPeriod').value); if ($('#impWatch').checked) watch.follow(src, user); else if (!S.watchOn) watch.disable(); }
  catch (e) { prog(''); err(e.message || 'The import failed.'); }
  busy(false);
}
async function goPgn() {
  const parts = splitGames($('#pgnIn').value.trim());
  if (!parts.length) { err('Paste a game or open a .pgn file first.'); return; }
  busy(true); setS('lastSrc', 'pgn');
  const have = await db.ids(), recs = []; let bad = 0, lastErr = '', first = null;
  for (const p of parts) {
    try { const g = parseGame(p), r = meta(g, 'pgn'); first = first || r; if (!have.has(r.id)) { recs.push(r); have.add(r.id); } } catch (e) { bad++; lastErr = e.message; }
  }
  busy(false);
  if (!first) { err(lastErr || 'No game found.'); return; }
  if (recs.length) await db.putMany(recs);
  dlg().close(); $('#pgnIn').value = ''; $('#pgnInfo').textContent = '';
  const preset = $('#impPreset').value; setS('preset', preset);
  if (parts.length === 1) onDone({ open: first.id, analyse: preset });
  else { toast('Imported ' + plural(recs.length, 'new game') + (bad ? ' · ' + plural(bad, 'game') + ' could not be read' : '')); onDone({ library: true }); }
}
async function getJson(url) {
  for (let i = 0; i < 3; i++) {
    let r;
    try { r = await fetch(url); } catch (e) { throw new Error('Could not reach the server. Check your connection.'); }
    if (r.status === 429) { prog('The site asked us to slow down. Waiting a moment…'); await sleep(4000 * (i + 1)); continue; }
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('The server answered ' + r.status + '.');
    return r.json();
  }
  throw new Error('The site is limiting requests right now. Try again in a minute.');
}
async function save(list, have, source) {
  const recs = [];
  for (const { pgn, url } of list) {
    try { const g = parseGame(pgn), r = meta(g, source); if (url) r.url = url; if (!have.has(r.id)) { have.add(r.id); recs.push(r); } } catch (e) { /* skip unreadable */ }
  }
  if (recs.length) await db.putMany(recs);
  return recs.length;
}
async function goChessCom(user, months) {
  prog('Looking up ' + user + ' on chess.com…', 0);
  const a = await getJson('https://api.chess.com/pub/player/' + encodeURIComponent(user.toLowerCase()) + '/games/archives');
  if (!a) throw new Error('No chess.com player is called ' + user + '.');
  const list = (a.archives || []).slice().reverse().slice(0, months || 9999);
  if (!list.length) throw new Error(user + ' has no games on chess.com yet.');
  const have = await db.ids(); let found = 0, added = 0;
  for (let i = 0; i < list.length && !stopReq; i++) {
    const m = list[i].match(/(\d{4})\/(\d\d)$/);
    prog('Month ' + (i + 1) + ' of ' + list.length + (m ? ' (' + m[2] + '/' + m[1] + ')' : '') + ' · ' + plural(found, 'game') + ' found · ' + added + ' new', i / list.length);
    const j = await getJson(list[i]); if (!j) continue;
    const games = (j.games || []).filter(g => g.pgn && (g.rules || 'chess') === 'chess');
    found += games.length;
    added += await save(games.map(g => ({ pgn: g.pgn, url: g.url })), have, 'chess.com');
  }
  finish(found, added, user);
}
async function goLichess(user, months) {
  prog('Asking lichess for ' + user + '’s games…', 0);
  const since = months ? Date.now() - months * 31 * 864e5 : 0;
  const url = 'https://lichess.org/api/games/user/' + encodeURIComponent(user) + '?clocks=true&opening=true&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence&max=5000' + (since ? '&since=' + since : '');
  let r;
  try { r = await fetch(url, { headers: { Accept: 'application/x-chess-pgn' } }); } catch (e) { throw new Error('Could not reach lichess. Check your connection.'); }
  if (r.status === 404) throw new Error('No lichess player is called ' + user + '.');
  if (r.status === 429) throw new Error('lichess is limiting requests right now. Try again in a minute.');
  if (!r.ok) throw new Error('lichess answered ' + r.status + '.');
  const rd = r.body.getReader(), dec = new TextDecoder(), have = await db.ids();
  let buf = '', found = 0, added = 0;
  const flush = async all => {
    const parts = splitGames(buf); if (!parts.length) return;
    const keep = all ? [] : [parts.pop()];
    found += parts.length; added += await save(parts.map(p => ({ pgn: p })), have, 'lichess');
    buf = keep.join('');
    prog(plural(found, 'game') + ' received · ' + added + ' new', null);
  };
  for (;;) {
    if (stopReq) { rd.cancel(); break; }
    const { value, done } = await rd.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    if (buf.length > 200000) await flush(false);
  }
  await flush(true);
  finish(found, added, user);
}
function finish(found, added, user) {
  prog('');
  if (!found) { err('No games found for ' + user + ' in that period.'); return; }
  dlg().close();
  toast('Imported ' + plural(added, 'new game') + ' of ' + found + ' found' + (stopReq ? ' (stopped early)' : ''));
  onDone({ library: true });
}
