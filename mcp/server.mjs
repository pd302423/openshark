import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { reviewGame } from './analysis.mjs';
import { InputError } from './game.mjs';

const text = value => ({ content:[{ type:'text', text:JSON.stringify(value) }], structuredContent:value });
const failure = message => ({ isError:true, content:[{ type:'text', text:message }] });
const safe = fn => async args => {
  try { return text(await fn(args)); }
  catch (e) {
    const message = (e instanceof InputError ? e.message : e?.publicMessage) || 'Unable to complete this request. Check the input and local configuration.';
    return failure(message);
  }
};
const name = z.string().trim().min(1).max(128).optional();
const pgn = z.string().min(1).max(32768);
const annotations = { readOnlyHint:true, destructiveHint:false, openWorldHint:false };

// HTTP mode intentionally never imports or registers the local-library adapter.
export async function createServer({ hosted = false } = {}) {
  const server = new McpServer({ name:'openshark', version:'0.1.0' });
  let library;
  if (!hosted) {
    library = await import('./library.mjs');
    server.registerTool('openshark_list_games', {
      description:'List games from the explicitly configured local OpenShark export.',
      inputSchema:{ limit:z.number().int().min(1).max(100).default(25), offset:z.number().int().min(0).max(100000).default(0), username:name }, annotations,
    }, safe(args => library.listGames(args)));
    server.registerTool('openshark_get_game', {
      description:'Read one game from the configured local export.',
      inputSchema:{ id:z.string().min(1).max(128), includePgn:z.boolean().default(false) }, annotations,
    }, safe(({ id, includePgn }) => library.getGame(id, { includePgn })));
    server.registerTool('openshark_improvement_report', {
      description:'Summarize evidence in analyzed games in the configured local export.', inputSchema:{ username:name }, annotations,
    }, safe(args => library.improvementReport(args)));
  }
  const schema = hosted ? { pgn } : { pgn:pgn.optional(), gameId:z.string().min(1).max(128).optional() };
  server.registerTool('openshark_review_game', {
    description:hosted ? 'Review one explicitly supplied PGN.' : 'Review a supplied PGN or a game ID in the configured local export.',
    inputSchema:schema, annotations,
  }, safe(async args => {
    if (!!args.pgn === !!args.gameId) throw new InputError('Provide exactly one PGN or game ID.');
    const source = args.pgn || await library.getReviewPgn(args.gameId);
    return reviewGame({ pgn:source });
  }));
  return server;
}
