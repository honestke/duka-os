// Client for Safaricom's Daraja API (Lipa na M-Pesa Online / STK push).

export interface StkPushRequest {
  phone: string; // 2547XXXXXXXX or 2541XXXXXXXX
  amountKes: number; // whole shillings
  accountReference: string; // shown on the customer's phone, max 12 chars
  description: string;
  callbackUrl: string;
}

export interface StkPushResult {
  checkoutRequestId: string;
  merchantRequestId: string;
}

/** Anything that can ask a customer's phone for an M-Pesa payment. */
export interface PaymentGateway {
  stkPush(req: StkPushRequest): Promise<StkPushResult>;
}

export const PAYMENT_GATEWAY = Symbol("PAYMENT_GATEWAY");

export class PaymentGatewayError extends Error {}

export interface DarajaOptions {
  env: "sandbox" | "production";
  consumerKey: string;
  consumerSecret: string;
  shortcode: string;
  passkey: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

const BASE_URL = {
  sandbox: "https://sandbox.safaricom.co.ke",
  production: "https://api.safaricom.co.ke",
} as const;

/** Normalises 07XX…, 01XX…, +2547… and 2547… to 2547XXXXXXXX form, or null. */
export function normaliseKenyanPhone(input: string): string | null {
  const digits = input.replace(/[\s()-]/g, "").replace(/^\+/, "");
  const m = /^(?:254|0)?([17]\d{8})$/.exec(digits);
  return m ? `254${m[1]}` : null;
}

/** Daraja wants yyyyMMddHHmmss in Kenyan time (UTC+3, no daylight saving). */
export function darajaTimestamp(date: Date): string {
  const eat = new Date(date.getTime() + 3 * 3_600_000);
  return eat.toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

export class DarajaClient implements PaymentGateway {
  private token?: { value: string; expiresAt: number };
  private readonly fetch: typeof fetch;
  private readonly now: () => Date;

  constructor(private readonly opts: DarajaOptions) {
    this.fetch = opts.fetch ?? globalThis.fetch;
    this.now = opts.now ?? (() => new Date());
  }

  private get baseUrl() {
    return BASE_URL[this.opts.env];
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return this.token.value;
    const basic = Buffer.from(`${this.opts.consumerKey}:${this.opts.consumerSecret}`).toString("base64");
    const res = await this.fetch(`${this.baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
      headers: { Authorization: `Basic ${basic}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new PaymentGatewayError(`M-Pesa auth failed with HTTP ${res.status}`);
    const body = (await res.json()) as { access_token?: string; expires_in?: string | number };
    if (!body.access_token) throw new PaymentGatewayError("M-Pesa auth returned no token");
    this.token = { value: body.access_token, expiresAt: Date.now() + Number(body.expires_in ?? 3599) * 1000 };
    return this.token.value;
  }

  async stkPush(req: StkPushRequest): Promise<StkPushResult> {
    const timestamp = darajaTimestamp(this.now());
    const password = Buffer.from(this.opts.shortcode + this.opts.passkey + timestamp).toString("base64");
    const res = await this.fetch(`${this.baseUrl}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await this.accessToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: this.opts.shortcode,
        Password: password,
        Timestamp: timestamp,
        TransactionType: "CustomerPayBillOnline",
        Amount: req.amountKes,
        PartyA: req.phone,
        PartyB: this.opts.shortcode,
        PhoneNumber: req.phone,
        CallBackURL: req.callbackUrl,
        AccountReference: req.accountReference.slice(0, 12),
        TransactionDesc: req.description.slice(0, 13),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      ResponseCode?: string;
      CheckoutRequestID?: string;
      MerchantRequestID?: string;
      errorMessage?: string;
    };
    if (!res.ok || body.ResponseCode !== "0" || !body.CheckoutRequestID) {
      throw new PaymentGatewayError(body.errorMessage ?? `M-Pesa request failed with HTTP ${res.status}`);
    }
    return { checkoutRequestId: body.CheckoutRequestID, merchantRequestId: body.MerchantRequestID ?? "" };
  }
}
