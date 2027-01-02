import { COACH_AVATARS } from './bots.js';
// Start-up, views (#landing, #review, #library, #stats, #tactics, #coach, #friends, #account), and dialogs.
import { $, $$, esc, bus, toast, plural } from './util.js';
import { S, setS } from './settings.js';
import { review } from './review.js';
import { library } from './library.js';
import { stats } from './stats.js';
import { tactics } from './tactics.js';
import { trainer } from './trainer.js';
import { importer } from './import.js';
import { watch, syncNow, manualSync, recoverMissing } from './watch.js';
import { db } from './store.js';
import { THEMES, SETS, pieceUrl } from './board.js';
import { SOUNDSETS, KINDS, KIND_NAMES, play, loadCustom, unlock } from './sound.js';
import { sync } from './sync.js';
import { account } from './account.js';
import { friends } from './friends.js';
import { initFriendLibrary } from './friend-library.js';
import { initAuthModal, promptSignInIfNeeded } from './auth-modal.js';
import { landing } from './landing.js';
import { listEngines, resetEngines, PRESETS, perPos, hasLocalServer } from './engine.js';
import { GL } from './chessx.js';
import { task } from './load.js';
import { CRAB_SVG } from './crab.js';
import { hush } from './voice.js';

const VIEWS = ['landing', 'review', 'library', 'stats', 'tactics', 'coach', 'friends', 'account', 'notfound'];
const NAMES = { review: 'Review', library: 'Library', stats: 'Stats', tactics: 'Tactics', coach: 'Coach', friends: 'Friends', account: 'Account' };
let updateLatestStrip = () => {};
let failed = null;   // the page that could not be shown, and why
function route() {
  const raw = location.hash.slice(1);
  const [v0, sub] = (raw || 'landing').split('/'), v = v0 || 'landing', view = VIEWS.includes(v) ? v : 'notfound';
  document.body.classList.toggle('is-landing', view === 'landing');
  if (view !== 'landing') landing.hide();
  if (view !== 'review') review.hide();
  if (view !== 'coach') hush();
  if (view !== 'friends') friends.hide();
  for (const n of VIEWS) $('#v' + n[0].toUpperCase() + n.slice(1)).hidden = n !== view;
  for (const a of $$('.tnav a, .snav a, .bnav a, #sAcct')) a.toggleAttribute('aria-current', a.dataset.v === view);
  if (view === 'notfound') { notFound(v === 'notfound' ? failed : { page: v }); failed = null; return; }
  document.title = view === 'landing' ? 'OpenShark · Every move explained' : 'OpenShark';
  const show = { landing: () => landing.show(), library: () => library.show(), stats: () => stats.show(), account: () => account.show(), tactics: () => tactics.show(sub), coach: () => trainer.show(), friends: () => friends.show(), review: () => review.show() }[view];
  // a page that fails to load goes to the error page, which says what went wrong
  Promise.resolve().then(show).catch(e => {
    console.error(e);
    if ((location.hash.slice(1).split('/')[0] || 'landing') !== view) return;   // already somewhere else
    failed = { view, err: (e && e.message) || String(e) };
    toast(NAMES[view] + ' could not be loaded.');
    location.replace('#notfound');
  });
}
function notFound(f) {
  const err = f && f.view, links = Object.entries(NAMES).filter(([k]) => k !== 'account').map(([k, n]) => '<a class="btn' + (k === 'review' && !err ? ' pri' : '') + '" href="#' + k + '">' + n + '</a>').join('');
  const h = err ? NAMES[f.view] + ' could not be loaded' : 'There’s no page here';
  const p = err ? 'Something went wrong while opening it. Reloading usually fixes it; your games are safe.' : f && f.page ? 'OpenShark has no page called “' + esc(f.page.slice(0, 40)) + '”. It may be an old or mistyped link.' : 'This link doesn’t lead anywhere in OpenShark.';
  $('#nfBody').innerHTML = '<div class="nf"><div class="nf-art" aria-hidden="true"><span class="nf-big">' + (err ? 'Oops' : '404') + '</span><div class="crab m-hmm">' + CRAB_SVG() + '</div></div><h1>' + esc(h) + '</h1><p class="mu">' + p + '</p>' +
    (err ? '<details class="nf-err"><summary>Details</summary><code>' + esc(f.err) + '</code></details>' : '') +
    '<div class="bt">' + (err ? '<button type="button" class="pri" id="nfReload" data-v="' + f.view + '">Reload ' + NAMES[f.view] + '</button>' : '') + links + '</div></div>';
  const r = $('#nfReload'); if (r) r.onclick = () => { location.replace('#' + r.dataset.v); location.reload(); };
  document.title = (err ? 'Error' : 'Page not found') + ' · OpenShark';
}
async function open(o) {
  if (o.act === 'import') { importer.open(); return; }
  if (o.act === 'sample') { location.hash = 'review'; await review.openSample(); return; }
  if (o.library) { location.hash = 'library'; await library.load(); return; }
  const id = o.open || o.id || (o.rec && o.rec.id), r = o.rec || (id && await db.get(id));
  if (!r) return;
  location.hash = 'review';
  try { await review.openRec(r, o.analyse || (r.sum ? null : S.preset)); } catch (e) { toast(e.message); return; }
  updateLatestStrip();
  if (o.ply != null) { if (o.practise) review.practise(o.ply, o.practise.n ? o.practise : null); else review.goto(o.ply + 1); }
}

/* One action shared by Review and Library. A manual check never changes automatic import settings. */
function syncControls() {
  const dialog = $('#dSync'), form = $('#syncSetupForm');
  let extraError = '';
  const latestMatch = $('#latestMatch'), latestOpen = $('#latestOpen');
  const updateLatest = () => {
    const r = library.games[0];
    const selected = !!r && review.game?.rec?.id === r.id;
    latestMatch.hidden = !r || selected;
    latestOpen.hidden = selected;
    if (!r) return;
    $('#latestPair').textContent = (r.white || 'White') + ' vs ' + (r.black || 'Black');
    const when = library.timeOf(r);
    $('#latestDate').textContent = when ? new Date(when).toLocaleDateString() : '';
  };
  updateLatestStrip = updateLatest;
  latestOpen.onclick = () => {
    const r = library.games[0]; if (!r) return;
    promptSignInIfNeeded('Sign in to review your latest game and keep analysis synced across devices.', () => open({ rec: r }));
  };
  bus.on('library-loaded', updateLatest); updateLatest();
  for (const panel of $$('.sync-panel')) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'sync-recover'; b.textContent = 'Recover missing games'; b.hidden = true;
    b.onclick = async () => {
      if (!confirm('Recover recent games missing from this device? Some previously deleted games may return.')) return;
      try { const n = await recoverMissing(); toast(n ? plural(n, 'game') + ' recovered on this device.' : 'No missing games were recovered.'); }
      catch (e) { toast(e.message || 'Could not recover games.'); }
      status();
    };
    panel.append(b);
  }
  function selection() {
    return manualSync.result?.selection
      || (S.manualSource && S.manualUser ? { source:S.manualSource, username:S.manualUser } : null)
      || (S.watchUser ? { source:S.watchSite, username:S.watchUser } : null);
  }
  function chooseSource() {
    if (manualSync.busy || dialog.open) return;
    promptSignInIfNeeded('Sign in to link your chess username and sync games across devices.', () => {
      const current = selection();
      $('#syncSource').value = current?.source === 'lichess' ? 'lichess' : 'chess.com';
      $('#syncUsername').value = current?.username || '';
      $('#syncSetupError').textContent = '';
      dialog.showModal();
    });
  }
  function status() {
    const r = manualSync.result, running = manualSync.busy;
    const current = selection();
    const cloudPending = running && r?.cloud.state === 'checking';
    const live = watch.on() && current?.source === S.watchSite && current.username.toLowerCase() === S.watchUser.toLowerCase();
    let text = '';
    if (running && !cloudPending) text = 'Checking for new games and cloud updates…';
    else if (extraError) text = extraError;
    else if (r) {
      const parts = [];
      if (r.added) parts.push(plural(r.added, 'new game') + ' added to this device.');
      if (r.sources?.length) {
        const source = r.sources[0];
        parts.push('OpenShark ' + (source.partial ? 'partly checked ' : 'checked ') + source.site + ' ' + ago(r.checkedAt) + '.');
        if (!source.added && !r.added) parts.push(noNewGames(source.site));
      }
      if (cloudPending) parts.push('Still checking your cloud library…');
      if (r.cloud?.state === 'synced') parts.push('Account checked.');
      if (r.needsSetup) parts.push('Choose a chess site and username to check for new games.');
      if (r.errors?.length) {
        const errors = r.errors.map(e => (e.source ? e.source + ': ' : '') + e.message.replace(/[.!?]+$/, '')).join(' · ');
        const providerFailed = r.errors.some(e => e.source === current?.source);
        parts.push('Could not check ' + errors + '. ' + (providerFailed ? 'Try again or import a PGN.' : 'Try again.'));
      }
      if (!running && manualSync.last) parts.push('Last attempt: ' + new Date(r.checkedAt || manualSync.last).toLocaleString() + '.');
      text = parts.join(' ') || 'No sources checked. Choose a chess site and username.';
    } else if (live) {
      if (watch.busy) text = 'Checking for new games…';
      else if (S.watchErr) text = 'The last check failed: ' + S.watchErr + '.';
      else if (S.watchLast) text = 'OpenShark checked ' + S.watchSite + ' ' + ago(S.watchLast) + '.';
    }
    if (!r && S.watchErr) text = 'Live sync: ' + S.watchErr + '.';
    if (current && (r || S.watchErr)) {
      const latest = library.latestFrom(current.source, current.username);
      const time = latest && (latest.ended || (latest.date && library.timeOf(latest)));
      const known = latest ? latest.white + ' vs ' + latest.black + (time ? ' · ' + (latest.ended ? new Date(time).toLocaleString() : new Date(time).toLocaleDateString() + ' (date only)') : '') : 'None saved on this device';
      const auto = live ? 'live sync on' : 'live sync off · enable in Settings → New games';
      text = current.username + ' on ' + current.source + ' (' + auto + '). Latest saved game: ' + known + '. ' + text;
    }
    const added = r?.added || 0;
    const hiddenByFilters = added > 0 && library.filtersActive;
    $('#syncShowAll').hidden = !hiddenByFilters;
    if (hiddenByFilters) text += ' Filters may hide new games.';
    for (const b of $$('.sync-now')) { b.disabled = running; b.querySelector('.sync-label').textContent = cloudPending ? 'Checking cloud…' : running ? 'Syncing…' : 'Sync now'; }
    for (const b of $$('.sync-change')) b.disabled = running;
    for (const b of $$('.sync-recover')) b.hidden = running || !manualSync.recoverable;
    for (const b of $$('.sync-import')) b.hidden = running || !r?.errors?.some(e => e.source === current?.source);
    for (const el of $$('.sync-now-status')) { el.hidden = !text; if (el.textContent !== text) el.textContent = text; }
  }
  async function run(options) {
    if (manualSync.busy) return;
    extraError = ''; let result;
    try { result = await syncNow(options); }
    catch (e) { extraError = 'Sync failed: ' + (e.message || 'Please try again.'); }
    status();
    if (result?.needsSetup && !options) chooseSource();
  }
  for (const b of $$('.sync-now')) b.addEventListener('click', () => run());
  for (const b of $$('.sync-change')) b.addEventListener('click', chooseSource);
  for (const b of $$('.sync-import')) b.addEventListener('click', () => importer.open('pgn'));
  form.onsubmit = async e => {
    e.preventDefault(); const username = $('#syncUsername').value.trim();
    if (!/^[\w-]{2,30}$/.test(username)) { $('#syncSetupError').textContent = 'Enter a valid username (2–30 letters, numbers, underscores or hyphens).'; return; }
    dialog.close(); await run({ source: $('#syncSource').value, username });
  };
  $('#syncSetupClose').onclick = $('#syncSetupCancel').onclick = () => dialog.close();
  $('#syncShowAll').onclick = () => library.clearAllFilters();
  bus.on('manual-sync', status); bus.on('library-filter', status); bus.on('library-loaded', status);
  bus.on('watch', status);
  bus.on('settings', k => { if (k === 'watchOn') status(); });
  bus.on('sync-source', chooseSource); status();
}

/* ---------- settings ---------- */
async function openSettings(at) {
  const d = $('#dSettings'), list = await listEngines(true), cores = navigator.hardwareConcurrency || 4;
  const sel = (id, opts, v) => '<select id="' + id + '">' + opts.map(([k, n]) => '<option value="' + esc(k) + '"' + (String(k) === String(v) ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select>';
  const tog = (id, v, l) => '<label class="sw"><input type="checkbox" id="' + id + '"' + (v ? ' checked' : '') + '><span></span>' + l + '</label>';
  const est = k => { const s = perPos(S.engine, k), p = PRESETS[k]; return s ? 'about ' + s.toFixed(1) + ' s a move here' : 'depth ' + p.depth; };
  const iso = self.crossOriginIsolated;
  $('#setBody').innerHTML =
    (sync.available ? '<section id="setAcct"><h3>Account and sync</h3><div id="setAcctB"></div></section>' : '') +
    '<section><h3>You</h3><label>Your usernames, separated by commas. Your side goes at the bottom of the board and stats count these games.<input type="text" id="setMe" value="' + esc(S.me.join(', ')) + '" autocomplete="off" spellcheck="false"></label></section>' +
    '<section id="setNew"><h3>New games</h3><p class="mu sm">This device checks the selected site when you return or refocus the window and every 30 seconds while the app is visible. Automatic analysis uses this device’s processor and battery.</p>' +
    '<div class="fr">' + tog('setWatch', S.watchOn, 'Add new games automatically') + tog('setWatchA', S.watchAnalyse, 'Analyse them straight away') + '</div>' +
    '<div class="fr2"><label>Site' + sel('setWatchSite', [['chess.com', 'chess.com'], ['lichess', 'lichess']], S.watchSite) + '</label><label>Username<input type="text" id="setWatchUser" value="' + esc(S.watchUser || S.lastUser || S.me[0] || '') + '" autocomplete="off" spellcheck="false"></label></div>' +
    '<p class="mu sm"><span id="setWatchSt"></span> <button type="button" class="lnk sm" id="setWatchNow">Check now</button></p></section>' +
    '<section><h3>Engine</h3><div class="eng">' + list.map(e => '<label class="opt"><input type="radio" name="eng" value="' + esc(e.id) + '"' + (e.id === S.engine || (!list.some(x => x.id === S.engine) && e === list[0]) ? ' checked' : '') + '><span><b>' + esc(e.name) + '</b><br><span class="mu sm">' + esc(e.note) + '</span></span></label>').join('') + '</div>' +
    (list.some(e => e.kind === 'native') ? '' : '<p class="mu sm">' + (hasLocalServer() ? 'For the full-strength network on all your cores, run <code>npm run setup</code> to install Stockfish for your computer, or add any UCI engine (see the README). Then reopen Settings.' : 'This is the web version, so Stockfish runs inside your browser' + (iso ? ', on several threads' : ', on one thread') + '. For full strength on all your CPU cores, or another engine, <a href="' + REPO + '#run-it-on-your-computer" target="_blank" rel="noopener">run it on your computer</a>.') + '</p>') +
    '<div class="fr2"><label>Analysis depth' + sel('setPreset', Object.entries(PRESETS).map(([k, p]) => [k, p.n + ' · ' + est(k)]), S.preset) + '</label>' +
    '<label>Live lines' + sel('setLines', [1, 2, 3, 4, 5].map(n => [n, n + (n === 1 ? ' line' : ' lines')]), S.lines) + '</label>' +
    '</div><details class="adv"><summary>Advanced</summary><p class="mu sm">Automatic is right for almost everyone: it uses one engine per processor core.</p><div class="fr2">' +
    '<label>Engines at once' + sel('setThreads', [[0, 'Automatic']].concat([...Array(Math.min(cores, 64)).keys()].map(i => [i + 1, String(i + 1)])), S.threads) + '</label>' +
    '<label>Memory per engine' + sel('setHash', [[0, 'Automatic'], [16, '16 MB'], [64, '64 MB'], [128, '128 MB'], [256, '256 MB'], [512, '512 MB'], [1024, '1 GB']], S.hash) + '</label></div></details></section>' +
    '<section><h3>Board</h3><div class="swatches" role="radiogroup" aria-label="Board colours">' + Object.entries(THEMES).map(([k, t]) => '<button type="button" class="swb" role="radio" aria-checked="' + (k === S.theme) + '" data-theme="' + k + '" title="' + t.n + '"><i style="background:linear-gradient(135deg,' + t.lt + ' 50%,' + t.dk + ' 50%)"></i>' + t.n + '</button>').join('') + '</div>' +
    '<div class="swatches" role="radiogroup" aria-label="Pieces">' + Object.entries(SETS).map(([k, n]) => '<button type="button" class="swb" role="radio" aria-checked="' + (k === S.pieces) + '" data-pieces="' + k + '">' + (k === 'symbols' ? '<i class="sym">' + GL.n + '</i>' : '<i style="background-image:url(' + pieceUrl(k, 'wn') + ')"></i>') + n + '</button>').join('') + '</div>' +
    '<div class="fr2"><label>Animation' + sel('setAnim', [['off', 'Off'], ['fast', 'Fast'], ['normal', 'Normal'], ['slow', 'Slow']], S.anim) + '</label>' +
    '<label>Move notation' + sel('setNot', [['san', 'Letters (Nf3)'], ['figurine', 'Figurines (♞f3)']], S.notation) + '</label></div>' +
    '<div class="fr">' + tog('setCo', S.coords, 'Coordinates') + tog('setAr', S.arrows, 'Best-move arrows') + tog('setHl', S.hlLast, 'Highlight last move') + tog('setCrab', S.crab, 'Coach avatar') + '</div>' +
    '<div class="co-pick"><span class="mu sm">Coach avatar (' + COACH_AVATARS.length + ' choices)</span><div class="av-grid" id="setCoachAvGrid" role="radiogroup" aria-label="Coach character">' + COACH_AVATARS.map(c => '<button type="button" class="av-sw" role="radio" aria-checked="' + (c.id === S.coachAvatar) + '" data-av="' + esc(c.id) + '" style="--bc:' + c.col + '" aria-label="' + esc(c.name + ' — ' + c.role) + '">' + c.svg + '<span>' + esc(c.name) + '</span></button>').join('') + '</div></div></section>' +
    '<section id="setSound"><h3>Sound</h3><div class="fr2"><label>Sounds' + sel('setSnd', Object.entries(SOUNDSETS), S.sound) + '</label><label>Volume<input type="range" id="setVol" min="0" max="1" step="0.05" value="' + S.volume + '"></label></div>' +
    '<p class="mu sm">Listen:</p><div class="fr">' + KINDS.map(k => '<button type="button" class="sm" data-test="' + k + '">' + KIND_NAMES[k] + '</button>').join('') + '</div>' +
    '<div id="setCustom"' + (S.sound === 'custom' ? '' : ' hidden') + '><p class="mu sm">Choose a sound file for each event. They stay in this browser. You can also put files named move.mp3, capture.mp3, castle.mp3, check.mp3, promote.mp3, end.mp3 and illegal.mp3 in the app’s <code>sounds/custom</code> folder.</p><div class="cs">' +
    KINDS.map(k => '<label class="btn sm">' + k + '<input type="file" accept="audio/*" data-snd="' + k + '" hidden></label>').join('') + '<button type="button" class="sm" id="setSndClr">Forget my files</button></div></div></section>' +
    appSection();
  const B = $('#setBody');
  if ($('#setInstall')) $('#setInstall').onclick = () => { $('#dSettings').close(); install(); };
  for (const r of $$('input[name=eng]', B)) r.onchange = () => { resetEngines(); setS('engine', r.value); };
  $('#setPreset').onchange = e => setS('preset', e.target.value);
  $('#setLines').onchange = e => setS('lines', +e.target.value);
  $('#setThreads').onchange = e => { resetEngines(); setS('threads', +e.target.value); };
  $('#setHash').onchange = e => { resetEngines(); setS('hash', +e.target.value); };
  for (const b of $$('[data-theme]', B)) b.onclick = () => { setS('theme', b.dataset.theme); for (const x of $$('[data-theme]', B)) x.setAttribute('aria-checked', x === b); };
  for (const b of $$('[data-pieces]', B)) b.onclick = () => { setS('pieces', b.dataset.pieces); for (const x of $$('[data-pieces]', B)) x.setAttribute('aria-checked', x === b); };
  $('#setAnim').onchange = e => setS('anim', e.target.value);
  $('#setNot').onchange = e => setS('notation', e.target.value);
  $('#setCo').onchange = e => setS('coords', e.target.checked);
  $('#setAr').onchange = e => setS('arrows', e.target.checked);
  for (const b of $$('[data-av]', B)) b.onclick = () => { setS('coachAvatar', b.dataset.av); for (const x of $$('[data-av]', B)) x.setAttribute('aria-checked', x === b); };
  $('#setCrab').onchange = e => setS('crab', e.target.checked);
  $('#setHl').onchange = e => setS('hlLast', e.target.checked);
  $('#setSnd').onchange = e => chooseSound(e.target.value);
  $('#setVol').oninput = e => { setS('volume', +e.target.value); };
  $('#setVol').onchange = () => play('move');
  for (const b of $$('[data-test]', B)) b.onclick = () => { unlock(); play(b.dataset.test); };
  for (const f of $$('[data-snd]', B)) f.onchange = async e => { const file = e.target.files[0]; if (!file) return; if (file.size > 2e6) { toast('Keep sound files under 2 MB.'); return; } await db.setBlob('sound:' + f.dataset.snd, file); await loadCustom(); play(f.dataset.snd); };
  $('#setSndClr').onclick = async () => { for (const k of KINDS) await db.delBlob('sound:' + k); await loadCustom(); toast('Custom sound files removed'); };
  $('#setMe').onchange = e => {
    const val = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
    if (val.length && !sync.user) promptSignInIfNeeded('Sign in to save your chess username and sync stats across devices.', () => setS('me', val));
    else setS('me', val);
  };
  watchControls();
  acctControls();
  d.showModal();
  if (at === 'sound') $('#setSound').scrollIntoView({ block: 'start' });
}

/* ---------- new games ---------- */
const noNewGames = site => site === 'chess.com'
  ? 'No new games listed. Chess.com may take a while to list a game you just finished.'
  : 'No new games listed. Recently finished games may appear later.';
const ago = t => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago'; };
function watchStatus() {
  const el = $('#setWatchSt'); if (!el) return;
  el.textContent = watch.busy ? 'Checking…' : !S.watchOn ? 'Off.' : S.watchErr ? 'The last check failed: ' + S.watchErr + '.' : S.watchLast ? 'Last checked ' + ago(S.watchLast) + '.' : 'Not checked yet.';
}
function watchControls() {
  const user = () => $('#setWatchUser').value.trim(), site = () => $('#setWatchSite').value;
  const ok = u => /^[\w-]{2,30}$/.test(u);
  const apply = () => { if (ok(user())) watch.follow(site(), user()); else { $('#setWatch').checked = false; watch.disable(); toast('Enter your ' + site() + ' username first.'); } watchStatus(); };
  $('#setWatch').onchange = e => { if (e.target.checked) apply(); else { watch.disable(); watchStatus(); } };
  $('#setWatchUser').onchange = $('#setWatchSite').onchange = () => { if (S.watchOn) apply(); };
  $('#setWatchA').onchange = e => setS('watchAnalyse', e.target.checked);
  $('#setWatchNow').onclick = async () => {
    if (!S.watchOn) { $('#setWatch').checked = true; apply(); if (!S.watchOn) return; }
    try { const n = await watch.check(true); if (!n) toast(noNewGames(S.watchSite)); } catch (e) { toast('Could not check: ' + e.message); }
    watchStatus();
  };
  watchStatus();
}

/* ---------- account and sync ---------- */
function acctControls() {
  const box = $('#setAcctB'); if (!box) return;
  const u = sync.user, st = sync.state;
  if (!u) {
    box.innerHTML = '<p class="mu sm">Sign in (Google or email) on your computer and your phone to have the same library, analysis and stats on both, kept in step as you go. ' +
      'Each device can import and analyse new games on its own. Sync stores games, analysis and usernames in Google Firebase.</p>' +
      (st === 'starting' ? '<p class="mu sm">Checking your sign-in…</p>' : st === 'error' ? '<p class="err sm">' + esc(sync.error) + '</p>' : '') +
      '<p><button type="button" class="pri" id="setSignIn">Sign in</button></p>';
    $('#setSignIn').onclick = () => sync.signIn();
    return;
  }
  const left = sync.pending;
  const line = st === 'saving' ? 'Saving ' + (left ? plural(left, 'change') : 'changes') + '…' : st === 'offline' ? 'Offline. ' + plural(left, 'change') + ' will sync when you are back online.'
    : st === 'verify' ? 'Confirm your email to start syncing: open the link we sent, then press “I’ve confirmed it” on your Account page.' : st === 'error' ? 'Sync stopped: ' + sync.error : 'Up to date' + (sync.lastOk ? ', checked ' + ago(sync.lastOk) : '') + '. Changes from your other devices arrive by themselves.';
  box.innerHTML = '<div class="acct">' + (u.photo ? '<img src="' + esc(u.photo) + '" alt="" referrerpolicy="no-referrer">' : '') + '<div><b>' + esc(u.name || 'Signed in') + '</b><br><span class="mu sm">' + esc(u.email) + '</span></div>' +
    '<button type="button" class="sm" id="setSignOut">Sign out</button></div><p class="mu sm" id="setSyncSt">' + esc(line) + '</p>';
  $('#setSignOut').onclick = async () => { if (!confirm('Sign out on this device? Its library stays here, but it stops syncing.')) return; await sync.signOut(); toast('Signed out. This device keeps its games but no longer syncs.'); acctControls(); };
}

/* ---------- sounds ---------- */
async function chooseSound(v) {
  unlock(); setS('sound', v);
  if ($('#setCustom')) $('#setCustom').hidden = v !== 'custom';
  if (v === 'custom') { const n = await loadCustom(); toast(n ? plural(n, 'custom sound') + ' ready' : 'No sound files added yet, so the wooden board plays. Add files in Settings → Sound.', 5000); }
  if (v !== 'off') play('move');
}
const SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3z"/>';
function sndIcon() {
  const b = $('#nSnd'), off = S.sound === 'off' || !(S.volume > 0);
  b.innerHTML = SPK + (off ? '<path class="w" d="M16 9.5l5 5M21 9.5l-5 5"/>' : '<path class="w" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>') + '</svg>';
  b.title = 'Sounds: ' + SOUNDSETS[S.sound] + (off && S.sound !== 'off' ? ' (volume 0)' : '');
}
function soundMenu() {
  const b = $('#nSnd'), pop = $('#sndPop');
  const draw = () => {
    pop.innerHTML = '<h4>Board sounds</h4><div class="sl" role="radiogroup" aria-label="Sound set">' + Object.entries(SOUNDSETS).map(([k, n]) => '<button type="button" role="radio" aria-checked="' + (k === S.sound) + '" data-s="' + k + '"><i></i>' + esc(n) + '</button>').join('') + '</div>' +
      '<label>Volume<input type="range" id="spVol" min="0" max="1" step="0.05" value="' + S.volume + '"></label>' +
      '<div class="bt"><button type="button" class="lnk sm" id="spMore">More sound settings</button><button type="button" class="sm" id="spX">Done</button></div>';
    for (const x of pop.querySelectorAll('[data-s]')) x.onclick = async () => { await chooseSound(x.dataset.s); draw(); pop.querySelector('[aria-checked=true]').focus(); };
    $('#spVol').oninput = e => setS('volume', +e.target.value);
    $('#spVol').onchange = () => play('move');
    $('#spMore').onclick = () => { close(); openSettings('sound'); };
    $('#spX').onclick = close;
  };
  const close = () => { pop.hidden = true; b.setAttribute('aria-expanded', 'false'); };
  b.onclick = () => { if (!pop.hidden) { close(); return; } draw(); pop.hidden = false; b.setAttribute('aria-expanded', 'true'); pop.querySelector('[aria-checked=true]').focus(); };
  document.addEventListener('pointerdown', e => { if (!pop.hidden && !pop.contains(e.target) && !b.contains(e.target)) close(); });
  pop.addEventListener('keydown', e => { if (e.key === 'Escape') { close(); b.focus(); } });
  bus.on('settings', k => { if (k === 'sound' || k === 'volume') sndIcon(); });
  sndIcon();
}

/* ---------- install as an app ---------- */
const REPO = 'https://github.com/pd302423/openshark';
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function appSection() {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const how = standalone() ? 'You are using the installed app.'
    : window.cgrInstall ? '<button type="button" id="setInstall">Install as an app</button>'
    : ios ? 'To add it to your home screen, tap Share, then Add to Home Screen.'
    : 'To install it, use Install or Add to Home screen in your browser\'s menu, if your browser offers it.';
  const offline = navigator.serviceWorker && navigator.serviceWorker.controller ? ' It works offline after your first visit, with the Lite engine.' : '';
  return '<section><h3>App</h3><p class="mu sm">' + how + offline + '</p><p class="mu sm">Free and open source: <a href="' + REPO + '" target="_blank" rel="noopener">source code and the version for your computer</a>.</p></section>';
}
async function install() {
  const p = window.cgrInstall; if (!p) return;
  p.prompt();
  try { await p.userChoice; } catch (e) { /* dismissed */ }
  window.cgrInstall = null; $('#bInstall').hidden = $('#sInstall').hidden = true;
}
function initInstall() {
  const b = $('#bInstall'), sb = $('#sInstall'), show = () => { b.hidden = sb.hidden = !window.cgrInstall || standalone(); };
  b.onclick = sb.onclick = install;
  addEventListener('cgr-installable', show);
  addEventListener('cgr-installed', () => { show(); toast('Installed. You can open OpenShark from your apps.'); });
  show();
}

// the bar across the top while the engine goes through games: how far into the current game it is
function analysisBar() {
  let t = null;
  bus.on('analysis', ev => {
    if (ev.state === 'idle' || ev.state === 'error' && !t) { if (t) { t.done(); t = null; } return; }
    if (ev.state === 'progress' || ev.state === 'queued') { if (!t) t = task('Analysing'); if (ev.n) t.set((ev.i + 1) / ev.n); }
  });
}

/* ---------- start ---------- */
async function boot() {
  // Support legacy ?nowelcome links by jumping directly into the Review workspace.
  if (/[?&]nowelcome/.test(location.search)) { setS('welcomed', true); history.replaceState(null, '', location.pathname + (location.hash || '#review')); }
  if (typeof Chess === 'undefined') { $('#bootErr').hidden = false; return; }
  const boot = task('Loading OpenShark');
  // Automatic selection applies only to an untouched, default-route startup.
  let autoLatest = !location.hash || location.hash === '#landing' || location.hash === '#review', startupReady = false;
  const stopAuto = e => { if (e.isTrusted) autoLatest = false; };
  document.addEventListener('pointerdown', stopAuto, { capture:true });
  document.addEventListener('keydown', stopAuto, { capture:true });
  addEventListener('hashchange', () => { autoLatest = false; });
  bus.on('library-loaded', () => {
    if (!startupReady || !autoLatest) return;
    const latest = library.games[0];
    if (latest && review.game?.rec?.id !== latest.id) review.openRec(latest, null).then(updateLatestStrip).catch(() => {});
    if (!S.syncOn) autoLatest = false;
  });
  analysisBar();
  initAuthModal();
  landing.init({
    openApp: () => { location.hash = 'review'; },
    openImport: () => { location.hash = 'review'; importer.open(); },
    openUser: () => { location.hash = 'review'; openSettings().then(() => { setTimeout(() => $('#setMe')?.focus(), 100); }); },
    openSample: async () => { location.hash = 'review'; await review.openSample(); },
  });
  review.init();
  library.init(o => {
    if (o && (o.rec || o.open || o.id)) {
      promptSignInIfNeeded('Sign in to review your saved games and sync analysis across devices.', () => open(o));
      return;
    }
    return open(o);
  });
  stats.init({ games: () => library.games, open });
  tactics.init({ games: () => library.games, open }); trainer.init({ games: () => library.games }); importer.init(open);
  $('#bImport').onclick = $('#sImport').onclick = () => promptSignInIfNeeded('Sign in to import and review your games across devices.', () => importer.open());
  $('#bSettings').onclick = $('#sSettings').onclick = () => openSettings();
  account.init(() => library.games);
  friends.init({ getGames:() => library.games, open:pgn => { location.hash = 'review'; review.openPractice(pgn); } });
  initFriendLibrary(() => library.games);
  soundMenu();
  syncControls();
  initInstall();
  bus.on('watch', watchStatus);
  bus.on('sync', () => { if ($('#dSettings').open) acctControls(); });
  $('#setX').onclick = () => $('#dSettings').close();
  for (const dlg of $$('dialog')) dlg.addEventListener('click', e => { if (e.target === dlg && !(dlg.id === 'dImport' && $('#impGo').disabled)) dlg.close(); });
  // Avoid building the Web Audio graph on the first frame of a piece pickup.
  addEventListener('pointerup', unlock, { once: true });
  document.addEventListener('keydown', unlock, { once: true });
  bus.on('engine-error', e => toast(e.msg));
  window.addEventListener('hashchange', route);
  if (S.sound === 'custom') loadCustom();
  // Paint the landing hero immediately when opening bare "/" instead of waiting on IndexedDB + sample fetch.
  const isBareLanding = !location.hash || location.hash === '#landing';
  if (isBareLanding) { route(); $('#app').classList.add('ready'); }
  // Start the listeners alongside local loading, before opening the last game.
  watch.init(() => library.games);
  sync.init();
  const all = await library.load();
  const last = autoLatest ? all[0] : S.lastId && all.find(r => r.id === S.lastId);
  try { if (last) await review.openRec(last, null); else await review.openSample(); }
  catch (e) { console.error(e); toast('The sample game could not be loaded.'); }
  startupReady = true;
  // A snapshot may have arrived while the sample was opening.
  if (autoLatest && library.games[0] && review.game?.rec?.id !== library.games[0].id) await review.openRec(library.games[0], null);
  updateLatestStrip();
  if (!S.syncOn) autoLatest = false;
  else sync.ready().then(async () => {
    if (!autoLatest) return;
    // Reload after hydration so a delayed listener cannot leave the initial selection stale.
    await library.load();
    autoLatest = false;
  }).catch(() => { autoLatest = false; });
  if (!isBareLanding) route();
  $('#app').classList.add('ready'); boot.done();
  if (!(await db.ok())) toast('This browser is blocking storage, so games will not be kept after you close the tab.', 6000);
}
boot();
