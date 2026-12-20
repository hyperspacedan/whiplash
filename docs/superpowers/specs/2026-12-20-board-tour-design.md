# Board walkthrough (guided tour) — design

Date: 2026-12-20. Status: approved by the user in conversation.

## Intent

Portfolio visitors land on a board cold, with nobody to explain what the AI critic,
the draw-your-own components or live collaboration are. A short guided tour, shown
the first time someone opens a board, points at one part of the screen at a time and
explains it in a callout card.

## Goals

- On the first board open in a browser, a tour starts automatically.
- Each step dims the screen, spotlights one area, and shows a card beside it with
  "N of M", a title, one or two sentences, and **Back**, **Next** and **Skip tour**.
  On the last step Next reads **Done**.
- Esc skips. Left/Right arrow keys step back/forward. Focus stays inside the card.
- A **?** button in the top bar ("Take the tour") replays it at any time.
- Once per browser: finishing or skipping stores a flag in localStorage; the tour
  does not auto-start again on any board in that browser.

## Non-goals

- Interactive "now drag a component" steps. The tour explains; it does not wait for actions.
- Per-board or per-account tracking.
- Mobile layout work (the board is a desktop UI).

## Anti-goals

- Tour state in the Y.Doc or awareness: one person's tour must never show, advance or
  end for anyone else (CLAUDE.md state rule is about diagram state; tour is per-user UI).
- A tour that blocks existing e2e specs or the deploy-stack suite.
- A new runtime dependency (react-joyride, driver.js): built in-house with `motion`,
  already a dependency.

## Steps (order and target)

| # | Title | Target |
|---|-------|--------|
| 1 | Welcome to Whiplash | none: centred card |
| 2 | Component palette | the left palette |
| 3 | Draw your own | the "This board" custom section, else the top bar "Custom component" button |
| 4 | The canvas | the canvas |
| 5 | Inspector | the inspector section |
| 6 | Run critique | the Run critique button |
| 7 | Critique panel | the critique panel |
| 8 | Critic settings | the settings gear (copy notes the key stays in this browser) |
| 9 | Share and presence | presence avatars + connection status pill + Share (one combined box) |

Copy is the builder's, one or two plain sentences each, no "free tier" wording.

## Behaviour rules

- Auto-start shortly after the editor mounts (the doc exists), only if the flag is unset.
- A step whose target is missing or zero-size is skipped (both directions); a step may
  list several candidate targets and uses the first visible one, or the union box for
  step 9.
- The spotlight and card follow the target on window resize and scroll.
- The card flips to whichever side of the target has room and stays inside the viewport.
- Reduced motion: no slide/scale, only instant or opacity changes.
- Clicks on the dimmed area do nothing (no accidental skip); keys do not reach the canvas
  (reuse `useModalContainment`).
- localStorage missing or blocked: the tour still works for the session; it may show
  again next visit. Storage key `whiplash:tour` with value `"done-v1"`.
- Replay from **?** always starts at step 1 and does not care about the flag.

## Approaches considered

1. **In-house overlay with `motion` (chosen)** — matches the existing dialogs
   (`useModalContainment`, `useReducedMotion`), no dependency, full control of look.
2. react-joyride / driver.js — faster to start, but a new dependency with its own
   styling to fight and its own focus handling that would clash with the canvas key
   isolation.
3. Static help page/modal — no spotlight; does not meet the request.

## Testing

- Unit (vitest): step navigation with skipped missing targets; flag read/write tolerant
  of null/throwing storage; placement maths keeps the card in the viewport.
- e2e (Playwright): first visit shows the tour, Next/Back/Skip work, Esc skips,
  reload does not show it again, **?** replays it.
- Existing specs: `use.storageState` in `playwright.config.ts` (and the deploy config)
  pre-seeds the flag so they never see the tour; the tour spec opts out with an empty
  storage state.

## Left to the builder

Exact copy, card styling within the existing design tokens, spotlight padding/radius,
start delay.
