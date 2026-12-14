#!/usr/bin/env node
// Builds the published site in _site/: the app's files only, with the Firebase config written into
// js/firebase-config.js from the environment variable FIREBASE_CONFIG (the web app's firebaseConfig as JSON).
// Used by the GitHub Pages workflow and by `npm run deploy:firebase`. The repository itself keeps the config null,
// so copies of it run offline-only. Stops with an error when the config is missing, so a site never goes out without accounts.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = path.resolve(process.argv[2] || path.join(ROOT, '_site'));   // where to build: _site/, or firebase/_site for Firebase
const FILES = ['index.html', 'signin.html', 'favicon.svg', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'icons', 'pieces', 'sample', 'sounds', 'vendor', '404.html', 'NOTICE.md', 'LICENSE'];
let c; try { c = JSON.parse(process.env.FIREBASE_CONFIG || 'null'); } catch (e) { c = null; }
if (!c || !c.apiKey || !c.projectId || !c.authDomain || !c.appId) { console.error('FIREBASE_CONFIG is missing or incomplete'); process.exit(1); }
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT);
for (const f of FILES) if (fs.existsSync(path.join(ROOT, f))) fs.cpSync(path.join(ROOT, f), path.join(OUT, f), { recursive: true });
// the engine: only the lite builds that ship (engine/web-full is a local download)
fs.mkdirSync(path.join(OUT, 'engine'));
for (const f of fs.readdirSync(path.join(ROOT, 'engine'))) if (/^stockfish-19-lite|^Copying/.test(f)) fs.copyFileSync(path.join(ROOT, 'engine', f), path.join(OUT, 'engine', f));
const keep = ['apiKey', 'authDomain', 'projectId', 'appId', 'messagingSenderId'];
const cfg = Object.fromEntries(keep.filter(k => c[k]).map(k => [k, String(c[k])]));
fs.writeFileSync(path.join(OUT, 'js', 'firebase-config.js'), '// Written when the site was published (scripts/site.js).\nexport const FIREBASE = ' + JSON.stringify(cfg, null, 2) + ';\n');
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
console.log('Site built in ' + path.relative(ROOT, OUT) + '/ for Firebase project ' + cfg.projectId);
