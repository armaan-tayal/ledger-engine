import { PGlite } from "@electric-sql/pglite";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import type { RequestHandler } from "express";
import { appFor } from "./api";
import { issueKeys } from "./access";
import { score } from "./risk";

const ddl = readFileSync("schema.sql", "utf8");
type Space = {
  schema: string;
  expires: number;
  left: number;
  visitor: string;
  window: number;
  burst: number;
};
export async function recruiterApp() {
  const engine = new PGlite({ parsers: { 20: String, 1700: String } });
  await engine.waitReady;
  const scope = new AsyncLocalStorage<Space>();
  const spaces = new Map<string, Space>();
  // PGlite has one connection. Hold it across an entire transaction, not one statement.
  let tail = Promise.resolve();
  async function acquire() {
    let unlock!: () => void;
    const previous = tail;
    tail = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    await previous;
    return unlock;
  }
  async function connect() {
    const space = scope.getStore();
    if (!space) throw Error("Missing demo context");
    const release = await acquire();
    try {
      await engine.exec("SET search_path TO " + space.schema);
      return {
        release,
        query: async (sql: string, args: unknown[] = []) => {
          const r = await engine.query(sql, args);
          return { rows: r.rows, rowCount: r.rows.length || r.affectedRows };
        },
      };
    } catch (e) {
      release();
      throw e;
    }
  }
  const db = {
    connect,
    async query(sql: string, args: unknown[] = []) {
      const client = await connect();
      try {
        return await client.query(sql, args);
      } finally {
        client.release();
      }
    },
  } as unknown as Pool;
  async function clean() {
    for (const [id, s] of spaces) {
      if (s.expires > Date.now()) continue;
      spaces.delete(id);
      const release = await acquire();
      try {
        await engine.exec("DROP SCHEMA IF EXISTS " + s.schema + " CASCADE");
      } finally {
        release();
      }
    }
  }
  const sweep = setInterval(
    () => void clean().catch(() => console.warn("Demo cleanup deferred")),
    60000,
  );
  sweep.unref();
  let bucket = Date.now(),
    starts = 0,
    inflight = 0;
  const isolation: RequestHandler = async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const visitor = req.get("X-Visitor-Id") || "";
    if (req.path === "/api/v1/health" && req.method === "GET") {
      res.json({ ready: true });
      return;
    }
    if (!req.path.startsWith("/api/v1/")) {
      res.sendStatus(404);
      return;
    }
    if (req.method === "POST" && req.path === "/api/v1/session") {
      if (Date.now() - bucket >= 60000) {
        bucket = Date.now();
        starts = 0;
      }
      if (++starts > 30 || spaces.size >= 100 || inflight >= 5) {
        res.sendStatus(429);
        return;
      }
      inflight++;
      const id = randomBytes(32).toString("hex");
      const schema = "demo_" + randomBytes(16).toString("hex");
      const release = await acquire();
      try {
        await engine.transaction(async (tx) => {
          await tx.exec(
            "CREATE SCHEMA " +
              schema +
              "; SET LOCAL search_path TO " +
              schema +
              ";" +
              ddl,
          );
          await tx.exec(`
       INSERT INTO accounts SELECT unnest(ARRAY['Aarav','Mira','Dev','Anaya','Isha','Kabir']);
       INSERT INTO journal(request_key,debit,credit,paise)
         SELECT 'seed:'||id,'@funding',id,25000000 FROM accounts WHERE id NOT LIKE '@%';
       INSERT INTO journal(request_key,debit,credit,paise) VALUES
         ('seed:1','Dev','Mira',250000),('seed:2','Kabir','Anaya',420000),('seed:3','Isha','Aarav',1250000);
      `);
          const assessment = score({
            amountPaise: 6500000,
            newDevice: true,
            velocity: 0,
          });
          await tx.query(
            "INSERT INTO assessments(request_key,sender,receiver,paise,assessment,state) VALUES ('seed:review','Isha','Dev',6500000,$1,'REVIEW')",
            [JSON.stringify(assessment)],
          );
        });
        spaces.set(id, {
          schema,
          visitor,
          expires: Date.now() + 1800000,
          left: 1200,
          window: Date.now(),
          burst: 0,
        });
        res.status(201).json({ session: id });
      } catch {
        res.status(503).json({ message: "Unable to prepare demo" });
      } finally {
        inflight--;
        release();
      }
      return;
    }
    const s = spaces.get(req.get("X-Demo-Session") || "");
    if (!s || s.visitor !== visitor || s.expires <= Date.now()) {
      res
        .status(401)
        .json({ message: "Demo expired. Reload to open fresh wallets." });
      return;
    }
    if (Date.now() - s.window > 60000) {
      s.window = Date.now();
      s.burst = 0;
    }
    if (++s.burst > 300 || --s.left < 0) {
      res
        .status(429)
        .json({ message: "Demo limit reached. Please pause or reload." });
      return;
    }
    scope.run(s, next);
  };
  const app = await appFor(db, issueKeys(), isolation);
  return {
    app,
    async close() {
      clearInterval(sweep);
      await app.close();
      await engine.close();
    },
  };
}
if (require.main === module)
  recruiterApp().then(({ app }) =>
    app.listen(Number(process.env.PORT || 5055), "0.0.0.0"),
  );
