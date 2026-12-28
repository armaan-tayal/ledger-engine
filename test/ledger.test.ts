import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { Pool } from "pg";
import { appFor } from "../src/api";
import { score } from "../src/risk";
import { dispatch, providerKey, sign, reconcile } from "../src/provider";
import { issueKeys } from "../src/access";
import { database, migrate, atomic } from "../src/db";

test("INR ledger on PostgreSQL", async (t) => {
  const admin = database();
  const schema = "test_" + randomUUID().replaceAll("-", "");
  await admin.query("CREATE SCHEMA " + schema);
  const db = new Pool({
    ...admin.options,
    options: "-c search_path=" + schema,
  });
  const keys = issueKeys();
  const app = await appFor(db, keys);
  t.after(async () => {
    await app.close();
    await db.end();
    await admin.query("DROP SCHEMA " + schema + " CASCADE");
    await admin.end();
  });
  await migrate(db);
  await app.listen(0, "127.0.0.1");
  const url = (await app.getUrl()) + "/api/v1/";
  async function call(
    path: string,
    method = "GET",
    body?: unknown,
    key = "",
    token = keys.admin,
  ) {
    const res = await fetch(url + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key,
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    });
    return { code: res.status, data: (await res.json()) as any };
  }
  const open = (id: string, openingPaise: number) =>
    call("accounts/" + id, "PUT", { openingPaise });
  const balance = async (id: string) =>
    (await call("accounts/" + id)).data.balancePaise;
  const send = (
    key: string,
    amountPaise = 10000,
    senderId = "a",
    receiverId = "b",
  ) =>
    call(
      "transfers",
      "POST",
      { senderId, receiverId, amountPaise, currency: "INR" },
      key,
    );
  await t.test("funding cannot be repeated or changed", async () => {
    for (const [id, n] of [
      ["a", 110000],
      ["b", 0],
    ] as const) {
      assert.equal((await open(id, n)).code, 200);
      assert.equal((await open(id, n)).code, 200);
      assert.equal((await open(id, n + 1)).code, 409);
      assert.equal(await balance(id), String(n));
    }
  });
  await t.test(
    "100 simultaneous identical requests produce one posting",
    async () => {
      const results = await Promise.all(
        Array.from({ length: 100 }, () => send("retry")),
      );
      assert.ok(results.every((r) => r.code === 201));
      assert.equal(new Set(results.map((r) => r.data.id)).size, 1);
      assert.equal(
        (await call("transfers/" + results[0].data.id)).data.length,
        2,
      );
      assert.equal(await balance("a"), "100000");
      assert.equal(await balance("b"), "10000");
      assert.equal((await send("retry", 1)).code, 409);
    },
  );
  await t.test("20 distinct spends, only 10 affordable", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => send("race" + i)),
    );
    assert.equal(results.filter((r) => r.code === 201).length, 10);
    assert.equal(results.filter((r) => r.code === 422).length, 10);
    assert.equal(await balance("a"), "0");
    assert.equal(await balance("b"), "110000");
    assert.equal((await send("retry")).code, 201);
  });
  await t.test("reject invalid transfers", async () => {
    for (const n of [0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1])
      assert.equal((await send("bad", n)).code, 400);
    assert.equal((await send("")).code, 400);
    assert.equal((await send("self", 1, "a", "a")).code, 400);
    assert.equal((await send("unknown", 1, "a", "missing")).code, 404);
  });
  await t.test("exception after insert rolls back", async () => {
    await assert.rejects(
      atomic(db, async (c) => {
        await c.query(
          "INSERT INTO journal(request_key,debit,credit,paise) VALUES('abort','b','a',100)",
        );
        throw Error("injected failure");
      }),
      /injected failure/,
    );
    assert.equal(await balance("a"), "0");
  });
  await t.test("journal rejects mutation and each pair balances", async () => {
    for (const q of [
      "UPDATE journal SET paise=5",
      "DELETE FROM journal",
      "TRUNCATE journal CASCADE",
    ])
      await assert.rejects(db.query(q), /append-only/);
    assert.equal(
      (
        await db.query(
          "SELECT id FROM entries GROUP BY id HAVING count(*)<>2 OR sum(delta)<>0",
        )
      ).rowCount,
      0,
    );
    assert.equal((await db.query("SELECT * FROM journal")).rowCount, 12);
  });
  const refund = (id: string, key: string, amountPaise: number) =>
    call("transfers/" + id + "/refunds", "POST", { amountPaise }, key);
  const reverse = (id: string, key: string) =>
    call("transfers/" + id + "/reversal", "POST", {}, key);
  const status = async (id: string) =>
    (await call("transfers/" + id + "/status")).data;
  await t.test(
    "partial returns, replay and concurrent cap with excess wallet funds",
    async () => {
      const id = (await send("retry")).data.id;
      assert.equal((await status(id)).status, "POSTED");
      const copies = await Promise.all(
        Array.from({ length: 25 }, () => refund(id, "part", 2000)),
      );
      assert.ok(
        copies.every((r) => r.code === 201 && r.data.id === copies[0].data.id),
      );
      assert.equal((await status(id)).status, "PARTIALLY_REFUNDED");
      assert.equal((await refund(id, "part", 1000)).code, 409);
      assert.equal((await send("part", 2000, "b", "a")).code, 409);
      assert.equal((await refund(copies[0].data.id, "nested", 100)).code, 404);
      assert.equal((await reverse(id, "after-part")).code, 409);
      const races = await Promise.all(
        Array.from({ length: 20 }, (_, i) => refund(id, "refund" + i, 1000)),
      );
      assert.equal(races.filter((r) => r.code === 201).length, 8);
      assert.equal(races.filter((r) => r.code === 409).length, 12);
      const s = await status(id);
      assert.equal(s.status, "REFUNDED");
      assert.equal(s.refundablePaise, "0");
      assert.equal(s.adjustments.length, 9);
      assert.equal((await refund(id, "part", 2000)).data.id, copies[0].data.id);
      assert.equal(await balance("a"), "10000");
    },
  );
  await t.test(
    "full reversal replays after client discards receipt, never twice",
    async () => {
      const id = (await send("new-original", 5000)).data.id;
      await reverse(id, "undo");
      const repeat = await reverse(id, "undo");
      assert.equal(repeat.code, 201);
      const s = await status(id);
      assert.equal(s.status, "REVERSED");
      assert.equal(s.adjustments.length, 1);
      assert.equal(s.adjustments[0].id, repeat.data.id);
      assert.equal((await reverse(id, "undo2")).code, 409);
      assert.equal((await refund(id, "undo", Number(s.amountPaise))).code, 409);
    },
  );
  await t.test(
    "refund and outgoing payment compete for the same funds",
    async () => {
      await open("payer", 1000);
      await open("merchant", 0);
      const id = (await send("buy", 1000, "payer", "merchant")).data.id;
      const race = await Promise.all([
        refund(id, "return", 1000),
        send("spend", 1000, "merchant", "a"),
      ]);
      assert.deepEqual(race.map((r) => r.code).sort(), [201, 422]);
      assert.equal(await balance("merchant"), "0");
      assert.equal(
        (await status(id)).status,
        race[0].code === 201 ? "REFUNDED" : "POSTED",
      );
      await migrate(db);
      assert.equal(
        (
          await db.query(
            "SELECT id FROM entries GROUP BY id HAVING count(*)<>2 OR sum(delta)<>0",
          )
        ).rowCount,
        0,
      );
    },
  );
  await t.test(
    "one audit event per committed journal and none on rollback",
    async () => {
      const before = await db.query("SELECT * FROM posting_audit");
      assert.equal(
        before.rowCount,
        (await db.query("SELECT id FROM journal")).rowCount,
      );
      assert.equal(before.rows.filter((x) => x.event === "REVERSED").length, 1);
      await assert.rejects(
        atomic(db, async (c) => {
          await c.query(
            "INSERT INTO journal(request_key,debit,credit,paise) VALUES('rollback','b','a',1)",
          );
          assert.equal(
            (await c.query("SELECT * FROM posting_audit")).rowCount,
            before.rows.length + 1,
          );
          throw Error("abort audit");
        }),
        /abort audit/,
      );
      assert.equal(
        (await db.query("SELECT * FROM posting_audit")).rowCount,
        before.rowCount,
      );
      await assert.rejects(
        db.query("DELETE FROM posting_audit"),
        /append-only/,
      );
    },
  );
  await t.test(
    "roles, scoped retries and audit attribution across pooled sessions",
    async () => {
      assert.equal((await call("me", "GET", undefined, "", "")).code, 401);
      assert.equal(
        (await call("me", "GET", undefined, "", "invalid")).code,
        401,
      );
      assert.equal(
        (await call("audit", "GET", undefined, "", keys.operator)).code,
        403,
      );
      assert.equal(
        (await call("transfers", "POST", {}, "id", keys.auditor)).code,
        403,
      );
      assert.equal(
        (
          await call(
            "accounts/forbidden",
            "PUT",
            { openingPaise: 1 },
            "",
            keys.reviewer,
          )
        ).code,
        403,
      );
      assert.equal((await call("accounts/forbidden")).code, 404);
      const body = {
        senderId: "b",
        receiverId: "a",
        currency: "INR",
        amountPaise: 10,
      };
      const [op, admin] = await Promise.all(
        [keys.operator, keys.admin].map((token) =>
          call("transfers", "POST", body, "scoped", token),
        ),
      );
      assert.equal(op.code, 201);
      assert.equal(admin.code, 201);
      assert.notEqual(op.data.id, admin.data.id);
      const path = "transfers/" + op.data.id + "/reversal";
      assert.equal(
        (await call(path, "POST", {}, "undo", keys.operator)).code,
        403,
      );
      const rev = await call(path, "POST", {}, "undo", keys.reviewer);
      assert.equal(rev.code, 201);
      const events = await call("audit", "GET", undefined, "", keys.auditor);
      assert.equal(events.code, 200);
      for (const [id, role] of [
        [op.data.id, "operator"],
        [admin.data.id, "admin"],
        [rev.data.id, "reviewer"],
      ]) {
        assert.equal(
          events.data.find((e: any) => e.subject === id).actor,
          role,
        );
      }
      assert.ok(
        events.data.some(
          (e: any) => e.actor === "auditor" && e.action === "DENIED",
        ),
      );
      await assert.rejects(
        db.query("DELETE FROM operator_events"),
        /append-only/,
      );
    },
  );
  await t.test(
    "payout reservations, concurrent delivery, reconciliation and signed replay",
    async () => {
      await open("shop", 10000);
      const pay = (scenario: string) =>
        call(
          "payouts",
          "POST",
          {
            wallet: "shop",
            destination: "vendor",
            amountPaise: 1000,
            scenario,
          },
          "job-" + scenario,
        );
      const requests = await Promise.all(
        Array.from({ length: 10 }, () => pay("success")),
      );
      assert.ok(
        requests.every(
          (x) => x.code === 201 && x.data.id === requests[0].data.id,
        ),
      );
      const id = requests[0].data.id;
      assert.equal((await reverse(id, "blocked")).code, 404);
      for (const mode of ["missing", "mismatch", "failure", "lost"])
        assert.equal((await pay(mode)).code, 201);
      assert.equal(await balance("shop"), "5000");
      const workers = await Promise.all([dispatch(db), dispatch(db)]);
      assert.ok(workers.includes(5));
      assert.equal(await dispatch(db), 0);
      assert.equal(await balance("shop"), "6000");
      const payouts = (await call("payouts")).data;
      assert.equal(payouts.filter((p: any) => p.state === "SETTLED").length, 3);
      assert.equal(payouts.filter((p: any) => p.state === "FAILED").length, 1);
      const lost = payouts.find((p: any) => p.state === "PENDING");
      assert.equal(lost.scenario, "lost");
      const report = (await call("reconciliation", "POST", {})).data;
      assert.equal(report.checked, 5);
      assert.deepEqual(report.discrepancies.map((x: any) => x.reason).sort(), [
        "AMOUNT_MISMATCH",
        "MISSING_PROVIDER",
        "STATE_MISMATCH",
      ]);
      const event = async (
        eventId: string,
        state: string,
        payoutId: string,
        valid = true,
        paise = "1000",
      ) => {
        const payload = JSON.stringify({ id: payoutId, eventId, state, paise });
        const r = await fetch(url + "provider/events", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + keys.admin,
            "content-type": "application/json",
            "x-signature": sign(valid ? payload : "wrong", providerKey),
          },
          body: JSON.stringify({ payload }),
        });
        return { code: r.status, result: ((await r.json()) as any).result };
      };
      assert.equal((await event(id, "SETTLED", id)).result, "duplicate");
      assert.equal(
        (await event(randomUUID(), "PENDING", id)).result,
        "ignored",
      );
      assert.equal((await event(randomUUID(), "FAILED", id)).result, "ignored");
      assert.equal(
        (await event(randomUUID(), "FAILED", lost.id, false)).code,
        401,
      );
      assert.equal(
        (await event(randomUUID(), "SETTLED", lost.id, true, "30")).code,
        409,
      );
      assert.equal(
        (await event(randomUUID(), "SETTLED", lost.id)).result,
        "applied",
      );
      assert.equal(
        (await db.query("SELECT * FROM balances WHERE id='@pending'")).rows[0]
          .balancePaise,
        "0",
      );
      await db.query("INSERT INTO provider_report VALUES($1,100,'SETTLED')", [
        randomUUID(),
      ]);
      const daily = await reconcile(db, true);
      assert.ok(
        daily.discrepancies.some((x: any) => x.reason === "MISSING_INTERNAL"),
      );
      assert.equal(await reconcile(db, true), null);
      assert.equal((await call("reconciliation")).data.length, 2);
      assert.equal(
        (
          await db.query(
            "SELECT * FROM journal WHERE request_key LIKE 'finish:%'",
          )
        ).rowCount,
        5,
      );
    },
  );
  await t.test(
    "flagging never posts, approval is atomic, rejection final and fallback safe",
    async () => {
      await open("big", 12000000);
      const input = {
        senderId: "big",
        receiverId: "shop",
        amountPaise: 6000000,
        currency: "INR",
        newDevice: true,
      };
      const pay = (k: string) =>
        call("transfers", "POST", input, k, keys.operator);
      const hold = (await pay("flag")).data;
      assert.equal(hold.status, "REVIEW");
      assert.deepEqual((await pay("flag")).data, hold);
      assert.equal(await balance("big"), "12000000");
      const queue = (await call("risk")).data;
      assert.ok(
        queue.find((r: any) => r.id === hold.id).assessment.reasons.length >= 2,
      );
      const decide = (id: string, decision: string, token = keys.reviewer) =>
        call("risk/" + id + "/decision", "POST", { decision }, "", token);
      assert.equal((await decide(hold.id, "approve", keys.operator)).code, 403);
      const accepted = await Promise.all(
        Array.from({ length: 10 }, () => decide(hold.id, "approve")),
      );
      assert.ok(
        accepted.every(
          (r) => r.code === 201 && r.data.id === accepted[0].data.id,
        ),
      );
      assert.equal(await balance("big"), "6000000");
      assert.deepEqual((await pay("flag")).data, accepted[0].data);
      const second = (await pay("flag2")).data;
      assert.equal((await decide(second.id, "reject")).data.status, "REJECTED");
      assert.equal((await decide(second.id, "approve")).code, 409);
      assert.equal(await balance("big"), "6000000");
      assert.equal(score({ ...input, velocity: 0 }, false).review, true);
      const third = (await pay("flag3")).data;
      await send("small", 1000, "big", "a");
      assert.equal((await decide(third.id, "approve")).code, 422);
      assert.equal((await pay("flag3")).data.status, "REVIEW");
    },
  );
  await t.test(
    "disconnect client after commit, then replay the original request",
    async () => {
      await open("disconnect", 10000);
      const payload = {
        senderId: "disconnect",
        receiverId: "bob-test",
        currency: "INR",
        amountPaise: 2500,
      };
      await open("bob-test", 0);
      let committed = "";
      const proxy = createServer(async (req, res) => {
        req.resume();
        const response = await call(
          "transfers",
          "POST",
          payload,
          "network-loss",
        );
        committed = response.data.id;
        res.destroy();
      });
      await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
      try {
        const address = proxy.address();
        assert.ok(address && typeof address === "object");
        await assert.rejects(
          fetch("http://127.0.0.1:" + address.port, { method: "POST" }),
          /fetch failed/,
        );
        assert.ok(committed);
        assert.equal(
          (await call("transfers", "POST", payload, "network-loss")).data.id,
          committed,
        );
        assert.equal(await balance("disconnect"), "7500");
        assert.equal(await balance("bob-test"), "2500");
      } finally {
        proxy.close();
      }
    },
  );
});
