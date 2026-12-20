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

## 2026-11-20 — Each UndoManager gets its own copy of the tracked origins

**Context:** The board undo manager tracks a shared `UNDO_TRACKED_ORIGINS` set (local edits, imports).
**Caught:** `Y.UndoManager` mutates the `trackedOrigins` set it is given (it adds itself), so a shared set made every manager track every other manager's undo/redo transactions.
**Fix:** `createBoardUndoManager` passes `new Set(UNDO_TRACKED_ORIGINS)`; a unit test asserts the shared set is untouched and managers don't cross-track.
**Why:** Library-owned mutation of a module-level constant is a silent cross-instance leak.

## 2026-11-20 — Flow store observes the doc lazily; the UndoManager is effect-owned

**Context:** `BoardProvider` creates the flow store and undo manager for a `Y.Doc`.
**Caught:** Both attached doc observers when created during render. React may run a render and discard it (Strict Mode, concurrent rendering), leaking observers and an undo manager that kept capturing.
**Fix:** The flow store attaches observers on first `subscribe` and detaches after the last unsubscribe (re-syncing on demand via Yjs snapshots while detached), so it is safe to create in render (`useState` lazy init, keyed per doc). The undo manager is created and destroyed in an effect; `undo` is `null` until then.
**Why:** Render must be side-effect free; resources with listeners belong to effects.

## 2026-11-20 — One undo step per user gesture

**Context:** Yjs merges changes into one undo step while they arrive within `captureTimeout` (500 ms).
**Caught:** (1) A quick edit after a drop or import merged into the previous step. (2) React Flow emits no changes while the pointer is still, so a drag or group resize with a >500 ms pause split into several steps. (3) Deleting a connected node took two undos: `deleteElements` emits the edge batch, then the node batch, and we closed the step after each.
**Fix:** Discrete gestures (drop, connect, inspector commits, rename, import) call `endGesture()` (`stopCapturing`) before and after. Drags and resizes call `beginContinuousGesture()` / `endContinuousGesture()` from `BoardContext`, which close the previous step and raise `captureTimeout` to 24 h until the gesture ends, then restore 500 ms. Keyboard deletes close the step in `onBeforeDelete` and once more in `onDelete`, which fires after both batches. The flow store also wraps each change batch in one `LOCAL_ORIGIN` transaction, so a multi-node drag tick is one Yjs update.
**Why:** Undo should match what the user did, not timing details of the event stream.

## 2026-11-20 — Deleting a group keeps its children

**Context:** Selecting a group and pressing Delete.
**Caught:** React Flow's `getElementsToRemove` adds every node whose `parentId` is being deleted, so the whole group's contents were deleted with it.
**Fix:** `onBeforeDelete` keeps only nodes the user selected (or that aren't children of a deleted node), plus edges that are selected or touch a kept node. `removeNodes` frees the surviving children at their absolute position; one undo restores the group and the parenting.
**Why:** A group is a visual frame; deleting the frame should not silently delete the work inside it.

## 2026-11-20 — Lint with `eslint .`, not `next lint`

**Context:** The root `lint` script runs each workspace's lint.
**Caught:** Next 16 removed the `next lint` command.
**Fix:** `apps/web` runs `eslint .` with the flat config from `eslint-config-next`.
**Why:** The supported path in Next 16; same rules, no deprecated wrapper.

## 2026-11-20 — Standard Tailwind PostCSS setup instead of the scaffold's experimental config

**Context:** `create-next-app@16` scaffolded `cacheComponents`, `partialPrefetching` and a custom Turbopack rule loading CSS through `@tailwindcss/turbopack`.
**Caught:** Experimental flags and a non-standard loader we don't need, with less documentation and more upgrade risk.
**Fix:** Empty `next.config.ts`; Tailwind 4 via the standard `@tailwindcss/postcss` plugin in `postcss.config.mjs`, pinned to the same exact version as `tailwindcss`.
**Why:** The documented, stable path; fewer moving parts to debug.

## 2026-11-20 — Edges never attach to notes or groups

**Context:** Notes and groups are annotations, not components.
**Caught:** They exposed connection handles, and an imported or remotely written edge could point at them; such edges have no meaning for traffic analysis.
**Fix:** `isConnectableKind` gates `addEdge`, the import schema, export, and the flow store (it does not render such edges even if a peer writes one); note/group nodes render no handles.
**Why:** Keeps the topology meaningful for later load and critique analysis.

## 2026-11-20 — Both Delete and Backspace delete

**Context:** React Flow's default delete key is Backspace only.
**Caught:** Users on full keyboards expect Delete; Mac users expect Backspace.
**Fix:** `deleteKeyCode={['Delete', 'Backspace']}`; text inputs stop key propagation so editing never deletes nodes.
**Why:** Matches both platforms' conventions.

## 2026-11-20 — Export is always valid, even after concurrent edits

**Context:** Exported JSON must re-import (`version: 1`, validated by zod).
**Caught:** Concurrent peers can leave dangling references, e.g. an edge to a node someone else deleted, or a child whose group was removed.
**Fix:** `docToTopology` drops dangling edges and edges touching notes/groups, and exports invalid parents as `null`; `text` is exported only for notes.
**Why:** Export reflects a valid view of the board instead of failing or producing a file that won't import.

## 2026-11-20 — Edges stay whole-record last-writer-wins (known limitation)

**Context:** The spec stores each edge as a plain object in a `Y.Map`.
**Caught:** Two peers changing different fields of the same edge at once (e.g. kind and label) resolve last-writer-wins on the whole record, so one change is lost.
**Fix:** Kept per the spec for Phase 1a; a concurrent-edit test is planned for Phase 2, when multiplayer lands, to decide whether edges move to nested `Y.Map`s like nodes.
**Why:** Edges have few fields and rarely see concurrent edits; nested maps are a bigger change best made with real sync tests.

## 2026-11-20 — Typecheck must not depend on a prior build

**Context:** `layout.tsx` uses Next 16's global `LayoutProps` type, which Next generates into `.next/types`.
**Caught:** On a fresh clone `npm run typecheck` failed (`Cannot find name 'LayoutProps'`) because those types only existed after `next build`; the worktree had passed only because it had already been built.
**Fix:** The typecheck script runs `next typegen && tsc --noEmit`, generating route/layout types without a full build.
**Why:** Contributors and CI run typecheck first; it has to work on a clean checkout.

## 2026-11-21 — Custom kinds resolve through one function (`resolveKind`)

**Context:** A node's `kind` can be a built-in, `custom:<id>`, or the fallback `customDeleted`; role, label and icon all depend on which.
**Caught:** Resolving in several places (import validation, export, node creation, rendering) would let them disagree about what a kind means, and a stale snapshot of the defs would show an old name after an edit.
**Fix:** `resolveKind` is the single path, called from `domain/topology.ts` (import validation), `doc/topology.ts` (export roles), `doc/nodes.ts` (`addNode`) and `doc/flowStore.ts` (render data). It accepts any map-like `get`, so the flow store resolves against the live `Y.Map` of defs (no stale snapshot) and `parseTopology` resolves against a plain `Map`. The inspector does not resolve kinds itself: it reads the flow store's resolved node data and the defs from `useComponentDefs`.
**Why:** One definition of "what is this node" for import, export and render, always reading current data.

## 2026-11-21 — Deleting a definition converts instances to `customDeleted` instead of blocking

**Context:** A def can be deleted while nodes on the board still use it.
**Caught:** Blocking deletion forces users to hunt down every instance first; dropping the instances silently destroys work; leaving dangling `custom:<id>` kinds breaks render and export.
**Fix:** After a confirm that states the instance count, the def is removed and its instances become `customDeleted` (keeping label, data and position; role becomes `other`; shown with a "Custom (deleted)" chip), all in one undo step.
**Why:** Nothing is lost, the board stays valid, and undo restores the def and its instances together.

## 2026-11-21 — Drawings are vector JSON rendered with seeded roughjs, not raster

**Context:** Custom component icons are hand-drawn by the user and must sync, export and re-render identically everywhere.
**Caught:** Raster images bloat the Y.Doc and export, don't scale across node sizes, and can't be validated; unseeded roughjs would wiggle differently on every render and on every peer.
**Fix:** A drawing is an array of typed shapes (coordinates 0-100, a per-shape `seed`), validated by zod (max 200 shapes, max 20 KB), and rendered with roughjs using the stored seed.
**Why:** Small, diffable, validated data that looks the same on every client and every render.

## 2026-11-21 — The drawing pad keeps its draft in local state

**Context:** CLAUDE.md forbids keeping diagram nodes/edges in React `useState`; the pad edits a drawing before it is saved.
**Caught:** Writing each stroke to the Y.Doc would put half-finished drawings in undo history and in peers' palettes.
**Fix:** The pad's in-progress shapes live in local component state, and Save writes the whole def in one transaction (one undo step). Cancel discards it.
**Why:** The rule protects shared diagram state; an unsaved draft is private, ephemeral UI state, not part of the diagram.

## 2026-11-21 — roughjs seed 0 fell back to `Math.random`

**Context:** Drawings store a per-shape integer seed so rendering is deterministic.
**Caught:** roughjs treats a falsy seed as "unset" and picks a random one, so a shape with seed 0 wobbled differently on every render.
**Fix:** The renderer passes `seed + 1` to roughjs, so no stored seed (including 0) is ever falsy.
**Why:** Determinism must hold for every valid seed, not just non-zero ones.

## 2026-11-21 — Dialog keys leaked to the canvas past React's `stopPropagation`

**Context:** Typing in the custom component dialog (and the delete confirm) must never trigger canvas shortcuts such as Delete or Ctrl+Z.
**Caught:** React's `stopPropagation` was not enough because React Flow listens on `document`, and keys also leaked when focus dropped to `<body>` after a click on a non-focusable area.
**Fix:** Handlers call `nativeEvent.stopImmediatePropagation`, a window capture-phase listener intercepts keys while the modal is open, and focus is contained inside the modal. This is shared by the dialog and the delete confirm in `useModalContainment`.
**Why:** Modal keyboard input stays in the modal however focus moves.

## 2026-11-21 — A palette drop re-checks the kind before writing

**Context:** A palette drag carries a kind string from pointer-down to release; for a custom kind the definition can disappear in between (Ctrl+Z of its creation mid-drag, or a peer deleting it).
**Caught:** The drop called `addNode` unguarded, which throws "Unknown node kind" for a missing def. The throw skipped the cleanup after it, so the drag ghost stayed on screen, the document listeners stayed attached and the closing `endGesture()` never ran.
**Fix:** `dropAt` resolves the kind against the current defs first and, if it no longer resolves, skips the drop and shows "That component was deleted"; the keyboard path (`addAtViewportCentre`) goes through the same check. The pointer-up handler ends the drag in a `finally`, so cleanup runs whatever the drop does.
**Why:** A drag must always end cleanly, and a vanished definition is an expected collaborative race, not an error.

## 2026-11-21 — The drawing pad thins pen points and shows the byte budget

**Context:** Drawings are limited to 200 shapes and 20 KB of JSON, and the pad recorded one pen point per pointer move.
**Caught:** A few slow or a dozen ordinary pen strokes used up the 20 KB budget, and the user only found out when Save failed, because the pad status showed the shape count alone. A slow stroke also froze silently at 500 points.
**Fix:** Pen points closer than 0.75 box units to the previous kept point are dropped. The pad status shows shapes and bytes ("12/200 · 14.2/20 KB", measured with `drawingBytes`, the same UTF-8 JSON length `DrawingSchema` checks), turning to the danger colour from 90% of the budget or at the shape limit. A stroke that reaches 500 points continues as a new pen shape from its last point, and the whole stroke is still one pad undo step; at the shape limit it stops growing and flags the limit.
**Why:** The budget is visible while drawing, a stroke never freezes, and ordinary drawings stay far below the limits.

## 2026-11-21 — A delete racing a peer's save can resurrect an empty definition (known limitation)

**Context:** Deleting a def removes it from the `componentDefs` Y.Map and converts its instances to `customDeleted` in one transaction; saving a def replaces its map entry whole.
**Caught:** If one peer deletes a def while another concurrently saves (edits) the same def id, Yjs resolves the concurrent map set over the delete, so the def comes back, but its instances have already become `customDeleted` and stay that way: the def is resurrected with zero instances.
**Fix:** None in Phase 1b. Export stays valid (the def is a well-formed entry and the converted nodes export as `customDeleted`), and the user can delete the empty def again. Phase 2's concurrency tests will cover this race and decide whether a fix is needed.
**Why:** The outcome is untidy but loses no work and never breaks the board, and the race needs two peers acting on the same def in the same moment.

## 2026-11-21 — The ws-server URL is a runtime `WS_URL`, not a build-inlined `NEXT_PUBLIC_WS_URL`

**Context:** The browser needs to know where the sync server lives.
**Caught:** `NEXT_PUBLIC_*` values are inlined at build time, so one build could not be pointed at different servers, and the e2e web server and ws-server ports would have been baked into the bundle.
**Fix:** The server component reads `WS_URL` at request time and passes it to the client; `resolveWsUrl` validates it and falls back to `ws://localhost:1234`.
**Why:** The same build runs against any server, and a bad value degrades to the default instead of crashing the client.

## 2026-11-21 — Peer data is validated on read, not trusted

**Context:** Any connected client can write anything into the shared `Y.Doc`, and our own code reads it back to render and export.
**Caught:** A peer's `nodes.set(id, 5)` crashed every other client's canvas, and a null edge record broke every node delete. A TypeScript cast cannot protect against data from another process.
**Fix:** `readNodeMap` and `readEdge` guards sit at every read site and skip invalid entries; `getBoardMaps` is typed `Y.Map<unknown>`, so the compiler rejects an unguarded read.
**Why:** A malformed or hostile peer can degrade its own entries but never take down the board for everyone.

## 2026-11-21 — Drag writes are coalesced per animation frame

**Context:** Dragging a node produces pointer events faster than a frame, and each position write is a Yjs update sent to every peer.
**Caught:** Writing every tick floods the socket, while a local working copy of the position (committed on drop) contradicts spec §4.2, which keeps nodes only in the `Y.Doc`, and a fixed-interval throttle adds latency and can drop the final tick.
**Fix:** Position writes are buffered and flushed once per animation frame; the gesture controller flushes the buffer before it closes a continuous gesture.
**Why:** At most one update per frame keeps peers smooth, the doc stays the single source of truth, and the last tick is never lost.

## 2026-11-21 — Idle rooms are dropped from server memory after 10 minutes

**Context:** The ws-server keeps each room's `Y.Doc` in memory, and Phase 2 has no persistence.
**Caught:** Rooms created by visitors accumulate forever, so memory grows without bound.
**Fix:** A room with no connected clients is dropped after 10 minutes. A client that rejoins within that window cancels the pending drop, so the room and its doc survive.
**Why:** This bounds memory until Phase 4 adds persistence, and the cost is that a room abandoned for 10 minutes starts empty, which is acceptable before persistence exists.

## 2026-11-21 — Invalid rooms close with code 4400 so clients stop retrying

**Context:** The server rejects a missing or malformed room id.
**Caught:** A plain close or HTTP error makes y-websocket reconnect with backoff forever.
**Fix:** The server closes with the application code 4400 (and the same for any upgrade target it cannot parse), and the client treats it as final.
**Why:** A bad room id will never become valid, so retrying only burns requests.

## 2026-11-21 — A concurrent group delete can make a child jump (known limitation)

**Context:** Deleting a group keeps its children and re-parents them to the top level at their absolute position.
**Caught:** If a peer adds a child to the group at the same moment another peer deletes it, the new child keeps its position relative to the vanished parent, so it visibly jumps.
**Fix:** None. Export stays valid, because dangling parents export as `null`.
**Why:** The race needs two peers acting on one group in the same instant, and no work is lost.

## 2026-11-21 — An aborted drag left a 24 h `captureTimeout` behind

**Context:** A continuous gesture raises the UndoManager's `captureTimeout` to 24 h until it ends.
**Caught:** If the drag was aborted (unmount, a new controller, `endGesture`), nothing restored the 500 ms, so every later edit merged into one undo step.
**Fix:** `endGesture`, dispose and a new controller all restore the timeout.
**Why:** The raised timeout must never outlive the gesture that asked for it.

## 2026-11-21 — A selection drag ran `finishDrag` twice

**Context:** xyflow fires both the node-drag and the selection-drag callbacks when a selection is dragged.
**Caught:** Canvas wired both to `finishDrag`, so the second call ended the gesture a second time and could split one drag into two undo steps.
**Fix:** Canvas has one drag start/stop path used by both callbacks.
**Why:** One user drag must be one undo step.

## 2026-11-21 — The last resize tick landed in a new undo step

**Context:** With coalesced writes, position and dimension changes are buffered until the next frame.
**Caught:** React Flow fires `onResizeEnd` before it emits `resizing:false`, so the final buffered tick was written after the gesture had closed, as a separate undo step.
**Fix:** The gesture controller flushes buffered writes (`flushWrites`) before it closes a continuous gesture.
**Why:** The whole resize, including its last tick, is one undo step.

## 2026-11-21 — Ctrl+Z and Ctrl+Y are ignored during a palette drag

**Context:** Dragging from the palette shows a ghost until the pointer is released.
**Caught:** In Phase 1, Ctrl+Z mid-drag could undo the creation of the very definition being dragged. The matching e2e now uses a peer delete for that race.
**Fix:** Undo and redo keys are ignored while the drag ghost is showing.
**Why:** Undo mid-drag is ambiguous, and the drop re-check already handles the race where the def really disappears.

## 2026-11-21 — Unguarded `new URL(req.url)` let one request crash the ws-server

**Context:** The upgrade listener parses the request target to find the room.
**Caught:** A malformed request (`GET http://[`) threw inside the listener and took the process down.
**Fix:** All upgrade parsing is guarded, and bad targets close with 4400.
**Why:** Untrusted input must not be able to crash a shared server.

## 2026-11-21 — ws-server `close()` hung when a client reconnected during the grace window

**Context:** Shutdown waits 1 s for clients to leave after a 1001 close.
**Caught:** y-websocket reconnects about 100 ms after a 1001, so a client slipped back in and `close()` never resolved.
**Fix:** Stop accepting connections first, close from the live set with a bounded terminate, and make a second signal exit at once.
**Why:** Shutdown must finish in bounded time, whatever the clients do.

## 2026-11-21 — The heartbeat interval leaked on EADDRINUSE

**Context:** The ws-server runs a heartbeat interval to drop dead sockets.
**Caught:** It was created before `listen`, so when the port was taken the interval kept the process alive after the failure.
**Fix:** The interval starts after `listen` succeeds.
**Why:** A failed start should exit, not hang.

## 2026-11-21 — Playwright `webServer.cwd` resolves from the config directory

**Context:** The e2e config starts both servers with `-w` workspace paths, which only resolve from the repo root.
**Caught:** The plan's `cwd: '..'` resolves relative to the config's directory (apps/web), not the repo root.
**Fix:** Use `path.resolve(__dirname, '../..')`.
**Why:** The servers start from the same directory under every runner.

## 2026-11-21 — A malformed `WS_URL` crashed the client

**Context:** `new WebsocketProvider` synchronously calls `new WebSocket(url)`.
**Caught:** A malformed or empty `WS_URL` made that constructor throw, which took the whole board down instead of just sync.
**Fix:** `resolveWsUrl` validates and falls back to the default, and the provider is created with `connect:false` and then a guarded `connect()`. If that throws, the board runs local-only and shows Offline.
**Why:** Sync is an enhancement; a bad URL must never stop a user from editing.

## 2026-11-21 — An unreachable server showed "Connecting…" forever

**Context:** The connection badge followed y-websocket's `status` events.
**Caught:** y-websocket only emits `disconnected` after a successful connection, so a server that was down on first load left the badge on Connecting.
**Fix:** `connection-error` and `connection-close` before the first connection map to Offline.
**Why:** The badge must say what is true, and the board works offline either way.

## 2026-11-21 — Docs over 5 MiB cannot resync (known limitation)

**Context:** The ws-server sets `maxPayload` to 5 MiB.
**Caught:** A doc whose Yjs encoding exceeds that is rejected on resync with close 1009. y-websocket's default `shouldReconnect` only treats 4400–4499 as permanent, and each attempt completes the server's sync step 2 first, which resets the backoff. The client therefore reconnected and re-uploaded the whole doc in a loop: a probe saw 17 connect/close cycles in 4 s (about 25 MiB/s of upload).
**Fix:** The provider gets `shouldReconnect` from `sync/reconnect.ts`, which also stops on 1009 (message too big) and 1003 (unsupported data). The provider then emits `closed`, so the badge shows Offline and the board keeps working locally; the same probe now sees one connect and one close. Oversized docs still cannot sync.
**Why:** Retrying can never succeed and only floods the server. Raising the limit only moves the cliff; the real fix is chunked sync, which Phase 4 persistence can revisit. Boards are far below this size (drawings are capped at 20 KB each).

## 2026-11-21 — An unknown non-custom kind exports as `customDeleted` (known limitation)

**Context:** A peer can write a node whose kind is neither built in nor a `custom:` id.
**Caught:** The canvas shows the raw kind with the unknown icon, but export would produce a file that fails to re-import.
**Fix:** Export writes such nodes as `customDeleted`, so the file always re-imports; the canvas keeps showing the raw kind.
**Why:** A valid export matters more than a faithful copy of a malformed peer node, and honest peers never write one.

## 2026-11-21 — `endGesture()` during an active drag can split it into two undo steps (known limitation)

**Context:** `endGesture()` ends continuous suspension of undo capture.
**Caught:** Pressing Delete mid-drag calls it, so the rest of the drag lands in a second undo step.
**Fix:** None; the board stays consistent and both steps undo cleanly.
**Why:** Deleting while dragging is rare, and the result is a harmless extra undo step.

## 2026-11-21 — Node keys that are not element ids are skipped on read

**Context:** Node ids are the keys of the `nodes` map, and export requires each to match `ELEMENT_ID` (`^[A-Za-z0-9_-]{1,64}$`).
**Caught:** The read guards validated node values but not their keys. A peer's `nodes.set("bad id!", …)` or a 65-character key rendered on the canvas, while export emitted that id and failed `parseTopology`.
**Fix:** `readNodeId` checks the key, and both `docToTopology` and the flow store skip nodes whose key fails it, so canvas and export agree. Edges to such a node drop through the existing dangling-endpoint check, and a child of such a group is freed. Edge and def keys were already covered: their records must carry an `ELEMENT_ID` id equal to the key.
**Why:** Export must always pass `parseTopology`, and the canvas should never show a node that export leaves out.

## 2026-11-23 — Critic settings stay in localStorage and localhost providers are called browser-direct (Phase 3 confirms the 2026-11-20 decisions)

**Context:** Phase 3 adds the settings dialog (provider, base URL, model, API key) and the Run critique button.
**Caught:** Two risks. Anything in the `Y.Doc` syncs to every collaborator, and the key header on `/api/critique` could leak through logs or errors. And a server cannot reach a user's `localhost` Ollama.
**Fix:** Settings are read and written only through a `localStorage` module and never touch the doc or awareness. With a localhost base URL (`localhost`, `127.0.0.1`, `[::1]`) the browser runs the critique itself and never calls our server, and no key is sent there; a leftover key from a remote preset is ignored. For the server path the key travels in an `x-critic-key` header, goes to one client instance, and appears in no response, error or log. A unit test sends a recognisable key through the failure paths and checks every response body and `console.*` call. Save and Test require a key for Anthropic and remote OpenAI-compatible providers, because without one the route would quietly fall back to the server default.
**Why:** Keys are per-user secrets, so the shared doc must not hold them. The browser is the only place that can reach a local model, and this keeps keys off our server where they are not needed.

## 2026-11-23 — The AI only emits patches from a closed vocabulary, validated twice

**Context:** A critique issue can carry a one-click fix made of patches (`addNode`, `addEdge`, `updateNodeData`, `insertBetween`).
**Caught:** Free-form AI output can reference nodes that do not exist, produce out-of-range values, or become stale between the critique and the click. Review rounds found specifics: a SPOF fix label from a 100-character node label broke the 80-character cap; refs were ambiguous when they equalled a real node id; `kind` was unbounded.
**Fix:** `PatchSchema` is strict: `kind` must be a catalog kind or an existing `custom:<defId>`, `ref` is `^[a-z][a-z0-9_]{0,15}$` and unique per fix, `kind` is capped at 100 characters, and refs are accepted only as `addEdge` endpoints (`near` and `updateNodeData.nodeId` must be real nodes; a ref equal to an existing node id is rejected). `validatePatches` is pure and runs once when issues are guarded and again against the current doc inside `applyFix`; a stale fix returns `stale` and writes nothing, and the button shows "Board changed — re-run critique". A rule-generated label goes through `patchLabel`, which cuts to fit, never splits a surrogate pair, and falls back to "Node". A bad patch drops only the fix, not the issue. An empty `fix: []` counts as no fix, and a rationale is dropped whenever its fix is.
**Why:** Every change is validated, previewable and one undo step (`FIX_ORIGIN`, bracketed by `endGesture()`). Planners also cap rule-derived text so a stored issue always passes the schema; otherwise it would be ignored on read and rewritten on every reconcile, a write loop. Small trade-offs that follow: `insertBetween` drops the original edge's label (it described the old hop), a duplicate edge from `addEdge` is a no-op inside a fix rather than stale, and `addNode` without `near` lands at x=220 after the overlap search, not exactly at (0,0). Placement uses the midpoint of the endpoints' top-left positions rather than their centres, which is the same for equal-sized nodes.

## 2026-11-23 — Every client reconciles rule findings, idempotently; no leader, no server, no sync gate

**Context:** Live rule findings must become issues in the shared `critiques` map. Three designs: every client reconciles (A), a leader client elected by lowest awareness `clientID` (B), or the ws-server reconciles (C).
**Caught:** B has fewer writes but a slow or backgrounded leader stalls everyone's panel and leadership churns as people join and leave. C would make the schema-agnostic ws-server import the rules and know the doc schema.
**Fix:** A. Each client re-runs the rules 300 ms after a change and writes a key only when its semantic value differs from the stored one (timestamps and `createdBy` are ignored in the comparison), so clients converge and stop writing. Writes use `RECONCILE_ORIGIN`, outside the undo scope. There is no sync gate: a client that has not synced has an empty `critiques` map, so it cannot wrongly resolve anything, and sync step 2 delivers nodes and critiques in one update before the reconciler re-runs. Reopening a resolved issue runs the reconciler immediately, since the reconciler observes only nodes, edges and defs and would otherwise leave a reopened issue stale until the next board edit.
**Why:** It needs no coordination, works with one tab or a peer offline, and works for someone running only `next dev` with the ws-server down. Concurrent writers cost an occasional redundant write, never a wrong result.

## 2026-11-23 — Liveness belongs to the rules; the AI owns the issue's text

**Context:** One issue can be raised by a rule, by the AI, or both (`sources`). Someone has to say when it is still live and whose wording is shown.
**Caught:** Review rounds found holes. An AI-only issue whose fingerprint a live rule finding later matched stayed suppressed. A re-run of the AI could resolve an issue whose finding was still live. And a rule-only refresh left stale `edgeIds` after the edge set changed (an `unbounded_traffic` pair going from two edges to one).
**Fix:** If the `rule` source is present, the rule decides open or resolved, whether or not the AI also commented, and `sources` is untouched so Ctrl+Z on a fix reopens it. Only a `['rule']` issue has its title, detail, severity, fix and rationale refreshed from the finding (including `edgeIds`); once the AI has commented it owns those fields and the reconciler changes only `status`. The planner adopts an AI-only issue whose key now has a live finding (rule unioned in, reopened unless dismissed, AI text kept), and the AI replacement hands an absent AI-only issue with a live finding to the rule rather than resolving it. On AI upsert, `fix` and `fixRationale` fall back to the stored values when the AI gave none, severity is the higher of the two, and `edgeIds` are the union, capped at 50. A resolved issue with a rule source whose finding is gone is not reopened by the AI. AI-only issues absent from a re-run are resolved, and both-sourced ones lose the `ai` source. After a successful fix on an issue with no rule source, it is marked resolved in a separate reconcile write. A dismissed issue is never touched, including by a fix on its card.
**Why:** Rules are ground truth about structure, so the AI cannot re-raise a fixed structural issue, and an issue cannot be stuck open or resolved against what the rules say. The AI's wording is richer, so it is kept once present.

## 2026-11-23 — Outbound URL guard at connect time with undici, not resolve-then-fetch

**Context:** The OpenAI-compatible provider fetches a user-supplied base URL from our server, so it must not reach internal addresses (SSRF).
**Caught:** The design's `dns.lookup` then `fetch` has a DNS-rebinding gap because `fetch` resolves the name again. Node's built-in undici is not importable, and mixing the npm `undici` `Agent` with Node's global `fetch` risks a version mismatch.
**Fix:** `assertAllowedBaseUrl` checks the URL up front (https only, no query or fragment, no blocked IP literals). The address check happens at connect time through an `undici` `Agent` whose `connect.lookup` rejects blocked addresses, used as the `dispatcher` of undici's own `fetch`. That Agent is shared and created lazily. The blocklist covers private, loopback and link-local ranges, IPv4 embedded in IPv6 (mapped, compatible, translated, 6to4), site-local `fec0::/10`, and the NAT64 local-use `64:ff9b:1::/48` wholesale, because RFC 6052 places the IPv4 address differently per prefix length and the operator's length is unknown. Anything that is not an IP address fails closed. Redirects use `redirect: 'manual'` and any 3xx maps to `blocked_url`, refining the design's `redirect: 'error'`, which gave a generic network error; the effect is the same and the code is distinct. A guard failure inside a fetch error's `cause` chain is surfaced as `blocked_url`. `server-only@0.0.1` is added and aliased to an empty stub in vitest so node tests can import `*.server.ts`.
**Why:** It closes the rebinding gap for about 20 lines and checks the address actually connected to.

## 2026-11-23 — The wire schema uses a plain union, not a discriminated union

**Context:** `AiCritiqueSchema` is turned into JSON Schema for provider structured outputs.
**Caught:** zod 4's `toJSONSchema` emits `oneOf` for a `z.discriminatedUnion`, and structured outputs support only `anyOf`. Structured outputs also reject `min`/`max`/`length`/`pattern`, optional properties and open objects.
**Fix:** The wire patches are a plain `z.union` of strict objects with a literal `op`, with nullable fields instead of optional ones. The stricter `PatchSchema` used for validation after parsing can stay a discriminated union and enforce all the caps. A unit test asserts the generated JSON Schema has no `oneOf`, `minLength`, `maxLength`, `minimum`, `maximum` or `pattern`, and the top-level `$schema` key is stripped from the OpenAI `json_schema` request. A response that fails the strict parse gets a lenient pass that accepts any `fix` array; only when that fails too is it `invalid_response` (the OpenAI path repairs first, up to 2 repair turns, so at most 3 requests). Guard-level drops null the fix, and keep the issue, for any patch that fails the wire patch schema, `PatchSchema` or `validatePatches` (see the fix-wave entry below). Any 400 or 422 on the first request retries once as `json_object`; the error body is never read, so the retry does not depend on it mentioning `response_format`.
**Why:** The provider rejects what its schema language cannot express, so the wire schema is the lowest common denominator and the real checks run after parsing.

## 2026-11-23 — Anthropic `beta.messages.parse` with `fallbacks: 'default'`, and `effort: 'medium'`

**Context:** The Anthropic client needs typed output and a plan for refusals.
**Caught:** A plain call can end in a refusal that a different model in the same family would answer, and a missing parsed output must not be treated as success.
**Fix:** Call `client.beta.messages.parse` with `output_config.format: betaZodOutputFormat(AiCritiqueSchema)`. For models in the fallback-capable set, also send the server-side fallback beta and `fallbacks: 'default'`; a refusal from the whole chain is `model_declined`, `stop_reason: max_tokens` or a null `parsed_output` is `invalid_response`. SDK errors map through their typed classes, never by matching messages. `effort` is set explicitly to `medium`, the model's default.
**Why:** The fallback gives a refused request a second chance without our own retry logic. Setting `effort` makes the latency and quality trade-off a visible, reviewable choice instead of an implicit default.

## 2026-11-23 — The flag pulse is CSS, not Motion

**Context:** An issue flags its nodes and edges, with a stronger state on card hover.
**Caught:** The 2026-11-20 decision keeps Motion off nodes and edges because it fights drag and remote updates.
**Fix:** The flag is a `data-flag` attribute (`none`, `open`, `hover`) fed by a per-doc `CritiqueStore` through `useSyncExternalStore`, so only nodes whose flag changes re-render. The ring is a CSS `outline` pulse, not `box-shadow`, so it composes with selection and stacked-replica shadows, and `open` and `hover` share one animation name so it does not restart on hover. Card hover is cleared when a card leaves, since a removed element gets no `mouseleave`; exiting cards use `data-testid="issue-card-exiting"` and `aria-hidden`. Motion still animates the panel chrome.
**Why:** CSS costs nothing during drags, and the attribute is directly assertable in e2e.

## 2026-11-23 — The mock is the server default under test

**Context:** E2e must run a critique without a real provider or a key.
**Caught:** Opening Settings in every test is slow, and a real provider in CI is flaky and costly.
**Fix:** With `CRITIC_PROVIDER=mock` the server default is the mock, settings default to `server`, and the mock overrides any user Anthropic or OpenAI choice on the server, so CI never reaches a real provider. It is deterministic: for each gateway or load balancer to database traffic edge it returns an `unbounded_traffic` issue with the rule's fingerprint (so the rule and AI badges merge), grouping parallel edges by pair as the rule does, plus one `observability` issue and nothing for an empty board. `CRITIC_MOCK_DELAY_MS` exercises the spinner. The browser-direct localhost path is unaffected. The run button ignores clicks while busy through a ref rather than `disabled`, so it keeps focus and width.
**Why:** The e2e covers the whole path in a single click and cannot spend money or hit the network.

## 2026-11-23 — Inspector and critique panel are stacked in one right column

**Context:** The critique panel needs room next to the existing inspector.
**Caught:** Tabs hide the inspector when an issue is clicked and need auto-switch rules. Two columns leave about 430 px of canvas at 1280 px.
**Fix:** One right column: the inspector on top at its natural height (capped at 50%) and the critique panel below. The top-bar subtitle shows only at `2xl` and buttons are `whitespace-nowrap` so the extra buttons fit at 1280 px. The panel's toast host and the palette's were folded into a single `ToastProvider`.
**Why:** It keeps `data-testid="inspector"` and the existing e2e tests, and the canvas stays wide.

## 2026-11-23 — Corrections caught by reviews during Phase 3 execution

**Context:** Each task had a spec and quality review; these are the suboptimal choices they caught (some the plan's, some the implementer's), beyond those in the entries above.
**Caught and fixed:**
- Transaction origins were bare strings; they are now namespaced constants (`critic-fix`, `critique-reconcile`).
- Two copies of `toCriticError` existed; there is one, in a module with no server-only imports. A client disconnect is now reported as `network`, not an upstream timeout.
- The page imported a heavy server module for the default provider; it now imports a light `serverDefault.server.ts`.
- `unbounded_traffic` merges parallel edges into one finding so fingerprints stay unique, and `over_capacity` omits its fix when it would not raise replicas.
- The OpenAI client now calls `assertAllowedBaseUrl` before every user-URL fetch, because IP literals skip the DNS lookup.
- The route rate-limits after validation, so malformed requests do not use up tokens; the test route logs with a distinct prefix; a user `openai` choice with a key but no base URL or model is `bad_request`, not a silent fall-through; responses are `no-store`; the 200 body is re-validated client-side before it reaches the doc.
- An unknown non-`CriticError` maps to `timed_out` only for TimeoutError or AbortError, otherwise to `network`, and its message is never surfaced.
- A flaky e2e (`dismiss syncs and reopen restores`) was a test clicking during an exit-animation layout shift; it now waits for `issue-card-exiting` to reach zero. An optional UX follow-up is `AnimatePresence mode="popLayout"` so the section does not jump after a dismiss.
**Why:** Recording them keeps the reasoning with the code, so later phases do not reintroduce them.

## 2026-11-23 — Phase 3 final-review fix wave

**Context:** The whole-branch review of Phase 3 found four important issues and a few minor ones; all were fixed before merge.
**Caught and fixed:**
- **A fix could be applied twice (I1).** `fixValid` used the reconciler's topology, which refreshes 300 ms later, and closed cards still offered Fix, so a double click (or a click on a resolved SPOF card) added a second replica. Fix now goes through `applyIssueFix`, which re-reads the issue from the doc and acts only while it is `open`; the card reconciles right after a successful fix; Fix is disabled on resolved and dismissed cards (this overturns the earlier choice that closed cards render fix state); exiting ghost cards get `pointer-events-none`. The stale-fix e2e now uses an open `ai rule` card whose AI fix names one of two parallel edges a peer deleted.
- **Live reconcile never pruned (I2).** Only an AI run applied `planPrune`, so a rules-only board grew the `critiques` map past 200 entries. `reconcileRules` now prunes in the same `RECONCILE_ORIGIN` transaction; deletes are idempotent, so concurrent clients converge.
- **Edge-only AI issues collided (I3).** An AI issue with only `edgeIds` got the fingerprint `<category>:`, so several collapsed into one, it never resolved, and its card showed nothing. `guardAiCritique` now unions each kept edge's endpoints into `nodeIds` (capped at 50) before fingerprinting.
- **One bad patch rejected the whole AI response (I4).** Plan Review Focus 1 says a bad patch loses its fix and keeps its issue; ruling C (an unknown `op` fails the whole response) is overturned. `parseAiCritique` tries the strict `AiCritiqueSchema` (still the JSON Schema source), then a lenient pass with `fix: unknown[]`; `guardAiCritique` checks each raw patch against the wire patch schema and `PatchSchema`. `runCritique` uses it for every provider, and the OpenAI-compatible client accepts a lenient pass before it spends a repair turn. Anthropic is constrained to the strict schema by structured outputs, so its SDK-side parse is unchanged.
- **Unbounded upstream body (M2).** The OpenAI-compatible client reads the response through a byte counter on the web stream (browser and Node alike) and cancels past 2 MiB as `invalid_response`.
- **SDK logging (M3).** The Anthropic client is built with `logLevel: 'off'`, so the route's one log line per request does not depend on `ANTHROPIC_LOG`.
- **Content type (M4).** `/api/critique` and `/api/critique/test` answer 415 unless `content-type` starts with `application/json`. The error code stays `bad_request` (the user-facing copy would be the same), so the `CriticErrorCode` union is unchanged; only the status differs.
- Minor: `planAiRun` takes `fix` and `fixRationale` from the same source; a self-loop reads "<label> depends on itself"; Run critique empties the live region at the start of each run so a repeated "0 new issues" is announced again.
**Why:** Each one either corrupted shared state (a duplicate replica, an unbounded map, merged issues) or contradicted the plan's own review focus.

## 2026-11-23 — Known limitations (Phase 3)

**Context:** Deliberate gaps accepted to ship the critic.
**Limitations:**
- **Concurrent Run critique upserts are last-writer-wins per key.** Two clients running at once on the same fingerprint can lose one side's source union until the next run or reconcile.
- **The rate limiter is per process and in memory,** so with several server instances each has its own budget.
- **Its key is the first `x-forwarded-for` hop, which a client can spoof** unless a trusted proxy overwrites the header. Fine for a single-instance demo; Phase 5 deploy hardening must use the proxy-appended hop or a platform IP header.
- **An AI-only fix's `resolved` status is not undone by Ctrl+Z.** Rule issues reopen because the reconciler sees the finding return; an AI-only issue has no rule to do that, and the status write is a separate non-undoable step.
- **Parallel gateway-to-database edges produce several `redis` inserts in one fix,** because the finding merges the pair but the fix holds one `insertBetween` per edge.
- **A stored hand-edited setting is not re-validated at run time,** so an `anthropic` choice without a key falls back to the server default.
**Why:** Each is rare or harmless at demo scale and the board stays consistent.

## 2026-11-24 — Phase 4 Task 1: BoardStore

**Context:** Storage layer for persistence (`apps/ws-server/src/persistence`).
**Decisions:**
- **`bytea` is a `customType`.** drizzle-orm 0.45.4 has no pg-core `bytea` export, so `schema.ts` maps it by hand and normalises pg's `Buffer` and PGlite's `Uint8Array` to a plain `Uint8Array`.
- **Empty `DATABASE_URL` means unset** (PGlite). The default `WHIPLASH_DATA_DIR` resolves against the ws-server package root via `import.meta.url`, so it is the same from `src/` and `dist/`; a user-supplied relative path resolves against cwd.
- **The lock file lives inside the PGlite data dir** (`whiplash.lock`) and is released on `close()`; a dead pid (ESRCH) or unparsable content is taken over.
- **`DrizzleStore.rowTimes()` is a test-only method** on the concrete class, not on `BoardStore`.
**Why:** Keeps the interface minimal while letting tests assert `created_at`/`updated_at`.
- **Lock staleness (Task 1 fix).** A lock holding our own pid is stale unless this process holds that dir (pid reuse after a crash in a container). A lock with empty or unparseable content is stale only when older than 2 s by mtime, which narrows the create-then-write race.

## 2026-11-24 — Phase 4 Task 4: room size cap

**Context:** Rooms are capped at 4 MiB (`MAX_ROOM_BYTES`); an update that would cross it closes the sender with 4413 and the client shows a toast.
**Decisions:**
- **`ToastProvider` moved from `Editor` up into `BoardClient`'s `Room`.** The toast host must exist where `useBoardDoc` runs, which is above the editor. `Room` is now a thin `ToastProvider` around `RoomBody`; `Editor` no longer mounts one. Chosen over a `ConnectionStatusContext` notice channel because it adds no new state and keeps the wiring out of `BoardClient`'s routing logic.
- **The size estimate over-counts, and is made exact only near the cap.** It grows by each applied update's length (a duplicate or overlapping update adds bytes the doc does not gain). Only when `estimate + update` crosses the cap does the server compute `mergeUpdates([state, update])`; the estimate resets to that exact size, and to the saved snapshot's size after each save. A room that drifts high costs one extra encode, not a false rejection.
- **A rejected update's room is not closed,** only the sender; the room stays editable by everyone else.
**Why:** Keeps the per-message cost O(update) in the common case.

## 2026-11-24 — Phase 4: persistence behaviour

**Context:** Boards survive restarts. These are the choices that shape what a user or operator sees.
**Decisions:**
- **PGlite by default, Postgres through `DATABASE_URL` (user-picked).** A clone runs with no Docker and no keys; the same Drizzle schema and migrations serve both. An empty `DATABASE_URL` counts as unset. If neither backend opens, the server logs `PERSISTENCE DISABLED: <reason>` and runs in memory.
- **A load failure closes with 1013 instead of serving an empty board.** An empty board would let the first edit overwrite the real one on the next save. The client retries, and a room whose load failed, timed out (5 s) or overflowed the 256-message pre-load queue is never saved.
- **A corrupt row runs unpersisted, with no client notice (accepted limitation).** The server never saves over a row it cannot read, so the bad row stays for inspection. The cost is that people can edit a board that silently will not persist.
- **Migrations run at startup** (`drizzle-orm` migrator, folder `apps/ws-server/drizzle`), for both backends. No separate migrate step for a clone; a shared Postgres would want one in Phase 5.
- **Stale-lock takeover.** PGlite allows one process per data dir, so a `whiplash.lock` file holds the pid. A dead pid, an unparsable file or our own pid left by a crash is taken over; a live other process makes the ws-server refuse to start (see "Phase 4 final-review fix wave") rather than corrupt the dir.
- **A 4 MiB room cap closes the sender with 4413.** See "Phase 4 Task 4". 4 MiB leaves headroom under the 5 MiB frame limit, so a room that hits the cap can still sync.
- **The restart e2e stops the server with SIGTERM and asserts `flushed 0, missed 0`, not kill -9.** It tests the shutdown flush we ship. Surviving a hard kill would depend on PGlite's own crash recovery, which is not ours to test. The test holds no client across the restart, so a reconnecting page cannot re-seed the board and pass for the wrong reason.
- **Server logs moved from stderr to stdout,** so one stream carries `saved room <id> (<n> bytes)` and the shutdown line. The restart e2e reads the server's stdout for those lines, so a log moved back to stderr would break it. No log line contains `DATABASE_URL` or its userinfo; store errors are redacted at the source.
- **A connection's `rejected` flag drops every frame after its close,** whether 1003 (unsupported message), 1013 (load failed or pre-load queue overflow) or 4413 (too large), including frames still queued from the load, since the socket is already closing.
**Why:** Correctness of what is on disk beats availability of a board that might overwrite it.

**Limitations:**
- A save failure retries with backoff (2 s doubling to 60 s) and keeps the room in memory; shutdown flush gives up after 10 s and logs `missed`.
- An unreachable Postgres shows drizzle's `Failed query` as the reason, not the underlying cause.

## 2026-11-24 — Phase 4 final-review fix wave

**Context:** Fixes from the whole-branch review of Phase 4.
**Decisions:**
- **A locked PGlite dir refuses to start.** `openStore` returns `{ ok: false, code: "locked" }` for a `DirLockedError`; `index.ts` writes `another ws-server is using <dir>; stop it or set WHIPLASH_DATA_DIR` to stderr and exits 1. Running unpersisted beside the holder would quietly save nothing, which is worse than not starting. Every other open failure still degrades to `PERSISTENCE DISABLED: <reason>`.
- **The 4413 toast now reads "This board is too large to sync (limit 4 MiB). Export it, trim it, and import it into a new board."** It was "Export it and remove some content.", but the client is already Offline when it shows, so content cannot be removed in place. Once a board is at the cap, every editor's next growing edit is refused the same way.
- **The size estimate after a save is `state.length + bytes admitted since the save started`.** The old `state.length + (estimate - estimateBefore)` lost up to ~1 MiB of growth when an exact measure overwrote the estimate mid-save. The counter is independent of exact measures; saves never overlap (`RoomSaver`), so one counter suffices.
- **Postgres queries time out:** `statement_timeout: 10_000` (server-side cancel) and `query_timeout: 15_000` (client-side, so a half-open connection cannot hang `save()`, `load()` or `pool.end()`).
- **The root 404 is generic ("Page not found");** `/board/[roomId]/not-found.tsx` keeps the board copy for an invalid id.
**Why:** Each closes a gap where the server or the UI said something untrue.

## 2026-11-25 — Phase 5 Task 6: waking-up experience

**Context:** On a host that sleeps the ws-server when idle (`WS_SERVER_SLEEPS=true`), the first connection can take up to a minute.
**Decisions:**
- **`waking` is a display state, not a provider state.** `nextStatus` still folds raw provider events; `wakingStatus` maps a not-yet-connected status to `waking` until the session's first connection *syncs* or 90 s (`WAKE_FALLBACK_MS`) pass. A later drop reads "Connecting…"/"Offline", never "Waking".
- **"First successful connection" means the first `sync`, not the first open.** The server sends 4429/4503 after accepting the upgrade, so a refused socket opens (y-websocket reports `connected`) and then closes, and it never syncs. Counting the open would end waking on a 4503. (Corrected in review.)
- **The waking banner sits over the canvas** (`pointer-events-none`), so the board stays fully usable while the server wakes. It appears only once the status has been `waking` for 1.5 s, so an already-awake server never flashes it; the pill reads "Waking the server…" at once. (Corrected in review.)
- **The landing pre-warm is a separate client component (`landing/Prewarm.tsx`)**, because `Landing` is a server component; `healthUrlFor` lives in `sync/prewarm.ts`.
- **Corrected (Task 5 review): a close notice is not repeated until a connection syncs again.** Resetting on open would not work, because every refused socket opens first. Under a persistent 4429/4503 the cool-down reconnect re-fired the same toast every 10 s. A different notice still shows. The `cooldownMs` comment no longer calls it "the one manual retry": the client retries every 10 s while the server keeps refusing.
**Why:** A sleeping server should look like it is starting, not broken, without changing what a real outage looks like.

## 2026-11-25 — Phase 5: deploy-ready hardening

**Context:** Phase 5 makes the app safe on the public internet and deployable on free plans, without deploying it (user decision). These are the choices that shape the hosted stack.
**Decisions:**
- **Render instead of Fly.io (user-picked).** Fly, in the base design, no longer has a free plan. The stack is Vercel (Hobby) for `apps/web`, a Render free Docker web service for `apps/ws-server` (`render.yaml` Blueprint) and Neon free for Postgres. Railway's $1/month credit could stop the demo partway through a month; Hugging Face Docker Spaces need a paid plan.
- **Let it sleep, and say so (user-picked).** Render's free plan stops the server after 15 idle minutes and takes about a minute to wake. With `WS_SERVER_SLEEPS=true` the board reads "Waking the server…" and the landing page pre-warms `/health`; no keep-alive is built in. The README documents an optional external pinger and its costs. The UI never says "free tier".
- **Migrations still run at startup.** Render's free plan has no `preDeployCommand`, and a single instance is safe. `npm run db:migrate -w apps/ws-server` runs them by hand against Neon.
- **Client IPs come only from headers the platform overwrites:** `true-client-ip` on Render (`RENDER=true`), `x-real-ip` on Vercel (`VERCEL=1`). `TRUSTED_IP_HEADER` beats platform detection on both servers. The leftmost `X-Forwarded-For` hop is never read: behind Render's Cloudflare it can be spoofed.
- **OpenAI-compatible base URLs stay open to any public https host (user-approved).** An allowlist would break OpenRouter, Groq and similar for most users. The URL guard, the 90 s timeout and the per-IP limits (user-key path 60 per 10 min, shared with `/api/critique/test`) bound the abuse.
- **`/health` never touches the database.** Render polls it, so a query would keep Neon awake and use up its monthly compute. It reports the persistence kind from startup and returns 503 once shutdown begins.
- **Message rate 120/s per connection (burst 600).** A drag runs at about 90 messages/s (30 cursor + up to 60 doc updates), so a lower rate would close a normal session with 4429.
- **The per-IP new-room check probes admission without creating or evicting a room** (Task 2 review). A rate-limited attempt neither loads a room nor evicts an idle one, and a full registry still answers 4503 ahead of 4429.
- **The awareness-id cap counts re-added ids** (Task 3 review). Ids a connection adds back after removing them count again, so remove/re-add churn cannot slip past the cap of 4.
- **Shutdown settle budget `SHUTDOWN_SETTLE_MS` = 2 s after the 10 s flush.** A save still in flight gets 2 s more before it is abandoned and the store closes. With the 1 s close grace the worst case is 13 s, inside compose's `stop_grace_period: 15s` and Render's default 30 s shutdown delay (`maxShutdownDelaySeconds` is rejected for free-plan services, so `render.yaml` leaves it unset).
- **Close-notice dedupe and the waking "first connection" reset only on a synced connection, not on socket open** (Task 6 review). Every refused socket (4429/4503) opens first, so resetting on open re-fired the notice and ended waking on a refusal.
- **The waking banner appears after 1.5 s of waking;** the pill changes at once. An awake server never flashes the banner.
- **The landing page `/` is rendered at request time,** so it reads `WS_URL` and `WS_SERVER_SLEEPS` at runtime like the board does. A static landing page would have baked in the build machine's values.
- **Origin allowlist: exact matches only.** Vercel preview URLs are refused unless listed; a suffix pattern would also admit other people's Vercel projects.
- **No `vercel.json`.** With Root Directory `apps/web`, Vercel installs the npm workspace from the root lockfile on its own.
- **The ws-server image runs `node apps/ws-server/dist/index.js` from `/app`, not `node dist/index.js`** (spec §9 wording). The image keeps the workspace layout, so the hoisted root `node_modules` resolves; the migrations folder is found relative to the package, not the cwd.
- **The Render build filter also watches `package-lock.json`,** beside `apps/ws-server/**`. The image installs from the root lockfile, so a lockfile-only dependency change must redeploy too.
- **The deploy-stack e2e uses its own compose project (`whiplash-deploy-e2e`) and host Postgres port 55432** (`POSTGRES_PORT`), and its teardown runs `down -v`. A developer's `docker compose up postgres` on 5432 is neither clashed with nor torn down, and each run starts from an empty database. Locally it also checks the ws-server's log for `saved room <id>`, so the reload test cannot pass on the in-memory room alone.
- **The compose ws-server listens on `PORT=10000` (published on 1336),** as Render runs it, so the `PORT` fallback is exercised.
**Why:** A stranger's click on a portfolio link must work, and a fork must deploy in a few documented steps, all on free plans.

## 2026-11-25 — Phase 5 final-review fix wave

**Context:** The whole-branch review found one crash, two gaps and four small issues.
**Decisions:**
- **Every upgraded socket gets an `'error'` listener first, before any rejection.** A socket closed before setup (4403, 4400, 4430/4429/4503, 1001) had none, so one malformed frame in its 1 s close grace threw an uncaught exception and killed the process.
- **New limit: an IP may hold open connections in at most 25 distinct rooms** (`WS_MAX_ROOMS_PER_IP`, controller ruling R3; beyond it, 4503). Spec §5.2's `maxConnsPerIp` 50 equals `maxRooms` 50, so one IP with 50 idle sockets could hold every room slot and lock every other board out. Checked before the room is loaded, so a refused attempt neither loads nor evicts one. The e2e servers lift it to 10000, like the other per-IP caps.
- **Per-IP accounting groups IPv6 addresses by /64** (connections per IP, the new-room rate and rooms held). One IPv6 client usually controls a whole /64. IPv4 and IPv4-mapped addresses are unchanged.
- **A permanent refusal ends "waking" at once.** On the provider's `closed` event for a code without a cool-down (4403, 4430, …) the pill reads Offline and the banner goes. 4429/4503 also emit `closed` but are retried after the cool-down, so they keep reading as waking until the first sync or 90 s.
- **The landing page pre-warms only an explicitly set, valid `WS_URL`.** Unset or invalid used to fall back to `ws://localhost:1234`, so every visitor's browser fetched its own localhost.
- **Store errors are logged cause first, on one line, still redacted.** drizzle's "Failed query" wrapper carries the SQL text, so with the cause appended a 200-char log line cut it off; on Neon that cause is the main signal.
- **Example origins are a placeholder (`https://<your-project>.vercel.app`),** so copying the example never allowlists someone else's site. Both CI jobs time out after 30 minutes.
**Why:** The public ws-server must not be crashable or lockable by one client, and the UI must not tell a deployer to wait for a server that has refused them.

## 2026-12-17 — Live-deploy sync fixes

**Context:** On the Render deploy, two people on one board both saw Live but nothing synced. `WS_LOG_UPGRADES=1` showed every connection arriving and refused as `origin rejected`: the `ALLOWED_ORIGINS` value didn't exactly equal the browser's `Origin`. Probing also showed that Render's proxy passes data frames but drops the server's close frames: a refused client saw no 4403, only a 1006 about 20 s later, and kept retrying.
**Decisions:**
- **The pill reads Live only once the connection has synced.** An open socket alone showed Live even while the server was refusing it.
- **`ALLOWED_ORIGINS` entries are normalised** to what browsers send (`new URL(entry).origin`: quotes, path and trailing slash ignored). Non-URL entries are dropped and logged; a set but unusable list denies every site rather than allowing all. The parsed list is logged at startup.
- **`WS_LOG_UPGRADES=1`** logs each upgrade's room and origin verdict (the rejected `Origin` value, never the client address). Off by default.
- **The server sends a refusal message (type 100: code, reason) before every close it initiates** (rejections and shutdown's 1001). The client handles it by running y-websocket's own close path with that code, so notices, cool-downs, `closed` and waking behave as if the close frame had arrived; the real close frame, if it does arrive, is then ignored. Old clients log "Unable to compute message" and carry on as before.
**Why:** On the deploy a refusal must be visible and stop retries, and "Live" must mean the board is actually shared.

## 2026-12-18 — Drawing shapes render with exact geometry, not roughjs

**Context:** The custom-component pad's rectangle, ellipse, diamond, line and arrow tools rendered through roughjs.
**Caught:** roughjs draws each outline as several wobbly overlapping strokes, so shapes looked sketched rather than like the shape the user picked.
**Fix:** Those shapes render as single clean SVG paths (`H`/`V` edges, two true arcs for ellipses, one chevron for the arrowhead); filled shapes are one path with fill and stroke. Freehand pen strokes keep perfect-freehand. roughjs is removed; the stored per-shape `seed` stays in the schema, unused, so existing drawings and exports still validate.
**Why:** The shape tools exist to give precise forms; the pen covers the hand-drawn look.

## 2026-12-20 — Board walkthrough

**Context:** New visitors land on a busy board with no hint of what the palette, critic or settings do.
**Decisions:**
- **An in-house spotlight overlay and callout card, not react-joyride or driver.js.** It is a few hundred lines on `motion/react`, which the app already ships, and reuses `useModalContainment`, so focus and keys stay inside the tour and never reach the canvas (no undo or delete while it is open).
- **Seen once per browser, under `localStorage` `whiplash:tour` = `done-v1`.** Never in the Y.Doc or awareness. Blocked storage only means the tour may show again; the **?** button in the top bar replays it.
- **e2e seeds the flag through config-level `storageState`** for every web app origin (3100, 3101, 3103 and the deploy suite's), so existing specs, including their extra `browser.newContext()` clients, never see the tour; `tour.spec.ts` clears it.
**Why:** A short guided look around helps first-time visitors, and must never get in the way of returning ones or of the test suite.
