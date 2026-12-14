# OpenShark

Review your chess games with Stockfish 19, in your browser or on your own computer. Import games from chess.com or lichess, or paste a PGN. Every move gets a rating (Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss or Blunder), with accuracy for both players and a coach that explains each mistake in plain English, like *"6. Nxd4?? lets them fork your king and knight with 6...Qe4+"*. Games and their analysis are saved, so you get stats across everything you have played, puzzles made from your own games, and practice bots that replay your mistakes to check whether you make them again.

Everything runs on your device. There's no account and no tracking, and your games are not uploaded anywhere.

**[Open the app in your browser →](https://pd302423.github.io/openshark/)**  Nothing to install.

![The review of Morphy's Opera Game: board, eval graph, accuracy and move ratings](docs/screenshot.png)

![The analysis tab: coach note for 16. Qb8+, rated brilliant, and the move list](docs/analysis.png)

## Use it in your browser

Open **<https://pd302423.github.io/openshark/>**. There's no download, sign-up or setup, and it works on computers, tablets and phones.

- **Your games stay in your browser** on that device. Nothing is sent to the website.
- **Install it as an app.** Use the **Install** button in the app's header, or your browser's menu (on iPhone and iPad: Share → Add to Home Screen). It then opens in its own window.
- **It works offline** after your first visit.
- **The engine** is Stockfish 19 Lite, running inside your browser on several threads. The first visit reloads the page once to turn that on.

For the full-size network, native Stockfish on all your CPU cores, or another engine such as Leela, run it on your computer instead.

## Run it on your computer

You need [Node.js](https://nodejs.org) 18 or newer. Then run one command:

```bash
git clone https://github.com/pd302423/openshark && cd openshark && npm start
```

The app opens in your browser at <http://127.0.0.1:8642>. To start it again later, run `npm start` in the same folder. To stop it, press Ctrl+C.

To try it without cloning, run `npx --allow-git=all github:pd302423/openshark`. From npm 12 on, the `--allow-git=all` part is needed to run a package straight from GitHub.

### Make it stronger (optional)

```bash
npm run setup
```

This downloads two engines and checks each download against its published SHA-256:

- the official **native Stockfish 19** for your system (about 80 MB, from the [Stockfish release](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19)), which uses all of your CPU cores;
- **Stockfish 19 Full**, the browser build with the full-size network (99 MB, from [stockfish.js](https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.2)).

Then choose the engine in Settings. Setup accepts these options:

- `--native-only` downloads only the native engine;
- `--web-only` downloads only the browser build;
- `--force` downloads again even when the files are already there.

## What it does

### Review a game

- **Move ratings** in an aligned table for both players. Click a count to step through those moves.
- **Accuracy** for each player, using lichess's formula, plus pawns lost per move (average centipawn loss) and accuracy in the opening, middlegame and endgame.
- **Coach notes** for every move, written in standard notation with move numbers (`10. O-O`, `6...Qe4+`). Each note says why the move was good or bad and what was better. A figurine notation option is in Settings.
- **Key moments**: the biggest swings in the game. Jump straight to them, or retry them yourself.
- **Mistake causes**, tagged in every game: hung a piece, allowed a fork or a tactic, allowed mate, missed a mate, missed a fork or a tactic, missed free material.
- **Time.** When the PGN has clock times, you get each player's time used, average and longest think, moves played with little time left, and a clock chart.
- **The opening**: its name and ECO code, how many book moves were played, and the first move out of book.
- **An eval graph** with the mistakes marked. Click anywhere on it to jump to that move.

### Try your own moves, with the engine live

- Press **L**, or the pulse button, to show live engine lines. You see the top lines with their evaluations and arrows on the board, and the analysis deepens while you look.
- Drag or click pieces to play your own moves from any position. Each move is rated the same way as the game's moves.
- Promotion shows a piece picker. Take back your moves or return to the game at any time.

### Library and imports

- **Imports** come in two ways:
  - by username from **chess.com** or **lichess**, month by month, for this month, the last 3 months, 12 months or all time;
  - by pasting or dropping **PGN** files that hold any number of games.
- **Every game is saved** in your browser.
- **New games arrive on their own.** Tick *Keep adding this player’s new games automatically* when you import, or turn it on in **Settings → New games**. While the app is open it checks chess.com or lichess every few minutes, and when you come back to it, then adds new games to the library and, if you like, analyses them. A web page can’t run while it is closed, so games you play meanwhile arrive the next time you open it.
- **Search and filter** by player, opening, colour, result, time control, or whether a game is analysed.
- **Batch analysis** analyses your latest unanalysed games in the background. The game you are looking at always goes first.
- **Export and import** the whole library as a single file, as a backup or to move it to another browser.

### Stats across your games

Stats are based on your own username or usernames, set in Settings or when you import. The page shows:

- games, results and rating change;
- your total number of brilliant moves, as a button that lists them all;
- your biggest leak (the cause behind most of your mistakes), with its positions to practise as puzzles;
- your average accuracy, blunders per game and pawns lost per move;
- your move totals: how many brilliant, great, best … blunder moves you have played. Click a rating to see every one of those moves, newest first, and open any of them;
- your rating over time and your rolling accuracy;
- how often you play each rating of move, per game;
- your most common mistake causes;
- your results with White and with Black, by time control and by opening;
- your accuracy in each phase of the game;
- how often you convert a winning position (+3 or better);
- your blunders when short of time;
- a gallery of your recent blunders. Click one to open that move.

Every chart has a table view. You can filter by account, time control and period. The quick buttons show **Today**, **Yesterday**, the last 7 days or all time. For a single day (today, yesterday or any date you pick), a card at the top shows how many games you won, drew and lost, then lists each game; click one to review it.

The library lists your games under a heading for each day, such as Today, Yesterday or Wednesday 9 Dec, with that day's wins, draws and losses.

### Tactics: puzzles from your own games

The **Tactics** tab turns your analysed games into puzzles, so you practise the positions you really get:

- **Punish their mistake**: your opponent went wrong; find the move that wins.
- **A win you missed**: you had a mate or won material and played something else.
- **See their threat**: play your opponent's side in the position right after your blunder, so you learn to spot what you allowed.
- **Avoid your blunder**: back in the position where you blundered; find a safe move. Playing your game move again gets flagged.

Every wrong try says what is wrong with it, and every solution explains each move (`24...Qe1+ forks White's king and knight`). You get a puzzle rating, a streak, filters by kind and theme (mates, forks, free material), and a puzzle you miss comes back after 5 minutes, then after 1, 3 and 7 days, until you have solved it four times in a row.

### Coach: your play style, and bots that train your mistakes

The **Coach** tab reads all your analysed games and shows:

- **Your play style**, such as Attacker, Safe king, Lets wins slip, Fighter or Time trouble, each with the numbers behind it;
- **What to work on**: the tactical reasons behind your mistakes, most common first, and whether each is getting better, with a button for matching puzzles or a training bot;
- **Accuracy by phase**, your strengths, and a table of your openings with your score in each.

Four practice bots play against you and check every move you make. By default they play **like your opponents**: they blunder, make mistakes and miss chances you give them about as often as the opponents in your last 60 analysed games did, at about their median rating. You can also pick a fixed strength from 400 to 2200.

A mistake pauses the game and shows it on the board: your move as a red arrow and the better move as a green one. A card beside the board shows the evaluation after each move, what the better move does, the opponent's best answer (an orange arrow), how much the mistake cost in winning chances, and the engine's top lines, which you can step through move by move on the board. Take the move back and the green arrow stays as a guide, or play on. Click any of your moves in the list to look at it again.

When the game ends (or you resign), the coach analyses the whole game: your accuracy and the bot's, move ratings for both sides, accuracy by phase, your biggest mistakes and the bot's, and what to work on, with matching puzzles. **Open the full review** shows it in Review with the evaluation graph and a note on every move. Practice games are not saved to your library, so they never mix into your stats.

While the bot thinks you can **premove**: make your next move and it is played the moment the bot has moved (switch it off on the Coach page; right-click cancels it). Premove squares and the squares you mark with a right-click are red.

- **Rematch** replays one of your games up to the moment you went wrong, playing your opponent's real moves, and watches whether you make the same mistake again.
- **Leak hunter** plays full games and steers towards traps of the kind you fall for most.
- **Opening sparring** plays the replies your opponents actually chose against you, in your weakest openings.
- **Win the won game** starts from positions where you were clearly winning but didn't win, against a bot that defends well.

### Board, sound and style

- A pixel coach crab sits beside each move's rating and comments on it: what the move does (develops a piece, castles, wins material, forks, pins, pushes a passed pawn …), why a mistake is one and what was better, and how the game stands. The words come from the position itself, so each move gets its own comment, and the crab's face follows the rating. Turn it off in Settings → Board.

- Moves, captures and castling are animated, arrows grow out from their start square, and move ratings pop onto the board. The animation speed is a setting, and animation turns off if your system asks for reduced motion.
- Sounds play for moves, captures, castling, checks, promotions, game end and illegal moves. They are generated in the browser, so no recordings are shipped. Choose a set with the speaker button under the board: Wooden board (the default), Tournament set (deeper), Marble, Club set (plastic), Soft, Electronic beeps, Off, or your own sound files (see [Custom sounds](#custom-sounds)). Settings → Sound lets you hear each sound before you choose.
- There are six board themes (Green, Brown, Blue, Grey, Purple, Ice) and five piece sets (cburnett, Merida, Chessnut, Fantasy and Symbols).
- Coordinates, best-move arrows and last-move highlights can each be switched on or off.

## Engines

| Engine | Runs | How to get it |
|---|---|---|
| Stockfish 19 Lite | in the browser | Included, and used on the website. Runs on several threads in most browsers. |
| Stockfish 19 Full | in the browser | `npm run setup` |
| Stockfish 19 | natively, on all cores | `npm run setup` |
| Any UCI engine | natively | Add it yourself (see below). |

**Speed.** Analysis runs one single-threaded engine per processor core, because the positions in a game are independent and extra threads barely speed up a search to a fixed depth. The game you open also gets a quick report within seconds, which is then checked again at the depth you chose and updated when that finishes. Measured on a laptop with 8 cores and 16 threads, for a 44-move game (88 positions) at Standard:

| Engine | Quick report | Full analysis |
|---|---|---|
| Stockfish 19, native | 5 s | 28 s |
| Stockfish 19 Lite, in the browser | 7 s | 35 s |

Before this change, with 4 engines of 3 threads each, the same game took 60–65 seconds and showed no report until the end. Settings → Engine → Advanced → Engines at once sets the number of engines.

**Depth presets.** Choose one in Settings or in the review header:

| Preset | Search depth |
|---|---|
| Quick | 14 |
| Standard | 18 |
| Deep | 22 |

Settings also shows the measured time per move on your computer, and lets you set the number of lines, threads and hash.

### Add another engine

There are three ways to add an engine. The app finds it the next time you open Settings.

1. **Drop it in the `engines/` folder.** Put the program in the folder, or in a folder inside it. On macOS and Linux, make it executable first, with `chmod +x <file>`.
2. **List it in `engines.json`.** Copy [`engines.example.json`](engines.example.json) to `engines.json` and give the path, plus options if needed:

   ```json
   { "engines": [ { "name": "Leela Chess Zero", "path": "C:/Chess/lc0/lc0.exe" } ] }
   ```

3. **Put it on your PATH.** Engines are found automatically under their usual names: `stockfish`, `lc0`, `berserk`, `obsidian`, `ethereal`, `dragon`, `komodo`, `rubichess`, `koivisto`, `caissa` and others.

Where to get engines:

- [Stockfish](https://stockfishchess.org/download/) (other builds)
- [Leela Chess Zero](https://lczero.org/play/download/), which needs its network file in the same folder
- [Berserk](https://github.com/jhonnold/berserk/releases)
- [Obsidian](https://github.com/gab8192/Obsidian/releases)
- [Ethereal](https://github.com/AndyGrant/Ethereal)
- [Komodo Dragon](https://komodochess.com/), which is commercial

## How moves are rated

Each position is searched to a fixed depth with the engine's two best lines. Each score is turned into a winning chance with lichess's formula, `1 / (1 + e^(-0.00368208 × centipawns))`. A move's rating depends on how much winning chance it gives away compared with the best move:

| Rating | Winning chance given away |
|---|---|
| Best | none: the engine's top move, or within 0.2% |
| Excellent | under 2% |
| Good | under 5% |
| Inaccuracy | 5 to 10% |
| Mistake | 10 to 20% |
| Blunder | 20% or more |

On top of that, some moves get a special rating:

- **Brilliant**: a sound piece sacrifice. You leave a piece to be taken but lose less than 2% and keep at least an even game. It isn't given when you were already completely winning, unless the sacrifice is the only move that forces mate.
- **Great**: the only good move. It is the engine's top move and every other move is at least 15% worse. Simple recaptures, escapes from check and taking a free piece don't count.
- **Miss**: a chance let go. Your opponent had just made a mistake and you gave the advantage back, or you had a forced mate and played something else.
- **Book**: a move from the opening book.
- **Forced**: the only legal move.

Each move's accuracy comes from the drop in winning chance. A game's accuracy combines a volatility-weighted mean and a harmonic mean of those, as lichess does.

## Keyboard shortcuts

| Key | Action |
|---|---|
| ← → | Previous and next move |
| Home, End | Start and end of the game |
| ↑ ↓ | Previous and next key moment |
| F | Flip the board |
| L | Live engine lines on or off |

## Custom sounds

There are two ways to use your own sounds. First choose **My own sound files**, either from the speaker button under the board or in **Settings → Sound**. Then either:

- pick a file for each event in **Settings → Sound** (they are kept in your browser; this works on the website too), or
- when you run it on your computer, put files in [`sounds/custom/`](sounds/custom/README.txt) named `move`, `capture`, `castle`, `check`, `promote`, `end` and `illegal`, each with the extension `.mp3`, `.ogg` or `.wav`.

Any event without a file of its own plays the wooden board sound.

## Accounts and sync

Sign in with Google, or with an email and password, on your computer and your phone to have the same library on both. Games, their analysis and your usernames are copied between your devices as they change, usually within a second or two. Each device still keeps its whole library in the browser, so it works offline; changes made offline are sent when you are back online.

- **Your computer does the analysing.** Games a signed-in phone adds (for example through *New games*) are analysed by your computer the next time OpenShark is open there, and the results appear on the phone.
- **Privacy:** your games are stored in [Google Firebase](https://firebase.google.com/) (Cloud Firestore) under your account, and the database rules let only you read or change them.
- **Email accounts** start syncing once the address is confirmed with the link we email you. Google accounts sync straight away.
- **Limits:** the database rules only accept the records the app writes (a game under 128 KB, up to 20 usernames), so the project can't be used to store anything else. On the free plan the shared project allows about 20,000 saves a day; if that runs out, syncing waits until the next day and nothing is lost.
- **Signing out** stops syncing on that device. Its library stays there.

### Setting up sync for your own copy

A copy of this repository has no accounts: `js/firebase-config.js` is `null`, so it runs fully offline, with your games kept only in your browser, and it never signs in to the project behind the published site. The published site gets its config when it is published: [`.github/workflows/pages.yml`](.github/workflows/pages.yml) writes it from the repository variable `FIREBASE_CONFIG` (the `firebaseConfig` object as JSON), and the site is published from GitHub Actions (**Settings → Pages → Source: GitHub Actions**).

To give your own copy accounts, use your own Firebase project, on the free Spark plan:

1. In the [Firebase console](https://console.firebase.google.com/), create a project.
2. Go to **Authentication → Sign-in method** and enable **Google** and **Email/Password**. Leave **Phone** off: text messages cost money and are a target for abuse. Under **Authentication → Settings → Authorized domains**, add the domain you serve OpenShark from (and `127.0.0.1` only if you sign in from `npm start`). Remove `localhost`, which is there by default, so copies run on other people's computers can't sign in to your project. Turning on **App Check** (reCAPTCHA) for Firestore also keeps out requests that don't come from your site.
3. Go to **Firestore Database**, create a database in production mode, and publish the rules in [`firebase/firestore.rules`](firebase/firestore.rules). With the Firebase CLI: `cd firebase && firebase deploy --only firestore:rules --project <your-project-id>`.

4. Under **Project settings → Your apps**, add a web app. Either copy its `firebaseConfig` object into `js/firebase-config.js` as `export const FIREBASE = { ... };` (on your own computer), or, to publish with GitHub Pages, save it as JSON in a repository variable named `FIREBASE_CONFIG` and let the workflow add it. These values only identify the project; they are not secrets.

## Your data and safety

- **Saved games** are kept in your browser's storage for the address you use: the website, or `http://127.0.0.1:8642` when you run it on your computer. Each address, browser and device has its own separate library. Use **Library → Export library** to back yours up or move it.
- **Imports** go straight from your browser to the public chess.com and lichess APIs. Nothing else is sent anywhere.
- **The local server** listens only on `127.0.0.1` and only answers its own page, so other websites you visit can't use it to run your engines. It passes only a short list of UCI commands to an engine. It only runs engines that setup installed, that you added to `engines/` or `engines.json`, or that are on your PATH under a known name.

## Hosting it on a web server

The app itself is static files, so any web server can host it, the way GitHub Pages hosts the website above. To host your own copy, publish the repository's files; for a quick local test, run `python3 -m http.server`. Native engines aren't available on a web server.

The browser engine needs the page to be "cross-origin isolated" to use several threads. Plain hosts can't send the headers for that, so the included service worker (`sw.js`) adds them; the page reloads once on the first visit. The service worker also keeps a copy of the app for offline use. It only runs over https or on localhost. If your server can send the headers itself, these are the two:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

## Troubleshooting

- **The website's engine runs on one thread**: your browser didn't allow the service worker. Some private-browsing modes block service workers. Analysis still works, just more slowly.
- **"Port 8642 is in use"**: start on another port, for example `PORT=8643 npm start`; in Windows PowerShell, `$env:PORT=8643; npm start`. Saved games belong to the port, so use the same port each time.
- **An engine doesn't show up**: on macOS and Linux, check that it is executable, then reopen Settings. When it starts, `npm start` prints the engines it found.
- **Platform testing**: development and testing were done on Linux with Chrome. Setup also picks the right Stockfish build for Windows (x64 and ARM), macOS, Linux (x64, ARM, RISC-V) and Android. If something doesn't work on your system, please open an issue.

## Credits and licence

This project is licensed under the [GNU General Public License v3.0 or later](LICENSE). It includes:

- Stockfish (GPL-3.0), compiled to WebAssembly by stockfish.js;
- piece sets by Colin M.L. Burnett, Armando Hernandez Marroquin, Alexis Luengas and Maurizio Monge.

Full credits, licences and source links are in [NOTICE.md](NOTICE.md). The sample game is Paul Morphy's "Opera Game" (Paris, 1858).

Not affiliated with chess.com or lichess.
