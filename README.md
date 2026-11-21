# Whiplash

A real-time architecture canvas: sketch a system (gateways, services, queues,
databases) as a diagram whose nodes and edges live in a Yjs document.
Built with Next.js, React Flow and Yjs.

## Quick start

Requires Node 24+.

```sh
npm install && npm run dev     # web on http://localhost:3000 and the sync server on ws://localhost:1234
npm test                       # unit tests (Vitest)
npm run build && npm run e2e   # production build + Playwright tests (web 3100, sync server 1334)
```

First run of the e2e suite may need a browser: `npx playwright install chromium`.

Try multiplayer: open `http://localhost:3000/` (it redirects to a `/?room=<id>` URL), then open that same URL in a second window. Nodes, edits and live cursors sync between the two.

Environment variables (read at runtime, so one build works against any server):

- `WS_URL`: the sync server the web app connects to (a `ws://` or `wss://` URL; default `ws://localhost:1234`). An invalid value falls back to the default.
- `WS_PORT`: the port the sync server listens on (default `1234`).

The full README (architecture, collaboration, deployment) arrives in Phase 4.
