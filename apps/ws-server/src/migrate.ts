/** Runs the migrations by hand (`npm run db:migrate`); the server also runs them at startup. */
import { openStore } from "./persistence/store.js";

const opened = await openStore(process.env, { log: (line) => console.error(line) });
if (opened.ok) {
  await opened.store.close();
  console.log("migrations applied");
  process.exit(0);
}
// The reason is already redacted by openStore; kept to one line.
console.error(opened.reason.replace(/\s+/g, " ").trim());
process.exit(1);
