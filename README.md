# Whiplash

A real-time architecture canvas: sketch a system (gateways, services, queues,
databases) as a diagram whose nodes and edges live in a Yjs document.
Built with Next.js, React Flow and Yjs.

## Quick start

Requires Node 24+.

```sh
npm install            # install all workspaces
npm run dev            # web app on http://localhost:3000
npm test               # unit tests (Vitest)
npm run build && npm run e2e   # production build + Playwright tests (port 3100)
```

First run of the e2e suite may need a browser: `npx playwright install chromium`.

The full README (architecture, collaboration, deployment) arrives in Phase 4.
