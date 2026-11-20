# Phase 1b: Custom Components Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Users define board-scoped custom components (name, optional description, "acts like" role, an icon drawn in an Excalidraw-style drawing pad), place them from the palette like built-ins, edit, duplicate and delete them, and have them round-trip through export/import.

**Architecture:** One pure resolver, `resolveKind(kind, defs)`, replaces every direct `getCatalogEntry` lookup (the doc layer, the flow store, the visuals, and validation), so built-in, custom, and deleted-custom kinds share one code path. Definitions live in a new `componentDefs` root `Y.Map` (plain JSON values replaced whole on save). The flow store observes it and rebuilds only the instances of a changed definition. Drawings are vector shape JSON rendered to SVG paths by a pure module (`roughjs` generator + `perfect-freehand`). The drawing pad keeps its in-progress shapes as local dialog state and writes the definition to the doc only on Save.

**Tech Stack:** existing (Next 16, React 19, Tailwind 4, `@xyflow/react@^12.12`, `yjs@^13.6`, zod 4) + `roughjs@^4.6`, `perfect-freehand@^1.2`, `motion@^14` (dialog enter/exit only).

**Spec:** `docs/superpowers/specs/2026-11-20-whiplash-design.md` §5.2, §5.2a, §5.3, §5.4, §5.6 (kind rule), §5.12 Phase 1. Roadmap: `docs/superpowers/plans/2026-11-20-whiplash-roadmap.md`.

## Global Constraints

- All roadmap Global Constraints apply (CLAUDE.md state rule, phase gate = `npm run build` + Playwright, versions, Context7 before first use of a library API, `data-testid` naming, DECISIONS.md entry for every corrected suboptimal choice).
- Phase 1a conventions (binding): all Y.Doc writes go through `src/doc` ops with an origin (default `LOCAL_ORIGIN`); every discrete user gesture ends with `endGesture()`; continuous gestures use `beginContinuousGesture`/`endContinuousGesture`; text contrast ≥ 4.5:1 using the existing tokens; IBM Plex typography; the visual language set in Task 5 of Phase 1a.
- Custom kind string: `custom:<defId>`. Deleted-definition fallback kind: `customDeleted` (display name "Custom (deleted)", role `other`).
- `ComponentDef` = `{ id, name (1–60 chars, trimmed), description (0–500 chars), actsLike: Role (default 'other'), drawing: Shape[] }`.
- Drawing coordinate box 0–100 × 0–100. Limits per definition: ≤ 200 shapes and ≤ 20 KB of `JSON.stringify(drawing)`.
- Shape tools: rectangle, ellipse, diamond, line, arrow, text, freehand pen. Stroke colours: fixed palette of 6 keys; stroke width `thin` | `bold`; optional fill (rect, ellipse, diamond only). Every shape has an integer `seed` so `roughjs` renders identically every time.
- The drawing pad's in-progress state is local dialog UI state (allowed: it isn't diagram state until Save). Save writes the whole definition in one transaction.
- The critic (Phase 3) and the AI never receive drawings; `docToTopology` keeps them, and Phase 3 strips them.
- Work in worktree/branch `phase-1b-custom-components`; merge only after Task 6's gate.

## Review Focus

1. **Deleting a definition while a peer places an instance of it**: after the updates merge, export still passes `parseTopology` (the orphan instance exports as `customDeleted`), and the canvas renders it as "Custom (deleted)" with its label kept. *(Task 2 test.)*
2. **Oversized or malformed drawings on import** (> 200 shapes, > 20 KB, coordinates outside 0–100, unknown shape type, non-integer seed): rejected with a path-prefixed error and the board unchanged. *(Task 1 test.)*
3. **Editing a definition updates every instance at once** (name/actsLike/drawing), and the edit is exactly one undo step that restores all instances. *(Task 2 unit, Task 5 e2e.)*
4. **Escape or Cancel in the dialog writes nothing to the doc**, and a dialog that is open while a peer deletes the definition being edited saves as a new definition rather than throwing. *(Task 4 e2e, Task 2 unit for the op.)*
5. **Text shapes and names render as text, never markup**: a name or text shape containing `<script>` or `"><img onerror>` shows literally. *(Task 3 unit on the SVG output, Task 4 e2e.)*

---

### Task 1: Domain: shapes, component definitions, kind resolution, topology v1 extension

**Files:**
- Create: `apps/web/src/domain/shapes.ts`, `apps/web/src/domain/componentDefs.ts`, `apps/web/src/domain/kinds.ts`
- Modify: `apps/web/src/domain/topology.ts`
- Test: `apps/web/src/domain/shapes.test.ts`, `componentDefs.test.ts`, `kinds.test.ts`, `topology.test.ts` (extend)

**Interfaces:**
- Produces:
  - `shapes.ts`: `STROKE_COLORS = ['ink','slate','red','amber','green','blue'] as const`; `ShapeSchema` (zod discriminated union on `type`), with a base of `{ id: ELEMENT_ID, seed: int ≥ 0, stroke: StrokeColor, width: 'thin'|'bold' }`:
    - `rect|ellipse|diamond`: `{ x, y, w > 0, h > 0, fill: boolean }`
    - `line|arrow`: `{ x1, y1, x2, y2 }`
    - `text`: `{ x, y, text: 1–40 chars, size: 8–40 }`
    - `pen`: `{ points: [x, y][] with 2–500 points }`
    - Every coordinate is within 0–100.
    - Exported: `type Shape`, `DrawingSchema = z.array(ShapeSchema).max(200)` plus a refine that `JSON.stringify` is ≤ 20 480 bytes, `MAX_SHAPES = 200`, `MAX_DRAWING_BYTES = 20480`.
  - `componentDefs.ts`: `ComponentDefSchema` (`id: ELEMENT_ID`, `name` trimmed 1–60, `description` 0–500 (default `''`), `actsLike: z.enum(ROLES).default('other')`, `drawing: DrawingSchema`), `type ComponentDef`, `CUSTOM_PREFIX = 'custom:'`, `customKind(defId): string`, `parseCustomKind(kind): string | null`, `CUSTOM_DELETED_KIND = 'customDeleted'`.
  - `kinds.ts`: `type KindVisual = { type: 'icon'; icon: string; accent: string } | { type: 'drawing'; shapes: Shape[] } | { type: 'deleted' }`; `type ResolvedKind = { name: string; role: Role | null; description: string; visual: KindVisual }`; `resolveKind(kind: string, defs: ReadonlyMap<string, ComponentDef>): ResolvedKind | undefined`. It covers catalog kinds, `note`/`group` (role null), `custom:<id>` with a known def (role = `actsLike`), and `customDeleted` (name "Custom (deleted)", role `other`). An unknown `custom:` id returns `undefined`.
  - `topology.ts`: `TopologySchema` gains `componentDefs: z.array(ComponentDefSchema).default([])`. Node-kind validation uses `resolveKind` against the file's own defs, and role must equal the resolved role. Duplicate def ids are rejected at path `componentDefs.<i>.id`. A `custom:<id>` with no def is rejected at `nodes.<i>.kind` with "references missing component definition '<id>'". `isConnectableKind` is unchanged (custom and deleted kinds are connectable).
- Consumes: `ROLES`, `CATALOG`/`getCatalogEntry`, `ELEMENT_ID`, `NOTE_KIND`, `GROUP_KIND`.

- [ ] **Step 1: Write failing tests.**
  - `shapes.test.ts`: one valid example per shape type parses. These are rejected: `x: 101`; `w: 0`; `pen` with 1 point; `text` of 41 chars; `seed: 1.5`; unknown `type: 'star'`; `stroke: 'pink'`; a 201-shape drawing (path `drawing` or the array). A drawing of 150 pen shapes × 120 points (> 20 KB) fails with a message mentioning "20 KB".
  - `componentDefs.test.ts`: `name: '  Vitess  '` → `'Vitess'`. An empty name fails, and so does a 61-character name. `actsLike` defaults to `'other'`. `customKind('d1') === 'custom:d1'`. `parseCustomKind('custom:d1') === 'd1'`, and `parseCustomKind('postgres')` is `null`.
  - `kinds.test.ts`:
    - `resolveKind('postgres', new Map())` returns name 'PostgreSQL', role 'database', and an icon visual.
    - `resolveKind('note', …).role` is `null`.
    - `resolveKind('custom:d1', defs)` takes its name, role and description from the def, with a drawing visual.
    - `resolveKind('custom:nope', defs)` is `undefined`.
    - `resolveKind('customDeleted', …)` returns name 'Custom (deleted)' and role 'other'.
  - `topology.test.ts` (extend):
    - The spec §5.4 example with `componentDefs` and a `custom:d1` node whose role is 'database' parses.
    - Rejected: a missing def → `nodes.<i>.kind: references missing component definition 'd9'`; a role mismatch for a custom kind; duplicate def ids; a malformed drawing inside a def (path starts `componentDefs.0.drawing`).
    - A file without `componentDefs` still parses, with `componentDefs` set to `[]`.
- [ ] **Step 2:** `npm test -w apps/web` → FAIL (modules missing).
- [ ] **Step 3: Implement** the signatures above. Rewrite the role check in `TopologySchema.superRefine` to use `resolveKind(n.kind, defsById)`, leaving the other checks as they are. Keep `getCatalogEntry` exported (the catalog palette still uses it).
- [ ] **Step 4:** `npm test -w apps/web` → PASS. Existing topology tests still pass.
- [ ] **Step 5: Commit** `feat(domain): shapes, component definitions, kind resolution`.

---

### Task 2: Doc layer: `componentDefs` map, def ops, custom instances, flow store + export integration

**Files:**
- Modify: `apps/web/src/doc/board.ts` (add `componentDefs: Y.Map<ComponentDef>`), `nodes.ts` (`addNode` accepts custom kinds via `resolveKind`; default label = def name), `topology.ts` (export/import defs), `flowStore.ts` (resolve via defs; observe `componentDefs`), `undo.ts` (scope += `componentDefs`)
- Create: `apps/web/src/doc/componentDefs.ts`
- Test: `apps/web/src/doc/componentDefs.test.ts`, extend `nodes.test.ts`, `topology.test.ts`, `flowStore.test.ts`, `undo.test.ts`

**Interfaces:**
- Consumes: Task 1 (`ComponentDefSchema`, `customKind`, `parseCustomKind`, `CUSTOM_DELETED_KIND`, `resolveKind`).
- Produces:
  - `componentDefs.ts`:
    - `getDefsMap(doc): ReadonlyMap<string, ComponentDef>`, a snapshot of the map.
    - `saveComponentDef(doc, input: Omit<ComponentDef,'id'> & { id?: string }, origin?): { ok: true; id: string } | { ok: false; error: string }`. It validates with `ComponentDefSchema`. With no id, or an id that no longer exists, it creates a new def with a fresh nanoid. Otherwise it replaces the def whole.
    - `duplicateComponentDef(doc, id, origin?): string | null`. The new name is `"<name> copy"`, truncated to 60 characters.
    - `removeComponentDef(doc, id, origin?): number`. In one transaction it deletes the def and converts every node of kind `custom:<id>` to `CUSTOM_DELETED_KIND`, keeping label, data and position. It returns the number of nodes converted.
    - `countInstances(doc, id): number`.
  - `FlowNodeData` gains `visual: KindVisual` and `name: string` (the resolved display name). `role` comes from `resolveKind`. A node whose `custom:` def is missing at render time (a concurrent delete) renders as `customDeleted` without writing to the doc.
  - `docToTopology` emits `componentDefs` sorted by id. A node with a `custom:` kind whose def is missing exports as kind `customDeleted` (role `other`), so export always passes `parseTopology`. `loadTopology` clears and writes `componentDefs` in the same IMPORT_ORIGIN transaction.

- [ ] **Step 1: Write failing tests.**
  - `componentDefs.test.ts`:
    - `saveComponentDef` creates a def; `getDefsMap` has it; editing it (same id) replaces it whole; an invalid name gives `{ok:false}` and leaves the doc unchanged.
    - `duplicateComponentDef` creates a "<name> copy" with a new id.
    - `removeComponentDef`, with two instances present, returns 2. Both nodes become `customDeleted` and keep their labels, and `docToTopology` passes `parseTopology`.
    - `saveComponentDef` with an id deleted earlier creates a new def instead of throwing (Review Focus 4).
  - `nodes.test.ts`: `addNode({kind:'custom:d1', …})` defaults its label to the def name and has role = the def's `actsLike` in the topology. `addNode` with `custom:missing` throws.
  - `topology.test.ts` (Review Focus 1, two docs): A runs `removeComponentDef(d1)` while B, at the same time, runs `addNode({kind:'custom:d1'})`. After exchanging updates, both docs export topologies that pass `parseTopology`, and B's node is `customDeleted`. A round trip of defs and instances through export → import → export is deep-equal.
  - `flowStore.test.ts`: changing a def's name rebuilds only its instances; other nodes keep their object identity. A node whose def is missing renders `visual.type === 'deleted'`.
  - `undo.test.ts` (Review Focus 3): editing a def with three instances, then calling `undo()` once, restores the old name, actsLike and drawing for all of them. `removeComponentDef` followed by `undo()` restores the def and the instance kinds.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.** The flow store adds `componentDefs.observe(onDefs)` alongside the existing observers, attached and detached lazily in the same way. A def change marks the instances of the changed ids dirty: find them with a `kind → ids` index maintained in `refreshNodes`, not by a full scan. Replace every `getCatalogEntry(kind)?.role` in `src/doc` with `resolveKind(kind, defs)?.role ?? null`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(doc): board-scoped component definitions with instance resolution`.

---

### Task 3: Drawing rendering (pure) + `DrawingSvg`

**Files:**
- Create: `apps/web/src/drawing/render.ts`, `apps/web/src/drawing/DrawingSvg.tsx`
- Test: `apps/web/src/drawing/render.test.ts`

**Interfaces:**
- Consumes: `Shape`, `STROKE_COLORS`.
- Produces:
  - `type PathSpec = { d: string; stroke: string | null; fill: string | null; strokeWidth: number }` and `type TextSpec = { x; y; text; size; fill: string }`. `renderShapes(shapes: Shape[], palette: Record<StrokeColor,string>): { paths: PathSpec[]; texts: TextSpec[] }`. It is pure and uses `rough.generator()` with `{ seed, roughness: 1.2, bowing: 1, strokeWidth }` and `generator.toPaths(drawable)`. Pen strokes use `getStroke(points, { size, thinning: 0.6, smoothing: 0.5, streamline: 0.5 })` converted to an SVG path, filled with the stroke colour. Arrowheads are two short lines at the end point.
  - `<DrawingSvg shapes size={number} title?>`: a `viewBox="0 0 100 100"` SVG that renders paths and text as React elements (no `dangerouslySetInnerHTML`). Stroke colours come from CSS custom properties (`--draw-<key>`) defined in `globals.css` for both themes. With empty `shapes` it renders the fallback glyph: the first letter of `title` in a rounded box.
- [ ] **Step 1: Write failing tests** (`render.test.ts`, node env):
  - Rendering the same shapes twice gives deep-equal output (the seed makes it stable).
  - A rect, an ellipse and a diamond each produce at least one path.
  - `fill: true` gives a non-null `fill` on the fill path.
  - A pen with 3 points produces exactly one filled path.
  - An arrow produces 3 lines' worth of path data.
  - A text shape yields one `TextSpec` with the exact string `"<script>"` (Review Focus 5). It is only escaped by React at render, so assert that the string is preserved verbatim and no path contains it.
  - 200 shapes render in under 50 ms (with a generous margin on CI, assert < 200 ms).
- [ ] **Step 2:** Run → FAIL. Install `roughjs`, `perfect-freehand`. Check the `roughjs` generator/`toPaths` API and `perfect-freehand` `getStroke` with Context7 (or read their `README`/types in node_modules) before Step 3.
- [ ] **Step 3: Implement.** `getSvgPathFromStroke` is the standard quadratic-midpoint helper from the perfect-freehand README; credit it in a comment.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(drawing): deterministic hand-drawn SVG rendering for component icons`.

---

### Task 4: Custom component dialog + drawing pad

**Files:**
- Create: `apps/web/src/components/custom/CustomComponentDialog.tsx`, `DrawingPad.tsx`, `padReducer.ts`, `padReducer.test.ts`
- Modify: `apps/web/src/components/topbar/TopBar.tsx` (the "+ Custom component" button), `Editor.tsx` (mounts the dialog; keeps dialog open/close and edit-target UI state)
- Test: `apps/web/e2e/custom-dialog.spec.ts`

**Interfaces:**
- Consumes: `saveComponentDef`, `ComponentDefSchema`, `MAX_SHAPES`, `MAX_DRAWING_BYTES`, `DrawingSvg`, `renderShapes`, `useBoard().endGesture`, `ROLES`/`ROLE_LABELS`.
- Produces:
  - `padReducer(state: PadState, action: PadAction): PadState`. It is pure, so the drawing logic is unit-tested without a DOM.
    - `PadState = { shapes: Shape[]; selectedId: string|null; tool: Tool; stroke: StrokeColor; width: 'thin'|'bold'; fill: boolean; past: Shape[][]; future: Shape[][] }`.
    - Actions: `setTool`, `setStyle`, `begin(point)`, `drag(point)`, `end()`, `select(id|null)`, `moveSelected(dx,dy)`, `resizeSelected(handle, point)`, `deleteSelected`, `addText(point, text)`, `undo`, `redo`, `clear`.
    - Points are clamped to 0–100, new shapes get a `nanoid` id and a random integer seed, and every `end`/`delete`/`clear`/`addText` pushes onto `past`.
  - `<CustomComponentDialog open defId?|null onClose>`. When `defId` is set it edits an existing def; otherwise it creates one.
- **DOM contract:**
  - Dialog shell: `topbar-custom`, `custom-dialog` (`role="dialog"`, `aria-modal`, labelled by its heading), `custom-name`, `custom-description`, `custom-acts-like` (select).
  - Tools: `pad-tool-<select|rect|ellipse|diamond|line|arrow|text|pen>`, `pad-color-<key>`, `pad-width-<thin|bold>`, `pad-fill`.
  - Pad editing: `pad-undo`, `pad-redo`, `pad-clear`, `pad-delete`, `pad-canvas` (the drawing surface).
  - Preview and footer: `custom-preview` (a node-size preview), `custom-error`, `custom-save`, `custom-cancel`.

- [ ] **Step 1: Write failing tests.**
  - `padReducer.test.ts`:
    - Drawing a rect with `begin(10,10)`, `drag(40,30)`, `end` produces one rect `{x:10,y:10,w:30,h:20}`.
    - Dragging from (40,30) back to (10,10) normalises to the same rect.
    - Pen begin plus 5 drags plus end produces one pen with 6 points.
    - A zero-size rect (begin and end at the same point) is discarded.
    - `undo` removes the last shape and `redo` restores it.
    - `moveSelected` clamps the shape inside 0–100.
    - Past the 200-shape limit, `end` ignores the new shape and sets `state.limitReached = true`.
  - `custom-dialog.spec.ts`:
    - **Create:** `topbar-custom` → fill the name "Vitess cluster", the description, and `custom-acts-like` = database. Draw a rect with the mouse on `pad-canvas` and a pen stroke, then `custom-save`. The dialog closes, and the palette has a "This board" section with `palette-item-custom:<id>` showing the drawn icon (an `svg path` count greater than 0).
    - **Cancel writes nothing:** open the dialog, type a name, draw, press Escape. The dialog closes and no new palette item appears. The same holds for `custom-cancel` (Review Focus 4).
    - **Validation:** an empty name → `custom-save` → `custom-error` reads "Name is required".
    - **Text shapes:** a text shape `<img src=x onerror=alert(1)>` renders literally in the preview, with no `img` element inside `custom-preview` (Review Focus 5).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.**
  - Pad interaction: pointer events on `pad-canvas` map to the 0–100 box via `getBoundingClientRect`, and the pad uses pointer capture. The `select` tool hit-tests shapes by bounding box (topmost first) and shows 4 corner resize handles on the selected shape. Text tool: a click opens a small inline input; Enter commits and Escape cancels.
  - Dialog chrome: enter and exit with `motion/react` `AnimatePresence` (a fade plus a 4 px rise), which `useReducedMotion` reduces to a fade only. It traps focus, returns focus to the opener, and Escape closes it.
  - Save: `saveComponentDef` → `endGesture()` → close. On `{ok:false}`, map the zod message to friendly copy in `custom-error` (e.g. "Name is required", "Drawing is too large (max 200 shapes)").
  - Visual style: follow Phase 1a's tokens and look (the spec §5.2a sketch shows the layout).
- [ ] **Step 4:** Run unit + e2e → PASS.
- [ ] **Step 5: Commit** `feat(web): custom component dialog with hand-drawn icon pad`.

---

### Task 5: Palette "This board" section, custom node rendering, edit/duplicate/delete, inspector

**Files:**
- Modify:
  - `apps/web/src/components/palette/Palette.tsx`: a "This board" section reading defs through a `useComponentDefs()` hook (`useSyncExternalStore` over the `componentDefs` map, attached lazily), with a per-item menu offering Edit, Duplicate and Delete.
  - `apps/web/src/components/canvas/visuals.ts` and `nodes/ComponentNode.tsx`: the chip renders `DrawingSvg` for a `drawing` visual and a dashed "deleted" chip for `deleted`. The subtitle uses the resolved `name`.
  - `apps/web/src/components/inspector/NodeInspector.tsx`: for custom kinds, it shows the def name, `actsLike` and description read-only, with an "Edit component" button.
  - `useDnD.tsx`: dropping a custom kind works like a catalog kind.
- Create: `apps/web/src/hooks/useComponentDefs.ts`, `apps/web/src/components/custom/DeleteDefConfirm.tsx`
- Test: `apps/web/e2e/custom-palette.spec.ts`

**Interfaces:**
- Consumes: Tasks 2–4; `removeComponentDef`, `duplicateComponentDef`, `countInstances`.
- **DOM contract:** `palette-custom-section`, `palette-item-custom:<id>`, `palette-item-menu-<id>`, `palette-item-edit-<id>`, `palette-item-duplicate-<id>`, `palette-item-delete-<id>`, `delete-def-confirm` (an in-page dialog, never `confirm()`), `delete-def-confirm-yes`, `delete-def-confirm-no`, `inspector-def-name`, `inspector-def-acts-like`, `inspector-def-description`, `inspector-edit-def`.
- [ ] **Step 1: Write the failing e2e** `custom-palette.spec.ts`:
  - **Place and connect:** create a def with a database role, drag it onto the canvas, and connect an `apiGateway` to it. The node shows the drawn icon, and the inspector shows `inspector-def-acts-like` "Database".
  - **Edit updates all instances** (Review Focus 3): place two instances, use Edit to rename to "Vitess v2", then Save. Both node subtitles read "Vitess v2". One Ctrl+Z puts both back to the old name.
  - **Duplicate:** the palette shows "<name> copy" as a second item.
  - **Delete in use:**
    - Delete → `delete-def-confirm` reads "2 components on this board use it…" → No → nothing changes.
    - Delete → Yes → the palette item is gone, both nodes show the "Custom (deleted)" subtitle, and their labels are kept.
    - One Ctrl+Z restores the def and the instances.
  - **Delete unused:** no confirm; the item disappears at once.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.** Every palette or inspector action ends with `endGesture()`. The "This board" section sits first in the palette, and it shows an empty-state call to action ("Draw your own component") that opens the dialog.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(web): board palette for custom components with edit, duplicate, delete`.

---

### Task 6: Export/import with definitions, Phase 1b acceptance, DECISIONS

**Files:**
- Create: `apps/web/e2e/fixtures/custom-vitess.json` (a valid file with one def and two instances), `apps/web/e2e/fixtures/invalid-oversized-drawing.json`, `apps/web/e2e/phase-1b.spec.ts`
- Modify: `DECISIONS.md`. Add entries for the `resolveKind` single path, the `customDeleted` fallback over blocking deletion, drawings stored as vector JSON with seeded roughjs over raster, and the pad's local draft state.

- [ ] **Step 1: Write the failing acceptance e2e** `phase-1b.spec.ts` (spec §5.12 Phase 1, the custom-component half):
  - **Full flow:** drag `apiGateway` in. Create the custom component "Vitess cluster" (description "Sharded MySQL", acts like database, drawn rect + pen), place it, and connect the gateway to it. Export and parse the download:
    - `componentDefs` has 1 entry with name, description, `actsLike: 'database'`, and a drawing with 2 shapes;
    - the custom node has `kind: 'custom:<id>'` and `role: 'database'`;
    - 1 traffic edge;
    - no `selected` / `measured` / `dragging` anywhere.
  - **Import a file with defs:** importing `custom-vitess.json` adds the "This board" item and shows 2 instances with drawn icons.
  - **Invalid drawing rejected** (Review Focus 2): importing `invalid-oversized-drawing.json` shows a toast mentioning `componentDefs.0.drawing`, and the board is unchanged.
  - The existing fixture-validation unit test picks up the new fixtures automatically (the `invalid-` prefix marks an expected failure).
- [ ] **Step 2:** Run → FAIL where behaviour is missing (export/import may already pass from Task 2. If so, record it in the report and keep the tests).
- [ ] **Step 3:** Implement anything missing and write the DECISIONS entries.
- [ ] **Step 4: Phase gate.** From the repo root on a clean checkout state: `rm -rf apps/web/.next apps/web/next-env.d.ts && npm run typecheck && npm run lint && npm test && npm run build && npm run e2e`. All must pass. Paste the summary lines into the report.
- [ ] **Step 5: Commit** `feat(web): custom components round-trip through export/import; phase 1b acceptance`.
