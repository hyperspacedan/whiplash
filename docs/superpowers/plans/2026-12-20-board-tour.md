# Board Walkthrough Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A first-visit guided tour of the board (spotlight + callout card, Back/Next/Skip) with a **?** replay button, remembered once per browser.

**Architecture:** Pure logic in `apps/web/src/tour/` (step data, storage flag, target resolution, step navigation, card placement) with unit tests. A `TourProvider` owns open state and auto-start; a `BoardTour` overlay renders the dim/spotlight/card with `motion`, reusing `useModalContainment` for focus and key isolation. Targets are marked with `data-tour="<id>"` attributes on existing elements.

**Tech Stack:** Next.js 16 / React 19, `motion/react`, lucide-react icons, Tailwind 4 tokens, vitest (+ jsdom via `// @vitest-environment jsdom`, @testing-library/react), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-20-board-tour-design.md`

## Global Constraints

- No new runtime dependency. Animation via `motion/react` (already used); respect `useReducedMotion()` (no slide/scale when reduced).
- Tour state never goes in the Y.Doc or awareness. Per-browser only.
- Storage key `whiplash:tour`, value `"done-v1"`. Use `localStorageOrNull()` from `src/critic/settings.ts`; every storage access tolerates `null` and thrown errors.
- Steps, in order: welcome (no target, centred) · palette · custom ("This board" section, fallback top bar "Custom component" button) · canvas · inspector · run critique · critique panel · critic settings (copy says the key stays in this browser) · share & presence (union of presence, Live pill, Share).
- Card shows `N of M` (M = 9, the full list, even when steps are skipped), title, 1–2 sentences, **Back**, **Next** (reads **Done** on the last available step), **Skip tour**. Esc = skip; ArrowLeft/ArrowRight = back/next.
- Clicks on the dimmed area do nothing. Keys never reach the canvas while open.
- No "free tier" wording anywhere in UI copy.
- Commits: conventional style, no attribution lines.

## Review Focus

1. localStorage missing or throwing (private mode, blocked storage) → tour still opens and closes, no crash; it may reappear next visit. Pinned in Task 1 storage tests.
2. Window narrowed mid-tour so the current target vanishes → tour moves to the next available step (or finishes), never a card stranded at 0,0. Pinned in Task 2 component test.
3. Target near a viewport edge, or a small viewport → card fully inside the viewport with a margin. Pinned in Task 1 placement tests.
4. Ctrl+Z / Delete pressed while the tour is open → board does not undo or delete. Pinned in Task 2 component test.
5. Palette search hides the "This board" section → step 3 falls back to the top bar "Custom component" button. Pinned in Task 1 resolveTarget test.

---

### Task 1: Tour core logic

**Files:**
- Create: `apps/web/src/tour/steps.ts`, `apps/web/src/tour/storage.ts`, `apps/web/src/tour/geometry.ts`
- Test: `apps/web/src/tour/storage.test.ts`, `apps/web/src/tour/geometry.test.ts` (jsdom)

**Interfaces:**
- Produces:
  - `type TourStep = { id: string; title: string; body: string; targets: readonly string[]; union?: boolean }` — `targets` are `data-tour` ids, tried in order; `union` means the box covering every visible target.
  - `const TOUR_STEPS: readonly TourStep[]` — 9 steps, ids in order: `welcome` (targets `[]`), `palette` (`["palette"]`), `custom` (`["custom-section", "custom-button"]`), `canvas` (`["canvas"]`), `inspector` (`["inspector"]`), `run-critique` (`["run-critique"]`), `critique-panel` (`["critique-panel"]`), `settings` (`["settings"]`), `share` (`["presence", "connection", "share"]`, `union: true`).
  - `const TOUR_STORAGE_KEY = "whiplash:tour"`, `const TOUR_DONE_VALUE = "done-v1"`
  - `hasSeenTour(storage: Storage | null): boolean`, `markTourSeen(storage: Storage | null): void`
  - `type Rect = { top: number; left: number; width: number; height: number }`
  - `resolveTarget(step: TourStep, root?: ParentNode): Rect | null` — `null` for `targets: []` and when nothing visible; an element counts only if its `getBoundingClientRect()` has width > 0 and height > 0. Selector: `[data-tour="<id>"]`.
  - `isStepAvailable(step: TourStep, root?: ParentNode): boolean` — `true` when `targets` is empty, else `resolveTarget(...) !== null`.
  - `stepFrom(from: number, dir: 1 | -1, available: (i: number) => boolean, count: number): number | null` — first index strictly after/before `from` in `dir` that is available, else `null`. `stepFrom(-1, 1, …)` finds the first step.
  - `type Placement = { top: number; left: number; side: "right" | "left" | "bottom" | "top" | "center" }`
  - `placeCard(target: Rect | null, card: { width: number; height: number }, viewport: { width: number; height: number }): Placement` — gap 12px from target, margin 12px from viewport edges.

- [ ] **Step 1: Write the failing tests**

`storage.test.ts`:
- `hasSeenTour(null)` → `false`; with a Map-backed fake storage holding `whiplash:tour = "done-v1"` → `true`; holding `"done-v0"` → `false`.
- `markTourSeen(fake)` then `hasSeenTour(fake)` → `true`, and `fake.getItem("whiplash:tour") === "done-v1"`.
- Storage whose `getItem`/`setItem` throw: `hasSeenTour` → `false`, `markTourSeen` does not throw.

`geometry.test.ts` (`// @vitest-environment jsdom`; build DOM with `data-tour` elements and stub each element's `getBoundingClientRect`):
- `TOUR_STEPS.map(s => s.id)` equals the 9 ids above in order; no step's title/body matches `/free tier/i`.
- `resolveTarget(custom step)` returns the `custom-section` rect when it is visible; returns the `custom-button` rect when `custom-section` is absent; and when `custom-section` has a 0×0 rect.
- `resolveTarget(share step)` with presence `{top:10,left:500,width:60,height:32}`, connection `{top:12,left:570,width:80,height:28}`, share `{top:10,left:660,width:70,height:32}` → `{top:10,left:500,width:230,height:32}`; with share missing → union of the other two.
- `resolveTarget(welcome)` → `null`; `isStepAvailable(welcome)` → `true`; `isStepAvailable(palette)` with no palette element → `false`.
- `stepFrom(0, 1, i => i !== 1 && i !== 2, 9)` → `3`; `stepFrom(3, -1, i => i !== 1 && i !== 2, 9)` → `0`; `stepFrom(8, 1, () => true, 9)` → `null`; `stepFrom(-1, 1, () => true, 9)` → `0`.
- `placeCard(null, {width:320,height:180}, {width:1280,height:800})` → `{side:"center", left:480, top:310}`.
- Target `{top:100,left:0,width:240,height:600}` (left palette), card 320×180, viewport 1280×800 → `side:"right"`, `left === 252`, card fully inside viewport.
- Target `{top:60,left:1000,width:288,height:700}` (right panel) → `side:"left"`, `left === 1000 - 12 - 320`.
- Target `{top:8,left:1100,width:40,height:32}` (top-right button), viewport 1280×800 → card fully inside: `left >= 12`, `left + 320 <= 1268`, `top >= 12`, `top + 180 <= 788`.
- Target covering the whole viewport `{top:0,left:0,width:1280,height:800}` → `side:"center"`.
- Viewport 400×300 with any target → card clamped: `left >= 12`, `top >= 12` (card may exceed on the far side only if it is larger than the viewport).

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/tour` (in `apps/web`). Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `steps.ts`, `storage.ts`, `geometry.ts`**

Copy is the implementer's: one or two plain sentences per step, describing what each area does (e.g. settings mentions the API key stays in this browser; share mentions live cursors and the Live pill). `placeCard` algorithm: try sides in order right, left, bottom, top; a side fits when the card plus gap fits between the target edge and the viewport margin on that axis. For right/left, centre vertically on the target; for bottom/top, centre horizontally. Clamp the cross axis to `[margin, viewport - margin - card]`. If no side fits, centre in the viewport.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run src/tour`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/tour
git commit -m "feat(tour): step data, storage flag, target and placement logic"
```

---

### Task 2: Tour overlay and provider

**Files:**
- Create: `apps/web/src/components/tour/BoardTour.tsx`, `apps/web/src/components/tour/TourContext.tsx`
- Test: `apps/web/src/components/tour/BoardTour.test.tsx` (jsdom)

**Interfaces:**
- Consumes: everything Task 1 produces; `useModalContainment(panelRef, onClose, active)` from `src/components/custom/useModalContainment.ts` (spread its handlers on the backdrop; panel needs `tabIndex={-1}`); `localStorageOrNull()` from `src/critic/settings.ts`.
- Produces:
  - `BoardTour({ open, onClose }: { open: boolean; onClose: (reason: "done" | "skip") => void; steps?: readonly TourStep[] })` — `steps` defaults to `TOUR_STEPS` (prop exists for tests). Rendered with `AnimatePresence`. Opens at the first available step.
  - `TourProvider({ children, autoStart?: boolean })` and `useTour(): { start: () => void; open: boolean }`. Provider renders `<BoardTour>`; on close (either reason) calls `markTourSeen(localStorageOrNull())`. When `autoStart` (default `true`) and `!hasSeenTour(...)`, it opens after 600 ms from mount. `start()` always opens at the first step.
  - Test ids: `tour-backdrop`, `tour-spotlight` (absent on a centred step), `tour-card` (`role="dialog"`, `aria-modal="true"`, labelled by the title), `tour-progress` (text `"N of 9"`), `tour-title`, `tour-back` (disabled on the first available step), `tour-next` (text `Next` or `Done`), `tour-skip`.

- [ ] **Step 1: Write the failing tests**

In `BoardTour.test.tsx`, render a fixture DOM with `data-tour` elements (stubbed rects) beside `<BoardTour open onClose={spy} />`:
- Opens on step 1: `tour-progress` text `"1 of 9"`, `tour-back` disabled, no `tour-spotlight`.
- Next with `palette` present but `custom-section`/`custom-button` absent: 2nd Next lands on `"4 of 9"` (canvas); Back returns to `"2 of 9"`.
- ArrowRight advances, ArrowLeft goes back.
- On the last available step `tour-next` reads `Done`; clicking it calls `onClose("done")`.
- `tour-skip` click → `onClose("skip")`; Escape → `onClose("skip")`.
- Clicking `tour-backdrop` does not call `onClose` and does not change the step.
- Review Focus 2: on step `"2 of 9"`, remove the palette element (or set its rect to 0×0) and dispatch `resize` on window → progress moves to the next available step; if none remain, `onClose("done")`.
- Review Focus 4: a bubble-phase `window` keydown listener registered by the test receives nothing for `Ctrl+Z` and `Delete` pressed while the tour is open.
- `TourProvider` with fake timers: with storage flag unset, `tour-card` appears after 600 ms; with flag set it does not; after Skip the flag is `"done-v1"`; `useTour().start()` opens it again at `"1 of 9"` even with the flag set. (Stub `window.localStorage` via `vi.stubGlobal` or `Object.defineProperty`.)

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/components/tour`. Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `BoardTour.tsx` and `TourContext.tsx`**

Fixed full-screen layer above everything (`z-[60]` or above the existing dialogs). Spotlight: an absolutely positioned rounded box at the target rect plus 6px padding, with `box-shadow: 0 0 0 9999px rgb(0 0 0 / 0.55)` providing the dim; on a centred step the backdrop itself is dimmed. Card: measure it with a ref, position via `placeCard`, `w-80`, existing tokens (`bg-surface`, `border-border`, `text-muted`, button styles matching `ImportConfirm`'s `BTN`/`PRIMARY`). Recompute target rect on `resize` and `scroll` (capture) and on step change; if the current step stops being available, advance with `stepFrom(current, 1, …)` or finish with `"done"`. Focus the Next button when a step shows. Motion: spotlight animates position/size and the card fades/slides; with reduced motion only opacity, no slide. ArrowLeft/ArrowRight are handled in the panel's `onKeyDown` before delegating to the containment handler.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run src/components/tour`. Expected: PASS. Also `npx tsc --noEmit` clean.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/tour
git commit -m "feat(tour): spotlight overlay, callout card and provider"
```

---

### Task 3: Wire into the board, replay button, e2e

**Files:**
- Modify: `apps/web/src/components/editor/Editor.tsx` (wrap `Shell` content in `TourProvider`; add `data-tour="inspector"` on the inspector section)
- Modify: `apps/web/src/components/topbar/TopBar.tsx` (`data-tour` on presence wrapper → via `PresenceStack`, connection pill `connection`, share `share`, settings `settings`, custom button `custom-button`; new **?** button)
- Modify: `apps/web/src/components/presence/PresenceStack.tsx` (`data-tour="presence"` on root), `src/components/palette/Palette.tsx` (`data-tour="palette"`), `src/components/palette/CustomSection.tsx` (`data-tour="custom-section"` on the section), `src/components/canvas/Canvas.tsx` (`data-tour="canvas"`), `src/components/critique/RunCritiqueButton.tsx` (`data-tour="run-critique"`), `src/components/critique/CritiquePanel.tsx` (`data-tour="critique-panel"`)
- Modify: `apps/web/playwright.config.ts`, `apps/web/playwright.deploy.config.ts`
- Modify: `DECISIONS.md` (new section `## 2026-12-20 — Board walkthrough`), `README.md` (one line under features, if there is a features list)
- Test: `apps/web/e2e/tour.spec.ts`

**Interfaces:**
- Consumes: `TourProvider`, `useTour()` from Task 2.
- Produces: top bar button `data-testid="topbar-tour"`, `aria-label="Take the tour"`, `title="Take the tour"`, lucide `CircleHelp` icon (check the export name in the installed lucide-react), styled `${BTN} px-2`, placed right after the settings gear.

- [ ] **Step 1: Seed the flag for existing suites**

`playwright.config.ts` `use`: add `storageState: { cookies: [], origins: [{ origin: "http://localhost:3100", localStorage: [{ name: "whiplash:tour", value: "done-v1" }] }] }`. `playwright.deploy.config.ts`: same with `origin: new URL(BASE_URL).origin`. (Config `use` options apply to `browser.newContext()` too, confirmed in Playwright docs.)

- [ ] **Step 2: Write the failing e2e**

`e2e/tour.spec.ts` with `test.use({ storageState: { cookies: [], origins: [] } })`:
- `first visit shows the tour, Next/Back work, Done hides it, reload does not show it again`: `newBoard(page)`; `tour-card` visible; `tour-progress` `"1 of 9"`; Next → `"2 of 9"` and `tour-spotlight` box overlaps `getByTestId("palette")` box; Back → `"1 of 9"`; click Next until `tour-next` reads `Done`, click; `tour-card` hidden; `page.reload()`, wait for `.react-flow`, wait 1500 ms, `tour-card` not visible.
- `Escape skips and the ? button replays from step 1`: `newBoard`; Escape → hidden; `topbar-tour` click → `"1 of 9"` visible.
- `keys do not reach the board while open`: `newBoard`, close the tour, `dragToCanvas(page, <a palette kind used by other specs>, …)`, replay the tour, press `Control+z`, close the tour; the node is still on the canvas.

- [ ] **Step 3: Run to verify it fails**

Run (in the worktree root): `npm run build && npm run e2e -- tour.spec.ts`. Expected: FAIL (no `tour-card`).

- [ ] **Step 4: Implement the wiring**

Add the `data-tour` attributes listed above, the `TourProvider` inside `Shell`'s tree (it must sit inside `ToastProvider`/`BoardProvider` as `Shell` does, and its overlay above `SettingsDialog`), and the **?** button calling `useTour().start`. DECISIONS.md: 3–5 lines (in-house overlay over joyride/driver.js, per-browser flag key, e2e seeding via `storageState`).

- [ ] **Step 5: Verify everything**

Run in the worktree root: `npm run typecheck && npm run lint && npm test && npm run build && npm run e2e`. Expected: all green, including every pre-existing spec.

- [ ] **Step 6: Commit**

```bash
git add -A apps/web DECISIONS.md README.md
git commit -m "feat(tour): first-visit board walkthrough with replay button"
```
