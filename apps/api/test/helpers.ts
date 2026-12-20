import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import request from "supertest";
import type { App } from "supertest/types.js";
import { createApp } from "../src/app.js";
import { loadConfig, type Config } from "../src/config.js";
import { Database, createInMemoryDatabase, createPostgresDatabase } from "../src/db/database.js";
import { runMigrations } from "../src/db/migrate.js";
import type { PaymentGateway, StkPushRequest, StkPushResult } from "../src/mpesa/daraja.js";

export class FakeGateway implements PaymentGateway {
  requests: StkPushRequest[] = [];
  fail = false;
  private n = 0;

  async stkPush(req: StkPushRequest): Promise<StkPushResult> {
    this.requests.push(req);
    if (this.fail) throw new Error("network down");
    this.n += 1;
    return { checkoutRequestId: `ws_CO_TEST_${this.n}`, merchantRequestId: `MR_${this.n}` };
  }
}

export interface Harness {
  app: INestApplication;
  http: App;
  db: Database;
  gateway: FakeGateway;
  config: Config;
  close: () => Promise<void>;
}

/**
 * A fresh API on a fresh database. Uses in-memory Postgres (PGlite) by
 * default; set TEST_DATABASE_URL to a disposable Postgres superuser URL to run
 * the same tests against a real server, as CI does.
 */
export async function startApp(env: Record<string, string> = {}, opts: { gateway?: boolean } = {}): Promise<Harness> {
  const config = loadConfig({
    NODE_ENV: "test",
    JWT_SECRET: "test-secret-that-is-at-least-32-characters-long",
    MPESA_CALLBACK_BASE_URL: "https://pos.example.test",
    ...env,
  });
  const db = await freshDatabase();
  const gateway = new FakeGateway();
  const app = await createApp({ config, database: db, gateway: opts.gateway === false ? null : gateway });
  await app.init();
  return {
    app,
    http: app.getHttpServer() as App,
    db,
    gateway,
    config,
    close: async () => {
      await app.close();
      await db.close();
    },
  };
}

async function freshDatabase(): Promise<Database> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return createInMemoryDatabase();
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  try {
    await admin.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await runMigrations((text) => admin.query(text));
  } finally {
    await admin.end();
  }
  return createPostgresDatabase(url, { setRole: "duka_app" });
}

export const PASSWORD = "correct-horse-42";

export interface Shop {
  token: string;
  refreshToken: string;
  businessId: string;
  userId: string;
}

let counter = 0;
export async function registerShop(h: Harness, name = "Mama Mboga Stores"): Promise<Shop> {
  counter += 1;
  const res = await request(h.http)
    .post("/v1/auth/register")
    .send({ businessName: name, name: "Owner", email: `owner${counter}-${Date.now()}@example.com`, password: PASSWORD })
    .expect(201);
  return {
    token: res.body.accessToken,
    refreshToken: res.body.refreshToken,
    businessId: res.body.user.businessId,
    userId: res.body.user.id,
  };
}

export async function addStaff(h: Harness, owner: Shop, role: "manager" | "cashier"): Promise<Shop> {
  counter += 1;
  const email = `${role}${counter}-${Date.now()}@example.com`;
  await request(h.http)
    .post("/v1/users")
    .set("Authorization", `Bearer ${owner.token}`)
    .send({ name: `A ${role}`, email, password: PASSWORD, role })
    .expect(201);
  const res = await request(h.http).post("/v1/auth/login").send({ email, password: PASSWORD }).expect(200);
  return {
    token: res.body.accessToken,
    refreshToken: res.body.refreshToken,
    businessId: res.body.user.businessId,
    userId: res.body.user.id,
  };
}

export async function addProduct(
  h: Harness,
  shop: Shop,
  overrides: Partial<{ sku: string; name: string; priceCents: number; stock: number; lowStockAt: number }> = {},
) {
  counter += 1;
  const res = await request(h.http)
    .post("/v1/products")
    .set("Authorization", `Bearer ${shop.token}`)
    .send({ sku: `SKU-${counter}`, name: `Product ${counter}`, priceCents: 12_000, stock: 10, ...overrides })
    .expect(201);
  return res.body as { id: string; sku: string; name: string; priceCents: number; stock: number };
}

export function as(shop: Shop) {
  return { Authorization: `Bearer ${shop.token}` };
}
