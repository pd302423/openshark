// The welcome and sign-in page (signin.html): Google, email and password, or a phone number with a text
// message code. After signing in it returns to the app, which picks up the account from the browser's
// storage and starts syncing (sync.js). "Continue without an account" goes straight to the app.
import { FIREBASE } from './firebase-config.js';
import { setS } from './settings.js';

const V = '13.5.0', CDN = 'https://www.gstatic.com/firebasejs/' + V + '/';
const box = document.getElementById('aBody');
const $ = s => box.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const G = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.4-4.6 7.1l7.4 5.8c4.3-4 6.9-9.9 6.9-17.4z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-10l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>';
const back = location.hash && location.hash !== '#create' ? location.hash : '#review';
const go = () => { setS('welcomed', true); location.replace('./' + back); };
const signedIn = () => { setS('syncOn', true); go(); };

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
    'auth/invalid-phone-number': 'That phone number doesn’t look right. Include the country code.',
    'auth/missing-phone-number': 'Enter your phone number.',
    'auth/invalid-verification-code': 'That code isn’t right. Check the text message and try again.',
    'auth/code-expired': 'That code has expired. Send a new one.',
    'auth/quota-exceeded': 'Too many text messages were sent today. Try again tomorrow, or use email.',
    'auth/billing-not-enabled': 'Sign-in by phone isn’t available on this project’s current Firebase plan. Use Google or email for now.',
    'auth/operation-not-allowed': 'This way of signing in isn’t switched on for this project.',
    'auth/unauthorized-domain': 'This address (' + location.host + ') isn’t on the project’s list of authorised domains.',
    'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.',
    'auth/network-request-failed': 'Couldn’t reach the sign-in service. Check your connection.',
    'auth/captcha-check-failed': 'The “I’m not a robot” check failed. Try again.',
  })[c] || 'Sign-in failed' + (c ? ' (' + c.replace('auth/', '') + ')' : ': ' + (e && e.message || e)) + '.';
}

async function main() {
  if (!FIREBASE) { box.innerHTML = '<h2 id="aT">Welcome</h2><p class="mu">Accounts are not set up on this copy of OpenShark.</p><a class="btn pri" href="./?nowelcome">Open OpenShark</a>'; return; }
  const [F, A] = await Promise.all(['app', 'auth'].map(m => import(CDN + 'firebase-' + m + '.js')));
  const auth = A.getAuth(F.initializeApp(FIREBASE));
  auth.useDeviceLanguage();
  await auth.authStateReady();
  let mode = location.hash === '#create' ? 'create' : 'in', how = 'email', confirm = null, verifier = null;

  function draw(msg, ok) {
    const u = auth.currentUser;
    if (u) {
      const nm = u.displayName || u.email || u.phoneNumber || 'your account';
      box.innerHTML = '<h2 id="aT">You’re signed in</h2><div class="who"><span class="ava" style="' + (u.photoURL ? 'background-image:url(&quot;' + esc(u.photoURL) + '&quot;)' : '') + '">' + (u.photoURL ? '' : esc(nm.replace(/^\+/, '')[0] || '?')) + '</span><div><b>' + esc(nm) + '</b><br><span class="mu sm">' + esc(u.email || u.phoneNumber || '') + '</span></div></div>' +
        '<button type="button" class="pri" id="aGo">Continue to OpenShark</button><button type="button" id="aOut">Use another account</button>';
      $('#aGo').onclick = signedIn;
      $('#aOut').onclick = async () => { await A.signOut(auth); setS('syncOn', false); draw(); };
      return;
    }
    const create = mode === 'create';
    box.innerHTML = '<h2 id="aT">' + (create ? 'Create your account' : 'Sign in') + '</h2>' +
      '<div class="tabs2" role="tablist"><button type="button" role="tab" data-m="in" aria-selected="' + !create + '">Sign in</button><button type="button" role="tab" data-m="create" aria-selected="' + create + '">Create account</button></div>' +
      '<button type="button" class="gbtn" id="aG">' + G + 'Continue with Google</button>' +
      '<div class="or">or</div>' +
      '<div class="tabs2" role="tablist" aria-label="Sign in with"><button type="button" role="tab" data-h="email" aria-selected="' + (how === 'email') + '">Email</button><button type="button" role="tab" data-h="phone" aria-selected="' + (how === 'phone') + '">Phone number</button></div>' +
      (how === 'email'
        ? '<form id="aE" novalidate>' + (create ? '<label>Your name<input id="aName" autocomplete="name" maxlength="60"></label>' : '') +
          '<label>Email<input id="aEm" type="email" autocomplete="email" required></label>' +
          '<label>Password<input id="aPw" type="password" autocomplete="' + (create ? 'new-password' : 'current-password') + '" minlength="6" required></label>' +
          '<button type="submit" class="pri">' + (create ? 'Create account' : 'Sign in') + '</button>' +
          (create ? '' : '<button type="button" class="lnk sm" id="aForgot" style="justify-self:start">Forgot your password?</button>') + '</form>'
        : confirm
          ? '<form id="aC" novalidate><label>The 6-digit code we texted you<input id="aCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label><button type="submit" class="pri">Verify and ' + (create ? 'create account' : 'sign in') + '</button><button type="button" class="lnk sm" id="aAgain" style="justify-self:start">Use a different number</button></form>'
          : '<form id="aP" novalidate><label>Phone number<span class="ph"><input id="aCc" value="+91" inputmode="tel" aria-label="Country code" maxlength="5"><input id="aNum" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="98765 43210" aria-label="Number" required></span></label>' +
            '<button type="submit" class="pri">Text me a code</button><p class="fine">Standard text message rates may apply.</p></form>') +
      (msg ? '<p class="msg ' + (ok ? 'ok' : 'err') + '" role="' + (ok ? 'status' : 'alert') + '">' + esc(msg) + '</p>' : '') +
      '<p class="skip"><a href="#" id="aSkip">Continue without an account</a></p>' +
      '<p class="fine">Without an account your games stay in this browser only. With one, they sync between your devices, and only you can read them.</p>';
    for (const b of box.querySelectorAll('[data-m]')) b.onclick = () => { mode = b.dataset.m; draw(); };
    for (const b of box.querySelectorAll('[data-h]')) b.onclick = () => { how = b.dataset.h; draw(); };
    $('#aSkip').onclick = e => { e.preventDefault(); go(); };
    $('#aG').onclick = async () => {
      try { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); signedIn(); }
      catch (e) { if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return; draw(why(e)); }
    };
    const form = $('#aE') || $('#aP') || $('#aC');
    form.onsubmit = async e => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      try {
        if (form.id === 'aE') {
          const em = $('#aEm').value.trim(), pw = $('#aPw').value;
          if (create) {
            const name = $('#aName').value.trim();
            const cred = await A.createUserWithEmailAndPassword(auth, em, pw);
            if (name) await A.updateProfile(cred.user, { displayName: name });
            A.sendEmailVerification(cred.user).catch(() => {});
          } else await A.signInWithEmailAndPassword(auth, em, pw);
          signedIn();
        } else if (form.id === 'aP') {
          const num = ($('#aCc').value.trim().replace(/^(?!\+)/, '+') + $('#aNum').value).replace(/[\s()-]/g, '');
          verifier = verifier || new A.RecaptchaVerifier(auth, 'rc', { size: 'invisible' });
          confirm = await A.signInWithPhoneNumber(auth, num, verifier);
          draw('We texted a code to ' + num + '.', true);
        } else {
          await confirm.confirm($('#aCode').value.trim());
          signedIn();
        }
      } catch (err) {
        if (form.id === 'aP' && verifier) { try { verifier.clear(); } catch (x) { /* gone */ } verifier = null; document.getElementById('rc').innerHTML = ''; }
        draw(why(err));
      }
    };
    const forgot = $('#aForgot');
    if (forgot) forgot.onclick = async () => {
      const em = $('#aEm').value.trim();
      if (!em) { draw('Enter your email first, then press “Forgot your password?”.'); return; }
      try { await A.sendPasswordResetEmail(auth, em); draw('If there is an account for ' + em + ', a link to choose a new password is on its way.', true); }
      catch (e) { draw(why(e)); }
    };
    const again = $('#aAgain'); if (again) again.onclick = () => { confirm = null; draw(); };
  }
  draw();
}
main().catch(e => { box.innerHTML = '<h2 id="aT">Sign in</h2><p class="msg err">Sign-in could not load: ' + esc(e.message || e) + '. Check your connection.</p><p class="skip"><a href="./?nowelcome">Continue without an account</a></p>'; });
