# Whiplash Phase 3: Critic (design addendum)

*Date: 2026-11-23. Status: the builder's calls, made under the user's instruction to "proceed with brainstorming and, once perfected, implement".*

This document refines §5.5–5.8 and §5.12.3 of `2026-11-20-whiplash-design.md` (the **spec**), which remains the authority. It records only what the spec leaves open, or what the code as it stands after Phases 1a, 1b and 2 forces. Where the two disagree, the spec wins, unless this document says that it overrides it and why.

## 1. Intent

Phase 3 makes Whiplash a *critic*, not just a canvas:
- **Live rules** that work with no key flag problems the moment a diagram has them.
- **Run critique** brings in an AI reviewer (Anthropic, any OpenAI-compatible endpoint, or a visitor's own local Ollama).
- **Findings land in one shared, de-duplicated panel.** Everyone in the room sees it, the nodes involved glow red on the canvas, and a **Fix** button applies a safe, undoable change from a fixed vocabulary.

The first-minute impression for viewers depends on three things: the panel updating live as people edit, both collaborators seeing the same issues, and a one-click fix that visibly inserts a Redis node. For cloners, the critic must do something useful with no key, and the e2e suite must run with no key (`CRITIC_PROVIDER=mock`).

## 2. Goals, non-goals and anti-goals (Phase 3 scope)

**Goals:** everything in spec §5.12.3:
- the rules engine with four rules;
- fingerprinting and merging of issues;
- the closed set of patches, with validation and application;
- `/api/critique` and a test endpoint;
- the providers: Anthropic, OpenAI-compatible, browser-direct localhost, rules-only and mock;
- the settings panel;
- the shared critique panel, with live reconciliation, highlights, fixes, dismiss and reopen;
- the unit and e2e coverage the spec lists.

The design also folds in the Phase 3 carry-overs from the Phase 2 review: the origins and undo setup, flushing before a fix, a guarded `critiques` map, idempotent reconciliation, and fixes that cope with peer deletions.

**Non-goals:**
- Persistence of critiques beyond the Y.Doc. That is Phase 4: the map simply rides in the snapshot.
- Streaming AI output into the panel.
- AI that sees drawings.
- A custom prompt editor.
- Per-room AI settings. Settings are per browser.

**Anti-goals** (from spec §2, made concrete for this phase):
- A key reaches the Y.Doc, awareness, a log line, an error message, or a response body.
- The server fetches an attacker-chosen private address.
- An AI response writes anything to the doc other than a validated patch the user clicked.
- Two clients reconciling at once produce a write storm.
- Ctrl+Z undoes a peer's fix, or a fix merges into the previous drag's undo step.

## 3. Approaches considered

**3.1 Who reconciles live rule findings (chosen: A, the spec's).**
- **A. Every client reconciles, idempotently.** Each client re-runs the rules on change, debounced at 300 ms, and writes a key only when its semantic value differs from the stored one. *Picked.* It needs no coordination, and it keeps working when only one tab is open or a peer is offline.
- B. A leader client, chosen as the lowest awareness `clientID`. This produces fewer writes. But a slow or backgrounded leader stalls everyone's panel, and the leader changes whenever people join or leave. That is more failure modes for a small saving.
- C. The ws-server reconciles. The server would have to import the rules and know the doc schema, which breaks the layering the ws-server keeps (it is schema-agnostic). Rejected.

**3.2 How flags reach nodes (chosen: B).**
- A. Put `flagged` into the flow store's node data. Every issue change would then re-derive the node snapshots, and it mixes critique state into the canvas binding.
- **B. A `CritiqueStore`, one per doc, in `BoardContext`, like `defsStore`.** Nodes and edges subscribe through `useIssueFlag(id)`, a `useSyncExternalStore` selector that returns `'none' | 'open' | 'hover'`. The value becomes a `data-flag` attribute and a CSS ring. *Picked.* Only the nodes whose flag changes re-render, the flag is testable through the attribute, and the canvas binding stays untouched.
- C. An injected `<style>` with per-id selectors. It is cheap, but there is no attribute to assert on, and it depends on React Flow's DOM ids.

**3.3 Where the inspector and critique panel live (chosen: A).**
- **A. Stacked in one right column.** The inspector sits on top (its natural height, capped at 50%) and the critique panel fills the rest. *Picked.* It keeps today's `data-testid="inspector"` and the existing e2e tests, and leaves the canvas wide at 1280 px.
- B. Tabs. Clicking an issue would hide the inspector, and the tabs would need auto-switch rules.
- C. Two right columns. This leaves only about 430 px of canvas at 1280 px.

**3.4 Outbound URL guard (chosen: B; overrides the spec's "DNS-resolve then fetch").**
- A. Resolve the hostname with `dns.lookup`, check the addresses, then `fetch`. This has a DNS-rebinding gap, because `fetch` resolves the name again.
- **B. Check the hostname up front (https, no IP literals in blocked ranges), and enforce the address check at connect time.** The connect-time check uses an `undici` `Agent` whose `connect.lookup` rejects blocked addresses, passed as `dispatcher` to that one `fetch`, with `redirect: 'error'`. *Picked.* It closes the rebinding gap for about 20 lines. The `undici` npm package is added because Node's built-in undici is not importable. This goes in DECISIONS.

## 4. Decided design

### 4.1 Layers and files (new)
```
domain/critique/      pure; no Y, no I/O
  categories.ts       CATEGORIES enum, SEVERITIES
  fingerprint.ts      fingerprint(category, nodeIds)
  rules.ts            runRules(topology) → RuleFinding[] (4 rules, Tarjan)
  patches.ts          PatchSchema (closed zod union) + validatePatches(topology, patches)
  issues.ts           CritiqueIssueSchema, mergeIssue, reconcile plan (pure)
  aiView.ts           topology → AiBoardView (no drawings, catalog descriptions, groups)
  aiSchema.ts         AiCritiqueSchema (wire schema for structured output) + guards → issues
  prompt.ts           system prompt + user message builder
doc/
  origins.ts          + FIX_ORIGIN (undo-tracked), RECONCILE_ORIGIN (not tracked)
  critiques.ts        getCritiquesMap, readIssue (memoised guard), upsert/dismiss/reopen ops
  reconcile.ts        applyReconcile(doc, topology, findings): compare-before-set
  applyPatches.ts     applyFix(doc, patches) → {ok} | {ok:false, reason:'stale'}
  critiqueStore.ts    CritiqueStore: issues snapshot, flags per id, hovered fingerprint
critic/               isomorphic provider clients (fetch-based) + server-only bits
  types.ts            CriticSettings, CriticRequest, CriticResponse
  openaiCompat.ts     chat/completions client: json_schema → json_object fallback, 2 repair retries
  anthropic.server.ts @anthropic-ai/sdk messages.parse + zodOutputFormat
  mock.ts             deterministic canned output from the topology
  urlGuard.server.ts  isBlockedAddress, guardedDispatcher, assertAllowedBaseUrl
  rateLimit.server.ts per-IP sliding window, 10 per 10 min
  runCritique.ts      pipeline: (view, findings, provider) → issues (shared by server and browser)
  settings.ts         localStorage load/save + zod schema; isLocalBaseUrl
app/api/critique/route.ts        POST critique
app/api/critique/test/route.ts   POST test connection
components/critique/  CritiquePanel, IssueCard, SettingsDialog, RunCritiqueButton, useReconciler
```
Rules and patches consume `Topology` only (roadmap rule). The doc layer is the only code that writes to the doc.

### 4.2 Issue model, fingerprints and the critiques map
- `CritiqueIssue` follows spec §5.7 exactly. `fingerprint = \`${category}:${[...new Set(nodeIds)].sort().join(',')}\``.
- **Caps** (my calls, to keep the doc light): title ≤ 120 chars, detail ≤ 1000, fixRationale ≤ 500, nodeIds and edgeIds ≤ 50 each, fix ≤ 10 patches, at most 50 issues kept from one AI run, and at most 200 entries in the map. Past 200, resolved issues are pruned oldest-first by the client that runs a critique. Text over the limit is truncated, not rejected.
- `doc.getMap('critiques')` is typed `Y.Map<unknown>` and read only through `readIssue(value)`: `CritiqueIssueSchema.safeParse`, memoised in a WeakMap by identity. An invalid entry, or one stored under a key that is not its fingerprint, is ignored. The map is not in the UndoManager scope.
- **Semantic equality** compares category, severity, title, detail, nodeIds, edgeIds, sources, fix, fixRationale and status. It ignores `createdAt`, `updatedAt` and `createdBy`. Every compare-before-set uses it, so clients whose timestamps differ still converge and stop writing.

### 4.3 Live reconciliation (`useReconciler`, every client)
- It observes `nodes`, `edges` and `componentDefs` deeply, debounced at 300 ms (and also runs once on mount). Each run computes `docToTopology` → `runRules` and calls `applyReconcile` in one `doc.transact(…, RECONCILE_ORIGIN)`. It never goes through `flowStore.batch`, which hardcodes `LOCAL_ORIGIN`.
- The spec §5.7 rules, as a pure planner (`planReconcile(stored, findings, topologyNodeIds) → writes[]`). **`sources` records who has raised the issue. Liveness for an issue with the `rule` source comes from the rule** (rules are ground truth):
  - A new finding creates an issue with `sources:['rule']` and `createdBy:{name:'Rules', color:'#64748b'}`.
  - An issue with the `rule` source whose finding is present: if it was `resolved`, reopen it. **Only when `sources` is exactly `['rule']`** does the planner also refresh title, detail, severity, fix and fixRationale from the finding. Once the AI has commented, the AI owns those fields and the reconciler changes only `status`.
  - An open issue with the `rule` source whose finding is gone → `resolved`, **whether or not it also has `ai`**. `sources` is left alone, so Ctrl+Z on a fix brings the finding back and reopens the issue.
  - Any non-dismissed issue that references a node no longer in the topology → `resolved`.
  - A `dismissed` issue is never touched. Issues with only the `ai` source are left alone, except for the deleted-node case.
- `createdAt` and `createdBy` are written only when a key is created. `updatedAt` changes only when the semantic value changes.
- **No sync gate (builder-check ruling):** reconciliation runs whenever the doc changes, online or offline. A client that hasn't synced yet has an empty doc and therefore an empty `critiques` map, so there is nothing for it to wrongly resolve. y-protocols sync step 2 applies the room state, nodes and critiques together, in one update. After that update the reconciler re-runs against the merged doc. Live rules therefore work for a cloner running only `next dev`, with the ws-server down.

### 4.4 Run critique
- The button is in the top bar, next to settings. While a run is in flight it shows a spinner, and a second click is ignored. The run:
  1. Builds the topology locally.
  2. Calls the browser path (localhost base URL) or `POST /api/critique`.
  3. Upserts the returned issues with `upsertIssues(doc, issues, by)` in one transaction under `RECONCILE_ORIGIN`.
- **Merge on upsert** (`upsertIssues`), per incoming issue, which always carries the `ai` source:
  - A new key → `status:'open'`, `createdBy` = the runner's awareness identity (or `{name:'You'}` when there is none).
  - An existing key → sources unioned. Title, detail and fixRationale come from the incoming issue. `fix` = incoming fix ?? stored fix. Severity = the max of the two.
  - Status: `dismissed` stays dismissed. A `resolved` issue reopens **unless** it has the `rule` source and that rule's finding is currently absent. Rules are ground truth, so the AI cannot re-raise a structural issue that has been fixed. Otherwise a fresh AI finding reopens a resolved issue.
  - For this, `upsertIssues` takes the current rule findings (the runner has just computed them).
- **AI-only issues are replaced on a re-run** (my reading of "replaced by a re-run"). After a successful AI run, any open issue whose sources are exactly `['ai']` and whose fingerprint is not in the new result → `resolved`. For an issue with both sources and absent from the AI result, the `ai` source is removed. In rules-only mode no AI cleanup happens.
- **Rules only (an explicit choice) never touches the network.** Run critique reconciles immediately with no debounce, scrolls the panel to the top and shows the toast "Rules checked: N open issues". With provider `server`, if the server answers `provider:'rules'` (no server default configured), the toast adds: "Add an AI provider in Settings for design review".
- **The mock is the server default under test.** With `CRITIC_PROVIDER=mock`, `criticServerDefault` is `{provider:'mock', model:'mock'}` and the settings default to `server`, so the e2e test runs a critique without opening Settings. On the server, `CRITIC_PROVIDER=mock` also overrides any user anthropic/openai choice, so CI never reaches a real provider. The browser-direct localhost path is not affected (e2e doesn't use it).
- Errors show a toast with a sanitised message from a fixed list: network, unauthorized, rate limited, timed out, model declined, invalid response, blocked URL, CORS blocked for localhost (with the `OLLAMA_ORIGINS=<origin> ollama serve` hint). A raw upstream error body is never shown.

### 4.5 `/api/critique` (Next route handler, Node runtime, `dynamic = 'force-dynamic'`)
- **Request:** `{ topology, settings: { provider: 'anthropic'|'openai'|'server'|'rules', baseUrl?, model? } }`, plus an optional header `x-critic-key`. The body is capped at 1 MiB (413 above that, checked by reading the stream with a limit, not by trusting `content-length`). The topology is validated with `parseTopology` (400 with that error if it fails). The server recomputes the rules itself.
- **Provider resolution, in order:**
  1. `CRITIC_PROVIDER=mock` → mock.
  2. A user `anthropic` or `openai` provider with a key → use it. `openai` requires `baseUrl`, which goes through the URL guard. `anthropic` always uses the SDK's fixed base URL.
  3. `provider:'server'`, or a user provider with no key → the server's env default (`CRITIC_DEFAULT_PROVIDER` with `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` + `OPENAI_BASE_URL`, trusted), rate-limited per IP at 10 per 10 min (a 429 includes `retryAfterSec`).
  4. Otherwise → rules only.
- **Response:** `{ issues, provider, model, durationMs }`. Errors: `{ error: { code, message } }`, where `code` is one of the fixed list in §4.4. The status code maps from the error.
- **Key hygiene:** the key is read from the header, passed to one client instance, and never put in an error, a log or the response. The route logs only `provider`, `model`, `durationMs` and the error code. A unit test sends a recognisable key through failure paths and asserts it appears in no response body and no `console.*` call.
- The upstream timeout is 90 s, done with an `AbortSignal.timeout`.
- `POST /api/critique/test` uses the same resolution, then makes a minimal call:
  - Anthropic: `models.retrieve(model)`.
  - OpenAI-compatible: `GET {base}/models`.
  - Mock or rules: returns ok at once.
  It responds `{ ok: true, provider, model }` or an error.
- The page passes the server default to the client as a prop (`criticServerDefault: {provider, model} | null`), read at request time after `await connection()`, the same way `WS_URL` is. The settings panel then shows "Using server default" without an extra fetch.

### 4.6 Providers
- **Anthropic** (server only): `new Anthropic({ apiKey, timeout, maxRetries: 1 })`, then `client.beta.messages.parse({ model, max_tokens: 16000, system, messages, output_config: { format: betaZodOutputFormat(AiCritiqueSchema), effort: 'medium' } })`.
  - The model defaults to `claude-opus-5-5`.
  - `effort: 'medium'` is the model's default, set explicitly so that the latency and quality trade-off is a visible choice.
  - Check `stop_reason`: `refusal` → `model_declined`; `max_tokens` → `invalid_response`. Read `parsed_output`; if it is null → `invalid_response`.
  - Refusal fallback (verified in the SDK 1.6.0 types: `BetaFallbacksParam = Array<BetaFallbackParam> | 'default'`, and `betaZodOutputFormat` from `@anthropic-ai/sdk/helpers/beta/zod`): always call `client.beta.messages.parse` with `output_config.format: betaZodOutputFormat(AiCritiqueSchema)`. When the model is in `FALLBACK_MODELS` = {`claude-opus-5-5`, `claude-opus-5`, `claude-fable-5-1`, `claude-fable-5-2`, `claude-sonnet-5-5`}, also send `betas: ['server-side-fallback-2026-07-01']` and `fallbacks: 'default'`. If the whole chain still refuses, the result is `model_declined`.
  - SDK errors map through typed classes (`AuthenticationError` → unauthorized, `RateLimitError` → rate_limited, `APIConnectionTimeoutError` → timed_out, and so on). Messages are never matched as strings.
  - Pin `@anthropic-ai/sdk` to a release at least two weeks old (1.6.x, peer `zod ^3.25 || ^4`).
- **OpenAI-compatible** (isomorphic `fetch`): `POST {base}/chat/completions` with `response_format: {type:'json_schema', json_schema:{name:'critique', strict:true, schema: z.toJSONSchema(AiCritiqueSchema)}}`.
  - A 400 or 422 that mentions response_format retries once with `{type:'json_object'}`. The system prompt always includes the JSON shape.
  - The output is parsed with `JSON.parse` and then `AiCritiqueSchema.safeParse`. On failure, up to 2 repair turns append the assistant output and a user message carrying the first 3 zod issues.
  - The client takes an injected `fetch`. Server-side it is `undici`'s own `fetch` with the guarded `undici` `Agent` as `dispatcher` and `redirect:'error'`. Mixing npm undici's Agent with Node's global fetch risks a version mismatch. The browser uses `window.fetch`.
  - The model is required; there is no universal default. Presets fill in a suggestion: OpenAI `gpt-4.1-mini`, OpenRouter `openai/gpt-4.1-mini`, Ollama `llama3.1`. The user can edit it.
- **Browser-direct:** when `provider === 'openai'` and `isLocalBaseUrl(baseUrl)` (the host is `localhost`, `127.0.0.1` or `[::1]`), the browser runs `runCritique` itself, with rules computed client-side, and never calls our server. A `TypeError` from fetch is reported as `cors_or_unreachable`, with the `OLLAMA_ORIGINS` hint.
- **Mock:** deterministic, reads the view.
  - For each traffic edge from a gateway or load balancer to a database, it returns an `unbounded_traffic` issue with the same fingerprint as the rule, so the panel shows the **rule** and **AI** badges merged. Its fix is `insertBetween redis`.
  - It returns one `observability` issue on the first gateway, with no fix.
  - It returns nothing for an empty board.
  It also supports a `delay` env value (`CRITIC_MOCK_DELAY_MS`) for the spinner e2e test.
- **Wire schema** (`AiCritiqueSchema`): `{ issues: [{ category, severity, title, detail, nodeIds, edgeIds, fix?: Patch[]|null, fixRationale?: string|null }] }`. It uses only constructs supported by structured outputs (no min/max/length; `additionalProperties:false`; nullable instead of optional). **Patches in the wire schema are a plain `z.union` of strict objects with a literal `op`, never `z.discriminatedUnion`**: zod 4's `toJSONSchema` emits `oneOf` for discriminated unions, and structured outputs supports only `anyOf`. The strict `PatchSchema` used for validation may still be a discriminated union. A unit test asserts that the generated JSON Schema has no `oneOf`, `minLength`, `maxLength`, `minimum`, `maximum` or `pattern`. The caps from §4.2 and the patch validation apply *after* parsing:
  - drop unknown node and edge ids;
  - drop an issue left with zero nodeIds and zero edgeIds;
  - drop any patch that fails `PatchSchema` or references unknown ids or kinds (keep the issue, without a fix, if any patch fails);
  - set `sources:['ai']`.

### 4.7 Patches and fixes
- `PatchSchema` is exactly spec §5.6. `kind` must be a catalog kind or `custom:<defId>` for an existing def, and can't be `note`, `group` or `customDeleted`. `updateNodeData.value` is validated per field: a label is 1–80 chars; `rps` and `capacityRps` are a number ≥ 0 or null; `replicas` is an int from 1 to 100; `notes` is ≤ 1000 chars. `ref` matches `^[a-z][a-z0-9_]{0,15}$` and must be unique within a fix.
- `validatePatches(topology, patches)` is pure. It returns `{ok:true}` or `{ok:false, reason}`. It checks that every referenced node and edge id exists (or is an earlier ref), that `addEdge` endpoints are connectable, that `insertBetween` targets a traffic or replication edge that exists, and that it is not removing an edge that is also being inserted on.
- **`applyFix(doc, patches, gestures)`**: call `gestures.endGesture()` first. That flushes coalesced drag ticks and closes the previous undo step. Then rebuild the topology, re-run `validatePatches` against the **current** doc, and if it is stale return `{ok:false, reason:'stale'}` without writing. Otherwise resolve refs to fresh nanoids and apply all ops in one `doc.transact(…, FIX_ORIGIN)`, then call `endGesture()` again so the fix is its own undo step. `FIX_ORIGIN` is added to `UNDO_TRACKED_ORIGINS`.
  - A fix button whose validation fails shows "Board changed — re-run critique" and is disabled. It is re-validated live against the current topology.
- **Placement:**
  - `addNode` with `near` → about 220 px right of `near`, and if that is occupied, step down 140 px until no existing node's box overlaps, giving up after 10 tries.
  - `insertBetween` → the midpoint of the endpoints' centres, offset by the same search.
  - A new node inherits `near`'s parent group, or the source's group for `insertBetween`, when both endpoints share it.
  - Default box size 180 × 64 when a node has not been measured.
- `insertBetween {edgeId, kind, label}` removes A→B and adds A→new and new→B with the original edge's kind. The SPOF fix for database and cache becomes `addNode` of the same kind, labelled `<label> replica`, near the original, plus `addEdge` of kind `replication` from the original to the new node.
- After a successful fix on an issue that has no `rule` source, the issue is marked `resolved` in a separate RECONCILE-origin write (AI-only issues have no rule to auto-resolve them). Rule issues are left to the reconciler, so Ctrl+Z on the fix reopens them.

### 4.8 Panel, highlights and settings UI
- **Critique panel** (right column, below the inspector), header "Critique" with an open count.
  - Groups by severity, high → low. Each card shows title, detail (clamped to 3 lines, expandable), source badges `Rule` and `AI`, who and when (relative time), `[Fix]` when a fix exists, and `[Dismiss]`.
  - A collapsed "Resolved & dismissed (n)" section. Its cards have `[Reopen]` (a dismissed issue reopens to `open`; a resolved one reopens to `open` and the reconciler re-resolves it if the cause is gone).
  - Empty state: "No issues found" with a hint about Run critique.
  - Motion: `AnimatePresence` + `layout` on cards, with `useReducedMotion` downgrading to opacity fades.
  - A live region announces "N new issues" after a run.
- **Hover or focus on a card** → the hovered fingerprint goes into `CritiqueStore` (ephemeral UI state, never the doc), and its nodes get `data-flag="hover"`, a strong red ring and glow. **Click** → `fitView({nodes, padding:0.4, duration:300})`. All open, non-dismissed issues give their nodes `data-flag="open"` (a subtle red ring), and edges too, through the edge components. A node whose flag goes from none to open gets a one-off Motion pulse.
- **Settings dialog** (gear in the top bar):
  - Provider radio: Rules only / Server default (shown only when the server has one) / Anthropic / OpenAI-compatible.
  - Base URL with preset chips (OpenAI, OpenRouter, Ollama).
  - Model.
  - API key: a password input with a show/hide toggle, labelled "Stored only in this browser". Hidden for an Ollama localhost URL.
  - **Test connection** with an inline result.
  - Save and Cancel.
  The dialog reuses `useModalContainment` (keys must not leak to the canvas).
  - Storage: `localStorage['whiplash:critic-settings']`, versioned, validated by zod. Invalid storage → defaults. Defaults: server default if one exists, else rules only. Recorded in DECISIONS: settings in localStorage vs Y.Doc.
  - The key is never put in awareness, the doc, a URL, or a query string.

### 4.9 Testing (TDD)
- **Unit:**
  - Each rule, positive and negative, including a custom component through `actsLike`, a replication edge covering a SPOF, cycles and self-loops, and the 0.8× and 1.0× capacity thresholds.
  - Fingerprint stability.
  - `planReconcile`: every lifecycle transition, dismissed untouched, an idempotent second run writes nothing, two docs reconciling concurrently converge and then stop writing.
  - Upsert merge.
  - `PatchSchema` and `validatePatches`: a table of valid and stale cases.
  - `applyFix` on a real Y.Doc: atomic, one undo step, undo restores, a pending coalesced drag stays in its own step, a peer-deleted target → stale with no write.
  - AI guards: unknown ids dropped, bad patches dropped, caps.
  - The OpenAI client: json_schema → json_object fallback, repair retries, using a stub fetch.
  - The Anthropic adapter, with the SDK client injected or stubbed.
  - URL guard: a table of allowed and blocked hosts and addresses, including IPv4-mapped IPv6, CGNAT, 169.254.169.254, `0.0.0.0`, `[::]` and ULA.
  - Rate limiter (fake timers).
  - Route handler: validation, 413, provider resolution, and the key never appearing in any output.
  - Settings storage.
- **E2E** (mock provider, both browser contexts on one room), the spec scenario:
  1. Build gateway → postgres.
  2. Run critique.
  3. Both the SPOF and unbounded-traffic issues appear in **both** contexts, with red nodes (`data-flag`).
  4. Click Fix on unbounded traffic → a Redis node is inserted between them, and the issue resolves in both contexts.
  Also:
  - Live rules appear without clicking Run.
  - Dismiss syncs, and reopen works.
  - Ctrl+Z after a fix reopens the issue.
  - The settings dialog persists across a reload and the key never reaches the doc (assert that export JSON and awareness contain no key).
  - Hover highlights.
  The Playwright web server env gains `CRITIC_PROVIDER=mock`.

## 5. Constraints carried from the code
- Yjs 13 only. zod 4 (already installed; use `z.toJSONSchema`). Next 16 route handlers. Read runtime env through `connection()`.
- Every user gesture calls `endGesture()`. A fix is a gesture.
- Guards are used for every read of doc content, and `docToTopology` is the only way to get a topology.
- New dependencies: `@anthropic-ai/sdk` (pinned) and `undici` (server only). No others.
- `CLAUDE.md`: the phase ends with `npm run build` and the Playwright e2e test green. DECISIONS.md gets an entry for every suboptimal choice that is caught.

## 6. Left to the builder
- The system prompt wording, within §4.6 and spec §5.8 ("rules are ground truth; you are primary for everything else; pick a category from the enum; reference only the given ids; propose fixes only from the patch vocabulary").
- Exact visual styling of the cards, rings and badges, within the existing tokens in `globals.css`.
- Relative-time formatting.
- How the browser and server share `runCritique` (one module, environment-specific clients injected).
