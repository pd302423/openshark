// All network requests are intercepted. The app still uses real IndexedDB and Stockfish.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { fastGameId } from '../js/pgn.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(resolve(root, name), 'utf8');
const origin = 'https://openshark.test';
// Evaluate asynchronous IndexedDB predicates to completion on each attempt.
async function waitForData(page, predicate, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    if (await page.evaluate(predicate)) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  } while (Date.now() < end);
  throw new Error('Timed out waiting for local data.');
}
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

for (const [mobile, width] of [[true, 320], [true, 390], [false, 1360]]) {
  test(`sample report is readable and navigable at ${width}px`, async t => {
    const page = await open(t, null, [], { mobile, width, cloud:false, hash:'review' });
    await page.evaluate(async () => { const { review } = await import('./js/review.js'); await review.openSample(); });
    await page.locator('.ptabs [data-t=report]').click();
    const report = page.locator('#report');
    assert.equal(await report.locator('.rp-pl').count(), 2);
    assert.match(await report.locator('.rp-acc').first().innerText(), /\d+\.\d%/);
    assert.ok(await report.locator('.rp-insight').isVisible());
    assert.equal(await page.locator('#graph').count(), 1);
    assert.equal(await page.locator('#coach').count(), 1);
    assert.equal(await page.locator('#coach').isVisible(), false);
    assert.ok(await page.locator('#rvHead').isVisible());
    assert.ok(await page.locator('#graph path.gw').count());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await report.locator('.review-scorecard > .rg').isVisible());
    assert.ok(await report.getByText('Tricky', { exact:true }).isVisible());
    await report.locator('.rp-advanced summary').click();
    assert.ok(await report.getByText('Accuracy by phase').isVisible());
    await report.locator('button[data-c]:enabled').first().click();
    assert.equal(await page.locator('.ptabs [data-t=analysis]').getAttribute('aria-selected'), 'true');
    await page.locator('.ptabs [data-t=report]').click();
    await report.locator('[data-report-start]').click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'nNext');
    assert.ok(await page.locator('#coach').isVisible());
    if (mobile) {
      const board = await page.locator('#board').boundingBox();
      assert.ok(board.y >= 0 && board.y < 120, 'board returns below the header');
      await page.locator('.ptabs [data-t=report]').click();
      await page.locator('#graph').click({ position: { x:50, y:30 } });
      assert.equal(await page.locator('.ptabs [data-t=analysis]').getAttribute('aria-selected'), 'true');
      await page.locator('[data-review-back]').click();
      await page.evaluate(async () => (await import('./js/review.js')).review.goto(2));
      assert.equal(await page.locator('.ptabs [data-t=analysis]').getAttribute('aria-selected'), 'true');
      assert.ok(await page.locator('#board').isVisible());
    }
  });
}

async function open(t, first, games = [], options = {}) {
  const { mobile = !!first, width = mobile ? 375 : 1360, cloud = !!first, holdSnapshots = false,
    settings = {}, hash = 'library', source = { games } } = options;
  const page = await browser.newPage({
    serviceWorkers: 'block', isMobile: mobile, hasTouch: mobile,
    viewport: { width, height: mobile ? 795 : 800 },
  });
  const errors = [];
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    const headers = { 'Access-Control-Allow-Origin': '*' };
    const js = body => route.fulfill({ headers, contentType: 'text/javascript', body });
    if (u.hostname === 'api.chess.com' && u.pathname.startsWith('/pub/player/')) {
      source.requests = (source.requests || 0) + 1;
      (source.urls ||= []).push(u.href);
      if (source.fail) return route.abort('failed');
      if (u.pathname.endsWith('/games/archives')) return route.fulfill({ headers, json: { archives: [] } });
      return route.fulfill({ headers, json: { games: source.games || [] } });
    }
    if (u.hostname === 'lichess.org' && u.pathname.startsWith('/api/games/user/')) {
      (source.urls ||= []).push(u.href);
      return source.fail ? route.abort('failed') : route.fulfill({ headers, contentType: 'application/x-chess-pgn', body: source.lichessPgn || '' });
    }
    const module = u.pathname.match(/\/firebase-(app|auth|firestore)\.js$/);
    if (cloud && u.hostname === 'www.gstatic.com' && module) return js(sdk[module[1]]);
    if (u.origin !== origin) return route.abort();
    if (cloud && u.pathname === '/js/firebase-config.js') return js('export const FIREBASE = { projectId: "demo" };');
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
  await page.addInitScript(({ first, existing, holdSnapshots, settings }) => {
    Object.defineProperty(Navigator.prototype, 'onLine', { get: () => true, configurable: true });
    Object.assign(window, { first, existing, holdSnapshots, uploads: [] });
    localStorage.setItem('cgr.settings', JSON.stringify({
      watchAuto: true, watchOn: false, syncOn: !!first, me: first ? [] : ['Alice'],
      voice: false, preset: 'quick', threads: 1, ...settings,
    }));
  }, { first, existing: game(1).pgn, holdSnapshots, settings });
  await page.goto(origin + '/' + (hash ? '#' + hash : ''));
  await page.locator('#app.ready').waitFor({ state: 'attached' });
  return page;
}

test('mobile review keeps the current move across tabs and uses the low-memory engine defaults', async t => {
  const page = await open(t, null, [], { mobile:true, hash:'review', settings:{ threads:0, hash:0, sound:'off' } });
  const limits = await page.evaluate(async () => {
    Object.defineProperty(navigator, 'deviceMemory', { value:4 });
    Object.defineProperty(navigator, 'hardwareConcurrency', { value:8 });
    const { engineFor } = await import('./js/engine.js');
    const pool = await engineFor('analysis'), live = await engineFor('live');
    const options = {};
    live.opt = (name, value) => { options[name] = value; };
    live.configure();
    return [pool.size, pool.engines[0].hw, options.Threads, options.Hash];
  });
  assert.deepEqual(limits, [1, 16, 1, 16]);
  await page.locator('[data-report-start]').click();
  await page.locator('#nNext').click();
  await page.locator('[data-t=analysis]').click();
  assert.equal(await page.locator('#moves .mc.on').getAttribute('data-p'), '1');
  await page.locator('#nNext').click();
  assert.equal(await page.locator('#moves .mc.on').getAttribute('data-p'), '2');
  await page.locator('[data-t=report]').click();
  await page.locator('[data-t=analysis]').click();
  await page.locator('#nPrev').click();
  assert.equal(await page.locator('#moves .mc.on').getAttribute('data-p'), '1');
  assert.ok(await page.locator('#coachSlot #coach').isVisible());
});

for (const first of ['games', 'prefs']) {
  test('phone imports and analyses without a desktop, ' + first + ' arrive first', async t => {
    const games = [game(1), game(2, '1.d4 d5 2.c4 c6 3.Nc3 Nf6 4.e3 e6 0-1')];
    const page = await open(t, first, games, { width:first === 'games' ? 320 : 375 });
    assert.ok(await page.evaluate(() => matchMedia('(pointer: coarse)').matches));
    await page.waitForFunction(() => document.querySelector('#libCount').textContent === '2 games');
    const version = await page.evaluate(async () => (await import('./js/classify.js')).SUMMARY_VERSION);
    await page.waitForFunction(version => window.uploads.some(r =>
      r.black === 'Bob2' && r.sum?.v === version && r.depth === 'quick' && r.engine.includes('Stockfish')), version);
    games.push(game(3, '1.c4 c5 1-0'));
    await page.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 31000;
      window.dispatchEvent(new Event('pageshow'));
    });
    await page.waitForFunction(() => document.querySelector('#libCount').textContent === '3 games');
    await page.waitForFunction(version => window.uploads.some(r => r.black === 'Bob3' && r.sum?.v === version), version);
    // Let the third game's analysis and its cloud write finish before opening
    // the account controls, which redraw when those operations complete.
    await page.waitForFunction(async () => {
      const { analyzer } = await import('./js/analyzer.js');
      const { sync } = await import('./js/sync.js');
      const { watch } = await import('./js/watch.js');
      return !analyzer.busy() && !analyzer.queued() && !watch.busy && !sync.pending && sync.state === 'synced';
    });
    await page.evaluate(() => { location.hash = 'account'; });
    games.push(game(4, '1.b3 d5 1-0'));
    const button = page.locator('[data-a=refresh]');
    await button.waitFor({ state:'visible' });
    assert.ok(await page.evaluate(async () => {
      const before = document.querySelector('[data-a=refresh]');
      const { bus } = await import('./js/util.js');
      before.focus(); bus.emit('sync', { state:'synced' }); bus.emit('watch', { state:'idle' });
      return before === document.querySelector('[data-a=refresh]') && document.activeElement === before;
    }));
    await button.evaluate(el => el.scrollIntoView({ block:'center' }));
    assert.ok(await button.evaluate(el => {
      const r = el.getBoundingClientRect(), bar = document.querySelector('.bnav').getBoundingClientRect();
      return r.top >= 0 && r.bottom <= bar.top && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }));
    await button.click();
    await page.waitForFunction(() => document.querySelector('#accBody .acc-n b').textContent === '4');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
}

test('first cloud load waits for games and recovers the username and source', async t => {
  const source = { games: [game(1)] };
  const page = await open(t, 'games', [], { mobile: true, width: 320, cloud: true, holdSnapshots: true, source,
    settings: { me: [], watchAuto: false } });
  await page.waitForFunction(() => window.releaseSnapshots?.games && window.releaseSnapshots?.prefs);
  assert.ok(await page.getByText('Checking your library…').isVisible());
  assert.equal(await page.getByText('No saved games yet.').isVisible(), false);
  await page.evaluate(() => window.releaseSnapshots.games());
  await page.waitForFunction(() => document.querySelector('#libCount').textContent === '1 game');
  await page.evaluate(() => window.releaseSnapshots.prefs());
  await waitForData(page, async () => {
    const { S } = await import('./js/settings.js');
    return S.me.includes('Alice') && S.watchOn && S.watchUser.toLowerCase() === 'alice' && S.watchSite === 'chess.com';
  });
  await waitForData(page, async () => !(await import('./js/watch.js')).watch.busy);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test('manual results appear while cloud startup is stalled and the listener recovers after timeout', async t => {
  const page = await open(t, 'games', [game(801)], { holdSnapshots:true,
    settings:{ manualSource:'chess.com', manualUser:'Alice', watchAnalyse:false } });
  await page.waitForFunction(() => window.releaseSnapshots?.games && window.releaseSnapshots?.prefs);
  const button = page.locator('#vLibrary .sync-now'), status = page.locator('#vLibrary .sync-now-status');
  await button.click();
  await page.waitForFunction(() => /Still checking/.test(document.querySelector('#vLibrary .sync-now-status').textContent),
    null, { timeout:2000 });
  assert.match(await status.innerText(), /1 new game added/);
  assert.match(await status.innerText(), /live sync off/i);
  assert.equal(await button.innerText(), 'Checking cloud…');
  assert.ok(await button.isDisabled());
  await waitForData(page, async () => !(await import('./js/watch.js')).manualSync.busy, 5500);
  assert.match(await status.innerText(), /Cloud startup is taking too long/);
  assert.ok(await button.isEnabled());
  await page.evaluate(() => { window.releaseSnapshots.games(); window.releaseSnapshots.prefs(); });
  await waitForData(page, async () => (await import('./js/sync.js')).sync.hydration.state === 'ready');
  assert.equal(await page.evaluate(async () => (await import('./js/settings.js')).S.watchOn), false);
  await button.click();
  await waitForData(page, async () => !(await import('./js/watch.js')).manualSync.busy);
  assert.match(await status.innerText(), /OpenShark checked chess.com just now.*No new games listed.*Chess.com may take.*Account checked/);
});

for (const [mobile, width] of [[true, 320], [false, 1360]]) {
  test(`manual sync finds games after an automatic check at ${width}px`, async t => {
    const source = { games: [game(1)] };
    const page = await open(t, null, [], { mobile, width, cloud: false, source, hash: 'review',
      settings: { syncOn: false, me: ['Alice'], watchOn: true, watchAuto: true, watchUser: 'Alice',
        watchSite: 'chess.com', watchAnalyse: false } });
    await waitForData(page, async () => {
      const { db } = await import('./js/store.js');
      return (await db.all()).length === 1 && !(await import('./js/watch.js')).watch.busy;
    });
    const reviewSync = page.locator('#vReview .sync-now');
    assert.ok(await reviewSync.isVisible());
    assert.ok(await reviewSync.evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
    source.games.push(game(2, '1.d4 d5 1-0'));
    await reviewSync.click();
    await waitForData(page, async () => (await (await import('./js/store.js')).db.all()).length === 2);
    await page.evaluate(() => { location.hash = 'library'; });
    const libSync = page.locator('#vLibrary .sync-now');
    assert.ok(await libSync.isVisible());
    await page.locator('#libQ').fill('Bob1');
    source.games.push(game(3, '1.c4 c5 1-0'));
    await libSync.click();
    await waitForData(page, async () => (await (await import('./js/store.js')).db.all()).length === 3);
    await waitForData(page, async () => !(await import('./js/watch.js')).manualSync.busy);
    const showAll = page.locator('#syncShowAll');
    assert.ok(await showAll.isVisible());
    await showAll.click();
    assert.equal(await page.locator('#libQ').inputValue(), '');
    await libSync.click();
    await waitForData(page, async () => !(await import('./js/watch.js')).manualSync.busy);
    const records = await page.evaluate(async () => (await (await import('./js/store.js')).db.all()).map(r => r.id));
    assert.equal(records.length, 3);
    assert.equal(new Set(records).size, 3);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
}

test('manual setup, failed connection and retry work without enabling automatic imports', async t => {
  const source = { games: [game(2)], fail: true };
  const page = await open(t, null, [], { mobile: true, width: 320, cloud: false, source,
    settings: { syncOn: false, me: [], watchOn: false, watchAuto: false } });
  await page.locator('#vLibrary .sync-now').click();
  await page.locator('#dAuth[open]').waitFor({ state: 'visible' });
  await page.locator('#authSkip').click();
  await page.locator('#dSync').waitFor({ state: 'visible' });
  await page.locator('#syncUsername').fill('!');
  await page.locator('#syncSetupForm button[type=submit]').click();
  assert.match(await page.locator('#syncSetupError').innerText(), /valid username/i);
  await page.locator('#syncUsername').fill('Alice');
  await page.locator('#syncSetupForm button[type=submit]').click();
  await page.waitForFunction(() => /could not|failed|connection/i.test(document.querySelector('#vLibrary .sync-now-status').textContent));
  assert.ok(source.requests > 0);
  source.fail = false;
  await page.locator('#vLibrary .sync-now').click();
  await waitForData(page, async () => (await (await import('./js/store.js')).db.all()).length === 1);
  await waitForData(page, async () => !(await import('./js/watch.js')).manualSync.busy);
  assert.equal(await page.evaluate(async () => (await import('./js/settings.js')).S.watchOn), false);
  await page.locator('#vLibrary .sync-now').click();
  await waitForData(page, async () => !(await import('./js/watch.js')).manualSync.busy);
  assert.equal(await page.evaluate(async () => (await (await import('./js/store.js')).db.all()).length), 1);
});

test('change manual source and import PGN after a failed check on a phone', async t => {
  const source = { fail:true, games:[], lichessPgn:'[Site "https://lichess.org/abcd1234"]\n[Date "2026.12.20"]\n[White "Carol"]\n[Black "Dan"]\n\n1.d4 d5 1-0' };
  const page = await open(t, null, [], { mobile:true, width:320, cloud:false, source,
    settings:{ syncOn:false, watchOn:false, watchDisabled:true, manualSource:'chess.com', manualUser:'Alice' } });
  await page.locator('#vLibrary .sync-now').click();
  await page.locator('#vLibrary .sync-import').waitFor({state:'visible'});
  assert.match(await page.locator('#vLibrary .sync-now-status').innerText(), /Alice on chess.com/);
  await page.locator('#vLibrary .sync-import').click();
  await page.locator('#pgnIn').fill('[Date "2026.12.19"]\n[White "Eve"]\n[Black "Frank"]\n\n1.e4 e5 1-0');
  await page.locator('#impGo').click();
  await waitForData(page, async () => (await (await import('./js/store.js')).db.all()).length === 1);
  await page.locator('#vReview').waitFor({ state:'visible' });
  source.fail = false;
  await page.evaluate(() => { location.hash = 'library'; });
  await page.locator('#vLibrary').waitFor({ state:'visible' });
  await page.locator('#vLibrary .sync-change').click();
  await page.locator('#dAuth[open]').waitFor({ state: 'visible' });
  await page.locator('#authSkip').click();
  await page.locator('#dSync').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#syncUsername').inputValue(), 'Alice');
  await page.locator('#syncSource').selectOption('lichess');
  await page.locator('#syncUsername').fill('Carol');
  await page.locator('#syncSetupForm button[type=submit]').click();
  await waitForData(page, async () => (await (await import('./js/store.js')).db.all()).length === 2);
  await waitForData(page, async () => !(await import('./js/watch.js')).manualSync.busy);
  await page.waitForFunction(() => /Carol vs Dan/.test(document.querySelector('#vLibrary .sync-now-status').textContent));
  assert.ok(source.urls.some(u => u.includes('lichess.org/api/games/user/Carol')));
  assert.equal(await page.evaluate(async () => (await import('./js/settings.js')).S.watchOn), false);
  await page.evaluate(() => { location.hash = 'account'; });
  await page.locator('[data-a=sync-source]').click();
  assert.equal(await page.locator('#syncUsername').inputValue(), 'Carol');
  await page.locator('#syncSetupCancel').click();
});

test('a slow manual server read cannot undo a newer listener deletion or apply after timeout', async t => {
  const page = await open(t, 'games', [], {
    settings:{ manualSource:'chess.com', manualUser:'Alice', watchAnalyse:false } });
  await waitForData(page, async () => (await import('./js/sync.js')).sync.hydration.state === 'ready');
  await page.evaluate(async () => {
    const { syncNow } = await import('./js/watch.js');
    const { db } = await import('./js/store.js');
    const [r] = await db.all();
    window.old = r;
    window.readRecent = () => new Promise(resolve => {
      window.releaseRead = u => resolve({ docs:[{ id:r.id, data:() => ({ u:{ toMillis:() => u }, j:JSON.stringify(r) }) }] });
    });
    window.run = syncNow();
  });
  await page.waitForFunction(() => !!window.releaseRead);
  await page.evaluate(() => {
    const doc = { id:window.old.id, data:() => ({ u:{ toMillis:() => 3 }, del:true }) };
    window.receiveGames({ metadata:{ fromCache:false }, docChanges:() => [{ type:'modified', doc }] });
  });
  await waitForData(page, async () => (await (await import('./js/store.js')).db.blob('sync:since')) === 3);
  const result = await page.evaluate(() => { window.releaseRead(2); return window.run; });
  assert.equal(result.cloud.state, 'synced');
  assert.equal(await page.evaluate(async () => (await import('./js/store.js')).db.count()), 0);
  await page.evaluate(async () => {
    window.releaseRead = null;
    window.run = (await import('./js/watch.js')).syncNow();
  });
  await page.waitForFunction(() => !!window.releaseRead);
  await waitForData(page, async () => !(await import('./js/watch.js')).manualSync.busy, 5500);
  const timedOut = await page.evaluate(() => window.run);
  assert.match(timedOut.errors[0].message, /timed out/);
  await page.evaluate(() => window.releaseRead(4));
  await page.evaluate(async () => {
    const { db } = await import('./js/store.js');
    await db.blob('sync:since');
  });
  assert.deepEqual(await page.evaluate(async () => {
    const { db } = await import('./js/store.js');
    return [await db.count(), await db.blob('sync:since')];
  }), [0, 3]);
});

test('a failed local snapshot write is replayed before the listener advances', async t => {
  const page = await open(t, 'games', [], { settings:{ watchDisabled:true, watchAnalyse:false } });
  await waitForData(page, async () => (await import('./js/sync.js')).sync.hydration.state === 'ready');
  const result = await page.evaluate(async pgn => {
    const { db } = await import('./js/store.js');
    const { sync } = await import('./js/sync.js');
    const { meta, parseGame } = await import('./js/pgn.js');
    const rec = meta(parseGame(pgn), 'chess.com'), [original] = await db.all();
    const doc = (r, u) => ({ id:r.id, data:() => ({ u:{ toMillis:() => u }, j:JSON.stringify(r) }) });
    const docs = [doc(original, 1), doc(rec, 2)];
    const apply = db.applyRemote;
    db.applyRemote = async () => { throw new Error('Local write interrupted'); };
    await window.receiveGames({ docs, docChanges:() => [{ type:'added', doc:docs[1] }] });
    db.applyRemote = apply;
    const failed = [sync.hydration.state, await db.blob('sync:since')];
    await window.receiveGames({ docs, docChanges:() => [] });
    return [failed, sync.hydration.state, await db.blob('sync:since'), !!(await db.get(rec.id))];
  }, game(803).pgn);
  assert.deepEqual(result, [['error', 1], 'ready', 2, true]);
});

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
    window.failAllBatches = true;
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
  await page.locator('#vLibrary .sync-now').click();
  await waitForData(page, async () => !(await import('./js/watch.js')).manualSync.busy);
  assert.ok(await page.evaluate(async id => (await (await import('./js/store.js')).db.blob('sync:out')).put.includes(id), id));
  await page.evaluate(() => { window.failAllBatches = false; window.dispatchEvent(new Event('online')); });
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

test('summary migration yields to both a provider poll and manual cloud sync, then reloads once', async t => {
  const page = await open(t, null, [], { hash:'review', settings:{ watchAnalyse:false } });
  await page.evaluate(async ({ pgn, an }) => {
    const { db } = await import('./js/store.js');
    const { meta, parseGame } = await import('./js/pgn.js');
    const { bus } = await import('./js/util.js');
    const { watch, syncNow } = await import('./js/watch.js');
    const { sync } = await import('./js/sync.js');
    const gate = new Promise(resolve => { window.finishPoll = resolve; });
    const fetch = window.fetch;
    window.fetch = async (...args) => { if (String(args[0]).includes('api.chess.com')) await gate; return fetch(...args); };
    watch.follow('chess.com', 'Alice');
    window.poll = watch.check();
    const rec = { ...meta(parseGame(pgn)), an, sum:{ v:1 }, depth:'quick', analysedAt:5 };
    await db.applyRemote(Array.from({ length:55 }, (_, i) => ({ ...rec, id:'migration-' + i })));
    window.reloads = 0;
    bus.on('library', () => window.reloads++);
    sync.refreshRecent = () => new Promise(resolve => { window.finishCloud = () => resolve({ state:'synced', added:0 }); });
    window.join = () => { window.manual = syncNow(); };
  }, JSON.parse(read('test/fixtures/stockfish.json'))[0]);
  await waitForData(page, async () => (await import('./js/library.js')).refreshStatus().total === 55);
  const done = () => page.evaluate(async () => (await import('./js/library.js')).refreshStatus().done);
  await page.waitForTimeout(350);
  assert.equal(await done(), 0);
  await page.evaluate(() => { window.join(); window.finishPoll(); return window.poll; });
  await waitForData(page, async () => {
    const { watch, manualSync } = await import('./js/watch.js');
    return !watch.busy && manualSync.busy && !!window.finishCloud;
  });
  await page.waitForTimeout(350);
  assert.equal(await done(), 0);
  await page.evaluate(() => { window.finishCloud(); return window.manual; });
  await waitForData(page, async () => {
    const { library, refreshStatus } = await import('./js/library.js');
    const { SUMMARY_VERSION } = await import('./js/classify.js');
    return !refreshStatus().running && library.games.every(r => r.sum.v === SUMMARY_VERSION);
  });
  assert.equal(await page.evaluate(() => window.reloads), 1);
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
    const { SUMMARY_VERSION } = await import('./js/classify.js');
    for (let i = 0; i < 100; i++) {
      const rec = await db.get(window.forkId);
      if (rec.sum.v === SUMMARY_VERSION) {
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

test('Crab explains conflicting engine searches in the rendered review', async t => {
  const page = await open(t, null, [], { cloud:false, hash:'review' });
  const example = JSON.parse(read('test/fixtures/stockfish.json'))[1];
  await page.evaluate(async ({pgn, an}) => {
    const { db } = await import('./js/store.js');
    const { meta, parseGame } = await import('./js/pgn.js');
    const { review } = await import('./js/review.js');
    const rec = meta(parseGame(pgn));
    an[25][0] = 200;
    rec.an = an;
    await db.putMany([rec]);
    await review.openRec(rec, null);
    review.goto(25);
  }, example);
  assert.ok(await page.locator('#coach .crab').isVisible());
  assert.match(await page.locator('#coach .bubble').innerText(), /searches disagree/i);
});

test('filtered export includes games beyond page one, retaining comments', async t => {
  const page = await open(t);
  const games = Array.from({ length: 205 }, (_, i) =>
    '[Event "Test ' + i + '"]\n[White "Alice"]\n[Black "' + (i < 201 ? 'Bravo' : 'Other') +
    i + '"]\n[Result "1-0"]\n[TimeControl "300"]\n\n1.e4 {note ' + i + '} e5 1-0');
  await page.locator('#sImport:visible, #bImport:visible').first().click();
  await page.locator('#dAuth[open]').waitFor({ state: 'visible' });
  await page.locator('#authSkip').click();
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

test('touch pickup owns the first frame, keeps highlights and releases cleanly', async t => {
  const page = await open(t, null, [], { mobile:true, hash:'review', settings:{ anim:'slow', sound:'off' } });
  await page.locator('[data-report-start]').click();
  const session = await page.context().newCDPSession(page);
  const touch = (type, point) => session.send('Input.dispatchTouchEvent', { type, touchPoints:point ? [point] : [] });
  const board = page.locator('#board'), held = board.locator('.pc.drag');
  const rect = await board.boundingBox(), size = rect.width / 8;
  const at = (file, rank) => ({ x:rect.x + (file + 0.5) * size, y:rect.y + (8.5 - rank) * size });
  const e2 = at(4, 2), e4 = at(4, 4);
  const follows = async point => {
    const box = await held.boundingBox({ timeout:1000 });
    assert.ok(Math.abs(box.x + box.width / 2 - point.x) < 1);
    assert.ok(Math.abs(box.y + box.height / 2 - point.y) < 1);
  };
  await page.evaluate(async () => {
    const { review } = await import('./js/review.js');
    review.goto(1); review.goto(0);
  });
  await touch('touchStart', e2);
  await follows(e2);
  assert.equal(await held.evaluate(el => el.getAnimations().length), 0);
  const dot = await board.locator('.dt').first().elementHandle();
  await touch('touchMove', e4);
  await follows(e4);
  assert.ok(await dot.evaluate(el => el.isConnected));
  await touch('touchCancel');
  assert.equal(await board.locator('.drag,.hv').count(), 0);
  await touch('touchStart', e2);
  await touch('touchMove', e4);
  await touch('touchEnd');
  assert.equal(await held.count(), 0);
  assert.match(await page.locator('#coach .ch-hd').innerText(), /1\. e4/);
  // Tap-to-select and tap-to-move still work after dropping.
  const e7 = at(4, 7), e5 = at(4, 5);
  await page.touchscreen.tap(e7.x, e7.y);
  assert.equal(await board.locator('.dt').count(), 2);
  await page.touchscreen.tap(e5.x, e5.y);
  assert.match(await page.locator('#coach .ch-hd').innerText(), /1\.\.\. e5/);
});

test('mouse drags follow tiny movements and a lost capture does not strand the piece', async t => {
  const page = await open(t, null, [], { hash:'review', settings:{ sound:'off' } });
  const board = page.locator('#board'), rect = await board.boundingBox();
  const x = rect.x + rect.width * 4.5 / 8, y = rect.y + rect.height * 6.5 / 8;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 2);
  const held = board.locator('.drag');
  const box = await held.boundingBox({ timeout:1000 });
  assert.ok(Math.abs(box.y + box.height / 2 - (y - 2)) < 1);
  await board.evaluate(el => el.releasePointerCapture(1));
  await page.mouse.move(x, y - rect.height / 4);
  assert.equal(await board.locator('.drag,.hv').count(), 0);
  await page.mouse.up();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - rect.height / 4);
  await page.mouse.up();
  await page.locator('[data-t=analysis]').click();
  assert.match(await page.locator('#coach .ch-hd').innerText(), /1\. e4/);
});

async function fakeSpeech(page, ready = true) {
  await page.evaluate(ready => {
    const synth = new EventTarget();
    window.lines = []; window.cancels = 0;
    window.localVoice = { name:'English', lang:'en-US', localService:true };
    window.voices = [{ name:'Remote', lang:'en-US', default:true, localService:false },
      { name:'French', lang:'fr-FR', localService:true }];
    if (ready) voices.push(localVoice);
    synth.getVoices = () => voices;
    synth.speak = u => lines.push(u);
    synth.cancel = () => { window.cancels++; lines.at(-1)?.onerror?.({ error:'canceled' }); };
    Object.defineProperty(window, 'speechSynthesis', { value:synth });
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  }, ready);
}

test('crab voice is opt-in and reads only the latest note with a local voice', async t => {
  const page = await open(t, null, [], { mobile:true, width:320, hash:'review', settings:{ volume:0.45 } });
  await fakeSpeech(page);
  await page.locator('.ptabs [data-t=analysis]').click();
  const voice = page.getByRole('button', { name:'Coach voice' });
  await page.locator('#nNext').click();
  assert.equal(await voice.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => lines.length), 0);
  await voice.click();
  assert.deepEqual(await page.evaluate(() => [lines[0].voice === localVoice, lines[0].volume]), [true, 0.45]);
  assert.match(await page.evaluate(() => lines[0].text), /E four/);
  await page.evaluate(async () => {
    const { review } = await import('./js/review.js');
    review.goto(2); review.goto(3); review.goto(31);
  });
  await page.waitForFunction(() => lines.length >= 2);
  assert.match(await page.evaluate(() => lines[1].text), /knight takes B eight.*rook to D eight, checkmate/i);
  await page.evaluate(async () => (await import('./js/review.js')).review.goto(31));
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(() => [lines.length, cancels]), [2, 1]);
  await page.getByRole('button', { name:'Replay coach note' }).click();
  assert.deepEqual(await page.evaluate(() => [lines.length, cancels]), [3, 2]);
  await voice.click();
  assert.equal(await page.evaluate(() => cancels), 3);
  await voice.click();
  await page.evaluate(async () => (await import('./js/settings.js')).setS('volume', 0));
  assert.equal(await page.evaluate(() => cancels), 4);
  await page.evaluate(async () => {
    (await import('./js/settings.js')).setS('volume', 0.4);
    (await import('./js/review.js')).review.goto(32);
    location.hash = 'library';
  });
  await page.locator('#vLibrary').waitFor({state:'visible'});
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => lines.length), 4);
});

test('crab waits for installed voices and falls back to readable text on errors', async t => {
  const page = await open(t, null, [], { hash:'review', settings:{ tab:'analysis' } });
  await fakeSpeech(page, false);
  await page.locator('.ptabs [data-t=analysis]').click();
  const voice = page.getByRole('button', { name:'Coach voice' });
  await voice.click();
  assert.equal(await page.evaluate(() => lines.length), 0);
  await page.evaluate(() => {
    voices.push(localVoice);
    speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    speechSynthesis.dispatchEvent(new Event('voiceschanged'));
  });
  assert.equal(await page.evaluate(() => lines.length), 1);
  await page.evaluate(() => lines[0].onerror({ error:'synthesis-failed' }));
  assert.equal(await voice.getAttribute('aria-pressed'), 'false');
  assert.match(await page.locator('#toast').innerText(), /couldn’t start/);
  assert.ok(await page.locator('#coach .bubble').isVisible());
  await page.evaluate(() => voices.pop());
  await voice.click();
  await page.locator('#toast').filter({ hasText:'No local English voice found' }).waitFor();
  assert.equal(await page.evaluate(() => lines.length), 1);
  assert.equal(await voice.getAttribute('aria-pressed'), 'false');
});

test('a held premove survives a bot reply unless the piece is taken', async t => {
  const page = await open(t, null, [], { hash:'review', settings:{sound:'off'} });
  const el = page.locator('#board');
  const rect = await el.boundingBox();
  // Use a separate Board with the same geometry and controllable bot timing.
  await page.evaluate(async () => {
    const { Board } = await import('./js/board.js');
    const old = document.querySelector('#board'), el = old.cloneNode(false);
    old.replaceWith(el);
    const origin = '4k3/8/8/8/8/8/r3P3/4K3';
    const b = new Board(el, { onMove:(from,to) => { window.move = from + to; } });
    const legal = new Map([['e2', ['e3', 'e4']]]);
    window.resetBoard = () => {
      b.setPos(origin + ' b - - 0 1');
      b.setMovable('w', legal, true);
    };
    window.botReply = captured => {
      const fen = captured ? '4k3/8/8/8/8/8/4r3/4K3' : '4k3/8/8/8/8/r7/4P3/4K3';
      b.setPos(fen + ' w - - 1 2', { anim:{ move:{ from:'a2', to:captured ? 'e2' : 'a3' } } });
      b.setMovable('w', captured ? new Map() : legal);
    };
    resetBoard();
  });
  const mouse = page.mouse, x = rect.x + rect.width * 4.5 / 8;
  const hold = async () => {
    await mouse.move(x, rect.y + rect.height * 6.5 / 8);
    await mouse.down();
    await mouse.move(x, rect.y + rect.height * 4.5 / 8);
  };
  await hold();
  await page.evaluate(() => botReply(false));
  assert.equal(await el.locator('.drag').count(), 1);
  await mouse.up();
  assert.equal(await page.evaluate(() => window.move), 'e2e4');
  await page.evaluate(() => resetBoard());
  await hold();
  await page.evaluate(() => botReply(true));
  assert.equal(await el.locator('.drag,.hv').count(), 0);
  await mouse.up();
});


test('phone offers confirmed recovery after local game storage is lost', async t => {
  const old = game(9501), deleted = game(9502), fresh = game(9503);
  const oldId = fastGameId(old.pgn), deletedId = fastGameId(deleted.pgn), freshId = fastGameId(fresh.pgn);
  const source = { games:[old, deleted, fresh] };
  const page = await open(t, null, [], { mobile:true, width:320, cloud:false, source, settings:{
    syncOn:false, watchOn:false, watchSite:'chess.com', watchUser:'Alice', manualSource:'chess.com', manualUser:'Alice',
    watchSeen:[oldId, deletedId], watchRemoved:[deletedId], watchAnalyse:false
  }});
  // Emulate an IndexedDB eviction while localStorage settings survive a reload.
  await page.evaluate(async () => { const { db } = await import('./js/store.js'); await db.applyRemote([], [...await db.ids()]); });
  await page.reload(); await page.locator('#app.ready').waitFor({ state:'attached' });
  await page.locator('#vLibrary .sync-now').click();
  await waitForData(page, async () => !(await import('./js/watch.js')).manualSync.busy);
  const recover = page.locator('#vLibrary .sync-recover'); await recover.waitFor({ state:'visible' });
  assert.ok(await page.evaluate(async id => !!await (await import('./js/store.js')).db.get(id), freshId));
  page.once('dialog', dialog => dialog.dismiss()); await recover.click();
  assert.equal(await page.evaluate(async id => !!await (await import('./js/store.js')).db.get(id), oldId), false);
  page.once('dialog', dialog => dialog.accept()); await recover.click();
  await waitForData(page, async () => !(await import('./js/watch.js')).manualSync.recoverable);
  assert.ok(await page.evaluate(async id => !!await (await import('./js/store.js')).db.get(id), oldId));
  assert.equal(await page.evaluate(async id => !!await (await import('./js/store.js')).db.get(id), deletedId), false);
});

test('default startup selects latest saved game while deep links retain their route', async t => {
  const page = await open(t, null, [], { hash:null, settings:{ syncOn:false, welcomed:true } });
  const ids = await page.evaluate(async () => {
    const { parseGame, meta } = await import('./js/pgn.js');
    const { db } = await import('./js/store.js');
    const make = (date, player) => meta(parseGame('[Date "' + date + '"]\n[White "Alice"]\n[Black "' + player + '"]\n\n1.e4 e5 *'), 'pgn');
    const old = make('2025.01.01', 'Old'), recent = make('2026.01.01', 'Recent');
    await db.putMany([recent, old]);
    return { old:old.id, recent:recent.id };
  });
  await page.reload();
  await waitForData(page, async () => !!(await import('./js/review.js')).review.game?.rec);
  assert.equal(await page.evaluate(async () => (await import('./js/review.js')).review.game.rec.id), ids.recent);
  await page.evaluate(id => {
    const settings = JSON.parse(localStorage.getItem('cgr.settings'));
    settings.lastId = id; localStorage.setItem('cgr.settings', JSON.stringify(settings));
  }, ids.old);
  await page.goto(origin + '/#review');
  await page.reload();
  await page.locator('#app.ready').waitFor({ state:'attached' });
  assert.equal(await page.evaluate(async () => (await import('./js/review.js')).review.game.rec.id), ids.recent);
  await page.goto(origin + '/#library');
  await page.locator('#vLibrary').waitFor({ state:'visible' });
  assert.equal(new URL(page.url()).hash, '#library');
});

test('late cloud hydration does not replace a user-selected review', async t => {
  const page = await open(t, 'games', [game(901)], { hash:null, holdSnapshots:true, cloud:true });
  await page.waitForFunction(() => window.releaseSnapshots?.games && window.releaseSnapshots?.prefs);
  await page.keyboard.press('Tab');
  await page.evaluate(async () => { await (await import('./js/review.js')).review.openSample(); });
  const selected = await page.evaluate(async () => (await import('./js/review.js')).review.game.rec?.id);
  await page.evaluate(() => { window.releaseSnapshots.games(); window.releaseSnapshots.prefs(); });
  await waitForData(page, async () => (await (await import('./js/store.js')).db.all()).length > 0);
  assert.equal(await page.evaluate(async () => (await import('./js/review.js')).review.game.rec?.id), selected);
});

test('friend match replays legal moves and opens completed review', async t => {
  const page = await open(t, null, [], { mobile:true, width:390, hash:'review', settings:{sound:'off'} });
  await page.evaluate(async () => {
    const { sync } = await import('./js/sync.js');
    const { openMatch } = await import('./js/match.js');
    const d = { white:'a', black:'b', state:'pending', moves:[], turn:'w', version:0,
      result:null, reason:null, drawOffer:null, friendshipId:'f' };
    let listener;
    const snap = () => ({ exists:() => true, data:() => structuredClone(d) });
    const FS = {
      doc:() => ({}), serverTimestamp:() => null,
      onSnapshot:(_r, _opts, cb) => { listener = cb; cb(snap()); return () => { listener = null; }; },
      runTransaction:async (_db, fn) => {
        let patch;
        await fn({ get:async () => snap(), update:(_r, p) => { patch = p; } });
        Object.assign(d, patch); queueMicrotask(() => listener?.(snap()));
      }
    };
    window.matchFixture = { d, uid:'b', notify:() => listener?.(snap()) };
    sync.socialContext = async () => ({ FS, db:{}, uid:window.matchFixture.uid });
    await openMatch('test');
  });
  const dlg = page.locator('.match-dialog');
  if (process.env.OPENSHARK_PREVIEWS) await page.screenshot({path:process.env.OPENSHARK_PREVIEWS + '/friend-match-phone.png', animations:'disabled'});
  await dlg.getByRole('button', { name:'Accept', exact:true }).click();
  await dlg.getByText('Waiting for your friend').waitFor();
  await page.evaluate(() => { window.matchFixture.uid = 'a'; window.matchFixture.notify(); });
  // The current subscription retains its original identity, so reopen as the other player.
  await page.evaluate(async () => (await import('./js/match.js')).openMatch('test'));
  await dlg.getByText('Your turn', { exact:true }).waitFor();
  const box = await dlg.locator('.match-board').boundingBox();
  const square = async (file, rank) => page.mouse.click(box.x + (file + .5) * box.width/8, box.y + (7-rank + .5) * box.width/8);
  await square(4, 1); await square(4, 3);
  await dlg.getByText('Waiting for your friend').waitFor();
  await page.evaluate(() => { window.matchFixture.uid = 'b'; });
  await page.evaluate(async () => (await import('./js/match.js')).openMatch('test'));
  await dlg.getByText('Your turn', { exact:true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.matchFixture.d.moves), ['e2e4']);
  await dlg.getByRole('button', { name:'Offer draw' }).click();
  await page.waitForFunction(() => window.matchFixture.d.drawOffer === 'b');
  const blackBoard = await dlg.locator('.match-board').boundingBox();
  const blackClick = (x,y) => page.mouse.click(blackBoard.x+(x+.5)*blackBoard.width/8, blackBoard.y+(y+.5)*blackBoard.width/8);
  await blackClick(3,6); await blackClick(3,4);
  await page.waitForFunction(() => window.matchFixture.d.moves.length === 2);
  assert.equal(await page.evaluate(() => window.matchFixture.d.drawOffer), 'b');
  await page.evaluate(() => { window.matchFixture.uid = 'a'; });
  await page.evaluate(async () => (await import('./js/match.js')).openMatch('test'));
  await dlg.getByRole('button', { name:'Accept draw' }).click();
  await dlg.getByRole('button', { name:'Review game' }).click();
  await dlg.waitFor({ state:'detached' });
  assert.equal(await page.evaluate(() => window.matchFixture.d.result), 'draw');
});

test('coach avatar preference and new bot choices are available', async t => {
  const page = await open(t, null, [], { hash:'review', settings:{ sound:'off' } });
  await page.evaluate(async () => (await import('./js/settings.js')).setS('coachAvatar', 'sable'));
  const svg = await page.evaluate(async () => (await import('./js/crab.js')).CRAB_SVG());
  assert.match(svg, /#758ad2/);
  const names = await page.evaluate(async () => Object.values((await import('./js/bots.js')).CHARS).map(c => c.name));
  for (const name of ['Ember','Sable','Dash']) assert.ok(names.includes(name));
});

test('new bot starts a playable game and accepts a legal move', async t => {
  const page = await open(t, null, [], { hash:'coach', settings:{ sound:'off', botSide:'w' } });
  await page.getByRole('button', { name:'Play Ember' }).waitFor();
  if (process.env.OPENSHARK_PREVIEWS) await page.screenshot({path:process.env.OPENSHARK_PREVIEWS + '/bot-roster-desktop.png', fullPage:true});
  await page.getByRole('button', { name:'Play Ember' }).click();
  const board = page.locator('#coBoard');
  const box = await board.boundingBox();
  const click = (f,r) => page.mouse.click(box.x + (f+.5)*box.width/8, box.y + (7-r+.5)*box.width/8);
  await click(4,1); await click(4,3);
  await page.waitForFunction(async () => (await import('./js/trainer.js')).trainer.game?.hist.some(h => h.mine));
});

test('friend match promotion uses the board picker and preserves underpromotion', async t => {
  const page = await open(t, null, [], { mobile:true, width:390, hash:'review', settings:{sound:'off'} });
  await page.evaluate(async () => {
    const { sync } = await import('./js/sync.js'), { openMatch } = await import('./js/match.js');
    const d = { white:'a', black:'b', whiteLabel:'Amber', blackLabel:'Birch', state:'active',
      moves:['a2a4','h7h5','a4a5','h5h4','a5a6','h4h3','a6b7','h3g2'], turn:'w', version:8, drawOffer:null };
    let listener;
    const snap = () => ({ exists:() => true, data:() => structuredClone(d) });
    const FS = { doc:() => ({}), serverTimestamp:() => null,
      onSnapshot:(_r,_o,cb) => { listener = cb; cb(snap()); return () => { listener = null; }; },
      runTransaction:async (_db,fn) => { let patch; await fn({get:async()=>snap(),update:(_r,p)=>{patch=p;}}); Object.assign(d,patch); queueMicrotask(()=>listener?.(snap())); }
    };
    window.promoFixture = d;
    sync.socialContext = async () => ({ FS, db:{}, uid:'a' });
    await openMatch('promotion');
  });
  const dlg = page.locator('.match-dialog'), box = await dlg.locator('.match-board').boundingBox();
  const click = (f,r) => page.mouse.click(box.x+(f+.5)*box.width/8, box.y+(7-r+.5)*box.width/8);
  await click(1,6); await click(0,7);
  await dlg.getByRole('button',{name:'Promote to knight'}).click();
  await page.waitForFunction(() => window.promoFixture.moves.at(-1) === 'b7a8n');
  assert.match(await dlg.locator('h2').innerText(), /Amber vs Birch/);
});

test('landing page opens at root, prompts sign-in modal on review/username actions, and expands to 12 bots', async t => {
  const page = await open(t, null, [], { hash:null, settings:{ syncOn:false, welcomed:false } });
  await page.locator('#vLanding h1').waitFor({ state:'visible' });
  assert.equal(await page.evaluate(() => document.body.classList.contains('is-landing')), true);
  assert.equal(await page.locator('.lp-bot').count(), 24);
  await page.locator('.lp-hero [data-lp="review"]').click();
  await page.locator('#dAuth[open]').waitFor({ state:'visible' });
  await page.locator('#authX').click();
  await page.locator('.lp-hero [data-lp="username"]').click();
  await page.locator('#dAuth[open]').waitFor({ state:'visible' });
  await page.locator('#authSkip').click();
  await page.locator('#dSettings[open]').waitFor({ state:'visible' });
  await page.locator('#setX').click();
  assert.equal(await page.evaluate(() => document.body.classList.contains('is-landing')), false);
  const box = await page.locator('#board').boundingBox();
  assert.ok(box && box.width <= 465, `Expected shrunk desktop board, got ${box?.width}`);
});
