# Phase 4: Persistence & Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Boards survive ws-server restarts (snapshot per room in Postgres, or PGlite when
no `DATABASE_URL` is set). Boards live at `/board/<id>` behind a landing page. The repo
ships a README, an MIT LICENSE and CI.

**Architecture:**
- A `BoardStore` interface in `apps/ws-server/src/persistence/` hides Drizzle. It has two
  backends: node-postgres when `DATABASE_URL` is set, PGlite otherwise.
- `Room` gains a load gate (messages are queued until the snapshot loads) and a save
  scheduler (10 s debounce with a 30 s max wait, flush on leave and at shutdown, and
  self-retrying backoff).
- The web app moves the editor to `app/board/[roomId]/page.tsx` and adds a landing page.

**Tech Stack:** Node 24, ws 8, yjs 13, y-protocols, drizzle-orm 0.45.4,
drizzle-kit 0.31.11, @electric-sql/pglite 0.5.16, pg 8, Next.js 16, React 19, Vitest,
Playwright, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-11-24-phase-4-persistence-design.md`, an addendum
to `docs/superpowers/specs/2026-11-20-whiplash-design.md` (§4.3, §5.10–§5.13). Read both.

## Global Constraints

- **Table:** `boards(room_id text primary key, state bytea not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now())`. Drizzle migrations are checked in under `apps/ws-server/drizzle/`.
- **Saves:** a debounced save fires **10 s** after the last change, with a **max wait of 30 s**. A save writes `Y.encodeStateAsUpdate(doc)` as an upsert that sets `updated_at`.
- **Load:**
  - `LOAD_TIMEOUT_MS = 5000`;
  - the pre-load queue is bounded at **256 messages** per connection;
  - a load failure, timeout or queue overflow closes with **`1013` "try again later"**.
- **Save retries:** exponential backoff of **2 s doubling to a 60 s cap**. Retries run on their own, and a new edit doesn't shorten a pending backoff.
- **Shutdown:** the flush deadline is `SHUTDOWN_FLUSH_MS = 10000`. The order is: stop accepting → drain connections → `flushAll` → `rooms.destroy()` → `store.close()`.
- **Size cap:** `MAX_ROOM_BYTES = 4 * 1024 * 1024`. Exceeding it closes with **`4413` "room too large"**. Client toast: "This board is too large to sync (limit 4 MiB). Export it, trim it, and import it into a new board." (Changed in final review; was "Export it and remove some content.")
- **Env vars:**
  - `DATABASE_URL` (Postgres, optional);
  - `WHIPLASH_DATA_DIR` (PGlite dir; default `apps/ws-server/.data/pglite`, git-ignored);
  - test-only overrides: `WS_SAVE_DEBOUNCE_MS`, `WS_SAVE_MAX_WAIT_MS`.
- **Logs:**
  - degraded mode: `PERSISTENCE DISABLED: <reason>`;
  - one line per save: `saved room <id> (<n> bytes)`;
  - no log line ever contains `DATABASE_URL` or its userinfo.
- **Origins:** the snapshot is applied with `PERSISTENCE_ORIGIN`. Updates with that origin never mark a room dirty.
- **Unsaved rooms:** a room whose load failed, timed out or hit a corrupt row is never saved.
- **Routes:**
  - `/` is the landing page; **New board** → `/board/<nanoid(10)>`;
  - `/board/[roomId]` is the editor, and an invalid id → `notFound()`;
  - legacy `/?room=<valid>` → `/board/<id>`, `/?room=<invalid>` → `/`;
  - GitHub link: `https://github.com/24f2000058/whiplash`.
- **Import confirm:** shown only when other people are present. Copy: "This replaces the board for everyone here (N other people). Import anyway?" with buttons **Import** / **Cancel** ("1 other person" in the singular).
- **LICENSE:** MIT, "Copyright (c) 2026 Danny Thomas".
- **Conventions from earlier phases:**
  - all diagram state lives in the Y.Doc;
  - keys and secrets never reach logs, URLs or responses;
  - every suboptimal choice is logged in `DECISIONS.md`;
  - never run `playwright install` locally (CI may);
  - subagent commits carry their own model's Co-Authored-By line.
- **Phase gate:** `npm run typecheck && npm run lint && npm test && npm run build && npm run e2e` must all be green.

## Review Focus

1. **SIGTERM while a save is in flight:** `flushAll` waits for the in-flight save, then saves whatever changed during it. Nothing is lost and nothing overlaps. (Task 3)
2. **One failing room:** a room whose saves keep failing doesn't delay or block saves of other rooms, or the shutdown deadline. (Task 3)
3. **A stale PGlite lock:** a lock left by a crashed or killed process (pid no longer alive) is taken over, so the dev server restarts cleanly after a crash. A live holder is refused with a clear error. (Task 1)
4. **A board near the cap:** a ~3 MiB board saves, loads and syncs normally. Only the update that crosses 4 MiB is refused. (Task 4)
5. **Offline edits after a restart:** a client that edited while offline reconnects to a restarted server that loaded the snapshot. The two merge without duplicating nodes. (Task 7)

---

## File Structure

`apps/ws-server/`:
- `drizzle.config.ts` — drizzle-kit config (pg dialect, schema path, out `./drizzle`).
- `drizzle/` — generated SQL migrations (checked in).
- `src/persistence/schema.ts` — the `boards` table.
- `src/persistence/store.ts` — `BoardStore` interface, `openStore()`, the backends, `MemoryStore`.
- `src/persistence/lock.ts` — exclusive PGlite data-dir lock.
- `src/persistence/redact.ts` — `redactSecrets()` for log lines.
- `src/persistence/saver.ts` — `RoomSaver`: per-room debounce, backoff and flush state machine.
- `src/rooms.ts` — `Room` load gate and size tracking; `RoomRegistry` persistence-aware drop and `flushAll`.
- `src/server.ts` — wiring: gate, size cap, shutdown order, `destroySoon`.
- `src/index.ts` — env parsing, `openStore`, signals.

`apps/web/`:
- `src/app/page.tsx` — the landing page, plus the legacy `?room=` redirect.
- `src/app/board/[roomId]/page.tsx` — the editor route.
- `src/app/not-found.tsx` — the 404 page with a New board link.
- `src/components/editor/BoardClient.tsx` — takes `roomId` as a prop.
- `src/sync/useBoardDoc.ts` — surfaces 4413 to a toast.
- `src/components/topbar/ImportConfirm.tsx` — the import confirm dialog.

Repo root: `README.md`, `LICENSE`, `.github/workflows/ci.yml`, `docker-compose.yml`, `.env.example`, `.gitignore`, `DECISIONS.md`.

---

### Task 1: BoardStore (Drizzle schema, PGlite + Postgres backends, lock, redaction)

**Files:**
- Modify: `apps/ws-server/package.json`.
  - Dependencies: `drizzle-orm@0.45.4`, `@electric-sql/pglite@0.5.16`, `pg@^8`.
  - devDependencies: `drizzle-kit@0.31.11`, `@types/pg`.
  - Script: `"db:generate": "drizzle-kit generate"`.
- Create: `apps/ws-server/drizzle.config.ts`, `apps/ws-server/drizzle/*` (generated), `src/persistence/{schema,store,lock,redact}.ts`.
- Modify: `.gitignore` (add `apps/ws-server/.data/`).
- Test: `src/persistence/store.test.ts`, `src/persistence/lock.test.ts`, `src/persistence/redact.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  export interface BoardStore {
    load(roomId: string): Promise<Uint8Array | null>;
    save(roomId: string, state: Uint8Array): Promise<void>; // upsert, sets updated_at
    close(): Promise<void>;
  }
  export type OpenStoreResult =
    | { ok: true; store: BoardStore; kind: "postgres" | "pglite" }
    | { ok: false; reason: string }; // reason already redacted
  export function openStore(env: { DATABASE_URL?: string; WHIPLASH_DATA_DIR?: string }): Promise<OpenStoreResult>;
  export class MemoryStore implements BoardStore { rows: Map<string, Uint8Array>; failLoad?: Error; failSave?: Error; loadDelayMs?: number; /* test double */ }
  export function acquireDirLock(dir: string): { release(): void }; // throws DirLockedError if a live pid holds it
  export function redactSecrets(text: string, secrets: (string | undefined)[]): string;
  ```
- `openStore` runs `migrate()` (migrations folder resolved from `import.meta.url` → `../../drizzle` from both `src/` and `dist/`). It creates the PGlite dir recursively, acquires the lock, and sets the pg pool's `connectionTimeoutMillis: 5000`. It never throws: failures return `{ ok: false }`.

- [ ] **Step 1: Write the failing tests.** `store.test.ts` runs one contract suite through `describe.each`: `["pglite", tmp dir]` always, and `["postgres", process.env.DATABASE_URL]` only when that env var is set (otherwise `describe.skip`). Cases:
  - `load` of an unknown room → `null`;
  - `save` then `load` returns equal bytes;
  - a second `save` overwrites, and `updated_at` advances while `created_at` is unchanged (query via the db handle the backend exposes for tests);
  - a 3 MiB state round-trips;
  - after `close()` and a reopen on the same dir/URL, the data is still there;
  - **critiques round trip:** a Y.Doc with nodes plus a `critiques` map entry, saved as `Y.encodeStateAsUpdate` and applied to a fresh doc, has equal `toJSON()`;
  - `openStore({ DATABASE_URL: "postgres://u:secretpw@127.0.0.1:1/x" })` → `{ ok: false }`, the reason doesn't contain `secretpw`, and it resolves within 10 s.

  `lock.test.ts`:
  - a second acquire in the same dir throws `DirLockedError`;
  - after `release()` an acquire succeeds;
  - a lock file holding a dead pid (write `999999`) is taken over.

  `redact.test.ts`:
  - the full URL, the password and `user:pass@` userinfo are all replaced by `***`;
  - `undefined` secrets are ignored.
- [ ] **Step 2: Run and see them fail.** `npm test -w apps/ws-server -- persistence` → FAIL (modules missing).
- [ ] **Step 3: Implement.**
  - Schema: use pg-core's `bytea` if this drizzle version exports one, otherwise a `customType<{ data: Uint8Array; driverData: Buffer }>`. Log which in DECISIONS.
  - Generate the migration with `npm run db:generate -w apps/ws-server` and commit the output.
  - PGlite returns `Uint8Array` and pg returns `Buffer`. Normalize to a plain `Uint8Array`.
  - Lock file: `<dir>/whiplash.lock`, created with `fs.openSync(path, "wx")` and holding the pid. On `EEXIST`, read the pid; if `process.kill(pid, 0)` throws `ESRCH`, replace the file, otherwise throw.
- [ ] **Step 4: Run and see them pass.** `npm test -w apps/ws-server && npm run typecheck -w apps/ws-server && npm run lint -w apps/ws-server` → PASS.
- [ ] **Step 5: Commit.** `feat(ws-server): BoardStore with PGlite and Postgres backends`

### Task 2: Room load gate

**Files:**
- Modify: `apps/ws-server/src/rooms.ts`, `apps/ws-server/src/server.ts`.
- Test: `apps/ws-server/src/load-gate.test.ts`.

**Interfaces:**
- Consumes: `BoardStore` and `MemoryStore` (Task 1).
- Produces:
  ```ts
  export const PERSISTENCE_ORIGIN: unique symbol; // rooms.ts
  export const LOAD_TIMEOUT_MS = 5000;
  export const MAX_QUEUED_MESSAGES = 256;
  export const CLOSE_TRY_AGAIN = 1013; // server.ts
  type RoomState = "loading" | "ready" | "unpersisted"; // "unpersisted" = corrupt row or no store
  class Room { state: RoomState; readonly persisted: boolean /* ready && store present */; whenSettled(): Promise<"ready" | "unpersisted" | "failed">; }
  new RoomRegistry({ idleMs?, store?: BoardStore | null, loadTimeoutMs?, log? });
  createWsServer({ ..., store?: BoardStore | null, loadTimeoutMs? });
  ```
- With `store` absent or null (degraded mode, and every existing test), a room is `unpersisted` and synchronously usable. The existing `server.test.ts` passes unchanged.

- [ ] **Step 1: Write the failing tests** in `load-gate.test.ts`. Use real `createWsServer` + `WebsocketProvider` clients, as in `server.test.ts`. Cases:
  1. **A stored row loads into the first client:** with `MemoryStore` `loadDelayMs: 200`, a client syncs and sees the stored node.
  2. **Nothing is lost while loading:** with a delayed load, a client that sends an update before the load resolves still ends up with the stored node **and** its own edit, and a second client sees both.
  3. **No sync step 1 before the load resolves:** a raw `ws` socket receives no message during the delay.
  4. **Load failure:** with `failLoad`, the socket closes with `1013`, `rooms.size` is back to 0, and a later connection (with `failLoad` cleared) loads the row.
  5. **Timeout:** with `loadTimeoutMs: 100` and `loadDelayMs: 500`, the socket closes 1013. The late result is discarded: the room doc created by the next connection doesn't contain a node that was added to `rows` between the two loads unless the second load read it.
  6. **Queue overflow:** a raw socket sends 257 messages during the delay and closes with 1013. Other connections in the room are unaffected.
  7. **Corrupt row** (`rows.set(id, new Uint8Array([1,2,3]))`): the client syncs an empty doc, the room state is `"unpersisted"`, and the row is untouched.
- [ ] **Step 2: Run and see them fail.** `npm test -w apps/ws-server -- load-gate` → FAIL.
- [ ] **Step 3: Implement.**
  - `Room` starts the load in its constructor when it has a store. A generation token is captured per load; a result whose token is stale is ignored.
  - `setupConnection` registers the connection at once (so `release` and awareness cleanup keep working). While the room is `loading`, it pushes incoming messages onto that connection's queue. On `ready`/`unpersisted` it sends sync step 1 plus the awareness snapshot, then drains the queue through `handleMessage` in order.
  - On failure it closes every waiting connection with `1013` and calls `registry.discard(room)`, which removes and destroys it.
- [ ] **Step 4: Run and see them pass.** `npm test -w apps/ws-server` → PASS, with all the old tests green.
- [ ] **Step 5: Commit.** `feat(ws-server): load gate queues messages until a room's snapshot loads`

### Task 3: Saving, flush on leave, drop after flush, shutdown

**Files:**
- Create: `apps/ws-server/src/persistence/saver.ts`.
- Modify: `apps/ws-server/src/rooms.ts`, `apps/ws-server/src/server.ts`, `apps/ws-server/src/index.ts`.
- Test: `apps/ws-server/src/persistence/saver.test.ts` (fake timers), `apps/ws-server/src/persist-lifecycle.test.ts` (real server).

**Interfaces:**
- Consumes: Task 1 store; Task 2 `Room`, `PERSISTENCE_ORIGIN`, `RoomRegistry` options.
- Produces:
  ```ts
  export const SAVE_DEBOUNCE_MS = 10_000, SAVE_MAX_WAIT_MS = 30_000, SAVE_RETRY_MIN_MS = 2_000, SAVE_RETRY_MAX_MS = 60_000, SHUTDOWN_FLUSH_MS = 10_000;
  export class RoomSaver {
    constructor(opts: { save: () => Promise<void>; debounceMs: number; maxWaitMs: number; log: (l: string) => void });
    markDirty(): void; get dirty(): boolean;
    flush(): Promise<boolean>; // resolves true when nothing is left unsaved; awaits an in-flight save first
    dispose(): void;
  }
  RoomRegistry.flushAll(deadlineMs: number): Promise<{ flushed: number; missed: number }>;
  createWsServer({ ..., saveDebounceMs?, saveMaxWaitMs?, shutdownFlushMs? }); WsServer.close({ fast?: boolean }): Promise<void>;
  ```
- [ ] **Step 1: Write the failing `saver.test.ts`** (Vitest fake timers, a `save` mock):
  - one `markDirty` → saves at exactly 10 000 ms, not at 9 999;
  - `markDirty` every 5 s → the first save at 30 000 ms (max wait);
  - a `markDirty` during an in-flight save → no second concurrent call, and a follow-up save is scheduled after the first resolves;
  - a rejected save → retries at +2 s, +4 s, +8 s … capped at 60 s with no further edits, and an edit during backoff doesn't fire early;
  - `flush()` during a pending debounce saves immediately; during an in-flight save it awaits it and then saves the remainder once; it resolves `true` when clean;
  - `dispose()` cancels all timers.
- [ ] **Step 2: Write the failing `persist-lifecycle.test.ts`** (a real server with `MemoryStore`, short `saveDebounceMs: 50`, `saveMaxWaitMs: 200`):
  - an edit → the row appears after the debounce, and the log has `saved room <id> (<n> bytes)`;
  - the last client leaving → the row is saved immediately, before the debounce;
  - with `idleMs: 50`, the room isn't removed while a slow save (`MemoryStore` save delay) is in flight, and a rejoin during that flush gets the same `Room` instance (`rooms.get(id) === before`);
  - a room whose saves fail is not dropped while dirty;
  - `close()` with two dirty rooms (one failing) → the good room is saved, and `close()` resolves within `shutdownFlushMs + 1 s`, logging `flushed 1, missed 1`;
  - **SIGTERM-during-save** (Review Focus 1): `close()` while a save is in flight → the final row equals the latest doc state;
  - loading a room never triggers a save on its own (the `PERSISTENCE_ORIGIN` update isn't dirty);
  - an `unpersisted` room is never saved.
- [ ] **Step 3: Run and see them fail.** `npm test -w apps/ws-server -- saver persist-lifecycle` → FAIL.
- [ ] **Step 4: Implement.**
  - `Room` owns a `RoomSaver` when `persisted`. A doc `update` whose origin isn't `PERSISTENCE_ORIGIN` calls `markDirty()`.
  - `release` calls `saver.flush()`.
  - The drop timer removes the room only when it has no connections **and** `await saver.flush()` returned true; otherwise it re-arms the drop.
  - `server.close` follows the Global Constraints order. `fast: true` uses a 0 ms close grace (terminate).
  - The 503 path: `socket.end(response); socket.destroySoon()` (replacing `destroy()`).
  - `index.ts`:
    - `openStore(process.env)`; on `{ ok: false }`, logs `PERSISTENCE DISABLED: <reason>` and passes `store: null`;
    - parses `WS_SAVE_DEBOUNCE_MS` / `WS_SAVE_MAX_WAIT_MS` (positive integers, otherwise defaults);
    - the first signal calls `close()`, the second `close({ fast: true })` (the flush still runs to its deadline), the third `process.exit(1)`;
    - logs the store kind at startup (`persistence: pglite at <dir>` / `persistence: postgres`, never the URL).
- [ ] **Step 5: Run and see them pass.** `npm test -w apps/ws-server && npm run build -w apps/ws-server` → PASS. Manual smoke: `WHIPLASH_DATA_DIR=$(mktemp -d) node apps/ws-server/dist/index.js` logs `persistence: pglite at …`, and Ctrl+C exits cleanly.
- [ ] **Step 6: Commit.** `feat(ws-server): debounced snapshot saves, flush on leave and shutdown`

### Task 4: Room size cap (server 4413 + client toast)

**Files:**
- Modify: `apps/ws-server/src/rooms.ts`, `apps/ws-server/src/protocol.ts`, `apps/ws-server/src/server.ts`, `apps/web/src/sync/useBoardDoc.ts`.
- Create: `apps/web/src/sync/closeNotice.ts`.
- Test: `apps/ws-server/src/size-cap.test.ts`, `apps/web/src/sync/closeNotice.test.ts`.

**Interfaces:**
- Produces:
  - `export const MAX_ROOM_BYTES = 4 * 1024 * 1024; export const CLOSE_ROOM_TOO_LARGE = 4413;`
  - `class RoomTooLargeError extends Error` thrown by `handleMessage` before applying;
  - web: `export function closeNotice(code: number): string | null` (4413 → the exact toast copy from Global Constraints, otherwise null).
- Approach:
  - `Room.sizeEstimate` starts as the loaded/encoded size and grows by each applied update's length.
  - For a sync step 2 or update whose `sizeEstimate + update.length > MAX_ROOM_BYTES`, compute the exact merged size with `Y.mergeUpdates([Y.encodeStateAsUpdate(doc), update]).length`. If that is over the cap, throw before `readSyncMessage` applies it.
  - After any exact measure, and after each save, reset the estimate to the exact size.
  - The server maps `RoomTooLargeError` to `close(4413, "room too large")`. Any other error stays 1003.
- [ ] **Step 1: Write the failing tests.**
  - **ws-server:**
    - with `maxRoomBytes: 64 * 1024` (a server option for tests), an update that would cross the cap closes the sender with 4413, the room doc doesn't contain it, and a second client is unaffected;
    - (Review Focus 4) with the real 4 MiB cap, a ~3 MiB board syncs to a second client and is saved;
    - a 3 MiB update in a 2 MiB room → 4413.
  - **web:** `closeNotice(4413)` returns the copy; `closeNotice(4400)` and `closeNotice(1013)` return null.
- [ ] **Step 2: Run and see them fail.** `npm test -w apps/ws-server -- size-cap && npm test -w apps/web -- closeNotice` → FAIL.
- [ ] **Step 3: Implement.** In `useBoardDoc`, listen for the provider's `connection-close` event (`CloseEvent`). When `closeNotice(e.code)` is non-null, call an `onNotice` callback. `Room` in `BoardClient` passes the toast's `show("error", …)`. If the toast context isn't mounted above `Room`, move the `ToastProvider` up or surface the notice through `ConnectionStatusContext` (implementer's choice; log it).
- [ ] **Step 4: Run and see them pass.** `npm test` → PASS.
- [ ] **Step 5: Commit.** `feat: per-room 4 MiB size cap closes with 4413 and tells the user`

> **Midpoint gate (after Task 4):** `npm run typecheck && npm run lint && npm test && npm run build && npm run e2e` are all green. The ws-server is now persistent. Existing e2e still use the 1334 server, which still has no temp data dir until Task 7: run it once and confirm `apps/ws-server/.data/` isn't created by the e2e (if it is, pull Task 7 Step 1's config change forward).

### Task 5: Routes — landing, `/board/[roomId]`, legacy redirect, 404

**Files:**
- Test first: `apps/web/src/sync/useBoardDoc.test.tsx` (the lifecycle pin, written **before** any routing change).
- Create: `apps/web/src/app/board/[roomId]/page.tsx`, `apps/web/src/app/not-found.tsx`, `apps/web/src/components/landing/Landing.tsx`.
- Modify: `apps/web/src/app/page.tsx`, `apps/web/src/components/editor/BoardClient.tsx`, `apps/web/src/sync/room.ts` (add `boardPath(id)`).
- Modify the e2e: `apps/web/e2e/helpers.ts`, `sync.spec.ts`, `presence.spec.ts`, `concurrent-ui.spec.ts`, and any other spec that uses `/?room=`.
- Create: `apps/web/e2e/routes.spec.ts`.

**Interfaces:**
- Produces:
  - `export function boardPath(roomId: string): string` → `` `/board/${roomId}` ``;
  - `BoardClient({ roomId, wsUrl, criticServerDefault })`, with no search-param logic;
  - e2e helper `openBoard(page, room)` → `page.goto(boardPath(room))`.
- [ ] **Step 1: Write the `useBoardDoc` lifecycle tests** against the current code (Vitest + @testing-library/react `renderHook`, using whatever the web workspace's existing React tests use; mock `y-websocket`'s `WebsocketProvider` with a fake that records `connect`/`destroy`). Cases:
  - mounting creates one doc and one provider and calls `connect()` once;
  - unmounting destroys both;
  - a `roomId` change destroys the old pair and creates a new one;
  - `connect()` throwing → status `"offline"` and `provider` null;
  - under StrictMode, exactly one live pair remains after mount.

  These must pass **before** you change anything, and again after.
- [ ] **Step 2: Run them.** `npm test -w apps/web -- useBoardDoc` → PASS (a pin, not red-green). Commit: `test(web): pin useBoardDoc lifecycle`.
- [ ] **Step 3: Write the failing `routes.spec.ts`:**
  - the landing has a heading, a **New board** button and a GitHub link;
  - clicking **New board** → the URL matches `/\/board\/[A-Za-z0-9_-]{10}$/` and the editor canvas is visible;
  - `/?room=abc_DEF-1` redirects to `/board/abc_DEF-1`;
  - `/?room=bad%20id` lands on `/` (the landing);
  - `/board/bad%20id` shows the 404 with a New board link;
  - share copies a `/board/<id>` URL (read it back via `page.evaluate(() => navigator.clipboard.readText())`, with clipboard permissions granted in that test).
- [ ] **Step 4: Implement.**
  - `app/board/[roomId]/page.tsx`: `params` is a Promise in Next 16, so `await` it. It calls `await connection()`, reads `WS_URL`, calls `getServerDefault`, and uses `isValidRoomId` → otherwise `notFound()`. Move `warnInvalidWsUrl` here.
  - `app/page.tsx`: a server component. When `searchParams.room` is present, `redirect()` to `boardPath` (if valid) or to `/`. Otherwise it renders `<Landing/>`.
  - **New board** is a client button calling `router.push(boardPath(newRoomId()))`.
  - The landing copy: a one-line pitch, 3–4 feature bullets (live multiplayer canvas, custom components, AI + rules critic with one-click fixes, saved boards), and the GitHub link. It uses the existing tokens and Plex.
  - Update every e2e that used `/?room=` (the sync.spec room-URL regex becomes `/\/board\/[A-Za-z0-9_-]{10}$/`).
- [ ] **Step 5: Run and see them pass.** `npm test -w apps/web && npm run build && npm run e2e` → PASS.
- [ ] **Step 6: Commit.** `feat(web): landing page and /board/[roomId] route`

### Task 6: Import confirm when others are present

**Files:**
- Create: `apps/web/src/components/topbar/ImportConfirm.tsx`, `apps/web/src/components/topbar/importConfirm.ts`.
- Modify: `apps/web/src/components/topbar/TopBar.tsx`.
- Test: `apps/web/src/components/topbar/importConfirm.test.ts`, `apps/web/e2e/import-confirm.spec.ts`.

**Interfaces:**
- Consumes: `usePresence()` → `{ peers }` (`apps/web/src/presence/usePresence.ts`). `peers` excludes self and requires a valid user.
- Produces: `export function importConfirmText(otherCount: number): string | null` (0 → null; 1 → "…(1 other person)…"; n → "…(n other people)…").
- [ ] **Step 1: Write the failing tests.**
  - **Unit:** the 0/1/3 cases with the exact copy.
  - **E2E:**
    - one context imports the fixture → no dialog, and the import toast appears;
    - two contexts in one room: context A picks the file → a dialog with "1 other person";
    - **Cancel** → B's board is unchanged;
    - **Import** → B sees the imported nodes.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
  - `onImport` reads and parses the file first (an invalid file keeps its existing error toast, with no dialog). When `importConfirmText(peers.length)` is non-null, hold the parsed topology and open `ImportConfirm`. Focus starts on **Cancel**, Escape cancels, and focus returns to the Import button. Match the existing dialogs' markup and focus handling in `SettingsDialog.tsx`.
  - A peer leaving while the dialog is open doesn't close it.
  - `loadTopology` runs only on **Import**.
- [ ] **Step 4: Run and see them pass.** `npm test -w apps/web && npm run build && npm run e2e -- import-confirm` → PASS.
- [ ] **Step 5: Commit.** `feat(web): confirm before an import replaces a shared board`

### Task 7: Persistence e2e (restart + mid-session reconnect)

**Files:**
- Modify: `apps/web/playwright.config.ts`.
- Create: `apps/web/e2e/persist-server.ts` (spawn/stop helper), `apps/web/e2e/persistence.spec.ts`.

**Interfaces:**
- Produces:
  ```ts
  export async function startPersistServer(opts: { dataDir: string }): Promise<{ stop(signal?: "SIGTERM"): Promise<string /* full stdout */>; waitForLog(re: RegExp, timeoutMs?: number): Promise<void> }>;
  ```
  It spawns `node apps/ws-server/dist/index.js` with `WS_PORT=1335`, `WS_SAVE_DEBOUNCE_MS=500` and `WS_SAVE_MAX_WAIT_MS=2000`. It uses `DATABASE_URL` when set in the environment (CI), otherwise `WHIPLASH_DATA_DIR=dataDir`. It resolves once `http://localhost:1335/health` answers.
- [ ] **Step 1: Change the config.**
  - The 1334 webServer gets `WHIPLASH_DATA_DIR` set to a fresh `fs.mkdtempSync(os.tmpdir()/whiplash-e2e-)` path and `DATABASE_URL: ""`, so it never shares state with dev or CI Postgres. Have `openStore` treat an empty `DATABASE_URL` as unset, and test that in Task 1's suite if it isn't covered yet.
  - Add a third webServer: the web app on **3101** with `WS_URL=ws://localhost:1335` and the same critic env.
  - The persistence specs run serially (`test.describe.configure({ mode: "serial" })`) and use `baseURL` 3101.
- [ ] **Step 2: Write `persistence.spec.ts`.**
  1. **Restart:**
     - start the server;
     - New board from the landing;
     - add two nodes, rename one, connect them, and run critique (mock) so the panel shows issues;
     - `waitForLog(/saved room <id>/)`;
     - snapshot the exported topology JSON and the critique panel item titles;
     - `stop("SIGTERM")` and assert the stdout contains `flushed 0` (the debounced save already persisted everything);
     - start the server again on the same data dir and reload;
     - the exported topology JSON and the critique titles are deep-equal to the snapshot.
  2. **Mid-session reconnect** (Review Focus 5):
     - with the page open, stop the server; the status badge leaves "connected";
     - rename a node while offline;
     - start the server; the badge returns to "connected";
     - a second, fresh context on the same board sees the offline rename;
     - the node count is unchanged (no duplication).
- [ ] **Step 3: Run it.** `npm run build && npm run e2e -- persistence` → PASS. Then the full `npm run e2e` → PASS.
- [ ] **Step 4: Commit.** `test(e2e): boards survive a ws-server restart; offline edits merge on reconnect`

### Task 8: README, LICENSE, CI, compose, env, DECISIONS

**Files:**
- Create: `LICENSE`, `.github/workflows/ci.yml`, `docker-compose.yml`.
- Modify: `README.md`, `.env.example`, `DECISIONS.md`, `docs/superpowers/plans/2026-11-20-whiplash-roadmap.md` (mark Phase 4 done, plus a "Carried from Phase 4" section if any deferrals exist).

- [ ] **Step 1: LICENSE.** Standard MIT text, "Copyright (c) 2026 Danny Thomas".
- [ ] **Step 2: `docker-compose.yml`.** `postgres:17`, port 5432, user/password/db `whiplash`, and a named volume. `.env.example` adds a commented `# DATABASE_URL=postgres://whiplash:whiplash@localhost:5432/whiplash` and `# WHIPLASH_DATA_DIR=apps/ws-server/.data/pglite`, each with a one-line comment.
- [ ] **Step 3: README.** Sections per design §3.7:
  - the pitch and a screenshot placeholder;
  - quick start (no Docker needed);
  - optional Postgres;
  - scripts;
  - every env var;
  - canvas gestures (pan, zoom, **Shift + drag to box-select**, connect, undo/redo);
  - architecture, with a Mermaid `sequenceDiagram` of browser ⇄ ws-server ⇄ store: load gate, sync, debounced save, flush on leave/shutdown;
  - critic and providers;
  - testing;
  - links to DECISIONS.md and the LICENSE.

  Remove the "full README arrives in Phase 4" line. Every command in it must actually work: run each one you list.
- [ ] **Step 4: CI** (`.github/workflows/ci.yml`):
  - `on: push: branches: [main]` and `pull_request`;
  - one job on `ubuntu-latest`;
  - a `postgres:17` service with a health check;
  - `actions/setup-node` with `node-version-file: .nvmrc` and the npm cache;
  - `npm ci` → `npm run lint` → `npm run typecheck` → `npm test` (with `DATABASE_URL` set, so the store contract suite runs against Postgres) → `npm run build` → `npx playwright install --with-deps chromium` → `npm run e2e` (with `DATABASE_URL` set and `CI=true`);
  - upload `playwright-report` on failure.

  Validate the YAML locally with `npx --yes yaml-lint .github/workflows/ci.yml`, or by parsing it with node's `yaml` package if that's available.
- [ ] **Step 5: DECISIONS.md.** Entries:
  - PGlite by default / Postgres via `DATABASE_URL` (user-picked);
  - a load failure closes 1013 instead of serving an empty board;
  - a corrupt row runs unpersisted with no client notice (an accepted limitation);
  - migrations run at startup;
  - the stale-lock takeover;
  - the 4 MiB cap and 4413;
  - SIGTERM-based restart e2e asserting `flushed 0`, instead of kill -9 (PGlite crash recovery isn't something the test should depend on);
  - plus any implementer rulings from Tasks 1–7.
- [ ] **Step 6: Verify the full phase gate.** `npm run typecheck && npm run lint && npm test && npm run build && npm run e2e` → all green.
- [ ] **Step 7: Commit.** `docs: README, MIT license, CI workflow, compose and env for Phase 4`
