// OpenShark landing page (#vLanding) shown at bare "/" or "#landing".
// Features an asymmetric hero with a live Opera Game closing-tactic preview,
// 12 bot coach characters, social & MCP value highlights, and direct sign-in hooks.
import { $, esc, bus } from './util.js';
import { CHARS, EXTRA_AVATARS, coachEntry } from './bots.js';
import { Board } from './board.js';
import { S, setS } from './settings.js';
import { sync } from './sync.js';
import { promptSignInIfNeeded } from './auth-modal.js';

const OPERA_FRAMES = [
  {
    fen: '4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16',
    last: { from: 'e7', to: 'e6' },
    move: 'Before 16. Qb8+',
    tag: 'Find the finish',
    grade: 'brilliant',
    note: 'Black just tried to guard d8 with the queen. White forces mate in two by deflecting the knight.',
    eval: '+M2',
  },
  {
    fen: '1Q2kb1r/p2n1ppp/4q3/4p1B1/4P3/8/PPP2PPP/2KR4 b k - 1 16',
    last: { from: 'b3', to: 'b8' },
    move: '16. Qb8+ !!',
    tag: 'Brilliant',
    grade: 'brilliant',
    note: 'A queen sacrifice on b8 pulls the knight off d7. Only 16... Nxb8 is legal.',
    eval: '+M1',
  },
  {
    fen: '1n2kb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2KR4 w k - 0 17',
    last: { from: 'd7', to: 'b8' },
    move: '16... Nxb8',
    tag: 'Forced',
    grade: 'forced',
    note: 'With the knight lured away from d7, the rook slips down the d-file for mate.',
    eval: '+M1',
  },
  {
    fen: '1n1Rkb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2K5 b k - 1 17',
    last: { from: 'd1', to: 'd8' },
    move: '17. Rd8#',
    tag: 'Checkmate',
    grade: 'best',
    note: 'The bishop on g5 covers d8 and e7. Classic Morphy finish, verified locally by Stockfish 19.',
    eval: '1-0',
  },
];

const LOGO_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 20h14M7 20l1-4h8l1 4M8 16l1-4-2-2 3-5 5 1 3 4-2 6M9 9l3 1M13 7h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const FEATS = [
  {
    title: 'In-browser Stockfish 19 Lite',
    copy: 'MultiPV 2 analysis runs directly on your laptop or phone with no server uploads. Quick, Standard, and Deep presets resume cleanly if paused.',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4M10 10h4v4h-4z"/></svg>',
  },
  {
    title: '12 bot coaches from your games',
    copy: 'Pick any bot avatar as your review coach. Play Déjà, Vix, Page, Tank, Ember, Sable, Dash, Bram, Mira, Pip, Vesper, or Sol without hints during play.',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4M9 12h.01M15 12h.01M9 16h6"/></svg>',
  },
  {
    title: 'Friends, sharing & live matches',
    copy: 'Connect with a private friend code. Play casual untimed or 10+0 rapid matches, and opt in mutually to browse completed games without exposing notes.',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v1"/></svg>',
  },
  {
    title: 'Full-analysis MCP for ChatGPT',
    copy: 'Chess.com only hands assistants a bare PGN. OpenShark MCP lets ChatGPT page through real Stockfish evaluations, move grades, legal lines, and coaching text.',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 9l-4 3 4 3M16 9l4 3-4 3M13 6l-2 12"/></svg>',
  },
];

let previewBoard = null, step = 1, mounted = false, onOpenApp = () => {}, onOpenImport = () => {}, onOpenUser = () => {}, onOpenSample = () => {};

function paintPreview() {
  const f = OPERA_FRAMES[step];
  if (previewBoard) {
    previewBoard.setPos(f.fen, { last: f.last });
    previewBoard.setAuto(step === 0 ? [{ from: 'b3', to: 'b8', color: '#7ec850' }] : step === 2 ? [{ from: 'd1', to: 'd8', color: '#7ec850' }] : []);
  }
  const m = $('#lpMove'); if (m) m.textContent = f.move;
  const t = $('#lpTag'); if (t) { t.textContent = f.tag; t.dataset.g = f.grade; }
  const e = $('#lpEval'); if (e) e.textContent = f.eval;
  const n = $('#lpNote'); if (n) n.textContent = f.note;
  const prev = $('#lpPrev'), next = $('#lpNext');
  if (prev) prev.disabled = step === 0;
  if (next) next.disabled = step === OPERA_FRAMES.length - 1;
}

function render() {
  const root = $('#vLanding'); if (!root) return;
  const coach = coachEntry(S.coachAvatar);
  const user = sync.user;
  const botCards = Object.values(CHARS).map(c =>
    '<button type="button" class="lp-bot' + (c.id === coach.id ? ' on' : '') + '" data-lp-bot="' + esc(c.id) + '" style="--bc:' + c.col + '">' +
      '<span class="lp-bav">' + c.svg + '</span>' +
      '<span class="lp-bt"><b>' + esc(c.name) + '</b><small>' + esc(c.role) + '</small></span>' +
    '</button>'
  ).join('');
  const extraAvCards = EXTRA_AVATARS.map(c =>
    '<button type="button" class="lp-bot' + (c.id === coach.id ? ' on' : '') + '" data-lp-bot="' + esc(c.id) + '" style="--bc:' + c.col + '">' +
      '<span class="lp-bav">' + c.svg + '</span>' +
      '<span class="lp-bt"><b>' + esc(c.name) + '</b><small>' + esc(c.role) + '</small></span>' +
    '</button>'
  ).join('');

  root.innerHTML =
    '<header class="lp-nav">' +
      '<a class="brand" href="#landing"><span class="logo">' + LOGO_SVG + '</span><span>OpenShark</span></a>' +
      '<nav class="lp-links" aria-label="Landing sections">' +
        '<a href="#lp-features">Features</a>' +
        '<a href="#lp-bots">Coaches</a>' +
        '<a href="#lp-mcp">MCP</a>' +
      '</nav>' +
      '<div class="lp-nact">' +
        (user
          ? '<button type="button" class="lp-linkbtn" data-lp="app">Open workspace</button>'
          : '<button type="button" class="lp-linkbtn" data-lp="signin">Sign in</button>') +
        '<button type="button" class="pri" data-lp="review">Review a game</button>' +
      '</div>' +
    '</header>' +

    '<section class="lp-hero">' +
      '<div class="lp-copy">' +
        '<h1>Every move explained, right inside your browser.</h1>' +
        '<p class="lp-lead">Review games from Chess.com, Lichess, or PGN with Stockfish 19 Lite running privately on your device. Train against 12 distinct bot coaches, challenge friends, and export full engine analysis to ChatGPT.</p>' +
        '<div class="lp-ctas">' +
          '<button type="button" class="pri lp-big" data-lp="review">Review a game</button>' +
          '<button type="button" class="lp-big" data-lp="sample">Try Opera Game</button>' +
          '<button type="button" class="lp-ghost" data-lp="username">Add username</button>' +
        '</div>' +
        '<p class="lp-meta">Local-first IndexedDB storage · Optional Firebase sync · Offline PWA</p>' +
      '</div>' +

      '<figure class="lp-stage" aria-label="Interactive Opera Game review preview">' +
        '<div class="lp-stage-hd">' +
          '<div><b>Morphy vs Duke of Brunswick</b><span>Paris, 1858 · Recorded Stockfish 19 review</span></div>' +
          '<span class="lp-eval" id="lpEval">+M1</span>' +
        '</div>' +
        '<div class="lp-board-wrap"><div id="lpBoard" class="lp-board" role="img" aria-label="Opera Game preview board"></div></div>' +
        '<figcaption class="lp-coach">' +
          '<span class="lp-cav" id="lpCoachAv">' + coach.svg + '</span>' +
          '<div class="lp-cbody">' +
            '<div class="lp-ctop"><strong id="lpMove">16. Qb8+ !!</strong><span class="lp-tag" id="lpTag" data-g="brilliant">Brilliant</span></div>' +
            '<p id="lpNote"></p>' +
          '</div>' +
        '</figcaption>' +
        '<div class="lp-step">' +
          '<button type="button" id="lpPrev" aria-label="Previous preview move">Back</button>' +
          '<span class="mu sm">Step the closing tactic</span>' +
          '<button type="button" id="lpNext" class="pri" aria-label="Next preview move">Next move</button>' +
        '</div>' +
      '</figure>' +
    '</section>' +

    '<section class="lp-sec" id="lp-features">' +
      '<div class="lp-sh"><h2>Built for real post-game review</h2><p>Fast on a laptop, light on a phone, and private by default.</p></div>' +
      '<div class="lp-grid">' +
        FEATS.map(f => '<article class="lp-card"><span class="lp-ic">' + f.icon + '</span><h3>' + esc(f.title) + '</h3><p>' + esc(f.copy) + '</p></article>').join('') +
      '</div>' +
    '</section>' +

    '<section class="lp-sec" id="lp-bots">' +
      '<div class="lp-sh"><h2>Choose your coach avatar &amp; sparring roster</h2><p>Pick any of the 24 pixel-art avatars below to guide your reviews — including 12 playable bot personalities and 12 bonus chess &amp; animal mascots.</p></div>' +
      '<div class="lp-bots">' + botCards + '</div>' +
      '<h3 class="lp-subh">More coach avatars</h3>' +
      '<div class="lp-bots">' + extraAvCards + '</div>' +
      '<div class="lp-bot-foot"><button type="button" data-lp="coach">Open Coach roster</button></div>' +
    '</section>' +

    '<section class="lp-sec lp-mcp" id="lp-mcp">' +
      '<div class="lp-mcp-in">' +
        '<div>' +
          '<h2>Why OpenShark has an MCP server</h2>' +
          '<p>When you paste a game from Chess.com into ChatGPT, the assistant only sees raw moves and has to guess evaluations. OpenShark exports the verified Stockfish analysis — accuracy, move ratings, eval before and after, both engine lines, and plain-English coaching — and its MCP lets ChatGPT page through every move accurately.</p>' +
          '<div class="lp-ctas">' +
            '<button type="button" class="pri" data-lp="sample">Inspect a reviewed game</button>' +
            '<button type="button" data-lp="app">Open workspace</button>' +
          '</div>' +
        '</div>' +
        '<dl class="lp-compare">' +
          '<div><dt>Plain PGN only</dt><dd>Moves without evaluations, missed tactics, or engine principal variations.</dd></div>' +
          '<div><dt>OpenShark MCP</dt><dd>Paged move-by-move evaluations, win-chance drops, ratings, legal PVs, and coaching notes reconstructed from saved analysis.</dd></div>' +
          '<div><dt>Privacy scope</dt><dd>Runs only on files or PGN text you supply. Never accesses your browser storage or private library on its own.</dd></div>' +
        '</dl>' +
      '</div>' +
    '</section>' +

    '<footer class="lp-foot">' +
      '<span>OpenShark · GPL-3.0-or-later · Runs locally in your browser</span>' +
      '<div>' +
        '<a href="#review">Review</a>' +
        '<a href="#library">Library</a>' +
        '<a href="#friends">Friends</a>' +
        '<a href="#stats">Stats</a>' +
        '<a href="https://github.com/pd302423/openshark" target="_blank" rel="noopener">GitHub</a>' +
      '</div>' +
    '</footer>';

  previewBoard?.destroy();
  previewBoard = new Board($('#lpBoard'), { viewOnly: true });
  previewBoard.theme(S.theme);
  previewBoard.pieceSet(S.pieces);
  previewBoard.showCoords(false);
  previewBoard.speed = 'fast';
  paintPreview();
}

export const landing = {
  init({ openApp, openImport, openUser, openSample }) {
    onOpenApp = openApp;
    onOpenImport = openImport;
    onOpenUser = openUser;
    onOpenSample = openSample;
    const root = $('#vLanding'); if (!root) return;
    root.addEventListener('click', e => {
      const link = e.target.closest('a[href^="#lp-"]');
      if (link) {
        e.preventDefault();
        const target = root.querySelector(link.getAttribute('href'));
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      if (e.target.closest('#lpPrev')) { if (step > 0) { step--; paintPreview(); } return; }
      if (e.target.closest('#lpNext')) { if (step < OPERA_FRAMES.length - 1) { step++; paintPreview(); } return; }
      const bot = e.target.closest('[data-lp-bot]');
      if (bot) {
        setS('coachAvatar', bot.dataset.lpBot);
        const picked = coachEntry(bot.dataset.lpBot);
        if (picked && $('#lpCoachAv')) $('#lpCoachAv').innerHTML = picked.svg;
        for (const el of root.querySelectorAll('[data-lp-bot]')) el.classList.toggle('on', el === bot);
        return;
      }
      const btn = e.target.closest('[data-lp]'); if (!btn) return;
      const act = btn.dataset.lp;
      if (act === 'signin') bus.emit('open-auth', { reason: 'Sign in to sync your library, add friends, and play matches.' });
      else if (act === 'app') onOpenApp();
      else if (act === 'sample') onOpenSample();
      else if (act === 'coach') { location.hash = 'coach'; }
      else if (act === 'review') promptSignInIfNeeded('Sign in to review your games and keep them synced across devices.', () => onOpenImport());
      else if (act === 'username') promptSignInIfNeeded('Sign in to save your Chess.com or Lichess username across devices.', () => onOpenUser());
    });
    bus.on('sync', () => { if (!root.hidden && mounted) render(); });
    bus.on('settings', k => {
      if (k === 'theme' || k === 'pieces') {
        previewBoard?.theme(S.theme);
        previewBoard?.pieceSet(S.pieces);
      }
    });
  },
  show() {
    mounted = true;
    render();
  },
  hide() {
    mounted = false;
  },
};
