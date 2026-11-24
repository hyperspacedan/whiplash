# Phase 4: Persistence & polish (design addendum)

Addendum to `2026-11-20-whiplash-design.md` (§4.3, §5.10–§5.12, §5.13). The main design is
still the source of truth; this document settles what it leaves open for Phase 4 and folds in
the requirements carried over from the Phase 2 and Phase 3 final reviews.

## 1. Intent

Boards must outlive the sync server. Today a ws-server restart, or a room idling out after
10 minutes, erases the board for everyone. After Phase 4, a board lives at a shareable
`/board/<id>` URL, survives restarts, and the repo is presentable to a cloner: a landing
page, a full README, an MIT license and CI.

Success is the main design's Phase 4 E2E: create a board, edit it, wait for the save,
restart the ws-server, reload, and the board is identical. This must also pass in CI against
a real Postgres.

**Non-goals:** an update log or history (design §4.3 B was rejected), auth or board
ownership, listing or deleting boards, deploy hardening (Phase 5).
**Anti-goals:** a load failure that makes the server save an empty doc over a real board;
a cloner who needs Docker or a database just to run `npm run dev` or the tests.

## 2. Approaches: where Postgres comes from locally

- A. Docker Compose Postgres everywhere (what the main design says). It's the real database
  in every environment, but every cloner needs Docker running before dev or tests work.
- **B. PGlite by default, real Postgres when `DATABASE_URL` is set (chosen).** PGlite is
  Postgres compiled to WASM, running inside the ws-server process and saving to a local
  data directory. Drizzle supports both drivers with one schema and one set of migrations.
  Cloning needs no setup. CI runs the same tests against a real Postgres service container.
  Cost: two drivers that must behave the same, covered by running the store's contract
  tests against both.
- C. A fake in-memory store in tests and Postgres only in CI. Rejected: the restart test
  would never touch a real database locally.

*The user picked B* ("if B seems more efficient and leading to the same desired goal, then
go ahead"). `docker-compose.yml` with Postgres is still shipped, for anyone who wants to
point `DATABASE_URL` at a real server locally (design §5.1).

## 3. Decided design

### 3.1 Storage (`apps/ws-server/src/persistence/`)
- Drizzle schema exactly as design §5.10:
  `boards(room_id text primary key, state bytea not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now())`.
  Migrations are generated with drizzle-kit and checked in under `apps/ws-server/drizzle/`.
- A small `BoardStore` interface isolates the server from Drizzle:
  `load(roomId) → Uint8Array | null`, `save(roomId, state) → void` (upsert; it sets
  `updated_at`), and `close()`.
  Two factories implement it:
  - `DATABASE_URL` set → node-postgres (`pg`) pool;
  - unset → PGlite at `WHIPLASH_DATA_DIR` (default `apps/ws-server/.data/pglite`, git-ignored).
  An in-memory test double implements the same interface for unit tests.
- Migrations run at ws-server startup (`migrate()`) before it listens. *My call:* this is
  one less step for cloners, and Phase 5's "migrations run on deploy" is satisfied by
  startup.
- **Degraded mode** (design §5.10): if the store can't be opened or migrated, the server
  logs one loud line (`PERSISTENCE DISABLED: …`, with no credentials in it) and runs fully
  in memory. No room is ever saved in this mode.
- Credentials never reach logs: any error message is scrubbed of `DATABASE_URL` and its
  userinfo before it is logged.
- Version pins (each at least two weeks old): `drizzle-orm@0.45.4`, `drizzle-kit@0.31.11`,
  `@electric-sql/pglite@0.5.16`, `pg@^8`.

### 3.2 Room lifecycle with persistence
- **Load gate.** `RoomRegistry.get(id)` stays synchronous, but a new room starts in the
  `loading` state and runs `store.load(id)`. Until the load settles, each connection's
  incoming messages are queued in order. Sync step 1 and the awareness snapshot are not
  sent yet either. When the load settles, the snapshot is applied with a
  `PERSISTENCE_ORIGIN`, then the server sends sync step 1 to every waiting connection
  and drains their queues in arrival order.
- **Load timeout:** a load that hasn't settled within **`LOAD_TIMEOUT_MS = 5 s`** counts as
  a failure (and the `pg` pool gets `connectionTimeoutMillis` of the same order, so a hung
  database can't wedge the gate). Each load carries a generation token; a result that
  arrives after its timeout, or after the room has been reset, is discarded and can never
  overwrite live state. Each connection's pre-load queue is bounded (**256 messages**);
  overflowing it closes that connection with the retryable code below.
- **Load failure or timeout for one room** *(my call, from the builder check)*: clients are
  never shown an empty stand-in for a board that may exist. The server logs the failure,
  closes every waiting connection with **`1013` "try again later"** (retryable, so
  y-websocket reconnects with its own backoff and the badge shows Reconnecting), and
  removes the room from the registry so the next connection starts a fresh load. Nothing is
  ever saved for a room whose load did not succeed, so a transient read error can't
  overwrite a real board. *Why not "sync in memory":* an empty board that silently never
  saves looks exactly like data loss to the person editing it.
- **A corrupt row** (`Y.applyUpdate` throws): permanent, so retrying won't help. The row is
  left untouched for inspection, the server logs loudly, and the room runs in memory as
  `unpersisted` (never saved). *Accepted limitation, logged in DECISIONS.md:* clients get
  no notice, so edits in that room are not saved; a corrupt row needs an operator and is
  not expected outside of manual DB edits.
- **Degraded mode is different** (design §5.10, the store can't be opened at startup):
  every room runs in memory from the start, explicitly, with the loud startup log. That is
  the spec's "demo stays usable" case, where there is no stored board to lose.
- **Dirty tracking and debounce.** Any `Room.doc` `update` whose origin is not
  `PERSISTENCE_ORIGIN` marks the room dirty. A save is scheduled **10 s** after the last
  change, and at most **30 s** after the first unsaved change (design §5.10). A save
  writes `Y.encodeStateAsUpdate(doc)`. Saves for one room never overlap: a change that
  arrives during a save re-marks the room dirty, and the next save is scheduled after the
  current one resolves.
- **Save failure** *(my call, from the builder check)*: log it, keep the room dirty, and
  schedule its own retry with exponential backoff (2 s doubling to a 60 s cap), whether or
  not anyone edits again; a new edit doesn't shorten a pending backoff. This applies to live
  and dropping rooms alike; a dropping room is not removed while dirty, and retries until
  shutdown's flush deadline.
- **Last client leaves** (`release`): flush immediately (cancel the debounce, then save if
  dirty). The idle drop timer still runs (`ROOM_IDLE_MS`). The room is removed from the
  registry only after its idle timer fires **and** any in-flight flush has resolved, and
  it is re-flushed at that point if it is still dirty. A rejoin during the flush reuses the
  same live room, so the server never loads a stale row while a newer copy is in memory.
- **Shutdown** (`server.close()`), in this order:
  1. stop accepting connections;
  2. drain connections (existing close grace);
  3. `rooms.flushAll()`, bounded by a **10 s** flush deadline (`SHUTDOWN_FLUSH_MS`);
  4. `rooms.destroy()`;
  5. `store.close()`.

  It logs how many rooms were flushed and how many missed the deadline.
  - In `index.ts`, a second SIGINT/SIGTERM no longer `exit(1)`s straight away. It skips
    the remaining close grace (terminating sockets), but the flush still runs to its
    deadline. A third signal exits immediately.
- The 503 upgrade-during-shutdown path writes its response and then calls
  `socket.destroySoon()`, so the response actually reaches the client.

### 3.3 Room size cap
- A persisted doc makes the 5 MiB `maxPayload` real: a doc larger than that can never be
  synced again, because a client's full-state sync step 2 is a single frame.
- Cap: **`MAX_ROOM_BYTES = 4 MiB`** of encoded state, leaving headroom under 5 MiB.
- The room tracks an approximate size: the encoded size at load or after the last save,
  plus the sum of applied update lengths since then. When that estimate passes the cap,
  the server re-encodes to get the exact size.
- An incoming sync/update message that would push the exact size past the cap is **not
  applied**. The sender is closed with **`4413` "room too large"**.
- 4413 is in the 4400–4499 no-reconnect range of the client's `shouldReconnect`, so the
  client shows Offline. The client also maps 4413 to a toast: "This board is too large to
  sync (limit 4 MiB). Export it, trim it, and import it into a new board." (Changed in final
  review: the client is already Offline when the toast shows, so content can't be removed in
  place.)
- The approximation only decides when to measure exactly; it never decides whether to
  reject.

### 3.4 Routes (`apps/web`)
- `/` becomes the landing page (design §5.11): a one-line pitch, a **New board** button
  that goes to `/board/<nanoid(10)>`, a short feature list and a GitHub link
  (`https://github.com/24f2000058/whiplash`). It uses the existing tokens, IBM Plex and
  Tailwind. *My call:* the look follows the editor's restrained style. It is not a
  marketing page.
- `/board/[roomId]` renders the editor. It does what `page.tsx` does today
  (`await connection()`, `WS_URL`, critic server default), with `roomId` taken from the
  route params. An invalid id calls `notFound()`, and a 404 page carries a "New board"
  link.
- A legacy `/?room=<id>` with a valid id redirects to `/board/<id>`, so links shared in
  Phase 2 keep working. *My call.*
- `BoardClient` loses its search-param redirect and takes `roomId` as a prop.
- The top bar's copy-link copies the `/board/<id>` URL.
- Before the routing change, a `useBoardDoc` lifecycle unit test pins its behaviour:
  - it creates one doc and provider per key;
  - it destroys them on unmount and on a key change;
  - a malformed URL leads to offline.

### 3.5 Import confirm
- When another person is present in awareness, Import JSON shows a confirm step before
  replacing the board: "This replaces the board for everyone here (N other people).
  Import anyway?" with Import / Cancel. The other people are awareness states other than
  your own that have a user.
- With nobody else present, Import runs immediately, as now.
- The confirm uses the existing dialog primitives. A peer leaving while the confirm is open
  doesn't cancel it.

### 3.6 Critiques
- The `critiques` Y.Map is part of the doc, so it is persisted automatically. Reconcile
  already prunes it to 200 entries. A unit test checks that a room's critiques survive a
  save/load round trip through the store.

### 3.7 README, license, CI, config
- **README:**
  - what it is and a screenshot/GIF placeholder;
  - quick start (no Docker needed; optional `docker compose up` plus `DATABASE_URL`);
  - scripts;
  - every env var from design §5.15, plus `DATABASE_URL` and `WHIPLASH_DATA_DIR`;
  - architecture, with a Mermaid diagram of browser ⇄ ws-server CRDT sync and the
    persistence flow (load gate, debounce, flush on leave/shutdown);
  - the critic and its providers;
  - testing;
  - a link to DECISIONS.md;
  - license.
- **LICENSE:** MIT, "Copyright (c) 2026 Danny Thomas" (the user's choice).
- **Area selection:** no new mode. Shift + drag already box-selects (React Flow's default,
  nodes fully inside the box), and the user confirmed that covers it. The README's usage
  section lists it with the other canvas gestures (pan, zoom, connect, undo/redo).
- **CI** (`.github/workflows/ci.yml`):
  - triggers: push to main and pull requests;
  - Node from `.nvmrc`;
  - steps: `npm ci` → lint → typecheck → unit → build →
    `npx playwright install --with-deps chromium` → e2e;
  - a `postgres:17` service, with `DATABASE_URL` set for the e2e and the store contract
    tests;
  - no AI keys (`CRITIC_PROVIDER=mock` is already in the Playwright config).
- `.env.example` gains `DATABASE_URL` (commented, with the compose URL) and
  `WHIPLASH_DATA_DIR`.
- `docker-compose.yml` runs `postgres:17` with a named volume and the dev credentials
  shown in `.env.example`.

### 3.8 Tests
- **ws-server unit:**
  - debounce (10 s idle / 30 s max wait) and no overlapping saves, with fake timers;
  - the load gate queues messages and sync step 1 until the load resolves;
  - a load failure or timeout closes waiting connections with 1013, removes the room, and
    never saves; a late load result is discarded; the pre-load queue bound closes 1013;
  - a corrupt row leaves the room unpersisted and the row untouched;
  - a failed save retries on its own with backoff;
  - flush on release; rejoin during flush reuses the room;
  - drop waits for the flush;
  - `flushAll` with a deadline;
  - the size cap closes 4413 and doesn't apply the update;
  - credential scrubbing in logs;
  - the store contract suite runs against PGlite (a temp dir) always, and against
    Postgres when `DATABASE_URL` is set.
- **Web unit:**
  - `useBoardDoc` lifecycle;
  - room-path helpers;
  - the import-confirm peer count;
  - the 4413 toast mapping.
- **E2E:**
  1. **Restart persistence** (design §5.12): the spec starts and stops its own ws-server
     process (a compiled `dist/index.js` on port 1335, with a temp `WHIPLASH_DATA_DIR`, or
     `DATABASE_URL` in CI). A second web server entry in the Playwright config (port 3101,
     `WS_URL=ws://localhost:1335`) serves it. The test:
     - creates a board via the landing page;
     - adds, renames and connects nodes, and runs critique with the mock;
     - waits for the save: the spawned server runs with short env overrides
       (`WS_SAVE_DEBOUNCE_MS=500`, `WS_SAVE_MAX_WAIT_MS=2000`) and logs one line per save
       (`saved room <id> (<n> bytes)`), which the test waits for on stdout;
     - stops the server with SIGTERM and asserts its shutdown log says `flushed 0`, which
       proves the debounced save had already persisted everything (not the shutdown flush).
       SIGTERM rather than SIGKILL, so the test doesn't depend on PGlite crash recovery.
       It then restarts the server;
     - reloads, and the exported topology plus the critique panel are identical.
  2. **Mid-session reconnect:** with the page open, restart the server, make an edit while
     it's offline, and the status goes connected → offline/reconnecting → connected. The
     offline edit then appears in a second, freshly loaded context.
  3. Landing → New board → `/board/<id>`; a legacy `/?room=x` redirects; an invalid id
     gets a 404.
  4. The import confirm appears with two contexts and not with one.
  - The existing specs move from `/?room=` to `/board/` URLs.
  - *My call (builder check):* PGlite is single-process, so no two servers may share a data
    dir. The existing 1334 e2e server gets its own fresh temp `WHIPLASH_DATA_DIR` per run
    (and never `DATABASE_URL`), so it can't collide with `npm run dev`'s default directory.
    The two restart-based specs share port 1335 and run serially. The ws-server also takes
    an exclusive lock file in the PGlite dir and refuses to start (clear error) if another
    process holds it.
  - A legacy `/?room=` with an invalid id goes to the landing page.

## 4. Left to the builder
- Module boundaries inside `persistence/` and how the load gate stores queued messages.
- The exact test-only override knobs (debounce durations, idle), as long as they are
  server options and env-only for the e2e.
- Landing copy and layout within §3.4.
- The backoff shape for a failing save.
