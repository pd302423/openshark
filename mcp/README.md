# OpenShark MCP

An isolated MCP server for reviewing chess games. It does not change the website or automatically access browser storage, cloud accounts, or provider accounts. Node.js 18 or later is required.

## Local stdio server

Install from the main branch and start the local server:

```sh
git clone https://github.com/pd302423/openshark.git
cd openshark
npm ci --prefix mcp
node mcp/stdio.mjs
```

To register it with Codex from the repository root (stop the foreground server first):

```sh
codex mcp add openshark -- node "$PWD/mcp/stdio.mjs"
codex mcp get openshark
```

This registers PGN review immediately. To also use a library, configure `OPENSHARK_LIBRARY` in your client's environment, pointing to your own exported JSON or PGN file; optionally set `OPENSHARK_USERNAME` to identify your side. Restart the client after changing its configuration. Registered commands use the absolute path and require this checkout and its dependencies to remain in place.

The server speaks MCP over standard input and output; do not use stdout for logs. Configure an MCP client with a full path to `mcp/stdio.mjs`:

```json
{
  "mcpServers": {
    "openshark": {
      "command": "node",
      "args": ["/absolute/path/to/openshark/mcp/stdio.mjs"],
      "env": {
        "OPENSHARK_LIBRARY": "/absolute/path/to/library.json",
        "OPENSHARK_USERNAME": "your-chess-username"
      }
    }
  }
}
```

`OPENSHARK_LIBRARY` is optional for reviewing a supplied PGN. To use library tools, export a Library JSON backup or PGN from OpenShark and set it to that file. `OPENSHARK_USERNAME` identifies your side for improvement reports; it can also be supplied per request. Only configure a client you trust: it can read the game data exposed by these tools. The server reads the selected file on each request and never writes it.

Local tools list and retrieve games, summarize saved analysis for improvement, and review either a supplied PGN or a saved game ID. Reviews use bundled Stockfish 19 Lite WASM locally, with one active review, at most 160 plies, 32,768 characters and a 45-second deadline. Each position has a maximum depth of 12 and a 150 ms search budget, so this quick review can differ from deeper OpenShark analysis. No engine data is sent to a third party.

## Self-hosted HTTP

Set a long random `OPENSHARK_MCP_TOKEN` (at least 32 characters) in your server environment, then run `node http.mjs`. It listens on `127.0.0.1:8787` by default. An MCP client must send `Authorization: Bearer <token>` to `/mcp`; never put the token in a URL or repository. `OPENSHARK_MCP_HOST` and `OPENSHARK_MCP_PORT` explicitly change the listener. Use TLS at a trusted reverse proxy before exposing it outside the local machine. Browser Origins are denied unless explicitly listed as comma-separated exact origins in `OPENSHARK_MCP_ORIGINS`.

HTTP is stateless and accepts only an explicitly supplied PGN; it never opens the operator's local library. For full saved analysis use the Site worker or local stdio server. It has a 140 KiB request limit, a process-local 30-requests-per-minute limit and two concurrent HTTP requests; the engine admits one review at a time. Limits are per process and are not a replacement for gateway-wide controls in a multi-instance deployment. The transport is MCP Streamable HTTP and requires a client capable of supplying a bearer token.

## Private Site worker

`npm run build:site` builds `dist/worker.mjs` for an owner-private Site. The worker processes only chess data explicitly supplied in each request; it cannot access the operator's local library. Its move replay and reports based on supplied saved analysis do **not** run Stockfish. The Site's access controls govern who can reach it; this source does not grant access or publish a Site.

The six Worker tools accept inline data rather than paths:

| Tool | Example arguments |
| --- | --- |
| `inspect_game` | `{"pgn":"1. e4 e5 *","ply":1}` |
| `list_library_games` | `{"library":"1. e4 e5 *","limit":10}` |
| `get_library_game` | `{"library":"<inline export>","id":"<ID from list>"}` |
| `improvement_report` | `{"library":"<inline export>","username":"Alice"}` |
| `saved_game_review` | `{"library":"<inline export>","id":"<ID from list>","offset":0,"limit":12}` |
| `read_saved_review` | `{"review":"<Export for ChatGPT JSON>","offset":0,"limit":12}` |

Inline library text is limited to 65,536 characters; a single PGN is limited to 32,768 characters and 160 plies. Saved summaries are required for existing grades and personalized improvement statistics; plain PGN does not contain engine grades.

`saved_game_review` preserves the game and mistake summary and includes an `analysis` page when the selected library record contains valid full saved position analysis. Follow `analysis.nextOffset` for subsequent pages, with a maximum limit of 20. If analysis is absent or invalid, `analysis` is null and `analysisStatus` explains the limitation. Plain PGN cannot supply engine evaluations.

## Tests

Run `npm test` inside `mcp`. The HTTP tests need loopback sockets and stdio subprocesses. Test data is synthetic; no personal library is required.

## Read a complete saved review

1. Finish analysis in OpenShark and open the game’s report.
2. Select **Export for ChatGPT**. The downloaded JSON includes the PGN and saved position evaluations and principal variations.
3. Connect the OpenShark MCP in your client, attach the JSON to the conversation, and ask “Read this saved review and explain my biggest mistakes.”
4. The private Site tool `read_saved_review` accepts the JSON text as `review`. The local tool `openshark_saved_review` also accepts a game ID from your configured library. Both return a page of moves. Follow `nextOffset` until it is null.

Each move includes its position, player color, SAN and UCI, grade, coaching, and legal engine lines. Before and after scores are from the mover’s perspective. Centipawns and mate distances are labeled separately. Loss is the change in estimated win probability. The summary contains both players’ accuracy and grade counts. These are reconstructed from saved analysis, not a new engine search. The saved depth preset is included when available.

Saved-review exports are limited to 512 plies and 32,768 PGN characters. The separate fresh-engine review tool remains limited to 160 plies. No upload happens in OpenShark. Attaching a file to a chat shares its contents with that client. A hosted MCP cannot read browser storage or local files. Some clients cannot pass large file contents to tools reliably. For these, use the local MCP with a configured library and request the game by ID, or use a shorter supported review. The hosted tool accepts up to 750,000 JSON characters and returns at most 20 moves per page.
