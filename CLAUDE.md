Directory layout: `/apps/web` (Next.js) and `/apps/ws-server` (Node WebSocket server).
State rules: Never store diagram nodes/edges in local React `useState`. All nodes, edges, and live cursors must live inside a `Y.Doc` (`Y.Map` for nodes/edges, `Awareness` protocol for live cursors).
Testing rule: Every phase must end with a working `npm run build` and a Playwright verification test before moving to the next phase.


