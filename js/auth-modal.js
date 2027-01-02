// In-app Sign-in / Create account modal tab (#dAuth).
// Respects COOP/COEP isolation: email/password works inline via Firebase Auth,
// while Google sign-in opens the non-isolated signin.html?popup=1 window/tab and
// syncs back automatically via localStorage ping + window focus.
import { $, esc, bus, toast } from './util.js';
import { setS } from './settings.js';
import { sync } from './sync.js';
import { FIREBASE } from './firebase-config.js';
import { guardedMail } from './request-guard.js';

const GUEST_KEY = 'openshark.guestOk';
const PING_KEY = 'openshark.authPing';
const G_ICON = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.4-4.6 7.1l7.4 5.8c4.3-4 6.9-9.9 6.9-17.4z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-10l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>';

let dlg = null, mode = 'in', pending = null, reasonText = '', opener = null;
let popupRef = null;

function why(e) {
  const c = (e && e.code) || '';
  return ({
    'auth/invalid-email': 'That email address does not look right.',
    'auth/missing-password': 'Enter your password.',
    'auth/invalid-credential': 'That email and password do not match an account.',
    'auth/wrong-password': 'That password is not right.',
    'auth/user-not-found': 'No account matches that email. Switch to Create account.',
    'auth/email-already-in-use': 'An account already uses that email. Switch to Sign in.',
    'auth/weak-password': 'Choose a password of at least 6 characters.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/operation-not-allowed': 'This sign-in method is not enabled for this project.',
    'auth/network-request-failed': 'Could not reach the sign-in service. Check your connection.',
  })[c] || 'Sign-in failed' + (c ? ' (' + c.replace('auth/', '') + ')' : '') + '.';
}

export const guestAllowed = () => {
  try { return sessionStorage.getItem(GUEST_KEY) === '1'; } catch { return false; }
};
const allowGuest = () => {
  try { sessionStorage.setItem(GUEST_KEY, '1'); } catch { /* ignore */ }
};

function finish(signedIn) {
  const cb = pending; pending = null;
  if (dlg?.open) dlg.close();
  if (cb) cb(signedIn);
}

function draw(msg = '', ok = false) {
  const body = $('#authBody'); if (!body) return;
  const create = mode === 'create';
  const keepEm = ($('#authEm') || {}).value || '';
  const available = !!FIREBASE;
  body.innerHTML =
    '<div class="dh"><h2 id="authT" tabindex="-1">' + (create ? 'Create your account' : 'Sign in to OpenShark') + '</h2>' +
    '<button type="button" id="authX" class="icon" aria-label="Close">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button></div>' +
    (reasonText ? '<p class="auth-why">' + esc(reasonText) + '</p>' : '') +
    (available
      ? '<div class="auth-tabs" role="tablist" aria-label="Account mode">' +
          '<button type="button" role="tab" data-am="in" aria-selected="' + !create + '">Sign in</button>' +
          '<button type="button" role="tab" data-am="create" aria-selected="' + create + '">Create account</button>' +
        '</div>' +
        '<button type="button" class="gbtn" id="authGoogle">' + G_ICON + '<span>Continue with Google</span></button>' +
        '<div class="auth-or"><span>or with email</span></div>' +
        '<form id="authForm" novalidate>' +
          (create ? '<label>Your name<input id="authName" type="text" autocomplete="name" maxlength="60" placeholder="Optional display name"></label>' : '') +
          '<label>Email<input id="authEm" type="email" autocomplete="email" required placeholder="you@example.com"></label>' +
          '<label>Password<input id="authPw" type="password" autocomplete="' + (create ? 'new-password' : 'current-password') + '" minlength="6" required placeholder="At least 6 characters"></label>' +
          '<button type="submit" class="pri auth-sub">' + (create ? 'Create account' : 'Sign in') + '</button>' +
          (create
            ? '<p class="mu sm auth-fine">We will email a confirmation link. Cloud sync and friends unlock once verified.</p>'
            : '<button type="button" class="lnk sm auth-forgot" id="authForgot">Forgot your password?</button>') +
        '</form>'
      : '<div class="auth-local"><p>Accounts are not configured on this offline copy of OpenShark. You can still review games, use bot coaches, and keep everything saved in this browser.</p></div>') +
    (msg ? '<p class="auth-msg ' + (ok ? 'ok' : 'err') + '" role="' + (ok ? 'status' : 'alert') + '">' + esc(msg) + '</p>' : '') +
    '<div class="auth-foot">' +
      '<button type="button" class="auth-skip" id="authSkip">Continue without signing in</button>' +
      (available ? '<a class="mu sm" href="signin.html" target="_blank" rel="noopener">Open full sign-in tab</a>' : '') +
    '</div>';

  if (keepEm && $('#authEm')) $('#authEm').value = keepEm;

  $('#authX').onclick = () => { pending = null; dlg.close(); };
  $('#authSkip').onclick = () => { allowGuest(); setS('welcomed', true); finish(false); };

  const say = (text, isOk, focusEl) => {
    let el = $('#authMsg');
    if (!el) {
      el = document.createElement('p'); el.id = 'authMsg';
      ($('#authForm') || body.querySelector('.auth-local') || body.lastChild).after(el);
    }
    el.className = 'auth-msg ' + (isOk ? 'ok' : 'err');
    el.setAttribute('role', isOk ? 'status' : 'alert');
    el.textContent = text;
    if (focusEl) focusEl.focus();
  };

  for (const b of body.querySelectorAll('[data-am]')) {
    b.onclick = () => { mode = b.dataset.am; draw(); };
  }

  const gBtn = $('#authGoogle');
  if (gBtn) {
    gBtn.onclick = () => {
      const target = 'signin.html?popup=1' + (create ? '#create' : '');
      const w = Math.min(500, screen.availWidth - 40), h = Math.min(680, screen.availHeight - 60);
      const left = Math.max(0, Math.round(screenX + (outerWidth - w) / 2));
      const top = Math.max(0, Math.round(screenY + (outerHeight - h) / 2));
      popupRef = window.open(target, 'openshark_signin', `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
      if (!popupRef) {
        location.href = 'signin.html' + (create ? '#create' : (location.hash || '#review'));
        return;
      }
      say('Finish signing in inside the OpenShark sign-in tab. This window will update automatically.', true);
    };
  }

  const form = $('#authForm');
  if (form) {
    form.onsubmit = async e => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]');
      const em = $('#authEm').value.trim(), pw = $('#authPw').value;
      if (!em) { say('Enter your email address.', false, $('#authEm')); return; }
      if (pw.length < 6) { say('Enter a password of at least 6 characters.', false, $('#authPw')); return; }
      btn.disabled = true;
      let created = false;
      try {
        const ctx = await sync.loadAuth();
        if (!ctx) { say('Accounts are unavailable offline.', false); return; }
        const { A, auth } = ctx;
        if (create) {
          const name = ($('#authName')?.value || '').trim();
          const cred = await A.createUserWithEmailAndPassword(auth, em, pw);
          created = true;
          if (name) await A.updateProfile(cred.user, { displayName: name });
          await guardedMail('verify', () => A.sendEmailVerification(cred.user));
          setS('welcomed', true);
          await sync.activate();
          toast('Account created. Confirm your email to start syncing.', 5000);
          finish(true);
          return;
        }
        await A.signInWithEmailAndPassword(auth, em, pw);
        setS('welcomed', true);
        await sync.activate();
        toast('Signed in to OpenShark.');
        finish(true);
      } catch (err) {
        btn.disabled = false;
        if (created) {
          setS('welcomed', true);
          await sync.activate().catch(() => {});
          say('Account created, but confirmation email could not be sent yet. You can resend it on your Account page.', false);
          return;
        }
        say(why(err), false, /password|credential/.test(err?.code || '') ? $('#authPw') : $('#authEm'));
      }
    };
  }

  const forgot = $('#authForgot');
  if (forgot) {
    forgot.onclick = async () => {
      const em = $('#authEm').value.trim();
      if (!em) { say('Enter your email first, then choose Forgot your password.', false, $('#authEm')); return; }
      forgot.disabled = true;
      try {
        const ctx = await sync.loadAuth();
        await guardedMail('reset', () => ctx.A.sendPasswordResetEmail(ctx.auth, em));
        say('If an account exists for that email, a reset link is on its way.', true);
      } catch (e) {
        if (e.code === 'auth/user-not-found' || e.code === 'auth/invalid-email')
          say('If an account exists for that email, a reset link is on its way.', true);
        else say(why(e), false, $('#authEm'));
      } finally { if ($('#authForgot')) $('#authForgot').disabled = false; }
    };
  }
}

async function syncFromPopup() {
  if (!FIREBASE) return;
  try {
    const ctx = await sync.loadAuth();
    await ctx?.auth?.authStateReady?.();
    if (ctx?.auth?.currentUser) {
      setS('welcomed', true);
      await sync.activate();
      toast('Signed in to OpenShark.');
      if (dlg?.open) finish(true);
    }
  } catch { /* ignore transient check */ }
}

export function initAuthModal() {
  dlg = $('#dAuth');
  if (!dlg) return;
  dlg.addEventListener('close', () => {
    const prev = opener; opener = null;
    if (prev && prev.isConnected) prev.focus?.({ preventScroll: true });
  });
  dlg.addEventListener('click', e => {
    if (e.target === dlg) { pending = null; dlg.close(); }
  });
  bus.on('open-auth', opts => openAuthModal(opts));
  window.addEventListener('storage', e => {
    if (e.key === PING_KEY) syncFromPopup();
  });
  window.addEventListener('focus', () => {
    if (popupRef && (popupRef.closed || dlg?.open)) { popupRef = null; syncFromPopup(); }
  });
}

export function openAuthModal({ mode: nextMode = 'in', reason = '', onContinue = null } = {}) {
  if (!dlg) { if (onContinue) onContinue(false); return; }
  if (sync.user) { if (onContinue) onContinue(true); return; }
  mode = nextMode === 'create' ? 'create' : 'in';
  reasonText = reason;
  pending = typeof onContinue === 'function' ? onContinue : null;
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  draw();
  if (!dlg.open) dlg.showModal();
  $('#authT')?.focus({ preventScroll: true });
}

// Guard user-initiated review or username actions behind the sign-in tab when signed out.
// Respects an explicit "Continue without signing in" choice for the current session.
export function promptSignInIfNeeded(reason, onContinue) {
  if (sync.user || guestAllowed()) { onContinue(!!sync.user); return; }
  openAuthModal({ reason, onContinue });
}
