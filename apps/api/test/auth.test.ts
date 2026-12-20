import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_FAILED_LOGINS } from "../src/auth/auth.service.js";
import { PASSWORD, registerShop, startApp, type Harness } from "./helpers.js";

let h: Harness;
beforeAll(async () => {
  h = await startApp();
});
afterAll(() => h.close());

describe("registration", () => {
  it("creates a business and returns a working session", async () => {
    const shop = await registerShop(h);
    const me = await request(h.http).get("/v1/users").set("Authorization", `Bearer ${shop.token}`).expect(200);
    expect(me.body).toHaveLength(1);
    expect(me.body[0]).toMatchObject({ role: "owner" });
    expect(me.body[0]).not.toHaveProperty("passwordHash");
  });

  it("rejects weak passwords", async () => {
    const res = await request(h.http)
      .post("/v1/auth/register")
      .send({ businessName: "Shop", name: "Owner", email: "weak@example.com", password: "password" })
      .expect(400);
    expect(res.body.issues[0].path).toBe("password");
  });

  it("refuses a second account with the same e-mail, in any letter case", async () => {
    const body = { businessName: "Shop", name: "Owner", email: "dup@example.com", password: PASSWORD };
    await request(h.http).post("/v1/auth/register").send(body).expect(201);
    await request(h.http)
      .post("/v1/auth/register")
      .send({ ...body, email: "DUP@Example.com" })
      .expect(409);
  });
});

describe("sign-in", () => {
  const email = "signin@example.com";
  beforeAll(async () => {
    await request(h.http)
      .post("/v1/auth/register")
      .send({ businessName: "Shop", name: "Owner", email, password: PASSWORD })
      .expect(201);
  });

  it("gives the same answer for an unknown e-mail and a wrong password", async () => {
    const unknown = await request(h.http).post("/v1/auth/login").send({ email: "nobody@example.com", password: PASSWORD });
    const wrong = await request(h.http).post("/v1/auth/login").send({ email, password: "wrong-password-1" });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body.message).toBe(wrong.body.message);
  });

  it("locks the account after repeated failures, even for the right password", async () => {
    const lockEmail = "lockme@example.com";
    await request(h.http)
      .post("/v1/auth/register")
      .send({ businessName: "Shop", name: "Owner", email: lockEmail, password: PASSWORD })
      .expect(201);
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) {
      await request(h.http).post("/v1/auth/login").send({ email: lockEmail, password: "wrong-password-1" }).expect(401);
    }
    await request(h.http).post("/v1/auth/login").send({ email: lockEmail, password: PASSWORD }).expect(401);
  });

  it("signs in with the right password", async () => {
    const res = await request(h.http)
      .post("/v1/auth/login")
      .send({ email: "SignIn@Example.com", password: PASSWORD })
      .expect(200);
    expect(res.body.user.email).toBe(email);
  });
});

describe("access tokens", () => {
  it("are required on protected routes", async () => {
    await request(h.http).get("/v1/products").expect(401);
  });

  it("are rejected when tampered with", async () => {
    const shop = await registerShop(h);
    const [header, payload, sig] = shop.token.split(".");
    const claims = JSON.parse(Buffer.from(payload!, "base64url").toString());
    const forged = Buffer.from(
      JSON.stringify({ ...claims, role: "owner", bid: "00000000-0000-0000-0000-000000000000" }),
    ).toString("base64url");
    await request(h.http).get("/v1/products").set("Authorization", `Bearer ${header}.${forged}.${sig}`).expect(401);
  });

  it("signed with another key are rejected", async () => {
    const { AccessTokens } = await import("../src/auth/crypto.js");
    const other = await new AccessTokens("another-secret-that-is-at-least-32-chars", 60).sign({
      userId: "u",
      businessId: "b",
      role: "owner",
    });
    await request(h.http).get("/v1/products").set("Authorization", `Bearer ${other}`).expect(401);
  });
});

describe("refresh tokens", () => {
  it("rotate: each one works once and returns a new pair", async () => {
    const shop = await registerShop(h);
    const first = await request(h.http).post("/v1/auth/refresh").send({ refreshToken: shop.refreshToken }).expect(200);
    expect(first.body.refreshToken).not.toBe(shop.refreshToken);
    await request(h.http).get("/v1/products").set("Authorization", `Bearer ${first.body.accessToken}`).expect(200);
  });

  it("revoke the whole family when a used token is replayed", async () => {
    const shop = await registerShop(h);
    const next = await request(h.http).post("/v1/auth/refresh").send({ refreshToken: shop.refreshToken }).expect(200);
    // An attacker replays the stolen original...
    await request(h.http).post("/v1/auth/refresh").send({ refreshToken: shop.refreshToken }).expect(401);
    // ...and the legitimate newer token stops working too.
    await request(h.http).post("/v1/auth/refresh").send({ refreshToken: next.body.refreshToken }).expect(401);
  });

  it("stop working after logout", async () => {
    const shop = await registerShop(h);
    await request(h.http).post("/v1/auth/logout").send({ refreshToken: shop.refreshToken }).expect(204);
    await request(h.http).post("/v1/auth/refresh").send({ refreshToken: shop.refreshToken }).expect(401);
  });

  it("reject garbage without touching the database", async () => {
    await request(h.http).post("/v1/auth/refresh").send({ refreshToken: "not-a-uuid.aaaaaaaaaaaaaaaaaaaaaaaa" }).expect(401);
  });
});

describe("security headers", () => {
  it("are set and the framework is not advertised", async () => {
    const res = await request(h.http).get("/health").expect(200);
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["strict-transport-security"]).toBeDefined();
    expect(res.headers["x-request-id"]).toBeDefined();
  });
});
