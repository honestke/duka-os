import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addProduct, as, registerShop, startApp, type Harness, type Shop } from "./helpers.js";

let h: Harness;
let shop: Shop;

beforeAll(async () => {
  h = await startApp();
  shop = await registerShop(h);
});
afterAll(() => h.close());

function callbackBody(checkoutRequestId: string, opts: { resultCode?: number; amount?: number; receipt?: string } = {}) {
  const { resultCode = 0, amount, receipt = "SKL7ABC123" } = opts;
  return {
    Body: {
      stkCallback: {
        MerchantRequestID: "MR_1",
        CheckoutRequestID: checkoutRequestId,
        ResultCode: resultCode,
        ResultDesc: resultCode === 0 ? "The service request is processed successfully." : "Request cancelled by user",
        ...(resultCode === 0
          ? {
              CallbackMetadata: {
                Item: [
                  { Name: "Amount", Value: amount },
                  { Name: "MpesaReceiptNumber", Value: receipt },
                  { Name: "PhoneNumber", Value: 254712345678 },
                ],
              },
            }
          : {}),
      },
    },
  };
}

async function mpesaSale(stock = 5, quantity = 2) {
  const p = await addProduct(h, shop, { priceCents: 10_075, stock });
  const res = await request(h.http)
    .post("/v1/sales")
    .set(as(shop))
    .send({ items: [{ productId: p.id, quantity }], paymentMethod: "mpesa", customerPhone: "0712 345 678" })
    .expect(201);
  const push = h.gateway.requests.at(-1)!;
  const callbackPath = new URL(push.callbackUrl).pathname;
  return { product: p, sale: res.body, push, callbackPath };
}

const stockOf = async (id: string) => {
  const res = await request(h.http).get("/v1/products").set(as(shop)).expect(200);
  return (res.body as { id: string; stock: number }[]).find((p) => p.id === id)?.stock;
};

describe("M-Pesa sale", () => {
  it("asks the customer's phone for the rounded-up amount and holds the stock", async () => {
    const { product, sale, push } = await mpesaSale();
    expect(sale).toMatchObject({ status: "pending_payment", totalCents: 20_150 });
    expect(sale.mpesa).toMatchObject({ status: "pending" });
    expect(push).toMatchObject({ phone: "254712345678", amountKes: 202 });
    expect(push.callbackUrl).toMatch(/^https:\/\/pos\.example\.test\/v1\/mpesa\/callback\//);
    expect(await stockOf(product.id)).toBe(3);
  });

  it("is marked paid when Safaricom confirms the exact amount", async () => {
    const { sale, push, callbackPath } = await mpesaSale();
    const checkout = `ws_CO_TEST_${h.gateway.requests.length}`;
    const res = await request(h.http)
      .post(callbackPath)
      .send(callbackBody(checkout, { amount: push.amountKes }))
      .expect(200);
    expect(res.body).toEqual({ ResultCode: 0, ResultDesc: "Accepted" });
    const after = await request(h.http).get(`/v1/sales/${sale.id}`).set(as(shop)).expect(200);
    expect(after.body).toMatchObject({ status: "paid", mpesa: { status: "completed", receiptNumber: "SKL7ABC123" } });
  });

  it("ignores repeated callbacks", async () => {
    const { sale, push, callbackPath } = await mpesaSale();
    const checkout = `ws_CO_TEST_${h.gateway.requests.length}`;
    await request(h.http)
      .post(callbackPath)
      .send(callbackBody(checkout, { amount: push.amountKes }))
      .expect(200);
    await request(h.http)
      .post(callbackPath)
      .send(callbackBody(checkout, { resultCode: 1032 }))
      .expect(200);
    const after = await request(h.http).get(`/v1/sales/${sale.id}`).set(as(shop)).expect(200);
    expect(after.body.status).toBe("paid");
  });

  it("fails and returns stock when the customer cancels", async () => {
    const { product, sale, callbackPath } = await mpesaSale(5, 2);
    const checkout = `ws_CO_TEST_${h.gateway.requests.length}`;
    await request(h.http)
      .post(callbackPath)
      .send(callbackBody(checkout, { resultCode: 1032 }))
      .expect(200);
    const after = await request(h.http).get(`/v1/sales/${sale.id}`).set(as(shop)).expect(200);
    expect(after.body).toMatchObject({ status: "failed", mpesa: { status: "failed" } });
    expect(await stockOf(product.id)).toBe(5);
  });

  it("is not marked paid when the amount does not match", async () => {
    const { sale, push, callbackPath } = await mpesaSale();
    const checkout = `ws_CO_TEST_${h.gateway.requests.length}`;
    await request(h.http)
      .post(callbackPath)
      .send(callbackBody(checkout, { amount: push.amountKes - 1 }))
      .expect(200);
    const after = await request(h.http).get(`/v1/sales/${sale.id}`).set(as(shop)).expect(200);
    expect(after.body.status).toBe("failed");
    expect(after.body.mpesa.resultDesc).toContain("Amount mismatch");
  });

  it("rejects a forged callback with the wrong secret", async () => {
    const { sale, push, callbackPath } = await mpesaSale();
    const forged = callbackPath.replace(/[\w-]{6}$/, "AAAAAA");
    const checkout = `ws_CO_TEST_${h.gateway.requests.length}`;
    await request(h.http)
      .post(forged)
      .send(callbackBody(checkout, { amount: push.amountKes }))
      .expect(404);
    const after = await request(h.http).get(`/v1/sales/${sale.id}`).set(as(shop)).expect(200);
    expect(after.body.status).toBe("pending_payment");
  });

  it("rejects a callback for a different checkout request", async () => {
    const { sale, push, callbackPath } = await mpesaSale();
    await request(h.http)
      .post(callbackPath)
      .send(callbackBody("ws_CO_SOMETHING_ELSE", { amount: push.amountKes }))
      .expect(200);
    const after = await request(h.http).get(`/v1/sales/${sale.id}`).set(as(shop)).expect(200);
    expect(after.body.status).toBe("pending_payment");
  });

  it("cancels the sale and returns stock when M-Pesa cannot be reached", async () => {
    const p = await addProduct(h, shop, { stock: 4 });
    h.gateway.fail = true;
    try {
      await request(h.http)
        .post("/v1/sales")
        .set(as(shop))
        .send({ items: [{ productId: p.id, quantity: 1 }], paymentMethod: "mpesa", customerPhone: "0712345678" })
        .expect(502);
    } finally {
      h.gateway.fail = false;
    }
    expect(await stockOf(p.id)).toBe(4);
  });

  it("requires a valid Kenyan phone number", async () => {
    const p = await addProduct(h, shop);
    await request(h.http)
      .post("/v1/sales")
      .set(as(shop))
      .send({ items: [{ productId: p.id, quantity: 1 }], paymentMethod: "mpesa", customerPhone: "12345" })
      .expect(400);
  });
});

describe("M-Pesa settings", () => {
  it("returns 503 for M-Pesa sales when no credentials are set", async () => {
    const plain = await startApp({}, { gateway: false });
    try {
      const s = await registerShop(plain);
      const p = await addProduct(plain, s);
      await request(plain.http)
        .post("/v1/sales")
        .set(as(s))
        .send({ items: [{ productId: p.id, quantity: 1 }], paymentMethod: "mpesa", customerPhone: "0712345678" })
        .expect(503);
    } finally {
      await plain.close();
    }
  });

  it("refuses callbacks from addresses outside the allow-list", async () => {
    const strict = await startApp({ MPESA_ALLOWED_IPS: "196.201.214.200" });
    try {
      await request(strict.http).post("/v1/mpesa/callback/anything").send({}).expect(403);
    } finally {
      await strict.close();
    }
  });
});
