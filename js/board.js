// The chessboard: DOM pieces that slide, fade when captured and pop when promoted;
// drag or click to move; promotion picker; engine arrows, drawn arrows and move badges.
import { FL, GL } from './chessx.js';

export const THEMES = {
  green: { n: 'Green', lt: '#ebecd0', dk: '#739552', hl: 'rgba(245,246,105,.55)' },
  brown: { n: 'Brown', lt: '#f0d9b5', dk: '#b58863', hl: 'rgba(205,210,90,.6)' },
  blue: { n: 'Blue', lt: '#dee3e6', dk: '#8ca2ad', hl: 'rgba(155,199,0,.45)' },
  grey: { n: 'Grey', lt: '#e0e0de', dk: '#9b9a97', hl: 'rgba(240,220,90,.6)' },
  purple: { n: 'Purple', lt: '#ece6f6', dk: '#8a74c0', hl: 'rgba(255,236,120,.6)' },
  ice: { n: 'Ice', lt: '#e4eef5', dk: '#86a9c6', hl: 'rgba(120,214,180,.55)' },
};
export const SETS = { cburnett: 'Classic', merida: 'Merida', chessnut: 'Chessnut', fantasy: 'Fantasy', symbols: 'Symbols' };
export const pieceUrl = (set, code) => 'pieces/' + set + '/' + code[0] + code[1].toUpperCase() + '.svg';
const SPEED = { off: 0, fast: 120, normal: 200, slow: 320 };
const reduce = matchMedia('(prefers-reduced-motion: reduce)');

const parse = fen => {
  const m = new Map();
  fen.split(' ')[0].split('/').forEach((r, ri) => { let fi = 0; for (const ch of r) { if (/\d/.test(ch)) { fi += +ch; continue; } const t = ch.toLowerCase(); m.set(FL[fi] + (8 - ri), (ch === t ? 'b' : 'w') + t); fi++; } });
  return m;
};
// One crisp SVG for the 64 squares: a tiled gradient leaves seams and uneven squares at some zoom levels.
let DKP = ''; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if ((x + y) % 2) DKP += 'M' + x + ' ' + y + 'h1v1h-1z';
export const squaresBg = (lt, dk) => 'url("data:image/svg+xml,' + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 8' shape-rendering='crispEdges'><rect width='8' height='8' fill='" + lt + "'/><path fill='" + dk + "' d='" + DKP + "'/></svg>") + '")';
const dist = (a, b) => Math.hypot(FL.indexOf(a[0]) - FL.indexOf(b[0]), +a[1] - +b[1]);

export class Board {
  constructor(el, o = {}) {
    this.el = el; this.o = o; this.orient = 'w'; this.set = 'cburnett'; this.speed = 'normal'; this.coords = true; this.hlLast = true;
    this.pcs = new Map(); this.sel = null; this.dests = new Map(); this.movable = null;
    this.marks = { arrows: [], circles: [] }; this.auto = []; this.badge = null; this.pm = false; this.pre = null; this.last = null; this.check = null; this.fen = null; this.hover = null;
    this._lastPw = 0; this._lastDpr = 0; this._dragRect = null; this._hlJ = ''; this._ovJ = ''; this._animating = false; this._bound = [];
    el.classList.add('cb');
    el.innerHTML = '<div class="cb-hl"></div><div class="cb-co" aria-hidden="true"></div><div class="cb-pc"></div><svg class="cb-ov" viewBox="0 0 800 800" aria-hidden="true"></svg><div class="cb-pr" hidden></div>';
    [this.hl, this.co, this.pc, this.ov, this.pr] = el.children;
    this.hoverMark = document.createElement('i'); this.hoverMark.className = 'hv';
    this.bind(); this.drawCo(); this.theme('green');
    // Keep the board a whole number of device pixels per square, so squares, pieces and highlights line up at any zoom.
    if (el.parentElement && window.ResizeObserver) {
      const schedule = () => { cancelAnimationFrame(this.sf); this.sf = requestAnimationFrame(() => this.snap()); };
      this.ro = new ResizeObserver(schedule); this.ro.observe(el.parentElement);
      this._on(window, 'resize', schedule);
    }
  }
  _on(target, type, fn, opts) { target.addEventListener(type, fn, opts); this._bound.push([target, type, fn, opts]); }
  destroy() {
    cancelAnimationFrame(this.sf);
    this.ro?.disconnect(); this.ro = null;
    this.endDrag();
    for (const [t, type, fn, opts] of this._bound) t.removeEventListener(type, fn, opts);
    this._bound = [];
  }
  snap() {
    const el = this.el, p = el.parentElement, r = devicePixelRatio || 1;
    const pw = p ? p.clientWidth : 0;
    if (pw && pw === this._lastPw && r === this._lastDpr) return;
    this._lastPw = pw; this._lastDpr = r; this._dragRect = null;
    el.style.width = '';
    const w = el.getBoundingClientRect().width, s = Math.floor(w * r / 8) * 8 / r;
    if (s > 0 && Math.abs(s - w) > 0.01) el.style.width = s + 'px';
    this.settle();
  }
  // Put every piece that is not sliding, fading or being dragged exactly on its square.
  settle() {
    for (const [sq, { el }] of this.pcs) {
      if (this.drag && this.drag.el === el) continue;
      if (el.getAnimations().some(a => a.playState === 'running')) continue;
      el.classList.remove('drag'); el.style.transform = this.tr(sq);
    }
  }
  xy(sq) { const f = FL.indexOf(sq[0]), r = +sq[1] - 1; return this.orient === 'w' ? [f, 7 - r] : [7 - f, r]; }
  tr(sq) { const [x, y] = this.xy(sq); return 'translate(' + x * 100 + '%,' + y * 100 + '%)'; }
  sqAt(cx, cy, b = this.el.getBoundingClientRect()) {
    const x = Math.floor((cx - b.left) / b.width * 8), y = Math.floor((cy - b.top) / b.height * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    return this.orient === 'w' ? FL[x] + (8 - y) : FL[7 - x] + (y + 1);
  }
  dur() { return reduce.matches ? 0 : SPEED[this.speed] ?? 200; }
  theme(t) { const T = THEMES[t] || THEMES.green; this.el.style.setProperty('--lt', T.lt); this.el.style.setProperty('--dk', T.dk); this.el.style.setProperty('--hl', T.hl); this.el.dataset.theme = t; const bg = squaresBg(T.lt, T.dk); this.el.style.backgroundImage = bg; document.documentElement.style.setProperty('--sqbg', bg); }
  pieceSet(s) { this.set = SETS[s] ? s : 'cburnett'; for (const { el, code } of this.pcs.values()) this.skin(el, code); }
  showCoords(v) { this.coords = v; this.drawCo(); }
  flip(o) { this.endDrag(); this.orient = o; for (const [sq, { el }] of this.pcs) el.style.transform = this.tr(sq); this.drawCo(); this.drawHl(); this.drawOv(); }

  skin(el, code) {
    el.dataset.p = code;
    if (this.set === 'symbols') { el.style.backgroundImage = ''; el.textContent = GL[code[1]]; el.className = 'pc sym ' + code[0]; }
    else { el.textContent = ''; el.className = 'pc'; el.style.backgroundImage = 'url(' + pieceUrl(this.set, code) + ')'; }
  }
  mk(code, sq) { const d = document.createElement('div'); this.skin(d, code); d.style.transform = this.tr(sq); this.pc.appendChild(d); return d; }

  // Show a position. anim = { move: {from,to,promotion}, dropped } slides that move; any other change is matched by piece.
  setPos(fen, { last = null, check = null, anim = null } = {}) {
    const next = parse(fen), dur = anim && this.fen ? this.dur() * (anim.slow ? 2 : 1) : 0;
    // A background redraw, or the bot replying while a premove is held,
    // must not pull the piece away. A capture or navigation ends the drag.
    if (this.drag && fen !== this.fen &&
        !(this.pm && anim?.move && next.get(this.drag.sq) === this.pcs.get(this.drag.sq)?.code)) this.endDrag();
    const keep = new Map(), gone = [], come = [];
    for (const [sq, o] of this.pcs) {
      if (this.drag?.el === o.el) { keep.set(sq, o); continue; }
      if (this._animating) for (const a of o.el.getAnimations()) a.cancel();
      if (next.get(sq) === o.code) { o.el.classList.remove('drag'); o.el.style.transform = this.tr(sq); keep.set(sq, o); } else gone.push({ sq, el: o.el, code: o.code });
    }
    this._animating = !!dur;
    for (const [sq, code] of next) if (!keep.has(sq)) come.push({ sq, code });
    const pairs = [], mv = anim && anim.move;
    if (mv) {
      const gi = gone.findIndex(g => g.sq === mv.from), ci = come.findIndex(c => c.sq === mv.to);
      if (gi >= 0 && ci >= 0 && (gone[gi].code[0] === come[ci].code[0])) pairs.push([gone.splice(gi, 1)[0], come.splice(ci, 1)[0], !!anim.dropped]);
    }
    for (let i = come.length - 1; i >= 0; i--) {
      const c = come[i]; let bi = -1, bd = 99;
      gone.forEach((g, j) => { if (g.code === c.code) { const d = dist(g.sq, c.sq); if (d < bd) { bd = d; bi = j; } } });
      if (bi >= 0) pairs.push([gone.splice(bi, 1)[0], come.splice(i, 1)[0], false]);
    }
    const map = new Map(keep);
    for (const [g, c, dropped] of pairs) {
      const el = g.el, to = this.tr(c.sq), promo = g.code !== c.code;
      el.classList.remove('drag'); el.style.transform = to;
      if (dur && !dropped) {
        el.style.zIndex = 3;
        const a = el.animate([{ transform: this.tr(g.sq) }, { transform: to }], { duration: dur, easing: 'cubic-bezier(.25,.75,.35,1)' });
        a.onfinish = a.oncancel = () => { el.style.zIndex = ''; if (promo) this.pop(el, c.code, to, dur); };
        if (!promo) { /* skin unchanged */ }
      } else if (promo) this.pop(el, c.code, to, dur);
      map.set(c.sq, { el, code: c.code });
    }
    for (const g of gone) {
      if (dur) {
        const t = this.tr(g.sq); g.el.style.zIndex = 1;
        const a = g.el.animate([{ opacity: 1, transform: t + ' scale(1)' }, { opacity: 0, transform: t + ' scale(.5)' }], { duration: dur * 0.9, delay: dur * 0.45, easing: 'ease-in', fill: 'forwards' });
        a.onfinish = a.oncancel = () => g.el.remove();
      } else g.el.remove();
    }
    for (const c of come) {
      const el = this.mk(c.code, c.sq);
      if (dur) { const t = this.tr(c.sq); el.animate([{ opacity: 0, transform: t + ' scale(.7)' }, { opacity: 1, transform: t + ' scale(1)' }], { duration: dur, easing: 'ease-out' }); }
      map.set(c.sq, { el, code: c.code });
    }
    this.pcs = map; this.fen = fen; this.last = last; this.check = check; this.sel = this.drag?.sq || null;
    this.drawHl(); this.drawOv();
  }
  pop(el, code, to, dur) { this.skin(el, code); if (dur) el.animate([{ transform: to + ' scale(.55)' }, { transform: to + ' scale(1.12)' }, { transform: to + ' scale(1)' }], { duration: Math.max(160, dur), easing: 'ease-out' }); }

  // Which side may move and where: dests = Map(from -> [to, ...])
  // pre: the moves are premoves, made while the other side is to move; they go to onPremove and show as red squares
  setMovable(color, dests, pre = false) {
    if (this.drag && color !== this.movable) { this.endDrag(); this.sel = null; }
    this.movable = color; this.dests = dests || new Map(); this.pm = pre;
    if (this.sel && !this.dests.has(this.sel)) { this.endDrag(); this.sel = null; }
    this.drawHl();
  }
  setPre(p) { this.pre = p || null; this.drawHl(); }
  setAuto(a) { a = a || []; const j = JSON.stringify(a); if (j === this._autoJ) return; this._autoJ = j; this.fresh = true; this.auto = a; this.drawOv(); }
  setBadge(b) { const j = JSON.stringify(b || null); if (j === this._badgeJ) return; this._badgeJ = j; this.bFresh = true; this.badge = b; this.drawOv(); this.bFresh = false; }
  clearMarks() { if (this.marks.arrows.length || this.marks.circles.length) { this.marks = { arrows: [], circles: [] }; this.drawOv(); this.drawHl(); } }

  drawCo() {
    if (!this.coords) { this.co.innerHTML = ''; return; }
    let h = '';
    for (let i = 0; i < 8; i++) {
      const file = this.orient === 'w' ? FL[i] : FL[7 - i], rank = this.orient === 'w' ? 8 - i : i + 1;
      h += '<span class="cf ' + ((i + 7) % 2 ? 'od' : 'ol') + '" style="left:' + i * 12.5 + '%">' + file + '</span>';
      h += '<span class="cr ' + (i % 2 ? 'od' : 'ol') + '" style="top:' + i * 12.5 + '%">' + rank + '</span>';
    }
    this.co.innerHTML = h;
  }
  drawHl() {
    const q = (sq, c) => '<i class="' + c + '" style="transform:' + this.tr(sq) + '"></i>';
    let h = '';
    if (this.last && this.hlLast) h += q(this.last.from, 'lm') + q(this.last.to, 'lm');
    for (const c of this.marks.circles) h += q(c, 'mk');
    if (this.pre) h += q(this.pre.from, 'pm') + q(this.pre.to, 'pm');
    if (this.check) h += q(this.check, 'ck');
    if (this.sel) { h += q(this.sel, 'sl'); for (const d of this.dests.get(this.sel) || []) h += q(d, this.pcs.has(d) ? 'dt cap' : 'dt'); }
    if (h !== this._hlJ) { this._hlJ = h; this.hl.innerHTML = h; }
    if (this.hover && !this.hoverMark.parentNode) this.hl.appendChild(this.hoverMark);
  }
  drawOv() {
    const ctr = sq => { const [x, y] = this.xy(sq); return [x * 100 + 50, y * 100 + 50]; };
    let s = '';
    for (const a of this.auto) s += arrow(ctr(a.u.slice(0, 2)), ctr(a.u.slice(2, 4)), a.c, a.w || 15, a.o ?? 0.8, this.fresh);
    this.fresh = false;
    for (const k of this.marks.arrows) s += arrow(ctr(k.slice(0, 2)), ctr(k.slice(2, 4)), '#f2a33a', 15, 0.85);
    if (this.badge && this.badge.sq) {
      const b = this.badge, [x, y] = this.xy(b.sq), bx = Math.min(x * 100 + 86, 778), by = Math.max(y * 100 + 14, 22);
      s += '<g class="bdg' + (this.bFresh ? ' pop' : '') + '" style="transform-origin:' + bx + 'px ' + by + 'px"><circle cx="' + bx + '" cy="' + by + '" r="21" fill="' + b.c + '" stroke="#fff" stroke-width="3"/><text x="' + bx + '" y="' + (by + 1) + '" fill="' + b.t + '" font-size="' + (b.s.length > 1 ? 17 : 23) + '" font-weight="800" text-anchor="middle" dominant-baseline="central">' + b.s + '</text></g>';
    }
    if (s !== this._ovJ) { this._ovJ = s; this.ov.innerHTML = s; }
  }

  bind() {
    const el = this.el;
    this._on(el, 'contextmenu', e => e.preventDefault());
    this._on(el, 'pointerdown', e => this.down(e));
    this._on(window, 'pointermove', e => this.moveP(e));
    this._on(window, 'pointerup', e => this.up(e));
    const cancel = e => { if (this.drag?.id === e.pointerId) this.endDrag(); };
    this._on(window, 'pointercancel', cancel);
    this._on(el, 'lostpointercapture', cancel);
    this._on(window, 'blur', () => this.endDrag());
    this._on(window, 'scroll', () => { if (this.drag) this._dragRect = null; }, { passive: true, capture: true });
  }
  down(e) {
    if (this.drag || !this.pr.hidden || !e.isPrimary) return;
    const rect = this.el.getBoundingClientRect(), sq = this.sqAt(e.clientX, e.clientY, rect);
    if (!sq) return;
    if (e.button === 2) { if (this.pre) { this.pre = null; this.drawHl(); this.o.onPremove && this.o.onPremove(null); return; } this.rs = sq; return; }
    if (e.button !== 0) return;
    this.clearMarks();
    const p = this.pcs.get(sq);
    if (this.sel && this.sel !== sq && (this.dests.get(this.sel) || []).includes(sq)) { this.tryMove(this.sel, sq, false); return; }
    if (p && this.movable && p.code[0] === this.movable) {
      const was = this.sel === sq; this.sel = sq;
      if (this.dests.has(sq)) {
        // Take over even if the piece is still sliding back after Undo.
        for (const a of p.el.getAnimations()) a.cancel();
        this._dragRect = rect;
        this.drag = { sq, el: p.el, id: e.pointerId, x: e.clientX, y: e.clientY, was };
        if (e.isTrusted) this.el.setPointerCapture(e.pointerId);
        p.el.classList.add('drag');
        this.o.onDrag && this.o.onDrag(true);
        this.moveP(e); e.preventDefault();
      }
      this.drawHl();
    } else if (this.sel) { this.sel = null; this.drawHl(); }
    else if (this.pre && this.pm) { this.pre = null; this.drawHl(); this.o.onPremove && this.o.onPremove(null); }
  }
  moveP(e) {
    const d = this.drag; if (!d || e.pointerId !== d.id) return;
    const b = this._dragRect || (this._dragRect = this.el.getBoundingClientRect()), s = b.width / 8;
    d.el.style.transform = 'translate3d(' + (e.clientX - b.left - s / 2) + 'px,' + (e.clientY - b.top - s / 2) + 'px,0) scale(1.1)';
    const h = this.sqAt(e.clientX, e.clientY, b);
    if (h === this.hover) return;
    this.hover = h;
    if (!h) this.hoverMark.remove();
    else {
      this.hoverMark.style.transform = this.tr(h);
      if (!this.hoverMark.parentNode) this.hl.appendChild(this.hoverMark);
    }
  }
  endDrag() {
    const d = this.drag; if (!d) return;
    this.drag = null; this.hover = null; this._dragRect = null;
    this.hoverMark.remove();
    d.el.classList.remove('drag'); d.el.style.transform = this.tr(d.sq);
    if (this.el.hasPointerCapture(d.id)) this.el.releasePointerCapture(d.id);
    this.o.onDrag && this.o.onDrag(false);
  }
  up(e) {
    if (e.button === 2 && this.rs) { const sq = this.sqAt(e.clientX, e.clientY); this.toggleMark(this.rs, sq); this.rs = null; return; }
    const d = this.drag; if (!d || e.pointerId !== d.id) return;
    const b = this._dragRect;
    this.endDrag();
    // The tap tolerance only affects release. Even a tiny movement follows the finger.
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) >= 5) {
      const sq = this.sqAt(e.clientX, e.clientY, b || undefined);
      if (sq && sq !== d.sq && (this.dests.get(d.sq) || []).includes(sq)) { this.tryMove(d.sq, sq, true); return; }
      if (sq && sq !== d.sq) this.o.onIllegal && this.o.onIllegal();
    } else if (d.was) { this.sel = null; this.drawHl(); }
  }
  toggleMark(a, b) {
    if (!a || !b) return;
    const M = this.marks;
    if (a === b) { const i = M.circles.indexOf(a); i >= 0 ? M.circles.splice(i, 1) : M.circles.push(a); }
    else { const k = a + b, i = M.arrows.indexOf(k); i >= 0 ? M.arrows.splice(i, 1) : M.arrows.push(k); }
    this.drawOv(); this.drawHl();
  }
  async tryMove(from, to, dropped) {
    const p = this.pcs.get(from); let promo;
    if (this.pm) {   // a premove: the piece stays put, the two squares turn red; a pawn premoved to the last rank becomes a queen
      if (p) p.el.style.transform = this.tr(from);
      this.sel = null; this.pre = { from, to, promo: p && p.code[1] === 'p' && (to[1] === '8' || to[1] === '1') ? 'q' : undefined }; this.drawHl();
      if (this.o.onPremove) this.o.onPremove(this.pre);
      return;
    }
    if (p && p.code[1] === 'p' && (to[1] === '8' || to[1] === '1')) {
      if (dropped) p.el.style.transform = this.tr(to);
      promo = await this.pick(to, p.code[0]);
      if (!promo) { p.el.style.transform = this.tr(from); this.sel = null; this.drawHl(); return; }
    }
    this.sel = null; this.drawHl();
    if (dropped && p) { p.el.style.transform = this.tr(to); }
    if (this.o.onMove) await this.o.onMove(from, to, promo, dropped);
    // If the move was refused, or the app redrew something else, nothing is left between squares.
    setTimeout(() => this.settle(), (this.dur() || 0) + 60);
  }
  // promotion picker: four pieces stacked from the promotion square toward the middle
  pick(sq, color) {
    return new Promise(res => {
      const [x, y] = this.xy(sq), down = y === 0, pr = this.pr;
      pr.innerHTML = ['q', 'n', 'r', 'b'].map((t, i) => '<button type="button" data-t="' + t + '" aria-label="Promote to ' + { q: 'queen', n: 'knight', r: 'rook', b: 'bishop' }[t] + '" style="left:' + x * 12.5 + '%;top:' + (down ? i : 7 - i) * 12.5 + '%">' + (this.set === 'symbols' ? '<span class="pc sym ' + color + '">' + GL[t] + '</span>' : '<span class="pc" style="background-image:url(' + pieceUrl(this.set, color + t) + ')"></span>') + '</button>').join('');
      pr.hidden = false;
      const done = v => { pr.hidden = true; pr.innerHTML = ''; pr.onclick = null; removeEventListener('keydown', key); res(v); };
      const key = e => { if (e.key === 'Escape') done(null); };
      addEventListener('keydown', key);
      pr.onclick = e => { const b = e.target.closest('button'); done(b ? b.dataset.t : null); };
      pr.querySelector('button').focus();
    });
  }
}

// arrow from a to b (centres in the 800-unit board); knight moves bend like an L
function arrow(a, b, col, w, op, grow) {
  const dx = (b[0] - a[0]) / 100, dy = (b[1] - a[1]) / 100;
  const pts = [a];
  if ((Math.abs(dx) === 1 && Math.abs(dy) === 2) || (Math.abs(dx) === 2 && Math.abs(dy) === 1)) pts.push(Math.abs(dy) > Math.abs(dx) ? [a[0], b[1]] : [b[0], a[1]]);
  const p = pts[pts.length - 1], L = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1, ux = (b[0] - p[0]) / L, uy = (b[1] - p[1]) / L;
  const tip = [b[0] - ux * 14, b[1] - uy * 14], hl = w * 2.2, hw = w * 1.55, base = [tip[0] - ux * hl, tip[1] - uy * hl];
  const n = pts[1] || b, sL = Math.hypot(n[0] - a[0], n[1] - a[1]) || 1, st = [a[0] + (n[0] - a[0]) / sL * 20, a[1] + (n[1] - a[1]) / sL * 20];
  const f = q => q[0].toFixed(1) + ',' + q[1].toFixed(1);
  const d = 'M' + [st, ...pts.slice(1), base].map(f).join('L');
  const px = -uy * hw, py = ux * hw;
  return '<g opacity="' + op + '"' + (grow ? ' class="ar" style="transform-origin:' + a[0] + 'px ' + a[1] + 'px"' : '') + '><path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="' + w + '" stroke-linejoin="round"/><path d="M' + f(tip) + 'L' + f([base[0] + px, base[1] + py]) + 'L' + f([base[0] - px, base[1] - py]) + 'Z" fill="' + col + '"/></g>';
}
