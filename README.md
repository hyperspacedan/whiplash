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
docker compose up -d postgres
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
| `npm run e2e:deploy -w apps/web` | The deploy-stack suite: the ws-server Docker image with Postgres (needs Docker), or a real deployment |
| `npm run db:migrate -w apps/ws-server` | Run the migrations against `DATABASE_URL` by hand (after `npm run build`) |
| `npm run db:generate -w apps/ws-server` | Generate a Drizzle migration after a schema change |

## Environment variables

Copy `.env.example` as a reference. Every variable is optional.

| Variable | Read by | Meaning |
|---|---|---|
| `WS_URL` | web | The sync server the browser connects to (`ws://` or `wss://`). Default `ws://localhost:1234`. Read at request time, so one build works against any server. An invalid value falls back to the default. |
| `WS_SERVER_SLEEPS` | web | `true` when the sync server sleeps when idle (Render's free plan): the board says it is waking the server instead of Offline, and the landing page pre-warms it. |
| `WS_PORT` | ws-server | Port the sync server listens on. Wins over `PORT`; default `1234`. |
| `PORT` | ws-server | Used when `WS_PORT` is unset. Render sets it. |
| `ALLOWED_ORIGINS` | ws-server | Comma-separated origins allowed to connect, e.g. `https://<your-project>.vercel.app`. Each entry is normalised to what browsers send (a trailing slash, path or quotes are ignored); non-URL entries are dropped and logged, and the parsed list is logged at startup. Others are closed with code 4403. Unset allows all: set it in production. |
| `TRUSTED_IP_HEADER` | both | Header carrying the real client IP for rate limits. Beats platform detection (`true-client-ip` on Render, `x-real-ip` on Vercel). Only name a header your proxy overwrites. |
| `WS_LOG_UPGRADES` | ws-server | Set to `1` to log one line per WebSocket upgrade (room and whether the origin is allowed; never the client address). A deploy diagnostic for "connected but never syncs". |
| `WS_MAX_*`, `WS_MSG_*`, `WS_BYTE_*` | ws-server | Connection, room, rate and buffer limits. Defaults and names are in `.env.example`. |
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
- **Tour**: a short walkthrough opens on your first visit; replay it with the **?** button in the top bar.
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

`npm run e2e:deploy -w apps/web` (after `npm run build`, with Docker running) builds the ws-server
image and starts it with Postgres (`docker compose --profile deploy`, its own project, Postgres on
host port 55432), serves the web app on 3102 against it, checks two-peer sync, persistence across a
reload, `/health` and that a socket from another origin is closed with 4403, then removes the
stack. CI runs it as its own job.

To run the store tests against Postgres as well, set `DATABASE_URL` for `npm test`. CI does this
with a `postgres:17` service (see `.github/workflows/ci.yml`).

## Deploy your own

Everything runs on free plans: the web app on **Vercel** (Hobby), the sync server on a **Render**
free web service (Docker), and Postgres on **Neon** (free). No AI key is needed: the hosted critic
uses the rules engine, and visitors can bring their own key. Do the steps in this order, because
each one needs a URL from the one before.

1. **Neon.** Create a project, then copy its **direct** connection string (not the pooled one,
   whose host contains `-pooler`). It must include `sslmode=require` (Neon's strings do by default). The server creates its
   table on first start; to run the migrations by hand instead, build and run
   `DATABASE_URL=<url> npm run db:migrate -w apps/ws-server`.
2. **Render.** Click
   [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/hyperspacedan/whiplash)
   (from a fork, use the same link with your fork's URL after `repo=`). The Blueprint
   (`render.yaml`) creates one free Docker web service from `apps/ws-server/Dockerfile` and asks for:
   - `DATABASE_URL`: the Neon URL from step 1.
   - `ALLOWED_ORIGINS`: your Vercel URL, such as `https://<project>.vercel.app`. You don't have it
     yet: enter a placeholder and change it after step 3.

   Note the service URL, `https://<service>.onrender.com`, and check that
   `https://<service>.onrender.com/health` answers `{"ok":true,"persistence":"postgres",...}`.
3. **Vercel.** Import the repo and set **Root Directory** to `apps/web` (Vercel detects Next.js and
   installs from the root lockfile; no `vercel.json` is needed). Environment variables:

   | Variable | Value |
   |---|---|
   | `WS_URL` | `wss://<service>.onrender.com` (no path) |
   | `WS_SERVER_SLEEPS` | `true` |
   | `CRITIC_DEFAULT_PROVIDER` | `rules` |

   Deploy, then put the Vercel URL into Render's `ALLOWED_ORIGINS`. To also accept a custom
   domain, list both, comma-separated. Preview deployments get other URLs and are refused unless
   you list them too.
4. **Smoke test.** From a clone, run the deploy-stack suite against the real URLs:

   ```sh
   E2E_BASE_URL=https://<project>.vercel.app E2E_WS_URL=wss://<service>.onrender.com \
     npm run e2e:deploy -w apps/web
   ```

   It starts nothing locally. It wakes the server, checks `/health`, syncs a board between two
   pages and reloads them, and checks that a socket from another origin is refused.

The free Render service sleeps after 15 minutes without traffic and takes about a minute to wake.
The board says "Waking the server — this can take up to a minute" meanwhile and stays editable;
edits sync once it is up. The landing page starts waking it as soon as someone opens it.

### Keeping it awake (optional)

Render has no setting for this. An external pinger (a cron job or uptime monitor) that requests
`https://<service>.onrender.com/health` every 10 minutes keeps it awake, but:

- One always-on service uses the whole free allowance of 750 instance hours per workspace per
  month, so nothing else in that workspace can run for the rest of the month.
- Render may suspend services with unusual traffic patterns.
- `/health` never touches the database, so pings don't keep Neon awake, but each real visit after
  5 idle minutes still waits a moment for Neon to resume.
- Forks inherit none of it: each deployment needs its own pinger.

Letting it sleep is the default this project is built for.

### Using a local model (Ollama) on the hosted site

A localhost provider (such as Ollama) is called straight from the visitor's browser. The prompt and
the model's answer never reach the Vercel or Render servers. For it to work on the hosted site:

- Start Ollama allowing the site's origin: `OLLAMA_ORIGINS=https://<project>.vercel.app ollama serve`
  (or `OLLAMA_ORIGINS=*` to allow any site).
- In the critic settings, pick the OpenAI-compatible provider and the **Ollama** preset (base URL
  `http://localhost:11434/v1`), then set your model name. No key is needed.
- Chrome may ask for permission to access devices on your local network: allow it.
- Use Chrome or Firefox. Safari may block an https page from calling `http://localhost`.

## More

- [DECISIONS.md](DECISIONS.md): the suboptimal choices made along the way, and why.
- [LICENSE](LICENSE): MIT.
