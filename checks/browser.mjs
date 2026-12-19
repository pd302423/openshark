// All network requests are intercepted. The app still uses real IndexedDB and Stockfish.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(resolve(root, name), 'utf8');
const origin = 'https://openshark.test';
const sdk = {
  app: 'export function initializeApp() { return {} }',
  auth: 'export function initializeAuth() { return {} }\n' +
    'export function onAuthStateChanged(auth, cb) { cb({ uid: "user", providerData: [], metadata: {}, emailVerified: true }) }',
  firestore: read('checks/firestore.mjs'),
};
const today = new Date().toISOString().slice(0, 10).replaceAll('-', '.');
function game(id, moves = '1.e4 e5 1-0') {
  const url = 'https://www.chess.com/game/live/' + id;
  const pgn = '[Link "' + url + '"]\n[Date "' + today + '"]\n[White "Alice"]\n[Black "Bob' + id + '"]\n\n' + moves;
  return { url, pgn, end_time: Math.floor(Date.now() / 1000) };
}

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function open(t, first, games = []) {
  const page = await browser.newPage({
    serviceWorkers: 'block', isMobile: !!first, hasTouch: !!first,
    viewport: first ? { width: 375, height: 795 } : { width: 1360, height: 800 },
  });
  const errors = [];
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    const headers = { 'Access-Control-Allow-Origin': '*' };
    const js = body => route.fulfill({ headers, contentType: 'text/javascript', body });
    if (first && u.hostname === 'api.chess.com' && u.pathname.startsWith('/pub/player/alice/games/'))
      return route.fulfill({ headers, json: { games } });
    const module = u.pathname.match(/\/firebase-(app|auth|firestore)\.js$/);
    if (first && u.hostname === 'www.gstatic.com' && module) return js(sdk[module[1]]);
    if (u.origin !== origin) return route.abort();
    if (first && u.pathname === '/js/firebase-config.js') return js('export const FIREBASE = { projectId: "demo" };');
    if (u.pathname === '/') {
      const body = read('index.html').replace(/<script src="https:\/\/cdnjs[^>]+><\/script>/, '');
      return route.fulfill({ contentType: 'text/html', body });
    }
    const path = resolve(root, '.' + u.pathname);
    if (!path.startsWith(resolve(root) + sep) || !existsSync(path) || !statSync(path).isFile())
      return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ path });
  });
  await page.addInitScript({ content: read('node_modules/chess.js/chess.js') + '\n;globalThis.Chess = Chess;' });
  await page.addInitScript(({ first, existing }) => {
    Object.assign(window, { first, existing, uploads: [] });
    localStorage.setItem('cgr.settings', JSON.stringify({
      watchAuto: true, watchOn: false, syncOn: !!first, me: first ? [] : ['Alice'],
      voice: false, preset: 'quick', threads: 1,
    }));
  }, { first, existing: game(1).pgn });
  await page.goto(origin + '/#library');
  await page.locator('#app.ready').waitFor({ state: 'attached' });
  return page;
}

for (const first of ['games', 'prefs']) {
  test('phone imports and analyses without a desktop, ' + first + ' arrive first', async t => {
    const games = [game(1), game(2, '1.d4 d5 2.c4 c6 3.Nc3 Nf6 4.e3 e6 0-1')];
    const page = await open(t, first, games);
    assert.ok(await page.evaluate(() => matchMedia('(pointer: coarse)').matches));
    await page.waitForFunction(() => document.querySelector('#libCount').textContent === '2 games');
    await page.waitForFunction(() => window.uploads.some(r =>
      r.black === 'Bob2' && r.sum?.v === 2 && r.depth === 'quick' && r.engine.includes('Stockfish')));
    games.push(game(3, '1.c4 c5 1-0'));
    await page.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 11000;
      window.dispatchEvent(new Event('pageshow'));
    });
    await page.waitForFunction(() => document.querySelector('#libCount').textContent === '3 games');
    await page.evaluate(() => { location.hash = 'account'; });
    games.push(game(4, '1.b3 d5 1-0'));
    await page.locator('[data-a=refresh]').click();
    await page.waitForFunction(() => document.querySelector('#accBody .acc-n b').textContent === '4');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
}

test('failed Firestore writes stay queued and drain after reconnect', async t => {
  const page = await open(t, 'games', []);
  await page.waitForFunction(async () => {
    const { db } = await import('./js/store.js');
    return (await db.blob('sync:uid')) === 'user';
  });
  await page.evaluate(() => {
    localStorage.setItem('cgr.settings', JSON.stringify({ watchAuto:false, watchOn:false, syncOn:true, me:[], voice:false, preset:'quick', threads:1 }));
    window.first = 'disabled';
  });
  const baseline = await page.evaluate(() => window.batchAttempts || 0);
  const pgn = '[Link "https://www.chess.com/game/live/9901"]\n[Date "2026.12.17"]\n[White "Alice"]\n[Black "OfflineRetry"]\n\n1. e4 e5 1-0';
  const id = await page.evaluate(async pgn => {
    window.failNextBatch = true;
    const { db } = await import('./js/store.js');
    const { meta, parseGame } = await import('./js/pgn.js');
    const record = meta(parseGame(pgn), 'chess.com');
    await db.put(record);
    return record.id;
  }, pgn);
  await page.waitForFunction(({ id, baseline }) => window.batchAttempts > baseline && window.batchLog?.some(b => b.failing && b.ids.includes(id)), { id, baseline }, { timeout: 10000 });
  const queued = await page.evaluate(async id => { const { db } = await import('./js/store.js'); return { out: await db.blob('sync:out'), local: await db.get(id) }; }, id);
  assert.ok(queued.out.put.includes(id));
  assert.ok(queued.local, 'local record remains available while queued');
  assert.equal(await page.evaluate(id => window.uploads.some(r => r.id === id), id), false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(id => window.batchLog?.some(b => !b.failing && b.ids.includes(id)) && window.uploads.some(r => r.id === id), id, { timeout: 10000 });
  let final;
  for (let i = 0; i < 100; i++) {
    final = await page.evaluate(async id => { const { db } = await import('./js/store.js'); return { out: await db.blob('sync:out'), local: await db.get(id) }; }, id);
    if (!final.out.put.includes(id)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(!final.out.put.includes(id));
  assert.ok(final.local);

});

test('saved totals refresh and the coach replays the fork on the board', async t => {
  const page = await open(t);
  const example = JSON.parse(read('test/fixtures/stockfish.json'))[0];
  await page.evaluate(async ({ pgn, an }) => {
    const { db } = await import('./js/store.js');
    const { meta, parseGame } = await import('./js/pgn.js');
    const rec = { ...meta(parseGame(pgn)), an, sum: { v: 1, cnt: { w: { brilliant: 1 } } }, depth: 'quick', analysedAt: 5 };
    window.forkId = rec.id;
    await db.applyRemote([rec]);
    location.hash = 'review';
  }, example);
  const count = await page.evaluate(async () => {
    const { db } = await import('./js/store.js');
    const { review } = await import('./js/review.js');
    for (let i = 0; i < 100; i++) {
      const rec = await db.get(window.forkId);
      if (rec.sum.v === 2) {
        await review.openRec(rec, null);
        review.goto(7);
        return rec.sum.cnt.w.brilliant || 0;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('Saved game totals were not updated.');
  });
  assert.equal(count, 0);
  const coach = page.locator('#coach');
  assert.match(await coach.innerText(), /book move[\s\S]*d4 forks/);
  await coach.locator('.tk').nth(1).click();
  assert.match(await coach.innerText(), /5\. d4/);
  await page.evaluate(async () => {
    const { review } = await import('./js/review.js');
    await review.openSample();
    review.goto(31);
  });
  assert.match(await coach.innerText(), /Qb8\+ is brilliant/);
});

test('filtered export includes games beyond page one, retaining comments', async t => {
  const page = await open(t);
  const games = Array.from({ length: 205 }, (_, i) =>
    '[Event "Test ' + i + '"]\n[White "Alice"]\n[Black "' + (i < 201 ? 'Bravo' : 'Other') +
    i + '"]\n[Result "1-0"]\n[TimeControl "300"]\n\n1.e4 {note ' + i + '} e5 1-0');
  await page.locator('#sImport:visible, #bImport:visible').first().click();
  await page.locator('button[data-i=pgn]').click();
  await page.fill('#pgnIn', games.join('\n\n'));
  await page.locator('#impGo').click();
  await page.waitForFunction(() => document.querySelector('#libCount').textContent === '205 games');
  await page.fill('#libQ', 'Bravo');
  await page.selectOption('#libSpeed', 'blitz');
  assert.equal(await page.locator('#libList .gr').count(), 200);
  const download = page.waitForEvent('download');
  await page.locator('#libPgn').click();
  const out = readFileSync(await (await download).path(), 'utf8');
  assert.equal(out.split('[Event ').length - 1, 201);
  assert.ok(games.slice(0, 201).every(g => out.includes(g)));
  await page.setViewportSize({ width: 320, height: 720 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('#libActive [data-filter=speed]').click();
  await page.fill('#libQ', 'NoResultsExpected');
  assert.ok(await page.locator('#libPgn').isDisabled());
  await page.locator('#libActive [data-filter=q]').click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'libQ');
});
