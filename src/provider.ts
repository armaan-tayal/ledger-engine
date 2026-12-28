import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
  NotFoundException,
} from "@nestjs/common";
import {
  randomUUID,
  randomBytes,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import { Pool, PoolClient } from "pg";
import { z } from "zod";
import { atomic } from "./db";
import { actor } from "./access";

// Ephemeral, process-local simulator. Re-sign persisted messages on each delivery.
export const providerKey = randomBytes(32);
export function sign(payload: string, key: Buffer) {
  return createHmac("sha256", key).update(payload).digest("hex");
}
type Input = {
  wallet: string;
  destination: string;
  amountPaise: number;
  scenario: string;
};
export function reserve(
  db: Pool,
  key: string,
  input: Input,
  lockFunds: (c: PoolClient, a: string, b: string, n: number) => Promise<void>,
) {
  return atomic(db, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      key,
    ]);
    if (
      (await c.query("SELECT 1 FROM assessments WHERE request_key=$1", [key]))
        .rowCount
    )
      throw new ConflictException("Key reused");
    const existing = (
      await c.query(
        "SELECT j.id,j.debit,j.paise,p.destination,p.scenario FROM journal j LEFT JOIN payouts p ON p.id=j.id WHERE request_key=$1",
        [key],
      )
    ).rows[0];
    if (existing) {
      if (
        existing.debit !== input.wallet ||
        existing.paise !== String(input.amountPaise) ||
        existing.destination !== input.destination ||
        existing.scenario !== input.scenario
      )
        throw new ConflictException("Key reused");
      return { id: existing.id };
    }
    await lockFunds(c, input.wallet, "@pending", input.amountPaise);
    const { id } = (
      await c.query(
        "INSERT INTO journal(request_key,debit,credit,paise) VALUES($1,$2,'@pending',$3) RETURNING id",
        [key, input.wallet, input.amountPaise],
      )
    ).rows[0];
    await c.query(
      "INSERT INTO payouts(id,destination,scenario) VALUES($1,$2,$3)",
      [id, input.destination, input.scenario],
    );
    await c.query("INSERT INTO payout_outbox(id) VALUES($1)", [id]);
    return { id };
  });
}
const shape = z.strictObject({
  eventId: z.uuid(),
  id: z.uuid(),
  state: z.enum(["PENDING", "SETTLED", "FAILED"]),
  paise: z.string().regex(/^[1-9][0-9]*$/),
});
export async function receive(
  db: Pool,
  payload: string,
  signature: string,
  key: Buffer,
) {
  if (
    !signature ||
    !/^[a-f0-9]{64}$/.test(signature) ||
    !timingSafeEqual(
      Buffer.from(signature, "hex"),
      Buffer.from(sign(payload, key), "hex"),
    )
  )
    throw new UnauthorizedException();
  let event: z.infer<typeof shape>;
  try {
    event = shape.parse(JSON.parse(payload));
  } catch {
    throw new BadRequestException("Invalid provider message");
  }
  return atomic(db, async (c) => {
    await c.query("SELECT set_config('ledger.actor','provider',true)");
    const p = (
      await c.query("SELECT * FROM payout_summary WHERE id=$1 FOR UPDATE", [
        event.id,
      ])
    ).rows[0];
    if (!p) throw new NotFoundException();
    if (event.paise !== p.paise)
      throw new ConflictException("Provider amount mismatch");
    const saved = await c.query(
      "INSERT INTO provider_events(event_id,payout_id,state) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [event.eventId, event.id, event.state],
    );
    if (!saved.rowCount) return { result: "duplicate" };
    if (p.state !== "PENDING" || event.state === "PENDING")
      return { result: "ignored" };
    const dest = event.state === "SETTLED" ? "@external" : p.wallet;
    await c.query(
      "SELECT id FROM accounts WHERE id IN ('@pending',$1) ORDER BY id FOR UPDATE",
      [dest],
    );
    const final = (
      await c.query(
        "INSERT INTO journal(request_key,debit,credit,paise) VALUES($1,'@pending',$2,$3) RETURNING id",
        ["finish:" + p.id, dest, p.paise],
      )
    ).rows[0];
    await c.query("UPDATE payouts SET final_entry=$1,state=$2 WHERE id=$3", [
      final.id,
      event.state,
      p.id,
    ]);
    return { result: "applied" };
  });
}
// Provider report commits independently before callback. A crash leaves the outbox
// eligible for redelivery; journal and webhook IDs prevent a second settlement.
export async function dispatch(db: Pool) {
  const jobs = (
    await db.query(
      "SELECT p.* FROM payout_summary p JOIN payout_outbox o USING(id) WHERE sent_at IS NULL ORDER BY posted_at LIMIT 25",
    )
  ).rows;
  for (const p of jobs) {
    const state = p.scenario === "failure" ? "FAILED" : "SETTLED";
    if (p.scenario !== "missing")
      await db.query(
        "INSERT INTO provider_report VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [
          p.id,
          String(BigInt(p.paise) + (p.scenario === "mismatch" ? 1n : 0n)),
          state,
        ],
      );
    if (p.scenario !== "lost") {
      const payload = JSON.stringify({
        id: p.id,
        eventId: p.id,
        state,
        paise: p.paise,
      });
      await receive(db, payload, sign(payload, providerKey), providerKey);
    }
    await db.query(
      "UPDATE payout_outbox SET sent_at=now() WHERE id=$1 AND sent_at IS NULL",
      [p.id],
    );
  }
  return jobs.length;
}
export function reconcile(db: Pool, daily = false) {
  return atomic(db, async (c) => {
    const day = daily ? new Date().toISOString().slice(0, 10) : null;
    if (
      day &&
      (
        await c.query("SELECT 1 FROM reconciliations WHERE daily_date=$1", [
          day,
        ])
      ).rowCount
    )
      return null;
    const run = (
      await c.query(
        `WITH comparison AS (
 SELECT coalesce(p.id,r.id) AS id,p.paise::text AS internal,r.paise::text AS external,
 p.state AS ledger_state,r.state AS provider_state,
 CASE WHEN p.id IS NULL THEN 'MISSING_INTERNAL'
 WHEN r.id IS NULL THEN 'MISSING_PROVIDER'
 WHEN p.paise<>r.paise THEN 'AMOUNT_MISMATCH'
 WHEN p.state<>r.state THEN 'STATE_MISMATCH' END AS reason
 FROM payout_summary p FULL JOIN provider_report r USING(id)
 WHERE p.id IS NULL OR EXISTS (SELECT 1 FROM payout_outbox o WHERE o.id=p.id AND sent_at IS NOT NULL))
 INSERT INTO reconciliations(daily_date,checked,discrepancies)
 SELECT $1,count(*),coalesce(jsonb_agg(comparison) FILTER(WHERE reason IS NOT NULL),'[]')
 FROM comparison ON CONFLICT DO NOTHING RETURNING *`,
        [day],
      )
    ).rows[0];
    if (run)
      await c.query(
        "INSERT INTO operator_events(actor,action,subject) VALUES($1,'RECONCILED',$2)",
        [actor() ?? "scheduler", run.id],
      );
    return run ?? null;
  });
}
export function startWorker(db: Pool) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await dispatch(db);
      await reconcile(db, true);
    } catch (e) {
      console.error(
        "Provider worker failed",
        e instanceof Error ? e.message : "unknown",
      );
    } finally {
      busy = false;
    }
  };
  void tick();
  return setInterval(tick, 5000);
}
