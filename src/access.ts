import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import {
  SetMetadata,
  ForbiddenException,
  UnauthorizedException,
  type INestApplication,
} from "@nestjs/common";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";

export const roles = ["operator", "reviewer", "auditor", "admin"] as const;
type Role = (typeof roles)[number];
export type Keys = Record<Role, string>;
export function issueKeys(): Keys {
  return Object.fromEntries(
    roles.map((role) => [role, randomBytes(32).toString("hex")]),
  ) as Keys;
}
const context = new AsyncLocalStorage<Role>();
export const actor = () => context.getStore();
const permissions = Symbol("permissions");
export const Allow = (...allowed: Role[]) => SetMetadata(permissions, allowed);
export function protect(app: INestApplication, db: Pool, keys: Keys) {
  app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
    res.setHeader("Cache-Control", "no-store");
    const identity = roles.find(
      (role) => req.headers.authorization === "Bearer " + keys[role],
    );
    if (!identity) return next();
    context.run(identity, next);
  });
  app.useGlobalGuards({
    async canActivate(ctx) {
      const who = actor();
      if (!who) throw new UnauthorizedException();
      const allowed: Role[] | undefined = Reflect.getMetadata(
        permissions,
        ctx.getHandler(),
      );
      if (allowed && (who === "admin" || allowed.includes(who))) return true;
      await db.query(
        "INSERT INTO operator_events(actor,action,subject) VALUES ($1,'DENIED',$2)",
        [who, ctx.getHandler().name],
      );
      throw new ForbiddenException();
    },
  });
}
