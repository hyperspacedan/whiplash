# Phase 1a: Single-Player Architecture Canvas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single-player architecture canvas in `apps/web` where all diagram state lives in a local `Y.Doc`: a searchable catalog palette with drag-and-drop, component/note/group nodes, an inspector for metadata, traffic/replication edges, export/import JSON, and undo/redo.

**Architecture:** Three layers. `src/domain` is pure types, catalog, and zod schemas. `src/doc` is all `Y.Doc` reads and writes, plus a cached Doc→React Flow snapshot store. `src/components` is React UI that renders the snapshot and routes React Flow changes back into the doc. React Flow runs in controlled mode, fed by `useSyncExternalStore`. Per-user ephemeral state (selection, measured sizes, dragging flag) lives in the flow store's local layer, never in the doc.

**Tech Stack:** Next.js 16 (App Router) · React 19 · TypeScript · Tailwind 4 · `@xyflow/react@^12.12` · `yjs@^13.6` · `zod@^4` · `nanoid` · Vitest · Playwright.

**Spec:** `docs/superpowers/specs/2026-11-20-whiplash-design.md` (§5.1–5.4, §5.12 Phase 1). Roadmap: `docs/superpowers/plans/2026-11-20-whiplash-roadmap.md`.

## Global Constraints

See the roadmap's Global Constraints; all apply. Phase-specific:
- Work in worktree/branch `phase-1a-canvas`; merge to `main` only after Task 8's verification passes.
- No `useState`/`useReducer`/`localStorage` holding nodes, edges, or their data. Local draft text
  in an input while editing is allowed; it commits to the doc on Enter/blur.
- Node data fields exactly: `label: string`, `rps: number|null`, `capacityRps: number|null`,
  `replicas: integer ≥ 1 (default 1)`, `notes: string`. Note nodes: `text: string`. Group nodes: `label: string`.
- Edge kinds exactly `traffic` (default, animated dashes source→target) and `replication`
  (static dashed, no animation).
- Topology export `version: 1`, React Flow internals stripped (spec §5.4).

## Review Focus

1. **Malformed import** (bad JSON, `version ≠ 1`, duplicate ids, edge to a missing node, unknown kind) → rejected with a visible error toast. The board is unchanged. *(Task 3, Task 8 tests.)*
2. **Deleting a node with connected edges** → its edges are removed in the same transaction, so export never contains dangling edges. *(Task 4 test.)*
3. **Deleting a group with children** → children survive, re-parented to the root at their unchanged absolute position. *(Task 4 test.)*
4. **Numeric inspector input** (empty → `null`; negative, non-numeric, or `replicas` < 1 / non-integer → rejected, the field shows an error, and the doc is untouched). *(Task 3 test for the op, Task 6 e2e.)*
5. **Undo granularity:** a whole drag is one undo step (not one per pixel), and an import is one undo step. *(Task 4 test.)*

---

### Task 1: Monorepo + web app scaffold + test tooling

**Files:**
- Create: `/package.json` (workspaces `apps/*`; scripts `dev`, `build`, `test`, `e2e`, `typecheck`, `lint` delegating with `-w`/`--workspaces`), `/.gitignore`, `/.nvmrc` (`24`), `/DECISIONS.md`
- Create: `apps/web/` via `npx create-next-app@16 apps/web --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --no-turbopack` (check flags with Context7/`--help` first; drop any that no longer exist)
- Create: `apps/web/vitest.config.ts` (environment `node`, include `src/**/*.test.ts`, alias `@` → `src`)
- Create: `apps/web/playwright.config.ts` (testDir `e2e`, baseURL `http://localhost:3100`, webServer `npm run start -- -p 3100`, `reuseExistingServer: !process.env.CI`, chromium only)
- Create: `apps/web/e2e/smoke.spec.ts`
- Modify: `apps/web/package.json` scripts: `test: vitest run`, `e2e: playwright test`, `typecheck: tsc --noEmit`
- Modify: `apps/web/src/app/page.tsx` → minimal page with `<h1>Whiplash</h1>` (replaced in Task 5)

**Interfaces:**
- Produces: root `npm run build|test|e2e|typecheck` work from repo root.

- [ ] **Step 1:** Scaffold as above. Install `@xyflow/react@^12.12 yjs@^13.6 zod@^4 nanoid` in `apps/web`; dev-install `vitest @playwright/test`; run `npx playwright install chromium`.
- [ ] **Step 2: Write the failing smoke test** `e2e/smoke.spec.ts`: `test('home renders', …)` → `await page.goto('/')`; `await expect(page.getByRole('heading', { name: 'Whiplash' })).toBeVisible()`.
- [ ] **Step 3:** Run `npm run build && npm run e2e` from root. Expected: FAIL before `page.tsx` is changed, PASS after.
- [ ] **Step 4:** Seed `DECISIONS.md` with these entries (format: `## YYYY-MM-DD — Title` / Context / Caught / Fix / Why):
  1. `y-websocket/bin/utils` no longer exists (moved to `@y/websocket-server`), and that package depends on a `yjs@14` prerelease while the `y-websocket@3` client peers `yjs@^13` → own typed y-protocols server on `yjs@13` (Phase 2).
  2. `@xyflow/react@13` released 2026-11-16 with no docs in Context7 yet → pin `^12.12`.
  3. AI settings in `localStorage`, never in the `Y.Doc` (keys would sync to collaborators).
  4. localhost AI base URLs called browser-direct, not via the server.
  5. Fixed patch vocabulary instead of free-form AI mutations.
  6. Snapshot persistence over an update log.
  7. Motion for UI chrome only, not node/edge animation.
  8. Measured sizes/selection/dragging kept in a local ephemeral layer, not the `Y.Doc` (per-user UI state; syncing it would make one user's selection select nodes for everyone).
- [ ] **Step 5: Commit** `chore: scaffold monorepo, web app, vitest and playwright`.

---

### Task 2: Domain: roles, catalog, topology schema

**Files:**
- Create: `apps/web/src/domain/roles.ts`, `catalog.ts`, `topology.ts`
- Test: `apps/web/src/domain/catalog.test.ts`, `topology.test.ts`

**Interfaces:**
- Produces:
  - `type Role = 'client'|'edge'|'gateway'|'loadBalancer'|'service'|'worker'|'database'|'cache'|'queue'|'stream'|'storage'|'search'|'external'|'other'`; `ROLES: readonly Role[]`; `ROLE_LABELS: Record<Role,string>`.
  - `interface CatalogEntry { kind: string; name: string; role: Role; description: string; icon: string /* lucide icon name */; accent: string /* tailwind color token e.g. 'sky' */ }`
  - `CATALOG: readonly CatalogEntry[]`; `getCatalogEntry(kind: string): CatalogEntry | undefined`.
  - `NodeDataSchema` (fields `label`, `rps`, `capacityRps`, `replicas`, `notes`, optional `text` for notes); `type NodeDataField = keyof NodeData`; `TopologyNodeSchema`, `TopologyEdgeSchema`, `TopologySchema` (zod); `type Topology`, `TopologyNode`, `TopologyEdge`; `EDGE_KINDS = ['traffic','replication'] as const`; `type EdgeKind`.
  - `parseTopology(input: unknown): { ok: true; topology: Topology } | { ok: false; error: string }`.

- [ ] **Step 1: Write failing tests.**
  - `catalog.test.ts`: kinds unique; every `role` ∈ `ROLES`; contains exactly-named kinds `apiGateway, loadBalancer, microservice, postgres, redis, queue` with roles `gateway, loadBalancer, service, database, cache, queue`; `CATALOG.length` between 20 and 26; `getCatalogEntry('nope')` is `undefined`; every `description` non-empty and ≤ 140 chars.
  - `topology.test.ts`: parses the spec §5.4 example (without `componentDefs`); `node.kind` may be a catalog kind, `'note'`, or `'group'`; rejects `version: 2`; rejects duplicate node ids; rejects an edge whose `source`/`target` is missing; rejects an unknown `kind`; rejects `replicas: 0` and `replicas: 1.5`; rejects `rps: -1`; accepts `rps: null`; `parseTopology('{')`-style non-object input returns `{ok:false}` with a non-empty `error`.
- [ ] **Step 2:** `npm test -w apps/web`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.** Catalog has the 6 originals plus roughly: `webClient` (client), `mobileClient` (client), `cdn` (edge), `dns` (edge), `waf` (edge), `authService` (service), `worker` (worker), `scheduler` (worker), `mysql` (database), `nosql` (database), `objectStorage` (storage), `searchIndex` (search), `eventStream` (stream), `dataWarehouse` (storage), `externalApi` (external), `notificationService` (service). Exported topology nodes carry `role` (derived; spec §5.4). Cross-field checks (duplicate ids, dangling edges, unknown kinds) live in a `.superRefine` on `TopologySchema`. Install `lucide-react` for icons.
- [ ] **Step 4:** `npm test -w apps/web`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(domain): roles, component catalog, topology schema`.

---

### Task 3: Doc layer: board maps, node/edge ops, topology round-trip

**Files:**
- Create: `apps/web/src/doc/origins.ts`, `board.ts`, `nodes.ts`, `edges.ts`, `topology.ts`
- Test: `apps/web/src/doc/nodes.test.ts`, `edges.test.ts`, `topology.test.ts`

**Interfaces:**
- Consumes: Task 2 types/schemas.
- Produces:
  - `origins.ts`: `LOCAL_ORIGIN = 'local'`, `IMPORT_ORIGIN = 'import'` (symbols are fine too; export consts).
  - `board.ts`: `getBoardMaps(doc: Y.Doc): { nodes: Y.Map<Y.Map<unknown>>; edges: Y.Map<EdgeRecord>; meta: Y.Map<unknown> }`; `type EdgeRecord = { id; source; target; kind: EdgeKind; label?: string }`.
    Per-node `Y.Map` keys: `kind`, `position` (`{x,y}`), `parentId` (`string|null`), `size` (`{w,h}|null`), `data` (nested `Y.Map`). Spec §5.3.
  - `nodes.ts`: `addNode(doc, input: { kind: string; position: XY; parentId?: string|null; label?: string; size?: Size }): string` (returns nanoid; defaults label from catalog name / `'Note'` / `'Group'`); `moveNode(doc, id, position: XY)`; `updateNodeData(doc, id, field: NodeDataField, value: unknown): { ok: true } | { ok: false; error: string }` (validates with `NodeDataSchema.shape[field]`); `setNodeParent(doc, id, parentId: string|null, position: XY)`; `resizeNode(doc, id, size)`; `removeNodes(doc, ids: string[])`.
  - `edges.ts`: `addEdge(doc, { source, target, kind?: EdgeKind }): string | null` (null when an identical source+target+kind exists or an endpoint is missing; self-loops allowed); `removeEdges(doc, ids)`; `setEdgeKind(doc, id, kind)`; `setEdgeLabel(doc, id, label)`.
  - `topology.ts`: `docToTopology(doc): Topology`; `loadTopology(doc, topology: Topology): void` (replace all, one transaction with `IMPORT_ORIGIN`).
  - All mutators accept an optional final `origin = LOCAL_ORIGIN` and run inside `doc.transact(fn, origin)`.

- [ ] **Step 1: Write failing tests.**
  - `nodes.test.ts`:
    - `addNode(doc,{kind:'postgres',position:{x:10,y:20}})` → `docToTopology(doc).nodes[0]` has `label:'PostgreSQL'` (catalog name), `replicas:1`, `rps:null`, `role:'database'`.
    - **Concurrent field merge:** two docs A and B synced via `Y.applyUpdate(Y.encodeStateAsUpdate(...))`. A `moveNode(n,{x:99,y:0})`, B `updateNodeData(n,'label','orders-db')` (both before exchange). After exchanging updates both ways, both docs show position `{x:99,y:0}` **and** label `orders-db`.
    - `updateNodeData(doc,id,'replicas',0)` → `{ok:false}` and value unchanged; same for `'rps', -5` and `'replicas', 1.5`; `'rps', null` → ok.
    - `removeNodes` on a node with 2 connected edges → node and both edges gone.
    - Removing a group whose child has relative position `{x:10,y:10}` while the group sits at `{x:100,y:50}` → child remains, `parentId:null`, position `{x:110,y:60}`.
  - `edges.test.ts`: duplicate `addEdge` same source/target/kind returns `null` and the edge count stays 1; same pair with `replication` kind is allowed; missing endpoint → `null`; self-loop allowed.
  - `topology.test.ts`: build board → `docToTopology` → `loadTopology` into a fresh doc → `docToTopology` deep-equals the original; output contains no keys `selected|measured|dragging|width|height`.
- [ ] **Step 2:** Run `npm test -w apps/web`. Expected: FAIL.
- [ ] **Step 3: Implement** the signatures above. Group removal converts each child's position to absolute by adding the group's position (one level of nesting; nested groups not supported in 1a: `setNodeParent` rejects a group as a child of a group).
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(doc): Y.Doc board model with node/edge ops and topology round-trip`.

---

### Task 4: Flow store (Doc → React Flow snapshot, changes → Doc) + undo manager

**Files:**
- Create: `apps/web/src/doc/flowStore.ts`, `apps/web/src/doc/undo.ts`
- Test: `apps/web/src/doc/flowStore.test.ts`, `apps/web/src/doc/undo.test.ts`

**Interfaces:**
- Consumes: Task 3.
- Produces:
  - `type FlowSnapshot = { nodes: Node<FlowNodeData>[]; edges: Edge<FlowEdgeData>[] }`, where React Flow `type` ∈ `'component'|'note'|'group'`, `FlowNodeData = { kind: string; role: Role|null; label: string; rps; capacityRps; replicas; notes; text? }`, and edge `type` ∈ `'traffic'|'replication'`.
  - `createFlowStore(doc: Y.Doc): FlowStore` with
    `subscribe(cb): () => void`, `getSnapshot(): FlowSnapshot`,
    `onNodesChange(changes: NodeChange[]): void`, `onEdgesChange(changes: EdgeChange[]): void`,
    `onConnect(c: Connection): void`, `setSelection(nodeIds: string[], edgeIds: string[])`, `destroy()`.
  - `createBoardUndoManager(doc): Y.UndoManager`: scope `nodes`, `edges` maps; `trackedOrigins: new Set([LOCAL_ORIGIN, IMPORT_ORIGIN])`; `captureTimeout: 500`. The plan also exports `UNDO_TRACKED_ORIGINS` so later phases add `FIX_ORIGIN`.

**Change routing (the decision the implementer can't infer):**
| React Flow change | Goes to |
|---|---|
| `position` (with `position` set) | `moveNode` → doc (every tick, so remote viewers see smooth drags) |
| `position` `dragging` flag, `dimensions`, `select` | local ephemeral layer only |
| `remove` | `removeNodes`/`removeEdges` → doc |
| `add`/`replace` | ignored (adds come through doc ops) |

**Snapshot caching (algorithm):** keep `Map<id, Node>` caches. Subscribe with `nodes.observeDeep` / `edges.observe`. On each event, collect the changed top-level ids (`event.path[0]` for nested events, `event.changes.keys` for top-level) and rebuild **only those** entries. Merge the ephemeral layer (`selected`, `measured`, `dragging`) when building an entry. Produce a new `nodes` array only if something changed, so untouched nodes keep object identity (React Flow skips their re-render). `getSnapshot` returns the same object until the next change (required by `useSyncExternalStore`).

- [ ] **Step 1: Write failing tests.**
  - `flowStore.test.ts`:
    - After `addNode`, `getSnapshot().nodes` has 1 node with `type:'component'` and `data.role:'database'` for kind `postgres`; a `note` kind → `type:'note'`.
    - `onNodesChange([{type:'position',id,position:{x:5,y:6}}])` → doc position `{x:5,y:6}`.
    - `onNodesChange([{type:'dimensions',id,dimensions:{width:100,height:40}}])` → doc unchanged (compare `Y.encodeStateVector` before/after); snapshot node has `measured:{width:100,height:40}`.
    - `onNodesChange([{type:'select',id,selected:true}])` → doc unchanged; snapshot node `selected:true`.
    - Moving node A keeps node B's object identity: `prev.nodes.find(B) === next.nodes.find(B)`.
    - `getSnapshot()` called twice with no change returns the same reference.
    - `onConnect({source:a,target:b,sourceHandle:null,targetHandle:null})` adds a `traffic` edge.
    - `onEdgesChange([{type:'remove',id}])` deletes the edge from the doc.
  - `undo.test.ts`:
    - Twenty `moveNode` calls in under 500 ms (use `vi.useFakeTimers()` or explicit `undoManager.stopCapturing()` boundaries) → one `undo()` restores the original position.
    - `loadTopology` then `undo()` → the board is back to its pre-import state.
    - A change made with origin `'remote-test'` is **not** undone by `undo()`.
- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3: Implement** per the table and algorithm above.
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(doc): cached flow store routing React Flow changes into Y.Doc; local undo manager`.

---

### Task 5: Canvas, node/edge components, palette drag-and-drop

**Files:**
- Create: `apps/web/src/hooks/useFlowStore.ts` (`useFlowStore(store): FlowSnapshot` via `useSyncExternalStore`)
- Create: `apps/web/src/components/editor/BoardContext.tsx` (`BoardProvider({doc, children})`, `useBoard(): { doc; store; undo }`; creates store + undo manager once per doc, destroys them on unmount)
- Create: `apps/web/src/components/editor/Editor.tsx` (layout: top bar slot, left palette, canvas, right inspector slot)
- Create: `apps/web/src/components/canvas/Canvas.tsx` (`<ReactFlow>` controlled, `nodeTypes`, `edgeTypes`, `onNodesChange/onEdgesChange/onConnect` → store, `onSelectionChange` → `store.setSelection`, Background + Controls + MiniMap)
- Create: `apps/web/src/components/canvas/nodes/ComponentNode.tsx`, `NoteNode.tsx`, `GroupNode.tsx`
- Create: `apps/web/src/components/canvas/edges/TrafficEdge.tsx`, `ReplicationEdge.tsx`
- Create: `apps/web/src/components/palette/Palette.tsx`, `apps/web/src/components/palette/useDnD.tsx`
- Modify: `apps/web/src/app/page.tsx` → client component rendering `<Editor>` over a `useMemo(() => new Y.Doc())` (Phase 2 replaces this with `useBoardDoc`). Keep `<h1>Whiplash</h1>` (visually in the top bar) so the smoke test still passes.
- Modify: `apps/web/src/app/globals.css` (import `@xyflow/react/dist/style.css`; keyframes for edge dash flow; `prefers-reduced-motion` disables it)
- Test: `apps/web/e2e/canvas.spec.ts`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces: `useBoard()` context used by Tasks 6–8; DOM contract below.

**DOM contract (tests depend on it):** palette items `data-testid="palette-item-<kind>"` (also `palette-item-note`, `palette-item-group`); palette search `palette-search`; every rendered node root has `data-testid="node"` and `data-kind="<kind>"`; label element `node-label`; edges get `data-testid="edge"` and `data-edge-kind`.

- [ ] **Step 1: Write the failing e2e** `canvas.spec.ts`:
  - `drag postgres from palette creates a node`: pointer-drag `palette-item-postgres` to the canvas centre (`page.mouse.move/down/move/up` with steps) → one `[data-testid=node][data-kind=postgres]` visible with label "PostgreSQL".
  - `palette search filters`: type `redis` in `palette-search` → `palette-item-redis` visible, `palette-item-postgres` hidden.
  - `palette groups by role`: role headings exist (e.g. "Database", "Cache").
- [ ] **Step 2:** `npm run build && npm run e2e`. Expected: FAIL.
- [ ] **Step 3: Implement.** DnD follows React Flow's pointer-events DnD example (verify via Context7: `screenToFlowPosition`, `setPointerCapture`, `elementFromPoint(...).closest('.react-flow')`). The drop calls `addNode` (and, if the drop point is inside a group's bounds, passes `parentId` with a position relative to the group). ComponentNode shows the lucide icon, label, catalog name, `rps / capacityRps` when set, `×N` badge when `replicas > 1`, and four handles (top/left target, bottom/right source). TrafficEdge uses `BaseEdge` + `getBezierPath`, with a CSS class animating `stroke-dashoffset` and an arrow marker. ReplicationEdge is static dashed with no marker animation. GroupNode is resizable (`NodeResizer` → `resizeNode` on resize end) and renders behind its children (`zIndex` −1). NoteNode is a yellow sticky note with no handles. Visual polish is the builder's call (spec §6), but the result should look portfolio-grade, with clear contrast in light and dark.
- [ ] **Step 4:** `npm run build && npm run e2e`. Expected: PASS (smoke + canvas).
- [ ] **Step 5: Commit** `feat(web): canvas with catalog palette drag-and-drop and custom nodes/edges`.

---

### Task 6: Inline label editing, inspector, connecting edges

**Files:**
- Create: `apps/web/src/components/canvas/nodes/EditableLabel.tsx` (double-click → input, Enter/blur commits via `updateNodeData(...,'label',…)`, Escape cancels)
- Create: `apps/web/src/components/inspector/Inspector.tsx`, `NodeInspector.tsx`, `EdgeInspector.tsx`
- Modify: `Editor.tsx` (mount inspector for the single selected node/edge from `store.getSnapshot()` selection)
- Test: `apps/web/e2e/inspector.spec.ts`

**Interfaces:**
- Consumes: `updateNodeData`, `setEdgeKind`, `setEdgeLabel`, `removeNodes`, `removeEdges`.
- DOM contract: `inspector-label`, `inspector-rps`, `inspector-capacity`, `inspector-replicas`, `inspector-notes` (inputs), `inspector-error-<field>` (validation message), `inspector-delete`, `edge-inspector-kind` (select: Traffic / Replication), `edge-inspector-label`.

- [ ] **Step 1: Write the failing e2e** `inspector.spec.ts`:
  - `rename inline`: drop a `microservice`, double-click `node-label`, type `orders-svc`, press Enter → label shows `orders-svc`.
  - `set metadata`: select the node, fill `inspector-rps` 800, `inspector-capacity` 1000, `inspector-replicas` 3 → node shows `800 / 1000` and `×3`.
  - `rejects invalid number`: `inspector-replicas` = `0` → `inspector-error-replicas` visible; node still shows its previous replicas.
  - `connect and switch edge kind`: drop `apiGateway` and `postgres`, drag from the gateway's source handle to the postgres target handle → one `[data-testid=edge][data-edge-kind=traffic]`; click the edge, set `edge-inspector-kind` to Replication → `data-edge-kind=replication`.
  - `delete key removes node and its edges`: select gateway, press `Delete` → node and edge gone.
- [ ] **Step 2:** Run e2e. Expected: FAIL.
- [ ] **Step 3: Implement.** Numeric inputs commit on blur/Enter: empty string → `null`; parse with `Number`; on `{ok:false}` show the returned error and revert the input to the doc value. Inspector field values are read from the snapshot (doc); the only React state is the uncommitted draft.
- [ ] **Step 4:** Run e2e. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): inline labels, node/edge inspector, edge kinds`.

---

### Task 7: Notes and groups behaviour

**Files:**
- Modify: `Canvas.tsx` (`onNodeDragStop`: if a non-group node is dropped inside a group's bounds → `setNodeParent(id, groupId, relativePos)`; dragged out of its parent → `setNodeParent(id, null, absolutePos)`)
- Modify: `NoteNode.tsx` (double-click → textarea, commits `text`)
- Test: `apps/web/e2e/groups.spec.ts`

**Interfaces:**
- Consumes: `setNodeParent`, `resizeNode`, `updateNodeData(...,'text',…)`.

- [ ] **Step 1: Write the failing e2e** `groups.spec.ts`:
  - `drop component into group parents it`: drop a `group`, then drop `redis` inside it; drag the group 200 px right → the redis node moved by ~200 px too (bounding-box delta within ±5 px).
  - `drag out un-parents`: drag redis out of the group; drag the group again → redis does not move.
  - `note text`: drop a `note`, double-click, type `"Assume 10k RPS peak"`, click canvas → text is shown.
- [ ] **Step 2:** Run e2e. Expected: FAIL.
- [ ] **Step 3: Implement.** Hit-testing uses the group's absolute position + `measured`/`size`. React Flow requires parents to appear **before** children in the `nodes` array, so the flow store must emit groups first (add a flow-store unit test: a group created after its child still precedes it in `getSnapshot().nodes`).
- [ ] **Step 4:** Run unit + e2e. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): sticky notes and group boxes with parenting`.

---

### Task 8: Top bar: export, import, undo/redo; Phase 1a acceptance

**Files:**
- Create: `apps/web/src/components/topbar/TopBar.tsx` (title "Whiplash", Undo, Redo, Export JSON, Import JSON)
- Create: `apps/web/src/lib/download.ts` (`downloadJson(filename: string, data: unknown): void` via Blob + object URL)
- Create: `apps/web/src/components/ui/Toast.tsx` (minimal toast; Motion arrives with the panels in Phase 3, so a CSS transition is fine here)
- Create: `apps/web/e2e/fixtures/gateway-postgres.json`, `apps/web/e2e/fixtures/invalid-dangling-edge.json`
- Create: `apps/web/e2e/phase-1a.spec.ts`
- Modify: `Editor.tsx` (keyboard: Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z and Ctrl+Y redo, ignored while typing in inputs)

**Interfaces:**
- Consumes: `docToTopology`, `parseTopology`, `loadTopology`, `useBoard().undo`.
- DOM contract: `topbar-undo`, `topbar-redo`, `topbar-export`, `topbar-import` (hidden `<input type=file data-testid="topbar-import-input">`), `toast` (role `status`).

- [ ] **Step 1: Write the failing acceptance e2e** `phase-1a.spec.ts` (spec §5.12 Phase 1, minus custom components which are 1b):
  - `full flow`: drag `apiGateway` and `postgres` in; rename postgres `orders-db`; set its rps 800; connect gateway → postgres; click `topbar-export` and capture the download (`page.waitForEvent('download')`); parse the file. Expect `version: 1`, 2 nodes, the postgres node `{kind:'postgres', role:'database', label:'orders-db', rps:800, replicas:1}`, 1 edge `{kind:'traffic'}` whose source/target ids match, and no `selected`/`measured`/`dragging` keys anywhere (`JSON.stringify` check).
  - `import replaces board`: set `fixtures/gateway-postgres.json` on `topbar-import-input` → nodes from the fixture visible, the previous ones gone.
  - `invalid import rejected`: import `invalid-dangling-edge.json` → `toast` shows an error mentioning the edge; node count unchanged.
  - `undo/redo`: drop a node, press Ctrl+Z → node gone; Ctrl+Shift+Z → node back. Drag a node 150 px, Ctrl+Z → it returns to the start in one step.
- [ ] **Step 2:** Run e2e. Expected: FAIL.
- [ ] **Step 3: Implement.** Import reads the file text, `JSON.parse` in try/catch → `parseTopology` → on success `loadTopology` + a toast "Imported N components", on failure an error toast with the zod message (first issue path + message). Export filename `whiplash-<yyyyMMdd-HHmm>.json`.
- [ ] **Step 4: Phase gate.** From the repo root: `npm run typecheck && npm run lint && npm test && npm run build && npm run e2e`. Expected: all PASS, and Playwright reports `smoke`, `canvas`, `inspector`, `groups`, `phase-1a` green. Paste the summary lines into the task report.
- [ ] **Step 5: Commit** `feat(web): export/import JSON, undo/redo; phase 1a acceptance test`.
- [ ] **Step 6:** Update memory (`whiplash-project-overview.md`: Phase 1a done + anything decided during it); finish the branch with superpowers:finishing-a-development-branch (merge `phase-1a-canvas` → `main` after the gate passes).
