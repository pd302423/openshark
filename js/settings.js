// User settings, kept in localStorage so they are ready before anything draws.
import { bus } from './util.js';

const KEY = 'cgr.settings';
export const DEF = {
  me: [],               // the user's usernames on any site; their side goes at the bottom
  engine: 'web-lite',   // engine id from engine.js listEngines()
  threads: 0,           // 0 = automatic
  hash: 0,              // MB, 0 = automatic
  preset: 'standard',   // analysis depth preset
  lines: 3,             // live engine lines (MultiPV)
  theme: 'green', pieces: 'cburnett', coords: true, anim: 'normal', arrows: true, hlLast: true, crab: true, coachAvatar: 'vix',
  sound: 'wood', volume: 0.7, crabVoice: false,  // Review commentary, using a local English voice
  notation: 'san',      // 'san' or 'figurine'
  live: false,          // live engine lines on
  watchOn: false, watchSite: 'chess.com', watchUser: '', watchAnalyse: true,   // add new games automatically (watch.js)
  watchSince: 0, watchLast: 0, watchSeen: [], watchRemoved: [], watchErr: '',
  watchAuto: false, watchDisabled: false, // distinguish an explicit opt-out from an empty first sync
  welcomed: false,      // has seen the welcome and sign-in page (signin.html)
  syncOn: false,        // signed in for sync on this device (sync.js)
  tab: 'report',
  botElo: 0, botElos: {}, botSide: 'r', premove: true, voice: true,   // the Coach view's bots (trainer.js): each bot's rating, 0 = like your opponents; voice: the bots and coach speak
  timing: {},           // measured seconds per position: { 'engineId|preset': [sum, count] }
};
export const S = (() => {
  let v = {};
  try { v = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { v = {}; }
  return Object.assign(structuredClone(DEF), v);
})();
export function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage full or blocked */ } }
export function setS(k, v) { S[k] = v; save(); bus.emit('settings', k); }

const same = (a, b) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
export const isMe = name => S.me.some(u => same(u, name));
// Which colour the user played in a game with these players, or null.
export function meColor(white, black) { return isMe(white) ? 'w' : isMe(black) ? 'b' : null; }
export function addMe(name) {
  name = (name || '').trim();
  if (name && !isMe(name)) { S.me.push(name); save(); bus.emit('settings', 'me'); }
}
