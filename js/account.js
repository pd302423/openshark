// The account page (#account) and the account button in the menu: who you are signed in as, how your
// library syncs, and a summary of your chess here.
import { $, $$, esc, bus, toast, plural, niceDate } from './util.js';
import { S, meColor } from './settings.js';
import { sync } from './sync.js';
import { watch, manualSync } from './watch.js';
import { outcome } from './library.js';

let getGames = () => [];
const PERSON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" fill="currentColor"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" fill="currentColor"/></svg>';
const longDate = t => { if (!t) return '–'; const d = new Date(t); return d.getDate() + ' ' + d.toLocaleString('en-GB', { month: 'long' }) + ' ' + d.getFullYear(); };
const ago = t => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago'; };

// an avatar: the profile photo, or the first letter of the name, or a plain person
function paint(el, u) {
  if (!el) return;
  el.classList.toggle('none', !u);
  el.style.backgroundImage = u && u.photo ? 'url("' + u.photo.replace(/"/g, '') + '")' : '';
  el.innerHTML = !u ? PERSON : u.photo ? '' : esc((u.name || u.email || u.phone || '?').replace(/^\+/, '').trim()[0] || '?');
}
function menu() {
  const u = sync.user;
  paint($('#sAva'), u); paint($('#tAva'), u);
  const n = $('#sName'), sub = $('#sSub');
  if (n) n.textContent = u ? (u.name || (u.email || u.phone).split('@')[0]) : 'Account';
  if (sub) sub.textContent = u ? (sync.state === 'saving' ? 'Syncing…' : sync.state === 'verify' ? 'Confirm your email' : sync.state === 'error' ? 'Sync stopped' : sync.state === 'offline' ? 'Offline' : 'Synced') : sync.state === 'starting' ? 'Checking…' : sync.available ? 'Not signed in' : 'This browser only';
}

// Keep unchanged controls mounted while sync and library status updates arrive.
// Replacing the whole account panel can interrupt a tap or discard focus.
function updatePanel(box, html) {
  const template = document.createElement('template'); template.innerHTML = html;
  const patch = (current, next) => {
    if (current.nodeType !== next.nodeType || current.nodeName !== next.nodeName) {
      current.replaceWith(next.cloneNode(true)); return;
    }
    if (current.nodeType === Node.TEXT_NODE) { if (current.data !== next.data) current.data = next.data; return; }
    if (current.nodeType !== Node.ELEMENT_NODE && current.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
    if (current.nodeType === Node.ELEMENT_NODE) {
      for (const attr of [...current.attributes]) if (!next.hasAttribute(attr.name)) current.removeAttribute(attr.name);
      for (const attr of next.attributes) if (current.getAttribute(attr.name) !== attr.value) current.setAttribute(attr.name, attr.value);
    }
    const old = [...current.childNodes], fresh = [...next.childNodes];
    for (let i = 0; i < Math.max(old.length, fresh.length); i++) {
      if (!old[i]) current.appendChild(fresh[i].cloneNode(true));
      else if (!fresh[i]) old[i].remove();
      else patch(old[i], fresh[i]);
    }
  };
  const holder = document.createElement(box.tagName); holder.append(template.content);
  // Preserve the panel's own attributes; patch only its children.
  for (const attr of [...box.attributes]) holder.setAttribute(attr.name, attr.value);
  patch(box, holder);
}

function draw() {
  const box = $('#accBody'); if (!box || $('#vAccount').hidden) return;
  const u = sync.user, games = getGames(), mine = games.filter(r => meColor(r.white, r.black));
  const wdl = { w: 0, d: 0, l: 0 }; for (const r of mine) { const o = outcome(r, meColor(r.white, r.black)); if (o) wdl[o]++; }
  const first = mine.reduce((m, r) => !m || (r.date && r.date < m) ? r.date : m, '');
  const checkStatus = watch.busy ? 'Checking…' : S.watchErr ? S.watchErr
    : S.watchLast ? 'Checked ' + ago(S.watchLast) : 'Waiting for the first check';
  const source = watch.on()
    ? esc(S.watchUser) + ' on ' + esc(S.watchSite) +
      ' <button type="button" class="lnk sm" data-a="refresh"' + (watch.busy ? ' disabled' : '') + '>Check now</button>' +
      '<br><span class="mu sm">' + esc(checkStatus) + '</span>'
    : 'Off · <button type="button" class="lnk sm" data-a="new-games">Set up new games</button>';
  const manual = manualSync.result?.selection
    || (S.manualSource && S.manualUser ? { source:S.manualSource, username:S.manualUser } : null)
    || (S.watchUser ? { source:S.watchSite, username:S.watchUser } : null);
  const chess = '<section class="card acc-chess"><h3>Your chess here</h3>' +
    '<div class="acc-n"><div><b>' + games.length.toLocaleString() + '</b><span>games saved</span></div><div><b>' + games.filter(r => r.sum).length.toLocaleString() + '</b><span>analysed</span></div><div><b>' + (mine.length ? Math.round((wdl.w + wdl.d / 2) / mine.length * 100) + '%' : '–') + '</b><span>your score</span></div></div>' +
    '<dl class="kv"><dt>Usernames</dt><dd>' + (S.me.length ? S.me.map(esc).join(', ') : '–') + '</dd>' +
    '<dt>Automatic imports</dt><dd>' + source + '</dd>' +
    '<dt>Manual sync</dt><dd>' + (manual ? esc(manual.username) + ' on ' + esc(manual.source) + ' · ' : '') +
      '<button type="button" class="lnk sm" data-a="sync-source">Change site or username</button> ' +
      '<a href="#library">Open library</a></dd>' +
    '<dt>Results</dt><dd>' + wdl.w + ' won · ' + wdl.d + ' drawn · ' + wdl.l + ' lost</dd>' +
    '<dt>First game</dt><dd>' + (first ? esc(niceDate(first)) : '–') + '</dd></dl>' +
    '<div class="row"><a class="btn" href="#stats">See your stats</a><button type="button" data-a="settings">Change usernames</button></div></section>';
  if (!u) {
    updatePanel(box, '<div class="acc-hd"><span class="ava none">' + PERSON + '</span><div><h1>' + (sync.state === 'starting' ? 'Checking your sign-in…' : 'Not signed in') + '</h1><p class="mu">Your library is kept in this browser only.</p></div></div>' +
      '<div class="acc-grid">' + (sync.available ? '<section class="card"><h3>Sign in to sync</h3><p class="mu sm">With an account, your games, their analysis and your usernames are the same on your computer and your phone, kept in step as you go. Sign in with Google or with an email and password.</p><div class="row"><button type="button" class="pri" data-a="signin">Sign in</button><button type="button" data-a="create">Create an account</button></div></section>' : '') + chess + '</div>');
    return;
  }
  const st = sync.state, left = sync.pending;
  const syncLine = st === 'verify' ? 'Waiting for you to confirm your email. Open the link we sent to ' + u.email + ', then press “I’ve confirmed it”.' : st === 'saving' ? 'Saving ' + (left ? plural(left, 'change') : 'changes') + '…' : st === 'offline' ? 'Offline: ' + plural(left, 'change') + ' will sync when you are back online.' : st === 'error' ? 'Sync stopped: ' + sync.error : 'Up to date' + (sync.lastOk ? ', checked ' + ago(sync.lastOk) : '') + '.';
  updatePanel(box, '<div class="acc-hd"><span class="ava" id="aAva"></span><div><h1>' + esc(u.name || (u.email || u.phone).split('@')[0]) + '</h1><p class="mu">' + esc(u.email || u.phone) + '</p></div></div>' +
    '<div class="acc-grid">' +
    '<section class="card"><h3>Account</h3><dl class="kv">' +
    '<dt>Name</dt><dd>' + esc(u.name || '–') + ' <button type="button" class="lnk sm" data-a="rename">Change</button></dd>' +
    (u.email ? '<dt>Email</dt><dd>' + esc(u.email) + (u.provider === 'Email and password' ? (u.verified ? ' <span class="mu sm">(confirmed)</span>' : ' <button type="button" class="lnk sm" data-a="verify">Confirm it</button>') : '') + '</dd>' : '') +
    (u.phone ? '<dt>Phone</dt><dd>' + esc(u.phone) + '</dd>' : '') +
    '<dt>Signs in with</dt><dd>' + esc(u.provider) + '</dd>' +
    '<dt>Member since</dt><dd>' + longDate(u.created) + '</dd>' +
    '<dt>Last sign-in</dt><dd>' + longDate(u.last) + '</dd></dl>' +
    '<div class="row">' + (u.provider === 'Email and password' ? '<button type="button" data-a="reset">Change password</button>' : '') + '<button type="button" data-a="out">Sign out</button></div></section>' +
    '<section class="card"><h3>Sync</h3><p>' + esc(syncLine) + '</p>' + (st === 'verify' ? '<div class="row"><button type="button" class="pri" data-a="recheck">I’ve confirmed it</button><button type="button" data-a="verify">Send the link again</button></div>' : '<div class="row"><button type="button" data-a="check">Check every game now</button></div>') + '<p class="mu sm">Your games, their analysis and your usernames are kept in step on every device where you sign in. This device can check the chess site and analyse the games it imports independently.</p></section>' +
    chess + '</div>');
  paint($('#aAva'), u);
}

async function onClick(e) {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const a = b.dataset.a;
  try {
    if (a === 'settings' || a === 'new-games') {
      $('#bSettings').click();
      setTimeout(() => {
        const input = $(a === 'settings' ? '#setMe' : '#setWatchUser');
        if (input) { input.scrollIntoView({ block: 'center' }); input.focus(); }
      }, 200);
    }
    else if (a === 'signin' || a === 'create') bus.emit('open-auth', { mode: a === 'create' ? 'create' : 'in', reason: 'Sign in to sync your games, friends, and stats across devices.' });
    else if (a === 'sync-source') bus.emit('sync-source');
    else if (a === 'refresh') {
      b.disabled = true;
      try { if (!(await watch.check(true))) toast('No new games from ' + S.watchSite + '.'); }
      finally { draw(); }
    }
    else if (a === 'rename') { const n = prompt('Your name', sync.user.name); if (n != null && n.trim()) { await sync.rename(n); toast('Name changed.'); draw(); menu(); } }
    else if (a === 'recheck') { toast(await sync.recheck() ? 'Email confirmed. Syncing now.' : 'Not confirmed yet. Open the link in the email we sent, then try again.', 5000); }
    else if (a === 'check') {
      b.disabled = true; b.textContent = 'Checking…';
      try {
        const r = await sync.check(), bits = [r.added && plural(r.added, 'game') + ' arrived', r.fixed && plural(r.fixed, 'game') + ' updated here', r.sent && plural(r.sent, 'game') + ' sent to the cloud'].filter(Boolean);
        toast(bits.length ? 'Sync check done: ' + bits.join(', ') + '.' : 'Every game is in step.', 6000);
      } catch (e) { toast('The check failed: ' + (e.message || e), 6000); }
      draw();
    }
    else if (a === 'verify' || a === 'reset') {
      b.disabled = true;
      try {
        if (a === 'verify') { await sync.verifyEmail(); toast('If another confirmation email can be sent now, it is on its way.'); }
        else { await sync.resetPassword(); toast('If a password reset email can be sent now, it is on its way.', 6000); }
      } finally { b.disabled = false; }
    }
    else if (a === 'out') { if (!confirm('Sign out on this device? Its library stays here, but it stops syncing.')) return; await sync.signOut(); toast('Signed out. This device keeps its games but no longer syncs.'); }
  } catch (err) { toast('That did not work: ' + (err.code || err.message || err)); }
}

export const account = {
  init(games) {
    getGames = games;
    $('#accBody').addEventListener('click', onClick);
    bus.on('sync', () => { menu(); draw(); });
    bus.on('library-loaded', draw);
    bus.on('watch', draw);
    bus.on('manual-sync', draw);
    bus.on('settings', k => { if (k === 'me' || k === 'watchOn') draw(); });
    menu();
  },
  show() { draw(); },
};
