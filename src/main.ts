import { database } from "./db";
import { appFor } from "./api";
import { startWorker } from "./provider";
import { issueKeys } from "./access";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
async function start() {
  const db = database();
  await db.query("SELECT 1 FROM journal LIMIT 1");
  const keys = issueKeys();
  const app = await appFor(db, keys);
  await app.listen(3000, "127.0.0.1");
  const timer = startWorker(db);
  const folder = mkdtempSync(join(tmpdir(), "ledger-local-"));
  for (const [role, key] of Object.entries(keys))
    writeFileSync(join(folder, role), key, { mode: 0o600 });
  console.log("Temporary local role files:", folder);
  process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, async () => {
      clearInterval(timer);
      await app.close();
      await db.end();
      process.exit(0);
    });
  console.log("Ledger Engine: http://127.0.0.1:3000");
  console.log(
    "On macOS, copy the admin role in a second terminal: pbcopy < " +
      JSON.stringify(join(folder, "admin")),
  );
}
start();
