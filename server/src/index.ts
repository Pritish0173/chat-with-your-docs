import { createApp } from "./app.ts";
import { config } from "./config.ts";
import { openDb } from "./db.ts";
import { createLlm } from "./llm.ts";

const llm = createLlm();
const db = await openDb({ uri: config.mongoUri, dir: config.dataDir });
const { app, documents } = createApp(db, llm);
await documents.resume();

// Bound to localhost: browsers reach the API only through the Next.js proxy.
const server = app.listen(config.port, "127.0.0.1", (error) => {
  if (error) throw error;
  console.log(`API listening on http://127.0.0.1:${config.port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close();
    void db.close().finally(() => process.exit(0));
  });
}
