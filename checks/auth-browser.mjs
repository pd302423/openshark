import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve(new URL('..', import.meta.url).pathname);
const origin = 'https://openshark-auth.test';
const read = name => readFileSync(resolve(root, name), 'utf8');
const authSdk = `
const a = window.authMock;
export function getAuth() { return a; }
export class GoogleAuthProvider {}
export async function signInWithPopup(auth) { window.authCalls.popup++; await new Promise(r => setTimeout(r, 80)); return {}; }
export async function createUserWithEmailAndPassword(auth, email) { const u = { email, emailVerified:false, displayName:'' }; auth.currentUser=u; return {user:u}; }
export async function updateProfile(user, data) { Object.assign(user,data); }
export async function sendEmailVerification() { window.authCalls.verify++; if (window.authCalls.verify === 1) throw Error('temporarily offline'); }
export async function signInWithEmailAndPassword(auth,email) { auth.currentUser={email,emailVerified:false}; return {user:auth.currentUser}; }
export async function sendPasswordResetEmail() { window.authCalls.reset++; await new Promise(r => setTimeout(r,80)); if(window.resetMissing){const e=Error('missing');e.code='auth/user-not-found';throw e;} }
export async function signOut(auth) { auth.currentUser=null; }
`;

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function open(t) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.addInitScript(() => {
    window.authCalls = { popup:0, verify:0, reset:0 };
    window.resetMissing = true;
    window.authMock = { currentUser:null, useDeviceLanguage(){}, authStateReady:async()=>{} };
  });
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.hostname === 'www.gstatic.com' && u.pathname.endsWith('/firebase-app.js'))
      return route.fulfill({ contentType:'text/javascript', body:'export function initializeApp(){return {}}' });
    if (u.hostname === 'www.gstatic.com' && u.pathname.endsWith('/firebase-auth.js'))
      return route.fulfill({ contentType:'text/javascript', body:authSdk });
    if (u.origin !== origin) return route.abort();
    if (u.pathname === '/js/firebase-config.js') return route.fulfill({ contentType:'text/javascript', body:'export const FIREBASE = { projectId:"test" };' });
    if (u.pathname === '/js/settings.js') return route.fulfill({ contentType:'text/javascript', body:'export function setS() {}' });
    const path = resolve(root, '.' + u.pathname);
    if (!path.startsWith(resolve(root) + sep) || !existsSync(path) || !statSync(path).isFile()) return route.fulfill({ status:404, body:'' });
    return route.fulfill({ path });
  });
  await page.goto(origin + '/signin.html');
  await page.locator('#aG').waitFor();
  return page;
}

test('email requests do not duplicate; failed signup verification has explicit retry and generic reset text', async t => {
  const page = await open(t);
  await page.fill('#aEm','reader@example.test');
  await page.locator('#aForgot').evaluate(b => { b.click(); b.click(); });
  await page.waitForFunction(() => window.authCalls.reset === 1);
  assert.match(await page.locator('#aMsg').innerText(), /If there is an account for that address/);
  await page.locator('[data-m=create]').click();
  await page.fill('#aName','Reader'); await page.fill('#aEm','reader@example.test'); await page.fill('#aPw','secret123');
  await page.locator('#aE [type=submit]').click();
  await page.locator('#aResend').waitFor();
  assert.equal(await page.evaluate(() => window.authCalls.verify),1);
  assert.match(await page.locator('#aT').innerText(),/signed in/i);
  await page.locator('#aResend').click();
  assert.equal(await page.evaluate(() => window.authCalls.verify),1);
  await page.evaluate(() => { const real=Date.now; Date.now=()=>real()+5000; });
  await page.locator('#aResend').click();
  await page.waitForFunction(() => window.authCalls.verify === 2);
  assert.match(await page.locator('#aBody').innerText(),/Confirmation email sent/);
});

test('Google sign-in button blocks repeated clicks while popup is pending', async t => {
  const page = await open(t);
  await page.locator('#aG').evaluate(b => { b.click(); b.click(); });
  await page.waitForFunction(() => window.authCalls.popup === 1);
  assert.equal(await page.evaluate(() => window.authCalls.popup),1);
});
