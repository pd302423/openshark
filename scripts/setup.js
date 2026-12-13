#!/usr/bin/env node
// Optional downloads for Chess Game Review (npm run setup):
//   1. Stockfish 19 built for this computer, from the official Stockfish release (about 80 MB)
//      -> engines/stockfish-19/   (the fastest engine: it runs natively on every core)
//   2. The full Stockfish 19 build for the browser, from stockfish.js (99 MB)
//      -> engine/web-full/
// Each file is checked against the SHA-256 published with its release before it is kept.
// Flags: --native-only, --web-only, --force (download again), --help
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { spawnSync } = require('child_process');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const ROOT = path.join(__dirname, '..');
const SF_URL = 'https://github.com/official-stockfish/Stockfish/releases/download/sf_19/';
const WEB_URL = 'https://github.com/nmrugg/stockfish.js/releases/download/v19.0.2/';
// official Stockfish 19 builds: [file, bytes, sha256]
const NATIVE = {
  'win32-x64': ['stockfish-windows-x86-64-universal.zip', 81431614, '3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7'],
  'win32-arm64': ['stockfish-windows-arm64-universal.zip', 80190536, '8372ad3f0d7276deb2c70f801f541ec7db463219fc6d9c7592864e542aa4f401'],
  'darwin-x64': ['stockfish-macos-universal.tar.gz', 82323876, 'a1f0e3bcc5a6927a11fe6fc8e54a779754645f3c2bae2cf13420fd1957adaa77'],
  'darwin-arm64': ['stockfish-macos-universal.tar.gz', 82323876, 'a1f0e3bcc5a6927a11fe6fc8e54a779754645f3c2bae2cf13420fd1957adaa77'],
  'linux-x64': ['stockfish-linux-x86-64-universal.tar.gz', 81388977, '9defc0d4e55d49c65a6d042f3e571a39fcea499ade6dbe741b53b8c65e03611f'],
  'linux-arm64': ['stockfish-linux-arm64-universal.tar.gz', 80181250, 'fe26cfd1d9db4c8af3d21e24d9ff34cacb31c1f940085a7583da11796f2bac01'],
  'linux-riscv64': ['stockfish-linux-riscv64-universal.tar.gz', 80241608, 'd4b4d118c003bc669a939d9fb208e3ef6b367730fd79a70dbc278b18475df3d1'],
  'android-arm64': ['stockfish-android-arm64-universal.tar.gz', 80233187, 'ebb24051aa4a222b4daaf049b882ecf1163d370c128fe02316602643f4d5e426'],
  'android-arm': ['stockfish-android-armv7-neon.tar.gz', 80008700, '47c34963f1cdf4a6af34c1b5294f7a4e2679b3eb52698c324855af2c6486024b'],
};
const WEB = [
  ['stockfish-19.js', 33456, '1993ee6a1735c302c635c8e51882553bc38b5b801cd8f47ff3b6d703188252e9'],
  ['stockfish-19.wasm', 99076105, 'a599d78d72e0722d8895be84aca8b492d12e8bba3cdfcbcbc4a64017888c6667'],
];

const args = new Set(process.argv.slice(2));
const FORCE = args.has('--force');
const log = s => console.log(s);
const mb = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB';

function sha256File(f) {
  return new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
}
async function download(url, dest, size, sha) {
  if (!FORCE && fs.existsSync(dest) && fs.statSync(dest).size === size && await sha256File(dest) === sha) { log('  ' + path.basename(dest) + ' is already here and checks out'); return; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = dest + '.part', name = path.basename(dest);
  const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'chess-game-review-setup' } });
  if (!res.ok || !res.body) throw new Error('Download failed with HTTP ' + res.status + ': ' + url);
  const total = +res.headers.get('content-length') || size, h = crypto.createHash('sha256'), tty = process.stdout.isTTY;
  let got = 0, shown = -1;
  const meter = new Transform({
    transform(chunk, enc, cb) {
      h.update(chunk); got += chunk.length;
      const p = Math.floor(got / total * 100);
      if (tty && p !== shown) { shown = p; process.stdout.write('\r  ' + name + '  ' + mb(got) + ' of ' + mb(total) + '  ' + p + '%   '); }
      else if (!tty && p >= shown + 25) { shown = p - p % 25; log('  ' + name + '  ' + shown + '%'); }
      cb(null, chunk);
    },
  });
  try { await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(part)); }
  catch (e) { fs.rmSync(part, { force: true }); throw new Error('Download of ' + name + ' was interrupted: ' + e.message); }
  if (tty) process.stdout.write('\n');
  const dig = h.digest('hex');
  if (dig !== sha) { fs.rmSync(part, { force: true }); throw new Error(name + ' does not match its published checksum, so it was deleted.\n  expected ' + sha + '\n  received ' + dig); }
  fs.renameSync(part, dest);
  log('  ' + name + ' downloaded and verified (SHA-256 ' + sha.slice(0, 12) + '…)');
}
function unpack(archive, dir) {
  fs.mkdirSync(dir, { recursive: true });
  // Windows 10 and later ship bsdtar, which also reads .zip files. Prefer it over any GNU tar on PATH.
  const winTar = process.platform === 'win32' && path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const tar = winTar && fs.existsSync(winTar) ? winTar : 'tar';
  let r = spawnSync(tar, ['-xf', archive, '-C', dir], { stdio: 'inherit', windowsHide: true });
  if (r.status !== 0 && process.platform === 'win32') {
    r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:CGR_A -DestinationPath $env:CGR_D -Force'], { stdio: 'inherit', windowsHide: true, env: { ...process.env, CGR_A: archive, CGR_D: dir } });
  }
  if (r.status !== 0) throw new Error('Could not unpack ' + path.basename(archive) + '. Unpack it into ' + dir + ' yourself, then run setup again.');
}
function findBinary(dir) {
  const want = process.platform === 'win32' ? /^stockfish[\w.-]*\.exe$/i : /^stockfish[\w.-]*$/i;
  let best = null;
  const walk = (d, depth) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && depth < 3 && !/^(src|wiki|scripts)$/.test(e.name)) walk(p, depth + 1);
      else if (e.isFile() && want.test(e.name) && !/\.(txt|md|tar|gz|zip|sh|cff)$/i.test(e.name)) { const s = fs.statSync(p).size; if (s > 1e6 && (!best || s > best.s)) best = { p, s }; }
    }
  };
  walk(dir, 0);
  return best && best.p;
}
function probe(bin) {
  const r = spawnSync(bin, [], { input: 'uci\nquit\n', encoding: 'utf8', timeout: 20000, windowsHide: true, cwd: path.dirname(bin) });
  const out = r.stdout || '';
  if (!/\buciok\b/.test(out)) return null;
  const m = out.match(/^id name (.+)$/m);
  return m ? m[1].trim() : 'Stockfish';
}

async function native() {
  const key = process.platform + '-' + process.arch, a = NATIVE[key];
  log('\nStockfish 19 for this computer (' + key + ')');
  if (!a) { log('  There is no official Stockfish 19 build for ' + key + '. Install Stockfish another way (for example with your package manager) and add it to engines.json, or use the browser engines.'); return false; }
  const [file, size, sha] = a, dir = path.join(ROOT, 'engines', 'stockfish-19'), list = path.join(ROOT, 'engines', 'installed.json');
  let bin = fs.existsSync(dir) ? findBinary(dir) : null, name = bin && !FORCE ? probe(bin) : null;
  if (name) log('  Already installed: ' + name);
  else {
    const archive = path.join(ROOT, 'engines', file);
    log('  Downloading ' + file + ' (' + mb(size) + ') from the official Stockfish release');
    await download(SF_URL + file, archive, size, sha);
    fs.rmSync(dir, { recursive: true, force: true });
    unpack(archive, dir);
    bin = findBinary(dir);
    if (!bin) throw new Error('The Stockfish program was not found inside ' + file + '.');
    if (process.platform !== 'win32') fs.chmodSync(bin, 0o755);
    name = probe(bin);
    if (!name) throw new Error('Stockfish was installed at ' + bin + ' but did not start on this computer.');
    fs.rmSync(archive, { force: true });
    log('  Installed and tested: ' + name);
  }
  fs.writeFileSync(list, JSON.stringify({ engines: [{ id: 'stockfish-19', name, path: path.relative(path.join(ROOT, 'engines'), bin).split(path.sep).join('/') }] }, null, 2) + '\n');
  return true;
}
async function web() {
  log('\nStockfish 19 full network for the browser (' + mb(WEB.reduce((s, f) => s + f[1], 0)) + ')');
  for (const [file, size, sha] of WEB) await download(WEB_URL + file, path.join(ROOT, 'engine', 'web-full', file), size, sha);
  return true;
}

async function main() {
  if (args.has('--help') || args.has('-h')) {
    log('Usage: npm run setup [-- --native-only | --web-only] [--force]\n\nDownloads Stockfish 19 for this computer into engines/ and the full browser build into engine/web-full/.\nEvery file is checked against its published SHA-256.');
    return;
  }
  if (typeof fetch !== 'function') { console.error('This needs Node.js 18 or newer. You have ' + process.version + '.'); process.exit(1); }
  const doNative = !args.has('--web-only'), doWeb = !args.has('--native-only');
  const done = [];
  try {
    if (doNative && await native()) done.push('Stockfish 19 on your computer');
    if (doWeb && await web()) done.push('Stockfish 19 (full) in the browser');
  } catch (e) {
    console.error('\n  Setup stopped: ' + e.message + '\n');
    process.exit(1);
  }
  log('\nDone. ' + (done.length ? 'Installed: ' + done.join(' and ') + '.' : 'Nothing was installed.'));
  log('Start the app with "npm start" (or reload it if it is already open), then choose the engine in Settings.');
  log('Other engines: put any UCI engine in the engines folder, or list it in engines.json. See the README.\n');
}
main();
