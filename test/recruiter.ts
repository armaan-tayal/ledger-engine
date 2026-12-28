import assert from "node:assert/strict";
import { recruiterApp } from "../src/recruiter";
async function suite() {
  const { app, close } = await recruiterApp();
  try {
    await app.listen(0, "127.0.0.1");
    const base = (await app.getUrl()) + "/api/v1/";
    async function call(
      session: string,
      path: string,
      body?: object,
      key = "sample",
      method = "POST",
    ) {
      const r = await fetch(base + path, {
        method: body ? method : "GET",
        headers: {
          "Content-Type": "application/json",
          "X-Demo-Session": session,
          "Idempotency-Key": key,
        },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw Error(path + " " + r.status + " " + (await r.text()));
      return r.json() as Promise<any>;
    }
    const [a, b] = await Promise.all([
      call("", "session", {}),
      call("", "session", {}),
    ]).then((rows) => rows.map((r) => r.session));
    assert.ok(a && b && a !== b);
    const before = await call(b, "overview");
    const send = (id: string, n: number, key: string) =>
      call(
        id,
        "transfers",
        {
          senderId: "Aarav",
          receiverId: "Anaya",
          amountPaise: n,
          currency: "INR",
        },
        key,
      );
    const [one, two] = await Promise.all([
      send(a, 10000, "same"),
      send(b, 40000, "same"),
    ]);
    assert.notEqual(one.id, two.id);
    const repeats = await Promise.all(
      Array.from({ length: 100 }, () => send(a, 10000, "same")),
    );
    assert.ok(repeats.every((r) => r.id === one.id));
    const check = async (id: string, n: number) => {
      const o = await call(id, "overview");
      assert.equal(o.difference, "0");
      assert.equal(
        o.wallets.find((w: any) => w.id === "Aarav").balancePaise,
        String(
          Number(
            before.wallets.find((w: any) => w.id === "Aarav").balancePaise,
          ) - n,
        ),
      );
    };
    await check(a, 10000);
    await check(b, 40000);
    await call(
      a,
      "transfers/" + one.id + "/refunds",
      { amountPaise: 5000 },
      "refund",
    );
    await check(a, 5000);
    await check(b, 40000);
    await call(a, "accounts/Tester", { openingPaise: 1000 }, "wallet", "PUT");
    const review = (await call(a, "risk")).find(
      (r: any) => r.state === "REVIEW",
    );
    await call(a, "risk/" + review.id + "/decision", { decision: "approve" });
    await call(
      a,
      "payouts",
      {
        wallet: "Mira",
        destination: "Shop",
        scenario: "mismatch",
        amountPaise: 10000,
      },
      "pay",
    );
    await call(a, "provider/dispatch", {});
    await call(a, "reconciliation", {});
    assert.equal((await call(a, "reconciliation"))[0].discrepancies.length, 1);
    assert.equal((await call(b, "payouts")).length, 0);
    assert.equal((await call(b, "overview")).wallets.length, 6);
    assert.equal((await call(b, "overview")).reviews, "1");
    assert.equal((await call(b, "reconciliation")).length, 0);
    assert.equal(
      (await call(b, "audit")).some((r: any) => r.subject === one.id),
      false,
    );
    console.log(
      "PASS: two isolated sessions, independent payments, balances, 100 retries, refund, wallet, review, payout, reconciliation and audit",
    );
  } finally {
    await close();
  }
}
suite().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
