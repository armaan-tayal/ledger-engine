import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { appFor } from "../src/api";
import { issueKeys } from "../src/access";
import { database, migrate } from "../src/db";

async function generate() {
  const admin = database();
  const schema = "showcase_" + randomUUID().replaceAll("-", "");
  const db = new Pool({
    ...admin.options,
    options: "-c search_path=" + schema,
  });
  const keys = issueKeys();
  const app = await appFor(db, keys);
  try {
    await admin.query("CREATE SCHEMA " + schema);
    await migrate(db);
    await app.listen(0, "127.0.0.1");
    const base = (await app.getUrl()) + "/api/v1/";
    async function request(
      path: string,
      body?: object,
      key: string = randomUUID(),
    ) {
      const response = await fetch(base + path, {
        method: !body ? "GET" : path.startsWith("accounts/") ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + keys.admin,
          "Idempotency-Key": key,
        },
        body: JSON.stringify(body),
      });
      assert.ok(response.ok, path + " " + response.status);
      return response.json() as Promise<any>;
    }
    const names = [
      "Aarav",
      "Mira",
      "Dev",
      "Isha",
      "Kabir",
      "Anaya",
      "Riya",
      "Neha",
    ];
    for (const id of names)
      await request("accounts/" + id, { openingPaise: 25000000 });
    const send = (
      senderId: string,
      receiverId: string,
      rupees: number,
      key?: string,
    ) =>
      request(
        "transfers",
        { senderId, receiverId, amountPaise: rupees * 100, currency: "INR" },
        key,
      );
    const key = randomUUID();
    const receipt = await send("Dev", "Mira", 100, key);
    assert.equal(receipt.status, "POSTED");
    const retries = await Promise.all(
      Array.from({ length: 100 }, () => send("Dev", "Mira", 100, key)),
    );
    assert.ok(retries.every((r) => r.id === receipt.id));
    assert.equal(
      (
        await db.query(
          "SELECT count(*) FROM journal WHERE debit=$1 AND credit=$2",
          ["Dev", "Mira"],
        )
      ).rows[0].count,
      "1",
    );
    for (const scenario of ["success", "mismatch"])
      await request("payouts", {
        wallet: "Kabir",
        destination: "Studio",
        amountPaise: 150000,
        scenario,
      });
    await request("provider/dispatch", {});
    await request("reconciliation", {});
    for (const [i, n] of [
      550, 3200, 990, 8200, 1400, 65000, 53200, 12500,
    ].entries())
      await send(names[i], names[(i + 2) % names.length], n);
    const out: Record<string, any> = {
      retry: { count: retries.length, id: receipt.id },
    };
    for (const path of [
      "overview",
      "payouts",
      "risk",
      "reconciliation",
      "audit",
    ])
      out[path] = await request(path);
    assert.equal(out.overview.difference, "0");
    assert.equal(out.overview.wallets.length, names.length);
    for (const row of out.overview.history) {
      const path = "transfers/" + row.id;
      out[path] = await request(path);
      if (row.event === "TRANSFER_POSTED")
        out[path + "/status"] = await request(path + "/status");
    }
    const json = JSON.stringify(out);
    for (const k of Object.values(keys)) assert.ok(!json.includes(k));
    mkdirSync("demo-data", { recursive: true });
    writeFileSync("demo-data/snapshot.json", json);
    console.log(
      "Synthetic snapshot:",
      out.overview.postings,
      "postings;",
      out.overview.reviews,
      "pending reviews; 100 retries, 1 posting",
    );
  } finally {
    await app.close();
    await db.end();
    await admin.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await admin.end();
  }
}
generate().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
