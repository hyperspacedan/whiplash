# Phase 3: Critic Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** add a critic to the board:
- live deterministic rules;
- an AI reviewer (Anthropic, OpenAI-compatible, a visitor's local Ollama, or a mock in tests);
- a shared, de-duplicated critique panel that highlights the affected nodes and offers one-click, undoable fixes from a fixed set of patches.

**Architecture:** the code is built in layers:
- **Pure domain** (`src/domain/critique/*`): the rules, fingerprints, patch schema and validation, the issue lifecycle planners, the AI wire schema and its guards. All of it works on `Topology` only.
- **Doc layer** (`src/doc/critiques.ts`, `applyFix.ts`, `critiqueStore.ts`): the only code that writes the `critiques` map or applies fixes, with origins `RECONCILE_ORIGIN` (not undoable) and `FIX_ORIGIN` (undoable).
- **Isomorphic providers** (`src/critic/*`): one `runCritique` pipeline used by the browser (for localhost providers) and by the `/api/critique` Next route.
- **UI** (`src/components/critique/*`): the panel, settings dialog and run button. Every client reconciles rule findings idempotently.

The work runs in two halves. Tasks 1–4 deliver rules, panel and fixes with a green gate. Tasks 5–9 add the AI, the route and settings.

**Tech Stack:** the existing web stack (Next 16, React 19, @xyflow/react 12, yjs 13, zod 4, motion 14, Vitest, Playwright), plus `@anthropic-ai/sdk@1.6.0` (exact pin) and `undici` (exact pin to a release at least 14 days old at install time; server only).

**Spec:** `docs/superpowers/specs/2026-11-23-phase-3-critic-design.md` (the **design**; read it in full), which refines §5.5–5.8 and §5.12.3 of `docs/superpowers/specs/2026-11-20-whiplash-design.md` (the **spec**). Where the plan is silent, the design governs.

## Global Constraints

- Every roadmap and Phase 1–2 convention still applies:
  - the CLAUDE.md state rule (no nodes, edges or cursors in React state);
  - `yjs@^13.6` only, never `@y/*`;
  - check Context7 before the first use of a library API;
  - a DECISIONS.md entry for every suboptimal choice that is caught and corrected;
  - `data-testid` on interactive UI;
  - names and text render as React text only (never `dangerouslySetInnerHTML`).
- Doc writes go through `src/doc` ops only. Each discrete user gesture calls `endGesture()`. The `UndoManager` gets a **copy** of `UNDO_TRACKED_ORIGINS`.
- Origins: `FIX_ORIGIN = "critic-fix"` is added to `UNDO_TRACKED_ORIGINS`. `RECONCILE_ORIGIN = "critique-reconcile"` is **never** tracked and never goes through `flowStore.batch` (that hardcodes `LOCAL_ORIGIN`). Every write to the `critiques` map uses `RECONCILE_ORIGIN`.
- The `critiques` map is `doc.getMap('critiques')`, typed `Y.Map<unknown>`, read only through `readIssue`, and outside the UndoManager scope.
- `fingerprint(category, nodeIds) = \`${category}:${[...new Set(nodeIds)].sort().join(',')}\``.
- Categories: `spof`, `unbounded_traffic`, `cycle`, `over_capacity`, `latency`, `data_consistency`, `security`, `observability`, `other`. Severities: `high`, `medium`, `low`.
- Caps: title ≤ 120 chars, detail ≤ 1000, fixRationale ≤ 500, nodeIds and edgeIds ≤ 50 each, fix ≤ 10 patches, ≤ 50 issues kept per AI run, ≤ 200 map entries (prune resolved issues oldest-first by `updatedAt`). Over-long text is **truncated**, not rejected.
- Rules match on `role`, never `kind`. Only `traffic` edges count as traffic. Roles `client`, `external` and `other`, and annotation nodes (role `null`), are never flagged.
- Reconciler debounce: 300 ms. Rule-issue `createdBy` is `{ name: "Rules", color: "#64748b" }`.
- Default Anthropic model: `claude-opus-5-5`, `max_tokens: 16000`, `output_config.effort: "medium"`. Upstream timeout: 90 s. Request body cap: 1 MiB (`1_048_576` bytes). Server-key rate limit: 10 requests per 10 min per IP.
- The key travels only in the `x-critic-key` request header. It never goes into the doc, awareness, a URL, a log, an error message or a response body.
- Settings: `localStorage['whiplash:critic-settings']` (per browser, not diagram state).
- E2E env: `CRITIC_PROVIDER=mock` on the web server in `playwright.config.ts`. Ports stay as they are: ws on 1334, web on 3100.
- Work in worktree and branch `phase-3-critic`. Merge only after Task 9's gate, and only when the user asks.

## Review Focus

1. **Garbage from the AI.** The AI returns ids that don't exist, a `kind` of `"note"` or `"custom:nope"`, a 10 KB title, 300 issues, or a patch with `op: "deleteEverything"`. Nothing crashes. Unknown ids are dropped, and an issue left with no ids is dropped. Bad patches remove the fix but keep the issue. Text is truncated, and at most 50 issues are kept. *(Task 5 unit.)*
2. **Two clients reconciling at the same moment.** Both write the same new finding with different timestamps. The docs converge, and a second reconcile pass on each writes nothing. There is no ping-pong between `createdAt` and `updatedAt`. *(Task 3 unit.)*
3. **A fix against a board that changed.** A peer deleted the edge or node a fix targets, or a custom def that `addNode` uses. Fix returns `stale`, writes nothing, and the card shows "Board changed — re-run critique" with the button disabled. *(Task 3 unit, Task 4 e2e.)*
4. **Key leakage.** An upstream 401, 500 or timeout, a malformed body, or a thrown SDK error, when the request carried `x-critic-key: sk-test-LEAKCHECK-123`. The string appears in no response body and no `console.*` call. *(Task 7 unit.)*
5. **SSRF.** The user's base URL is `http://…`, `https://127.0.0.1`, `https://[::ffff:10.0.0.1]`, `https://169.254.169.254`, a hostname that resolves to a private address, or an upstream that answers with a 302. Each one is refused with `blocked_url`, and redirects are not followed. *(Task 6 unit.)*

---

### Task 1: Rules engine (pure)

**Files:**
- Create: `apps/web/src/domain/critique/categories.ts`, `fingerprint.ts`, `rules.ts`
- Test: `apps/web/src/domain/critique/rules.test.ts`, `fingerprint.test.ts`

**Interfaces:**
- Consumes: `Topology`, `TopologyNode`, `TopologyEdge` (`src/domain/topology.ts`); `Role` (`src/domain/roles.ts`).
- Produces:
  - `CATEGORIES` (as const) and `type Category`; `SEVERITIES` and `type Severity`; `severityRank(s): number` (high=3, medium=2, low=1).
  - `fingerprint(category: Category, nodeIds: readonly string[]): string`.
  - `type RuleFinding = { fingerprint: string; category: Category; severity: Severity; title: string; detail: string; nodeIds: string[]; edgeIds: string[]; fix?: Patch[]; fixRationale?: string }`. The `Patch` type comes from Task 2, so for Task 1 declare it in `rules.ts` as `import type { Patch } from "./patches"` and create `patches.ts` with just the `Patch` TS type union (Task 2 adds the schema).
  - `runRules(topology: Topology): RuleFinding[]`, sorted by fingerprint.

- [ ] **Step 1: Write the failing tests** in `rules.test.ts`, using a small `topo({nodes, edges})` builder that fills defaults (`replicas:1`, `rps:null`, `capacityRps:null`, `notes:""`, `parentId:null`, `position:{x:0,y:0}`). Each test asserts with `expect(runRules(t)).toEqual([...])` or by filtering on category.
  - `spof flags a database with inbound traffic and one replica (high) and proposes replica + replication edge`. The fix is `[{op:'addNode', ref:'replica', kind:'postgres', label:'main-db replica', near:'db'}, {op:'addEdge', source:'db', target:'replica', kind:'replication'}]`.
  - `spof severity is medium for service/cache/queue/stream and the fix for service/queue/stream is updateNodeData replicas 2`.
  - `spof is not raised when replicas >= 2, when there is no inbound traffic, or when a replication edge links it to another node of the same role` (either direction).
  - `spof applies to a custom component via actsLike` (a def with `actsLike:'database'`, a node with kind `custom:<id>` and role `database`).
  - `unbounded_traffic flags gateway→database and loadBalancer→database traffic edges (high), nodeIds [src,tgt], edgeIds [edge], fix insertBetween redis` with `{op:'insertBetween', edgeId, kind:'redis', label:'Cache'}`. A `replication` edge gateway→db is not flagged.
  - `cycle reports each SCC of size > 1 with its internal traffic edges, and self-loops; medium; no fix`. Two disjoint cycles give two findings. A client in a loop is excluded (never-flagged nodes are removed from the graph first).
  - `over_capacity: rps 1200, capacity 1000, replicas 1 → high, fix replicas = 2`. Also: `rps 900 → low (0.9 > 0.8)`, `rps 800 → none (0.8 is not > 0.8)`, `capacity 0 or null → none`, `rps 3000 capacity 1000 replicas 2 → high, fix replicas 5` (ceil(3/0.7)=5), and a fix capped at 100.
  - `notes, groups, clients, externals and 'other' are never flagged`.
  - `fingerprints are stable regardless of node order` (`fingerprint.test.ts`): `fingerprint('spof',['b','a','b']) === 'spof:a,b'`.

- [ ] **Step 2: Run** `npm test -w apps/web -- src/domain/critique`. Expected: FAIL (modules missing).

- [ ] **Step 3: Implement** `categories.ts`, `fingerprint.ts` and `runRules` in `rules.ts`.
  - Tarjan over traffic edges restricted to flaggable nodes.
  - Titles, with label being the node label:
    - spof: `${label} is a single point of failure`
    - unbounded_traffic: `${srcLabel} sends traffic straight to ${dbLabel}`
    - cycle: `Cyclic dependency between ${n} components`
    - over_capacity: `${label} is over capacity` (high) or `${label} is near capacity` (low)
  - Details are one or two plain sentences that give the numbers where relevant (`1200 rps vs 1000 capacity × 1 replica`).
  - `fixRationale` is one sentence for each rule that has a fix.

- [ ] **Step 4: Run** the same command. Expected: PASS. Then run `npm run typecheck -w apps/web`. Expected: exit 0.

- [ ] **Step 5: Commit** with `git commit -m "feat(critic): deterministic rules engine"`.

---

### Task 2: Patches and issue lifecycle planners (pure)

**Files:**
- Modify: `apps/web/src/domain/critique/patches.ts`
- Create: `apps/web/src/domain/critique/issues.ts`, `placement.ts`
- Test: `patches.test.ts`, `issues.test.ts`, `placement.test.ts` (same dir)

**Interfaces:**
- Consumes: Task 1 (`Category`, `Severity`, `RuleFinding`, `fingerprint`), plus `Topology`, `ELEMENT_ID`, `getCatalogEntry`, `parseCustomKind`, `NOTE_KIND`, `GROUP_KIND` and `CUSTOM_DELETED_KIND`.
- Produces:
  - `PatchSchema`: a `z.discriminatedUnion('op', …)` that follows design §4.7 exactly.
    - `addNode{ref, kind, label, near?, data?}`, where `data` is a partial of `{rps, capacityRps, replicas, notes}`.
    - `addEdge{source, target, kind: 'traffic'|'replication'}`.
    - `removeEdge{edgeId}`.
    - `updateNodeData{nodeId, field, value}`, with the value checked per field: a label is 1–80 chars; `rps` and `capacityRps` are a number ≥ 0 or null; `replicas` is an int from 1 to 100; `notes` is ≤ 1000 chars.
    - `insertBetween{edgeId, kind, label}`.
    - `ref` matches `/^[a-z][a-z0-9_]{0,15}$/`.
    - `type Patch = z.infer<typeof PatchSchema>`.
  - `validatePatches(topology: Topology, patches: Patch[]): { ok: true } | { ok: false; reason: string }`. It runs the checks from design §4.7, in order, with refs visible only to later patches. The kind check passes for a catalog kind, or for `custom:<id>` with that def present in `topology.componentDefs`. It fails for note, group or customDeleted. It also rejects duplicate refs and more than 10 patches.
  - `CritiqueIssueSchema` (zod) for spec §5.7, with the caps:
    - nodeIds and edgeIds: arrays of `ELEMENT_ID`, at most 50;
    - sources: a non-empty, unique subset of `['rule','ai']`;
    - status: `open`, `resolved` or `dismissed`;
    - createdBy: `{name: 1–32 chars, color: string ≤ 32}`;
    - createdAt and updatedAt: finite numbers.
    `type CritiqueIssue`.
  - `type IssueCandidate = Omit<CritiqueIssue, 'status'|'createdBy'|'createdAt'|'updatedAt'>`.
  - `truncateIssueText<T extends {title; detail; fixRationale?}>(c: T): T`.
  - `sameIssue(a: CritiqueIssue, b: CritiqueIssue): boolean`, the semantic equality of design §4.2, which ignores `createdAt`, `updatedAt` and `createdBy`.
  - `planReconcile(stored: ReadonlyMap<string, CritiqueIssue>, findings: RuleFinding[], nodeIds: ReadonlySet<string>, now: number): Map<string, CritiqueIssue>`. It returns only the keys whose value must change, following design §4.3 exactly.
  - `planAiRun(stored, aiIssues: IssueCandidate[], findings: RuleFinding[], by: {name; color}, now): Map<string, CritiqueIssue>`. It does the upsert merge and the AI-only replacement of design §4.4.
  - `planPrune(stored, max = 200): string[]`, the keys to delete.
  - `placeNode(topology: Topology, anchor: {x: number; y: number}, parentId: string | null): {x: number; y: number}`.
    - Candidate = `anchor + (220, 0)`.
    - Compare boxes only against nodes with the same `parentId`, using size ?? 180×64 and a 16 px margin.
    - On overlap, step y by +140, up to 10 tries, then return the last candidate.

- [ ] **Step 1: Write the failing tests.**
  - `patches.test.ts`: a valid/invalid schema table, one row per constraint above. Then `validatePatches` against the gateway–postgres topology:
    - `insertBetween` on a missing edge → `{ok:false}`;
    - `addEdge` to a note → false;
    - a ref used before it is defined → false;
    - `addNode` kind `custom:missing` → false;
    - the rule fixes from Task 1 → true.
  - `issues.test.ts`: transitions for `planReconcile`. Each test names a transition:
    - `creates rule issue`;
    - `second run with same findings writes nothing`;
    - `refreshes text only when sources is exactly ['rule']`: stored `['rule','ai']` with AI detail → no write;
    - `reopens resolved rule issue when finding returns`;
    - `resolves rule issue (even with ai source) when finding disappears and keeps sources`;
    - `never touches dismissed`;
    - `resolves any issue referencing a deleted node`;
    - `leaves ai-only issues alone`.
  - Also in `issues.test.ts`, for `planAiRun`:
    - `merges sources, takes ai text, fix = ai ?? stored, severity = max`;
    - `dismissed stays dismissed`;
    - `resolved ai-only reopens`;
    - `resolved rule issue whose finding is absent stays resolved`;
    - `ai-only open issue missing from new run → resolved`;
    - `both-sourced issue missing from run loses 'ai'`;
    - `new key createdBy = by`.
  - Also in `issues.test.ts`: `sameIssue ignores timestamps and createdBy`; `planPrune removes oldest resolved beyond 200 and never open ones`.
  - `placement.test.ts`: `empty area → anchor+220`; `occupied → steps down 140`; `ignores nodes in other parents`.

- [ ] **Step 2: Run** `npm test -w apps/web -- src/domain/critique`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement** `patches.ts` (schema + `validatePatches`), `issues.ts` and `placement.ts`. Change the `Patch` type from Task 1 to `z.infer`.

- [ ] **Step 4: Run** the tests and the typecheck. Expected: PASS and exit 0.

- [ ] **Step 5: Commit** with `git commit -m "feat(critic): patch schema, issue lifecycle planners, placement"`.

---

### Task 3: Doc layer: critiques map, reconcile, AI upsert, fixes, undo

**Files:**
- Modify: `apps/web/src/doc/origins.ts` (add `FIX_ORIGIN`, `RECONCILE_ORIGIN`); `apps/web/src/doc/undo.ts:6` (add `FIX_ORIGIN` to `UNDO_TRACKED_ORIGINS`, update the comment); `apps/web/src/doc/board.ts` (add `critiques: Y.Map<unknown>` to `getBoardMaps`).
- Create: `apps/web/src/doc/critiques.ts`, `apps/web/src/doc/applyFix.ts`
- Test: `apps/web/src/doc/critiques.test.ts`, `applyFix.test.ts`

**Interfaces:**
- Consumes: Task 2 planners, `docToTopology`, `runRules`, `addNode`/`addEdge`/`removeEdges`/`updateNodeData` from `src/doc/nodes.ts` and `edges.ts` (each takes an `origin` argument), `createGestureController`, `createFlowStore`.
- Produces:
  - `readIssue(value: unknown): CritiqueIssue | null`, memoised in a WeakMap like `readDef`.
  - `readIssues(doc): Map<string, CritiqueIssue>` (only entries where `key === issue.fingerprint`).
  - `reconcileRules(doc: Y.Doc, now = Date.now()): { findings: RuleFinding[]; writes: number }`: one `RECONCILE_ORIGIN` transaction, skipped when there are no writes.
  - `applyAiRun(doc, aiIssues: IssueCandidate[], by: {name; color}, now = Date.now()): number`: recomputes the findings itself, runs `planAiRun`, then `planPrune`, all in one transaction.
  - `setIssueStatus(doc, fingerprint: string, status: 'open'|'dismissed'|'resolved', now = Date.now()): void`.
  - `applyFix(doc, patches: Patch[], gestures: Pick<GestureController, 'endGesture'>, opts?: { resolveFingerprint?: string }): { ok: true; createdNodeIds: string[] } | { ok: false; reason: 'stale'; detail: string }`.
    - Order: `endGesture()` → `docToTopology` → `validatePatches` → one `doc.transact(…, FIX_ORIGIN)` that calls the existing ops with `FIX_ORIGIN` → `endGesture()`.
    - If `resolveFingerprint` names an issue that has no `rule` source, it is set to `resolved` in a separate `RECONCILE_ORIGIN` write.
    - `insertBetween` removes the edge and adds A→new and new→B with the original edge's kind. It places the node with `placeNode` from the midpoint of the endpoints' positions when both share a `parentId`, otherwise at the absolute midpoint with parent `null`.
    - `addNode` with `near` uses `placeNode(near.position, near.parentId)`. Without `near`, it uses the board's top-left (0,0) with parent null.
    - `addNode.data` fields are applied with `updateNodeData` inside the same transaction.

- [ ] **Step 1: Write the failing tests.**
  - `critiques.test.ts`:
    - `readIssue rejects malformed values and is memoised` (the same object yields the same result).
    - `readIssues ignores entries stored under a wrong key`.
    - `reconcileRules creates spof + unbounded_traffic for gateway→postgres` (build it with `loadTopology` from the e2e fixture JSON at `apps/web/e2e/fixtures/gateway-postgres.json`).
    - `reconcileRules twice writes 0 the second time`.
    - `reconcile writes are not undoable` (an `UndoManager` from `createBoardUndoManager`, then `undo.canUndo() === false` after reconcile).
    - `two docs reconciling concurrently converge and then stop writing`: two `Y.Doc`s exchanging updates, both reconcile before syncing, then apply each other's updates, then each `reconcileRules` returns `writes: 0`, and `readIssues` matches on both.
    - `applyAiRun merges with rule issue (sources rule+ai)`.
    - `setIssueStatus dismiss survives reconcile`.
  - `applyFix.test.ts`:
    - `insertBetween redis on fx-e1 replaces the edge with gw→redis→db in one undo step`: assert the edges; `undo.undo()` restores the original edge and removes redis.
    - `after fix, reconcile resolves unbounded_traffic (sources rule+ai) and undo + reconcile reopens it`.
    - `stale when the target edge was deleted by a peer` (delete via a remote doc update; assert `{ok:false, reason:'stale'}` and the doc state vector unchanged).
    - `a pending coalesced drag tick lands in its own undo step`: `createFlowStore(doc, { schedule: manual })`, start a drag change without flushing, then `applyFix` with `createGestureController(undo, store.flush)`. One `undo.undo()` reverts only the fix and the node keeps its dragged position; a second `undo.undo()` reverts the drag.
    - `spof fix adds a replica of the same kind near the original plus a replication edge`.
    - `ai-only issue is resolved after its fix; rule issue is left to the reconciler`.

- [ ] **Step 2: Run** `npm test -w apps/web -- src/doc`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement** the origins, undo, board and the two new modules. Every existing op already accepts `origin`, and nested `doc.transact` keeps the outer origin, so `applyFix` wraps the calls in one `FIX_ORIGIN` transaction.

- [ ] **Step 4: Run** the whole web unit suite (`npm test -w apps/web`) and `npm run typecheck -w apps/web`. Expected: all PASS (the 325 existing tests plus the new ones).

- [ ] **Step 5: Commit** with `git commit -m "feat(critic): critiques map, reconcile, AI upsert and undoable fixes"`.

---

### Task 4: Critique panel, live rules, highlights, rules-only run (first gate)

**Files:**
- Create: `apps/web/src/doc/critiqueStore.ts` (+ `critiqueStore.test.ts`)
- Create: `apps/web/src/components/critique/CritiquePanel.tsx`, `IssueCard.tsx`, `useReconciler.ts`, `RunCritiqueButton.tsx`, `useIssueFlag.ts`, `relativeTime.ts` (+ `relativeTime.test.ts`)
- Modify: `apps/web/src/components/editor/BoardContext.tsx` (add `critiques: CritiqueStore` to `Board`, created like `defs`); `apps/web/src/components/editor/Editor.tsx` (stack the inspector and the panel in the right `<aside>`; mount `useReconciler()` once in `Shell`); `apps/web/src/components/topbar/TopBar.tsx` (add `RunCritiqueButton`); `ComponentNode.tsx` and `edges/EdgeShell.tsx` (add `data-flag`); `apps/web/src/app/globals.css` (the ring, the hover glow, and the `wl-flag-pulse` keyframes, disabled under `prefers-reduced-motion`).
- Test: `apps/web/e2e/critique-rules.spec.ts`

**Interfaces:**
- Consumes: Task 3 (`readIssues`, `reconcileRules`, `setIssueStatus`, `applyFix`), `validatePatches`, `docToTopology`, the `Toast` component, and `useReactFlow().fitView`.
- Produces:
  - `type CritiqueStore = { subscribe(cb): () => void; getIssues(): CritiqueIssue[]; getFlag(kind: 'node'|'edge', id: string): 'none'|'open'|'hover'; getHovered(): string | null; setHovered(fp: string | null): void; getTopology(): Topology; setTopology(t: Topology): void; destroy(): void }`, from `createCritiqueStore(doc)`.
    - The observer is lazy, like `defsStore`.
    - `getIssues()` is sorted by status (open first), then severity rank descending, then `createdAt`. It returns the same array until something changes.
    - `getFlag` counts open issues only. `hover` takes precedence.
  - `useCritiqueIssues(): CritiqueIssue[]`; `useIssueFlag(kind, id)`; `useCritiqueTopology(): Topology`.
  - `useReconciler(): { runNow(): RuleFinding[] }`. It observes `nodes`, `edges` and `componentDefs` with `observeDeep`, debounces by 300 ms, runs once on mount, and calls `store.setTopology` after each run. There is no sync gate (design §4.3).
  - Test ids:
    - `critique-panel`, `critique-open-count`;
    - `issue-card` with `data-fingerprint`, `data-status`, `data-sources` (for example `"ai rule"`, sorted, space-joined) and `data-severity`;
    - `issue-fix`, `issue-fix-stale`, `issue-dismiss`, `issue-reopen`;
    - `critique-closed-toggle`;
    - `run-critique`;
    - `data-flag` on `[data-testid=node]` and on the edge path wrapper.

- [ ] **Step 1: Write the failing unit tests.**
  - `critiqueStore.test.ts`:
    - `getIssues is stable until a change`;
    - `flags open issues on their nodes and edges; dismissed/resolved do not flag`;
    - `hover overrides`;
    - `no observer before first subscribe`.
  - `relativeTime.test.ts`: `formatRelative(now - 5_000, now) === 'just now'`, `'2 min ago'`, `'3 h ago'`, `'2 d ago'`.

- [ ] **Step 2: Write the failing e2e test** in `critique-rules.spec.ts`. Reuse `openRoom` and `twoClients` (copy them from `e2e/phase-2.spec.ts`, or move them into `e2e/helpers.ts` and import them in both specs). Then:
  - `live rules flag gateway→postgres for both clients without running critique`: A imports `gateway-postgres.json`. Both A and B show two open `issue-card`s, with `data-fingerprint` `spof:fx-db` and `unbounded_traffic:fx-db,fx-gw`. Both nodes have `data-flag="open"`.
  - `hovering a card highlights its nodes`: hover the unbounded card, and both nodes get `data-flag="hover"` in A only (B stays `open`).
  - `Fix inserts Redis between them, resolves for both, Ctrl+Z reopens`: click `issue-fix` on the unbounded card in A. Both A and B see `nodesOf(page,'redis')` with count 1, and the card's `data-status` becomes `resolved` in both. Press Ctrl+Z on A's canvas: redis is gone in both and the card is `open` again in both.
  - `dismiss syncs and reopen restores`: dismiss in B, and A shows that card as `dismissed` under the closed toggle. Click `issue-reopen` in A, and B shows it as `open`.
  - `stale fix is disabled`: A dismisses the unbounded card. B selects the `fx-e1` edge and deletes it, so the rule finding is gone, but the reconciler leaves dismissed issues alone. A opens `critique-closed-toggle`, and the dismissed unbounded card shows `issue-fix-stale` with the text "Board changed — re-run critique" and no enabled `issue-fix`.
  - `run critique in rules-only mode refreshes and toasts`: click `run-critique`, and the toast `Rules checked: 2 open issues` appears. (Until Task 8, the button always runs rules only.)

- [ ] **Step 3: Run** `npm run build && npm run e2e -- critique-rules` from the repo root. Expected: FAIL.

- [ ] **Step 4: Implement** the store, the hooks, the panel and the wiring.
  - The panel is laid out per design §4.8.
  - Motion (`AnimatePresence` + `layout`) is used on cards. With `useReducedMotion`, it falls back to a plain opacity transition.
  - Clicking a card calls `fitView({ nodes, padding: 0.4, duration: 300 })` with only the ids that still exist, and does nothing when none do.
  - Fix calls `applyFix(doc, issue.fix, board, { resolveFingerprint })`. On `stale` it shows a toast with the same text.
  - The card validates its fix live through `useCritiqueTopology()`.
  - Dismiss and Reopen call `setIssueStatus` and then `endGesture()`.
  - The right `<aside>` becomes a flex column: `Inspector` in a `max-h-[50%] overflow-y-auto` section, keeping `data-testid="inspector"`, and then the `CritiquePanel` with `flex-1 overflow-y-auto`.
  - The pulse is a CSS animation, not Motion, because Motion stays off nodes (spec §4.4). Add a DECISIONS line for this in Task 9.

- [ ] **Step 5: Run** `npm test -w apps/web`, `npm run typecheck`, `npm run lint`, `npm run build`, and the full `npm run e2e`. Expected: all green, including the existing 74 e2e tests. **This is the midpoint gate.**

- [ ] **Step 6: Commit** with `git commit -m "feat(critic): shared critique panel with live rules, highlights and fixes"`.

---

### Task 5: AI view, wire schema, guards, prompt, mock, pipeline (pure and isomorphic)

**Files:**
- Create: `apps/web/src/domain/critique/aiView.ts`, `aiSchema.ts`, `prompt.ts`
- Create: `apps/web/src/critic/types.ts`, `errors.ts`, `mock.ts`, `runCritique.ts`
- Test: `aiView.test.ts`, `aiSchema.test.ts` (in domain/critique), `apps/web/src/critic/runCritique.test.ts`, `mock.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2 (`runRules`, `RuleFinding`, `PatchSchema`, `validatePatches`, `IssueCandidate`, `truncateIssueText`, `fingerprint`), plus `getCatalogEntry` and `Topology`.
- Produces:
  - `type AiBoardView = { title: string; components: {id, label, kind, kindName, role, description, rps, capacityRps, replicas, notes, group: string|null}[]; connections: {id, source, target, kind, label?}[]; notes: {id, text, group: string|null}[]; groups: {id, label}[] }`.
  - `toAiView(topology: Topology, title = "Untitled board"): AiBoardView`. It never includes `drawing`. The `description` comes from the catalog for built-ins, or from the def for custom kinds (`""` for customDeleted).
  - `AiCritiqueSchema`: the wire schema of design §4.6. Every object is strict, nullable is used instead of optional, and patches are a **plain `z.union`** of strict objects with `op: z.literal(...)`. `type AiCritique`.
  - `aiCritiqueJsonSchema(): object` = `z.toJSONSchema(AiCritiqueSchema)`.
  - `guardAiCritique(raw: AiCritique, topology: Topology): IssueCandidate[]`. It applies the guards of design §4.6, sets `sources: ['ai']`, sets `fingerprint` through `fingerprint()`, de-duplicates by fingerprint (first wins), and caps the result at 50.
  - `buildPrompt(view: AiBoardView, findings: RuleFinding[]): { system: string; user: string }`. The system prompt follows spec §5.8 and design §6. The user message is JSON of `{ board: view, ruleFindings: [{fingerprint, category, severity, title, nodeIds, edgeIds}] }`.
  - `type CriticErrorCode = 'network'|'unauthorized'|'rate_limited'|'timed_out'|'model_declined'|'invalid_response'|'blocked_url'|'cors_or_unreachable'|'bad_request'|'payload_too_large'`, plus `class CriticError extends Error { code; retryAfterSec? }` and `CRITIC_ERROR_MESSAGES: Record<CriticErrorCode, string>` (fixed, user-facing copy). `cors_or_unreachable` says: "Couldn't reach the local model. If it's Ollama, start it with OLLAMA_ORIGINS=<this site's origin> ollama serve." The UI substitutes `window.location.origin`.
  - `type CriticClient = { provider: 'anthropic'|'openai'|'mock'; model: string; complete(input: { system: string; user: string; view: AiBoardView }, signal: AbortSignal): Promise<unknown> }`.
  - `type CritiqueResult = { issues: IssueCandidate[]; provider: 'anthropic'|'openai'|'mock'|'rules'; model: string|null; durationMs: number }`.
  - `runCritique(topology: Topology, client: CriticClient | null, opts?: { signal?: AbortSignal; now?: () => number }): Promise<CritiqueResult>`.
    - It returns rule findings as candidates (`sources:['rule']`) merged with the AI candidates by fingerprint (sources unioned, AI text wins).
    - With `client === null` → provider `'rules'`.
    - A client result failing `AiCritiqueSchema.safeParse` → `CriticError('invalid_response')`.
  - `createMockClient(opts?: { delayMs?: number }): CriticClient`. Its behaviour is design §4.6 "Mock", and it reads `input.view`.

- [ ] **Step 1: Write the failing tests.**
  - `aiView.test.ts`: `strips drawings and attaches catalog/def descriptions and group labels`.
  - `aiSchema.test.ts`:
    - `JSON schema has no oneOf/minLength/maxLength/minimum/maximum/pattern and every object has additionalProperties false` (walk the JSON).
    - `guard drops unknown ids, drops issues left without ids, drops invalid/stale patches but keeps the issue, truncates text, caps at 50, dedupes fingerprints`. This uses a fixture with 300 issues, a 10 KB title, a patch with kind `note`, and an op value outside the enum, which the safeParse of the raw object rejects. For that case, assert that `runCritique` maps it to `invalid_response`.
  - `mock.test.ts`: `mock returns unbounded_traffic with the rule's fingerprint and an observability issue on the gateway; empty board → no issues`.
  - `runCritique.test.ts`:
    - `rules-only returns findings with provider 'rules'`;
    - `mock run merges unbounded_traffic sources to ['ai','rule']`;
    - `client returning garbage → invalid_response`.

- [ ] **Step 2: Run** `npm test -w apps/web -- src/domain/critique src/critic`. Expected: FAIL.

- [ ] **Step 3: Implement** the modules.

- [ ] **Step 4: Run** the tests and the typecheck. Expected: PASS and exit 0.

- [ ] **Step 5: Commit** with `git commit -m "feat(critic): AI board view, wire schema, guards, mock and pipeline"`.

---

### Task 6: Provider clients, URL guard, rate limiter

**Files:**
- Modify: `apps/web/package.json`: add `"@anthropic-ai/sdk": "1.6.0"` and `"undici": "<exact version ≥14 days old>"`, installed with `npm install -w apps/web --save-exact`.
- Create: `apps/web/src/critic/openaiCompat.ts`, `anthropic.server.ts`, `urlGuard.server.ts`, `rateLimit.server.ts`
- Test: `openaiCompat.test.ts`, `anthropic.server.test.ts`, `urlGuard.server.test.ts`, `rateLimit.server.test.ts`

**Interfaces:**
- Consumes: Task 5 (`CriticClient`, `CriticError`, `AiCritiqueSchema`, `aiCritiqueJsonSchema`).
- Produces:
  - `createOpenAiCompatClient(opts: { baseUrl: string; model: string; apiKey?: string; fetch: typeof fetch; init?: RequestInit }): CriticClient`. It speaks `POST {baseUrl}/chat/completions` per design §4.6: json_schema → a single json_object fallback on a 400 or 422 response, then up to 2 repair turns.
    - Status mapping: 401/403 → unauthorized, 429 → rate_limited, a fetch `TypeError` → network (the browser caller remaps it to `cors_or_unreachable`), an abort or timeout → timed_out.
    - `init` is spread into every request. The server uses it for `{ dispatcher, redirect: 'error' }`.
  - `pingOpenAiCompat(opts): Promise<void>` sends `GET {baseUrl}/models`.
  - `createAnthropicClient(opts: { apiKey: string; model: string; sdk?: Anthropic }): CriticClient`. It uses `client.beta.messages.parse` with `output_config: { format: betaZodOutputFormat(AiCritiqueSchema), effort: 'medium' }` and `max_tokens: 16000`. For models in `FALLBACK_MODELS` it also sends `betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default'` (design §4.6).
    - `stop_reason === 'refusal'` → model_declined; `'max_tokens'` or a null `parsed_output` → invalid_response.
    - Typed SDK errors map to codes, checked as `instanceof` from most specific to least.
    - Construction: `new Anthropic({ apiKey, timeout: 90_000, maxRetries: 1 })`.
    - `pingAnthropic(opts)` calls `client.models.retrieve(model)`.
    - Before writing, read the SDK docs in the `claude-api` skill (`typescript/claude-api/tool-use.md` § Structured Outputs) and the installed `.d.ts` files.
  - `isBlockedAddress(ip: string): boolean` blocks:
    - IPv4: 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.168/16, 198.18/15, 224/4, 240/4 and 255.255.255.255.
    - IPv6: `::`, `::1`, fc00::/7, fe80::/10 and ff00::/8, plus `::ffff:a.b.c.d` and `64:ff9b::/96`, which are checked against the embedded IPv4 address.
  - `assertAllowedBaseUrl(raw: string): URL`. It throws `CriticError('blocked_url')` for:
    - anything other than `https:`;
    - a URL with userinfo;
    - `localhost` or `*.localhost`;
    - an IP literal for which `isBlockedAddress` is true.
  - `guardedLookup` (the `dns.lookup`-compatible callback, supporting both the `all:true` and single forms; errors when any resolved address is blocked), and `createGuardedDispatcher(): Agent` = `new Agent({ connect: { lookup: guardedLookup } })`. Server-side OpenAI-compatible calls use `undici`'s `fetch` with this dispatcher and `redirect: 'error'`.
  - `createRateLimiter({ limit = 10, windowMs = 600_000 }): { take(key: string, now = Date.now()): { ok: true } | { ok: false; retryAfterSec: number } }`. It is a sliding window, and evicts keys whose window is empty.

- [ ] **Step 1: Write the failing tests.**
  - `openaiCompat.test.ts`, with a stub `fetch` that records calls:
    - `sends json_schema response_format with the generated schema`;
    - `falls back to json_object once on 400`;
    - `repairs twice then throws invalid_response`, where the third call is never made and the repair message includes zod issue paths;
    - `maps 401 → unauthorized, 429 → rate_limited, TypeError → network`;
    - `passes init (dispatcher/redirect) through`;
    - `Authorization header only when apiKey set`.
  - `anthropic.server.test.ts`, with a stubbed SDK object that has `beta.messages.parse` and `models.retrieve`:
    - `uses betaZodOutputFormat, effort medium, max_tokens 16000, model default claude-opus-5-5`;
    - `adds fallbacks 'default' + beta for claude-opus-5-5, not for claude-haiku-5-5`;
    - `refusal → model_declined`;
    - `AuthenticationError → unauthorized` (construct the real SDK error class).
  - `urlGuard.server.test.ts`: a table of `isBlockedAddress` rows, each IPv4 and IPv6 range at its edges (for example `172.15.255.255` allowed and `172.16.0.0` blocked). Then:
    - `assertAllowedBaseUrl` rejects `http://api.openai.com`, `https://user:p@x.com`, `https://localhost`, `https://127.0.0.1`, `https://[::ffff:10.0.0.1]` and `https://169.254.169.254`, and accepts `https://api.openai.com/v1` and `https://openrouter.ai/api/v1`.
    - `guardedLookup errors when a hostname resolves to 10.0.0.5`, by injecting a resolver.
    - `a 302 response is not followed`: a local `https` server isn't needed. Assert that the client passes `redirect: 'error'` in `init`.
  - `rateLimit.server.test.ts`: `11th request in 10 min is refused with retryAfterSec; window slides`, using an injected `now`.

- [ ] **Step 2: Run** `npm test -w apps/web -- src/critic`. Expected: FAIL.

- [ ] **Step 3: Install the dependencies** (check Context7 or the installed types for undici's `Agent` connect options), then implement the modules.

- [ ] **Step 4: Run** the tests, the typecheck and `npm run build -w apps/web`. The build check confirms that the server-only modules don't leak into the client bundle: each server-only module starts with `import "server-only"`. If it is missing, add the `server-only` package as a dependency, and record it as a DECISIONS ruling if it is new. Expected: PASS.

- [ ] **Step 5: Commit** with `git commit -m "feat(critic): Anthropic and OpenAI-compatible clients, URL guard, rate limiter"`.

---

### Task 7: `/api/critique` and `/api/critique/test` routes, and the server default prop

**Files:**
- Create: `apps/web/src/app/api/critique/route.ts`, `apps/web/src/app/api/critique/test/route.ts`, `apps/web/src/critic/resolveProvider.server.ts`, `apps/web/src/critic/readBody.server.ts`
- Modify: `apps/web/src/app/page.tsx` (read the server default after `await connection()` and pass `criticServerDefault` to `BoardClient`); `BoardClient.tsx` (thread it down through a small `CriticConfigContext` with `{ serverDefault: { provider: 'anthropic'|'openai'|'mock'; model: string } | null }`); `.env.example` (add `ANTHROPIC_API_KEY=`, `OPENAI_API_KEY=`, `OPENAI_BASE_URL=`, `CRITIC_DEFAULT_PROVIDER=rules`, `CRITIC_DEFAULT_MODEL=`, `# CRITIC_PROVIDER=mock`, `# CRITIC_MOCK_DELAY_MS=0`)
- Test: `apps/web/src/app/api/critique/route.test.ts`, `resolveProvider.server.test.ts`

**Interfaces:**
- Consumes: Tasks 5 and 6.
- Produces:
  - `CritiqueRequestSchema = z.object({ topology: z.unknown(), settings: z.object({ provider: z.enum(['anthropic','openai','server']), baseUrl: z.string().max(500).optional(), model: z.string().max(200).optional() }) })`. Rules only never calls the server.
  - `getServerDefault(env = process.env): { provider: 'anthropic'|'openai'|'mock'; model: string } | null`:
    - `CRITIC_PROVIDER=mock` → `{provider:'mock', model:'mock'}`;
    - `CRITIC_DEFAULT_PROVIDER=anthropic` with `ANTHROPIC_API_KEY` set → `{anthropic, CRITIC_DEFAULT_MODEL || 'claude-opus-5-5'}`;
    - `openai` needs `OPENAI_API_KEY` + `OPENAI_BASE_URL` + `CRITIC_DEFAULT_MODEL`;
    - otherwise null.
  - `resolveProvider(settings, key: string | null, env, deps): { client: CriticClient | null; usesServerKey: boolean }`: the order from design §4.5. A user `openai` choice goes through `assertAllowedBaseUrl`, and its fetch uses the guarded dispatcher. The trusted env `OPENAI_BASE_URL` skips the guard.
  - `readJsonBody(req: Request, limit = 1_048_576): Promise<unknown>`: reads the stream, throws `CriticError('payload_too_large')` past the limit, and `bad_request` on invalid JSON.
  - `POST /api/critique` → 200 `CritiqueResult`, or `{ error: { code, message } }` with these statuses:

    | Error code | HTTP status |
    |---|---|
    | bad_request | 400 |
    | unauthorized | 401 |
    | blocked_url | 400 |
    | payload_too_large | 413 |
    | rate_limited | 429 (with a `Retry-After` header) |
    | timed_out | 504 |
    | model_declined | 422 |
    | invalid_response | 502 |
    | network | 502 |

    The route exports `runtime = 'nodejs'` and `dynamic = 'force-dynamic'`. It validates with `parseTopology` (400 with that message on failure), rate-limits only when `usesServerKey` (keyed on the first `x-forwarded-for` hop, else `'local'`), uses `AbortSignal.timeout(90_000)`, and logs one line: `critique provider=<p> model=<m> ms=<n> code=<code|ok>`.
  - `POST /api/critique/test` takes the same body without the topology and returns `{ ok: true, provider, model }` or an error. Mock → ok immediately.

- [ ] **Step 1: Write the failing tests.** Call the exported `POST` with `new Request('http://x/api/critique', …)`. Stub the env with `vi.stubEnv` and stub the provider factories with `vi.mock`.
  - `400 on invalid topology with the parseTopology message`.
  - `413 on a 1 MiB + 1 byte body`.
  - `mock env → provider mock and the merged unbounded issue`.
  - `user openai with http:// base → 400 blocked_url`.
  - `server key path is rate-limited at the 11th call → 429 + Retry-After; user key path is not`.
  - `no provider → provider 'rules' with rule findings only`.
  - `key hygiene`: for each failure mode (the stub client throws 401, a 500 `CriticError('network')`, a raw `Error('upstream said sk-test-LEAKCHECK-123')`, and a timeout), the response text does not contain `sk-test-LEAKCHECK-123`, and no `console.log/warn/error/info` spy call contains it. Unknown errors map to `network` with the fixed message.
  - `resolveProvider.server.test.ts`: a table of env + settings → provider, including `CRITIC_PROVIDER=mock` overriding a user anthropic choice, and `getServerDefault` cases.

- [ ] **Step 2: Run** `npm test -w apps/web -- src/app src/critic`. Expected: FAIL.

- [ ] **Step 3: Implement** the routes, the resolver, the body reader and the page prop. Check Context7 for Next 16 route handler conventions first.

- [ ] **Step 4: Run** the tests, the typecheck and the build. Expected: PASS. In the build output, `/api/critique` is listed as dynamic (ƒ).

- [ ] **Step 5: Commit** with `git commit -m "feat(critic): /api/critique route with provider resolution and key hygiene"`.

---

### Task 8: Settings dialog, full Run critique, phase-3 e2e

**Files:**
- Create: `apps/web/src/critic/settings.ts` (+ `settings.test.ts`), `apps/web/src/critic/browserRun.ts` (+ `browserRun.test.ts`), `apps/web/src/components/critique/SettingsDialog.tsx`
- Modify: `RunCritiqueButton.tsx` (the full flow), `TopBar.tsx` (gear button `critic-settings-open`), `CritiquePanel.tsx` (the live region "N new issues"), `apps/web/playwright.config.ts` (web env `CRITIC_PROVIDER: "mock"`, `CRITIC_MOCK_DELAY_MS: "400"`)
- Test: `apps/web/e2e/phase-3.spec.ts`, `apps/web/e2e/critic-settings.spec.ts`

**Interfaces:**
- Consumes: Tasks 3–7 (`applyAiRun`, `reconcileRules`, `runCritique`, `createOpenAiCompatClient`, `CRITIC_ERROR_MESSAGES`, `CriticConfigContext`, `useModalContainment`).
- Produces:
  - `CriticSettingsSchema = z.object({ version: z.literal(1), provider: z.enum(['rules','server','anthropic','openai']), baseUrl: z.string(), model: z.string(), apiKey: z.string() })`.
  - `loadCriticSettings(storage: Storage | null, serverDefault): CriticSettings`. The default is `provider: serverDefault ? 'server' : 'rules'`. Invalid storage → the default. A stored `server` with no server default → `rules`.
  - `saveCriticSettings(storage, s): void`, wrapped in try/catch.
  - `isLocalBaseUrl(url: string): boolean`: the host is `localhost`, `127.0.0.1` or `[::1]`, over http or https.
  - `PRESETS`: OpenAI `https://api.openai.com/v1` with `gpt-4.1-mini`, OpenRouter `https://openrouter.ai/api/v1` with `openai/gpt-4.1-mini`, and Ollama `http://localhost:11434/v1` with `llama3.1`.
  - `runFromBrowser(topology, settings, deps: { fetch: typeof fetch }): Promise<CritiqueResult>`:
    - `rules` → `runCritique(topology, null)`.
    - `openai` + local → `runCritique` with `createOpenAiCompatClient({ fetch: window.fetch })`, where a `network` error is remapped to `cors_or_unreachable`.
    - Otherwise → `POST /api/critique` with `x-critic-key` when `apiKey` is set, mapping an error body to `CriticError`.
  - Test ids:
    - `critic-settings-open`, `settings-dialog`;
    - `settings-provider-<value>`, `settings-base-url`, `settings-model`, `settings-api-key`, `settings-preset-<openai|openrouter|ollama>`;
    - `settings-test`, `settings-test-result`, `settings-save`, `settings-cancel`;
    - `run-critique` with `aria-busy` while running.

- [ ] **Step 1: Write the failing unit tests.**
  - `settings.test.ts`: defaults with and without a server default; invalid JSON → default; round trip; `isLocalBaseUrl` table.
  - `browserRun.test.ts`, with a stub fetch:
    - `local openai never calls /api/critique`;
    - `remote sends x-critic-key header and no key in body`;
    - `TypeError on local → cors_or_unreachable`;
    - `rules never fetches`.

- [ ] **Step 2: Write the failing e2e tests.**
  - `phase-3.spec.ts` (spec §5.12.3), using two clients and mock as the server default:
    1. A imports `gateway-postgres.json`.
    2. A clicks `run-critique`.
    3. In **both** A and B there is an open card `unbounded_traffic:fx-db,fx-gw` with `data-sources="ai rule"`, an open card `spof:fx-db`, and an open card whose `data-fingerprint` starts with `observability:`. Both nodes have `data-flag="open"` in both.
    4. A clicks `issue-fix` on the unbounded card.
    5. Both see exactly one `redis` node, the edge `fx-e1` is gone (the export JSON shows `fx-gw→redis→fx-db`), and the unbounded card has `data-status="resolved"` in both.

    Also: `run button is busy while running`. Set `CRITIC_MOCK_DELAY_MS: "400"` in the Playwright web env, then assert that `run-critique` has `aria-busy="true"` right after the click and `"false"` once the cards appear.
  - `critic-settings.spec.ts`:
    - `settings persist across reload and the key never reaches the doc or awareness`: A picks OpenAI-compatible, the OpenRouter preset and the key `sk-e2e-SECRET`, then saves and reloads, and the dialog shows the same values. A's downloaded export JSON does not contain `sk-e2e-SECRET`. In a second client B in the same room, `await b.content()` does not contain it either, and the presence tooltips show only names. Unit tests in Task 3/8 already pin that nothing writes it to awareness.
    - `test connection under mock reports ok` (`settings-provider-server` → `settings-test` → the result text contains `Connected`).
    - `Escape closes the dialog without deleting the selected node` (key containment).

- [ ] **Step 3: Run** `npm run build && npm run e2e -- phase-3 critic-settings`. Expected: FAIL.

- [ ] **Step 4: Implement** the settings module, the dialog (per design §4.8, reusing `useModalContainment`), the browser runner and the full Run critique flow.
  - Run critique: build the topology → `runFromBrowser`. On success, `applyAiRun(doc, result.issues.filter(i => i.sources.includes('ai')), self identity)` when the provider is not `rules`, then `reconcileRules(doc)` and `endGesture()`. Show the toast copy from design §4.4. Announce "N new issues" (the count of fingerprints that weren't open before).
  - Errors use `CRITIC_ERROR_MESSAGES` (with `<this site's origin>` replaced by `location.origin`), never `error.message` from upstream.
  - A second click while running does nothing.

- [ ] **Step 5: Run the full gate:** `npm test` (all workspaces), `npm run typecheck`, `npm run lint`, `npm run build`, `npm run e2e`. Expected: all green.

- [ ] **Step 6: Commit** with `git commit -m "feat(critic): settings dialog, AI run critique, phase-3 e2e"`.

---

### Task 9: Acceptance, DECISIONS, docs

**Files:**
- Modify: `DECISIONS.md`, `docs/superpowers/plans/2026-11-20-whiplash-roadmap.md` (mark Phase 3 done; note anything deferred to Phase 4 or 5)

- [ ] **Step 1: Append DECISIONS entries** (date 2026-11-23, using the existing format), one per decision:
  - settings live in localStorage rather than the Y.Doc (keys must never sync);
  - browser-direct calls for localhost providers;
  - the fixed patch vocabulary;
  - every client reconciles, idempotently, and leader election was rejected;
  - liveness belongs to the rules, and the AI owns the issue's text;
  - no sync gate;
  - the connect-time DNS guard with undici instead of resolve-then-fetch;
  - a plain union in the wire schema, because discriminated unions become `oneOf`;
  - Anthropic `beta.messages.parse` with `fallbacks: 'default'`;
  - `effort: medium`;
  - the flag pulse as CSS, not Motion;
  - the mock as the server default under test;
  - the stacked inspector and panel layout;
  - every correction the reviews catch during execution.

  Known limitations to record:
  - concurrent Run critique upserts are last-writer-wins per key, so a source union can be lost until the next run;
  - the rate limiter is per process;
  - an AI-only fix's `resolved` status is not undone by Ctrl+Z.

- [ ] **Step 2: Verify the whole gate from a clean state:** `rm -rf apps/web/.next apps/ws-server/dist && npm run typecheck && npm run lint && npm test && npm run build && npm run e2e`. Expected: all green. Record the counts.

- [ ] **Step 3: Commit** with `git commit -m "docs: Phase 3 decisions and roadmap status"`.
