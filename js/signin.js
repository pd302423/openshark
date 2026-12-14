// The sign-in page (signin.html). After signing in it returns to the app, which picks up the signed-in
// account from the browser's storage and starts syncing (sync.js).
import { FIREBASE } from './firebase-config.js';
import { S, setS } from './settings.js';

const V = '13.5.0', CDN = 'https://www.gstatic.com/firebasejs/' + V + '/';
const body = document.getElementById('siBody');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const G = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.4-4.6 7.1l7.4 5.8c4.3-4 6.9-9.9 6.9-17.4z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-10l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>';

async function main() {
  if (!FIREBASE) { body.innerHTML = '<p>Accounts are not set up on this copy of OpenShark.</p>'; return; }
  const [F, A] = await Promise.all(['app', 'auth'].map(m => import(CDN + 'firebase-' + m + '.js')));
  const auth = A.getAuth(F.initializeApp(FIREBASE));
  await auth.authStateReady();
  const done = () => { setS('syncOn', true); location.replace('./#library'); };
  const draw = msg => {
    const u = auth.currentUser;
    if (u) {
      body.innerHTML = '<div class="who">' + (u.photoURL ? '<img src="' + esc(u.photoURL) + '" alt="" referrerpolicy="no-referrer">' : '') + '<div><b>' + esc(u.displayName || 'Signed in') + '</b><br><span class="mu sm">' + esc(u.email || '') + '</span></div></div>' +
        '<button type="button" class="pri" id="siGo">Continue to OpenShark</button><button type="button" id="siOut">Use another account</button>';
      document.getElementById('siGo').onclick = done;
      document.getElementById('siOut').onclick = async () => { await A.signOut(auth); setS('syncOn', false); draw(); };
      return;
    }
    body.innerHTML = '<button type="button" class="gbtn" id="siG">' + G + 'Sign in with Google</button>' + (msg ? '<p class="err sm" role="alert">' + esc(msg) + '</p>' : '');
    document.getElementById('siG').onclick = async () => {
      try { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); done(); }
      catch (e) {
        const c = e.code || '';
        draw(c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request' ? '' :
          c === 'auth/popup-blocked' ? 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.' :
          c === 'auth/unauthorized-domain' ? 'This address (' + location.host + ') is not on the project’s list of authorised domains.' :
          'Sign-in failed: ' + (e.message || e));
      }
    };
  };
  draw();
}
main().catch(e => { body.innerHTML = '<p class="err">Sign-in could not load: ' + esc(e.message || e) + '. Check your connection.</p>'; });
