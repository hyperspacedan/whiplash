import { createWsServer } from "./server.js";

const port = Number(process.env.WS_PORT ?? 1234);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`Invalid WS_PORT: ${process.env.WS_PORT}`);
  process.exit(1);
}

const server = await createWsServer({ port });
console.log(`ws-server listening on ${server.port}`);

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) {
    // A second signal means "stop now", without waiting for clients.
    process.exit(1);
  }
  stopping = true;
  await server.close();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
