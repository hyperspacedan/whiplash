# Phase 5 — Deploy-ready Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Whiplash safe to expose publicly and deployable on free hosting (Render + Neon + Vercel), verified on a production-like local stack. Nothing gets deployed.

**Architecture:**
- **ws-server:** gains an admission layer (origin, client IP, caps) in the `upgrade` path, per-connection traffic policing in `setupConnection`, and the last Phase 4 persistence fixes.
- **Web app:** gains a "waking" connection state, stricter `WS_URL`, close-code notices with a retry policy, an avatar cap, and `/api/critique` origin/IP/rate hardening.
- **Deploy:** a Dockerfile, a Render Blueprint and a compose profile make up the deploy artefacts. A Docker-backed Playwright config proves them.

**Tech Stack:** Node 24, `ws`, Yjs/y-protocols, drizzle + pg/PGlite, Next.js 16, Playwright, Vitest, Docker/compose, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-11-25-phase-5-deploy-design.md` (addendum to `2026-11-20-whiplash-design.md`). Read both. The addendum wins on conflict.

## Global Constraints

- API keys never go into the Y.Doc, awareness, logs, URLs or response bodies. No log line contains `DATABASE_URL`, its password (URL or key=value DSN form), or `WS_URL` userinfo.
- `/health` never queries the database.
- **Close codes:**

  | Code | Meaning | Client behaviour |
  |---|---|---|
  | 4403 | origin not allowed | permanent |
  | 4413 | room too large | permanent (existing) |
  | 4430 | too many connections | permanent |
  | 4429 | rate limited | retry after a 10 s cool-down |
  | 4503 | server busy | retry after a 10 s cool-down |
  | 1003 | protocol violation | permanent |
  | 1013 | try again | existing behaviour |

- **Defaults.** Each has an env override; an invalid value warns and uses the default.

  | Env var | Default |
  |---|---|
  | `WS_MAX_CONNECTIONS` | 500 |
  | `WS_MAX_CONNS_PER_IP` | 50 |
  | `WS_MAX_ROOMS` | 50 |
  | `WS_MAX_CONNS_PER_ROOM` | 50 |
  | `WS_MAX_NEW_ROOMS_PER_IP_PER_MIN` | 10 |
  | `WS_MAX_AWARENESS_IDS` | 4 |
  | `WS_MSG_RATE` | 120 (per s) |
  | `WS_MSG_BURST` | 600 |
  | `WS_BYTE_RATE` | 1048576 (per s) |
  | `WS_BYTE_BURST` | 8388608 |
  | `WS_MAX_QUEUED_BYTES` | 4194304 |
  | `WS_MAX_QUEUED_BYTES_TOTAL` | 67108864 |
  | `WS_MAX_BACKLOG_BYTES` | 4194304 |
  | `WS_MAX_BACKLOG_BYTES_TOTAL` | 67108864 |

- **UI copy, verbatim:**

  | Where | Text |
  |---|---|
  | Pill while waking | `Waking the server…` |
  | Waking banner | `Waking the server — this can take up to a minute` |
  | 4403 notice | `This site isn't allowed to connect to the collaboration server.` |
  | 4429 notice | `You're sending changes too fast; reconnecting shortly.` |
  | 4503 notice | `The server is busy. Trying again…` |
  | 4430 notice | `Too many open connections from your network. Close some tabs and reload.` |

  The words "free tier" never appear in the UI.
- **Critique limits:** the user-key path allows 60 requests per 10 min per IP, shared by `/api/critique` and `/api/critique/test`. The server-key path stays at 10 per 10 min.
- **Env precedence:** `TRUSTED_IP_HEADER` beats platform detection everywhere. The listen port is `WS_PORT`, else `PORT`, else 1234.
- Never run `playwright install` locally (CI may). Every task ends with its tests green. The phase gate is `npm run build`, `npm test`, `npm run e2e`, and `npm run e2e:deploy -w apps/web` when Docker is available.
- Commits end with the session's Co-Authored-By line. Log every corrected suboptimal choice in `DECISIONS.md`.

## Review Focus

1. **A long drag with live cursors.** About 30 cursor and 60 doc messages per second for 30 s must never trip 4429. Test in Task 3.
2. **A 4 MiB import, or a reconnect resync of a 4 MiB board,** must pass the byte limit and the pre-load cap. Test in Task 3.
3. **A wake-up.** The server comes up about 5 s after the page; edits made while waking sync once Live. E2E in Task 6.
4. **Neon suspends idle connections.** A pool `'error'` on an idle client logs one redacted line, the process stays up, and the next save succeeds. Test in Task 4.
5. **`WS_URL=wss://host/`** (a trailing root slash) is accepted, while `wss://host/prefix` is rejected. Test in Task 5.

---

### Task 1: ws-server admission basics — limits, client IP, origin, port, health

**Files:**
- Create: `apps/ws-server/src/limits.ts`, `apps/ws-server/src/admission.ts`, plus `limits.test.ts`, `admission.test.ts`
- Modify: `apps/ws-server/src/port.ts` (+ test), `apps/ws-server/src/server.ts`, `apps/ws-server/src/index.ts`, `apps/ws-server/src/server.test.ts`

**Interfaces:**
- Produces:
  - `limits.ts`:
    - `interface Limits { maxConnections; maxConnsPerIp; maxRooms; maxConnsPerRoom; maxNewRoomsPerIpPerMin; maxAwarenessIds; msgRate; msgBurst; byteRate; byteBurst; maxQueuedBytes; maxQueuedBytesTotal; maxBacklogBytes; maxBacklogBytesTotal }` (all `number`)
    - `DEFAULT_LIMITS: Limits`
    - `readLimits(env: NodeJS.ProcessEnv, warn: (line: string) => void): Limits`
  - `admission.ts`:
    - `clientIp(req: http.IncomingMessage, env: NodeJS.ProcessEnv): string`
    - `parseAllowedOrigins(raw: string | undefined): string[] | null` (null = allow all)
    - `isOriginAllowed(origin: string | undefined, allowed: string[] | null): boolean`
  - `port.ts`: `resolvePort(env: NodeJS.ProcessEnv): number | null` (WS_PORT → PORT → 1234)
  - `server.ts`:
    - exports `CLOSE_ORIGIN_NOT_ALLOWED = 4403`, `CLOSE_RATE_LIMITED = 4429`, `CLOSE_TOO_MANY_CONNECTIONS = 4430`, `CLOSE_BUSY = 4503`
    - `WsServerOptions` gains `limits?: Partial<Limits>`, `allowedOrigins?: string[] | null`, `env?: NodeJS.ProcessEnv` (for `clientIp`), `persistence?: "postgres" | "pglite" | "disabled"`

- [ ] **Step 1: Write failing tests**
  - `readLimits`: `{}` → `DEFAULT_LIMITS`. `{WS_MSG_RATE:"200"}` → `msgRate 200`. `{WS_MSG_RATE:"abc"}` and `"0"` → the default, plus one warning naming the variable.
  - `clientIp`:
    - `TRUSTED_IP_HEADER=x-test` reads `x-test` even when `RENDER=true`.
    - `RENDER=true` reads `true-client-ip` and ignores a spoofed leftmost `x-forwarded-for`.
    - Otherwise it uses `req.socket.remoteAddress`.
  - `isOriginAllowed`:
    - `null` list → true for any value, including `undefined`.
    - The list `["https://a.app"]` → true for `"https://a.app"`; false for `"https://b.app"`, `undefined` and `"https://a.app.evil"`.
  - `parseAllowedOrigins`: `" https://a.app , https://b.app "` → both trimmed. `""` and `undefined` → null.
  - `resolvePort`: `{WS_PORT:"1300", PORT:"10000"}` → 1300. `{PORT:"10000"}` → 10000. `{}` → 1234. `{WS_PORT:"x"}` → null.
  - `server.test.ts` "origin allowlist":
    - With `allowedOrigins: ["http://ok.test"]`, a client sending `Origin: http://bad.test` gets close code 4403.
    - A client without an Origin header gets 4403.
    - `Origin: http://ok.test` syncs normally.
  - `server.test.ts` "health":
    - `GET /health` → 200 with JSON `{ok:true, persistence:"disabled", rooms:0}`.
    - While `close()` is in progress (e.g. a request made on a keep-alive connection opened before close), the response is never 200.

- [ ] **Step 2: Run them and confirm they fail.** Run `npm test -w apps/ws-server`.

- [ ] **Step 3: Implement.**
  - The origin check runs inside the existing `upgrade` handler, before `rooms.get`. Accept the upgrade, then `close(4403, "origin not allowed")`.
  - Thread the merged limits into `createWsServer` as `{...DEFAULT_LIMITS, ...options.limits}`.
  - `index.ts`:
    - use `resolvePort(process.env)`, `readLimits(process.env, log)` and `parseAllowedOrigins(process.env.ALLOWED_ORIGINS)`;
    - pass `persistence` from `opened`;
    - log `ALLOWED_ORIGINS is unset: any site can connect` once when it is unset and `NODE_ENV=production`.

- [ ] **Step 4: Run the tests until green.** Run `npm test -w apps/ws-server` and `npm run typecheck -w apps/ws-server`.

- [ ] **Step 5: Commit.** `feat(ws-server): limits config, trusted client IP, origin allowlist, PORT, JSON health`

### Task 2: ws-server connection and room caps

**Files:**
- Modify: `apps/ws-server/src/server.ts`, `apps/ws-server/src/rooms.ts`
- Create: `apps/ws-server/src/caps.test.ts`

**Interfaces:**
- Consumes: `Limits`, `clientIp` and the close constants from Task 1.
- Produces: `RoomRegistry.admit(id: string): Room | null`.
  - It returns an existing room, or creates one if under `maxRooms`.
  - At the cap, it first synchronously evicts the least-recently-used room that has no connections, is not dirty, and has no pending save. Loading rooms with no connections are evictable through `discard`.
  - If only dirty idle rooms exist, it calls `room.flush({ respectBackoff: true })` (Task 4 adds the option; until then, call `flush()`) on the least-recently-used one and returns `null`.
  - `RoomRegistry` tracks last use (connection added or removed) per room.
  - `get(id)` remains for existing tests and internal use.

- [ ] **Step 1: Write failing tests** in `caps.test.ts`, using small limits through `limits`:
  - `maxConnsPerIp: 2`: a third socket from 127.0.0.1 gets 4430. Closing one lets a new one in.
  - `maxConnsPerRoom: 2`: a third socket into the same room gets 4503. Another room still connects.
  - `maxRooms: 2`:
    - With two idle clean rooms, a third room connects and the least-recently-used idle room is gone from `rooms`.
    - With two rooms that both have a live connection, a third gets 4503.
    - With one idle room dirty against a `MemoryStore` with `failSave`, a third gets 4503, and that dirty room is still registered.
  - `maxNewRoomsPerIpPerMin: 2` (fake timers): a third new room within 60 s gets 4429. Joining an existing room is not counted. After 60 s, creating works again.
  - `maxConnections: 3`: `server.maxConnections` equals 3.
  - `maxBacklogBytesTotal`: once the summed `bufferedAmount` (stub it through an injected sampler, or create real backpressure with a paused client) exceeds the budget, new connections get 4503.

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.**
  - Per-IP open-socket counts go in a `Map<string, number>`, incremented in setup and decremented on `'close'`.
  - The per-IP room-creation window is a sliding list of timestamps per IP, pruned on access.
  - The order of checks in `upgrade`, after the origin check:
    1. per-IP sockets → 4430;
    2. global backlog → 4503;
    3. `admit` returns null → 4503;
    4. new-room rate → 4429;
    5. connections in the room → 4503.
  - Set `server.maxConnections = limits.maxConnections`.

- [ ] **Step 4: Run the tests until green.** Run `npm test -w apps/ws-server`. All Phase 2/4 server tests must stay green.

- [ ] **Step 5: Commit.** `feat(ws-server): per-IP, per-room, room-count and backlog caps`

### Task 3: ws-server per-connection traffic policing

**Files:**
- Create: `apps/ws-server/src/tokenBucket.ts` (+ test), `apps/ws-server/src/rateLog.ts` (+ test), `apps/ws-server/src/traffic.test.ts`
- Modify: `apps/ws-server/src/server.ts`, `apps/ws-server/src/protocol.ts`

**Interfaces:**
- Produces:
  - `tokenBucket.ts`: `createTokenBucket(rate: number, burst: number, now?: () => number): { take(n: number): boolean }`
  - `rateLog.ts`: `createRateLimitedLog(log: (line: string) => void, intervalMs = 1000, now?: () => number): (line: string) => void`. It emits at most 1 line per interval. When the next window opens after suppressed lines, it first emits `ws-server: suppressed N log lines`.
  - `protocol.ts`: `handleMessage` gains an optional `maxAwarenessIds: number`. An awareness update that would make one connection control more than that many client ids throws, which leads to a 1003 close.

- [ ] **Step 1: Write failing tests**
  - Token bucket (injected clock):
    - `rate 10, burst 20`: 20 `take(1)` succeed at t=0, then the 21st fails. After 100 ms, one more succeeds.
    - `take(n)` with `n > burst` always fails.
  - Rate-limited log: 5 lines in the same second → 1 emitted. At t=1001 the next line is preceded by `suppressed 4 log lines`.
  - In `traffic.test.ts`:
    - **Message rate:** `msgRate 10, msgBurst 20` (fake clock injected through options) → the 21st message in the same instant closes 4429.
    - **Review Focus #1:** with the defaults, a simulated 30 s drag (30 awareness + 60 sync updates per second, small payloads, advancing the injected clock) is never closed.
    - **Review Focus #2:** with the defaults, a single 4 MiB sync update (real Y.Doc content) is accepted, both as a live message and while the room is loading (queued).
    - **Pre-load queue:**
      - With `maxQueuedBytes: 1024`, queued messages totalling more than 1 KiB while loading (`MemoryStore.loadDelayMs`) close 1013.
      - With `maxQueuedBytesTotal: 2048` across two connections, the one that crosses it closes 1013.
    - **Awareness ids:** with `maxAwarenessIds: 2`, an awareness update carrying 3 client ids from one connection closes 1003.
    - **Outbound backlog:** a connection whose `bufferedAmount` exceeds `maxBacklogBytes` at a send or heartbeat is terminated.
    - **After rejection:** messages from a connection after its 1003/4429 close are not applied. If the peer hasn't closed within 1 s, `terminate()` is called (fake timers).
    - **Rejection log:** a flood of 50 bad frames over many connections produces at most 1 rejection log line per second.

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.**
  - Message and byte buckets are per connection. Check them in the `'message'` handler before queueing or applying.
  - The queue's bytes are tracked per connection, plus one process-wide counter that is decremented when the queue drains or the connection closes.
  - Check backlog in `send()` (protocol.ts, via a callback or by checking after send) and in the heartbeat loop.
  - Use a `WeakSet` of rejected connections, with a 1 s terminate timer.
  - All "closing a connection" log lines go through the rate-limited log.
  - Clock injection: `WsServerOptions.now?: () => number`, used only by the buckets.

- [ ] **Step 4: Run the tests until green.**

- [ ] **Step 5: Commit.** `feat(ws-server): message/byte rate limits, queue and backlog byte caps, awareness id cap`

### Task 4: Persistence carry-overs

**Files:**
- Create: `apps/ws-server/src/persistence/dbError.ts` (+ test), `apps/ws-server/src/migrate.ts`
- Modify:
  - `persistence/saver.ts` (+ test)
  - `rooms.ts`
  - `server.ts` (shutdown)
  - `persistence/redact.ts` (+ test)
  - `persistence/store.ts` (+ test)
  - `persist-lifecycle.test.ts`
  - `apps/ws-server/package.json` (script `"db:migrate": "node dist/migrate.js"`)

**Interfaces:**
- Produces:
  - `RoomSaver.flush(opts?: { respectBackoff?: boolean }): Promise<boolean>`. With `respectBackoff`, while a retry timer is pending it awaits that retry's save instead of starting one.
  - `RoomSaver.halt(): void`. Timers are cleared, and no debounce or retry is scheduled afterwards. `flush()` still saves.
  - `RoomSaver.settled(): Promise<void>` resolves when no save is in flight.
  - `Room.flush(opts?)` passes through.
  - `RoomRegistry.haltSaves(): void`
  - `RoomRegistry.settleSaves(ms: number): Promise<{ abandoned: number }>`
  - `describeDbError(err: unknown): string`
  - `redactSecrets` also redacts the values of `password=` and `user=` in a key=value DSN secret.

- [ ] **Step 1: Write failing tests**
  - Saver, fake timers, failing save:
    - After the first failure (2 s retry pending), `flush({respectBackoff:true})` doesn't call `save` again before 2 s.
    - `flush()` without the option still saves immediately.
    - After `halt()`, a failing save schedules no retry, and `markDirty()` schedules no debounce.
  - `persist-lifecycle.test.ts`:
    - **Join/leave loop:** against `failSave`, 20 connect/disconnect cycles within 1 s cause at most 2 save attempts.
    - **Shutdown, single writer:** against `failSave` with a pending retry timer, no save starts from a timer after `close()` begins. The saves counted during shutdown all come from `flushAll`.
    - **Shutdown, in-flight save:** with `saveDelayMs` longer than `shutdownFlushMs`, `close()` logs `missed 1` and `abandoned 1`. `store.close()` is called after the abandon, never while `MemoryStore` reports a save in flight.
  - `describeDbError`:
    - `Error("Failed query", {cause: Object.assign(new Error(""), {code:"ECONNREFUSED"})})` → contains `ECONNREFUSED`.
    - `AggregateError([e1,e2])` → contains both messages.
    - A plain Error → its message.
  - `redactSecrets("password=hunter2 host=x", ["host=x user=bob password=hunter2"])` → no `hunter2`, no `bob`.
  - Store (Review Focus #4):
    - The pg pool is created with `max: 5`.
    - Emitting `'error'` on the pool logs exactly one line containing no URL or password. A second error within 60 s logs nothing.
    - The store still saves afterwards. Run this against Postgres when `DATABASE_URL` is set; otherwise assert the handler with a fake pool.

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.**
  - `release()`, `drop()` and Task 2's eviction use `{ respectBackoff: true }`.
  - The shutdown order becomes `rooms.haltSaves()` → drain → `flushAll` → `settleSaves(remaining deadline)` → log `ws-server: shutdown flushed N, missed M, abandoned K` → `rooms.destroy()` → `store.close()`.
  - `openStore`'s failure reason uses `describeDbError` before redaction.
  - `migrate.ts` calls `openStore(process.env)`. It prints `migrations applied` or the redacted reason, closes the store, and exits 0 or 1.

- [ ] **Step 4: Run the tests until green.** Run `npm test -w apps/ws-server` with and without `DATABASE_URL` (docker compose postgres).

- [ ] **Step 5: Commit.** `fix(ws-server): backoff-aware flushes, single-writer shutdown, settled saves, DB error reasons, DSN redaction, pool logging`

### Task 5: Web sync hardening — WS_URL, reconnect policy, notices, avatar cap

**Files:**
- Modify: `apps/web/src/sync/wsUrl.ts` (+ test), `src/sync/reconnect.ts` (+ test), `src/sync/closeNotice.ts` (+ test), `src/sync/useBoardDoc.ts` (+ `useBoardDoc.test.tsx`), `src/app/board/[roomId]/page.tsx`, `src/components/presence/PresenceStack.tsx` (+ test)

**Interfaces:**
- Produces:
  - `reconnect.ts`:
    - `shouldReconnect(code)` returns false for 4400–4499 (now including 4429 and 4430), 4503, 1009 and 1003.
    - `cooldownMs(code: number): number | null` returns `10_000` for 4429 and 4503, null otherwise.
  - `closeNotice(code)` gives the four new notices (verbatim copy in Global Constraints) alongside 4413.
  - `MAX_AVATARS = 5` in `PresenceStack.tsx`.

- [ ] **Step 1: Write failing tests**
  - `resolveWsUrl`:
    - `wss://h.onrender.com/` → `wss://h.onrender.com` (Review Focus #5).
    - These are each rejected: `wss://user:pw@h`, `wss://h/?x=1`, `wss://h/#a`, `wss://h/prefix`.
    - The `onInvalid` argument for a userinfo URL contains no `pw`.
  - `reconnect`: 4429 and 4503 → `shouldReconnect` false, `cooldownMs` 10000. 4403 and 4430 → false and null.
  - `useBoardDoc` (fake timers, existing jsdom harness): after a `connection-close` with code 4429, `provider.connect()` is called again after 10 s and not before. Unmount within the 10 s cancels it.
  - `PresenceStack`:
    - 8 peers → 5 avatars plus a chip `data-testid="presence-overflow"` with text `+3`, whose title lists the 3 hidden names.
    - 5 peers → no chip.
  - Board page: with `NODE_ENV=production` and `WS_URL` unset, it warns once, with text containing `WS_URL is unset`.

- [ ] **Step 2: Run them and confirm they fail.** Run `npm test -w apps/web`.

- [ ] **Step 3: Implement.** The cool-down lives in `useBoardDoc`'s `connection-close` handler: a timer that calls `provider.connect()`, cleared on cleanup.

- [ ] **Step 4: Run the tests until green.** Run `npm test -w apps/web` and `npm run typecheck -w apps/web`.

- [ ] **Step 5: Commit.** `feat(web): strict WS_URL, cool-down reconnect for 4429/4503, new close notices, +N avatar chip`

### Task 6: Waking-up experience

**Files:**
- Modify:
  - `apps/web/src/sync/connectionStatus.ts` (+ test)
  - `src/sync/useBoardDoc.ts`
  - `src/components/topbar/TopBar.tsx`
  - `src/components/editor/BoardClient.tsx` (prop threading)
  - `src/app/board/[roomId]/page.tsx`
  - `src/app/page.tsx`
  - `src/components/landing/Landing.tsx`
  - `apps/web/playwright.config.ts`
  - `apps/web/e2e/persist-server.ts` (port parameter)
- Create: `apps/web/src/components/editor/WakingBanner.tsx`, `apps/web/src/sync/prewarm.ts` (+ test), `apps/web/e2e/waking.spec.ts`

**Interfaces:**
- Consumes: `useBoardDoc` from Task 5.
- Produces:
  - `ConnectionStatus` adds `"waking"`.
  - `WAKE_FALLBACK_MS = 90_000`.
  - `useBoardDoc(roomId, wsUrl, onNotice?, opts?: { sleeps?: boolean })`. When `sleeps` is set and no connection has opened yet in this session, a status that would be `offline` or `connecting` reads `waking` until `WAKE_FALLBACK_MS` has passed since mount.
  - `BoardClient` gains the prop `wsServerSleeps: boolean`, read from `process.env.WS_SERVER_SLEEPS === "true"` at request time.
  - `healthUrlFor(wsUrl: string): string`: `wss:` → `https:`, `ws:` → `http:`, plus `/health`.
  - `startPersistServer(opts: { dataDir: string; port?: number })`

- [ ] **Step 1: Write failing tests**
  - Status unit tests (fake timers):
    - With `sleeps`, `offline` events before the first connect → `waking`.
    - After `connected` → `connected`, and a later drop → `connecting`/`offline`, never `waking`.
    - At 90 s without a connection → `offline`.
    - Without `sleeps` → today's behaviour.
  - Pill: `waking` → label `Waking the server…` with an amber dot.
  - The banner renders only while `waking`, with the exact copy.
  - `healthUrlFor("wss://h.onrender.com")` → `https://h.onrender.com/health`.
  - `waking.spec.ts` (Review Focus #3):
    - Add a webServer on 3103 with `WS_URL=ws://localhost:1337` and `WS_SERVER_SLEEPS=true`. In the main config, the 1334 server env gains `WS_MAX_CONNS_PER_IP=1000`, `WS_MAX_ROOMS=10000` and `WS_MAX_NEW_ROOMS_PER_IP_PER_MIN=100000`; apply the same to the persist server's spawn env.
    - Open a board on 3103 with no server running: the banner shows and the pill reads `Waking the server…`.
    - Add a component. Start the ws-server on 1337 (fresh temp dir) after about 3 s. The pill reads `Live` and the banner is gone.
    - A second page on the same board sees the component.
  - Landing: with `WS_SERVER_SLEEPS=true`, `/` issues one GET to `<ws http origin>/health`. Assert it with `page.waitForRequest` in `waking.spec.ts` on port 3103.

- [ ] **Step 2: Run them and confirm they fail.** Run the unit tests, then `npm run build && npm run e2e -- waking`.

- [ ] **Step 3: Implement.** The landing pre-warm is a `useEffect` running `fetch(healthUrlFor(wsUrl), { mode: "no-cors" }).catch(() => {})`, rendered only when the flag is on. `page.tsx` passes `prewarmWsUrl: string | null`.

- [ ] **Step 4: Run all tests until green.** Run `npm test -w apps/web` and the full `npm run e2e`.

- [ ] **Step 5: Commit.** `feat(web): waking-server state, banner and landing pre-warm`

### Task 7: `/api/critique` hardening

**Files:**
- Modify: `apps/web/src/critic/routeSupport.server.ts`, `src/app/api/critique/route.ts`, `src/app/api/critique/test/route.ts`, `src/app/api/critique/route.test.ts` (and a test route test if one exists, else create `test/route.test.ts`)

**Interfaces:**
- Produces:
  - `rejectForeignOrigin(req: Request): Response | null`. Returns 403 with code `bad_request` when `Origin` is present and differs from `${x-forwarded-proto ?? url protocol}//${x-forwarded-host ?? host}`; otherwise null.
  - `clientIp(req: Request, env = process.env): string`. Uses `TRUSTED_IP_HEADER`, then `x-real-ip` when `VERCEL=1`, else `'local'`.
  - `takeUserKeyToken(req: Request): void`. A limiter of 60 per 600_000 ms that throws `CriticError("rate_limited", retryAfterSec)`.

- [ ] **Step 1: Write failing tests**
  - **Origin:** `Origin: https://evil.test` on both routes → 403 `bad_request`, and the body is never read. A same-origin request → passes. No Origin → passes.
  - **Client IP:**
    - `VERCEL=1` with `x-real-ip: 1.1.1.1` and `x-forwarded-for: 9.9.9.9` → `1.1.1.1`.
    - `TRUSTED_IP_HEADER=x-a` beats `VERCEL`.
    - No env → `local`.
  - **User-key limit:** 60 user-key requests from one IP succeed (mock provider) and the 61st → 429 with `retry-after`. Mixed `/api/critique` and `/test` calls share the count. A different IP is unaffected.
  - **Server key:** the server-key path still allows 10 per 10 min.

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.** Call `rejectForeignOrigin` first in both routes, before `rejectNonJson`. Call `takeUserKeyToken` when `!usesServerKey && readUserKey(req)`. Remove the leftmost-XFF logic.

- [ ] **Step 4: Run the tests until green.** Run `npm test -w apps/web`.

- [ ] **Step 5: Commit.** `feat(web): critique origin check, trusted client IP, user-key rate limit`

### Task 8: Deploy artefacts, Docker-backed verification, docs

**Files:**
- Create:
  - `apps/ws-server/Dockerfile`
  - `.dockerignore` (repo root)
  - `render.yaml`
  - `apps/web/playwright.deploy.config.ts`
  - `apps/web/e2e/deploy/deploy-stack.spec.ts`
- Modify:
  - `docker-compose.yml`
  - `.env.example`
  - `apps/web/package.json` (script `"e2e:deploy": "playwright test -c playwright.deploy.config.ts"`)
  - `.github/workflows/ci.yml`
  - `README.md`
  - `DECISIONS.md`
  - `docs/superpowers/plans/2026-11-20-whiplash-roadmap.md`

**Interfaces:**
- Consumes everything above. The compose service `ws-server` (profile `deploy`) publishes on 1336 with `ALLOWED_ORIGINS=http://localhost:3102` and `DATABASE_URL` pointing at the compose `postgres`.

- [ ] **Step 1: Write the failing e2e.** `deploy-stack.spec.ts`:
  - On a board, a component added in one page appears in a second page.
  - After reloading both pages, the component is still there (Postgres persistence through the container).
  - A page at `http://127.0.0.1:3102` (a different origin) runs `new WebSocket(<ws url>/room)` in `page.evaluate`, and the close event has code 4403.
  - `GET <ws http>/health` returns JSON with `persistence: "postgres"`.

  `playwright.deploy.config.ts`:
  - If `E2E_BASE_URL` is set: no webServer, `baseURL = E2E_BASE_URL`, and the ws URL from `E2E_WS_URL`.
  - Otherwise: webServers `docker compose --profile deploy up --build postgres ws-server` (url `http://localhost:1336/health`, timeout 300 s) and `next start -p 3102` with `WS_URL=ws://localhost:1336`.
  - It adds a `globalTeardown` that runs `docker compose --profile deploy down`.

- [ ] **Step 2: Run it and confirm it fails.** Run `npm run build && npm run e2e:deploy -w apps/web`. Expected: it fails because there is no Dockerfile or profile yet.

- [ ] **Step 3: Implement the artefacts** exactly as spec §9 describes them:
  - **Dockerfile:**
    - a `node:24-slim` multi-stage build, workspace `npm ci -w apps/ws-server`, `npm run build -w apps/ws-server`;
    - the final stage has production deps only, plus `apps/ws-server/dist` and `apps/ws-server/drizzle`;
    - `USER node`, `ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=384`, `CMD ["node","apps/ws-server/dist/index.js"]`.
  - **`render.yaml`:** `runtime: docker`, `plan: free`, `healthCheckPath: /health`, `maxShutdownDelaySeconds: 30`, a build filter on `apps/ws-server/**`, and `DATABASE_URL` + `ALLOWED_ORIGINS` with `sync: false`.
  - **compose:** the `ws-server` service with `profiles: [deploy]` and `stop_grace_period: 15s`.
  - **`.env.example`:** the new variables.

- [ ] **Step 4: Run the deploy e2e until green.** Run `npm run e2e:deploy -w apps/web`. Then run `docker stop` on the container mid-session, and confirm the logs show `shutdown flushed` before exit (manual check, noted in the report).

- [ ] **Step 5: Update CI.** Add a `deploy-stack` job (separate runner, parallel to `verify`): `npm ci` → `npm run build` → `npx playwright install --with-deps chromium` → `npm run e2e:deploy -w apps/web`, and upload the report on failure.

- [ ] **Step 6: Docs.**
  - **README "Deploy your own":** Neon (direct URL, `sslmode=require`), the Render Blueprint button, Vercel (Root Directory `apps/web`; env `WS_URL`, `WS_SERVER_SLEEPS=true`, `CRITIC_DEFAULT_PROVIDER=rules`), and the smoke run with `E2E_BASE_URL`/`E2E_WS_URL`.
  - **README "Keeping it awake (optional)"** and **"Using a local model (Ollama) on the hosted site"**, per spec §9.
  - **DECISIONS.md:** the entries listed in spec §9, plus "message rate 120/s (a drag runs ~90 msg/s)".
  - **Roadmap:** replace the Fly references, and mark the "Carried from Phase 3/4" Phase 5 items done.

- [ ] **Step 7: Run the full gate.** Run `npm run build && npm test && npm run e2e && npm run e2e:deploy -w apps/web`. All must be green.

- [ ] **Step 8: Commit.** `feat(deploy): Dockerfile, Render blueprint, compose deploy profile, deploy-stack e2e, CI job, docs`
