import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { appFor } from "../src/api";
import { issueKeys } from "../src/access";
import { database, migrate } from "../src/db";
import assert from "node:assert/strict";
async function benchmark() {
  const admin = database(),
    schema = "bench_" + randomUUID().replaceAll("-", "");
  await admin.query("CREATE SCHEMA " + schema);
  const db = new Pool({
    ...admin.options,
    options: "-c search_path=" + schema,
  });
  const keys = issueKeys();
  const app = await appFor(db, keys);
  try {
    await migrate(db);
    await app.listen(0, "127.0.0.1");
    const url = (await app.getUrl()) + "/api/v1/";
    async function request(path: string, method: string, body: object) {
      const r = await fetch(url + path, {
        method,
        headers: {
          Authorization: "Bearer " + keys.operator,
          "Content-Type": "application/json",
          "Idempotency-Key": randomUUID(),
        },
        body: JSON.stringify(body),
      });
      assert.ok(r.ok);
      return (await r.json()) as any;
    }
    const samples: number[] = [];
    const clients = 8,
      iterations = 50;
    for (let i = 0; i < clients; i++) {
      await request("accounts/from" + i, "PUT", { openingPaise: 10000000 });
      await request("accounts/to" + i, "PUT", { openingPaise: 0 });
    }
    const start = performance.now();
    await Promise.all(
      Array.from({ length: clients }, async (_, i) => {
        for (let j = 0; j < iterations; j++) {
          const t = performance.now();
          const r = await request("transfers", "POST", {
            senderId: "from" + i,
            receiverId: "to" + i,
            amountPaise: 10000,
            currency: "INR",
          });
          assert.equal(r.status, "POSTED");
          samples.push(performance.now() - t);
        }
      }),
    );
    const elapsed = performance.now() - start;
    samples.sort((a, b) => a - b);
    const percentile = (p: number) =>
      Number(samples[Math.ceil(samples.length * p) - 1].toFixed(2));
    assert.equal(
      (await db.query("SELECT id FROM transfer_status")).rowCount,
      clients * iterations,
    );
    assert.equal(
      (
        await db.query(
          "SELECT id FROM entries GROUP BY id HAVING sum(delta)<>0",
        )
      ).rowCount,
      0,
    );
    console.log({
      clients,
      posted: samples.length,
      p50ms: percentile(0.5),
      p95ms: percentile(0.95),
      p99ms: percentile(0.99),
      transfersPerSecond: Math.round((samples.length * 1000) / elapsed),
    });
  } finally {
    await app.close();
    await db.end();
    await admin.query("DROP SCHEMA " + schema + " CASCADE");
    await admin.end();
  }
}
benchmark().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
