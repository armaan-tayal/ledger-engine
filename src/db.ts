import { Pool, PoolClient } from "pg";
import { actor } from "./access";
import { readFileSync } from "node:fs";
export function database() {
  return new Pool({
    connectionString:
      process.env.DATABASE_URL ??
      "postgres://ledger:local_only@127.0.0.1:55432/ledger",
  });
}
export async function atomic<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    if (actor())
      await c.query("SELECT set_config('ledger.actor',$1,true)", [actor()]);
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export const migrate = (pool: Pool) =>
  atomic(pool, async (c) => {
    await c.query(readFileSync("schema.sql", "utf8"));
  });
