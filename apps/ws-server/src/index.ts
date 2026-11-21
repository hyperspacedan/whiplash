import { parsePort } from "./port.js";
import { createWsServer } from "./server.js";

const port = parsePort(process.env.WS_PORT);
if (port === null) {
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
