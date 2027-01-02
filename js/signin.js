// The welcome and sign-in page (signin.html): Google, or an email and password (confirmed by a link before
// the account can sync). After signing in it returns to the app, which picks up the account from the browser's
// storage and starts syncing (sync.js). "Continue without an account" goes straight to the app.
import { FIREBASE } from './firebase-config.js';
import { setS } from './settings.js';
import { guardedMail } from './request-guard.js';

const V = '13.5.0', CDN = 'https://www.gstatic.com/firebasejs/' + V + '/';
const box = document.getElementById('aBody');
const $ = s => box.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const G = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.4-4.6 7.1l7.4 5.8c4.3-4 6.9-9.9 6.9-17.4z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-10l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>';
const isPopup = /[?&]popup=1/.test(location.search);
const back = location.hash && location.hash !== '#create' ? location.hash : '#review';
const pingParent = () => { try { localStorage.setItem('openshark.authPing', String(Date.now())); } catch { /* ignore */ } };
const go = () => {
  setS('welcomed', true);
  if (isPopup) {
    pingParent();
    try { window.close(); } catch { /* ignore */ }
    box.innerHTML = '<h2 id="aT">You’re signed in</h2><p class="msg ok">You can close this tab and return to OpenShark.</p><a class="btn pri" href="./' + back + '">Open OpenShark</a>';
    return;
  }
  location.replace('./' + back);
};
const signedIn = () => { setS('syncOn', true); pingParent(); go(); };

// what an error means, in plain words
function why(e) {
  const c = (e && e.code) || '';
  return ({
    'auth/invalid-email': 'That email address doesn’t look right.',
    'auth/missing-password': 'Enter your password.',
    'auth/invalid-credential': 'That email and password don’t match an account.',
    'auth/wrong-password': 'That password isn’t right.',
    'auth/user-not-found': 'There is no account with that email. Create one instead?',
    'auth/email-already-in-use': 'There is already an account with that email. Sign in instead.',
    'auth/weak-password': 'Choose a password of at least 6 characters.',
    'auth/too-many-requests': 'Too many tries. Wait a few minutes and try again.',
    'auth/operation-not-allowed': 'This way of signing in isn’t switched on for this project.',
    'auth/unauthorized-domain': 'This address (' + location.host + ') isn’t on the project’s list of authorised domains.',
    'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.',
    'auth/network-request-failed': 'Couldn’t reach the sign-in service. Check your connection.',
  })[c] || 'Sign-in failed' + (c ? ' (' + c.replace('auth/', '') + ')' : ': ' + (e && e.message || e)) + '.';
}

async function main() {
  if (!FIREBASE) { box.innerHTML = '<h2 id="aT">Welcome</h2><p class="mu">Accounts are not set up on this copy of OpenShark.</p><a class="btn pri" href="./?nowelcome">Open OpenShark</a>'; return; }
  const [F, A] = await Promise.all(['app', 'auth'].map(m => import(CDN + 'firebase-' + m + '.js')));
  const auth = A.getAuth(F.initializeApp(FIREBASE));
  auth.useDeviceLanguage();
  await auth.authStateReady();
  let mode = location.hash === '#create' ? 'create' : 'in';

  function draw(msg, ok) {
    const u = auth.currentUser;
    if (u) {
      const nm = u.displayName || u.email || 'your account';
      box.innerHTML = '<h2 id="aT">You’re signed in</h2><div class="who"><span class="ava" style="' + (u.photoURL ? 'background-image:url(&quot;' + esc(u.photoURL) + '&quot;)' : '') + '">' + (u.photoURL ? '' : esc(nm.replace(/^\+/, '')[0] || '?')) + '</span><div><b>' + esc(nm) + '</b><br><span class="mu sm">' + esc(u.email || '') + '</span></div></div>' +
        (u.emailVerified ? '' : '<p class="msg">' + esc(msg || ('Before this account can sync, confirm your email: we sent a link to ' + (u.email || 'your address') + '. You can use OpenShark meanwhile.')) + '</p><button type="button" id="aResend">Resend confirmation email</button>') +
        '<button type="button" class="pri" id="aGo">Continue to OpenShark</button><button type="button" id="aOut">Use another account</button>';
      $('#aGo').onclick = signedIn;
      $('#aOut').onclick = async () => { await A.signOut(auth); setS('syncOn', false); draw(); };
      const resend = $('#aResend');
      if (resend) resend.onclick = async () => {
        resend.disabled = true;
        try { await guardedMail('verify', () => A.sendEmailVerification(auth.currentUser)); draw('Confirmation email sent. Check your inbox, then continue to OpenShark.', true); }
        catch (e) { draw(e.message || why(e), false); }
      };
      return;
    }
    const create = mode === 'create', keepEm = ($('#aEm') || {}).value || '';
    box.innerHTML = '<h2 id="aT">' + (create ? 'Create your account' : 'Welcome back') + '</h2>' +
      '<div class="tabs2" role="tablist"><button type="button" role="tab" data-m="in" aria-selected="' + !create + '">Sign in</button><button type="button" role="tab" data-m="create" aria-selected="' + create + '">Create account</button></div>' +
      '<button type="button" class="gbtn" id="aG">' + G + 'Continue with Google</button>' +
      '<div class="or">or</div>' +
      '<form id="aE" novalidate>' + (create ? '<label>Your name<input id="aName" autocomplete="name" maxlength="60"></label>' : '') +
          '<label>Email<input id="aEm" type="email" autocomplete="email" required></label>' +
          '<label>Password<input id="aPw" type="password" autocomplete="' + (create ? 'new-password' : 'current-password') + '" minlength="6" required></label>' +
          '<button type="submit" class="pri">' + (create ? 'Create account' : 'Sign in') + '</button>' +
          (create ? '<p class="fine">We’ll email you a link to confirm the address. Syncing starts once it’s confirmed.</p>' : '<button type="button" class="lnk sm" id="aForgot" style="justify-self:start;padding:0;min-height:0">Forgot your password?</button>') + '</form>' +
      (msg ? '<p class="msg ' + (ok ? 'ok' : 'err') + '" role="' + (ok ? 'status' : 'alert') + '">' + esc(msg) + '</p>' : '') +
      '<p class="skip"><a href="#" id="aSkip">Continue without an account</a></p>' +
      '<p class="fine">Without an account your games stay in this browser only. With one, they sync between your devices, and only you can read them.</p>';
    if (keepEm) $('#aEm').value = keepEm;   // switching tabs keeps the email you typed
    // a message under the form, without redrawing it, so what you typed stays
    const say = (m, ok, field) => {
      let el = $('#aMsg'); if (!el) { el = document.createElement('p'); el.id = 'aMsg'; $('#aE').after(el); }
      el.className = 'msg ' + (ok ? 'ok' : 'err'); el.setAttribute('role', ok ? 'status' : 'alert'); el.textContent = m;
      if (field) field.focus();
    };
    for (const b of box.querySelectorAll('[data-m]')) b.onclick = () => { mode = b.dataset.m; draw(); };
    $('#aSkip').onclick = e => { e.preventDefault(); go(); };
    $('#aG').onclick = async () => {
      const btn = $('#aG'); btn.disabled = true;
      try { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); signedIn(); }
      catch (e) { if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') say(why(e)); }
      finally { if ($('#aG')) $('#aG').disabled = false; }
    };
    const form = $('#aE');
    form.onsubmit = async e => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      let created = false, verificationAttempted = false;
      try {
        const em = $('#aEm').value.trim(), pw = $('#aPw').value;
        if (create) {
          const name = $('#aName').value.trim();
          const cred = await A.createUserWithEmailAndPassword(auth, em, pw);
          created = true;
          if (name) await A.updateProfile(cred.user, { displayName: name });
          verificationAttempted = true;
          await guardedMail('verify', () => A.sendEmailVerification(cred.user));
        } else await A.signInWithEmailAndPassword(auth, em, pw);
        signedIn();
      } catch (err) {
        if (created && auth.currentUser && !auth.currentUser.emailVerified) {
          draw(verificationAttempted
            ? 'Your account was created, but we could not send the confirmation email. ' + (err.message || why(err)) + ' Use the resend button to try again.'
            : 'Your account was created, but setup did not finish. ' + (err.message || why(err)) + ' Use the resend button to request the confirmation email.', false);
          return;
        }
        btn.disabled = false;
        const pwErr = /password|credential/.test(err.code || '');
        say(why(err), false, pwErr ? $('#aPw') : $('#aEm'));
      }
    };
    const forgot = $('#aForgot');
    if (forgot) forgot.onclick = async () => {
      const em = $('#aEm').value.trim();
      if (!em) { say('Enter your email first, then press “Forgot your password?”.', false, $('#aEm')); return; }
      forgot.disabled = true;
      try { await guardedMail('reset', () => A.sendPasswordResetEmail(auth, em)); say('If there is an account for that address, a password reset link is on its way.', true); }
      catch (e) {
        if (e.code === 'auth/user-not-found' || e.code === 'auth/invalid-email') say('If there is an account for that address, a password reset link is on its way.', true);
        else say(why(e), false, $('#aEm'));
      }
      finally { if ($('#aForgot')) $('#aForgot').disabled = false; }
    };
  }
  draw();
}
main().catch(e => { box.innerHTML = '<h2 id="aT">Sign in</h2><p class="msg err">Sign-in could not load: ' + esc(e.message || e) + '. Check your connection.</p><p class="skip"><a href="./?nowelcome">Continue without an account</a></p>'; });
