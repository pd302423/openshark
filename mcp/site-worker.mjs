import { inspectGame, parseInput } from './game.mjs';
import { parseLibrary, listGamesFrom, getGameFrom, improvementReportFrom } from './library-core.mjs';
import { splitGames } from '../js/pgn.js';
import { savedReview } from './saved-review.mjs';

const VERSION = '2026-07-28';
const info = { name:'openshark', version:'1.0.0' };
const str = (maxLength, description) => ({ type:'string', maxLength, description });
const schema = (properties, required = []) => ({ type:'object', properties, required, additionalProperties:false });
const inline = str(65536, 'Inline OpenShark v1 JSON export or PGN text.');
const username = str(40, 'Player username used to identify the player’s side.');
const tools = [
  { name:'read_saved_review', description:'Read actual saved OpenShark evaluations, grades, legal PVs and coaching from an Export for ChatGPT file. Page through all moves.', inputSchema:schema({
    review:str(750000, 'Contents of an OpenShark review JSON export.'),
    offset:{ type:'integer', minimum:0, maximum:512 }, limit:{ type:'integer', minimum:1, maximum:20 }
  }, ['review']) },
  { name:'inspect_game', description:'Inspect a completed standard chess PGN and optionally a position.', inputSchema:schema({
    pgn:str(32768, 'One completed standard chess PGN.'), ply:{ type:'integer', minimum:0, maximum:160 }
  }, ['pgn']) },
  { name:'list_library_games', description:'List games from an inline OpenShark export or PGN.', inputSchema:schema({
    library:inline, username, limit:{ type:'integer', minimum:1, maximum:100 }, offset:{ type:'integer', minimum:0, maximum:5000 },
    source:str(100, 'Source filter.'), result:str(100, 'Result filter.'), speed:str(100, 'Speed filter.'), query:str(100, 'Player or opening search.')
  }, ['library']) },
  { name:'get_library_game', description:'Inspect a game in an inline export.', inputSchema:schema({
    library:inline, id:str(32, 'Game ID from the list.'), includePgn:{ type:'boolean' }
  }, ['library','id']) },
  { name:'improvement_report', description:'Summarize saved analysis for one player. PGN alone has no engine ratings.', inputSchema:schema({
    library:inline, username
  }, ['library']) },
  { name:'saved_game_review', description:'Read saved OpenShark grades and mistakes for one game. When full analysis is present, analysis contains a page of moves; follow nextOffset. No engine runs here.', inputSchema:schema({
    library:inline, id:str(32, 'Game ID from the list.'),
    offset:{ type:'integer', minimum:0, maximum:512 }, limit:{ type:'integer', minimum:1, maximum:20 }
  }, ['library','id']) }
];
function validate(args, spec) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Arguments must be an object.');
  for (const k of spec.required) if (!(k in args)) throw new Error('Missing argument: ' + k);
  for (const [k, v] of Object.entries(args)) {
    const p = spec.properties[k];
    if (!p || (p.type === 'string' && (typeof v !== 'string' || v.length > p.maxLength)) ||
      (p.type === 'boolean' && typeof v !== 'boolean') ||
      (p.type === 'integer' && (!Number.isInteger(v) || v < p.minimum || v > p.maximum)))
      throw new Error('Invalid argument: ' + k.slice(0, 50));
  }
}
function inlineLibrary(raw) {
  let rows;
  if (/^\s*\{/.test(raw)) {
    let obj;
    try { obj = JSON.parse(raw); } catch { throw new Error('Invalid library JSON.'); }
    if (!Array.isArray(obj?.games)) throw new Error('Expected an OpenShark library export.');
    rows = obj.games.map(g => g?.pgn);
  } else rows = splitGames(raw);
  if (!rows.length || rows.length > 30) throw new Error('Provide between 1 and 30 games.');
  // Bound chess parsing before loading the library.
  for (const pgn of rows) parseInput(pgn);
  return parseLibrary(raw);
}
function call(name, args = {}) {
  const tool = tools.find(t => t.name === name);
  if (!tool) throw new Error('Unknown tool.');
  validate(args, tool.inputSchema);
  if (name === 'read_saved_review') return savedReview(args.review, { offset:args.offset, limit:args.limit });
  if (name === 'inspect_game') {
    parseInput(args.pgn);
    if (splitGames(args.pgn).length !== 1) throw new Error('Provide one PGN.');
    return { dataSource:'basic_move_replay', ...inspectGame(args) };
  }
  const lib = inlineLibrary(args.library);
  const { library, ...options } = args;
  if (name === 'list_library_games') return { dataSource:'inline_library', ...listGamesFrom(lib, options) };
  if (name === 'get_library_game') return { dataSource:'inline_library', ...getGameFrom(lib, options.id, { includePgn:options.includePgn || false }) };
  if (name === 'saved_game_review') {
    const game = getGameFrom(lib, options.id), row = lib.games.find(g => g.id === options.id);
    const bad = Array.isArray(row.sum?.bad) ? row.sum.bad : [];
    const mistakes = bad.filter(b => Number.isInteger(b?.k) && b.k >= 0 && b.k < row.plies &&
      ['inaccuracy','mistake','miss','blunder','tricky'].includes(b.c)).slice(0, 10)
      .map(b => ({ ply:b.k, classification:b.c, loss:Number.isFinite(b.loss) ? b.loss : null }));
    let analysis = null, analysisStatus = 'Full saved move analysis is unavailable. PGN and summaries do not contain position evaluations.';
    if (row.review) {
      try {
        analysis = savedReview(row.review, { offset:options.offset, limit:options.limit });
        analysisStatus = 'Saved position analysis. Follow analysis.nextOffset until null.';
      } catch {
        analysisStatus = 'Full saved move analysis could not be read. The game summary remains available.';
      }
    }
    return { dataSource:row.sum ? 'saved_review_summary' : analysis ? 'saved_openshark_analysis' : 'no_saved_review',
      game, mistakes, analysis, analysisStatus };
  }
  return { dataSource:'saved_review_summaries', ...improvementReportFrom(lib, options) };
}
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers:{ 'content-type':'application/json', 'cache-control':'no-store' }
});
const rpcError = (id, code, message) => json({ jsonrpc:'2.0', id, error:{ code, message } });
export async function handleRequest(request) {
  const url = new URL(request.url);
  if (url.pathname === '/' && request.method === 'GET') return new Response(GUIDE, {
    headers:{ 'content-type':'text/html; charset=utf-8', 'cache-control':'no-store' }
  });
  if (url.pathname !== '/mcp') return new Response('Not found', { status:404 });
  if (request.method !== 'POST') return new Response('Use POST', { status:405, headers:{ allow:'POST' } });
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 1000000) return new Response('Request too large', { status:413 });
  let body;
  try {
    const reader = request.body?.getReader();
    if (!reader) return rpcError(null, -32700, 'Parse error');
    let size = 0, chunks = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1000000) { await reader.cancel(); return new Response('Request too large', { status:413 }); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let at = 0; for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch { return rpcError(null, -32700, 'Parse error'); }
  if (!body || Array.isArray(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string')
    return rpcError(null, -32600, 'Invalid request');
  const { id, method, params } = body;
  if (id === undefined) return new Response(null, { status:202 });
  if (method === 'server/discover') return json({ jsonrpc:'2.0', id, result:{
    supportedVersions:[VERSION], capabilities:{ tools:{} }, serverInfo:info
  } });
  if (method === 'initialize') return json({ jsonrpc:'2.0', id, result:{
    protocolVersion:'2025-03-26', capabilities:{ tools:{} }, serverInfo:info
  } });
  if (method === 'ping') return json({ jsonrpc:'2.0', id, result:{} });
  if (method === 'tools/list') return json({ jsonrpc:'2.0', id, result:{ tools } });
  if (method === 'tools/call') {
    try {
      const result = call(params?.name, params?.arguments);
      return json({ jsonrpc:'2.0', id, result:{ structuredContent:result, content:[{ type:'text', text:JSON.stringify(result) }], isError:false } });
    } catch {
      return json({ jsonrpc:'2.0', id, result:{ content:[{ type:'text', text:'Invalid tool input or unreadable chess data. Check the tool schema and PGN.' }], isError:true } });
    }
  }
  return rpcError(id, -32601, 'Method not found');
}

export default { fetch: handleRequest };

const GUIDE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OpenShark MCP</title><style>
*{box-sizing:border-box}body{margin:0;background:#0f1115;color:#f3f5f8;font:16px/1.55 Figtree,system-ui,sans-serif}main{max-width:820px;margin:auto;padding:clamp(20px,5vw,64px)}h1{font-size:clamp(34px,7vw,56px);line-height:1.06;margin:0 0 14px;letter-spacing:-.035em}p{color:#a0aab9}section{background:#181c23;border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:22px;margin-top:20px}h2{margin:0 0 10px;font-size:21px}li{margin:9px 0}code,pre{color:#98df68}button{background:#7ec850;color:#112008;border:0;border-radius:10px;padding:12px 18px;font:inherit;font-weight:700;cursor:pointer}button:focus-visible{outline:2px solid #98df68;outline-offset:3px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}a{color:#98df68}
</style><main><h1>OpenShark MCP chess tools</h1>
<p>Inspect games and explore saved analysis through the <code>/mcp</code> endpoint.</p>
<section><h2>Available tools</h2><ul><li><code>inspect_game</code> · Replay a PGN and inspect a position.</li>
<li><code>list_library_games</code> · Search an inline library.</li><li><code>get_library_game</code> · Read a selected game.</li>
<li><code>improvement_report</code> · Summarize a player’s saved analysis.</li>
<li><code>saved_game_review</code> · Read grades, mistakes, and paged full analysis from one saved review.</li>
<li><code>read_saved_review</code> · Page through an Export for ChatGPT review JSON.</li></ul></section>
<section><h2>Read a full OpenShark review</h2><p>Finish analysis in OpenShark, then choose Export for ChatGPT in the report. Attach the JSON to your chat and ask the assistant to use <code>read_saved_review</code>. It can page through saved moves, scores, legal lines and coaching. This server cannot open local files on its own.</p></section>
<section><h2>Try a sample game</h2><p>Run a built-in move replay on this server. No personal files are uploaded or stored.</p>
<pre>1. e4 e5 2. Nf3 Nc6 *</pre>
<button id="try">Inspect sample</button><pre id="out" aria-live="polite"></pre></section>
<section><h2>Data scope</h2><p>Tools only process the PGN or export text supplied in each request. This server does not access your browser library or local files. Replay calculates legal moves. Review grades come from supplied OpenShark summaries. No chess engine runs here.</p></section></main>
<script>document.getElementById('try').onclick=async()=>{const out=document.getElementById('out');out.textContent='Checking…';try{const r=await fetch('/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'inspect_game',arguments:{pgn:'[White "White"]\\n[Black "Black"]\\n\\n1. e4 e5 2. Nf3 Nc6 *',ply:3}}})});const j=await r.json(),g=j.result?.structuredContent;if(!g)throw Error();out.textContent='Basic move replay\\n'+g.moves.map(m=>m.san).join('  ')+'\\nAfter 3 plies, '+(g.position.sideToMove==='w'?'White':'Black')+' to move.\\nLegal moves: '+g.position.legalMoves.length}catch{out.textContent='The example could not be checked.'}};</script></html>`;
