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
