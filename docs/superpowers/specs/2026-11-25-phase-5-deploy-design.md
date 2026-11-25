# Phase 5 — Deploy-ready hardening (design addendum)

Addendum to `2026-11-20-whiplash-design.md` (§5 item 5, "Deploy"). Where they disagree, this
document wins. Carry-overs come from the roadmap's "Carried from Phase 3/4" sections and the
Phase 2 final review.

## 1. Intent

Whiplash is a portfolio piece that has to work for strangers who click a link. Phase 5 makes it
**safe and ready to put on the public internet, hosted entirely on free plans**, and makes "deploy
your own" a short, documented path for anyone who forks it.

**User decisions (2026-11-25):**
- **Deploy-ready, not deployed.** The phase ends with everything needed to deploy, verified
  against a production-like local stack. No accounts are created and no deploy commands are run.
  The user deploys later; the smoke suite can then run against the real URLs.
- **Fully free hosting.** Vercel (Hobby) for `apps/web`, **Render free web service** for
  `apps/ws-server` (Docker), **Neon free** for Postgres. This replaces Fly.io from the base design,
  which no longer has a free plan. Hugging Face Docker Spaces need a paid plan, and Railway's
  free plan is $1/month of credit, so the demo could stop partway through a month.
- **Let it sleep.** Render's free plan stops the server after 15 min with no inbound traffic and
  takes about a minute to wake on the next HTTP request or WebSocket connection. There is no
  built-in keep-alive pinger. The README documents an optional external pinger and its trade-offs.
- **Wake-up copy.** While the server wakes, the board says **"Waking the server — this can take up
  to a minute"**. The words "free tier" never appear in the UI.

## 2. Goals, non-goals, anti-goals

**Goals**
1. The public ws-server can't be exhausted or abused cheaply. This hard gate comes from the Phase 2
   review and covers origin, connections, rooms, rates, buffers and awareness.
2. `/api/critique` can't be driven by other sites, and the user-key path is rate-limited.
3. The remaining Phase 4 persistence fixes are in.
4. Deploy artefacts: `apps/ws-server/Dockerfile`, a root `render.yaml` Blueprint, a documented
   Vercel setup, environment docs, and a README "Deploy your own" section.
5. A sleeping server reads as "waking up", not "broken".
6. Verification: the Docker image runs the real e2e smoke suite locally against Postgres, behind
   an origin allowlist, and the suite can target deployed URLs.

**Non-goals:** creating accounts, deploying, custom domains, horizontal scaling, multiple
ws-server instances, authentication/private boards, a keep-alive service, server-paid AI.

**Anti-goals:**
- Limits so tight that a normal session trips them. One person with a few tabs, a class behind
  one NAT, or a 4 MiB import must all work.
- A `/health` endpoint that touches the database. Render calls it repeatedly, so it would keep
  Neon awake and use up Neon's monthly compute.
- Any log line containing `DATABASE_URL`, its password, a key, or `WS_URL` userinfo.

## 3. Constraints (verified against platform docs, 2026-11-25)

- **Render free web service:** 512 MB RAM and 0.1 CPU. 750 instance hours per workspace per month;
  sleeping time doesn't count. It sleeps after 15 min with no inbound traffic (HTTP requests and
  WebSocket messages both count) and wakes in about a minute. Render sets `PORT` (default 10000).
  `maxShutdownDelaySeconds` is 1–300 (default 30). **`preDeployCommand` is unavailable on free.**
  Cloudflare sits in front of Render: `True-Client-IP` is overwritten with the real client address,
  but the leftmost `X-Forwarded-For` entry can be spoofed. `RENDER=true` is set in the environment.
- **Vercel:** overwrites `x-forwarded-for` / `x-real-ip` with the real client IP to prevent
  spoofing, and sets `VERCEL=1`. WebSockets can't be hosted there.
- **Neon free:** 0.5 GB storage per project, 100 CU-hours per month (about 400 h at 0.25 CU).
  Compute suspends after 5 min idle, so the first query after that is slow (sub-second to a few
  seconds) and idle pool clients get disconnected.
- **Existing behaviour that must hold:** API keys never go into the Y.Doc, awareness, logs, URLs or
  response bodies. Every phase ends with a green `npm run build` and Playwright. Node ≥ 24.

## 4. Approaches considered (hosting)

| Option | Verdict |
|---|---|
| **Render free + Neon + Vercel** | **Chosen.** Docker, `wss://`, a Blueprint for one-click forks. The cost is the cold start, softened by §6. |
| Koyeb free | Same sleep model, two regions, rougher fork path. No advantage. |
| Railway free ($1/mo credit) | Can run out partway through a month. Worse for a portfolio link than a slow first load. |
| Hugging Face Docker Space | Not free any more (needs PRO). |
| Oracle always-free VM | Always on, but needs a card and server upkeep: a bad fork experience. |
| Cloudflare Durable Objects | Free and no sleep, but means rewriting the ws-server for Workers. A new project. |
| Fly.io (base design) | No free plan. |

## 5. ws-server hardening

All limits are named constants with environment overrides (positive integers; an invalid value
logs a warning and uses the default), so a self-hoster can loosen them. The defaults are sized for
the 512 MB instance.

### 5.1 Who is connecting
- **Client IP** (`clientIp(req, env)`): `TRUSTED_IP_HEADER` (env, e.g. `true-client-ip`) if set
  (explicit config always beats platform detection, on both servers).
  Else `true-client-ip` when `RENDER=true`. Else the socket's remote address. Never the leftmost
  `X-Forwarded-For` entry.
- **Origin allowlist:** `ALLOWED_ORIGINS` is a comma-separated list of exact origins
  (`https://whiplash.vercel.app`). Checked in the `upgrade` listener, before any room is touched.
  A mismatch, or a missing `Origin` header while the list is set, is **accepted and then closed
  with 4403** "origin not allowed". (An HTTP 403 makes y-websocket retry forever.) Unset means
  allow all, which is the local-dev default; in that case the server logs one startup warning when
  `NODE_ENV=production`. The Render Blueprint requires the variable.
- *Builder's call:* whether to allow Vercel preview URLs (for example a suffix pattern). Default:
  exact matches only.

### 5.2 Caps (defaults)
| Limit | Default | When exceeded |
|---|---|---|
| `server.maxConnections` (TCP) | 500 | the socket is refused by Node |
| Open WebSockets per client IP | 50 (a class behind one NAT fits) | accept, then close **4430** "too many connections" (**permanent**, no retry) |
| Rooms in memory (connected, loading *and* idle-lingering all count) | 50 | at the cap, first **evict the least-recently-used idle room** (no connections) whose flush succeeds, honouring §8.2 backoff; a dirty room that can't flush is not evictable. Only if nothing is evictable: close **4503** "server busy" (existing rooms still join) |
| New rooms created per client IP | 10 per minute | close **4429** |
| Connections per room | 50 | close **4503** |
| Awareness client ids one connection may control | 4 | close 1003 (a protocol violation, like other bad messages) |
| Message rate per connection | token bucket: 120 msg/s sustained, burst 600 (a drag sends ~30 cursor + up to 60 doc updates/s) | close **4429** "rate limited" |
| Byte rate per connection | token bucket: 1 MiB/s sustained, burst 8 MiB (fits a 4 MiB import) | close **4429** |
| Pre-load queue per connection | 256 messages **and** 4 MiB | close 1013 (existing) |
| Pre-load queue, process-wide | 64 MiB total | close 1013 |
| Outbound backlog (`bufferedAmount`) per connection | 4 MiB, checked on each send and each heartbeat | `terminate()` |
| Outbound backlog, process-wide | 64 MiB total (sum of `bufferedAmount`, sampled on send/heartbeat) | new connections close **4503** until it drops |

Worst-case encoded room size is 50 × 4 MiB = 200 MB. Yjs heap is a multiple of that, but real boards are far below the cap. The process-wide byte budgets bound queues and backlogs regardless of connection count. The byte-rate burst is a token count, not memory.
`NODE_OPTIONS=--max-old-space-size=384` is set in the image.

### 5.3 Bad frames
- After a connection is rejected (1003/4429/4413/4403), later frames from it are ignored. It is
  remembered in a `WeakSet` and `terminate()`d if it hasn't closed within 1 s.
- Rejection log lines are rate-limited process-wide: at most 1 line per second, plus a
  `suppressed N` count line when the window rolls. A flood can't fill the log.

### 5.4 Ports, WS_URL, paths
- Listen port: `WS_PORT`, else `PORT` (Render), else 1234. An invalid value is still a startup error.
- `parseRoomFromPath` stays strict (`/<room>`). On the web side, `resolveWsUrl` **rejects** a
  `WS_URL` with userinfo, a query, a hash, or a non-root path. It warns and falls back exactly like
  today's invalid-URL path, because the client appends `/<room>` and the server would 4400 every
  room. The warning never prints userinfo.
- In production (`NODE_ENV=production`), an unset `WS_URL` logs one warning at request time:
  without it, a Vercel deploy points at localhost and shows Offline.

### 5.5 `/health`
`GET /health` returns `200` with JSON `{"ok":true,"persistence":"postgres"|"pglite"|"disabled",
"rooms":<n>}`. It **never queries the database**. It never returns 200 once shutdown has begun
(503 for any request that still reaches it); the shutdown order itself is unchanged.
Render's `healthCheckPath` is `/health`.

## 6. Waking-up experience (web)

- New runtime env `WS_SERVER_SLEEPS` (`"true"` enables it; Vercel sets it, local dev doesn't). It is
  passed to the client the same way `WS_URL` is: read at request time, never inlined.
- When enabled, **until the first successful connection of the page's session**, the connection
  pill shows **"Waking the server…"** (amber) instead of "Offline". The board area shows a
  non-blocking banner: **"Waking the server — this can take up to a minute"**. After 90 s without
  a connection, it falls back to the normal "Offline" state. Once a connection has opened,
  behaviour is exactly as today: a later drop shows "Connecting…"/"Offline", never "Waking".
- **Pre-warm:** with the flag on, the landing page (`/`) sends one fire-and-forget
  `fetch(<ws origin as https>/health, { mode: "no-cors" })` on load. The server starts waking while
  the visitor reads the page or clicks "New board".
- The board stays fully usable offline while waking (the existing local-first Y.Doc). Edits merge
  when the connection opens.
- **Close codes → notices** (extends Phase 4's `closeNotice`): 4403 → "This site isn't allowed to
  connect to the collaboration server." (permanent: no retry loop toast spam). 4429 → "You're
  sending changes too fast; reconnecting shortly." 4503 → "The server is busy. Trying again…".
  4430 → "Too many open connections from your network. Close some tabs and reload." (permanent).
  **Retry policy:** `reconnect.ts` currently treats all of 4400–4499 as permanent. 4429 and 4503
  become *retryable after a cool-down* (10 s, then the provider's normal backoff), so an immediate
  reconnect doesn't trip the limit again. 4403, 4413 and 4430 stay permanent.
- **Presence stack cap:** at most 5 avatars, then a "+N" chip whose tooltip lists the rest.

## 7. `/api/critique` hardening (web)

- **Origin check** on `/api/critique` and `/api/critique/test`. A request whose `Origin` header is
  present and doesn't match the request's own origin (from `x-forwarded-host`/`host` and
  `x-forwarded-proto`) gets `403` with code `bad_request`. A missing `Origin` is allowed: browsers
  always send it on these POSTs, and non-browser callers are covered by the rate limits.
- **Trusted client IP:** `clientIp(req)` uses `TRUSTED_IP_HEADER` if set, else `x-real-ip` when
  `VERCEL=1`, else `'local'`. The leftmost-XFF logic is removed.
- **User-key path rate limit:** 60 requests per 10 min per IP (user decision, 2026-11-25: 30 is
  too tight for a class or office sharing one address; 60 is still far too slow to be useful as a
  relay). `/api/critique/test` draws from the same bucket. Keyed by IP, not by key, because fake keys
  would bypass a per-key limit. The server-key path stays 10 per 10 min. Same 429 shape.
- **Base URLs for OpenAI-compatible providers** (user-approved, 2026-11-25) stay open to any public https host (OpenRouter,
  Groq and similar are legitimate). The existing URL guard, the 90 s timeout and the per-IP limit
  bound the abuse. *My call:* an allowlist would break the feature for most users; logged in
  DECISIONS.
- Hosted env: `CRITIC_DEFAULT_PROVIDER=rules`, no AI keys.

## 8. Persistence carry-overs (from Phase 4)

1. **Pre-load queue bytes** are capped (§5.2).
2. **An explicit flush respects backoff:** the last client leaving a room schedules a save at
   `max(now, backoff deadline)` instead of saving immediately, so a join/leave loop can't hammer a
   failing database.
3. **Shutdown is the only writer:** once `flushAll` starts, the debounced and explicit save paths
   stop writing; each dirty room is saved by `flushAll` at most once.
4. **In-flight saves before `store.close()`:** a save `flushAll` counted as missed is awaited up to
   the remaining deadline, then abandoned explicitly. `store.close()` never races a live query.
5. **Migrations:** they still run at startup, because a single instance is safe and Render free
   has no pre-deploy step. A `db:migrate` script is added for running them by hand against Neon.
   Startup failure reasons read `err.cause` / `err.code` and an `AggregateError`'s `errors`, so an
   unreachable database reports, for example, `ECONNREFUSED` or `password authentication failed`,
   never drizzle's bare "Failed query".
6. **Redaction** also covers key=value DSNs (`password=…`, `user=…` fragments).
7. **The pool's `'error'` handler** logs one redacted line. Neon suspending idle clients is expected
   and logged at most once a minute.
8. **Pool sizing for Neon:** `max: 5`. The connection string is Neon's direct (non-pooler) URL with
   `sslmode=require`. The README says so.

## 9. Deploy artefacts

- **`apps/ws-server/Dockerfile`:** multi-stage on `node:24-slim`. Workspace-aware `npm ci` for the
  ws-server only, `tsc` build, production deps only in the final stage, includes `drizzle/`, runs as
  the `node` user, `CMD ["node","dist/index.js"]`, `NODE_ENV=production`. A `.dockerignore` keeps
  `.data/`, `node_modules`, `.env*` and `apps/web` out of the context.
- **`render.yaml`** (repo root): one `web` service. `runtime: docker`, `plan: free`,
  `dockerfilePath: ./apps/ws-server/Dockerfile`, `dockerContext: .`, `healthCheckPath: /health`,
  `maxShutdownDelaySeconds: 30` (the 10 s flush + 1 s close grace fit with room to spare), and a
  build filter on `apps/ws-server/**`. Env: `DATABASE_URL` and `ALLOWED_ORIGINS` as `sync: false`
  (prompted on creation).
- **`docker-compose.yml`:** adds a `ws-server` service built from the Dockerfile (depends on
  `postgres`, `stop_grace_period: 15s`) behind a compose profile, so `docker compose up postgres`
  keeps working for development.
- **Vercel:** no `vercel.json` unless the builder finds one is needed. The README gives the settings:
  Root Directory `apps/web`, and env `WS_URL=wss://<service>.onrender.com`, `WS_SERVER_SLEEPS=true`,
  `CRITIC_DEFAULT_PROVIDER=rules`.
- **`.env.example`:** adds `ALLOWED_ORIGINS`, `TRUSTED_IP_HEADER`, `WS_SERVER_SLEEPS`, `PORT`
  (note), and the limit overrides (commented).
- **README "Deploy your own":** Neon (create a project, copy the direct URL), Render (Blueprint
  button, paste `DATABASE_URL` and `ALLOWED_ORIGINS`), Vercel (import, root dir, env), then the
  smoke suite against the URLs. Plus "Using a local model (Ollama) on the hosted site": local
  providers are called browser-direct and never reach the server. The visitor starts Ollama with
  `OLLAMA_ORIGINS=https://<site>` (or `*`). Chrome may ask for local-network permission. Chrome or
  Firefox is recommended, since Safari may block an https page calling `http://localhost`. Plus "Keeping it awake (optional)": an external pinger every 10 min
  uses the whole 750 h workspace allowance, Render may suspend unusual traffic, and forks inherit
  nothing.
- **DECISIONS.md:** Fly → Render; let it sleep plus the wake-up UX; migrations at start (no free
  pre-deploy); trusted IP headers per platform; open base URLs; `/health` never hits the database.
- **Roadmap:** remove the Fly references, and mark the carried items done.

## 10. Verification

- **Unit (Vitest), test-first:** every cap and close code in §5.2 (fake timers for token buckets),
  origin allowlist accept/reject/missing, `clientIp` per platform, the rate-limited log, the
  ignore-after-reject handling, `PORT`/`WS_PORT` precedence, `/health` shape and 503 while closing,
  `resolveWsUrl` rejections, the wake-up state machine (first connect vs later drops, 90 s
  fallback), close-code notices, the avatar cap, the critique Origin check and user-key limit, the
  §8 persistence fixes, and DSN redaction.
- **E2E (Playwright):** existing suites stay green. New:
  - `deploy-stack` (opt-in, `E2E_DOCKER=1`, run in CI): builds the image, starts compose
    (Postgres + ws-server container with `ALLOWED_ORIGINS` set), then runs the smoke subset (create
    a board, two-peer sync, reload persistence) through `next start` pointed at the container. It
    also asserts a foreign-origin socket is closed with 4403.
  - `waking` spec: with `WS_SERVER_SLEEPS=true` and the ws-server started ~5 s late, the wake copy
    shows, then the pill goes Live and edits made while waking sync.
  - Smoke target: the smoke subset honours `E2E_BASE_URL` / `E2E_WS_URL`, so the user can run it
    against the real deployment later.
- **CI:** a separate `deploy-stack` job on every PR, on its own runner (no port clash with the
  existing job's Postgres service), in parallel with the main job. It builds the image and runs the spec.
- **Gate:** `npm run build`, all unit tests, full Playwright, all green.

## 11. Builder-check rulings (my calls)
- The room cap counts every room in memory. Clean idle rooms are evicted least-recently-used first, before any connection is refused. New rooms are also limited per IP.
- The per-IP socket cap is raised from 20 to 50 and gets its own permanent close code, 4430.
- Pre-load queues and outbound backlogs get process-wide 64 MiB budgets. The per-connection caps are halved to 4 MiB.
- 4429 and 4503 retry after a 10 s cool-down. 4403, 4413 and 4430 are permanent.
- `/health` never returns 200 while closing. The shutdown order is unchanged.
- `TRUSTED_IP_HEADER` beats platform detection everywhere.
- `deploy-stack` runs as its own CI job on every PR.

## 12. Left to the builder
- Exact token-bucket implementation and where the rate checks sit in `setupConnection`.
- Wording of log lines (subject to the redaction anti-goal).
- Whether the "+N" chip is a popover or a tooltip.
- Whether Vercel needs a `vercel.json` for the monorepo install.
