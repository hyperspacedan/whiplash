# Phase 2: Multiplayer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two or more people open the same room and edit one board live: nodes, edges, and custom components sync through our own WebSocket server; each person sees the others' cursors, names, and presence, plus the connection status.

**Architecture:** `apps/ws-server` is a small typed sync and awareness server written directly on `y-protocols` + `yjs@13` (see DECISIONS, "Own y-protocols WebSocket server"). It keeps one in-memory `Room` per room id (doc, awareness, connections), with the room id taken from the URL path. The web app swaps its local `Y.Doc` for `useBoardDoc(roomId, wsUrl)` (a `Y.Doc` plus a `WebsocketProvider` from `y-websocket`), so every existing component keeps receiving a plain `Y.Doc`. Presence (identity + cursor) lives in the provider's Awareness, never in the doc. Data from peers is untrusted: the flow store, export, and presence read it through validating guards.

**Tech Stack:** existing web stack + `y-websocket@^3` (client), `y-protocols@^1`, `lib0`, `ws@^8` (+ `@types/ws`), `concurrently@^9` (root dev script only).

**Spec:** `docs/superpowers/specs/2026-11-20-whiplash-design.md` §3, §4.2, §5.3 (Awareness shape), §5.9, §5.12 Phase 2, §5.15. Roadmap: `docs/superpowers/plans/2026-11-20-whiplash-roadmap.md`.

## Global Constraints

- All roadmap Global Constraints apply (CLAUDE.md state rule, phase gate = `npm run build` + Playwright, `yjs@^13.6` only, never `yjs@14` / `@y/*`, Context7 before first use of a library API, `data-testid` naming, a DECISIONS.md entry for every corrected suboptimal choice).
- Phase 1a/1b conventions (binding): every Y.Doc write goes through `src/doc` ops with an origin; each discrete gesture calls `endGesture()`; continuous gestures use `beginContinuousGesture`/`endContinuousGesture`; existing tokens and typography; names and text are rendered as React text only.
- Room id regex `^[A-Za-z0-9_-]{1,64}$`, on both server and client. Ports: ws `1234` (dev), `1334` (e2e); web `3000` (dev), `3100` (e2e).
- Server: `GET /health` → `200` with body `ok`. An invalid room path is closed with code `4400` (y-websocket treats 4400–4499 as permanent, so the client stops retrying). `maxPayload` is 5 MiB, matching the web import cap. A heartbeat ping runs every 30 s, and a connection that hasn't answered is terminated. A room with no connections is dropped after `ROOM_IDLE_MS = 10 min` (Phase 4 adds a persistence flush before the drop).
- WS URL: the web app reads a **runtime** server env var `WS_URL` (default `ws://localhost:1234`) in a dynamic server component (`await connection()` from `next/server`), and passes it to the client as a prop. It never uses `NEXT_PUBLIC_WS_URL`, because Next inlines that at build time and the e2e and deploy builds could then not point at another server without a rebuild. This deviates from spec §5.9/§5.15 and is recorded in DECISIONS.
- Room selection (temporary until Phase 4's `/board/[roomId]`): `/?room=<id>`. A missing or invalid `room` → `router.replace('/?room=' + nanoid(10))`.
- Awareness local state is exactly `{ user: { name: string (1–32 chars), color: one of PRESENCE_COLORS }, cursor: { x: number, y: number } | null }`, in flow coordinates. Remote states that fail the zod schema are ignored.
- Identity: a random adjective-animal name (e.g. "Calm Otter") plus a colour from a fixed palette of 8, stored in `sessionStorage` under `whiplash:identity`, so it lasts for the tab session. The name is editable.
- Cursor publishing is throttled to at most one awareness update per 33 ms (~30 Hz). The trailing position is always sent, and leaving the canvas sends `cursor: null`.
- Undo stays local: `Y.UndoManager` tracks only local origins, so Ctrl+Z never reverts a collaborator's edit.
- Work in worktree/branch `phase-2-multiplayer`; merge only after Task 6's gate.

## Review Focus

1. **Peer-supplied garbage:** a peer (or a modified client) writes a def whose pen shape has no `points`, a node with `position: "abc"`, or an awareness state `{ user: 5 }`. Nobody's canvas crashes, the bad def resolves as missing (instances show "Custom (deleted)"), the node renders at `{0,0}`, the bad presence state is skipped, and export still passes `parseTopology`. *(Task 4 unit, Task 3 unit.)*
2. **Server robustness:** a malformed binary message, an oversized frame, an invalid room path, or a client vanishing without a close frame. The server never crashes, other rooms and connections are unaffected, and a vanished client's awareness state is removed for the others. *(Task 1 tests.)*
3. **Reconnect after a server restart or network drop:** edits made while offline merge when the connection returns, the status indicator goes connected → connecting/offline → connected, and the board is never cleared. *(Task 1 reconnect test, Task 2 status unit + e2e.)*
4. **Undo with collaborators:** A edits node 1 and B edits node 2; A's Ctrl+Z reverts only A's change. A concurrent delete-vs-save of the same def ends with a valid board (the def is resurrected with no instances, as documented in DECISIONS). *(Task 4 unit.)*
5. **Remote deletion under a local UI:** a peer deletes the node you have selected, the def open in your custom-component dialog, or the def in your delete confirm. Selection clears without errors, the dialog shows "This component was deleted by someone else. Saving will create a new one.", and the confirm auto-cancels. *(Task 5 e2e.)*

---

### Task 1: `apps/ws-server`: typed y-protocols sync + awareness server

**Files:**
- Create: `apps/ws-server/package.json` (`name: "ws-server"`, `type: "module"`; scripts `build: tsc -p .`, `start: node dist/index.js`, `dev: node --watch --experimental-strip-types src/index.ts` or the equivalent; `test: vitest run`, `typecheck: tsc --noEmit`, `lint: eslint .`), `tsconfig.json` (strict, NodeNext, outDir `dist`), `eslint.config.mjs` (typescript-eslint recommended), `vitest.config.ts`.
- Create: `apps/ws-server/src/rooms.ts`, `src/protocol.ts`, `src/server.ts`, `src/index.ts`.
- Test: `apps/ws-server/src/server.test.ts`, `src/protocol.test.ts`.

**Interfaces:**
- Produces:
  - `ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/`; `parseRoomFromPath(pathname: string): string | null`, where `'/abc'` → `'abc'` and `'/'`, `'/a/b'`, `'/bad id'` → `null`.
  - `class Room { readonly id: string; readonly doc: Y.Doc; readonly awareness: Awareness; readonly conns: Map<WebSocket, Set<number>>; }`, with `RoomRegistry.get(id): Room` (it creates the room) and `RoomRegistry.release(room)` (it schedules the drop after `ROOM_IDLE_MS` once `conns.size === 0`, and cancels the drop if someone rejoins). `RoomRegistry.size` exists for tests.
  - `handleMessage(room, conn, data: Uint8Array): void`. It handles `messageSync = 0` (`readSyncMessage` with `conn` as the transaction origin, and replies only when the reply has content) and `messageAwareness = 1` (`applyAwarenessUpdate`, recording the client ids that this conn controls). It throws on unknown types; the caller catches the error and closes that conn with `1003`.
  - `createWsServer({ port, roomIdleMs? }): Promise<{ port: number; close(): Promise<void>; rooms: RoomRegistry }>`. It runs an `http` server answering `GET /health` → 200 `ok` (anything else → 404) and a `WebSocketServer({ noServer: true, maxPayload: 5 * 1024 * 1024 })` on upgrade.
    - On connect, it sends sync step 1 and the current awareness states.
    - Doc `update` events are broadcast to every conn of the room.
    - Awareness `update` events are broadcast, and the conn's controlled ids are tracked.
    - On close or terminate, the server calls `removeAwarenessStates(awareness, ids, null)`, then `release`.
    - `port: 0` picks a free port, which the tests use.
  - `src/index.ts`: reads `WS_PORT` (default `1234`) and logs `ws-server listening on <port>`. On `SIGINT`/`SIGTERM` it calls `close()` and then exits 0.
- [ ] **Step 1: Write the failing tests.** Use real sockets: the server on port 0, and clients built from `y-websocket`'s `WebsocketProvider` with `WebsocketPolyfill: ws` in the Node environment. First check Context7 for `y-protocols` `sync`/`awareness` and `y-websocket` provider events.
  - `protocol.test.ts`: `parseRoomFromPath` cases above. `handleMessage` with message type `9` throws.
  - `server.test.ts`:
    - `GET /health` gives 200 and `ok`. `GET /nope` gives 404.
    - Two providers in room `r1`: a `Y.Map` set in A appears in B (await B's `sync`, then poll until present).
    - Room `r2` does not see `r1`'s data.
    - Awareness: A sets local state `{user:{name:'A'}}`, and B's `awareness.getStates()` contains it. After A's `provider.destroy()`, B no longer has A's client id.
    - Vanished client: a raw `ws` client joins and sends an awareness update, then `socket.terminate()` is called with no close frame. Its state is removed for B within the heartbeat window. Inject a short heartbeat interval via an option (`heartbeatMs`, default 30 000).
    - An invalid room (`/bad%20id`) is closed with code 4400.
    - Garbage bytes `[255, 1, 2]` from a raw client close that client with 1003. B in the same room keeps syncing afterwards.
    - Reconnect: A edits while the server is closed and restarted on the same port with a fresh registry, then A reconnects. B, joining the new server after A, sees A's edits. This shows that client-held state repopulates a fresh room.
    - Idle drop: with `roomIdleMs: 50`, the room is gone from `rooms` after the last client leaves and the delay passes. A client rejoining within the delay keeps the same `Room`.
- [ ] **Step 2:** `npm test -w apps/ws-server` → FAIL (the modules are missing).
- [ ] **Step 3: Implement.** Install `npm i yjs@^13.6 y-protocols@^1 lib0 ws@^8 -w apps/ws-server` and `npm i -D typescript @types/node@^24 @types/ws vitest y-websocket@^3 eslint typescript-eslint -w apps/ws-server`. Then run `npm ls yjs` and confirm a single `13.x` across the repo. Wrap every `ws` `message` handler in try/catch so that no exception escapes to the process.
- [ ] **Step 4:** `npm test -w apps/ws-server && npm run typecheck -w apps/ws-server && npm run build -w apps/ws-server` → PASS. `node apps/ws-server/dist/index.js` followed by `curl localhost:1234/health` prints `ok`.
- [ ] **Step 5: Commit** `feat(ws-server): typed y-protocols sync and awareness server`.

---

### Task 2: Web: synced board doc, room routing, connection status

**Files:**
- Create: `apps/web/src/sync/useBoardDoc.ts`, `apps/web/src/sync/connectionStatus.ts` (+ `connectionStatus.test.ts`), `apps/web/src/sync/room.ts` (+ `room.test.ts`), `apps/web/src/components/editor/BoardClient.tsx`.
- Modify:
  - `apps/web/src/app/page.tsx`: becomes an async server component. It does `await connection()`, sets `wsUrl = process.env.WS_URL ?? 'ws://localhost:1234'`, and renders `<Suspense><BoardClient wsUrl={wsUrl} /></Suspense>`.
  - `BoardContext.tsx`: accepts an optional `provider` and exposes `provider: WebsocketProvider | null` and `awareness: Awareness | null` on `Board`.
  - `TopBar.tsx`: adds the connection pill and the share button.
  - `apps/web/playwright.config.ts`: `webServer` becomes an array:
    1. `npm run start -w apps/ws-server` with `env: { WS_PORT: '1334' }`, url `http://localhost:1334/health`.
    2. The web app as today, with `env: { WS_URL: 'ws://localhost:1334' }`.

    The root `e2e` script builds the ws-server first: root `build` already builds all workspaces.
    Give both `webServer` entries `cwd: '..'` (the repo root), so the `-w` paths resolve.
  - Root `package.json` `dev`: `concurrently -n ws,web "npm run dev -w apps/ws-server" "npm run dev -w apps/web"`. Install it with `npm i -D concurrently@^9` at the root.
  - Add `.env.example` with `WS_URL=ws://localhost:1234` and `WS_PORT=1234`.
- Test: `apps/web/e2e/sync.spec.ts`.

**Interfaces:**
- Consumes: Task 1's server (protocol only).
- Produces:
  - `room.ts`: `ROOM_ID` (the same regex), `isValidRoomId(s): boolean`, `newRoomId(): string` (`nanoid(10)`).
  - `connectionStatus.ts`: `type ConnectionStatus = 'connecting' | 'connected' | 'offline'`, and `nextStatus(prev, event)`. The events are y-websocket `status` events (`connected`/`connecting`/`disconnected`) plus `'closed'` (permanent). Mapping: `disconnected` → `offline`; `connecting` after `offline` stays `offline` until `connected`; `closed` → `offline`.
  - `useBoardDoc(roomId: string, wsUrl: string): { doc: Y.Doc; provider: WebsocketProvider | null; status: ConnectionStatus }`. It creates the doc and provider in an effect (never during render), sets `provider.destroy()` and `doc.destroy()` on cleanup, and exposes status via `useSyncExternalStore` over the provider's `status` event.
  - `Board` gains `provider` and `awareness` (null when no provider, e.g. in unit-style mounts).
  - DOM: `topbar-connection` (`data-status` = the status; the visible text is "Live", "Connecting…" or "Offline", with the dot colour from existing tokens) and `topbar-share`, which copies `location.href` to the clipboard and shows the toast "Link copied".
- [ ] **Step 1: Write failing tests.**
  - `room.test.ts`: valid and invalid ids; `newRoomId()` matches the regex.
  - `connectionStatus.test.ts`: the mapping table above, including `connected → disconnected → connecting → connected` = `connected, offline, offline, connected`.
  - `sync.spec.ts` (two contexts):
    - Visiting `/` redirects to `/?room=<10 chars>`.
    - A and B open the same `/?room=e2e-<random>`, and both show `topbar-connection[data-status=connected]`.
    - A drags in `apiGateway`, and B sees a node with that kind.
    - A moves it, and B's node position changes (compare bounding boxes).
    - B renames it via the inspector, and A shows the new label.
    - A creates a custom component, and B's palette shows `palette-item-custom:<id>`.
    - `/?room=bad%20id` is replaced by a fresh valid room.
  - The existing e2e specs keep passing unchanged. Each fresh `/` load gets a new random room, so tests stay isolated.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.** Check Context7 first for the y-websocket provider `status` event payload and Next 16's `connection()` and `useSearchParams` with Suspense. `BoardClient` reads `room` with `useSearchParams` and redirects if it is invalid. Otherwise it calls `useBoardDoc` and renders `<BoardProvider doc provider><Editor/></BoardProvider>`. While `doc` is null (first render before the effect), render the editor shell skeleton (top bar plus an empty canvas area), not a spinner. Edits made before the first sync are fine: Yjs merges them.
- [ ] **Step 4:** Run unit tests + `npm run build && npm run e2e` → PASS (all existing specs plus `sync.spec.ts`).
- [ ] **Step 5: Commit** `feat(web): sync boards through the ws-server by room`.

---

### Task 3: Presence: identity, avatars, live cursors

**Files:**
- Create: `apps/web/src/presence/identity.ts` (+ `identity.test.ts`), `presence/awarenessState.ts` (+ test), `presence/throttle.ts` (+ test), `presence/usePresence.ts`, `components/presence/PresenceStack.tsx`, `components/presence/RemoteCursors.tsx`.
- Modify: `TopBar.tsx` (mounts `PresenceStack`), `Canvas.tsx` (pointer move/leave publishes the cursor; mounts `RemoteCursors` inside React Flow's `ViewportPortal`), `BoardContext.tsx` or `BoardClient.tsx` (sets the initial local awareness state from the identity).
- Test: `apps/web/e2e/presence.spec.ts`.

**Interfaces:**
- Consumes: `Board.awareness` (Task 2).
- Produces:
  - `identity.ts`:
    - `PRESENCE_COLORS`: 8 hex colours, each with ≥ 3:1 contrast against both theme canvas backgrounds and ≥ 4.5:1 against white name-tag text. Tag text is white on the colour, so pick darker tones.
    - `ADJECTIVES` and `ANIMALS` (≥ 24 each).
    - `randomIdentity(rand = Math.random): { name: string; color: string }`.
    - `loadIdentity(storage: Storage | null): Identity`, which persists under `whiplash:identity`, validates what it reads, and regenerates on garbage.
    - `saveName(storage, identity, name): Identity`, which trims, clamps to 1–32 characters, and keeps the old name if the result is empty.
  - `awarenessState.ts`: `AwarenessStateSchema` (zod; the exact shape from Global Constraints) and `readPeers(states: Map<number, unknown>, selfId: number): Peer[]` with `Peer = { clientId: number; name: string; color: string; cursor: {x:number;y:number} | null }`. It skips invalid states and self, and sorts by `clientId`.
  - `throttle.ts`: `createThrottle<T>(fn: (v: T) => void, ms: number, now = performance.now): { push(v: T): void; flush(): void; cancel(): void }`. It fires leading and trailing, at most once per `ms`, and the trailing value is always the latest.
  - `usePresence(): { self: Peer | null; peers: Peer[]; setName(name: string): void }` over Awareness `change`, using `useSyncExternalStore` with a cached snapshot.
  - DOM:
    - `presence-self`: your avatar button. Clicking it opens `presence-name-input`; Enter commits, and Escape and blur cancel.
    - `presence-avatar-<clientId>` for each peer; its `title` is the name, the initials are text, and the background is the colour.
    - `remote-cursor-<clientId>`: an arrow plus a name tag, positioned in flow coordinates.
- [ ] **Step 1: Write failing tests.**
  - `identity.test.ts`: `randomIdentity` with a seeded `rand` is deterministic and gives a name `"<Adjective> <Animal>"`. `loadIdentity` regenerates when it reads `'{"name":5}'`. `saveName` trims `'  Ada  '` to `'Ada'`, keeps the old name for `''`, and clamps a 40-character name to 32.
  - `awarenessState.test.ts`: `readPeers` skips `{user:5}`, `{user:{name:'',color:'#000'}}`, a colour not in the palette, and self. It keeps a valid peer whose cursor is null. A name containing `<img src=x onerror=alert(1)>` is kept verbatim (it is rendered as text).
  - `throttle.test.ts` (fake time):
    - With pushes at t = 0, 10, 20, 40 and ms 33: fires at 0 with v0, then once with the latest value at 33.
    - `flush()` fires the pending value immediately.
    - `cancel()` drops it.
  - `presence.spec.ts` (two contexts, one room):
    - Each context shows one `presence-avatar-*` for the other and its own `presence-self`.
    - A moves the mouse over the canvas, and B shows `remote-cursor-*` containing A's name. A's mouse leaving the canvas hides the cursor for B.
    - A renames itself to "Ada", and B's avatar title and cursor tag read "Ada".
    - B's page closing removes B's avatar from A within 5 s.
    - The name persists across a reload in the same tab, because it lives in `sessionStorage`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.** Check Context7 for React Flow `ViewportPortal` and `screenToFlowPosition`, and y-protocols Awareness `setLocalStateField` and the `change` event. Cursor movement is interpolated with a CSS `transform` transition of 80 ms linear, and none under `prefers-reduced-motion`. The cursor tag text is white. Presence never writes to the Y.Doc.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(web): presence avatars, editable names and live cursors`.

---

### Task 4: Doc layer under concurrency: validating reads, coalesced writes, concurrency tests

**Files:**
- Create: `apps/web/src/doc/guards.ts` (+ `guards.test.ts`), `apps/web/src/doc/concurrency.test.ts`.
- Modify: `apps/web/src/doc/flowStore.ts` (read through the guards; coalesce position/dimension writes per animation frame), `doc/topology.ts` (`docToTopology` reads through the guards), `doc/componentDefs.ts` (`getDefsMap` returns only valid defs), `hooks/useComponentDefs.ts` (only valid defs).

**Interfaces:**
- Produces:
  - `guards.ts`:
    - `readDef(value: unknown): ComponentDef | null`: `ComponentDefSchema.safeParse`, memoised in a `WeakMap` by object identity.
    - `validDefs(map: Y.Map<unknown>): Pick<ReadonlyMap<string, ComponentDef>, 'get'>`: `get(id)` returns `readDef(map.get(id)) ?? undefined`.
    - `readNodeFields(node: Y.Map<unknown>): { kind: string; position: {x:number;y:number}; parentId: string | null; size: {w:number;h:number} | null }`. A non-string kind becomes `'customDeleted'`. A non-finite or missing position becomes `{0,0}`. A non-string or missing parent becomes `null`. Size is used only when both values are finite and > 0.
    - `readNodeData(data: unknown): NodeData`. It keeps the keys whose values pass `NodeDataSchema`'s field types and drops the rest.
  - The flow store resolves kinds with `resolveKind(kind, validDefs(componentDefs))`. An invalid def therefore renders its instances as deleted, and export emits them as `customDeleted`.
  - Write coalescing: the flow store collects `position` and `dimensions` changes from `onNodesChange` and applies them in one transaction per `requestAnimationFrame`, with the latest value per node winning. A change with `dragging: false` (drag end), or `resizing: false`, flushes synchronously. `store.destroy()` cancels the pending frame after flushing. The scheduler is injectable (`createFlowStore(doc, { schedule?: (cb) => cancel })`) for tests.
- [ ] **Step 1: Write failing tests.**
  - `guards.test.ts`:
    - A def whose pen shape has no `points` → `readDef` returns `null`, and the same object returns the same result (memoised).
    - `readNodeFields` with `position: 'abc'` → `{0,0}`; with `kind: 7` → `'customDeleted'`; with `size: {w: -1, h: 5}` → `null`.
    - `readNodeData` drops `rps: 'fast'` and keeps `label`.
  - `concurrency.test.ts` (two or three docs, exchanging updates with `Y.applyUpdate`):
    1. **Garbage from a peer:** B writes an invalid def plus a node of that kind, and a raw node with `position: 'abc'`. After the merge, A's `docToTopology` passes `parseTopology`, the custom node exports as `customDeleted`, the garbage node is at `{0,0}`, and A's flow store snapshot builds without throwing (Review Focus 1).
    2. **Edge last-writer-wins (documents the Phase 1a limitation):** A sets the edge's kind and B sets its label at the same time. After the merge, both docs are equal and exactly one of the two changes survives. Assert the two docs agree, not which change wins.
    3. **Different fields of one node both win:** A sets `label` and B sets `rps` concurrently, and both survive.
    4. **Undo stays local:** A edits node 1 and B edits node 2. Both merge. A's `undo()` reverts node 1 only, and B's change survives in both docs after re-sync (Review Focus 4).
    5. **Delete vs save:** A runs `removeComponentDef(d1)` while B runs `saveComponentDef({id:'d1', …})`. After the merge, both docs agree, the export passes `parseTopology`, and `countInstances(d1) === 0` (the documented limitation).
    6. **Parent deleted concurrently:** A deletes a group while B adds a child into it. After the merge, the export passes, the child has `parentId: null`, and its exported position is the child's stored relative position. This documents the known jump; DECISIONS gets the entry.
  - `flowStore.test.ts` (extend):
    - Three position changes for one node inside one frame cause one doc transaction, holding the last position.
    - A `dragging:false` change flushes without waiting for the frame.
    - `destroy()` with a pending frame flushes, then cancels.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.** Replace the casts in the flow store and export readers with the guards. Undo behaviour must not change: coalescing happens inside the continuous gesture, so a drag is still one undo step.
- [ ] **Step 4:** `npm test -w apps/web` → PASS (all existing tests included).
- [ ] **Step 5: Commit** `feat(doc): validate peer data on read and coalesce drag writes`.

---

### Task 5: UI under concurrency + Phase 1 carry-overs

**Files:**
- Modify:
  - `components/editor/BoardContext.tsx`: one shared defs store per doc, created like the flow store.
  - `hooks/useComponentDefs.ts`: becomes `useComponentDefs()` and `useComponentDef(id)` over the shared store; no per-consumer observers.
  - `components/custom/CustomComponentDialog.tsx`: watches the edited def id while open.
  - `components/custom/DeleteDefConfirm.tsx` / `palette/CustomSection.tsx`: the confirm auto-cancels when the target def disappears, and refreshes its count when instances change.
  - `components/palette/useDnD.tsx` and the undo shortcut hook: Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z are ignored while a palette drag ghost is showing.
  - `doc/undo.ts`: `endGesture()` also resets `captureTimeout` to `CAPTURE_TIMEOUT_MS`, and `createGestureController` resets it on undo-manager destroy and unmount. This fixes the 24 h timeout an aborted drag left behind.
  - `components/canvas/Canvas.tsx`: one drag start/stop path for single and selection drags, so `finishDrag` runs exactly once per drag.
- Test: `apps/web/e2e/concurrent-ui.spec.ts`, and extend `doc/undo.test.ts`.

**Interfaces:**
- Consumes: Tasks 2–4.
- DOM: `custom-def-deleted-notice` (text: "This component was deleted by someone else. Saving will create a new one."). The dialog heading switches from "Edit component" to "New component" at the same moment.
- [ ] **Step 1: Write failing tests.**
  - `undo.test.ts`:
    - `beginContinuousGesture()` followed by `endGesture()` (no `endContinuousGesture`) leaves `captureTimeout === CAPTURE_TIMEOUT_MS`.
    - Destroying the undo manager mid-gesture leaves no 24 h timeout on a new controller.
  - `concurrent-ui.spec.ts` (two contexts, one room):
    - **Selected node removed:** A selects a node and B deletes it. A's inspector closes and no page error is logged (`page.on('pageerror')` collects nothing).
    - **Def deleted while editing:** A opens Edit on a def, and B deletes that def. A sees `custom-def-deleted-notice`. A's Save creates a new def, so B's palette shows one item with A's name.
    - **Def deleted under the confirm:** A opens the delete confirm, and B deletes the def. A's confirm closes by itself.
    - **Undo during a palette drag:** A starts a palette drag and presses Ctrl+Z mid-drag. Nothing is undone, and the drop still places the node.
    - **One finishDrag per drag:** a multi-select drag of two nodes in A is undone by exactly one Ctrl+Z, and B sees both nodes move back.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.** The shared defs store follows the flow store's pattern: lazy observe, a cached snapshot, and `destroy()` in the provider's effect.
- [ ] **Step 4:** Unit tests + `npm run build && npm run e2e` → PASS.
- [ ] **Step 5: Commit** `fix(web): keep dialogs, confirms and gestures correct under concurrent edits`.

---

### Task 6: Phase 2 acceptance, DECISIONS, README dev notes, gate

**Files:**
- Create: `apps/web/e2e/phase-2.spec.ts`.
- Modify:
  - `DECISIONS.md`: entries for:
    - runtime `WS_URL` instead of build-inlined `NEXT_PUBLIC_WS_URL`;
    - validate-on-read for peer data;
    - coalescing drag writes per animation frame instead of a local working copy (spec §4.2 rejects the working copy) or a fixed-interval throttle;
    - idle room drop after 10 min (memory bound until Phase 4);
    - close code 4400 so clients stop retrying invalid rooms;
    - the concurrent parent-delete jump (known limitation);
    - the captureTimeout reset fix;
    - the double `finishDrag` fix;
    - every other suboptimal choice caught during this phase (the controller hands over the list).
  - `README.md`: the quick start becomes `npm install && npm run dev`, which starts both servers. Add a "Try multiplayer" line (open the same `/?room=` URL in two windows) and document the env vars `WS_URL` and `WS_PORT`.
- [ ] **Step 1: Write the acceptance e2e** `phase-2.spec.ts` (spec §5.12 Phase 2), with two browser contexts on one fresh room:
  - A node added in A appears in B. A node moved in A moves in B. A node renamed in B is renamed in A.
  - Concurrent edits of different fields of the same node: A types a new label while B sets RPS in the inspector, as close together as Playwright allows (start both actions with `Promise.all`). After both settle, both contexts show the new label and the new RPS.
  - Each context sees the other's cursor (`remote-cursor-*`) and name, and both presence stacks show 2 people.
  - An edge connected in A appears in B with the same kind.
  - A exports, and the JSON deep-equals B's export, apart from key order: compare both `parseTopology` results.
- [ ] **Step 2:** Run → it should pass on Tasks 1–5. Any failure is a real defect: fix it in the owning code, and record it in the report.
- [ ] **Step 3:** Write the DECISIONS entries and the README changes.
- [ ] **Step 4: Phase gate.** From the repo root, on a clean checkout state: `rm -rf apps/web/.next apps/web/next-env.d.ts apps/ws-server/dist && npm run typecheck && npm run lint && npm test && npm run build && npm run e2e`. Everything must pass. Paste the summary lines into the report.
- [ ] **Step 5: Commit** `feat: phase 2 multiplayer acceptance`.
