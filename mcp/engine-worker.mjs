import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

try {
  const engine = require('../engine/stockfish-19-lite-single.js')();
  let accept = null;
  engine.listener = line => { if (accept) accept(String(line)); };
  const command = text => engine.processCommand(text);
  const wait = (commandText, end, onLine = () => {}) => new Promise(resolve => {
    accept = line => { onLine(line); if (line.startsWith(end)) { accept = null; resolve(); } };
    command(commandText);
  });
  await wait('uci', 'uciok');
  command('setoption name Threads value 1');
  command('setoption name Hash value 16');
  command('setoption name MultiPV value 2');
  await wait('isready', 'readyok');
  const results = [], depths = [];
  for (const fen of workerData.fens) {
    if (workerData.terminal.includes(results.length)) { results.push(null); depths.push(null); continue; }
    const lines = [], complete = [];
    command('position fen ' + fen);
    await wait('go depth 12 movetime 150', 'bestmove', line => {
      if (!line.startsWith('info ') || !line.includes(' pv ') || / (lower|upper)bound/.test(line)) return;
      const score = line.match(/ score (cp|mate) (-?\d+)/), depth = line.match(/ depth (\d+)/), mp = line.match(/ multipv (\d+)/);
      if (!score || !depth) return;
      const i = mp ? +mp[1] - 1 : 0;
      if (i < 0 || i > 1) return;
      lines[i] = { depth:+depth[1], score:score[1] === 'cp' ? +score[2] : '#' + score[2], pv:line.slice(line.indexOf(' pv ') + 4).trim().split(/\s+/).slice(0, 10).join(' ') };
      if (lines[0] && lines[1] && lines[0].depth === lines[1].depth) complete.splice(0, 2, ...lines);
    });
    const l = complete.length ? complete : lines;
    if (!l[0]?.pv) throw new Error('Engine returned no position analysis.');
    results.push(l[1] ? [l[0].score, l[0].pv, l[1].score, l[1].pv] : [l[0].score, l[0].pv]);
    depths.push(l[0].depth);
  }
  engine.terminate();
  parentPort.postMessage({ results, depths });
} catch (e) { parentPort.postMessage({ error:e.message || 'Engine failed.' }); }
