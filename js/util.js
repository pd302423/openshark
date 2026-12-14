// Small shared helpers: DOM, text, time and a tiny event bus.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const plural = (n, w, p = w + 's') => n + ' ' + (n === 1 ? w : p);

// 'YYYY-MM-DD' or 'YYYY.MM.DD' -> '13 Dec 2026'
// When a game was played (its date and time are UTC in the PGN), and the day it falls on where you are.
export const gameTime = r => /^\d{4}-\d\d-\d\d$/.test(r.date || '') ? Date.parse(r.date + 'T' + (/^\d\d:\d\d(:\d\d)?$/.test(r.time || '') ? r.time : '12:00:00') + 'Z') : (r.added || 0);
const p2 = n => String(n).padStart(2, '0');
export const dayKey = t => { const d = new Date(t); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
export const dayStart = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
export const nextDay = key => dayStart(dayKey(dayStart(key) + 36e5 * 36));
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function dayName(key) {
  const today = dayKey(Date.now());
  if (key === today) return 'Today';
  if (key === dayKey(dayStart(today) - 1)) return 'Yesterday';
  const d = new Date(dayStart(key));
  return WD[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()] + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '');
}
export const clock = t => { const d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()); };
export function niceDate(s) {
  const p = String(s || '').split(/[.-]/);
  if (p.length !== 3 || !/^\d+$/.test(p[1]) || !/^\d+$/.test(p[2])) return '';
  return (+p[2]) + ' ' + MON[+p[1] - 1] + ' ' + p[0];
}
// seconds -> 9:58 or 0:07.4 (tenths under 20 s, like chess clocks)
export function fmtClock(s) {
  if (s == null || isNaN(s)) return '';
  if (s >= 3600) { const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h + ':' + String(m).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0'); }
  const m = Math.floor(s / 60), r = s - m * 60;
  return s < 20 ? m + ':' + (r < 10 ? '0' : '') + r.toFixed(1) : m + ':' + String(Math.floor(r)).padStart(2, '0');
}
// seconds -> '1m 20s', '45s', '2h 5m'
export function fmtDur(s) {
  if (s == null || isNaN(s)) return '–';
  s = Math.round(s);
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm' + (s % 60 ? ' ' + (s % 60) + 's' : '');
  return Math.floor(s / 3600) + 'h ' + Math.floor(s % 3600 / 60) + 'm';
}
export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export function throttle(fn, ms) {
  let last = 0, t = null;
  return (...a) => {
    const now = performance.now(), wait = last + ms - now;
    if (wait <= 0) { last = now; fn(...a); }
    else if (!t) t = setTimeout(() => { t = null; last = performance.now(); fn(...a); }, wait);
  };
}

const L = new Map();
export const bus = {
  on(n, f) { if (!L.has(n)) L.set(n, new Set()); L.get(n).add(f); return () => L.get(n).delete(f); },
  emit(n, d) { for (const f of L.get(n) || []) { try { f(d); } catch (e) { console.error(e); } } }
};

let toastT = null;
// act: { label, fn } adds a button to the message, such as Undo
export function toast(msg, ms = 3200, act = null) {
  const el = $('#toast'); if (!el) return;
  el.textContent = msg; el.hidden = false; el.classList.add('on');
  if (act) { const b = document.createElement('button'); b.type = 'button'; b.className = 'sm tact'; b.textContent = act.label; b.onclick = () => { clearTimeout(toastT); el.classList.remove('on'); el.hidden = true; act.fn(); }; el.append(' ', b); }
  clearTimeout(toastT); toastT = setTimeout(() => { el.classList.remove('on'); el.hidden = true; }, ms);
}
export function download(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
