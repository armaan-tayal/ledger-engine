import "reflect-metadata";
import express from "express";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  Module,
  NotFoundException,
  Param,
  Post,
  Put,
  UnprocessableEntityException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Pool } from "pg";
import { z } from "zod";
import { atomic } from "./db";
import { score } from "./risk";
import { reserve, reconcile, dispatch, receive, providerKey } from "./provider";
import { actor, Allow, protect, Keys } from "./access";
const requestKey = (header: string) =>
  (actor() === "operator" ? "demo" : actor()) +
  ":" +
  parse(z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/), header);
const user = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
const amount = z.number().int().positive().safe();
function parse<T>(schema: z.ZodType<T>, data: unknown) {
  const result = schema.safeParse(data);
  if (!result.success)
    throw new BadRequestException("Invalid or missing fields");
  return result.data;
}
async function lockFunds(
  c: import("pg").PoolClient,
  senderId: string,
  receiverId: string,
  amountPaise: number | string,
) {
  const locked = await c.query(
    "SELECT id FROM accounts WHERE id IN ($1,$2) ORDER BY id FOR UPDATE",
    [senderId, receiverId],
  );
  if (locked.rowCount !== 2) throw new NotFoundException("Unknown wallet");
  // Separate statement so this snapshot sees the preceding lock holder's commit.
  const balance = (
    await c.query('SELECT "balancePaise" FROM balances WHERE id=$1', [senderId])
  ).rows[0];
  if (BigInt(balance.balancePaise) < BigInt(amountPaise))
    throw new UnprocessableEntityException("Insufficient funds");
}
export async function appFor(
  db: Pool,
  keys: Keys,
  isolation?: express.RequestHandler,
) {
  @Controller("api/v1")
  class Api {
    @Allow("operator", "reviewer", "auditor")
    @Get("me")
    me() {
      return { role: actor() };
    }
    @Allow("auditor")
    @Get("audit")
    async audit() {
      return (
        await db.query(`SELECT * FROM (
        SELECT actor,event AS action,journal_id::text AS subject,recorded_at FROM posting_audit
        UNION ALL SELECT actor,action,subject,recorded_at FROM operator_events
      ) events ORDER BY recorded_at DESC,subject LIMIT 200`)
      ).rows;
    }
    @Allow("operator")
    @Put("accounts/:id")
    async open(@Param("id") name: string, @Body() body: unknown) {
      const id = parse(user, name);
      const { openingPaise } = parse(
        z.strictObject({ openingPaise: amount.or(z.literal(0)) }),
        body,
      );
      return atomic(db, async (c) => {
        const inserted = await c.query(
          "INSERT INTO accounts VALUES ($1) ON CONFLICT DO NOTHING",
          [id],
        );
        await c.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE", [id]);
        const key = "open:" + id;
        const prior = await c.query(
          "SELECT paise FROM journal WHERE request_key=$1",
          [key],
        );
        if (
          !inserted.rowCount &&
          (prior.rows[0]?.paise ?? "0") !== String(openingPaise)
        )
          throw new ConflictException("Different opening amount");
        if (inserted.rowCount && openingPaise) {
          // Only a newly created wallet may receive demo funding.
          await c.query(
            "INSERT INTO journal(request_key,debit,credit,paise) VALUES($1,'@funding',$2,$3)",
            [key, id, openingPaise],
          );
        }
        return { id, openingPaise };
      });
    }
    @Allow("operator", "reviewer", "auditor")
    @Get("accounts/:id")
    async get(@Param("id") id: string) {
      const result = await db.query("SELECT * FROM balances WHERE id=$1", [
        parse(user, id),
      ]);
      if (!result.rowCount) throw new NotFoundException();
      return result.rows[0];
    }
    @Allow("operator", "reviewer", "auditor")
    @Get("transfers/:id")
    async inspect(@Param("id") id: string) {
      const r = await db.query(
        "SELECT account,side,paise FROM entries WHERE id=$1 ORDER BY side DESC",
        [parse(z.uuid(), id)],
      );
      if (!r.rowCount) throw new NotFoundException();
      return r.rows;
    }
    @Allow("operator", "reviewer", "auditor")
    @Get("transfers/:id/status")
    async status(@Param("id") id: string) {
      const { rows } = await db.query(
        "SELECT * FROM transfer_status WHERE id=$1",
        [parse(z.uuid(), id)],
      );
      if (!rows.length) throw new NotFoundException();
      return rows[0];
    }
    @Allow("operator")
    @Post("transfers/:id/refunds")
    async refund(
      @Param("id") id: string,
      @Headers("idempotency-key") header: string,
      @Body() body: unknown,
    ) {
      const { amountPaise } = parse(
        z.strictObject({ amountPaise: amount }),
        body,
      );
      return this.adjust(
        requestKey(header),
        parse(z.uuid(), id).toLowerCase(),
        amountPaise,
      );
    }
    @Allow("reviewer")
    @Post("transfers/:id/reversal")
    async reverse(
      @Param("id") id: string,
      @Headers("idempotency-key") header: string,
      @Body() body: unknown,
    ) {
      parse(z.strictObject({}), body ?? {});
      return this.adjust(requestKey(header), parse(z.uuid(), id).toLowerCase());
    }
    private adjust(key: string, id: string, requested?: number) {
      const reversal = requested === undefined;
      return atomic(db, async (c) => {
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          key,
        ]);
        if (
          (
            await c.query("SELECT 1 FROM assessments WHERE request_key=$1", [
              key,
            ])
          ).rowCount
        )
          throw new ConflictException("Key reused");
        const prior = (
          await c.query("SELECT * FROM journal WHERE request_key=$1", [key])
        ).rows[0];
        if (prior) {
          if (
            prior.original_id !== id ||
            prior.reversal !== reversal ||
            (!reversal && prior.paise !== String(requested))
          )
            throw new ConflictException("Key reused with different payload");
          return { id: prior.id, status: "POSTED" };
        }
        // Parent first, then sorted wallet locks. Read totals only after waiting.
        const original = (
          await c.query(
            "SELECT * FROM journal WHERE id=$1 AND original_id IS NULL AND debit NOT LIKE '@%' AND credit NOT LIKE '@%' FOR NO KEY UPDATE",
            [id],
          )
        ).rows[0];
        if (!original)
          throw new NotFoundException("Original transfer not found");
        const paise = reversal ? original.paise : String(requested);
        const { rows } = await c.query(
          "SELECT coalesce(sum(paise),0) AS returned FROM journal WHERE original_id=$1",
          [id],
        );
        if (BigInt(rows[0].returned) + BigInt(paise) > BigInt(original.paise))
          throw new ConflictException("Exceeds refundable total");
        await lockFunds(c, original.credit, original.debit, paise);
        const posted = await c.query(
          "INSERT INTO journal(request_key,debit,credit,paise,original_id,reversal) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
          [key, original.credit, original.debit, paise, id, reversal],
        );
        return { id: posted.rows[0].id, status: "POSTED" };
      });
    }
    @Allow("operator")
    @Post("transfers")
    async send(
      @Headers("idempotency-key") header: string,
      @Body() body: unknown,
    ) {
      const key = requestKey(header);
      const { senderId, receiverId, amountPaise, newDevice } = parse(
        z.strictObject({
          senderId: user,
          receiverId: user,
          amountPaise: amount,
          currency: z.literal("INR"),
          newDevice: z.boolean().default(false),
        }),
        body,
      );
      if (senderId === receiverId) throw new BadRequestException("Same wallet");
      return atomic(db, async (c) => {
        // Serialize retries before checking funds. A committed journal row is also the receipt.
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          key,
        ]);
        const existing = (
          await c.query("SELECT * FROM assessments WHERE request_key=$1", [key])
        ).rows[0];
        if (existing) {
          if (
            existing.sender !== senderId ||
            existing.receiver !== receiverId ||
            existing.paise !== String(amountPaise) ||
            existing.assessment.features.newDevice !== newDevice
          )
            throw new ConflictException("Key reused");
          return {
            id: existing.posting ?? existing.id,
            status: existing.state,
          };
        }
        const prior = (
          await c.query("SELECT * FROM journal WHERE request_key=$1", [key])
        ).rows[0];
        if (prior) {
          if (
            prior.original_id !== null ||
            prior.debit !== senderId ||
            prior.credit !== receiverId ||
            prior.paise !== String(amountPaise)
          )
            throw new ConflictException("Key reused with different payload");
          return { id: prior.id, status: "POSTED" };
        }
        await lockFunds(c, senderId, receiverId, amountPaise);
        const recent = await c.query(
          "SELECT count(*)::int AS n FROM journal WHERE debit=$1 AND posted_at>now()-interval '5 minutes' AND original_id IS NULL",
          [senderId],
        );
        const assessment = score(
          { amountPaise, newDevice, velocity: recent.rows[0].n },
          process.env.LEDGER_DISABLE_ML !== "1",
        );
        const values = [key, senderId, receiverId, amountPaise, assessment];
        if (assessment.review) {
          const hold = await c.query(
            "INSERT INTO assessments(request_key,sender,receiver,paise,assessment,state) VALUES($1,$2,$3,$4,$5,'REVIEW') RETURNING id",
            values,
          );
          const id = hold.rows[0].id;
          await c.query(
            "INSERT INTO operator_events(actor,action,subject) VALUES($1,'FLAGGED',$2)",
            [actor(), id],
          );
          return { id, status: "REVIEW" };
        }
        const posted = await c.query(
          "INSERT INTO journal(request_key,debit,credit,paise) VALUES ($1,$2,$3,$4) RETURNING id",
          [key, senderId, receiverId, amountPaise],
        );
        await c.query(
          "INSERT INTO assessments(request_key,sender,receiver,paise,assessment,state,posting) VALUES($1,$2,$3,$4,$5,'POSTED',$6)",
          [...values, posted.rows[0].id],
        );
        return { id: posted.rows[0].id, status: "POSTED" };
      });
    }
  }
  @Controller("api/v1")
  class Operations {
    @Allow("auditor", "reviewer", "operator")
    @Get("overview")
    async overview() {
      const { rows } = await db.query(`SELECT now() AS fetched,
        (SELECT max(posted_at) FROM journal) AS latest,
        (SELECT count(*) FROM journal) AS postings,
        (SELECT coalesce(sum(delta),0) FROM entries) AS difference,
        (SELECT count(*) FROM assessments WHERE state='REVIEW') AS reviews,
        (SELECT coalesce(sum("amountPaise"),0) FROM transfer_status) AS volume,
        (SELECT count(*) FROM payouts WHERE state='PENDING') AS pending,
        (SELECT json_agg(b ORDER BY b.id) FROM balances b WHERE id NOT LIKE '@%') AS wallets,
        (SELECT json_agg(t ORDER BY t.posted_at DESC) FROM
         (SELECT j.id,j.debit,j.credit,j.paise::text,j.posted_at, a.event,
          coalesce(s.status,'POSTED') AS status FROM journal j JOIN posting_audit a ON a.journal_id=j.id
          LEFT JOIN transfer_status s ON s.id=j.id ORDER BY j.posted_at DESC LIMIT 200) t) AS history`);
      return rows[0];
    }
    @Allow("auditor", "reviewer", "operator")
    @Get("risk")
    async risk() {
      return (
        await db.query(
          "SELECT id,sender,receiver,paise,assessment,state,posting,created_at,reviewer FROM assessments ORDER BY (state='REVIEW') DESC,(assessment->>'score')::int DESC,created_at DESC LIMIT 200",
        )
      ).rows;
    }
    @Allow("reviewer")
    @Post("risk/:id/decision")
    decide(@Param("id") raw: string, @Body() body: unknown) {
      const id = parse(z.uuid(), raw);
      const { decision } = parse(
        z.strictObject({ decision: z.enum(["approve", "reject"]) }),
        body,
      );
      const state = decision === "approve" ? "POSTED" : "REJECTED";
      return atomic(db, async (c) => {
        const item = (
          await c.query("SELECT * FROM assessments WHERE id=$1 FOR UPDATE", [
            id,
          ])
        ).rows[0];
        if (!item || !item.assessment.review) throw new NotFoundException();
        if (item.state === state)
          return { id: item.posting ?? id, status: state };
        if (item.state !== "REVIEW")
          throw new ConflictException("Already decided");
        let posting = null;
        if (decision === "approve") {
          await lockFunds(c, item.sender, item.receiver, item.paise);
          posting = (
            await c.query(
              "INSERT INTO journal(request_key,debit,credit,paise) VALUES($1,$2,$3,$4) RETURNING id",
              [item.request_key, item.sender, item.receiver, item.paise],
            )
          ).rows[0].id;
        }
        await c.query(
          "UPDATE assessments SET state=$2,posting=$3,reviewer=$4,decision_at=clock_timestamp() WHERE id=$1",
          [id, state, posting, actor()],
        );
        await c.query(
          "INSERT INTO operator_events(actor,action,subject) VALUES($1,$2,$3)",
          [actor(), decision === "approve" ? "APPROVED" : "REJECTED", id],
        );
        return { id: posting ?? id, status: state };
      });
    }
    @Allow("operator")
    @Post("payouts")
    payout(@Body() body: unknown, @Headers("idempotency-key") header: string) {
      const input = parse(
        z.strictObject({
          wallet: user,
          destination: user,
          amountPaise: amount,
          scenario: z
            .enum(["success", "failure", "missing", "mismatch", "lost"])
            .default("success"),
        }),
        body,
      );
      return reserve(db, requestKey(header), input, lockFunds);
    }
    @Allow("operator", "reviewer", "auditor")
    @Get("payouts")
    async payouts() {
      return (
        await db.query(
          "SELECT * FROM payout_summary ORDER BY posted_at DESC LIMIT 200",
        )
      ).rows;
    }
    @Allow("operator")
    @Post("provider/dispatch")
    async run() {
      return { processed: await dispatch(db) };
    }
    @Allow()
    @Post("provider/events")
    event(@Body() body: unknown, @Headers("x-signature") signature: string) {
      return receive(
        db,
        parse(z.strictObject({ payload: z.string().max(2048) }), body).payload,
        signature,
        providerKey,
      );
    }
    @Allow("auditor")
    @Post("reconciliation")
    reconcileNow() {
      return reconcile(db);
    }
    @Allow("auditor", "reviewer")
    @Get("reconciliation")
    async runs() {
      return (
        await db.query(
          "SELECT * FROM reconciliations ORDER BY ran_at DESC LIMIT 30",
        )
      ).rows;
    }
  }
  @Module({ controllers: [Api, Operations] })
  class App {}
  const app = await NestFactory.create(App, { logger: false });
  if (isolation) app.use(isolation);
  protect(app, db, keys, !!isolation);
  app.use(express.static("dist/web"));
  return app;
}
