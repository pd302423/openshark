# Credits and third-party licences

OpenShark is free software under the GNU General Public License, version 3 or (at your option) any later version. The full text is in [LICENSE](LICENSE). It includes or uses the following work by others.

## Stockfish

The engine files in `engine/` are Stockfish 19, compiled to WebAssembly by [stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2. They are licensed under the GNU GPL v3; see [engine/Copying.txt](engine/Copying.txt).

| File | Build |
|---|---|
| `stockfish-19-lite-single.js` and `.wasm` | Lite, single-threaded |
| `stockfish-19-lite.js` and `.wasm` | Lite, multi-threaded |

Copyright © the Stockfish developers (see the [AUTHORS](https://github.com/official-stockfish/Stockfish/blob/sf_19/AUTHORS) file).

The corresponding source code is at:

- Stockfish 19: <https://github.com/official-stockfish/Stockfish/tree/sf_19>
- stockfish.js 19.0.2: <https://github.com/nmrugg/stockfish.js/tree/v19.0.2>

`npm run setup` also downloads two builds that are not stored in this repository:

- the full-strength browser build from the [stockfish.js 19.0.2 release](https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.2);
- the native Stockfish 19 for your system from the [official Stockfish release](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19). This archive includes its own source code and licence.

## Chess pieces

The piece sets in `pieces/` were taken from [lichess](https://github.com/lichess-org/lila/tree/master/public/piece). Each is credited to its author as lichess credits it:

| Set | Author | Licence |
|---|---|---|
| cburnett | [Colin M.L. Burnett](https://en.wikipedia.org/wiki/User:Cburnett) | GPLv2 or later, used here under GPLv3 |
| merida | Armando Hernandez Marroquin | GPLv2 or later, used here under GPLv3 |
| chessnut | [Alexis Luengas](https://github.com/LexLuengas/chessnut-pieces) | Apache 2.0; see [pieces/chessnut/LICENSE.txt](pieces/chessnut/LICENSE.txt) |
| fantasy | [Maurizio Monge](https://github.com/maurimo/chess-art) | MIT; see [pieces/fantasy/LICENSE](pieces/fantasy/LICENSE) |

The "Symbols" set draws the Unicode chess symbols in the Noto Sans Symbols 2 font.

## The crab's voice

`vendor/kokoro/` contains:
- `kokoro.web.js`, the browser build of [kokoro-js](https://github.com/hexgrad/kokoro/tree/main/kokoro.js) 1.2.1, unchanged. It bundles:
  - [Transformers.js](https://github.com/huggingface/transformers.js) (Apache-2.0);
  - [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT);
  - [phonemizer.js](https://github.com/xenova/phonemizer.js) (Apache-2.0), which includes [eSpeak NG](https://github.com/espeak-ng/espeak-ng) (GPL-3.0).
- `ort-wasm-simd-threaded.jsep.wasm`, the ONNX Runtime Web 1.22.0-dev.20250409-89f8206ba4 binary (MIT), taken from the @huggingface/transformers 3.8.1 package.
- Six voice files from the kokoro-js package: af_heart, af_bella, am_michael, am_puck, bf_emma and bm_george (Apache-2.0).
- The Apache-2.0 licence texts of kokoro-js and Transformers.js.

The speech model, [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad (Apache-2.0), is not stored here. The browser downloads its quantised ONNX version from [onnx-community/Kokoro-82M-v1.0-ONNX](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) the first time the voice is used.

## Loaded from the web when the page opens

These files are not stored in this repository.

| What | Source | Licence |
|---|---|---|
| [chess.js](https://github.com/jhlywa/chess.js) 0.10.3 by Jeff Hlywa: move generation and PGN parsing | cdnjs, checked with subresource integrity | BSD 2-Clause |
| [Firebase JavaScript SDK](https://github.com/firebase/firebase-js-sdk) 13.5.0 (app, auth, firestore), only for people who sign in to sync | www.gstatic.com | Apache-2.0 |
| [Figtree](https://fonts.google.com/specimen/Figtree) by Erik Kennedy, and [Noto Sans Symbols 2](https://fonts.google.com/noto/specimen/Noto+Sans+Symbols+2) by Google | Google Fonts | SIL Open Font License 1.1 |

## Service worker

`sw.js` uses the approach of [coi-serviceworker](https://github.com/gzuidhof/coi-serviceworker) by Guido Zuidhof (MIT licence) to make the hosted page cross-origin isolated. The code here was written for this project.

## Formulas

Winning chance and accuracy use the formulas published by [lichess](https://lichess.org/page/accuracy), reimplemented here.

## Written for this project

These parts have no third-party content:

- the sounds, which are generated in the browser with the Web Audio API;
- the opening-name list;
- the coach notes;
- the interface.

The app is not affiliated with chess.com or lichess, and it uses no assets from either site.

## Sample game

The sample game is Paul Morphy vs Duke Karl of Brunswick and Count Isouard, played in Paris in 1858 and known as the "Opera Game". The game record is in the public domain. Its analysis was made with Stockfish 19.
