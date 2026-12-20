import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { DarajaClient, darajaTimestamp, normaliseKenyanPhone } from "../src/mpesa/daraja.js";
import { nairobiDayRange, nairobiToday } from "../src/reports/reports.js";

describe("normaliseKenyanPhone", () => {
  it.each([
    ["0712345678", "254712345678"],
    ["+254 712 345 678", "254712345678"],
    ["254712345678", "254712345678"],
    ["0112345678", "254112345678"],
    ["(0712) 345-678", "254712345678"],
  ])("%s → %s", (input, expected) => {
    expect(normaliseKenyanPhone(input)).toBe(expected);
  });

  it.each(["12345", "0812345678", "2557123456789", "07123456789", ""])("rejects %s", (input) => {
    expect(normaliseKenyanPhone(input)).toBeNull();
  });
});

describe("time in Nairobi", () => {
  it("formats Daraja timestamps in UTC+3", () => {
    expect(darajaTimestamp(new Date("2026-12-20T21:30:05Z"))).toBe("20261221003005");
  });

  it("rolls the date over at midnight Nairobi time, not UTC", () => {
    expect(nairobiToday(new Date("2026-12-20T20:59:59Z"))).toBe("2026-12-20");
    expect(nairobiToday(new Date("2026-12-20T21:00:00Z"))).toBe("2026-12-21");
  });

  it("gives a 24-hour range for a day", () => {
    const { start, end } = nairobiDayRange("2026-12-20");
    expect(start.toISOString()).toBe("2026-12-19T21:00:00.000Z");
    expect(end.getTime() - start.getTime()).toBe(86_400_000);
  });
});

describe("configuration", () => {
  const base = { JWT_SECRET: "x".repeat(32) };

  it("refuses a short JWT secret", () => {
    expect(() => loadConfig({ JWT_SECRET: "short" })).toThrow(/JWT_SECRET/);
  });

  it("requires a database and an https callback in production", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production" })).toThrow(/DATABASE_URL/);
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: "production",
        DATABASE_URL: "postgres://x@y/z",
        MPESA_CALLBACK_BASE_URL: "http://pos.example.com",
      }),
    ).toThrow(/https/);
  });

  it("treats empty values as unset", () => {
    const c = loadConfig({ ...base, DATABASE_URL: "", MPESA_CALLBACK_BASE_URL: "" });
    expect(c.DATABASE_URL).toBeUndefined();
    expect(c.MPESA_CALLBACK_BASE_URL).toBeUndefined();
  });

  it("parses lists and booleans", () => {
    const c = loadConfig({ ...base, CORS_ORIGINS: "https://a.test, https://b.test", TRUST_PROXY: "true" });
    expect(c.corsOrigins).toEqual(["https://a.test", "https://b.test"]);
    expect(c.TRUST_PROXY).toBe(true);
    expect(loadConfig(base).TRUST_PROXY).toBe(false);
  });
});

describe("DarajaClient", () => {
  function fakeFetch() {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fn = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.includes("/oauth/")) return Response.json({ access_token: "tok", expires_in: "3599" });
      return Response.json({ ResponseCode: "0", CheckoutRequestID: "ws_CO_1", MerchantRequestID: "MR_1" });
    }) as typeof fetch;
    return { fn, calls };
  }

  it("signs the STK push with shortcode + passkey + timestamp and caches the token", async () => {
    const { fn, calls } = fakeFetch();
    const client = new DarajaClient({
      env: "sandbox",
      consumerKey: "key",
      consumerSecret: "secret",
      shortcode: "174379",
      passkey: "pk",
      fetch: fn,
      now: () => new Date("2026-12-20T09:00:00Z"),
    });
    const req = {
      phone: "254712345678",
      amountKes: 202,
      accountReference: "DUKA12345678XYZ",
      description: "Duka purchase",
      callbackUrl: "https://x.test/cb",
    };
    await client.stkPush(req);
    await client.stkPush(req);

    expect(calls.filter((c) => c.url.includes("/oauth/"))).toHaveLength(1);
    expect(calls[0]!.url).toMatch(/^https:\/\/sandbox\.safaricom\.co\.ke\/oauth/);
    const body = JSON.parse(String(calls[1]!.init!.body));
    expect(body.Timestamp).toBe("20261220120000");
    expect(Buffer.from(body.Password, "base64").toString()).toBe("174379pk20261220120000");
    expect(body).toMatchObject({ Amount: 202, PartyA: "254712345678", PartyB: "174379", AccountReference: "DUKA12345678" });
  });

  it("throws when M-Pesa refuses the request", async () => {
    const fn = (async (url: string) =>
      url.includes("/oauth/")
        ? Response.json({ access_token: "tok", expires_in: 3599 })
        : Response.json({ errorMessage: "Invalid PhoneNumber" }, { status: 400 })) as typeof fetch;
    const client = new DarajaClient({
      env: "sandbox",
      consumerKey: "k",
      consumerSecret: "s",
      shortcode: "1",
      passkey: "p",
      fetch: fn,
    });
    await expect(
      client.stkPush({
        phone: "254712345678",
        amountKes: 1,
        accountReference: "A",
        description: "B",
        callbackUrl: "https://x.test",
      }),
    ).rejects.toThrow("Invalid PhoneNumber");
  });
});
