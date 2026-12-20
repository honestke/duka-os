import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addProduct, addStaff, as, registerShop, startApp, type Harness, type Shop } from "./helpers.js";

let h: Harness;
let owner: Shop;
let manager: Shop;
let cashier: Shop;

beforeAll(async () => {
  h = await startApp();
  owner = await registerShop(h);
  manager = await addStaff(h, owner, "manager");
  cashier = await addStaff(h, owner, "cashier");
});
afterAll(() => h.close());

const stockOf = async (id: string) => {
  const res = await request(h.http).get("/v1/products").set(as(owner)).expect(200);
  return (res.body as { id: string; stock: number }[]).find((p) => p.id === id)?.stock;
};

describe("roles", () => {
  it("cashiers cannot manage products or staff", async () => {
    await request(h.http).post("/v1/products").set(as(cashier)).send({ sku: "X1", name: "X", priceCents: 100 }).expect(403);
    await request(h.http)
      .post("/v1/users")
      .set(as(cashier))
      .send({ name: "Sneaky", email: "sneaky@example.com", password: "correct-horse-42", role: "cashier" })
      .expect(403);
  });

  it("managers can add cashiers but not managers", async () => {
    await request(h.http)
      .post("/v1/users")
      .set(as(manager))
      .send({ name: "New Manager", email: "promote@example.com", password: "correct-horse-42", role: "manager" })
      .expect(403);
  });

  it("nobody can create another owner", async () => {
    await request(h.http)
      .post("/v1/users")
      .set(as(owner))
      .send({ name: "Co Owner", email: "coowner@example.com", password: "correct-horse-42", role: "owner" })
      .expect(400);
  });
});

describe("products", () => {
  it("reject a duplicate SKU", async () => {
    await addProduct(h, manager, { sku: "UNIQUE-1" });
    await request(h.http)
      .post("/v1/products")
      .set(as(manager))
      .send({ sku: "UNIQUE-1", name: "Again", priceCents: 500 })
      .expect(409);
  });

  it("cannot go below zero stock", async () => {
    const p = await addProduct(h, manager, { stock: 2 });
    await request(h.http)
      .post(`/v1/products/${p.id}/stock-adjustments`)
      .set(as(manager))
      .send({ delta: -3, reason: "damaged" })
      .expect(422);
    await request(h.http)
      .post(`/v1/products/${p.id}/stock-adjustments`)
      .set(as(manager))
      .send({ delta: 5, reason: "delivery" })
      .expect(201);
    expect(await stockOf(p.id)).toBe(7);
  });

  it("search treats % and _ literally", async () => {
    await addProduct(h, manager, { name: "Unga 100% maize" });
    const res = await request(h.http).get("/v1/products").query({ search: "100%" }).set(as(cashier)).expect(200);
    expect(res.body.map((p: { name: string }) => p.name)).toEqual(["Unga 100% maize"]);
  });

  it("price changes are recorded with old and new values, and hidden products leave the till", async () => {
    const p = await addProduct(h, manager, { priceCents: 9_000 });
    await request(h.http).patch(`/v1/products/${p.id}`).set(as(cashier)).send({ priceCents: 1 }).expect(403);
    await request(h.http).patch(`/v1/products/${p.id}`).set(as(manager)).send({}).expect(400);
    const res = await request(h.http).patch(`/v1/products/${p.id}`).set(as(manager)).send({ priceCents: 9_500 }).expect(200);
    expect(res.body.priceCents).toBe(9_500);

    const audit = await request(h.http).get("/v1/audit").set(as(owner)).expect(200);
    const entry = audit.body.find(
      (e: { action: string; entityId: string }) => e.action === "product.updated" && e.entityId === p.id,
    );
    expect(entry.details).toEqual({ priceCents: { from: 9_000, to: 9_500 } });

    await request(h.http).patch(`/v1/products/${p.id}`).set(as(manager)).send({ active: false }).expect(200);
    expect(await stockOf(p.id)).toBeUndefined();
    await request(h.http)
      .post("/v1/sales")
      .set(as(cashier))
      .send({ items: [{ productId: p.id, quantity: 1 }], paymentMethod: "cash" })
      .expect(404);
  });
});

describe("cash sales", () => {
  it("use the database price and reduce stock", async () => {
    const p = await addProduct(h, manager, { priceCents: 15_000, stock: 10 });
    const res = await request(h.http)
      .post("/v1/sales")
      .set(as(cashier))
      // A tampered client sending its own price is ignored: there is no price field.
      .send({
        items: [
          { productId: p.id, quantity: 2, priceCents: 1 },
          { productId: p.id, quantity: 1 },
        ],
        paymentMethod: "cash",
      })
      .expect(201);
    expect(res.body).toMatchObject({ status: "paid", totalCents: 45_000, paymentMethod: "cash" });
    expect(res.body.lines).toEqual([expect.objectContaining({ quantity: 3, unitPriceCents: 15_000, lineTotalCents: 45_000 })]);
    expect(await stockOf(p.id)).toBe(7);
  });

  it("refuse to sell more than is in stock and change nothing", async () => {
    const p = await addProduct(h, manager, { stock: 1 });
    const res = await request(h.http)
      .post("/v1/sales")
      .set(as(cashier))
      .send({ items: [{ productId: p.id, quantity: 2 }], paymentMethod: "cash" })
      .expect(422);
    expect(res.body.message).toContain("Only 1");
    expect(await stockOf(p.id)).toBe(1);
  });

  it("can be voided by a manager, which returns the stock", async () => {
    const p = await addProduct(h, manager, { stock: 5 });
    const sale = await request(h.http)
      .post("/v1/sales")
      .set(as(cashier))
      .send({ items: [{ productId: p.id, quantity: 2 }], paymentMethod: "cash" })
      .expect(201);
    await request(h.http)
      .post(`/v1/sales/${sale.body.id}/void`)
      .set(as(cashier))
      .send({ reason: "customer changed mind" })
      .expect(403);
    await request(h.http)
      .post(`/v1/sales/${sale.body.id}/void`)
      .set(as(manager))
      .send({ reason: "customer changed mind" })
      .expect(201);
    expect(await stockOf(p.id)).toBe(5);
    await request(h.http).post(`/v1/sales/${sale.body.id}/void`).set(as(manager)).send({ reason: "again" }).expect(409);
  });
});

describe("daily report", () => {
  it("totals paid sales by method and lists low stock", async () => {
    const shop = await registerShop(h, "Report Shop");
    const p = await addProduct(h, shop, { priceCents: 5_000, stock: 6, lowStockAt: 5 });
    await request(h.http)
      .post("/v1/sales")
      .set(as(shop))
      .send({ items: [{ productId: p.id, quantity: 2 }], paymentMethod: "cash" })
      .expect(201);
    const res = await request(h.http).get("/v1/reports/daily").set(as(shop)).expect(200);
    expect(res.body).toMatchObject({ count: 1, totalCents: 10_000 });
    expect(res.body.topProducts[0]).toMatchObject({ productId: p.id, quantity: 2, revenueCents: 10_000 });
    expect(res.body.lowStock).toEqual([expect.objectContaining({ id: p.id, stock: 4 })]);
  });

  it("is closed to cashiers", async () => {
    await request(h.http).get("/v1/reports/daily").set(as(cashier)).expect(403);
  });
});

describe("audit log", () => {
  it("records who did what, for owners only", async () => {
    await request(h.http).get("/v1/audit").set(as(manager)).expect(403);
    const res = await request(h.http).get("/v1/audit").set(as(owner)).expect(200);
    const actions = new Set(res.body.map((e: { action: string }) => e.action));
    for (const a of ["business.registered", "user.created", "product.created", "stock.adjusted", "sale.created", "sale.voided"]) {
      expect(actions).toContain(a);
    }
  });
});
