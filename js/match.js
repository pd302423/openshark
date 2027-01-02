import { C, uo } from './chessx.js';
import { replayMatch, legalMatchMove } from './match-rules.js';
export { replayMatch, legalMatchMove };
import { Board } from './board.js';
import { S } from './settings.js';
import { sync } from './sync.js';
import { bus } from './util.js';

let dialog, board, stop, current, matchId, busy = false, connected = false, clockTimer, transitMargin = 250;
bus.on('sync', () => { if (!sync.user && dialog) closeMatch(); });
window.addEventListener('hashchange', () => { if (dialog) closeMatch(); });
window.addEventListener('offline', () => {
  connected = false;
  if (dialog) { board?.setMovable(null); status('Offline. Moves are paused.'); dialog.querySelector('.match-actions').replaceChildren(); }
});
const node = (tag, text, cls) => { const el = document.createElement(tag); if (text) el.textContent = text; if (cls) el.className = cls; return el; };
function button(text, fn, cls = '') { const b = node('button', text, cls); b.type = 'button'; b.onclick = fn; return b; }
function closeMatch() { clearInterval(clockTimer); clockTimer = null; board?.destroy(); if (stop) stop(); stop = null; dialog?.remove(); dialog = board = current = null; matchId = null; busy = connected = false; transitMargin = 250; }
function ensureDialog() {
  if (dialog) return;
  dialog = node('dialog', '', 'match-dialog');
  const title = node('h2', 'Friend match'); title.tabIndex = -1;
  const closeBtn = button('Close', () => dialog.close(), 'match-close');
  const head = node('header'); head.append(title, closeBtn);
  const status = node('p', 'Connecting…', 'match-status'); status.setAttribute('role','status');
  const box = node('div', '', 'match-board');
  const actions = node('div', '', 'match-actions');
  const moves = node('p', '', 'match-moves');
  const clocks = node('div', '', 'match-clocks');
  clocks.setAttribute('aria-label', 'Match clocks');
  dialog.append(head, node('p', 'Casual · unrated', 'match-sub'), clocks, status, box, actions, moves);
  document.body.append(dialog);
  board = new Board(box, { onMove:(from,to,promo) => sendMove(from + to + (promo || '')) });
  board.theme(S.theme); board.pieceSet(S.pieces); board.showCoords(S.coords); board.speed = S.anim;
  dialog.onclose = closeMatch; dialog.showModal();
  title.focus({ preventScroll: true });
  clockTimer = setInterval(() => { if (current && dialog) paintClocks(current); }, 250);
}
function status(text) { if (dialog) dialog.querySelector('.match-status').textContent = text; }
const timed = d => d.timeControl === '10+0';
const started = d => dateOf(d.clockStartedAt)?.getTime();
function remaining(d, side, now = Date.now()) {
  const ms = side === 'w' ? d.whiteMs : d.blackMs;
  if (!timed(d) || !Number.isFinite(ms)) return null;
  const start = started(d);
  return Math.max(0, ms - (d.state === 'active' && d.turn === side && Number.isFinite(start) ? Math.max(0, now - start) : 0));
}
const clockText = ms => {
  const s = Math.ceil(Math.max(0, ms || 0) / 1000);
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
};
function paintClocks(d) {
  if (!dialog) return;
  const box = dialog.querySelector('.match-clocks');
  box.hidden = !timed(d);
  if (!timed(d)) { box.replaceChildren(); return; }
  const [white, black] = names(d);
  box.replaceChildren(...[['w',white],['b',black]].map(([side, name]) => {
    const item = node('div', '', 'match-clock' + (d.state === 'active' && d.turn === side ? ' running' : ''));
    item.append(node('span', name), node('b', clockText(remaining(d, side))));
    return item;
  }));
  const expired = d.state === 'active' && remaining(d, d.turn) === 0;
  const actions = dialog.querySelector('.match-actions');
  const existing = actions.querySelector('[data-timeout]');
  if (expired && connected && !existing) {
    const b = button('Finalize timeout', () => act('timeout')); b.dataset.timeout = 'true'; actions.append(b);
    board?.setMovable(null);
  } else if (!expired && existing) existing.remove();
}
function render(ctx, doc) {
  if (!dialog || !doc) return;
  current = doc;
  const side = doc.white === ctx.uid ? 'w' : doc.black === ctx.uid ? 'b' : null;
  if (!side) { status('This match is unavailable.'); board.setMovable(null); return; }
  let r;
  try { r = replayMatch(doc.moves); } catch { status('The match history is invalid. Close and reopen to retry.'); board.setMovable(null); return; }
  if (r.turn !== doc.turn) { status('The match turn is inconsistent.'); board.setMovable(null); return; }
  const [white, black] = names(doc);
  dialog.querySelector('.match-sub').textContent = 'Casual · ' + (timed(doc) ? '10+0' : 'untimed') + ' · unrated';
  dialog.querySelector('h2').textContent = white + ' vs ' + black;
  board.flip(side);
  board.setPos(r.fen);
  const dests = new Map();
  if (doc.state === 'active' && side === r.turn && !r.over && !busy && connected && (!timed(doc) || remaining(doc, side) > 0)) {
    for (const m of C(r.fen).moves({verbose:true})) {
      if (!dests.has(m.from)) dests.set(m.from, []);
      dests.get(m.from).push(m.to);
    }
  }
  board.setMovable(dests.size ? side : null, dests);
  status(doc.state === 'active' ? (r.over ? 'Game over. Awaiting result.' : side === r.turn ? 'Your turn' : 'Waiting for your friend') :
    doc.state === 'completed' ? 'Game over · ' + (doc.reason || 'finished') : 'Invitation ' + doc.state);
  dialog.querySelector('.match-moves').textContent = r.history.join(' · ');
  const a = dialog.querySelector('.match-actions'); a.replaceChildren();
  if (doc.state === 'pending') {
    if (side === 'b') a.append(button('Accept', () => act('accept'), 'pri'), button('Decline', () => act('decline')));
    else a.append(button('Cancel invite', () => act('cancel')));
  } else if (doc.state === 'active') {
    if (r.over) a.append(button('Finish game', () => act('finish'), 'pri'));
    else {
      a.append(button('Resign', () => { if (confirm('Resign this match?')) act('resign'); }));
      if (doc.drawOffer && doc.drawOffer !== side) a.append(button('Accept draw', () => act('draw'), 'pri'), button('Decline draw', () => act('decline-draw')));
      else if (!doc.drawOffer && side === r.turn) a.append(button('Offer draw', () => act('offer')));
    }
  } else if (doc.state === 'completed') a.append(button('Review game', () => reviewMatch(doc), 'pri'), button('Download PGN', () => download(doc)));
  paintClocks(doc);
}
const label = (value, fallback) => typeof value === 'string' && value.trim()
  ? value.trim().replace(/[\\"\r\n\x00-\x1f]/g, '').slice(0, 32) || fallback : fallback;
const names = doc => [label(doc.whiteLabel, 'White'), label(doc.blackLabel, 'Black')];
const dateOf = value => value?.toDate?.() || (Number.isFinite(value?.seconds) ? new Date(value.seconds * 1000) : null);
function matchPgn(doc) {
  const c = C();
  for (const u of doc.moves) if (!c.move(uo(u))) throw new Error('Invalid match history.');
  const result = doc.result === 'w' ? '1-0' : doc.result === 'b' ? '0-1' : '1/2-1/2';
  const [white, black] = names(doc);
  c.header('Event', 'OpenShark friend match', 'White', white, 'Black', black, 'Result', result);
  c.header('TimeControl', timed(doc) ? '600+0' : '-');
  const date = dateOf(doc.createdAt);
  if (date) c.header('Date', date.toISOString().slice(0,10).replace(/-/g,'.'));
  return c.pgn();
}
function download(doc) {
  try {
    const blob = new Blob([matchPgn(doc)], {type:'application/x-chess-pgn'});
    const url = URL.createObjectURL(blob), a = node('a'); a.href = url; a.download = 'friend-match.pgn'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch { status('Could not export this game.'); }
}
async function reviewMatch(doc) {
  try {
    const [{ parseGame, meta }, { db }, { review }] = await Promise.all([
      import('./pgn.js'), import('./store.js'), import('./review.js')
    ]);
    const rec = meta(parseGame(matchPgn(doc)), 'friend');
    await db.putNew([rec]); // Preserve any existing analysis of this game.
    const stored = await db.get(rec.id);
    closeMatch(); location.hash = 'review';
    await review.openRec(stored || rec, stored?.sum ? null : S.preset);
  } catch { status('Could not open this game for review. Try again.'); }
}

const refOf = (ctx, id) => ctx.FS.doc(ctx.db, 'matches', id);
export async function inviteMatch(friendshipId, friendUid, myLabel, friendLabel, timeControl = 'untimed') {
  const ctx = await sync.socialContext(), { FS, db, uid } = ctx;
  const ref = FS.doc(FS.collection(db, 'matches'));
  if (!['untimed','10+0'].includes(timeControl)) throw new Error('Invalid time control.');
  const ms = timeControl === '10+0' ? 600000 : null;
  const t = FS.serverTimestamp();
  await FS.setDoc(ref, { friendshipId, white:uid, black:friendUid, whiteLabel:label(myLabel,'White'), blackLabel:label(friendLabel,'Black'), timeControl, whiteMs:ms, blackMs:ms, clockStartedAt:null, state:'pending', moves:[], turn:'w',
    version:0, result:null, reason:null, drawOffer:null, createdAt:t, updatedAt:t });
  await openMatch(ref.id);
  return ref.id;
}
async function update(action, uci) {
  if (!current || busy || !matchId || !connected || !navigator.onLine) return;
  const id = matchId, version = current.version;
  busy = true; status('Saving…'); board.setMovable(null);
  let error = '';
  try {
    const ctx = await sync.socialContext(), { FS, uid } = ctx;
    await FS.runTransaction(ctx.db, async tx => {
      const ref = refOf(ctx, id), snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Match unavailable.');
      const d = snap.data(), side = d.white === uid ? 'w' : d.black === uid ? 'b' : null;
      if (!side || d.version !== version) throw new Error('Match changed. Please try again.');
      const r = replayMatch(d.moves), patch = { version:d.version + 1, updatedAt:FS.serverTimestamp() };
      if (r.turn !== d.turn) throw new Error('Invalid match turn.');
      if (d.state === 'pending') {
        if (action === 'accept' && side === 'b') { patch.state = 'active'; if (timed(d)) patch.clockStartedAt = FS.serverTimestamp(); }
        else if (action === 'decline' && side === 'b') patch.state = 'declined';
        else if (action === 'cancel' && side === 'w') patch.state = 'cancelled';
        else throw new Error('This invitation cannot be changed.');
      } else if (d.state === 'active') {
        if (action === 'move' && side === r.turn) {
          if (timed(d)) {
            const start = started(d), balance = side === 'w' ? d.whiteMs : d.blackMs;
            if (!Number.isFinite(start) || !Number.isFinite(balance)) throw new Error('Clock unavailable.');
            // Leave a small transit margin. Rules cap the balance using server request.time.
            const left = Math.floor(balance - Math.max(0, Date.now() - start) - transitMargin);
            if (left <= 0) throw new Error('Clock expired or too close to expiry. Wait for timeout.');
            patch[side === 'w' ? 'whiteMs' : 'blackMs'] = left;
            patch.clockStartedAt = FS.serverTimestamp();
          }
          const u = legalMatchMove(d.moves, uci);
          if (!u) throw new Error('Illegal move.');
          patch.moves = [...d.moves, u]; patch.turn = side === 'w' ? 'b' : 'w'; patch.drawOffer = d.drawOffer === side ? side : null;
          const end = replayMatch(patch.moves);
          if (end.over) {
            patch.state = 'completed'; patch.reason = end.mate ? 'mate' : 'draw';
            patch.result = end.mate ? side : 'draw';
          }
        } else if (action === 'timeout' && timed(d) && remaining(d, d.turn) === 0) {
          patch.state = 'completed'; patch.reason = 'timeout'; patch.result = d.turn === 'w' ? 'b' : 'w'; patch.drawOffer = null;
        } else if (action === 'resign' && !r.over) {
          patch.state = 'completed'; patch.reason = 'resign'; patch.result = side === 'w' ? 'b' : 'w'; patch.drawOffer = null;
        } else if (action === 'offer' && side === r.turn && !d.drawOffer && !r.over) patch.drawOffer = side;
        else if (action === 'decline-draw' && d.drawOffer && d.drawOffer !== side) patch.drawOffer = null;
        else if (action === 'draw' && d.drawOffer && d.drawOffer !== side) {
          patch.state = 'completed'; patch.reason = 'draw'; patch.result = 'draw'; patch.drawOffer = null;
        } else throw new Error('This action is unavailable.');
      } else throw new Error('This match has ended.');
      tx.update(ref, patch);
    });
    transitMargin = 250;
  } catch (e) {
    if (action === 'move' && timed(current || {}) && e.code === 'permission-denied') {
      transitMargin = Math.min(5000, transitMargin * 2);
      error = 'Move could not be saved. Check the clock and retry.';
    } else error = e.message || 'Could not save. Try again.';
  }
  finally { if (matchId === id) { busy = false; if (current && dialog) { const ctx = await sync.socialContext().catch(() => null); if (ctx && matchId === id && connected && navigator.onLine) render(ctx, current); } if (error && matchId === id) status(error); } }
}
function act(action) { return update(action); }
function sendMove(uci) { return update('move', uci); }

export async function openMatch(id) {
  closeMatch();
  const ctx = await sync.socialContext();
  matchId = id; ensureDialog();
  stop = ctx.FS.onSnapshot(refOf(ctx,id), { includeMetadataChanges:true }, snap => {
    if (!snap.exists()) { status('Match unavailable.'); board.setMovable(null); return; }
    connected = !snap.metadata?.fromCache && navigator.onLine;
    render(ctx, snap.data());
    if (!connected) { status('Offline or reconnecting. Moves are paused.'); board.setMovable(null); dialog.querySelector('.match-actions').replaceChildren(); }
  }, () => { connected = false; status('Match connection lost. Close and reopen to retry.'); board?.setMovable(null); });
}

// Mount inside the Friends view. The two queries are bounded and only include this account.
export async function mountMatches(el) {
  if (!el) return () => {};
  let ctx;
  try { ctx = await sync.socialContext(); } catch { el.replaceChildren(node('p','Sign in and sync to play friends.')); return () => {}; }
  const { FS, db, uid } = ctx, parts = [[],[]], stops = [];
  const list = node('div', '', 'match-list');
  el.replaceChildren(node('h3','Friend matches'), list);
  const paint = () => {
    const docs = [...new Map(parts.flat().map(d => [d.id,d])).values()];
    const rank = d => d.state === 'active' || d.state === 'pending' ? 0 : 1;
    docs.sort((a,b) => rank(a) - rank(b) || (b.updatedAt?.seconds || 0) - (a.updatedAt?.seconds || 0));
    list.replaceChildren();
    if (!docs.length) list.append(node('p','No matches yet.'));
    for (const d of docs) {
      const row = node('div', '', 'match-row');
      const side = d.white === uid ? 'w' : 'b';
      const [white, black] = names(d), date = dateOf(d.createdAt);
      const info = node('div');
      info.append(node('strong', white + ' vs ' + black), node('p',
        (side === 'w' ? 'Playing White' : 'Playing Black') + ' · ' + d.state +
        (d.state === 'active' && d.turn === side ? ' · Your turn' : '') +
        (date ? ' · ' + date.toLocaleDateString() : ''), 'match-sub'));
      row.append(info, button('Open match', () => openMatch(d.id).catch(() => {})));
      list.append(row);
    }
  };
  for (const [i, field] of ['white','black'].entries()) {
    const q = FS.query(FS.collection(db,'matches'), FS.where(field,'==',uid), FS.limit(20));
    stops.push(FS.onSnapshot(q, s => { parts[i] = s.docs.map(d => ({ id:d.id, ...d.data() })); paint(); },
      () => list.replaceChildren(node('p','Could not load matches.'))));
  }
  return () => stops.forEach(fn => fn());
}
