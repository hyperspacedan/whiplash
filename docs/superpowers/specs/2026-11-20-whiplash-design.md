# Whiplash — Design

*Real-time architecture canvas with a deterministic + AI design critic.*
Date: 2026-11-20 · Status: draft for approval

## 1. Intent

Engineers sketch system architecture diagrams together, live, on a shared canvas. They use any
component they need: a broad built-in catalog, plus custom components they define with
a name, description, and a hand-drawn icon. A critic reviews the whole design and shows
problems as red highlights on the exact nodes involved, with one-click fixes. You don't get a
wall of text.

The **AI is the primary critic**. It reads every component (built-in or custom, with its
description and metadata) and every connection, and critiques across all of system design. A
small set of **deterministic rules** is a free safety net. They catch structural patterns (SPOFs,
unbounded DB traffic, cycles, overload) with no key, but they don't cover design judgment
(consistency, auth boundaries, caching strategy, hot partitions, cost, observability…). That
judgment is the AI's job. *(User confirmed this framing.)*

**Why:** a portfolio prototype, open-source. Two audiences:

1. **Viewers** (recruiters, engineers) who open a live demo or watch a GIF. The first
   minute has to impress: smooth multiplayer, a critic that clearly "gets" the diagram.
2. **Cloners** who run it locally. It has to work end to end with almost no setup
   (`docker compose up` + one command), even **without any AI key**.

The codebase is itself part of the showcase: typed throughout, tested, and with a `DECISIONS.md`
that shows the architectural reasoning.

## 2. Goals, non-goals, anti-goals

**Goals**
- Drag-and-drop architecture canvas with a searchable catalog of ~20–25 built-in components
  (including the six from the original spec), editable labels, capacity/RPS metadata, and
  animated edges.
- **Insert custom component:** name, optional description, optional "acts like" role, and an
  icon drawn in an Excalidraw-style drawing pad (basic shapes + freehand). Board-scoped, shared
  with collaborators, reusable from the palette.
- Sticky notes and group boxes (e.g. "VPC", "us-east-1") for annotation the AI can also read.
- Real-time multiplayer via Yjs: concurrent edits merge without conflicts; live cursors with names/colors.
- A critic that always works (deterministic rules) and gets better with an AI provider
  (Anthropic, or any OpenAI-compatible endpoint including local Ollama).
- A shared, de-duplicated critique panel that everyone in the room sees, with issues that
  auto-resolve as the diagram is fixed.
- Room URLs; board state survives page refreshes and WebSocket-server restarts (Postgres).
- Clean JSON topology export.
- Every phase ends with a passing `npm run build` and a Playwright test (from `CLAUDE.md`). CI runs both.

**Non-goals**
- User accounts, auth, permissions. Anyone with the room URL can edit (Excalidraw-style).
- Free-hand drawing on the main canvas. Drawing happens **only inside the custom-component
  dialog** (user decision). The main canvas stays nodes, edges, notes, and groups, all of which
  the AI can understand.
- The AI "seeing" the drawn icons. It reasons from name, description, role, and metadata.
- Horizontal scaling of the WebSocket server (single instance is fine).
- Server-paid AI on the public demo.
- Version history / time travel UI.
- Mobile editing (must not break at phone width, but the canvas is a desktop experience).

**Anti-goals** (failure even if it "works")
- An API key leaking to other collaborators, logs, or the database.
- A cloner who can't see the critic do anything because they have no key.
- The AI being able to corrupt the shared board with an arbitrary mutation.
- Laggy or jumpy multiplayer dragging.
- Diagram state living in React `useState` / `localStorage` (violates `CLAUDE.md`).

## 3. Constraints

- **Layout** (`CLAUDE.md`): `/apps/web` (Next.js) and `/apps/ws-server` (Node WebSocket server).
- **State** (`CLAUDE.md`): nodes, edges, and live cursors live in a `Y.Doc` (`Y.Map` for
  nodes/edges, Awareness for cursors). Never in React `useState`. This applies from Phase 1:
  the single-player canvas already uses a local `Y.Doc`, and Phase 2 only attaches a provider.
- **Stack** (user-chosen): Next.js App Router + TypeScript, `@xyflow/react`, Tailwind CSS, Yjs +
  `y-websocket` client, Node `ws` server, PostgreSQL, Zod, Anthropic SDK + OpenAI-compatible.
- **Library fact (verified via Context7):** the user's spec names `y-websocket/bin/utils`, but
  that server code no longer ships in `y-websocket`. It lives in **`@y/websocket-server`**
  (`setupWSConnection`, `setPersistence` from `@y/websocket-server/utils`). This is the first
  `DECISIONS.md` entry.
- **Process** (user-requested): brainstorm → plan → TDD, subagent-driven development, each
  phase in its own git worktree, merged to `main` only when its build + Playwright test pass.
  Library usage is checked against current docs via Context7, not from memory.
- **Default AI model:** `claude-opus-5-5`, configurable.
- Node 24 locally; Docker available for Postgres.

## 4. Approaches considered

### 4.1 AI provider (chosen: C)
- A. Anthropic SDK only: simplest and most reliable structured output, but requires an Anthropic key.
- B. OpenAI-compatible only: anyone can run it (incl. free local Ollama), but weaker models
  produce malformed JSON and need repair loops.
- **C. Both behind one small interface, selectable at runtime.** *Picked by the user* for
  flexibility; Anthropic is the default for the hosted demo. Plus a "rules only" mode that needs no key.

### 4.2 Canvas ↔ shared state binding (one sensible way)
React Flow renders from a snapshot derived from the `Y.Doc`. Every change React Flow reports
(`onNodesChange`/`onEdgesChange`/`onConnect`), including intermediate drag positions, is written into the
`Y.Doc` inside a transaction, and observers re-derive the snapshot. *Rejected:* a local
working copy synced on drag end. It violates `CLAUDE.md` and makes remote drags jump.

### 4.3 Persistence (chosen: A)
- **A. Full-state snapshot, one row per room.** Debounced write of `Y.encodeStateAsUpdate(doc)`.
  *Picked by the user.* Simple, inspectable, and matches the spec. Trade-off: a hard crash
  (`kill -9`) can lose up to the debounce window.
- B. Append-only update log + periodic compaction. Loses nothing, but adds tables, a compaction job,
  and test surface for little visible benefit.

### 4.4 Animation
**Motion (`motion/react`)** for UI chrome only: critique panel enter/exit/reflow
(`AnimatePresence` + `layout`), settings dialog, sidebar, toasts, and a one-off pulse when a node
is newly flagged. **Not** for node positions or edges: React Flow owns node transforms, and
high-frequency remote drag updates would fight Motion layout animations. Edges animate with
CSS/SVG dash offset. `useReducedMotion` downgrades to fades. *(User agreed to use Motion; the
scope split is my call.)*

## 5. Decided design

### 5.1 Repository
npm workspaces monorepo:
```
/apps/web          Next.js app (canvas, critique API route, rules, patches)
/apps/ws-server    Node ws + @y/websocket-server + Drizzle/Postgres persistence
/docker-compose.yml  Postgres
/DECISIONS.md  /README.md  /LICENSE (MIT)  /.github/workflows/ci.yml
/docs/superpowers/specs, /docs/superpowers/plans
```
Root scripts: `npm run dev` (both apps concurrently), `npm run build`, `npm test`, `npm run e2e`.
ORM: **Drizzle** (native `bytea`, lightweight, no binary engine). *My call.*

### 5.2 Components, roles, and metadata

**Roles.** Every component has a `role`, the behavioral category the rules engine reasons about:
`client`, `edge` (CDN/DNS/WAF), `gateway`, `loadBalancer`, `service`, `worker`, `database`,
`cache`, `queue`, `stream`, `storage`, `search`, `external`, `other`.

**Built-in catalog** (static, versioned in code; each entry: `kind`, display name, role, icon,
accent color, short description that is also sent to the AI). It must include the six original
kinds, `apiGateway`, `loadBalancer`, `microservice`, `postgres`, `redis`, `queue`, plus roughly:
web client, mobile client, CDN, DNS, WAF, auth service, worker, cron/scheduler, MySQL, NoSQL
(document/KV), object storage, search index, event stream (Kafka-style), data warehouse,
external/3rd-party API, notification service. The exact list is the builder's call, at ~20–25 entries.
The palette sidebar groups them by role and has a search box.

**Custom components** (see 5.2a) appear in a "This board" palette section and are placed like
built-ins. `kind` = `custom:<defId>`, role = the definition's `actsLike` (default `other`).

**Annotation nodes** *(my call)*: `note` (sticky note, free text, no handles) and `group` (a
resizable labeled box, e.g. "VPC", "us-east-1"; nodes dropped inside become its children via React
Flow parent nodes). Both are sent to the AI (group membership as context). Rules ignore them.

**Node data** (components; notes/groups use only `label`/`text` and size):

| field | type | notes |
|---|---|---|
| `label` | string | editable inline (double-click) |
| `rps` | number \| null | expected incoming requests/sec |
| `capacityRps` | number \| null | max sustainable requests/sec |
| `replicas` | integer ≥ 1 | default 1; drives SPOF rule |
| `notes` | string | optional free text, also sent to the AI |

Nodes show icon, label, kind name, `rps / capacity`, and a replica badge (e.g. `×3`).
Metadata is edited in a node inspector panel when a node is selected.

### 5.2a Insert custom component (dialog with drawing pad)
Toolbar button **"+ Custom component"** opens a dialog:
```
┌─ New custom component ───────────────────────────────────────┐
│ Name*        [ Vitess cluster                         ]      │
│ Description  [ Sharded MySQL; 4 shards, vtgate routing  ]    │
│ Acts like    [ database ▾ ]   (used by the free rules)       │
│ Icon:                                                        │
│  [▭][◯][◇][／][→][T][✎ pen][⌫]  color ●●●●●  stroke ─ ━     │
│  ┌──────────────────────────┐                                │
│  │      (drawing pad)       │   preview at node size: [icon] │
│  └──────────────────────────┘                                │
│  undo · redo · clear                       [Cancel] [Create] │
└──────────────────────────────────────────────────────────────┘
```
- Tools: select/move/resize/delete, rectangle, ellipse, diamond, line, arrow, text, freehand pen.
  Small fixed palette of stroke colors, two stroke widths, optional fill.
- **Hand-drawn look** *(my call)*: shapes rendered with `roughjs` (stable per-shape seed so they
  don't wobble on re-render), freehand strokes smoothed with `perfect-freehand`. These are the
  libraries Excalidraw itself uses; confirm current APIs via Context7.
- Stored as **vector shape JSON** (not raster) in a fixed coordinate box (e.g. 0–100), rendered
  as inline SVG: crisp at any zoom, small enough to sync. A def with no drawing gets a default
  glyph (first letter in a rounded box).
- The drawing pad's in-progress state is local dialog UI state; on **Create/Save** the whole
  definition is written to the `Y.Doc` in one transaction.
- Edit/duplicate/delete a definition from its palette entry. Editing updates every instance (nodes
  reference `defId`). Deleting a definition that's in use asks for confirmation and converts those
  nodes to a generic "Custom (deleted)" kind that keeps their label. *My call.*
- Size limit per definition (e.g. 200 shapes / 20 KB) to keep the doc light.

Edges have a `kind`: `traffic` (default, animated dashes flowing source→target) or
`replication` (static dashed, no arrow animation, used to link a primary to a replica).
Edges are created by dragging between handles; the edge kind is switchable in an edge inspector.

### 5.3 Shared document shape (`Y.Doc`)
```
doc.getMap('nodes')     : Y.Map<nodeId, Y.Map>   per-node Y.Map with keys:
                            kind, position {x,y}, parentId?, size? {w,h} (groups/notes),
                            data: Y.Map(label, rps, capacityRps, replicas, notes | text)
doc.getMap('edges')     : Y.Map<edgeId, {id, source, target, kind, label?}>   (plain JSON values)
doc.getMap('componentDefs') : Y.Map<defId, {id, name, description, actsLike, drawing: Shape[]}>
                            (plain JSON values, replaced whole on save)
doc.getMap('critiques') : Y.Map<fingerprint, CritiqueIssue>            (plain JSON values)
doc.getMap('meta')      : Y.Map  (title, createdAt)
Awareness state         : { user: {name, color}, cursor: {x,y} | null }   (flow coordinates)
```
Nodes use nested `Y.Map`s so two people editing *different fields* of the same node (one drags,
one renames) both win. *My call.* Edges are rarely co-edited, so plain values are fine.

Selection, viewport, hover, and "which inspector is open" are per-user UI state and are **not**
diagram state; they may use React state. Cursor positions use flow coordinates so they line up
regardless of each viewer's pan/zoom.

Undo/redo: `Y.UndoManager` scoped to `nodes` + `edges` + `componentDefs`, tracking only the local client's
origins, so Ctrl+Z undoes your own edits (including an applied fix), never a collaborator's.

### 5.4 Export
"Export JSON" downloads a clean topology with React Flow internals stripped (`selected`,
`measured`, `dragging`, etc.):
```json
{ "version": 1,
  "componentDefs": [{ "id": "d1", "name": "Vitess cluster", "description": "Sharded MySQL…",
                      "actsLike": "database", "drawing": [ /* shapes */ ] }],
  "nodes": [{ "id": "n1", "kind": "postgres", "role": "database", "label": "orders-db",
              "position": {"x":0,"y":0}, "parentId": null,
              "rps": 800, "capacityRps": 1000, "replicas": 1, "notes": "" },
            { "id": "n3", "kind": "custom:d1", "role": "database", "label": "users-shards", "…": "…" }],
  "edges": [{ "id": "e1", "source": "n2", "target": "n1", "kind": "traffic" }] }
```
`role` is denormalized into each exported node (from the catalog or def) so consumers don't
need the catalog. The same shape is the input to the rules engine and the AI. For the AI,
drawings are stripped and catalog descriptions are attached. An "Import JSON" that replaces
the board is included because it doubles as a test-fixture loader and demo seeder. *My call.*

### 5.5 Deterministic rules (pure TypeScript, no I/O)
Input: topology JSON. Output: `RuleFinding[]`. Each has `rule`, `severity`, `nodeIds`, `edgeIds`,
`title`, `detail`, and an optional deterministic `fix` (patch list). Only `traffic` edges count for
traffic analysis; `replication` edges count only as redundancy. **Rules match on `role`, not
`kind`,** so they apply equally to built-ins and to custom components with an `actsLike` role.
Roles `client`, `external`, `other` and annotation nodes are never flagged.

1. **Single point of failure** (`spof`): a node with role `database`, `cache`, `queue`,
   `stream`, `loadBalancer`, `gateway`, or `service` that has inbound traffic, `replicas < 2`, and
   no `replication` edge to/from another node of the same role. Severity `high` for
   `database`/`loadBalancer`/`gateway`, otherwise `medium`.
   Fix: for `database`/`cache`, add a replica node of the same `kind` + a `replication` edge;
   for others, set `replicas` to 2.
2. **Unbounded traffic** (`unbounded_traffic`): a `traffic` edge from a `gateway` or
   `loadBalancer` directly to a `database`. Severity `high`.
   Fix: insert a built-in `redis` cache between them (`insertBetween`).
3. **Cyclic dependency** (`cycle`): each strongly connected component of size > 1 in the traffic
   graph, plus self-loops (Tarjan). Severity `medium`. No auto-fix (which edge to cut is a
   judgment call); highlights the nodes and edges.
4. **Over capacity** (`over_capacity`): `rps > capacityRps × replicas`. Severity `high` if
   > 1.0×, `low` warning at > 0.8×. Fix: raise `replicas` to `ceil(rps / capacityRps / 0.7)`.
   *My call:* adds a use for the RPS/capacity fields the spec asks for.

These run **in the browser on every doc change** (to auto-resolve issues; see 5.7) and
**on the server** inside `/api/critique`. The server recomputes them itself and never
trusts client-sent flags.

### 5.6 Fix patches (the only way the critic mutates the board)
A closed Zod discriminated union. Nothing else is accepted from rules or the AI:
```
addNode        { ref, kind, label, near?: nodeId, data? }        // ref = temp id for later ops
addEdge        { source: nodeId|ref, target: nodeId|ref, kind }
removeEdge     { edgeId }
updateNodeData { nodeId, field: 'label'|'rps'|'capacityRps'|'replicas'|'notes', value }
insertBetween  { edgeId, kind, label }   // splits A→B into A→new→B
```
`kind` in `addNode`/`insertBetween` must be a built-in catalog kind or an existing
`custom:<defId>`. The critic can't create new custom definitions.
Application: validate every referenced id exists in the current doc (refs resolve to fresh
nanoids). If any check fails, the fix button shows "Board changed. Re-run critique" and nothing
is applied. Otherwise apply all ops in one `doc.transact(…, 'critic-fix')` so collaborators see
one atomic change and it is undoable. New nodes are placed near `near` (or between the endpoints
for `insertBetween`) with a simple offset that avoids overlapping existing nodes.

### 5.7 Critique panel and issue lifecycle
Shared via `doc.getMap('critiques')`, keyed by **fingerprint** = `${category}:${sortedNodeIds.join(',')}`.

```
CritiqueIssue {
  fingerprint, category, severity: 'high'|'medium'|'low',
  title, detail, nodeIds[], edgeIds[],
  sources: ('rule'|'ai')[],            // merged when both found it
  fix?: Patch[], fixRationale?,
  status: 'open'|'resolved'|'dismissed',
  createdBy: {name,color}, createdAt, updatedAt
}
```
- `category` is a fixed enum: `spof`, `unbounded_traffic`, `cycle`, `over_capacity`, `latency`,
  `data_consistency`, `security`, `observability`, `other`. The AI must pick from it, so its
  issues dedupe against rule issues and against each other.
- **Run critique** (button) → rules + optional AI → results are upserted by fingerprint. Existing
  issues have their detail/fix merged and `sources` unioned; they're not duplicated.
- **Live rules (my call):** rule findings are *derived state*: they always mirror the current
  graph. Every client, on doc change (debounced ~300 ms), re-runs the rules and reconciles the
  `critiques` map:
  - a new rule finding → issue **created** (`sources: ['rule']`, `createdBy: {name:'Rules'}`);
  - a `resolved` rule issue whose fingerprint reappears (e.g. Ctrl+Z on a fix) → **reopened**;
  - an open issue whose rule fingerprint disappeared and has no `ai` source → `resolved`;
  - any issue referencing a deleted node → `resolved`.
  So the panel updates live while people edit. **Run critique** is what brings in AI issues.
  Without AI, it still refreshes and scrolls the panel.
  **Race safety:** reconciliation writes are deterministic functions of the graph. A client
  writes a key only if its computed value differs from what's stored, never overwrites
  `createdAt`/`createdBy` once set, and never touches `dismissed` issues (they stay dismissed
  while the fingerprint exists). Concurrent clients therefore converge on identical values and
  don't fight. The `critique-reconcile` origin is excluded from `Y.UndoManager`.
  AI-only issues stay open until dismissed, resolved by node deletion, or replaced by a re-run.
- **Dismiss** sets `dismissed`. A later critique that finds the same fingerprint stays dismissed
  unless the user reopens it from the Resolved/Dismissed section.
- Hover/click an issue → its nodes and edges glow red on everyone's own canvas, and click also
  pans/zooms to fit them. All open issues give their nodes a subtle red ring at all times; the
  hovered issue gets a strong highlight.
- Panel layout: grouped by severity, each issue shows title, short detail, source badges
  (`rule`, `AI`), who/when, `[Fix]` (if a fix exists), `[Dismiss]`. A collapsed "Resolved (n)" section.

### 5.8 AI critic
**Settings panel** (gear in the top bar). Per-user settings live in that browser's
`localStorage` (personal preferences, not diagram state; logged in `DECISIONS.md`):
- Provider: `Rules only` | `Anthropic` | `OpenAI-compatible`
- Base URL (OpenAI-compatible) with presets: OpenAI, OpenRouter, Ollama (`http://localhost:11434/v1`)
- Model (Anthropic default `claude-opus-5-5`)
- API key (masked, "stored only in this browser")
- **Test connection** button
- If the server has a configured provider (env vars), the panel shows "Using server default"
  and works with no input.

**Where the call runs:**
- **Base URL host is `localhost`/`127.0.0.1`:** the browser calls it directly. This is how a
  visitor's own Ollama works even on the hosted demo. If the call is CORS-blocked, the panel
  shows the fix: `OLLAMA_ORIGINS=<this site's origin> ollama serve`. README notes Chrome's
  local-network permission prompt.
- **Otherwise:** `POST /api/critique` on our server. A user-supplied key travels in a request
  header, is used for that one upstream call, and is never logged, persisted, or echoed back.
- **Outbound URL guard (my call, prevents the server being used to reach private addresses):** a
  user-supplied base URL used server-side must be `https:`. Its hostname is DNS-resolved and rejected if
  any address is loopback, private (RFC 1918 / ULA), link-local (incl. `169.254.169.254`),
  CGNAT, or unspecified. Redirects are not followed (`redirect: 'error'`). The server's own
  env-configured `OPENAI_BASE_URL` is trusted and skips the check. Unit-tested with a table of
  allowed/blocked hosts.

**Pipeline** (same module both places): topology JSON + server-computed rule findings →
prompt → structured output → Zod validation → map to `CritiqueIssue`s.
- Anthropic: `@anthropic-ai/sdk` `client.messages.parse()` with `output_config.format:
  zodOutputFormat(CritiqueSchema)`, model default `claude-opus-5-5`.
- OpenAI-compatible: a small `fetch` client using `response_format: {type:'json_schema'}`
  (falls back to `json_object`), then Zod validation. On failure, up to 2 repair retries that
  feed the Zod error back.
- **Post-validation guards:** drop any `nodeId`/`edgeId` that doesn't exist in the submitted graph;
  drop patches that fail the patch schema or reference unknown ids (keep the issue, just no fix).
- **What the AI sees:** every component's id, label, kind name, role, catalog description (built-ins)
  or user description (custom), metadata (`rps`, `capacityRps`, `replicas`, `notes`), group
  membership; every edge with its kind and optional label; sticky-note text; the board title.
  Drawings are never sent. Unknown or vague custom components are reviewed from their name and
  description. If the description is too thin to judge, the AI may raise an `other` issue asking
  for clarification instead of guessing.
- The AI is told the rule findings are ground truth: it should explain them better and propose
  fixes. It is the **primary** reviewer for everything else: latency, consistency, security and
  auth boundaries, data modeling/choice of store, caching strategy, fan-out, hot partitions,
  observability, cost.
- `/api/critique` response: `{ issues: CritiqueIssue[], provider, model, durationMs }`. When no
  provider is available, returns rule findings only (`provider: 'rules'`).
- **Cost policy (user decision):** the public hosted demo has **no server-side AI key**
  (`CRITIC_DEFAULT_PROVIDER=rules`). Visitors get live rules for free and bring their own key
  or local Ollama for AI. Server-key support remains for self-hosters, guarded by a simple
  in-memory per-IP limit (10 requests / 10 min), documented as single-process only.
- A `mock` provider (env `CRITIC_PROVIDER=mock`) returns canned valid output so tests and CI need no key.

### 5.9 Multiplayer
> **Superseded in part:** the server is our own small sync/awareness server on `y-protocols` + `yjs@13`, not `@y/websocket-server` (which pulls a `yjs@14` prerelease). See DECISIONS.md, "2026-11-20 — Own y-protocols WebSocket server instead of y-websocket's".

- Client: `WebsocketProvider` from `y-websocket`, room name = `roomId`, URL from `NEXT_PUBLIC_WS_URL`
  (default `ws://localhost:1234`).
- Server: `ws` `WebSocketServer` + `setupWSConnection` from `@y/websocket-server/utils`, doc name
  taken from the URL path. Room ids validated `^[A-Za-z0-9_-]{1,64}$`; anything else is rejected.
  `GET /health` returns 200.
- Awareness: random adjective-animal name + color from a fixed accessible palette, kept for the
  tab session (`sessionStorage`). The name is editable by clicking your avatar. Remote cursors render as
  colored arrows with name tags, throttled (~30 Hz) and smoothly interpolated. A presence stack of
  avatars sits in the top bar. Connection status indicator (connected / reconnecting / offline).

### 5.10 Persistence (Phase 4)
- Table `boards(room_id text primary key, state bytea not null, created_at timestamptz,
  updated_at timestamptz)` via Drizzle, migrations checked in.
- `setPersistence({ bindState, writeState })`:
  - `bindState`: load row → `Y.applyUpdate`. Subscribe to `update` → debounced save **10 s**
    after the last change, with a **max wait of 30 s** so a board under constant editing still
    saves. *My call.* The save upserts `Y.encodeStateAsUpdate(doc)`.
  - `writeState` (last client leaves): flush immediately.
  - `SIGINT`/`SIGTERM`: flush all dirty docs, then exit.
- If Postgres is unreachable, the server still syncs in memory and logs loudly (demo stays usable).

### 5.11 Routes
- `/`: landing page: one-line pitch, **New board** (→ `/board/<nanoid(10)>`), short feature list,
  link to GitHub.
- `/board/[roomId]`: the editor: top bar (title, presence, share/copy-link, export/import,
  settings, run critique), left palette sidebar, canvas, right critique panel, inspector
  (bottom or floating) for the selected node/edge.

### 5.12 Phases (each in its own worktree; each ends with `npm run build` + Playwright passing)
1. **Single-player canvas** (`apps/web`): Next.js + Tailwind + React Flow, local `Y.Doc`
   binding, built-in catalog with role-grouped searchable palette, notes and groups, inline labels,
   inspector, animated/replication edges, palette drag-and-drop, **custom component dialog with
   drawing pad**, export/import JSON, undo/redo. *E2E:* drag a node in, rename it, set RPS,
   connect two nodes; create a custom component (name, description, acts-like, draw a rectangle +
   a pen stroke), place it, and connect it; export, and the JSON matches the expected topology
   including the definition.
2. **Multiplayer** (`apps/ws-server` + provider): WebSocket server, room by URL query/temporary
   route, awareness cursors, presence, connection status. *E2E:* two browser contexts on one room.
   A node added/moved/renamed in one appears in the other, concurrent renames of different fields
   both persist, and each sees the other's cursor and name.
3. **Critic**: rules engine, patches, `/api/critique`, providers (Anthropic, OpenAI-compatible,
   browser-direct localhost, mock), settings panel, shared critique panel with auto-resolve,
   highlights, fixes. *Unit:* every rule, fingerprinting, patch validation/application, schema
   guards. *E2E (mock provider):* build gateway→postgres graph, run critique, both issues appear
   for **both** contexts with red nodes, click Fix on "unbounded traffic" → a Redis node is
   inserted and the issue resolves for both.
4. **Persistence & polish**: `/board/[roomId]` + landing, Drizzle + Postgres, debounced
   persistence, README (setup, env vars, Mermaid diagram of the CRDT sync + persistence flow,
   screenshots/GIF placeholder), MIT license, CI workflow. *E2E:* create board, edit, wait for
   save, restart ws-server, reload, and the board is identical.
5. **Deploy (user decision: hosted demo, no server-paid AI).** Targets *(my call)*: **Vercel**
   for `apps/web`, **Fly.io** for `apps/ws-server` (Dockerfile, `wss://` via Fly TLS, `/health`
   check, `SIGTERM` flush), **Neon** for Postgres (migrations run on deploy). Deliverables: Dockerfile,
   `fly.toml`, Vercel config, env docs, and a README "Deploy your own" section. The ws-server
   checks the `Origin` header against an allowlist. Hosted env: `CRITIC_DEFAULT_PROVIDER=rules`,
   no AI keys. *Verification:* the Playwright smoke suite runs against the deployed URLs
   (`E2E_BASE_URL`, `E2E_WS_URL`). Account creation and the actual deploy commands need the user's
   credentials and are confirmed with them before running.

### 5.13 Testing
- **Unit (Vitest):** rules (incl. custom components via `actsLike`), drawing-shape schema + SVG rendering, fingerprint/merge, patch schema + application on a real `Y.Doc`,
  topology export/import round-trip, Y.Doc ↔ React Flow mapping, persistence debounce (fake timers),
  AI output guards. Written test-first.
- **E2E (Playwright):** per phase as above, run against built apps (`next start` + compiled ws-server),
  Postgres from docker compose / CI service container.
- **CI (GitHub Actions):** install → lint/typecheck → unit → build → Playwright, with a
  Postgres service. No AI key needed (`CRITIC_PROVIDER=mock`).

### 5.14 `DECISIONS.md`
Append-only log. Each entry: date, context, the suboptimal choice that was caught (or nearly
made), the fix, why. Seeded with: `y-websocket/bin/utils` → `@y/websocket-server`; settings in
`localStorage` vs `Y.Doc` (keys must never sync); browser-direct calls for localhost providers;
fixed patch vocabulary instead of free-form AI mutations; snapshot persistence over an update log;
Motion scoped to UI chrome only.

### 5.15 Configuration
`DATABASE_URL`, `NEXT_PUBLIC_WS_URL`, `WS_PORT` (1234), `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
`OPENAI_BASE_URL`, `CRITIC_DEFAULT_PROVIDER` (`anthropic`|`openai`|`rules`), `CRITIC_DEFAULT_MODEL`,
`CRITIC_PROVIDER=mock` (tests). `.env.example` checked in.

## 6. Left to the builder
- Final built-in catalog list (~20–25), icons, and their one-line descriptions.
- Drawing pad internals (hit-testing, resize handles, text editing), within the tools listed in 5.2a.
- Exact package versions (latest stable at build time, verified via Context7): Next.js, React,
  Tailwind v4, `@xyflow/react` v12, `yjs`, `y-websocket`, `@y/websocket-server`, Drizzle, Zod,
  `motion`, `@anthropic-ai/sdk`.
- Visual design (palette, typography, icons, light/dark), within "polished enough for a portfolio
  first impression" and accessible contrast.
- The AI system prompt wording and how much graph context to include.
- Node placement heuristic for fix-created nodes.
- Ws-server build tooling (`tsx` for dev, `tsc`/`tsup` for build).
- Exact cursor throttle/interpolation numbers, debounce for auto-resolve.
- Where the inspector sits (floating vs bottom panel).
