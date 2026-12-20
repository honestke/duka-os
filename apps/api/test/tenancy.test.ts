import { sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLog, products } from "../src/db/schema.js";
import { addProduct, as, registerShop, startApp, type Harness, type Shop } from "./helpers.js";

let h: Harness;
let a: Shop;
let b: Shop;
let aProduct: { id: string };
let aSaleId: string;

beforeAll(async () => {
  h = await startApp();
  a = await registerShop(h, "Shop A");
  b = await registerShop(h, "Shop B");
  aProduct = await addProduct(h, a, { name: "A's secret item" });
  const sale = await request(h.http)
    .post("/v1/sales")
    .set(as(a))
    .send({ items: [{ productId: aProduct.id, quantity: 1 }], paymentMethod: "cash" })
    .expect(201);
  aSaleId = sale.body.id;
});
afterAll(() => h.close());

describe("one shop never sees another's data", () => {
  it("through the product list", async () => {
    const res = await request(h.http).get("/v1/products").set(as(b)).expect(200);
    expect(res.body).toEqual([]);
  });

  it("through a direct product id", async () => {
    await request(h.http).patch(`/v1/products/${aProduct.id}`).set(as(b)).send({ name: "hacked" }).expect(404);
    await request(h.http)
      .post(`/v1/products/${aProduct.id}/stock-adjustments`)
      .set(as(b))
      .send({ delta: -1, reason: "other" })
      .expect(404);
  });

  it("through a direct sale id", async () => {
    await request(h.http).get(`/v1/sales/${aSaleId}`).set(as(b)).expect(404);
  });

  it("when selling another shop's product", async () => {
    await request(h.http)
      .post("/v1/sales")
      .set(as(b))
      .send({ items: [{ productId: aProduct.id, quantity: 1 }], paymentMethod: "cash" })
      .expect(404);
  });

  it("in the audit log", async () => {
    const res = await request(h.http).get("/v1/audit").set(as(b)).expect(200);
    expect(res.body.every((e: { businessId: string }) => e.businessId === b.businessId)).toBe(true);
  });
});

describe("the database itself enforces isolation", () => {
  it("returns nothing for a query with no tenant filter", async () => {
    const rows = await h.db.withTenant(b.businessId, (tx) => tx.select().from(products));
    expect(rows).toEqual([]);
  });

  it("refuses to write a row for another tenant", async () => {
    await expect(
      h.db.withTenant(b.businessId, (tx) =>
        tx.insert(products).values({ businessId: a.businessId, sku: "X", name: "Planted", priceCents: 100 }),
      ),
    ).rejects.toThrow();
  });

  it("refuses to change or delete audit history", async () => {
    await expect(
      h.db.withTenant(a.businessId, (tx) => tx.update(auditLog).set({ action: "nothing.happened" })),
    ).rejects.toThrow();
    await expect(h.db.withTenant(a.businessId, (tx) => tx.delete(auditLog))).rejects.toThrow();
  });

  it("does not let the app role delete sales", async () => {
    await expect(h.db.withTenant(a.businessId, (tx) => tx.execute(sql`delete from sales`))).rejects.toThrow();
  });

  it("shows nothing when no tenant is set", async () => {
    const rows = await h.db.withTenant("00000000-0000-0000-0000-000000000000", (tx) => tx.select().from(products));
    expect(rows).toEqual([]);
  });
});
