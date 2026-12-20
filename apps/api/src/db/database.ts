import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import pg from "pg";
import { runMigrations } from "./migrate.js";
import { schema } from "./schema.js";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Wraps the connection and makes tenant scoping the only way in: every
 * query runs inside a transaction that has declared which business it acts
 * for, and the database's row-level security policies do the filtering.
 */
export class Database {
  constructor(
    private readonly db: Db,
    private readonly closeFn: () => Promise<void>,
  ) {}

  /** Runs `fn` with row-level security scoped to one business. */
  withTenant<T>(businessId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.business_id', ${businessId}, true)`);
      return fn(tx);
    });
  }

  /**
   * Runs `fn` where only the user with this e-mail is visible, for sign-in
   * before the business is known. Call `scopeTo` inside to switch to that
   * user's business before writing.
   */
  withAuthEmail<T>(email: string, fn: (tx: Tx, scopeTo: (businessId: string) => Promise<void>) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.auth_email', ${email}, true)`);
      const scopeTo = async (businessId: string) => {
        await tx.execute(sql`select set_config('app.business_id', ${businessId}, true)`);
      };
      return fn(tx, scopeTo);
    });
  }

  async ping(): Promise<boolean> {
    await this.db.execute(sql`select 1`);
    return true;
  }

  close(): Promise<void> {
    return this.closeFn();
  }
}

/**
 * Production: a pooled connection. Connect as a login role that is a member
 * of duka_app. Pass `setRole` only when the login role is more privileged
 * (as in CI), so every pooled connection drops to duka_app first.
 */
export function createPostgresDatabase(connectionString: string, opts: { setRole?: string } = {}): Database {
  const pool = new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
  if (opts.setRole) {
    const role = opts.setRole;
    if (!/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error(`Invalid role name ${role}`);
    pool.on("connect", (client) => {
      void client.query(`SET ROLE ${role}`);
    });
  }
  return new Database(drizzlePg(pool, { schema }) as unknown as Db, () => pool.end());
}

/**
 * Tests and local demos: real Postgres compiled to WebAssembly, in memory.
 * Migrations run as the superuser, then the session drops to duka_app so
 * row-level security applies exactly as it does in production.
 */
export async function createInMemoryDatabase(): Promise<Database> {
  const client = new PGlite();
  await runMigrations(async (text) => {
    await client.exec(text);
  });
  await client.exec("SET ROLE duka_app");
  return new Database(drizzlePglite(client, { schema }) as unknown as Db, () => client.close());
}
