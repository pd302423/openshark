import { Worker } from 'node:worker_threads';
import { parseInput, InputError, shortName, withChess } from './game.mjs';
import { term, pvMoves, numSan } from '../js/chessx.js';
import { reviewGame as classify, summary } from '../js/classify.js';
import { note } from '../js/coach.js';

let active = false;
function analysePositions(game) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./engine-worker.mjs', import.meta.url), {
      workerData:{ fens:game.fens, terminal:withChess(() => game.fens.flatMap((f, i) => term(f) ? [i] : [])) },
      stdout:true, stderr:true, execArgv:[],
    });
    worker.stdout.resume(); worker.stderr.resume();
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      worker.terminate().catch(() => {});
      if (error) reject(error); else resolve(result);
    };
    const timer = setTimeout(() => finish(new Error('Analysis exceeded the time limit. Try a shorter game.')), 45000);
    worker.once('message', m => m.error ? finish(new Error(m.error)) : finish(null, m));
    worker.once('error', e => finish(e));
    worker.once('exit', code => { if (!settled) finish(new Error('Engine stopped before analysis completed (' + code + ').')); });
  });
}

// Scores in the engine's stored lines are from the side to move at each position.
export async function reviewGame({ pgn } = {}) {
  const game = parseInput(pgn);
  if (active) throw new InputError('An analysis is already running. Try again when it finishes.');
  active = true;
  try {
    const { results, depths } = await analysePositions(game);
    game.an = results;
    if (!Array.isArray(game.an) || game.an.length !== game.fens.length) throw new Error('Incomplete engine analysis.');
    return withChess(() => {
    classify(game);
    const moves = game.moves.map((m, k) => {
      const line = game.an[k] ? pvMoves(game.fens[k], game.an[k][1], 6).map(v => v.san) : [];
      const c = game.cls[k], x = game.ctx[k];
      return { ply:k + 1, move:numSan(game.fens[k], m.san), uci:m.uci, color:m.color, depth:depths[k], classification:c,
        bestMove:line[0] || null, bestLine:line, ...(c && x ? { coachNote:note(x, c, game.open).slice(0, 1200) } : {}) };
    });
    return { white:shortName(game.H.White), black:shortName(game.H.Black), result:game.H.Result || '*', opening:game.open || null,
      engine:'Stockfish 19 Lite WASM', settings:{ depth:12, depthIsMaximum:true, millisecondsPerPosition:150, multiPv:2 },
      summary:{ ...summary(game), gameEstimate:game.grate }, moves };
    });
  } finally { active = false; }
}
