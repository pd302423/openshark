// Start-up, the three views (#review, #library, #stats) and the settings dialog.
import { $, $$, esc, bus, toast, plural } from './util.js';
import { S, setS } from './settings.js';
import { review } from './review.js';
import { library } from './library.js';
import { stats } from './stats.js';
import { importer } from './import.js';
import { watch } from './watch.js';
import { db } from './store.js';
import { THEMES, SETS, pieceUrl } from './board.js';
import { SOUNDSETS, KINDS, KIND_NAMES, play, loadCustom, unlock } from './sound.js';
import { voice, voiceOptions, MODEL_MB, localStatus, sendRecording, forgetRecording, SPEAKERS, CHARACTERS, sampleUrl } from './voice.js';
import { sync, COARSE } from './sync.js';
import { account } from './account.js';
import { listEngines, resetEngines, PRESETS, perPos, hasLocalServer } from './engine.js';
import { GL } from './chessx.js';

const VIEWS = ['review', 'library', 'stats', 'account'];
function route() {
  const v = (location.hash.slice(1) || 'review').split('/')[0], view = VIEWS.includes(v) ? v : 'review';
  for (const n of VIEWS) $('#v' + n[0].toUpperCase() + n.slice(1)).hidden = n !== view;
  for (const a of $$('.tnav a, .snav a, #sAcct')) a.toggleAttribute('aria-current', a.dataset.v === view);
  if (view !== 'review') voice.stop();
  if (view === 'library') library.show();
  else if (view === 'stats') stats.show();
  else if (view === 'account') account.show();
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
  if (o.ply != null) { if (o.practise) review.practise(o.ply, o.practise.n ? o.practise : null); else review.goto(o.ply + 1); }
  else if (r.sum) review.firstMistake();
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
    '<section id="setNew"><h3>New games</h3><p class="mu sm">While this app is open it checks for your new games every few minutes and adds them to your library. Games you play while it is closed arrive the next time you open it.</p>' +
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
    '<div class="fr">' + tog('setCo', S.coords, 'Coordinates') + tog('setAr', S.arrows, 'Best-move arrows') + tog('setHl', S.hlLast, 'Highlight last move') + tog('setCrab', S.crab, 'Coach crab') + '</div></section>' +
    '<section id="setSound"><h3>Sound</h3><div class="fr2"><label>Sounds' + sel('setSnd', Object.entries(SOUNDSETS), S.sound) + '</label><label>Volume<input type="range" id="setVol" min="0" max="1" step="0.05" value="' + S.volume + '"></label></div>' +
    '<p class="mu sm">Listen:</p><div class="fr">' + KINDS.map(k => '<button type="button" class="sm" data-test="' + k + '">' + KIND_NAMES[k] + '</button>').join('') + '</div>' +
    '<div id="setCustom"' + (S.sound === 'custom' ? '' : ' hidden') + '><p class="mu sm">Choose a sound file for each event. They stay in this browser. You can also put files named move.mp3, capture.mp3, castle.mp3, check.mp3, promote.mp3, end.mp3 and illegal.mp3 in the app’s <code>sounds/custom</code> folder.</p><div class="cs">' +
    KINDS.map(k => '<label class="btn sm">' + k + '<input type="file" accept="audio/*" data-snd="' + k + '" hidden></label>').join('') + '<button type="button" class="sm" id="setSndClr">Forget my files</button></div></div></section>' +
    '<section id="setVoiceS"><h3>Crab voice</h3><p class="mu sm">The coach crab can say its comments out loud. The natural voice is an AI speech model (Supertonic) that runs in this browser: it downloads about ' + MODEL_MB + ' MB from Hugging Face the first time, then works offline, and nothing you do is sent anywhere. It makes speech about ten times faster than it is spoken, so the crab answers at once. This device’s voice needs no download, but how it sounds depends on your system.</p>' +
    '<div class="fr2"><label>Voice' + sel('setVoice', [['off', 'Off'], ['ai', 'Natural AI voice'], ['mine', 'My own voice (this computer)'], ['device', 'This device’s voice']], S.voice) + '</label><label>Speaker' + '<select id="setVoiceName">' + voiceOptions(S.voiceName) + '</select>' + '</label></div>' +
    '<div class="vsamp" id="setVoiceSamp"><p class="mu sm">Tap a voice to hear it and use it:</p><div class="vchips">' + SPEAKERS.map(([id, n]) => '<button type="button" class="vchip" data-v="' + id + '" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>' + n + '</button>').join('') + '</div></div>' +
    '<div class="fr2"><label>Speed' + sel('setVoiceSpeed', [['0.9', 'Slower'], ['1', 'Normal'], ['1.1', 'Faster'], ['1.25', 'Fastest']], String(S.voiceSpeed)) + '</label><label>Volume<input type="range" id="setVoiceVol" min="0" max="1" step="0.05" value="' + S.voiceVol + '"></label></div>' +
    '<p class="mu sm"><span id="setVoiceSt"></span> <button type="button" class="lnk sm" id="setVoiceTest">Hear it</button> <button type="button" class="lnk sm" id="setVoiceDel">Remove the downloaded voice</button></p>' +
    '<div id="myVoice" class="myv" hidden><p class="sm" id="myVoiceSt"></p>' +
    '<div class="bt"><button type="button" class="sm pri" id="myVoiceRec">Record my voice</button><button type="button" class="sm" id="myVoiceDel" hidden>Delete my recording</button></div>' +
    '<div id="myVoicePanel" hidden><p class="sm">Read this out loud in your normal voice, in a quiet room, then press Stop:</p><blockquote class="myv-q" id="myVoiceText"></blockquote>' +
    '<p class="sm"><span id="myVoiceTime" class="mu"></span></p><div class="bt"><button type="button" class="sm pri" id="myVoiceStop">Stop</button><button type="button" class="sm" id="myVoiceCancel">Cancel</button></div></div></div></section>' +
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
  $('#setCrab').onchange = e => setS('crab', e.target.checked);
  $('#setHl').onchange = e => setS('hlLast', e.target.checked);
  $('#setSnd').onchange = e => chooseSound(e.target.value);
  $('#setVol').oninput = e => { setS('volume', +e.target.value); };
  $('#setVol').onchange = () => play('move');
  for (const b of $$('[data-test]', B)) b.onclick = () => { unlock(); play(b.dataset.test); };
  for (const f of $$('[data-snd]', B)) f.onchange = async e => { const file = e.target.files[0]; if (!file) return; if (file.size > 2e6) { toast('Keep sound files under 2 MB.'); return; } await db.setBlob('sound:' + f.dataset.snd, file); await loadCustom(); play(f.dataset.snd); };
  $('#setSndClr').onclick = async () => { for (const k of KINDS) await db.delBlob('sound:' + k); await loadCustom(); toast('Custom sound files removed'); };
  $('#setMe').onchange = e => setS('me', e.target.value.split(',').map(s => s.trim()).filter(Boolean));
  watchControls();
  acctControls();
  voiceControls();
  d.showModal();
  if (at === 'sound') $('#setSound').scrollIntoView({ block: 'start' });
}

/* ---------- new games ---------- */
const ago = t => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago'; };
function watchStatus() {
  const el = $('#setWatchSt'); if (!el) return;
  el.textContent = watch.busy ? 'Checking…' : !S.watchOn ? 'Off.' : S.watchErr ? 'The last check failed: ' + S.watchErr + '.' : S.watchLast ? 'Last checked ' + ago(S.watchLast) + '.' : 'Not checked yet.';
}
function watchControls() {
  const user = () => $('#setWatchUser').value.trim(), site = () => $('#setWatchSite').value;
  const ok = u => /^[\w-]{2,30}$/.test(u);
  const apply = () => { if (ok(user())) watch.follow(site(), user()); else { $('#setWatch').checked = false; setS('watchOn', false); toast('Enter your ' + site() + ' username first.'); } watchStatus(); };
  $('#setWatch').onchange = e => { if (e.target.checked) apply(); else { setS('watchOn', false); watchStatus(); } };
  $('#setWatchUser').onchange = $('#setWatchSite').onchange = () => { if (S.watchOn) apply(); };
  $('#setWatchA').onchange = e => setS('watchAnalyse', e.target.checked);
  $('#setWatchNow').onclick = async () => {
    if (!S.watchOn) { $('#setWatch').checked = true; apply(); if (!S.watchOn) return; }
    try { const n = await watch.check(true); if (!n) toast('No new games.'); } catch (e) { toast('Could not check: ' + e.message); }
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
      (COARSE ? 'Analysis runs on your computer; this phone shows the results.' : 'This computer analyses new games; your phone shows the results.') + ' Your games are stored privately for your account in Google Firebase.</p>' +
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

/* ---------- the crab's voice ---------- */
const SAMPLE = 'Hi! I’m your coach crab. 1. e4 grabs central space, and 2. Nf3 develops the knight toward the center.';
async function voiceStatus() {
  const el = $('#setVoiceSt'); if (!el) return;
  const st = voice.status(), p = voice.progress;
  el.textContent = S.voice === 'off' ? 'Off.' : S.voice === 'device' ? 'Using this device’s voice.'
    : st === 'error' ? 'The voice could not load: ' + voice.error
    : st === 'loading' ? 'Downloading the voice' + (p != null ? ': ' + Math.round(p * 100) + '%' : '…')
    : st === 'ready' ? 'Ready.' : (await voice.downloaded()) ? 'Downloaded; it starts when the crab first speaks.' : 'Not downloaded yet.';
  $('#setVoiceDel').hidden = !(await voice.downloaded()) && st !== 'ready';
  $('#setVoiceName').disabled = S.voice !== 'ai';
  $('#setVoiceSamp').hidden = S.voice !== 'ai';
  chipsOn();
  myVoiceStatus();
}
/* your own voice: the program on this computer (voice/server.py) clones it from a short recording */
const READ = 'Hi, I’m your chess coach. Let’s look at this game together. That knight move was strong, but the pawn on E 5 was left without a defender. Next time, check what your opponent is threatening before you move. Nice work, keep going!';
const START_CMD = 'voice/start.sh';
async function myVoiceStatus() {
  const box = $('#myVoice'); if (!box) return;
  box.hidden = S.voice !== 'mine'; if (box.hidden) return;
  const el = $('#myVoiceSt'), s = await localStatus(true), rec = $('#myVoiceRec'), del = $('#myVoiceDel');
  rec.hidden = del.hidden = true;
  if (!s) { el.innerHTML = 'The voice program isn’t running on this computer, so the AI voice speaks instead. Start it from the OpenShark folder with <code>' + START_CMD + '</code>, then open Settings again.'; return; }
  if (s.error) { el.textContent = 'The voice program could not load its model: ' + s.error; return; }
  if (s.loading) { el.textContent = 'The voice program is loading its model…'; setTimeout(myVoiceStatus, 3000); return; }
  rec.hidden = false; del.hidden = !s.recorded;
  rec.textContent = s.recorded ? 'Record again' : 'Record my voice';
  el.textContent = s.recorded ? 'Your voice is ready (made on ' + s.device + '). Your recording stays on this computer.' : 'Record about 15 seconds of your voice. It stays on this computer; the voice program makes the crab’s lines from it.';
}
let recStop = null;
async function recordVoice() {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { toast('OpenShark can’t use the microphone: ' + (e.message || e.name)); return; }
  $('#myVoiceText').textContent = READ; $('#myVoicePanel').hidden = false; $('#myVoiceRec').hidden = true;
  const mr = new MediaRecorder(stream), chunks = [], t0 = Date.now();
  mr.ondataavailable = e => chunks.push(e.data);
  const tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); $('#myVoiceTime').textContent = 'Recording… ' + s + ' s' + (s < 8 ? '' : s > 30 ? ' (that’s plenty)' : ''); if (s >= 40) recStop(true); }, 250);
  const done = new Promise(r => { mr.onstop = r; });
  recStop = keep => { recStop = null; clearInterval(tick); mr.keep = keep; if (mr.state !== 'inactive') mr.stop(); stream.getTracks().forEach(t => t.stop()); };
  mr.start(250);
  await done;
  $('#myVoicePanel').hidden = true;
  if (!mr.keep) { myVoiceStatus(); return; }
  if (Date.now() - t0 < 6000) { toast('That was too short. Read the whole passage.'); myVoiceStatus(); return; }
  $('#myVoiceSt').textContent = 'Learning your voice…';
  try {
    const c = new (window.AudioContext || window.webkitAudioContext)(), buf = await c.decodeAudioData(await new Blob(chunks).arrayBuffer()); c.close();
    await sendRecording(buf, READ);
    await myVoiceStatus(); unlock(); voice.say(SAMPLE);
  } catch (e) { toast('Your recording could not be used: ' + e.message); myVoiceStatus(); }
}
// the speaker in use (a character's speaker, or a plain one), marked in the sample list
const speakerOf = n => (CHARACTERS[n] ? CHARACTERS[n][1] : n);
function chipsOn() { for (const b of document.querySelectorAll('.vchip')) b.setAttribute('aria-pressed', String(b.dataset.v === speakerOf(S.voiceName))); }
let sampleAudio = null;
function playSample(v) {
  voice.stop();
  if (sampleAudio) sampleAudio.pause();
  sampleAudio = new Audio(sampleUrl(v)); sampleAudio.volume = S.voiceVol ?? 1; sampleAudio.play().catch(() => {});
}
function voiceControls() {
  const test = () => { unlock(); voice.say(SAMPLE); };
  $('#setVoice').onchange = e => { setS('voice', e.target.value); if (S.voice === 'ai') voice.warm(); if (S.voice !== 'off') test(); voiceStatus(); };
  $('#setVoiceName').onchange = e => { setS('voiceName', e.target.value); chipsOn(); playSample(speakerOf(e.target.value)); };
  for (const b of document.querySelectorAll('.vchip')) b.onclick = () => {
    // a plain voice; a character that uses this speaker keeps its own pace
    if (speakerOf(S.voiceName) !== b.dataset.v) setS('voiceName', b.dataset.v);
    $('#setVoiceName').value = S.voiceName; chipsOn(); playSample(b.dataset.v);
    if (S.voice === 'ai') voice.warm();
  };
  $('#setVoiceSpeed').onchange = e => { setS('voiceSpeed', +e.target.value); test(); };
  $('#setVoiceVol').oninput = e => { setS('voiceVol', +e.target.value); voice.setVolume(+e.target.value); };
  $('#setVoiceTest').onclick = () => { if (S.voice === 'off') { setS('voice', 'ai'); $('#setVoice').value = 'ai'; voice.warm(); } test(); voiceStatus(); };
  $('#myVoiceRec').onclick = recordVoice;
  $('#myVoiceStop').onclick = () => recStop && recStop(true);
  $('#myVoiceCancel').onclick = () => recStop && recStop(false);
  $('#myVoiceDel').onclick = async () => { try { await forgetRecording(); toast('Your recording was deleted from this computer.'); } catch (e) { toast('The voice program didn’t answer.'); } myVoiceStatus(); };
  $('#setVoiceDel').onclick = async () => { await voice.forget(); $('#setVoice').value = S.voice; toast('The downloaded voice was removed from this browser.'); voiceStatus(); };
  voiceStatus();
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

/* ---------- start ---------- */
async function boot() {
  // the first visit starts on the welcome and sign-in page (once; you can carry on without an account)
  if (/[?&]nowelcome/.test(location.search)) { setS('welcomed', true); history.replaceState(null, '', location.pathname + location.hash); }
  if (sync.available && !S.syncOn && !S.welcomed) { location.replace('signin.html' + location.hash); return; }
  if (typeof Chess === 'undefined') { $('#bootErr').hidden = false; return; }
  review.init(); library.init(open); stats.init({ games: () => library.games, open }); importer.init(open);
  $('#bImport').onclick = $('#sImport').onclick = () => importer.open();
  $('#bSettings').onclick = $('#sSettings').onclick = () => openSettings();
  account.init(() => library.games);
  soundMenu();
  initInstall();
  bus.on('watch', watchStatus);
  bus.on('sync', () => { if ($('#dSettings').open) acctControls(); });
  bus.on('voice', e => { if (e.state) voiceStatus(); });
  $('#dSettings').addEventListener('close', () => { if (location.hash.slice(1).split('/')[0] !== 'review' && location.hash) voice.stop(); });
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
  watch.init();
  sync.init();
  // the crab's voice: load it soon after the app opens (if it is downloaded), so its first line comes at once
  if (S.voice === 'ai') voice.downloaded().then(d => { if (d) setTimeout(() => voice.warm(), 2500); });
  if (!(await db.ok())) toast('This browser is blocking storage, so games will not be kept after you close the tab.', 6000);
}
boot();
