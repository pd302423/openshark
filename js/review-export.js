// The saved engine data is the source of truth. Position scores in `an`
// are relative to the side to move at that position. Zero is a missing
// entry only when it is the entire packed entry, never an evaluation of 0.
export function reviewExport(g) {
  if (!g?.src || !Array.isArray(g.an) || g.an.length !== g.fens.length ||
      g.an.some(a => a === undefined)) throw new Error('Finish analysis before exporting.');
  if (g.moves.length > 512 || g.src.length > 32768)
    throw new Error('ChatGPT export supports up to 512 plies and 32,768 PGN characters.');
  return { app:'openshark-review', v:1, id:g.rec?.id || g.id, pgn:g.src,
    depth:g.rec?.depth ?? g.depth ?? null, engine:g.rec?.engine || g.engine || null,
    analysedAt:g.rec?.analysedAt ?? null, an:g.an };
}
