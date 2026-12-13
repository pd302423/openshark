# Engines folder

`npm run setup` installs Stockfish 19 for your computer here.

You can also drop in any other UCI chess engine. Put the program in this folder, or in a folder inside it. The app lists it in Settings the next time you open them. On macOS and Linux, make the file executable first, with `chmod +x <file>`.

Engines that need extra files must sit next to those files. Leela Chess Zero needs its network file in the same folder as `lc0`.

To use an engine that lives somewhere else, list it in `engines.json` next to `server.js` (see `engines.example.json`).
