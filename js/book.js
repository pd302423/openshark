// Opening book: names for common opening lines (SAN without check marks).
// BK maps 'e4 e5 Nf3' style keys to an opening name; every prefix of a line is a book position.
const BOOK=`King's Pawn Opening: e4
Open Game: e4 e5
King's Knight Opening: e4 e5 Nf3 Nc6
Italian Game: e4 e5 Nf3 Nc6 Bc4
Italian Game, Giuoco Piano: e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 d5
Italian Game, Giuoco Pianissimo: e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 c3 d6 O-O O-O
Italian Game: e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 d6 c3 O-O
Italian Game: e4 e5 Nf3 Nc6 Bc4 Bc5 Nc3 Nf6 d3 d6
Evans Gambit: e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O
Two Knights Defense: e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6 dxc6 bxc6 Be2 h6 Nf3 e4 Ne5
Two Knights Defense: e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O Re1 d6
Two Knights Defense: e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 c3 d6 O-O O-O
Two Knights Defense: e4 e5 Nf3 Nc6 Bc4 Nf6 d4 exd4 O-O Nxe4 Re1 d5 Bxd5 Qxd5 Nc3
Two Knights Defense: e4 e5 Nf3 Nc6 Bc4 Nf6 Nc3 Nxe4 Nxe4 d5 Bd3 dxe4 Bxe4
Two Knights Defense: e4 e5 Nf3 Nc6 Bc4 Nf6 O-O Nxe4 Re1 d5 Bxd5 Qxd5 Nc3 Qa5
Fried Liver Attack: e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7 Kxf7 Qf3+ Ke6 Nc3
Two Knights Defense, Traxler: e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 Bc5 Nxf7 Bxf2+
Hungarian Defense: e4 e5 Nf3 Nc6 Bc4 Be7 d4 d6 d5 Nb8
Ruy Lopez: e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3
Ruy Lopez, Berlin Defense: e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8+ Kxd8
Ruy Lopez, Exchange: e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6 d4
Ruy Lopez, Steinitz Defense: e4 e5 Nf3 Nc6 Bb5 d6 d4 Bd7 Nc3 Nf6 O-O Be7
Ruy Lopez, Classical: e4 e5 Nf3 Nc6 Bb5 Bc5 c3 Nf6 O-O O-O d4 Bb6
Scotch Game: e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5 c4 Ba6 b3
Scotch Game, Classical: e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6 c3 Nge7 Bc4 O-O O-O
Scotch Game, Classical: e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Nxc6 Qf6 Qd2 dxc6 Nc3
Scotch Game, Steinitz: e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Qh4 Nc3 Bb4 Be2 Qxe4 Nb5
Scotch Gambit: e4 e5 Nf3 Nc6 d4 exd4 Bc4 Bc5 c3 Nf6 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 d5
Scotch Gambit: e4 e5 Nf3 Nc6 d4 exd4 Bc4 Nf6 e5 d5 Bb5 Ne4 Nxd4 Bd7
Goring Gambit: e4 e5 Nf3 Nc6 d4 exd4 c3 d5 exd5 Qxd5 cxd4 Bg4 Be2
Scotch Game: e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nxd4 Qxd4 d6
Scotch Game: e4 e5 Nf3 Nc6 d4 d6 Bb5 Bd7 Nc3
Petrov Defense: e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7
Petrov Defense: e4 e5 Nf3 Nf6 d4 Nxe4 Bd3 d5 Nxe5 Nd7
Philidor Defense: e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7 Bf4 O-O
Philidor Defense: e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7 O-O O-O
Philidor Defense: e4 e5 Nf3 d6 Bc4 Be7 d4 exd4 Nxd4 Nf6 Nc3 O-O
Four Knights Game: e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O d3 d6 Bg5
Four Knights Game, Scotch: e4 e5 Nf3 Nc6 Nc3 Nf6 d4 exd4 Nxd4 Bb4 Nxc6 bxc6 Bd3 d5 exd5 cxd5 O-O O-O
Four Knights Game, Italian: e4 e5 Nf3 Nc6 Nc3 Nf6 Bc4 Nxe4 Nxe4 d5 Bd3 dxe4 Bxe4 Bd6
Four Knights Game, Italian: e4 e5 Nf3 Nc6 Nc3 Nf6 Bc4 Bc5 d3 d6 O-O O-O
Three Knights Opening: e4 e5 Nf3 Nc6 Nc3 Bb4 Nd5 Nf6
Ponziani Opening: e4 e5 Nf3 Nc6 c3 Nf6 d4 Nxe4 d5 Ne7 Nxe5 Ng6
Bishop's Opening: e4 e5 Bc4 Nf6 d3 c6 Nf3 d5 Bb3 Bd6 Nc3
Bishop's Opening: e4 e5 Bc4 Nf6 d3 Bc5 Nf3 d6 c3 O-O O-O
Bishop's Opening: e4 e5 Bc4 Nf6 d4 exd4 Nf3 Nxe4 Qxd4 Nf6
Bishop's Opening: e4 e5 Bc4 Nf6 Nc3 Nc6 d3 Bb4 Nf3 d6
Bishop's Opening: e4 e5 Bc4 Bc5 Nf3 d6 c3 Nf6 d4 exd4 cxd4 Bb4+ Bd2
Bishop's Opening: e4 e5 Bc4 Bc5 c3 Nf6 d4 exd4 e5 d5
Bishop's Opening: e4 e5 Bc4 Nc6 Nf3 Nf6 d3 Be7 O-O O-O
Bishop's Opening: e4 e5 Bc4 c6 Nf3 d5 exd5 cxd5 Bb5+ Bd7
Wayward Queen Attack: e4 e5 Qh5 Nc6 Bc4 g6 Qf3 Nf6 Ne2 Bg7 Nbc3 d6
Wayward Queen Attack: e4 e5 Qh5 Nc6 Bc4 Qe7 Nf3 Nf6 Qh4
Bishop's Opening: e4 e5 Bc4 Nc6 Qh5 g6 Qf3 Nf6 Ne2 Bg7
Napoleon Attack: e4 e5 Qf3 Nf6 Bc4 Nc6 Ne2 Bc5
Vienna Game: e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7 d4 O-O Bd3
Vienna Game: e4 e5 Nc3 Nc6 Bc4 Bc5 d3 d6 Nf3 Nf6
Vienna Game: e4 e5 Nc3 Nf6 Bc4 Nxe4 Qh5 Nd6 Bb3 Nc6 Nb5 g6 Qf3 f5
Vienna Game: e4 e5 Nc3 Bc5 Nf3 d6 d4 exd4 Nxd4 Nf6
King's Gambit Accepted: e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5 Nf6 Bc4 d5 exd5 Bd6
King's Gambit Accepted: e4 e5 f4 exf4 Nf3 d5 exd5 Nf6 Bb5+ c6 dxc6 Nxc6
King's Gambit Declined: e4 e5 f4 Bc5 Nf3 d6 c3 Nf6 d4 exd4 cxd4 Bb4+
Center Game: e4 e5 d4 exd4 Qxd4 Nc6 Qe3 Nf6 Nc3 Bb4 Bd2 O-O O-O-O Re8
Danish Gambit: e4 e5 d4 exd4 c3 dxc3 Bc4 cxb2 Bxb2 d5 Bxd5 Nf6
Latvian Gambit: e4 e5 Nf3 f5 Nxe5 Qf6 d4 d6 Nc4 fxe4 Nc3 Qg6
Elephant Gambit: e4 e5 Nf3 d5 exd5 e4 Qe2 Nf6 d3 Be7
Damiano Defense: e4 e5 Nf3 f6 Nxe5 fxe5 Qh5+ Ke7 Qxe5+ Kf7 Bc4+ d5 Bxd5+ Kg6
Sicilian Defense: e4 c5
Sicilian Defense, Najdorf: e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7
Sicilian Defense, Najdorf: e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 Qc7 O-O-O Nbd7
Sicilian Defense, Dragon: e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O
Sicilian Defense, Classical: e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Bg5 e6 Qd2 Be7 O-O-O O-O
Sicilian Defense, Scheveningen: e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6 Be2 Be7 O-O O-O f4 Nc6
Sicilian Defense, Sveshnikov: e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5
Sicilian Defense, Accelerated Dragon: e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 Nc3 Bg7 Be3 Nf6 Bc4 O-O Bb3
Sicilian Defense, Taimanov: e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7 Be3 a6 Qd2 Nf6 O-O-O
Sicilian Defense, Kan: e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Bd3 Nf6 O-O Qc7 Qe2 d6
Sicilian Defense, Four Knights: e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Ndb5 Bb4
Sicilian Defense, Alapin: e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 cxd4 d6 Bc4
Sicilian Defense, Alapin: e4 c5 c3 d5 exd5 Qxd5 d4 Nf6 Nf3 e6 Be2 Nc6 O-O
Sicilian Defense, Closed: e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 Be3 e6 Qd2
Sicilian Defense, Grand Prix: e4 c5 Nc3 Nc6 f4 g6 Nf3 Bg7 Bc4 e6 f5
Sicilian Defense, Smith-Morra Gambit: e4 c5 d4 cxd4 c3 dxc3 Nxc3 Nc6 Nf3 d6 Bc4 e6 O-O Nf6 Qe2 Be7
Sicilian Defense, Rossolimo: e4 c5 Nf3 Nc6 Bb5 g6 O-O Bg7 Re1 Nf6 c3 O-O
Sicilian Defense, Moscow: e4 c5 Nf3 d6 Bb5+ Bd7 Bxd7+ Qxd7 O-O Nc6 c3 Nf6
Sicilian Defense, Bowdler: e4 c5 Bc4 e6 Nf3 d5 exd5 exd5 Bb5+ Nc6
Sicilian Defense: e4 c5 Nf3 Nc6 Bc4 e6 O-O Nf6 d3 d5
Sicilian Defense: e4 c5 Nf3 d6 Bc4 Nf6 d3 Nc6 O-O e6
French Defense: e4 e6 d4 d5
French Defense, Advance: e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 c4 Nbd2 Na5
French Defense, Exchange: e4 e6 d4 d5 exd5 exd5 Nf3 Nf6 Bd3 Bd6 O-O O-O
French Defense, Tarrasch: e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7 Bd3 c5 c3 Nc6 Ne2 cxd4 cxd4 f6
French Defense, Tarrasch: e4 e6 d4 d5 Nd2 c5 exd5 Qxd5 Ngf3 cxd4 Bc4 Qd6 O-O Nf6
French Defense, Winawer: e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4 O-O
French Defense, Classical: e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7 f4 O-O
French Defense, Rubinstein: e4 e6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Nf3 Ngf6 Nxf6+ Nxf6
French Defense: e4 e6 d3 d5 Nd2 Nf6 Ngf3 c5 g3 Nc6 Bg2
Caro-Kann Defense: e4 c6 d4 d5
Caro-Kann Defense, Advance: e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 Nd7 O-O
Caro-Kann Defense, Classical: e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3
Caro-Kann Defense, Exchange: e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6 Bf4 Bg4 Qb3
Caro-Kann Defense, Panov: e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Be7
Caro-Kann Defense, Two Knights: e4 c6 Nc3 d5 Nf3 Bg4 h3 Bxf3 Qxf3 e6 d4 Nf6
Scandinavian Defense: e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5 Bd2 e6
Scandinavian Defense: e4 d5 exd5 Qxd5 Nc3 Qd6 d4 Nf6 Nf3 a6 Be3
Scandinavian Defense: e4 d5 exd5 Qxd5 Nc3 Qd8 d4 Nf6 Nf3 Bg4 h3
Scandinavian Defense: e4 d5 exd5 Nf6 d4 Nxd5 Nf3 g6 c4 Nb6
Pirc Defense: e4 d6 d4 Nf6 Nc3 g6 Be3 Bg7 Qd2 c6 f3 b5
Pirc Defense, Austrian Attack: e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 O-O Bd3
Modern Defense: e4 g6 d4 Bg7 Nc3 d6 Be3 a6 Qd2 b5
Alekhine Defense: e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4 Be2 e6 O-O Be7 c4 Nb6
Owen Defense: e4 b6 d4 Bb7 Bd3 e6 Nf3 c5 c3
Nimzowitsch Defense: e4 Nc6 d4 d5 e5 Bf5 Nf3 e6 Be2
St. George Defense: e4 a6 d4 b5 Nf3 Bb7 Bd3
Queen's Pawn Opening: d4 d5
Queen's Gambit: d4 d5 c4
Queen's Gambit Declined: d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 Nbd7 Rc1 c6 Bd3 dxc4 Bxc4
Queen's Gambit Declined, Exchange: d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 c6 Bd3 Nbd7 Qc2
Queen's Gambit Declined: d4 d5 c4 e6 Nc3 Nf6 Nf3 Be7 Bf4 O-O e3 c5
Queen's Gambit Accepted: d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6 dxc5 Qxd1 Rxd1 Bxc5
Queen's Gambit Accepted: d4 d5 c4 dxc4 e4 e5 Nf3 exd4 Bxc4 Nc6
Slav Defense: d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O O-O
Slav Defense, Exchange: d4 d5 c4 c6 cxd5 cxd5 Nc3 Nf6 Bf4 Nc6 e3
Semi-Slav Defense: d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 e3 Nbd7 Bd3 dxc4 Bxc4 b5 Bd3 Bb7
Albin Countergambit: d4 d5 c4 e5 dxe5 d4 Nf3 Nc6 g3 Be6
Chigorin Defense: d4 d5 c4 Nc6 Nf3 Bg4 cxd5 Bxf3 gxf3 Qxd5
London System: d4 d5 Bf4 Nf6 e3 e6 Nf3 c5 c3 Nc6 Nbd2 Bd6 Bg3 O-O Bd3
London System: d4 Nf6 Bf4 g6 e3 Bg7 Nf3 O-O Be2 d6 h3 c5 c3
London System: d4 Nf6 Nf3 d5 Bf4 e6 e3 c5 c3 Nc6 Nbd2 Bd6 Bg3
Colle System: d4 d5 Nf3 Nf6 e3 e6 Bd3 c5 c3 Nc6 Nbd2 Bd6 O-O O-O dxc5 Bxc5
Veresov Attack: d4 d5 Nc3 Nf6 Bg5 Nbd7 f3 c5 e4
Stonewall Attack: d4 d5 e3 Nf6 Bd3 c5 c3 Nc6 f4 Bg4 Nf3 e6
Queen's Pawn Opening: d4 d5 Nf3 Nf6 c4 e6 Nc3 Be7 Bf4 O-O e3 c5
Indian Defense: d4 Nf6
King's Indian Defense: d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7 Ne1
King's Indian Defense, Samisch: d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 e5 d5
King's Indian Defense, Fianchetto: d4 Nf6 c4 g6 Nf3 Bg7 g3 O-O Bg2 d6 O-O Nbd7 Nc3 e5
Grunfeld Defense: d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5 Rb1 O-O Be2
Nimzo-Indian Defense: d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O Nc6
Nimzo-Indian Defense, Classical: d4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 b6 Bg5
Queen's Indian Defense: d4 Nf6 c4 e6 Nf3 b6 g3 Ba6 b3 Bb4+ Bd2 Be7 Bg2 c6
Bogo-Indian Defense: d4 Nf6 c4 e6 Nf3 Bb4+ Bd2 Qe7 g3 Nc6 Bg2 Bxd2+ Nbxd2 d6
Catalan Opening: d4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O dxc4 Qc2 a6 Qxc4 b5 Qc2 Bb7
Benoni Defense: d4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6 Nf3 Bg7 Be2 O-O O-O
Benko Gambit: d4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 Bxa6 Nc3 d6 e4 Bxf1 Kxf1 g6
Old Benoni: d4 c5 d5 e5 e4 d6 Nc3
Dutch Defense: d4 f5 g3 Nf6 Bg2 e6 Nf3 Be7 O-O O-O c4 d6 Nc3
Dutch Defense, Leningrad: d4 f5 c4 Nf6 g3 g6 Bg2 Bg7 Nf3 O-O O-O d6 Nc3 Qe8
Dutch Defense, Staunton Gambit: d4 f5 e4 fxe4 Nc3 Nf6 Bg5
Trompowsky Attack: d4 Nf6 Bg5 Ne4 Bf4 c5 f3 Qa5+ c3 Nf6 d5
Englund Gambit: d4 e5 dxe5 Nc6 Nf3 Qe7 Qd5 f6 exf6 Nxf6
Budapest Gambit: d4 Nf6 c4 e5 dxe5 Ng4 Bf4 Nc6 Nf3 Bb4+
English Opening: c4 e5 Nc3 Nf6 g3 d5 cxd5 Nxd5 Bg2 Nb6 Nf3 Nc6 O-O Be7
English Opening, Symmetrical: c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 Nf3 Nf6 O-O O-O d4 cxd4 Nxd4
English Opening: c4 Nf6 Nc3 e6 Nf3 d5 d4 Be7 Bg5
English Opening: c4 e6 Nc3 d5 d4 Nf6
Reti Opening: Nf3 d5 c4 e6 g3 Nf6 Bg2 Be7 O-O O-O b3 c5
Reti Opening: Nf3 d5 g3 Nf6 Bg2 c6 O-O Bg4 d3 Nbd7
King's Indian Attack: Nf3 Nf6 g3 g6 Bg2 Bg7 O-O O-O d3 d6 e4 e5
Zukertort Opening: Nf3 Nf6 c4 g6 Nc3 Bg7 e4 d6 d4 O-O
Bird Opening: f4 d5 Nf3 Nf6 e3 g6 Be2 Bg7 O-O O-O d3 c5
Bird Opening, From's Gambit: f4 e5 fxe5 d6 exd6 Bxd6 Nf3 g5
Nimzo-Larsen Attack: b3 e5 Bb2 Nc6 e3 d5 Bb5 Bd6 f4
Polish Opening: b4 e5 Bb2 Bxb4 Bxe5 Nf6 c4 O-O Nf3
Van't Kruijs Opening: e3 e5 d4 exd4 exd4 d5 Nf3 Nf6
Grob Opening: g4 d5 Bg2 Bxg4 c4 c6 cxd5 cxd5 Qb3
Hungarian Opening: g3 d5 Bg2 Nf6 Nf3 c6 O-O
Saragossa Opening: c3 e5 d4 exd4 cxd4 d5
Van Geet Opening: Nc3 d5 e4 d4 Nce2 e5
Mieses Opening: d3 e5 Nd2 d5 e4 Nf6 Ngf3`.split('\n');
export const BK = new Map();
{
  const T = new Map();
  for (const l of BOOK) {
    const i = l.indexOf(':'), nm = l.slice(0, i); let k = '';
    for (const m of l.slice(i + 1).trim().split(/\s+/)) {
      k += (k ? ' ' : '') + m.replace(/[+#]/g, '');
      if (!T.has(k)) T.set(k, { f: nm, s: new Set() });
      T.get(k).s.add(nm);
    }
  }
  for (const [k, { f, s }] of T) { const a = [...s], fam = a.map(n => n.split(',')[0]); BK.set(k, a.length === 1 ? a[0] : fam.every(x => x === fam[0]) ? fam[0] : f); }
}
export const bookKey = sans => sans.map(s => s.replace(/[+#]/g, '')).join(' ');
