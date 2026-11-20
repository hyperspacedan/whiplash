# Decisions

A log of non-obvious technical decisions: what the situation was, what was caught, what was done, and why.

## 2026-11-20 — Own y-protocols WebSocket server instead of y-websocket's

**Context:** The plan was to run the stock `y-websocket` server via `y-websocket/bin/utils`.
**Caught:** That entry point no longer exists (it moved to `@y/websocket-server`). That package depends on a `yjs@14` prerelease, while the `y-websocket@3` client peers on `yjs@^13`. Mixing them would put two incompatible Yjs majors in one system.
**Fix:** Write a small typed sync/awareness server directly on `y-protocols` and `yjs@13` (Phase 2).
**Why:** One Yjs major everywhere, a small surface we fully understand, and no dependence on a prerelease.

## 2026-11-20 — Pin @xyflow/react to ^12.12

**Context:** Choosing the React Flow version for the canvas.
**Caught:** `@xyflow/react@13` was released on 2026-11-16, and Context7 has no docs for it yet, so its API can't be verified.
**Fix:** Pin `^12.12`.
**Why:** Build against an API we can check against documentation; revisit 13 once docs exist.

## 2026-11-20 — AI settings live in localStorage, never in the Y.Doc

**Context:** Users supply their own AI provider settings (base URL, model, API key).
**Caught:** Anything in the `Y.Doc` syncs to every collaborator, which would leak API keys.
**Fix:** Store AI settings in `localStorage` only.
**Why:** Keys are per-user secrets; the shared doc must only hold shared diagram state.

## 2026-11-20 — Localhost AI base URLs are called browser-direct

**Context:** AI requests could go through our server or straight from the browser.
**Caught:** A server cannot reach a user's `localhost` model (e.g. Ollama), and proxying would also route user keys through our server.
**Fix:** Call AI endpoints directly from the browser, including localhost base URLs.
**Why:** It is the only way local models work, and it keeps keys off the server.

## 2026-11-20 — Fixed patch vocabulary instead of free-form AI mutations

**Context:** The AI needs to change the diagram.
**Caught:** Letting a model emit arbitrary mutations makes output hard to validate and risks corrupting the shared doc.
**Fix:** The AI returns patches from a fixed, zod-validated vocabulary of operations.
**Why:** Every change is validated, previewable, and reversible, and bad output is rejected instead of applied.

## 2026-11-20 — Snapshot persistence over an update log

**Context:** The server must persist `Y.Doc` state between sessions.
**Caught:** Storing every incremental update grows without bound and needs compaction and replay logic.
**Fix:** Persist periodic full-document snapshots.
**Why:** Simpler, bounded storage and trivial recovery. At this scale, losing a few seconds of history is acceptable.

## 2026-11-20 — Motion is for UI chrome only, not node/edge animation

**Context:** Deciding where animation is used.
**Caught:** Animating nodes and edges fights drag interactions and remote updates arriving from collaborators.
**Fix:** Use motion for panels, toasts and other chrome; the canvas itself stays direct-manipulation (apart from the built-in animated traffic edges).
**Why:** Keeps the canvas responsive and predictable during live collaboration.

## 2026-11-20 — Measured sizes, selection and dragging stay out of the Y.Doc

**Context:** React Flow node objects carry `measured`, `selected` and `dragging` alongside document data.
**Caught:** Syncing these would be per-user UI state leaking into shared state: one user's selection would select nodes for everyone.
**Fix:** Keep them in a local, ephemeral layer merged with doc nodes at render time.
**Why:** The `Y.Doc` holds only shared diagram data; per-user UI state stays per user.
