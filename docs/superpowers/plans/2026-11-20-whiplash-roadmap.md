# Whiplash Roadmap (cross-phase plan)

> **For agentic workers:** This is the phase map. Each phase has its own detailed plan
> (`docs/superpowers/plans/2026-11-20-phase-<n>-*.md`), written just before that phase starts,
> against the code that exists by then. Execute one phase plan at a time with
> superpowers:subagent-driven-development, each in its own git worktree.

**Spec:** `docs/superpowers/specs/2026-11-20-whiplash-design.md`

## Global Constraints (apply to every phase)

- Node 24; npm workspaces; root scripts `dev`, `build`, `test`, `e2e`, `typecheck`, `lint`.
- `CLAUDE.md`: nodes, edges, component defs, critiques live in the `Y.Doc`; live cursors in Awareness.
  Never React `useState`/`localStorage` for diagram state. Per-user UI state (selection, viewport,
  measured sizes, open panels, drafts, AI settings) is allowed outside the doc.
- `CLAUDE.md`: a phase is done only when `npm run build` and that phase's Playwright spec pass.
  Merge the phase branch to `main` only then.
- Versions: `next@16`, `react@19`, `tailwindcss@4`, **`@xyflow/react@^12.12` (not 13: released
  2026-11-16, docs not yet in Context7; revisit later)**, **`yjs@^13.6` only (never `yjs@14`
  prereleases or `@y/y`)**, `y-websocket@^3` (client only), `y-protocols@^1`, `zod@^4`,
  `motion@^14` (UI chrome only), `vitest`, `@playwright/test`, `drizzle-orm` + `pg`,
  `@anthropic-ai/sdk@^1`.
- Check library APIs with Context7 (`resolve-library-id` → `query-docs`) before first use in a task.
- Default AI model `claude-opus-5-5`. Ports: web `3000` (e2e `3100`), ws `1234` (e2e `1334`).
- Room id regex `^[A-Za-z0-9_-]{1,64}$`.
- Every corrected suboptimal choice gets an entry in `/DECISIONS.md` (date, context, choice caught, fix, why).
- `data-testid` naming: kebab-case, `<area>-<thing>` (e.g. `palette-item-postgres`, `inspector-rps`).

## Phases

| Phase | Branch / worktree | Delivers | Exit e2e |
|---|---|---|---|
| 1a | `phase-1a-canvas` | Monorepo, web app, domain types + catalog, Y.Doc layer, canvas, palette DnD, inspector, notes/groups, edges, export/import, undo | `e2e/phase-1a.spec.ts` |
| 1b | `phase-1b-custom-components` | `componentDefs` map, drawing pad (roughjs + perfect-freehand), custom component dialog, palette "This board" section, def edit/delete | `e2e/phase-1b.spec.ts` |
| 2 | `phase-2-multiplayer` | `apps/ws-server` (own typed y-protocols server, see DECISIONS), `WebsocketProvider`, awareness cursors, presence, status, temporary `?room=` | `e2e/phase-2.spec.ts` (two contexts) |
| 3 (done 2026-11-23) | `phase-3-critic` | rules engine (role-based), patches, critique reconcile, `/api/critique`, providers (anthropic, openai-compatible, browser-direct localhost, mock), URL guard, settings panel, critique panel | `e2e/phase-3.spec.ts` (mock provider) |
| 4 (done 2026-11-24) | `phase-4-persistence` | `/` landing, `/board/[roomId]`, Drizzle + Postgres, debounced persistence (10 s / max 30 s), shutdown flush, README + Mermaid, LICENSE, CI | `e2e/phase-4.spec.ts` (ws restart) |
| 5 | `phase-5-deploy` | ws-server hardening (origin allowlist, caps, rates), Dockerfile + `render.yaml` (Render free), Vercel settings, Neon notes, waking-up UX, deploy-stack e2e against Docker or deployed URLs (deploy-ready, not deployed; see `2026-11-25-phase-5-deploy-design.md`) | `e2e/deploy/deploy-stack.spec.ts` (`npm run e2e:deploy`) |

## Cross-phase interfaces (fixed in 1a unless noted; later phases extend, never rename)

- `apps/web/src/domain/roles.ts`: `type Role`, `ROLES: readonly Role[]`.
- `apps/web/src/domain/catalog.ts`: `type CatalogEntry`, `CATALOG`, `getCatalogEntry(kind)`.
- `apps/web/src/domain/topology.ts`: `TopologySchema` (zod), `type Topology`, `TopologyNode`, `TopologyEdge`.
  1b adds `componentDefs` and `ComponentDefSchema`/`ShapeSchema`.
- `apps/web/src/doc/*`: `getBoardMaps(doc)`, node/edge ops, `docToTopology`, `loadTopology`,
  `createFlowStore`, `createBoardUndoManager`. Transaction origins are exported constants in
  `doc/origins.ts`: `LOCAL_ORIGIN`, `IMPORT_ORIGIN` (1a), `FIX_ORIGIN`, `RECONCILE_ORIGIN` (3).
- Phase 2 swaps the doc source from "local Y.Doc" to "Y.Doc + WebsocketProvider" behind
  `useBoardDoc(roomId)`. Components keep receiving a `Y.Doc` and don't change.
- Phase 3 rules consume `Topology` only (pure), never the `Y.Doc`.

## Carried from Phase 3

- **Phase 4:** the `critiques` map is persisted with the doc, as part of the snapshot.
- **Phase 5 (done 2026-11-25):** rate-limit keying uses the first `x-forwarded-for` hop, which a client can spoof. Deploy hardening must use a trusted proxy hop or a platform IP header (see DECISIONS, "Known limitations (Phase 3)").
- **Phase 5 (done 2026-11-25):** abuse controls for proxying with a user-supplied key. The user-key path of `/api/critique` has no rate limit, and the server can be made to fetch arbitrary public https hosts (the URL guard blocks only non-public addresses and non-https URLs). Add a limit on that path and decide whether to restrict OpenAI-compatible base URLs.
- **Phase 5 (done 2026-11-25):** an `Origin` check on `/api/critique` (and `/api/critique/test`), so other sites cannot drive the server's key or its outbound fetches from a visitor's browser.

## Carried from Phase 4

- **Phase 5 (done 2026-11-25):** the pre-load queue bounds the message count (256), not bytes. At the 5 MiB `maxPayload` that is about 1.28 GB per connection in the worst case. Bound the queued bytes too.
- **Phase 5 (done 2026-11-25):** an explicit flush (the last client leaving a room) bypasses the save backoff, so a join/leave loop can hammer a failing database. Respect the backoff on that path.
- **Phase 5 (done 2026-11-25):** a shared Postgres (Neon) wants migrations as a deploy step rather than at server start (resolved: Render free has no pre-deploy step, so they stay at start, plus a `db:migrate` script), and an unreachable database should report its cause rather than drizzle's `Failed query`.
- **Phase 5 (done 2026-11-25):** log redaction covers a URL-form `DATABASE_URL` only. A key=value DSN (`host=… password=…`) is not redacted, so its password fragment could reach a log line.
- **Phase 5 (done 2026-11-25):** shutdown takes up to a 10 s flush plus a 1 s close grace, which exceeds `docker stop`'s default 10 s. Set `stop_grace_period` (compose) to at least 15 s; on Render, `maxShutdownDelaySeconds` (30).
- **Phase 5 (done 2026-11-25):** an in-flight save of a room that `flushAll` counted as missed can outlive `store.close()`. Await or abandon it explicitly before closing the store.
- **Phase 5 (done 2026-11-25):** the pool's `'error'` handler swallows idle-client errors without a log line. Log them (redacted).
- **Phase 5 (done 2026-11-25):** an unreachable Postgres's reason shows drizzle's "Failed query" or an empty `AggregateError`. Read `err.cause` / `err.code` (and an `AggregateError`'s `errors`) for the real reason.
- **Phase 5 (done 2026-11-25):** against a failing store, shutdown saves a room twice (reported by the Phase 4 final review). Once the shutdown flush starts, it should be the only writer for each room.

## Carried from Phase 5 (follow-ups, none blocking)

Deferred minors from the Phase 5 task and final reviews.

**Security and logging**
- `redact.ts`: whitespace is collapsed before redaction. A secret containing repeated whitespace that a driver error echoes could slip through. Redact first, then collapse.
- Redaction gaps:
  - a `user=` value is redacted everywhere it appears in a line;
  - a malformed `%`-escape in a URL password skips the query-password redaction (the whole URL is still redacted);
  - an `sslpassword` query key is not covered.
- A rejected `WS_URL` is logged with its query and hash intact. Only the userinfo is masked.
- `TRUSTED_IP_HEADER` set but missing on a request falls back to a shared `'local'` bucket with no warning. The header value is used whole, without splitting on commas.

**ws-server**
- `rateLog` drops the final `suppressed N` line when a flood stops.
- `canAdmit` duplicates `admit`'s eviction predicate, so the two can drift apart.
- `admit()` updates the least-recently-used order for a room whose connection is then refused by the per-room cap.
- An identical-state, higher-clock awareness re-send of another connection's id over-counts toward the cap. It errs on the safe side.

**Web**
- The landing page `/` is always rendered per request.
- The pill briefly reads "Live" when a socket opens and is then refused.
- The wake timer sends a redundant notify after the connection opens.

**Tests and CI**
- The after-rejection tests rely on ws's private `_socket`.
- The join/leave timing assertion may flake on a slow machine.
- Tests are missing for cool-down timer replacement and for a 4503 reconnect.
- An unused `eslint-disable` was removed in Task 6. Check it does not come back.
- The deploy e2e 4403 check waits for the timeout instead of failing fast.
- The compose logs poll omits `COMPOSE_ENV`.
- The Render `buildFilter` does not watch the root `package.json` or `.dockerignore`.
- The main e2e suite showed 2–4 random failures under heavy machine load (load average about 21) and passed 97/97 at normal load.
- The remote smoke mode (`E2E_BASE_URL` / `E2E_WS_URL`) has never run against a real deployment.
