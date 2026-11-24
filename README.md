# Whiplash

A real-time architecture canvas. Sketch a system (gateways, services, queues, databases) as a
diagram that several people edit at once, with live cursors. A rules engine and an optional AI
critic review the design and offer one-click fixes. Boards are saved, so they survive a restart.

Built with Next.js, React Flow, Yjs and a small Node WebSocket server.

> Screenshot or GIF: _placeholder, add one here._

No account, no API key and no Docker are needed to run it.

## Quick start

Requires Node 24 or newer (`.nvmrc` pins 24).

```sh
npm install
npm run dev
```

Open http://localhost:3000, click **New board**, and share the `/board/<id>` URL. A second window on
the same URL sees edits and cursors live. Boards are saved to an embedded PGlite database under
`apps/ws-server/.data/pglite` (git-ignored), so they are still there after you restart.

`npm run dev` starts the web app on port 3000 and the sync server on `ws://localhost:1234`.

### Optional: Postgres

PGlite is the default. To use Postgres instead, start the bundled one and point the server at it:

```sh
docker compose up -d
DATABASE_URL=postgres://whiplash:whiplash@localhost:5432/whiplash npm run dev
```

The server creates its table on start. Unset `DATABASE_URL` to go back to PGlite.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Web (3000) and sync server (1234) with reload |
| `npm run build` | Production build of both apps |
| `npm run typecheck` | `tsc` in both apps |
| `npm run lint` | ESLint in both apps |
| `npm test` | Unit tests (Vitest) in both apps |
| `npm run e2e` | Playwright tests against the production build (run `npm run build` first) |
| `npm run db:generate -w apps/ws-server` | Generate a Drizzle migration after a schema change |

## Environment variables

Copy `.env.example` as a reference. Every variable is optional.

| Variable | Read by | Meaning |
|---|---|---|
| `WS_URL` | web | The sync server the browser connects to (`ws://` or `wss://`). Default `ws://localhost:1234`. Read at request time, so one build works against any server. An invalid value falls back to the default. |
| `WS_PORT` | ws-server | Port the sync server listens on. Default `1234`. |
| `DATABASE_URL` | ws-server | Postgres connection string. Empty or unset means embedded PGlite. |
| `WHIPLASH_DATA_DIR` | ws-server | PGlite data directory. Leave unset for the default (`apps/ws-server/.data/pglite`); to move it, set an absolute path, because a relative one resolves against the cwd (`apps/ws-server` under npm). |
| `ANTHROPIC_API_KEY` | web | Key for the server's default Anthropic critic. |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL` | web | Key and base URL for an OpenAI-compatible default critic. |
| `CRITIC_DEFAULT_PROVIDER` | web | `anthropic`, `openai` or `rules`. Default `rules`. |
| `CRITIC_DEFAULT_MODEL` | web | Model name. Optional for `anthropic` (default `claude-opus-5-5`), required for `openai`. |
| `CRITIC_PROVIDER` | web | `mock` swaps every provider for a deterministic mock. Tests only. |
| `CRITIC_MOCK_DELAY_MS` | web | Mock response delay. Tests only. |
| `WS_SAVE_DEBOUNCE_MS`, `WS_SAVE_MAX_WAIT_MS` | ws-server | Override the save timing (10 s and 30 s). Tests only. |

Keys stay on the server. Only the provider name and model reach the browser, and no key or
database URL is ever logged.

## Using the canvas

- **Add**: drag a component from the palette onto the canvas.
- **Pan**: drag the empty canvas.
- **Zoom**: mouse wheel or trackpad pinch, or the controls at the bottom left.
- **Box-select**: hold **Shift** and drag. Nodes fully inside the box are selected.
- **Connect**: drag from a node's handle to another node.
- **Delete**: select, then press Delete or Backspace.
- **Undo / redo**: Ctrl+Z (Cmd+Z on macOS) to undo; Ctrl+Shift+Z or Ctrl+Y to redo. Undo only reverts your own changes.
- **Export / import**: **Export JSON** and **Import JSON** in the top bar. Importing replaces the board, and asks first when other people are in it.

## Architecture

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as ws-server
    participant D as Store (PGlite or Postgres)

    B->>S: connect to /board/id room
    S->>D: load the saved snapshot
    Note over B,S: Load gate: messages queue (max 256) until the load ends.<br/>A failure, timeout (5 s) or overflow closes with 1013.
    D-->>S: snapshot
    S-->>B: sync step 1 and 2 (CRDT state exchange)
    loop while people edit
        B->>S: Yjs update, awareness (cursors)
        S-->>B: broadcast to the other clients
        S->>S: mark room dirty, restart the 10 s debounce
    end
    S->>D: save snapshot (10 s after the last change, 30 s at most)
    Note over S,D: A failed save retries with backoff, 2 s up to 60 s.
    B--xS: last client leaves
    S->>D: flush now
    Note over S,D: SIGTERM: stop accepting, drain, flush all rooms (10 s deadline), close the store.
```

- **All diagram state lives in a Yjs document** (`Y.Map` for nodes and edges, the awareness protocol
  for live cursors). The ws-server relays updates and holds one document per room; the browser
  never keeps nodes or edges in React state.
- **Persistence** stores one row per board: the encoded Yjs state. Boards are capped at 4 MiB.
  Once a board is at the cap, every editor's next edit that grows it is refused: that editor
  goes Offline with a toast. Export the board, trim it, and import it into a new board.
- **Rooms** are the board id in `/board/<id>`. Ids match `^[A-Za-z0-9_-]{1,64}$`.

Layout: `apps/web` (Next.js app and critic API) and `apps/ws-server` (WebSocket server and store).

## The critic

A deterministic rules engine runs in every browser against the shared document and flags
problems such as single points of failure, unbounded traffic, cycles, over-capacity nodes and
missing observability. Findings come with a one-click fix where one exists. With a provider
configured, **Run critique** in the top bar also asks an AI for further issues. The AI can only
propose changes from a closed set of patches, which are validated twice before they apply.

Providers:

- **rules**: no AI at all. The default, and what you get with no keys.
- **anthropic**: set `CRITIC_DEFAULT_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`.
- **openai**: any OpenAI-compatible endpoint. Set `CRITIC_DEFAULT_PROVIDER=openai`, `OPENAI_API_KEY`,
  `OPENAI_BASE_URL` and `CRITIC_DEFAULT_MODEL`.
- **your own key**: in the settings dialog, a visitor can supply a key, kept in their browser's local
  storage. A localhost provider (such as Ollama) is called straight from the browser.

## Testing

```sh
npm test                       # unit tests
npm run build && npm run e2e   # Playwright against the production build
```

The e2e suite uses the mock critic and a throwaway PGlite directory, so it needs no keys and never
touches your dev data. It uses web ports 3100 and 3101 and sync ports 1334 and 1335. It needs a
Chromium browser for Playwright; if you have none, install one with `npx playwright install chromium`.

To run the store tests against Postgres as well, set `DATABASE_URL` for `npm test`. CI does this
with a `postgres:17` service (see `.github/workflows/ci.yml`).

## More

- [DECISIONS.md](DECISIONS.md): the suboptimal choices made along the way, and why.
- [LICENSE](LICENSE): MIT.
