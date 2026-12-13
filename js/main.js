// Start-up, the three views (#review, #library, #stats) and the settings dialog.
import { $, $$, esc, bus, toast, plural } from './util.js';
import { S, setS } from './settings.js';
import { review } from './review.js';
import { library } from './library.js';
import { stats } from './stats.js';
import { importer } from './import.js';
import { db } from './store.js';
import { THEMES, SETS, pieceUrl } from './board.js';
import { SOUNDSETS, KINDS, play, loadCustom, unlock } from './sound.js';
import { listEngines, resetEngines, PRESETS, perPos, hasLocalServer } from './engine.js';
import { GL } from './chessx.js';

const VIEWS = ['review', 'library', 'stats'];
function route() {
  const v = (location.hash.slice(1) || 'review').split('/')[0], view = VIEWS.includes(v) ? v : 'review';
  for (const n of VIEWS) $('#v' + n[0].toUpperCase() + n.slice(1)).hidden = n !== view;
  for (const a of $$('.tnav a')) a.toggleAttribute('aria-current', a.dataset.v === view);
  if (view === 'library') library.show();
  else if (view === 'stats') stats.show();
  else review.show();
}
async function open(o) {
  if (o.act === 'import') { importer.open(); return; }
  if (o.act === 'sample') { location.hash = 'review'; await review.openSample(); return; }
  if (o.library) { location.hash = 'library'; await library.load(); return; }
  const id = o.open || o.id || (o.rec && o.rec.id), r = o.rec || (id && await db.get(id));
  if (!r) return;
  location.hash = 'review';
  try { await review.openRec(r, o.analyse || (r.sum ? null : S.preset)); } catch (e) { toast(e.message); return; }
  if (o.ply != null) review.goto(o.ply + 1);
}

/* ---------- settings ---------- */
async function openSettings() {
  const d = $('#dSettings'), list = await listEngines(true), cores = navigator.hardwareConcurrency || 4;
  const sel = (id, opts, v) => '<select id="' + id + '">' + opts.map(([k, n]) => '<option value="' + esc(k) + '"' + (String(k) === String(v) ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select>';
  const tog = (id, v, l) => '<label class="sw"><input type="checkbox" id="' + id + '"' + (v ? ' checked' : '') + '><span></span>' + l + '</label>';
  const est = k => { const s = perPos(S.engine, k), p = PRESETS[k]; return s ? 'about ' + s.toFixed(1) + ' s a move here' : 'depth ' + p.depth; };
  const iso = self.crossOriginIsolated;
  $('#setBody').innerHTML =
    '<section><h3>Engine</h3><div class="eng">' + list.map(e => '<label class="opt"><input type="radio" name="eng" value="' + esc(e.id) + '"' + (e.id === S.engine || (!list.some(x => x.id === S.engine) && e === list[0]) ? ' checked' : '') + '><span><b>' + esc(e.name) + '</b><br><span class="mu sm">' + esc(e.note) + '</span></span></label>').join('') + '</div>' +
    (list.some(e => e.kind === 'native') ? '' : '<p class="mu sm">' + (hasLocalServer() ? 'For the full-strength network on all your cores, run <code>npm run setup</code> to install Stockfish for your computer, or add any UCI engine (see the README). Then reopen Settings.' : 'This is the web version, so Stockfish runs inside your browser' + (iso ? ', on several threads' : ', on one thread') + '. For full strength on all your CPU cores, or another engine, <a href="' + REPO + '#run-it-on-your-computer" target="_blank" rel="noopener">run it on your computer</a>.') + '</p>') +
    '<div class="fr2"><label>Analysis depth' + sel('setPreset', Object.entries(PRESETS).map(([k, p]) => [k, p.n + ' · ' + est(k)]), S.preset) + '</label>' +
    '<label>Live lines' + sel('setLines', [1, 2, 3, 4, 5].map(n => [n, n + (n === 1 ? ' line' : ' lines')]), S.lines) + '</label>' +
    '<label>Threads' + sel('setThreads', [[0, 'Automatic']].concat([...Array(Math.min(cores, 64)).keys()].map(i => [i + 1, String(i + 1)])), S.threads) + '</label>' +
    '<label>Hash memory' + sel('setHash', [[0, 'Automatic'], [16, '16 MB'], [64, '64 MB'], [128, '128 MB'], [256, '256 MB'], [512, '512 MB'], [1024, '1 GB']], S.hash) + '</label></div></section>' +
    '<section><h3>Board</h3><div class="swatches" role="radiogroup" aria-label="Board colours">' + Object.entries(THEMES).map(([k, t]) => '<button type="button" class="swb" role="radio" aria-checked="' + (k === S.theme) + '" data-theme="' + k + '" title="' + t.n + '"><i style="background:linear-gradient(135deg,' + t.lt + ' 50%,' + t.dk + ' 50%)"></i>' + t.n + '</button>').join('') + '</div>' +
    '<div class="swatches" role="radiogroup" aria-label="Pieces">' + Object.entries(SETS).map(([k, n]) => '<button type="button" class="swb" role="radio" aria-checked="' + (k === S.pieces) + '" data-pieces="' + k + '">' + (k === 'symbols' ? '<i class="sym">' + GL.n + '</i>' : '<i style="background-image:url(' + pieceUrl(k, 'wn') + ')"></i>') + n + '</button>').join('') + '</div>' +
    '<div class="fr2"><label>Animation' + sel('setAnim', [['off', 'Off'], ['fast', 'Fast'], ['normal', 'Normal'], ['slow', 'Slow']], S.anim) + '</label>' +
    '<label>Move notation' + sel('setNot', [['san', 'Letters (Nf3)'], ['figurine', 'Figurines (♞f3)']], S.notation) + '</label></div>' +
    '<div class="fr">' + tog('setCo', S.coords, 'Coordinates') + tog('setAr', S.arrows, 'Best-move arrows') + tog('setHl', S.hlLast, 'Highlight last move') + '</div></section>' +
    '<section><h3>Sound</h3><div class="fr2"><label>Sounds' + sel('setSnd', Object.entries(SOUNDSETS), S.sound) + '</label><label>Volume<input type="range" id="setVol" min="0" max="1" step="0.05" value="' + S.volume + '"></label></div>' +
    '<div class="fr">' + KINDS.map(k => '<button type="button" class="sm" data-test="' + k + '">' + k[0].toUpperCase() + k.slice(1) + '</button>').join('') + '</div>' +
    '<div id="setCustom"' + (S.sound === 'custom' ? '' : ' hidden') + '><p class="mu sm">Choose a sound file for each event. They stay in this browser. You can also put files named move.mp3, capture.mp3, castle.mp3, check.mp3, promote.mp3, end.mp3 and illegal.mp3 in the app’s <code>sounds/custom</code> folder.</p><div class="cs">' +
    KINDS.map(k => '<label class="btn sm">' + k + '<input type="file" accept="audio/*" data-snd="' + k + '" hidden></label>').join('') + '<button type="button" class="sm" id="setSndClr">Forget my files</button></div></div></section>' +
    appSection() +
    '<section><h3>You</h3><label>Your usernames, separated by commas. Your side goes at the bottom of the board and stats count these games.<input type="text" id="setMe" value="' + esc(S.me.join(', ')) + '" autocomplete="off" spellcheck="false"></label></section>';
  const B = $('#setBody');
  if ($('#setInstall')) $('#setInstall').onclick = () => { $('#dSettings').close(); install(); };
  for (const r of $$('input[name=eng]', B)) r.onchange = () => { setS('engine', r.value); resetEngines(); };
  $('#setPreset').onchange = e => setS('preset', e.target.value);
  $('#setLines').onchange = e => setS('lines', +e.target.value);
  $('#setThreads').onchange = e => { setS('threads', +e.target.value); resetEngines(); };
  $('#setHash').onchange = e => { setS('hash', +e.target.value); resetEngines(); };
  for (const b of $$('[data-theme]', B)) b.onclick = () => { setS('theme', b.dataset.theme); for (const x of $$('[data-theme]', B)) x.setAttribute('aria-checked', x === b); };
  for (const b of $$('[data-pieces]', B)) b.onclick = () => { setS('pieces', b.dataset.pieces); for (const x of $$('[data-pieces]', B)) x.setAttribute('aria-checked', x === b); };
  $('#setAnim').onchange = e => setS('anim', e.target.value);
  $('#setNot').onchange = e => setS('notation', e.target.value);
  $('#setCo').onchange = e => setS('coords', e.target.checked);
  $('#setAr').onchange = e => setS('arrows', e.target.checked);
  $('#setHl').onchange = e => setS('hlLast', e.target.checked);
  $('#setSnd').onchange = async e => { setS('sound', e.target.value); $('#setCustom').hidden = e.target.value !== 'custom'; if (e.target.value === 'custom') { const n = await loadCustom(); toast(n ? plural(n, 'custom sound') + ' ready' : 'No custom sounds found yet; the Wood set plays until you add some.'); } };
  $('#setVol').oninput = e => { setS('volume', +e.target.value); };
  $('#setVol').onchange = () => play('move');
  for (const b of $$('[data-test]', B)) b.onclick = () => { unlock(); play(b.dataset.test); };
  for (const f of $$('[data-snd]', B)) f.onchange = async e => { const file = e.target.files[0]; if (!file) return; if (file.size > 2e6) { toast('Keep sound files under 2 MB.'); return; } await db.setBlob('sound:' + f.dataset.snd, file); await loadCustom(); play(f.dataset.snd); };
  $('#setSndClr').onclick = async () => { for (const k of KINDS) await db.delBlob('sound:' + k); await loadCustom(); toast('Custom sound files removed'); };
  $('#setMe').onchange = e => setS('me', e.target.value.split(',').map(s => s.trim()).filter(Boolean));
  d.showModal();
}

/* ---------- install as an app ---------- */
const REPO = 'https://github.com/pd302423/chess-game-review';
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
  window.cgrInstall = null; $('#bInstall').hidden = true;
}
function initInstall() {
  const b = $('#bInstall'), show = () => { b.hidden = !window.cgrInstall || standalone(); };
  b.onclick = install;
  addEventListener('cgr-installable', show);
  addEventListener('cgr-installed', () => { show(); toast('Installed. You can open Chess Game Review from your apps.'); });
  show();
}

/* ---------- start ---------- */
async function boot() {
  if (typeof Chess === 'undefined') { $('#bootErr').hidden = false; return; }
  review.init(); library.init(open); stats.init({ games: () => library.games, open }); importer.init(open);
  $('#bImport').onclick = () => importer.open();
  $('#bSettings').onclick = openSettings;
  initInstall();
  $('#setX').onclick = () => $('#dSettings').close();
  for (const dlg of $$('dialog')) dlg.addEventListener('click', e => { if (e.target === dlg && !(dlg.id === 'dImport' && $('#impGo').disabled)) dlg.close(); });
  document.addEventListener('pointerdown', unlock, { once: true });
  document.addEventListener('keydown', unlock, { once: true });
  bus.on('engine-error', e => toast(e.msg));
  window.addEventListener('hashchange', route);
  if (S.sound === 'custom') loadCustom();
  const all = await library.load();
  const last = S.lastId && all.find(r => r.id === S.lastId);
  try { if (last) await review.openRec(last, null); else await review.openSample(); }
  catch (e) { console.error(e); toast('The sample game could not be loaded.'); }
  route();
  $('#app').classList.add('ready');
  if (!(await db.ok())) toast('This browser is blocking storage, so games will not be kept after you close the tab.', 6000);
}
boot();
